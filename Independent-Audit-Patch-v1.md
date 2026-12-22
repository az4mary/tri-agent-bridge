The patches landed cleanly (`22f0670`) and the live 11-turn virtualized thread test passed—but the **Side Note** at the bottom of your test result just exposed the biggest remaining reliability bottleneck.

## 1. Fix the Daemon Lifecycle First (Highest Impact)

Your log caught two symptoms of the same Windows issue:

* `tri-agent-hubd` changed PID (`11768` → `15784`) between calls.
* The Brave CDP daemon dropped back to `running: false` after `gemini-web.mjs` finished.

**Why this matters:** When a short-lived PowerShell `run_command` exits, Windows tears down its child process tree/job object. That means:

1. **Every Gemini turn cold-starts Brave** (explaining why a simple `PATCH-OK` ping took 30–42 seconds).
2. **Async tracking breaks:** Because `tri-agent-hubd` keeps getting killed and respawned, its in-memory `jobs` map and active `broker` sessions get wiped out—which directly defeats your goal of letting the desktop model fire-and-forget while the hub monitors the response.

**How to fix it:**

* Start `tri-agent-hubd` and the Brave daemon **once** outside the agent's short-lived shell (e.g., via a dedicated persistent terminal, a Windows Startup/Task Scheduler job, or a `Start-Process -WindowStyle Hidden` launcher script), OR in Node's `spawn(..., { detached: true, windowsHide: true, stdio: 'ignore' })` + `child.unref()`—and confirm `tri-agent.mjs status` shows the **same hub PID** and `daemonRunning: true` across two separate PowerShell runs.
* Once Brave stays warm, your round-trip latency should drop sharply and `job_poll` / `broker_start` will survive across turns.

## 2. Run the 2 Untested Live Paths You Actually Need

Your live run verified text replies and 10+ turn threads, but two core pieces of your workflow haven't been live-tested yet:

1. **Small document attachment (`attachFiles`):** Send one live prompt with a small `.md` or `.txt` file attached (e.g., *"Summarize the attached file in 2 bullets"*) to verify Patch 1A's preview-chip/spinner detection works against the live Gemini Web DOM without timing out or sending early.
2. **Fire-and-forget async handoff (`agent_run` with `waitMs: 0` → `job_poll`):** From Antigravity, send a prompt with `waitMs: 0`, confirm it returns a `jobId` immediately, let the hub monitor Gemini in the background, and retrieve the finished reply via `job_poll` (and verify `tri-agent-hubd`'s PID didn't change).

## 3. Add a Guard for Transient Gemini Web Error Strings

In your Julian Mercer live test, Gemini Web returned `"I encountered an error doing what you asked. Could you try again?"`, and the bridge treated it as a normal `ok: true` reply. If that happens inside a broker loop, the desktop agent receives the error text as if it were a real answer.

Add a small check in `src/gemini/driver.mjs` (right after `waitForStandardReply` returns) that flags known transient Gemini Web failure strings (e.g., `/I encountered an error doing what you asked/i`) as a retryable error (`code: 'GEMINI_TRANSIENT_ERROR'`) instead of `ok: true`.

## 4. Commit Your Dry-Run Tests into the Repo

Your agent ran a `10/10` dry-run suite and then deleted the temp script. Saving that script permanently (for example as `test/bridge.test.mjs` with `"test": "node --test"` in `package.json`) gives you a 2-second regression check before any future change.

---

Your bridge is now **functionally working end-to-end**: persistent WMI daemons survive across sessions, `attachFiles` passed on both Owen and Julian (`Neon High`), fire-and-forget `--wait 0` → `job_poll` completed cleanly in `14s`–`110s` with unchanged PIDs, and you have a `12/12` `npm test` suite.

Here is the shortest path to using it daily in Antigravity:

## 1. Land the 3 Small Hardening Fixes & Commit (5 min)

Your agent's live probe on Julian caught three real edge cases in `src/gemini/driver.mjs` that are worth fixing right now before committing the v1 batch:

1. **Pre-send active Stop-button guard (`enterPromptAndSend`):** Check `if (await isGenerating(page))` before typing—if a prior turn is still generating, fail fast with a clear error (or wait briefly) instead of submitting into a locked composer.
2. **Tighten the `attachFiles` preview selector:** Remove `[class*="file-preview"]` since Gemini Web renders 6 empty `<div class="file-preview-container">` elements before any upload. Keep only actual rendered chip/remove-button selectors (`uploader-file-preview`, `button[aria-label*="Remove file" i]`) so `sawPreviewOrSpinner` never false-triggers.
3. **Accurate `partialLen` during thinking (`waitForStandardReply`):** Emit `partialLen: isNewResponseNode ? extracted.answerText.length : 0` in `onProgress` so thinking turns don't report the previous turn's character count while waiting for `<model-response>` to mount.

Once those three are in and `npm test` passes, commit the v1 changes (`detached-spawn.mjs`, `bridge.test.mjs`, `browser.mjs`, `client.mjs`, `driver.mjs`, `package.json`, `progress.md`).

## 2. Run One Live End-to-End Test Inside Antigravity Desktop

Everything so far was verified via CLI (`tri-agent.mjs` / `gemini-web.mjs`). Next, test the actual **Antigravity → `mcp-shim.mjs` → `tri-agent-hubd` → Gemini Web** path:

1. Confirm `bin/mcp-shim.mjs` is registered in Antigravity's `~/.gemini/config/mcp_config.json` (and reload MCP servers in Antigravity).
2. From Antigravity chat, run one real workflow test:
* **Single handoff:** Call `agent_run` (`target: "gemini"`, `attachments: ["<small project file>"]`, `waitMs: 0`) → confirm it returns a `jobId` immediately → retrieve the answer with `job_poll`.
* **Autonomous loop (optional):** If you want Antigravity not to poll at all during multi-turn back-and-forth, run a 2-turn `broker_start` session with `defaultPeerCwd` set to your project folder and verify the hub drives the exchange to `<<TRI_AGENT_DONE>>`.



## 3. Later: Add Media Capture When You're Ready for Images & Video

Right now `driver.mjs` extracts Markdown text cleanly. Once text + small document exchange feels rock-solid in your daily workflow, the only remaining piece from your original goal is adding a media-capture helper to `driver.mjs` that downloads generated images/videos from the new `<model-response>` directly into your project folder and returns their local file paths alongside `replyMarkdown`.
