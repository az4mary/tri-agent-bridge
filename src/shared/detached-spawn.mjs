import { execFileSync, spawn } from 'node:child_process';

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
 * so Brave CDP and `tri-agent-hubd` survive across short-lived shell calls.
 * Falls back cleanly to standard detached `spawn` if CIM creation is unavailable.
 */
export function spawnDetachedProcess(command, args = [], { cwd = undefined, windowsHide = true } = {}) {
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
  });
  child.unref();
  return { pid: child.pid, method: 'spawn' };
}
