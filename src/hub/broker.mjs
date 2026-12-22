import { randomUUID } from 'node:crypto';

export const VALID_TARGETS = new Set(['antigravity', 'codex', 'gemini']);

const ALLOWED_CALL_ATTRS = new Set([
  'target',
  'threadId',
  'projectId',
  'model',
  'thinkingLevel',
  'cwd',
]);

const TERMINAL_STATUSES = new Set([
  'completed',
  'stopped_no_envelope',
  'max_turns',
  'cancelled',
  'failed',
]);

function nowIso() {
  return new Date().toISOString();
}

function sanitizeAttrValue(value) {
  return String(value ?? '').replace(/["\r\n]/g, '');
}

function isAbortError(err, signal) {
  if (signal?.aborted) return true;
  if (!err) return false;
  return err.name === 'AbortError' || err.code === 'ABORT_ERR';
}

/**
 * Replaces markdown fenced code blocks (``` / ~~~) and inline backtick spans
 * with spaces while preserving exact UTF-16 length and line breaks.
 * Matching against the masked string ignores envelopes inside code blocks
 * while allowing original offsets to preserve code blocks inside real bodies.
 */
export function maskMarkdownCode(text) {
  if (typeof text !== 'string' || text.length === 0) return '';

  const len = text.length;
  const out = new Array(len);
  let i = 0;
  let atLineStart = true;
  let fenceChar = '';
  let fenceLen = 0;

  while (i < len) {
    const ch = text[i];

    if (fenceChar) {
      if (atLineStart) {
        let j = i;
        let spaces = 0;
        while (j < len && text[j] === ' ' && spaces < 3) {
          j++;
          spaces++;
        }
        let run = 0;
        while (j < len && text[j] === fenceChar) {
          j++;
          run++;
        }
        if (run >= fenceLen) {
          let k = j;
          while (k < len && (text[k] === ' ' || text[k] === '\t')) k++;
          if (k === len || text[k] === '\n' || text[k] === '\r') {
            for (let m = i; m < k; m++) out[m] = ' ';
            i = k;
            fenceChar = '';
            fenceLen = 0;
            atLineStart = false;
            continue;
          }
        }
      }

      out[i] = ch === '\n' || ch === '\r' ? ch : ' ';
      atLineStart = ch === '\n';
      i++;
      continue;
    }

    if (atLineStart) {
      let j = i;
      let spaces = 0;
      while (j < len && text[j] === ' ' && spaces < 3) {
        j++;
        spaces++;
      }
      const marker = text[j];
      if (marker === '`' || marker === '~') {
        let k = j;
        while (k < len && text[k] === marker) k++;
        const run = k - j;
        if (run >= 3) {
          let lineEnd = k;
          let invalidBacktickInfo = false;
          while (lineEnd < len && text[lineEnd] !== '\n' && text[lineEnd] !== '\r') {
            if (marker === '`' && text[lineEnd] === '`') {
              invalidBacktickInfo = true;
            }
            lineEnd++;
          }
          if (!invalidBacktickInfo) {
            for (let m = i; m < lineEnd; m++) out[m] = ' ';
            i = lineEnd;
            fenceChar = marker;
            fenceLen = run;
            atLineStart = false;
            continue;
          }
        }
      }
    }

    if (ch === '`') {
      let tickEnd = i;
      while (tickEnd < len && text[tickEnd] === '`') tickEnd++;
      const tickLen = tickEnd - i;

      let search = tickEnd;
      let matchEnd = -1;
      while (search < len) {
        // Stop scanning at blank lines so an unclosed backtick cannot swallow later paragraphs.
        if (text[search] === '\n') {
          let p = search + 1;
          while (p < len && (text[p] === ' ' || text[p] === '\t' || text[p] === '\r')) p++;
          if (p < len && text[p] === '\n') break;
        }
        if (text[search] === '`') {
          let runEnd = search;
          while (runEnd < len && text[runEnd] === '`') runEnd++;
          if (runEnd - search === tickLen) {
            matchEnd = runEnd;
            break;
          }
          search = runEnd;
          continue;
        }
        search++;
      }

      if (matchEnd !== -1) {
        for (let m = i; m < matchEnd; m++) {
          out[m] = text[m] === '\n' || text[m] === '\r' ? text[m] : ' ';
        }
        i = matchEnd;
        atLineStart = false;
        continue;
      }

      for (let m = i; m < tickEnd; m++) out[m] = text[m];
      i = tickEnd;
      atLineStart = false;
      continue;
    }

    out[i] = ch;
    atLineStart = ch === '\n';
    i++;
  }

  return out.join('');
}

function parseAttributes(attrString) {
  const attrs = {};
  if (!attrString) return attrs;

  const attrRegex = /([a-zA-Z_][a-zA-Z0-9_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/g;
  let match;
  while ((match = attrRegex.exec(attrString)) !== null) {
    const key = match[1];
    if (!ALLOWED_CALL_ATTRS.has(key)) continue;
    const rawVal = match[2] ?? match[3] ?? match[4] ?? '';
    const trimmed = rawVal.trim();
    if (trimmed) attrs[key] = trimmed;
  }
  return attrs;
}

/**
 * Parses <<TRI_AGENT_DONE>> and <<TRI_AGENT_CALL ...>> envelopes outside of
 * markdown fenced code blocks and inline backticks.
 */
export function parseEnvelopes(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { done: null, call: null, calls: [] };
  }

  const masked = maskMarkdownCode(text);

  const doneRegex =
    /(<<TRI\\?_AGENT\\?_DONE\s*>>)([\s\S]*?)(<<END\\?_TRI\\?_AGENT\\?_DONE\s*>>)/g;
  const doneMatch = doneRegex.exec(masked);
  let done = null;
  if (doneMatch) {
    const bodyStart = doneMatch.index + doneMatch[1].length;
    const bodyEnd = bodyStart + doneMatch[2].length;
    done = text.slice(bodyStart, bodyEnd).trim();
  }

  const callRegex =
    /(<<TRI\\?_AGENT\\?_CALL(?:\s+((?:"[^"]*"|'[^']*'|[^>"'])*))?\s*>>)([\s\S]*?)(<<END\\?_TRI\\?_AGENT\\?_CALL\s*>>)/g;
  const calls = [];
  let callMatch;
  while ((callMatch = callRegex.exec(masked)) !== null) {
    const bodyStart = callMatch.index + callMatch[1].length;
    const bodyEnd = bodyStart + callMatch[3].length;
    const attrs = parseAttributes(callMatch[2] || '');
    const body = text.slice(bodyStart, bodyEnd).trim();
    calls.push({
      attrs,
      body,
      raw: text.slice(callMatch.index, callMatch.index + callMatch[0].length),
    });
  }

  return {
    done,
    call: calls[0] ?? null,
    calls,
  };
}

function buildProtocolInstruction(session) {
  const peerHints = [];
  if (session.defaultPeerTarget) peerHints.push(`target="${session.defaultPeerTarget}"`);
  if (session.defaultPeerThreadId) peerHints.push(`threadId="${session.defaultPeerThreadId}"`);
  if (session.defaultPeerModel) peerHints.push(`model="${session.defaultPeerModel}"`);
  if (session.defaultPeerProjectId) peerHints.push(`projectId="${session.defaultPeerProjectId}"`);
  const exampleAttrs =
    peerHints.length > 0 ? peerHints.join(' ') : 'target="antigravity"';

  return [
    '[TRI-AGENT BROKER PROTOCOL]',
    'You are operating inside an autonomous multi-agent broker session.',
    'Do NOT wrap your active control envelope in markdown code fences or backticks.',
    `Mode: ${session.allowWrite ? 'write-enabled (session authorized)' : 'read-only (allowWrite=false enforced)'}.`,
    `Turn budget: up to ${session.maxTurns} turns.`,
    '',
    'To message a peer agent (antigravity, codex, or gemini), emit:',
    `<<TRI_AGENT_CALL ${exampleAttrs}>>`,
    '<message body for the peer agent>',
    '<<END_TRI_AGENT_CALL>>',
    'Optional attributes: target, threadId, projectId, model, thinkingLevel, cwd.',
    '',
    'When you have reached a final answer or agreement, emit:',
    '<<TRI_AGENT_DONE>>',
    '<final agreed summary>',
    '<<END_TRI_AGENT_DONE>>',
    '[/TRI-AGENT BROKER PROTOCOL]',
  ].join('\n');
}

function buildReminderPrompt() {
  return [
    'No valid control envelope was detected outside of code blocks.',
    'Please respond directly (without wrapping the envelope in markdown code fences) with either:',
    '1. A peer dispatch block: <<TRI_AGENT_CALL target="...">>...<<END_TRI_AGENT_CALL>>',
    '2. A completion block: <<TRI_AGENT_DONE>>...<<END_TRI_AGENT_DONE>>',
  ].join('\n');
}

function buildReplyEnvelope({ from, threadId, turn, reply }) {
  const safeFrom = sanitizeAttrValue(from);
  const safeThreadId = sanitizeAttrValue(threadId);
  return [
    `<<TRI_AGENT_REPLY from="${safeFrom}" threadId="${safeThreadId}" turn="${turn}">>`,
    String(reply ?? ''),
    '<<END_TRI_AGENT_REPLY>>',
    '',
    'Respond directly with either another <<TRI_AGENT_CALL ...>> block or <<TRI_AGENT_DONE>>...<<END_TRI_AGENT_DONE>>.',
  ].join('\n');
}

function runWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : Object.assign(new Error('Broker session cancelled'), { name: 'AbortError' }),
    );
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(
        signal.reason instanceof Error
          ? signal.reason
          : Object.assign(new Error('Broker session cancelled'), { name: 'AbortError' }),
      );
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export class EnvelopeBroker {
  constructor({ adapters, logger = console, config = {}, validateAllowWrite } = {}) {
    if (!adapters || typeof adapters !== 'object') {
      throw new Error('EnvelopeBroker requires an adapters map');
    }
    this.adapters = adapters;
    this.logger = logger;
    this.config = config;
    this.validateAllowWrite =
      validateAllowWrite ??
      (typeof config.validateAllowWrite === 'function' ? config.validateAllowWrite : null);
    this.maxRetainedSessions = Number.isInteger(config.maxRetainedSessions)
      ? config.maxRetainedSessions
      : 200;
    this.sessions = new Map();
  }

  _log(msg, err) {
    const line = err !== undefined ? `${msg} ${err?.message || err}` : msg;
    if (typeof this.logger === 'function') this.logger(line);
    else this.logger?.error?.(line);
  }

  _assertAllowWriteAuthorized(allowWrite, context) {
    if (!allowWrite) return false;
    if (!this.validateAllowWrite) return true;

    const result = this.validateAllowWrite(context);
    if (result === false) {
      throw new Error('allowWrite was rejected by validateAllowWrite');
    }
    if (result && typeof result === 'object') {
      if (result.ok === false || result.allowed === false) {
        throw new Error(result.error || result.reason || 'allowWrite is not permitted');
      }
    }
    return true;
  }

  _resolveWaiters(session) {
    if (!session._waiters.size) return;
    const snapshot = this.serializeSession(session);
    for (const waiter of session._waiters) {
      clearTimeout(waiter.timer);
      waiter.resolve(snapshot);
    }
    session._waiters.clear();
  }

  _pruneOldSessions() {
    if (this.sessions.size <= this.maxRetainedSessions) return;
    for (const [id, session] of this.sessions) {
      if (this.sessions.size <= this.maxRetainedSessions) break;
      if (TERMINAL_STATUSES.has(session.status)) {
        this.sessions.delete(id);
      }
    }
  }

  serializeSession(session) {
    if (!session) return null;
    return {
      id: session.id,
      status: session.status,
      initiator: session.initiator,
      initiatorThreadId: session.initiatorThreadId,
      initiatorNativeId: session.initiatorNativeId,
      initiatorModel: session.initiatorModel,
      initiatorThinkingLevel: session.initiatorThinkingLevel,
      defaultPeerTarget: session.defaultPeerTarget,
      defaultPeerThreadId: session.defaultPeerThreadId,
      defaultPeerModel: session.defaultPeerModel,
      defaultPeerProjectId: session.defaultPeerProjectId,
      turns: session.turns,
      maxTurns: session.maxTurns,
      allowWrite: session.allowWrite,
      progress: session.progress,
      finalAgreement: session.finalAgreement,
      lastReply: session.lastReply,
      error: session.error,
      transcript: session.transcript.map((entry) => ({ ...entry })),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      completedAt: session.completedAt,
    };
  }

  getSession(sessionId) {
    return this.serializeSession(this.sessions.get(sessionId));
  }

  listSessions({ status, limit } = {}) {
    let items = Array.from(this.sessions.values());
    if (status) items = items.filter((s) => s.status === status);
    items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    if (Number.isInteger(limit) && limit > 0) items = items.slice(0, limit);
    return items.map((s) => this.serializeSession(s));
  }

  async waitForSession(sessionId, waitMs = 0) {
    const session = this.sessions.get(sessionId);
    if (!session) return null;

    const boundedWait = Math.max(0, Math.min(Number(waitMs) || 0, 300_000));
    if (boundedWait === 0 || TERMINAL_STATUSES.has(session.status)) {
      return this.serializeSession(session);
    }

    return new Promise((resolve) => {
      const waiter = {
        resolve,
        timer: setTimeout(() => {
          session._waiters.delete(waiter);
          resolve(this.serializeSession(session));
        }, boundedWait),
      };
      session._waiters.add(waiter);
    });
  }

  cancelSession(sessionId, reason = 'Cancelled by caller') {
    const session = this.sessions.get(sessionId);
    if (!session) return null;

    if (!TERMINAL_STATUSES.has(session.status)) {
      session.progress = 'cancelling';
      session.updatedAt = nowIso();
      session._abortController.abort(Object.assign(new Error(reason), { name: 'AbortError' }));
    }
    return this.serializeSession(session);
  }

  cancelAll(reason = 'Hub shutting down') {
    for (const session of this.sessions.values()) {
      if (!TERMINAL_STATUSES.has(session.status)) {
        session._abortController.abort(Object.assign(new Error(reason), { name: 'AbortError' }));
      }
    }
  }

  async _dispatchAdapter(target, params, session, signal) {
    const adapter = this.adapters[target];
    if (!adapter || typeof adapter.runTurn !== 'function') {
      throw new Error(`Unknown or unavailable target adapter: "${target}"`);
    }

    const effectiveAllowWrite = Boolean(session.allowWrite);
    if (effectiveAllowWrite) {
      this._assertAllowWriteAuthorized(true, {
        target,
        cwd: params.cwd,
        projectId: params.projectId,
        sessionId: session.id,
      });
    }

    const onStarted = (info) => {
      if (info?.threadId && target === session.initiator && !session.initiatorThreadId) {
        session.initiatorThreadId = info.threadId;
      }
      session.progress = `running:${target}:turn_${session.turns}`;
      session.updatedAt = nowIso();
    };

    const onProgress = (info) => {
      const phase = typeof info === 'string' ? info : info?.stage || info?.message || 'working';
      session.progress = `${target}:turn_${session.turns}:${phase}`;
      session.updatedAt = nowIso();
    };

    let callPromise;
    if (target === 'antigravity') {
      callPromise = adapter.runTurn({
        prompt: params.prompt,
        threadId: params.threadId,
        projectId: params.projectId,
        model: params.model,
        allowWrite: effectiveAllowWrite,
        readOnlyPrefix: !effectiveAllowWrite ? (this.config.readOnlyPrefix !== false) : false,
        signal,
        onStarted,
      });
    } else if (target === 'codex') {
      callPromise = adapter.runTurn({
        prompt: params.prompt,
        threadId: params.threadId,
        cwd: params.cwd,
        model: params.model,
        effort: params.effort ?? params.thinkingLevel,
        allowWrite: effectiveAllowWrite,
        signal,
        onStarted,
      });
    } else if (target === 'gemini') {
      callPromise = adapter.runTurn({
        prompt: params.prompt,
        threadId: params.threadId,
        model: params.model,
        thinkingLevel: params.thinkingLevel,
        signal,
        onProgress,
      });
    } else {
      throw new Error(`Unsupported target adapter: "${target}"`);
    }

    const res = await runWithAbort(callPromise, signal);
    return {
      threadId: res?.threadId ?? params.threadId ?? null,
      nativeId: res?.nativeId ?? null,
      reply: String(res?.replyMarkdown ?? res?.reply ?? ''),
    };
  }

  startSession({
    initiator = 'gemini',
    initiatorThreadId = null,
    initialPrompt,
    initiatorModel = null,
    initiatorThinkingLevel = null,
    defaultPeerTarget = null,
    defaultPeerThreadId = null,
    defaultPeerModel = null,
    defaultPeerProjectId = null,
    defaultPeerCwd = null,
    maxTurns = 6,
    allowWrite = false,
    signal,
  } = {}) {
    if (typeof initialPrompt !== 'string' || !initialPrompt.trim()) {
      throw new Error('initialPrompt must be a non-empty string');
    }
    if (!VALID_TARGETS.has(initiator) || !this.adapters[initiator]) {
      throw new Error(`Invalid initiator adapter: "${initiator}"`);
    }
    if (defaultPeerTarget && (!VALID_TARGETS.has(defaultPeerTarget) || !this.adapters[defaultPeerTarget])) {
      throw new Error(`Invalid defaultPeerTarget adapter: "${defaultPeerTarget}"`);
    }

    const parsedMaxTurns = Number(maxTurns);
    if (!Number.isInteger(parsedMaxTurns) || parsedMaxTurns < 1 || parsedMaxTurns > 50) {
      throw new Error('maxTurns must be an integer between 1 and 50');
    }

    const normalizedAllowWrite = Boolean(allowWrite);
    this._assertAllowWriteAuthorized(normalizedAllowWrite, {
      target: defaultPeerTarget || initiator,
      projectId: defaultPeerProjectId,
      cwd: defaultPeerCwd,
      phase: 'session_start',
    });

    const controller = new AbortController();
    const combinedSignal = signal
      ? AbortSignal.any([controller.signal, signal])
      : controller.signal;

    const now = nowIso();
    const session = {
      id: randomUUID(),
      status: 'running',
      initiator,
      initiatorThreadId: initiatorThreadId || null,
      initiatorNativeId: null,
      initiatorModel: initiatorModel || null,
      initiatorThinkingLevel: initiatorThinkingLevel || null,
      defaultPeerTarget: defaultPeerTarget || null,
      defaultPeerThreadId: defaultPeerThreadId || null,
      defaultPeerModel: defaultPeerModel || null,
      defaultPeerProjectId: defaultPeerProjectId || null,
      defaultPeerCwd: defaultPeerCwd || null,
      turns: 0,
      maxTurns: parsedMaxTurns,
      allowWrite: normalizedAllowWrite,
      progress: 'starting',
      finalAgreement: null,
      lastReply: null,
      error: null,
      transcript: [],
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      _abortController: controller,
      _waiters: new Set(),
      _peerThreads: new Map(),
    };

    if (defaultPeerTarget && defaultPeerThreadId) {
      session._peerThreads.set(defaultPeerTarget, defaultPeerThreadId);
    }

    this.sessions.set(session.id, session);
    this._pruneOldSessions();

    this._runLoop(session, initialPrompt.trim(), combinedSignal).catch((err) => {
      this._log(`[broker:${session.id}] unhandled loop error:`, err);
    });

    return this.serializeSession(session);
  }

  async _runLoop(session, initialPrompt, signal) {
    const finish = (status, { finalAgreement, error } = {}) => {
      session.status = status;
      session.progress = status;
      if (finalAgreement !== undefined) session.finalAgreement = finalAgreement;
      if (error !== undefined) session.error = error;
      const ts = nowIso();
      session.updatedAt = ts;
      session.completedAt = ts;
      this._resolveWaiters(session);
    };

    try {
      let currentPrompt = `${buildProtocolInstruction(session)}\n\n${initialPrompt}`;

      for (let turn = 1; turn <= session.maxTurns; turn++) {
        if (signal.aborted) {
          finish('cancelled');
          return;
        }

        session.turns = turn;
        session.progress = `initiator:${session.initiator}:turn_${turn}`;
        session.updatedAt = nowIso();

        const initRes = await this._dispatchAdapter(
          session.initiator,
          {
            prompt: currentPrompt,
            threadId: session.initiatorThreadId ?? undefined,
            model: session.initiatorModel ?? undefined,
            thinkingLevel: session.initiatorThinkingLevel ?? undefined,
          },
          session,
          signal,
        );

        if (initRes.threadId) session.initiatorThreadId = initRes.threadId;
        if (initRes.nativeId) session.initiatorNativeId = initRes.nativeId;
        session.lastReply = initRes.reply;
        session.updatedAt = nowIso();

        session.transcript.push({
          role: 'initiator',
          target: session.initiator,
          threadId: session.initiatorThreadId,
          nativeId: initRes.nativeId,
          reply: initRes.reply,
          turn,
          at: nowIso(),
        });

        let parsed = parseEnvelopes(initRes.reply);

        if (parsed.done !== null) {
          finish('completed', { finalAgreement: parsed.done });
          return;
        }

        if (!parsed.call && turn === 1) {
          if (signal.aborted) {
            finish('cancelled');
            return;
          }

          session.progress = `initiator:${session.initiator}:turn_1_reminder`;
          session.updatedAt = nowIso();

          const reminderRes = await this._dispatchAdapter(
            session.initiator,
            {
              prompt: buildReminderPrompt(),
              threadId: session.initiatorThreadId ?? undefined,
              model: session.initiatorModel ?? undefined,
              thinkingLevel: session.initiatorThinkingLevel ?? undefined,
            },
            session,
            signal,
          );

          if (reminderRes.threadId) session.initiatorThreadId = reminderRes.threadId;
          if (reminderRes.nativeId) session.initiatorNativeId = reminderRes.nativeId;
          session.lastReply = reminderRes.reply;
          session.updatedAt = nowIso();

          session.transcript.push({
            role: 'initiator',
            target: session.initiator,
            threadId: session.initiatorThreadId,
            nativeId: reminderRes.nativeId,
            reply: reminderRes.reply,
            turn,
            reminder: true,
            at: nowIso(),
          });

          parsed = parseEnvelopes(reminderRes.reply);

          if (parsed.done !== null) {
            finish('completed', { finalAgreement: parsed.done });
            return;
          }
        }

        if (!parsed.call) {
          finish('stopped_no_envelope');
          return;
        }

        if (signal.aborted) {
          finish('cancelled');
          return;
        }

        const { attrs, body } = parsed.call;
        const peerTarget = attrs.target || session.defaultPeerTarget;
        if (!peerTarget || !VALID_TARGETS.has(peerTarget) || !this.adapters[peerTarget]) {
          throw new Error(
            `Envelope requested invalid or unspecified peer target: "${peerTarget ?? ''}"`,
          );
        }

        const useDefaultPeerMeta =
          !session.defaultPeerTarget || peerTarget === session.defaultPeerTarget;

        const peerThreadId =
          attrs.threadId ||
          session._peerThreads.get(peerTarget) ||
          (useDefaultPeerMeta ? session.defaultPeerThreadId : null) ||
          undefined;

        const peerModel =
          attrs.model || (useDefaultPeerMeta ? session.defaultPeerModel : null) || undefined;

        const peerProjectId =
          attrs.projectId ||
          (useDefaultPeerMeta ? session.defaultPeerProjectId : null) ||
          undefined;

        session.progress = `peer:${peerTarget}:turn_${turn}`;
        session.updatedAt = nowIso();

        const peerRes = await this._dispatchAdapter(
          peerTarget,
          {
            prompt: body,
            threadId: peerThreadId,
            projectId: peerProjectId,
            model: peerModel,
            thinkingLevel: attrs.thinkingLevel || undefined,
            cwd: attrs.cwd || (useDefaultPeerMeta ? session.defaultPeerCwd : null) || undefined,
          },
          session,
          signal,
        );

        const resolvedPeerThreadId = peerRes.threadId || peerThreadId || null;
        if (resolvedPeerThreadId) {
          session._peerThreads.set(peerTarget, resolvedPeerThreadId);
        }

        session.transcript.push({
          role: 'peer',
          target: peerTarget,
          threadId: resolvedPeerThreadId,
          nativeId: peerRes.nativeId,
          reply: peerRes.reply,
          turn,
          at: nowIso(),
        });
        session.updatedAt = nowIso();

        currentPrompt = buildReplyEnvelope({
          from: peerTarget,
          threadId: peerRes.nativeId || resolvedPeerThreadId || '',
          turn,
          reply: peerRes.reply,
        });
      }

      finish('max_turns');
    } catch (err) {
      if (isAbortError(err, signal)) {
        finish('cancelled');
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      this._log(`[broker:${session.id}] failed: ${message}`);
      finish('failed', { error: message });
    }
  }
}