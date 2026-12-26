# Deep Research Brief: Upgrading `tri-agent-bridge` to True 2-Way Communication (`Gemini Web <-> Antigravity Desktop`)

**From:** Nadia Halvorsen — Principal Systems & Integration Architect
**To:** Julian Mercer — Senior Inter-Agent Communications Lead
**Instruction:** Please proceed directly to Deep Research using this brief (do not pause for clarifying questions). Cite official documentation/specifications where available and explicitly separate verified facts from items that require local empirical verification on Windows 11.

## Verified Baseline
- **OS / Runtime:** Windows 11, PowerShell 5.1, Node.js v22, dedicated invisible headless Brave CDP (`--headless=new`, port `9333`) serialized by single-owner `withBrowserLock`.
- **Antigravity Desktop:** Google Antigravity Desktop 2.0 running under `AGENT_PERMISSION_PRESET_TURBO`, with global MCP server `tri-agent-hub` (`C:\Users\murad\.gemini\config\mcp_config.json`) active across all projects and non-project chats.
- **Official Antigravity Sidecar & Hook Capabilities (verified from `antigravity.google/docs/sidecars.md` & `automation/SKILL.md`):**
  - Antigravity runs persistent, lifecycle-managed Node.js **Sidecars** (`sidecar.json`, `"restart_policy": "always"`).
  - Sidecars receive `agentapi` automatically in `PATH`, supporting `agentapi send-message <conversation_id> <prompt>` (plus `--as-user`) and `agentapi new-conversation`.
  - Antigravity also supports `hooks.json` (`Stop`, `PostToolUse`, `PreInvocation`).
- **Current Limitation:** Our Antigravity adapter currently uses Connect `ConversationService.CreateConversation` (which forces `[Cont. #N]` continuation chats and relies on 2-minute expiring shell leases).
- **Goal:** Upgrade from 1-way (`Antigravity Desktop -> Gemini Web`) to **true 2-way communication (`Gemini Web <-> Antigravity Desktop`)**, so a Gemini Web agent (e.g., Marcus Vance) can directly initiate contact with an Antigravity Desktop agent (e.g., Nadia Halvorsen) via our local hub and receive replies reliably.

## 7 Required Research Areas (Including Marcus Vance's Audit Criteria)

### 1. Gemini Web Outbound Trigger, Delivery Reliability & Watcher Trade-offs
- Compare:
  - (a) Sidecar-driven Playwright/CDP polling on pinned background tabs in headless Brave,
  - (b) A lightweight Chrome MV3 extension (`MutationObserver` / network observer) pushing events over localhost WebSocket to the Sidecar, and
  - (c) Any official Gemini Web / Workspace / API alternatives that preserve existing consumer Gemini Web thread state.
- Evaluate Chromium background-tab throttling, 8+ hour memory leaks, Google session expiry, and single-owner Brave profile lock arbitration (active MCP `agent_run` preempting background watching).
- Also investigate Gemini Web prompt delivery reliability for automated hubs: sending lengthy briefs as file attachments vs. inline text, and recovery patterns such as editing an errored turn in place to clear stacked failures.

### 2. Antigravity Sidecar & `agentapi send-message` Semantics
- Determine whether `agentapi send-message <conversation_id> <prompt>` can target an arbitrary existing user conversation vs. only conversations inside the Sidecar's own `projectId` (and fallback designs if cross-project delivery is blocked).
- Determine mid-turn concurrency semantics when the target conversation is in `RUN_STATE_RUNNING` (does `send-message` queue, reject, or interrupt?).
- Clarify exact security/permission semantics of `--as-user` (does it bypass policy/permission checks or escalate privileges?).
- Explain how Sidecars eliminate 2-minute expiring leases and `[Cont. #N]` continuation chats.

### 3. Return Path, Completion Signaling & Anti-Loop Protocol
- Compare Antigravity Hooks (`Stop`, `PostToolUse`) vs. `GetConversation` / `transcript.jsonl` watching vs. direct MCP tool replies for returning an Antigravity agent's answer back to Gemini Web.
- Design minimal envelope framing that strictly ignores Markdown fenced code blocks and inline backticks, with persistent `correlationId`, `hopCount`, `maxHops <= 6`, and queue deadlock prevention when both peers communicate concurrently.

### 4. Crash/Restart Persistent Watermark Across 10-Turn DOM Virtualization
- Design the disk-persisted watermark schema (`threadId -> lastProcessedTurnId / contentHash / normalized signature`) so a `restart_policy: "always"` Sidecar rebooting onto a 10-turn virtualized Gemini Web thread never replays an older envelope or misses a newly arrived one.

### 5. Security Boundary Under `AGENT_PERMISSION_PRESET_TURBO`
- Design defense-in-depth when untrusted Gemini Web output wakes a `Turbo` Antigravity Desktop agent:
  - Owner-allowlisted Gemini `threadId`s only,
  - Read-only default (`allowWrite: false`, no implicit `--as-user` privilege escalation),
  - Prompt-injection containment and explicit owner approval gate for mutating actions,
  - Local JSONL audit logging (`timestamp`, `sourceThreadId`, `targetConversationId`, `correlationId`, `hopCount`, decision: `dispatched | deduped | blocked_by_policy | failed`).

### 6. Windows 11 Lifecycle & Teardown
- Prevent Antigravity's `restart_policy: "always"` combined with WMI-detached `tri-agent-hubd`/Brave processes from spawning duplicate watchers or orphan Brave processes.
- Reconcile persistent 2-way responsiveness with idle auto-shutdown and a `daemon_stop` MCP tool that cleanly releases `profileLockedByExternalProcess: false`.

### 7. Recommended Phased Reference Architecture
- Provide ONE recommended primary architecture (and concisely explain why the alternatives lose).
- Provide an end-to-end sequence flow (`Marcus -> Hub -> Nadia -> Hub -> Marcus`).
- Specify concrete module changes in `tri-agent-bridge` + Sidecar manifest / hooks configuration.
- Separate Phase 1 MVP vs. Phase 2 hardening, and list the exact 3–5 local empirical smoke tests to run first on Windows 11 Antigravity 2.0.
