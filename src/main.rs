//! Karrot in Rust: an early version. The window and tabs are Rust; pages are drawn by
//! the system web view (WebView2 on Windows).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod address;
#[cfg(not(windows))]
compile_error!("The protections are only written for Windows so far.");
mod lists;
#[cfg(windows)]
mod protect;
mod shields;

use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Window, WindowBuilder};
use wry::{NewWindowResponse, PageLoadEvent, Rect, WebContext, WebView, WebViewBuilder};
#[cfg(windows)]
use wry::WebViewBuilderExtWindows;

/// Engine options. The first two are the ones the web view library normally sets itself.
/// The last keeps WebRTC from showing your addresses outside the connection in use.
#[cfg(windows)]
const ENGINE_OPTIONS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
    --force-webrtc-ip-handling-policy=disable_non_proxied_udp --no-pings --disable-background-networking \
    --disable-domain-reliability --disable-sync";

#[cfg(windows)]
fn engine(builder: WebViewBuilder<'_>) -> WebViewBuilder<'_> {
    // Views sharing a profile folder must use identical options.
    let mut options = ENGINE_OPTIONS.to_string();
    if let Ok(extra) = std::env::var("KARROT_RUST_ENGINE_ARGS") {
        options = format!("{options} {extra}"); // used by automated checks
    }
    builder.with_additional_browser_args(options)
}
#[cfg(not(windows))]
fn engine(builder: WebViewBuilder<'_>) -> WebViewBuilder<'_> {
    builder
}

const BAR: f64 = 97.0;
/// The strip left around the web views so the window's edges can be grabbed to resize it.
const EDGE: f64 = 4.0;
const HOME: &str = include_str!("home.html");
const UI: &str = include_str!("ui.html");
const ICONS: &str = include_str!("icons.js");
const LOGO: &str = include_str!("logo.svg");

/// The toolbar page, with Karrot's own icons and logo placed into it.
fn toolbar_page() -> String {
    UI.replace("/*ICONS*/", ICONS).replace("/*LOGO*/", &Value::from(LOGO).to_string())
}

enum Message {
    FromToolbar(String),
    /// A page address that should be loaded in its safer form instead.
    Redirect(u32, String),
    Title(u32, String),
    Loaded,
    NewTab(String, bool),
}

struct Tab {
    id: u32,
    view: WebView,
    title: String,
    address: String,
    private: bool,
    #[cfg(windows)]
    counter: protect::Counter,
    last_blocked: u32,
}

struct Browser {
    // The web views are declared first so that they are dropped before the window.
    tabs: Vec<Tab>,
    toolbar: WebView,
    context: WebContext,
    window: Window,
    proxy: EventLoopProxy<Message>,
    active: u32,
    next_id: u32,
    shields_off: std::rc::Rc<std::cell::Cell<bool>>,
}

fn area(window: &Window, top: f64, height: Option<f64>) -> Rect {
    let size: LogicalSize<f64> = window.inner_size().to_logical(window.scale_factor());
    let edge = if window.is_maximized() { 0.0 } else { EDGE };
    // The toolbar leaves room at the top too; pages start right under the toolbar.
    let y = if top == 0.0 { edge } else { top };
    let height = match height {
        Some(h) => h - y,
        None => (size.height - y - edge).max(0.0),
    };
    Rect {
        position: LogicalPosition::new(edge, y).into(),
        size: LogicalSize::new((size.width - edge * 2.0).max(0.0), height).into(),
    }
}

/// What the address bar shows. The built-in new tab page has no web address.
fn shown(address: &str) -> String {
    if address::is_allowed(address) { address.to_string() } else { String::new() }
}

impl Browser {
    fn open(&mut self, url: Option<String>, private: bool) -> wry::Result<()> {
        let id = self.next_id;
        self.next_id += 1;
        let (titles, loads, popups) = (self.proxy.clone(), self.proxy.clone(), self.proxy.clone());
        let upgrades = self.proxy.clone();
        // Pages get no channel into the app: only the toolbar has one.
        let builder = engine(WebViewBuilder::new_with_web_context(&mut self.context))
            .with_incognito(private)
            .with_bounds(area(&self.window, BAR, None))
            .with_navigation_handler(move |target| {
                if let Some(safer) = shields::safer_page(&target) {
                    let _ = upgrades.send_event(Message::Redirect(id, safer));
                    return false;
                }
                address::is_allowed(&target) || target.starts_with("about:") || target.starts_with("data:text/html")
            })
            .with_document_title_changed_handler(move |title| {
                let _ = titles.send_event(Message::Title(id, title));
            })
            .with_on_page_load_handler(move |event, _| {
                if matches!(event, PageLoadEvent::Finished) {
                    let _ = loads.send_event(Message::Loaded);
                }
            })
            .with_new_window_req_handler(move |target, _| {
                if address::is_allowed(&target) {
                    let _ = popups.send_event(Message::NewTab(target, private));
                }
                NewWindowResponse::Deny
            });
        // The view starts empty, so that protection is in place before anything loads.
        let view = builder.with_url("about:blank").build_as_child(&self.window)?;
        #[cfg(windows)]
        let counter = protect::Counter { off: self.shields_off.clone(), ..Default::default() };
        #[cfg(windows)]
        protect::apply(&view, counter.clone()).map_err(|e| wry::Error::Io(std::io::Error::other(e.to_string())))?;
        match &url {
            Some(address) => {
                let target = shields::safer_page(address).unwrap_or_else(|| address.clone());
                view.load_url(&target)?;
            }
            None if private => view.load_html(&HOME.replace("<body>", "<body class=\"private\">"))?,
            None => view.load_html(HOME)?,
        }
        let title = if private { "Incognito" } else { "New Tab" };
        self.tabs.push(Tab {
            id,
            view,
            title: title.into(),
            address: url.unwrap_or_default(),
            private,
            #[cfg(windows)]
            counter,
            last_blocked: 0,
        });
        self.select(id);
        Ok(())
    }

    fn select(&mut self, id: u32) {
        if !self.tabs.iter().any(|t| t.id == id) {
            return;
        }
        self.active = id;
        for tab in &self.tabs {
            let _ = tab.view.set_visible(tab.id == id);
        }
        self.resize();
        self.draw();
    }

    fn close(&mut self, id: u32) -> wry::Result<()> {
        let Some(index) = self.tabs.iter().position(|t| t.id == id) else { return Ok(()) };
        self.tabs.remove(index);
        if self.tabs.is_empty() {
            return self.open(None, false);
        }
        if self.active == id {
            let next = self.tabs[index.min(self.tabs.len() - 1)].id;
            self.select(next);
        } else {
            self.draw();
        }
        Ok(())
    }

    fn current(&mut self) -> Option<&mut Tab> {
        let active = self.active;
        self.tabs.iter_mut().find(|t| t.id == active)
    }

    fn resize(&mut self) {
        let _ = self.toolbar.set_bounds(area(&self.window, 0.0, Some(BAR)));
        let page = area(&self.window, BAR, None);
        if let Some(tab) = self.current() {
            let _ = tab.view.set_bounds(page);
        }
    }

    /// Asks the page where it is, which also catches changes made without loading.
    fn follow_address(&mut self) {
        let Some(tab) = self.current() else { return };
        let Ok(now) = tab.view.url() else { return };
        let now = shown(&now);
        if now != shown(&tab.address) {
            tab.address = now;
            self.draw();
        }
    }

    fn blocked_here(&self) -> u32 {
        #[cfg(windows)]
        return self.tabs.iter().find(|t| t.id == self.active).map(|t| t.counter.blocked.get()).unwrap_or(0);
        #[cfg(not(windows))]
        0
    }

    /// Redraws the shield's number when it has changed.
    fn follow_blocked(&mut self) {
        let now = self.blocked_here();
        if let Some(tab) = self.current()
            && tab.last_blocked != now
        {
            tab.last_blocked = now;
            self.draw();
        }
    }

    fn draw(&self) {
        let tabs: Vec<Value> =
            self.tabs.iter().map(|t| json!({ "id": t.id, "title": t.title, "private": t.private })).collect();
        let address = self.tabs.iter().find(|t| t.id == self.active).map(|t| shown(&t.address)).unwrap_or_default();
        let state = json!({
            "tabs": tabs, "active": self.active, "address": address, "maximized": self.window.is_maximized(),
            "shields": !self.shields_off.get(), "blocked": self.blocked_here(),
        });
        let _ = self.toolbar.evaluate_script(&format!("window.render && window.render({state})"));
    }

    fn toolbar_command(&mut self, text: &str) -> wry::Result<()> {
        let Ok(message) = serde_json::from_str::<Value>(text) else { return Ok(()) };
        let id = message["id"].as_u64().and_then(|n| u32::try_from(n).ok());
        match (message["cmd"].as_str().unwrap_or(""), id) {
            ("ready", _) => self.draw(),
            ("shields", _) => {
                self.shields_off.set(!self.shields_off.get());
                if let Some(tab) = self.current() {
                    tab.view.evaluate_script("location.reload()")?;
                }
                self.draw();
            }
            ("minimize", _) => self.window.set_minimized(true),
            ("maximize", _) => self.window.set_maximized(!self.window.is_maximized()),
            ("drag", _) => {
                let _ = self.window.drag_window();
            }
            ("new", _) => self.open(None, false)?,
            ("incognito", _) => self.open(None, true)?,
            ("select", Some(id)) => self.select(id),
            ("close", Some(id)) => self.close(id)?,
            ("go", _) => {
                let target = address::resolve(message["text"].as_str().unwrap_or(""));
                if let (Some(url), Some(tab)) = (target, self.current()) {
                    tab.view.load_url(&url)?;
                    let _ = tab.view.focus();
                }
            }
            (command @ ("back" | "forward" | "reload"), _) => {
                let script = match command {
                    "back" => "history.back()",
                    "forward" => "history.forward()",
                    _ => "location.reload()",
                };
                if let Some(tab) = self.current() {
                    tab.view.evaluate_script(script)?;
                }
            }
            _ => {}
        }
        Ok(())
    }

    /// For automated checks: writes what the window currently holds to a file.
    fn report(&self, path: &std::path::Path) {
        let tabs: Vec<Value> = self
            .tabs
            .iter()
            .map(|t| json!({ "title": t.title, "address": shown(&t.address), "active": t.id == self.active, "private": t.private }))
            .collect();
        let state = json!({ "tabs": tabs, "blocked": self.blocked_here(), "shields": !self.shields_off.get() });
        let _ = std::fs::write(path, state.to_string());
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let started = Instant::now();
    let event_loop = EventLoopBuilder::<Message>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new()
        .with_title("Karrot (Rust preview)")
        // No system title bar: the toolbar page draws the window buttons, as before.
        .with_decorations(false)
        .with_background_color((18, 18, 20, 255))
        .with_inner_size(LogicalSize::new(1320.0, 860.0))
        .with_min_inner_size(LogicalSize::new(640.0, 420.0))
        .build(&event_loop)?;

    let data = std::env::var_os("KARROT_RUST_DATA")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("LOCALAPPDATA").map(|p| std::path::PathBuf::from(p).join("KarrotRust")));
    let mut context = WebContext::new(data);

    let from_toolbar = proxy.clone();
    let toolbar = engine(WebViewBuilder::new_with_web_context(&mut context))
        .with_bounds(area(&window, 0.0, Some(BAR)))
        .with_html(toolbar_page())
        // The toolbar never leaves its own page.
        .with_navigation_handler(|target| target.starts_with("about:") || target.starts_with("data:text/html"))
        .with_ipc_handler(move |request| {
            let _ = from_toolbar.send_event(Message::FromToolbar(request.into_body()));
        })
        .build_as_child(&window)?;

    let mut browser =
        Browser { tabs: Vec::new(), toolbar, context, window, proxy, active: 0, next_id: 1, shields_off: Default::default() };
    // Web addresses given on the command line open in their own tabs.
    let links: Vec<String> = std::env::args().skip(1).filter(|a| address::is_allowed(a)).take(10).collect();
    if links.is_empty() {
        browser.open(None, false)?;
    } else {
        for link in links {
            browser.open(Some(link), false)?;
        }
    }

    let report = std::env::var_os("KARROT_RUST_REPORT").map(std::path::PathBuf::from);
    let mut first_page = None;

    event_loop.run(move |event, _, flow| {
        let tick = || ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(250));
        let result = match event {
            Event::NewEvents(StartCause::Init) => {
                *flow = tick();
                Ok(())
            }
            Event::NewEvents(StartCause::ResumeTimeReached { .. }) => {
                browser.follow_address();
                browser.follow_blocked();
                if let Some(path) = &report {
                    browser.report(path);
                }
                *flow = tick();
                Ok(())
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                *flow = ControlFlow::Exit;
                Ok(())
            }
            Event::WindowEvent { event: WindowEvent::Resized(_), .. } => {
                browser.resize();
                browser.draw();
                Ok(())
            }
            Event::UserEvent(message) => match message {
                Message::FromToolbar(text) if text.contains("\"quit\"") => {
                    *flow = ControlFlow::Exit;
                    Ok(())
                }
                Message::FromToolbar(text) => browser.toolbar_command(&text),
                Message::Redirect(id, url) => match browser.tabs.iter().find(|t| t.id == id) {
                    Some(tab) => tab.view.load_url(&url),
                    None => Ok(()),
                },
                Message::NewTab(url, private) => browser.open(Some(url), private),
                Message::Title(id, title) => {
                    if let Some(tab) = browser.tabs.iter_mut().find(|t| t.id == id) {
                        if !title.trim().is_empty() {
                            tab.title = title.chars().take(200).collect();
                        }
                    }
                    browser.draw();
                    Ok(())
                }
                Message::Loaded => {
                    if first_page.is_none() {
                        first_page = Some(started.elapsed());
                        if let Some(path) = &report {
                            let _ = std::fs::write(path.with_extension("start"), started.elapsed().as_millis().to_string());
                        }
                    }
                    browser.follow_address();
                    Ok(())
                }
            },
            _ => Ok(()),
        };
        if let Err(error) = result {
            eprintln!("Karrot: {error}");
        }
    });
}
