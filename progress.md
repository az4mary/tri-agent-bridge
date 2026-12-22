# Tri-Agent Bridge — Pre-Compaction Checkpoint #5

## Current State Snapshot
- **Project Root (Permanent):** `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge` (Node.js `v22.23.1`, npm `10.9.8`, ESM, PowerShell 5.1)
- **Dedicated Brave Profile (excluded from Git):** `C:\Users\murad\AppData\Local\tri-agent-bridge\brave-gemini-profile` (Google AI Pro `Nano Real Invest`)
- **Runtime State:** Clean — `0` active background tasks/subagents, `scratch\` empty (`0` files).
- **Pre-Compact Metrics (`2026-12-21 19:11`):**
  - Context Window: `22% used` (`110.2K / 512K` — Instructions/tools `19.9K`, Conversation `90.4K`, Free `401.8K`)
  - Quota: Gemini Weekly `5% left` (resets `12h 35m`), 5h `100% left`; Claude/GPT Weekly `43% left` (resets `2d 11h`), 5h `100% left`
  - Compaction count: `4` done -> running **#5** (fresh-chat reset strongly recommended before substantial new work)
- **Git `master`:** Clean at `254fe7f` (`origin/master`; prior `323c6c5`, `b6a0db6`, `f464442`, `26e4f22`, `c8e9297`, `a5fbafb`).

## Original `/grill-me` Topology (`step_index: 17`)
- `A1: (Recommended) Bidirectional Antigravity <-> Codex + shared Gemini Web bridge — Antigravity and Codex can each message/delegate to the other and call Gemini Web via a shared local CLI/MCP hub`

## Registered & Staged Surfaces
1. **Codex Desktop (`C:\Users\murad\.codex\config.toml`):** `[mcp_servers.tri_agent_hub]` points to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\mcp-shim.mjs --caller=codex`.
2. **Staged Antigravity Plugin (in repo until approved):** `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\plugin\tri-agent-hub\` (`mcp_config.json`, `plugin.json`, `rules\AGENTS.md`, `skills\tri-agent-hub\SKILL.md`). Old `C:\Users\murad\.gemini\config\plugins\tri-agent-hub` has been deleted.
3. **Standalone Global Skill:** `C:\Users\murad\.gemini\config\skills\gemini-web-headless\SKILL.md` (moved out of plugin so all agents discover it directly).
4. **Unified CLI:** `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\tri-agent.mjs <status|daemon|lease|run|poll|cancel|threads|read|rename|broker>`
5. **Direct Headless Gemini Web CLI:** `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\gemini-web.mjs <login|daemon|doctor|send|read|threads|gems>`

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
- **Writing skills:** When asked to write a skill, use the `task-to-skill` skill and say so explicitly in the reply. Follow the Agent Skills specification (https://agentskills.io/specification); state plainly whether you checked the live spec or only applied the known rules locally.
- **Skill drafts:** `agent-git-commit-push` draft lives in `E:\PROJECTS\GITHUB\az4mary\Agent_Skills\.agents\skills\agent-git-commit-push\SKILL.md` (not installed in any client).

## Independent-Audit-Patch & v1 Live Findings (`2026-12-22`)
- **Committed (`22f0670`):** Applied all Priority 1-3 patches from `Independent-Audit-Patch.md`.
- **Committed (`v1` patch):**
  - `src/shared/detached-spawn.mjs` + `src/gemini/browser.mjs` + `src/hub/client.mjs`: Windows WMI `Win32_Process.Create` detach (fixed PS hashtable `,` -> `;` bug). Verified hub PID (`12608`) and Brave CDP (`port: 9333`) persist across separate PowerShell calls.
  - `src/gemini/driver.mjs`: Added `detectTransientGeminiError` throwing `GEMINI_TRANSIENT_ERROR` (`retryable: true`) instead of returning `ok: true` for canned Gemini error strings.
  - `test/bridge.test.mjs` + `package.json`: Permanent 12-test suite via `npm test` (`12/12 passed`, `1.88s`).
- **Live results:**
  - Owen Callahan (`7ec45b3b5897feaf`, before do-not-test rule): `attachFiles` PASS (`42.3s`, `ATTACH-V1-OK`); async `--wait 0` -> `job_poll` PASS (`14.1s`, `ASYNC-V1-OK`, same hub PID `12608`).
  - Julian Mercer (`aae1894419da0183`): `attachFiles` uploaded `TXT attach-test` chip cleanly (`4.9s`) and `Neon High` started generating, but stalled past `90s` (reloading showed empty `"Gemini said"`). Follow-up async test (`job-10ab15da-634`) stayed at `baselineUserCount: 7 / userCount: 7` because the stalled prior turn's Stop button was still active; canceled cleanly.
  - **Open bugs to fix in root cause:** (1) `enterPromptAndSend` needs to detect/handle an already-active Stop button before sending; (2) `[class*="file-preview"]` false-matches empty `<div class="file-preview-container">` elements present before upload; (3) investigate why `Neon High` on Julian's thread returns empty `"Gemini said"` / canned errors server-side.
- **Daemon state:** Headless Brave CDP stopped (`daemon stop` -> `running: false`).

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
