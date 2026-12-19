import fs from 'node:fs';
import path from 'node:path';
import { getAppDataRoot } from '../gemini/paths.mjs';

export function getHubRunDir() {
  return path.join(getAppDataRoot(), 'run');
}

export function getHubStateDir() {
  return path.join(getAppDataRoot(), 'state');
}

export function getHubLogsDir() {
  return path.join(getAppDataRoot(), 'logs');
}

export function getHubInfoPath() {
  return path.join(getHubRunDir(), 'hub.json');
}

export function getHubLockPath() {
  return path.join(getHubRunDir(), 'hub.lock');
}

export function getHubTokenPath() {
  return path.join(getHubRunDir(), 'hub.token');
}

export function getHubLogPath() {
  return path.join(getHubLogsDir(), 'hub.log');
}

export function getRegistryPath() {
  return path.join(getHubStateDir(), 'registry.json');
}

export function getChildrenPath() {
  return path.join(getHubStateDir(), 'children.json');
}

export function getHubConfigPath() {
  return path.join(getAppDataRoot(), 'config.json');
}

export function ensureHubDirs() {
  for (const dir of [getAppDataRoot(), getHubRunDir(), getHubStateDir(), getHubLogsDir()]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}
