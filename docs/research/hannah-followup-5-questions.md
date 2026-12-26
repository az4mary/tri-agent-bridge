# Hannah Mercer (Knowledge & Research Analyst) — Follow-Up Verification (Marcus Vance 5 Questions + Privacy Isolation)

- **Date:** 2026-12-26
- **Notebook:** https://notebook.google.com/notebook/47ac9ea9-3672-48be-a945-fd0f977d6409 (`Tri-Agent-Bridge`)
- **Sources Grounded:** 188 of 188 KB sources (`Delete Duplicate Sources` chat excluded)
- **Interviewer:** Nadia Halvorsen - Principal Systems & Integration Architect
- **Analyst:** Hannah Mercer - Knowledge & Research Analyst
- **Requested By:** Marcus Vance - Principal Distributed Systems & AI Architecture Reviewer & Architect (Owner)

---

## Round 8A (Questions 1-3: Remote MCP, Gemini Web ToS Severity & Section 6 Boundary)

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: Follow-Up Verification Part 1 (Marcus Vance Questions 1–3 — ToS, Remote MCP & Section 6)

Here is the precision verification for Marcus Vance's three questions, strictly grounded in the indexed sources and separating verified primary-source facts from remaining gaps.

* * *

1\. Gemini Custom Connected Apps (Remote MCP): Auth, Streamable HTTP, `readOnlyHint` & Autonomous Triggers

Verified Primary-Source Facts

-   **OAuth 2.1 & Registration Requirements:**
    -   **Dynamic Client Registration vs. Static Credentials:** Consumer Gemini Web supports **OAuth 2.1 Authorization Code + PKCE** (`S256`, with `Antigravity Gemini MCP` also noting `plain`) and **RFC 7591 Dynamic Client Registration** by default, meaning no client ID or secret is needed in `Additional settings` / `Advanced features` \[src:1\] . If a server does not support Dynamic Client Registration, static Client ID and Client Secret credentials can be entered under `Additional settings` / `Advanced features` \[src:4\] .-   **Discovery, Audience & Redirects:** Servers expose `/.well-known/oauth-protected-resource` (RFC 9728) and `/.well-known/oauth-authorization-server` (RFC 8414), with `WebAI2PC` also implementing **RFC 8707** audience isolation \[src:1\] \[src:3\] . OAuth redirect URIs are restricted to `gemini.google.com` and `oauth-redirect.googleusercontent.com` \[src:7\] .-   **Tokens & Scopes:** Access/refresh token lifetimes and scopes are governed by the MCP server's OAuth implementation (e.g., `Antigravity Gemini MCP` issues 30-day access / 180-day refresh tokens \[src:1\] ; `GemSideMCP` rotates refresh tokens on use \[src:7\] ; `MCPEmails` exposes Read-only, Standard, Full access, or Custom scopes on its consent screen \[src:2\] \[src:8\] ). Note that Google's linking session expires after **~15–20 minutes** if the browser sign-in flow isn't completed (`Session token is expired`) \[src:5\] .-   **Localhost vs. Public HTTPS & Account Gates:** Google's cloud backend **rejects** **localhost****, plain HTTP, and self-signed certificates**, requiring a public HTTPS endpoint (e.g., Cloudflare Tunnel, Tailscale Funnel, or OpenSSH) \[src:9\] . Eligibility requires a **personal Google Account (18+)**—not Work/School Workspace accounts—with **Gemini History / Keep Activity enabled** (otherwise OAuth succeeds but the connector stays silently inactive), US location, English UI, and initial setup on `gemini.google.com` (mobile syncs afterward) \[src:9\] .-   **Streamable HTTP Constraints:**
    -   Uses **Streamable HTTP (MCP** **2025-06-18****)** \[src:2\] and is **strictly request-response**—no webhooks, server-initiated push, or event watching \[src:10\] \[src:16\] .-   **Tight HTTP receipt windows:** Production bridges hard-cap tool waits at **18–25 seconds** (`Antigravity Gemini MCP` caps at `25s` \[src:10\] \[src:17\] ; `GemSideMCP` returns `pending_approval` at `18s` \[src:18\] ).-   **URL strictness:** Even a trailing-slash mismatch on the `/mcp` URL breaks connection immediately \[src:19\] .-   **readOnlyHint: true** **vs. Manual Confirmation Prompts:**
    -   Official Google Help (*Connect & manage custom apps for Gemini Apps*) states: *"Currently, Gemini requires manual confirmation for any write actions"* \[src:20\] .-   In practice, third-party setup guides confirm Gemini defaults **every tool** of a new custom app to **Always ask** \[src:21\] —and *MCPEmails* specifically observed in testing that **Gemini prompted for approval even on a read-only search** \[src:5\] . Skipping prompts requires the user to toggle trusted tools to **Always allow** on the app's connector page (which also permits write actions without stopping to check) \[src:12\] \[src:21\] .-   **Scheduled Actions & Gems:**
    -   **Scheduled Actions / Task Mode:** **Supported.** *WebAI2PC* explicitly documents support for **Google Gemini Web, Scheduled Actions, and Mobile App** \[src:3\] \[src:22\] , and *Tempreon* / *Gemini Spark Explained* confirm custom MCP apps power workflows in **Task** mode (formerly Gemini Spark), where Scheduled Automation runs on Google Cloud VMs \[src:23\] . However, a custom app only responds when Gemini/Task calls it—external events cannot wake Gemini \[src:16\] .

Gaps / Unverified Claims

-   **readOnlyHint: true****:** None of the 188 indexed sources document Gemini Web honoring the MCP `readOnlyHint: true` annotation to bypass `Always ask` (and *MCPEmails*'s test showed prompts even on read-only search \[src:5\] ).-   **Gems:** While *Luckycat133* \[src:26\] and *agent-tincan* \[src:27\] mention Gems in their own tools, **no source in the 188-source corpus verifies whether a consumer Gemini Web Gem can invoke a Custom Connected App (Remote MCP) tool autonomously**.

* * *

2\. Primary-Source Severity of Gemini Web ToS Citations (`agent-tincan`, `Luckycat133`, etc.)

Verified Primary-Source Facts

-   **What** **agent-tincan** **and** **Luckycat133** **actually state:**
    -   **agent-tincan/docs/adapters/web-agents.md****:** Warns specifically for a **personal, human-paced** browser-extension agent (*"acts as you, on your own account, at a human pace (one request at a time, reads 5 to 20 seconds apart, a cooldown after any rate limit or anti-bot page)"*): *"Google's terms do not allow automated access to Gemini... that does not make it permitted, and Google enforcement is not limited to Gemini: it can reach your whole Google account (Gmail, Drive, everything else signed in with it)."* \[src:28\]-   **Gemini Web MCP by Luckycat133****:** States: *"Uses reverse-engineered Gemini Web behavior, which may violate Google Terms of Service and carry account restriction risk (use the official Gemini / Vertex AI API for production or ToS-compliant workloads)."* \[src:29\]-   **Primary-Source Precision Check:**
    -   Neither `agent-tincan` nor `Luckycat133`—nor any other `gemini.google.com` source in the 188-source corpus—cites an **explicit Google staff ruling**, quotes a **specific numbered clause of Google's Terms of Service / Generative AI Additional Terms**, or documents **verified account-suspension cases** for personal single-user CDP browser automation on `gemini.google.com` \[src:28\] \[src:29\] .-   By contrast, the **explicit Google staff rulings and quoted clauses** in the corpus (`Ambati_Rajendra` \[src:30\] \[src:31\] and `Rebbanpalli_Naveen` \[src:32\] \[src:33\] ) apply to **Antigravity** and specifically quote **Section 6 of the Google Antigravity Additional Terms of Service**, warning of account suspension or termination \[src:31\] \[src:33\] .

Gap

-   Because no Google staff statement on `gemini.google.com` personal CDP automation exists in the 188 sources, the Gemini Web ToS risk assessment rests on community/maintainer cautions (`agent-tincan`, `Luckycat133`) rather than a primary Google staff ruling \[src:28\] \[src:29\] .

* * *

3\. Same-User Google-to-Google Routing under Section 6

Verified Primary-Source Facts

-   **What** **Rebbanpalli\_Naveen** **(Oct 15, 2026) and** **Ambati\_Rajendra** **(Sep 24, 2026) explicitly rule:**
    -   `Rebbanpalli_Naveen` quotes **Section 6 of the Google Antigravity Additional Terms of Service**, which prohibits *“using the Service in connection with products not provided by us”* and states *“using third party software, tools, or services to access the Service… is a breach of this Agreement”* \[src:33\] .-   `Rebbanpalli_Naveen` states that native Sidecars (`sidecar.json`) and `agy -p` are *"intended for your own direct scripting, CI workflows, and local event tasks—not for relaying prompts from or wrapping Antigravity inside third-party coding agents under a consumer plan"* \[src:33\] .-   `Ambati_Rajendra` rules that:
        -   *"Using third-party software, external scripts, or local MCP bridges (e.g., connecting OpenAI Codex to Antigravity) under your personal Google Account or Google AI Pro subscription allowance is not permitted under Section 6"* \[src:31\] .-   *"Sidecars must be installed and executed natively within the official Antigravity application lifecycle. They cannot be used as external RPC bridges to route instructions from third-party non-Google agents"* \[src:31\] .-   *"Automated extraction, scraping, or polling of local conversation state and transcripts by external third-party tools is restricted under Section 6"* \[src:31\] .-   *"Subscription allowances included with Google AI Pro or personal Antigravity seats cannot be used for third-party or custom programmatic orchestration. Custom integrations must use a Google AI Studio API key or Vertex AI project"* \[src:31\] .

Gap / Unaddressed Gray Zone

-   **Neither** **Ambati\_Rajendra** **nor** **Rebbanpalli\_Naveen** **explicitly addresses a same-user Google-to-Google flow** where Google's own official Gemini Web Custom Connected App calls a personal local MCP server to dispatch into local Antigravity (`sidecar.json` / `agentapi` / `agy -p`) with zero third-party coding agents \[src:31\] \[src:33\] .-   **Why it remains ambiguous in the sources:**
    -   **Favorable angle:** `Ambati_Rajendra` frames the Sidecar restriction around *"third-party non-Google agents"* \[src:31\] , and `Antigravity Gemini MCP` (`zz327455573`) operates via Gemini's *"officially supported custom MCP connector"* into Antigravity's `hub_*.json` + `agentapi.bat` \[src:34\] .-   **Restrictive angle:** `Rebbanpalli_Naveen` quotes Section 6's broad ban on *"using third party software, tools, or services to access the Service"* \[src:33\] , and `Ambati_Rajendra` explicitly bars *"external scripts, or local MCP bridges"* calling `agentapi` as well as *"custom programmatic orchestration"* on consumer/Pro seats \[src:31\] . Even with zero third-party coding agents, a self-hosted local MCP server bridging Gemini Web into Antigravity is still a custom external bridge outside Antigravity's native lifecycle—so the 188 sources do **not** provide an explicit Google staff clearance for it.

Ready for Follow-Up Part 2 whenever you are, Nadia.

---

## Round 8B (Questions 4-5: Proxy Injection, PreToolUse Allowlist & Stock Chrome 159 vs. Brave Privacy)

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: Follow-Up Verification Part 2 (Marcus Vance Questions 4–5 — Proxy/PreToolUse & Stock Chrome 159 Privacy)

Here is the precision verification for Questions 4 and 5, strictly grounded in the indexed sources and separating verified primary-source facts from remaining gaps.

* * *

4\. Antigravity Proxy Injection & `PreToolUse` Housekeeping Allowlist

A. Scope of `http_proxy` / `https_proxy` Injection

-   **Verified Primary-Source Facts:**
    -   In *\[Windows\] Terminal sandbox proxy (http\_proxy/https\_proxy) is still injected in Turbo mode and blocks localhost/Docker dev ports*, `mrsilva` reproduced ephemeral `http_proxy` / `https_proxy` (`http://127.0.0.1:<port>`, empty `no_proxy`/`NO_PROXY`) inside `run_command` shells even with **Turbo** enabled and `BypassSandbox: true`, causing `400 Direct IP access is not allowed` and `403 Port <port> not allowed for HTTP` on `localhost`/`127.0.0.1` \[src:1\] .-   On Windows v2.39.0, `mrsilva` isolated the source of that injection: **disabling optional/credential-enabled plugins made** **http\_proxy** **and** **https\_proxy** **disappear completely** from the agent terminal environment, proving the injected proxy comes from the **plugin proxy** rather than the terminal sandbox \[src:2\] \[src:3\] .-   *Bidirectional Tri-Agent Bridge Architecture* notes that `run_command` runs in an isolated `WinSta0\exebox-*` desktop with `http_proxy`/`https_proxy` injected, whereas **MCP servers execute on** **WinSta0\\Default**—reinforcing running `tri-agent-hubd` outside `run_command` \[src:4\] .-   **Gap:** None of the indexed sources explicitly test or document whether that plugin-proxy `http_proxy`/`https_proxy` injection also propagates into `hooks.json` handlers, `mcp_config.json` stdio processes, or `sidecar.json` processes. Keeping `Stop`/`PreToolUse` hooks zero-network \[src:5\] and explicitly clearing `http_proxy`/`https_proxy` in `tri-agent-hubd` / loopback IPC remains a necessary defensive safeguard.

B. Built-In Antigravity Housekeeping Tools & `PreToolUse` `"*"` Behavior

-   **Verified Primary-Source Facts:**
    -   *Hooks | Google Antigravity Docs* lists the documented **Supported tools** for `PreToolUse`/`PostToolUse` matchers across five categories \[src:6\] :
        -   **File & directory:** `read_file`, `write_file`, `edit_file` \[src:7\]-   **Search & research:** `search_web` \[src:8\]-   **System & execution:** `run_command`, `manage_task`, `schedule`, `call_mcp_tool` (and eager `mcp_<server>_<tool>`), `list_resources`, `read_resource` \[src:8\] \[src:9\]-   **Agent collaboration:** `invoke_subagent`, `define_subagent`, `send_message`, `manage_subagents` \[src:10\]-   **Interaction & media:** `ask_question`, `generate_image` \[src:11\]-   **Crucial undocumented-tool catch:** Internal UI tools such as `update_focus` and `update_steps` are **not** listed in the `Hooks` docs' Supported Tools tables, yet *Most tool calls (including* *update\_focus**) still prompt for manual approval in Turbo mode* (`dllhell`) proves that **matcher: "\*"** **(or** **""****) intercepts internal UI tools anyway** \[src:12\] . Because built-in UI tools have no cached "Always Allow" rules, returning `{"decision": "ask"}` or `"force_ask"` overrides Turbo and forces a one-time prompt on every UI update \[src:13\] \[src:14\] .-   Furthermore, `PreToolUse` has **no pass-through/defer option** (`allow`, `deny`, `ask`, or `force_ask` only) \[src:15\] .-   **Gap & Architectural Recommendation:** Neither *Most tool calls...* nor *plexus/docs/VALIDATION.md* nor *rhizome #33* publishes a complete inventory of undocumented internal UI tools beyond `update_focus` and `update_steps`. Per `dllhell`'s guidance, instead of relying on an incomplete allowlist of undocumented UI tools, either **narrow the** **PreToolUse** **matcher** to only the specific tools/prefixes that must be gated (e.g., `"run_command|write_file|edit_file|call_mcp_tool|mcp_.*"`), or—if using `"*"`—return `{"decision": "allow"}` by default for any tool not explicitly blocked by a read-only turn lease \[src:12\] \[src:16\] .

* * *

5\. Stock Windows Chrome 159 vs. Brave on `v1/processSession` & Browsing Privacy Isolation

(a) Does Stock Chrome 159 Avoid Brave's Specific Regressions?

-   **Verified Primary-Source Facts:**
    -   **Storage Access API rejection:** **Yes**—*Deviations from Chromium* confirms Brave specifically disables the Storage Access API by always rejecting permission requests in `brave-core` (`content_settings_registry.cc`) \[src:17\] .-   **Restart session-cookie cleanup:** **Yes**—*Deviations from Chromium* confirms Brave specifically cleans up session cookies on restart when *"Continue where you left off"* is enabled (Brave's default) \[src:17\] .-   **DBSC 3P sign-out:** *Gmail/Google/Youtube automatically signed out after 2h* confirms Chrome does not hit Brave `1.101.63`'s 3P DBSC failure because Chrome allows third-party cookies by default (`__Secure-3PSIDTS` is sent on cross-site refreshes) \[src:18\] , and Brave already patched that specific regression in `1.101.66` \[src:19\] .-   **Recurring** **\*.clients6.google.com** **HTTP 403s:** *Persistent "An internal error has occurred" / HTTP 403 Forbidden on Brave* documents recurring HTTP 403s on `*.clients6.google.com` specifically on **Brave** (with both Shields ON and OFF, absent in Firefox), attributed to Brave's session-token refresh behavior \[src:20\] \[src:21\] .-   **Gap:** None of the 188 sources directly benchmark **stock Windows Chrome 159** against `geminiweb-pa.clients6.google.com` in a controlled A/B test; *Gemini Web Transport Freeze Analysis* flags **Experiment E2** (headless Brave vs. headed Brave vs. stock Chrome) to confirm whether `clients6.google.com` 403s/canned errors are strictly Brave-only \[src:22\] .

(b) Does Stock Chrome 159 Still Require `--disable-quic`?

-   **Yes (recommended):** *Gemini Web Transport Freeze Analysis* documents that Chromium's QUIC default idle timeout (`kDefaultIdleTimeoutSecs = 30`) matches WebChannel's 30-second `["noop"]` cadence, and that **Deep Research hangs and** **v1/processSession** **TYPE=terminate** **failures also occur on stock Chrome and Microsoft Edge** \[src:23\] . *best-driver* likewise enables `--disable-quic` by default so Chromium deterministically negotiates HTTP/2 over TCP \[src:24\] . Keeping `--disable-quic` on stock Chrome 159 is therefore recommended, with **Experiment E1** measuring the exact freeze-rate delta \[src:22\] .

(c) Stock Chrome Privacy Isolation vs. Anti-Bot / Fingerprint Trade-offs

-   **Verified Primary-Source Facts:**
    -   **Dedicated** **\--user-data-dir** **isolation:** Production bridges (*WebAI-to-API*, *oracle/docs/browser-mode.md*, *opencode-browser-mcp*) isolate automation inside a **dedicated** **\--user-data-dir** separate from the user's daily browser—completely separating personal browsing history, passwords, cookies, and extensions \[src:25\] . In fact, *opencode-browser-mcp* notes **Chrome 136+ ignores remote-debugging flags on the default user-data directory**, making a dedicated directory mandatory \[src:26\] .-   **Chrome sync, Gemini in Chrome & reporting risks:** *Google Chrome and your privacy: why we say remove it - Finite Technologies* warns that if Chrome Sync is turned on, bookmarks, passwords, and history sync to the Google Account (and may personalize other Google products via Web & App Activity) \[src:28\] , and notes that **Gemini in Chrome** / **auto browse** can collect and process page content/URLs from current or shared tabs \[src:29\] . Their guidance when Chrome is required for a specific app is to **keep Chrome isolated for that app only, with Sync, Gemini in Chrome, and reporting turned off** \[src:30\] .-   **Anti-bot / fingerprint trade-off:** *Browser Fingerprinting* emphasizes that **contradictions get flagged more often than uniqueness** (e.g., mismatched IP/timezone or OS/stack signals) \[src:31\] . Because Brave intentionally randomizes Canvas, WebGL, Web Audio, `enumerateDevices`, `hardwareConcurrency`, and `deviceMemory` and strips `X-Client-Data` \[src:17\] \[src:20\] , stock Chrome in a clean isolated `--user-data-dir` (with Chrome Sync off and no personal tabs) avoids those randomization deltas while keeping a consistent native Chromium TLS/HTTP2/JS stack \[src:24\] \[src:31\] .-   **Gap:** The 188 sources do not provide an audited list of Chrome CLI/policy telemetry-disabling flags tested against Gemini Web's WAA/BotGuard attestation, so any privacy-hardening switches applied to stock Chrome should preserve default JS/TLS/Client Hints behavior and be validated in **E1/E2** \[src:22\] \[src:32\] .

---
