# Tri-Agent Bridge — Progress & Option 2 Autonomous Broker Complete

## Current State Snapshot
- **Project Root (Permanent):** `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge` (Node.js `v22.23.1`, npm `10.9.8`, ESM, PowerShell 5.1)
- **Dedicated Brave Profile (excluded from Git):** `C:\Users\murad\AppData\Local\tri-agent-bridge\brave-gemini-profile` (Google AI Pro `Nano Real Invest`)
- **Runtime State:** Clean after daemon shutdown (`tri-agent-hubd` stopped after verification).
- **Git `master`:** Option 2 Autonomous Envelope Broker implemented, live-tested, and committed on top of `955040f`.

## Original `/grill-me` Topology (`step_index: 17`)
- `A1: (Recommended) Bidirectional Antigravity <-> Codex + shared Gemini Web bridge — Antigravity and Codex can each message/delegate to the other and call Gemini Web via a shared local CLI/MCP hub`

## Registered Surfaces (Updated to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge`)
1. **Codex Desktop (`C:\Users\murad\.codex\config.toml`):** `[mcp_servers.tri_agent_hub]` points to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\mcp-shim.mjs --caller=codex`.
2. **Antigravity Desktop (`C:\Users\murad\.gemini\config\plugins\tri-agent-hub\`):** `mcp_config.json` and `skills\tri-agent-hub\SKILL.md` point to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge`. *(Reload MCP plugins in Antigravity Desktop so old PID `7816` switches off the legacy `scratch\` path.)*
3. **Unified CLI:** `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\tri-agent.mjs <status|daemon|lease|run|poll|cancel|threads|read|rename>`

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

## Open / Optional Next Steps
1. Reload `tri-agent-hub` MCP plugin in Antigravity Desktop so the new `broker_*` tools are exposed alongside `agent_run` / `job_poll`.
2. Consider raising/auto-refreshing Antigravity's `LEASE_TTL_MS` or adding a built-in lease note when starting multi-minute Gemini broker sessions.
3. Add a fresh-thread rotation hint when Gemini Web threads exceed ~20 messages to avoid DOM/SSE drops.
4. Delete legacy `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge` once confirmed unused.
