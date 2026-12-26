#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { hubRequest } from '../src/hub/client.mjs';

function parseCaller(argv) {
  for (const arg of argv) {
    if (arg.startsWith('--caller=')) return arg.slice('--caller='.length).trim();
  }
  return 'unknown';
}

const caller = parseCaller(process.argv.slice(2));

async function pushAntigravityLeaseIfAvailable() {
  const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddress || !csrfToken) return;
  try {
    await hubRequest('/v1/lease/antigravity', {
      method: 'POST',
      caller,
      timeoutMs: 10000,
      body: {
        lsAddress,
        csrfToken,
        defaultProjectId: process.env.ANTIGRAVITY_PROJECT_ID || null,
        appDataDir: process.env.ANTIGRAVITY_APP_DATA_DIR || null,
        pid: process.pid,
      },
    });
  } catch (err) {
    console.error(`[tri-agent-mcp] lease push failed: ${err.message}`);
  }
}

function asToolResult(data, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
    isError,
  };
}

const server = new McpServer({
  name: 'tri-agent-hub',
  version: '0.1.0',
});

server.tool(
  'hub_status',
  'Check health and connection status of Antigravity Desktop, Codex Desktop, Gemini Web, and active jobs.',
  {},
  async () => {
    try {
      const data = await hubRequest('/v1/status', { caller, timeoutMs: 15000 });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'agent_run',
  'Start or continue a turn on codex, antigravity, or gemini. Fast turns return completed inline; long turns return status="running" with jobId for job_poll. Antigravity exact model IDs include gemini-4-neon-{low,medium,high,xhigh}, gemini-4-carbon-*, gemini-4-hydrogen-*, gemini-helium-*, gemini-3.5-flash-lite, gemini-3.8-flash-tiered, claude-{opus,sonnet}-5-5-*.',
  {
    target: z.enum(['codex', 'antigravity', 'gemini']),
    prompt: z.string().min(1),
    threadId: z.string().optional(),
    projectId: z.string().optional(),
    cwd: z.string().optional(),
    model: z.string().optional(),
    thinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional(),
    deepResearch: z.boolean().optional(),
    attachments: z.array(z.string()).optional(),
    mediaDir: z.string().optional(),
    allowWrite: z.boolean().optional().default(false),
    readOnlyPrefix: z.boolean().optional().default(true),
    allowSelf: z.boolean().optional().default(false),
    waitMs: z.number().int().min(0).max(45000).optional().default(25000),
    trace: z
      .object({
        traceId: z.string(),
        hopCount: z.number().int().min(0),
        maxHops: z.number().int().min(1).max(10).optional(),
      })
      .optional(),
  },
  async (args) => {
    try {
      const data = await hubRequest('/v1/run', {
        method: 'POST',
        caller,
        body: args,
        timeoutMs: Math.max(30000, (args.waitMs ?? 25000) + 15000),
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'job_poll',
  'Long-poll a running tri-agent job until it completes or waitMs elapses.',
  {
    jobId: z.string().min(1),
    waitMs: z.number().int().min(0).max(45000).optional().default(25000),
  },
  async ({ jobId, waitMs }) => {
    try {
      const data = await hubRequest(
        `/v1/jobs/${encodeURIComponent(jobId)}?waitMs=${encodeURIComponent(waitMs)}`,
        {
          caller,
          timeoutMs: Math.max(30000, waitMs + 15000),
        }
      );
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'job_cancel',
  'Cancel a running tri-agent job.',
  {
    jobId: z.string().min(1),
  },
  async ({ jobId }) => {
    try {
      const data = await hubRequest(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
        caller,
        timeoutMs: 15000,
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'thread_list',
  'List recent threads across one or all agents (codex, antigravity, gemini).',
  {
    target: z.enum(['codex', 'antigravity', 'gemini']).optional(),
    limit: z.number().int().min(1).max(100).optional().default(20),
  },
  async ({ target, limit }) => {
    try {
      const qs = new URLSearchParams();
      if (target) qs.set('target', target);
      qs.set('limit', String(limit));
      const data = await hubRequest(`/v1/threads?${qs.toString()}`, {
        caller,
        timeoutMs: 30000,
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'thread_read',
  'Read normalized Markdown history of a thread on codex, antigravity, or gemini.',
  {
    target: z.enum(['codex', 'antigravity', 'gemini']),
    threadId: z.string().min(1),
    lastN: z.number().int().min(1).max(100).optional().default(10),
  },
  async ({ target, threadId, lastN }) => {
    try {
      const qs = new URLSearchParams({ target, threadId, lastN: String(lastN) });
      const data = await hubRequest(`/v1/threads/read?${qs.toString()}`, {
        caller,
        timeoutMs: 30000,
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'thread_rename',
  'Rename a thread in the hub registry and natively when supported (Codex, Antigravity).',
  {
    target: z.enum(['codex', 'antigravity', 'gemini']),
    threadId: z.string().min(1),
    title: z.string().min(1),
  },
  async ({ target, threadId, title }) => {
    try {
      const data = await hubRequest('/v1/threads/rename', {
        method: 'POST',
        caller,
        body: { target, threadId, title },
        timeoutMs: 20000,
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'broker_start',
  'Start an autonomous envelope broker session where an initiator (default gemini) emits <<TRI_AGENT_CALL ...>> envelopes auto-dispatched to peer agents until <<TRI_AGENT_DONE>>.',
  {
    initialPrompt: z.string().min(1),
    initiator: z.enum(['codex', 'antigravity', 'gemini']).optional().default('gemini'),
    initiatorThreadId: z.string().optional(),
    initiatorModel: z.string().optional(),
    initiatorThinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional(),
    defaultPeerTarget: z.enum(['codex', 'antigravity', 'gemini']).optional(),
    defaultPeerThreadId: z.string().optional(),
    defaultPeerModel: z.string().optional(),
    defaultPeerProjectId: z.string().optional(),
    defaultPeerCwd: z.string().optional(),
    maxTurns: z.number().int().min(1).max(50).optional().default(6),
    allowWrite: z.boolean().optional().default(false),
    waitMs: z.number().int().min(0).max(45000).optional().default(0),
  },
  async (args) => {
    try {
      const data = await hubRequest('/v1/broker/start', {
        method: 'POST',
        caller,
        body: args,
        timeoutMs: Math.max(30000, (args.waitMs || 0) + 15000),
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'broker_status',
  'Get or long-poll status, progress, transcript, and finalAgreement of an autonomous broker session.',
  {
    sessionId: z.string().min(1),
    waitMs: z.number().int().min(0).max(45000).optional().default(0),
  },
  async ({ sessionId, waitMs }) => {
    try {
      const qs = waitMs ? `?waitMs=${encodeURIComponent(waitMs)}` : '';
      const data = await hubRequest(`/v1/broker/${encodeURIComponent(sessionId)}${qs}`, {
        caller,
        timeoutMs: Math.max(30000, waitMs + 15000),
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'broker_list',
  'List autonomous broker sessions.',
  {
    status: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  },
  async ({ status, limit }) => {
    try {
      const qs = new URLSearchParams();
      if (status) qs.set('status', status);
      if (limit) qs.set('limit', String(limit));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const data = await hubRequest(`/v1/broker${suffix}`, { caller, timeoutMs: 15000 });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'broker_cancel',
  'Cancel a running autonomous broker session.',
  {
    sessionId: z.string().min(1),
  },
  async ({ sessionId }) => {
    try {
      const data = await hubRequest(`/v1/broker/${encodeURIComponent(sessionId)}/cancel`, {
        method: 'POST',
        caller,
        timeoutMs: 15000,
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'hub_reply',
  'Reply back to the originating Gemini Web thread for an inbound bridged message using its exact correlationId (reads caller conversation identity from Antigravity MCP _meta).',
  {
    correlationId: z.string().min(1),
    message: z.string().min(1),
    threadId: z.string().optional(),
    model: z.string().optional(),
    thinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional(),
    dryRun: z.boolean().optional().default(false),
  },
  async (args, extra) => {
    try {
      const meta = extra?._meta || {};
      const conversationId = meta['antigravity.google/conversation_id'] || null;
      const rootConversationId = meta['antigravity.google/root_conversation_id'] || conversationId;
      const data = await hubRequest('/v1/reply', {
        method: 'POST',
        caller,
        body: {
          ...args,
          conversationId,
          rootConversationId,
        },
        timeoutMs: 120000,
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

server.tool(
  'daemon_stop',
  'Execute clean 6-step teardown: stop Gemini inbound watcher, cancel active jobs/brokers, close CDP pages and Chromium daemon (unlock + prune stale sessions), and shut down tri-agent-hubd.',
  {
    stopBrowser: z.boolean().optional().default(true),
    engine: z.enum(['chrome', 'brave']).optional(),
  },
  async ({ stopBrowser, engine }) => {
    try {
      const data = await hubRequest('/v1/daemon/stop', {
        method: 'POST',
        caller,
        body: { stopBrowser, engine },
        timeoutMs: 30000,
      });
      return asToolResult(data);
    } catch (err) {
      return asToolResult({ error: err.message, code: err.code || 'ERROR' }, true);
    }
  }
);

let heartbeatTimer = null;
if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
  pushAntigravityLeaseIfAvailable().catch(() => {});
  heartbeatTimer = setInterval(() => {
    pushAntigravityLeaseIfAvailable().catch(() => {});
  }, 30000);
  heartbeatTimer.unref?.();
}

const transport = new StdioServerTransport();
await server.connect(transport);
