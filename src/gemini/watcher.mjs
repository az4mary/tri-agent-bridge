import { connectGeminiBrowser } from './browser.mjs';
import {
  assertNoBotChallengeCooldown,
  detectTransientGeminiError,
  recordBotChallengeCooldown,
  waitForExistingThreadHydration,
} from './driver.mjs';
import { getBrowserEngine } from './paths.mjs';
import { tryBrowserLock } from './store.mjs';
import { appendAuditEvent } from '../hub/audit.mjs';
import {
  computeContentHash,
  formatAntigravityWakeMessage,
  MAX_BRIDGE_HOPS_CAP,
  parseBridgeEnvelope,
} from '../hub/bridge-protocol.mjs';
import { resolveInboundRoute } from '../hub/security.mjs';
import { BridgeWalStore, InboundLeaseStore } from '../hub/wal.mjs';
import { WatermarkStore } from '../hub/watermarks.mjs';

const DEFAULT_POLL_MS = 5000;
const DEFAULT_QUIESCENCE_MS = 1500;
const WATCH_BINDING_NAME = '__triBridgeWatchNotify';

const SKIP_TAGS = new Set([
  'PRE',
  'CODE',
  'MODEL-THOUGHTS',
  'MESSAGE-ACTIONS',
  'BUTTON',
  'MAT-ICON',
  'STYLE',
  'SCRIPT',
  'NOSCRIPT',
  'SVG',
]);

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'UL',
  'OL',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'SECTION',
  'ARTICLE',
  'HEADER',
  'FOOTER',
  'TR',
  'HR',
]);

/**
 * Walk a live DOM subtree (or synthetic DOM node tree in unit tests) WITHOUT cloning or
 * calling detached `.innerText` (which Chromium degrades to `textContent`, collapsing line breaks).
 * Skips `pre, code, model-thoughts, message-actions` and emits explicit `\n` on `<br>` and
 * block-element boundaries with zero live DOM mutation.
 */
export function extractLiveSubtreeText(rootNode) {
  if (!rootNode) return '';
  const parts = [];

  function shouldSkipElement(el) {
    const tag = String(el.tagName || el.nodeName || '').toUpperCase();
    if (SKIP_TAGS.has(tag)) return true;
    const ariaHidden = typeof el.getAttribute === 'function' ? el.getAttribute('aria-hidden') : el.ariaHidden;
    if (String(ariaHidden || '').toLowerCase() === 'true') return true;
    const cls = String(el.className || '').toLowerCase();
    if (cls.includes('code-block') || cls.includes('model-thoughts') || cls.includes('message-actions')) {
      return true;
    }
    return false;
  }

  function pushNewline() {
    if (parts.length === 0) return;
    const prev = parts[parts.length - 1];
    if (!prev.endsWith('\n')) {
      parts.push('\n');
    }
  }

  function walk(node) {
    if (!node) return;
    const nodeType = node.nodeType;
    // TEXT_NODE
    if (nodeType === 3) {
      const val = String(node.nodeValue ?? node.textContent ?? '');
      if (val) parts.push(val);
      return;
    }
    // ELEMENT_NODE (1) or DOCUMENT_FRAGMENT (11)
    if (nodeType !== 1 && nodeType !== 11) return;
    if (nodeType === 1 && shouldSkipElement(node)) return;

    const tag = nodeType === 1 ? String(node.tagName || node.nodeName || '').toUpperCase() : '';
    if (tag === 'BR') {
      parts.push('\n');
      return;
    }

    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) pushNewline();

    const children = node.childNodes || [];
    for (let i = 0; i < children.length; i++) {
      walk(children[i]);
    }

    if (isBlock) pushNewline();
  }

  walk(rootNode);

  return parts
    .join('')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Browser-side script evaluated inside `page.evaluate(...)`.
 * Strictly inspects LIVE `model-response` nodes (never `user-query`), skips `pre, code,
 * model-thoughts, message-actions`, emits explicit `\n` on `<br>` and block boundaries,
 * and captures Chrome 159 reload-deterministic anchors (`message-content-id-r_<16hex>`
 * with `div.conversation-container[id]` fallback).
 */
export function collectModelResponsesInPage() {
  const SKIP_TAGS_SET = new Set([
    'PRE',
    'CODE',
    'MODEL-THOUGHTS',
    'MESSAGE-ACTIONS',
    'BUTTON',
    'MAT-ICON',
    'STYLE',
    'SCRIPT',
    'NOSCRIPT',
    'SVG',
  ]);
  const BLOCK_TAGS_SET = new Set([
    'P',
    'DIV',
    'LI',
    'UL',
    'OL',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'BLOCKQUOTE',
    'SECTION',
    'ARTICLE',
    'HEADER',
    'FOOTER',
    'TR',
    'HR',
  ]);

  function walkLiveSubtree(root) {
    if (!root) return '';
    const parts = [];
    const pushNewline = () => {
      if (parts.length === 0) return;
      if (!parts[parts.length - 1].endsWith('\n')) parts.push('\n');
    };
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        if (node.nodeValue) parts.push(node.nodeValue);
        return;
      }
      if (node.nodeType !== 1) return;
      const tag = (node.tagName || '').toUpperCase();
      if (SKIP_TAGS_SET.has(tag)) return;
      if ((node.getAttribute('aria-hidden') || '').toLowerCase() === 'true') return;
      const cls = String(node.className || '').toLowerCase();
      if (cls.includes('code-block') || cls.includes('model-thoughts') || cls.includes('message-actions')) {
        return;
      }
      if (tag === 'BR') {
        parts.push('\n');
        return;
      }
      const isBlock = BLOCK_TAGS_SET.has(tag);
      if (isBlock) pushNewline();
      const children = node.childNodes;
      for (let i = 0; i < children.length; i++) {
        walk(children[i]);
      }
      if (isBlock) pushNewline();
    };
    walk(root);
    return parts
      .join('')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  const stopBtn = document.querySelector(
    'button[aria-label*="Stop" i], button[aria-label*="Cancel response" i], button.stop-button'
  );
  const isVisible = (el) => {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const generating = isVisible(stopBtn);

  const responses = Array.from(document.querySelectorAll('model-response'));
  const anchors = [];
  for (let i = 0; i < responses.length; i++) {
    const resp = responses[i];
    const msgContentEl = resp.querySelector('[id^="message-content-id-r_"]');
    const containerEl = resp.closest('div.conversation-container[id]');
    const anchorId = msgContentEl?.id
      ? msgContentEl.id
      : containerEl?.id
        ? `container:${containerEl.id}`
        : `turn-idx-${i}`;

    const panel =
      resp.querySelector('.markdown-main-panel') ||
      resp.querySelector('message-content') ||
      resp;
    const text = walkLiveSubtree(panel);
    anchors.push({
      anchorId,
      containerId: containerEl?.id || null,
      index: i,
      text,
    });
  }

  return {
    url: location.href,
    generating,
    modelResponseCount: responses.length,
    anchors,
  };
}

/**
 * Pure snapshot processing pipeline shared by live watcher ticks and Stage 2 unit tests.
 * Handles SEED_ONLY, transient error suppression, [[TRI_BRIDGE_V1]] parsing, route validation,
 * correlationId dedup, watermark persistence, WAL enqueue, pending_wake lease creation, and audit logging.
 */
export function processThreadSnapshot({
  threadId,
  anchors = [],
  config,
  watermarks,
  wal,
  leaseStore,
  auditPath = null,
  onInboundQueued = null,
}) {
  const normalized = (anchors || []).map((a) => ({
    ...a,
    contentHash: a.contentHash || computeContentHash(a.text || ''),
  }));

  const diff = watermarks.findNewAnchors(threadId, normalized);
  if (diff.seededOnly) {
    appendAuditEvent(
      {
        type: 'watcher_thread_seeded',
        threadId,
        seededCount: diff.seeded.seededCount,
        totalAnchors: diff.seeded.totalAnchors,
        decision: 'seed_only',
      },
      { auditPath }
    );
    return {
      threadId,
      seededOnly: true,
      seededCount: diff.seeded.seededCount,
      dispatched: [],
      ignored: [],
    };
  }

  const dispatched = [];
  const ignored = [];
  const maxHopsCap = Math.min(Number(config?.maxBridgeHops) || MAX_BRIDGE_HOPS_CAP, MAX_BRIDGE_HOPS_CAP);

  for (const candidate of diff.candidates) {
    const text = String(candidate.text || '').trim();
    if (!text) continue;

    // 1. Reuse detectTransientGeminiError so transient Gemini server errors are never routed
    const transientErr = detectTransientGeminiError(text);
    if (transientErr) {
      watermarks.markAnchor(threadId, {
        anchorId: candidate.anchorId,
        contentHash: candidate.contentHash,
        status: 'ignored_transient_error',
      });
      appendAuditEvent(
        {
          type: 'watcher_ignored_transient_error',
          threadId,
          anchorId: candidate.anchorId,
          decision: 'ignored',
          reason: transientErr,
        },
        { auditPath }
      );
      ignored.push({ anchorId: candidate.anchorId, reason: 'transient_error', detail: transientErr });
      continue;
    }

    // 2. Parse [[TRI_BRIDGE_V1]] envelope (fenced code / inline backticks stripped)
    const parsed = parseBridgeEnvelope(text, { maxHopsCap });
    if (!parsed.found) {
      watermarks.markAnchor(threadId, {
        anchorId: candidate.anchorId,
        contentHash: candidate.contentHash,
        status: 'ignored_no_envelope',
      });
      ignored.push({ anchorId: candidate.anchorId, reason: 'no_envelope' });
      continue;
    }

    if (!parsed.valid) {
      watermarks.markAnchor(threadId, {
        anchorId: candidate.anchorId,
        contentHash: candidate.contentHash,
        status: 'ignored_invalid',
        correlationId: parsed.envelope?.correlationId || null,
      });
      appendAuditEvent(
        {
          type: 'watcher_envelope_rejected',
          threadId,
          anchorId: candidate.anchorId,
          correlationId: parsed.envelope?.correlationId || null,
          decision: 'rejected',
          code: parsed.code,
          reason: parsed.error,
        },
        { auditPath }
      );
      ignored.push({ anchorId: candidate.anchorId, reason: parsed.code, detail: parsed.error });
      continue;
    }

    const env = parsed.envelope;

    // 3. Persistent cross-restart correlationId idempotency / loop breaker
    if (watermarks.hasSeenCorrelationId(env.correlationId)) {
      watermarks.markAnchor(threadId, {
        anchorId: candidate.anchorId,
        contentHash: candidate.contentHash,
        status: 'ignored_duplicate_correlation',
        correlationId: env.correlationId,
        hopCount: env.hopCount,
      });
      appendAuditEvent(
        {
          type: 'watcher_duplicate_correlation_blocked',
          threadId,
          anchorId: candidate.anchorId,
          correlationId: env.correlationId,
          hopCount: env.hopCount,
          decision: 'blocked',
          reason: 'Duplicate correlationId already seen in watermarks.json.',
        },
        { auditPath }
      );
      ignored.push({ anchorId: candidate.anchorId, reason: 'duplicate_correlation', correlationId: env.correlationId });
      continue;
    }

    // 4. Strict allowlist route check (targetConversationId must match configured route)
    const routeCheck = resolveInboundRoute(config, threadId, env.targetConversationId);
    if (!routeCheck || !routeCheck.allowed) {
      watermarks.markAnchor(threadId, {
        anchorId: candidate.anchorId,
        contentHash: candidate.contentHash,
        status: 'ignored_route_denied',
        correlationId: env.correlationId,
        hopCount: env.hopCount,
      });
      appendAuditEvent(
        {
          type: 'watcher_route_denied',
          threadId,
          anchorId: candidate.anchorId,
          correlationId: env.correlationId,
          requestedConversationId: env.targetConversationId,
          decision: 'denied',
          code: routeCheck?.code || 'THREAD_NOT_ALLOWLISTED',
          reason: routeCheck?.reason || `Thread "${threadId}" is not in config.inboundRoutes.`,
        },
        { auditPath }
      );
      ignored.push({
        anchorId: candidate.anchorId,
        reason: routeCheck?.code || 'THREAD_NOT_ALLOWLISTED',
        correlationId: env.correlationId,
      });
      continue;
    }

    const route = routeCheck.route;
    const wakeMessage = formatAntigravityWakeMessage({
      correlationId: env.correlationId,
      threadId,
      anchorId: candidate.anchorId,
      hopCount: env.hopCount,
      maxHops: env.maxHops,
      from: env.from,
      to: env.to,
      subject: env.subject,
      body: env.body,
    });

    // 5. Enqueue in persistent WAL + register pending_wake lease (NEVER arms mid-Owner-turn!)
    const walRes = wal.enqueue({
      correlationId: env.correlationId,
      threadId,
      anchorId: candidate.anchorId,
      conversationId: route.conversationId,
      projectId: route.projectId,
      hopCount: env.hopCount,
      maxHops: env.maxHops,
      from: env.from,
      to: env.to,
      subject: env.subject,
      body: env.body,
      wakeMessage,
      allowedReadRoots: route.allowedReadRoots,
    });

    if (walRes.created) {
      leaseStore.registerPendingWake({
        conversationId: route.conversationId,
        correlationId: env.correlationId,
        threadId,
        anchorId: candidate.anchorId,
        hopCount: env.hopCount,
        maxHops: env.maxHops,
        allowedReadRoots: route.allowedReadRoots,
        protectedRoots: config?.protectedRepoRoots || [],
      });
    }

    watermarks.markAnchor(threadId, {
      anchorId: candidate.anchorId,
      contentHash: candidate.contentHash,
      status: 'dispatched',
      correlationId: env.correlationId,
      hopCount: env.hopCount,
    });

    appendAuditEvent(
      {
        type: 'watcher_inbound_queued',
        walId: walRes.entry.id,
        threadId,
        anchorId: candidate.anchorId,
        correlationId: env.correlationId,
        conversationId: route.conversationId,
        projectId: route.projectId,
        hopCount: env.hopCount,
        maxHops: env.maxHops,
        unescapedFallback: parsed.unescapedFallback,
        decision: 'queued',
      },
      { auditPath }
    );

    dispatched.push(walRes.entry);
    if (typeof onInboundQueued === 'function' && walRes.created) {
      try {
        onInboundQueued(walRes.entry);
      } catch {
        // callback errors never rollback durable WAL/watermark state
      }
    }
  }

  return {
    threadId,
    seededOnly: false,
    dispatched,
    ignored,
  };
}

/**
 * Single-owner Gemini Inbound Watcher using non-blocking `tryBrowserLock`, pinned reusable tabs,
 * CDP `Runtime.addBinding` + 2-layer `MutationObserver` (1.5s quiescence), and 5s poll fallback.
 */
export class GeminiInboundWatcher {
  constructor({
    getConfig,
    watermarks = new WatermarkStore(),
    wal = new BridgeWalStore(),
    leaseStore = new InboundLeaseStore(),
    engine = null,
    pollMs = DEFAULT_POLL_MS,
    quiescenceMs = DEFAULT_QUIESCENCE_MS,
    auditPath = null,
    onInboundQueued = null,
    logger = null,
  }) {
    this.getConfig = getConfig;
    this.watermarks = watermarks;
    this.wal = wal;
    this.leaseStore = leaseStore;
    this.engine = engine;
    this.pollMs = pollMs;
    this.quiescenceMs = quiescenceMs;
    this.auditPath = auditPath;
    this.onInboundQueued = onInboundQueued;
    this.logger = logger;

    this.running = false;
    this.timer = null;
    this.scanning = false;
    this.browser = null;
    this.context = null;
    this.pinnedTabs = new Map(); // threadId -> { page, cdp, bound: boolean }
    this.stats = {
      startedAt: null,
      lastPollAt: null,
      polls: 0,
      lockYields: 0,
      mutationsTriggered: 0,
      queuedCount: 0,
      lastError: null,
    };
  }

  getStatus() {
    const config = this.getConfig();
    const routes = (config?.inboundRoutes || []).filter((r) => r && r.enabled !== false);
    return {
      running: this.running,
      engine: getBrowserEngine(this.engine || config?.geminiBrowser),
      watchedThreads: routes.map((r) => r.threadId),
      pinnedTabCount: this.pinnedTabs.size,
      pollMs: this.pollMs,
      quiescenceMs: this.quiescenceMs,
      stats: { ...this.stats },
    };
  }

  async start() {
    if (this.running) return this.getStatus();
    this.running = true;
    this.stats.startedAt = new Date().toISOString();
    this.stats.lastError = null;
    appendAuditEvent(
      {
        type: 'watcher_started',
        engine: getBrowserEngine(this.engine || this.getConfig()?.geminiBrowser),
        decision: 'started',
      },
      { auditPath: this.auditPath }
    );
    await this.pollOnce().catch((err) => {
      this.stats.lastError = err?.message || String(err);
    });
    if (this.running) {
      this.timer = setInterval(() => {
        this.pollOnce().catch((err) => {
          this.stats.lastError = err?.message || String(err);
        });
      }, this.pollMs);
    }
    return this.getStatus();
  }

  async stop() {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    for (const entry of this.pinnedTabs.values()) {
      try {
        await entry.cdp?.detach?.();
      } catch {
        // ignore
      }
      try {
        if (entry.page && !entry.page.isClosed()) {
          await entry.page.close({ runBeforeUnload: false });
        }
      } catch {
        // ignore
      }
    }
    this.pinnedTabs.clear();
    if (this.browser) {
      try {
        await this.browser.close();
      } catch {
        // ignore
      }
      this.browser = null;
      this.context = null;
    }
    appendAuditEvent(
      {
        type: 'watcher_stopped',
        decision: 'stopped',
      },
      { auditPath: this.auditPath }
    );
    return this.getStatus();
  }

  async _ensurePinnedTab(threadId) {
    const existing = this.pinnedTabs.get(threadId);
    if (existing && existing.page && !existing.page.isClosed()) {
      const currentUrl = existing.page.url() || '';
      if (currentUrl.includes(threadId)) {
        return existing;
      }
    }

    const page = await this.context.newPage();
    const cdp = await this.context.newCDPSession(page);
    await cdp.send('Runtime.enable').catch(() => {});
    await cdp.send('Runtime.addBinding', { name: WATCH_BINDING_NAME }).catch(() => {});
    cdp.on('Runtime.bindingCalled', (evt) => {
      if (evt?.name !== WATCH_BINDING_NAME) return;
      this.stats.mutationsTriggered++;
      if (this.running && !this.scanning) {
        this.pollOnce().catch(() => {});
      }
    });

    const targetUrl = `https://gemini.google.com/app/${threadId}`;
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await waitForExistingThreadHydration(page, 20000).catch(() => {});

    // Install 2-layer MutationObserver with quiescence debounce (ST5 verified)
    await page.evaluate(
      ({ tid, quiescenceMs, bindingName }) => {
        if (window.__triBridgeObserverInstalled) return;
        window.__triBridgeObserverInstalled = true;
        let debounceTimer = null;
        let innerObserver = null;
        let observedTarget = null;

        const isGeneratingNow = () => {
          const stop = document.querySelector(
            'button[aria-label*="Stop" i], button[aria-label*="Cancel response" i], button.stop-button'
          );
          if (!stop) return false;
          const r = stop.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };

        const scheduleNotify = () => {
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            if (isGeneratingNow()) {
              scheduleNotify();
              return;
            }
            const fn = window[bindingName];
            if (typeof fn === 'function') {
              fn(JSON.stringify({ threadId: tid, reason: 'mutation_quiescent', ts: Date.now() }));
            }
          }, quiescenceMs);
        };

        const attachInner = () => {
          const container =
            document.querySelector('infinite-scroller.chat-history') ||
            document.querySelector('chat-window') ||
            document.querySelector('main');
          if (!container || container === observedTarget) return;
          if (innerObserver) innerObserver.disconnect();
          observedTarget = container;
          innerObserver = new MutationObserver(() => scheduleNotify());
          innerObserver.observe(container, { childList: true, subtree: true, characterData: true });
        };

        attachInner();
        const outerObserver = new MutationObserver(() => attachInner());
        outerObserver.observe(document.body, { childList: true, subtree: true });
      },
      { tid: threadId, quiescenceMs: this.quiescenceMs, bindingName: WATCH_BINDING_NAME }
    );

    const entry = { page, cdp, bound: true };
    this.pinnedTabs.set(threadId, entry);
    return entry;
  }

  async pollOnce() {
    if (!this.running || this.scanning) return { skipped: true, reason: 'not_running_or_busy' };
    const config = this.getConfig();
    const routes = (config?.inboundRoutes || []).filter((r) => r && r.enabled !== false && r.threadId);
    if (routes.length === 0) {
      this.stats.lastPollAt = new Date().toISOString();
      return { skipped: true, reason: 'no_inbound_routes' };
    }

    const resolvedEngine = getBrowserEngine(this.engine || config?.geminiBrowser);
    assertNoBotChallengeCooldown({ engine: resolvedEngine });

    this.scanning = true;
    try {
      const lockRes = await tryBrowserLock(
        async () => {
          if (!this.browser || !this.browser.isConnected()) {
            const conn = await connectGeminiBrowser({
              headless: true,
              engine: resolvedEngine,
              disableQuic: config?.geminiDisableQuic !== false,
            });
            this.browser = conn.browser;
            this.context = conn.context;
            this.pinnedTabs.clear();
          }

          const results = [];
          for (const route of routes) {
            if (!this.running) break;
            const tab = await this._ensurePinnedTab(route.threadId);
            const curUrl = tab.page.url() || '';
            if (/\/sorry\/index/i.test(curUrl)) {
              recordBotChallengeCooldown({ engine: resolvedEngine, url: curUrl });
              appendAuditEvent(
                {
                  type: 'watcher_bot_challenge_fail_fast',
                  threadId: route.threadId,
                  url: curUrl,
                  decision: 'paused',
                },
                { auditPath: this.auditPath }
              );
              await this.stop();
              throw Object.assign(new Error(`GEMINI_BOT_CHALLENGE encountered on ${curUrl}`), {
                code: 'GEMINI_BOT_CHALLENGE',
              });
            }

            const snap = await tab.page.evaluate(collectModelResponsesInPage);
            if (snap.generating) {
              results.push({ threadId: route.threadId, skipped: true, reason: 'generating' });
              continue;
            }
            const res = processThreadSnapshot({
              threadId: route.threadId,
              anchors: snap.anchors,
              config,
              watermarks: this.watermarks,
              wal: this.wal,
              leaseStore: this.leaseStore,
              auditPath: this.auditPath,
              onInboundQueued: this.onInboundQueued,
            });
            this.stats.queuedCount += res.dispatched.length;
            results.push(res);
          }
          return results;
        },
        { engine: resolvedEngine }
      );

      this.stats.lastPollAt = new Date().toISOString();
      this.stats.polls++;

      if (!lockRes.acquired) {
        this.stats.lockYields++;
        return { skipped: true, reason: 'browser_lock_busy', heldByPid: lockRes.heldByPid };
      }
      return { skipped: false, results: lockRes.result };
    } finally {
      this.scanning = false;
    }
  }
}
