---
name: tri-agent-hub
description: Delegate read-only or opt-in write tasks between Antigravity Desktop, Codex Desktop, and Gemini Web App (via invisible headless Brave CDP) using the tri-agent-hub MCP tools or CLI.
---

# Tri-Agent Hub

Use the `tri-agent-hub` MCP tools (`hub_status`, `agent_run`, `job_poll`, `job_cancel`, `thread_list`, `thread_read`, `thread_rename`) to communicate across all three desktop/web agents:

- **`codex`**: Routes to OpenAI Codex Desktop via `codex.exe app-server --stdio` (native threads appear in Codex Desktop's sidebar). Defaults to `read-only` sandbox; pass `allowWrite: true` only with an explicit allowlisted `cwd`.
- **`antigravity`**: Routes to Antigravity Desktop via `ConversationService` using the ephemeral in-memory lease. Note: Antigravity does not inject `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` into MCP plugin child processes (only agent shells), so run `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\tri-agent.mjs lease` from an Antigravity shell if `hub_status` reports `antigravity.connected: false`.
  - Exact model IDs: `gemini-4-neon-{low,medium,high,xhigh}`, `gemini-4-carbon-*`, `gemini-4-hydrogen-*`, `gemini-helium-*`, `gemini-3.5-flash-lite`, `gemini-3.8-flash-tiered`, `claude-{opus,sonnet}-5-5-*`.
  - Supports optional `projectId` and `readOnlyPrefix` (default `true`) on `agent_run`.
- **`gemini`**: Routes to consumer `gemini.google.com` via invisible headless Brave CDP (supports `Neon High`, `Auto`, file attachments, saved threads, and Deep Research). `job_poll` includes live `progress` heartbeats (`phase`, `hasStopBtn`, `userCount`, `modelCount`, `partialLen`).

## Async Long-Turn Pattern
1. Call `agent_run` with `waitMs` (default `25000ms`).
2. Fast turns return `status: "completed"` inline.
3. Long turns (e.g., Gemini `Neon High` or Deep Research) return `status: "running"` with `jobId`. Call `job_poll(jobId, waitMs=25000)` until `completed`, `failed`, or `cancelled`.
4. To stop an in-flight turn, call `job_cancel(jobId)`.

## Safety Defaults
- Always keep `allowWrite: false` unless the user explicitly asked for edits in an allowlisted directory.
- Do not bypass `LOOP_PREVENTED` errors (`hopCount`, `maxHops`, ping-pong cycle checks).
- CLI equivalent: `node E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\bin\tri-agent.mjs <status|lease|run|poll|cancel|threads|read|rename>`
