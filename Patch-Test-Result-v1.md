```terminal
Analyzed Independent-Audit-Patch-v1.md:L1-35
Ran check git status and log
Analyzed browser.mjs:L1-260
Analyzed client.mjs:L1-112
Analyzed driver.mjs:L1290-1390
Analyzed tri-agent.mjs:L1-188
Ran check current daemon statuses
Analyzed driver.mjs:L1380-1430
Created detached-spawn.mjs
Edited browser.mjs
Edited client.mjs
Edited driver.mjs
Edited package.json
Analyzed driver.mjs:L1-35
Created bridge.test.mjs
Edited driver.mjs
Ran syntax check and run npm test
Ran start hub and Brave daemons
Ran verify daemon PIDs survived across sessions
Ran check spawnDetachedProcess method used · Exited with code 1
Ran check spawnDetachedProcess method used
Ran test Win32_Process.Create error
Ran debug WMI spawn in Node
Created debug-wmi.mjs
Ran debug WMI spawn error
Edited detached-spawn.mjs
Ran remove debug script
Ran start persistent hub and Brave daemons
Ran verify hub PID 12608 and Brave survived
Created attach-test.txt
Created attach-prompt.txt
Ran live test attachFiles on Owen thread

WMI detached spawn (`Win32_Process.Create`) is now working and verified across separate PowerShell sessions:
- Hub PID **`12608`** → **`12608`**
- Brave CDP PID **`2768`** (`port: 9333`, `daemonRunning: true`, `available: true`)

Running Live Test 1: small `.txt` attachment upload (`attachFiles` Patch 1A) on Owen Callahan (`7ec45b3b5897feaf`) using the warm Brave daemon. Waiting for completion.

Created async-prompt.txt
Ran fire-and-forget gemini run with wait 0
Ran poll async job and verify hub PID

Live Test 1 (`attachFiles` Patch 1A) passed in `42.3s` with Owen returning `ATTACH-V1-OK`.

Live Test 2 (`waitMs: 0` → `job_poll`) returned `jobId: "job-39f3ecb6-7e6"` (`status: "running"`) immediately; now polling it in a separate PowerShell session and verifying hub PID `12608` persists.

Ran clean scratch files and check git diff
```

All 4 recommended items from [Independent-Audit-Patch-v1.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/Independent-Audit-Patch-v1.md) are implemented, dry-tested (`12/12`), and live-verified.

### Changes Made
1. **Persistent Daemon Lifecycle (Windows WMI detach)**
   - Added [detached-spawn.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/shared/detached-spawn.mjs) using `Win32_Process.Create` on `win32` (so daemons escape short-lived shell Job Objects) with a fallback to detached `spawn`. Fixed a PowerShell hashtable separator bug (`,` → `;`) caught during live testing.
   - Wired `spawnDetachedProcess` into [browser.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/browser.mjs) (`ensureHeadlessDaemon`) and [client.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/hub/client.mjs) (`ensureHubRunning`).
2. **Transient Gemini Web Error Guard**
   - Added `detectTransientGeminiError` and `TRANSIENT_ERROR_PATTERNS` in [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs). Canned failure strings (e.g., `"I encountered an error doing what you asked. Could you try again?"`) now throw a retryable error (`code: 'GEMINI_TRANSIENT_ERROR'`, `retryable: true`) instead of returning `ok: true`.
3. **Permanent Regression Test Suite**
   - Added [bridge.test.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/test/bridge.test.mjs) (12 tests via `node:test`) covering `withBrowserLock`, `broker.mjs`, `GeminiAdapter.getStatus()`, `detectTransientGeminiError`, Windows arg quoting, and static patch assertions.
   - Added `"test": "node --test"` to [package.json](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/package.json).

### Verification Results
- **Dry-run suite (`npm test`):** **`12/12 passed`** (`1.88s`, isolated temp `TRI_AGENT_DATA_DIR`).
- **Daemon persistence across separate PowerShell calls:** **PASS**
  - Hub PID stayed **`12608` → `12608`** across all calls.
  - Brave CDP PID stayed **`2768`** (`port: 9333`, `daemonRunning: true`, `available: true`).
- **Live Test 1 — Small `.txt` attachment (`attachFiles`, Patch 1A):** **PASS (`42.3s`)**
  - Owen Callahan (`7ec45b3b5897feaf`, `Neon`, `turnCount: 10`) summarized the attached file in 2 bullets and confirmed token **`ATTACH-V1-OK`**.
- **Live Test 2 — Fire-and-forget async handoff (`--wait 0` → `job_poll`):** **PASS (`14.1s` total)**
  - `tri-agent run --wait 0` returned `jobId: "job-39f3ecb6-7e6"` (`status: "running"`) immediately (`07:17:46.444Z`).
  - Separate-session `tri-agent poll` returned `status: "completed"` (`07:18:00.518Z`) with `nativeId: "7ec45b3b5897feaf"`, reply token **`ASYNC-V1-OK`**, and hub PID still **`12608`**.

### Repo State
- Modified: [package.json](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/package.json), [browser.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/browser.mjs), [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs), [client.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/hub/client.mjs) (`+54 / -16`).
- Untracked (new): [detached-spawn.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/shared/detached-spawn.mjs), [bridge.test.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/test/bridge.test.mjs).

---

```terminal
Running Live Test 1 (`.txt` attachment upload via `attachFiles`) on Julian Mercer (`aae1894419da0183`). Waiting for completion.

Killed task Live test attachFiles on Julian thread
Ran check daemon status and recent debug screenshots
Created probe-julian.mjs
Ran probe live Julian tab DOM state
Edited probe-julian.mjs
Ran inspect preview and spinner elements on Julian tab
Created run-julian-attach.mjs
Ran run Julian attach test with progress logging · Exited with code 1
```

Probed the live Julian Mercer tab (`aae1894419da0183`) and re-ran Live Test 1 with live `onProgress` logging:
- `attaching` finished in `4.9s` (`baselineCount: 6, baselineUserCount: 6`).
- `sending` succeeded (`userCount: 7`, `hasStopBtn: true`).
- Now waiting for Julian's `Neon High` reply (`task-1352`).

*(Side note spotted during the DOM probe: Gemini Web already renders 6 empty `<div class="file-preview-container">` elements per thread, so `[class*="file-preview"]` matches them even before upload.)*

```terminal
Checked task Run Julian attach test with progress logging

`task-1352` is still running (`hasStopBtn: true`, `userCount: 7`, `modelCount: 6`, `partialLen: 65` after ~58s). Its `90s` timeout will either capture the reply or save a debug screenshot shortly. Waiting for completion.

Analyzed timeout-standard-1797924807079.png
Ran check if Julian finished replying
Edited probe-julian.mjs
Ran reload Julian tab to check server state
Created async-prompt.txt
Ran fire async job to Julian Mercer
Ran poll Julian async job and check hub PID

The attachment test on Julian (`aae1894419da0183`) uploaded the `.txt` file cleanly (verified in the debug screenshot — `TXT attach-test` chip rendered and `Neon High` started generating), but `Neon High` stalled past `90s` and after reloading the server-side turn had an empty `"Gemini said"` response.

Now running Live Test 2 (`waitMs: 0` → `job_poll`) on Julian Mercer (`jobId: "job-10ab15da-634"`). Waiting for the poll to return.

Ran cancel stalled Julian job and clean scratch
```

Both tests were run on **Julian Mercer (`aae1894419da0183`)** (no further messages sent to Owen Callahan).

### Results on Julian Mercer (`aae1894419da0183`)
1. **Live Test 1 — Small `.txt` attachment (`attachFiles`, Patch 1A):** **Upload PASS / Reply STALLED**
   - `task-1336` was killed at `135s` to troubleshoot live.
   - Re-ran with `onProgress` (`task-1352`, `90s` timeout): `attaching` finished in **`4.9s`**, `sending` submitted (`userCount: 7`, `hasStopBtn: true`).
   - Debug screenshot (`timeout-standard-1797924807079.png`) confirmed the **`TXT attach-test`** chip rendered and **`Neon High`** started generating (blue spinner + Stop button), but it stalled past `90s`.
   - After reloading the tab, `userCount: 7` / `modelCount: 7` showed an empty **`"Gemini said"`** response on the server.
2. **Live Test 2 — Fire-and-forget async handoff (`--wait 0` → `job_poll`):** **Hub/Cancel PASS / Reply BLOCKED by prior Stop button**
   - `tri-agent run --wait 0` returned `jobId: "job-10ab15da-634"` immediately; hub PID stayed **`12608`** and Brave stayed warm (`port: 9333`).
   - Because the stalled prior turn still had `hasStopBtn: true`, `job_poll` showed `baselineUserCount: 7` / `userCount: 7` / `partialLen: 0` (the new prompt never created a turn).
   - Canceled cleanly via `tri-agent cancel "job-10ab15da-634"` (`status: "cancelled"`).

### What This Exposed (Real Bugs/Edge Cases)
1. **`enterPromptAndSend` doesn't guard against an already-active Stop button:** If a previous turn on the thread is still stuck generating (`hasStopBtn: true`), sending a new prompt can fail to advance `userCount` while `waitForStandardReply` thinks it's already generating.
2. **`[class*="file-preview"]` false-matches empty `<div class="file-preview-container">` elements** (6 were present on Julian's thread before uploading).
3. **`Neon High` on Julian's thread** is hitting server-side stalls/errors (`"I encountered an error doing what you asked."` earlier, empty `"Gemini said"` now).

All temporary scratch scripts and test files have been deleted. Let me know if you want me to patch `enterPromptAndSend` (wait/fail fast if a prior Stop button is already active) and tighten the `file-preview` selector, or test Julian on standard `Neon` mode instead of `Neon High`.

---

```terminal
Analyzed progress.md:L1-85
Analyzed Independent-Audit-Patch-v1.md:L1-35
Analyzed gemini-web.mjs:L1-180
Analyzed tri-agent.mjs:L1-188
Ran start daemons and read Julian thread

Starting the headless Brave CDP daemon and `tri-agent-hubd`, then checking Julian Mercer's latest thread state before running the two live tests.

Ran run attachFiles live test on Julian

Started headless Brave CDP (`PID 2516`, port `9333`) and `tri-agent-hubd` (`PID 6196`, port `47821`), and confirmed Julian Mercer's thread (`aae1894419da0183`) is clean at 12 messages ending on his `PATCH-OK` reply. Now running **Test 1 (`attachFiles`)** with [Independent-Audit-Patch-v1.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/Independent-Audit-Patch-v1.md) attached.

Ran verify PID and submit async job
Ran poll async job and verify PID
```

**Test 1 (`attachFiles`) passed** on Julian Mercer (`Neon High`) in **44.8s** (`45.61s` wall time): he accurately summarized [Independent-Audit-Patch-v1.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/Independent-Audit-Patch-v1.md) in two bullets and returned `ATTACH-V1-OK`.

Now running **Test 2 (async `--wait 0` → `job_poll`)**: submitted `job-cdfad8d6-2b4` in **0.17s** (hub PID unchanged at `6196`, Brave CDP warm on port `9333`) and polling for completion.

```terminal
Ran poll async job (attempt 2)

Poll #1 confirmed the prompt submitted cleanly (`userCount: 8` vs `baselineUserCount: 7`, `hasStopBtn: true`, hub PID still `6196`); waiting on poll #2 for Julian's reply.

Analyzed driver.mjs:L400-850
Ran probe live Julian tab DOM via CDP · Exited with code 1
Analyzed driver.mjs:L851-1080
Ran inspect live Gemini DOM via CDP
Ran poll completed async job and verify status
Ran stop hub and Brave CDP daemons
Edited progress.md
```

**Both live tests passed on Julian Mercer (`aae1894419da0183`) on `Neon High`** (without changing his thinking level), and both daemons have been cleanly stopped afterward.

### Live Test Results

1. **Test 1 — File Attachment (`attachFiles`) — PASS (`44.8s`, `45.61s` wall)**
   - Attached [Independent-Audit-Patch-v1.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/Independent-Audit-Patch-v1.md) directly via [gemini-web.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/gemini-web.mjs) (`model: "Neon High"`, `turnCount: 7`, `ok: true`).
   - Julian accurately summarized all 4 sections of the attached file in two bullets and returned `Status: ATTACH-V1-OK.`

2. **Test 2 — Fire-and-Forget Async Handoff (`--wait 0` → `job_poll`) — PASS (`0.17s` submit, `110.1s` total)**
   - Submitted via [tri-agent.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/tri-agent.mjs) `run --target gemini --thread aae1894419da0183 --wait 0`: returned `job-cdfad8d6-2b4` (`status: "running"`) in **`0.17s`**.
   - **Daemon persistence verified across 4 separate PowerShell calls:** `tri-agent-hubd` stayed on **`PID 6196`** and Brave CDP stayed warm on **`PID 2516` / port `9333`** (`available: true`, `daemonRunning: true`) from start through completion.
   - Completed (`createdAt: 15:58:13.044Z` → `updatedAt: 16:00:03.184Z`) with `nativeId: "aae1894419da0183"` and reply:
     > *"Async fire-and-forget verification Test 2 via tri-agent-hub received loud and clear — status is ASYNC-V1-OK."*

### Key Diagnostic Finding (Recorded in [progress.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/progress.md))
- During Test 2's ~95s `Neon High` thinking phase, live CDP probing showed Gemini Web kept `modelCount === baselineCount` (`7`) and `hasStopBtn: true` until `<model-response>` #8 mounted at the end of thinking — then [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs) extracted it within seconds.
- That also explains two small things we saw:
  1. Why our earlier manual `--timeout 90000` cut off Julian's `Neon High` turn right before completion (leaving the Stop button active for the next call), whereas the default `420000ms` timeout completes cleanly.
  2. During thinking before the new `<model-response>` mounts, `progress.partialLen` currently reports the previous turn's length (`835`) instead of `0`.

### Cleanup & Daemon Status
- `tri-agent-hubd` (`PID 6196`) stopped → `running: false`
- Headless Brave CDP (`PID 2516`) stopped → `running: false`, `profileLockedByExternalProcess: false`
- Zero temporary files created; live findings updated in [progress.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/progress.md) (uncommitted).

Let me know if you want me to implement those 3 small hardening fixes in [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs) (active Stop-button guard, tighter `attachFiles` preview selector, and `partialLen: 0` before new response mounts) or leave the code as-is and move on to the next step.
