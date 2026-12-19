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

export function getBraveProfileDir() {
  if (process.env.GEMINI_PROFILE_DIR) {
    return path.resolve(process.env.GEMINI_PROFILE_DIR);
  }
  return path.join(getAppDataRoot(), 'brave-gemini-profile');
}

export function getDaemonStatePath() {
  return path.join(getAppDataRoot(), 'brave-cdp.json');
}

export function getThreadsStorePath() {
  return path.join(getAppDataRoot(), 'gemini-threads.json');
}

export function getLockFilePath() {
  return path.join(getAppDataRoot(), 'gemini-browser.lock');
}

export function getDebugDir() {
  return path.join(getAppDataRoot(), 'debug');
}

export function ensureDataDirs() {
  for (const dir of [getAppDataRoot(), getBraveProfileDir(), getDebugDir()]) {
    fs.mkdirSync(dir, { recursive: true });
  }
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
