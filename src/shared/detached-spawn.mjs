import { execFileSync, spawn } from 'node:child_process';

const PROXY_ENV_KEYS = [
  'http_proxy',
  'HTTP_PROXY',
  'https_proxy',
  'HTTPS_PROXY',
  'all_proxy',
  'ALL_PROXY',
];

function mergeNoProxy(existing) {
  const parts = String(existing || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const host of ['127.0.0.1', 'localhost', '::1']) {
    if (!parts.some((p) => p.toLowerCase() === host)) {
      parts.push(host);
    }
  }
  return parts.join(',');
}

/**
 * Return a shallow copy of env with outbound proxy vars removed and loopback
 * NO_PROXY enforced so Antigravity/system plugin proxies never hijack 127.0.0.1 IPC/CDP.
 */
export function buildCleanLocalEnv(baseEnv = process.env) {
  const env = { ...(baseEnv || {}) };
  for (const key of PROXY_ENV_KEYS) {
    delete env[key];
  }
  const noProxy = mergeNoProxy(env.NO_PROXY || env.no_proxy);
  env.NO_PROXY = noProxy;
  env.no_proxy = noProxy;
  return env;
}

/**
 * Scrub proxy env vars in-place for the current Node host process before loopback CDP/hub calls.
 */
export function scrubLoopbackProxyEnv(env = process.env) {
  if (!env || typeof env !== 'object') return env;
  for (const key of PROXY_ENV_KEYS) {
    if (key in env) delete env[key];
  }
  const noProxy = mergeNoProxy(env.NO_PROXY || env.no_proxy);
  env.NO_PROXY = noProxy;
  env.no_proxy = noProxy;
  return env;
}

/**
 * Quote a single argument for Windows CommandLine (CreateProcess / Win32_Process.Create).
 */
export function quoteWindowsArg(arg) {
  const s = String(arg);
  if (s.length === 0) return '""';
  if (!/[\s"&|<>^()]/.test(s)) return s;
  // Double backslashes immediately preceding a quote, and escape embedded quotes.
  return `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/**
 * Build a Windows CreateProcess command line string.
 */
export function buildWindowsCommandLine(command, args = []) {
  return [command, ...args].map(quoteWindowsArg).join(' ');
}

/**
 * Spawn a background daemon process detached from the caller's lifecycle.
 *
 * On Windows, `spawn(..., { detached: true })` can still be killed when a parent
 * PowerShell / shell tool runs inside a Job Object with KILL_ON_JOB_CLOSE.
 * Using WMI `Win32_Process.Create` starts the daemon outside the caller's Job Object
 * so Chromium CDP and `tri-agent-hubd` survive across short-lived shell calls.
 * Falls back cleanly to standard detached `spawn` if CIM creation is unavailable.
 */
export function spawnDetachedProcess(
  command,
  args = [],
  { cwd = undefined, windowsHide = true, env = undefined } = {}
) {
  const cleanEnv = buildCleanLocalEnv(env || process.env);

  if (process.platform === 'win32') {
    const commandLine = buildWindowsCommandLine(command, args);
    const escapedCmd = commandLine.replace(/'/g, "''");
    const cwdClause = cwd ? `; CurrentDirectory = '${String(cwd).replace(/'/g, "''")}'` : '';
    const startupClause = windowsHide
      ? '$si = New-CimInstance -ClassName Win32_ProcessStartup -Property @{ ShowWindow = [uint16]0 } -ClientOnly; '
      : '';
    const startupArg = windowsHide ? '; ProcessStartupInformation = $si' : '';
    const psScript =
      `$ErrorActionPreference = 'Stop'; ` +
      startupClause +
      `$res = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${escapedCmd}'${cwdClause}${startupArg} }; ` +
      `if ($res.ReturnValue -ne 0) { throw "Win32_Process.Create failed with code $($res.ReturnValue)" }; ` +
      `Write-Output $res.ProcessId`;

    try {
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          timeout: 10000,
          env: cleanEnv,
        }
      ).trim();
      const pid = Number.parseInt(out, 10);
      if (Number.isInteger(pid) && pid > 0) {
        return { pid, method: 'wmi' };
      }
    } catch {
      // Fall back to standard detached spawn below.
    }
  }

  const child = spawn(command, args, {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide,
    env: cleanEnv,
  });
  child.unref();
  return { pid: child.pid, method: 'spawn' };
}
