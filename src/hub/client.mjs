import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrubLoopbackProxyEnv, spawnDetachedProcess } from '../shared/detached-spawn.mjs';
import { getHubInfoPath, isProcessAlive, readJsonSafe } from './paths.mjs';
import { readHubToken } from './security.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HUB_DAEMON_SCRIPT = path.resolve(__dirname, '..', '..', 'bin', 'tri-agent-hubd.mjs');

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function getHubHealth(info = readJsonSafe(getHubInfoPath(), null)) {
  scrubLoopbackProxyEnv(process.env);
  if (!info?.port) return null;
  if (info.pid && !isProcessAlive(info.pid)) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function ensureHubRunning({ timeoutMs = 15000 } = {}) {
  const existing = readJsonSafe(getHubInfoPath(), null);
  const health = await getHubHealth(existing);
  if (health?.ok && existing?.port) {
    return existing;
  }

  spawnDetachedProcess(process.execPath, [HUB_DAEMON_SCRIPT], {
    windowsHide: true,
  });

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(250);
    const info = readJsonSafe(getHubInfoPath(), null);
    if (info?.port) {
      const h = await getHubHealth(info);
      if (h?.ok) return info;
    }
  }
  throw new Error(`Timed out waiting for tri-agent-hubd to start after ${timeoutMs}ms.`);
}

export async function hubRequest(route, { method = 'GET', body = undefined, caller = 'cli', timeoutMs = 60000 } = {}) {
  scrubLoopbackProxyEnv(process.env);
  const info = await ensureHubRunning();
  const token = readHubToken();
  if (!token) {
    throw new Error('Hub bearer token missing (hub.token). Restart tri-agent-hubd.');
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    'X-Tri-Agent-Caller': caller,
  };
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  const res = await fetch(`http://127.0.0.1:${info.port}${route}`, {
    method,
    headers,
    body: payload,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    const err = new Error(json?.error || `Hub HTTP ${res.status}: ${text.slice(0, 300)}`);
    err.code = json?.code || `HTTP_${res.status}`;
    err.statusCode = res.status;
    err.details = json;
    throw err;
  }
  return json;
}

export async function stopHubDaemon() {
  const info = readJsonSafe(getHubInfoPath(), null);
  const health = await getHubHealth(info);
  if (!health?.ok) return { ok: true, alreadyStopped: true };
  try {
    await hubRequest('/v1/shutdown', { method: 'POST', timeoutMs: 5000 });
  } catch {
    if (info?.pid && isProcessAlive(info.pid)) {
      try {
        process.kill(info.pid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
  }
  return { ok: true, stoppedPid: info?.pid || null };
}
