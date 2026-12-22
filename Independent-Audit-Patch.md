## Priority 1: `src/gemini/driver.mjs` (Upload, Send & Reply Monitoring)

### 1A. Fix early/silent upload exits in `attachFiles` (replace lines 617–633)

Waits for file preview chips or spinners to appear before declaring success, and throws on a 60s timeout instead of silently sending without attachments.

```javascript
  // Wait for upload preview chips to appear and all spinners to finish (up to 60s)
  const deadline = Date.now() + 60000;
  const minSettleAt = Date.now() + 2500;
  let sawPreviewOrSpinner = false;
  let uploadCompleted = false;

  await sleep(600);
  while (Date.now() < deadline) {
    const state = await page
      .evaluate(() => {
        const spinners = document.querySelectorAll(
          'uploader-file-preview mat-progress-spinner, uploader-file-preview [role="progressbar"], .file-preview [aria-busy="true"], [class*="upload"] [role="progressbar"]'
        );
        const previews = document.querySelectorAll(
          'uploader-file-preview, .file-preview, [class*="file-preview"], button[aria-label*="Remove file" i]'
        );
        return { uploading: spinners.length > 0, previewCount: previews.length };
      })
      .catch(() => ({ uploading: false, previewCount: 0 }));

    if (state.uploading || state.previewCount > 0) {
      sawPreviewOrSpinner = true;
    }

    if (!state.uploading && (sawPreviewOrSpinner || Date.now() >= minSettleAt)) {
      uploadCompleted = true;
      break;
    }
    await sleep(400);
  }

  if (!uploadCompleted) {
    throw new Error(`Timed out after 60000ms waiting for file upload to finish (${resolved.length} file(s)).`);
  }

  return resolved;

```

### 1B. Verify send button enablement & submission in `enterPromptAndSend` (replace lines 668–684)

Throws if the Send button stays disabled instead of clicking a disabled button, then confirms the composer cleared or generation started.

```javascript
  // Wait for send button to become enabled
  const sendBtn = await firstVisibleLocator(page, SEND_SELECTORS, 6000);
  if (sendBtn) {
    const deadline = Date.now() + 10000;
    let isEnabled = false;
    while (Date.now() < deadline) {
      const disabled = await sendBtn
        .evaluate((el) => el.disabled || el.getAttribute('aria-disabled') === 'true')
        .catch(() => true);
      if (!disabled) {
        isEnabled = true;
        break;
      }
      await sleep(200);
    }
    if (!isEnabled) {
      throw new Error('Gemini send button remained disabled after 10000ms (check prompt or attachment state).');
    }
    await sendBtn.click();
  } else {
    await promptBox.focus();
    await page.keyboard.press('Enter');
  }

  // Confirm submission took effect (composer cleared or generating started)
  const submitDeadline = Date.now() + 5000;
  let submitted = false;
  while (Date.now() < submitDeadline) {
    const [boxLen, generating] = await Promise.all([
      promptBox
        .evaluate((el) => (el.innerText || el.textContent || '').trim().length)
        .catch(() => 0),
      isGenerating(page),
    ]);
    if (boxLen === 0 || generating) {
      submitted = true;
      break;
    }
    await sleep(200);
  }
  if (!submitted) {
    await promptBox.focus().catch(() => {});
    await page.keyboard.press('Enter').catch(() => {});
  }
}

```

### 1C. Prevent premature exits & fix virtualized-thread reloads in `waitForStandardReply`

1. Replace lines 866–871 so a stale action bar from the previous turn can never trigger early completion:

```javascript
    // Only let an action bar override a thinking spinner if we're actually looking at a new response
    const isNewResponseNode = extracted.count > baselineCount || answerChangedFromBaseline;
    const stillWorking = generating || (extracted.isThinkingSpinner && !(extracted.hasActionBar && isNewResponseNode));
    const hasNewAnswer =
      (extracted.count > baselineCount && extracted.answerText.length > 0) ||
      (userTurnAdvanced && answerChangedFromBaseline) ||
      (sawGenerating && !generating && extracted.hasActionBar && isNewResponseNode && extracted.answerText.length > 0);

```

2. Replace lines 897–922 so silent-stall reload also works on 10+ turn virtualized threads and resets `lastSnapshot`/`stableSince`:

```javascript
    if (
      reloadAttempts < 1 &&
      (userCount > baselineUserCount || userTurnAdvanced) &&
      extracted.count <= baselineCount &&
      !answerChangedFromBaseline &&
      !extracted.thoughtsHtml &&
      !extracted.isThinkingSpinner &&
      extractThreadIdFromUrl(page.url()) &&
      now - lastActivityAt >= 120000
    ) {
      reloadAttempts++;
      if (onProgress) {
        onProgress({
          phase: 'reloading-stalled',
          hasStopBtn: generating,
          userCount,
          modelCount: extracted.count,
          partialLen: 0,
          reloadAttempts,
        });
      }
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await page.waitForSelector('user-query, model-response', { timeout: 15000 }).catch(() => {});
      lastSnapshot = '';
      stableSince = null;
      lastActivityAt = Date.now();
      continue;
    }

```

## Priority 2: `src/gemini/store.mjs` (Fix Lock-Stealing Race)

Replace `isPidAlive` and `withBrowserLock` (lines 133–194). This stops `EPERM` from being treated as a dead PID, adds a 5-second grace period before unlinking an unreadable lockfile (preventing mid-write lock theft), and checks a unique `ownerId` on unlock.

```javascript
function isPidAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export async function withBrowserLock(fn, { timeoutMs = 120000 } = {}) {
  ensureDataDirs();
  const lockPath = getLockFilePath();
  const deadline = Date.now() + timeoutMs;
  const ownerId = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  while (true) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      try {
        fs.writeFileSync(
          fd,
          JSON.stringify({ pid: process.pid, ownerId, acquiredAt: new Date().toISOString() }),
          'utf8'
        );
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;

      let stat = null;
      try {
        stat = fs.statSync(lockPath);
      } catch {
        continue; // Lock was just released
      }

      const info = readJsonSafe(lockPath, null);
      const ageMs = Date.now() - stat.mtimeMs;
      const staleByPid = Boolean(info?.pid && !isPidAlive(info.pid));
      // Only treat an unreadable/empty lock as stale after 5s so we never steal a lock mid-write
      const staleByCorrupt = !info && ageMs > 5000;
      const staleByAge = Boolean(
        info?.acquiredAt && Date.now() - Date.parse(info.acquiredAt) > 35 * 60 * 1000
      );

      if (staleByPid || staleByCorrupt || staleByAge) {
        try {
          fs.unlinkSync(lockPath);
        } catch {
          // race ok
        }
        continue;
      }
      if (Date.now() > deadline) {
        throw new Error(
          `Timed out waiting for Gemini browser lock (${lockPath}) held by PID ${info?.pid || 'unknown'}.`
        );
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  try {
    return await fn();
  } finally {
    try {
      const info = readJsonSafe(lockPath, null);
      if (info?.ownerId === ownerId) {
        fs.unlinkSync(lockPath);
      }
    } catch {
      // ignore
    }
  }
}

```

## Priority 3: Broker, Hub & MCP Wiring

### 3A. `bin/mcp-shim.mjs`

* **Line 74 & line 223:** Add `'xhigh'` to both `thinkingLevel` and `initiatorThinkingLevel`:
```javascript
thinkingLevel: z.enum(['low', 'medium', 'high', 'xhigh']).optional(),

```


* **Line 95 (`agent_run`):** Replace `||` with `??` so `waitMs: 0` returns immediately instead of waiting 25s:
```javascript
timeoutMs: Math.max(30000, (args.waitMs ?? 25000) + 15000),

```


* **Line 227 (`broker_start` schema):** Add `defaultPeerCwd` right after `defaultPeerProjectId`:
```javascript
defaultPeerCwd: z.string().optional(),

```



### 3B. `bin/tri-agent-hubd.mjs`

* **Line 434 (`/v1/broker/start`):** Forward `defaultPeerCwd` right after `defaultPeerProjectId`:
```javascript
defaultPeerCwd: body.defaultPeerCwd ?? body.cwd,

```



### 3C. `src/hub/broker.mjs`

* **Line 501 (`_dispatchAdapter`, `codex` branch):** Forward `thinkingLevel` when `effort` isn't set:
```javascript
effort: params.effort ?? params.thinkingLevel,

```


* **Lines 536–580 (`startSession`):** Accept `defaultPeerCwd = null`, pass `cwd: defaultPeerCwd` into `_assertAllowWriteAuthorized` (lines 557–561), and store `defaultPeerCwd: defaultPeerCwd || null` on `session`.
* **Line 761 (`_runLoop`):** Fall back to `session.defaultPeerCwd`:
```javascript
cwd: attrs.cwd || (useDefaultPeerMeta ? session.defaultPeerCwd : null) || undefined,

```



### 3D. `src/hub/adapters/gemini.mjs`

* **Line 16 (`getStatus`):** Reflect actual daemon state instead of hardcoding `true`:
```javascript
available: Boolean(daemon?.running),

```


* **Lines 77–94 (`runTurn`):** Only register a new thread when `!threadId` (so follow-ups don't duplicate entries) and include `nativeId` in the return object:
```javascript
    const nativeId = res.threadId || res.url || threadId;
    if (nativeId && !threadId) {
      this.registry.createThread({
        target: 'gemini',
        nativeId,
        title: name || prompt.slice(0, 60).replace(/\s+/g, ' ').trim(),
        metadata: { url: res.url || null, model: res.model || model || null },
      });
    }

    return {
      target: 'gemini',
      threadId: res.threadId || threadId,
      nativeId: nativeId || null,
      url: res.url || null,
      model: res.model || model || null,
      thinkingLevel: res.thinkingLevel || thinkingLevel || null,
      replyMarkdown: res.replyMarkdown || res.reply || '',
    };

```



## Quick Verification After Applying

Run this from your repo root in PowerShell before restarting `tri-agent-hubd`:

```powershell
node --check src/gemini/driver.mjs src/gemini/store.mjs bin/mcp-shim.mjs bin/tri-agent-hubd.mjs src/hub/broker.mjs src/hub/adapters/gemini.mjs

```
