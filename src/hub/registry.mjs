import crypto from 'node:crypto';
import { ensureHubDirs, getRegistryPath, readJsonSafe, writeJsonAtomic } from './paths.mjs';

const EMPTY_STATE = {
  version: 1,
  threads: {}, // logicalThreadId -> { id, target, title, nativeIds: [], cwd, createdAt, updatedAt, metadata }
};

export class HubRegistry {
  constructor(filePath = getRegistryPath()) {
    this.filePath = filePath;
    ensureHubDirs();
    const loaded = readJsonSafe(this.filePath, null);
    this.state = loaded && typeof loaded === 'object' && loaded.threads
      ? loaded
      : structuredClone(EMPTY_STATE);
  }

  save() {
    writeJsonAtomic(this.filePath, this.state);
  }

  findByAnyId(target, id) {
    if (!id) return null;
    const direct = this.state.threads[id];
    if (direct && (!target || direct.target === target)) {
      return direct;
    }
    for (const entry of Object.values(this.state.threads)) {
      if (target && entry.target !== target) continue;
      if (Array.isArray(entry.nativeIds) && entry.nativeIds.includes(id)) {
        return entry;
      }
    }
    return null;
  }

  createThread({ target, nativeId, title = null, cwd = null, id = null, metadata = {} }) {
    const now = new Date().toISOString();
    const logicalId = id || (target === 'antigravity' ? `agy-${crypto.randomUUID().slice(0, 8)}` : nativeId || crypto.randomUUID());
    const existing = this.state.threads[logicalId];
    if (existing) {
      if (nativeId && !existing.nativeIds.includes(nativeId)) {
        existing.nativeIds.push(nativeId);
      }
      if (title) existing.title = title;
      if (cwd) existing.cwd = cwd;
      existing.updatedAt = now;
      existing.metadata = { ...existing.metadata, ...metadata };
      this.save();
      return existing;
    }
    const entry = {
      id: logicalId,
      target,
      title: title || `${target} thread ${logicalId.slice(0, 8)}`,
      nativeIds: nativeId ? [nativeId] : [],
      cwd,
      createdAt: now,
      updatedAt: now,
      metadata,
    };
    this.state.threads[logicalId] = entry;
    this.save();
    return entry;
  }

  appendNativeId(logicalId, nativeId, { title = null } = {}) {
    const entry = this.state.threads[logicalId];
    if (!entry) return null;
    if (nativeId && !entry.nativeIds.includes(nativeId)) {
      entry.nativeIds.push(nativeId);
    }
    if (title) entry.title = title;
    entry.updatedAt = new Date().toISOString();
    this.save();
    return entry;
  }

  renameThread(target, id, title) {
    let entry = this.findByAnyId(target, id);
    if (!entry) {
      entry = this.createThread({ target, nativeId: id, title });
      return entry;
    }
    entry.title = title;
    entry.updatedAt = new Date().toISOString();
    this.save();
    return entry;
  }

  listThreads({ target = null, limit = 20 } = {}) {
    return Object.values(this.state.threads)
      .filter((t) => !target || t.target === target)
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(0, Math.max(1, limit));
  }
}
