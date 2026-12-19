import { getDaemonStatus } from '../../gemini/browser.mjs';
import { listThreads, readThread, sendMessage } from '../../gemini/driver.mjs';

export class GeminiAdapter {
  constructor({ registry, logger }) {
    this.registry = registry;
    this.logger = logger;
    this.queue = Promise.resolve();
    this.activeJobs = 0;
  }

  async getStatus() {
    try {
      const daemon = await getDaemonStatus();
      return {
        available: true,
        daemonRunning: Boolean(daemon?.running),
        port: daemon?.port || null,
        activeJobs: this.activeJobs,
      };
    } catch (err) {
      return {
        available: false,
        daemonRunning: false,
        error: err.message,
        activeJobs: this.activeJobs,
      };
    }
  }

  _enqueue(fn) {
    const run = this.queue.then(async () => {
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
    name = null,
    timeoutMs = null,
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
        deepResearch: Boolean(deepResearch),
        timeoutMs: effectiveTimeout,
        headless: true,
      });

      const nativeId = res.threadId || res.url || threadId;
      if (nativeId) {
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
        url: res.url || null,
        model: res.model || model || null,
        thinkingLevel: res.thinkingLevel || thinkingLevel || null,
        replyMarkdown: res.replyMarkdown || res.reply || '',
      };
    });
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
    return {
      target: 'gemini',
      threadId: res.threadId || threadId,
      title: res.title || res.name || threadId,
      url: res.url || null,
      markdown: res.markdown || res.replyMarkdown || JSON.stringify(res, null, 2),
    };
  }

  async renameThread({ threadId, title }) {
    this.registry.renameThread('gemini', threadId, title);
    return { target: 'gemini', threadId, title };
  }
}
