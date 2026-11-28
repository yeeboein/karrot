'use strict';
// Downloads the Tor Project's Expert Bundle for this computer into vendor/tor, and
// refuses it unless it matches the checksum written here.
//   node tools/fetch_tor.js [platform-arch]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');

const VERSION = '16.0.3';
const BUNDLES = require('./tor-checksums.json');

(async () => {
  const [platform, arch] = (process.argv[2] || `${process.platform}-${process.arch}`).split('-');
  const system = { win32: 'windows', linux: 'linux', darwin: 'macos' }[platform];
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[arch];
  const name = `tor-expert-bundle-${system}-${cpu}-${VERSION}.tar.gz`;
  const expected = BUNDLES[name];
  if (!expected) throw new Error(`No Tor package is listed for ${platform}-${arch}.`);

  const res = await fetch(`https://dist.torproject.org/torbrowser/${VERSION}/${name}`);
  if (!res.ok) throw new Error(`Tor download failed: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) throw new Error(`Checksum mismatch for ${name}`);

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'karrot-tor-'));
  fs.writeFileSync(path.join(temp, 'bundle.tar.gz'), bytes);
  fs.mkdirSync(path.join(temp, 'out'));
  execFileSync('tar', ['-xzf', 'bundle.tar.gz', '-C', 'out'], { cwd: temp });
  const target = path.join(__dirname, '..', 'vendor', 'tor');
  fs.rmSync(target, { recursive: true, force: true });
  // The program and its libraries go at the top, with the map data and licences beside them.
  fs.cpSync(path.join(temp, 'out', 'tor'), target, { recursive: true, verbatimSymlinks: true });
  for (const folder of ['data', 'docs']) {
    const from = path.join(temp, 'out', folder);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(target, folder), { recursive: true });
  }
  fs.rmSync(temp, { recursive: true, force: true });
  console.log(`Tor ${VERSION} for ${platform}-${arch} is in vendor/tor (checksum verified).`);
})().catch((err) => { console.error(err.message); process.exit(1); });
