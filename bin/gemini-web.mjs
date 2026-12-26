#!/usr/bin/env node
import fs from 'node:fs';
import {
  ensureHeadlessDaemon,
  getDaemonStatus,
  launchInteractiveLogin,
  stopDaemon,
  verifyChromePrivacySettings,
} from '../src/gemini/browser.mjs';
import { listGems, listThreads, readThread, runDoctor, sendMessage } from '../src/gemini/driver.mjs';
import { getBrowserDisplayName, getBrowserEngine, getProfileDir } from '../src/gemini/paths.mjs';

function parseArgs(argv) {
  const positionals = [];
  const flags = { attach: [] };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    const key = eq !== -1 ? arg.slice(2, eq) : arg.slice(2);
    const hasInlineVal = eq !== -1;

    const booleanFlags = new Set([
      'json',
      'deep-research',
      'plan-only',
      'confirm-research',
      'include-thoughts',
      'remote',
      'screenshot',
      'visible',
      'minimized',
      'wait',
      'foreground',
      'disable-quic',
      'enable-quic',
      'help',
    ]);

    if (booleanFlags.has(key)) {
      flags[key] = hasInlineVal ? arg.slice(eq + 1) !== 'false' : true;
    } else {
      const val = hasInlineVal ? arg.slice(eq + 1) : argv[++i];
      if (key === 'attach') {
        flags.attach.push(val);
      } else {
        flags[key] = val;
      }
    }
  }

  return { command: positionals[0] || 'help', rest: positionals.slice(1), flags };
}

async function readStdinText() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function printHelp() {
  console.log(`gemini-web - Headless Chromium (Chrome / Brave) CDP CLI for real gemini.google.com

Commands:
  login [--browser chrome|brave] [--wait] [--url <url>]  Open visible browser (dedicated profile, zero automation flags) for one-time Google sign-in
  daemon <start|status|stop> [--browser chrome|brave] [--visible] [--disable-quic|--enable-quic]
  privacy-check [--browser chrome] [--json]              Verify isolated Chrome 159 privacy toggles in Preferences & Local State
  doctor [--browser chrome|brave] [--screenshot] [--json] Verify Google login and inspect live Gemini DOM selectors
  send [prompt] [options]                                Send a prompt (new chat, follow-up, Gem, file upload, or Deep Research)
  read <thread-id|alias|url> [--limit N]                 Read recent turns from an existing Gemini thread
  threads [--remote] [--limit N]                         List saved local threads (and optionally recent Gemini sidebar chats)
  gems [--json]                                          List Gems from https://gemini.google.com/gems/view

Send / Common Options:
  --browser <chrome|brave> Select dedicated browser engine (or set GEMINI_BROWSER)
  --disable-quic          Force --disable-quic when starting CDP daemon
  --enable-quic           Keep QUIC enabled when starting CDP daemon (for E1 A/B checks)
  --prompt <text>         Prompt text (or pass positional text, --prompt-file <path>, or stdin "-")
  --prompt-file <path>    Read prompt text from a UTF-8 file
  --thread <id|alias|url> Continue an existing Gemini conversation thread
  --name <alias>          Save/assign a short friendly alias to this thread
  --gem <id|url>          Start a new chat inside a specific Gem
  --model <name>          Switch Gemini mode (e.g., Auto, Helium, Neon, Carbon)
  --thinking-level <lvl>  Set Gemini thinking level (Low, Medium, High)
  --attach <path>         Attach a local file/image (repeatable)
  --media-dir <dir>       Download generated images/videos from the reply into <dir>
  --deep-research         Enable Deep Research mode (auto-clicks "Start research" and polls for final report)
  --plan-only             With --deep-research, return the proposed plan without clicking "Start research"
  --confirm-research      Click "Start research" on an existing --thread with a pending plan
  --include-thoughts      Include Gemini Thinking block when available
  --timeout <ms>          Override response timeout in milliseconds
  --visible               Run browser visibly (debugging) instead of --headless=new
  --json                  Output structured JSON
`);
}

function output(data, asJson, humanFormatter) {
  if (asJson) {
    console.log(JSON.stringify(data, null, 2));
  } else if (humanFormatter) {
    humanFormatter(data);
  } else {
    console.log(JSON.stringify(data, null, 2));
  }
}

async function main() {
  const { command, rest, flags } = parseArgs(process.argv.slice(2));
  const asJson = !!flags.json;
  const headless = !flags.visible;
  const browser = flags.browser ? getBrowserEngine(flags.browser) : null;
  const disableQuic = flags['disable-quic'] ? true : flags['enable-quic'] ? false : null;

  if (flags.help || command === 'help') {
    printHelp();
    return;
  }

  if (command === 'login') {
    const resolvedEngine = getBrowserEngine(browser);
    const displayName = getBrowserDisplayName(resolvedEngine);
    const res = await launchInteractiveLogin({
      detach: !flags.wait,
      url: flags.url || 'https://gemini.google.com/app',
      engine: resolvedEngine,
    });
    output(res, asJson, (r) => {
      if (r.alreadyOpen) {
        console.log(r.message);
      } else {
        console.log(`Launched ${displayName} for one-time Google login (PID: ${r.pid}).`);
        console.log(`Profile: ${r.profileDir}`);
        console.log('1. Sign into your Google account at https://gemini.google.com/app (web login only — keep Chrome Sync OFF).');
        if (resolvedEngine === 'chrome') {
          console.log('2. In chrome://settings, turn OFF: Sync, Gemini in Chrome/auto-browse, Usage & crash reporting, Enhanced Safe Browsing, Make searches and browsing better (URL-keyed telemetry), and Ad Privacy.');
        } else {
          console.log('2. Optional: Review Brave Shields for gemini.google.com.');
        }
        console.log(`3. Once the Gemini prompt box loads, close that ${displayName} window completely.`);
      }
    });
    return;
  }

  if (command === 'privacy-check') {
    const resolvedEngine = getBrowserEngine(browser || 'chrome');
    const res = await verifyChromePrivacySettings(getProfileDir(resolvedEngine), { waitForUnlock: true });
    output(res, asJson);
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (command === 'daemon') {
    const action = rest[0] || 'status';
    if (action === 'status') {
      const st = await getDaemonStatus({ engine: browser });
      output(st, asJson);
    } else if (action === 'start') {
      const st = await ensureHeadlessDaemon({
        headless: !flags.visible && !flags.minimized,
        minimized: !!flags.minimized,
        foreground: !!flags.foreground,
        engine: browser,
        disableQuic,
      });
      if (!flags.foreground) output(st, asJson);
    } else if (action === 'stop') {
      const st = await stopDaemon({ engine: browser });
      output(st, asJson);
    } else {
      throw new Error(`Unknown daemon action "${action}". Use start, status, or stop.`);
    }
    return;
  }

  if (command === 'doctor') {
    const res = await runDoctor({ headless, screenshot: !!flags.screenshot, browser, disableQuic });
    output(res, asJson, (r) => {
      console.log(`Authenticated: ${r.authenticated}`);
      console.log(`Browser: ${r.daemon.browserVersion} (${r.daemon.engine || getBrowserEngine()}, port ${r.daemon.port}, headless=${r.daemon.headless}, disableQuic=${r.daemon.disableQuic})`);
      console.log(`Active model: ${r.activeModel || '(unknown)'}`);
      console.log(`Available models: ${r.modelOptions.join(' | ') || '(none detected)'}`);
      console.log(`DOM counts: ${JSON.stringify(r.probe.counts)}`);
      if (r.screenshot) console.log(`Screenshot: ${r.screenshot}`);
    });
    return;
  }

  if (command === 'send') {
    let prompt = flags.prompt || rest.join(' ').trim();
    if (flags['prompt-file']) {
      prompt = fs.readFileSync(flags['prompt-file'], 'utf8');
    } else if (prompt === '-' || (!prompt && !flags['confirm-research'] && !process.stdin.isTTY)) {
      prompt = await readStdinText();
    }

    const res = await sendMessage({
      prompt,
      thread: flags.thread || null,
      name: flags.name || null,
      gem: flags.gem || null,
      model: flags.model || null,
      thinkingLevel: flags['thinking-level'] || null,
      attach: flags.attach || [],
      mediaDir: flags['media-dir'] || null,
      deepResearch: !!flags['deep-research'],
      planOnly: !!flags['plan-only'],
      confirmResearch: !!flags['confirm-research'],
      includeThoughts: !!flags['include-thoughts'],
      timeoutMs: flags.timeout ? Number(flags.timeout) : null,
      headless,
      browser,
      disableQuic,
    });

    output(res, asJson, (r) => {
      console.log(`--- Gemini Thread: ${r.alias ? `${r.alias} ` : ''}(${r.threadId}) ---`);
      console.log(`URL: ${r.url}`);
      if (r.model) console.log(`Model: ${r.model}`);
      console.log(`Duration: ${(r.durationMs / 1000).toFixed(1)}s\n`);
      console.log(r.replyMarkdown);
      if (Array.isArray(r.mediaFiles) && r.mediaFiles.length > 0) {
        console.log('\nSaved media:');
        for (const m of r.mediaFiles) {
          console.log(`- [${m.type}] ${m.path} (${m.bytes} bytes)`);
        }
      }
    });
    return;
  }

  if (command === 'read') {
    const target = flags.thread || rest[0];
    if (!target) throw new Error('Usage: gemini-web read <thread-id|alias|url> [--limit N]');
    const res = await readThread({
      thread: target,
      limit: flags.limit ? Number(flags.limit) : 10,
      includeThoughts: !!flags['include-thoughts'],
      headless,
      browser,
      disableQuic,
    });
    output(res, asJson, (r) => {
      console.log(`Thread: ${r.title || r.threadId} (${r.url})\n`);
      for (const m of r.messages) {
        console.log(`### ${m.role.toUpperCase()}\n${m.content}\n`);
      }
    });
    return;
  }

  if (command === 'threads') {
    const res = await listThreads({
      remote: !!flags.remote,
      limit: flags.limit ? Number(flags.limit) : 20,
      headless,
      browser,
      disableQuic,
    });
    output(res, asJson);
    return;
  }

  if (command === 'gems') {
    const res = await listGems({ headless, browser, disableQuic });
    output(res, asJson);
    return;
  }

  throw new Error(`Unknown command "${command}". Run "gemini-web --help" for usage.`);
}

main().catch((err) => {
  const asJson = process.argv.includes('--json');
  if (asJson) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          code: err.code || 'ERROR',
          error: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
        null,
        2
      )
    );
  } else {
    console.error(`[${err.code || 'ERROR'}] ${err.message}`);
    if (err.details?.screenshot) {
      console.error(`Debug screenshot saved to: ${err.details.screenshot}`);
    }
  }
  process.exit(1);
});
