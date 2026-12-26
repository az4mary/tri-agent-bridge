# Upgrading tri-agent-bridge to True Bidirectional Gemini Web and Antigravity Desktop Communication

Upgrading `tri-agent-bridge` on Windows 11 from 1-way (`Antigravity Desktop -> Gemini Web`) to reliable, security-hardened 2-way communication (`Gemini Web <-> Antigravity Desktop`) is achievable without introducing a Chrome extension or exposing public network tunnels, provided process ownership is split cleanly between a **thin Antigravity-managed global plugin Sidecar** and a **detached singleton `tri-agent-hubd` daemon**. The recommended primary architecture pairs event-assisted headless Brave CDP watching (`Runtime.addBinding` plus a two-layer Angular-resilient `MutationObserver` and short-slice polling fallback under a priority-preemptive `withBrowserLock`) with direct `language_server.exe agentapi send-message` dispatch (bypassing Windows `agentapi.bat` truncation and Node.js v22 `EINVAL` defects), an explicit **Direct MCP `hub_reply`** return path backed by a zero-network `Stop` hook triggering `transcript_full.jsonl` fallback extraction in `tri-agent-hubd`, and a **fail-closed `PreToolUse` security hook** enforcing read-only turn leases even while Antigravity Desktop runs in `AGENT_PERMISSION_PRESET_TURBO`.

Three late-2026 platform realities directly shape this design on Windows 11. First, while consumer `gemini.google.com` now natively supports **Custom Connected Apps via Remote MCP** (Streamable HTTP + OAuth 2.1 + PKCE) for eligible US personal accounts, third-party integration guides confirm the protocol is strictly request-response with no server-initiated push and requires a public HTTPS endpoint, leaving headless Brave CDP necessary for the return path and a strict loopback-only security posture. Second, on Windows 11, Antigravity's generated `agentapi.bat` wrapper triggers Node.js v22 `EINVAL` failures under `shell: false` (`CVE-2024-27980`) and silently truncates multiline prompts through `cmd.exe`, while Antigravity Desktop leaks orphaned sidecars across crashes and exits because it terminates trees with `taskkill /T` rather than Windows Job Objects. Third, official Antigravity documentation confirms that explicit `Deny` rules and `PreToolUse` hooks (`deny` and `force_ask`) layer above `Turbo`, yet user-level hooks **fail open** on crash or timeout—making defensive fail-closed hook wrapping mandatory.  

Throughout this investigation, **verified facts** (grounded in official Antigravity, Google, Node.js, and Chromium documentation alongside repository audit logs and community bug reports) are explicitly separated from **local empirical verification items** to be validated via the five smoke tests in Section 7 before production rollout on your Windows 11 Antigravity 2.0 workstation.

## 1\. Gemini Web Outbound Trigger, Delivery Reliability, and Watcher Trade-offs

Allowing a Gemini Web agent (Marcus Vance) to initiate contact with an Antigravity Desktop agent (Nadia Halvorsen) while preserving Marcus's existing consumer web thread requires selecting a watcher/trigger transport and hardening prompt delivery against Gemini Web's Angular DOM rebuilds, cookie rotation, and transient failure strings.

### Comparative Evaluation of Watcher and Trigger Mechanisms

Four candidate trigger paths exist as of late 2026: (a) headless Brave CDP polling enhanced with `Runtime.addBinding`, (b) a Chrome MV3 extension pushing events over localhost WebSocket, (c) Gemini Web Native Remote MCP (`Connected Apps`), and (d) the official Gemini Interactions or Google Workspace APIs. Only the headless Brave CDP hybrid preserves existing consumer thread state over pure loopback while covering both ingress and return delivery within a single browser stack.

#### (a) Hub-Driven Headless Brave CDP Polling + `Runtime.addBinding` Hybrid (Recommended)

Naive CDP polling against background Chromium tabs suffers from timer throttling, because Chromium aggressively throttles `requestAnimationFrame` and background timers on occluded or backgrounded tabs—causing heavy SPAs and virtualized message lists to delay DOM mounting until focused. Because `connectOverCDP` attaches to an already-running browser, Playwright practitioner reports note that throttling-control switches (`--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows`, and `--disable-background-media-suspend`) must be passed on the **Brave launch command line**. Even with those switches, practitioners automating SPAs over `connectOverCDP` combine two per-tab CDP calls: `Emulation.setFocusEmulationEnabled({ enabled: true })` (which persists across a CDP session) and `Page.setWebLifecycleState({ state: 'active' })` (which resets on full navigations and must be re-sent on main-frame `framenavigated` hooks). While manually minimized headed Chrome windows are documented in Chromium's issue tracker (`40871660`) to freeze CDP commands on Windows 10/11 despite throttling flags, `--headless=new` runs without a manually minimized GUI window; even so, open headless pages with CSS animations can spin SwiftShader worker threads to heavy CPU load if left unmanaged.  

Rather than polling full DOM trees continuously, `tri-agent-hubd` can register a page-to-host push channel via CDP `Runtime.addBinding` (the mechanism underlying Playwright's `exposeFunction`) and inject a minimal observer script into each pinned allowlisted Gemini Web tab. A December 2026 multi-platform Chrome extension postmortem documents a critical Gemini Web quirk: **changing the model picker tears down and rebuilds the entire conversation pane**, killing any `MutationObserver` attached inside the message list. The injected observer must therefore follow a **two-layer observer pattern**—attaching an outer observer to a stable ancestor mount point that re-attaches the inner message-list observer whenever the pane reconstructs—backed by a low-cost 5–10 second safety poll in case a DOM transition is missed.  

Long-running Chromium and Playwright daemons reliably accumulate memory over 6–8+ hours. Playwright issue reports confirm that unclosed browser contexts accumulate CDP debugging metadata, while a production Playwright postmortem estimates a single Chromium instance can grow from 400 MB to 1.5 GB RAM depending on page complexity, and a community automation report cites crashes after 6–7 hours mitigated via a 5-minute `Performance.getMetrics` watchdog and tab rotation. Additional leaks stem from detached DOM nodes, unclosed iframe-heavy tabs (~2.3 MB heap per tab in one OpenClaw bug report), and unbounded in-memory caches. To prevent 8+ hour degradation, `tri-agent-hubd` should reuse a single persistent context with a bounded pool of allowlisted tabs (never creating a fresh context per poll), sample OS working-set RSS and CDP metrics every 5 minutes, and perform an idle graceful recycle via CDP `Browser.close` on a recommended engineering cadence (e.g., every 4–6 hours when idle, or immediately once RSS crosses a 1.2 GB ceiling with no turn in flight).  

Google session expiry is driven by short-lived rotating authentication cookies (`__Secure-1PSIDTS` and `__Secure-1PSIDCC`). Issue reports from `OmniRoute` demonstrate that static exported cookie snapshots decay within ~3.5 hours when rotations are not written back, causing Google to serve consent/verification overlays that manifest as `Timeout 30000ms` failures on the composer—while naive HTTP `<500` probes to `/app` falsely report healthy sessions on public redirects. Conversely, the maintainer of `gemini-web-to-api` reported that synthetic 30-minute cookie refresh loops (~48 rotations/day) looked automated to Google and invalidated sessions, prompting a shift to a 24-hour default refresh interval. Keeping Brave on its dedicated persistent `--user-data-dir` allows Chromium to persist organic Google rotations naturally, **provided every shutdown calls CDP `Browser.close`** so Chromium flushes its SQLite cookie store instead of dying abruptly under `TerminateProcess`. Session health checks must verify authenticated composer DOM readiness rather than HTTP status codes.  

Single-owner Brave profile lock arbitration is governed by Chromium's Windows source (`chrome/browser/process_singleton_win.cc`): on Windows, Chromium enforces profile exclusivity via `CreateFile(..., GENERIC_WRITE, FILE_SHARE_READ, ...)` on `<user-data-dir>\lockfile` paired with a hidden `Chrome_WidgetWin_0` message window. Unlike POSIX `SingletonLock` symlinks, Windows forbids removing `lockfile` while Brave holds the handle, and parallel browser processes cannot share a `userDataDir`. Consequently, all interactive writes, return replies, and background watches must route through **one headless Brave process on port 9333**, serialized inside `tri-agent-hubd` by a **3-tier priority-preemptive `withBrowserLock`**: Priority 0 (`P0`) preemptive locks for interactive MCP `agent_run` and `daemon_stop`; Priority 1 (`P1`) locks for outbound return-path replies (`Nadia -> Marcus`); and Priority 2 (`P2`) yielding background watcher scans, each capped to short `2–4s` atomic slices per tab and yielding immediately between tabs whenever a `P0` or `P1` waiter queues.  

#### (b) Lightweight Chrome MV3 Extension Over Localhost WebSocket (Why It Loses)

A custom MV3 extension pushing `MutationObserver` or network-intercept events to a localhost WebSocket looks attractive in theory but fails practical Windows 11 automation criteria on four counts. First, Google removed the `--load-extension` command-line flag in branded Chrome 137+; although Brave currently retains `--load-extension`, Chromium's upstream replacement (`--enable-unsafe-extension-debugging` + `--remote-debugging-pipe` + CDP `Extensions.loadUnpacked`) clashes with fixed-port `--remote-debugging-port=9333` tooling, and Windows `--headless=new` has exhibited extension-specific browser crash bugs such as `Chromium issue 573523261` when extensions invoke `chrome.system.display.getInfo`. Second, official Chrome extension documentation confirms that MV3 service workers terminate after 30 seconds of inactivity, tearing down WebSockets unless Chrome 116+ keepalive frames are sent inside that window (typically every 20 seconds). Third, intercepting Gemini Web's `StreamGenerate` / `batchexecute` RPC layer requires decoding opaque double-encoded `f.req` form payloads and XSSI-guarded, length-prefixed `wrb.fr` frames, while content-script DOM observation faces the exact same Angular pane-rebuild teardown. Fourth, and decisively, an extension only handles inbound observation—you still need headless Brave CDP to inject Nadia's replies back into Marcus's thread, doubling failure modes across the exact same browser lock.  

#### (c) Official Gemini Web, Workspace, and API Alternatives

Google's developer-facing **Gemini Interactions API** reached General Availability in June 2026 as the default stateful agent API, retaining server-side `Interaction` state for 55 days on Paid Tier (1 day Free) and supporting mid-conversation `system_input`. However, it operates exclusively on developer API sessions and cannot read, attach to, or continue existing consumer `gemini.google.com/app/<id>` threads. Native consumer exports remain restricted to PDF, Google Docs, or Google Takeout, and Gemini Web's Workspace extensions cannot autonomously overwrite Google Docs in place.  

By contrast, official Google support documentation (`support.google.com/gemini/answer/17209137`) confirms a major late-2026 consumer capability: **`gemini.google.com` now supports custom Remote MCP servers** under `Settings > Connected Apps > Add a custom app` (requiring a personal Google Account, age 18+, US location, English UI, and Gemini History enabled; unavailable on work or school Workspace accounts). Third-party guides and open-source bridges (`usecarly.com`, `tempreon.com`, `antigravity-gemini-mcp`, `gem-side-mcp`, `WebAI2PC`) document that Google opened custom apps free in the US in November 2026 over Streamable HTTP with OAuth 2.1 + PKCE, connecting Gemini Web to local PCs via Cloudflare Tunnel or Tailscale Funnel.  

Despite preserving Marcus's consumer thread state natively on the outbound leg, Remote MCP **cannot replace headless Brave CDP in Phase 1** for four verified reasons: (1) third-party MCP docs confirm Gemini's custom apps are strictly request-response with no webhooks or server-initiated events, so an idle Gemini thread cannot be woken when Nadia finishes; (2) remote calls face tight HTTP receipt windows (production bridges cap receipts around 25 seconds), unsuitable for long desktop reasoning loops; (3) third-party setup guides report Gemini defaults new custom app tools to `Always ask` and requires manual confirmation for write actions (with an optional connector-page `Always allow` toggle that requires local verification); and (4) Google's cloud backend rejects localhost/plain HTTP, forcing a public HTTPS tunnel and OAuth 2.1 server surface. Remote MCP should therefore be treated strictly as an optional **Phase 2 outbound accelerator**, never the Phase 1 foundation.  

### Gemini Web Prompt Delivery Reliability and Error Recovery

| Reliability Vector | Verified Facts & Failure Modes | Recommended Hub Policy | Local Empirical Test Needed |
| --- | --- | --- | --- |
| **Inline Text vs. File Attachment (`attachFiles`)** |
Official Gemini Help confirms up to 10 files per prompt and up to 100 MB per non-video file (including `.txt` and `.md`), with no published inline character cap in Help Center. However, Gemini Apps enforce a separate attachment storage quota (`"Delete data to upload file"`) and rolling file-chat rate limits (`"You've reached your limit for chats with files"`). Browser-automation tools (`oracle`) flag truncated or auto-converted large pastes (`prompt-paste-incomplete`), and long threads burn Google's 5-hour compute-based allowance faster.

 |

**Hybrid Spillover Policy:** Send compact envelopes inline (recommended design threshold `<= 4,500 chars`, tunable locally) to conserve rolling file-chat quotas. Auto-spill lengthy briefs/diffs (`> 4,500 chars`) into a UTF-8 `.md` attachment accompanied by a short inline envelope explicitly instructing Gemini to reference the attached file first.

 |

Live-test `attachFiles` preview-chip and spinner detection against the live Gemini Web DOM (flagged as untested in the prior bridge audit).

 |
| **Transient Error Classification** |

In live bridge testing and community reports, Gemini Web returns transient strings such as `"I encountered an error doing what you asked. Could you try again?"`, `"Something went wrong"`, `"Pro is in high demand at the moment"`, or numeric fault codes (`1076`, `1185`) inside normal reply containers, causing naive drivers to return `ok: true`.

 |

Add a post-`waitForStandardReply` regex guard in `src/gemini/driver.mjs` classifying transient Gemini failure strings as retryable `GEMINI_TRANSIENT_ERROR`—never forwarding them to Nadia and never advancing the success watermark.

 | Confirm whether transient error messages always render inside `<model-response>` or sometimes appear in separate alert banners across Gemini 3.5/3.8 Flash and Pro models. |
| **In-Place Edit Recovery on Stacked Failures** |

Gemini Apps Community troubleshooting threads confirm that on desktop `gemini.google.com`, hovering a prior prompt exposes a Pencil (Edit) icon; clicking Update **branches the conversation from that turn**, discarding subsequent failed tangents while retaining prior context. (The August 2026 response-stacking regression affected the mobile app rather than desktop web.)

 | On `GEMINI_TRANSIENT_ERROR`, back off (`10s`, then `30s`), locate the **first errored user turn**, trigger in-place Edit + Update (max 2 retries) to clear stacked failures before context poisons, and increment `lastBranchEditEpoch` in the watermark store. |

Empirically test whether editing a prompt containing an uploaded `.md` file preserves or drops the attachment chip (Google Help advises re-attaching files after analysis errors), and observe how DOM turn IDs change after branching.

 |

 

## 2\. Antigravity Sidecar Architecture and `agentapi send-message` Semantics

### Verified Official Sidecar Capabilities

Official Antigravity documentation (`antigravity.google/docs/sidecars/`) establishes four foundational rules governing `tri-agent-bridge`. First, Antigravity Desktop (`language_server.exe --enable_sidecars`) discovers sidecars in two places only: standalone global sidecars at `~/.gemini/config/sidecars/<id>/sidecar.json` (enabled via `~/.gemini/config/config.json`) and sidecars bundled in **global plugins** at `~/.gemini/config/plugins/<plugin>/sidecars/<id>/sidecar.json` (whose lifecycle follows the parent plugin's enabled state); workspace plugins in `.agents/plugins/` and the `agy` CLI **never** run sidecars. Second, `restart_policy` accepts `"always"` (default), `"on-failure"`, or `"never"`, while Antigravity exposes a persistent `data/` folder via `ANTIGRAVITY_EXECUTABLE_DATA_DIR` and auto-generates timestamped `logs/` and `events/` JSON records for `agentapi` calls. Third, Antigravity automatically places `agentapi` in the sidecar's `PATH` and injects Language Server coordinates (`ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`); because Antigravity v2.35.0 isolates internal session connection files from sandboxed commands and file tools, Sidecar / `ANTIGRAVITY_LS_ADDRESS` is the only supported local dispatch channel. Fourth, `agent_permissions` (`workspace_uris`, `access_grants`) declared in `sidecar.json` scopes **only new conversations created via `agentapi new-conversation`**, never the sidecar process itself and never existing conversations messaged via `agentapi send-message`; declaring `agent_permissions` or `arguments` holds newly installed plugins Disabled until the user clicks through the UI review dialog.  

### Deep Analysis of `agentapi send-message` Semantics

| Semantic Question | Verified Evidence (Official Docs & Ecosystem Bridges) | Recommended Design & Fallback | Local Empirical Verification Required |
| --- | --- | --- | --- |
| **1\. Targeting Arbitrary User Conversations vs. Sidecar `projectId`** |
Official docs specify that `agentapi new-conversation` requires and creates chats inside the sidecar's dedicated `projectId` (recorded in `config.json`), while `agentapi send-message` sends to an existing conversation. Community cross-project workflow documentation (`skills.danicat.dev/workflows/intercom`) reports that `agentapi` reads `ANTIGRAVITY_PROJECT_ID` from the calling environment and rejects mismatched project IDs unless `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_SOURCE_METADATA`, and `ANTIGRAVITY_TRAJECTORY_ID` are unset and `ANTIGRAVITY_PROJECT_ID` is explicitly set to the target's `projectId` (resolved via `agentapi get-conversation-metadata <id>` or read-only SQLite query against `$ANTIGRAVITY_APP_DATA_DIR/conversation_summaries.db`).

 | **Primary:** Dynamically resolve `targetProjectId` via `get-conversation-metadata` (cached per `conversationId`) and spawn `agentapi send-message` with stripped caller session env vars and `ANTIGRAVITY_PROJECT_ID=<targetProjectId>`. **Fallback (if App enforces server-side `projectId` lock on Sidecar tokens):** Host Nadia's persistent bridge thread inside the Sidecar's own dedicated project (mounting target workspace paths), or inject cross-project wakes into active turns via the `PreInvocation`/`Stop` hook inbox. | **Smoke Test #1:** Verify whether Antigravity 2.0 App permits cross-project `send-message` when a Sidecar overrides `ANTIGRAVITY_PROJECT_ID`, or rejects it server-side. |
| **2\. Mid-Turn Concurrency (`RUN_STATE_RUNNING`)** |

Official docs do not specify mid-turn `send-message` behavior, and community probing (`agent-board#1396`) confirmed `agentapi get-conversation-metadata` exposes no running/idle status field. Ecosystem bridges observe divergent runtime behaviors: `agy-desktop-mcp` reports that `send-message` queues (and warns that messaging a *never-run empty* chat leaves the message permanently stuck in `brain\<id>\.system_generated\messages\undelivered`), whereas `the-dealer` reports retryable `CommandNotStartedError` during `RUN_STATE_RUNNING` / `RUN_STATE_CANCELLING`. Production bridges (`andmyaxe-agy`, `talkto.sh`) avoid racing active turns via **state-aware dual-tier dispatch**.

 |

**Dual-Tier State-Aware Dispatch:** Query `ConversationService/GetConversation` against `$ANTIGRAVITY_LS_ADDRESS` (supplemented by local hook turn-state tracking). When `RUN_STATE_IDLE` (and chat has at least one prior turn), wake via `agentapi send-message`. When `RUN_STATE_RUNNING`, hold the message in the local hook inbox so `PreInvocation` injects it mid-turn or the Sidecar dispatches right after `Stop` (`fullyIdle: true`). Never send to a never-run empty chat.

 | **Smoke Test #2:** Measure exact exit code, stderr, and queue/reject/interrupt behavior when calling `send-message` during a live 15-second `Start-Sleep` turn. |
| **3\. Security & Policy Semantics of `--as-user`** |

Official docs do not specify whether `--as-user` alters tool permission checks. Community bridge documentation (`agy-powertools#437`, `agy-beautify`, `agy-taskboard`, `talkto.sh`) consistently indicates that **omitting `--as-user`** delivers an agent/system-attributed message (`allows_user_interactions: false`, shown as `"Message from System"` or hidden wake trigger), whereas **`--as-user`** renders visibly as a standard human user bubble.

 |

**Never enable `--as-user` by default.** Even if `--as-user` leaves OS permission gates unchanged, attributing untrusted Gemini Web text as a native human `USER_EXPLICIT` turn elevates its weight in the LLM's instruction hierarchy and may alter interaction flags. Omit `--as-user` and wrap every bridged payload in explicit untrusted-DATA framing.

 | **Smoke Test #2:** Compare `transcript_full.jsonl` (`source` field), chat UI rendering, and `PreToolUse` enforcement with vs. without `--as-user`. |
| **4\. Replacing 2-Minute Leases and `[Cont. #N]` Chats** |

Forum testing on Antigravity v2.38.0 confirmed Connect `ConversationService` only exposes `Create/List/Get/Update/Delete` (no peer-messaging RPC), forcing the current adapter to spawn `[Cont. #N]` chats via `CreateConversation`, while ephemeral PowerShell shells tear down child processes on exit.

 |

A persistent Sidecar holds live `$ANTIGRAVITY_LS_ADDRESS` credentials for the entire App lifetime, and `agentapi send-message` (which wraps internal `SendAgentMessage`) wakes **one persistent `conversationId`** in place—permanently eliminating both 2-minute leases and `[Cont. #N]` chat fragmentation.

 | **Architecturally verified**; confirm continuous multi-hour survival across idle periods in Smoke Test #5. |

 

### Critical Windows 11 `agentapi.bat` Defects and Direct-Binary Mitigation

Two verified Windows-specific bugs directly break naive Node.js v22 invocations of `agentapi` on Windows 11. First, Antigravity writes a batch shim at `%USERPROFILE%\.gemini\antigravity\bin\agentapi.bat` containing `@echo off` followed by `"<install>\resources\bin\language_server.exe" agentapi %*`. Under Node.js v18.20.2+, v20.12.2+, and v22 (`CVE-2024-27980`), `spawn('agentapi.bat', args, { shell: false })` throws synchronous **`EINVAL`**, while extensionless `spawn('agentapi', args, { shell: false })` throws **`ENOENT`** because `libuv`'s `SearchPathW` only appends `.exe`, never `.bat`/`.cmd`. Second, Windows bug reports (`google-antigravity/antigravity-cli#2788` and `antigravity-gemini-mcp`) document that passing multiline prompts through `cmd.exe` / `agentapi.bat` **silently truncates the prompt at the first newline while exiting `0`**, and Antigravity's Unix LF (`\n`) line endings in `agentapi.bat` / `agy-node.cmd` break execution entirely on non-ASCII Windows user profile paths.  

To neutralize both defects without enabling `shell: true` (which introduces `cmd.exe` metacharacter injection hazards), the Sidecar dispatcher should extract the absolute `language_server.exe` path from `agentapi.bat` (or resolve `%LOCALAPPDATA%\Programs\antigravity\resources\bin\language_server.exe`) and spawn **`language_server.exe`** directly with `['agentapi', 'send-message', '--title=...', targetConvId, compactPrompt]` using **`{ shell: false, windowsHide: true }`**. As belt-and-suspenders protection against Windows command-line length limits (`32 KB` Win32 cap), any inbound brief exceeding ~2,000 characters should be written to a local handoff file inside `%LOCALAPPDATA%\tri-agent-bridge\inbox\<mid>.md`, sending Nadia a single-line wake prompt pointing to that file. *(Local empirical confirmation of direct `language_server.exe agentapi send-message` execution is included in Smoke Test #1.)*  

## 3\. Return Path, Completion Signaling, and Anti-Loop Protocol

### Comparing Return-Path and Completion Signaling Mechanisms

| Mechanism | Official / Verified Contract | Strengths | Failure Modes & Limits | Assigned Role |
| --- | --- | --- | --- | --- |
| **Direct MCP Reply (`hub_reply` via `tri-agent-hub`)** |
Antigravity Desktop plugins and live tests confirm MCP `tools/call` payloads carry `_meta["antigravity.google/conversation_id"]` (and `root_conversation_id` in newer builds), matching hook `conversationId`.

 | Zero ambiguity over *what* is sent to Marcus; preserves structured `cid`, `expectReply`, and optional `attachFiles`; prevents Nadia's internal human-facing reasoning from leaking externally; returns immediate enqueue confirmation. | Relies on the LLM invoking `hub_reply`; if Nadia finishes in plain text or errors out mid-turn, Marcus would wait indefinitely without a fallback. | **Primary Return Path** (explicit, structured, audited). |
| **`Stop` Hook (`hooks.json`)** |

Official docs specify `Stop` fires when the execution loop terminates, delivering `conversationId`, `rootConversationId` (App v2.38.0+), `transcriptPath`, `fullyIdle`, `continuationActive`, `executionNum`, `terminationReason`, and `error` via stdin JSON. Synchronous `type: "command"` only; use `node <script>` on Windows.

 |

Authoritative turn-completion boundary (`fullyIdle === true`); separates top-level completion from child subagents (`conversationId === rootConversationId`); releases read-only turn leases cleanly.

 |

Blocks Antigravity synchronously while running, so it must perform zero network or Brave I/O; stdin does not carry full assistant reply text directly (points to `transcriptPath`); blind `decision: "continue"` causes infinite loops unless `continuationActive` is checked.

 | **Completion Signal + Lease Cleanup + Fallback Trigger** (strictly local IPC/spool; never blocks on Brave). |
| **`PostToolUse` Hook (`hooks.json`)** |

Fires after matched tool completion (e.g., `call_mcp_tool|mcp_.*`), receiving `toolCall`, `result` (App v2.38.0+), and `error`, and supporting `overwriteResult` to redact secrets before model ingestion.

 | Useful for auditing tool outcomes or redacting local secrets/tokens before Nadia copies them into a bridged reply (`overwriteResult`). | Does **not** fire on tool-free final prose turns (`NO_TOOL_CALL`), and fires repeatedly mid-turn—making it unsuitable as a turn-completion or final-reply channel. | **Optional Phase 2 Secret-Redaction & Tool Audit Guard** (not a return path). |
| **`GetConversation` + `transcript_full.jsonl` Watching** |

Transcripts persist under `%USERPROFILE%\.gemini\antigravity\brain\<id>\.system_generated\logs\transcript.jsonl` and sibling `transcript_full.jsonl`. JSONL records include `step_index`, `source`, `type` (`PLANNER_RESPONSE`), `status` (`DONE`|`RUNNING`|`ERROR`), `content`, `thinking`, and `tool_calls[]`.

 |

**Critical catch:** `transcript.jsonl` silently clips long outputs (`truncated_fields`), whereas `transcript_full.jsonl` retains complete untruncated content. Captures replies even when Nadia forgets `hub_reply`.

 |

Standalone polling misreads inter-tool pauses as completion; raw transcripts mix `thinking` with user text and can end in a torn line lacking `\n` while active.

 | **Fallback Payload Extractor** run inside `tri-agent-hubd` when `Stop` (`fullyIdle: true`) fires for an unreplied `cid`. |

 

In operation, this hybrid return path eliminates both missed replies and blocking hook stalls. When Nadia completes her analysis, she invokes `tri-agent-hub/hub_reply({ cid, body, attachFiles, expectReply })`; the MCP server resolves her session identity from `_meta["antigravity.google/conversation_id"]`, marks `cid` as `REPLIED` in the hub ledger, and enqueues delivery to Marcus at Priority 1. When Nadia's execution loop ends, the lightweight `Stop` hook verifies `fullyIdle === true` and `conversationId === rootConversationId` (ignoring child subagent completions), clears Nadia's active read-only turn lease, and sends a fire-and-forget local IPC notification to `tri-agent-hubd` (emulating the zero-network hook discipline of `andmyaxe-agy` so hook overhead stays minimal and never stalls Antigravity). Only if `cid` remains `DISPATCHED` (meaning Nadia failed to call `hub_reply`) does `tri-agent-hubd` inspect the tail `PLANNER_RESPONSE` (`status === "DONE"`, skipping `thinking` and ignoring torn non-newline lines) from `transcript_full.jsonl` and return either an extracted reply envelope or a concise fallback/error notice to Marcus.  

### Minimal Envelope Framing and CommonMark-Safe Exclusion Scanner

Agents frequently quote bridge syntax inside Markdown code fences, architecture discussions, or inline documentation. Running a naive regex over Gemini Web reply text will inevitably mis-parse quoted examples as live bridge triggers. Before searching for any envelope, `src/hub/envelope.mjs` must run a deterministic single-pass CommonMark lexical scanner that blanks out three excluded regions: fenced code blocks opened by 0–3 leading spaces followed by three or more backticks (` ``` `) or tildes (`~~~`) through a matching closing fence of equal or greater length; Markdown blockquotes (`^ {0,3}>`); and inline code spans delimited by exact matching backtick runs (`` `...` ``, ` ``...`` `).  

Only outside those blanked regions does the parser match column-0 sentinel tokens on their own lines, deliberately avoiding HTML/XML angle-bracket tags that Angular sanitizers or Markdown renderers might strip or alter:

```plaintext
[[TRI_BRIDGE_V1]]
{"mid":"m_01JFK8X2","cid":"c_9a4f12","from":"marcus","to":"nadia","hop":1,"maxHops":6,"intent":"query","expectReply":true}
[[BODY]]
Inspect src/hub/broker.mjs and summarize why job_poll drops state across restarts. Do not edit files.
[[/TRI_BRIDGE_V1]]
```

Using `[[BODY]]` rather than `---` as the header/body divider prevents CommonMark parsers from converting `---` into a horizontal rule (`<hr>`) whose text disappears from `innerText` extraction. *(Smoke Test #4 explicitly verifies that Gemini Web's Angular Markdown renderer preserves `[[TRI_BRIDGE_V1]]`, straight JSON double-quotes, `[[BODY]]`, and `[[/TRI_BRIDGE_V1]]` verbatim.)*

### Anti-Loop Protocol and Concurrent Glare / Deadlock Prevention

Loop containment must never rely solely on LLM obedience. `tri-agent-hubd` maintains a disk-backed correlation ledger (`correlations[cid] = { hopCount, maxHops, lastSender, lastMessageId, updatedAt }`) and computes `nextHop = Math.max(ledger.hopCount + 1, envelope.hop ?? 1)` on every hop, hard-blocking dispatch (`blocked_by_policy`) whenever `nextHop > Math.min(envelope.maxHops ?? 6, 6)`. Additional safeguards mirror battle-tested local agent buses such as `turnbus` and `agent-bridge`: a sliding-window wake rate limiter (default max 6 wakes/minute per route with a 3-second inter-hop cooldown), a global `bridge_pause` kill-switch, and an explicit **no-ACK-loop rule** dropping auto-wakes on pure acknowledgements or envelopes carrying `"expectReply": false`.  

Concurrent bidirectional traffic ("AB-BA glare"—where Nadia calls `agent_run` toward Marcus at the exact instant Marcus emits an envelope toward Nadia) is prevented from deadlocking through four architectural invariants:

1.  **Never hold `withBrowserLock` across LLM inference:** Acquire the browser lock strictly for atomic CDP sends or settled DOM reads (1–5 seconds), releasing it immediately before waiting for either agent to generate.

2.  **Separate directional durable queues:** Maintain independent disk-backed `inbound_queue` (`Gemini -> Antigravity`) and `outbound_queue` (`Antigravity -> Gemini`) state machines (`QUEUED -> DELIVERING -> DISPATCHED | DELIVERY_IN_DOUBT -> REPLIED | EXPIRED`).  

3.  **Non-blocking busy-peer handoff:** If Marcus's envelope arrives while Nadia is `RUN_STATE_RUNNING`, `tri-agent-hubd` writes the envelope to Nadia's local inbox and releases the watcher immediately; either `PreInvocation` drains it on Nadia's next model step via `injectSteps` (`systemMessage`, as `ephemeralMessage` is deprecated), or the Sidecar dispatches it upon `Stop` (`fullyIdle: true`).  

4.  **Priority preemption on the browser lock:** Outbound interactive MCP requests (`P0`) preempt background watcher slices (`P2`), preventing background polling from ever starving an active desktop agent waiting on a Gemini read.

## 4\. Crash and Restart Persistent Watermark Across 10-Turn DOM Virtualization

On 10+ turn Gemini Web threads, Angular virtualizes off-screen turns and completely destroys and reconstructs the conversation pane whenever the model picker changes. Under `restart_policy: "always"`, any watcher that tracks position using volatile DOM turn counts (`turns.length`) or a single `lastText` string will replay historical envelopes after a crash, reload, or virtualization shift.  

### Verified Gemini Web DOM Identifier Durability

A December 2026 Chrome extension forensics study on `gemini.google.com` established that although turn containers display Angular plumbing (`ng-star-inserted`, `_ngcontent-ng-*`), each turn `<section>` element carries a backend-bound **`id` attribute** (e.g., `038b5bbc79e54e49`, data-bound via `[id]="message.id"`) that **remained identical across hard reloads, navigations, and model switches**. Because Google can still alter consumer web DOM attributes without notice—and because DOM virtualization or in-place prompt branching can unmount or replace tail turns—the watermark store must combine stable `turnId` keys with content hashes, envelope signatures, and a bounded sliding ring rather than relying on a single pointer.  

### Disk-Persisted Watermark Schema

Persist `%LOCALAPPDATA%\tri-agent-bridge\state\watermarks.json` exclusively via **atomic temp-file write + `fsync` + `fs.renameSync`** so abrupt process termination never corrupts state:  

```json
{
  "schemaVersion": 1,
  "threads": {
    "5fde0a7643bb8a1b": {
      "seededAt": "2026-12-23T02:00:00.000Z",
      "lastBranchEditEpoch": 0,
      "lastProcessedTurnId": "038b5bbc79e54e49",
      "lastProcessedContentHash": "sha256:9f86d081884c7d659a2feaa0c55ad015...",
      "lastProcessedEnvelopeSig": "sha256:4b227777d4dd1fc61c6f884f48641d02...",
      "recentProcessedRing": [
        {
          "turnId": "038b5bbc79e54e49",
          "contentHash": "sha256:9f86d081884c7d659a2feaa0c55ad015...",
          "envelopeSig": "sha256:4b227777d4dd1fc61c6f884f48641d02...",
          "mid": "m_01JFK8X2",
          "cid": "c_9a4f12",
          "hop": 1,
          "status": "DISPATCHED",
          "processedAt": "2026-12-23T02:04:11.210Z"
        }
      ]
    }
  }
}
http://googleusercontent.com/visual_element_1json
{"timestamp":"2026-12-23T02:15:04.312Z","sourceThreadId":"5fde0a7643bb8a1b","targetConversationId":"ec33ebf9-0cba-4100-8142-c61503f6c587","correlationId":"c_9a4f12","messageId":"m_01JFK8X2","hopCount":1,"policyMode":"read_only","decision":"dispatched","reason":"allowlisted_thread_read_only_lease_armed"}
```

**Terms-of-Service Boundary (Verified Forum Guidance):** On Google's official Antigravity developer forum (September–October 2026), support responders clarified that while native Sidecars (`sidecar.json`) are supported for your own local background scripts, schedules, and event reactions, using consumer Google AI Pro or personal Antigravity subscription allowances to wrap Antigravity inside *third-party coding agents* (such as Codex or Claude) violates the Antigravity Terms of Service—custom third-party orchestration requires a Google AI Studio API key or Vertex AI project. Keep this Sidecar strictly scoped to personal single-user event workflows, and route any future Codex-initiated Gemini calls through an API key rather than a consumer Antigravity login.  

## 6\. Windows 11 Lifecycle, Singleton Arbitration, and Clean Teardown

### Root Causes of Windows 11 Process Drift and Orphan Leaks

Three verified Windows 11 behaviors explain both the current hub instability and the specific orphan hazards introduced by `restart_policy: "always"`. First, your prior audit caught `tri-agent-hubd` changing PID (`11768 -> 15784`) and Brave falling back to `running: false` across consecutive calls because short-lived PowerShell shells terminate their child process trees when their Windows Job Object (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`) closes. Second, Windows bug reports confirm that Antigravity Desktop's `run_command` spawns children on an isolated hidden desktop (`WinSta0\exebox-*`) even in `Turbo` mode—breaking Chrome `FindWindowEx` single-instance handoffs and hiding GUI alerts—whereas **MCP servers execute on the interactive `WinSta0\Default` desktop**. (An additional Windows `Turbo` bug reported through Antigravity v2.39.0 injects `http_proxy`/`https_proxy` into `run_command` shells, blocking loopback ports, which further reinforces running `tri-agent-hubd` outside `run_command`.) Third, Windows bug reports (`antigravity-cli#1663` and Google forum threads) confirm that Antigravity launches Node sidecars via `cmd.exe /c "...\agy-node.cmd"` -> `Antigravity.exe` (`ELECTRON_RUN_AS_NODE=1`) and tears them down via `taskkill /T /F` without Windows Job Objects. Whenever an intermediate wrapper exits or `language_server.exe` crashes and auto-restarts (a recurring Windows `exit code 2` `AcceptEx` crash seen in v2.36–v2.39, with Google support advising upgrade to v2.41.1), `restart_policy: "always"` spawns a new sidecar while stranding earlier instances (users observed 33 leaked sidecars after 11 restarts).  

### Four-Part Lifecycle, Singleton, and Teardown Architecture

**Single-Owner Process Split:** Decouple browser lifecycle from Antigravity's restart loop completely. The Antigravity-managed **Thin Sidecar (`bridge-relay`)** never spawns Brave and never owns `watermarks.json`; it exclusively advertises live `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` over local IPC to `tri-agent-hubd`, executes `language_server.exe agentapi send-message` upon signed commands from `tri-agent-hubd`, and runs a **5-second parent/LS liveness watchdog** verifying both `$ANTIGRAVITY_LS_ADDRESS` reachability and parent `language_server.exe` PID existence—self-exiting within 15 seconds if Antigravity closes or crashes, directly closing Antigravity's missing Job Object leak. Meanwhile, **one detached `tri-agent-hubd` process** (launched via Windows `Win32_Process.Create`, Windows Task Scheduler/logon script, or detached `spawn(..., { detached: true, windowsHide: true, stdio: 'ignore' })` + `child.unref()` from the MCP/Sidecar host on `WinSta0\Default` rather than an ephemeral `run_command` shell) solely owns `withBrowserLock`, the single headless Brave CDP instance, watcher loops, and durable state.  

**Kernel-Managed Windows Named Pipe Singletons:** Both long-lived daemons enforce exclusivity using `node:net` Windows named pipes rather than fragile PID files. `tri-agent-hubd` binds `\\.\pipe\tri-agent-hubd-<username>-v2`; because the Windows kernel reclaims pipe handles immediately upon process exit or crash, any duplicate launch receives `EADDRINUSE` and exits cleanly as a client without starting a second watcher. Likewise, the Sidecar binds `\\.\pipe\tri-agent-sidecar-<username>-v2`; when a `language_server.exe` restart spawns a newer Sidecar while an orphaned predecessor is still alive, the newer Sidecar catches `EADDRINUSE`, sends a signed `SUPERSEDE` control frame with its fresh `lsAddress` and PID over the existing pipe, waits up to 2 seconds for the stale Sidecar to exit, and re-binds cleanly.  

**Managed Brave Adoption Without Collateral Kills:** `tri-agent-hubd` writes `{ bravePid, port: 9333, userDataDir, launchedAt }` to `%LOCALAPPDATA%\tri-agent-bridge\state\hubd.lock.json`. Before cold-starting Brave, it probes `127.0.0.1:9333/json/version` and queries `Win32_Process` filtered strictly on both `Name='brave.exe'` and `CommandLine LIKE '%<exact-hub-user-data-dir>%'` (never touching your daily personal Brave browser). Healthy managed Brave instances are adopted in place; hung managed processes still holding `<hub-user-data-dir>` are closed cleanly before launching a replacement.  

**Adaptive 3-State Watch Lifecycle and `daemon_stop` Contract:** To reconcile always-on 2-way responsiveness with idle resource hygiene, `tri-agent-hubd` transitions across three states: **`ACTIVE_WATCH`** (warm Brave on port 9333 with `Runtime.addBinding` + 5s safety poll delivering ~1–3s inbound latency during active correlations, recent `<30 min` activity, or explicit `watchMode: "persistent"`); **`LOW_POWER_POLL`** (after 30 minutes idle, pruning extra tabs, backing off safety polling to 60s, and recycling Brave if RSS exceeds 1.2 GB); and **`HIBERNATED`** (entered automatically 5 minutes after the Antigravity Sidecar disconnects when the App closes, upon configurable idle timeout in `"on_demand"` mode, or immediately on MCP **`daemon_stop`**). Executing **`daemon_stop`** follows six strict steps to guarantee `profileLockedByExternalProcess: false`:  

1.  Acquire Priority-0 `withBrowserLock` so no background poll or in-flight write competes with teardown.

2.  Persist `watchPaused: true` atomically in `%LOCALAPPDATA%\tri-agent-bridge\state\runtime-state.json`, preventing the `restart_policy: "always"` Sidecar from re-triggering Brave launch 5 seconds later.

3.  Send CDP **`Browser.close`** over port 9333 so Chromium flushes rotated Google cookies to disk and closes its Win32 `lockfile` handle cleanly.  

4.  Wait up to `5,000ms` for `bravePid` and child renderers to terminate, falling back to `taskkill /PID <bravePid> /T /F` only if the managed process hangs.

5.  Verify lock release directly by probing `<hub-user-data-dir>\lockfile` via exclusive open (`fs.openSync(lockfilePath, 'r+')` or confirming `ENOENT`) and asserting zero `brave.exe` processes reference `<hub-user-data-dir>`, returning `{ ok: true, braveRunning: false, watchPaused: true, profileLockedByExternalProcess: false }`.  

6.  Resume background watching explicitly via MCP **`watch_resume`** (or automatically on the next interactive MCP `agent_run`).

## 7\. Recommended Phased Reference Architecture and Empirical Smoke-Test Plan

### Primary Architectural Recommendation (and Why Alternatives Lose)

The recommended primary architecture is **Antigravity-Managed Thin Global Plugin Sidecar (`bridge-relay`) + Detached Named-Pipe Singleton `tri-agent-hubd` + Event-Assisted Headless Brave CDP (`Runtime.addBinding` + Two-Layer `MutationObserver` + 5s Safety Poll) + Direct `language_server.exe agentapi send-message` & Zero-Network Hook Ingress + Hybrid Return Path (MCP `hub_reply` Primary / `Stop` + `transcript_full.jsonl` Fallback)**.

Every alternative loses on concrete operational blockers: a **Chrome MV3 extension** introduces a second runtime, 30-second service-worker keepalive fragility, Chromium 137+ extension-loading friction, and still requires CDP for the return leg; the **Gemini Interactions / Workspace API** cannot access consumer `gemini.google.com` threads; **Gemini Web Native Remote MCP** requires a public HTTPS tunnel plus OAuth 2.1 server and offers no push mechanism to return Nadia's async replies (making it strictly a Phase 2 outbound enhancement); and **Connect `ConversationService.CreateConversation`** forces `[Cont. #N]` chat proliferation with no peer-messaging endpoint.  

### End-to-End Bidirectional Sequence Flow (`Marcus -> Hub -> Nadia -> Hub -> Marcus`)

The sequence below traces a complete round-trip initiated by Marcus Vance on Gemini Web through the hub, security boundary, and Nadia Halvorsen in Antigravity Desktop, returning cleanly to Marcus's thread without holding `withBrowserLock` across model inference.

### Concrete Module Changes in `tri-agent-bridge` and Manifest Blueprints

Mapped directly onto the checked-in repository structure, the upgrade requires ten targeted module additions and modifications:  

| Repository Path | Change Type | Engineering Responsibilities |
| --- | --- | --- |
| `src/gemini/driver.mjs` | **Modify** |
Add `GEMINI_TRANSIENT_ERROR` classifier after `waitForStandardReply`; send `Page.setWebLifecycleState('active')` + `Emulation.setFocusEmulationEnabled(true)` on main-frame navigation; add `>4,500 char` `.md` auto-spill helper; add in-place Edit retry; enforce graceful CDP `Browser.close`.

 |
| `src/gemini/watcher.mjs` | **New** |

Manage pinned allowlisted tabs; inject two-layer Angular-resilient `MutationObserver` + CDP `Runtime.addBinding`; enforce Stop-button absence + `1,500ms` quiescence check; run 5s safety poll and 5m RSS watchdog.

 |
| `src/gemini/watermark.mjs` | **New** | Atomic temp+`fsync`+rename persistence for `watermarks.json`, cold-start `SEED_ONLY` pass, 50-entry `recentProcessedRing`, and WAL dispatch states (`PENDING_DISPATCH`, `DISPATCHED`, `DELIVERY_IN_DOUBT`). |
| `src/hub/envelope.mjs` | **New** | Single-pass CommonMark fence/tilde/backtick/blockquote exclusion scanner; column-0 `[[TRI_BRIDGE_V1]]` + `[[BODY]]` parser; hub-authoritative `hopCount` and `maxHops <= 6` enforcement. |
| `src/hub/broker.mjs` & lock utility (`src/hub/`) | **Modify** | Upgrade `withBrowserLock` to a 3-tier priority preemptive queue (`P0` interactive MCP/`daemon_stop` > `P1` return reply > `P2` background watch slices); decouple directional `inbound_queue` and `outbound_queue`. |
| `src/hub/policy.mjs` | **New** | Load allowlist from `policy.json`; write/clear per-conversation read-only turn leases (`active_leases/<cid>.json`); append structured JSONL records to `bridge-audit.jsonl`. |
| `src/hub/adapters/` (Antigravity adapter) | **Modify** |

Replace Connect `CreateConversation` `[Cont. #N]` path with Sidecar IPC dispatch; check `GetConversation` run-state; queue to `PreInvocation` inbox when busy; add `transcript_full.jsonl` tail parser ignoring torn lines.

 |
| `bin/` (hub daemon & MCP shim) | **Modify** |

Bind Windows named-pipe singleton (`\\.\pipe\tri-agent-hubd-<user>-v2`); run 3-state adaptive watch lifecycle; expose MCP tools `hub_reply` (resolving `_meta["antigravity.google/conversation_id"]`), `daemon_stop`, and `watch_resume`.

 |
| `plugin/tri-agent-hub/sidecars/bridge-relay/` | **New** | Global plugin Sidecar (`sidecar.json` + `relay.mjs`) implementing named-pipe supersede logic, 5s parent `language_server.exe` watchdog, and direct `language_server.exe agentapi send-message` spawning (`shell: false`). |
| `plugin/tri-agent-hub/hooks.json`, `scripts/hook-runner.mjs` & `test/bridge.test.mjs` | **New** |

Zero-network Node hook runner for `PreToolUse` (fail-closed `deny`/`force_ask`), `PreInvocation` (`systemMessage` inbox drain), and `Stop` (`fullyIdle` lease release + fallback ping); commit dry-run unit tests under `node --test`.

 |

 

#### Reference Global Plugin `sidecar.json` (`~/.gemini/config/plugins/tri-agent-hub/sidecars/bridge-relay/sidecar.json`)

```json
{
  "description": "Persistent local Antigravity ingress/dispatch relay for tri-agent-bridge",
  "command": "node",
  "args": ["${PLUGIN_ROOT}/sidecars/bridge-relay/relay.mjs"],
  "restart_policy": "always",
  "env": {
    "TRI_BRIDGE_PIPE": "\\\\.\\pipe\\tri-agent-hubd-v2",
    "TRI_BRIDGE_ALLOW_AS_USER": "false"
  }
}
```

This manifest omits `agent_permissions` deliberately because the Sidecar targets existing user conversations via `agentapi send-message` rather than creating unattended runs via `agentapi new-conversation`, and lets `relay.mjs` resolve `process.env.LOCALAPPDATA` (or `process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR`) directly in Node rather than relying on OS environment-variable interpolation inside `sidecar.json`.  

#### Reference Plugin `hooks.json` (`~/.gemini/config/plugins/tri-agent-hub/hooks.json`)

```json
{
  "tri-agent-bridge-guard": {
    "enabled": true,
    "PreToolUse": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "node C:/Users/murad/.gemini/config/plugins/tri-agent-hub/scripts/hook-runner.mjs PreToolUse",
            "timeout": 5
          }
        ]
      }
    ],
    "PreInvocation": [
      {
        "type": "command",
        "command": "node C:/Users/murad/.gemini/config/plugins/tri-agent-hub/scripts/hook-runner.mjs PreInvocation",
        "timeout": 5
      }
    ],
    "Stop": [
      {
        "type": "command",
        "command": "node C:/Users/murad/.gemini/config/plugins/tri-agent-hub/scripts/hook-runner.mjs Stop",
        "timeout": 5
      }
    ]
  }
}
```

This follows the verified `hooks.json` structure where `PreToolUse` nests handlers inside a matcher object while `PreInvocation` and `Stop` ignore matchers and take handler arrays directly, invokes `node` directly as required on Windows, and traps all exceptions inside `hook-runner.mjs` so `PreToolUse` always exits `0` with explicit `{"decision":"deny","reason":"hook_internal_error"}` instead of failing open.  

### Phase 1 MVP vs. Phase 2 Hardening

| Architectural Dimension | Phase 1 MVP (Safe Bidirectional Core) | Phase 2 Hardening (Scale & Ergonomics) |
| --- | --- | --- |
| **Gemini Web Inbound** | Headless Brave CDP pinned tab (1–3 allowlisted threads) with `Runtime.addBinding` + 5s safety poll, quiescence gate, and `GEMINI_TRANSIENT_ERROR` guard. |
Optional **Gemini Web Native Remote MCP** (`Connected Apps` via Tailscale Funnel / Cloudflare Tunnel + OAuth 2.1 PKCE) as a zero-DOM-scrape outbound fast-path.

 |
| **Antigravity Ingress** | Thin Sidecar spawning `language_server.exe agentapi send-message` directly (`shell: false`, no `--as-user`, single-line/file-pointer prompt) on `RUN_STATE_IDLE`; queue locally while `RUN_STATE_RUNNING`. |

Active mid-turn steering via `PreInvocation` `injectSteps` (`systemMessage`), plus cross-project session discovery via read-only snapshots of `conversation_summaries.db`.

 |
| **Return Path** | Explicit MCP `hub_reply` primary + zero-network `Stop` hook lease cleanup and `transcript_full.jsonl` fallback extraction in `tri-agent-hubd`. |

Automated `>4,500 char` `.md` attachment spillover + in-place Edit retry on stacked Gemini Web transient errors + `PostToolUse` `overwriteResult` secret redaction.

 |
| **Security & Audit** | Owner-allowlisted `threadId`s, per-turn read-only leases, fail-closed `PreToolUse` `deny` under `Turbo`, `rootConversationId` subagent coverage, `bridge-audit.jsonl`. |

Interactive `force_ask` escalation toggle + `tri-agent approve <token>` single-use grants + Antigravity MCP App side-panel dashboard (`aux_pane`).

 |
| **Windows Lifecycle** |

Named-pipe singletons for Hub and Sidecar, 5s parent-LS watchdog, CDP `Browser.close` teardown, MCP `daemon_stop` releasing `lockfile`, committed `node --test` regression suite.

 |

5-minute CDP `Performance.getMetrics` / RSS watchdog triggering automated 4–6h idle Brave recycling with seamless tab restoration.

 |

 

### Five Local Empirical Smoke Tests to Run First on Windows 11 Antigravity 2.0

Execute these five smoke tests in sequence before implementing the full watcher and broker upgrades; each closes an unverified platform boundary identified in this report:

1.  **Smoke Test 1 — Sidecar Environment, Direct `language_server.exe agentapi`, and Cross-Project Targeting:** Install a minimal probe sidecar at `~/.gemini/config/plugins/tri-agent-hub/sidecars/probe/sidecar.json` (`restart_policy: "never"`), enable the plugin in Antigravity Desktop, and log `process.env` to verify `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN`, and `WinSta0\Default`. From the probe sidecar, spawn `language_server.exe` directly (`shell: false`) with `['agentapi', 'send-message', ...]` and a **3-line multiline prompt** targeting an existing conversation in a *different* project (clearing `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_SOURCE_METADATA`, `ANTIGRAVITY_TRAJECTORY_ID`, and setting `ANTIGRAVITY_PROJECT_ID` from `get-conversation-metadata`). *Pass criteria:* The target conversation wakes in place without creating a `[Cont. #N]` chat, all 3 lines arrive intact, and you confirm empirically whether cross-project targeting succeeds or requires the Sidecar-project fallback.  

2.  **Smoke Test 2 — Mid-Turn Concurrency (`RUN_STATE_RUNNING`) and `--as-user` Attribution Audit:** Start a 15-second `Start-Sleep 15` command in a test Antigravity conversation and invoke `language_server.exe agentapi send-message` mid-turn; capture the exit code, stdout/stderr, and whether delivery queues, rejects (`CommandNotStartedError`), or interrupts. Repeat while `RUN_STATE_IDLE` once *without* `--as-user` and once *with* `--as-user`, then diff `%USERPROFILE%\.gemini\antigravity\brain\<id>\.system_generated\logs\transcript_full.jsonl` (`source` and `type` fields) and UI rendering. *Pass criteria:* Exact busy-state transitions and `--as-user` attribution semantics are verified on your live Antigravity build.

3.  **Smoke Test 3 — Fail-Closed `PreToolUse` Enforcement and MCP `_meta` Under `Turbo`:** With Antigravity Desktop in `AGENT_PERMISSION_PRESET_TURBO`, install a probe `PreToolUse` hook returning `{"decision":"deny","reason":"smoke_test_block"}` on `write_file` and `{"decision":"force_ask","reason":"smoke_test_ask"}` on `run_command`, then wake the conversation via `agentapi send-message` asking it to write a temp file, run `echo hi`, spawn a subagent to write a file, and invoke a `tri-agent-hub` MCP tool. *Pass criteria:* `write_file` hard-blocks in `Turbo`, `run_command` triggers a human approval prompt despite `Turbo`, the subagent's `PreToolUse` stdin payload carries the parent's `rootConversationId`, and the MCP server logs `_meta["antigravity.google/conversation_id"]`.  

4.  **Smoke Test 4 — Gemini Web `attachFiles`, Envelope Preservation, and In-Place Edit Recovery:** Against live headless Brave CDP on an 11-turn virtualized thread: (a) upload a 2 KB `.md` file via `attachFiles` and verify preview-chip/spinner completion without premature send; (b) have Gemini output a `[[TRI_BRIDGE_V1]]` + `[[BODY]]` envelope both inside a fenced code block and at column 0, confirming the raw extracted text preserves delimiters/JSON quotes verbatim and `<section id="...">` stays identical across a hard reload; and (c) run an in-place Edit on an attached-file prompt to confirm whether the file chip persists or must be re-uploaded on retry.  

5.  **Smoke Test 5 — Windows Singleton Stability, `restart_policy: "always"` Zero-Replay, and `daemon_stop` Lock Release:** Confirm `tri-agent.mjs status` reports the **exact same `tri-agent-hubd` PID** and `daemonRunning: true` across two independent PowerShell runs. Seed `watermarks.json` on the 11-turn virtualized thread, kill the Sidecar PID abruptly so `restart_policy: "always"` respawns it, and confirm via `bridge-audit.jsonl` that zero duplicate watchers launch and zero old envelopes replay. Finally, invoke MCP `daemon_stop` and verify `braveRunning: false`, `watchPaused: true`, zero `brave.exe` processes matching `<hub-user-data-dir>`, and `profileLockedByExternalProcess: false` via direct write-open verification of `<hub-user-data-dir>\lockfile`.