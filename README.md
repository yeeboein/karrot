# Karrot in Rust (preview)

An early rewrite of Karrot. The window and tabs are written in Rust; web pages are drawn by the
system web view (WebView2, from Microsoft, on Windows). **It is not a replacement for Karrot
yet.** For the full browser, use the `main` branch.

## What works (tested on Windows)

- Tabs, popups opening as tabs, back, forward and reload
- An address bar that follows the current page, with DuckDuckGo search
- Incognito tabs, kept apart from normal cookies
- Karrot's look: tab row with its own window buttons, toolbar and home screen
- Websites cannot send commands to the app; only the toolbar can

## What is missing

Ad, tracker and Google blocking; Tor and VPN; the privacy, header and fingerprint protections;
extensions and the Chrome Web Store; settings, themes and logos; the editable home screen and
widgets; bookmarks and import; Karrot Plugins; memory saver; updates; keyboard shortcuts of its
own; and installers. **Do not use it where privacy matters.** WebView2 is Microsoft's component
and has its own diagnostics and settings.

Linux and macOS have not been built or tried. There they would use WebKit, not Chromium.

## Speed

In a small test on one Windows PC (5 starts, loading example.com, fresh profiles):

| | Start to page shown (median) | Memory with that page |
| --- | --- | --- |
| This preview | 861 ms | about 112 MB |
| Karrot 0.5.0 | 919 ms | about 177 MB |

Startup is about the same. The memory figures are not like for like: this preview does far less.
Websites do not load hundreds of times faster, because a browser engine does that work.

## Build

Install [Rust](https://rustup.rs). On Windows also install the Microsoft C++ Build Tools with a
Windows SDK. Then:

```
cargo test
cargo run --release
```
