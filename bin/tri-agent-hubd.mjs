#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { AntigravityAdapter } from '../src/hub/adapters/antigravity.mjs';
import { CodexAdapter } from '../src/hub/adapters/codex.mjs';
import { GeminiAdapter } from '../src/hub/adapters/gemini.mjs';
import { EnvelopeBroker } from '../src/hub/broker.mjs';
import {
  ensureHubDirs,
  getHubInfoPath,
  getHubLockPath,
  getHubLogPath,
  isProcessAlive,
  readJsonSafe,
  writeJsonAtomic,
} from '../src/hub/paths.mjs';
import { HubRegistry } from '../src/hub/registry.mjs';
import {
  ensureHubToken,
  loadHubConfig,
  LoopGuard,
  stampMetaHeader,
  validateAllowWrite,
  verifyBearerToken,
} from '../src/hub/security.mjs';

ensureHubDirs();
const logStream = fs.createWriteStream(getHubLogPath(), { flags: 'a' });
function logger(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  logStream.write(line);
}

function acquireLock() {
  const lockPath = getHubLockPath();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
      fs.closeSync(fd);
      return true;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      const existing = readJsonSafe(lockPath, null);
      if (existing?.pid && isProcessAlive(existing.pid)) {
        return false;
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        // ignore
      }
    }
  }
  return false;
}

function releaseLock() {
  const lockPath = getHubLockPath();
  const existing = readJsonSafe(lockPath, null);
  if (!existing || existing.pid === process.pid) {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // ignore
    }
  }
}

if (!acquireLock()) {
  logger('Another tri-agent-hubd instance holds the lock; exiting.');
  process.exit(0);
}

const config = loadHubConfig();
const token = ensureHubToken();
const registry = new HubRegistry();
const loopGuard = new LoopGuard({ defaultMaxHops: config.maxHops || 2 });

const antigravity = new AntigravityAdapter({ registry, logger });
const codex = new CodexAdapter({ registry, logger });
const gemini = new GeminiAdapter({ registry, logger });
const broker = new EnvelopeBroker({
  adapters: { antigravity, codex, gemini },
  logger,
  config: { maxRetainedSessions: 200, readOnlyPrefix: true },
  validateAllowWrite: (ctx) =>
    validateAllowWrite({ allowWrite: true, cwd: ctx.cwd || null, hopCount: 0, config }),
});

const jobs = new Map(); // jobId -> job record

function serializeJob(job) {
  return {
    jobId: job.jobId,
    target: job.target,
    caller: job.caller,
    status: job.status,
    threadId: job.threadId || null,
    nativeId: job.nativeId || null,
    traceId: job.traceId,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    progress: job.progress || undefined,
    result: job.status === 'completed' ? job.result : undefined,
    error: job.status === 'failed' || job.status === 'cancelled' ? job.error : undefined,
    code: job.code || undefined,
    pollAfterMs: job.status === 'running' ? 10000 : undefined,
  };
}

function waitForJob(job, waitMs) {
  if (job.status !== 'running' || waitMs <= 0) {
    return Promise.resolve(serializeJob(job));
  }
  return new Promise((resolve) => {
    const clamped = Math.min(45000, Math.max(0, waitMs));
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      job.waiters.delete(finish);
      resolve(serializeJob(job));
    };
    const timer = setTimeout(finish, clamped);
    job.waiters.add(finish);
  });
}

function resolveWaiters(job) {
  for (const w of [...job.waiters]) w();
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function sendJson(res, statusCode, data) {
  const payload = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function pruneJobs() {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [id, job] of jobs.entries()) {
    if (job.status !== 'running' && Date.parse(job.updatedAt) < cutoff) {
      jobs.delete(id);
    }
  }
}

const server = http.createServer(async (req, res) => {
  try {
    // Reject browser DNS-rebinding / CSRF attempts
    if (req.headers.origin) {
      return sendJson(res, 403, { error: 'Origin header rejected.', code: 'ORIGIN_REJECTED' });
    }

    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const route = url.pathname;

    if (req.method === 'GET' && route === '/health') {
      return sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        version: '0.1.0',
        activeJobs: [...jobs.values()].filter((j) => j.status === 'running').length,
      });
    }

    if (!verifyBearerToken(req.headers.authorization, token)) {
      return sendJson(res, 401, { error: 'Unauthorized', code: 'UNAUTHORIZED' });
    }

    const caller = String(req.headers['x-tri-agent-caller'] || 'cli');

    if (req.method === 'GET' && route === '/v1/status') {
      const geminiStatus = await gemini.getStatus();
      return sendJson(res, 200, {
        ok: true,
        pid: process.pid,
        version: '0.1.0',
        config: {
          allowWriteRoots: config.allowWriteRoots,
          maxHops: config.maxHops,
        },
        agents: {
          antigravity: antigravity.getStatus(),
          codex: codex.getStatus(),
          gemini: geminiStatus,
        },
        activeJobs: [...jobs.values()].filter((j) => j.status === 'running').map(serializeJob),
      });
    }

    if (req.method === 'POST' && route === '/v1/lease/antigravity') {
      const body = await readJsonBody(req);
      const status = antigravity.updateLease(body);
      return sendJson(res, 200, { ok: true, antigravity: status });
    }

    if (req.method === 'POST' && route === '/v1/run') {
      pruneJobs();
      const body = await readJsonBody(req);
      const target = body.target;
      if (!['codex', 'antigravity', 'gemini'].includes(target)) {
        return sendJson(res, 400, { error: `Invalid target: ${target}`, code: 'INVALID_TARGET' });
      }
      if (!body.prompt || typeof body.prompt !== 'string' || !body.prompt.trim()) {
        return sendJson(res, 400, { error: 'prompt is required.', code: 'INVALID_PROMPT' });
      }

      const guard = loopGuard.enter({
        caller,
        target,
        trace: body.trace || null,
        allowSelf: Boolean(body.allowSelf),
      });

      let writeCheck;
      try {
        writeCheck = validateAllowWrite({
          allowWrite: Boolean(body.allowWrite),
          cwd: body.cwd || null,
          hopCount: guard.hopCount,
          config,
        });
      } catch (err) {
        guard.release();
        throw err;
      }

      const stampedPrompt = stampMetaHeader({
        prompt: body.prompt,
        traceId: guard.traceId,
        hopCount: guard.nextHopCount,
        maxHops: guard.maxHops,
        origin: caller,
      });

      const jobId = `job-${crypto.randomUUID().slice(0, 12)}`;
      const ac = new AbortController();
      const now = new Date().toISOString();
      const job = {
        jobId,
        target,
        caller,
        status: 'running',
        threadId: body.threadId || null,
        nativeId: null,
        traceId: guard.traceId,
        createdAt: now,
        updatedAt: now,
        result: null,
        error: null,
        code: null,
        progress: null,
        abortController: ac,
        waiters: new Set(),
      };
      jobs.set(jobId, job);

      const onStarted = ({ threadId, nativeId }) => {
        if (threadId) job.threadId = threadId;
        if (nativeId) job.nativeId = nativeId;
        job.updatedAt = new Date().toISOString();
      };

      const onProgress = (prog) => {
        if (!prog || typeof prog !== 'object') return;
        job.progress = { ...prog, at: new Date().toISOString() };
        job.updatedAt = job.progress.at;
      };

      const runPromise = (async () => {
        try {
          let result;
          if (target === 'antigravity') {
            result = await antigravity.runTurn({
              prompt: stampedPrompt,
              threadId: body.threadId || null,
              projectId: body.projectId || null,
              model: body.model || null,
              allowWrite: writeCheck.allowed,
              readOnlyPrefix: body.readOnlyPrefix !== false,
              signal: ac.signal,
              onStarted,
            });
          } else if (target === 'codex') {
            result = await codex.runTurn({
              prompt: stampedPrompt,
              threadId: body.threadId || null,
              cwd: writeCheck.effectiveCwd || process.cwd(),
              model: body.model || null,
              effort: body.thinkingLevel || null,
              allowWrite: writeCheck.allowed,
              signal: ac.signal,
              onStarted,
            });
          } else {
            result = await gemini.runTurn({
              prompt: body.prompt, // Keep Gemini web prompt clean without internal meta prefix
              threadId: body.threadId || null,
              model: body.model || null,
              thinkingLevel: body.thinkingLevel || null,
              deepResearch: Boolean(body.deepResearch),
              attachments: body.attachments || [],
              mediaDir: body.mediaDir || null,
              name: body.name || null,
              signal: ac.signal,
              onProgress,
            });
          }

          if (job.status === 'running') {
            job.status = 'completed';
            job.threadId = result.threadId || job.threadId;
            job.nativeId = result.nativeId || job.nativeId;
            job.result = result;
            job.updatedAt = new Date().toISOString();
          }
        } catch (err) {
          if (job.status === 'running') {
            job.status = ac.signal.aborted ? 'cancelled' : 'failed';
            job.error = err.message;
            job.code = err.code || 'RUN_FAILED';
            job.updatedAt = new Date().toISOString();
          }
          logger(`Job ${jobId} (${target}) failed: ${err.message}`);
        } finally {
          guard.release();
          resolveWaiters(job);
        }
      })();
      void runPromise;

      const waitMs = Number.isFinite(body.waitMs) ? body.waitMs : 25000;
      const snapshot = await waitForJob(job, waitMs);
      return sendJson(res, 200, snapshot);
    }

    const jobMatch = /^\/v1\/jobs\/([^/]+)$/.exec(route);
    if (req.method === 'GET' && jobMatch) {
      const job = jobs.get(decodeURIComponent(jobMatch[1]));
      if (!job) return sendJson(res, 404, { error: 'Job not found', code: 'JOB_NOT_FOUND' });
      const waitMs = Number(url.searchParams.get('waitMs') || '0');
      const snapshot = await waitForJob(job, Number.isFinite(waitMs) ? waitMs : 0);
      return sendJson(res, 200, snapshot);
    }

    const cancelMatch = /^\/v1\/jobs\/([^/]+)\/cancel$/.exec(route);
    if (req.method === 'POST' && cancelMatch) {
      const job = jobs.get(decodeURIComponent(cancelMatch[1]));
      if (!job) return sendJson(res, 404, { error: 'Job not found', code: 'JOB_NOT_FOUND' });
      if (job.status === 'running') {
        job.status = 'cancelled';
        job.error = 'Cancelled by caller.';
        job.code = 'CANCELLED';
        job.updatedAt = new Date().toISOString();
        job.abortController.abort();
        resolveWaiters(job);
      }
      return sendJson(res, 200, serializeJob(job));
    }

    if (req.method === 'GET' && route === '/v1/threads') {
      const target = url.searchParams.get('target') || null;
      const limit = Number(url.searchParams.get('limit') || '20');
      const results = [];
      const errors = {};
      const targets = target ? [target] : ['antigravity', 'codex', 'gemini'];
      for (const t of targets) {
        try {
          if (t === 'antigravity') results.push(...(await antigravity.listThreads({ limit })));
          if (t === 'codex') results.push(...(await codex.listThreads({ limit })));
          if (t === 'gemini') results.push(...(await gemini.listThreads({ limit })));
        } catch (err) {
          errors[t] = err.message;
        }
      }
      return sendJson(res, 200, { ok: true, threads: results, errors: Object.keys(errors).length ? errors : undefined });
    }

    if (req.method === 'GET' && route === '/v1/threads/read') {
      const target = url.searchParams.get('target');
      const threadId = url.searchParams.get('threadId');
      const lastN = Number(url.searchParams.get('lastN') || '10');
      if (!target || !threadId) {
        return sendJson(res, 400, { error: 'target and threadId are required.' });
      }
      let result;
      if (target === 'antigravity') result = await antigravity.readThread({ threadId, lastN });
      else if (target === 'codex') result = await codex.readThread({ threadId, lastN });
      else if (target === 'gemini') result = await gemini.readThread({ threadId, lastN });
      else return sendJson(res, 400, { error: `Invalid target: ${target}` });
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && route === '/v1/threads/rename') {
      const body = await readJsonBody(req);
      const { target, threadId, title } = body;
      if (!target || !threadId || !title) {
        return sendJson(res, 400, { error: 'target, threadId, and title are required.' });
      }
      let result;
      if (target === 'antigravity') result = await antigravity.renameThread({ threadId, title });
      else if (target === 'codex') result = await codex.renameThread({ threadId, title });
      else if (target === 'gemini') result = await gemini.renameThread({ threadId, title });
      else return sendJson(res, 400, { error: `Invalid target: ${target}` });
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && route === '/v1/broker/start') {
      const body = await readJsonBody(req);
      try {
        const created = broker.startSession({
          initiator: body.initiator,
          initiatorThreadId: body.initiatorThreadId,
          initialPrompt: body.initialPrompt ?? body.prompt,
          initiatorModel: body.initiatorModel,
          initiatorThinkingLevel: body.initiatorThinkingLevel,
          defaultPeerTarget: body.defaultPeerTarget,
          defaultPeerThreadId: body.defaultPeerThreadId,
          defaultPeerModel: body.defaultPeerModel,
          defaultPeerProjectId: body.defaultPeerProjectId,
          defaultPeerCwd: body.defaultPeerCwd ?? body.cwd,
          maxTurns: body.maxTurns,
          allowWrite: body.allowWrite === true,
        });
        const waitMs = Number(body.waitMs ?? url.searchParams.get('waitMs') ?? 0);
        const snapshot = waitMs > 0 ? await broker.waitForSession(created.id, waitMs) : created;
        return sendJson(res, 200, snapshot);
      } catch (err) {
        return sendJson(res, 400, { error: err.message, code: err.code || 'BROKER_BAD_REQUEST' });
      }
    }

    if (req.method === 'GET' && route === '/v1/broker') {
      const status = url.searchParams.get('status') || undefined;
      const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined;
      return sendJson(res, 200, { ok: true, sessions: broker.listSessions({ status, limit }) });
    }

    const brokerCancelMatch = /^\/v1\/broker\/([^/]+)\/cancel$/.exec(route);
    if (req.method === 'POST' && brokerCancelMatch) {
      const snapshot = broker.cancelSession(decodeURIComponent(brokerCancelMatch[1]));
      if (!snapshot) return sendJson(res, 404, { error: 'Broker session not found', code: 'SESSION_NOT_FOUND' });
      return sendJson(res, 200, snapshot);
    }

    const brokerSessionMatch = /^\/v1\/broker\/([^/]+)$/.exec(route);
    if (req.method === 'GET' && brokerSessionMatch) {
      const waitMs = Number(url.searchParams.get('waitMs') || '0');
      const snapshot = await broker.waitForSession(
        decodeURIComponent(brokerSessionMatch[1]),
        Number.isFinite(waitMs) ? waitMs : 0
      );
      if (!snapshot) return sendJson(res, 404, { error: 'Broker session not found', code: 'SESSION_NOT_FOUND' });
      return sendJson(res, 200, snapshot);
    }

    if (req.method === 'POST' && route === '/v1/shutdown') {
      sendJson(res, 200, { ok: true, shuttingDown: true });
      setTimeout(() => shutdown('HTTP'), 50);
      return;
    }

    return sendJson(res, 404, { error: `Not found: ${req.method} ${route}` });
  } catch (err) {
    logger(`Request error: ${err.message}`);
    return sendJson(res, err.statusCode || 500, {
      error: err.message,
      code: err.code || 'INTERNAL_ERROR',
    });
  }
});

async function shutdown(reason) {
  logger(`Shutting down hub daemon (${reason})...`);
  try {
    broker.cancelAll(`Hub shutting down (${reason})`);
  } catch {
    // ignore
  }
  try {
    await codex.shutdown();
  } catch {
    // ignore
  }
  try {
    server.close();
  } catch {
    // ignore
  }
  releaseLock();
  try {
    fs.unlinkSync(getHubInfoPath());
  } catch {
    // ignore
  }
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('exit', () => releaseLock());

function startListening(port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server.address());
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

(async () => {
  const preferredPort = Number(process.env.TRI_AGENT_HUB_PORT || config.preferredPort || 47821);
  let addr;
  try {
    addr = await startListening(preferredPort);
  } catch (err) {
    if (err?.code === 'EADDRINUSE') {
      addr = await startListening(0);
    } else {
      throw err;
    }
  }
  writeJsonAtomic(getHubInfoPath(), {
    pid: process.pid,
    port: addr.port,
    startedAt: new Date().toISOString(),
  });
  logger(`tri-agent-hubd listening on http://127.0.0.1:${addr.port} (pid=${process.pid})`);
})();
