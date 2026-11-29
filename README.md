# Karrot in Rust (preview)

An early rewrite of Karrot. The window and tabs are written in Rust; web pages are drawn by the
system web view (WebView2, from Microsoft, on Windows). **It is not a replacement for Karrot
yet.** For the full browser, use the [`electron` branch](https://github.com/yeeboein/karrot/tree/electron).

## What works (tested on Windows)

- Tabs, popups opening as tabs, back, forward and reload
- An address bar that follows the current page, with DuckDuckGo search
- Incognito tabs, kept apart from normal cookies
- Karrot's look: tab row with its own window buttons, toolbar and home screen
- Websites cannot send commands to the app; only the toolbar can

### Everyday use

- **Bookmarks:** the star or `Ctrl+D`; search, open and delete them in the Bookmarks panel
- **Import** bookmarks from Chrome, Edge, Brave, Vivaldi or Chromium. Only the bookmarks file is
  read: no passwords, cookies or history.
- **Settings:** search engine, shields, and reopening your tabs (off unless you turn it on; it
  saves addresses on this computer, never incognito ones, and turning it off deletes them)
- **Download warnings** before saving programs, scripts and other risky file types, or anything
  sent without encryption. "No" is selected. This looks at the file name and address only; it
  does not scan files for malware.
- **Shortcuts:** `Ctrl+T`, `Ctrl+W`, `Ctrl+Shift+T`, `Ctrl+Shift+N`, `Ctrl+L`, `Ctrl+D`,
  `Ctrl+Shift+B`, `Ctrl+,`, `Ctrl+Tab`, `Ctrl+1`-`9` and `Esc` to close a panel. Their mapping
  has unit tests, but they have not been tried with real key presses.

Panels are drawn by the toolbar, which covers the page while one is open, so websites never get
a way into settings or bookmarks.

### Protections

- **Ads, trackers and Google:** Karrot's lists are applied to pages, frames and background
  workers. Google is blocked inside other sites; Google pages you open still load, without their
  known analytics and logging. In tests, tagged requests that should be blocked never reached
  the network.
- **Local network:** websites cannot reach this computer or your home network.
- **HTTPS** for pages, and known tracking parameters removed from addresses
- Global Privacy Control and Do Not Track are sent
- Camera, microphone, location, notifications and other permissions are refused (camera and
  location were tested)
- Password saving and form autofill are turned off, and the engine's tracking prevention is
  set to strict

The shield button turns Karrot's lists off. The engine's tracking prevention stays on, and local
network blocking cannot be turned off. The shield's number counts only what Karrot blocked; the
engine blocks some requests before Karrot sees them. There is no continue-over-HTTP option, no
per-site setting and no downloadable filter lists yet. WebRTC is restricted by an engine option
that has not been leak-tested.

## What is missing

Tor and VPN; Karrot's own third-party cookie, referrer and fingerprinting controls; most of
Karrot's settings; themes and logos; the editable home screen and widgets; extensions and the
Chrome Web Store; pinned tabs; Karrot Plugins; memory saver; updates; default browser support;
and installers. **Do not rely on it where privacy
matters.** WebView2 is Microsoft's component and may contact Microsoft; its traffic has not been
audited.

It builds only for Windows so far. The protections are not written for other systems, so the
build stops there rather than make an unprotected browser.

## Speed

In a small test on one Windows PC (5 starts, loading example.com, fresh profiles):

| | Start to page shown (median) | Memory with that page |
| --- | --- | --- |
| This preview | 861 ms | about 112 MB |
| Karrot 0.5.0 | 919 ms | about 177 MB |

These were measured before the protections were added. Startup was about the same. The memory figures are not like for like: this preview does far less.
Websites do not load hundreds of times faster, because a browser engine does that work.

## Build

Install [Rust](https://rustup.rs). On Windows also install the Microsoft C++ Build Tools with a
Windows SDK. Then:

```
cargo test
cargo run --release
```

`node tools/make_lists.js <main Karrot folder>` regenerates `src/lists.rs`.
