import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
import { getChildrenPath, isProcessAlive, readJsonSafe, writeJsonAtomic } from '../paths.mjs';

export function resolveCodexExecutable() {
  if (process.env.CODEX_EXE_PATH && fs.existsSync(process.env.CODEX_EXE_PATH)) {
    return process.env.CODEX_EXE_PATH;
  }
  const installLocation = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-Command', '(Get-AppxPackage OpenAI.Codex).InstallLocation'],
    { encoding: 'utf8', windowsHide: true }
  ).trim();
  if (!installLocation) {
    throw new Error('OpenAI.Codex MSIX package not found via Get-AppxPackage.');
  }
  const exePath = `${installLocation}\\app\\resources\\codex.exe`;
  if (!fs.existsSync(exePath)) {
    throw new Error(`Resolved Codex executable does not exist: ${exePath}`);
  }
  return exePath;
}

function recordChildPid(name, pid) {
  const data = readJsonSafe(getChildrenPath(), {});
  data[name] = { pid, startedAt: new Date().toISOString() };
  writeJsonAtomic(getChildrenPath(), data);
}

function clearChildPid(name) {
  const data = readJsonSafe(getChildrenPath(), {});
  if (name in data) {
    delete data[name];
    writeJsonAtomic(getChildrenPath(), data);
  }
}

export function reapOrphanCodexChild() {
  const data = readJsonSafe(getChildrenPath(), {});
  const entry = data.codexAppServer;
  if (!entry || !entry.pid) return;
  if (isProcessAlive(entry.pid)) {
    try {
      process.kill(entry.pid, 'SIGTERM');
    } catch {
      // ignore
    }
  }
  clearChildPid('codexAppServer');
}

function extractTextFromItems(items = []) {
  const parts = [];
  for (const item of items) {
    if (!item) continue;
    if (item.type === 'agentMessage' && typeof item.text === 'string') {
      parts.push(item.text);
    } else if (item.type === 'assistantMessage' && typeof item.text === 'string') {
      parts.push(item.text);
    } else if (typeof item.content === 'string') {
      parts.push(item.content);
    } else if (Array.isArray(item.content)) {
      for (const c of item.content) {
        if (c?.type === 'text' && typeof c.text === 'string') parts.push(c.text);
      }
    }
  }
  return parts.join('\n\n').trim();
}

export class CodexAdapter {
  constructor({ registry, logger }) {
    this.registry = registry;
    this.logger = logger;
    this.proc = null;
    this.rl = null;
    this.nextId = 1;
    this.pending = new Map(); // id -> { resolve, reject, timer }
    this.activeTurns = new Map(); // `${threadId}:${turnId}` -> state
    this.threadMutex = new Map(); // threadId -> Promise
    this.initialized = false;
    this.startingPromise = null;
    this.codexExe = null;
  }

  getStatus() {
    let exeExists = false;
    try {
      if (!this.codexExe) this.codexExe = resolveCodexExecutable();
      exeExists = fs.existsSync(this.codexExe);
    } catch {
      exeExists = false;
    }
    return {
      installed: exeExists,
      executable: this.codexExe,
      running: Boolean(this.proc && !this.proc.killed && this.initialized),
      pid: this.proc?.pid || null,
      activeTurns: this.activeTurns.size,
    };
  }

  async ensureStarted() {
    if (this.proc && !this.proc.killed && this.initialized) return;
    if (this.startingPromise) return this.startingPromise;

    this.startingPromise = this._start().finally(() => {
      this.startingPromise = null;
    });
    return this.startingPromise;
  }

  async _start() {
    reapOrphanCodexChild();
    this.codexExe = resolveCodexExecutable();
    this.logger(`Starting Codex app-server: ${this.codexExe}`);

    const proc = spawn(this.codexExe, ['app-server', '--stdio'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.proc = proc;
    this.initialized = false;
    recordChildPid('codexAppServer', proc.pid);

    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (text) this.logger(`[codex stderr] ${text.slice(0, 500)}`);
    });

    proc.on('exit', (code, signal) => {
      this.logger(`Codex app-server exited (code=${code}, signal=${signal})`);
      this.proc = null;
      this.initialized = false;
      clearChildPid('codexAppServer');
      for (const { reject, timer } of this.pending.values()) {
        clearTimeout(timer);
        reject(new Error(`Codex app-server exited (code=${code}, signal=${signal})`));
      }
      this.pending.clear();
      for (const turn of this.activeTurns.values()) {
        if (!turn.done) {
          turn.done = true;
          turn.reject(new Error(`Codex app-server exited mid-turn (code=${code}, signal=${signal})`));
        }
      }
      this.activeTurns.clear();
    });

    const rl = readline.createInterface({ input: proc.stdout });
    this.rl = rl;
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        this.logger(`[codex stdout non-json] ${trimmed.slice(0, 200)}`);
        return;
      }
      this._handleMessage(msg);
    });

    await this._rpc('initialize', {
      clientInfo: {
        name: 'tri-agent-hub',
        title: 'Tri-Agent Hub',
        version: '0.1.0',
      },
      capabilities: {
        experimentalApi: false,
      },
    }, 20000);

    this._notify('initialized', {});
    this.initialized = true;
    this.logger(`Codex app-server ready (pid=${proc.pid})`);
  }

  _notify(method, params) {
    if (!this.proc?.stdin?.writable) return;
    this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  _rpc(method, params, timeoutMs = 30000) {
    if (!this.proc?.stdin?.writable) {
      return Promise.reject(new Error('Codex app-server stdin is not writable.'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex RPC timeout after ${timeoutMs}ms: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  _handleMessage(msg) {
    // Response to our RPC request
    if (Object.prototype.hasOwnProperty.call(msg, 'id') && !msg.method) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error) {
        const err = new Error(msg.error.message || JSON.stringify(msg.error));
        err.rpcError = msg.error;
        if (/lock|locked|writer/i.test(err.message)) {
          err.code = 'THREAD_LOCKED_BY_UI';
          err.statusCode = 409;
        }
        pending.reject(err);
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // Notification
    if (msg.method && msg.params) {
      this._handleNotification(msg.method, msg.params);
    }
  }

  _handleNotification(method, params) {
    const threadId = params.threadId || params.thread?.id;
    const turnId = params.turnId || params.turn?.id;

    if (method === 'item/agentMessage/delta' && params.delta) {
      const key = `${threadId}:${turnId}`;
      const turn = this.activeTurns.get(key);
      if (turn) turn.deltaText += params.delta;
      return;
    }

    if (method === 'item/completed' && params.item) {
      const key = `${threadId}:${turnId}`;
      const turn = this.activeTurns.get(key);
      if (turn) turn.items.push(params.item);
      return;
    }

    if (method === 'turn/completed') {
      const key = `${threadId}:${turnId}`;
      const turn = this.activeTurns.get(key);
      if (turn && !turn.done) {
        turn.done = true;
        this.activeTurns.delete(key);
        const status = params.turn?.status || 'completed';
        const errMsg = params.turn?.error?.message || null;
        if (status === 'failed') {
          turn.reject(new Error(errMsg || 'Codex turn failed.'));
        } else {
          const text = turn.deltaText.trim() || extractTextFromItems(turn.items);
          turn.resolve({
            status,
            replyMarkdown: text,
            turnId,
            threadId,
            items: turn.items,
          });
        }
      }
      return;
    }
  }

  async _withThreadLock(threadKey, fn) {
    const prev = this.threadMutex.get(threadKey) || Promise.resolve();
    let release;
    const next = new Promise((r) => {
      release = r;
    });
    this.threadMutex.set(threadKey, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.threadMutex.get(threadKey) === next) {
        this.threadMutex.delete(threadKey);
      }
    }
  }

  async runTurn({
    prompt,
    threadId = null,
    cwd = null,
    model = null,
    effort = null,
    allowWrite = false,
    signal = null,
    onStarted = null,
  }) {
    await this.ensureStarted();

    const effectiveCwd = cwd || process.cwd();
    const sandboxMode = allowWrite ? 'workspace-write' : 'read-only';
    const sandboxPolicy = allowWrite
      ? { type: 'workspaceWrite', writableRoots: [effectiveCwd], networkAccess: false }
      : { type: 'readOnly' };

    let resolvedThreadId = threadId;
    if (resolvedThreadId) {
      const reg = this.registry.findByAnyId('codex', resolvedThreadId);
      if (reg?.nativeIds?.length) {
        resolvedThreadId = reg.nativeIds[reg.nativeIds.length - 1];
      }
    }

    const lockKey = resolvedThreadId || '__new__';
    return this._withThreadLock(lockKey, async () => {
      if (!resolvedThreadId) {
        const startParams = {
          cwd: effectiveCwd,
          approvalPolicy: 'never',
          sandbox: sandboxMode,
        };
        if (model) startParams.model = model;
        const startRes = await this._rpc('thread/start', startParams, 30000);
        resolvedThreadId = startRes?.thread?.id || startRes?.id;
        if (!resolvedThreadId) {
          throw new Error(`Unexpected thread/start response: ${JSON.stringify(startRes)}`);
        }
        this.registry.createThread({
          target: 'codex',
          nativeId: resolvedThreadId,
          title: prompt.slice(0, 60).replace(/\s+/g, ' ').trim(),
          cwd: effectiveCwd,
        });
      } else {
        const resumeParams = {
          threadId: resolvedThreadId,
          cwd: effectiveCwd,
          approvalPolicy: 'never',
          sandbox: sandboxMode,
        };
        if (model) resumeParams.model = model;
        await this._rpc('thread/resume', resumeParams, 30000);
      }

      const turnParams = {
        threadId: resolvedThreadId,
        input: [{ type: 'text', text: prompt }],
        cwd: effectiveCwd,
        approvalPolicy: 'never',
        sandboxPolicy,
      };
      if (model) turnParams.model = model;
      if (effort) turnParams.effort = effort;

      const turnStartRes = await this._rpc('turn/start', turnParams, 30000);
      const turnId = turnStartRes?.turn?.id || turnStartRes?.id;
      if (!turnId) {
        throw new Error(`Unexpected turn/start response: ${JSON.stringify(turnStartRes)}`);
      }

      const key = `${resolvedThreadId}:${turnId}`;
      const completionPromise = new Promise((resolve, reject) => {
        this.activeTurns.set(key, {
          threadId: resolvedThreadId,
          turnId,
          deltaText: '',
          items: [],
          done: false,
          resolve,
          reject,
        });
      });

      if (onStarted) {
        onStarted({ threadId: resolvedThreadId, nativeId: resolvedThreadId, turnId });
      }

      const abortHandler = () => {
        this.interruptTurn(resolvedThreadId, turnId).catch(() => {});
      };
      if (signal) {
        if (signal.aborted) abortHandler();
        else signal.addEventListener('abort', abortHandler, { once: true });
      }

      try {
        const result = await completionPromise;
        return {
          target: 'codex',
          threadId: resolvedThreadId,
          nativeId: resolvedThreadId,
          turnId,
          status: result.status,
          replyMarkdown: result.replyMarkdown,
        };
      } finally {
        if (signal) signal.removeEventListener('abort', abortHandler);
      }
    });
  }

  async interruptTurn(threadId, turnId) {
    if (!this.proc || !this.initialized) return { ok: false };
    try {
      await this._rpc('turn/interrupt', { threadId, turnId }, 10000);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async listThreads({ limit = 20 } = {}) {
    await this.ensureStarted();
    const res = await this._rpc('thread/list', { limit, sortKey: 'updated_at' }, 20000);
    const items = res?.data || res?.threads || [];
    return items.slice(0, limit).map((t) => ({
      target: 'codex',
      threadId: t.id,
      title: t.name || t.preview || t.id,
      cwd: t.cwd || null,
      updatedAt: t.updatedAt ? new Date(t.updatedAt * 1000).toISOString() : null,
      source: t.source || null,
    }));
  }

  async readThread({ threadId, lastN = 10 }) {
    await this.ensureStarted();
    const reg = this.registry.findByAnyId('codex', threadId);
    const nativeId = reg?.nativeIds?.length ? reg.nativeIds[reg.nativeIds.length - 1] : threadId;
    const res = await this._rpc('thread/read', { threadId: nativeId, includeTurns: true }, 20000);
    const turns = res?.thread?.turns || res?.turns || [];
    const slice = turns.slice(-Math.max(1, lastN));
    const lines = [`# Codex Thread: ${res?.thread?.name || nativeId}\n`];
    for (const turn of slice) {
      const items = turn.items || [];
      for (const item of items) {
        if (item.type === 'userMessage') {
          const text = extractTextFromItems([item]);
          if (text) lines.push(`### USER\n${text}\n`);
        } else if (item.type === 'agentMessage') {
          const text = extractTextFromItems([item]);
          if (text) lines.push(`### ASSISTANT\n${text}\n`);
        }
      }
    }
    return {
      target: 'codex',
      threadId: nativeId,
      title: res?.thread?.name || nativeId,
      turnCount: turns.length,
      markdown: lines.join('\n').trim(),
    };
  }

  async renameThread({ threadId, title }) {
    await this.ensureStarted();
    const reg = this.registry.findByAnyId('codex', threadId);
    const nativeId = reg?.nativeIds?.length ? reg.nativeIds[reg.nativeIds.length - 1] : threadId;
    await this._rpc('thread/name/set', { threadId: nativeId, name: title }, 15000);
    this.registry.renameThread('codex', nativeId, title);
    return { target: 'codex', threadId: nativeId, title };
  }

  async shutdown() {
    if (!this.proc) return;
    const proc = this.proc;
    this.proc = null;
    this.initialized = false;
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    clearChildPid('codexAppServer');
  }
}
