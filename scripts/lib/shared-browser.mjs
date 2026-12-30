/* One test Chrome for every session on this machine.

   connectSharedChrome() returns a normal Playwright Browser that is connected to a Chrome other
   sessions may be using too. Each job makes its own context (browser.newContext()), which opens its
   own window with its own cookies and storage. browser.close() closes only the caller's contexts
   and disconnects; Chrome keeps running for the others.

     import { connectSharedChrome } from '../scripts/lib/shared-browser.mjs';
     const browser = await connectSharedChrome();
     const page = await (await browser.newContext()).newPage();
     ...
     await browser.close();

   Use launchPlacedChrome() (launch-chrome.mjs) instead for work that cannot share: performance or
   frame-timing measurements, heavy 3D, other launch flags or a debugging port, a visible window,
   a persistent profile or extension, crash and memory tests.

   How it works. The first caller starts a small background host (this file with --host). The host
   owns the browser and listens on a named pipe; the pipe name is also the lock, so two hosts for
   one Playwright version cannot exist. Every client holds a pipe connection open for as long as it
   uses the browser, and Windows closes it even when the client is killed, so nothing leaks. The host
   closes Chrome and exits 60 seconds after the last client leaves. If Chrome dies, the host exits
   and the next caller starts a new one; pages open at that moment are lost for every client.

   Playwright only connects between equal major.minor versions, so that is part of the pipe name:
   repos on different Playwright releases get different shared browsers. The window is always offscreen
   and muted. Off Windows, or when sharing fails, the caller gets its own browser and a warning.

   Shared does not mean unlimited: contexts are isolated, the GPU, CPU and browser process are not. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchPlacedChrome, offscreenArgs } from './launch-chrome.mjs';

const SELF = fileURLToPath(import.meta.url);
const IDLE_MS = Number(process.env.SHARED_BROWSER_IDLE_MS) || 60_000;
const START_TIMEOUT_MS = 30_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// playwright-core as `near` (a file or package path), the calling script, the current folder or this file would load it
function findPlaywright(near) {
  for (const base of [near, process.argv[1], join(process.cwd(), 'package.json'), SELF]) {
    if (!base) continue;
    const req = createRequire(pathToFileURL(base));
    for (const from of [() => createRequire(req.resolve('playwright')), () => req]) {
      try {
        const entry = from().resolve('playwright-core');
        return { entry, version: createRequire(entry)('playwright-core/package.json').version };
      } catch { /* try the next place */ }
    }
  }
  throw new Error('playwright or playwright-core is not installed here');
}

const loadChromium = (entry) => createRequire(entry)(entry).chromium;

function pipeName(version) {
  const user = createHash('sha256').update(os.homedir().toLowerCase()).digest('hex').slice(0, 12);
  // patch releases can talk to each other; prereleases keep their full version
  const compatible = version.includes('-') ? version : version.split('.').slice(0, 2).join('.');
  return `\\\\.\\pipe\\harness-shared-browser-${user}-${compatible}`;
}

/* ---------- client ---------- */

// one attempt: the open lease and the browser's address, 'absent' when there is no host, or null when
// the host is shutting down and will be gone in a moment
function lease(pipe, timeout) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(pipe);
    let text = '';
    const timer = setTimeout(() => { socket.destroy(); reject(new Error('the shared browser host did not answer')); }, timeout);
    const gone = (err) => { clearTimeout(timer); resolve(err?.code === 'ENOENT' ? 'absent' : null); };
    socket.setEncoding('utf8');
    socket.on('error', gone);
    socket.on('close', () => gone());
    socket.on('data', (chunk) => {
      text += chunk;
      if (!text.includes('\n')) return;
      clearTimeout(timer);
      const reply = JSON.parse(text);
      if (reply.error) { socket.destroy(); reject(new Error(reply.error)); } else resolve({ socket, ws: reply.ws });
    });
  });
}

async function share({ entry, version }) {
  const pipe = pipeName(version);
  const deadline = Date.now() + START_TIMEOUT_MS;
  let startedAt = 0;
  let failures = 0;
  while (Date.now() < deadline) {
    const got = await lease(pipe, deadline - Date.now());
    if (got?.ws) {
      try {
        const browser = await loadChromium(entry).connect(got.ws, { timeout: 10_000 });
        browser.on('disconnected', () => got.socket.destroy());
        // the lease lasts as long as this process, but never keeps it running
        got.socket.unref();
        return browser;
      } catch (err) {
        // Chrome may have died between the host's answer and this connection: try its replacement
        got.socket.destroy();
        failures += 1;
        if (failures === 3) throw err;
      }
    }
    if (got === 'absent' && Date.now() - startedAt > 5_000) {
      startedAt = Date.now();
      // --start exits at once, so the host has no live parent: closing the calling script's
      // process tree never takes the browser away from other sessions
      spawn(process.execPath, [SELF, '--start', entry, pipe], { cwd: os.homedir(), stdio: 'ignore', windowsHide: true })
        .on('error', () => {});
    }
    await sleep(150);
  }
  throw new Error('the shared browser did not start in time');
}

/* `playwright`: path of the Playwright package to use, when the calling script and the current folder
   cannot find one. `purpose` labels the separate browser a caller gets when sharing is not possible. */
export async function connectSharedChrome({ purpose, playwright: near } = {}) {
  const playwright = findPlaywright(near);
  if (process.platform === 'win32') {
    try {
      return await share(playwright);
    } catch (err) {
      console.warn(`[shared-browser] opening a separate browser: ${err.message.split('\n')[0]}`);
    }
  }
  return launchPlacedChrome({ place: 'offscreen', purpose, playwright: playwright.entry });
}

/* Drop-in for Playwright's `chromium` in scripts that already call chromium.launch(): the same call
   joins the shared Chrome. Launch options do not reach a browser that is already running, so work that
   needs its own flags or steady timing passes `shared: false` and gets a separate browser, offscreen
   and muted too; add `place: 'here'` for a window you want to see. */
export const chromium = {
  launch: async (launchOptions) => {
    const { shared = true, ...options } = launchOptions ?? {};
    if (shared) return connectSharedChrome();
    return launchPlacedChrome({ place: 'offscreen', ...options, playwright: findPlaywright().entry });
  },
};

/* ---------- host ---------- */

async function host(entry, pipe) {
  const clients = new Set();
  let idle;
  let stopping = false;
  let server;
  let resolveReady;
  const ready = new Promise((r) => { resolveReady = r; });

  const stop = async () => {
    if (stopping) return;
    stopping = true;
    for (const c of clients) c.destroy();
    // the pipe stays taken until Chrome is gone, so a replacement never runs beside it
    await Promise.race([server?.close().catch(() => {}), sleep(15_000)]);
    process.exit(0);
  };
  const armIdle = () => {
    clearTimeout(idle);
    // never while Chrome is still starting: stop() could not close it yet
    if (!clients.size && server) idle = setTimeout(stop, IDLE_MS);
  };

  const pipeServer = net.createServer((socket) => {
    if (stopping) { socket.destroy(); return; }
    clients.add(socket);
    clearTimeout(idle);
    socket.on('error', () => {});
    socket.on('close', () => { clients.delete(socket); armIdle(); });
    socket.resume();
    ready.then((reply) => socket.write(`${JSON.stringify(reply)}\n`));
  });
  await new Promise((resolve) => {
    // the name is taken: another host won the race, and callers will find it
    pipeServer.once('error', () => process.exit(0));
    pipeServer.listen(pipe, resolve);
  });

  const options = { headless: false, host: '127.0.0.1', args: offscreenArgs(entry) };
  const chromium = loadChromium(entry);
  try {
    // no system Chrome: bundled Chromium still uses the real GPU
    server = await chromium.launchServer({ ...options, channel: 'chrome' }).catch(() => chromium.launchServer(options));
  } catch (err) {
    resolveReady({ error: `Chrome did not start: ${err.message.split('\n')[0]}` });
    setTimeout(stop, 1_000);
    return;
  }
  server.on('close', stop);
  resolveReady({ ws: server.wsEndpoint() });
  armIdle();
}

if (process.argv[1] && fileURLToPath(pathToFileURL(process.argv[1])) === SELF) {
  const [mode, entry, pipe] = process.argv.slice(2);
  if (mode === '--start') {
    spawn(process.execPath, [SELF, '--host', entry, pipe], { cwd: os.homedir(), detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else if (mode === '--host') {
    await host(entry, pipe);
  } else {
    console.error(`shared-browser.mjs has no command "${mode ?? ''}". Import connectSharedChrome() from it; run speed tests directly, in their own browser.`);
    process.exitCode = 2;
  }
}
