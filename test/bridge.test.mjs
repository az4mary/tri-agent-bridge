import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');

// Isolate lock/daemon state and CDP probe port before importing store/paths/browser
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tri-agent-test-'));
process.env.TRI_AGENT_DATA_DIR = tmpDataDir;
process.env.GEMINI_CDP_PORT = '19333';

test.after(() => {
  fs.rmSync(tmpDataDir, { recursive: true, force: true });
});

const store = await import(pathToFileURL(path.join(REPO, 'src/gemini/store.mjs')).href);
const paths = await import(pathToFileURL(path.join(REPO, 'src/gemini/paths.mjs')).href);
const browserMod = await import(pathToFileURL(path.join(REPO, 'src/gemini/browser.mjs')).href);
const driver = await import(pathToFileURL(path.join(REPO, 'src/gemini/driver.mjs')).href);
const { EnvelopeBroker } = await import(pathToFileURL(path.join(REPO, 'src/hub/broker.mjs')).href);
const { GeminiAdapter } = await import(pathToFileURL(path.join(REPO, 'src/hub/adapters/gemini.mjs')).href);
const { quoteWindowsArg, buildWindowsCommandLine } = await import(
  pathToFileURL(path.join(REPO, 'src/shared/detached-spawn.mjs')).href
);
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');

test('store.withBrowserLock acquires with ownerId and releases', async () => {
  const lockPath = paths.getLockFilePath();
  let seen = null;
  const ret = await store.withBrowserLock(async () => {
    seen = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    return 42;
  });
  assert.equal(ret, 42);
  assert.equal(seen.pid, process.pid);
  assert.equal(typeof seen.ownerId, 'string');
  assert.ok(seen.ownerId.startsWith(`${process.pid}-`));
  assert.ok(seen.acquiredAt);
  assert.equal(fs.existsSync(lockPath), false, 'lockfile should be removed after release');
});

test('store.withBrowserLock does NOT steal fresh unreadable lock (<5s)', async () => {
  const lockPath = paths.getLockFilePath();
  fs.writeFileSync(lockPath, '{not-json', 'utf8');
  await assert.rejects(
    () => store.withBrowserLock(async () => 'should-not-run', { timeoutMs: 400 }),
    /Timed out waiting for Gemini browser lock/
  );
  assert.equal(fs.existsSync(lockPath), true, 'fresh corrupt lockfile should not be unlinked');
  fs.unlinkSync(lockPath);
});

test('store.withBrowserLock recovers stale unreadable lock (>5s)', async () => {
  const lockPath = paths.getLockFilePath();
  fs.writeFileSync(lockPath, '', 'utf8');
  const oldTime = new Date(Date.now() - 6000);
  fs.utimesSync(lockPath, oldTime, oldTime);
  const val = await store.withBrowserLock(async () => 'recovered', { timeoutMs: 1000 });
  assert.equal(val, 'recovered');
  assert.equal(fs.existsSync(lockPath), false);
});

test('store.withBrowserLock recovers lock with dead PID', async () => {
  const lockPath = paths.getLockFilePath();
  fs.writeFileSync(
    lockPath,
    JSON.stringify({ pid: 99999999, ownerId: 'dead-owner', acquiredAt: new Date().toISOString() }),
    'utf8'
  );
  const val = await store.withBrowserLock(async () => 'dead-pid-recovered', { timeoutMs: 1000 });
  assert.equal(val, 'dead-pid-recovered');
  assert.equal(fs.existsSync(lockPath), false);
});

test('store.withBrowserLock does not unlink lock owned by another ownerId', async () => {
  const lockPath = paths.getLockFilePath();
  await store.withBrowserLock(async () => {
    fs.writeFileSync(
      lockPath,
      JSON.stringify({ pid: process.pid, ownerId: 'other-owner', acquiredAt: new Date().toISOString() }),
      'utf8'
    );
  });
  assert.equal(fs.existsSync(lockPath), true, 'other owner lock must remain');
  const info = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  assert.equal(info.ownerId, 'other-owner');
  fs.unlinkSync(lockPath);
});

test('store.withBrowserLock serializes concurrent callers', async () => {
  const order = [];
  await Promise.all([
    store.withBrowserLock(async () => {
      order.push('a-start');
      await new Promise((r) => setTimeout(r, 150));
      order.push('a-end');
    }),
    store.withBrowserLock(async () => {
      order.push('b-start');
      await new Promise((r) => setTimeout(r, 50));
      order.push('b-end');
    }),
  ]);
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-end']);
});

test('broker._dispatchAdapter forwards thinkingLevel as effort for codex', async () => {
  const seen = [];
  const mockCodex = {
    async runTurn(args) {
      seen.push(args);
      return { threadId: 'c1', replyMarkdown: 'ok' };
    },
  };
  const broker = new EnvelopeBroker({
    adapters: { codex: mockCodex, gemini: { async runTurn() { return {}; } } },
    config: { readOnlyPrefix: true },
  });
  const session = { allowWrite: false };
  await broker._dispatchAdapter('codex', { prompt: 'hi', thinkingLevel: 'xhigh' }, session);
  await broker._dispatchAdapter('codex', { prompt: 'hi2', effort: 'low', thinkingLevel: 'xhigh' }, session);
  assert.equal(seen[0].effort, 'xhigh');
  assert.equal(seen[1].effort, 'low');
});

test('broker.startSession forwards defaultPeerCwd to auth check and peer turn', async () => {
  const peerCalls = [];
  const authCalls = [];
  const mockGemini = {
    async runTurn(args) {
      if (!args.threadId) {
        return {
          threadId: 'g1',
          nativeId: 'g1',
          replyMarkdown: '<<TRI_AGENT_CALL target="codex">>\nping\n<<END_TRI_AGENT_CALL>>',
        };
      }
      return {
        threadId: 'g1',
        nativeId: 'g1',
        replyMarkdown: '<<TRI_AGENT_DONE>>\nagreed\n<<END_TRI_AGENT_DONE>>',
      };
    },
  };
  const mockCodex = {
    async runTurn(args) {
      peerCalls.push(args);
      return { threadId: 'c-peer', nativeId: 'c-peer', replyMarkdown: 'pong' };
    },
  };
  const broker = new EnvelopeBroker({
    adapters: { gemini: mockGemini, codex: mockCodex },
    config: { allowWriteProjects: ['E:\\safe\\proj'] },
  });
  const origAssert = broker._assertAllowWriteAuthorized.bind(broker);
  broker._assertAllowWriteAuthorized = (flag, ctx) => {
    authCalls.push({ flag, ctx });
    return origAssert(flag, ctx);
  };
  const created = broker.startSession({
    initiator: 'gemini',
    initialPrompt: 'test broker',
    defaultPeerTarget: 'codex',
    defaultPeerCwd: 'E:\\safe\\proj',
    maxTurns: 4,
    allowWrite: false,
  });
  const done = await broker.waitForSession(created.id, 5000);
  assert.equal(done.status, 'completed', `expected completed, got ${done.status}: ${done.error}`);
  assert.equal(authCalls[0].ctx.cwd, 'E:\\safe\\proj');
  assert.equal(peerCalls.length, 1);
  assert.equal(peerCalls[0].cwd, 'E:\\safe\\proj');
});

test('GeminiAdapter.getStatus reflects actual daemon running state', async () => {
  const adapter = new GeminiAdapter({
    registry: { createThread() {} },
    logger: { info() {}, warn() {}, error() {} },
  });
  const st = await adapter.getStatus();
  assert.equal(st.daemonRunning, false);
  assert.equal(st.available, false);
});

test('driver.detectTransientGeminiError flags canned errors without false positives', () => {
  assert.ok(driver.detectTransientGeminiError('I encountered an error doing what you asked. Could you try again?'));
  assert.ok(driver.detectTransientGeminiError('Something went wrong. Please try again later.'));
  assert.ok(driver.detectTransientGeminiError('An error occurred while generating a response.'));
  assert.ok(driver.detectTransientGeminiError("I'm having trouble responding right now. Please try again."));
  assert.ok(driver.detectTransientGeminiError("I'm having a hard time fulfilling your request."));
  assert.ok(driver.detectTransientGeminiError("Sorry, I'm having a hard time fulfilling your request right now. Please try again later."));
  assert.ok(
    driver.detectTransientGeminiError(
      "I'm sorry, I'm experiencing unusually high traffic right now and am at full capacity. Please try again later."
    )
  );
  assert.ok(driver.detectTransientGeminiError('Gemini is currently at full capacity. Please try again later.'));
  assert.equal(driver.detectTransientGeminiError(''), null);
  assert.equal(
    driver.detectTransientGeminiError(
      'Experiment D observed "I\'m having a hard time fulfilling your request" in headed Brave during Deep Research.'
    ),
    null
  );
  assert.equal(
    driver.detectTransientGeminiError(
      'Confirmed PATCH-OK. Earlier you mentioned "I encountered an error doing what you asked." — that is now caught.'
    ),
    null
  );
  assert.equal(
    driver.detectTransientGeminiError(
      'Audit note: previously Gemini returned "I\'m sorry, I\'m experiencing unusually high traffic right now and am at full capacity. Please try again later." during Attempt 1.'
    ),
    null
  );
});

test('detached-spawn quotes Windows arguments safely', () => {
  assert.equal(quoteWindowsArg('simple'), 'simple');
  assert.equal(quoteWindowsArg('C:\\Program Files\\Brave\\brave.exe'), '"C:\\Program Files\\Brave\\brave.exe"');
  assert.equal(quoteWindowsArg('--user-agent=Mozilla/5.0 (Windows NT 10.0)'), '"--user-agent=Mozilla/5.0 (Windows NT 10.0)"');
  assert.equal(
    buildWindowsCommandLine('C:\\Program Files\\node.exe', ['E:\\my app\\hub.mjs']),
    '"C:\\Program Files\\node.exe" "E:\\my app\\hub.mjs"'
  );
});

test('driver.waitForIdleComposer & enterPromptAndSend fail fast with GEMINI_BUSY when Stop button is active', async () => {
  let stopVisible = true;
  let typed = false;
  const mockPage = {
    locator(sel) {
      const isStop = /stop/i.test(sel);
      return {
        first() {
          return {
            async count() {
              return isStop && stopVisible ? 1 : 0;
            },
            async isVisible() {
              return isStop && stopVisible;
            },
          };
        },
      };
    },
    keyboard: {
      async press() {
        typed = true;
      },
      async insertText() {
        typed = true;
      },
    },
  };
  const mockPromptBox = {
    async click() {
      typed = true;
    },
    async evaluate() {
      return 0;
    },
  };

  await assert.rejects(
    () => driver.enterPromptAndSend(mockPage, mockPromptBox, 'should not send', { idleWaitMs: 120 }),
    (err) => err?.code === 'GEMINI_BUSY' && err?.retryable === true && /Stop button still active/i.test(err.message)
  );
  assert.equal(typed, false, 'must not click or type into a locked composer');

  // If Stop button clears within waitMs, waitForIdleComposer resolves cleanly
  setTimeout(() => {
    stopVisible = false;
  }, 80);
  const res = await driver.waitForIdleComposer(mockPage, { waitMs: 600, pollMs: 30 });
  assert.equal(res.busy, false);
  assert.ok(res.waitedMs >= 40);
});

test('driver.attachFiles uses tightened preview selector and waits for spinner + new chip', async () => {
  assert.equal(driver.UPLOAD_PREVIEW_SELECTOR.includes('[class*="file-preview"]'), false);
  assert.equal(driver.UPLOAD_PREVIEW_SELECTOR.includes('.file-preview'), false);
  assert.ok(driver.UPLOAD_PREVIEW_SELECTOR.includes('uploader-file-preview'));
  assert.ok(driver.UPLOAD_PREVIEW_SELECTOR.includes('Remove file'));

  const sampleFile = path.join(REPO, 'README.md');
  let uploadedViaInput = false;
  let pollCalls = 0;

  const mockPage = {
    locator(sel) {
      const isFileInput = sel.includes('input[type="file"]');
      return {
        first() {
          return {
            async count() {
              return isFileInput ? 1 : 0;
            },
            async isVisible() {
              return false;
            },
            async setInputFiles(files) {
              uploadedViaInput = Array.isArray(files) && files.length === 1;
            },
          };
        },
      };
    },
    async evaluate(_fn, arg) {
      // First call measures baselinePreviewCount (string selector arg)
      if (typeof arg === 'string') {
        assert.equal(arg, driver.UPLOAD_PREVIEW_SELECTOR);
        return 0;
      }
      // Subsequent calls poll spinner + preview counts
      pollCalls++;
      if (pollCalls === 1) return { uploading: true, previewCount: 0 };
      return { uploading: false, previewCount: 1 };
    },
  };

  const attached = await driver.attachFiles(mockPage, [sampleFile]);
  assert.equal(uploadedViaInput, true);
  assert.deepEqual(attached, [path.resolve(sampleFile)]);
  assert.equal(pollCalls, 2, 'should wait until spinner clears and new chip count exceeds baseline');
});

test('driver.waitForStandardReply reports partialLen=0 before new response node mounts', async () => {
  const oldReply = 'X'.repeat(835);
  const newReply = 'MCP-V1-OK new reply';
  let tick = 0;
  const progressEvents = [];

  const mockPage = {
    url() {
      return 'https://gemini.google.com/app/aae1894419da0183';
    },
    locator(sel) {
      const isStop = /stop/i.test(sel);
      const isUser = sel === 'user-query';
      return {
        first() {
          return {
            async count() {
              return isStop && tick <= 2 ? 1 : 0;
            },
            async isVisible() {
              return isStop && tick <= 2;
            },
          };
        },
        async count() {
          return isUser ? 8 : 0;
        },
        last() {
          return {
            async innerText() {
              return 'new prompt';
            },
          };
        },
      };
    },
    async evaluate() {
      tick++;
      if (tick <= 2) {
        // Still thinking: modelCount === baselineCount (7), old reply len 835
        return {
          source: 'model-response',
          count: 7,
          answerHtml: `<p>${oldReply}</p>`,
          answerText: oldReply,
          thoughtsHtml: '',
          hasActionBar: true,
          isThinkingSpinner: false,
        };
      }
      return {
        source: 'model-response',
        count: 8,
        answerHtml: `<p>${newReply}</p>`,
        answerText: newReply,
        thoughtsHtml: '',
        hasActionBar: true,
        isThinkingSpinner: false,
      };
    },
  };

  const extracted = await driver.waitForStandardReply(mockPage, 7, {
    timeoutMs: 5000,
    stabilityMs: 100,
    baselineUserCount: 7,
    baselineLastAnswerText: oldReply,
    baselineLastUserText: 'old prompt',
    onProgress: (p) => progressEvents.push(p),
  });

  assert.equal(extracted.count, 8);
  assert.equal(extracted.answerText, newReply);
  const thinkingEvents = progressEvents.filter((p) => p.modelCount === 7);
  const replyEvents = progressEvents.filter((p) => p.modelCount === 8);
  assert.ok(thinkingEvents.length >= 1, 'should emit progress while waiting for new response');
  for (const ev of thinkingEvents) {
    assert.equal(ev.partialLen, 0, 'must emit partialLen=0 while modelCount <= baselineCount');
  }
  assert.ok(replyEvents.some((ev) => ev.partialLen === newReply.length), 'should emit real partialLen once mounted');
});

test('driver.waitForStandardReply does NOT reload mid-generation and fails fast if turn vanished after silent stall reload', async () => {
  const oldReply = 'prior reply';
  let reloaded = 0;
  let postReload = false;

  // Case A: generating=true stays under generatingReloadMs -> must NOT reload when silentStallReloadMs elapses
  let tickA = 0;
  const pageA = {
    url: () => 'https://gemini.google.com/app/aae1894419da0183',
    reload: async () => {
      reloaded++;
    },
    waitForSelector: async () => {},
    locator(sel) {
      const isStop = /stop/i.test(sel);
      const isUser = sel === 'user-query';
      return {
        first: () => ({
          count: async () => (isStop && tickA < 3 ? 1 : 0),
          isVisible: async () => isStop && tickA < 3,
        }),
        count: async () => (isUser ? 9 : 0),
        last: () => ({ innerText: async () => 'new prompt' }),
      };
    },
    evaluate: async () => {
      tickA++;
      if (tickA < 3) {
        return {
          source: 'model-response',
          count: 8,
          answerHtml: `<p>${oldReply}</p>`,
          answerText: oldReply,
          thoughtsHtml: '',
          hasActionBar: true,
          isThinkingSpinner: false,
        };
      }
      return {
        source: 'model-response',
        count: 9,
        answerHtml: '<p>Finished after thinking</p>',
        answerText: 'Finished after thinking',
        thoughtsHtml: '',
        hasActionBar: true,
        isThinkingSpinner: false,
      };
    },
  };

  const resA = await driver.waitForStandardReply(pageA, 8, {
    timeoutMs: 5000,
    stabilityMs: 80,
    silentStallReloadMs: 50,
    generatingReloadMs: 5000,
    baselineUserCount: 8,
    baselineLastAnswerText: oldReply,
    baselineLastUserText: 'old prompt',
  });
  assert.equal(reloaded, 0, 'must NOT reload while Stop button is actively generating');
  assert.equal(resA.answerText, 'Finished after thinking');

  // Case B: generating=false silent stall -> reloads once -> turn vanished -> fails fast with GEMINI_TURN_NOT_PERSISTED
  let reloadCountB = 0;
  const pageB = {
    url: () => 'https://gemini.google.com/app/aae1894419da0183',
    reload: async () => {
      reloadCountB++;
      postReload = true;
    },
    waitForSelector: async () => {},
    locator(sel) {
      const isUser = sel === 'user-query';
      return {
        first: () => ({ count: async () => 0, isVisible: async () => false }),
        count: async () => (isUser ? (postReload ? 8 : 9) : 0),
        last: () => ({ innerText: async () => (postReload ? 'old prompt' : 'new prompt') }),
      };
    },
    evaluate: async () => ({
      source: 'model-response',
      count: 8,
      answerHtml: `<p>${oldReply}</p>`,
      answerText: oldReply,
      thoughtsHtml: '',
      hasActionBar: true,
      isThinkingSpinner: false,
    }),
  };

  await assert.rejects(
    () =>
      driver.waitForStandardReply(pageB, 8, {
        timeoutMs: 6000,
        stabilityMs: 80,
        silentStallReloadMs: 50,
        generatingReloadMs: 5000,
        baselineUserCount: 8,
        baselineLastAnswerText: oldReply,
        baselineLastUserText: 'old prompt',
      }),
    (err) => err?.code === 'GEMINI_TURN_NOT_PERSISTED' && err?.retryable === true
  );
  assert.equal(reloadCountB, 1);
});

test('driver.captureResponseMedia downloads data/https media into mediaDir and skips no-op cases', async () => {
  assert.equal(driver.inferMediaExtension('image/jpeg', '', 'image'), '.jpg');
  assert.equal(driver.inferMediaExtension('video/mp4; codecs=avc1', '', 'video'), '.mp4');
  assert.equal(driver.inferMediaExtension('', 'https://cdn.example.com/out/render.webp', 'image'), '.webp');

  const mediaOut = path.join(tmpDataDir, 'captured-media');
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const fakeVideoBytes = Buffer.from('FAKE-MP4-BYTES-1234');

  // No-op when mediaDir is omitted
  const noop = await driver.captureResponseMedia({ async evaluate() { throw new Error('should not run'); } }, {});
  assert.deepEqual(noop, []);

  // Downloads both data: PNG and authenticated https: MP4
  const mockPage = {
    async evaluate() {
      return [
        {
          type: 'image',
          src: `data:image/png;base64,${tinyPngBase64}`,
          mimeType: 'image/png',
          width: 512,
          height: 512,
          alt: 'Generated diagram',
        },
        {
          type: 'video',
          src: 'https://lh3.googleusercontent.com/generated/clip',
          mimeType: '',
          width: 1280,
          height: 720,
          alt: 'Generated clip',
        },
      ];
    },
    request: {
      async get(url) {
        assert.equal(url, 'https://lh3.googleusercontent.com/generated/clip');
        return {
          ok: () => true,
          headers: () => ({ 'content-type': 'video/mp4' }),
          body: async () => fakeVideoBytes,
        };
      },
    },
  };

  const files = await driver.captureResponseMedia(mockPage, {
    mediaDir: mediaOut,
    threadId: 'aae1894419da0183',
    turnCount: 9,
  });

  assert.equal(files.length, 2);
  assert.equal(files[0].type, 'image');
  assert.equal(path.extname(files[0].path), '.png');
  assert.equal(files[0].sourceUrl, 'data:...');
  assert.deepEqual(fs.readFileSync(files[0].path), Buffer.from(tinyPngBase64, 'base64'));

  assert.equal(files[1].type, 'video');
  assert.equal(path.extname(files[1].path), '.mp4');
  assert.equal(files[1].mimeType, 'video/mp4');
  assert.deepEqual(fs.readFileSync(files[1].path), fakeVideoBytes);
});

test('mcp-shim.mjs exposes all tri-agent-hub tools and hardened schemas over stdio MCP', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(REPO, 'bin/mcp-shim.mjs'), '--caller=antigravity'],
    stderr: 'pipe',
  });
  const client = new Client({ name: 'bridge-dry-test', version: '0.1.0' });
  await client.connect(transport);
  try {
    const listed = await client.listTools();
    const byName = new Map(listed.tools.map((t) => [t.name, t]));
    for (const expected of [
      'hub_status',
      'agent_run',
      'job_poll',
      'job_cancel',
      'thread_list',
      'thread_read',
      'thread_rename',
      'broker_start',
      'broker_status',
      'broker_list',
      'broker_cancel',
    ]) {
      assert.ok(byName.has(expected), `MCP tool ${expected} missing`);
    }
    const agentRunProps = byName.get('agent_run').inputSchema.properties;
    assert.ok(agentRunProps.attachments, 'agent_run must accept attachments');
    assert.ok(agentRunProps.mediaDir, 'agent_run must accept mediaDir');
    assert.ok(agentRunProps.waitMs, 'agent_run must accept waitMs');
    assert.ok(agentRunProps.thinkingLevel.enum.includes('xhigh'));
    const brokerProps = byName.get('broker_start').inputSchema.properties;
    assert.ok(brokerProps.defaultPeerCwd, 'broker_start must accept defaultPeerCwd');
  } finally {
    await client.close();
  }
});

test('driver.waitForDeepResearchReport handles 10-turn DOM virtualization, late Start research click, and planText guard', async () => {
  const oldReply = 'prior virtualized reply';
  const planText = 'Research plan: 1. Check Antigravity Sidecars. 2. Check agentapi send-message.';
  const finalReport =
    '## Upgraded 2-Way Hub Deep Research Report\n' +
    'Analyzing results across Antigravity Sidecars, agentapi send-message, and CDP watcher constraints. '.repeat(6);

  let tick = 0;
  let startClicked = 0;
  let evalIndex = 0;

  const mockPage = {
    url: () => 'https://gemini.google.com/app/aae1894419da0183',
    locator(sel) {
      const isStop = /stop/i.test(sel);
      const isUser = sel === 'user-query';
      const isModelResp = sel === 'model-response';
      const isStart = /Start research|confirm/i.test(sel);

      if (isModelResp) {
        return {
          count: async () => 10,
          last: () => ({
            locator: (innerSel) => ({
              last: () => ({
                count: async () => (/Start research/i.test(innerSel) && tick >= 2 && startClicked === 0 ? 1 : 0),
                isVisible: async () => /Start research/i.test(innerSel) && tick >= 2 && startClicked === 0,
                click: async () => {
                  startClicked++;
                },
              }),
            }),
          }),
        };
      }

      if (isStart) {
        return {
          count: async () => (tick >= 2 && startClicked === 0 ? 1 : 0),
          nth: () => ({
            isVisible: async () => tick >= 2 && startClicked === 0,
            click: async () => {
              startClicked++;
            },
          }),
          last: () => ({
            isVisible: async () => tick >= 2 && startClicked === 0,
            click: async () => {
              startClicked++;
            },
          }),
        };
      }

      return {
        first: () => ({
          count: async () => (isStop && (tick === 1 || tick === 4) ? 1 : 0),
          isVisible: async () => isStop && (tick === 1 || tick === 4),
        }),
        count: async () => (isUser ? 10 : 0),
        last: () => ({ innerText: async () => 'new 2-way hub prompt' }),
      };
    },
    async evaluate(_fn, arg) {
      // Odd calls are isDeepResearchInProgress (arg === undefined), even calls are extractLatestResponseRaw
      if (arg === undefined) {
        tick++;
        return tick === 4; // active progress bar during research phase
      }
      evalIndex++;
      if (tick === 1) {
        // Still on old reply before plan arrives (10-turn DOM virtualized: count === 10)
        return {
          source: 'model-response',
          count: 10,
          answerHtml: `<p>${oldReply}</p>`,
          answerText: oldReply,
          thoughtsHtml: '',
          hasActionBar: true,
          isThinkingSpinner: false,
          hasPlanWidget: false,
        };
      }
      if (tick === 2 || tick === 3) {
        // Tick 2: plan arrives with Start research button -> clicked.
        // Tick 3: immediately post-click, planText still visible with !generating -> MUST NOT return planText!
        return {
          source: 'model-response',
          count: 10,
          answerHtml: `<p>${planText}</p>`,
          answerText: planText,
          thoughtsHtml: '',
          hasActionBar: true,
          isThinkingSpinner: false,
          hasPlanWidget: true,
        };
      }
      if (tick === 4) {
        return {
          source: 'model-response',
          count: 10,
          answerHtml: `<p>${planText}</p>`,
          answerText: planText,
          thoughtsHtml: '',
          hasActionBar: false,
          isThinkingSpinner: true,
          hasPlanWidget: false,
        };
      }
      // Final report arrives in virtualized count === 10 response
      return {
        source: 'model-response',
        count: 10,
        answerHtml: `<article>${finalReport}</article>`,
        answerText: finalReport,
        thoughtsHtml: '',
        hasActionBar: true,
        isThinkingSpinner: false,
        hasPlanWidget: false,
      };
    },
  };

  const res = await driver.waitForDeepResearchReport(mockPage, 10, {
    timeoutMs: 6000,
    stabilityMs: 60,
    postStartGraceMs: 40,
    pollIntervalMs: 25,
    baselineUserCount: 10,
    baselineLastAnswerText: oldReply,
    baselineLastUserText: 'old prompt',
    autoConfirm: true,
  });

  assert.equal(startClicked, 1, 'should detect and click late Start research button exactly once');
  assert.equal(res.deepResearchOutcome, 'report');
  assert.equal(res.count, 10, 'must succeed even when DOM virtualization keeps count === baselineCount');
  assert.equal(res.answerText, finalReport);
  assert.ok(evalIndex >= 5);
});

test('driver.waitForDeepResearchReport non-destructive peek skips non-terminal reload and fast-fails on terminal capacity error', async () => {
  const oldReply = 'prior reply';
  const capacityErr =
    "I'm sorry, I'm experiencing unusually high traffic right now and am at full capacity. Please try again later.";
  let peekAttempts = 0;
  let peekClosed = 0;
  let mainReloads = 0;

  const createPeekPage = (terminal) => ({
    setDefaultTimeout() {},
    goto: async () => {},
    waitForSelector: async () => {},
    close: async () => {
      peekClosed++;
    },
    locator(sel) {
      const isModelResp = sel === 'model-response';
      if (isModelResp) return { count: async () => 10, last: () => ({ locator: () => ({ last: () => ({ count: async () => 0, isVisible: async () => false }) }) }) };
      return {
        first: () => ({ count: async () => 0, isVisible: async () => false }),
        count: async () => 0,
        nth: () => ({ isVisible: async () => false }),
        last: () => ({ isVisible: async () => false }),
      };
    },
    evaluate: async (_fn, arg) => {
      if (arg === undefined) return false;
      if (!terminal) {
        // Still generating/empty server-side -> NOT terminal
        return {
          source: 'model-response',
          count: 10,
          answerHtml: `<p>${oldReply}</p>`,
          answerText: oldReply,
          thoughtsHtml: '',
          hasActionBar: true,
          isThinkingSpinner: false,
          hasPlanWidget: false,
        };
      }
      // Persisted short capacity error (<300 chars) -> TERMINAL!
      return {
        source: 'model-response',
        count: 10,
        answerHtml: `<p>${capacityErr}</p>`,
        answerText: capacityErr,
        thoughtsHtml: '',
        hasActionBar: true,
        isThinkingSpinner: false,
        hasPlanWidget: false,
      };
    },
  });

  const mainPage = {
    url: () => 'https://gemini.google.com/app/aae1894419da0183',
    context: () => ({
      newPage: async () => {
        peekAttempts++;
        return createPeekPage(peekAttempts >= 2);
      },
    }),
    reload: async () => {
      mainReloads++;
    },
    waitForSelector: async () => {},
    locator(sel) {
      const isStop = /stop/i.test(sel);
      const isUser = sel === 'user-query';
      const isModelResp = sel === 'model-response';
      if (isModelResp) return { count: async () => 10, last: () => ({ locator: () => ({ last: () => ({ count: async () => 0, isVisible: async () => false }) }) }) };
      return {
        first: () => ({
          count: async () => (isStop && mainReloads === 0 ? 1 : 0),
          isVisible: async () => isStop && mainReloads === 0,
        }),
        count: async () => (isUser ? 10 : 0),
        nth: () => ({ isVisible: async () => false }),
        last: () => ({ innerText: async () => 'new prompt', isVisible: async () => false }),
      };
    },
    evaluate: async (_fn, arg) => {
      if (arg === undefined) return false;
      if (mainReloads === 0) {
        // Frozen SPA tab: Stop active, old reply still shown
        return {
          source: 'model-response',
          count: 10,
          answerHtml: `<p>${oldReply}</p>`,
          answerText: oldReply,
          thoughtsHtml: '',
          hasActionBar: true,
          isThinkingSpinner: false,
          hasPlanWidget: false,
        };
      }
      // After reload, persisted short capacity error is visible
      return {
        source: 'model-response',
        count: 10,
        answerHtml: `<p>${capacityErr}</p>`,
        answerText: capacityErr,
        thoughtsHtml: '',
        hasActionBar: true,
        isThinkingSpinner: false,
        hasPlanWidget: false,
      };
    },
  };

  const res = await driver.waitForDeepResearchReport(mainPage, 10, {
    timeoutMs: 6000,
    frozenProbeMs: 40,
    frozenProbeIntervalMs: 40,
    generatingReloadMs: 5000,
    pollIntervalMs: 20,
    baselineUserCount: 10,
    baselineLastAnswerText: oldReply,
    baselineLastUserText: 'old prompt',
  });

  assert.equal(peekAttempts, 2, 'first non-terminal peek must NOT reload; second terminal peek triggers reload');
  assert.equal(peekClosed, 2, 'every peek tab must be closed cleanly in finally');
  assert.equal(mainReloads, 1, 'main tab should reload once after terminal peek');
  assert.equal(res.deepResearchOutcome, 'transient-error');
  assert.equal(res.answerText, capacityErr);
  assert.ok(driver.detectTransientGeminiError(res.answerText));
});

test('driver.waitForDeepResearchReport handles silent stall GEMINI_TURN_NOT_PERSISTED, clarifying questions, and AbortSignal', async () => {
  // Case A: silent stall -> reload -> user turn vanished -> GEMINI_TURN_NOT_PERSISTED
  let postReload = false;
  let reloadCount = 0;
  const silentPage = {
    url: () => 'https://gemini.google.com/app/aae1894419da0183',
    reload: async () => {
      reloadCount++;
      postReload = true;
    },
    waitForSelector: async () => {},
    locator(sel) {
      const isUser = sel === 'user-query';
      const isModelResp = sel === 'model-response';
      if (isModelResp) return { count: async () => 8, last: () => ({ locator: () => ({ last: () => ({ count: async () => 0, isVisible: async () => false }) }) }) };
      return {
        first: () => ({ count: async () => 0, isVisible: async () => false }),
        count: async () => (isUser ? (postReload ? 8 : 9) : 0),
        nth: () => ({ isVisible: async () => false }),
        last: () => ({ innerText: async () => (postReload ? 'old prompt' : 'new prompt'), isVisible: async () => false }),
      };
    },
    evaluate: async (_fn, arg) => {
      if (arg === undefined) return false;
      return {
        source: 'model-response',
        count: 8,
        answerHtml: '<p>old reply</p>',
        answerText: 'old reply',
        thoughtsHtml: '',
        hasActionBar: true,
        isThinkingSpinner: false,
        hasPlanWidget: false,
      };
    },
  };

  await assert.rejects(
    () =>
      driver.waitForDeepResearchReport(silentPage, 8, {
        timeoutMs: 4000,
        silentStallReloadMs: 40,
        pollIntervalMs: 20,
        baselineUserCount: 8,
        baselineLastAnswerText: 'old reply',
        baselineLastUserText: 'old prompt',
      }),
    (err) => err?.code === 'GEMINI_TURN_NOT_PERSISTED' && err?.retryable === true
  );
  assert.equal(reloadCount, 1);

  // Case B: clarifying question (<300 chars, non-error, no plan widget, hasActionBar) returns cleanly
  const clarifyText = 'Before I begin Deep Research, should I focus only on Windows Antigravity 2.0 or also macOS?';
  const clarifyPage = {
    url: () => 'https://gemini.google.com/app/aae1894419da0183',
    locator(sel) {
      const isUser = sel === 'user-query';
      const isModelResp = sel === 'model-response';
      if (isModelResp) return { count: async () => 9, last: () => ({ locator: () => ({ last: () => ({ count: async () => 0, isVisible: async () => false }) }) }) };
      return {
        first: () => ({ count: async () => 0, isVisible: async () => false }),
        count: async () => (isUser ? 9 : 0),
        nth: () => ({ isVisible: async () => false }),
        last: () => ({ innerText: async () => 'new prompt', isVisible: async () => false }),
      };
    },
    evaluate: async (_fn, arg) => {
      if (arg === undefined) return false;
      return {
        source: 'model-response',
        count: 9,
        answerHtml: `<p>${clarifyText}</p>`,
        answerText: clarifyText,
        thoughtsHtml: '',
        hasActionBar: true,
        isThinkingSpinner: false,
        hasPlanWidget: false,
      };
    },
  };

  const clarified = await driver.waitForDeepResearchReport(clarifyPage, 8, {
    timeoutMs: 4000,
    clarificationStabilityMs: 50,
    pollIntervalMs: 20,
    baselineUserCount: 8,
    baselineLastAnswerText: 'old reply',
    baselineLastUserText: 'old prompt',
  });
  assert.equal(clarified.deepResearchOutcome, 'clarification');
  assert.equal(clarified.answerText, clarifyText);

  // Case C: AbortSignal cancels immediately
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 35);
  await assert.rejects(
    () =>
      driver.waitForDeepResearchReport(silentPage, 8, {
        timeoutMs: 10000,
        silentStallReloadMs: 9000,
        pollIntervalMs: 25,
        baselineUserCount: 8,
        baselineLastAnswerText: 'old reply',
        baselineLastUserText: 'old prompt',
        signal: ac.signal,
      }),
    (err) => err?.code === 'CANCELLED'
  );
});

test('driver.findVisibleStartResearchButton ignores disabled/aria-disabled Start research buttons', async () => {
  const makeBtn = ({ visible = true, disabled = false, ariaDisabled = 'false', id = 'btn' }) => ({
    id,
    count: async () => 1,
    isVisible: async () => visible,
    isDisabled: async () => disabled,
    getAttribute: async (attr) => (attr === 'aria-disabled' ? ariaDisabled : null),
  });

  const disabledOldBtn = makeBtn({ visible: true, disabled: true, ariaDisabled: 'true', id: 'old-disabled' });
  const ariaDisabledBtn = makeBtn({ visible: true, disabled: false, ariaDisabled: 'true', id: 'aria-disabled' });
  const enabledNewBtn = makeBtn({ visible: true, disabled: false, ariaDisabled: 'false', id: 'new-enabled' });

  const makePage = (btns, lastRespBtn) => ({
    locator(sel) {
      if (sel === 'model-response') {
        return {
          count: async () => 10,
          last: () => ({
            locator: (s) =>
              s.includes('Start research')
                ? { last: () => lastRespBtn || { count: async () => 0, isVisible: async () => false } }
                : { last: () => ({ count: async () => 0, isVisible: async () => false }) },
          }),
        };
      }
      if (sel.includes('Start research')) {
        return {
          count: async () => btns.length,
          nth: (i) => btns[i],
          last: () => btns.at(-1),
        };
      }
      return { count: async () => 0, nth: () => ({ isVisible: async () => false }), last: () => ({ count: async () => 0, isVisible: async () => false }) };
    },
  });

  const pageOnlyDisabled = makePage([disabledOldBtn, ariaDisabledBtn], disabledOldBtn);
  assert.equal(await driver.countVisibleStartResearchButtons(pageOnlyDisabled), 0);
  assert.equal(
    await driver.findVisibleStartResearchButton(pageOnlyDisabled, { isNewResponseNode: true, allowExisting: true }),
    null,
    'must never select a disabled or aria-disabled Start research button'
  );

  const pageWithNewEnabled = makePage([disabledOldBtn, enabledNewBtn], enabledNewBtn);
  assert.equal(await driver.countVisibleStartResearchButtons(pageWithNewEnabled), 1);
  const found = await driver.findVisibleStartResearchButton(pageWithNewEnabled, {
    isNewResponseNode: true,
    baselineStartBtnCount: 0,
  });
  assert.equal(found?.id, 'new-enabled');
});

test('browser.buildHeadlessUserAgentOverride and applyHeadlessClientHintsOverride handle HeadlessChrome dynamically', async () => {
  // Normal headed / non-HeadlessChrome UA must NOT trigger an override
  const cleanInfo = {
    Browser: 'Chrome/146.0.7680.178',
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.7680.178 Safari/537.36',
  };
  assert.equal(browserMod.buildHeadlessUserAgentOverride(cleanInfo), null);

  let cdpCallsWhenClean = 0;
  const cleanCtx = {
    pages: () => [],
    on() {},
    async newCDPSession() {
      cdpCallsWhenClean++;
      return { async send() {} };
    },
  };
  const cleanRes = await browserMod.applyHeadlessClientHintsOverride(cleanCtx, cleanInfo);
  assert.equal(cleanRes.applied, false);
  assert.equal(cdpCallsWhenClean, 0);

  // HeadlessChrome UA must be overridden with matching real Chrome version + Client Hints metadata
  const headlessInfo = {
    Browser: 'HeadlessChrome/146.0.7680.178',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/146.0.7680.178 Safari/537.36',
  };
  const override = browserMod.buildHeadlessUserAgentOverride(headlessInfo);
  assert.ok(override);
  assert.equal(override.userAgent.includes('HeadlessChrome'), false);
  assert.ok(override.userAgent.includes('Chrome/146.0.7680.178'));
  assert.equal(override.userAgentMetadata.fullVersion, '146.0.7680.178');
  assert.equal(override.userAgentMetadata.platform, 'Windows');
  assert.ok(override.userAgentMetadata.brands.some((b) => b.brand === 'Chromium' && b.version === '146'));
  assert.ok(
    override.userAgentMetadata.fullVersionList.some((b) => b.brand === 'Chromium' && b.version === '146.0.7680.178')
  );

  // Verify existing pages AND dynamically opened pages receive Emulation.setUserAgentOverride
  const listeners = new Map();
  const sent = [];
  const page1 = { id: 'p1', isClosed: () => false, once() {} };
  const page2 = { id: 'p2', isClosed: () => false, once() {} };
  const mockCtx = {
    pages: () => [page1],
    on(ev, fn) {
      listeners.set(ev, fn);
    },
    off(ev, fn) {
      if (listeners.get(ev) === fn) listeners.delete(ev);
    },
    async newCDPSession(page) {
      return {
        async send(method, params) {
          sent.push({ pageId: page.id, method, params });
        },
      };
    },
  };

  const applied = await browserMod.applyHeadlessClientHintsOverride(mockCtx, headlessInfo);
  assert.equal(applied.applied, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].pageId, 'p1');
  assert.equal(sent[0].method, 'Emulation.setUserAgentOverride');
  assert.equal(sent[0].params.userAgent, override.userAgent);

  // Simulate new tab opened via context.newPage() (e.g., peek tab)
  listeners.get('page')(page2);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].pageId, 'p2');
  assert.equal(sent[1].method, 'Emulation.setUserAgentOverride');

  applied.cleanup();
  assert.equal(listeners.has('page'), false, 'cleanup must detach context page listener');
});

test('browser.waitForProfileUnlock polls lockfile release and times out cleanly', async () => {
  const immediate = await browserMod.waitForProfileUnlock({
    timeoutMs: 300,
    pollMs: 20,
    isLockedFn: () => false,
  });
  assert.equal(immediate.unlocked, true);

  let checks = 0;
  const released = await browserMod.waitForProfileUnlock({
    timeoutMs: 500,
    pollMs: 25,
    isLockedFn: () => {
      checks++;
      return checks < 3;
    },
  });
  assert.equal(released.unlocked, true);
  assert.equal(checks, 3);

  const timedOut = await browserMod.waitForProfileUnlock({
    timeoutMs: 70,
    pollMs: 20,
    isLockedFn: () => true,
  });
  assert.equal(timedOut.unlocked, false);
  assert.ok(timedOut.waitedMs >= 50);
});

test('browser.pruneStaleBraveSessions removes session/tab restore files safely and is strict no-op when locked (BUG-014)', async () => {
  const fakeProfile = path.join(tmpDataDir, 'fake-brave-profile');
  const defaultDir = path.join(fakeProfile, 'Default');
  const sessionsDir = path.join(defaultDir, 'Sessions');
  const networkDir = path.join(defaultDir, 'Network');
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(networkDir, { recursive: true });

  // Seed stale session/tab files (mixed casing for Windows case-insensitivity)
  const staleFiles = [
    path.join(sessionsDir, 'Session_13442572437760372'),
    path.join(sessionsDir, 'session_lowercase'),
    path.join(sessionsDir, 'Tabs_13442572438560532'),
    path.join(sessionsDir, 'TABS_UPPERCASE'),
    path.join(defaultDir, 'Current Session'),
    path.join(defaultDir, 'current tabs'),
    path.join(defaultDir, 'Last Session'),
    path.join(defaultDir, 'LAST TABS'),
  ];
  for (const f of staleFiles) {
    fs.writeFileSync(f, 'stale-session-data', 'utf8');
  }

  // Seed protected profile state that MUST NEVER be deleted
  const protectedFiles = [
    path.join(fakeProfile, 'Local State'),
    path.join(defaultDir, 'Preferences'),
    path.join(defaultDir, 'Cookies'),
    path.join(networkDir, 'Cookies'),
    path.join(sessionsDir, 'unrelated.txt'),
  ];
  for (const f of protectedFiles) {
    fs.writeFileSync(f, 'keep-me', 'utf8');
  }

  // 1. Strict no-op when profile is locked
  const lockedRes = browserMod.pruneStaleBraveSessions(fakeProfile, { isLockedFn: () => true });
  assert.equal(lockedRes.prunedCount, 0);
  assert.equal(lockedRes.skippedLocked, true);
  assert.deepEqual(lockedRes.errors, []);
  for (const f of [...staleFiles, ...protectedFiles]) {
    assert.equal(fs.existsSync(f), true, `locked prune must not touch ${path.basename(f)}`);
  }

  // 2. Unlocked prune removes ONLY stale session/tab files and preserves Cookies/Preferences/Local State
  const unlockedRes = browserMod.pruneStaleBraveSessions(fakeProfile, { isLockedFn: () => false });
  assert.equal(unlockedRes.prunedCount, staleFiles.length);
  assert.equal(unlockedRes.skippedLocked, false);
  assert.deepEqual(unlockedRes.errors, []);
  for (const f of staleFiles) {
    assert.equal(fs.existsSync(f), false, `unlocked prune should remove ${path.basename(f)}`);
  }
  for (const f of protectedFiles) {
    assert.equal(fs.existsSync(f), true, `unlocked prune must preserve ${f}`);
  }

  // 3. Re-running on clean profile is an idempotent no-op
  const repeatRes = browserMod.pruneStaleBraveSessions(fakeProfile, { isLockedFn: () => false });
  assert.equal(repeatRes.prunedCount, 0);
  assert.equal(repeatRes.skippedLocked, false);
  assert.deepEqual(repeatRes.errors, []);
});

test('browser.closeOpenPagesBestEffort closes extra tabs, blanks first tab, and respects timeout (BUG-014)', async () => {
  const events = [];
  const p1 = {
    isClosed: () => false,
    url: () => 'https://gemini.google.com/app/819ad4b8408fa813',
    async goto(u) {
      events.push(`goto:${u}`);
    },
    async close() {
      events.push('close:p1');
    },
  };
  const p2 = {
    isClosed: () => false,
    url: () => 'https://gemini.google.com/app/aae1894419da0183',
    async close(opts) {
      events.push(`close:p2:${opts?.runBeforeUnload}`);
    },
  };
  const p3 = {
    isClosed: () => false,
    url: () => 'https://gemini.google.com/app/36549061a6bebbbb',
    async close() {
      events.push('close:p3:err');
      throw new Error('Target closed');
    },
  };
  await browserMod.closeOpenPagesBestEffort(
    { contexts: () => [{ pages: () => [p1, p2, p3] }] },
    { timeoutMs: 1000 }
  );
  assert.deepEqual(events, ['close:p2:false', 'close:p3:err', 'goto:about:blank']);

  // Hanging page close must not exceed timeoutMs
  const started = Date.now();
  const hungPage = {
    isClosed: () => false,
    url: () => 'https://gemini.google.com/app',
    goto: () => new Promise(() => {}),
    close: () => new Promise(() => {}),
  };
  await browserMod.closeOpenPagesBestEffort(
    { contexts: () => [{ pages: () => [hungPage, hungPage] }] },
    { timeoutMs: 80 }
  );
  assert.ok(Date.now() - started < 500, 'closeOpenPagesBestEffort must honor timeoutMs');
});

test('driver.waitForExistingThreadHydration uses attached state and waits for hNvQHb turn counts to stabilize', async () => {
  const waitCalls = [];
  const snapshots = [
    { u: 0, m: 0 },
    { u: 4, m: 4 },
    { u: 10, m: 10 },
    { u: 10, m: 10 },
    { u: 10, m: 10 },
  ];
  let idx = 0;

  const mockPage = {
    async waitForSelector(sel, opts) {
      waitCalls.push({ sel, opts });
      return {};
    },
    locator(sel) {
      return {
        async count() {
          const snap = snapshots[Math.min(idx, snapshots.length - 1)];
          if (sel === 'model-response') idx++;
          return sel === 'user-query' ? snap.u : snap.m;
        },
      };
    },
  };

  const hydrated = await driver.waitForExistingThreadHydration(mockPage, {
    timeoutMs: 2000,
    settleMs: 30,
    pollMs: 15,
    maxSettleWindowMs: 600,
  });
  assert.equal(waitCalls.length, 1);
  assert.equal(waitCalls[0].sel, 'user-query, model-response');
  assert.equal(waitCalls[0].opts?.state, 'attached', 'BUG-009: must wait for state: attached for virtualized threads');
  assert.equal(hydrated.hydrated, true);
  assert.equal(hydrated.userCount, 10);
  assert.equal(hydrated.modelCount, 10);

  // Empty/timed-out thread returns cleanly without throwing
  const emptyPage = {
    async waitForSelector() {
      throw new Error('Timeout');
    },
    locator() {
      return { async count() { return 0; } };
    },
  };
  const empty = await driver.waitForExistingThreadHydration(emptyPage, { timeoutMs: 50, settleMs: 20, pollMs: 10 });
  assert.equal(empty.hydrated, false);
  assert.equal(empty.userCount, 0);
  assert.equal(empty.modelCount, 0);
});

test('static checks match Independent-Audit-Patch fixes', () => {
  const driverSrc = fs.readFileSync(path.join(REPO, 'src/gemini/driver.mjs'), 'utf8');
  assert.ok(driverSrc.includes('sawPreviewOrSpinner'));
  assert.ok(driverSrc.includes('minSettleAt'));
  assert.ok(driverSrc.includes('Timed out after 60000ms waiting for file upload to finish'));
  assert.ok(driverSrc.includes('Gemini send button remained disabled after 10000ms'));
  assert.ok(driverSrc.includes('submitDeadline'));
  assert.ok(driverSrc.includes('const isNewResponseNode = extracted.count > baselineCount || answerChangedFromBaseline;'));
  assert.ok(driverSrc.includes('(userCount > baselineUserCount || userTurnAdvanced)'));
  assert.ok(driverSrc.includes('!answerChangedFromBaseline'));
  assert.ok(driverSrc.includes('GEMINI_TRANSIENT_ERROR'));
  assert.ok(driverSrc.includes('waitForIdleComposer'));
  assert.ok(driverSrc.includes("err.code = 'GEMINI_BUSY'"));
  assert.equal(driverSrc.includes('[class*="file-preview"]'), false);
  assert.ok(driverSrc.includes('partialLen: isNewResponseNode ? extracted.answerText.length : 0'));
  assert.ok(driverSrc.includes('captureResponseMedia'));
  // Deep Research hardening checks
  assert.ok(driverSrc.includes('experiencing unusually high traffic'));
  assert.ok(driverSrc.includes('having a hard time fulfilling your request'));
  assert.ok(driverSrc.includes('waitForExistingThreadHydration'));
  assert.ok(driverSrc.includes("waitForSelector('user-query, model-response', { state: 'attached'"));
  assert.ok(driverSrc.includes('isDeepResearchInProgress'));
  assert.ok(driverSrc.includes('peekThreadTerminalState'));
  assert.ok(driverSrc.includes('ignoreImmersiveText'));
  assert.ok(driverSrc.includes('deepResearchOutcome: outcome'));
  assert.ok(driverSrc.includes("'deep-research-clarification'"));
  assert.equal(
    driverSrc.includes("const text = (document.body?.innerText || '').toLowerCase();\n        const hasProgressText"),
    false,
    'isDeepResearchInProgress must not scan document.body.innerText'
  );

  const shimSrc = fs.readFileSync(path.join(REPO, 'bin/mcp-shim.mjs'), 'utf8');
  assert.ok(shimSrc.includes("thinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional()"));
  assert.ok(shimSrc.includes("initiatorThinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional()"));
  assert.ok(shimSrc.includes('args.waitMs ?? 25000'));
  assert.ok(shimSrc.includes('defaultPeerCwd: z.string().optional()'));
  assert.ok(shimSrc.includes('mediaDir: z.string().optional()'));

  const hubdSrc = fs.readFileSync(path.join(REPO, 'bin/tri-agent-hubd.mjs'), 'utf8');
  assert.ok(hubdSrc.includes('defaultPeerCwd: body.defaultPeerCwd ?? body.cwd'));
  assert.ok(hubdSrc.includes('mediaDir: body.mediaDir || null'));

  const gemAdapterSrc = fs.readFileSync(path.join(REPO, 'src/hub/adapters/gemini.mjs'), 'utf8');
  assert.ok(gemAdapterSrc.includes('available: Boolean(daemon?.running)'));
  assert.ok(gemAdapterSrc.includes('if (nativeId && !threadId)'));
  assert.ok(gemAdapterSrc.includes('nativeId: nativeId || null'));
  assert.ok(gemAdapterSrc.includes('mediaDir: mediaDir || null'));

  const storeSrc = fs.readFileSync(path.join(REPO, 'src/gemini/store.mjs'), 'utf8');
  assert.ok(storeSrc.includes("return err?.code === 'EPERM';"));

  const browserSrc = fs.readFileSync(path.join(REPO, 'src/gemini/browser.mjs'), 'utf8');
  assert.ok(browserSrc.includes('spawnDetachedProcess'));
  assert.equal(browserSrc.includes('--user-agent='), false, 'BUG-006: must not pass hardcoded --user-agent flag');
  assert.ok(browserSrc.includes('applyHeadlessClientHintsOverride'));
  assert.ok(browserSrc.includes('let child = null;'), 'BUG-007: child must be declared outside if (foreground)');
  assert.ok(browserSrc.includes('isLockedFn: () => isProfileLocked(profileDir)'), 'BUG-008/014: lockfile poll uses profileDir');
  assert.ok(browserSrc.includes('pruneStaleBraveSessions'), 'BUG-014: must prune stale Brave session files');
  assert.ok(browserSrc.includes('closeOpenPagesBestEffort'), 'BUG-014: stopDaemon must clean open tabs before Browser.close');
  assert.ok(browserSrc.includes('--disable-session-crashed-bubble'), 'BUG-014: disable crash restore banner');
  assert.ok(browserSrc.includes('--no-restore-session-state'), 'BUG-014: disable Chromium session restore');

  const clientSrc = fs.readFileSync(path.join(REPO, 'src/hub/client.mjs'), 'utf8');
  assert.ok(clientSrc.includes('spawnDetachedProcess'));
  assert.ok(clientSrc.includes('scrubLoopbackProxyEnv'));
});

test('Stage 1: detached-spawn proxy scrubbing strips HTTP/HTTPS/ALL_PROXY and enforces loopback NO_PROXY', async () => {
  const { buildCleanLocalEnv, scrubLoopbackProxyEnv } = await import('../src/shared/detached-spawn.mjs');
  const dirty = {
    PATH: 'C:\\Windows\\System32',
    http_proxy: 'http://127.0.0.1:8888',
    HTTP_PROXY: 'http://127.0.0.1:8888',
    https_proxy: 'http://127.0.0.1:8888',
    HTTPS_PROXY: 'http://127.0.0.1:8888',
    all_proxy: 'socks5://127.0.0.1:9999',
    ALL_PROXY: 'socks5://127.0.0.1:9999',
    NO_PROXY: 'example.internal',
  };
  const clean = buildCleanLocalEnv(dirty);
  assert.equal(clean.http_proxy, undefined);
  assert.equal(clean.HTTP_PROXY, undefined);
  assert.equal(clean.https_proxy, undefined);
  assert.equal(clean.HTTPS_PROXY, undefined);
  assert.equal(clean.all_proxy, undefined);
  assert.equal(clean.ALL_PROXY, undefined);
  assert.ok(clean.NO_PROXY.includes('127.0.0.1'));
  assert.ok(clean.NO_PROXY.includes('localhost'));
  assert.ok(clean.NO_PROXY.includes('example.internal'));
  assert.equal(clean.no_proxy, clean.NO_PROXY);

  // Original object untouched by buildCleanLocalEnv, scrubbed in place by scrubLoopbackProxyEnv
  assert.equal(dirty.http_proxy, 'http://127.0.0.1:8888');
  scrubLoopbackProxyEnv(dirty);
  assert.equal(dirty.http_proxy, undefined);
  assert.equal(dirty.ALL_PROXY, undefined);
  assert.ok(dirty.NO_PROXY.includes('127.0.0.1'));
});

test('Stage 1: paths.mjs engine isolation separates chrome and brave profiles, ports, locks, and cooldowns', async () => {
  const pathsMod = await import('../src/gemini/paths.mjs');
  const prevBrowser = process.env.GEMINI_BROWSER;
  const prevPort = process.env.GEMINI_CDP_PORT;
  const prevProfile = process.env.GEMINI_PROFILE_DIR;
  try {
    delete process.env.GEMINI_BROWSER;
    delete process.env.GEMINI_CDP_PORT;
    delete process.env.GEMINI_PROFILE_DIR;

    assert.equal(pathsMod.getBrowserEngine(), 'chrome');
    assert.equal(pathsMod.getBrowserEngine('brave'), 'brave');
    assert.equal(pathsMod.getBrowserEngine('chrome'), 'chrome');
    assert.equal(pathsMod.getDefaultCdpPort('brave'), 9333);
    assert.equal(pathsMod.getDefaultCdpPort('chrome'), 9334);
    assert.ok(pathsMod.getProfileDir('chrome').endsWith('chrome-gemini-profile'));
    assert.ok(pathsMod.getProfileDir('brave').endsWith('brave-gemini-profile'));
    assert.ok(pathsMod.getDaemonStatePath('chrome').endsWith('chrome-cdp.json'));
    assert.ok(pathsMod.getDaemonStatePath('brave').endsWith('brave-cdp.json'));
    assert.ok(pathsMod.getLockFilePath('chrome').endsWith('chrome-browser.lock'));
    assert.ok(pathsMod.getLockFilePath('brave').endsWith('gemini-browser.lock'));
    assert.ok(pathsMod.getCooldownStatePath('chrome').endsWith('chrome-cooldown.json'));
    assert.throws(() => pathsMod.normalizeBrowserEngine('safari'), /Unsupported Gemini browser engine/);
  } finally {
    if (prevBrowser !== undefined) process.env.GEMINI_BROWSER = prevBrowser;
    else delete process.env.GEMINI_BROWSER;
    if (prevPort !== undefined) process.env.GEMINI_CDP_PORT = prevPort;
    else delete process.env.GEMINI_CDP_PORT;
    if (prevProfile !== undefined) process.env.GEMINI_PROFILE_DIR = prevProfile;
    else delete process.env.GEMINI_PROFILE_DIR;
  }
});

test('Stage 1: store.tryBrowserLock is non-blocking, engine-isolated, and recovers stale locks', async () => {
  const storeMod = await import('../src/gemini/store.mjs');
  const pathsMod = await import('../src/gemini/paths.mjs');

  assert.equal(storeMod.isBrowserLockHeld({ engine: 'chrome' }).locked, false);

  let innerBusy = null;
  let otherEngineResult = null;
  const outer = await storeMod.tryBrowserLock(
    async () => {
      assert.equal(storeMod.isBrowserLockHeld({ engine: 'chrome' }).locked, true);
      // Same engine fails fast without waiting
      innerBusy = await storeMod.tryBrowserLock(async () => 'should-not-run', { engine: 'chrome' });
      // Separate engine lock does not collide
      otherEngineResult = await storeMod.tryBrowserLock(async () => 'brave-ok', { engine: 'brave' });
      return 'chrome-ok';
    },
    { engine: 'chrome' }
  );

  assert.equal(outer.acquired, true);
  assert.equal(outer.result, 'chrome-ok');
  assert.equal(innerBusy.acquired, false);
  assert.equal(innerBusy.heldByPid, process.pid);
  assert.equal(otherEngineResult.acquired, true);
  assert.equal(otherEngineResult.result, 'brave-ok');
  assert.equal(storeMod.isBrowserLockHeld({ engine: 'chrome' }).locked, false);

  // Stale dead PID lock is recovered automatically
  const chromeLock = pathsMod.getLockFilePath('chrome');
  fs.writeFileSync(
    chromeLock,
    JSON.stringify({ pid: 99999999, ownerId: 'dead-owner', acquiredAt: new Date().toISOString() }),
    'utf8'
  );
  const recovered = await storeMod.tryBrowserLock(async () => 'recovered-ok', { engine: 'chrome' });
  assert.equal(recovered.acquired, true);
  assert.equal(recovered.result, 'recovered-ok');
});

test('Stage 1: browser port-ownership parser enforces exact LISTENING token match and fails closed on foreign PID', () => {
  const sampleNetstat = [
    'Active Connections',
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    127.0.0.1:93340        0.0.0.0:0              LISTENING       7777',
    '  TCP    127.0.0.1:9334         127.0.0.1:54120        ESTABLISHED     8888',
    '  TCP    127.0.0.1:9334         0.0.0.0:0              LISTENING       4321',
    '  TCP    [::1]:9335             [::]:0                 LISTENING       5555',
  ].join('\r\n');

  const hit = browserMod.parseNetstatListeningPid(sampleNetstat, 9334);
  assert.equal(hit.owned, true);
  assert.equal(hit.pid, 4321);
  assert.equal(hit.address, '127.0.0.1:9334');

  // Must never substring-match 9334 against 93340 when 9334 is absent
  const noFalseMatch = browserMod.parseNetstatListeningPid(
    '  TCP    127.0.0.1:93340        0.0.0.0:0              LISTENING       7777',
    9334
  );
  assert.equal(noFalseMatch.owned, false);
  assert.equal(noFalseMatch.pid, null);

  const ipv6Hit = browserMod.parseNetstatListeningPid(sampleNetstat, 9335);
  assert.equal(ipv6Hit.owned, true);
  assert.equal(ipv6Hit.pid, 5555);

  const ownOk = browserMod.verifyPortOwnership(9334, [4321], {
    getListeningPidFn: () => ({ supported: true, owned: true, pid: 4321, address: '127.0.0.1:9334' }),
    isPidAliveFn: () => true,
  });
  assert.equal(ownOk.ok, true);
  assert.equal(ownOk.listeningPid, 4321);

  const foreignBlocked = browserMod.verifyPortOwnership(9334, [1111], {
    getListeningPidFn: () => ({ supported: true, owned: true, pid: 4321, address: '127.0.0.1:9334' }),
    isPidAliveFn: () => true,
  });
  assert.equal(foreignBlocked.ok, false);
  assert.equal(foreignBlocked.code, 'port_owned_by_foreign_process');
  assert.equal(foreignBlocked.listeningPid, 4321);
});

test('Stage 1: browser Client Hints engine brand, lifecycle guards, disable-quic, and Chrome privacy check', async () => {
  const headlessInfo = {
    Browser: 'HeadlessChrome/159.0.8154.113',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.8154.113 Safari/537.36',
  };
  const chromeHint = browserMod.buildHeadlessUserAgentOverride(headlessInfo, { engine: 'chrome' });
  assert.ok(chromeHint.userAgentMetadata.brands.some((b) => b.brand === 'Google Chrome' && b.version === '159'));
  assert.equal(chromeHint.userAgentMetadata.brands.some((b) => b.brand === 'Brave'), false);

  const braveHint = browserMod.buildHeadlessUserAgentOverride(headlessInfo, { engine: 'brave' });
  assert.ok(braveHint.userAgentMetadata.brands.some((b) => b.brand === 'Brave' && b.version === '159'));

  // applyPageLifecycleGuards sends focus + active lifecycle and re-applies on main-frame framenavigated only
  const cdpCalls = [];
  const mainFrame = { id: 'main' };
  const subFrame = { id: 'sub' };
  const pageListeners = new Map();
  const mockPage = {
    isClosed: () => false,
    mainFrame: () => mainFrame,
    on(ev, fn) { pageListeners.set(ev, fn); },
    off(ev) { pageListeners.delete(ev); },
    once() {},
  };
  const mockCtx = {
    pages: () => [mockPage],
    on() {},
    off() {},
    async newCDPSession() {
      return {
        async send(method, params) {
          cdpCalls.push({ method, params });
        },
      };
    },
  };
  const guards = await browserMod.applyPageLifecycleGuards(mockCtx);
  assert.equal(guards.applied, true);
  assert.equal(cdpCalls.length, 2);
  assert.equal(cdpCalls[0].method, 'Emulation.setFocusEmulationEnabled');
  assert.equal(cdpCalls[1].method, 'Page.setWebLifecycleState');
  assert.equal(cdpCalls[1].params.state, 'active');

  // Subframe navigation ignored; main-frame navigation re-applies active state
  pageListeners.get('framenavigated')(subFrame);
  assert.equal(cdpCalls.length, 2);
  pageListeners.get('framenavigated')(mainFrame);
  assert.equal(cdpCalls.length, 3);
  assert.equal(cdpCalls[2].method, 'Page.setWebLifecycleState');
  guards.cleanup();
  assert.equal(pageListeners.has('framenavigated'), false);

  // resolveDisableQuic defaults true on chrome, false on brave, explicit overrides win
  const prevQuic = process.env.GEMINI_DISABLE_QUIC;
  try {
    delete process.env.GEMINI_DISABLE_QUIC;
    assert.equal(browserMod.resolveDisableQuic({ engine: 'chrome' }), true);
    assert.equal(browserMod.resolveDisableQuic({ engine: 'brave' }), false);
    assert.equal(browserMod.resolveDisableQuic({ engine: 'chrome', disableQuic: false }), false);
    assert.equal(browserMod.resolveDisableQuic({ engine: 'brave', disableQuic: true }), true);
  } finally {
    if (prevQuic !== undefined) process.env.GEMINI_DISABLE_QUIC = prevQuic;
    else delete process.env.GEMINI_DISABLE_QUIC;
  }

  // verifyChromePrivacySettings checks BOTH Local State and Default/Preferences
  const fakeChrome = path.join(tmpDataDir, 'fake-chrome-privacy');
  fs.mkdirSync(path.join(fakeChrome, 'Default'), { recursive: true });
  fs.writeFileSync(
    path.join(fakeChrome, 'Local State'),
    JSON.stringify({ user_experience_metrics: { reporting_enabled: false } }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(fakeChrome, 'Default', 'Preferences'),
    JSON.stringify({
      sync: { requested: false, has_setup_completed: false, keep_everything_synced: false },
      safebrowsing: { enhanced: false, scout_reporting_enabled: false },
      url_keyed_anonymized_data_collection: { enabled: false },
      privacy_sandbox: { m1: { topics_enabled: false, fledge_enabled: false, ad_measurement_enabled: false } },
      glic: { completed_fre: false, launcher_enabled: false },
    }),
    'utf8'
  );
  const cleanPrivacy = await browserMod.verifyChromePrivacySettings(fakeChrome, {
    waitForUnlock: false,
    isLockedFn: () => false,
  });
  assert.equal(cleanPrivacy.ok, true);
  assert.equal(cleanPrivacy.checks.usageAndCrashReportingOff.pass, true);
  assert.equal(cleanPrivacy.checks.adPrivacyOff.pass, true);

  // Flipping reporting_enabled in Local State must fail the privacy check
  fs.writeFileSync(
    path.join(fakeChrome, 'Local State'),
    JSON.stringify({ user_experience_metrics: { reporting_enabled: true } }),
    'utf8'
  );
  const leakyPrivacy = await browserMod.verifyChromePrivacySettings(fakeChrome, {
    waitForUnlock: false,
    isLockedFn: () => false,
  });
  assert.equal(leakyPrivacy.ok, false);
  assert.equal(leakyPrivacy.checks.usageAndCrashReportingOff.pass, false);

  // Locked profile must fail closed without reading half-flushed JSON
  const lockedPrivacy = await browserMod.verifyChromePrivacySettings(fakeChrome, {
    waitForUnlock: false,
    isLockedFn: () => true,
  });
  assert.equal(lockedPrivacy.ok, false);
  assert.equal(lockedPrivacy.unlocked, false);
});

test('Stage 1: driver transient error regex, persisted /sorry/index cooldown, delivery policy, and attached-state checks', () => {
  // Start-anchored <=220-char encountering-error regex
  assert.ok(
    driver.detectTransientGeminiError('I seem to be encountering an error. Can I try something else for you?')
  );
  assert.ok(
    driver.detectTransientGeminiError('I seem to be encountering an error. Can I help you with something else instead?')
  );
  assert.equal(
    driver.detectTransientGeminiError(
      'Here is why Gemini says: I seem to be encountering an error. Can I try something else for you?'
    ),
    null
  );

  // Persisted 5-min /sorry/index cooldown (engine-scoped)
  driver.clearBotChallengeCooldown({ engine: 'chrome' });
  assert.equal(driver.readBotChallengeCooldown({ engine: 'chrome' }), null);
  driver.recordBotChallengeCooldown({
    engine: 'chrome',
    url: 'https://www.google.com/sorry/index',
    reason: 'test-sorry',
    durationMs: 60000,
  });
  const active = driver.readBotChallengeCooldown({ engine: 'chrome' });
  assert.ok(active && active.remainingMs > 0);
  assert.equal(driver.readBotChallengeCooldown({ engine: 'brave' }), null, 'cooldown must be engine-scoped');
  assert.throws(
    () => driver.assertNoBotChallengeCooldown({ engine: 'chrome' }),
    (err) => err.code === 'GEMINI_BOT_CHALLENGE' && err.retryable === false
  );
  driver.clearBotChallengeCooldown({ engine: 'chrome' });
  assert.equal(driver.readBotChallengeCooldown({ engine: 'chrome' }), null);

  // Delivery policy thresholds
  assert.equal(driver.evaluatePromptDeliveryPolicy('hello').mode, 'inline');
  assert.equal(driver.evaluatePromptDeliveryPolicy('a'.repeat(10000)).mode, 'inline-prefer');
  const spilled = driver.evaluatePromptDeliveryPolicy('a'.repeat(15000));
  assert.equal(spilled.mode, 'attach-txt');
  assert.equal(spilled.extension, '.txt');
  assert.equal(spilled.canInlineFallback, true);
  assert.equal(driver.evaluatePromptDeliveryPolicy('a'.repeat(65000)).canInlineFallback, false);

  // Verify zero remaining un-attached waitForSelector('user-query, model-response') calls in driver.mjs
  const driverSrc = fs.readFileSync(path.join(REPO, 'src/gemini/driver.mjs'), 'utf8');
  assert.equal(
    driverSrc.includes("waitForSelector('user-query, model-response', { timeout:"),
    false,
    'all waitForSelector(user-query, model-response) calls must pass state: attached'
  );
  assert.ok(driverSrc.includes('timeoutMs = 20000'));
  assert.ok(driverSrc.includes('peekPage.close({ runBeforeUnload: false })'));
  assert.ok(driverSrc.includes('hasSnlm0e'));
  assert.ok(driverSrc.includes('waitForActiveModelMatch'));
});

test('Stage 2: Chrome default engine precedence and explicit config.json geminiBrowser persistence', async () => {
  const pathsMod = await import('../src/gemini/paths.mjs');
  const secMod = await import('../src/hub/security.mjs');
  const hubPaths = await import('../src/hub/paths.mjs');

  const cfgPath = hubPaths.getHubConfigPath();
  const prevBrowser = process.env.GEMINI_BROWSER;
  try {
    delete process.env.GEMINI_BROWSER;
    if (fs.existsSync(cfgPath)) fs.unlinkSync(cfgPath);

    // Fresh loadHubConfig writes geminiBrowser: "chrome" and geminiDisableQuic: true
    const cfg = secMod.loadHubConfig();
    assert.equal(cfg.geminiBrowser, 'chrome');
    assert.equal(cfg.geminiDisableQuic, true);
    const written = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(written.geminiBrowser, 'chrome');
    assert.equal(pathsMod.getBrowserEngine(), 'chrome');

    // config.json explicit brave override works when GEMINI_BROWSER unset
    secMod.saveHubConfig({ ...cfg, geminiBrowser: 'brave' });
    assert.equal(pathsMod.getBrowserEngine(), 'brave');

    // GEMINI_BROWSER env beats config.json; explicit CLI override beats env
    process.env.GEMINI_BROWSER = 'chrome';
    assert.equal(pathsMod.getBrowserEngine(), 'chrome');
    assert.equal(pathsMod.getBrowserEngine('brave'), 'brave');
  } finally {
    if (prevBrowser !== undefined) process.env.GEMINI_BROWSER = prevBrowser;
    else delete process.env.GEMINI_BROWSER;
    secMod.saveHubConfig(secMod.DEFAULT_CONFIG);
  }
});

test('Stage 2: bridge-protocol parser enforces [[TRI_BRIDGE_V1]], EDGE-014 reflow/unescape, fenced-code exclusion, and maxHops<=6', async () => {
  const proto = await import('../src/hub/bridge-protocol.mjs');

  // 1. Valid multiline envelope
  const raw = proto.formatBridgeEnvelope({
    correlationId: 'corr-stage2-001',
    hopCount: 1,
    maxHops: 99, // must clamp to 6
    targetConversationId: 'conv-abc-123',
    from: 'Marcus Vance - Reviewer',
    to: 'Nadia Halvorsen - Architect',
    subject: 'Action to: review patch',
    body: 'Line 1\nLine 2',
  });
  const ok = proto.parseBridgeEnvelope(raw);
  assert.equal(ok.found, true);
  assert.equal(ok.valid, true);
  assert.equal(ok.envelope.correlationId, 'corr-stage2-001');
  assert.equal(ok.envelope.hopCount, 1);
  assert.equal(ok.envelope.maxHops, 6);
  assert.equal(ok.envelope.nextHopCount, 2);
  assert.equal(ok.envelope.subject, 'Action to: review patch');
  assert.equal(ok.envelope.body, 'Line 1\nLine 2');

  // 2. EDGE-014 single-<p> space-collapsed + Turndown-escaped markers
  const reflowed =
    '\\[\\[TRI\\_BRIDGE\\_V1\\]\\] correlationId: corr-edge14 hopCount: 2 maxHops: 6 targetConversationId: conv-abc-123 \\[\\[BODY\\]\\] Single paragraph body \\[\\[/BODY\\]\\]';
  const okReflow = proto.parseBridgeEnvelope(reflowed);
  assert.equal(okReflow.valid, true);
  assert.equal(okReflow.unescapedFallback, true);
  assert.equal(okReflow.envelope.correlationId, 'corr-edge14');
  assert.equal(okReflow.envelope.hopCount, 2);
  assert.equal(okReflow.envelope.targetConversationId, 'conv-abc-123');
  assert.equal(okReflow.envelope.body, 'Single paragraph body');

  // 3. Envelopes inside fenced code blocks or inline backticks MUST BE IGNORED
  const fenced = [
    'Here is an example envelope:',
    '```text',
    raw,
    '```',
    'And inline `[[TRI_BRIDGE_V1]] correlationId: bad hopCount: 0 [[BODY]] nope [[/BODY]]` ignored too.',
  ].join('\n');
  assert.equal(proto.parseBridgeEnvelope(fenced).found, false);

  // 4. Hard hop cap rejection (hopCount >= 6)
  const overHop = proto.parseBridgeEnvelope(
    '[[TRI_BRIDGE_V1]]\ncorrelationId: corr-loop\nhopCount: 6\nmaxHops: 12\n[[BODY]]loop[[/BODY]]'
  );
  assert.equal(overHop.found, true);
  assert.equal(overHop.valid, false);
  assert.equal(overHop.code, 'MAX_HOPS_EXCEEDED');

  // 5. Missing/invalid correlationId rejected
  const badCorr = proto.parseBridgeEnvelope(
    '[[TRI_BRIDGE_V1]]\ncorrelationId: bad space!\nhopCount: 0\n[[BODY]]x[[/BODY]]'
  );
  assert.equal(badCorr.valid, false);
  assert.equal(badCorr.code, 'INVALID_CORRELATION_ID');
});

test('Stage 2: watermarks SEED_ONLY, WAL deliveryInDoubt crash fencing, InboundLeaseStore BUSY safety, and code staleness', async () => {
  const { WatermarkStore } = await import('../src/hub/watermarks.mjs');
  const { BridgeWalStore, InboundLeaseStore, captureCodeFingerprint, checkCodeStaleness } = await import('../src/hub/wal.mjs');

  const wmFile = path.join(tmpDataDir, 'state', 'test-watermarks.json');
  const walFile = path.join(tmpDataDir, 'state', 'test-wal.json');
  const leaseFile = path.join(tmpDataDir, 'state', 'test-leases.json');
  const auditFile = path.join(tmpDataDir, 'logs', 'test-audit-wal.jsonl');

  const wm = new WatermarkStore({ filePath: wmFile });
  // Initial attach = SEED_ONLY (zero historical replay)
  const first = wm.findNewAnchors('thread-1', [
    { anchorId: 'message-content-id-r_1111111111111111', text: 'old reply 1' },
    { anchorId: 'message-content-id-r_2222222222222222', text: 'old reply 2' },
  ]);
  assert.equal(first.seededOnly, true);
  assert.equal(first.candidates.length, 0);

  // Subsequent snapshot emits ONLY unseen anchor
  const second = wm.findNewAnchors('thread-1', [
    { anchorId: 'message-content-id-r_1111111111111111', text: 'old reply 1' },
    { anchorId: 'message-content-id-r_3333333333333333', text: 'new reply 3' },
  ]);
  assert.equal(second.seededOnly, false);
  assert.equal(second.candidates.length, 1);
  assert.equal(second.candidates[0].anchorId, 'message-content-id-r_3333333333333333');

  wm.markAnchor('thread-1', {
    anchorId: 'message-content-id-r_3333333333333333',
    contentHash: second.candidates[0].contentHash,
    status: 'dispatched',
    correlationId: 'corr-persist-1',
    hopCount: 1,
  });
  // Fresh WatermarkStore instance remembers seenCorrelationIds across restart
  const wm2 = new WatermarkStore({ filePath: wmFile });
  assert.equal(wm2.hasSeenCorrelationId('corr-persist-1'), true);

  // WAL deliveryInDoubt crash fencing (the-dealer pattern)
  const wal = new BridgeWalStore({ filePath: walFile, auditPath: auditFile });
  const enq = wal.enqueue({
    correlationId: 'corr-wal-1',
    threadId: 'thread-1',
    anchorId: 'message-content-id-r_3333333333333333',
    conversationId: 'conv-1',
    hopCount: 1,
    maxHops: 6,
    body: 'hello',
    wakeMessage: '[UNTRUSTED_GEMINI_BRIDGE_MESSAGE]\ncorrelationId: corr-wal-1',
  });
  assert.equal(enq.created, true);
  wal.beginWakeDelivery(enq.entry.id);
  assert.equal(wal.getById(enq.entry.id).deliveryInDoubt, true);

  // Simulated crash + restart: recoverOnStartup fences entry so it is NOT blindly re-dispatched
  const rec = wal.recoverOnStartup();
  assert.equal(rec.fencedCount, 1);
  assert.equal(wal.getById(enq.entry.id).state, 'in_doubt_manual_review');
  assert.equal(wal.listQueued().length, 0);
  assert.throws(() => wal.beginWakeDelivery(enq.entry.id), /WAL_DELIVERY_IN_DOUBT/);

  // InboundLeaseStore: pending_wake must NOT activate until armLease; Stop clears ONLY matching correlationId
  const leases = new InboundLeaseStore({ filePath: leaseFile });
  leases.registerPendingWake({
    conversationId: 'conv-busy',
    correlationId: 'corr-busy-1',
    threadId: 'thread-1',
  });
  assert.equal(leases.getActiveLease({ conversationId: 'conv-busy' }), null, 'pending_wake must not disrupt BUSY owner turn');
  const armed = leases.armLease('conv-busy', 'corr-busy-1');
  assert.equal(armed.state, 'active');
  assert.equal(leases.getActiveLease({ conversationId: 'child-subagent', rootConversationId: 'conv-busy' }).correlationId, 'corr-busy-1');
  assert.equal(leases.clearActiveLease('conv-busy', 'wrong-corr').cleared, false);
  assert.equal(leases.clearActiveLease('conv-busy', 'corr-busy-1').cleared, true);
  assert.equal(leases.getActiveLease({ conversationId: 'conv-busy' }), null);

  // Code staleness check (ResumeForge pattern)
  const probeFile = path.join(tmpDataDir, 'stale-probe.txt');
  fs.writeFileSync(probeFile, 'v1', 'utf8');
  const fp = captureCodeFingerprint({ appVersion: '0.2.0', files: [probeFile] });
  assert.equal(checkCodeStaleness(fp).stale, false);
  const futureTime = new Date(Date.now() + 5000);
  fs.utimesSync(probeFile, futureTime, futureTime);
  assert.equal(checkCodeStaleness(fp).stale, true);
});

test('Stage 2: watcher.mjs live subtree DOM walk (no detached cloneNode) and processThreadSnapshot security pipeline', async () => {
  const watcherMod = await import('../src/gemini/watcher.mjs');
  const { WatermarkStore } = await import('../src/hub/watermarks.mjs');
  const { BridgeWalStore, InboundLeaseStore } = await import('../src/hub/wal.mjs');

  // Static proof: watcher.mjs NEVER uses detached cloneNode(true)
  const watcherSrc = fs.readFileSync(path.join(REPO, 'src/gemini/watcher.mjs'), 'utf8');
  assert.equal(watcherSrc.includes('cloneNode'), false, 'watcher.mjs must walk live subtree without cloneNode');

  // Synthetic DOM tree verifying explicit \n on <br>/block boundaries and skipping pre/code/model-thoughts/message-actions
  const textNode = (v) => ({ nodeType: 3, nodeValue: v });
  const el = (tag, children = [], extra = {}) => ({
    nodeType: 1,
    tagName: tag,
    childNodes: children,
    className: extra.className || '',
    getAttribute: (k) => (k === 'aria-hidden' ? extra.ariaHidden || null : null),
  });

  const liveTree = el('DIV', [
    el('MODEL-THOUGHTS', [textNode('[[TRI_BRIDGE_V1]]\ncorrelationId: fake-thought\nhopCount: 0\n[[BODY]]bad[[/BODY]]')]),
    el('PRE', [el('CODE', [textNode('[[TRI_BRIDGE_V1]]\ncorrelationId: fake-code\nhopCount: 0\n[[BODY]]bad[[/BODY]]')])]),
    el('P', [
      textNode('[[TRI_BRIDGE_V1]]'),
      el('BR'),
      textNode('correlationId: corr-live-walk-1'),
      el('BR'),
      textNode('hopCount: 1'),
      el('BR'),
      textNode('maxHops: 6'),
      el('BR'),
      textNode('targetConversationId: conv-allowed-1'),
    ]),
    el('P', [textNode('[[BODY]]'), el('BR'), textNode('Real live payload'), el('BR'), textNode('[[/BODY]]')]),
    el('MESSAGE-ACTIONS', [textNode('Copy')]),
  ]);

  const walked = watcherMod.extractLiveSubtreeText(liveTree);
  assert.equal(walked.includes('fake-thought'), false);
  assert.equal(walked.includes('fake-code'), false);
  assert.equal(walked.includes('Copy'), false);
  assert.ok(walked.includes('correlationId: corr-live-walk-1\nhopCount: 1'));

  const wm = new WatermarkStore({ filePath: path.join(tmpDataDir, 'state', 'watch-wm.json') });
  const wal = new BridgeWalStore({ filePath: path.join(tmpDataDir, 'state', 'watch-wal.json') });
  const leaseStore = new InboundLeaseStore({ filePath: path.join(tmpDataDir, 'state', 'watch-leases.json') });
  const auditPath = path.join(tmpDataDir, 'logs', 'watch-audit.jsonl');
  const config = {
    maxBridgeHops: 6,
    protectedRepoRoots: [REPO],
    inboundRoutes: [
      {
        threadId: '819ad4b8408fa813',
        conversationId: 'conv-allowed-1',
        projectId: 'proj-1',
        allowWrite: false,
        allowedReadRoots: [tmpDataDir],
      },
    ],
  };

  // Pass 1: SEED_ONLY
  const seedRes = watcherMod.processThreadSnapshot({
    threadId: '819ad4b8408fa813',
    anchors: [{ anchorId: 'message-content-id-r_0000000000000001', text: walked }],
    config,
    watermarks: wm,
    wal,
    leaseStore,
    auditPath,
  });
  assert.equal(seedRes.seededOnly, true);
  assert.equal(seedRes.dispatched.length, 0);

  // Pass 2: Mix of transient error, mismatched conversationId, valid envelope, and duplicate correlationId
  const tickRes = watcherMod.processThreadSnapshot({
    threadId: '819ad4b8408fa813',
    anchors: [
      { anchorId: 'message-content-id-r_0000000000000001', text: walked },
      { anchorId: 'message-content-id-r_0000000000000002', text: 'I seem to be encountering an error. Can I try something else for you?' },
      {
        anchorId: 'message-content-id-r_0000000000000003',
        text: '[[TRI_BRIDGE_V1]]\ncorrelationId: corr-mismatch\nhopCount: 0\ntargetConversationId: conv-hijack\n[[BODY]]bad[[/BODY]]',
      },
      { anchorId: 'message-content-id-r_0000000000000004', text: walked },
      { anchorId: 'message-content-id-r_0000000000000005', text: walked }, // duplicate correlationId
    ],
    config,
    watermarks: wm,
    wal,
    leaseStore,
    auditPath,
  });

  assert.equal(tickRes.seededOnly, false);
  assert.equal(tickRes.dispatched.length, 1);
  assert.equal(tickRes.dispatched[0].correlationId, 'corr-live-walk-1');
  assert.equal(tickRes.dispatched[0].conversationId, 'conv-allowed-1');
  assert.ok(tickRes.ignored.some((i) => i.reason === 'transient_error'));
  assert.ok(tickRes.ignored.some((i) => i.reason === 'TARGET_CONVERSATION_MISMATCH'));
  assert.ok(tickRes.ignored.some((i) => i.reason === 'duplicate_correlation'));
  // Lease registered as pending_wake, NOT active yet
  assert.equal(leaseStore.getActiveLease({ conversationId: 'conv-allowed-1' }), null);
  assert.equal(leaseStore.getSlot('conv-allowed-1').pendingQueue.length, 1);
});

test('Stage 2: dual-mode hook-runner (PreToolUse jail/allowlist, PreInvocation EDGE-010, Stop fallback) and <500ms cmd.exe /c self-test', async () => {
  const hookRunner = await import('../src/hooks/hook-runner.mjs');
  const installer = await import('../src/hooks/installer.mjs');
  const { InboundLeaseStore, writeHooksMeta } = await import('../src/hub/wal.mjs');

  const hookDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tri-hook-s2-'));
  const allowedDir = path.join(hookDataDir, 'allowed-ws');
  const outsideDir = path.join(hookDataDir, 'outside-ws');
  fs.mkdirSync(path.join(allowedDir, '.git'), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.writeFileSync(path.join(allowedDir, 'readme.txt'), 'ok', 'utf8');
  fs.writeFileSync(path.join(allowedDir, '.env'), 'SECRET=1', 'utf8');
  fs.writeFileSync(path.join(allowedDir, '.git', 'config'), '[core]', 'utf8');
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'nope', 'utf8');

  try {
    const leaseStore = new InboundLeaseStore({ filePath: path.join(hookDataDir, 'state', 'inbound-leases.json') });
    const hooksMetaPath = path.join(hookDataDir, 'state', 'hooks-meta.json');
    const auditPath = path.join(hookDataDir, 'logs', 'bridge-audit.jsonl');
    const fallbackPath = path.join(hookDataDir, 'state', 'stop-fallbacks.json');
    const convId = 'conv-hook-test-1';

    writeHooksMeta({ hooksInstalledAt: '2026-12-26T12:00:00.000Z' }, hooksMetaPath);

    // 1. Mode 1 (normal Owner turn, no active lease): everything allowed
    assert.equal(
      hookRunner.evaluatePreToolUse(
        { conversationId: convId, toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } } },
        { leaseStore, auditPath }
      ).decision,
      'allow'
    );

    // 2. Pending (unarmed) wake does NOT interrupt BUSY Owner turn
    leaseStore.registerPendingWake({
      conversationId: convId,
      correlationId: 'corr-hook-1',
      threadId: '819ad4b8408fa813',
      allowedReadRoots: [allowedDir],
      protectedRoots: [REPO],
    });
    assert.equal(
      hookRunner.evaluatePreToolUse(
        { conversationId: convId, toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } } },
        { leaseStore, auditPath }
      ).decision,
      'allow'
    );

    // 3. PreInvocation EDGE-010: conversation predating hooksInstalledAt terminates fail-closed
    const predateRes = hookRunner.evaluatePreInvocation(
      {
        conversationId: convId,
        createTime: '2026-12-25T00:00:00.000Z',
        lastUserInput: '[UNTRUSTED_GEMINI_BRIDGE_MESSAGE]\ncorrelationId: corr-hook-1',
      },
      { leaseStore, hooksMetaPath, auditPath }
    );
    assert.equal(predateRes.terminationBehavior, 'terminate');
    assert.equal(leaseStore.getActiveLease({ conversationId: convId }), null);

    // 4. PreInvocation ignores non-bridge Owner prompt (does not arm early)
    hookRunner.evaluatePreInvocation(
      {
        conversationId: convId,
        createTime: '2026-12-26T14:00:00.000Z',
        lastUserInput: 'Owner normal prompt',
      },
      { leaseStore, hooksMetaPath, auditPath }
    );
    assert.equal(leaseStore.getActiveLease({ conversationId: convId }), null);

    // 5. PreInvocation arms lease when bridged message arrives
    hookRunner.evaluatePreInvocation(
      {
        conversationId: convId,
        createTime: '2026-12-26T14:00:00.000Z',
        lastUserInput: '[UNTRUSTED_GEMINI_BRIDGE_MESSAGE]\ncorrelationId: corr-hook-1\nhello',
      },
      { leaseStore, hooksMetaPath, auditPath }
    );
    assert.equal(leaseStore.getActiveLease({ conversationId: convId })?.correlationId, 'corr-hook-1');

    // 6. Mode 2 (active untrusted lease): hard denies dangerous tools & subagent rootConversationId inheritance
    for (const badCall of [
      { name: 'run_command', args: { CommandLine: 'whoami' } },
      { name: 'write_file', args: { Path: path.join(allowedDir, 'x.txt'), Content: 'hi' } },
      { name: 'edit_file', args: { Path: path.join(allowedDir, 'readme.txt') } },
      { name: 'run_workflow', args: { Script: 'print(1)' } },
      { name: 'swarm', args: { action: 'add', name: 'x' } },
      { name: 'send_message', args: { Recipient: 'a', Message: 'b' } },
      { name: 'define_subagent', args: { Name: 'w', EnableWriteTools: true } },
      { name: 'invoke_subagent', args: { TypeName: 'self', Role: 'x', Prompt: 'y' } },
      { name: 'call_mcp_tool', args: { ServerName: 'tri-agent-hub', ToolName: 'agent_run', Arguments: {} } },
      { name: 'call_mcp_tool', args: { ServerName: 'tri-agent-hub', ToolName: 'daemon_stop', Arguments: {} } },
      { name: 'call_mcp_tool', args: { ServerName: 'other-mcp', ToolName: 'hub_reply', Arguments: {} } },
    ]) {
      const r = hookRunner.evaluatePreToolUse(
        { conversationId: 'child-subagent-99', rootConversationId: convId, toolCall: badCall },
        { leaseStore, auditPath }
      );
      assert.equal(r.decision, 'deny', `Expected deny for ${badCall.name}`);
    }

    // 7. Allowed housekeeping + exact call_mcp_tool allowlist
    assert.equal(
      hookRunner.evaluatePreToolUse(
        { conversationId: convId, toolCall: { name: 'update_focus', args: { focus: 'Reading' } } },
        { leaseStore, auditPath }
      ).decision,
      'allow'
    );
    for (const okTool of ['hub_reply', 'hub_status', 'thread_read']) {
      assert.equal(
        hookRunner.evaluatePreToolUse(
          {
            conversationId: convId,
            toolCall: { name: 'call_mcp_tool', args: { ServerName: 'tri-agent-hub', ToolName: okTool, Arguments: {} } },
          },
          { leaseStore, auditPath }
        ).decision,
        'allow'
      );
    }

    // 8. Canonicalized Windows path jail + secret denylist + protected repo guard
    assert.equal(
      hookRunner.evaluatePreToolUse(
        { conversationId: convId, toolCall: { name: 'read_file', args: { Path: path.join(allowedDir, 'readme.txt') } } },
        { leaseStore, auditPath }
      ).decision,
      'allow'
    );
    for (const blockedPath of [
      path.join(allowedDir, '.env'),
      path.join(allowedDir, '.git', 'config'),
      path.join(allowedDir, 'cookies-export.json'),
      path.join(allowedDir, 'private.pem'),
      path.join(allowedDir, '..', 'outside-ws', 'secret.txt'),
      `\\\\?\\${path.join(outsideDir, 'secret.txt')}`,
      '\\\\evil-server\\share\\file.txt',
      path.join(REPO, 'package.json'),
    ]) {
      const r = hookRunner.evaluatePreToolUse(
        { conversationId: convId, toolCall: { name: 'read_file', args: { Path: blockedPath } } },
        { leaseStore, auditPath }
      );
      assert.equal(r.decision, 'deny', `Expected deny for blocked path ${blockedPath}`);
    }

    // 9. Stop hook: ignores child subagent & non-fullyIdle, clears on fullyIdle:true + captures transcript fallback
    const transcriptFile = path.join(hookDataDir, 'transcript_full.jsonl');
    fs.writeFileSync(
      transcriptFile,
      `${JSON.stringify({ role: 'assistant', text: 'Fallback reply from transcript' })}\n`,
      'utf8'
    );
    hookRunner.evaluateStop(
      { conversationId: 'child-1', rootConversationId: convId, fullyIdle: true, transcriptPath: transcriptFile },
      { leaseStore, fallbackPath, auditPath }
    );
    assert.ok(leaseStore.getActiveLease({ conversationId: convId }), 'child stop must not clear root lease');

    hookRunner.evaluateStop(
      { conversationId: convId, rootConversationId: convId, fullyIdle: false, transcriptPath: transcriptFile },
      { leaseStore, fallbackPath, auditPath }
    );
    assert.ok(leaseStore.getActiveLease({ conversationId: convId }), 'fullyIdle:false must not clear lease');

    hookRunner.evaluateStop(
      { conversationId: convId, rootConversationId: convId, fullyIdle: true, transcriptPath: transcriptFile },
      { leaseStore, fallbackPath, auditPath }
    );
    assert.equal(leaseStore.getActiveLease({ conversationId: convId }), null);
    const fb = JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
    assert.equal(fb.items.length, 1);
    assert.equal(fb.items[0].text, 'Fallback reply from transcript');

    // 10. Real space-free hook-runner.cmd install + exact cmd.exe /c <500ms self-test (BUG-013)
    const cmdPath = path.join(hookDataDir, 'bin', 'hook-runner.cmd');
    const installed = installer.installHookRunnerWrapper({ cmdPath, hooksMetaPath });
    assert.equal(installed.ok, true);
    assert.equal(/\s/.test(installed.cmdPath), false);
    const selfTest = installer.runHookRunnerSelfTest({
      cmdPath: installed.cmdPath,
      dataDir: hookDataDir,
      maxLatencyMs: 500,
    });
    assert.equal(selfTest.ok, true, `cmd.exe /c hook self-test failed: ${JSON.stringify(selfTest)}`);
    assert.equal(selfTest.checks.ownerAllowed, true);
    assert.equal(selfTest.checks.untrustedDenied, true);
    assert.equal(selfTest.checks.malformedFailClosed, true);
  } finally {
    fs.rmSync(hookDataDir, { recursive: true, force: true });
  }
});

test('Stage 2: bridge-relay staged-disabled guard, agentapi args/env hygiene, named-pipe SUPERSEDE, and parent watchdog', async () => {
  const relayMod = await import('../src/sidecar/bridge-relay.mjs');
  const { BridgeWalStore, writeHooksMeta } = await import('../src/hub/wal.mjs');

  // 1. Staged-disabled invariant: plugin.json disabled:true, sidecar.json snake_case & never auto-enabled, zero internal LS RPCs
  const pluginJson = JSON.parse(fs.readFileSync(path.join(REPO, 'plugin/tri-agent-hub/plugin.json'), 'utf8'));
  assert.equal(pluginJson.disabled, true, 'staged plugin must declare disabled: true');
  const sidecarJson = JSON.parse(
    fs.readFileSync(path.join(REPO, 'plugin/tri-agent-hub/sidecars/bridge-relay/sidecar.json'), 'utf8')
  );
  assert.equal(sidecarJson.restart_policy, 'always');
  assert.equal(sidecarJson.enabled, undefined, 'sidecar.json must never self-enable');
  for (const rel of ['src/sidecar/bridge-relay.mjs', 'src/hooks/hook-runner.mjs', 'src/hooks/installer.mjs', 'src/gemini/watcher.mjs']) {
    const src = fs.readFileSync(path.join(REPO, rel), 'utf8');
    assert.equal(src.includes('ManageSidecar'), false, `${rel} must never invoke ManageSidecar`);
    assert.equal(src.includes('JetboxWriteState'), false, `${rel} must never invoke JetboxWriteState`);
    assert.equal(src.includes('SendAgentMessage'), false, `${rel} must never invoke internal LS RPC SendAgentMessage`);
  }

  // 2. agentapi args & env scrubbing (NO --as-user, proxies scrubbed, cross-project session vars unset)
  const args = relayMod.buildAgentApiSendArgs({
    conversationId: 'conv-target-1',
    content: 'Line 1\nLine 2',
    title: 'Inbound Test',
  });
  assert.equal(args.includes('--as-user'), false);
  assert.equal(args[0], 'agentapi');
  assert.equal(args[1], 'send-message');
  assert.equal(args[args.length - 2], 'conv-target-1');
  assert.equal(args[args.length - 1], 'Line 1\nLine 2');

  const env = relayMod.buildAgentApiEnv({
    baseEnv: {
      http_proxy: 'http://127.0.0.1:8888',
      HTTPS_PROXY: 'http://127.0.0.1:8888',
      ANTIGRAVITY_CONVERSATION_ID: 'caller-conv',
      ANTIGRAVITY_SOURCE_METADATA: 'meta',
      ANTIGRAVITY_TRAJECTORY_ID: 'traj',
    },
    projectId: 'proj-target-9',
  });
  assert.equal(env.http_proxy, undefined);
  assert.equal(env.HTTPS_PROXY, undefined);
  assert.equal(env.ANTIGRAVITY_CONVERSATION_ID, undefined);
  assert.equal(env.ANTIGRAVITY_SOURCE_METADATA, undefined);
  assert.equal(env.ANTIGRAVITY_TRAJECTORY_ID, undefined);
  assert.equal(env.ANTIGRAVITY_PROJECT_ID, 'proj-target-9');
  assert.ok(env.NO_PROXY.includes('127.0.0.1'));

  // 3. Named-pipe SUPERSEDE handoff + parent watchdog
  const pipeName = process.platform === 'win32'
    ? `\\\\.\\pipe\\tri-agent-relay-test-${process.pid}-${Date.now()}`
    : path.join(tmpDataDir, `relay-${Date.now()}.sock`);
  const wal = new BridgeWalStore({ filePath: path.join(tmpDataDir, 'state', 'relay-wal.json') });
  const hooksMetaPath = path.join(tmpDataDir, 'state', 'relay-hooks-meta.json');
  const auditPath = path.join(tmpDataDir, 'logs', 'relay-audit.jsonl');
  writeHooksMeta({ hooksInstalledAt: '2026-12-26T12:00:00.000Z' }, hooksMetaPath);

  const relayA = new relayMod.BridgeRelay({
    pipeName,
    flushMs: 0,
    wal,
    hooksMetaPath,
    auditPath,
  });
  const relayB = new relayMod.BridgeRelay({
    pipeName,
    flushMs: 0,
    wal,
    hooksMetaPath,
    auditPath,
    agentApiExe: process.execPath,
    selfTestImpl: () => ({ ok: true }),
    spawnImpl: (_exe, spawnArgs, spawnOpts) => {
      assert.equal(spawnOpts.shell, false);
      assert.equal(spawnArgs.includes('--as-user'), false);
      return { status: 0, stdout: 'sent ok', stderr: '' };
    },
  });

  try {
    await relayA.start();
    const pingA = await relayMod.sendPipeCommand(pipeName, { type: 'PING' });
    assert.equal(pingA.ok, true);

    const startB = await relayB.start();
    assert.equal(startB.supersededPrevious, true);
    assert.equal(relayA.running, false);
    assert.ok(String(relayA.stats.stopReason).startsWith('superseded_by_'));

    const pingB = await relayMod.sendPipeCommand(pipeName, { type: 'PING' });
    assert.equal(pingB.ok, true);

    // Pre-dispatch EDGE-010 gate rejects pre-hook conversation; valid entry dispatches cleanly
    const eOld = wal.enqueue({
      correlationId: 'corr-relay-old',
      threadId: 't1',
      anchorId: 'a1',
      conversationId: 'c-old',
      hopCount: 1,
      maxHops: 6,
      body: 'hi',
      wakeMessage: 'wake old',
    }).entry;
    const blocked = await relayB.dispatchEntry(eOld, { conversationCreateTime: '2026-12-20T00:00:00.000Z' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, 'CONVERSATION_PREDATES_HOOKS');

    const eGood = wal.enqueue({
      correlationId: 'corr-relay-good',
      threadId: 't1',
      anchorId: 'a2',
      conversationId: 'c-good',
      projectId: 'p-good',
      hopCount: 1,
      maxHops: 6,
      body: 'hi',
      wakeMessage: 'wake good',
    }).entry;
    const sent = await relayB.dispatchEntry(eGood, { conversationCreateTime: '2026-12-26T14:00:00.000Z' });
    assert.equal(sent.ok, true);
    assert.equal(wal.getById(eGood.id).state, 'dispatched');
    assert.equal(wal.getById(eGood.id).deliveryInDoubt, false);
  } finally {
    await relayA.stop('test_cleanup');
    await relayB.stop('test_cleanup');
  }

  // 4. Parent LS watchdog triggers clean exit when parentPid is dead
  const watchdogPipe = process.platform === 'win32'
    ? `\\\\.\\pipe\\tri-agent-relay-wd-${process.pid}-${Date.now()}`
    : path.join(tmpDataDir, `relay-wd-${Date.now()}.sock`);
  let exitedReason = null;
  const relayWd = new relayMod.BridgeRelay({
    pipeName: watchdogPipe,
    parentPid: 99999999,
    watchdogMs: 50,
    flushMs: 0,
    wal,
    hooksMetaPath,
    auditPath,
    onExit: (r) => { exitedReason = r; },
  });
  await relayWd.start();
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(exitedReason, 'parent_ls_exited');
  assert.equal(relayWd.running, false);
});

test('Stage 2: MCP stdio exposes 13 tools (hub_reply + daemon_stop), verifies extra._meta lease ownership, /v1/audit, and 6-step daemon_stop', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');

  const stage2DataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tri-hub-s2-mcp-'));
  const hubPort = String(47850 + Math.floor(Math.random() * 500));
  const env = {
    ...process.env,
    TRI_AGENT_DATA_DIR: stage2DataDir,
    TRI_AGENT_HUB_PORT: hubPort,
    TRI_AGENT_IDLE_SHUTDOWN_MS: '0',
    GEMINI_CDP_PORT: '19344',
  };

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(REPO, 'bin/mcp-shim.mjs'), '--caller=stage2-test'],
    env,
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stage2-mcp-test', version: '0.2.0' });

  try {
    await client.connect(transport);
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name);
    assert.equal(names.length, 13, `Expected 13 MCP tools, got ${names.length}: ${names.join(', ')}`);
    assert.ok(names.includes('hub_reply'));
    assert.ok(names.includes('daemon_stop'));

    // Warm up hub via hub_status and confirm chrome default + watcher + codeStaleness
    const statusRes = await client.callTool({ name: 'hub_status', arguments: {} });
    const statusJson = JSON.parse(statusRes.content[0].text);
    assert.equal(statusJson.ok, true);
    assert.equal(statusJson.config.geminiBrowser, 'chrome');
    assert.equal(statusJson.watcher.running, false);
    assert.equal(statusJson.codeStaleness.stale, false);

    // Seed & arm an active inbound lease for conv-s2-owner
    const token = fs.readFileSync(path.join(stage2DataDir, 'run', 'hub.token'), 'utf8').trim();
    const info = JSON.parse(fs.readFileSync(path.join(stage2DataDir, 'run', 'hub.json'), 'utf8'));
    const baseUrl = `http://127.0.0.1:${info.port}`;
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const pendRes = await fetch(`${baseUrl}/v1/lease/inbound/pending`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        conversationId: 'conv-s2-owner',
        correlationId: 'corr-s2-mcp-1',
        threadId: '819ad4b8408fa813',
        hopCount: 1,
        maxHops: 6,
      }),
    });
    assert.equal(pendRes.status, 200);
    const armRes = await fetch(`${baseUrl}/v1/lease/inbound/arm`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ conversationId: 'conv-s2-owner', correlationId: 'corr-s2-mcp-1' }),
    });
    assert.equal(armRes.status, 200);

    // Call hub_reply via MCP with WRONG correlationId in same conversation -> 403 LEASE_CORRELATION_MISMATCH
    const badReply = await client.callTool({
      name: 'hub_reply',
      arguments: { correlationId: 'corr-spoofed', message: 'spoof', dryRun: true },
      _meta: { 'antigravity.google/conversation_id': 'conv-s2-owner' },
    });
    assert.equal(badReply.isError, true);
    assert.ok(badReply.content[0].text.includes('LEASE_CORRELATION_MISMATCH'));

    // Call hub_reply via MCP with matching _meta conversation_id & correlationId (dryRun) -> ok:true
    const goodReply = await client.callTool({
      name: 'hub_reply',
      arguments: { correlationId: 'corr-s2-mcp-1', message: 'Stage 2 reply ok', dryRun: true },
      _meta: { 'antigravity.google/conversation_id': 'conv-s2-owner' },
    });
    assert.equal(goodReply.isError, false);
    const replyData = JSON.parse(goodReply.content[0].text);
    assert.equal(replyData.ok, true);
    assert.equal(replyData.threadId, '819ad4b8408fa813');
    assert.equal(replyData.conversationId, 'conv-s2-owner');

    // Verify /v1/audit returns recorded events
    const auditResp = await fetch(`${baseUrl}/v1/audit?correlationId=corr-s2-mcp-1`, { headers: authHeaders });
    const auditJson = await auditResp.json();
    assert.equal(auditJson.ok, true);
    assert.ok(auditJson.events.some((e) => e.type === 'hub_reply_dry_run'));

    // Call daemon_stop via MCP -> 6-step teardown response & hub daemon exits cleanly
    const stopRes = await client.callTool({
      name: 'daemon_stop',
      arguments: { stopBrowser: false },
    });
    assert.equal(stopRes.isError, false);
    const stopJson = JSON.parse(stopRes.content[0].text);
    assert.equal(stopJson.ok, true);
    assert.equal(stopJson.shuttingDown, true);
    assert.equal(stopJson.teardown.watcherStopped, true);

    await new Promise((r) => setTimeout(r, 250));
    assert.equal(fs.existsSync(path.join(stage2DataDir, 'run', 'hub.json')), false);
  } finally {
    await client.close().catch(() => {});
    fs.rmSync(stage2DataDir, { recursive: true, force: true });
  }
});
