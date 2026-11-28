# 🥕 Karrot

A private, highly customisable browser built on Chromium (through Electron), with ad and tracker
blocking, a browser-only VPN client and a Tor mode.

> **Read this first.** Karrot is not Tor Browser and does not give the same anonymity. Websites can
> still tell it apart from other Tor users. If your safety depends on being anonymous, use
> [Tor Browser](https://www.torproject.org/download/).

## Download

Get the newest version from [Releases](https://github.com/yeeboein/karrot/releases/latest).

| System | File |
| --- | --- |
| Windows (64-bit) | `Karrot-Setup-<version>.exe` |
| Linux (64-bit Intel/AMD) | `Karrot-<version>-linux-x86_64.AppImage` |
| Mac with Apple silicon | `Karrot-<version>-mac-arm64.dmg` |
| Mac with Intel | `Karrot-<version>-mac-x64.dmg` |

The builds are not signed by a paid certificate, and the Linux and Mac versions have not yet
been tried on real computers.

- **Windows:** if SmartScreen appears, choose **More info**, then **Run anyway**.
- **Linux:** make the file executable (`chmod +x Karrot-*.AppImage`), then run it. AppImages need
  FUSE 2 on some distributions.
- **Mac:** drag Karrot into Applications. macOS blocks it the first time; open
  **System Settings > Privacy & Security** and choose **Open Anyway**.

`SHA256SUMS.txt` in each release lists the checksum of every file.

## Updates

**Check for updates** is in the dropdown. Karrot also asks GitHub once at startup in normal mode
(turn off under **Settings > Updates**). It downloads only after you agree, and only runs a file
that matches the release's checksum. On Windows it starts the installer, a Linux AppImage replaces
itself, and on a Mac the download opens for you to drag into Applications. The checksum protects
against a damaged or altered download; it is not a signature, so updates are only as safe as the
GitHub account that publishes them.

## Run it

You need [Node.js](https://nodejs.org) (LTS). Then, in this folder:

```powershell
npm install
```

Download the Chromium engine (Electron):

```powershell
npx install-electron
```

```powershell
npm start
```

`npm run vpn` and `npm run tor` start directly in those modes. `npm test` runs the tests.

Chromium security fixes arrive through Electron, so update it often:
`npm install --save-dev electron@latest`.

## Build it yourself

`npm run fetch-tor` downloads the Tor Project's Expert Bundle for your system into `vendor/tor`
and checks it against the checksums in `tools/tor-checksums.json`. Then:

| System | Command |
| --- | --- |
| Windows | `npm run dist` |
| Linux | `npm run dist:linux` |
| Mac | `npm run dist:mac` |

Files are written to `dist/`. Pushing a tag such as `v0.4.0` makes GitHub build all of them
(`.github/workflows/build.yml`) and add them to the release of that name.

## Window

There is no system title bar. The window buttons sit beside the tabs, next to a **dropdown** with
Tor and VPN, new incognito window, bookmarks, import, extensions, zoom, settings and more. Drag
empty space in the tab row to move the window. With tabs at the side or bottom, a slim top strip
holds these instead. Windows 11's snap menu does not appear over the maximise button; dragging to
a screen edge and `Win`+arrow keys still snap.

## Memory and resizing

**Memory saver** (Settings > Memory saver) puts tabs you have not used for 5 minutes to sleep;
they reload when opened, keeping Back and Forward. Tabs playing sound, holding text you typed,
loading or open now stay awake, as do sites you list. A page can still lose other unsaved work,
such as a drawing or a game in progress. **Sleep other tabs now** is in the dropdown and each
tab's menu. In one test with 7 tabs, sleeping them took memory from 680 MB to 344 MB; the home
screen alone stayed near 200 MB, mostly the Chromium engine. Results vary with the sites.

The window blurs while you resize it. Change the strength or turn it off under **Settings >
Appearance**. Web pages are not blurred in Tor mode, nor are sign-in pages.

## Incognito

`Ctrl+Shift+N`, or the dropdown. Each incognito window has its own cookies and site data, kept in
memory and erased when it closes. Extensions are off and its tabs are never saved. Bookmarks you
add, files you download and home screen changes are kept. It does not hide your IP address: in VPN
or Tor mode, incognito windows use that same connection.

## Home screen

Click **Edit**, or right-click the background.

- **Widgets ▾** lists 771 ready-made widgets made from 61 kinds, with search and categories. Drag
  one onto the screen, or click it. All widgets work on your computer; none needs a server.
  Search widgets (such as "Search YouTube") only contact their site when you search.
- **Click empty space** to add a bookmark there. Choose exactly where you clicked or the grid,
  which of nine points of the icon sits on that spot, and whether to centre it across or down.
- **Drag** anything. Onto another item reorders it; onto empty space places it freely (or in the
  grid, if you prefer). Centre lines and neighbours guide you. **Nothing can overlap:** an item
  moves to the nearest clear spot, including after the window changes size. If there is no room on
  screen, the page scrolls.
- **✎** edits one item: position, centring, size, look, shape, font, colours, tilt and more. Arrow
  keys nudge it. **✕** removes it. In the grid, an app cannot grow past its space.
- **Customise** is searchable, with 20 one-click looks, 320 gallery wallpapers (plus built-in ones,
  your own gradient or photo) and more than 100 settings for layout and centring, heading, search
  bar, text, wallpaper effects, icons, widgets, dock and motion.
- Apps show their site's own icon. Karrot asks each pinned site for it, once; turn this off with
  **Settings > Home screen > Show site icons on apps**. It is not automatic in Tor mode.

You can also add the current page with the **+** button in the toolbar (`Ctrl+D`).
Right-click a tab to **pin** it. Pinned tabs return next time and load when you open them.

## Bookmarks and import

`Ctrl+B` bookmarks a page. `Ctrl+Shift+B` opens the library. **Import** brings bookmarks from
Chrome, Edge, Brave, Vivaldi, Chromium or Opera, or from any browser's exported HTML file, and
can add that browser's extensions again from the Chrome Web Store. It reads only the bookmarks file
and extension manifests. **Passwords, cookies, history and extension settings are not imported**,
and Karrot cannot sign in to Chrome sync.

## Google

**Block Google tracking** is on by default (control centre, or Settings > Ad and tracker blocking
and Privacy).

- Google is blocked in the background and inside other websites: analytics, ads, fonts, maps,
  embedded YouTube and reCAPTCHA. Some sites, and some sign-in forms, need those. Turn Shields off
  for that site to allow them.
- Google pages you open yourself work. Known analytics, ad and logging addresses are blocked on
  them. **This is not zero tracking:** Google still receives what you do on its pages, your IP
  address on a normal connection, and your account activity if signed in.
- YouTube's watch statistics are blocked too, so watch history may not update.
- **Signing in to a Google account may be refused** ("This browser or app may not be secure").
  Google decides which browsers may sign in. Karrot leaves the sign-in page untouched and does not
  disguise itself to get past this; it offers to open sign-in in your usual browser.
- Google sites are told Karrot's true name: Karrot, with its Chromium and Electron versions
  (**Settings > Search**, on by default, not used in Tor mode). This is not a sign-in fix.
- The default home screen has no Google or YouTube apps. Extensions are off until you turn them
  on, and are not checked for updates while this setting is on.
- Karrot is not ungoogled-chromium: its engine is the one in Electron, unchanged. The domain list
  is in `src/main/google.js` and may not be complete.

## Extensions

Extensions are off by default: turn on **Settings > Extensions** and restart. Then open the Chrome Web Store from the dropdown and press **Add to Karrot**. Toolbar buttons and popups
work; right-click a button for its menu. Support comes from
[electron-chrome-extensions](https://github.com/samuelmaddock/electron-browser-shell) (both
libraries are pinned, because Karrot uses parts of them that may change).

- **Proton Pass 1.44.0:** its popup opens, and **Sign in with Proton** opens Proton's sign-in
  page, which can message the extension. Signing in, autofill and saving have **not** been tested.
- **RoGold 2.1.0:** its popup, background script, saved settings and Roblox styling worked while
  signed out. Signed-in features have not been tested, and its network rules may not apply.
- Karrot fixes two problems in the extension library (`tools/patch_extensions.js`, applied by
  `npm install`): extensions using `browser` now get the working features, and website
  permissions are matched as Chrome does. New access asks you first.
- Not every extension works. Ones that block or change network requests, including most ad
  blockers, **do not work**, because Karrot's own blocker handles requests. Old "Manifest V2"
  extensions cannot be installed.
- Normal windows only. Extensions are **off in VPN and Tor modes**, because their downloads would
  go around the protected connection, and off in incognito.
- With extensions allowed, the browsing session must be saved on disk while Karrot runs. Unless
  you keep cookies, website data is wiped when Karrot closes and again at the next start. Turn
  **Settings > Extensions** off to keep everything in memory.
- When extensions are installed, Google is asked for their updates.
- Extensions can read the pages you visit. Only add ones you trust.

## Logo

Pick from 200 logos in **Settings > Logo**; #16, a plain orange and green carrot on navy, is the default. The choice changes the window,
taskbar and in-app icon. The desktop shortcut and `Karrot.exe` keep the default, which comes from
`build/icon.png`. To regenerate the set, run `python tools/make_logos.py`.

## Themes and styles

Open **Settings > Theme studio**.

- **Themes:** 11 built in, including frost, synthwave, retro and paper.
- **Styles:** sleek, glass, flat, pill, neon, retro, terminal and minimal, which mix with any colours.
- **Your own:** change any colour, font or size, set any CSS gradient as the background, and write
  theme CSS for the toolbar, home screen and settings.
- **Share:** save the look under a name, export it as a file, or import someone else's.

Theme CSS cannot load anything from the internet, and themes never touch websites. To restyle
websites, use **Settings > Page tweaks**. CSS in an imported theme can still change how Karrot's
own controls look, so only import themes from people you trust.

Styles and your own CSS can conflict with each other; **Custom interface CSS** is not part of a
theme and stays when you switch.

## Control centre

The sliders button (`Ctrl+Shift+K`) has per-site shields and JavaScript, the ad and tracker
blockers, HTTPS-only mode, the connection switch, your search engine, themes and tab position.

## Search engine and browser identity

Pick Google, DuckDuckGo, Bing, Brave Search, Startpage, Ecosia, Yahoo, Qwant, Kagi, Mojeek or your
own. Under **Settings > Search**, "Websites see Karrot as" can be Chrome, Edge, Firefox or Safari.
This only changes the name sent to sites; the engine is always Chromium, and some sites may behave
differently.

## Ad and tracker blocking

Karrot starts with a small built-in list. For much wider coverage, open Settings and press
**Update filter lists**, which downloads EasyList, EasyPrivacy and Peter Lowe's list (you can
change them). Karrot uses their domain rules only. It does not run their element or script rules,
so it is not as thorough as uBlock Origin; for example, it will not remove YouTube video ads.

## VPN

Karrot does **not** come with VPN servers. It has a VPN client that sends only the browser's
traffic through a provider you already have. Choose one in **Settings > VPN and Tor**, then pick
**VPN** in the control centre.

| Type | What you need |
| --- | --- |
| `mullvad` (default) | A Mullvad account, with the Mullvad app connected |
| `wireguard` | A `.conf` file from any WireGuard provider, and [wireproxy](https://github.com/pufferffish/wireproxy) |
| `proxy` | A SOCKS5, HTTP or HTTPS proxy that needs no password |

A connected Mullvad app already covers your whole PC; Karrot's `mullvad` mode adds a guarantee
that the browser stops if its proxy becomes unreachable.

## Tor

Pick **Tor** in the dropdown or the control centre. The installer includes the Tor Project's own
Tor, so nothing else is needed. If Tor Browser (port 9150) or a tor service (9050) is already
running, Karrot uses that instead. Bridges go in **Settings > VPN and Tor**; the included
`lyrebird` handles obfs4 and similar. Update Karrot's copy of Tor regularly: replace `vendor\tor`
with a newer Expert Bundle and rebuild.

## How VPN and Tor modes protect you

- Switching modes restarts the browser, so modes never share cookies or connections.
- The proxy is set before the first tab opens, with no direct fallback.
- Requests stay blocked until the connection is ready and, by default, checked with
  `check.torproject.org`.
- Chromium's own name lookups are disabled.
- The browser profile is a temporary folder.

Tor mode also turns off WebRTC, device permissions, user scripts and custom website CSS, rounds the
page size, and does not restore pinned tabs.

## What is saved to disk

Your settings, including the home screen (with its notes and to-dos), pinned tabs, wallpaper photo
and per-site exceptions; downloaded filter lists; user scripts; and Tor's own data folder. All are
in `%APPDATA%\Karrot`. In Tor mode, anything you change on the home screen is also saved, but tabs
and history are not. Cookies are kept only if you turn that on.

## Customising further

Everything is in **Settings** (`Ctrl+,`): colours, fonts, corner radius, spacing, tab and toolbar
position, toolbar buttons and their order, keyboard shortcuts, privacy switches, and your own CSS
for the interface, home screen or any website. You can export and import settings. Import never
changes program paths, VPN servers or whether user scripts run.

Interface CSS selectors include `#tabbar`, `.tab`, `.tab.active`, `.tab.pinned`, `#toolbar`,
`#omnibox`, `#address`, `#content`, `#panel`, and buttons such as `#btn-back`.

User scripts: turn on **Run user scripts**, click **Open scripts folder** and add `.user.js` files
with `// @match` lines. They get the same access as the page, so only add ones you trust.

## Limits

- Fingerprinting protection is best effort. Web workers and determined scripts can get around it.
- Third-party detection uses a shortened list of domain suffixes.
- No saved passwords, history or sync. Extension support is partial (see Extensions).
- Popups open as tabs without a link to the opening page, so some "sign in with" buttons will not
  work.
- With an external Tor or a VPN, a new identity may keep the same route.

## Layout of the code

```
src/main/     startup, tabs, blocking, VPN, Tor, settings
src/preload/  the narrow bridges between pages and the app
src/ui/       tabs, toolbar and control centre
vendor/tor/   Tor, from the Tor Project (see its docs folder for licences)
src/pages/    home screen, library, settings and error pages
test/         tests for the parts that do not need a window
build/        app icon
```
