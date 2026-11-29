//! Connects the shields to the web view. This part is for Windows (WebView2).

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{NavigationStartingEventHandler, PermissionRequestedEventHandler, WebResourceRequestedEventHandler, take_pwstr};
use windows::core::{HSTRING, Interface, PWSTR, Result};
use wry::{WebView, WebViewExtWindows};

use crate::shields::{self, Kind, Verdict};

/// Shared with the window: whether shields are on, and what this tab has blocked.
#[derive(Clone, Default)]
pub struct Counter {
    pub off: Rc<Cell<bool>>,
    pub blocked: Rc<Cell<u32>>,
}

fn text(read: impl FnOnce(*mut PWSTR) -> Result<()>) -> String {
    let mut value = PWSTR::null();
    if read(&mut value).is_err() || value.is_null() {
        return String::new();
    }
    take_pwstr(value)
}

/// Must run before the tab loads its first address. If any part fails, the error is
/// returned and the caller does not load the page: never browse unprotected.
pub fn apply(view: &WebView, counter: Counter) -> Result<()> {
    let core = view.webview();
    let environment = view.environment();
    unsafe {
        // Frames and background workers must be covered too. An engine too old to do
        // that is refused, so nothing ever loads only half protected.
        core.cast::<ICoreWebView2_22>()?.AddWebResourceRequestedFilterWithRequestSourceKinds(
            &HSTRING::from("*"),
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
            COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
        )?;

        let mut token = 0;
        // The address of the tab's own page. This event is for the whole tab only, never
        // for frames inside it, which is how a frame is told apart from a page you open.
        let page = Rc::new(RefCell::new(String::new()));
        let started = page.clone();
        core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let address = text(|v| args.Uri(v));
                    if address.starts_with("http") {
                        *started.borrow_mut() = address;
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let request = args.Request()?;
                let address = text(|v| request.Uri(v));
                let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
                args.ResourceContext(&mut context)?;
                let own_page = page.borrow().clone();
                let without_fragment = |a: &str| a.split('#').next().unwrap_or("").to_string();
                let kind = if context == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT
                    && without_fragment(&address) == without_fragment(&own_page)
                {
                    Kind::Page
                } else {
                    Kind::Other
                };
                // While a new page loads, the tab still reports the old address.
                let top = if own_page.is_empty() { text(|v| sender.Source(v)) } else { own_page };

                let headers = request.Headers()?;
                headers.SetHeader(&HSTRING::from("Sec-GPC"), &HSTRING::from("1"))?;
                headers.SetHeader(&HSTRING::from("DNT"), &HSTRING::from("1"))?;

                let verdict = shields::decide(&address, kind, &top, !counter.off.get());
                if verdict != Verdict::Allow {
                    let response = environment.CreateWebResourceResponse(None, 403, &HSTRING::from("Blocked by Karrot"), &HSTRING::from(""))?;
                    args.SetResponse(&response)?;
                    if verdict != Verdict::LocalNetwork {
                        counter.blocked.set(counter.blocked.get().saturating_add(1));
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;

        // Camera, microphone, location, notifications and the rest are refused.
        core.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                }
                Ok(())
            })),
            &mut token,
        )?;

        // No saved passwords or form filling.
        if let Ok(settings) = core.Settings()?.cast::<ICoreWebView2Settings4>() {
            settings.SetIsPasswordAutosaveEnabled(false)?;
            settings.SetIsGeneralAutofillEnabled(false)?;
        }
        // The engine's own tracking prevention, at its strictest.
        if let Ok(core13) = core.cast::<ICoreWebView2_13>()
            && let Ok(profile) = core13.Profile()?.cast::<ICoreWebView2Profile3>()
        {
            profile.SetPreferredTrackingPreventionLevel(COREWEBVIEW2_TRACKING_PREVENTION_LEVEL_STRICT)?;
        }
    }
    Ok(())
}
