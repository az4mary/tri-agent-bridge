# Tri-Agent Bridge — Progress & Final Handover

## Current State Snapshot
- **Project Root:** `C:\Users\murad\.gemini\antigravity\scratch\tri-agent-bridge` (Node.js `v22.23.1`, npm `10.9.8`, ESM, PowerShell 5.1, no system Python)
- **Dedicated Brave Profile (excluded from Git):** `C:\Users\murad\AppData\Local\tri-agent-bridge\brave-gemini-profile` (signed into user's Google AI Pro account `Nano Real Invest`)
- **Runtime State:** Clean — hub daemon stopped cleanly after E2E verification (`0` active `tri-agent-hubd` / `brave-gemini-profile` / subagent processes). Auto-starts on demand via `mcp-shim.mjs` or `node .\bin\tri-agent.mjs daemon start`.
- **Goal Status:** **COMPLETE & VERIFIED END-TO-END** across all 3 legs (Antigravity Desktop, Codex Desktop, Gemini Web App).

## Registered Surfaces
1. **Codex Desktop (`C:\Users\murad\.codex\config.toml`):**
   - `[mcp_servers.tri_agent_hub]` using single-quoted TOML literal strings (`startup_timeout_sec = 30`, `tool_timeout_sec = 120`).
   - Verified via `codex.exe mcp list --json` (`enabled: true`).
2. **Antigravity Desktop (`C:\Users\murad\.gemini\config\plugins\tri-agent-hub\`):**
   - `plugin.json`, `mcp_config.json`, `skills/tri-agent-hub/SKILL.md`, `rules/AGENTS.md`.
   - Injects `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` into `mcp-shim.mjs --caller=antigravity`, which pushes an **in-memory-only** lease to the hub on startup and every 30s.
3. **Unified CLI (`bin\tri-agent.mjs` & `bin\tri-agent.cmd`):**
   - Commands: `status`, `daemon start|stop|status`, `lease`, `run`, `poll`, `cancel`, `threads`, `read`, `rename`.
4. **Gemini Web CLI (`bin\gemini-web.mjs` & `bin\gemini-web.cmd`):**
   - Standalone CLI for `gemini.google.com` via invisible headless Brave CDP (`--headless=new` + Chrome UA).

## Component Layout
- `bin\tri-agent-hubd.mjs` — Singleton loopback HTTP daemon (`127.0.0.1:47821` with fallback), exclusive `hub.lock`, Bearer token auth (`hub.token` locked via `icacls`), `Origin`-header rejection, async job runner with long-poll & cancel, `allowWrite` workspace allowlist, and `traceId` / `hopCount` / cycle-detection loop guard.
- `bin\mcp-shim.mjs` — Thin stdio MCP server (`@modelcontextprotocol/sdk` + `zod`) exposing 7 tools: `hub_status`, `agent_run`, `job_poll`, `job_cancel`, `thread_list`, `thread_read`, `thread_rename`.
- `bin\tri-agent.mjs` / `bin\tri-agent.cmd` — Unified CLI client.
- `src\hub\paths.mjs`, `src\hub\registry.mjs`, `src\hub\security.mjs`, `src\hub\client.mjs`.
- `src\hub\adapters\antigravity.mjs` — `ConversationService` + bounded `transcript.jsonl` digest continuation chains (`[Cont. #N]`).
- `src\hub\adapters\codex.mjs` — Dynamic MSIX `codex.exe` lookup + persistent `codex app-server --stdio` JSON-RPC client, per-thread mutex, `approvalPolicy: "never"`, `readOnly` default vs `workspaceWrite` opt-in, `children.json` orphan cleanup.
- `src\hub\adapters\gemini.mjs` — Serialized queue wrapper around `src\gemini\driver.mjs`.

## Live Verification Summary (All Passed)
- **MCP Stdio Handshake:** `MCP_INIT_OK server=tri-agent-hub v=0.1.0`, `7` tools exposed cleanly.
- **Security Guardrails:**
  - `allowWrite: true` outside `allowWriteRoots` (`C:\Windows\System32`) → `WRITE_DENIED_PATH` (403).
  - Request with `Origin` header → HTTP `403`.
  - Request without Bearer token → HTTP `401`.
- **Antigravity Desktop Leg:** Live `CreateConversation` (`flash`) completed in 4.8s (`threadId: agy-cc0896a7`, native `098a799b-fa73-43b2-8372-ac0ab7434e37`, reply `AGY_BRIDGE_OK`). `ListConversations` verified live.
- **Codex Desktop Leg:** Live `thread/start` + `turn/start` (`effort: low`) completed (`threadId: 01a28ebf-367e-7f42-b002-24b12ae73cc1`, reply `CODEX_BRIDGE_OK`). `thread/name/set` renamed to `Tri-Agent Bridge Smoke Test` and `thread/read` verified full turn history.
- **Gemini Web Leg:** Hub `threads --target gemini` returned saved threads cleanly. Earlier standalone live checks verified `HEADLESS_NEON_OK` (`93bbedb4b45f96a5`), multi-turn follow-up (`bbefc72a8a451716`), file upload (`UPLOAD_VERIFIED_9918`), Deep Research plan calibration, and full `Neon High` architecture reply (`c1d9835a555ccb4c`, saved in `docs\gemini-research-reply.md`).

## Exact Gemini Web Thread Pointers
- `tri-agent-research`: `c1d9835a555ccb4c` (`https://gemini.google.com/app/c1d9835a555ccb4c`) → `docs\gemini-research-reply.md`
- Smoke IDs: `93bbedb4b45f96a5`, `bbefc72a8a451716`, `896ef2ae29f87a69`, `06c2b9ccf3469f0a`

## Operational Notes / Relocation Checklist
- When moving `tri-agent-bridge` out of `scratch\` to a permanent folder later, update the path in:
  1. `C:\Users\murad\.codex\config.toml` (`[mcp_servers.tri_agent_hub].args`)
  2. `C:\Users\murad\.gemini\config\plugins\tri-agent-hub\mcp_config.json` (`mcpServers.tri-agent-hub.args`)
  3. `C:\Users\murad\.gemini\config\plugins\tri-agent-hub\skills\tri-agent-hub\SKILL.md` (CLI reference line)
- Windows Job Objects note: When launched from a short-lived shell command, `tri-agent-hubd` exits with that shell's Job Object; when launched by Antigravity/Codex Desktop's persistent MCP shim, it stays running for the desktop session. (Optional: add a Windows Task Scheduler "At log on" task for `tri-agent-hubd.mjs` to survive restarts of both apps.)
