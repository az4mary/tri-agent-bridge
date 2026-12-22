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
  assert.equal(driver.detectTransientGeminiError(''), null);
  assert.equal(
    driver.detectTransientGeminiError(
      'Confirmed PATCH-OK. Earlier you mentioned "I encountered an error doing what you asked." — that is now caught.'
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

  const clientSrc = fs.readFileSync(path.join(REPO, 'src/hub/client.mjs'), 'utf8');
  assert.ok(clientSrc.includes('spawnDetachedProcess'));
});
