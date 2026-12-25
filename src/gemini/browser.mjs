import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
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

function isProfileLocked(profileDir = getBraveProfileDir()) {
  // On Windows, Chromium uses lockfile inside user-data-dir when running
  const lockfile = path.join(profileDir, 'lockfile');
  if (!fs.existsSync(lockfile)) return false;
  try {
    const fd = fs.openSync(lockfile, 'r+');
    fs.closeSync(fd);
    return false;
  } catch (err) {
    return err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES';
  }
}

const SESSION_DIR_FILE_RE = /^(?:session|tabs)_/i;
const LEGACY_SESSION_FILE_RE = /^(?:current|last) (?:session|tabs)$/i;

export function pruneStaleBraveSessions(
  profileDir = getBraveProfileDir(),
  { isLockedFn } = {}
) {
  const checkLocked = typeof isLockedFn === 'function' ? isLockedFn : () => isProfileLocked(profileDir);
  if (!profileDir || checkLocked()) {
    return {
      prunedCount: 0,
      skippedLocked: Boolean(profileDir),
      errors: [],
    };
  }

  let prunedCount = 0;
  const errors = [];

  const scanTargets = [
    { dir: path.join(profileDir, 'Default', 'Sessions'), pattern: SESSION_DIR_FILE_RE },
    { dir: path.join(profileDir, 'Default'), pattern: LEGACY_SESSION_FILE_RE },
  ];

  for (const { dir, pattern } of scanTargets) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        errors.push({ file: dir, code: err?.code || 'ERR', message: err?.message || String(err) });
      }
      continue;
    }

    for (const entry of entries) {
      if (!entry.isFile() || !pattern.test(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      try {
        fs.unlinkSync(fullPath);
        prunedCount++;
      } catch (err) {
        if (err?.code === 'ENOENT') continue;
        errors.push({ file: fullPath, code: err?.code || 'ERR', message: err?.message || String(err) });
      }
    }
  }

  return {
    prunedCount,
    skippedLocked: false,
    errors,
  };
}

export async function closeOpenPagesBestEffort(browser, { timeoutMs = 2000 } = {}) {
  let timer = null;
  const work = (async () => {
    const contexts = typeof browser?.contexts === 'function' ? browser.contexts() : [];
    const allPages = [];
    for (const ctx of contexts) {
      if (typeof ctx?.pages === 'function') {
        for (const p of ctx.pages()) {
          allPages.push(p);
        }
      }
    }
    if (!allPages.length) return;

    // Keep one clean about:blank tab while closing extra tabs so closing the last tab
    // never triggers an abrupt last-tab exit race before graceful CDP Browser.close().
    const [firstPage, ...extraPages] = allPages;
    for (const page of extraPages) {
      try {
        if (typeof page?.isClosed !== 'function' || !page.isClosed()) {
          await page.close({ runBeforeUnload: false });
        }
      } catch {
        // ignore per-page teardown errors
      }
    }
    if (firstPage) {
      try {
        if (typeof firstPage?.isClosed !== 'function' || !firstPage.isClosed()) {
          const url = typeof firstPage.url === 'function' ? String(firstPage.url() || '') : '';
          if (url && url !== 'about:blank') {
            await firstPage.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 800 });
          }
        }
      } catch {
        // ignore best-effort blanking error
      }
    }
  })();

  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, Math.max(0, timeoutMs));
  });
  try {
    await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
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

export function buildHeadlessUserAgentOverride(versionInfo) {
  const rawUa = String(versionInfo?.['User-Agent'] || versionInfo?.userAgent || '').trim();
  if (!rawUa || !/HeadlessChrome\//i.test(rawUa)) {
    return null;
  }

  const userAgent = rawUa.replace(/HeadlessChrome\//gi, 'Chrome/');
  const browserStr = String(versionInfo?.Browser || versionInfo?.browserVersion || '');
  const versionMatch =
    userAgent.match(/Chrome\/(\d+(?:\.\d+)*)/i) || browserStr.match(/(?:Headless)?Chrome\/(\d+(?:\.\d+)*)/i);
  const fullVersion = versionMatch ? versionMatch[1] : '130.0.0.0';
  const majorVersion = fullVersion.split('.')[0] || '130';

  return {
    userAgent,
    acceptLanguage: 'en-US,en',
    platform: 'Win32',
    userAgentMetadata: {
      brands: [
        { brand: 'Chromium', version: majorVersion },
        { brand: 'Not-A.Brand', version: '24' },
        { brand: 'Brave', version: majorVersion },
      ],
      fullVersionList: [
        { brand: 'Chromium', version: fullVersion },
        { brand: 'Not-A.Brand', version: '24.0.0.0' },
        { brand: 'Brave', version: fullVersion },
      ],
      fullVersion,
      platform: 'Windows',
      platformVersion: '10.0.0',
      architecture: 'x86',
      model: '',
      mobile: false,
      bitness: '64',
      wow64: false,
    },
  };
}

export async function applyHeadlessClientHintsOverride(context, versionInfo) {
  const override = buildHeadlessUserAgentOverride(versionInfo);
  if (!override || !context) {
    return { applied: false, override: null, cleanup() {} };
  }

  const sessions = new Set();
  const patchPage = async (page) => {
    if (!page || (typeof page.isClosed === 'function' && page.isClosed())) return;
    try {
      const cdp = await context.newCDPSession(page);
      sessions.add(cdp);
      if (typeof page.once === 'function') {
        page.once('close', () => {
          sessions.delete(cdp);
        });
      }
      await cdp.send('Emulation.setUserAgentOverride', override);
    } catch {
      // Ignore transient target-closed races during tab churn
    }
  };

  const onPage = (page) => {
    void patchPage(page);
  };

  if (typeof context.on === 'function') {
    context.on('page', onPage);
  }

  const existingPages = typeof context.pages === 'function' ? context.pages() : [];
  await Promise.all(existingPages.map((p) => patchPage(p)));

  return {
    applied: true,
    override,
    cleanup() {
      if (typeof context.off === 'function') {
        context.off('page', onPage);
      } else if (typeof context.removeListener === 'function') {
        context.removeListener('page', onPage);
      }
      sessions.clear();
    },
  };
}

export async function waitForProfileUnlock({
  timeoutMs = 2500,
  pollMs = 100,
  isLockedFn = isProfileLocked,
} = {}) {
  const startedAt = Date.now();
  const deadline = startedAt + Math.max(0, timeoutMs);
  while (isLockedFn()) {
    if (Date.now() >= deadline) {
      return { unlocked: false, waitedMs: Date.now() - startedAt };
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return { unlocked: true, waitedMs: Date.now() - startedAt };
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
        userAgent: version['User-Agent'] || null,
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
      userAgent: fallbackVersion['User-Agent'] || null,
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
  const profileDir = status.profileDir || state?.profileDir || getBraveProfileDir();
  let unlock = { unlocked: false, waitedMs: 0 };
  let sessionPrune = { prunedCount: 0, skippedLocked: true, errors: [] };

  try {
    if (status.running) {
      // Try graceful CDP Browser.close first so Brave flushes cookies/profile cleanly!
      try {
        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${status.port}`);
        await closeOpenPagesBestEffort(browser, { timeoutMs: 2000 }).catch(() => {});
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
  } finally {
    clearDaemonState();
    unlock = await waitForProfileUnlock({
      timeoutMs: 2500,
      pollMs: 100,
      isLockedFn: () => isProfileLocked(profileDir),
    });
    sessionPrune = unlock.unlocked
      ? pruneStaleBraveSessions(profileDir, { isLockedFn: () => isProfileLocked(profileDir) })
      : { prunedCount: 0, skippedLocked: true, errors: [] };
  }

  return {
    stopped: true,
    profileUnlocked: unlock.unlocked,
    unlockWaitMs: unlock.waitedMs,
    sessionsPruned: sessionPrune.prunedCount,
    sessionPruneSkippedLocked: sessionPrune.skippedLocked,
  };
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
  // BUG-014: Clear stale restored windows/tabs on cold start (profile confirmed unlocked)
  pruneStaleBraveSessions(profileDir, { isLockedFn: () => isProfileLocked(profileDir) });
  const port = await findFreePort(DEFAULT_CDP_PORT);

  const args = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    '--no-restore-session-state',
    '--lang=en-US',
    '--window-size=1366,900',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ];

  if (headless && !minimized) {
    args.push('--headless=new');
  } else if (minimized) {
    args.push('--start-minimized');
  }
  args.push('about:blank');

  let child = null;
  let childPid;
  if (foreground) {
    child = spawn(bravePath, args, {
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
    userAgent: version['User-Agent'] || null,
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
  const clientHints = await applyHeadlessClientHintsOverride(context, daemon);

  return {
    daemon,
    browser,
    context,
    async disconnect() {
      clientHints.cleanup();
      // Closing a connectOverCDP handle disconnects Playwright without killing the Brave daemon
      await browser.close().catch(() => {});
    },
  };
}

export async function launchInteractiveLogin({ detach = true, url = 'https://gemini.google.com/app' } = {}) {
  ensureDataDirs();
  // Stop headless daemon first (and wait for Windows lockfile release) so Brave opens cleanly
  await stopDaemon();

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
  // BUG-014: Clear stale restored windows/tabs before opening visible login window
  pruneStaleBraveSessions(profileDir, { isLockedFn: () => isProfileLocked(profileDir) });

  // Launch genuine Brave with ZERO Playwright/automation flags so Google Sign-In succeeds cleanly
  const args = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    '--no-restore-session-state',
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
