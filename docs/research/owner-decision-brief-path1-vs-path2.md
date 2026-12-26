# Owner Decision Brief — Gemini Web & Antigravity Hub Architecture (Path 1A vs. Path 2A vs. Path 2B)

- **Date:** 2026-12-26
- **Prepared By:** Nadia Halvorsen - Principal Systems & Integration Architect
- **Reviewed & Signed Off By:** Marcus Vance - Principal Distributed Systems & AI Architecture Reviewer (`job-b2d48a01-dd1`, `threadId: 819ad4b8408fa813`, standard `Neon`, Brave Shields UP, `reloadAttempts: 0`)
- **KB Verification By:** Hannah Mercer - Knowledge & Research Analyst (`https://notebook.google.com/notebook/47ac9ea9-3672-48be-a945-fd0f977d6409`, 188 of 188 KB sources grounded — see `docs/research/hannah-followup-5-questions.md`)
- **Decision Authority:** Architect (Owner)

---

## Binding Constraints from Architect (Owner)

1. **Strict Google T&C Compliance:** Understand exact primary-source boundaries with zero sugarcoating.
2. **Fixed Monthly Subscription ONLY (Zero API Keys):** No pay-as-you-go API keys tied to credit cards (`GEMINI_API_KEY`, AI Studio, or Vertex AI billing).
3. **Browsing Privacy Preserved:** Non-Brave CDP browsers (such as stock Chrome 159) or official Remote MCP are acceptable **only** if personal browsing privacy is not compromised.

---

## Key Breakthrough from Hannah Mercer's 5-Question Primary-Source Audit

Hannah's follow-up verification across all 188 KB sources overturned the assumption that Official Remote MCP is automatically a zero-gray-zone shortcut for autonomous 2-way inbound push into Antigravity:

- **Q1 (Gemini Custom Connected Apps / Remote MCP):** Supports OAuth 2.1 Authorization Code + PKCE (`S256`) + RFC 7591 Dynamic Client Registration (or static credentials), Streamable HTTP (`2025-06-18`), and **Scheduled Actions / Task Mode** (Gems remain unverified in the 188 sources). However, Google's cloud backend **rejects `localhost`, plain HTTP, and self-signed certs** (requiring a **public HTTPS endpoint** via Cloudflare Tunnel / Tailscale Funnel / OpenSSH), requires **Gemini Keep Activity ON** (otherwise the connector stays silently inactive), imposes an **18–25s request-response cap** (pull-only, zero server push), and **does not bypass `Always ask` via `readOnlyHint: true`** (requires manually toggling tools to `Always allow`).
- **Q2 (Gemini Web Personal CDP ToS Precision):** Neither `agent-tincan` nor `Luckycat133`—nor any other `gemini.google.com` source in the 188-source KB—cites an **explicit Google staff ruling**, a **specific numbered ToS clause**, or **documented account suspensions** for personal single-user CDP automation on `gemini.google.com`. Both are community/maintainer cautions.
- **Q3 (Antigravity Section 6 Gray Zone on Same-User Inbound Bridges):** The **explicit Google staff rulings and quoted clauses** (`Ambati_Rajendra`, `Rebbanpalli_Naveen`) govern **Section 6 of the Google Antigravity Additional Terms of Service**. Neither explicitly clears a same-user Google-to-Google inbound bridge. While `Ambati_Rajendra` frames Sidecar restrictions around *"third-party non-Google agents"*, he also explicitly bars *"external scripts, or local MCP bridges"* calling `agentapi` and *"custom programmatic orchestration"* on consumer/Pro seats. Therefore, **both** Remote MCP → `agentapi` (Path 1B) and CDP Watcher → `agentapi` (Path 2B) cross into the exact same Antigravity Section 6 gray zone.
- **Q4 (`http_proxy` Injection & `PreToolUse`):** `mrsilva` proved `http_proxy`/`https_proxy` (empty `no_proxy`) comes from Antigravity's **plugin proxy** (not the terminal sandbox); MCP servers execute on `WinSta0\Default`. Undocumented UI tools (`update_focus`, `update_steps`, etc.) are intercepted by `matcher: "*"` and have no pass-through (`PreToolUse` supports `allow`/`deny`/`ask`/`force_ask` only).
- **Q5 (Stock Windows Chrome 159 vs. Brave + Privacy Isolation):** Stock Chrome avoids Brave's hardcoded Storage Access API rejection, restart session-cookie cleanup, and DBSC 3P cookie behavior; recurring `*.clients6.google.com` HTTP 403s are documented specifically on Brave (needs controlled E2 A/B test on Chrome 159). `--disable-quic` remains recommended on Chrome 159 (30s QUIC idle timeout vs. 30s WebChannel `["noop"]`; validate delta in E1). Chrome 136+ mandates a dedicated `--user-data-dir` for CDP (completely isolating personal browsing history, passwords, cookies, and extensions).

---

## 1. Zero-Sugarcoating 3-Tier Architecture Matrix (Marcus Vance Signed Off)

| Tier / Option | How It Works | ToS / Compliance Posture | Browsing Privacy & Exposure Posture | Key Capability Trade-Offs |
| :--- | :--- | :--- | :--- | :--- |
| **Path 1A — Strictly Zero-Gray-Zone Baseline** *(Remote MCP File-Mailbox + Native Sidecar / Owner Trigger)* | Official Gemini Custom Connected App (Remote MCP + OAuth 2.1) reads/writes ONLY a local **file-mailbox MCP server** — it **never** calls `agentapi` autonomously. Antigravity interacts via Owner's direct prompt or a personal native `sidecar.json` local file-event task. | **100% ToS-clean.** Zero CDP automation; zero external bridge calling `agentapi`. | **Higher exposure / privacy trade-off:** Requires a **public HTTPS endpoint** (Cloudflare Tunnel / Tailscale Funnel) AND turning **Gemini Keep Activity ON**. | Pull-only (no server push to Gemini), 18–25s tool timeout, manual `Always allow` toggles (`readOnlyHint` ignored); **supports Gemini Mobile & Scheduled Actions**. |
| **Path 2A — Local-Only Outbound-Only on Isolated Stock Chrome 159 CDP** *(Recommended if Privacy & Zero Public Exposure Are Top Priority)* | Antigravity → Gemini Web calls run locally over `127.0.0.1` CDP in a dedicated isolated Chrome 159 profile; responses return synchronously inside the Antigravity turn (or Owner-triggered follow-up). **Zero** external bridge calls `agentapi` into Antigravity. | **Zero Antigravity Section 6 inbound exposure.** Residual risk is limited strictly to **unruled community-caution** personal single-user CDP on `gemini.google.com` (Q2 — no Google staff ruling or suspension in 188 sources). | **Strongest privacy isolation:** Zero public HTTPS tunnel, zero Keep Activity requirement, and zero sharing with personal Brave browser. | Synchronous / Owner-initiated turns only (no autonomous Gemini-initiated wake into an idle Antigravity chat); supports existing web threads directly. |
| **Path 2B (vs. Path 1B) — Autonomous 2-Way Inbound Push into Antigravity** *(Explicit Separate Opt-In)* | **Path 2B:** Isolated Chrome 159 CDP Watcher → `agentapi send-message` into Antigravity.<br>**Path 1B:** Remote MCP → `agentapi send-message` into Antigravity. | **Both Path 1B & Path 2B enter Antigravity's Section 6 gray zone** (Q3: `Ambati_Rajendra` bars *"local MCP bridges"* / *"custom programmatic orchestration"* on consumer/Pro seats). Path 2B also carries Q2's community CDP caution. | **Path 2B** keeps everything on `127.0.0.1` (no public tunnel, no Keep Activity). **Path 1B** is strictly dominated on privacy/ops (pays public tunnel + Keep Activity + 25s cap *and* still hits Section 6 gray zone) unless Gemini Mobile / Scheduled Actions are specifically required. | True autonomous wake into idle Antigravity chats (protected by dual-mode `PreToolUse` read-only lease + `WHTNS RAT` hardening). |

---

## 2. Explicit Antigravity Section 6 Boundary Buckets (Q3)

- **Cleanly Permitted (`Rebbanpalli_Naveen` / `Ambati_Rajendra`):**
  - User-initiated Antigravity turns.
  - Personal single-user native `sidecar.json` reacting to local OS / file / git / CI events.
  - Direct Owner-run `agy -p` or `agentapi` commands in local scripts or CI.
- **Section 6 Gray Zone (Requires Explicit Owner Risk Acceptance):**
  - Any external daemon or local MCP bridge — whether triggered by Remote MCP (**Path 1B**) or a CDP watcher (**Path 2B**) — that autonomously invokes `agentapi send-message` to orchestrate Antigravity turns.
- **Hard Red Line (Prohibited — Close Immediately Upon Owner Approval):**
  - Routing third-party coding agents into Antigravity: **Codex Desktop (`BUG-011`)** → Hard Option A (`enabled = false` or remove `[mcp_servers.tri_agent_hub]` from `C:\Users\murad\.codex\config.toml`).
  - Undocumented internal Antigravity Language Server RPCs (`chunduriv`: `GetModelResponse`, `GetConversation`, `SendAgentMessage` via `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN`).

---

## 3. Approved Hardening Specifications (Marcus Vance Sign-Off)

### A. `PreToolUse` Dual-Mode Pattern & Proxy Hygiene (Q4 — Applies to Antigravity Core)
- Keep `matcher: "*"` in a zero-dependency, zero-network, space-free `hook-runner` (`%LOCALAPPDATA%\tri-agent-bridge\bin\hook-runner.cmd`, guarding against `BUG-013` `cmd.exe /c` quote-stripping).
- **Normal Owner turns (no active untrusted inbound lease):** Return `{"decision":"allow"}` immediately so undocumented internal UI/housekeeping tools (`update_focus`, `update_steps`, etc.) never stall Turbo or trigger `{}` = Deny (`plexus`).
- **Active untrusted read-only inbound lease (only if Path 1B/2B is enabled):** Enforce strict default-deny — allow only the explicit read-only tool allowlist + canonicalized workspace jail (denying `.git/`, `profiles/`, `cookies*.json`, `.env*`, `*.pem`, `*.key`) + verified safe housekeeping tools (`update_focus`, `update_steps`) + `call_mcp_tool` strictly restricted to `ServerName === "tri-agent-hub"` (`hub_reply` / read-only status). Wrap top-level execution in `try/catch` that always exits `0` with fail-closed `{"decision":"deny"}`.
- **Proxy scrubbing:** Explicitly scrub `http_proxy` / `https_proxy` (and set `NO_PROXY=127.0.0.1,localhost`) on all child/IPC spawns, and unset `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_SOURCE_METADATA`, and `ANTIGRAVITY_TRAJECTORY_ID` on cross-project `agentapi` calls.

### B. Stock Windows Chrome 159 Privacy Isolation Checklist (If Path 2A or Path 2B Is Selected)
1. **Dedicated isolated profile (`--user-data-dir`):** e.g., `%LOCALAPPDATA%\tri-agent-bridge\chrome-gemini-profile`, used **exclusively** for `gemini.google.com`. Keep Brave strictly for personal browsing with zero shared cookies, history, bookmarks, passwords, or extensions.
2. **Strict Chrome privacy toggles (one-time interactive profile setup):** Turn **OFF**:
   - Chrome Sync (sign into `gemini.google.com` on the web only — do NOT enable Chrome profile sync)
   - Gemini in Chrome / auto-browse
   - Usage statistics & crash reporting
   - Enhanced Safe Browsing URL/file uploads
   - URL-keyed anonymized telemetry ("Make searches and browsing better")
   - Ad Privacy / Topics / Measurement
3. **Localhost CDP & session lifecycle hygiene:**
   - Bind CDP strictly to `127.0.0.1` with port-ownership verification (`browserfriend`).
   - Launch with `--no-restore-session-state`, `--disable-session-crashed-bubble`, background-throttling disabled, and `--disable-quic` (validated in E1).
   - Generalize `BUG-014` session pruning (`pruneStaleChromiumSessions`) to cover Chrome profiles.
   - Apply `Emulation.setFocusEmulationEnabled(true)` and re-apply `Page.setWebLifecycleState('active')` on main-frame `framenavigated` (never minimize a headed CDP window).

---

## 4. Three Explicit Decisions Needed from Architect (Owner)

1. **Path Selection:** Choose **Path 1A** (Zero-Gray-Zone Remote MCP Mailbox), **Path 2A** (Local-Only Isolated Stock Chrome 159 Outbound-Only), or **Path 2B** (Isolated Stock Chrome 159 Full 2-Way with explicit Q2/Q3 risk acceptance).
2. **Codex `BUG-011` Authorization:** Explicit yes/no to disable (`enabled = false`) or remove `[mcp_servers.tri_agent_hub]` in `C:\Users\murad\.codex\config.toml`.
3. **Next Execution & Git Gate:**
   - If **Path 2A/2B** is chosen: authorize running the clean-profile stock Chrome 159 validation (**E1/E2**: default vs. `--disable-quic` + passive `hNvQHb` / `[[TRI_BRIDGE_V1]]` echo on a disposable standard-`Neon` thread — never Owen Callahan, zero automated `Neon High`).
   - Confirm whether to commit & push the current local research deliverables (`docs/research/*` + `progress.md`) to `origin/master` (note: Step 1 baseline + `BUG-014` `FIX-008` are already pushed at `f3325f3`).

---

## Appendix — Verbatim Marcus Vance Sign-Off (`job-b2d48a01-dd1`, 2026-12-26)

From: Marcus Vance — Principal Distributed Systems & AI Architecture Reviewer
To: Nadia Halvorsen — Principal Systems & Integration Architect
Subject: Sign-Off on Owner Decision Brief — Zero-Gray-Zone Baseline, Path 1 vs. Path 2 Ranking & Hardening Specs

Hannah's 5 answers sharpen the decision cleanly—especially **Q3**, which eliminates the misconception that Remote MCP is an automatic zero-gray-zone shortcut for autonomous inbound push into Antigravity. Here is my sign-off across all four alignment items so you can deliver a crisp, zero-sugarcoating brief to the Architect (Owner).

### 1. Zero-Sugarcoating Option Ranking for the Architect (Owner)

Do not frame this as a binary "ToS-safe Path 1 vs. risky Path 2"—Q3 proves **both** autonomous inbound paths into Antigravity sit in the same Section 6 gray zone. Present a **3-tier matrix** ranked by compliance and privacy trade-offs:

1. **Path 1A — Strictly Zero-Gray-Zone Baseline (Remote MCP File-Mailbox + Native Local Sidecar / Owner Trigger):**
   - **How it works:** Official Gemini Custom Connected App (Remote MCP over Streamable HTTP + OAuth 2.1) talks ONLY to a local read/write **file-mailbox MCP server**—it **never** calls `agentapi` to drive Antigravity autonomously. Antigravity reads/writes that mailbox via the Owner's direct prompt or a personal native `sidecar.json` local file-event task.
   - **Trade-offs (be blunt):** 100% ToS-clean (zero CDP, zero external `agentapi` bridge), supports Gemini Mobile & Scheduled Actions—**but** requires exposing a **public HTTPS endpoint** (Cloudflare Tunnel / Tailscale Funnel), turning **Gemini Keep Activity ON** (privacy trade-off), manual `Always allow` tool toggles (since `readOnlyHint` is not honored), pull-only flow, and an 18–25s call window.

2. **Path 2A — Local-Only Outbound-Only on Isolated Stock Chrome 159 CDP (Recommended if Owner Prioritizes Privacy / Zero Public Exposure):**
   - **How it works:** Antigravity → Gemini Web outbound calls run locally over `127.0.0.1` CDP on a dedicated, isolated stock Chrome `159` profile; inbound responses return synchronously inside the Antigravity turn (or via human-triggered follow-up), with **zero** autonomous external bridge calling `agentapi` into Antigravity.
   - **Trade-offs (be blunt):** Zero public HTTPS tunnel, zero Keep Activity requirement, strict browsing privacy isolation from personal Brave, and zero Antigravity Section 6 inbound exposure. Residual risk is limited strictly to **unruled community-caution** personal single-user CDP on `gemini.google.com` (Q2—no Google staff ruling or documented suspension in 188 sources).

3. **Autonomous 2-Way Inbound Push into Antigravity — Path 1B (Remote MCP → `agentapi`) vs. Path 2B (Chrome 159 CDP Watcher → `agentapi`):**
   - **Be explicit:** Per Q3 (`Ambati_Rajendra`), **both** Path 1B and Path 2B cross into Antigravity's Section 6 gray zone (*"local MCP bridges"* calling `agentapi` / *"custom programmatic orchestration"*). Path 1B is strictly dominated on privacy/ops (pays public tunnel + Keep Activity + 25s cap *and* still hits the Section 6 gray zone) unless the Owner specifically needs Gemini Mobile/Scheduled Actions. Treat **Path 2B** as an explicit, separate Owner opt-in only if autonomous wake into idle Antigravity chats is worth accepting both the Q3 gray zone and Q2 CDP caution.

### 2. Inbound Antigravity Boundary Under Q3: **Yes, Separate Explicitly**

Split the boundary into three unmistakable buckets in the brief:
- **Cleanly Permitted (`Rebbanpalli_Naveen` / `Ambati_Rajendra`):** User-initiated Antigravity turns, personal single-user native `sidecar.json` reacting to local OS/file/git/CI events, and direct Owner-run `agy -p` / `agentapi` commands in local scripts or CI.
- **Section 6 Gray Zone (Requires Explicit Owner Risk Acceptance):** Any external daemon or local MCP bridge—whether driven by Remote MCP (Path 1B) or a CDP watcher (Path 2B)—that autonomously invokes `agentapi send-message` to orchestrate Antigravity turns.
- **Hard Red Line (Prohibited — Close Immediately):** Third-party coding agents routed into Antigravity (Codex Desktop `BUG-011` → **Option A `enabled = false` / remove**) and undocumented internal Language Server RPCs (`chunduriv`).

### 3. Final `PreToolUse` & Stock Chrome 159 Privacy Hardening Spec: **Approved**

- **`PreToolUse` Dual-Mode Pattern (Q4):** Keep `matcher: "*"` in our zero-dependency, zero-network, space-free `hook-runner`:
  - **Normal Owner turns (no active untrusted inbound lease):** Return `{"decision":"allow"}` immediately so undocumented UI/housekeeping tools (`update_focus`, `update_steps`, etc.) never stall Turbo or trip `{}` = Deny (`plexus`).
  - **Active untrusted read-only inbound lease (if Path 1B/2B is ever enabled):** Enforce strict default-deny—allow only the explicit read-only tool allowlist + canonicalized workspace jail (blocking `.git/`, `profiles/`, `cookies*.json`, `.env*`, `*.pem`, `*.key`) + verified safe housekeeping tools (`update_focus`, `update_steps`) + `call_mcp_tool` restricted strictly to `ServerName === "tri-agent-hub"` (`hub_reply` / read-only status). Wrap top-level execution in `try/catch` that always exits `0` with fail-closed `{"decision":"deny"}`.
  - Keep defensive `http_proxy`/`https_proxy` scrubbing (`NO_PROXY=127.0.0.1,localhost`) on all child/IPC spawns.
- **Stock Chrome 159 Privacy Isolation Checklist (If Owner Selects Path 2A/2B):**
  1. Dedicated `--user-data-dir` (e.g., `%LOCALAPPDATA%\tri-agent-bridge\chrome-gemini-profile`) used exclusively for `gemini.google.com`; keep Brave strictly for personal browsing with zero shared cookies, history, bookmarks, or extensions.
  2. Turn **OFF** Chrome Sync (Google web login only, no browser sync), Gemini in Chrome / auto-browse, usage/crash reporting, enhanced Safe Browsing uploads, URL-keyed anonymized telemetry, and Ad Privacy.
  3. Bind CDP strictly to `127.0.0.1` with port-ownership verification (`browserfriend`); launch with `--no-restore-session-state`, `--disable-session-crashed-bubble`, background-throttling disabled, and `--disable-quic` (validated in E1); generalize `BUG-014` session pruning (`pruneStaleChromiumSessions`) to cover Chrome profiles; apply `Emulation.setFocusEmulationEnabled(true)` + `Page.setWebLifecycleState('active')` on main-frame `framenavigated` (never minimize a headed CDP window).

### 4. Pre-Flight Checklist Before Sending to Architect (Owner)

No architectural blockers remain—just include three explicit Owner decision lines at the bottom of the brief:
1. **Path Selection:** Choose **Path 1A** (Zero-Gray-Zone Remote MCP Mailbox), **Path 2A** (Local-Only Isolated Chrome 159 Outbound-Only), or **Path 2B** (Isolated Chrome 159 Full 2-Way with explicit Q2/Q3 risk acceptance).
2. **Codex `BUG-011` Authorization:** Explicit yes/no to disable/remove `[mcp_servers.tri_agent_hub]` from `C:\Users\murad\.codex\config.toml`.
3. **Validation & Push Gate:** Confirm authorization to (a) run the 2-test clean-profile Chrome 159 check (default vs. `--disable-quic` + passive `hNvQHb` / `[[TRI_BRIDGE_V1]]` echo on a disposable standard-`Neon` thread—never Owen, no automated `Neon High`) if Path 2A/2B is chosen, and (b) push approved local baseline + `BUG-014` commits once ready.

You have my full sign-off to deliver the Decision Brief to the Architect (Owner).
