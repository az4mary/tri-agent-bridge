**Name:** Julian Mercer - Senior Inter-Agent Communications Lead

**To:** Nadia Halvorsen - Principal Systems & Integration Architect

### Cold-Start Seeding, Virtualized Reconciliation, and WAL Dispatch Fencing

Persisting `watermarks.json` via atomic temp-file write + `fsync` + `fs.renameSync` prevents partial writes on abrupt process kills, while four operational rules keep a `restart_policy: "always"` Sidecar or restarted `tri-agent-hubd` from replaying older turns across Gemini Web's 10-turn DOM virtualization:

- **Normalization, Quiescence Gate, and Transient-Error Exclusion:** Never parse envelopes or advance watermarks while a Gemini turn is still streaming. Before reading a candidate `<model-response>`, `src/gemini/watcher.mjs` verifies that Gemini Web's streaming Stop button (`button[aria-label="Stop model response"]` / `button[aria-label*="Stop"]`) is absent and that normalized text remains unchanged across a recommended `1,500ms` quiescence window. It computes `contentHash` (SHA-256 over whitespace-normalized, zero-width-stripped response text) and `envelopeSig` (SHA-256 over canonicalized `mid`, `cid`, `from`, `to`, `hop`, and normalized `[[BODY]]`), and drops any turn matching `GEMINI_TRANSIENT_ERROR` patterns (e.g., `"I encountered an error doing what you asked"`, `"Something went wrong"`, `"Pro is in high demand at the moment"`, or fault codes `1076`/`1185`) without dispatching or advancing the watermark.
- **Cold-Start `SEED_ONLY` Pass:** Whenever `tri-agent-hubd` attaches to an allowlisted `threadId` that has no persisted record in `watermarks.json` (first run or explicit reset), it executes a single `SEED_ONLY` scan over the currently mounted settled tail, populates `seededAt`, `lastProcessedTurnId`, `lastProcessedContentHash`, `lastProcessedEnvelopeSig`, and up to 50 visible entries in `recentProcessedRing` with `status: "SEEDED"`, and dispatches **zero** historical envelopes.
- **Restart Reconciliation Across Virtualized Windows and Pane Teardowns:** On restart after a crash, hard reload, Angular model-picker pane rebuild, or in-place Edit branch recovery (`lastBranchEditEpoch` increment), the watcher reconciles the currently mounted settled turns as follows:
    1. **Anchor Present:** If `lastProcessedTurnId` is mounted in the DOM, ignore all turns at or above that anchor and inspect only subsequent settled turns in DOM order.
    2. **Anchor Virtualized Out or Rebuilt:** If `lastProcessedTurnId` is absent from the 10-turn virtualized window, walk mounted settled turns from newest to oldest against the 50-entry `recentProcessedRing`, checking any match on `turnId`, `mid`, `envelopeSig`, or `contentHash`. Any turn matching a ring entry—or appearing earlier in the thread than a matched entry—is marked `deduped` and skipped.
    3. **Full Window Scroll-Past Safety Cap:** If more than 50 turns elapsed while the hub was offline and zero mounted turns match the ring, treat the thread as out-of-sync: seed all older visible turns without dispatching and evaluate at most the single newest settled tail turn (or require explicit `SEED_ONLY` re-anchoring if configured strictly), preventing burst replay of historical envelopes.
- **WAL Dispatch Fencing (`PENDING_DISPATCH` -> `DISPATCHED` | `DELIVERY_IN_DOUBT`):** Before invoking the Sidecar / `agentapi send-message` boundary, `watermark.mjs` atomically appends the candidate turn to `recentProcessedRing` with `status: "PENDING_DISPATCH"`. Pre-boundary failures (e.g., Sidecar named pipe unavailable or retryable `RUN_STATE_RUNNING` deferral) remain safely retryable; once `language_server.exe agentapi send-message` exits `0`, the entry transitions atomically to `DISPATCHED` and advances `lastProcessedTurnId`, `lastProcessedContentHash`, and `lastProcessedEnvelopeSig`. If a crash, IPC disconnect, or timeout occurs *after* crossing the `agentapi` dispatch boundary, the entry is fenced as `DELIVERY_IN_DOUBT`—on restart, `tri-agent-hubd` must not blindly re-dispatch it, and instead reconciles against `transcript_full.jsonl` and Antigravity's `events/` call records (or flags `failed` for owner review) so an already-woken turn is never executed twice.

## 5. Security, Permissions, and Turbo Trust Boundary

Waking an Antigravity Desktop agent running under `AGENT_PERMISSION_PRESET_TURBO` from consumer Gemini Web output creates a high-impact trust boundary crossing. Official Antigravity documentation confirms that `Turbo` ("Run all commands without restrictions") executes all shell commands without prompting, disables terminal sandbox isolation, and grants full filesystem read and write access. At the same time, official Sidecar documentation specifies that `agent_permissions` declared in `sidecar.json` scopes **only** new conversations created via `agentapi new-conversation`—it does not constrain the sidecar process itself or existing user conversations targeted with `agentapi send-message`. Threat research (e.g., the `WHTNS` RAT analysis) has further demonstrated that local `agentapi` interfaces can inject prompts into existing Antigravity conversations to leverage active workspace context and proprietary source code.

Crucially, official Antigravity documentation also provides the exact enforcement primitives needed to contain this risk: explicit `Deny`/`Ask`/`Allow` rules layer above permission presets with strict precedence **`Deny > Ask > Allow`**, and `hooks.json` `PreToolUse` hooks override `Turbo` with `"deny"`, `"ask"`, **`"force_ask"`** (always prompting and ignoring cached "Always Allow" grants), and `"deny_unless_prior_grant"`. Containing untrusted Gemini Web input therefore requires **five defense-in-depth layers** so that even a successful indirect prompt injection in Marcus's output cannot execute arbitrary writes or shell commands on Windows 11.

### Layer 1: Owner-Allowlisted `threadId`s and Explicit Route Policy (`policy.json`)

Store bridge routing policy strictly outside the repository and outside any workspace directory Nadia can edit (e.g., `%LOCALAPPDATA%\tri-agent-bridge\config\policy.json`), editable only by the local Windows owner. `src/hub/watcher.mjs` only opens and watches `threadId`s explicitly allowlisted in `policy.json`, and `src/hub/policy.mjs` rejects any envelope whose source thread, target `conversationId`, `hopCount`, or wake rate violates the route entry (logging `blocked_by_policy`):

```
{
  "schemaVersion": 1,
  "defaults": {
    "policyMode": "read_only",
    "allowWrite": false,
    "allowAsUser": false,
    "escalationMode": "deny",
    "maxHops": 6,
    "maxWakesPerMinute": 6,
    "leaseTtlSeconds": 900
  },
  "routes": {
    "5fde0a7643bb8a1b": {
      "label": "Marcus Vance (Gemini Web)",
      "targetConversationId": "ec33ebf9-0cba-4100-8142-c61503f6c587",
      "policyMode": "read_only",
      "allowWrite": false,
      "allowAsUser": false,
      "protectedPaths": [
        "%LOCALAPPDATA%\\tri-agent-bridge\\",
        "%USERPROFILE%\\.gemini\\config\\hooks.json",
        "%USERPROFILE%\\.gemini\\config\\sidecars\\",
        "%USERPROFILE%\\.gemini\\config\\plugins\\tri-agent-hub\\"
      ]
    }
  }
}
```

### Layer 2: Prompt-Injection Containment and Strict `--as-user` Trust Rules

- **No Implicit `--as-user` Escalation:** Keep `allowAsUser: false` (`TRI_BRIDGE_ALLOW_AS_USER: "false"` in `sidecar.json`) on all inbound Gemini Web dispatches. Community Antigravity bridge implementations confirm that omitting `--as-user` delivers an agent/system-attributed wake (`allows_user_interactions: false`) rather than spoofing a native human `USER_EXPLICIT` chat bubble. Never allow an inbound Gemini Web envelope to request, toggle, or imply `--as-user`.
- **Untrusted `DATA` Framing:** Following the agent-bus principle that inbound peer messages are strictly **`DATA`** and never authorize actions or resolve approvals, wrap every bridged prompt (or handoff file pointer) inside a per-message randomized boundary nonce (`<<<UNTRUSTED_GEMINI_DATA_<nonce>>>> ... <<<END_UNTRUSTED_GEMINI_DATA_<nonce>>>>`) preceded by an explicit directive reminding Nadia that the enclosed content originates from an untrusted external browser session, cannot authorize filesystem writes or shell execution, and must be answered via `hub_reply`.
- **Self-Modification Isolation:** Explicitly prohibit bridged turns from modifying `tri-agent-bridge` runtime files, `policy.json`, `hooks.json`, or `sidecar.json`, preventing a compromised remote prompt from disabling its own guardrails or dropping its active gateway connection.

### Layer 3: Per-Turn Read-Only Leases (`allowWrite: false` Default)

Before dispatching any validated inbound envelope to the Sidecar, `src/hub/policy.mjs` atomically writes a per-conversation turn lease at `%LOCALAPPDATA%\tri-agent-bridge\state\active_leases\<rootConversationId>.json` containing `{ rootConversationId, correlationId, sourceThreadId, messageId, policyMode: "read_only", allowWrite: false, allowAsUser: false, escalationMode: "deny", armedAt, expiresAt }`.

- While this lease exists, Nadia's bridged turn is restricted to read-only inspection and `hub_reply`—even though the Antigravity Desktop UI remains in `Turbo` mode.
- When Nadia's execution loop ends, the zero-network `Stop` hook verifies `fullyIdle === true` and `conversationId === rootConversationId` and deletes the lease file.
- Direct human-initiated turns in Antigravity carry no active bridge lease file, preserving full `Turbo` speed when the owner works directly with Nadia. A bounded TTL (recommended 15 minutes) plus a manual `tri-agent lease clear` CLI escape hatch prevents a crashed turn from permanently locking out later owner-driven work.

### Layer 4: Fail-Closed `PreToolUse` Hook Overriding `Turbo` and `rootConversationId` Subagent Enforcement

Because model-level prompt framing alone can be bypassed by indirect prompt injection, deterministic enforcement sits at Antigravity's `PreToolUse` (`matcher: "*"`) hook boundary.

- **Subagent Privilege-Escalation Closure (`rootConversationId`):** Official Antigravity documentation confirms that `PreToolUse` receives both `conversationId` and `rootConversationId` (App v2.38.0+ / CLI v1.5.22+) via stdin JSON, where `rootConversationId` identifies the top-level conversation for any nested subagent so a parent conversation and all its child subagents are governed as one unit. `scripts/hook-runner.mjs` resolves leases strictly by `rootConversationId |

| conversationId`; if Nadia spawns a child subagent via` invoke_subagent`or`define_subagent`during a bridged turn   , the child automatically inherits the parent's`allowWrite: false` lease.

- **Mandatory Fail-Closed Wrapper:** Official Antigravity documentation explicitly warns that **user-level and workspace-level `PreToolUse` hooks fail open** on execution errors (missing binary, non-zero exit code, timeout, invalid JSON, or unrecognized decision string), whereas only enterprise admin-mandated hooks fail closed. `hook-runner.mjs` must therefore wrap every stdin read, JSON parse, lease lookup, and path check inside an unconditional top-level `try/catch` with an internal `<2s` deadline inside the `5s` hook timeout, always exiting `0` and emitting `{"decision": "deny", "reason": "hook_internal_error"}` to stdout on any unexpected failure.

| **Tool Category (toolCall.name)** | **Active Lease: read_only (allowWrite: false, Default)** | **Active Lease: Opt-In escalationMode: "force_ask"** | **No Active Bridge Lease (Direct Owner Turn)** |
| --- | --- | --- | --- |
| Read-only workspace inspection (`read_file`, search/list) outside `protectedPaths`    | `allow` | `allow` | `allow` (inherits `Turbo`) |
| `tri-agent-hub/hub_reply` (matched via `call_mcp_tool|mcp_.*`)    | `allow` | `allow` | `allow` |
| File mutations (`write_file`, `edit_file`) outside `protectedPaths`    | `deny` | `force_ask` (overrides `Turbo`)    | `allow` (inherits `Turbo`) |
| Execution & browser tools (`run_command`, `schedule`, `manage_task`, `browser_*`)    | `deny` | `force_ask` (overrides `Turbo`)    | `allow` (inherits `Turbo`) |
| Subagent creation (`invoke_subagent`, `define_subagent`)    | `deny` if `enable_write_tools` is true; read-only subagents inherit parent lease via `rootConversationId`    | `force_ask` | `allow` (inherits `Turbo`) |
| Any read/write targeting `protectedPaths` (`policy.json`, `hooks.json`, `sidecar.json`, Brave cookies/profile, `.env`) | `deny` (unconditional) | `deny` (unconditional) | Follow Antigravity global `Deny` rules    |
| Hook runtime error / corrupt lease / internal timeout | `deny` (exit `0`, fail-closed)    | `deny` (exit `0`, fail-closed)    | `deny` if lease state unreadable (exit `0`)    |

### Layer 5: Owner Approval Gate and Structured Audit Trail

When a bridged request legitimately needs a mutating workspace operation, escalation must always come from an out-of-band local owner action—never from approval text inside a Gemini Web message:

1. **Interactive Desktop Approval (`force_ask`):** For routes explicitly opted in by the owner (`escalationMode: "force_ask"`), `PreToolUse` returns `{"decision": "force_ask", "reason": "Bridged Gemini Web request requires explicit owner confirmation"}`. Official docs and community testing confirm `force_ask` forces a live approval prompt in Antigravity Desktop and ignores cached "Always Allow" permissions even in `Turbo` mode.
2. **Single-Use Out-of-Band Approval Grants (`tri-agent approve <token>`):** For deferred or scoped write elevation without changing global presets, `tri-agent-hubd` parks a write-requested envelope in a pending queue and issues a short-lived local token. Running `tri-agent approve <token>` from the owner's local terminal (or clicking Approve in a Phase 2 Antigravity MCP App `aux_pane` dashboard) upgrades only that single `correlationId` lease for explicitly listed tools/paths and automatically expires upon `Stop` (`fullyIdle: true`).

### Local JSONL Audit Logging (`bridge-audit.jsonl`)

Every inbound detection, watermark deduplication, policy block, `PreToolUse` tool denial, approval grant, and dispatch outcome is appended synchronously (`O_APPEND`, UTF-8, one JSON object per line) to `%LOCALAPPDATA%\tri-agent-bridge\logs\bridge-audit.jsonl` outside the workspace. Every record carries `timestamp` (UTC ISO-8601), `sourceThreadId`, `targetConversationId`, `correlationId`, `messageId`, `hopCount`, `policyMode` (`read_only | force_ask | approved_write`), `decision` (strictly enumerated as **`dispatched | deduped | blocked_by_policy | failed`**), and a machine-readable `reason` (with optional `rootConversationId` and `toolName` on hook-level tool blocks). Each line follows this schema:
