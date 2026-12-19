# Tri-Agent Bridge — Progress & Live Checkpoint

## Current State Snapshot
- **Project Root (Permanent):** `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge` (relocated from `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge`; Node.js `v22.23.1`, npm `10.9.8`, ESM, PowerShell 5.1)
- **Dedicated Brave Profile (excluded from Git):** `C:\Users\murad\AppData\Local\tri-agent-bridge\brave-gemini-profile` (Google AI Pro `Nano Real Invest`)
- **Git `master`:** Commit `b9e4062` (relocation + all 7 `tri-agent-hub` bugs fixed; prior `32fb96b`, `07c8de5`, `2c29539`).

## Registered Surfaces (Updated to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge`)
1. **Codex Desktop (`C:\Users\murad\.codex\config.toml`):** `[mcp_servers.tri_agent_hub]` points to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\mcp-shim.mjs --caller=codex`.
2. **Antigravity Desktop (`C:\Users\murad\.gemini\config\plugins\tri-agent-hub\`):** `mcp_config.json` and `skills\tri-agent-hub\SKILL.md` point to `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge`.
3. **Unified CLI:** `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\tri-agent.mjs <status|daemon|lease|run|poll|cancel|threads|read|rename>`

## All 7 `tri-agent-hub` Bugs Fixed (`b9e4062`)
1. `src\hub\adapters\antigravity.mjs`: Polls parent AND discovered spawned child subagents (`transcript.jsonl` `conversationId`s) before treating `RUN_STATE_IDLE` as finished.
2. `src\hub\adapters\gemini.mjs` + `src\gemini\driver.mjs`: Wired `AbortSignal` (`throwIfAborted`, `sleepAbortable`) through `sendMessage`, `waitForStandardReply`, and `waitForDeepResearchReport` so `job_cancel` interrupts polling and unblocks `this.queue`.
3. `src\gemini\driver.mjs` + `gemini.mjs` + `bin\tri-agent-hubd.mjs`: Added live `progress` heartbeats (`phase`, `hasStopBtn`, `userCount`, `modelCount`, `partialLen`, `isThinkingSpinner`) in `job_poll` and safe single-reload silent SSE stall recovery (only after `userCount` persists on a `/app/<id>` URL).
4. `src\hub\adapters\antigravity.mjs` + `SKILL.md`: Documented shell-lease requirement (`tri-agent lease`) and added diagnostic `hint` in `hub_status` when disconnected (Antigravity does not inject LS env vars into MCP child processes).
5. `bin\mcp-shim.mjs` + `antigravity.mjs` + `tri-agent-hubd.mjs` + `tri-agent.mjs`: Added optional `projectId` and `readOnlyPrefix` (default `true`) parameters and documented exact model IDs (`gemini-4-neon-{low,medium,high,xhigh}`, etc.).
6. `src\hub\adapters\gemini.mjs`: Formatted `thread_read` output as clean Markdown (`# Gemini Thread: ...` / `### USER` / `### ASSISTANT`) instead of raw `JSON.stringify`.
7. `src\gemini\driver.mjs`: Fixed `--model neon --thinking medium` switching inside an existing `Neon High` thread (flat-match check, broader submenu selectors, hover → click → ArrowRight fallback).

## Active `/goal` Verification
- Relay via `tri-agent-hub` between Gemini Web `ec0a2d40d8b95622` and Antigravity Desktop `8d592729-6bae-4f7b-b055-ecac0bd659fb` (Hannah Lindholm) to share the exact audit prompt sent and reach a final agreement on the next step pending user approval gate.

## Out-of-Scope / Bookmarked for Deletion on Next Compaction
- **DROP ON NEXT COMPACTION:** Old Point 2 (`context-management` P0–P2 audit fixes & smoke-test revert details from prior `ec0a2d40d8b95622` audit) — explicitly marked out-of-scope by user.
