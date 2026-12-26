import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { ensureHubDirs, getHubConfigPath, getHubTokenPath, readJsonSafe, writeJsonAtomic } from './paths.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const DEFAULT_CONFIG = {
  preferredPort: 47821,
  geminiBrowser: 'chrome',
  geminiDisableQuic: true,
  allowWriteRoots: [
    path.join(os.homedir(), '.gemini', 'antigravity', 'scratch'),
  ],
  maxHops: 2,
  maxBridgeHops: 6,
  allowTransitiveWrite: false,
  idleAutoShutdownMs: 30 * 60 * 1000,
  inboundRoutes: [],
  protectedRepoRoots: [REPO_ROOT],
};

export function loadHubConfig() {
  ensureHubDirs();
  const configPath = getHubConfigPath();
  const existing = readJsonSafe(configPath, null);
  if (!existing) {
    writeJsonAtomic(configPath, DEFAULT_CONFIG);
    return { ...DEFAULT_CONFIG };
  }
  const merged = {
    ...DEFAULT_CONFIG,
    ...existing,
    geminiBrowser: typeof existing.geminiBrowser === 'string' && existing.geminiBrowser.trim()
      ? existing.geminiBrowser.trim().toLowerCase()
      : DEFAULT_CONFIG.geminiBrowser,
    geminiDisableQuic: typeof existing.geminiDisableQuic === 'boolean'
      ? existing.geminiDisableQuic
      : DEFAULT_CONFIG.geminiDisableQuic,
    allowWriteRoots: Array.isArray(existing.allowWriteRoots)
      ? existing.allowWriteRoots
      : DEFAULT_CONFIG.allowWriteRoots,
    inboundRoutes: Array.isArray(existing.inboundRoutes)
      ? existing.inboundRoutes
      : DEFAULT_CONFIG.inboundRoutes,
    protectedRepoRoots: Array.isArray(existing.protectedRepoRoots)
      ? existing.protectedRepoRoots
      : DEFAULT_CONFIG.protectedRepoRoots,
  };
  return merged;
}

export function saveHubConfig(nextConfig) {
  ensureHubDirs();
  const configPath = getHubConfigPath();
  const merged = {
    ...DEFAULT_CONFIG,
    ...nextConfig,
  };
  writeJsonAtomic(configPath, merged);
  return merged;
}

export function resolveInboundRoute(config, threadId, requestedConversationId = null) {
  const routes = Array.isArray(config?.inboundRoutes) ? config.inboundRoutes : [];
  const normalizedThread = String(threadId || '').trim();
  if (!normalizedThread) return null;
  const route = routes.find((entry) => entry && entry.enabled !== false && String(entry.threadId || '').trim() === normalizedThread);
  if (!route) return null;
  const routeConvId = String(route.conversationId || '').trim();
  const requested = String(requestedConversationId || '').trim();
  if (requested && routeConvId && requested !== routeConvId) {
    return {
      allowed: false,
      code: 'TARGET_CONVERSATION_MISMATCH',
      reason: `Envelope targetConversationId "${requested}" does not match allowlisted route conversationId "${routeConvId}" for thread "${normalizedThread}".`,
      route,
    };
  }
  const conversationId = routeConvId || requested;
  if (!conversationId) {
    return {
      allowed: false,
      code: 'MISSING_TARGET_CONVERSATION',
      reason: `Allowlisted route for thread "${normalizedThread}" has no target conversationId.`,
      route,
    };
  }
  return {
    allowed: true,
    route: {
      threadId: normalizedThread,
      conversationId,
      projectId: route.projectId ? String(route.projectId).trim() : null,
      allowWrite: false, // Phase 1 hard-enforced read-only boundary
      allowedReadRoots: Array.isArray(route.allowedReadRoots) ? route.allowedReadRoots.map((r) => path.resolve(r)) : [],
      label: route.label || normalizedThread,
    },
  };
}

export function lockFileToCurrentUser(filePath) {
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore
    }
    return;
  }
  const username = process.env.USERNAME || os.userInfo().username;
  if (!username) return;
  try {
    execFileSync('icacls', [filePath, '/inheritance:r', '/grant:r', `${username}:(R,W)`], {
      stdio: 'ignore',
      windowsHide: true,
    });
  } catch {
    // Non-fatal if icacls is restricted in a sandboxed environment
  }
}

export function ensureHubToken() {
  ensureHubDirs();
  const tokenPath = getHubTokenPath();
  if (fs.existsSync(tokenPath)) {
    const token = fs.readFileSync(tokenPath, 'utf8').trim();
    if (token.length >= 32) {
      return token;
    }
  }
  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(tokenPath, token, { encoding: 'utf8', mode: 0o600 });
  lockFileToCurrentUser(tokenPath);
  return token;
}

export function readHubToken() {
  const tokenPath = getHubTokenPath();
  if (!fs.existsSync(tokenPath)) return null;
  const token = fs.readFileSync(tokenPath, 'utf8').trim();
  return token.length >= 32 ? token : null;
}

export function verifyBearerToken(authHeader, expectedToken) {
  if (!authHeader || !expectedToken) return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return false;
  const provided = Buffer.from(match[1].trim(), 'utf8');
  const expected = Buffer.from(expectedToken, 'utf8');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(provided, expected);
}

export function isPathInsideRoot(candidatePath, rootPath) {
  const resolvedCandidate = path.resolve(candidatePath).toLowerCase();
  const resolvedRoot = path.resolve(rootPath).toLowerCase();
  const normalizedRoot = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  return resolvedCandidate === resolvedRoot || resolvedCandidate.startsWith(normalizedRoot);
}

export function validateAllowWrite({ allowWrite, cwd, hopCount = 0, config }) {
  if (!allowWrite) return { allowed: false, effectiveCwd: cwd ? path.resolve(cwd) : null };
  if (!config.allowTransitiveWrite && hopCount > 0) {
    throw Object.assign(
      new Error(`WRITE_DENIED_TRANSITIVE: allowWrite=true is blocked when hopCount=${hopCount} > 0.`),
      { code: 'WRITE_DENIED_TRANSITIVE', statusCode: 403 }
    );
  }
  if (!cwd || typeof cwd !== 'string') {
    throw Object.assign(
      new Error('WRITE_DENIED_NO_CWD: allowWrite=true requires an explicit cwd inside allowWriteRoots.'),
      { code: 'WRITE_DENIED_NO_CWD', statusCode: 400 }
    );
  }
  const resolvedCwd = path.resolve(cwd);
  const ok = (config.allowWriteRoots || []).some((root) => isPathInsideRoot(resolvedCwd, root));
  if (!ok) {
    throw Object.assign(
      new Error(
        `WRITE_DENIED_PATH: "${resolvedCwd}" is outside allowWriteRoots in ${getHubConfigPath()}.`
      ),
      { code: 'WRITE_DENIED_PATH', statusCode: 403 }
    );
  }
  return { allowed: true, effectiveCwd: resolvedCwd };
}

export class LoopGuard {
  constructor({ defaultMaxHops = 2, ttlMs = 30 * 60 * 1000 } = {}) {
    this.defaultMaxHops = defaultMaxHops;
    this.ttlMs = ttlMs;
    this.traces = new Map(); // traceId -> { activeTargets: Set, updatedAt }
  }

  prune() {
    const cutoff = Date.now() - this.ttlMs;
    for (const [id, entry] of this.traces.entries()) {
      if (entry.updatedAt < cutoff && entry.activeTargets.size === 0) {
        this.traces.delete(id);
      }
    }
  }

  enter({ caller, target, trace = null, allowSelf = false }) {
    this.prune();
    if (caller && caller !== 'cli' && caller === target && !allowSelf) {
      throw Object.assign(
        new Error(`LOOP_PREVENTED: Self-call (${caller} -> ${target}) blocked unless allowSelf=true.`),
        { code: 'LOOP_PREVENTED', statusCode: 409 }
      );
    }

    const traceId = trace?.traceId || crypto.randomUUID();
    const hopCount = Number.isInteger(trace?.hopCount) ? trace.hopCount : 0;
    const maxHops = Number.isInteger(trace?.maxHops) ? trace.maxHops : this.defaultMaxHops;

    if (hopCount >= maxHops) {
      throw Object.assign(
        new Error(`LOOP_PREVENTED: hopCount (${hopCount}) >= maxHops (${maxHops}) for traceId=${traceId}.`),
        { code: 'LOOP_PREVENTED', statusCode: 409 }
      );
    }

    let entry = this.traces.get(traceId);
    if (!entry) {
      entry = { activeTargets: new Set(), updatedAt: Date.now() };
      this.traces.set(traceId, entry);
    }
    if (entry.activeTargets.has(target)) {
      throw Object.assign(
        new Error(`LOOP_PREVENTED: Ping-pong cycle detected for target "${target}" in traceId=${traceId}.`),
        { code: 'LOOP_PREVENTED', statusCode: 409 }
      );
    }

    entry.activeTargets.add(target);
    entry.updatedAt = Date.now();

    return {
      traceId,
      hopCount,
      maxHops,
      nextHopCount: hopCount + 1,
      release: () => {
        const current = this.traces.get(traceId);
        if (current) {
          current.activeTargets.delete(target);
          current.updatedAt = Date.now();
        }
      },
    };
  }
}

export function stampMetaHeader({ prompt, traceId, hopCount, maxHops, origin }) {
  return `[tri-agent-meta traceId=${traceId} hop=${hopCount} maxHops=${maxHops} origin=${origin || 'cli'}]\n${prompt}`;
}
