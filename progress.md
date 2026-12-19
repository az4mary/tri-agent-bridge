# Tri-Agent Bridge — Progress & Pre-Compaction Checkpoint #3

## Current State Snapshot
- **Project Root (Permanent):** `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge` (relocated from `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge`; Node.js `v22.23.1`, npm `10.9.8`, ESM, PowerShell 5.1)
- **Dedicated Brave Profile (excluded from Git):** `C:\Users\murad\AppData\Local\tri-agent-bridge\brave-gemini-profile` (Google AI Pro `Nano Real Invest`)
- **Runtime State:** Clean — `0` active `tri-agent-hubd`, `brave-gemini-profile`, background tasks, or subagents running.
- **Pre-Compact Metrics (`2026-12-19 17:20`):**
  - Context Window: `26% used` (`132K / 512K` — Instructions/tools `20.6K`, Conversation `111.4K`, Free `380K`)
  - Quota: Gemini Weekly `14% left` (resets `2d 14h`), 5h `88% left` (resets `4h 2m`); Claude/GPT Weekly `43% left` (resets `4d 13h`), 5h `100% left`
  - Compaction count: `2` done -> running **#3** (fresh-chat reset strongly recommended before substantial new work)
- **Git `master`:** Prior commits `df2bd9a`, `b9e4062` (relocation + all 7 `tri-agent-hub` bugs fixed), `32fb96b`, `07c8de5`, `2c29539`.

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

## Open Decision / Next Steps
1. **Owner choice on independent 3-way communication:**
   - **Option 1 (stay with `/grill-me` topology):** Reload `tri-agent-hub` plugin in Antigravity Desktop and let Antigravity/Codex invoke `agent_run` / `job_poll` directly on each other and Gemini Web with zero relay scripts.
   - **Option 2 (upgrade to autonomous broker inside `tri-agent-hubd`):** Parse structured envelopes emitted by Gemini Web (e.g., `<<TRI_AGENT_CALL target="antigravity" ...>>`) and auto-dispatch them inside `tri-agent-hubd` until a `DONE` tag is emitted.
2. **Optional:** Note that `bin\tri-agent.mjs run --prompt` on PowerShell 5.1 truncates strings containing embedded double quotes (use JSON API / stdin file payload for multi-line quoted prompts).
3. **Optional:** Delete legacy `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge` once confirmed unused.
