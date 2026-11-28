'use strict';
// Updates Karrot from its GitHub releases. Nothing is installed unless you say yes
// and the download matches the checksum published with the release.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { spawn } = require('child_process');

const REPO = 'yeeboein/karrot';
const API = `https://api.github.com/repos/${REPO}/releases/latest`;
const DOWNLOADS = `https://github.com/${REPO}/releases/download/`;
const PAGE = `https://github.com/${REPO}/releases/latest`;
const SUMS = 'SHA256SUMS.txt';
const MAX_BYTES = 600 * 1024 * 1024;

const parts = (version) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version))?.slice(1).map(Number) || null;

function isNewer(candidate, current) {
  const a = parts(candidate);
  const b = parts(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// The release file made for this kind of computer.
function pickAsset(assets, platform, arch) {
  const wanted = {
    win32: /^Karrot-Setup-[\d.]+\.exe$/,
    linux: arch === 'x64' ? /^Karrot-[\d.]+-linux-x86_64\.AppImage$/ : null,
    darwin: new RegExp(`^Karrot-[\\d.]+-mac-${arch === 'arm64' ? 'arm64' : 'x64'}\\.dmg$`),
  }[platform];
  return (wanted && assets.find((a) => wanted.test(a.name) && String(a.url).startsWith(DOWNLOADS))) || null;
}

function parseSums(text) {
  const sums = new Map();
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(\S+)$/i.exec(line.trim());
    if (m) sums.set(m[2], m[1].toLowerCase());
  }
  return sums;
}

// Returns null when there is nothing newer.
async function findUpdate(fetch, current, platform = process.platform, arch = process.arch) {
  const res = await fetch(API, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
  if (res.status === 404) return null; // no release yet
  if (!res.ok) throw new Error(`GitHub answered ${res.status}.`);
  const release = await res.json();
  if (!isNewer(release.tag_name, current)) return null;
  const assets = (release.assets || []).map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size }));
  const asset = pickAsset(assets, platform, arch);
  const sums = assets.find((a) => a.name === SUMS && String(a.url).startsWith(DOWNLOADS));
  return { version: String(release.tag_name).replace(/^v/, ''), asset, sums };
}

// Saves the file and returns its path, or throws and leaves nothing behind.
async function download(fetch, update, folder, onProgress = () => {}) {
  const { asset, sums } = update;
  if (!asset || !sums) throw new Error('This release has no verified download for this computer.');
  const list = await fetch(sums.url, { signal: AbortSignal.timeout(30000) });
  if (!list.ok) throw new Error('The list of checksums could not be downloaded.');
  const expected = parseSums(await list.text()).get(asset.name);
  if (!expected) throw new Error('The release does not list a checksum for this download.');

  const res = await fetch(asset.url, { signal: AbortSignal.timeout(20 * 60 * 1000) });
  if (!res.ok) throw new Error(`The download failed (${res.status}).`);
  const target = path.join(folder, path.basename(asset.name));
  const file = await fs.promises.open(target, 'w', 0o755);
  const hash = createHash('sha256');
  let size = 0;
  try {
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('The download is larger than expected.');
      hash.update(chunk);
      await file.write(chunk);
      onProgress(asset.size ? size / asset.size : 0);
    }
    await file.close();
    if (hash.digest('hex') !== expected) throw new Error('The download does not match its checksum, so it was deleted.');
  } catch (err) {
    await file.close().catch(() => {});
    await fs.promises.rm(target, { force: true });
    throw err;
  }
  return target;
}

// Starts the new version. Returns true if Karrot should now close.
async function install(file, { shell, app }) {
  if (process.platform === 'win32') {
    spawn(file, [], { detached: true, stdio: 'ignore' }).unref();
    return true;
  }
  if (process.platform === 'linux' && process.env.APPIMAGE) {
    const current = process.env.APPIMAGE;
    const next = `${current}.new`;
    await fs.promises.copyFile(file, next);
    await fs.promises.chmod(next, 0o755);
    await fs.promises.rename(next, current);
    app.relaunch({ execPath: current, args: [] });
    return true;
  }
  const problem = await shell.openPath(file);
  if (problem) throw new Error(problem);
  return false; // on a Mac, you drag the new Karrot into Applications
}

// The whole conversation with the user. `quiet` says nothing unless there is an update.
function createUpdater({ app, dialog, shell, fetch, getWindow, notify }) {
  let busy = false;
  const ask = async (options) => (await dialog.showMessageBox(getWindow(), { type: 'question', cancelId: 0, defaultId: 0, ...options })).response;

  return async function check({ quiet = false } = {}) {
    if (busy) return;
    busy = true;
    try {
      const update = await findUpdate(fetch, app.getVersion());
      if (!update) {
        if (!quiet) await ask({ buttons: ['OK'], message: `Karrot ${app.getVersion()} is up to date.` });
        return;
      }
      const automatic = !!update.asset && !!update.sums && app.isPackaged;
      const choice = await ask({
        buttons: ['Not now', automatic ? 'Download and install' : 'Open the download page'],
        message: `Karrot ${update.version} is available.`,
        detail: `You have ${app.getVersion()}. Your settings and bookmarks are kept.`,
      });
      if (choice !== 1) return;
      if (!automatic) { shell.openExternal(PAGE); return; }
      notify('Downloading the update…');
      let shown = 0;
      const file = await download(fetch, update, app.getPath('temp'), (share) => {
        if (share - shown >= 0.25 && share < 1) { shown = share; notify(`Downloading the update… ${Math.round(share * 100)}%`); }
      });
      const mac = process.platform === 'darwin';
      const ready = await ask({
        buttons: ['Later', mac ? 'Open it' : 'Install and close Karrot'],
        message: 'The update is downloaded and verified.',
        detail: mac ? 'Drag the new Karrot into Applications, replacing the old one.' : 'Karrot closes so the new version can be installed.',
      });
      if (ready === 1 && await install(file, { shell, app })) app.quit();
    } catch (err) {
      if (!quiet) await ask({ type: 'warning', buttons: ['OK'], message: 'Karrot could not update.', detail: err.message });
      else console.error('Update check failed:', err.message);
    } finally {
      busy = false;
    }
  };
}

module.exports = { createUpdater, findUpdate, download, pickAsset, parseSums, isNewer, REPO, DOWNLOADS, SUMS };
