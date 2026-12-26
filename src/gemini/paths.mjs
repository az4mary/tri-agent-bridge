import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function getAppDataRoot() {
  if (process.env.TRI_AGENT_DATA_DIR) {
    return path.resolve(process.env.TRI_AGENT_DATA_DIR);
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'tri-agent-bridge');
}

function readConfiguredBrowserEngine() {
  try {
    const cfgPath = path.join(getAppDataRoot(), 'config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (parsed && typeof parsed.geminiBrowser === 'string' && parsed.geminiBrowser.trim()) {
      return parsed.geminiBrowser.trim();
    }
  } catch {
    // ignore malformed/missing config
  }
  return null;
}

export function normalizeBrowserEngine(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (raw === 'chrome' || raw === 'google-chrome' || raw === 'google chrome') return 'chrome';
  if (raw === 'brave' || raw === 'brave-browser') return 'brave';
  if (!raw) return 'chrome';
  throw new Error(`Unsupported Gemini browser engine "${value}". Use "chrome" or "brave".`);
}

export function getBrowserEngine(override = null) {
  if (override) return normalizeBrowserEngine(override);
  if (process.env.GEMINI_BROWSER) return normalizeBrowserEngine(process.env.GEMINI_BROWSER);
  const configured = readConfiguredBrowserEngine();
  if (configured) return normalizeBrowserEngine(configured);
  return 'chrome';
}

export function getBrowserDisplayName(engine = getBrowserEngine()) {
  return normalizeBrowserEngine(engine) === 'chrome' ? 'Google Chrome' : 'Brave';
}

export function getDefaultCdpPort(engine = getBrowserEngine()) {
  if (process.env.GEMINI_CDP_PORT) {
    return Number(process.env.GEMINI_CDP_PORT);
  }
  return normalizeBrowserEngine(engine) === 'chrome' ? 9334 : 9333;
}

export function getProfileDir(engine = getBrowserEngine()) {
  const resolved = normalizeBrowserEngine(engine);
  if (process.env.GEMINI_PROFILE_DIR) {
    return path.resolve(process.env.GEMINI_PROFILE_DIR);
  }
  return path.join(
    getAppDataRoot(),
    resolved === 'chrome' ? 'chrome-gemini-profile' : 'brave-gemini-profile'
  );
}

export function getBraveProfileDir() {
  return getProfileDir('brave');
}

export function getDaemonStatePath(engine = getBrowserEngine()) {
  const resolved = normalizeBrowserEngine(engine);
  return path.join(getAppDataRoot(), resolved === 'chrome' ? 'chrome-cdp.json' : 'brave-cdp.json');
}

export function getCooldownStatePath(engine = getBrowserEngine()) {
  const resolved = normalizeBrowserEngine(engine);
  return path.join(
    getAppDataRoot(),
    resolved === 'chrome' ? 'chrome-cooldown.json' : 'brave-cooldown.json'
  );
}

export function getThreadsStorePath() {
  return path.join(getAppDataRoot(), 'gemini-threads.json');
}

export function getLockFilePath(engine = getBrowserEngine()) {
  const resolved = normalizeBrowserEngine(engine);
  return path.join(
    getAppDataRoot(),
    resolved === 'chrome' ? 'chrome-browser.lock' : 'gemini-browser.lock'
  );
}

export function getDebugDir() {
  return path.join(getAppDataRoot(), 'debug');
}

export function ensureDataDirs(engine = getBrowserEngine()) {
  for (const dir of [getAppDataRoot(), getProfileDir(engine), getDebugDir()]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function findChromeExecutable() {
  const candidates = [
    process.env.GEMINI_CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
      : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `Google Chrome executable not found. Checked: ${candidates.join(', ')}. Set GEMINI_CHROME_PATH to chrome.exe.`
  );
}

export function findBraveExecutable() {
  const candidates = [
    process.env.GEMINI_BRAVE_PATH,
    'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    'C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')
      : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `Brave browser executable not found. Checked: ${candidates.join(', ')}. Set GEMINI_BRAVE_PATH to brave.exe.`
  );
}

export function findBrowserExecutable(engine = getBrowserEngine()) {
  if (process.env.GEMINI_BROWSER_PATH && fs.existsSync(process.env.GEMINI_BROWSER_PATH)) {
    return process.env.GEMINI_BROWSER_PATH;
  }
  return normalizeBrowserEngine(engine) === 'chrome'
    ? findChromeExecutable()
    : findBraveExecutable();
}
