# Tri-Agent Bridge — Progress & Pre-Compaction Checkpoint #2

## Current State Snapshot
- **Project Root:** `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge` (Node.js `v22.23.1`, npm `10.9.8`, ESM, PowerShell 5.1, no system Python)
- **Dedicated Brave Profile (excluded from Git):** `C:\Users\murad\AppData\Local\tri-agent-bridge\brave-gemini-profile` (Google AI Pro `Nano Real Invest`)
- **Runtime State:** Clean — `0` active `tri-agent-hubd`, `brave-gemini-profile`, background tasks, or subagents running.
- **Pre-Compact Metrics (`2026-12-19 16:18`):**
  - Context Window: `33% used` (`169.3K / 512K` — Instructions/tools `20.5K`, Conversation `148.8K`, Free `342.7K`)
  - Quota: Gemini Weekly `18% left` (resets `2d 15h`), 5h `100% left`; Claude/GPT Weekly `43% left` (resets `4d 14h`), 5h `100% left`
  - Compaction count: `1` done -> running **#2** (max before recommending a fresh-chat reset)

## Registered Surfaces
1. **Codex Desktop (`C:\Users\murad\.codex\config.toml`):** `[mcp_servers.tri_agent_hub]`, dynamic MSIX lookup verified across auto-update (`26.1215.4371.0` -> `26.1215.5372.0`).
2. **Antigravity Desktop (`C:\Users\murad\.gemini\config\plugins\tri-agent-hub\`):** `plugin.json`, `mcp_config.json`, `skills\tri-agent-hub\SKILL.md`, `rules\AGENTS.md`.
3. **Unified CLI:** `bin\tri-agent.mjs` / `bin\tri-agent.cmd` and standalone `bin\gemini-web.mjs` / `bin\gemini-web.cmd`.
4. **Core Hub Modules:** `bin\tri-agent-hubd.mjs`, `bin\mcp-shim.mjs`, `src\hub\{paths,registry,security,client}.mjs`, `src\hub\adapters\{antigravity,codex,gemini}.mjs`, `src\gemini\{browser,driver,markdown,paths,store}.mjs`.

## Completed & Verified Milestones
- **Milestone 1 (`gemini-web` CLI):** Invisible headless `--headless=new` + `Neon High`, multi-turn, attachments, `read`, `threads --remote`, Deep Research DOM calibration.
- **Milestone 2 (`tri-agent-hub` Built, Registered & E2E Verified — commit `07c8de5`):**
  - MCP stdio handshake (`7` tools), security guardrails (`WRITE_DENIED_PATH`, `Origin` 403, missing Bearer 401), Antigravity live turn (`AGY_BRIDGE_OK`), Codex live turn (`CODEX_BRIDGE_OK`, rename + read), Gemini thread listing.
- **Milestone 3 (Live Dogfooding: Gemini Web ↔ Antigravity `context-management` Audit — COMPLETE):**
  - Gemini Web thread: `ec0a2d40d8b95622` (`https://gemini.google.com/app/ec0a2d40d8b95622`, `Neon High`)
  - Target project: `E:\PROJECTS\GITHUB\az4mary\context-management` (`projectId: 16b4aad0-78c2-494f-a5d9-c9f50645149a`)
  - Antigravity Neon agent: `b5eb54bc-a6bd-4fa1-b1a3-4e8b5fd76c6a` (`gemini-4-neon-high`; subagent `91a40ea9-e30c-462e-af4d-30c91a5d9688`; archived superseded pro chat `6d8adb2e-fd2e-4ae9-943a-a9687bf6a7c4`)
  - Audit result from Gemini Web: **PASS WITH 2 PRIORITY HARDENING FIXES** (6 full passes, 1 conditional pass; `92.1%` KV-cache hit; `26,865` tokens = `5.2%` boot).
    - P0: Split `.agents/skills/context-window-architect/SKILL.md` (`21,849` B, 91% of `24,000`-byte cap).
    - P1: Add explicit Universal Cold-Boot Bundle to `AGENTS.md`.
    - P1: Remove `(or targeted line-range read)` exception in `raw/_index.md`.
    - P2: Split/guard `wiki/context-window-management-guide.md` (`118,796` B).
    - P2: Add PowerShell `ConvertFrom-Json` hint to `session-handover/SKILL.md`; use `[System.IO.File]::ReadAllLines().Length` for line counts.
  - Smoke-test edits still intact in `context-management`: `M memory-bank/activeContext.md` (+1), `M memory-bank/tasks.json` (+8). Revert with `git checkout -- memory-bank/activeContext.md memory-bank/tasks.json`.

## Exact 7 `tri-agent-hub` Bugs/Gaps to Fix Next
1. **`src\hub\adapters\antigravity.mjs`:** Wait for spawned child subagents (`transcript.jsonl` `conversationId`s) when parent flips to `RUN_STATE_IDLE`.
2. **`src\hub\adapters\gemini.mjs`:** Wire `AbortSignal` into `driver.mjs` so `job_cancel` actually unblocks `this.queue` instead of leaving cancelled Playwright calls wedged.
3. **`src\gemini\driver.mjs` + `gemini.mjs`:** Emit live `phase`/`hasStopBtn`/`userCount`/`modelCount`/`partialLen` heartbeats in `job_poll`, and only reload to recover silent SSE stalls once `userCount` has persisted.
4. **Antigravity MCP lease gap:** Antigravity does not inject `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` into MCP plugin child processes (only agent shells), so `hub_status` reports `antigravity.connected: false` until a shell pushes a lease.
5. **`bin\mcp-shim.mjs` + `antigravity.mjs`:** Add optional `projectId` and `readOnlyPrefix` (default `true`) args to `agent_run`; document exact model IDs (`gemini-4-neon-high`, etc.).
6. **`src\hub\adapters\gemini.mjs`:** Format `thread_read` output as real Markdown instead of `JSON.stringify(res, null, 2)`.
7. **`src\gemini\driver.mjs`:** Fix `--model neon --thinking medium` mode switching inside an existing `Neon High` thread.

## Key Artifact Pointers
- `docs\gemini-research-reply.md` (Gemini Web architecture reply from `c1d9835a555ccb4c`)
- `docs\hannah-consult-reply.md` (verbatim compaction ruling)
- Scratch audit data: `C:\Users\murad\.gemini\antigravity\brain\c2d26b75-1294-4d53-ac0d-1e2c79373615\scratch\{report-for-gemini.md,gemini-final-audit.json,ps-ground-truth.txt}`
