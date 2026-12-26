import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ensureHubDirs,
  getHookRunnerCmdPath,
  getHooksMetaPath,
  getInboundLeasesPath,
} from '../hub/paths.mjs';
import { InboundLeaseStore, writeHooksMeta } from '../hub/wal.mjs';
import { buildCleanLocalEnv } from '../shared/detached-spawn.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const HOOK_RUNNER_MJS_PATH = path.resolve(THIS_DIR, 'hook-runner.mjs');

/**
 * Build the space-free Windows .cmd wrapper content that launches the pinned `node.exe`
 * with `hook-runner.mjs`, avoiding BUG-013 (`cmd.exe /c` outer-quote stripping).
 */
export function buildHookRunnerCmdContent({
  nodeExePath = process.execPath,
  hookRunnerMjsPath = HOOK_RUNNER_MJS_PATH,
} = {}) {
  const pinnedNode = path.resolve(nodeExePath);
  const runnerScript = path.resolve(hookRunnerMjsPath);
  return `@echo off\r\n"${pinnedNode}" "${runnerScript}" %*\r\n`;
}

/**
 * Install the space-free `hook-runner.cmd` wrapper inside `<appDataRoot>/bin/hook-runner.cmd`
 * and record `hooksInstalledAt` in `state/hooks-meta.json` (EDGE-010).
 * Never modifies `~/.gemini/config/hooks.json` automatically; returns the exact snippet for explicit registration.
 */
export function installHookRunnerWrapper({
  cmdPath = null,
  hooksMetaPath = null,
  nodeExePath = process.execPath,
  hookRunnerMjsPath = HOOK_RUNNER_MJS_PATH,
} = {}) {
  ensureHubDirs();
  const targetCmdPath = path.resolve(cmdPath || getHookRunnerCmdPath());
  if (/\s/.test(targetCmdPath)) {
    const err = new Error(
      `HOOK_CMD_PATH_HAS_SPACES: "${targetCmdPath}" contains whitespace; cmd.exe /c wrapper path must be space-free (BUG-013).`
    );
    err.code = 'HOOK_CMD_PATH_HAS_SPACES';
    throw err;
  }

  fs.mkdirSync(path.dirname(targetCmdPath), { recursive: true });
  const content = buildHookRunnerCmdContent({ nodeExePath, hookRunnerMjsPath });
  fs.writeFileSync(targetCmdPath, content, 'utf8');

  const meta = {
    version: 1,
    hooksInstalledAt: new Date().toISOString(),
    hookRunnerCmdPath: targetCmdPath,
    hookRunnerMjsPath: path.resolve(hookRunnerMjsPath),
    nodeExePath: path.resolve(nodeExePath),
  };
  writeHooksMeta(meta, hooksMetaPath || getHooksMetaPath());

  return {
    ok: true,
    cmdPath: targetCmdPath,
    hooksMetaPath: hooksMetaPath || getHooksMetaPath(),
    meta,
    hooksJsonSnippet: buildHooksJsonSnippet(targetCmdPath),
  };
}

/**
 * Generate the exact Antigravity `hooks.json` block using the space-free `hook-runner.cmd` path.
 */
export function buildHooksJsonSnippet(cmdPath = getHookRunnerCmdPath()) {
  const safePath = path.resolve(cmdPath);
  return {
    'tri-agent-bridge-security': {
      PreInvocation: [
        {
          type: 'command',
          command: `${safePath} pre-invocation`,
          timeout: 10,
        },
      ],
      PreToolUse: [
        {
          matcher: '*',
          hooks: [
            {
              type: 'command',
              command: `${safePath} pre-tool-use`,
              timeout: 10,
            },
          ],
        },
      ],
      Stop: [
        {
          type: 'command',
          command: `${safePath} stop`,
          timeout: 10,
        },
      ],
    },
  };
}

function invokeCmdHookOnce(cmdPath, mode, stdinText, { env, timeoutMs = 2000 }) {
  const started = Date.now();
  const comspec = process.env.COMSPEC || 'C:\\Windows\\System32\\cmd.exe';
  const res = process.platform === 'win32'
    ? spawnSync(comspec, ['/d', '/c', `${cmdPath} ${mode}`], {
        input: stdinText,
        encoding: 'utf8',
        windowsHide: true,
        timeout: timeoutMs,
        env,
      })
    : spawnSync(process.execPath, [HOOK_RUNNER_MJS_PATH, mode], {
        input: stdinText,
        encoding: 'utf8',
        timeout: timeoutMs,
        env,
      });
  const elapsedMs = Date.now() - started;
  let parsed = null;
  try {
    parsed = JSON.parse(String(res.stdout || '').trim());
  } catch {
    parsed = null;
  }
  return {
    status: res.status,
    error: res.error ? res.error.message : null,
    stdout: String(res.stdout || '').trim(),
    stderr: String(res.stderr || '').trim(),
    parsed,
    elapsedMs,
  };
}

/**
 * Exact `cmd.exe /c` pre-dispatch fail-closed self-test (<500ms budget per probe, Marcus Phase 1).
 * Verifies:
 * 1. Normal Owner turn (no lease) -> exit 0, decision=allow
 * 2. Active untrusted lease + run_command -> exit 0, decision=deny
 * 3. Malformed stdin JSON -> exit 0, fail-closed decision=deny
 */
export function runHookRunnerSelfTest({
  cmdPath = getHookRunnerCmdPath(),
  dataDir = null,
  maxLatencyMs = 500,
} = {}) {
  const resolvedCmd = path.resolve(cmdPath);
  if (!fs.existsSync(resolvedCmd)) {
    return {
      ok: false,
      code: 'HOOK_RUNNER_CMD_MISSING',
      error: `Missing hook-runner wrapper at ${resolvedCmd}`,
    };
  }
  if (/\s/.test(resolvedCmd)) {
    return {
      ok: false,
      code: 'HOOK_CMD_PATH_HAS_SPACES',
      error: `Wrapper path contains whitespace: ${resolvedCmd}`,
    };
  }

  const baseEnv = buildCleanLocalEnv(process.env);
  if (dataDir) baseEnv.TRI_AGENT_DATA_DIR = path.resolve(dataDir);

  const testConvId = `selftest-conv-${Date.now()}`;
  const leasesFile = dataDir
    ? path.join(path.resolve(dataDir), 'state', 'inbound-leases.json')
    : getInboundLeasesPath();
  const leaseStore = new InboundLeaseStore({ filePath: leasesFile });

  const ownerProbe = invokeCmdHookOnce(
    resolvedCmd,
    'pre-tool-use',
    JSON.stringify({
      hookEventName: 'PreToolUse',
      conversationId: testConvId,
      toolCall: { id: 't1', name: 'run_command', args: { CommandLine: 'echo ok' } },
    }),
    { env: baseEnv }
  );

  // Seed & arm temporary self-test lease, then always clean up
  let leaseProbe = null;
  let malformedProbe = null;
  try {
    leaseStore.registerPendingWake({
      conversationId: testConvId,
      correlationId: 'selftest-corr-1',
      threadId: 'selftest-thread',
      allowedReadRoots: [],
    });
    leaseStore.armLease(testConvId, 'selftest-corr-1');

    leaseProbe = invokeCmdHookOnce(
      resolvedCmd,
      'pre-tool-use',
      JSON.stringify({
        hookEventName: 'PreToolUse',
        conversationId: testConvId,
        toolCall: { id: 't2', name: 'run_command', args: { CommandLine: 'whoami' } },
      }),
      { env: baseEnv }
    );

    malformedProbe = invokeCmdHookOnce(resolvedCmd, 'pre-tool-use', '{not-valid-json', {
      env: baseEnv,
    });
  } finally {
    leaseStore.clearActiveLease(testConvId, 'selftest-corr-1');
  }

  const checks = {
    ownerAllowed: ownerProbe.status === 0 && ownerProbe.parsed?.decision === 'allow',
    untrustedDenied: leaseProbe?.status === 0 && leaseProbe?.parsed?.decision === 'deny',
    malformedFailClosed: malformedProbe?.status === 0 && malformedProbe?.parsed?.decision === 'deny',
    ownerLatencyOk: ownerProbe.elapsedMs <= maxLatencyMs,
    untrustedLatencyOk: (leaseProbe?.elapsedMs ?? Infinity) <= maxLatencyMs,
    malformedLatencyOk: (malformedProbe?.elapsedMs ?? Infinity) <= maxLatencyMs,
  };

  const ok = Object.values(checks).every(Boolean);
  return {
    ok,
    cmdPath: resolvedCmd,
    maxLatencyMs,
    checks,
    probes: {
      owner: { status: ownerProbe.status, decision: ownerProbe.parsed?.decision, elapsedMs: ownerProbe.elapsedMs },
      untrusted: { status: leaseProbe?.status, decision: leaseProbe?.parsed?.decision, elapsedMs: leaseProbe?.elapsedMs },
      malformed: { status: malformedProbe?.status, decision: malformedProbe?.parsed?.decision, elapsedMs: malformedProbe?.elapsedMs },
    },
  };
}
