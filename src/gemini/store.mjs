import fs from 'node:fs';
import { ensureDataDirs, getBrowserEngine, getLockFilePath, getThreadsStorePath } from './paths.mjs';

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDataDirs();
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

export function loadThreads() {
  const store = readJsonSafe(getThreadsStorePath(), { threads: {} });
  return store.threads && typeof store.threads === 'object' ? store.threads : {};
}

export function saveThread(entry) {
  const threads = loadThreads();
  const key = entry.threadId || entry.alias || entry.url;
  const existing = threads[key] || {};
  const merged = {
    ...existing,
    ...entry,
    updatedAt: new Date().toISOString(),
    createdAt: existing.createdAt || new Date().toISOString(),
  };
  threads[key] = merged;

  // Keep aliases unique across threads if reassigned
  if (merged.alias) {
    for (const [k, v] of Object.entries(threads)) {
      if (k !== key && v.alias === merged.alias) {
        delete v.alias;
      }
    }
  }

  writeJsonAtomic(getThreadsStorePath(), { threads });
  return merged;
}

export function resolveThreadTarget(ref) {
  if (!ref) return null;
  const trimmed = ref.trim();
  if (/^https?:\/\/gemini\.google\.com\//i.test(trimmed)) {
    return { url: trimmed, threadId: extractThreadIdFromUrl(trimmed) };
  }

  const threads = loadThreads();
  // Exact key match (threadId)
  if (threads[trimmed]) {
    return threads[trimmed];
  }
  // Alias match (case-insensitive)
  const lower = trimmed.toLowerCase();
  for (const item of Object.values(threads)) {
    if (item.alias && item.alias.toLowerCase() === lower) {
      return item;
    }
  }
  // Prefix/ID match -> assume /app/<id>
  if (/^[a-zA-Z0-9_-]{8,}$/.test(trimmed)) {
    return {
      threadId: trimmed,
      url: `https://gemini.google.com/app/${trimmed}`,
    };
  }
  throw new Error(
    `Unknown thread reference "${ref}". Provide a saved alias, a Gemini thread ID, or a full https://gemini.google.com/... URL.`
  );
}

export function extractThreadIdFromUrl(url) {
  if (!url) return null;
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    // Patterns:
    // /app/<chatId>
    // /u/<idx>/app/<chatId>
    // /gem/<gemId>/<chatId>
    // /u/<idx>/gem/<gemId>/<chatId>
    const appIdx = parts.indexOf('app');
    if (appIdx !== -1 && parts[appIdx + 1]) {
      return parts[appIdx + 1];
    }
    const gemIdx = parts.indexOf('gem');
    if (gemIdx !== -1 && parts[gemIdx + 2]) {
      return parts[gemIdx + 2];
    }
    return null;
  } catch {
    return null;
  }
}

export function extractGemIdFromUrl(ref) {
  if (!ref) return null;
  const trimmed = ref.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  try {
    const u = new URL(trimmed);
    const parts = u.pathname.split('/').filter(Boolean);
    const gemIdx = parts.indexOf('gem');
    if (gemIdx !== -1 && parts[gemIdx + 1]) {
      return parts[gemIdx + 1];
    }
  } catch {
    // ignore
  }
  return null;
}

export function buildGemUrl(gemRef) {
  if (!gemRef) return null;
  const trimmed = gemRef.trim();
  if (/^https?:\/\/gemini\.google\.com\//i.test(trimmed)) {
    return trimmed;
  }
  return `https://gemini.google.com/gem/${encodeURIComponent(trimmed)}`;
}

function isPidAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function isLockStale(lockPath) {
  let stat = null;
  try {
    stat = fs.statSync(lockPath);
  } catch {
    return { missing: true, stale: false, info: null };
  }

  const info = readJsonSafe(lockPath, null);
  const ageMs = Date.now() - stat.mtimeMs;
  const staleByPid = Boolean(info?.pid && !isPidAlive(info.pid));
  // Only treat an unreadable/empty lock as stale after 5s so we never steal a lock mid-write
  const staleByCorrupt = !info && ageMs > 5000;
  const staleByAge = Boolean(
    info?.acquiredAt && Date.now() - Date.parse(info.acquiredAt) > 35 * 60 * 1000
  );

  return {
    missing: false,
    stale: staleByPid || staleByCorrupt || staleByAge,
    info,
  };
}

function tryAcquireLockFile(lockPath, ownerId) {
  try {
    const fd = fs.openSync(lockPath, 'wx');
    try {
      fs.writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, ownerId, acquiredAt: new Date().toISOString() }),
        'utf8'
      );
    } finally {
      fs.closeSync(fd);
    }
    return { acquired: true, info: null };
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    const status = isLockStale(lockPath);
    if (status.missing) {
      return { acquired: false, retryImmediately: true, info: null };
    }
    if (status.stale) {
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // race ok
      }
      return { acquired: false, retryImmediately: true, info: status.info };
    }
    return { acquired: false, retryImmediately: false, info: status.info };
  }
}

function releaseLockFile(lockPath, ownerId) {
  try {
    const info = readJsonSafe(lockPath, null);
    if (info?.ownerId === ownerId) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // ignore
  }
}

export function isBrowserLockHeld({ engine = null } = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  const lockPath = getLockFilePath(resolvedEngine);
  const status = isLockStale(lockPath);
  if (status.missing || status.stale) {
    return { locked: false, pid: null, lockPath, engine: resolvedEngine };
  }
  return {
    locked: true,
    pid: status.info?.pid || null,
    ownerId: status.info?.ownerId || null,
    acquiredAt: status.info?.acquiredAt || null,
    lockPath,
    engine: resolvedEngine,
  };
}

export async function tryBrowserLock(fn, { engine = null } = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  ensureDataDirs(resolvedEngine);
  const lockPath = getLockFilePath(resolvedEngine);
  const ownerId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  let attempt = tryAcquireLockFile(lockPath, ownerId);
  if (!attempt.acquired && attempt.retryImmediately) {
    attempt = tryAcquireLockFile(lockPath, ownerId);
  }
  if (!attempt.acquired) {
    return {
      acquired: false,
      heldByPid: attempt.info?.pid || null,
      lockPath,
      engine: resolvedEngine,
    };
  }

  try {
    const result = await fn();
    return { acquired: true, result, lockPath, engine: resolvedEngine };
  } finally {
    releaseLockFile(lockPath, ownerId);
  }
}

export async function withBrowserLock(fn, { timeoutMs = 120000, engine = null } = {}) {
  const resolvedEngine = getBrowserEngine(engine);
  ensureDataDirs(resolvedEngine);
  const lockPath = getLockFilePath(resolvedEngine);
  const deadline = Date.now() + timeoutMs;
  const ownerId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  while (true) {
    const attempt = tryAcquireLockFile(lockPath, ownerId);
    if (attempt.acquired) break;
    if (attempt.retryImmediately) continue;

    if (Date.now() > deadline) {
      throw new Error(
        `Timed out waiting for Gemini browser lock (${lockPath}) held by PID ${attempt.info?.pid || 'unknown'}.`
      );
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  try {
    return await fn();
  } finally {
    releaseLockFile(lockPath, ownerId);
  }
}
