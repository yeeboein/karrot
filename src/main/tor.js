'use strict';
// Finds an already running Tor SOCKS proxy, or launches a tor executable.
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

const MANAGED_PORT = 9250;
const EXTERNAL_PORTS = [9150, 9050]; // Tor Browser, tor service

// True only if something on the port answers a SOCKS5 greeting.
// This does not prove it is Tor; the caller verifies that separately.
function probeSocks(port, host = '127.0.0.1', timeout = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeout, () => done(false));
    socket.once('error', () => done(false));
    socket.once('connect', () => socket.write(Buffer.from([5, 1, 0])));
    socket.once('data', (d) => done(d.length >= 2 && d[0] === 5 && d[1] === 0));
  });
}

function findTorBinary(configured, appRoot, env = process.env) {
  const exe = process.platform === 'win32' ? 'tor.exe' : 'tor';
  if (configured) return fs.existsSync(configured) ? configured : null;
  const candidates = [path.join(appRoot, 'vendor', 'tor', exe)];
  if (process.platform === 'win32') {
    const inBrowser = ['Tor Browser', 'Browser', 'TorBrowser', 'Tor', exe];
    for (const base of [
      env.USERPROFILE && path.join(env.USERPROFILE, 'Desktop'),
      env.USERPROFILE && path.join(env.USERPROFILE, 'OneDrive', 'Desktop'),
      env.LOCALAPPDATA, env.ProgramFiles,
    ]) {
      if (base) candidates.push(path.join(base, ...inBrowser));
    }
  } else {
    candidates.push('/usr/bin/tor', '/usr/local/bin/tor', '/opt/homebrew/bin/tor');
  }
  return candidates.find((c) => fs.existsSync(c)) || null;
}

// Files that come with the Tor package Karrot includes, when they are beside tor.exe.
function bundledExtras(binary) {
  const lyrebird = process.platform === 'win32' ? 'lyrebird.exe' : 'lyrebird';
  const folder = path.dirname(binary);
  const present = (...parts) => fs.existsSync(path.join(folder, ...parts));
  return {
    geoip: present('data', 'geoip') ? path.join(folder, 'data', 'geoip') : '',
    geoip6: present('data', 'geoip6') ? path.join(folder, 'data', 'geoip6') : '',
    // A relative path, because Tor cannot take one with spaces here. It runs from this folder.
    transportPlugin: present('pluggable_transports', lyrebird)
      ? `obfs4,meek_lite,webtunnel,snowflake exec pluggable_transports/${lyrebird}` : '',
  };
}

function buildTorArgs({ dataDir, torrcPath, port, bridges = [], transportPlugin = '', pid, geoip = '', geoip6 = '' }) {
  const args = [
    '-f', torrcPath,
    '--SocksPort', `127.0.0.1:${port}`,
    '--DataDirectory', dataDir,
    '--ClientOnly', '1',
    '--Log', 'notice stdout',
    // tor exits by itself if the browser dies.
    '__OwningControllerProcess', String(pid),
  ];
  if (geoip) args.push('--GeoIPFile', geoip);
  if (geoip6) args.push('--GeoIPv6File', geoip6);
  const lines = bridges.map((b) => b.trim().replace(/^bridge\s+/i, '')).filter(Boolean);
  if (lines.length) {
    args.push('--UseBridges', '1');
    for (const line of lines) args.push('--Bridge', line);
    if (transportPlugin) args.push('--ClientTransportPlugin', transportPlugin);
  }
  return args;
}

class TorController extends EventEmitter {
  constructor({ dataDir, appRoot, config }) {
    super();
    this.dataDir = dataDir;
    this.appRoot = appRoot;
    this.config = config;
    this.child = null;
    this.port = null;
  }

  status(state, message, progress) {
    this.emit('status', { state, message, progress });
  }

  // The proxy port is fixed before Chromium starts, so it is known ahead of bootstrap.
  async pickPort() {
    const { source, externalPort } = this.config;
    if (source === 'external') return externalPort;
    if (source === 'auto') {
      for (const port of [...new Set([externalPort, ...EXTERNAL_PORTS])]) {
        if (await probeSocks(port)) return port;
      }
    }
    return MANAGED_PORT;
  }

  async startOn(port) {
    if (port !== MANAGED_PORT) {
      if (!(await probeSocks(port))) {
        throw new Error(`No SOCKS5 proxy is answering on 127.0.0.1:${port}. Start Tor, then restart Karrot.`);
      }
      this.port = port;
      return port;
    }
    const binary = findTorBinary(this.config.binaryPath, this.appRoot);
    if (!binary) {
      throw new Error('Tor was not found. Open Tor Browser, or set the path to the tor program in Settings > VPN and Tor.');
    }
    return this.launch(binary);
  }

  async launch(binary) {
    // Never adopt an unknown process that already owns our port.
    if (await probeSocks(MANAGED_PORT)) {
      throw new Error(`Port ${MANAGED_PORT} is already in use. Close the other program (or a leftover tor.exe).`);
    }
    fs.mkdirSync(this.dataDir, { recursive: true });
    const torrcPath = path.join(this.dataDir, 'torrc');
    fs.writeFileSync(torrcPath, '');
    const extras = bundledExtras(binary);
    const args = buildTorArgs({
      dataDir: this.dataDir, torrcPath, port: MANAGED_PORT, pid: process.pid,
      geoip: extras.geoip, geoip6: extras.geoip6,
      bridges: this.config.bridges, transportPlugin: this.config.transportPlugin || extras.transportPlugin,
    });

    return new Promise((resolve, reject) => {
      let settled = false;
      let buffer = '';
      let lastWarning = '';
      // On Linux the bundled Tor finds its libraries beside itself.
      const env = process.platform === 'linux'
        ? { ...process.env, LD_LIBRARY_PATH: [path.dirname(binary), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') }
        : process.env;
      const child = spawn(binary, args, { windowsHide: true, cwd: path.dirname(binary), env });
      this.child = child;
      const fail = (message) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.stop();
        reject(new Error(message));
      };
      const timer = setTimeout(() => fail(`Tor did not finish connecting in time. ${lastWarning}`.trim()), 180000);

      child.stdout.on('data', (chunk) => {
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop();
        for (const line of lines) {
          if (/\[(warn|err)\]/.test(line)) lastWarning = line.replace(/^.*?\[(warn|err)\]\s*/, '');
          const m = line.match(/Bootstrapped (\d+)%[^:]*:\s*(.*)/);
          if (!m) continue;
          const progress = Number(m[1]);
          this.status('connecting', m[2], progress);
          if (progress === 100 && !settled) {
            settled = true;
            clearTimeout(timer);
            this.port = MANAGED_PORT;
            resolve(MANAGED_PORT);
          }
        }
      });
      child.stderr.on('data', () => {});
      child.on('error', (err) => fail(`Could not start Tor: ${err.message}`));
      child.on('exit', (code) => {
        this.child = null;
        if (!settled) fail(`Tor exited with code ${code}. ${lastWarning}`.trim());
        else this.emit('exit');
      });
    });
  }

  stop() {
    if (this.child) this.child.kill();
    this.child = null;
  }
}

module.exports = { TorController, probeSocks, findTorBinary, buildTorArgs, MANAGED_PORT, EXTERNAL_PORTS };
