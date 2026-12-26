import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  getHooksMetaPath,
  getInboundLeasesPath,
  getWalPath,
  readJsonSafe,
  writeJsonAtomic,
} from './paths.mjs';
import { appendAuditEvent } from './audit.mjs';

const DEFAULT_LEASE_TTL_MS = 30 * 60 * 1000;
const MAX_WAL_ENTRIES = 1000;

function emptyWal() {
  return { version: 1, updatedAt: new Date().toISOString(), entries: {} };
}

function emptyLeases() {
  return { version: 1, updatedAt: new Date().toISOString(), leases: {} };
}

/**
 * Persistent Write-Ahead Log with crash-recovery deliveryInDoubt fencing (the-dealer pattern).
 * Before calling `agentapi send-message`, caller invokes `beginWakeDelivery(id)` which durably
 * persists `deliveryInDoubt: true`. If the process crashes mid-dispatch, startup recovery marks
 * the entry `in_doubt_manual_review` instead of blindly re-injecting a duplicate wake.
 */
export class BridgeWalStore {
  constructor({ filePath = null, auditPath = null } = {}) {
    this.filePath = filePath || getWalPath();
    this.auditPath = auditPath || null;
  }

  load() {
    const raw = readJsonSafe(this.filePath, null);
    if (!raw || typeof raw !== 'object') return emptyWal();
    return {
      version: 1,
      updatedAt: raw.updatedAt || new Date().toISOString(),
      entries: raw.entries && typeof raw.entries === 'object' ? raw.entries : {},
    };
  }

  save(data) {
    const entries = data.entries || {};
    const list = Object.entries(entries);
    if (list.length > MAX_WAL_ENTRIES) {
      list.sort((a, b) => String(a[1]?.updatedAt || '').localeCompare(String(b[1]?.updatedAt || '')));
      const drop = list.length - MAX_WAL_ENTRIES;
      for (let i = 0; i < drop; i++) {
        if (list[i][1]?.state !== 'queued' && list[i][1]?.state !== 'waking') {
          delete entries[list[i][0]];
        }
      }
    }
    const next = {
      version: 1,
      updatedAt: new Date().toISOString(),
      entries,
    };
    writeJsonAtomic(this.filePath, next);
    return next;
  }

  /**
   * Startup crash recovery: fence any entry left mid-wake (`deliveryInDoubt: true`).
   */
  recoverOnStartup() {
    const wal = this.load();
    const fenced = [];
    const now = new Date().toISOString();
    for (const entry of Object.values(wal.entries)) {
      if (entry.state === 'waking' && entry.deliveryInDoubt) {
        entry.state = 'in_doubt_manual_review';
        entry.recoveredAt = now;
        entry.updatedAt = now;
        fenced.push(entry);
        appendAuditEvent(
          {
            type: 'wal_delivery_in_doubt_fenced',
            walId: entry.id,
            correlationId: entry.correlationId,
            conversationId: entry.conversationId,
            threadId: entry.threadId,
            decision: 'fenced',
            reason: 'Process exited while deliveryInDoubt=true; refusing blind duplicate wake.',
          },
          { auditPath: this.auditPath }
        );
      }
    }
    if (fenced.length > 0) this.save(wal);
    return { fencedCount: fenced.length, fenced };
  }

  enqueue({
    correlationId,
    threadId,
    anchorId,
    conversationId,
    projectId = null,
    hopCount,
    maxHops,
    from = null,
    to = null,
    subject = null,
    body,
    wakeMessage,
    allowedReadRoots = [],
  }) {
    const wal = this.load();
    // Deduplicate by correlationId at the WAL layer too
    const existing = Object.values(wal.entries).find((e) => e.correlationId === correlationId);
    if (existing) {
      return { created: false, duplicate: true, entry: existing };
    }
    const now = new Date().toISOString();
    const id = `wal-${crypto.randomBytes(6).toString('hex')}`;
    const entry = {
      id,
      correlationId,
      threadId,
      anchorId,
      conversationId,
      projectId,
      hopCount,
      maxHops,
      from,
      to,
      subject,
      body,
      wakeMessage,
      allowedReadRoots,
      state: 'queued',
      deliveryInDoubt: false,
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      wakeStartedAt: null,
      dispatchedAt: null,
      repliedAt: null,
      lastError: null,
    };
    wal.entries[id] = entry;
    this.save(wal);
    return { created: true, duplicate: false, entry };
  }

  /**
   * Persist `deliveryInDoubt: true` BEFORE launching `agentapi send-message`.
   */
  beginWakeDelivery(walId) {
    const wal = this.load();
    const entry = wal.entries[walId];
    if (!entry) throw new Error(`WAL entry not found: ${walId}`);
    if (entry.deliveryInDoubt || entry.state === 'in_doubt_manual_review') {
      const err = new Error(`WAL_DELIVERY_IN_DOUBT: Refusing duplicate wake for ${walId}.`);
      err.code = 'WAL_DELIVERY_IN_DOUBT';
      throw err;
    }
    if (entry.state !== 'queued') {
      const err = new Error(`WAL_INVALID_STATE: Cannot begin wake from state "${entry.state}".`);
      err.code = 'WAL_INVALID_STATE';
      throw err;
    }
    const now = new Date().toISOString();
    entry.state = 'waking';
    entry.deliveryInDoubt = true;
    entry.attempts = (entry.attempts || 0) + 1;
    entry.wakeStartedAt = now;
    entry.updatedAt = now;
    this.save(wal);
    return entry;
  }

  markDispatched(walId, { details = null } = {}) {
    const wal = this.load();
    const entry = wal.entries[walId];
    if (!entry) return null;
    const now = new Date().toISOString();
    entry.state = 'dispatched';
    entry.deliveryInDoubt = false;
    entry.dispatchedAt = now;
    entry.updatedAt = now;
    if (details) entry.dispatchDetails = details;
    this.save(wal);
    return entry;
  }

  markFailed(walId, errorMessage, { keepInDoubt = false } = {}) {
    const wal = this.load();
    const entry = wal.entries[walId];
    if (!entry) return null;
    const now = new Date().toISOString();
    entry.state = keepInDoubt ? 'in_doubt_manual_review' : 'failed';
    entry.deliveryInDoubt = Boolean(keepInDoubt);
    entry.lastError = String(errorMessage || 'Unknown error');
    entry.updatedAt = now;
    this.save(wal);
    return entry;
  }

  markRepliedByCorrelation(correlationId, { replySource = 'hub_reply', replyAnchorId = null } = {}) {
    const wal = this.load();
    const entry = Object.values(wal.entries).find((e) => e.correlationId === correlationId);
    if (!entry) return null;
    const now = new Date().toISOString();
    entry.state = 'replied';
    entry.deliveryInDoubt = false;
    entry.replySource = replySource;
    entry.replyAnchorId = replyAnchorId;
    entry.repliedAt = now;
    entry.updatedAt = now;
    this.save(wal);
    return entry;
  }

  listQueued() {
    const wal = this.load();
    return Object.values(wal.entries)
      .filter((e) => e.state === 'queued' && !e.deliveryInDoubt)
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  }

  getById(walId) {
    return this.load().entries[walId] || null;
  }

  getByCorrelationId(correlationId) {
    const wal = this.load();
    return Object.values(wal.entries).find((e) => e.correlationId === correlationId) || null;
  }
}

/**
 * Atomic file-backed lease table read synchronously (<1ms, zero network) by `hook-runner.mjs`.
 * Enforces Marcus Vance's BUSY-turn lock-in:
 * - Queued wakes start in `pending_wake` (NOT `active`), so active Owner turns stay uninterrupted.
 * - `PreInvocation` arms the lease (`pending_wake` -> `active`) only when the bridged turn actually starts.
 * - `Stop` clears ONLY the exact started `correlationId` when `fullyIdle === true` on the root conversation.
 */
export class InboundLeaseStore {
  constructor({ filePath = null } = {}) {
    this.filePath = filePath || getInboundLeasesPath();
  }

  load() {
    const raw = readJsonSafe(this.filePath, null);
    if (!raw || typeof raw !== 'object') return emptyLeases();
    return {
      version: 1,
      updatedAt: raw.updatedAt || new Date().toISOString(),
      leases: raw.leases && typeof raw.leases === 'object' ? raw.leases : {},
    };
  }

  save(data) {
    const next = {
      version: 1,
      updatedAt: new Date().toISOString(),
      leases: data.leases || {},
    };
    writeJsonAtomic(this.filePath, next);
    return next;
  }

  /**
   * Register a queued inbound wake in `pending_wake` state (never arms mid-Owner-turn).
   */
  registerPendingWake({
    conversationId,
    correlationId,
    threadId,
    anchorId = null,
    hopCount = 1,
    maxHops = 6,
    allowedReadRoots = [],
    protectedRoots = [],
    ttlMs = DEFAULT_LEASE_TTL_MS,
  }) {
    const store = this.load();
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const existing = store.leases[conversationId];
    const queue = Array.isArray(existing?.pendingQueue) ? [...existing.pendingQueue] : [];
    const alreadyQueued = queue.some((q) => q.correlationId === correlationId) ||
      (existing?.active && existing.active.correlationId === correlationId);
    if (!alreadyQueued) {
      queue.push({
        conversationId,
        rootConversationId: conversationId,
        correlationId,
        threadId,
        anchorId,
        hopCount,
        maxHops,
        allowWrite: false,
        allowedReadRoots,
        protectedRoots,
        state: 'pending_wake',
        replied: false,
        createdAt: now,
        armedAt: null,
        expiresAt: new Date(nowMs + ttlMs).toISOString(),
      });
    }
    store.leases[conversationId] = {
      active: existing?.active || null,
      pendingQueue: queue,
      updatedAt: now,
    };
    this.save(store);
    return store.leases[conversationId];
  }

  /**
   * Arm the matching pending wake into `active` state (called by `PreInvocation`).
   */
  armLease(conversationId, correlationId = null) {
    const store = this.load();
    const slot = store.leases[conversationId];
    if (!slot) return null;
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();

    // If already active for this correlationId (or any non-expired active lease), keep active
    if (slot.active && slot.active.state === 'active') {
      if (!slot.active.expiresAt || Date.parse(slot.active.expiresAt) > nowMs) {
        if (!correlationId || slot.active.correlationId === correlationId) {
          return slot.active;
        }
      }
    }

    const queue = Array.isArray(slot.pendingQueue) ? slot.pendingQueue : [];
    const idx = correlationId
      ? queue.findIndex((item) => item.correlationId === correlationId)
      : 0;
    if (idx === -1 || queue.length === 0) return null;

    const [picked] = queue.splice(idx, 1);
    picked.state = 'active';
    picked.armedAt = now;
    slot.active = picked;
    slot.pendingQueue = queue;
    slot.updatedAt = now;
    this.save(store);
    return picked;
  }

  /**
   * Find an active untrusted inbound lease for either `conversationId` or `rootConversationId`
   * (enforcing subagent inheritance via rootConversationId).
   */
  getActiveLease({ conversationId = null, rootConversationId = null } = {}) {
    const store = this.load();
    const nowMs = Date.now();
    const keys = [rootConversationId, conversationId].filter(Boolean);
    for (const key of keys) {
      const slot = store.leases[key];
      const active = slot?.active;
      if (!active || active.state !== 'active') continue;
      if (active.expiresAt && Date.parse(active.expiresAt) <= nowMs) continue;
      return active;
    }
    return null;
  }

  getSlot(conversationId) {
    if (!conversationId) return null;
    return this.load().leases[conversationId] || null;
  }

  markReplied({ conversationId, rootConversationId = null, correlationId }) {
    const store = this.load();
    const keys = [rootConversationId, conversationId].filter(Boolean);
    for (const key of keys) {
      const slot = store.leases[key];
      if (slot?.active && (!correlationId || slot.active.correlationId === correlationId)) {
        slot.active.replied = true;
        slot.active.repliedAt = new Date().toISOString();
        slot.updatedAt = slot.active.repliedAt;
        this.save(store);
        return slot.active;
      }
    }
    return null;
  }

  /**
   * Clear ONLY the started active lease matching `correlationId` (called by `Stop` on `fullyIdle: true`).
   */
  clearActiveLease(conversationId, correlationId = null) {
    const store = this.load();
    const slot = store.leases[conversationId];
    if (!slot?.active) return { cleared: false, reason: 'no_active_lease' };
    if (correlationId && slot.active.correlationId !== correlationId) {
      return {
        cleared: false,
        reason: 'correlation_mismatch',
        activeCorrelationId: slot.active.correlationId,
      };
    }
    const clearedLease = { ...slot.active, state: 'completed', completedAt: new Date().toISOString() };
    slot.active = null;
    slot.updatedAt = clearedLease.completedAt;
    if (!slot.pendingQueue || slot.pendingQueue.length === 0) {
      delete store.leases[conversationId];
    }
    this.save(store);
    return { cleared: true, lease: clearedLease };
  }
}

export function readHooksMeta(filePath = null) {
  return readJsonSafe(filePath || getHooksMetaPath(), null);
}

export function writeHooksMeta(meta, filePath = null) {
  const target = filePath || getHooksMetaPath();
  writeJsonAtomic(target, meta);
  return meta;
}

/**
 * Capture appVersion + file mtimes at daemon startup to detect stale long-lived daemons (ResumeForge pattern).
 */
export function captureCodeFingerprint({ appVersion = '0.1.0', files = [] } = {}) {
  const mtimes = {};
  for (const file of files) {
    try {
      const stat = fs.statSync(file);
      mtimes[file] = stat.mtimeMs;
    } catch {
      mtimes[file] = null;
    }
  }
  return {
    appVersion,
    capturedAt: new Date().toISOString(),
    mtimes,
  };
}

export function checkCodeStaleness(fingerprint) {
  if (!fingerprint || typeof fingerprint !== 'object') {
    return { stale: false, changedFiles: [] };
  }
  const changedFiles = [];
  for (const [file, prevMtime] of Object.entries(fingerprint.mtimes || {})) {
    try {
      const stat = fs.statSync(file);
      if (prevMtime !== null && Math.abs(stat.mtimeMs - prevMtime) > 1) {
        changedFiles.push({ file, prevMtime, currentMtime: stat.mtimeMs });
      }
    } catch {
      if (prevMtime !== null) {
        changedFiles.push({ file, prevMtime, currentMtime: null });
      }
    }
  }
  return {
    stale: changedFiles.length > 0,
    appVersion: fingerprint.appVersion || null,
    changedFiles,
  };
}
