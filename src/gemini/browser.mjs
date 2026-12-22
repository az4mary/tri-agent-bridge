import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { spawnDetachedProcess } from '../shared/detached-spawn.mjs';
import {
  ensureDataDirs,
  findBraveExecutable,
  getBraveProfileDir,
  getDaemonStatePath,
} from './paths.mjs';

const DEFAULT_CDP_PORT = Number(process.env.GEMINI_CDP_PORT || 9333);

async function probeCdp(port, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.webSocketDebuggerUrl) return data;
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function readDaemonState() {
  try {
    const p = getDaemonStatePath();
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function writeDaemonState(state) {
  ensureDataDirs();
  fs.writeFileSync(getDaemonStatePath(), JSON.stringify(state, null, 2), 'utf8');
}

function clearDaemonState() {
  try {
    const p = getDaemonStatePath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // ignore
  }
}

function findFreePort(preferredPort = DEFAULT_CDP_PORT) {
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      const srv = net.createServer();
      srv.unref();
      srv.on('error', () => {
        if (port !== 0) {
          tryPort(0);
        } else {
          reject(new Error('Could not find a free local port for Brave CDP.'));
        }
      });
      srv.listen(port, '127.0.0.1', () => {
        const addr = srv.address();
        const chosen = typeof addr === 'object' && addr ? addr.port : port;
        srv.close(() => resolve(chosen));
      });
    };
    tryPort(preferredPort);
  });
}

function isProfileLocked() {
  const profileDir = getBraveProfileDir();
  // On Windows, Chromium uses lockfile inside user-data-dir when running
  const lockfile = `${profileDir}\\lockfile`;
  if (!fs.existsSync(lockfile)) return false;
  try {
    const fd = fs.openSync(lockfile, 'r+');
    fs.closeSync(fd);
    return false;
  } catch (err) {
    return err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES';
  }
}

function killPidTreeWindows(pid) {
  if (!pid) return;
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } catch {
    try {
      process.kill(pid);
    } catch {
      // already exited
    }
  }
}

export async function getDaemonStatus() {
  const state = readDaemonState();
  if (state && state.port) {
    const version = await probeCdp(state.port, 1200);
    if (version) {
      return {
        running: true,
        port: state.port,
        pid: state.pid,
        headless: state.headless !== false,
        profileDir: state.profileDir || getBraveProfileDir(),
        browserVersion: version.Browser,
        webSocketDebuggerUrl: version.webSocketDebuggerUrl,
        startedAt: state.startedAt,
      };
    }
  }
  // Fallback probe on default port in case state file was cleared
  const fallbackVersion = await probeCdp(DEFAULT_CDP_PORT, 800);
  if (fallbackVersion) {
    return {
      running: true,
      port: DEFAULT_CDP_PORT,
      pid: null,
      headless: true,
      profileDir: getBraveProfileDir(),
      browserVersion: fallbackVersion.Browser,
      webSocketDebuggerUrl: fallbackVersion.webSocketDebuggerUrl,
    };
  }
  return {
    running: false,
    profileDir: getBraveProfileDir(),
    profileLockedByExternalProcess: isProfileLocked(),
  };
}

export async function stopDaemon() {
  const state = readDaemonState();
  const status = await getDaemonStatus();

  if (status.running) {
    // Try graceful CDP Browser.close first so Brave flushes cookies/profile cleanly!
    try {
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${status.port}`);
      const cdp = await browser.newBrowserCDPSession();
      await cdp.send('Browser.close').catch(() => {});
      await browser.close().catch(() => {});
    } catch {
      // fall through to process kill
    }

    // Wait up to 4s for graceful shutdown
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const stillUp = await probeCdp(status.port, 400);
      if (!stillUp) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    if ((await probeCdp(status.port, 400)) && state?.pid) {
      killPidTreeWindows(state.pid);
    }
  } else if (state?.pid) {
    killPidTreeWindows(state.pid);
  }

  clearDaemonState();
  return { stopped: true };
}

export async function ensureHeadlessDaemon({ headless = true, minimized = false, foreground = false } = {}) {
  ensureDataDirs();
  const existing = await getDaemonStatus();
  if (existing.running) {
    if (foreground) {
      await new Promise(() => {});
    }
    return existing;
  }

  if (existing.profileLockedByExternalProcess) {
    throw new Error(
      `The dedicated Brave profile (${getBraveProfileDir()}) is currently open in a visible Brave login window (no CDP port). Please finish signing in and close that Brave window first, then retry.`
    );
  }

  const bravePath = findBraveExecutable();
  const profileDir = getBraveProfileDir();
  const port = await findFreePort(DEFAULT_CDP_PORT);

  const args = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--lang=en-US',
    '--window-size=1366,900',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ];

  if (headless && !minimized) {
    args.push('--headless=new');
    // Avoid advertising "HeadlessChrome" in User-Agent while running genuine headless Brave
    args.push(
      '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'
    );
  } else if (minimized) {
    args.push('--start-minimized');
  }
  args.push('about:blank');

  let childPid;
  if (foreground) {
    const child = spawn(bravePath, args, {
      detached: false,
      stdio: 'ignore',
      windowsHide: headless && !minimized,
    });
    childPid = child.pid;
  } else {
    const started = spawnDetachedProcess(bravePath, args, {
      windowsHide: headless && !minimized,
    });
    childPid = started.pid;
  }

  const deadline = Date.now() + 20000;
  let version = null;
  while (Date.now() < deadline) {
    version = await probeCdp(port, 800);
    if (version) break;
    await new Promise((r) => setTimeout(r, 250));
  }

  if (!version) {
    killPidTreeWindows(childPid);
    throw new Error(
      `Failed to start Brave CDP daemon on 127.0.0.1:${port} using ${bravePath}. Verify Brave is not holding a lock on ${profileDir}.`
    );
  }

  const state = {
    pid: childPid,
    port,
    headless: headless && !minimized,
    minimized: !!minimized,
    bravePath,
    profileDir,
    browserVersion: version.Browser,
    startedAt: new Date().toISOString(),
  };
  writeDaemonState(state);

  if (foreground) {
    console.log(JSON.stringify({ running: true, foreground: true, ...state }));
    await new Promise((resolve) => {
      child.on('exit', resolve);
      child.on('error', resolve);
    });
    clearDaemonState();
    return { running: false, exited: true };
  }

  return {
    running: true,
    ...state,
    webSocketDebuggerUrl: version.webSocketDebuggerUrl,
  };
}

export async function connectGeminiBrowser({ headless = true } = {}) {
  const daemon = await ensureHeadlessDaemon({ headless });
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${daemon.port}`);
  const contexts = browser.contexts();
  const context = contexts[0] || (await browser.newContext({ viewport: { width: 1366, height: 900 } }));

  return {
    daemon,
    browser,
    context,
    async disconnect() {
      // Closing a connectOverCDP handle disconnects Playwright without killing the Brave daemon
      await browser.close().catch(() => {});
    },
  };
}

export async function launchInteractiveLogin({ detach = true, url = 'https://gemini.google.com/app' } = {}) {
  ensureDataDirs();
  // Stop headless daemon first so Brave can open the same profile interactively without lock contention
  await stopDaemon();
  // Brief pause for Windows file lock release
  await new Promise((r) => setTimeout(r, 400));

  if (isProfileLocked()) {
    return {
      launched: false,
      alreadyOpen: true,
      profileDir: getBraveProfileDir(),
      message: 'Dedicated Brave profile is already open in a visible window. Finish signing in and close it when done.',
    };
  }

  const bravePath = findBraveExecutable();
  const profileDir = getBraveProfileDir();

  // Launch genuine Brave with ZERO Playwright/automation flags so Google Sign-In succeeds cleanly
  const args = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--lang=en-US',
    url,
  ];

  const child = spawn(bravePath, args, {
    detached: detach,
    stdio: 'ignore',
    windowsHide: false,
  });

  if (detach) {
    child.unref();
    return {
      launched: true,
      pid: child.pid,
      bravePath,
      profileDir,
      url,
    };
  }

  await new Promise((resolve) => {
    child.on('exit', resolve);
    child.on('error', resolve);
  });

  return {
    launched: true,
    closed: true,
    bravePath,
    profileDir,
    url,
  };
}
