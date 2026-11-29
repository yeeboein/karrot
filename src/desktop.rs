//! The Windows-only parts of shortcuts and download warnings.

use std::cell::RefCell;
use std::rc::Rc;

use tao::event_loop::EventLoopProxy;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{AcceleratorKeyPressedEventHandler, DownloadStartingEventHandler, take_pwstr};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_ESCAPE, VK_MENU, VK_SHIFT};
use windows::Win32::UI::WindowsAndMessaging::{IDYES, MB_DEFBUTTON2, MB_ICONWARNING, MB_YESNO, MessageBoxW};
use windows::core::{HSTRING, Interface, PWSTR, Result};
use wry::{WebView, WebViewExtWindows};

use crate::keys::{self, Shortcut};
use crate::{Message, downloads};

/// A download waiting for your answer.
pub struct Pending {
    args: ICoreWebView2DownloadStartingEventArgs,
    deferral: ICoreWebView2Deferral,
    name: String,
    reason: &'static str,
}

pub type Queue = Rc<RefCell<Vec<Pending>>>;

pub fn watch_keys(view: &WebView, proxy: EventLoopProxy<Message>, panel_open: Rc<std::cell::Cell<bool>>) -> Result<()> {
    let controller = view.controller();
    let mut token = 0;
    unsafe {
        controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_UP;
                args.KeyEventKind(&mut kind)?;
                if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN {
                    return Ok(());
                }
                let mut key = 0;
                args.VirtualKey(&mut key)?;
                let down = |vk: u16| GetKeyState(i32::from(vk)) < 0;
                let found = if key == u32::from(VK_ESCAPE.0) && panel_open.get() {
                    Some(Shortcut::ClosePanel)
                } else {
                    keys::shortcut(key, down(VK_CONTROL.0), down(VK_SHIFT.0), down(VK_MENU.0))
                };
                if let Some(found) = found {
                    args.SetHandled(true)?;
                    let _ = proxy.send_event(Message::Shortcut(found));
                }
                Ok(())
            })),
            &mut token,
        )
    }
}

/// Downloads that could do harm are held until you have answered.
pub fn watch_downloads(view: &WebView, queue: Queue) -> Result<()> {
    let core = view.webview().cast::<ICoreWebView2_4>()?;
    let mut token = 0;
    unsafe {
        core.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let read = |f: &dyn Fn(*mut PWSTR) -> Result<()>| {
                    let mut value = PWSTR::null();
                    if f(&mut value).is_err() || value.is_null() { String::new() } else { take_pwstr(value) }
                };
                let operation = args.DownloadOperation()?;
                let address = read(&|v| operation.Uri(v));
                let path = read(&|v| args.ResultFilePath(v));
                if let Some(reason) = downloads::warning(&path, &address) {
                    let name = path.rsplit(['\\', '/']).next().unwrap_or("file").chars().take(120).collect();
                    // Asking here would block the web view, so the answer is given later.
                    queue.borrow_mut().push(Pending { deferral: args.GetDeferral()?, args: args.clone(), name, reason });
                }
                Ok(())
            })),
            &mut token,
        )
    }
}

/// Asks about each waiting download. "No" is the button already chosen.
pub fn answer(queue: &Queue, window: isize) {
    loop {
        let Some(item) = queue.borrow_mut().pop() else { return };
        let text = HSTRING::from(format!("Download \"{}\"?\n\n{}\n\nOnly continue if you trust where it came from.", item.name, item.reason));
        unsafe {
            let choice = MessageBoxW(Some(HWND(window as *mut _)), &text, &HSTRING::from("Karrot"), MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2);
            if choice != IDYES {
                let _ = item.args.SetCancel(true);
            }
            let _ = item.deferral.Complete();
        }
    }
}
