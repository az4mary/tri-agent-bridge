import fs from 'node:fs';
import path from 'node:path';
import { getBridgeAuditLogPath } from './paths.mjs';

/**
 * Append a structured single-line JSONL record to logs/bridge-audit.jsonl.
 * Designed to be zero-dependency, synchronous, and safe for both hubd and hooks.
 */
export function appendAuditEvent(event, { auditPath = null } = {}) {
  const targetPath = auditPath || getBridgeAuditLogPath();
  const record = {
    ts: new Date().toISOString(),
    pid: process.pid,
    ...event,
  };
  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.appendFileSync(targetPath, `${JSON.stringify(record)}\n`, 'utf8');
    return { ok: true, path: targetPath, record };
  } catch (err) {
    return { ok: false, path: targetPath, error: err?.message || String(err), record };
  }
}

/**
 * Read recent JSONL audit records, optionally filtered by correlationId or type.
 */
export function readAuditEvents({
  limit = 100,
  correlationId = null,
  type = null,
  conversationId = null,
  auditPath = null,
} = {}) {
  const targetPath = auditPath || getBridgeAuditLogPath();
  if (!fs.existsSync(targetPath)) return [];
  let raw = '';
  try {
    raw = fs.readFileSync(targetPath, 'utf8');
  } catch {
    return [];
  }
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const events = [];
  for (const line of lines) {
    try {
      const parsed = JSON.parse(line);
      if (correlationId && parsed.correlationId !== correlationId) continue;
      if (type && parsed.type !== type) continue;
      if (conversationId && parsed.conversationId !== conversationId && parsed.rootConversationId !== conversationId) {
        continue;
      }
      events.push(parsed);
    } catch {
      // skip corrupted line without breaking tail read
    }
  }
  const boundedLimit = Math.max(1, Math.min(Number(limit) || 100, 1000));
  return events.slice(-boundedLimit);
}
