import { getWatermarksPath, readJsonSafe, writeJsonAtomic } from './paths.mjs';
import { computeContentHash } from './bridge-protocol.mjs';

const MAX_SEEN_CORRELATIONS = 5000;
const MAX_ANCHORS_PER_THREAD = 1000;

function emptyStore() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    threads: {},
    seenCorrelationIds: {},
  };
}

export class WatermarkStore {
  constructor({ filePath = null } = {}) {
    this.filePath = filePath || getWatermarksPath();
  }

  load() {
    const raw = readJsonSafe(this.filePath, null);
    if (!raw || typeof raw !== 'object') return emptyStore();
    return {
      version: 1,
      updatedAt: raw.updatedAt || new Date().toISOString(),
      threads: raw.threads && typeof raw.threads === 'object' ? raw.threads : {},
      seenCorrelationIds:
        raw.seenCorrelationIds && typeof raw.seenCorrelationIds === 'object'
          ? raw.seenCorrelationIds
          : {},
    };
  }

  save(data) {
    const next = {
      version: 1,
      updatedAt: new Date().toISOString(),
      threads: data.threads || {},
      seenCorrelationIds: data.seenCorrelationIds || {},
    };
    this._prune(next);
    writeJsonAtomic(this.filePath, next);
    return next;
  }

  _prune(store) {
    const corrEntries = Object.entries(store.seenCorrelationIds || {});
    if (corrEntries.length > MAX_SEEN_CORRELATIONS) {
      corrEntries.sort((a, b) => String(a[1]?.seenAt || '').localeCompare(String(b[1]?.seenAt || '')));
      const dropCount = corrEntries.length - MAX_SEEN_CORRELATIONS;
      for (let i = 0; i < dropCount; i++) {
        delete store.seenCorrelationIds[corrEntries[i][0]];
      }
    }
    for (const thread of Object.values(store.threads || {})) {
      const anchorEntries = Object.entries(thread?.seenAnchors || {});
      if (anchorEntries.length > MAX_ANCHORS_PER_THREAD) {
        anchorEntries.sort((a, b) =>
          String(a[1]?.lastSeenAt || '').localeCompare(String(b[1]?.lastSeenAt || ''))
        );
        const dropCount = anchorEntries.length - MAX_ANCHORS_PER_THREAD;
        for (let i = 0; i < dropCount; i++) {
          delete thread.seenAnchors[anchorEntries[i][0]];
        }
      }
    }
  }

  isThreadSeeded(threadId) {
    const store = this.load();
    return Boolean(store.threads[threadId]?.seededAt);
  }

  hasSeenCorrelationId(correlationId) {
    if (!correlationId) return false;
    const store = this.load();
    return Boolean(store.seenCorrelationIds[correlationId]);
  }

  /**
   * SEED_ONLY initial attach: records all currently visible anchors as `seeded`
   * without emitting any historical events.
   */
  seedThread(threadId, anchors = []) {
    const store = this.load();
    const now = new Date().toISOString();
    const existing = store.threads[threadId];
    const seenAnchors = existing?.seenAnchors ? { ...existing.seenAnchors } : {};
    let added = 0;
    for (const item of anchors) {
      const anchorId = String(item?.anchorId || '').trim();
      if (!anchorId) continue;
      if (!seenAnchors[anchorId]) {
        seenAnchors[anchorId] = {
          contentHash: item.contentHash || computeContentHash(item.text || ''),
          status: 'seeded',
          firstSeenAt: now,
          lastSeenAt: now,
        };
        added++;
      }
    }
    store.threads[threadId] = {
      seededAt: existing?.seededAt || now,
      lastCheckedAt: now,
      seenAnchors,
    };
    this.save(store);
    return {
      threadId,
      newlySeeded: !existing?.seededAt,
      seededCount: added,
      totalAnchors: Object.keys(seenAnchors).length,
    };
  }

  /**
   * Given a live snapshot of finalized model-response anchors on a thread:
   * - If the thread has never been seeded, performs SEED_ONLY and returns `[]` (zero historical replay).
   * - Otherwise returns only unseen anchors (by `anchorId`, or updated `contentHash` only if previously
   *   marked non-terminal — never re-emits `seeded` or `dispatched` anchors).
   */
  findNewAnchors(threadId, anchors = []) {
    const store = this.load();
    const threadEntry = store.threads[threadId];
    if (!threadEntry?.seededAt) {
      const seeded = this.seedThread(threadId, anchors);
      return { seededOnly: true, seeded, candidates: [] };
    }
    const candidates = [];
    for (const item of anchors) {
      const anchorId = String(item?.anchorId || '').trim();
      if (!anchorId) continue;
      const contentHash = item.contentHash || computeContentHash(item.text || '');
      const prev = threadEntry.seenAnchors?.[anchorId];
      if (!prev) {
        candidates.push({ ...item, anchorId, contentHash });
      }
    }
    threadEntry.lastCheckedAt = new Date().toISOString();
    this.save(store);
    return { seededOnly: false, candidates };
  }

  /**
   * Mark an anchor (and optional correlationId) durably processed.
   */
  markAnchor(threadId, { anchorId, contentHash, status = 'dispatched', correlationId = null, hopCount = null }) {
    const store = this.load();
    const now = new Date().toISOString();
    if (!store.threads[threadId]) {
      store.threads[threadId] = { seededAt: now, lastCheckedAt: now, seenAnchors: {} };
    }
    const prev = store.threads[threadId].seenAnchors[anchorId];
    store.threads[threadId].seenAnchors[anchorId] = {
      contentHash: contentHash || prev?.contentHash || '',
      status,
      correlationId: correlationId || prev?.correlationId || null,
      firstSeenAt: prev?.firstSeenAt || now,
      lastSeenAt: now,
    };
    store.threads[threadId].lastCheckedAt = now;
    if (correlationId) {
      store.seenCorrelationIds[correlationId] = {
        threadId,
        anchorId,
        status,
        hopCount: Number.isInteger(hopCount) ? hopCount : null,
        seenAt: now,
      };
    }
    this.save(store);
    return store.threads[threadId].seenAnchors[anchorId];
  }

  getThreadSummary(threadId) {
    const store = this.load();
    const entry = store.threads[threadId];
    if (!entry) return null;
    return {
      threadId,
      seededAt: entry.seededAt || null,
      lastCheckedAt: entry.lastCheckedAt || null,
      anchorCount: Object.keys(entry.seenAnchors || {}).length,
    };
  }
}
