#!/usr/bin/env node
/**
 * Zero-dependency, zero-network Antigravity lifecycle hook runner for tri-agent-bridge.
 *
 * Dual-mode security model (Marcus Vance Phase 1 + ST1/ST3/ST4):
 * - Normal Owner turns (no active untrusted inbound lease): PreToolUse immediately returns {"decision":"allow"}.
 * - Active untrusted read-only inbound lease (inherited via rootConversationId): strict default-deny allowlist
 *   with Windows canonicalized path jail, secret denylist, protected repo guard, safe housekeeping tools, and
 *   exact-string call_mcp_tool allowlist (`tri-agent-hub`: `hub_reply`, `hub_status`, `thread_read`).
 * - Top-level try/catch ALWAYS exits 0 with fail-closed output so Antigravity never fails open (BUG-013).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { appendAuditEvent } from '../hub/audit.mjs';
import { getHubStateDir, readJsonSafe, writeJsonAtomic } from '../hub/paths.mjs';
import { InboundLeaseStore, readHooksMeta } from '../hub/wal.mjs';

export const SAFE_HOUSEKEEPING_TOOLS = new Set(['update_focus', 'update_steps']);

export const READ_ONLY_FILE_TOOLS = new Set([
  'read_file',
  'view_file',
  'view_file_outline',
  'view_code_item',
  'list_dir',
  'find_by_name',
  'grep_search',
]);

export const ALLOWED_MCP_SERVER = 'tri-agent-hub';
export const ALLOWED_MCP_TOOLS = new Set(['hub_reply', 'hub_status', 'thread_read']);

export const HARD_DENIED_TOOLS = new Set([
  'run_command',
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'run_workflow',
  'swarm',
  'send_message',
  'define_subagent',
  'invoke_subagent',
  'manage_task',
  'manage_subagents',
  'schedule',
  'ask_custom_permission',
]);

const PATH_ARG_KEY_RE = /^(path|absolutepath|targetfile|searchpath|directorypath|file_path|filepath|cwd|rootdir|dir|directory|targetpath)$/i;

const FORBIDDEN_PATH_SEGMENTS = new Set([
  '.git',
  '.ssh',
  '.aws',
  '.gnupg',
  '.gemini',
  '.codex',
  'profiles',
  'chrome-gemini-profile',
  'brave-gemini-profile',
]);

const FORBIDDEN_BASENAME_PATTERNS = [
  /^\.env(\..+)?$/i,
  /^cookies.*\.json$/i,
  /^cookies$/i,
  /^login data$/i,
  /^local state$/i,
  /^hub\.token$/i,
  /\.(pem|key|pfx|p12|kdbx|jks)$/i,
  /^(id_rsa|id_ed25519|id_ecdsa)(\.pub)?$/i,
  /^credentials\.json$/i,
  /^secrets?\.(json|ya?ml|toml|txt|env)$/i,
];

/**
 * Resolve & canonicalize a Windows/POSIX path cleanly using fs.realpathSync.native
 * (handling symlinks, junctions, 8.3 short names, `..`, and `\\?\` extended-length prefixes).
 */
export function canonicalizeFsPath(rawPath, baseCwd = null) {
  if (typeof rawPath !== 'string') return { ok: false, code: 'INVALID_PATH_TYPE' };
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return { ok: false, code: 'INVALID_PATH_VALUE' };
  }

  // Reject Windows device namespace and UNC network shares
  if (/^\\\\[.?]\\(GLOBALROOT|PHYSICALDRIVE|PIPE\\)/i.test(trimmed)) {
    return { ok: false, code: 'DEVICE_PATH_BLOCKED' };
  }
  if (/^\\\\[^\\.?]/.test(trimmed) || /^\/\/[^/]/.test(trimmed)) {
    return { ok: false, code: 'UNC_PATH_BLOCKED' };
  }

  // Strip \\?\ extended-length drive prefix before resolving
  let cleaned = trimmed;
  if (/^\\\\\?\\[A-Za-z]:/.test(cleaned)) {
    cleaned = cleaned.slice(4);
  } else if (/^\\\\\.\\[A-Za-z]:/.test(cleaned)) {
    cleaned = cleaned.slice(4);
  } else if (/^\\\\[.?]\\/.test(cleaned)) {
    return { ok: false, code: 'DEVICE_PATH_BLOCKED' };
  }

  const resolved = baseCwd && !path.isAbsolute(cleaned)
    ? path.resolve(baseCwd, cleaned)
    : path.resolve(cleaned);

  // Walk up until an existing ancestor is found, canonicalize via realpathSync.native, then re-append tail
  const tailSegments = [];
  let cursor = resolved;
  let canonicalBase = null;
  for (let depth = 0; depth < 64; depth++) {
    try {
      canonicalBase = fs.realpathSync.native(cursor);
      break;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      tailSegments.unshift(path.basename(cursor));
      cursor = parent;
    }
  }

  const finalPath = canonicalBase
    ? path.join(canonicalBase, ...tailSegments)
    : resolved;

  // Strip any \\?\ prefix returned by realpathSync.native
  const normalized = /^\\\\\?\\[A-Za-z]:/.test(finalPath) ? finalPath.slice(4) : finalPath;
  return { ok: true, resolved, canonical: normalized };
}

function normalizeForPrefixCompare(p) {
  const norm = path.normalize(p);
  return process.platform === 'win32' ? norm.toLowerCase() : norm;
}

export function isCanonicalPathInsideRoot(canonicalCandidate, rawRoot) {
  const rootCanon = canonicalizeFsPath(rawRoot);
  if (!rootCanon.ok) return false;
  const cand = normalizeForPrefixCompare(canonicalCandidate);
  const root = normalizeForPrefixCompare(rootCanon.canonical);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  return cand === root || cand.startsWith(rootWithSep);
}

/**
 * Check whether a canonical path hits any forbidden secret/profile/git segment or filename.
 */
export function checkSecretDenylist(canonicalPath) {
  const norm = path.normalize(canonicalPath);
  const lower = norm.toLowerCase();

  // Block tri-agent-bridge AppData runtime dir (tokens, profiles, cookies, state)
  if (lower.includes(`${path.sep}tri-agent-bridge${path.sep}`) && lower.includes(`${path.sep}appdata${path.sep}`)) {
    return { blocked: true, reason: 'tri-agent-bridge AppData directory is forbidden under untrusted leases.' };
  }

  const segments = norm.split(/[\\/]+/).filter(Boolean);
  for (const seg of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg.toLowerCase())) {
      return { blocked: true, reason: `Forbidden path segment "${seg}".` };
    }
  }
  const base = path.basename(norm);
  for (const re of FORBIDDEN_BASENAME_PATTERNS) {
    if (re.test(base)) {
      return { blocked: true, reason: `Forbidden sensitive filename "${base}".` };
    }
  }
  return { blocked: false };
}

/**
 * Collect all path-like arguments from a tool's `args` object (including nested structures).
 */
export function extractPathArgs(args, out = []) {
  if (!args || typeof args !== 'object') return out;
  if (Array.isArray(args)) {
    for (const item of args) {
      if (item && typeof item === 'object') extractPathArgs(item, out);
    }
    return out;
  }
  for (const [k, v] of Object.entries(args)) {
    if (PATH_ARG_KEY_RE.test(k)) {
      if (typeof v === 'string') {
        out.push({ key: k, value: v });
      } else if (Array.isArray(v)) {
        for (const elem of v) {
          if (typeof elem === 'string') out.push({ key: k, value: elem });
        }
      }
    } else if (v && typeof v === 'object') {
      extractPathArgs(v, out);
    }
  }
  return out;
}

/**
 * Dual-mode PreToolUse evaluator.
 */
export function evaluatePreToolUse(payload, { leaseStore = new InboundLeaseStore(), auditPath = null } = {}) {
  const conversationId = payload?.conversationId || null;
  const rootConversationId =
    payload?.rootConversationId ||
    payload?.root_conversation_id ||
    payload?.metadata?.rootConversationId ||
    null;
  const toolCall = payload?.toolCall || {};
  const toolName = String(toolCall.name || '').trim();
  const toolArgs = toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};

  // Check active untrusted inbound lease (including parent lease inherited via rootConversationId)
  const activeLease = leaseStore.getActiveLease({ conversationId, rootConversationId });

  // Mode 1: Normal Owner turn (no active untrusted lease) -> allow immediately
  if (!activeLease) {
    return { decision: 'allow' };
  }

  const auditBase = {
    type: 'hook_pre_tool_use',
    conversationId,
    rootConversationId: rootConversationId || activeLease.rootConversationId,
    correlationId: activeLease.correlationId,
    threadId: activeLease.threadId,
    toolName,
  };

  const deny = (reason, code = 'UNTRUSTED_LEASE_DENIED') => {
    appendAuditEvent({ ...auditBase, decision: 'deny', code, reason }, { auditPath });
    return { decision: 'deny', reason: `[tri-agent-bridge] ${reason}` };
  };

  const allow = (reason) => {
    appendAuditEvent({ ...auditBase, decision: 'allow', reason }, { auditPath });
    return { decision: 'allow' };
  };

  if (!toolName) {
    return deny('Missing tool name under active untrusted inbound lease.', 'MISSING_TOOL_NAME');
  }

  // Explicit hard-deny check (also catches EnableWriteTools / write / shell / orchestration)
  if (HARD_DENIED_TOOLS.has(toolName) || toolArgs.EnableWriteTools === true) {
    return deny(`Tool "${toolName}" is hard-denied during an active read-only untrusted inbound lease.`, 'HARD_DENIED_TOOL');
  }

  // Safe UI housekeeping allowlist
  if (SAFE_HOUSEKEEPING_TOOLS.has(toolName)) {
    return allow('Allowed safe UI housekeeping tool under untrusted lease.');
  }

  // Exact-string call_mcp_tool allowlist (ST4 verified lazy MCP surface)
  if (toolName === 'call_mcp_tool') {
    const serverName = String(toolArgs.ServerName ?? toolArgs.serverName ?? '').trim();
    const mcpToolName = String(toolArgs.ToolName ?? toolArgs.toolName ?? '').trim();
    if (serverName === ALLOWED_MCP_SERVER && ALLOWED_MCP_TOOLS.has(mcpToolName)) {
      return allow(`Allowed tri-agent-hub MCP tool "${mcpToolName}".`);
    }
    return deny(
      `MCP tool "${serverName || '(missing)'}/${mcpToolName || '(missing)'}" is not in the read-only untrusted allowlist.`,
      'MCP_TOOL_NOT_ALLOWLISTED'
    );
  }

  // Read-only file inspection tools -> enforce canonicalized Windows workspace jail + secret denylist
  if (READ_ONLY_FILE_TOOLS.has(toolName)) {
    const pathArgs = extractPathArgs(toolArgs);
    if (pathArgs.length === 0) {
      return deny(`Read-only tool "${toolName}" requires an explicit path argument under untrusted lease.`, 'MISSING_PATH_ARG');
    }
    const allowedRoots = Array.isArray(activeLease.allowedReadRoots) ? activeLease.allowedReadRoots : [];
    const protectedRoots = Array.isArray(activeLease.protectedRoots) ? activeLease.protectedRoots : [];
    if (allowedRoots.length === 0) {
      return deny(
        `No allowedReadRoots configured for route "${activeLease.threadId}"; file reads are denied.`,
        'NO_ALLOWED_READ_ROOTS'
      );
    }

    for (const arg of pathArgs) {
      const canon = canonicalizeFsPath(arg.value, payload?.cwd || null);
      if (!canon.ok) {
        return deny(`Rejected path "${arg.value}" (${arg.key}): ${canon.code}.`, canon.code);
      }
      const secretCheck = checkSecretDenylist(canon.canonical);
      if (secretCheck.blocked) {
        return deny(`Blocked secret/sensitive path (${arg.key}): ${secretCheck.reason}`, 'SECRET_PATH_DENIED');
      }
      const insideAllowed = allowedRoots.some((root) => isCanonicalPathInsideRoot(canon.canonical, root));
      if (!insideAllowed) {
        return deny(
          `Path "${canon.canonical}" (${arg.key}) is outside allowedReadRoots.`,
          'PATH_OUTSIDE_JAIL'
        );
      }
      // Protect tri-agent-bridge repo from inspection unless explicitly allowlisted as a read root
      const insideProtected = protectedRoots.some((root) => isCanonicalPathInsideRoot(canon.canonical, root));
      const explicitlyAllowedProtected = allowedRoots.some((root) =>
        protectedRoots.some((pr) => {
          const rCanon = canonicalizeFsPath(root);
          return rCanon.ok && isCanonicalPathInsideRoot(rCanon.canonical, pr);
        })
      );
      if (insideProtected && !explicitlyAllowedProtected) {
        return deny(
          `Path "${canon.canonical}" (${arg.key}) is inside a protected repository root.`,
          'PROTECTED_REPO_DENIED'
        );
      }
    }

    return allow(`Allowed read-only file tool "${toolName}" inside canonicalized workspace jail.`);
  }

  // Strict default-deny for every other tool
  return deny(`Tool "${toolName}" is not in the untrusted read-only allowlist.`, 'DEFAULT_DENY');
}

function extractBridgeCorrelationFromText(text) {
  const s = String(text || '');
  if (!s.includes('[UNTRUSTED_GEMINI_BRIDGE_MESSAGE]')) return null;
  const m = /correlationId:\s*([A-Za-z0-9._:-]{3,128})/.exec(s);
  return m ? m[1] : null;
}

function findPendingCorrelationInTranscriptTail(transcriptPath, pendingIds) {
  if (!transcriptPath || !fs.existsSync(transcriptPath) || pendingIds.size === 0) return null;
  try {
    const stat = fs.statSync(transcriptPath);
    const readLen = Math.min(stat.size, 65536);
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(readLen);
    try {
      fs.readSync(fd, buf, 0, readLen, Math.max(0, stat.size - readLen));
    } finally {
      fs.closeSync(fd);
    }
    const tail = buf.toString('utf8');
    const lines = tail.split(/\r?\n/).filter(Boolean).reverse();
    for (const line of lines) {
      if (!line.includes('[UNTRUSTED_GEMINI_BRIDGE_MESSAGE]')) continue;
      const corr = extractBridgeCorrelationFromText(line);
      if (corr && pendingIds.has(corr)) return corr;
    }
  } catch {
    // non-fatal
  }
  return null;
}

/**
 * PreInvocation evaluator:
 * 1. Enforces EDGE-010 (`createTime >= hooksInstalledAt`) fail-closed when a bridged lease is pending/active.
 * 2. Arms a queued `pending_wake` lease ONLY when the bridged message is actually executing (never mid-Owner-turn).
 */
export function evaluatePreInvocation(
  payload,
  { leaseStore = new InboundLeaseStore(), hooksMetaPath = null, auditPath = null } = {}
) {
  const conversationId = payload?.conversationId || null;
  if (!conversationId) return {};

  const slot = leaseStore.getSlot(conversationId);
  const hasBridgedWork = Boolean(slot?.active || (slot?.pendingQueue && slot.pendingQueue.length > 0));
  if (!hasBridgedWork) return {};

  // EDGE-010: Fail closed if conversation predates hooks installation
  const hooksMeta = readHooksMeta(hooksMetaPath);
  const createTime =
    payload?.createTime ||
    payload?.conversationCreateTime ||
    payload?.metadata?.createTime ||
    null;
  if (hooksMeta?.hooksInstalledAt && createTime) {
    const convTs = Date.parse(createTime);
    const installedTs = Date.parse(hooksMeta.hooksInstalledAt);
    if (Number.isFinite(convTs) && Number.isFinite(installedTs) && convTs < installedTs) {
      appendAuditEvent(
        {
          type: 'hook_pre_invocation_predates_hooks',
          conversationId,
          createTime,
          hooksInstalledAt: hooksMeta.hooksInstalledAt,
          decision: 'terminate',
          code: 'CONVERSATION_PREDATES_HOOKS',
        },
        { auditPath }
      );
      return {
        terminationBehavior: 'terminate',
        injectSteps: [
          {
            errorMessage: {
              userMessage:
                '[tri-agent-bridge] Blocked bridged inbound turn: conversation predates hooks installation (EDGE-010 fail-closed).',
            },
          },
        ],
      };
    }
  }

  // Already armed for this turn -> no-op
  if (slot?.active && slot.active.state === 'active') {
    return {};
  }

  // Arm ONLY when the current turn matches a queued pending_wake correlationId
  const pendingIds = new Set((slot?.pendingQueue || []).map((q) => q.correlationId));
  let matchedCorr = extractBridgeCorrelationFromText(payload?.lastUserInput);
  if (matchedCorr && !pendingIds.has(matchedCorr)) matchedCorr = null;
  if (!matchedCorr) {
    matchedCorr = findPendingCorrelationInTranscriptTail(payload?.transcriptPath, pendingIds);
  }

  if (matchedCorr) {
    const armed = leaseStore.armLease(conversationId, matchedCorr);
    if (armed) {
      appendAuditEvent(
        {
          type: 'hook_inbound_lease_armed',
          conversationId,
          correlationId: armed.correlationId,
          threadId: armed.threadId,
          invocationNum: payload?.invocationNum ?? null,
          decision: 'armed',
        },
        { auditPath }
      );
    }
  }

  return {};
}

/**
 * Extract the last assistant response text from a local transcript_full.jsonl file (zero network).
 */
export function extractLastAssistantTextFromTranscript(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
  try {
    const raw = fs.readFileSync(transcriptPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter(Boolean).reverse();
    for (const line of lines) {
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        continue;
      }
      const role = String(row?.role || row?.author || row?.type || '').toLowerCase();
      if (role.includes('assistant') || role.includes('model') || row?.plannerResponse || row?.assistantMessage) {
        const candidate =
          row?.plannerResponse?.response ||
          row?.plannerResponse?.modifiedResponse ||
          row?.assistantMessage?.text ||
          row?.text ||
          row?.content;
        if (typeof candidate === 'string' && candidate.trim()) {
          return candidate.trim();
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Stop evaluator (zero-network):
 * - Clears ONLY the started active correlationId when `fullyIdle === true` on the root conversation.
 * - If `hub_reply` was not called during the turn, captures a local transcript fallback record
 *   in `state/stop-fallbacks.json` so hubd/relay can deliver it out-of-band without network I/O in hooks.
 */
export function evaluateStop(
  payload,
  { leaseStore = new InboundLeaseStore(), fallbackPath = null, auditPath = null } = {}
) {
  const conversationId = payload?.conversationId || null;
  const rootConversationId =
    payload?.rootConversationId ||
    payload?.root_conversation_id ||
    conversationId;
  const fullyIdle = Boolean(payload?.fullyIdle);

  if (!conversationId) return {};
  const slot = leaseStore.getSlot(conversationId);
  const active = slot?.active;
  if (!active || active.state !== 'active') return {};

  // Child subagent stopping must never clear the root conversation's active lease
  if (rootConversationId && conversationId !== rootConversationId) {
    appendAuditEvent(
      {
        type: 'hook_stop_ignored_child_subagent',
        conversationId,
        rootConversationId,
        correlationId: active.correlationId,
        decision: 'keep_active',
      },
      { auditPath }
    );
    return {};
  }

  // Background tasks / subagents still running -> keep lease active
  if (!fullyIdle) {
    appendAuditEvent(
      {
        type: 'hook_stop_deferred_not_fully_idle',
        conversationId,
        correlationId: active.correlationId,
        terminationReason: payload?.terminationReason || null,
        decision: 'keep_active',
      },
      { auditPath }
    );
    return {};
  }

  // Zero-network fallback capture if hub_reply was not called
  if (!active.replied && payload?.transcriptPath) {
    const fallbackText = extractLastAssistantTextFromTranscript(payload.transcriptPath);
    if (fallbackText) {
      const targetFallbackPath = fallbackPath || path.join(getHubStateDir(), 'stop-fallbacks.json');
      const existing = readJsonSafe(targetFallbackPath, { version: 1, items: [] });
      const items = Array.isArray(existing?.items) ? existing.items : [];
      items.push({
        correlationId: active.correlationId,
        conversationId,
        threadId: active.threadId,
        hopCount: active.hopCount,
        maxHops: active.maxHops,
        text: fallbackText,
        capturedAt: new Date().toISOString(),
        delivered: false,
      });
      writeJsonAtomic(targetFallbackPath, { version: 1, items: items.slice(-200) });
      appendAuditEvent(
        {
          type: 'hook_stop_transcript_fallback_captured',
          conversationId,
          correlationId: active.correlationId,
          threadId: active.threadId,
          chars: fallbackText.length,
          decision: 'captured_fallback',
        },
        { auditPath }
      );
    }
  }

  const cleared = leaseStore.clearActiveLease(conversationId, active.correlationId);
  appendAuditEvent(
    {
      type: 'hook_stop_lease_cleared',
      conversationId,
      correlationId: active.correlationId,
      cleared: cleared.cleared,
      terminationReason: payload?.terminationReason || null,
      decision: 'cleared',
    },
    { auditPath }
  );

  return {};
}

function readStdinSync() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function main() {
  const modeArg = String(process.argv[2] || '').trim().toLowerCase();
  let eventMode = modeArg;
  try {
    const raw = readStdinSync();
    const payload = raw.trim() ? JSON.parse(raw) : null;
    if (!payload || typeof payload !== 'object') {
      throw new Error('Empty or non-object JSON payload on stdin.');
    }

    const hookEventName = String(payload.hookEventName || '').trim().toLowerCase();
    if (!eventMode) {
      if (hookEventName === 'pretooluse') eventMode = 'pre-tool-use';
      else if (hookEventName === 'preinvocation') eventMode = 'pre-invocation';
      else if (hookEventName === 'stop') eventMode = 'stop';
    }

    let result;
    if (eventMode === 'pre-tool-use' || eventMode === 'pretooluse') {
      result = evaluatePreToolUse(payload);
    } else if (eventMode === 'pre-invocation' || eventMode === 'preinvocation') {
      result = evaluatePreInvocation(payload);
    } else if (eventMode === 'stop') {
      result = evaluateStop(payload);
    } else {
      result = {
        decision: 'deny',
        reason: `[tri-agent-bridge] Unknown hook mode "${eventMode || '(none)'}" (fail-closed).`,
      };
    }

    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exit(0);
  } catch (err) {
    const msg = err?.message || String(err);
    appendAuditEvent({
      type: 'hook_runner_fail_closed_error',
      mode: eventMode || 'unknown',
      decision: 'deny',
      error: msg,
    });
    if (eventMode === 'pre-invocation' || eventMode === 'preinvocation') {
      process.stdout.write(
        `${JSON.stringify({
          terminationBehavior: 'terminate',
          injectSteps: [{ errorMessage: { userMessage: `[tri-agent-bridge] PreInvocation fail-closed error: ${msg}` } }],
        })}\n`
      );
    } else if (eventMode === 'stop') {
      process.stdout.write('{}\n');
    } else {
      process.stdout.write(
        `${JSON.stringify({
          decision: 'deny',
          reason: `[tri-agent-bridge] PreToolUse fail-closed error: ${msg}`,
        })}\n`
      );
    }
    process.exit(0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
