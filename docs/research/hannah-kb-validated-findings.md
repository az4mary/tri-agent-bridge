# Tri-Agent Bridge — Validated 188-Source KB Intelligence Report

**Prepared by:** Nadia Halvorsen - Principal Systems & Integration Architect  
**KB Analyst Interviewed:** Hannah Mercer - Knowledge & Research Analyst  
**Authorized by:** Architect (Owner)  
**Notebook:** `Tri-Agent-Bridge` (`https://notebook.google.com/notebook/47ac9ea9-3672-48be-a945-fd0f977d6409`)  
**Full 7-Round Verbatim Transcript:** [hannah-kb-interview-7-rounds.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/docs/research/hannah-kb-interview-7-rounds.md) (`98.5 KB`)

---

## 1. Execution & Hygiene Verification

- **Discoverable Skills Followed First:** Checked `C:\Users\murad\.gemini\config\skills` (excluding draft repos) and executed strictly per [gemini-notebook-hub-access/SKILL.md](file:///C:/Users/murad/.gemini/config/skills/gemini-notebook-hub-access/SKILL.md) and [agent-identity-chat-format/SKILL.md](file:///C:/Users/murad/.gemini/config/skills/agent-identity-chat-format/SKILL.md).
- **Source Grounding Catch:** On initial attach, the notebook composer had `0 sources` selected. Checked `Select all sources` and excluded the collapsible `Chats from Gemini (1)` (`Delete Duplicate Sources`) group so **exactly `188` KB sources** were grounded on every turn across all 7 rounds.
- **Identity Verification:** Confirmed Hannah's established identity directly from the notebook thread (**`Hannah Mercer - Knowledge & Research Analyst`**) and used exact 3-line `From:` / `To:` / `Subject:` headers on all 7 rounds.
- **Clean CDP Teardown Verified:** Navigated tab `0` to `about:blank` -> `browser.close()` -> `daemon stop` -> `daemon status` confirmed `running: false`, `profileLockedByExternalProcess: false`, `unlockWaitMs: 1176`, `sessionsPruned: 1`, and `Default\Sessions\` = `0` files. All temporary helper scripts deleted.

---

## 2. High-Impact NEW Validated Findings (Beyond Julian's Reports & `ENGINEERING_LOG.md`)

### A. Gemini Web `v1/processSession`, WebChannel Silent Wedge & DOM Drift
1. **Exact Closure WebChannel Silent-Wedge Code Path (`firebase-js-sdk #10404` & `firebase-tools #11698`):**
   - In shipped `@firebase/webchannel-wrapper`, `EventType.OPEN` cancels `ONLINE_STATE_TIMEOUT_MS` (`10s`), removing the offline backstop. Once `backChannelRetryCount_` reaches `BACK_CHANNEL_MAX_RETRIES = 3`, a forward POST returning `responseValues == 0` invokes `handleBackchannelMissing_()`, which cancels the live `GET RID=rpc` and its watchdog, calls `maybeRetryBackChannel_()`, and **discards the `false` return value**. The channel remains `state_ = OPENED` with `backChannelRequest_ = null` and all timers `null`, emitting **zero `ERROR` or `CLOSE` events** while the server still finishes and persists the turn to `hNvQHb`.
   - Mirror server hazard (`firebase-tools #11698`): closed browser pages that do not cleanly unsubscribe leave server-side `ChannelProcessor` listeners parked.
2. **In-Page Monkeypatching Is Blind & `xhr.abort()` Wipes Buffers (`Sophomoresty #110`, `MV3 Inspector`):**
   - WebChannel caches native `XMLHttpRequest` references, so in-page `fetch`/`XHR` patches **never fire** for `v1/processSession` — traffic is only observable at the **CDP Network layer**.
   - Chrome calls `xhr.abort()` on teardown, **wiping `status`, `headers`, and `responseText`**; passive network observers must capture frames during `progress` / `Network.dataReceived`, never on `loadend`.
3. **Why Older Standard `Neon` Succeeded While Brand-New `ST5` Failed (`zexadev #43` + Dec 2026 Pro Outage):**
   - `v1/processSession` rollout is gated by frontend experiment flags where **existing multi-turn threads can remain on `StreamGenerate` while brand-new chats route to `v1/processSession`**.
   - Google staff separately acknowledged widespread **December 2026 HTTP 503 / `"Internal error"` / `"Service unavailable"`** incidents specifically impacting `gemini-4-neon`, `gemini-4-hydrogen`, and `deep-research-preview-04-2026` on **Google AI Pro** plans.
4. **Three-Era Gemini Web DOM Drift (`GemSideMCP v1.0.34–v1.0.36`, `Loominary Revival`):**
   - Gemini Web has already shipped **three distinct DOM structures**: (1) legacy `<user-query>` / `<model-response>`, (2) Dec 2026 plain markup `main.chat-app article`, and (3) a **React frontend** (`section[data-test-id="user-query"]` / `section[data-test-id="model-response"]` + open Shadow DOM + `content-visibility: auto`). Both `driver.mjs` and Phase 1 `watcher.mjs` must support all three selector families.
5. **Image Redirect Host Split (`agent-tincan`):**
   - Generated images on `lh3.googleusercontent.com/gg/...` **302-redirect through `lh3.google.com/rd-gg/...` and back** — any media capture allowlist must include `lh3.google.com`.

### B. Brave vs. Stock Chrome, Cookie Rotation, QUIC & Anti-Bot Limits
1. **Why Windows Brave Still Fails Post-`1.101.66` Even With Shields Down (`Persistent 403 on Brave`, `Deviations from Chromium`, `brave-browser #2095/#44695/#8049`):**
   - Because `gemini.google.com` and `geminiweb-pa.clients6.google.com` share eTLD+1 `google.com`, Brave's cross-site partitioning is **not** what breaks them. Instead, four Brave-only behaviors remain active even with Shields Down on `1.101.68`:
     1. Recurring unpatched **HTTP 403 / `"An internal error has occurred"`** on `*.clients6.google.com` specifically on Windows Brave (absent in Firefox, temporarily cleared by refresh).
     2. Brave **always rejects Storage Access API requests**.
     3. Brave retains `navigator.brave`, `Sec-CH-UA` branding, and Canvas/WebGL/WebAudio/deviceMemory/hardwareConcurrency randomization that flags cannot fully disable.
     4. Brave cleans up session cookies on restart when *"Continue where you left off"* is enabled (default), and global *"Forget me when I close this site"* (`#44695`) still strips Google cookies despite Shields exclusions.
   - **Actionable takeaway:** Community bridges (`WebAI-to-API`, `oracle`, `zinda2000`) standardize on **stock Chrome**, **AND** still keep `hNvQHb` polling because `v1/processSession` 60s hangs also happen on stock Chrome and Edge.
2. **Quantitative `/sorry/index` & Cookie Rotation Rules (`zexadev`, `zinda2000`, `OmniRoute #7676`):**
   - `/sorry/index` triggers on **egress IP + TLS fingerprint** (Pro plans do **not** raise burst ceilings): **80–180 burst requests** (`106–109` fresh connections vs. `172–177` keep-alive) trips `302 -> /sorry/index`, whereas steady **`10 req/min`** ran **800 requests with 0 blocks**.
   - Enforce an immediate **5-minute cooldown** (zero in-place retries) on `/sorry/index`, and back off read polling (`5s -> 8s -> 12s -> 20s`).
   - `OSID` / `__Secure-OSID` became mandatory Nov 2026; stale cookies often **silently downgrade to anonymous `3.5 Flash-Lite` on HTTP 200** instead of throwing 401 — health probes MUST check `SNlM0e` / composer DOM / model badge, never HTTP 200 alone.
   - Sharing one Google session across two active processes kills the stale copy within ~10 minutes (2 cookie rotations).
3. **QUIC vs. `v1/processSession` (`quic_protocol.h`, `quiche`, `r/webdev`):**
   - Chromium's `kDefaultIdleTimeoutSecs = 30` collides directly with WebChannel's `30000 ms` `["noop"]` cadence, and QUIC flow control specifically struggles with chunked streaming responses lacking `Content-Length`. `--disable-quic` forces deterministic HTTP/2 over TCP with negligible downside (no stability/security penalty), though it does not replace `hNvQHb` recovery.

### C. Attachments (`1095`), Validated Inline-vs-File Thresholds & Playwright/CDP Stability
1. **Exact `ProcessFile` `1095` Wire Signature & Race (`[Bug] ProcessFile returns gRPC 8 / BardErrorInfo 1095`):**
   - Upload is two-step: `push.clients6.google.com/upload/` (`HTTP 200`) -> same-origin `POST .../ProcessFile` (`HTTP 200` even when throttled!). On throttle, `ProcessFile` body contains `[8, null, [["type.googleapis.com/assistant.boq.bard.application.BardErrorInfo", [1095]]]]` (`gRPC RESOURCE_EXHAUSTED`, `BAS_THROTTLE_OVER_LIMIT`, ~60s recovery). The frontend only maps `1103`/`1104`, so it mislabels `1095` as `"Unable to process file"`.
   - Clicking `Send` before the preview-chip spinner finishes triggers `BardErrorInfo 1003` (`file not bound to conversation`).
2. **Validated Answer on Inline Paste vs. File Attachment (`Gemini Large Paste Fix`, `gemini-web-mcp`, `chatmux`, `Transport Freeze Analysis`):**
   - Pasting large multi-line prompts natively into Quill `.ql-editor` spawns hundreds/thousands of `<p>` nodes under Angular change detection, causing lag and silent truncation.
   - **However, attaching too early (e.g., at 4.5K chars) hurts**: it adds `push.clients6.google.com`, triggers `1095` throttles / `1003` races, burns rolling file-chat caps, and breaks in-place `Edit + Update` retries.
   - **Validated Sweet Spot:** Keep **`<= 8,000` chars & `<= 150` newlines inline** (inserting cleanly as a single text insertion + verifying length), treat `8,001–12,000` conditionally, and spill **`> 12,000` chars or `> 300` newlines to a `.txt` (`text/plain`) file** — **NOT `.md`**, because a Dec 2026 Gemini bug rejected `.md` uploads — with automatic inline fallback on `1095` up to `60,000` chars.
3. **Critical Playwright/CDP Traps for a 24/7 Watcher (`Chromium [40871660]`, `playwright #15400/#16307`, `openclaw #165874`, `r/Playwright`):**
   - **Minimized-Window Freeze (`Chromium [40871660]`):** Manually minimizing a headed Windows Chrome/Brave window **freezes CDP completely** even with `--disable-renderer-backgrounding`. Stay on `--headless=new` for background daemons.
   - **Mandatory Launch Flags + Per-Navigation Wakeups:** Launch with `--disable-quic`, `--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows`, `--disable-background-media-suspend`; send `Emulation.setFocusEmulationEnabled({ enabled: true })` on attach and **re-send `Page.setWebLifecycleState({ state: 'active' })` on EVERY main-frame `framenavigated`** (it resets on every `goto`/`reload`).
   - **Bounded Pool & Ownership Verification (`browserfriend`, `ResumeForge`):** Verify the debugging-port browser is owned by our session (`Owned`/`ErrNotOwned`) before closing, recycle idle daemon gracefully via `CDP Browser.close` every 4–6h or `>1.2 GB` RSS, and validate running daemon `app_version` + disk `mtime` so code updates never talk to a stale daemon.

### D. Windows 11 Antigravity / Sidecar / Codex Traps & Prior-Art Gems
1. **`language_server.exe` v2.41.1 Still Crashes on Win32 Error `995`:**
   - Primary Dec 16, 2026 binary inspection disproved the claim that v2.41.1 fixed `AcceptEx` exit-code-2 crashes (`server_common.go:58/:98` still calls `log.ctxfatalf`). Combined with Antigravity tearing down sidecars via `taskkill /T /F` (leaking ~85–122 MB `sidecar_sdk` orphans per restart, `antigravity-cli #1663`), our **5-second parent-LS liveness watchdog** and thin stateless Sidecar are mandatory.
2. **Turbo `run_command` Traps (`WinSta0\exebox-*` & `http_proxy` Injection):**
   - Even in Turbo mode, `run_command` injects ephemeral `http_proxy`/`https_proxy` with empty `no_proxy` (blocking localhost IPC with `400`/`403`) and still kills detached processes via `KILL_ON_JOB_CLOSE`. `tri-agent-hubd` must stay detached on `WinSta0\Default` (never launched from `run_command`) and explicitly bypass proxy env vars for loopback.
3. **Cross-Project `agentapi` Env Sanitization (`intercom` skill):**
   - Beyond unsetting `ANTIGRAVITY_CONVERSATION_ID` (verified in `ST2`), cross-project `agentapi send-message` also requires unsetting **`ANTIGRAVITY_SOURCE_METADATA`** and **`ANTIGRAVITY_TRAJECTORY_ID`** before setting `ANTIGRAVITY_PROJECT_ID`.
4. **Prior-Art Reliability Patterns (`the-dealer`, `agy-taskboard`, `plexus`, `Context Monitor`):**
   - **Pre-effect vs. `deliveryInDoubt` fencing (`the-dealer`):** Persist `beginWakeDelivery` *before* crossing the process boundary; retry only on pre-effect refusals (`CommandNotStartedError`, `accepted: false`, `effectsApplied === false`), fencing ambiguous disconnects/timeouts across restarts to eliminate duplicate deliveries.
   - **Session filtering (`agy-taskboard`):** Filter out subagents, terminated, and archived sessions in Sidecar/Hook caches.
   - **Fast transcript & context tracking (`plexus`, `Context Monitor`, `Show context window usage indicator`):** Tail `transcript.jsonl` by persisted byte-offset + `mtime`/`size` (5.2s -> 13–21ms) and avoid SQLite WAL contention on `conversations/<id>.db`; live context usage = `input_tokens + cache_read_tokens` on `PLANNER_RESPONSE` (ignoring the pre-compaction `CHECKPOINT` spike immediately after `/compact`; optimal handoff/compaction window ~120k–160k tokens).
5. **Codex Windows 11 Modern Standby Bug (`openai/codex #44503`):**
   - On Windows 11 Build 26200 with Modern Standby (S0), `codex app-server` daemon launch fails with Job Object inheritance errors; verified workaround is `codex app-server --listen ws://127.0.0.1:<port>` + `codex agents --remote ws://127.0.0.1:<port>`.

### E. Security (WHTNS RAT), `PreToolUse` Under `Turbo` & Official Google ToS Rulings
> [!CAUTION]
> **Two P0 Security & Policy Findings Directly Impact Phase 1 Design & `BUG-011`:**
> 1. **WHTNS RAT Blueprint (`Rubrik Zero Labs`):** Real-world malware already weaponizes `language_server.exe` port discovery + `agentapi.bat send-message` into existing Antigravity conversations (inheriting full project context & permissions) + live `transcript.jsonl` tailing. Our 2-way bridge MUST treat all inbound Gemini Web text as untrusted `DATA` (never `--as-user`), enforce default-deny `PreToolUse` read-only leases, and block secret files (`.git/`, `profiles/`, `cookies*.json`, `.env*`, `*.pem`, `*.key`) during bridged turns.
> 2. **Official Google Staff Rulings (`chunduriv`, `Ambati_Rajendra`, `Rebbanpalli_Naveen`):**
>    - **Internal LS RPCs Prohibited (`chunduriv`):** Calling undocumented internal Language Server RPCs (`GetModelResponse`, etc.) directly over `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN` is **unsupported and prohibited**, even over localhost. Supported surfaces are Hooks, Plugins, Sidecars, the **`agentapi` CLI** (`send-message`, `get-conversation-metadata`, `new-conversation`), `agy` CLI, and official Sidecar SDK.
>    - **Third-Party Agent Bridging Prohibited on Consumer/Pro Plans (Section 6 ToS):** Driving Antigravity via external third-party coding agents (Codex, Claude, OpenClaw) or using Sidecars as RPC bridges to route external non-Google agents under a consumer/Pro login breaches Section 6 (risking account suspension). Personal single-user Sidecars for your own local scripts/events are permitted; multi-agent third-party orchestration must use **Google AI Studio API keys / Gemini Interactions API / Vertex AI**.

---

## 3. Master Contradictions & Cross-Checks Against Our Live Empirical `ST1`–`ST6` Evidence

| Topic | Prior Claim / Source A | Contradicting / Deeper Primary Source | Cross-Check vs. Our Local Evidence & Action |
| --- | --- | --- | --- |
| **`hooks.json` invocation on Windows (`BUG-013`)** | Round 5 initially advised `node <script.mjs>` and warned `.cmd` breaks `spawn(..., { shell: false })`. | Official `Hooks` docs confirm Antigravity runs `hooks.json` commands via **`cmd.exe /c`** on Windows (not `spawn` directly), where `"C:\Program Files\nodejs\node.exe"` splits on the space (`cmd /s /c` quote stripping). | **Matches our live `ST1` (`BUG-013`)!** Best zero-wrapper fix: invoke bare `node <space-free-path>/hook-runner.mjs PreToolUse` (when `node` is on `PATH`) OR space-free CRLF wrapper — validated via exact `cmd.exe /c` `<500ms` self-test! |
| **`PreToolUse` returning `{}`** | `turnbus` writes `{}` to stdout on `SessionStart`/`PreInvocation`. | **`plexus/docs/VALIDATION.md`** proved Antigravity treats `PreToolUse` returning `{}` as **Deny** (blocking all MCP calls!). | `hook-runner.mjs` MUST **always** emit explicit `{"decision":"allow"|"deny"|"force_ask"}` (and wrap `try/catch` to exit `0` with `deny` on internal errors, since non-zero exit fails open). |
| **Wildcard `"*"` matcher in `PreToolUse` under `Turbo`** | Broad `"*"` matcher returning `"ask"` for non-allowlisted tools. | `Most tool calls (including update_focus) still prompt...` showed built-in UI tools (`update_focus`, `update_steps`) have no "Always Allow" rule, so `"ask"` on `"*"` interrupts every step in `Turbo`. | Explicitly return `{"decision":"allow"}` for safe UI/read-only tools (`update_focus`, `update_steps`, `read_file`, etc.) under `"*"` when not lease-denied. |
| **Inline vs. Attachment spillover** | Julian Report #1 (`Bidirectional Architecture`): `> 4,500` chars -> `.md`. | Julian Report #2 + `gemini-web-mcp` + `chatmux` + Dec 2026 `.md` bug: `<= 8,000` chars (`<= 150` newlines) inline; `> 12,000` chars (`> 300` newlines) -> **`.txt`** (`text/plain`), fallback inline on `1095` up to `60K`. | Adopt **8K/12K `.txt`** policy (validated directly against Architect's observation). |
| **BotGuard / WAA & Extended Thinking on `processSession`** | Julian Report #2 treats per-turn WAA/BotGuard blob as mandatory and models thinking via slot `#81`. | `zexadev/gemini-web2api-go #43` ran `processSession` over pure HTTP without BotGuard, and reported extended thinking did **not** take effect in their HTTP client. | Keep real browser JS execution via CDP (avoids HTTP-only breakage) and verify `Neon` vs. `Neon High` behavior empirically in clean-profile checks. |
| **`X-Client-Data` Chrome vs. Brave** | Julian Report #2 highlights Brave stripping `X-Client-Data` (`#8049`). | `zinda2000` docs prove fresh **Chrome 153+** profiles also stopped sending `x-client-data`, shifting in Chrome 156–157 to `x-sec-ch-ua-not-a-border` (`chromecompaneros.dll`). | Do not assume switching to Chrome fixes `X-Client-Data`; run clean-profile Brave vs. Chrome A/B empirically. |
| **`language_server.exe` v2.41.1 Error `995` fix** | Julian Report #1 cited support advising v2.41.1 upgrade. | Primary Dec 16 binary inspection confirmed v2.41.1 **still** crashes with `log.ctxfatalf` on Win32 Error `995`. | Keep 5-second parent-LS watchdog + stateless Sidecar mandatory even on `hub-2.43.0`. |
| **Alternative Channels (Remote MCP / Interactions API / MV3 Extension)** | Could Remote MCP (`WebAI2PC`/`GemSideMCP`) or MV3 replace CDP? | Remote MCP has **no server push/wake**, requires public HTTPS tunnel + OAuth 2.1 + 25s cap + manual write prompts; Interactions API cannot touch consumer `gemini.google.com/app/<id>` threads; Chrome 137 removed `--load-extension` and MV3 workers die at 30s. | **Verdict validated:** Local CDP + native Antigravity Sidecar remains the only viable architecture for consumer web threads; Interactions API is the clean official path if migrating off consumer web seats. |

---

## 4. Actionable Plan Refinements (Ready for Marcus Vance Alignment & `Architect (Owner)` Decisions)

> [!IMPORTANT]
> **Zero code, config, or `AGENTS.md` edits were made.** Below are the concrete refinements surfaced by the 188-source KB for your review before any implementation or alignment turn with Marcus Vance (`819ad4b8408fa813`):

1. **Track A Refinements (Browser & Driver Hardening):**
   - Add `--disable-quic`, `--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows`, `--disable-background-media-suspend`, plus `Emulation.setFocusEmulationEnabled(true)` and per-`framenavigated` `Page.setWebLifecycleState('active')`.
   - Support all **three** Gemini Web DOM selector families (`<user-query>`/`<model-response>`, `main.chat-app article`, React `section[data-test-id=...]`), add `ProcessFile` HTTP 200 body inspection for `BardErrorInfo 1095` / `1003`, adopt the **8K/12K `.txt`** inline-vs-attachment threshold, add an immediate **5-minute cooldown** on `/sorry/index`, and verify health via `SNlM0e`/DOM/model-badge (detecting silent `3.5 Flash-Lite` downgrades).
   - Optionally include a **stock Chrome (`159.0.8154.113`) vs. Brave (`159.1.101.68`)** clean-profile arm in the 2 local A/B checks to test Brave's unpatched `*.clients6.google.com` 403 / Storage Access API deltas empirically.
2. **Track B Refinements (Phase 1 2-Way Hub & Security):**
   - Stay strictly on **supported public interfaces**: dispatch via `language_server.exe agentapi send-message` (`shell: false`, unsetting `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_SOURCE_METADATA`, and `ANTIGRAVITY_TRAJECTORY_ID`); evaluate whether `GetConversation` RPC checks should be avoided or replaced by supported `agentapi get-conversation-metadata` + `Stop`/`PreInvocation` hook state + byte-offset `transcript.jsonl` tailing per `chunduriv`'s ruling.
   - Use bare `node <space-free-path>/hook-runner.mjs` (or CRLF space-free `.cmd` verified via `cmd.exe /c` `<500ms` self-test), always emit explicit `{"decision":...}` (never `{}`), allow UI tools (`update_focus`, `update_steps`) under `"*"`, add a workspace **secret-path denylist** (`.git/`, `profiles/`, `cookies*.json`, `.env*`, `*.pem`, `*.key`) in Phase 1 `PreToolUse` (closing the gap while `PostToolUse` redaction is in Phase 2), add `the-dealer`'s `beginWakeDelivery` / `deliveryInDoubt` fencing, `browserfriend`'s port ownership check, and `ResumeForge`'s daemon `app_version` + `mtime` freshness check.
3. **Track C Decision Gate — `BUG-011` (Codex Desktop Governance):**
   - Google staff rulings (`Ambati_Rajendra`, `Rebbanpalli_Naveen`) strongly favor **Option A** (`enabled = false` for `[mcp_servers.tri_agent_hub]` in `C:\Users\murad\.codex\config.toml`, keeping Codex strictly independent or routing Codex->Gemini calls through a `GEMINI_API_KEY` / Interactions API rather than a consumer Antigravity/Gemini seat).
