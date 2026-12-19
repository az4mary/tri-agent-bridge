import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LEASE_TTL_MS = 2 * 60 * 1000;

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getDefaultAppDataDir() {
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

async function readFileWithRetry(filePath, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fs.promises.readFile(filePath, 'utf8');
    } catch (err) {
      lastErr = err;
      if (err?.code === 'EBUSY' || err?.code === 'EACCES' || err?.code === 'ENOENT') {
        await sleep(150 * Math.pow(2, i));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function extractTextFromEntry(entry) {
  if (!entry || typeof entry !== 'object') return '';
  if (typeof entry.text === 'string') return entry.text;
  if (typeof entry.content === 'string') return entry.content;
  if (typeof entry.message === 'string') return entry.message;
  if (Array.isArray(entry.content)) {
    return entry.content
      .map((c) => (typeof c === 'string' ? c : typeof c?.text === 'string' ? c.text : ''))
      .filter(Boolean)
      .join('\n');
  }
  if (entry.response && typeof entry.response === 'string') return entry.response;
  return '';
}

function parseTranscriptLines(raw) {
  const lines = raw.split(/\r?\n/);
  const messages = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      // Ignore trailing partial line during concurrent flush
      continue;
    }
    const roleRaw = (obj.role || obj.type || obj.kind || '').toString().toLowerCase();
    const isAssistant = /assistant|model|planner_response/.test(roleRaw) || obj.source === 'model';
    const isUser = /user|user_input/.test(roleRaw) || obj.source === 'user';
    if (!isAssistant && !isUser) continue;

    // Antigravity transcript entries often nest text under content / response / parts
    let text = extractTextFromEntry(obj);
    if (!text && obj.plannerResponse?.response) text = obj.plannerResponse.response;
    if (!text && obj.userInput?.userResponse) text = obj.userInput.userResponse;
    if (!text && Array.isArray(obj.userInput?.items)) {
      text = obj.userInput.items.map((i) => i?.text || '').filter(Boolean).join('\n');
    }
    if (!text) continue;
    messages.push({
      role: isAssistant ? 'assistant' : 'user',
      text: text.trim(),
      timestamp: obj.timestamp || obj.createTime || null,
    });
  }
  return messages;
}

export class AntigravityAdapter {
  constructor({ registry, logger }) {
    this.registry = registry;
    this.logger = logger;
    this.lease = null; // Strictly in-memory ONLY
  }

  updateLease({ lsAddress, csrfToken, defaultProjectId = null, appDataDir = null, pid = null }) {
    if (!lsAddress || !csrfToken) {
      throw new Error('Both lsAddress and csrfToken are required for Antigravity lease.');
    }
    this.lease = {
      lsAddress: lsAddress.replace(/^https?:\/\//, '').replace(/\/+$/, ''),
      csrfToken,
      defaultProjectId: defaultProjectId && defaultProjectId !== 'outside-of-project' ? defaultProjectId : null,
      appDataDir: appDataDir || getDefaultAppDataDir(),
      pid: pid || null,
      updatedAt: Date.now(),
    };
    return this.getStatus();
  }

  getStatus() {
    const now = Date.now();
    const active = Boolean(this.lease && now - this.lease.updatedAt < LEASE_TTL_MS);
    return {
      connected: active,
      lsAddress: this.lease?.lsAddress || null,
      defaultProjectId: this.lease?.defaultProjectId || null,
      leaseAgeMs: this.lease ? now - this.lease.updatedAt : null,
      pid: this.lease?.pid || null,
      ...(active
        ? {}
        : {
            hint: 'No fresh in-memory lease. Antigravity does not inject LS env vars into MCP plugin child processes; run "tri-agent lease" from an Antigravity shell to connect.',
          }),
    };
  }

  _requireLease() {
    const status = this.getStatus();
    if (!status.connected || !this.lease) {
      throw Object.assign(
        new Error(
          'TARGET_OFFLINE: Antigravity Desktop is not connected (no fresh in-memory lease). Ensure Antigravity Desktop is open with the tri-agent-hub plugin enabled.'
        ),
        { code: 'TARGET_OFFLINE', statusCode: 503 }
      );
    }
    return this.lease;
  }

  async _call(method, body = {}) {
    const lease = this._requireLease();
    const url = `http://${lease.lsAddress}/product.v1.ConversationService/${method}`;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': lease.csrfToken,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
    } catch (err) {
      if (err?.cause?.code === 'ECONNREFUSED' || /ECONNREFUSED|fetch failed/i.test(err.message)) {
        this.lease = null;
        throw Object.assign(
          new Error('TARGET_OFFLINE: Antigravity language server refused connection; stale lease evicted.'),
          { code: 'TARGET_OFFLINE', statusCode: 503 }
        );
      }
      throw err;
    }

    if (res.status === 401 || res.status === 403) {
      this.lease = null;
      throw Object.assign(
        new Error(`TARGET_OFFLINE: Antigravity returned HTTP ${res.status}; stale lease evicted.`),
        { code: 'TARGET_OFFLINE', statusCode: 503 }
      );
    }

    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`Antigravity ${method} failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
    }
    return json;
  }

  async _readTranscriptMessages(conversationId) {
    const appDataDir = this.lease?.appDataDir || getDefaultAppDataDir();
    const compactPath = path.join(
      appDataDir,
      'brain',
      conversationId,
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    const fullPath = path.join(
      appDataDir,
      'brain',
      conversationId,
      '.system_generated',
      'logs',
      'transcript_full.jsonl'
    );

    let raw = '';
    try {
      raw = await readFileWithRetry(compactPath, 3);
    } catch {
      raw = await readFileWithRetry(fullPath, 2);
    }
    return parseTranscriptLines(raw);
  }

  async _buildContinuationDigest(prevNativeId, maxChars = 10000) {
    try {
      const msgs = await this._readTranscriptMessages(prevNativeId);
      if (!msgs.length) return '';
      const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
      const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant');
      const parts = [];
      if (lastUser) parts.push(`Previous user prompt:\n${lastUser.text}`);
      if (lastAssistant) parts.push(`Previous assistant reply:\n${lastAssistant.text}`);
      const digest = parts.join('\n\n');
      return digest.length > maxChars ? digest.slice(0, maxChars) + '\n[...truncated]' : digest;
    } catch {
      return '';
    }
  }

  async _extractSubagentIds(conversationId) {
    const appDataDir = this.lease?.appDataDir || getDefaultAppDataDir();
    const compactPath = path.join(
      appDataDir,
      'brain',
      conversationId,
      '.system_generated',
      'logs',
      'transcript.jsonl'
    );
    let raw = '';
    try {
      raw = await readFileWithRetry(compactPath, 2);
    } catch {
      return [];
    }
    const ids = new Set();
    const patterns = [
      /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi,
      /conversationId\\?"\s*:\s*\\?"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi,
      /\bconversationId:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi,
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(raw)) !== null) {
        const id = m[1].toLowerCase();
        if (id !== conversationId.toLowerCase()) ids.add(id);
      }
    }
    return [...ids];
  }

  async runTurn({
    prompt,
    threadId = null,
    projectId = null,
    model = null,
    allowWrite = false,
    readOnlyPrefix = true,
    signal = null,
    onStarted = null,
  }) {
    const lease = this._requireLease();

    let regEntry = threadId ? this.registry.findByAnyId('antigravity', threadId) : null;
    let effectivePrompt = prompt;
    let title = prompt.slice(0, 60).replace(/\s+/g, ' ').trim();
    const tags = ['tri-agent'];

    if (!allowWrite && readOnlyPrefix !== false) {
      effectivePrompt =
        '[READ-ONLY MODE: Do not edit, create, or delete files, and do not run mutating shell commands unless strictly needed for read-only inspection.]\n\n' +
        effectivePrompt;
    }

    if (regEntry?.nativeIds?.length) {
      const prevNativeId = regEntry.nativeIds[regEntry.nativeIds.length - 1];
      const digest = await this._buildContinuationDigest(prevNativeId);
      const stepNum = regEntry.nativeIds.length + 1;
      title = `[Cont. #${stepNum}] ${regEntry.title.replace(/^\[Cont\.\s*#\d+\]\s*/i, '')}`;
      tags.push(`chain:${regEntry.id}`);
      if (digest) {
        effectivePrompt =
          `[Tri-Agent Continuation #${stepNum} for thread ${regEntry.id} (prior conversation ${prevNativeId})]\n` +
          `${digest}\n\n---\nNew follow-up message:\n${effectivePrompt}`;
      }
    } else if (threadId && !regEntry) {
      // Allow continuing an existing native conversation ID directly
      const digest = await this._buildContinuationDigest(threadId);
      regEntry = this.registry.createThread({
        target: 'antigravity',
        nativeId: threadId,
        title: `Thread ${threadId.slice(0, 8)}`,
      });
      tags.push(`chain:${regEntry.id}`);
      title = `[Cont. #2] ${regEntry.title}`;
      if (digest) {
        effectivePrompt =
          `[Tri-Agent Continuation #2 for thread ${regEntry.id} (prior conversation ${threadId})]\n` +
          `${digest}\n\n---\nNew follow-up message:\n${effectivePrompt}`;
      }
    }

    const createBody = {
      title,
      tags,
      model: model || 'flash',
      prompt: [{ text: effectivePrompt }],
    };
    const effectiveProjectId = projectId || lease.defaultProjectId;
    if (effectiveProjectId && effectiveProjectId !== 'outside-of-project') {
      createBody.projectId = effectiveProjectId;
    }

    const createRes = await this._call('CreateConversation', createBody);
    const convId = createRes?.conversation?.id;
    if (!convId) {
      throw new Error(`Unexpected CreateConversation response: ${JSON.stringify(createRes)}`);
    }

    if (!regEntry) {
      regEntry = this.registry.createThread({
        target: 'antigravity',
        nativeId: convId,
        title,
      });
      tags.push(`chain:${regEntry.id}`);
      // Best-effort tag update
      this._call('UpdateConversation', {
        conversationId: convId,
        annotations: { tags },
      }).catch(() => {});
    } else {
      this.registry.appendNativeId(regEntry.id, convId);
    }

    if (onStarted) {
      onStarted({ threadId: regEntry.id, nativeId: convId });
    }

    // Poll GetConversation until parent AND any spawned child subagents are idle
    let delayMs = 500;
    const deadline = Date.now() + 10 * 60 * 1000;
    const idleSubagents = new Set();
    while (Date.now() < deadline) {
      if (signal?.aborted) {
        throw new Error('Antigravity job cancelled by caller.');
      }
      await sleep(delayMs);
      delayMs = Math.min(2000, Math.round(delayMs * 1.4));

      const statusRes = await this._call('GetConversation', { conversationId: convId });
      const runState = statusRes?.state?.runState || statusRes?.conversation?.state?.runState;
      if (runState && runState !== 'RUN_STATE_RUNNING') {
        // Check if parent spawned any child subagents that are still running
        const childIds = await this._extractSubagentIds(convId);
        let childRunning = false;
        for (const childId of childIds) {
          if (idleSubagents.has(childId)) continue;
          try {
            const childStatus = await this._call('GetConversation', { conversationId: childId });
            const childState = childStatus?.state?.runState || childStatus?.conversation?.state?.runState;
            if (childState === 'RUN_STATE_RUNNING') {
              childRunning = true;
            } else {
              idleSubagents.add(childId);
            }
          } catch {
            // Child might not be readable or already gone; don't wedge polling forever
            idleSubagents.add(childId);
          }
        }
        if (!childRunning) {
          break;
        }
      }
    }

    let replyMarkdown = '';
    try {
      const msgs = await this._readTranscriptMessages(convId);
      const assistants = msgs.filter((m) => m.role === 'assistant');
      replyMarkdown = assistants.length ? assistants[assistants.length - 1].text : '';
    } catch (err) {
      this.logger(`Failed to read transcript for ${convId}: ${err.message}`);
    }

    return {
      target: 'antigravity',
      threadId: regEntry.id,
      nativeId: convId,
      replyMarkdown,
    };
  }

  async listThreads({ limit = 20 } = {}) {
    const res = await this._call('ListConversations', {
      pageSize: Math.min(100, Math.max(1, limit)),
      includeArchived: false,
    });
    const list = res?.conversations || [];
    return list.slice(0, limit).map((c) => ({
      target: 'antigravity',
      threadId: c.id,
      title: c.annotations?.title || c.state?.summary || c.id,
      runState: c.state?.runState || null,
      updatedAt: c.state?.updateTime || c.metadata?.createTime || null,
      projectId: c.metadata?.projectId || null,
    }));
  }

  async readThread({ threadId, lastN = 10 }) {
    const reg = this.registry.findByAnyId('antigravity', threadId);
    const nativeId = reg?.nativeIds?.length ? reg.nativeIds[reg.nativeIds.length - 1] : threadId;
    const msgs = await this._readTranscriptMessages(nativeId);
    const slice = msgs.slice(-Math.max(1, lastN));
    const lines = [`# Antigravity Thread: ${reg?.title || nativeId}\n`];
    for (const m of slice) {
      lines.push(`### ${m.role.toUpperCase()}\n${m.text}\n`);
    }
    return {
      target: 'antigravity',
      threadId: reg?.id || nativeId,
      nativeId,
      markdown: lines.join('\n').trim(),
    };
  }

  async renameThread({ threadId, title }) {
    const reg = this.registry.findByAnyId('antigravity', threadId);
    const nativeId = reg?.nativeIds?.length ? reg.nativeIds[reg.nativeIds.length - 1] : threadId;
    await this._call('UpdateConversation', {
      conversationId: nativeId,
      annotations: { title },
    });
    this.registry.renameThread('antigravity', nativeId, title);
    return { target: 'antigravity', threadId: reg?.id || nativeId, nativeId, title };
  }
}
