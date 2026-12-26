#!/usr/bin/env node
/**
 * Thin Supported-Surface Antigravity Sidecar Relay (`bridge-relay.mjs`).
 *
 * Uses ONLY officially supported Antigravity surfaces:
 * - Bundled `language_server.exe agentapi send-message` (direct .exe, shell:false, NO `--as-user`,
 *   scrubbed loopback proxy env, cross-project session env vars unset).
 * - Local `tri-agent-hubd` WAL / lease / hooks-meta files and authenticated loopback HTTP API.
 * - ZERO undocumented internal Language Server RPCs.
 * - Named-pipe singleton (`\\.\pipe\tri-agent-bridge-relay`) with `SUPERSEDE` handoff and
 *   5-second parent Language Server watchdog (`AcceptEx` Error 995 clean teardown, ST6).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runHookRunnerSelfTest } from '../hooks/installer.mjs';
import { appendAuditEvent } from '../hub/audit.mjs';
import {
  getHookRunnerCmdPath,
  getHooksMetaPath,
  getRelayPipeName,
  isProcessAlive,
} from '../hub/paths.mjs';
import { BridgeWalStore, readHooksMeta } from '../hub/wal.mjs';
import { buildCleanLocalEnv } from '../shared/detached-spawn.mjs';

const DEFAULT_WATCHDOG_MS = 5000;
const DEFAULT_FLUSH_MS = 2000;
const DEFAULT_SELF_TEST_TTL_MS = 5 * 60 * 1000;

/**
 * Resolve bundled Antigravity `language_server.exe` directly (never returning `agentapi.bat`,
 * which throws EINVAL under Node v22 `shell: false` — EDGE-009).
 */
export function resolveAgentApiExecutable({
  env = process.env,
  agentApiBatPath = null,
} = {}) {
  const explicit = env?.ANTIGRAVITY_AGENTAPI_EXE;
  if (explicit && fs.existsSync(explicit) && !/\.bat$/i.test(explicit)) {
    return path.resolve(explicit);
  }

  const batPath =
    agentApiBatPath ||
    path.join(env?.USERPROFILE || os.homedir(), '.gemini', 'antigravity', 'bin', 'agentapi.bat');
  if (fs.existsSync(batPath)) {
    try {
      const text = fs.readFileSync(batPath, 'utf8');
      const m = /"([^"]+?\.exe)"\s+agentapi/i.exec(text) || /([^\s"]+?\.exe)\s+agentapi/i.exec(text);
      if (m && fs.existsSync(m[1])) {
        return path.resolve(m[1]);
      }
    } catch {
      // fall through to standard install location
    }
  }

  const localAppData = env?.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    path.join(localAppData, 'Programs', 'antigravity', 'resources', 'bin', 'language_server.exe'),
    path.join(localAppData, 'Programs', 'antigravity', 'resources', 'bin', 'language_server_windows_x64.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return path.resolve(c);
  }
  return null;
}

/**
 * Build exact CLI arguments for `language_server.exe agentapi send-message` (verified via `--help` & ST2).
 * NEVER passes `--as-user` so untrusted Gemini inbound text stays SYSTEM_MESSAGE attributed.
 */
export function buildAgentApiSendArgs({
  conversationId,
  content,
  title = 'Tri-Agent Bridge Inbound',
} = {}) {
  const convId = String(conversationId || '').trim();
  const body = String(content || '');
  if (!convId) {
    throw Object.assign(new Error('conversationId is required for agentapi send-message.'), {
      code: 'INVALID_CONVERSATION_ID',
    });
  }
  if (!body.trim()) {
    throw Object.assign(new Error('content is required for agentapi send-message.'), {
      code: 'INVALID_CONTENT',
    });
  }
  const cleanTitle = String(title || 'Tri-Agent Bridge Inbound').replace(/[\r\n]+/g, ' ').trim();
  return ['agentapi', 'send-message', `--title=${cleanTitle}`, convId, body];
}

/**
 * Build scrubbed environment for cross-project `agentapi send-message` dispatch (EDGE-011):
 * - Scrubs `http_proxy` / `https_proxy` / `all_proxy` and enforces `NO_PROXY=127.0.0.1,localhost,::1`.
 * - Unsets caller-bound session variables (`ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_SOURCE_METADATA`,
 *   `ANTIGRAVITY_TRAJECTORY_ID`).
 * - Applies explicit `ANTIGRAVITY_PROJECT_ID` when targeting another project.
 */
export function buildAgentApiEnv({ baseEnv = process.env, projectId = null } = {}) {
  const env = buildCleanLocalEnv(baseEnv);
  delete env.ANTIGRAVITY_CONVERSATION_ID;
  delete env.ANTIGRAVITY_SOURCE_METADATA;
  delete env.ANTIGRAVITY_TRAJECTORY_ID;
  if (projectId && String(projectId).trim()) {
    env.ANTIGRAVITY_PROJECT_ID = String(projectId).trim();
  }
  return env;
}

function sendPipeCommand(pipeName, messageObj, { timeoutMs = 1500 } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = net.createConnection(pipeName);
    let buf = '';
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      sock.destroy();
      reject(new Error(`Pipe command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const finish = (err, data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err);
      else resolve(data);
    };

    sock.once('connect', () => {
      sock.write(`${JSON.stringify(messageObj)}\n`);
    });
    sock.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl !== -1) {
        const line = buf.slice(0, nl).trim();
        try {
          finish(null, JSON.parse(line));
        } catch {
          finish(null, { raw: line });
        }
      }
    });
    sock.once('error', (err) => finish(err));
    sock.once('close', () => {
      if (!settled) finish(null, { closed: true });
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class BridgeRelay {
  constructor({
    pipeName = getRelayPipeName(),
    parentPid = null,
    watchdogMs = DEFAULT_WATCHDOG_MS,
    flushMs = DEFAULT_FLUSH_MS,
    wal = new BridgeWalStore(),
    hooksMetaPath = null,
    hookRunnerCmdPath = null,
    dataDir = null,
    auditPath = null,
    agentApiExe = null,
    spawnImpl = spawnSync,
    selfTestImpl = null,
    selfTestTtlMs = DEFAULT_SELF_TEST_TTL_MS,
    onExit = null,
  } = {}) {
    this.pipeName = pipeName;
    this.parentPid = Number.isInteger(parentPid)
      ? parentPid
      : process.env.ANTIGRAVITY_LS_PID
        ? Number(process.env.ANTIGRAVITY_LS_PID)
        : null;
    this.watchdogMs = watchdogMs;
    this.flushMs = flushMs;
    this.wal = wal;
    this.hooksMetaPath = hooksMetaPath || getHooksMetaPath();
    this.hookRunnerCmdPath = hookRunnerCmdPath || getHookRunnerCmdPath();
    this.dataDir = dataDir || null;
    this.auditPath = auditPath || null;
    this.agentApiExe = agentApiExe;
    this.spawnImpl = spawnImpl;
    this.selfTestImpl = selfTestImpl;
    this.selfTestTtlMs = selfTestTtlMs;
    this.onExit = onExit;

    this.server = null;
    this.watchdogTimer = null;
    this.flushTimer = null;
    this.running = false;
    this.flushing = false;
    this.lastSelfTest = null;
    this.stats = {
      startedAt: null,
      supersededPrevious: false,
      dispatchedCount: 0,
      blockedCount: 0,
      failedCount: 0,
      stopReason: null,
    };
  }

  _createServer() {
    const srv = net.createServer((socket) => {
      let buf = '';
      socket.on('error', () => {
        // Ignore transient client disconnect / EPIPE / AcceptEx teardown noise
      });
      socket.on('data', async (chunk) => {
        buf += chunk.toString('utf8');
        let nl;
        while ((nl = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let msg;
          try {
            msg = JSON.parse(line);
          } catch {
            socket.write(`${JSON.stringify({ ok: false, error: 'INVALID_JSON' })}\n`);
            continue;
          }

          if (msg.type === 'PING' || msg.type === 'STATUS') {
            socket.write(
              `${JSON.stringify({ ok: true, pid: process.pid, pipeName: this.pipeName, stats: this.stats })}\n`
            );
          } else if (msg.type === 'SUPERSEDE') {
            socket.write(`${JSON.stringify({ ok: true, superseding: true, pid: process.pid })}\n`);
            socket.end();
            await this.stop(`superseded_by_${msg.pid || 'unknown'}`);
          } else if (msg.type === 'WAKE_NOW') {
            const res = await this.flushQueue();
            socket.write(`${JSON.stringify({ ok: true, flushed: res.length })}\n`);
          } else {
            socket.write(`${JSON.stringify({ ok: false, error: `UNKNOWN_TYPE:${msg.type}` })}\n`);
          }
        }
      });
    });

    srv.on('error', (err) => {
      // Suppress AcceptEx Error 995 / closing-pipe noise once stopping
      if (!this.running) return;
      appendAuditEvent(
        {
          type: 'relay_pipe_error',
          pipeName: this.pipeName,
          error: err?.message || String(err),
          code: err?.code || null,
        },
        { auditPath: this.auditPath }
      );
    });

    return srv;
  }

  _listenOnce(srv) {
    return new Promise((resolve, reject) => {
      const onErr = (err) => {
        srv.removeListener('listening', onListen);
        reject(err);
      };
      const onListen = () => {
        srv.removeListener('error', onErr);
        resolve();
      };
      srv.once('error', onErr);
      srv.once('listening', onListen);
      srv.listen(this.pipeName);
    });
  }

  async start() {
    if (this.running) return { ok: true, pipeName: this.pipeName, alreadyRunning: true };

    // Crash recovery: fence any deliveryInDoubt WAL entries before listening
    this.wal.recoverOnStartup();

    let srv = this._createServer();
    try {
      await this._listenOnce(srv);
    } catch (err) {
      if (err?.code !== 'EADDRINUSE') throw err;
      // Named-pipe SUPERSEDE handoff (ST6 verified)
      await sendPipeCommand(this.pipeName, { type: 'SUPERSEDE', pid: process.pid }).catch(() => {});
      this.stats.supersededPrevious = true;

      let bound = false;
      for (let attempt = 0; attempt < 20; attempt++) {
        await delay(100);
        // Clean up unix socket path if non-Windows leftover
        if (process.platform !== 'win32' && fs.existsSync(this.pipeName)) {
          try {
            fs.unlinkSync(this.pipeName);
          } catch {
            // ignore
          }
        }
        srv = this._createServer();
        try {
          await this._listenOnce(srv);
          bound = true;
          break;
        } catch (retryErr) {
          if (retryErr?.code !== 'EADDRINUSE') throw retryErr;
        }
      }
      if (!bound) {
        throw Object.assign(new Error(`Unable to claim relay pipe ${this.pipeName} after SUPERSEDE.`), {
          code: 'PIPE_SUPERSEDE_TIMEOUT',
        });
      }
    }

    this.server = srv;
    this.running = true;
    this.stats.startedAt = new Date().toISOString();

    appendAuditEvent(
      {
        type: 'relay_started',
        pipeName: this.pipeName,
        parentPid: this.parentPid,
        supersededPrevious: this.stats.supersededPrevious,
        decision: 'started',
      },
      { auditPath: this.auditPath }
    );

    if (this.parentPid && Number.isInteger(this.parentPid) && this.parentPid > 0) {
      this.watchdogTimer = setInterval(() => {
        if (!isProcessAlive(this.parentPid)) {
          this.stop('parent_ls_exited').catch(() => {});
        }
      }, this.watchdogMs);
      this.watchdogTimer.unref?.();
    }

    if (this.flushMs > 0) {
      this.flushTimer = setInterval(() => {
        this.flushQueue().catch(() => {});
      }, this.flushMs);
      this.flushTimer.unref?.();
    }

    return {
      ok: true,
      pipeName: this.pipeName,
      supersededPrevious: this.stats.supersededPrevious,
    };
  }

  async stop(reason = 'manual_stop') {
    if (!this.running && !this.server) return { ok: true, reason };
    this.running = false;
    this.stats.stopReason = reason;

    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }

    const srv = this.server;
    this.server = null;
    if (srv) {
      await new Promise((resolve) => {
        try {
          srv.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }

    appendAuditEvent(
      {
        type: 'relay_stopped',
        pipeName: this.pipeName,
        reason,
        decision: 'stopped',
      },
      { auditPath: this.auditPath }
    );

    if (typeof this.onExit === 'function') {
      try {
        this.onExit(reason);
      } catch {
        // ignore
      }
    }
    return { ok: true, reason };
  }

  _verifyPreDispatchHooks(entry, { conversationCreateTime = null } = {}) {
    const meta = readHooksMeta(this.hooksMetaPath);
    if (!meta?.hooksInstalledAt) {
      return {
        ok: false,
        code: 'HOOKS_NOT_INSTALLED',
        reason: 'Missing hooks-meta.json hooksInstalledAt timestamp (fail-closed).',
      };
    }

    // EDGE-010: Fail closed if target conversation predates hooks installation
    if (conversationCreateTime) {
      const convTs = Date.parse(conversationCreateTime);
      const instTs = Date.parse(meta.hooksInstalledAt);
      if (Number.isFinite(convTs) && Number.isFinite(instTs) && convTs < instTs) {
        return {
          ok: false,
          code: 'CONVERSATION_PREDATES_HOOKS',
          reason: `Target conversation createTime (${conversationCreateTime}) predates hooksInstalledAt (${meta.hooksInstalledAt}).`,
        };
      }
    }

    // Run/check cached <500ms exact cmd.exe /c hook self-test
    const now = Date.now();
    if (!this.lastSelfTest || now - this.lastSelfTest.checkedAt > this.selfTestTtlMs || !this.lastSelfTest.ok) {
      const res = this.selfTestImpl
        ? this.selfTestImpl()
        : runHookRunnerSelfTest({
            cmdPath: meta.hookRunnerCmdPath || this.hookRunnerCmdPath,
            dataDir: this.dataDir,
            maxLatencyMs: 500,
          });
      this.lastSelfTest = { ok: Boolean(res?.ok), result: res, checkedAt: now };
    }

    if (!this.lastSelfTest.ok) {
      return {
        ok: false,
        code: 'HOOK_SELF_TEST_FAILED',
        reason: 'Pre-dispatch fail-closed hook self-test failed.',
        details: this.lastSelfTest.result,
      };
    }

    return { ok: true };
  }

  /**
   * Dispatch a single queued WAL entry via supported `language_server.exe agentapi send-message`
   * with pre-dispatch hook self-test, EDGE-010 createTime gate, and `deliveryInDoubt` WAL fencing.
   */
  async dispatchEntry(entry, { conversationCreateTime = null } = {}) {
    const hookGate = this._verifyPreDispatchHooks(entry, { conversationCreateTime });
    if (!hookGate.ok) {
      this.stats.blockedCount++;
      this.wal.markFailed(entry.id, `${hookGate.code}: ${hookGate.reason}`, { keepInDoubt: false });
      appendAuditEvent(
        {
          type: 'relay_dispatch_blocked_by_policy',
          walId: entry.id,
          correlationId: entry.correlationId,
          conversationId: entry.conversationId,
          threadId: entry.threadId,
          decision: 'blocked_by_policy',
          code: hookGate.code,
          reason: hookGate.reason,
        },
        { auditPath: this.auditPath }
      );
      return { ok: false, blocked: true, code: hookGate.code, reason: hookGate.reason };
    }

    const exe = this.agentApiExe || resolveAgentApiExecutable();
    if (!exe) {
      this.stats.failedCount++;
      this.wal.markFailed(entry.id, 'AGENTAPI_EXE_NOT_FOUND', { keepInDoubt: false });
      return { ok: false, code: 'AGENTAPI_EXE_NOT_FOUND', error: 'Bundled language_server.exe not found.' };
    }

    const args = buildAgentApiSendArgs({
      conversationId: entry.conversationId,
      content: entry.wakeMessage,
      title: `Gemini Bridge (${entry.correlationId})`,
    });
    const env = buildAgentApiEnv({ projectId: entry.projectId });

    // WAL fence BEFORE invoking agentapi (the-dealer pattern)
    this.wal.beginWakeDelivery(entry.id);

    const res = this.spawnImpl(exe, args, {
      shell: false,
      windowsHide: true,
      encoding: 'utf8',
      timeout: 30000,
      env,
    });

    if (res?.error) {
      const notStarted = res.error.code === 'ENOENT' || res.error.code === 'EINVAL';
      this.stats.failedCount++;
      this.wal.markFailed(entry.id, res.error.message, { keepInDoubt: !notStarted });
      appendAuditEvent(
        {
          type: 'relay_wake_failed',
          walId: entry.id,
          correlationId: entry.correlationId,
          conversationId: entry.conversationId,
          decision: notStarted ? 'failed' : 'in_doubt',
          error: res.error.message,
        },
        { auditPath: this.auditPath }
      );
      return {
        ok: false,
        deliveryInDoubt: !notStarted,
        code: res.error.code || 'SPAWN_ERROR',
        error: res.error.message,
      };
    }

    if (res?.status === 0) {
      this.stats.dispatchedCount++;
      this.wal.markDispatched(entry.id, {
        stdout: String(res.stdout || '').trim().slice(0, 500),
      });
      appendAuditEvent(
        {
          type: 'relay_wake_dispatched',
          walId: entry.id,
          correlationId: entry.correlationId,
          conversationId: entry.conversationId,
          projectId: entry.projectId,
          threadId: entry.threadId,
          hopCount: entry.hopCount,
          decision: 'dispatched',
        },
        { auditPath: this.auditPath }
      );
      return { ok: true, walId: entry.id, correlationId: entry.correlationId };
    }

    // Non-zero exit or killed -> keep deliveryInDoubt=true to prevent blind double wake
    const errText = String(res?.stderr || res?.stdout || `Exit status ${res?.status}`).trim();
    this.stats.failedCount++;
    this.wal.markFailed(entry.id, errText, { keepInDoubt: true });
    appendAuditEvent(
      {
        type: 'relay_wake_nonzero_in_doubt',
        walId: entry.id,
        correlationId: entry.correlationId,
        conversationId: entry.conversationId,
        status: res?.status,
        decision: 'in_doubt',
        error: errText.slice(0, 500),
      },
      { auditPath: this.auditPath }
    );
    return {
      ok: false,
      deliveryInDoubt: true,
      code: 'AGENTAPI_NONZERO',
      status: res?.status,
      error: errText,
    };
  }

  async flushQueue() {
    if (this.flushing) return [];
    this.flushing = true;
    const outcomes = [];
    try {
      const queued = this.wal.listQueued();
      for (const entry of queued) {
        const res = await this.dispatchEntry(entry);
        outcomes.push({ walId: entry.id, correlationId: entry.correlationId, ...res });
      }
    } finally {
      this.flushing = false;
    }
    return outcomes;
  }
}

export { sendPipeCommand };

async function main() {
  if (process.env.TRI_AGENT_RELAY_DISABLED === '1') {
    process.exit(0);
  }
  const relay = new BridgeRelay({
    onExit: () => process.exit(0),
  });
  process.on('SIGINT', () => relay.stop('SIGINT'));
  process.on('SIGTERM', () => relay.stop('SIGTERM'));
  await relay.start();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    appendAuditEvent({
      type: 'relay_fatal_error',
      error: err?.message || String(err),
      decision: 'fatal',
    });
    process.exit(1);
  });
}
