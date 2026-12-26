import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';
import {
  buildCleanLocalEnv,
  scrubLoopbackProxyEnv,
  spawnDetachedProcess,
} from '../shared/detached-spawn.mjs';
import {
  ensureDataDirs,
  findBrowserExecutable,
  getBrowserDisplayName,
  getBrowserEngine,
  getDaemonStatePath,
  getDefaultCdpPort,
  getProfileDir,
} from './paths.mjs';

function isPidAlive(pid) {
  if (!pid || typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function resolveDisableQuic({ disableQuic = null, engine = getBrowserEngine() } = {}) {
  if (typeof disableQuic === 'boolean') return disableQuic;
  const raw = String(process.env.GEMINI_DISABLE_QUIC ?? '').trim().toLowerCase();
  if (raw === '1' || raw === 'true' || raw === 'yes') return true;
  if (raw === '0' || raw === 'false' || raw === 'no') return false;
  return getBrowserEngine(engine) === 'chrome';
}

export function parseNetstatListeningPid(netstatOutput, port) {
  const targetPort = Number(port);
  if (!Number.isInteger(targetPort) || targetPort <= 0) {
    return { owned: false, pid: null, address: null };
  }
  const exactHosts = new Set([
    `127.0.0.1:${targetPort}`,
    `[::1]:${targetPort}`,
    `0.0.0.0:${targetPort}`,
    `[::]:${targetPort}`,
  ]);

  const lines = String(netstatOutput || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || !/^TCP\s+/i.test(trimmed)) continue;
    const cols = trimmed.split(/\s+/);
    // Windows netstat -ano -p tcp: Proto LocalAddress ForeignAddress State PID
    if (cols.length < 5) continue;
    const localAddr = cols[1];
    const state = cols[3];
    const pid = Number.parseInt(cols[4], 10);
    if (String(state).toUpperCase() !== 'LISTENING') continue;
    if (!exactHosts.has(localAddr)) continue;
    if (Number.isInteger(pid) && pid > 0) {
      return { owned: true, pid, address: localAddr };
    }
  }
  return { owned: false, pid: null, address: null };
}

export function getListeningPidForPort(port, { execFileSyncFn = execFileSync } = {}) {
  if (process.platform !== 'win32') {
    return { supported: false, owned: false, pid: null, address: null };
  }
  try {
    const out = execFileSyncFn('netstat.exe', ['-ano', '-p', 'tcp'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      timeout: 2500,
      env: buildCleanLocalEnv(),
    });
    const parsed = parseNetstatListeningPid(out, port);
    return { supported: true, ...parsed };
  } catch (err) {
    return { supported: false, owned: false, pid: null, address: null, error: err?.message || String(err) };
  }
}

export function verifyPortOwnership(
  port,
  expectedPids,
  { getListeningPidFn = getListeningPidForPort, isPidAliveFn = isPidAlive } = {}
) {
  const allowed = new Set(
    (Array.isArray(expectedPids) ? expectedPids : [expectedPids])
      .map((p) => Number(p))
      .filter((p) => Number.isInteger(p) && p > 0)
  );
  const check = getListeningPidFn(port);
  if (!check || check.supported === false) {
    return { ok: true, skipped: true, listeningPid: null };
  }
  if (!check.owned || !check.pid) {
    return { ok: true, listeningPid: null, address: null };
  }
  if (allowed.size === 0 || !allowed.has(check.pid)) {
    return {
      ok: false,
      code: 'port_owned_by_foreign_process',
      listeningPid: check.pid,
      listeningPidAlive: isPidAliveFn(check.pid),
      expectedPids: Array.from(allowed),
      address: check.address || null,
    };
  }
  return {
    ok: true,
    listeningPid: check.pid,
    listeningPidAlive: isPidAliveFn(check.pid),
    address: check.address || null,
  };
}

async function probeCdp(port, timeoutMs = 1500) {
  scrubLoopbackProxyEnv(process.env);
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

function readDaemonState(engine = getBrowserEngine()) {
  try {
    const p = getDaemonStatePath(engine);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function writeDaemonState(state, engine = getBrowserEngine()) {
  ensureDataDirs(engine);
  fs.writeFileSync(getDaemonStatePath(engine), JSON.stringify(state, null, 2), 'utf8');
}

function clearDaemonState(engine = getBrowserEngine()) {
  try {
    const p = getDaemonStatePath(engine);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // ignore
  }
}

function findFreePort(preferredPort = getDefaultCdpPort()) {
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      const srv = net.createServer();
      srv.unref();
      srv.on('error', () => {
        if (port !== 0) {
          tryPort(0);
        } else {
          reject(new Error('Could not find a free local port for Chromium CDP.'));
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

function isProfileLocked(profileDir = getProfileDir()) {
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

export function pruneStaleChromiumSessions(
  profileDir = getProfileDir(),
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

// Backwards-compatible alias for existing callers/tests (BUG-014)
export const pruneStaleBraveSessions = pruneStaleChromiumSessions;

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

export function buildHeadlessUserAgentOverride(versionInfo, { engine = null } = {}) {
  const rawUa = String(versionInfo?.['User-Agent'] || versionInfo?.userAgent || '').trim();
  if (!rawUa || !/HeadlessChrome\//i.test(rawUa)) {
    return null;
  }

  const resolvedEngine = getBrowserEngine(engine || versionInfo?.engine || null);
  const brandName = resolvedEngine === 'chrome' ? 'Google Chrome' : 'Brave';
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
        { brand: brandName, version: majorVersion },
      ],
      fullVersionList: [
        { brand: 'Chromium', version: fullVersion },
        { brand: 'Not-A.Brand', version: '24.0.0.0' },
        { brand: brandName, version: fullVersion },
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

export async function applyHeadlessClientHintsOverride(context, versionInfo, { engine = null } = {}) {
  const override = buildHeadlessUserAgentOverride(versionInfo, { engine });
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

export async function applyPageLifecycleGuards(context) {
  if (!context) {
    return { applied: false, cleanup() {} };
  }

  const pageCleanups = new Map();
  const attachPage = async (page) => {
    if (!page || (typeof page.isClosed === 'function' && page.isClosed()) || pageCleanups.has(page)) {
      return;
    }
    let cdp = null;
    try {
      cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
      await cdp.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    } catch {
      return;
    }

    const onFrameNavigated = (frame) => {
      try {
        if (typeof page.mainFrame === 'function' && frame !== page.mainFrame()) return;
      } catch {
        // continue best-effort
      }
      void cdp.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    };

    if (typeof page.on === 'function') {
      page.on('framenavigated', onFrameNavigated);
    }

    const detach = () => {
      if (typeof page.off === 'function') {
        page.off('framenavigated', onFrameNavigated);
      } else if (typeof page.removeListener === 'function') {
        page.removeListener('framenavigated', onFrameNavigated);
      }
      pageCleanups.delete(page);
    };

    pageCleanups.set(page, detach);
    if (typeof page.once === 'function') {
      page.once('close', detach);
    }
  };

  const onPage = (page) => {
    void attachPage(page);
  };

  if (typeof context.on === 'function') {
    context.on('page', onPage);
  }

  const existingPages = typeof context.pages === 'function' ? context.pages() : [];
  await Promise.all(existingPages.map((p) => attachPage(p)));

  return {
    applied: true,
    cleanup() {
      if (typeof context.off === 'function') {
        context.off('page', onPage);
      } else if (typeof context.removeListener === 'function') {
        context.removeListener('page', onPage);
      }
      for (const detach of Array.from(pageCleanups.values())) {
        detach();
      }
      pageCleanups.clear();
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

function readJsonFileSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export async function verifyChromePrivacySettings(
  profileDir = getProfileDir('chrome'),
  { waitForUnlock = true, timeoutMs = 4000, isLockedFn = null } = {}
) {
  const checkLocked = typeof isLockedFn === 'function' ? isLockedFn : () => isProfileLocked(profileDir);
  if (waitForUnlock) {
    const unlock = await waitForProfileUnlock({ timeoutMs, pollMs: 100, isLockedFn: checkLocked });
    if (!unlock.unlocked) {
      return {
        ok: false,
        unlocked: false,
        profileDir,
        error: 'Profile is still locked by a running Chrome window; close Chrome completely first so Preferences and Local State finish flushing.',
      };
    }
  } else if (checkLocked()) {
    return {
      ok: false,
      unlocked: false,
      profileDir,
      error: 'Profile is locked; close Chrome first before verifying Preferences and Local State.',
    };
  }

  const localStatePath = path.join(profileDir, 'Local State');
  const preferencesPath = path.join(profileDir, 'Default', 'Preferences');
  const localState = readJsonFileSafe(localStatePath);
  const prefs = readJsonFileSafe(preferencesPath);

  const syncRequested = prefs?.sync?.requested === true;
  const syncHasSetup = prefs?.sync?.has_setup_completed === true;
  const syncKeepEverything = prefs?.sync?.keep_everything_synced === true;
  const syncOff = !syncRequested && !syncHasSetup && !syncKeepEverything;

  const metricsEnabled = localState?.user_experience_metrics?.reporting_enabled === true;
  const usageAndCrashOff = !metricsEnabled;

  const sbEnhanced = prefs?.safebrowsing?.enhanced === true;
  const sbScout = prefs?.safebrowsing?.scout_reporting_enabled === true;
  const enhancedSafeBrowsingOff = !sbEnhanced && !sbScout;

  const urlKeyedTelemetryEnabled = prefs?.url_keyed_anonymized_data_collection?.enabled === true;
  const urlKeyedTelemetryOff = !urlKeyedTelemetryEnabled;

  const m1 = prefs?.privacy_sandbox?.m1 || {};
  const topicsEnabled = m1.topics_enabled === true;
  const fledgeEnabled = m1.fledge_enabled === true;
  const adMeasurementEnabled = m1.ad_measurement_enabled === true;
  const adPrivacyOff = !topicsEnabled && !fledgeEnabled && !adMeasurementEnabled;

  const glic = prefs?.glic || {};
  const optGuide = prefs?.optimization_guide?.model_execution || {};
  const geminiInChromeEnabled =
    glic.completed_fre === true ||
    glic.launcher_enabled === true ||
    glic.pinned_to_tabstrip === true ||
    prefs?.browser?.gemini_in_chrome_enabled === true ||
    Object.values(optGuide).some((v) => v === 1 || v === true);
  const geminiInChromeOff = !geminiInChromeEnabled;

  const checks = {
    chromeSyncOff: {
      pass: syncOff,
      observed: {
        requested: prefs?.sync?.requested ?? null,
        has_setup_completed: prefs?.sync?.has_setup_completed ?? null,
        keep_everything_synced: prefs?.sync?.keep_everything_synced ?? null,
      },
    },
    geminiInChromeOff: {
      pass: geminiInChromeOff,
      observed: {
        glic: Object.keys(glic).length ? glic : null,
        model_execution: Object.keys(optGuide).length ? optGuide : null,
        browser_gemini_in_chrome_enabled: prefs?.browser?.gemini_in_chrome_enabled ?? null,
      },
    },
    usageAndCrashReportingOff: {
      pass: usageAndCrashOff,
      source: 'Local State',
      observed: {
        reporting_enabled: localState?.user_experience_metrics?.reporting_enabled ?? null,
      },
    },
    enhancedSafeBrowsingOff: {
      pass: enhancedSafeBrowsingOff,
      observed: {
        enhanced: prefs?.safebrowsing?.enhanced ?? null,
        scout_reporting_enabled: prefs?.safebrowsing?.scout_reporting_enabled ?? null,
      },
    },
    urlKeyedTelemetryOff: {
      pass: urlKeyedTelemetryOff,
      observed: {
        enabled: prefs?.url_keyed_anonymized_data_collection?.enabled ?? null,
      },
    },
    adPrivacyOff: {
      pass: adPrivacyOff,
      observed: {
        topics_enabled: m1.topics_enabled ?? null,
        fledge_enabled: m1.fledge_enabled ?? null,
        ad_measurement_enabled: m1.ad_measurement_enabled ?? null,
      },
    },
  };

  const allPassed =
    Boolean(localState) &&
    Boolean(prefs) &&
    Object.values(checks).every((c) => c.pass);

  return {
    ok: allPassed,
    unlocked: true,
    profileDir,
    localStateExists: Boolean(localState),
    preferencesExists: Boolean(prefs),
    checks,
  };
}

export async function getDaemonStatus({ engine = null } = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  const profileDir = getProfileDir(resolvedEngine);
  const state = readDaemonState(resolvedEngine);

  if (state && state.port) {
    const ownership = verifyPortOwnership(state.port, [state.pid, state.listeningPid]);
    if (!ownership.ok) {
      return {
        running: false,
        engine: resolvedEngine,
        port: state.port,
        portConflict: true,
        code: ownership.code,
        foreignPid: ownership.listeningPid,
        profileDir: state.profileDir || profileDir,
        profileLockedByExternalProcess: isProfileLocked(profileDir),
      };
    }

    const version = await probeCdp(state.port, 1200);
    if (version) {
      return {
        running: true,
        engine: resolvedEngine,
        port: state.port,
        pid: state.pid,
        listeningPid: ownership.listeningPid || state.listeningPid || state.pid || null,
        headless: state.headless !== false,
        disableQuic: Boolean(state.disableQuic),
        profileDir: state.profileDir || profileDir,
        browserVersion: version.Browser,
        userAgent: version['User-Agent'] || null,
        webSocketDebuggerUrl: version.webSocketDebuggerUrl,
        startedAt: state.startedAt,
      };
    }
  }

  // Fallback probe on engine default port only if no state file exists AND no foreign-ownership mismatch
  const defaultPort = getDefaultCdpPort(resolvedEngine);
  const fallbackVersion = await probeCdp(defaultPort, 800);
  if (fallbackVersion) {
    const listening = getListeningPidForPort(defaultPort);
    // If another engine's state file explicitly owns this port, do NOT claim it
    const otherEngine = resolvedEngine === 'chrome' ? 'brave' : 'chrome';
    const otherState = readDaemonState(otherEngine);
    const ownedByOtherEngine =
      otherState &&
      otherState.port === defaultPort &&
      listening.pid &&
      (listening.pid === otherState.pid || listening.pid === otherState.listeningPid);
    if (!ownedByOtherEngine) {
      // Without a matching state file on Windows, treat an unknown listener on defaultPort as foreign
      if (listening.supported && listening.owned && listening.pid && !state) {
        return {
          running: false,
          engine: resolvedEngine,
          port: defaultPort,
          portConflict: true,
          code: 'port_owned_by_foreign_process',
          foreignPid: listening.pid,
          profileDir,
          profileLockedByExternalProcess: isProfileLocked(profileDir),
        };
      }
      return {
        running: true,
        engine: resolvedEngine,
        port: defaultPort,
        pid: null,
        listeningPid: listening.pid || null,
        headless: true,
        profileDir,
        browserVersion: fallbackVersion.Browser,
        userAgent: fallbackVersion['User-Agent'] || null,
        webSocketDebuggerUrl: fallbackVersion.webSocketDebuggerUrl,
      };
    }
  }

  return {
    running: false,
    engine: resolvedEngine,
    profileDir,
    profileLockedByExternalProcess: isProfileLocked(profileDir),
  };
}

export async function stopDaemon({ engine = null } = {}) {
  scrubLoopbackProxyEnv(process.env);
  const resolvedEngine = getBrowserEngine(engine);
  const state = readDaemonState(resolvedEngine);
  const status = await getDaemonStatus({ engine: resolvedEngine });
  const profileDir = status.profileDir || state?.profileDir || getProfileDir(resolvedEngine);
  let unlock = { unlocked: false, waitedMs: 0 };
  let sessionPrune = { prunedCount: 0, skippedLocked: true, errors: [] };

  try {
    if (status.portConflict) {
      // Never terminate or close a foreign process holding our old port
      return {
        stopped: false,
        engine: resolvedEngine,
        code: status.code,
        foreignPid: status.foreignPid || null,
        profileUnlocked: !isProfileLocked(profileDir),
        unlockWaitMs: 0,
        sessionsPruned: 0,
        sessionPruneSkippedLocked: true,
      };
    }

    if (status.running) {
      // Try graceful CDP Browser.close first so Chromium flushes cookies/profile cleanly!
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

      const stillUp = await probeCdp(status.port, 400);
      if (stillUp) {
        const ownership = verifyPortOwnership(status.port, [state?.pid, state?.listeningPid]);
        if (ownership.ok && (state?.listeningPid || state?.pid)) {
          killPidTreeWindows(state.listeningPid || state.pid);
        }
      }
    } else if (state?.pid && isPidAlive(state.pid)) {
      killPidTreeWindows(state.pid);
    }
  } finally {
    if (!status.portConflict) {
      clearDaemonState(resolvedEngine);
    }
    unlock = await waitForProfileUnlock({
      timeoutMs: 2500,
      pollMs: 100,
      isLockedFn: () => isProfileLocked(profileDir),
    });
    sessionPrune = unlock.unlocked
      ? pruneStaleChromiumSessions(profileDir, { isLockedFn: () => isProfileLocked(profileDir) })
      : { prunedCount: 0, skippedLocked: true, errors: [] };
  }

  return {
    stopped: true,
    engine: resolvedEngine,
    profileUnlocked: unlock.unlocked,
    unlockWaitMs: unlock.waitedMs,
    sessionsPruned: sessionPrune.prunedCount,
    sessionPruneSkippedLocked: sessionPrune.skippedLocked,
  };
}

export async function ensureHeadlessDaemon({
  headless = true,
  minimized = false,
  foreground = false,
  engine = null,
  disableQuic = null,
} = {}) {
  scrubLoopbackProxyEnv(process.env);
  const resolvedEngine = getBrowserEngine(engine);
  const displayName = getBrowserDisplayName(resolvedEngine);
  const effectiveDisableQuic = resolveDisableQuic({ disableQuic, engine: resolvedEngine });

  ensureDataDirs(resolvedEngine);
  const existing = await getDaemonStatus({ engine: resolvedEngine });
  if (existing.running) {
    if (foreground) {
      await new Promise(() => {});
    }
    return existing;
  }

  if (existing.profileLockedByExternalProcess) {
    throw new Error(
      `The dedicated ${displayName} profile (${getProfileDir(resolvedEngine)}) is currently open in a visible login window (no CDP port). Please finish signing in and close that ${displayName} window first, then retry.`
    );
  }

  const browserPath = findBrowserExecutable(resolvedEngine);
  const profileDir = getProfileDir(resolvedEngine);
  // BUG-014: Clear stale restored windows/tabs on cold start (profile confirmed unlocked)
  pruneStaleChromiumSessions(profileDir, { isLockedFn: () => isProfileLocked(profileDir) });
  const preferredPort = existing.portConflict ? 0 : getDefaultCdpPort(resolvedEngine);
  const port = await findFreePort(preferredPort);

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

  if (effectiveDisableQuic) {
    args.push('--disable-quic');
  }

  if (headless && !minimized) {
    args.push('--headless=new');
  } else if (minimized) {
    args.push('--start-minimized');
  }
  args.push('about:blank');

  let child = null;
  let childPid;
  if (foreground) {
    child = spawn(browserPath, args, {
      detached: false,
      stdio: 'ignore',
      windowsHide: headless && !minimized,
      env: buildCleanLocalEnv(),
    });
    childPid = child.pid;
  } else {
    const started = spawnDetachedProcess(browserPath, args, {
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
      `Failed to start ${displayName} CDP daemon on 127.0.0.1:${port} using ${browserPath}. Verify ${displayName} is not holding a lock on ${profileDir}.`
    );
  }

  const listening = getListeningPidForPort(port);
  const listeningPid = listening.owned && listening.pid ? listening.pid : childPid;

  const state = {
    engine: resolvedEngine,
    pid: childPid,
    listeningPid,
    port,
    headless: headless && !minimized,
    minimized: !!minimized,
    disableQuic: effectiveDisableQuic,
    browserPath,
    bravePath: resolvedEngine === 'brave' ? browserPath : undefined,
    profileDir,
    browserVersion: version.Browser,
    userAgent: version['User-Agent'] || null,
    startedAt: new Date().toISOString(),
  };
  writeDaemonState(state, resolvedEngine);

  if (foreground) {
    console.log(JSON.stringify({ running: true, foreground: true, ...state }));
    await new Promise((resolve) => {
      child.on('exit', resolve);
      child.on('error', resolve);
    });
    clearDaemonState(resolvedEngine);
    return { running: false, exited: true, engine: resolvedEngine };
  }

  return {
    running: true,
    ...state,
    webSocketDebuggerUrl: version.webSocketDebuggerUrl,
  };
}

export async function connectGeminiBrowser({
  headless = true,
  engine = null,
  disableQuic = null,
} = {}) {
  scrubLoopbackProxyEnv(process.env);
  const resolvedEngine = getBrowserEngine(engine);
  const daemon = await ensureHeadlessDaemon({
    headless,
    engine: resolvedEngine,
    disableQuic,
  });
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${daemon.port}`);
  const contexts = browser.contexts();
  const context = contexts[0] || (await browser.newContext({ viewport: { width: 1366, height: 900 } }));
  const clientHints = await applyHeadlessClientHintsOverride(context, daemon, {
    engine: resolvedEngine,
  });
  const lifecycleGuards = await applyPageLifecycleGuards(context);

  return {
    daemon,
    browser,
    context,
    async disconnect() {
      lifecycleGuards.cleanup();
      clientHints.cleanup();
      // Closing a connectOverCDP handle disconnects Playwright without killing the Chromium daemon
      await browser.close().catch(() => {});
    },
  };
}

export async function launchInteractiveLogin({
  detach = true,
  url = 'https://gemini.google.com/app',
  engine = null,
} = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  const displayName = getBrowserDisplayName(resolvedEngine);
  const profileDir = getProfileDir(resolvedEngine);

  ensureDataDirs(resolvedEngine);
  // Stop headless daemon first (and wait for Windows lockfile release) so browser opens cleanly
  await stopDaemon({ engine: resolvedEngine });

  if (isProfileLocked(profileDir)) {
    return {
      launched: false,
      alreadyOpen: true,
      engine: resolvedEngine,
      profileDir,
      message: `Dedicated ${displayName} profile is already open in a visible window. Finish signing in and close it when done.`,
    };
  }

  const browserPath = findBrowserExecutable(resolvedEngine);
  // BUG-014: Clear stale restored windows/tabs before opening visible login window
  pruneStaleChromiumSessions(profileDir, { isLockedFn: () => isProfileLocked(profileDir) });

  // Launch genuine browser with ZERO Playwright/automation flags so Google Sign-In succeeds cleanly
  const args = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    '--no-restore-session-state',
    '--lang=en-US',
    url,
  ];

  const child = spawn(browserPath, args, {
    detached: detach,
    stdio: 'ignore',
    windowsHide: false,
    env: buildCleanLocalEnv(),
  });

  if (detach) {
    child.unref();
    return {
      launched: true,
      engine: resolvedEngine,
      pid: child.pid,
      browserPath,
      bravePath: resolvedEngine === 'brave' ? browserPath : undefined,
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
    engine: resolvedEngine,
    browserPath,
    bravePath: resolvedEngine === 'brave' ? browserPath : undefined,
    profileDir,
    url,
  };
}
