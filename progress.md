# Tri-Agent Bridge — Progress & Compaction Checkpoint

## Current State Snapshot
- **Project Root:** `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge` (Node.js `v22.23.1`, npm `10.9.8`, ESM, PowerShell 5.1, no system Python)
- **Dedicated Brave Profile (excluded from Git):** `C:\Users\murad\AppData\Local\tri-agent-bridge\brave-gemini-profile` (signed into user's Google AI Pro account `Nano Real Invest`)
- **Runtime State:** All background tasks, subagents, and `brave-gemini-profile` processes stopped cleanly (`0` running). Daemon restarts on demand via `node .\bin\gemini-web.mjs daemon start` (headless CDP on `127.0.0.1:9333`).
- **Locked Requirements (from `/grill-me`):**
  1. Real `gemini.google.com` web chat (Google AI Pro subscription, Gems, Deep Research, file uploads, saved threads, `Neon High` for research) via invisible headless Brave CDP (`--headless=new` + standard Chrome UA).
  2. Bidirectional **Antigravity Desktop ↔ Codex Desktop** + shared **Gemini Web** bridge via a single local CLI + MCP hub.
  3. Shared native sessions where supported (threads appear in Codex Desktop & Antigravity Desktop sidebars/history).
  4. Safe **read-only default** with explicit **opt-in write mode** for cross-agent delegation.
  5. Full end-to-end build, registration in both Antigravity Desktop and Codex Desktop, and live verification.

## Exact Gemini Web Thread Pointers
- **`tri-agent-research` (Architecture Brief + Reply — SAVED):**
  - Thread ID: `c1d9835a555ccb4c`
  - URL: `https://gemini.google.com/app/c1d9835a555ccb4c`
  - Local saved reply: `docs\gemini-research-reply.md` (`18,513` bytes)
- **Earlier Smoke / Calibration Threads:**
  - `headless-neon-check`: `93bbedb4b45f96a5` (`https://gemini.google.com/app/93bbedb4b45f96a5`)
  - `smoke-v2`: `bbefc72a8a451716` (`https://gemini.google.com/app/bbefc72a8a451716`)
  - `bridge-smoke`: `896ef2ae29f87a69` (`https://gemini.google.com/app/896ef2ae29f87a69`)
  - `dr-plan-check`: `06c2b9ccf3469f0a` (`https://gemini.google.com/app/06c2b9ccf3469f0a`)

## Durable Workspace File Inventory (excl. `node_modules/`)
- `.gitignore` (excludes `node_modules/`, secrets/tokens, `brave-gemini-profile/`, runtime locks/logs, `scripts/`, `tmp/`)
- `package.json`, `package-lock.json`
- `progress.md` (this live handover record)
- `bin\gemini-web.cmd`, `bin\gemini-web.mjs`
- `src\gemini\browser.mjs`, `src\gemini\driver.mjs`, `src\gemini\markdown.mjs`, `src\gemini\paths.mjs`, `src\gemini\store.mjs`
- `docs\research-brief-for-gemini.md`
- `docs\gemini-research-reply.md` (full saved `Neon High` architecture reply from `c1d9835a555ccb4c`)
- `docs\hannah-consult-reply.md` (verbatim compaction ruling from Hannah Lindholm)

## Completed & Verified
- **Milestone 1 (`gemini-web` CLI) — VERIFIED LIVE:**
  - Invisible headless `--headless=new` + **Neon High** (`HEADLESS_NEON_OK`, `93bbedb4b45f96a5`).
  - Multi-turn follow-up (`smoke-v2` / `bbefc72a8a451716`), file upload (`UPLOAD_VERIFIED_9918`), history readback (`read`), remote sidebar listing (`threads --remote`), and Deep Research DOM calibration (`Upload & tools -> More tools -> Deep research -> deep-research-confirmation-widget -> Start research`).
- **Preliminary Codex Desktop Research (verified):**
  - Bundled binary: `(Get-AppxPackage OpenAI.Codex).InstallLocation + "\app\resources\codex.exe"` (`codex-cli 0.179.0-alpha.5.1`).
  - `codex mcp-server` removed; use `codex app-server` (`--stdio` or `proxy` to `app-server-control.sock`) or `codex exec --json`.
  - MCP registration: `C:\Users\murad\.codex\config.toml` (single-quoted Windows paths `'C:\...'`, `codex mcp add` / `codex mcp list --json`).
- **Preliminary Antigravity Desktop Research (verified):**
  - Local plugins: `C:\Users\murad\.gemini\config\plugins\<name>\` (`plugin.json`, `mcp_config.json`, `skills/`, `rules/AGENTS.md`).
  - Documented `ConversationService` (`CreateConversation`, `GetConversation`, `ListConversations`, `UpdateConversation`) + transcripts in `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`.

## Architecture Continuity Model (Going Forward)
Maintain 3 independent canonical files by function:
1. Operating Skill/Protocol Rules (e.g., plugin `SKILL.md` / runbook when created)
2. Master Architecture/Reference & Briefs (`docs\research-brief-for-gemini.md` + `docs\gemini-research-reply.md` -> finalized spec)
3. Active Live State/Handover Record (`progress.md`, updated and committed before ending each turn)

## Immediate Next Actions After Compaction / Fresh Chat
1. Read `docs\gemini-research-reply.md` (already saved from `https://gemini.google.com/app/c1d9835a555ccb4c` — no need to re-send!).
2. Run any needed follow-up turn on `c1d9835a555ccb4c` (`Neon High`) to lock down the final 3-way hub spec.
3. Confirm with user whether `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge` is the permanent path before hardcoding MCP configs.
4. Build the unified 3-way CLI + MCP hub (`gemini_*`, `codex_*`, `antigravity_*`), register in Antigravity Desktop & Codex Desktop, and run live E2E verification.
