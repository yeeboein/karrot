'use strict';
// Browser-only VPN: sends Karrot's traffic through a provider the user already has.
// It does not provide VPN servers of its own.
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { probeSocks } = require('./tor');

const WIREPROXY_PORT = 9260;
const MULLVAD = { scheme: 'socks5', host: '10.64.0.1', port: 1080 };

// Returns the proxy Chromium should use. Throws a readable message if setup is incomplete.
function resolveEndpoint(config) {
  if (config.type === 'mullvad') return { ...MULLVAD };
  if (config.type === 'wireguard') return { scheme: 'socks5', host: '127.0.0.1', port: WIREPROXY_PORT };
  const host = config.proxyHost.trim();
  if (!/^([a-z0-9-]+(\.[a-z0-9-]+)*|\[[0-9a-f:]+\])$/i.test(host)) {
    throw new Error('Enter a valid proxy host in Settings > VPN and Tor.');
  }
  return { scheme: config.proxyScheme, host, port: config.proxyPort };
}

const proxyRule = ({ scheme, host, port }) => `${scheme}://${host}:${port}`;

function probeTcp(port, host, timeout = 4000) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeout, () => done(false));
    socket.once('error', () => done(false));
    socket.once('connect', () => done(true));
  });
}

// WGConfig points at the user's file, so the private key is never copied.
const buildWireproxyConfig = (wireguardConfig) =>
  `WGConfig = ${wireguardConfig}\n\n[Socks5]\nBindAddress = 127.0.0.1:${WIREPROXY_PORT}\n`;

class VpnController extends EventEmitter {
  constructor({ dataDir, config }) {
    super();
    this.dataDir = dataDir;
    this.config = config;
    this.child = null;
  }

  async start() {
    const endpoint = resolveEndpoint(this.config);
    if (this.config.type === 'wireguard') {
      await this.launchWireproxy();
      return endpoint;
    }
    const up = endpoint.scheme === 'socks5'
      ? await probeSocks(endpoint.port, endpoint.host, 4000)
      : await probeTcp(endpoint.port, endpoint.host);
    if (!up) {
      throw new Error(this.config.type === 'mullvad'
        ? 'Mullvad is not reachable. Open the Mullvad app, press Connect, then restart Karrot.'
        : `The proxy ${endpoint.host}:${endpoint.port} is not answering.`);
    }
    return endpoint;
  }

  async launchWireproxy() {
    const { wireproxyPath, wireguardConfig } = this.config;
    if (!wireproxyPath || !fs.existsSync(wireproxyPath)) {
      throw new Error('Set the path to wireproxy.exe in Settings > VPN and Tor.');
    }
    if (!wireguardConfig || !fs.existsSync(wireguardConfig)) {
      throw new Error('Set the path to your WireGuard .conf file in Settings > VPN and Tor.');
    }
    if (await probeSocks(WIREPROXY_PORT)) {
      throw new Error(`Port ${WIREPROXY_PORT} is already in use. Close the leftover wireproxy.exe.`);
    }
    fs.mkdirSync(this.dataDir, { recursive: true });
    const file = path.join(this.dataDir, 'wireproxy.conf');
    fs.writeFileSync(file, buildWireproxyConfig(wireguardConfig));
    const child = spawn(wireproxyPath, ['-c', file], { windowsHide: true, stdio: 'ignore' });
    this.child = child;
    let failure = null;
    child.on('error', (err) => { failure = err.message; });
    child.on('exit', (code) => {
      failure = `wireproxy exited with code ${code}. Check your WireGuard file.`;
      this.child = null;
      this.emit('exit');
    });
    for (let i = 0; i < 40 && !failure; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (!failure && await probeSocks(WIREPROXY_PORT)) return;
    }
    this.stop();
    throw new Error(failure || 'wireproxy did not start in time.');
  }

  stop() {
    this.child?.removeAllListeners('exit');
    this.child?.kill();
    this.child = null;
  }
}

module.exports = { VpnController, resolveEndpoint, proxyRule, buildWireproxyConfig, MULLVAD };
