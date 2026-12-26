import { getDaemonStatus, stopDaemon } from '../../gemini/browser.mjs';
import { listThreads, readThread, sendMessage } from '../../gemini/driver.mjs';
import { getBrowserEngine } from '../../gemini/paths.mjs';

export class GeminiAdapter {
  constructor({ registry, logger }) {
    this.registry = registry;
    this.logger = logger;
    this.queue = Promise.resolve();
    this.activeJobs = 0;
  }

  async getStatus({ engine = null } = {}) {
    try {
      const resolvedEngine = getBrowserEngine(engine);
      const daemon = await getDaemonStatus({ engine: resolvedEngine });
      return {
        available: Boolean(daemon?.running),
        daemonRunning: Boolean(daemon?.running),
        engine: daemon?.engine || resolvedEngine,
        port: daemon?.port || null,
        activeJobs: this.activeJobs,
      };
    } catch (err) {
      return {
        available: false,
        daemonRunning: false,
        engine: getBrowserEngine(engine),
        error: err.message,
        activeJobs: this.activeJobs,
      };
    }
  }

  async stopBrowserDaemon({ engine = null } = {}) {
    return stopDaemon({ engine: engine || getBrowserEngine() });
  }

  _enqueue(fn, signal = null) {
    const run = this.queue.then(async () => {
      if (signal?.aborted) {
        const err = new Error('Gemini job cancelled before starting.');
        err.code = 'CANCELLED';
        throw err;
      }
      this.activeJobs++;
      try {
        return await fn();
      } finally {
        this.activeJobs--;
      }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  async runTurn({
    prompt,
    threadId = null,
    model = null,
    thinkingLevel = null,
    deepResearch = false,
    attachments = [],
    mediaDir = null,
    name = null,
    timeoutMs = null,
    signal = null,
    onProgress = null,
  }) {
    return this._enqueue(async () => {
      const effectiveTimeout = timeoutMs || (deepResearch ? 25 * 60 * 1000 : 10 * 60 * 1000);
      const res = await sendMessage({
        prompt,
        thread: threadId || null,
        name: name || null,
        model: model || null,
        thinkingLevel: thinkingLevel || null,
        attach: Array.isArray(attachments) ? attachments : [],
        mediaDir: mediaDir || null,
        deepResearch: Boolean(deepResearch),
        timeoutMs: effectiveTimeout,
        headless: true,
        signal,
        onProgress,
      });

      const nativeId = res.threadId || res.url || threadId;
      if (nativeId && !threadId) {
        this.registry.createThread({
          target: 'gemini',
          nativeId,
          title: name || prompt.slice(0, 60).replace(/\s+/g, ' ').trim(),
          metadata: { url: res.url || null, model: res.model || model || null },
        });
      }

      return {
        target: 'gemini',
        threadId: res.threadId || threadId,
        nativeId: nativeId || null,
        url: res.url || null,
        model: res.model || model || null,
        thinkingLevel: res.thinkingLevel || thinkingLevel || null,
        replyMarkdown: res.replyMarkdown || res.reply || '',
        ...(Array.isArray(res.mediaFiles) ? { mediaFiles: res.mediaFiles } : {}),
      };
    }, signal);
  }

  async listThreads({ limit = 20, remote = false } = {}) {
    const res = await listThreads({ remote, limit, headless: true });
    const rows = Array.isArray(res) ? res : res?.local || res?.remote || res?.threads || [];
    return rows.slice(0, limit).map((t) => ({
      target: 'gemini',
      threadId: t.id || t.threadId,
      title: t.name || t.title || t.id,
      url: t.url || null,
      updatedAt: t.updatedAt || null,
    }));
  }

  async readThread({ threadId, lastN = 10 }) {
    const res = await readThread({ thread: threadId, limit: lastN, headless: true });
    let markdown = res.markdown || res.replyMarkdown || '';
    if (!markdown && Array.isArray(res.messages)) {
      const title = res.title || res.name || threadId;
      const lines = [`# Gemini Thread: ${title}\n`];
      if (res.url) lines.push(`URL: ${res.url}\n`);
      for (const m of res.messages) {
        const role = (m.role || 'unknown').toUpperCase();
        const body = m.content || m.text || '';
        lines.push(`### ${role}\n${body}\n`);
        if (m.thoughts) lines.push(`<details><summary>Thoughts</summary>\n\n${m.thoughts}\n\n</details>\n`);
      }
      markdown = lines.join('\n').trim();
    }
    return {
      target: 'gemini',
      threadId: res.threadId || threadId,
      title: res.title || res.name || threadId,
      url: res.url || null,
      totalMessages: res.totalMessages ?? null,
      markdown: markdown || JSON.stringify(res, null, 2),
    };
  }

  async renameThread({ threadId, title }) {
    this.registry.renameThread('gemini', threadId, title);
    return { target: 'gemini', threadId, title };
  }
}
