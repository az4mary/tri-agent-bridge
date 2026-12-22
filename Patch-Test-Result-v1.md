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

---

```terminal
Analyzed Independent-Audit-Patch-v1.md:L1-66
Analyzed SKILL.md:L1-109
Analyzed SKILL.md:L1-62
Analyzed bridge.test.mjs:L1-244
Analyzed mcp-shim.mjs:L1-320
Analyzed gemini.mjs:L1-140
Ran inspect git status and MCP configs
Analyzed mcp_servers.md:L1-93
Analyzed mcp_config.json
Analyzed mcp_config.json:L1-11
Analyzed driver.mjs:L1081-1611
Analyzed tri-agent-hubd.mjs:L1-350
Analyzed driver.mjs:L1-400
Analyzed package.json:L1-26
Ran check node path, repo files, and MCP SDK client
Analyzed gemini-web.mjs:L175-260
Edited driver.mjs
Edited gemini-web.mjs
Edited gemini.mjs
Edited tri-agent-hubd.mjs
Edited tri-agent.mjs
Edited mcp-shim.mjs
Edited bridge.test.mjs
Edited bridge.test.mjs
Ran run npm test dry-run suite

Applied all three hardening fixes (`waitForIdleComposer` / `GEMINI_BUSY`, tightened `UPLOAD_PREVIEW_SELECTOR`, accurate `partialLen`) plus the `captureResponseMedia` helper across the driver, CLI, hub, and MCP shim; running the expanded 17-test dry-run suite (`npm test`) now.

Edited mcp_config.json
Analyzed config.toml:L1-136
Ran start Brave CDP and hub daemons

Dry-run test suite passed (**17/17** via `npm test`), and `tri-agent-hub` is now registered in [mcp_config.json](file:///C:/Users/murad/.gemini/config/mcp_config.json); waiting on initial daemon status before running the live MCP end-to-end test on Julian Mercer.

Ran run live MCP agent_run and job_poll on Julian · Exited with code 1

Registered `tri-agent-hub` in [mcp_config.json](file:///C:/Users/murad/.gemini/config/mcp_config.json) and started both daemons (`tri-agent-hubd` PID `14804`, Brave CDP PID `9556`). Now running the live MCP end-to-end handoff on Julian Mercer (`aae1894419da0183`) — `agent_run` with [README.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/README.md) attached and `waitMs: 0` returned `job-1184503a-95f` in **78ms**, polling via `job_poll`.

Checked task Run live MCP agent_run and job_poll on Julian
Timed 1m

Live MCP `job_poll` heartbeats confirm `README.md` uploaded and submitted cleanly (`userCount: 9` vs `baselineUserCount: 8`, `hasStopBtn: true`) and **Fix #3 is verified live** (`partialLen: 0` during thinking across all 4 polls instead of leaking turn #8's length). Waiting for Julian's `Neon High` reply to finish.

Checked task Run live MCP agent_run and job_poll on Julian
Ran probe Julian live DOM via CDP
Ran cancel stalled job and inspect hub log · Exited with code 1
Edited driver.mjs
Edited bridge.test.mjs
Ran run npm test and restart tri-agent-hubd · Exited with code 1

Caught and patched an extra root-cause bug in [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs): the 120s stall-reload fired while Julian's `Neon High` turn was still actively generating (`hasStopBtn: true`), which aborted the unpersisted turn and left `waitForStandardReply` looping (`generatingReloadMs` is now `300s`, `!generating` silent-stall reload is `30s`, and a vanished post-reload turn now fails fast with `GEMINI_TURN_NOT_PERSISTED`). Waiting for the updated test run and hub restart to complete.

Analyzed browser.mjs:L1-40
Ran restart tri-agent-hubd with patched driver.mjs
Edited bridge.test.mjs
Ran verify isolated 18/18 dry-run suite

Isolated `GEMINI_CDP_PORT` in [bridge.test.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/test/bridge.test.mjs) and restarted `tri-agent-hubd` (`PID 4324`) with the patched [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs); waiting for the 18-test run to finish before rerunning the live MCP test.

Ran rerun live MCP test on Julian Mercer

**18/18** dry-run tests passed (including `GEMINI_CDP_PORT` isolation while Brave CDP is live). Rerunning the live MCP end-to-end test on Julian Mercer (`aae1894419da0183`) against the patched hub (`PID 4324`) — `agent_run` returned `job-192f4a25-c20` in **47ms**, polling via `job_poll`.

Ran stop daemons and inspect git and scratch state
Analyzed progress.md:L1-89
Edited progress.md
Ran stage files and audit staged diff
Ran commit locally and run final npm test

Both daemons are stopped (`running: false`) and [progress.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/progress.md) is updated; staged all 8 task files cleanly (`SECRET_SCAN=CLEAN`), created the local commit, and waiting on the final post-commit `npm test` verification.
```

All recommended patches, dry-run tests, Antigravity MCP installation, and live end-to-end verification for [Independent-Audit-Patch-v1.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/Independent-Audit-Patch-v1.md#L39-L66) are complete.

### 1. Patches Implemented
- **Pre-send active Stop-button guard (`GEMINI_BUSY`):** Added `waitForIdleComposer` in [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs) and wired it into both `enterPromptAndSend` and pre-`attachFiles` in `sendMessage` — briefly waits up to `5s` for an active turn to finish, otherwise throws retryable `GEMINI_BUSY` instead of typing into a locked composer.
- **Tightened `attachFiles` preview selector:** Removed `[class*="file-preview"]` and `.file-preview` in [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs) (`UPLOAD_PREVIEW_SELECTOR = 'uploader-file-preview, button[aria-label*="Remove file" i]'`) and added visibility + `baselinePreviewCount` tracking so empty `.file-preview-container` elements and prior turns' attachments never false-trigger.
- **Accurate `partialLen` during thinking:** Updated `waitForStandardReply` `onProgress` in [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs) to emit `partialLen: isNewResponseNode ? extracted.answerText.length : 0` (and gate `isThinkingSpinner` on `isNewResponseNode`).
- **Additional root-cause bug caught & fixed during live MCP testing:** The old `120s` stall-reload fired `page.reload()` while `hasStopBtn === true` during a long `Neon High` turn, aborting the unpersisted turn and leaving `waitForStandardReply` looping. Separated thresholds (`silentStallReloadMs: 30000` when `!generating`, `generatingReloadMs: 300000` when `generating === true`) and added post-reload vanished-turn fail-fast (`GEMINI_TURN_NOT_PERSISTED`, `retryable: true`).
- **Media capture helper (Section 3):** Added opt-in `captureResponseMedia` + `inferMediaExtension` in [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs) (supports `data:`, `blob:`, and authenticated `https://` via `page.request.get`; filters out avatars/UI chrome; zero disk writes unless `mediaDir` is explicitly supplied) and wired `mediaDir` / `--media-dir` through [gemini-web.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/gemini-web.mjs), [gemini.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/hub/adapters/gemini.mjs), [tri-agent-hubd.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/tri-agent-hubd.mjs), [tri-agent.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/tri-agent.mjs), and [mcp-shim.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/mcp-shim.mjs).

### 2. Dry-Run Test Suite (`npm test`)
- Expanded [bridge.test.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/test/bridge.test.mjs) from `12` to **`18/18` passing tests** (`0` fail, `0` skipped, verified again post-commit):
  - Covers `GEMINI_BUSY` guard, tightened `attachFiles` selector + spinner wait, `partialLen: 0` before `<model-response>` mounts, no mid-generation reload + `GEMINI_TURN_NOT_PERSISTED` fail-fast, `captureResponseMedia` (`data:` PNG + `https:` MP4 + no-op), real stdio MCP `tools/list` schema check against [mcp-shim.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/mcp-shim.mjs), and isolated `GEMINI_CDP_PORT=19333` so tests stay deterministic even while Brave CDP is live.

### 3. Antigravity MCP Install & Live End-to-End Test
- **Installed globally:** Registered `tri-agent-hub` in [mcp_config.json](file:///C:/Users/murad/.gemini/config/mcp_config.json) (`MCP_CONFIG_VALID=true`) pointing to `C:\Program Files\nodejs\node.exe` → `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\mcp-shim.mjs --caller=antigravity`.
  - *UI reload note:* In Antigravity Desktop, click **Reload** in **Additional Options (...) > MCP Servers** (or start a fresh chat) so the UI injects the newly registered MCP tools into future sessions. ([SKILL.md](file:///C:/Users/murad/.gemini/config/skills/gemini-web-headless/SKILL.md) and staged [plugin/tri-agent-hub](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/plugin/tri-agent-hub) were left untouched.)
- **Live MCP end-to-end test on Julian Mercer (`aae1894419da0183`, `Neon High`):**
  - Spawned the exact command/args loaded from [mcp_config.json](file:///C:/Users/murad/.gemini/config/mcp_config.json) over stdio MCP (`@modelcontextprotocol/sdk` → [mcp-shim.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/mcp-shim.mjs) → [tri-agent-hubd.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/tri-agent-hubd.mjs) `PID 4324` → Brave CDP port `9333` → Gemini Web).
  - `agent_run` (`attachments: ["README.md"]`, `waitMs: 0`) returned `job-192f4a25-c20` (`status: "running"`) in **`47ms`**.
  - `job_poll` verified **`partialLen: 0`** during thinking (`THINKING_PARTIAL_LENS: [0]`) and completed in **`35.65s`** (`nativeId: "aae1894419da0183"`, `modelCount: 9`, accurate 2-bullet summary of [README.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/README.md), `Status: MCP-V1-OK.`) with hub `PID 4324` unchanged.

### 4. Local Commit, Cleanup & Daemon Status
- **Local commit (per [agent-git-commit-push/SKILL.md](file:///C:/Users/murad/.gemini/config/skills/agent-git-commit-push/SKILL.md)):**
  - **SHA:** `55d7aea` (`55d7aeaca9642e80fe455530996cdcce77f6dce7`) on `master` (`master...origin/master [ahead 1]`)
  - **Title:** `[Nadia Halvorsen] Harden Gemini driver, add media capture, and verify MCP E2E`
  - **Author / Commit:** `Nadia Halvorsen <nadia-halvorsen@example.invalid>`
  - **Files (8):** `bin/gemini-web.mjs`, `bin/mcp-shim.mjs`, `bin/tri-agent-hubd.mjs`, `bin/tri-agent.mjs`, `progress.md`, `src/gemini/driver.mjs`, `src/hub/adapters/gemini.mjs`, `test/bridge.test.mjs` (`+742/-38`, secret scan clean)
  - **Push status:** Committed locally only — let me know when you want me to push `master` to `origin`.
- **Daemons & workspace:** Both `tri-agent-hubd` (`PID 4324`) and headless Brave CDP stopped (`running: false`, `profileLockedByExternalProcess: false`), working tree clean, `scratch\` empty (`0` files), and [progress.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/progress.md) updated.

<!-- GOAL_COMPLETE -->