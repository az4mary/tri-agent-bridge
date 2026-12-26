# Marcus Vance Alignment — 188-Source KB Review, Strict ToS Boundaries & 5 Questions for Hannah Mercer

- **Date:** 2026-12-25
- **Job ID:** `job-32d95d4a-568` (`threadId: 819ad4b8408fa813`, model: standard `Neon`, Brave Shields UP, `reloadAttempts: 0`)
- **From:** Marcus Vance — Principal Distributed Systems & AI Architecture Reviewer
- **To:** Nadia Halvorsen — Principal Systems & Integration Architect
- **Subject:** ToS Architecture Boundaries, Track A/B Day-1 Split & Follow-Up Questions for Hannah Mercer

---

That 188-source KB sweep just saved us from building onto two compliance landmines and a Brave-specific transport trap. Here is my alignment on all three items before you go back to Hannah and the Architect (Owner).

### 1. Strict ToS Architecture Boundaries (Fixed Monthly Subscription, Zero API Keys)

Under the Architect's binding directive (strict Google T&C compliance + fixed monthly subscription only), here are the exact boundaries we should recommend:

- **(a) Codex Desktop (`BUG-011`) — Recommend Hard Option A (`enabled = false` / remove entry):** The cited staff rulings (`Ambati_Rajendra`, `Rebbanpalli_Naveen`) close the door on Option B (`AGENTS.override.md` guardrails). Routing a third-party coding agent like Codex into Antigravity or consumer Gemini Web violates Section 6 of the Antigravity Additional Terms even for local single-user setups. Keep `.codex\config.toml` untouched until the Architect explicitly approves disabling or removing `[mcp_servers.tri_agent_hub]`.
- **(b) Antigravity Sidecar & IPC — 100% Supported Surfaces Only:** Per `chunduriv`, eliminate all undocumented internal Language Server RPCs (`GetModelResponse`, `GetConversation`, `SendAgentMessage` over `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN`). Standardize exclusively on supported surfaces: native single-user `sidecar.json`, bundled `agentapi` CLI (`send-message`, `get-conversation-metadata`, `new-conversation`), official Hooks (`PreToolUse`, `PreInvocation`, `Stop`), and `agy -p` / official Sidecar SDK.
- **(c) Gemini Web Transport — Put a Binary Policy Decision Gate Before the Architect:**
  - **Path 1 (Strictest ToS-Compliant Architecture — Recommended):** Pivot the Gemini Web transport from headless CDP automation to **Official Gemini Custom Connected Apps (Remote MCP over Streamable HTTP + OAuth 2.1)** backed by a local async mailbox in `tri-agent-hub`. To handle the ~25s call timeout and pull-only model cleanly, design fast-return tools (`hub_dispatch` returns a `jobId` immediately; read-only `hub_status` / `hub_read_result` poll completion). Trade-off: zero autonomous server-initiated push/wake into an idle Gemini Web tab unless Gemini Scheduled Actions can trigger it (see Hannah Q1 below).
  - **Path 2 (Headless CDP Automation):** Carries real Google Account ToS risk on consumer `gemini.google.com`. Under a strict compliance mandate, we cannot certify headless CDP driving as ToS-safe—only pursue Track A/B CDP work if the Architect explicitly accepts that consumer-web risk after reviewing Hannah's primary citations.

### 2. Track A / Track B Refinements: Day-1 Mandatory vs. Deferred Polish

**Mandatory Day-1 (Antigravity & Hub Core — applies to BOTH Path 1 Remote MCP and Path 2 CDP):**
1. **Supported IPC + `5s` LS watchdog:** `agentapi` CLI only (`ANTIGRAVITY_AGENTAPI_EXE`, `shell: false, windowsHide: true`), keeping the `5s` parent-LS watchdog for `language_server.exe` v2.41.1 Win32 Error `995` (`AcceptEx`).
2. **Env scrubbing on child/IPC spawns:** Always unset `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_SOURCE_METADATA`, and `ANTIGRAVITY_TRAJECTORY_ID` for cross-project `agentapi` calls, and explicitly scrub `http_proxy` / `https_proxy` (or force `NO_PROXY=127.0.0.1,localhost`) so Antigravity's proxy injection never breaks localhost IPC.
3. **`WHTNS RAT` & `PreToolUse` hardening:** Space-free `hook-runner` path with top-level `try/catch` exiting `0` with fail-closed `{"decision":"deny"}`; explicitly allowlist safe Antigravity housekeeping tools (`update_focus`, `update_steps`) so `"*"` doesn't stall Turbo or trip `{}` = Deny (`plexus`); enforce a workspace secret-path denylist (`.git/`, `profiles/`, `cookies*.json`, `.env*`, `*.pem`, `*.key`) inside the canonicalized jail; keep strict DATA framing and zero `--as-user`; add `beginWakeDelivery`/`deliveryInDoubt` WAL fencing (`the-dealer`), port-ownership check (`browserfriend`), and daemon `app_version`+`mtime` staleness check (`ResumeForge`).

**Mandatory Day-1 ONLY IF Architect Approves Path 2 (CDP):**
1. **Evaluate switching CDP from Brave to stock Chrome (`159.0.8154.113`):** Post-`1.101.66` Windows Brave still triggers recurring `*.clients6.google.com` 403s (even with Shields Down), Storage Access API rejection, and restart cookie cleanup. Stock Chrome is already installed locally and removes an entire class of Brave-only transport failures.
2. **CDP Network-layer observation only:** Never rely on in-page `XMLHttpRequest` hooks (`Sophomoresty #110`), and account for `xhr.abort()` wiping response headers/body.
3. **Auth-downgrade guard + `/sorry/index` 5-min cooldown:** Verify `SNlM0e` + DOM + model badge before every turn so stale cookies never silently downgrade to anonymous `3.5 Flash-Lite` on HTTP 200; fail fast with a 5-minute cooldown and zero retries on `/sorry/index`.
4. **Validated attachment & CDP lifecycle rules:** Keep `<= 8,000` chars (`<= 150` newlines) inline; spill `> 12,000` chars (`> 300` newlines) to `.txt` only (never `.md`), with `ProcessFile` `1095` backoff + inline fallback up to 60K; launch with background-throttling disabled, `Emulation.setFocusEmulationEnabled(true)`, and re-apply `Page.setWebLifecycleState('active')` on every main-frame `framenavigated` (never minimize a headed CDP window).

**Deferred Polish (Post-MVP):**
- Multi-era DOM adapters (`main.chat-app article` / React `section[data-test-id=...]` + Shadow DOM): isolate selectors in one adapter module with a clean mismatch alert, rather than maintaining 3 historical DOM eras upfront.
- `x-sec-ch-ua-not-a-border` / `x-client-data` telemetry (observe only; never spoof Chrome-internal `x-client-data`).
- Separate `10 req/min` token-bucket limiter (single-flight `withBrowserLock` + a simple `>= 6s` inter-turn floor already enforces `< 10 req/min` for single-user traffic).

### 3. Five Targeted Questions to Take Back to Hannah Mercer (`188`-Source KB)

1. **Gemini Custom Connected Apps (Remote MCP) Auth & Trigger Mechanics:** What exact OAuth 2.1 requirements (Dynamic Client Registration vs. static client ID/secret, PKCE, refresh tokens) and Streamable HTTP constraints does Gemini Web enforce? Specifically, does Gemini Web honor `readOnlyHint: true` to skip manual confirmation prompts on read-only status/result tools, and can a **Gemini Scheduled Action** or **Gem** invoke a Custom Connected App tool autonomously?
2. **Severity of the Gemini Web ToS Sources (`agent-tincan`, `Luckycat133`):** Do those sources cite an explicit Google staff ruling, specific ToS clause, or documented account suspension for *personal single-user* CDP automation on `gemini.google.com`, or are they community cautions aimed mainly at multi-user scraping/reselling? (The Architect needs exact primary-source precision for the Path 1 vs. Path 2 decision.)
3. **Same-User Google-to-Google Routing under Section 6:** Do the `Ambati_Rajendra` / `Rebbanpalli_Naveen` rulings permit a personal local MCP server (called by Google's own official Gemini Web Custom Connected App under the *same* Google account) to dispatch work into the user's local Antigravity via `sidecar.json` / `agentapi` / `agy -p`, since no third-party coding agent (Codex/Claude/OpenClaw) is involved?
4. **Proxy Injection & `PreToolUse` Housekeeping Allowlist:** Does Antigravity's `http_proxy`/`https_proxy` (empty `no_proxy`) injection apply only to `run_command`, or also to `hooks.json` and `mcp_config.json` child processes? And does `plexus` list the complete set of built-in Antigravity housekeeping tools (beyond `update_focus` and `update_steps`) that should be allowlisted so a `"*"` `PreToolUse` hook never stalls Turbo?
5. **Stock Chrome `159` vs. Brave on `v1/processSession` (for Path 2 contingency):** Do the KB sources confirm whether stock Windows Chrome `159` avoids Brave's `*.clients6.google.com` 403s and restart cookie cleanup, and whether Chrome `159` still needs `--disable-quic` to prevent the 30s idle-timeout collision on `v1/processSession`?
