#!/usr/bin/env node
import { ensureHubRunning, getHubHealth, hubRequest, stopHubDaemon } from '../src/hub/client.mjs';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function print(obj) {
  console.log(JSON.stringify(obj, null, 2));
}

const { positionals, flags } = parseArgs(process.argv.slice(2));
const cmd = positionals[0] || 'status';

try {
  if (cmd === 'daemon') {
    const sub = positionals[1] || 'status';
    if (sub === 'start') {
      print(await ensureHubRunning());
    } else if (sub === 'stop') {
      print(await stopHubDaemon());
    } else {
      print((await getHubHealth()) || { ok: false, running: false });
    }
  } else if (cmd === 'status') {
    print(await hubRequest('/v1/status', { timeoutMs: 20000 }));
  } else if (cmd === 'lease') {
    if (!process.env.ANTIGRAVITY_LS_ADDRESS || !process.env.ANTIGRAVITY_CSRF_TOKEN) {
      throw new Error('ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN must be set in env.');
    }
    print(
      await hubRequest('/v1/lease/antigravity', {
        method: 'POST',
        body: {
          lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS,
          csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
          defaultProjectId: process.env.ANTIGRAVITY_PROJECT_ID || null,
          appDataDir: process.env.ANTIGRAVITY_APP_DATA_DIR || null,
          pid: process.pid,
        },
      })
    );
  } else if (cmd === 'run') {
    const target = flags.target || positionals[1];
    const prompt = flags.prompt || positionals[2];
    const waitMs = flags.wait ? Number(flags.wait) : 25000;
    const body = {
      target,
      prompt,
      threadId: flags.thread || undefined,
      projectId: flags.project || undefined,
      cwd: flags.cwd || undefined,
      model: flags.model || undefined,
      thinkingLevel: flags.thinking || undefined,
      deepResearch: Boolean(flags['deep-research']),
      attachments: flags.attach ? [flags.attach] : undefined,
      allowWrite: Boolean(flags['allow-write']),
      readOnlyPrefix: flags['no-readonly-prefix'] ? false : true,
      waitMs,
    };
    print(
      await hubRequest('/v1/run', {
        method: 'POST',
        body,
        timeoutMs: Math.max(30000, waitMs + 15000),
      })
    );
  } else if (cmd === 'poll') {
    const jobId = positionals[1] || flags.job;
    const waitMs = flags.wait ? Number(flags.wait) : 25000;
    print(
      await hubRequest(`/v1/jobs/${encodeURIComponent(jobId)}?waitMs=${waitMs}`, {
        timeoutMs: Math.max(30000, waitMs + 15000),
      })
    );
  } else if (cmd === 'cancel') {
    const jobId = positionals[1] || flags.job;
    print(await hubRequest(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }));
  } else if (cmd === 'threads') {
    const qs = new URLSearchParams();
    if (flags.target) qs.set('target', flags.target);
    if (flags.limit) qs.set('limit', String(flags.limit));
    print(await hubRequest(`/v1/threads?${qs.toString()}`));
  } else if (cmd === 'read') {
    const target = flags.target || positionals[1];
    const threadId = flags.thread || positionals[2];
    const lastN = flags.last || '10';
    const qs = new URLSearchParams({ target, threadId, lastN: String(lastN) });
    print(await hubRequest(`/v1/threads/read?${qs.toString()}`));
  } else if (cmd === 'rename') {
    const target = flags.target || positionals[1];
    const threadId = flags.thread || positionals[2];
    const title = flags.title || positionals[3];
    print(
      await hubRequest('/v1/threads/rename', {
        method: 'POST',
        body: { target, threadId, title },
      })
    );
  } else {
    console.error(
      'Usage: tri-agent <status|daemon start|stop|status|lease|run|poll|cancel|threads|read|rename>'
    );
    process.exit(1);
  }
} catch (err) {
  console.error(JSON.stringify({ error: err.message, code: err.code || 'ERROR' }, null, 2));
  process.exit(1);
}
