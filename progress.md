# Tri-Agent Bridge — Pre-Compaction Checkpoint #6

## Current State Snapshot
- **Project Root (Permanent):** `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge` (Node.js `v22.23.1`, npm `10.9.8`, ESM, PowerShell 5.1)
- **Dedicated Brave Profile (excluded from Git):** `C:\Users\murad\AppData\Local\tri-agent-bridge\brave-gemini-profile` (Google AI Pro `Nano Real Invest`)
- **Runtime State:** Clean — `0` active background tasks/subagents, `scratch\` empty (`0` files), headless Brave CDP stopped (`running: false`), `tri-agent-hubd` stopped (`running: false`).
- **Pre-Compact Metrics (`2026-12-22 09:40`):**
  - Context Window: `31% used` (`158.6K / 512K` — Instructions/tools `20.3K`, Conversation `138.3K`, Free `353.4K`)
  - Quota: Gemini Weekly `99% left` (resets `6d 22h`), 5h `96% left` (resets `3h 37m`); Claude/GPT Weekly `0% left` (resets `1d 21h`), 5h `100% left`
  - Compaction count: `5` done -> running **#6** (fresh-chat reset recommended before substantial new work)
- **Git `master` (`tri-agent-bridge`):** Synced with `origin/master` at `94b859d` (prior `ae2d295`, `7f43533`, `ece4748`, `2d5cb52`, `22f0670`, `e274983`); `progress.md` updated locally for checkpoint #6 (uncommitted pending commit/push authorization).
- **Git `main` (`E:\PROJECTS\GITHUB\az4mary\Agent_Skills`):** Clean & synced with `origin/main` at `1547ea1` (`[Nadia Halvorsen] Add Agent Git Commit & Push skill draft`).

## Original `/grill-me` Topology (`step_index: 17`)
- `A1: (Recommended) Bidirectional Antigravity <-> Codex + shared Gemini Web bridge — Antigravity and Codex can each message/delegate to the other and call Gemini Web via a shared local CLI/MCP hub`

## Registered & Staged Surfaces
1. **Antigravity Desktop Global MCP (`C:\Users\murad\.gemini\config\mcp_config.json`):** `tri-agent-hub` registered pointing to `C:\Program Files\nodejs\node.exe` -> `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\mcp-shim.mjs --caller=antigravity` (reload via **Additional Options (...) > MCP Servers** or open a fresh chat to expose tools in Antigravity UI).
2. **Codex Desktop (`C:\Users\murad\.codex\config.toml`):** `[mcp_servers.tri_agent_hub]` points to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\mcp-shim.mjs --caller=codex`.
3. **Staged Antigravity Plugin (in repo until approved):** `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\plugin\tri-agent-hub\` (`mcp_config.json`, `plugin.json`, `rules\AGENTS.md`, `skills\tri-agent-hub\SKILL.md`). Old `C:\Users\murad\.gemini\config\plugins\tri-agent-hub` has been deleted.
4. **Standalone Global Skill:** `C:\Users\murad\.gemini\config\skills\gemini-web-headless\SKILL.md` (moved out of plugin so all agents discover it directly; zero `tri-agent-hub` mentions).
5. **Unified CLI:** `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\tri-agent.mjs <status|daemon|lease|run|poll|cancel|threads|read|rename|broker>`
6. **Direct Headless Gemini Web CLI:** `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\gemini-web.mjs <login|daemon|doctor|send|read|threads|gems>`

## All 7 `tri-agent-hub` Bugs Fixed & Live-Verified (`b9e4062`)
1. `src\hub\adapters\antigravity.mjs`: Polls parent AND discovered spawned child subagents (`transcript.jsonl` `conversationId`s) before treating `RUN_STATE_IDLE` as finished *(verified live in Hop 1)*.
2. `src\hub\adapters\gemini.mjs` + `src\gemini\driver.mjs`: Wired `AbortSignal` (`throwIfAborted`, `sleepAbortable`) through `sendMessage`, `waitForStandardReply`, and `waitForDeepResearchReport` so `job_cancel` unblocks `this.queue`.
3. `src\gemini\driver.mjs` + `gemini.mjs` + `bin\tri-agent-hubd.mjs`: Added live `progress` heartbeats (`phase`, `hasStopBtn`, `userCount`, `modelCount`, `partialLen`, `isThinkingSpinner`) in `job_poll` + safe single-reload silent SSE stall recovery *(verified live in Hop 2)*.
4. `src\hub\adapters\antigravity.mjs` + `SKILL.md`: Documented shell-lease requirement (`tri-agent lease`) and added diagnostic `hint` in `hub_status` when disconnected.
5. `bin\mcp-shim.mjs` + `antigravity.mjs` + `tri-agent-hubd.mjs` + `tri-agent.mjs`: Added optional `projectId` and `readOnlyPrefix` (default `true`) args and documented exact model IDs (`gemini-4-neon-{low,medium,high,xhigh}`, etc.) *(verified live in Hop 1)*.
6. `src\hub\adapters\gemini.mjs`: Formatted `thread_read` output as clean Markdown *(verified live on `ec0a2d40d8b95622`)*.
7. `src\gemini\driver.mjs`: Fixed `--model neon --thinking medium` switching inside an existing `Neon High` thread.

## Key Thread IDs & Agreement
- **Gemini Web audit thread:** `ec0a2d40d8b95622` (`https://gemini.google.com/app/ec0a2d40d8b95622`, `Neon High`)
- **Hannah Lindholm (Antigravity):** `8d592729-6bae-4f7b-b055-ecac0bd659fb` (continuation `571123f4-4670-4a8a-a9ce-5341913c9f3d`, hub thread `agy-0ba19284`)
- **Relay outcome:** Both agents reached **FINAL AGREEMENT REACHED (Pending Owner Approval Gate)** over `tri-agent-hub` (Hop 1 `job-92bbe827-d88`, Hop 2 `job-5172102e-d1a`), though it was driven via relay scripts (`relay-hop1.mjs` / `relay-hop2.mjs`) rather than independently initiated by the agents.

## Option 2: Autonomous Envelope Broker (Implemented & Live-Verified)
- **Designed by Gemini Web (`05174e8faef7e563`, `Neon High`)** -> `src/hub/broker.mjs` (`EnvelopeBroker`, `parseEnvelopes`, `maskMarkdownCode`).
- **Integrated into:**
  - `bin/tri-agent-hubd.mjs`: `POST /v1/broker/start`, `GET /v1/broker`, `GET /v1/broker/:sessionId`, `POST /v1/broker/:sessionId/cancel`.
  - `bin/tri-agent.mjs`: `broker start|status|list|cancel` + `--prompt-file <path>` (BOM-safe, fixes PS 5.1 quote truncation).
  - `bin/mcp-shim.mjs`: `broker_start`, `broker_status`, `broker_list`, `broker_cancel`.
- **Real-World Fixes Applied:**
  1. `src/hub/broker.mjs`: Extract `res.replyMarkdown ?? res.reply` (matching all 3 adapters), support function-style `logger`, default `readOnlyPrefix: true` when `allowWrite: false`.
  2. `src/hub/broker.mjs`: Allow optional markdown-escaped underscores (`\_`) in `<<TRI\_AGENT\_CALL ...>>` / `<<END\_TRI\_AGENT\_CALL>>` / `<<TRI\_AGENT\_DONE>>` / `<<END\_TRI\_AGENT\_DONE>>` emitted by Gemini Web HTML-to-Markdown conversion.
- **Live Autonomous Run (`c6350a86-b55d-4d12-883f-6854bbeb892d`):**
  - Turn 1: Gemini Web (`ec0a2d40d8b95622`, `Neon High`) emitted `<<TRI_AGENT_CALL target="antigravity" threadId="agy-0ba19284" model="gemini-4-neon-high">>` with its exact verbatim 5-part audit prompt + confirmation questions.
  - Broker auto-dispatched directly to Hannah (`agy-0ba19284` / `f3effbb1-8b0e-4f3d-83df-a39dcc8535d4`) with zero coordinator relay; Hannah returned her full **Joint Sign-Off — Ready for Owner Approval Gate (READ-ONLY Consensus Reached)** in ~38s.
  - Broker auto-returned Hannah's reply to Gemini Web inside `<<TRI_AGENT_REPLY ...>>` (Turn 2 hit a Gemini Web DOM/SSE stream drop after 23 messages, and a subsequent nudge on `Neon Medium` returned a canned refusal).

## Verified Platform Constraints & User Preferences
- **No append-to-existing RPC:** Antigravity's documented `ConversationService` has no method to append into an existing chat (`CreateConversation` `[Cont. #N]` creates a new chat instead).
- **No cross-project `send_message`:** Antigravity blocks `send_message` across projects (`outside-of-project` != `b3521be0-6491-4fa0-b8b6-a1334c530c7f`).
- **Write discipline:** Always ask before writing any files outside the active project folder.
- **Conversation quality:** Avoid pre-baked recap prompts and heavy XML-style envelopes when testing real peer dialogue.
- **No workarounds:** Fix root causes directly. Do **not** recommend or apply workarounds such as downgrading an agent's thinking level (e.g., `Neon High` -> `Neon`).
- **Always stop headless CDP after every test or real session:** Run `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\gemini-web.mjs daemon stop` after every test/real session and confirm `running: false`.
- **Do NOT send test messages to Owen Callahan (`7ec45b3b5897feaf`):** Preserve Owen's context for real work.
- **Git commit identity & title convention (matching `b6a0db6`):** Always pass your own agent identity per commit via `git -c user.name="<First Last>" -c user.email="<slug>@example.invalid"` (do not overwrite the user's global git config) and prefix the commit title with `[<First Last>] <summary>` (e.g., `[Claudetech] ...`, `[Nadia Halvorsen] ...`).
- **Auto-document rules & findings immediately:** Record every new rule, gotcha, and live test finding in `progress.md` as it happens so other agents never repeat the same mistakes.

## Independent-Audit-Patch & v1 Live Findings (`2026-12-22`)
- **Committed (`22f0670`):** Applied all Priority 1-3 patches from `Independent-Audit-Patch.md`.
- **Committed (`v1` patch):**
  - `src/shared/detached-spawn.mjs` + `src/gemini/browser.mjs` + `src/hub/client.mjs`: Windows WMI `Win32_Process.Create` detach (fixed PS hashtable `,` -> `;` bug). Verified hub PID (`12608`) and Brave CDP (`port: 9333`) persist across separate PowerShell calls.
  - `src/gemini/driver.mjs`: Added `detectTransientGeminiError` throwing `GEMINI_TRANSIENT_ERROR` (`retryable: true`) instead of returning `ok: true` for canned Gemini error strings.
  - `test/bridge.test.mjs` + `package.json`: Permanent 12-test suite via `npm test` (`12/12 passed`, `1.88s`).
- **Live results:**
  - Owen Callahan (`7ec45b3b5897feaf`, before do-not-test rule): `attachFiles` PASS (`42.3s`, `ATTACH-V1-OK`); async `--wait 0` -> `job_poll` PASS (`14.1s`, `ASYNC-V1-OK`, same hub PID `12608`).
  - Julian Mercer (`aae1894419da0183`, initial run before user resent errored turn): `attachFiles` uploaded `TXT attach-test` chip cleanly (`4.9s`) and `Neon High` started generating, but timed out at manual `90s` limit; follow-up async test (`job-10ab15da-634`) stayed at `baselineUserCount: 7 / userCount: 7` because the prior turn's Stop button was still active; canceled cleanly.
  - Julian Mercer (`aae1894419da0183`, rerun after user resent errored turn, `2026-12-22 09:56–10:00`): **BOTH LIVE TESTS PASSED on `Neon High`** (Brave CDP `PID 2516`, port `9333`; `tri-agent-hubd` `PID 6196` unchanged across all separate PowerShell calls):
    - **Test 1 (`attachFiles`):** PASS in `44.8s` (`45.61s` wall) — attached `Independent-Audit-Patch-v1.md`, Julian summarized all 4 sections in 2 bullets and returned `ATTACH-V1-OK` (`turnCount: 7`).
    - **Test 2 (async `--wait 0` -> `job_poll`):** PASS — `run --wait 0` returned `job-cdfad8d6-2b4` in `0.17s`; hub tracked live progress across 4 separate PowerShell calls with `PID 6196` unchanged; completed in `110.1s` (`createdAt 15:58:13Z` -> `updatedAt 16:00:03Z`) with `nativeId: "aae1894419da0183"` and `ASYNC-V1-OK`.
    - **Live DOM observation:** During Julian's ~95s `Neon High` thinking phase, Gemini Web kept `modelCount === baselineCount` (`7`) and `hasStopBtn: true` until the final `<model-response>` (#8) mounted; as a result, `progress.partialLen` reported the prior turn's length (`835`) and `isThinkingSpinner: false` until turn #8 appeared. Also confirms why a manual `--timeout 90000` can cut off legitimate `Neon High` turns (~95–110s) whereas the default `420000ms` timeout completes cleanly.
  - **Hardening, Media Capture, MCP Install & Live MCP E2E (`Independent-Audit-Patch-v1.md` L39–66, `2026-12-22 11:34–11:46`):**
    - **Patches applied:**
      1. `src/gemini/driver.mjs`: Added `waitForIdleComposer` pre-send & pre-attach Stop-button guard (`code: 'GEMINI_BUSY'`, `retryable: true`) so sends never type into a locked composer.
      2. `src/gemini/driver.mjs`: Tightened `UPLOAD_PREVIEW_SELECTOR` to `uploader-file-preview, button[aria-label*="Remove file" i]` (removed `[class*="file-preview"]` and `.file-preview`) with visibility & `baselinePreviewCount` check.
      3. `src/gemini/driver.mjs`: Emitted `partialLen: isNewResponseNode ? extracted.answerText.length : 0` (and `isThinkingSpinner` gated on `isNewResponseNode`) in `waitForStandardReply` `onProgress`.
      4. `src/gemini/driver.mjs` *(root-cause bug caught during live MCP run)*: Separated stall-reload thresholds (`silentStallReloadMs: 30000` when `!generating` vs. `generatingReloadMs: 300000` when `generating === true`) so active `Neon High` turns >120s are never aborted by a premature mid-generation `page.reload()`, and added post-reload vanished-turn fail-fast (`code: 'GEMINI_TURN_NOT_PERSISTED'`, `retryable: true`).
      5. `src/gemini/driver.mjs` + `bin/gemini-web.mjs` + `src/hub/adapters/gemini.mjs` + `bin/tri-agent-hubd.mjs` + `bin/tri-agent.mjs` + `bin/mcp-shim.mjs`: Added opt-in `captureResponseMedia` (`mediaDir` / `--media-dir`) downloading generated `<img>`/`<video>` (`data:`, `blob:`, authenticated `https://`) from the latest `<model-response>` while filtering out avatars/UI chrome.
    - **Dry test suite:** Expanded `test/bridge.test.mjs` to **`18/18 passed`** (`npm test`, isolated `TRI_AGENT_DATA_DIR` + `GEMINI_CDP_PORT=19333` so tests pass even with Brave CDP running live; includes real stdio MCP `tools/list` verification against `bin/mcp-shim.mjs`).
    - **Install:** Registered `tri-agent-hub` globally in `C:\Users\murad\.gemini\config\mcp_config.json`.
    - **Live MCP end-to-end test (`mcp_config.json` -> `mcp-shim.mjs --caller=antigravity` -> `tri-agent-hubd` `PID 4324` -> Brave CDP `port 9333` -> Julian Mercer `aae1894419da0183` `Neon High`):**
      - `agent_run` (`attachments: ["README.md"]`, `waitMs: 0`) returned `job-192f4a25-c20` in **`47ms`**.
      - `job_poll` confirmed `partialLen: 0` while thinking (`THINKING_PARTIAL_LENS: [0]`) and completed in **`35.65s`** (`nativeId: "aae1894419da0183"`, `modelCount: 9`, 2-bullet summary of `README.md`, `Status: MCP-V1-OK.`), with hub `PID 4324` unchanged.
- **Daemon state:** Both `tri-agent-hubd` and headless Brave CDP stopped (`running: false`, `profileLockedByExternalProcess: false`).

## Open / Optional Next Steps
1. Approve/re-install `plugin\tri-agent-hub\` when ready (or keep using standalone `gemini-web-headless` skill directly).
2. Optional: consider raising/auto-refreshing Antigravity's `LEASE_TTL_MS` (2 min) for multi-minute Gemini broker turns, and rotating Gemini Web threads after ~20 messages to avoid SSE drops.

## Cleanup Log (`2026-12-20`–`2026-12-21`)
- Deleted legacy duplicate repo `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge` (old snapshot at `32fb96b`).
- Removed empty `scripts\` directory in `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge`.
- Verified `C:\Users\murad\.codex\config.toml` points to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\mcp-shim.mjs` and conversation `scratch\` is empty.
- Updated & cleaned global `C:\Users\murad\.gemini\config\skills\gemini-web-headless\SKILL.md` (zero `tri-agent-hub`/`tri-agent.mjs`/`hub.token` mentions; rolled back temporary standalone copy so only `SKILL.md` remains, pointing to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\gemini-web.mjs`).
- Fixed `src\gemini\driver.mjs` (`323c6c5`): handles 10-turn DOM virtualization (`userTurnAdvanced`, `answerChangedFromBaseline`, `sawGenerating`) and checks `isThinkingSpinner` visibility; verified Owen Callahan (`7ec45b3b5897feaf`) round-trip in **`16.2s`**.
- **Open issue on Julian Mercer (`aae1894419da0183`):** Live reload screenshot proved `Hello Julian Mercer...` was not persisted server-side (4 turns ending on Julian's completed top-5 AI news reply to Nadia Halvorsen), while stale tab reuse showed unpersisted local DOM text in `read`. Fix stale tab reuse / unpersisted-turn handling in `browser.mjs` / `driver.mjs` next (also note repo has newer commit `254fe7f [User] Implement Independent Audit Patch with multiple fixes`).
