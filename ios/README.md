# Karrot for iPhone

A private browser for iPhone, written in Swift with SwiftUI. It uses Apple's own web engine (WebKit),
because iOS does not allow any other browser engine, and it takes its ad and tracker lists, themes and
search engines from the desktop app.

## What it does

- Tabs, private tabs, a bottom address bar, bookmarks, find in page, share, and downloads that are saved
  in Karrot's folder in the Files app.
- Ad and tracker blocking built into the web engine, tracking tags removed from links, secure
  connections only (HTTPS), pop-up blocking, and protections against fingerprinting.
- **Hide my IP**: every page goes through Tor. If Tor is not connected, pages do not load; nothing falls
  back to a normal connection. Needs the "with Tor" build and iOS 17 or later.
- Websites can ask to open other apps, and you are always asked first.
- Themes, an accent colour, a clock and your own app tiles on the home screen.

## What it does not do

- No Chrome extensions: iOS only allows its own web engine.
- Not the default browser: Apple only gives that to apps it has approved.
- No adult-site filter yet.
- Tor on iPhone is untested on a real device. WebKit's Tor routing needs iOS 17, and iOS 18 has
  reported problems with it, so treat "Hide my IP" as experimental until you have tried it.

## Getting the app

The IPA files are built on GitHub (Actions > "iPhone app" > the latest run > Artifacts):

- `Karrot-iPhone-with-Tor`: with Tor (needs the newest Xcode on the build machine).
- `Karrot-iPhone-without-Tor`: always builds.

They are **not signed**. Install one with a sideloading tool such as AltStore or Sideloadly, which signs
it with your own Apple ID. With a free Apple ID the app stops opening after 7 days and has to be
installed again. With a paid Apple Developer account, the signing lasts a year.

## Building it yourself

On a Mac with Xcode and [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`):

```sh
sh ios/build.sh core    # or: sh ios/build.sh tor
```

This leaves `ios/Karrot-core.ipa` (or `Karrot-tor.ipa`). The blocking lists, themes, search engines and
icon are made from the desktop app's own data.
