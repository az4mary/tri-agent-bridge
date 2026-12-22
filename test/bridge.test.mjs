import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');

// Isolate lock/daemon state into a temp directory before importing store/paths
const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tri-agent-test-'));
process.env.TRI_AGENT_DATA_DIR = tmpDataDir;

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

  const shimSrc = fs.readFileSync(path.join(REPO, 'bin/mcp-shim.mjs'), 'utf8');
  assert.ok(shimSrc.includes("thinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional()"));
  assert.ok(shimSrc.includes("initiatorThinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional()"));
  assert.ok(shimSrc.includes('args.waitMs ?? 25000'));
  assert.ok(shimSrc.includes('defaultPeerCwd: z.string().optional()'));

  const hubdSrc = fs.readFileSync(path.join(REPO, 'bin/tri-agent-hubd.mjs'), 'utf8');
  assert.ok(hubdSrc.includes('defaultPeerCwd: body.defaultPeerCwd ?? body.cwd'));

  const gemAdapterSrc = fs.readFileSync(path.join(REPO, 'src/hub/adapters/gemini.mjs'), 'utf8');
  assert.ok(gemAdapterSrc.includes('available: Boolean(daemon?.running)'));
  assert.ok(gemAdapterSrc.includes('if (nativeId && !threadId)'));
  assert.ok(gemAdapterSrc.includes('nativeId: nativeId || null'));

  const storeSrc = fs.readFileSync(path.join(REPO, 'src/gemini/store.mjs'), 'utf8');
  assert.ok(storeSrc.includes("return err?.code === 'EPERM';"));

  const browserSrc = fs.readFileSync(path.join(REPO, 'src/gemini/browser.mjs'), 'utf8');
  assert.ok(browserSrc.includes('spawnDetachedProcess'));

  const clientSrc = fs.readFileSync(path.join(REPO, 'src/hub/client.mjs'), 'utf8');
  assert.ok(clientSrc.includes('spawnDetachedProcess'));
});
