# Grounded Technical Brief: Windows Tri-Agent Communication Hub
Target System: **Antigravity Windows Desktop App** ↔ **ChatGPT Codex Windows Desktop App** ↔ **Gemini Web App (`gemini.google.com`)**
Host OS: Windows (PowerShell 5.1, Node.js `v22.23.1`, npm `10.9.8`, no system Python).

## User-Confirmed Design Requirements
1. **Gemini Web App (`gemini.google.com`)**:
   - Real consumer web chat using user's Google AI Pro subscription (`Auto`, `Helium`, `Neon` with Low/Medium/High thinking levels, Gems, Deep Research, file/image uploads).
   - Threads MUST be saved in the real Gemini web chat history so the user can inspect/continue them anytime.
   - **ALREADY PROVEN LIVE ON THIS MACHINE**: Dedicated Brave Browser (`159.1.101.67`) profile at `%LOCALAPPDATA%\tri-agent-bridge\brave-gemini-profile`, running 100% invisibly via `--headless=new` + `--remote-debugging-port=9333` + standard Chrome User-Agent + `playwright-core` `connectOverCDP` + `turndown` GFM Markdown conversion.
   - Verified live: `Neon High` takes ~2–4 minutes per thinking turn; `Auto` takes ~6–33s; file uploads (`--attach`), multi-turn follow-ups by `/app/<id>`, history readback, remote sidebar listing, and Deep Research (`Upload & tools -> More tools -> Deep research -> deep-research-confirmation-widget -> Start research`) all calibrated on live late-2026 DOM.
2. **Topology & Desktop UI Coupling**:
   - Bidirectional **Antigravity Desktop ↔ Codex Desktop** + shared **Gemini Web** bridge via a single local CLI + MCP hub.
   - **Shared native sessions where supported**: Threads appear in Codex Desktop's and Antigravity Desktop's sidebars/history so the user can inspect or continue them, while replies return cleanly to the caller.
   - **Safe read-only default with opt-in write mode** for cross-agent delegation between Antigravity and Codex.
   - Strict policy: Documented, sanctioned mechanisms only (no bypassing auth/challenges, no stealing cookies/secrets, no probing undocumented ports).

## Verified Local Facts: ChatGPT Codex Windows Desktop App
- Installed MSIX packages: `OpenAI.Codex` (`26.1215.4371.0`) + `OpenAI.CodexPrimaryRuntime`.
- Bundled CLI binary (not on PATH; dynamically discoverable via `(Get-AppxPackage OpenAI.Codex).InstallLocation + "\app\resources\codex.exe"`): `codex-cli 0.179.0-alpha.5.1`.
- `codex mcp-server` was **removed** in `0.179.0`.
- Active supported interfaces in `0.179.0`:
  - `codex app-server` (JSON-RPC over `--stdio`, `unix://`, `ws://`, plus `codex app-server daemon` using `%USERPROFILE%\.codex\app-server-control\app-server-control.sock` and `codex app-server proxy --sock <path>`, plus `generate-ts` / `generate-json-schema`). Supports `thread/start`, `thread/resume`, `thread/list`, `thread/name/set`, `turn/start` with per-turn `sandbox` (`read-only` vs `workspace-write`) and `approvalPolicy: "never"`.
  - `codex exec` / `codex exec resume` (`-s read-only|workspace-write`, `-C <dir>`, `--json`, `-o <file>`, `--skip-git-repo-check`, `--thread-source`). Note: `exec resume` cannot change `-s` sandbox mode, whereas `app-server` can.
  - `codex queue --thread <UUID|NAME> --message <TEXT>`.
- Thread storage: `%USERPROFILE%\.codex\sessions\YYYY\MM\DD\rollout-*.jsonl` + SQLite projections (`state_5.sqlite`, `thread_history_1.sqlite`, etc.) + `thread-writer-locks\`.
- MCP registration: `%USERPROFILE%\.codex\config.toml` (supports `codex mcp add` / `codex mcp list --json`; Windows paths must use single-quoted TOML literal strings `'C:\...'`; supports `startup_timeout_sec` and `tool_timeout_sec`; `mcp_lazy_stdio_startup` and `mcp_connection_sharing` are stable/enabled).

## Verified Local Facts: Antigravity Windows Desktop App
- Installed at `%LOCALAPPDATA%\Programs\Antigravity` (`Antigravity.exe` Electron app; `agy` CLI not currently installed on PATH).
- Documented local APIs & customization surfaces:
  - **Conversations API (`ConversationService`)**: Over Connect HTTP+JSON at `http://$ANTIGRAVITY_LS_ADDRESS/product.v1.ConversationService/<Method>` using headers `Content-Type: application/json`, `Connect-Protocol-Version: 1`, `x-antigravity-csrf-token: $ANTIGRAVITY_CSRF_TOKEN`.
  - Documented methods: `CreateConversation` (accepts `projectId`, `title`, `tags`, `model`, `prompt: [{"text": "..."}]`), `ListConversations`, `GetConversation` (`state.runState`: `RUN_STATE_IDLE | RUN_STATE_RUNNING | RUN_STATE_CANCELLING`), `UpdateConversation`, `DeleteConversation`.
  - Transcript files: `%USERPROFILE%\.gemini\antigravity\brain\<conversation-id>\.system_generated\logs\transcript.jsonl` (and `transcript_full.jsonl`).
  - Documented env vars injected by Antigravity into agent shells: `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`, `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_PROJECT_ID`, `ANTIGRAVITY_APP_DATA_DIR`.
  - **Plugins & MCP**: Global local plugins live at `%USERPROFILE%\.gemini\config\plugins\<name>\` with `plugin.json`, `mcp_config.json` (Stdio or Streamable HTTP), `skills/<skill>/SKILL.md`, `rules/AGENTS.md`, `hooks.json`. Global MCP config also exists at `%USERPROFILE%\.gemini\config\mcp_config.json`.
  - Sidecars directory exists at `%USERPROFILE%\.gemini\config\sidecars\`.
  - Note: Antigravity never allows hand-editing `~/.gemini/config/config.json`; local plugins with no required UI setup/secrets are discovered automatically and enabled by default.

## Key Architectural Questions to Finalize
1. **Codex -> Antigravity Desktop Inbound Leg**: Codex's spawned MCP process does NOT inherit `ANTIGRAVITY_LS_ADDRESS` or `ANTIGRAVITY_CSRF_TOKEN`. What is the cleanest, strictly sanctioned, Windows-reliable architecture so Codex can create/poll/read native Antigravity Desktop conversations (e.g., an Antigravity-hosted local loopback broker / Streamable HTTP MCP or plugin stdio-to-broker relay that receives `ANTIGRAVITY_*` env vars natively from Antigravity vs a shared local daemon vs `agy` CLI)? And how should follow-up turns to Antigravity work cleanly given `ConversationService` documents `CreateConversation` + `GetConversation` + `transcript.jsonl` (without a documented `AppendPrompt` RPC)?
2. **Antigravity -> Codex Desktop Leg**: Recommend exact protocol choice between `codex app-server --stdio` (JSON-RPC) vs `codex app-server proxy` (shared daemon socket) vs `codex exec --json`, including exact handling of Windows `thread-writer-locks`, Codex Desktop sidebar visibility, and clean read-only default (`sandbox: "read-only"`) with opt-in `workspace-write`.
3. **Concurrent Access & Long-Running Turn Architecture (MCP + CLI)**: Both Antigravity Desktop and Codex Desktop will simultaneously run MCP clients calling our hub, while Gemini `Neon High` takes 2–4 min and Deep Research takes 5–20 min (exceeding default MCP tool timeouts!). Should we design a **singleton local hub daemon** (owning the single headless Brave CDP browser, a job queue for async long-running jobs, and the shared thread registry) fronted by thin stdio MCP shims + CLI? Recommend the exact sync vs async (`start` / `poll` / `cancel`) tool pattern.
4. **Unified MCP Tool Surface, Security & Loop Prevention**: Propose the exact minimal-yet-complete MCP tool list, JSON schemas, `allowWrite` opt-in guardrails, per-user loopback auth token (`0600`/Windows ACL), and recursion loop prevention (`hopCount` / `maxHops`) across all 3 agents.
