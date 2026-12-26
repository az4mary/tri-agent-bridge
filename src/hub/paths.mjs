import crypto from 'node:crypto';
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

export function getHubBinDir() {
  return path.join(getAppDataRoot(), 'bin');
}

export function getHookRunnerCmdPath() {
  return path.join(getHubBinDir(), 'hook-runner.cmd');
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

export function getBridgeAuditLogPath() {
  return path.join(getHubLogsDir(), 'bridge-audit.jsonl');
}

export function getRegistryPath() {
  return path.join(getHubStateDir(), 'registry.json');
}

export function getChildrenPath() {
  return path.join(getHubStateDir(), 'children.json');
}

export function getWatermarksPath() {
  return path.join(getHubStateDir(), 'watermarks.json');
}

export function getWalPath() {
  return path.join(getHubStateDir(), 'bridge-wal.json');
}

export function getInboundLeasesPath() {
  return path.join(getHubStateDir(), 'inbound-leases.json');
}

export function getHooksMetaPath() {
  return path.join(getHubStateDir(), 'hooks-meta.json');
}

export function getHubConfigPath() {
  return path.join(getAppDataRoot(), 'config.json');
}

export function getRelayPipeName(override = null) {
  if (override) return override;
  if (process.env.TRI_AGENT_RELAY_PIPE) return process.env.TRI_AGENT_RELAY_PIPE;
  if (process.platform === 'win32') {
    return '\\\\.\\pipe\\tri-agent-bridge-relay';
  }
  return path.join(getHubRunDir(), 'bridge-relay.sock');
}

export function ensureHubDirs() {
  for (const dir of [getAppDataRoot(), getHubRunDir(), getHubStateDir(), getHubLogsDir(), getHubBinDir()]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function sleepSyncMs(ms) {
  const arr = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(arr, 0, 0, ms);
}

export function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const suffix = `${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const tmpPath = `${filePath}.${suffix}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES')) {
        sleepSyncMs(15 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  try {
    fs.unlinkSync(tmpPath);
  } catch {
    // ignore cleanup error
  }
  throw lastErr;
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
