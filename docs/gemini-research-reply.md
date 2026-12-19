Thread: You are acting as my senior distributed-systems architect replacing a local research subagent. Read (https://gemini.google.com/app/c1d9835a555ccb4c)

### USER
You are acting as my senior distributed-systems architect replacing a local research subagent. Read the attached technical brief thoroughly and answer all 4 Key Architectural Questions in concrete, Windows-specific engineering detail for Node.js 22 ESM. Be opinionated: recommend ONE primary design for each leg (plus clean fallback), point out Windows-specific failure modes (process lifetimes, Windows Job Objects, file locks, MCP timeouts, TOML/JSON escaping, concurrent browser access, recursion loops), and give the exact proposed MCP tool list and component topology so we can immediately build and register it.

### ASSISTANT
## Component Topology

```plaintext
┌────────────────────────────┐          ┌────────────────────────────┐
│   Codex Windows Desktop    │          │ Antigravity Windows Desktop│
│  (OpenAI.Codex MSIX)       │          │ (Antigravity.exe Electron) │
│  ~/.codex/config.toml      │          │ ~/.gemini/config/plugins/  │
└─────────────┬──────────────┘          └─────────────┬──────────────┘
              │ stdio MCP                             │ stdio MCP (inherits ANTIGRAVITY_*)
              ▼                                       ▼
┌────────────────────────────┐          ┌────────────────────────────┐
│  mcp-shim.mjs --caller=cdx │          │  mcp-shim.mjs --caller=agy │
│  (Thin Node 22 ESM stdio)  │          │  (Thin Node 22 ESM stdio)  │
└─────────────┬──────────────┘          └─────────────┬──────────────┘
              │ HTTP/1.1 + Bearer Token               │ HTTP/1.1 + Bearer Token
              │ (127.0.0.1:<ephemeral>)               │ + pushes AGY env lease
              └───────────────────┬───────────────────┘
                                  ▼
              ┌───────────────────────────────────────┐
              │   tri-agent-hubd.mjs (Singleton Hub)  │
              │   Detached Node 22 ESM Background Proc│
              │   - Loopback HTTP API (127.0.0.1)     │
              │   - Async Job Queue + State Store     │
              │   - Thread Registry (SQLite / WAL)    │
              └───┬───────────────┬───────────────┬───┘
                  │               │               │
     Connect HTTP │   JSON-RPC    │  CDP (9333)   │
     (leased AGY  │   (--stdio)   │  playwright-  │
      addr+CSRF)  │               │  core         │
                  ▼               ▼               ▼
    ┌──────────────────┐ ┌────────────────┐ ┌──────────────────────────┐
    │ Antigravity LS   │ │ codex.exe      │ │ Brave Headless (9333)    │
    │ ConversationSvc  │ │ app-server     │ │ %LOCALAPPDATA%\tri-agent │
    └──────────────────┘ └────────────────┘ └──────────────────────────┘
```

All three surfaces—Codex MCP, Antigravity MCP, and your local `tri-agent` CLI—talk to **one singleton daemon (`tri-agent-hubd.mjs`)** over authenticated `127.0.0.1` HTTP.

## 1\. Codex → Antigravity Desktop Inbound Leg

**Primary Design: Antigravity-Spawned Plugin Shim → Ephemeral Lease Push to Singleton Hub** When Antigravity Desktop starts our global local plugin at `%USERPROFILE%\.gemini\config\plugins\tri-agent-hub\` (auto-discovered and enabled by default with zero UI setup), Antigravity natively injects `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`, `ANTIGRAVITY_PROJECT_ID`, and `ANTIGRAVITY_APP_DATA_DIR` into our `mcp-shim.mjs --caller=antigravity` process.

-   On startup (and via a 30s heartbeat), `mcp-shim.mjs` POSTs `{ lsAddress, csrfToken, defaultProjectId, pid }` over authenticated loopback HTTP to `tri-agent-hubd.mjs`.

-   `tri-agent-hubd.mjs` holds this **in-memory only** (never written to disk) as a leased Antigravity connector.

-   When Codex calls `agent_run(target="antigravity", ...)`, the hub calls `http://${lsAddress}/product.v1.ConversationService/CreateConversation` with `Connect-Protocol-Version: 1` and `x-antigravity-csrf-token`.

-   **Completion & Readback:** The hub polls `GetConversation` (exponential backoff: 500ms → 2s) until `state.runState` transitions out of `RUN_STATE_RUNNING` to `RUN_STATE_IDLE` or `RUN_STATE_CANCELLING`. Once idle, it reads the final assistant turn from `%USERPROFILE%\.gemini\antigravity\brain\<conversation-id>\.system_generated\logs\transcript.jsonl` (falling back to `transcript_full.jsonl`).

**Clean Fallback:** If Antigravity Desktop is closed or the plugin shim hasn't checked in (lease expired / `ECONNREFUSED`), the hub returns a structured `TARGET_OFFLINE` error telling the caller Antigravity Desktop must be open. (Do not attempt to scrape Electron memory or probe ports—that violates the strict sanctioned-mechanisms policy.)

**Handling Follow-Up Turns Without `AppendPrompt`:** Because `ConversationService` documents `CreateConversation`, `GetConversation`, `ListConversations`, `UpdateConversation`, and `DeleteConversation` without an `AppendPrompt` RPC:

-   **Model logical threads in the Hub's Thread Registry (`logicalThreadId` → `[convId_1, convId_2, ...]`).**

-   When a caller passes `threadId` for an Antigravity follow-up, the hub reads the prior turn's `transcript.jsonl`, extracts a bounded context digest (last user prompt + final assistant response, capped at ~8–12 KB), and calls `CreateConversation` with:

    -   `title`: `"[Cont. #2] <original title>"`

    -   `tags`: `["tri-agent", "chain:<logicalThreadId>"]`

    -   `prompt`: `[{"text": "<structured continuation header + prior context digest + new user message>"}]`

-   This keeps every turn natively visible in Antigravity's sidebar, requires zero undocumented RPCs, and preserves full multi-turn continuity for Codex/CLI callers.

**Windows-Specific Failure Modes (Leg 1):**

-   **Antigravity restart invalidates `LS_ADDRESS` / `CSRF_TOKEN`:** Always check `GetConversation` / `CreateConversation` for `401`/`403`/`ECONNREFUSED`; on failure, evict the stale in-memory lease immediately so the next Antigravity shim heartbeat refreshes it.

-   **`transcript.jsonl` partial-line / file-lock race:** On Windows, Antigravity may flush `transcript.jsonl` a few milliseconds after `runState` flips to `RUN_STATE_IDLE`. Open the file with `fs.promises.readFile` using a 3-attempt retry (150ms, 300ms, 600ms) on `EBUSY`/`EACCES`, and parse line-by-line ignoring any trailing incomplete JSON line.

## 2\. Antigravity → Codex Desktop Leg

**Primary Design: Hub-Managed `codex app-server --stdio` (JSON-RPC)** Do **not** use `codex exec` as the primary path (since `exec resume` cannot switch `-s` sandbox modes), and do **not** bind directly to `codex app-server proxy --sock` as primary (Windows AF\_UNIX socket lifecycle and daemon ownership by Codex Desktop can break across MSIX updates). Instead, let `tri-agent-hubd.mjs` spawn and supervise a single persistent `codex.exe app-server --stdio` child process:

-   **Dynamic Binary Discovery:** Never hardcode the MSIX versioned path (`26.1215.4371.0` will change on auto-update). On hub startup (and on `ENOENT`), resolve `codex.exe` via:

    ```powershell
    powershell.exe -NoProfile -Command "(Get-AppxPackage OpenAI.Codex).InstallLocation"
    ```

    and append `\app\resources\codex.exe`.

-   **Per-Turn Sandbox & Sidebar Visibility:**

    -   Use JSON-RPC `thread/start`, `thread/resume`, `thread/list`, `thread/name/set`, and `turn/start`.

    -   Threads created via `app-server` write directly to `%USERPROFILE%\.codex\sessions\YYYY\MM\DD\rollout-*.jsonl` and update Codex's SQLite projections (`state_5.sqlite`, `thread_history_1.sqlite`), so they appear natively in Codex Desktop's sidebar.

    -   Enforce `approvalPolicy: "never"` on every `turn/start` so headless cross-agent calls never hang waiting for an interactive UI click.

    -   Default `sandbox: "read-only"`. Only pass `sandbox: "workspace-write"` when the tool call explicitly sets `allowWrite: true` **and** passes the hub's write-guardrail check (see Section 4).

**Clean Fallback:** `codex.exe exec --json --skip-git-repo-check -s read-only -C <dir> -o <tmpfile>` for one-shot read-only tasks if `app-server --stdio` crashes or fails schema handshake.

**Windows-Specific Failure Modes (Leg 2):**

-   **`thread-writer-locks\` contention:** If the user is actively typing in a Codex Desktop thread while our hub calls `thread/resume` + `turn/start` on the same UUID, Codex's `thread-writer-locks\` will reject or deadlock the write. **Mitigation:** Maintain an in-hub per-`threadId` mutex, and if `app-server` returns a lock error, surface a clean `THREAD_LOCKED_BY_UI` error (never delete lock files manually).

-   **Orphaned `codex.exe` on Hub crash:** Windows does not have Linux `PR_SET_PDEATHSIG`. If `tri-agent-hubd.mjs` is killed via Task Manager, `codex.exe` can linger and hold `thread-writer-locks\`. **Mitigation:** Register `SIGINT`/`SIGTERM` handlers for graceful `codex.exe` shutdown, and on hub startup, write the child PID to `%LOCALAPPDATA%\tri-agent-bridge\state\children.json` so a restarted hub can verify and reap any stale `codex app-server` it previously spawned.

## 3\. Concurrent Access & Long-Running Turn Architecture

**Primary Design: Singleton Local Hub Daemon + Thin Stdio MCP Shims + Sync-with-Budget / Async Job Pattern** Yes—a **singleton local hub daemon (`tri-agent-hubd.mjs`)** is mandatory here. If Antigravity and Codex each spawned their own heavyweight MCP server, you would immediately hit:

1.  Two `playwright-core` instances fighting over `brave.exe --remote-debugging-port=9333` and `%LOCALAPPDATA%\tri-agent-bridge\brave-gemini-profile` (Chromium profile lock crash).

2.  Split-brain thread registries and duplicate `codex app-server` processes fighting over `thread-writer-locks\`.

3.  MCP tool timeouts on Gemini `Neon High` (2–4 min) and Deep Research (5–20 min).

**Daemon Lifecycle & Windows Job Object Gotcha:**

-   Both Antigravity and Codex spawn `mcp-shim.mjs` inside **Windows Job Objects** (with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`). If `mcp-shim.mjs` spawns `tri-agent-hubd.mjs` naively, Windows will kill the hub (and headless Brave!) the moment either desktop app closes or restarts its MCP client.

-   **Fix:** `mcp-shim.mjs` checks `%LOCALAPPDATA%\tri-agent-bridge\run\hub.json` (containing `{ pid, port, startedAt }`) and hits `GET [http://127.0.0.1](http://127.0.0.1):<port>/health`. If not running, it spawns `tri-agent-hubd.mjs` with `{ detached: true, stdio: 'ignore', windowsHide: true }` **via `cmd.exe /c start "" /B` or `PowerShell Start-Process -WindowStyle Hidden`** (which breaks out of the parent's Job Object if `JOB_OBJECT_LIMIT_BREAKAWAY_OK` is set; even better, provide an optional Windows Task Scheduler "At log on" entry for `tri-agent-hubd.mjs` so it runs in its own clean session outside both apps' Job Objects).

-   **Single-Instance Lock:** `tri-agent-hubd.mjs` acquires an exclusive lock on `%LOCALAPPDATA%\tri-agent-bridge\run\hub.lock` using `fs.open(..., 'wx')` + PID liveness check, and binds `127.0.0.1:0` (or a preferred port like `127.0.0.1:47821` with fallback) before atomically writing `hub.json` (write `.tmp` → `fs.rename`).

-   **Brave CDP Serialization:** The hub owns a single `playwright-core` `connectOverCDP('[http://127.0.0.1:9333](http://127.0.0.1:9333)')` connection and a **serialized Gemini tab/turn queue** (concurrency = 1 per Gemini chat tab, or 1 dedicated tab per active job, serialized during prompt submission and Deep Research confirmation clicks so DOM state never collides).

**Sync-with-Budget + Async (`start` / `poll` / `cancel`) Pattern:**

-   Every `agent_run` call accepts `waitMs` (default `25000`, max `45000`—safely under default MCP tool timeouts).

-   **Fast turns** (e.g., Gemini `Auto` at 6–33s, quick Codex read-only queries) finish within `waitMs` and return `{ status: "completed", threadId, replyMarkdown, ... }` in **one** MCP call.

-   **Long turns** (Gemini `Neon High` 2–4 min, Deep Research 5–20 min, heavy Codex edits) hit `waitMs`, return `{ status: "running", jobId, threadId, pollAfterMs: 10000 }`, and continue executing inside `tri-agent-hubd.mjs`.

-   The caller then invokes `job_poll(jobId, waitMs=25000)` (long-polling!) until `completed | failed | cancelled`, or `job_cancel(jobId)` to abort.

**Clean Fallback:** For Codex `config.toml`, also set `tool_timeout_sec = 120` and `startup_timeout_sec = 30` as defense-in-depth.

## 4\. Unified MCP Tool Surface, Security & Loop Prevention

### Exact Proposed MCP Tool List (7 Tools)

Use `@modelcontextprotocol/server` (v2, Node 22 ESM, `zod/v4`) or `@modelcontextprotocol/sdk` (v1) with `stdio` transport on `mcp-shim.mjs`. Never write to `stdout` in `mcp-shim.mjs` (all logs to `stderr` or hub log file).

| Tool Name | Purpose | Key Input Schema Fields |
| --- | --- | --- |
| `hub_status` | Health check, connected agents, active jobs | `{}` |
| `agent_run` | Start or continue a turn on `codex`, `antigravity`, or `gemini` | `target: "codex"|"antigravity"|"gemini"`, `prompt: string`, `threadId?: string`, `cwd?: string`, `model?: string`, `thinkingLevel?: "low"|"medium"|"high"`, `deepResearch?: boolean`, `attachments?: string[]`, `allowWrite?: boolean` (default `false`), `waitMs?: number` (default `25000`), `trace?: { traceId: string, hopCount: number, maxHops?: number }` |
| `job_poll` | Long-poll an async job (`Neon High`, Deep Research, long Codex turns) | `jobId: string`, `waitMs?: number` (default `25000`) |
| `job_cancel` | Cancel a running job (aborts Codex turn / stops Brave generation) | `jobId: string` |
| `thread_list` | List recent native/hub threads across one or all agents | `target?: "codex"|"antigravity"|"gemini"`, `limit?: number` (default `20`) |
| `thread_read` | Read normalized Markdown history of a thread | `target: "codex"|"antigravity"|"gemini"`, `threadId: string`, `lastN?: number` (default `10`) |
| `thread_rename` | Rename a thread in the hub registry (and Codex via `thread/name/set`) | `target: "codex"|"antigravity"|"gemini"`, `threadId: string`, `title: string` |

### Security: Loopback Auth & `allowWrite` Guardrails

-   **Why `127.0.0.1` + Bearer Token over Windows Named Pipes:** Node.js (`libuv`) creates Windows named pipes with default security descriptors and no native API to tighten pipe ACLs. Binding `127.0.0.1` + requiring a 256-bit random `Authorization: Bearer <token>` header is strictly safer and simpler in Node 22.

-   **Windows ACL Lock on Token File:** On first hub boot, generate `%LOCALAPPDATA%\tri-agent-bridge\run\hub.token` and lock it to the current user via `icacls`:

    ```powershell
    icacls "%LOCALAPPDATA%\tri-agent-bridge\run\hub.token" /inheritance:r /grant:r "%USERNAME%:(R,W)"
    ```

    Verify constant-time comparison (`crypto.timingSafeEqual`) on every HTTP request, and reject any request with an `Origin` header (prevents browser DNS-rebinding/CSRF attacks against `127.0.0.1`).

-   **`allowWrite` Opt-In Guardrails:**

    -   Default `allowWrite: false` everywhere (`sandbox: "read-only"` for Codex; read-only system instruction prefix for Antigravity).

    -   `allowWrite: true` is **only** honored if: (1) `cwd` is explicitly provided and resolves inside an allowlisted workspace root in `%LOCALAPPDATA%\tri-agent-bridge\config.json`, and (2) `hopCount === 0` (optional policy: block transitive write escalation from a delegated sub-agent).

### Recursion Loop Prevention (`hopCount` / `maxHops`)

-   Every `agent_run` call stamps a hidden/structured metadata block into the outgoing prompt: `[tri-agent-meta traceId=<uuid> hop=<n> maxHops=2 origin=<caller>]`

-   The hub tracks `traceId` in memory (TTL 30 min) and enforces:

    1.  **Hard Hop Cap:** Reject with `LOOP_PREVENTED` if `hopCount >= maxHops` (default `maxHops = 2`).

    2.  **Ping-Pong Cycle Detection:** Track the call stack per `traceId` (e.g., `antigravity -> codex -> antigravity`). If `target` is already active in the current in-flight call chain for `traceId`, reject immediately.

    3.  **Self-Call Block:** `mcp-shim.mjs` injects `--caller=codex` or `--caller=antigravity`; the hub rejects `caller === target` unless explicitly flagged `allowSelf: true`.

### Exact Registration Snippets (Windows Escaping)

**1\. Codex (`%USERPROFILE%\.codex\config.toml`)** — use single-quoted TOML literal strings so Windows backslashes are never escaped:

```initoml
[mcp_servers.tri_agent_hub]
command = 'C:\Program Files\nodejs\node.exe'
args = ['C:\Users\<YOU>\tri-agent-hub\bin\mcp-shim.mjs', '--caller=codex']
startup_timeout_sec = 30
tool_timeout_sec = 120
```

**2\. Antigravity Plugin (`%USERPROFILE%\.gemini\config\plugins\tri-agent-hub\mcp_config.json`)** — JSON requires doubled backslashes (`\\`):

```json
{
  "mcpServers": {
    "tri-agent-hub": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "C:\\Users\\<YOU>\\tri-agent-hub\\bin\\mcp-shim.mjs",
        "--caller=antigravity"
      ]
    }
  }
}
```

Would you like me to scaffold the Node.js 22 ESM repository layout (`tri-agent-hubd.mjs`, `mcp-shim.mjs`, and the Codex/Antigravity/Gemini adapters) next?

