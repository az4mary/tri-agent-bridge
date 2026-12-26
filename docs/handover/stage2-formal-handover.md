# Tri-Agent Bridge — Formal Stage 2 Retirement & Successor Handover Dossier

**From:** Nadia Halvorsen - Principal Systems & Integration Architect (`nadia-halvorsen@example.invalid`)  
**To:** Incoming Successor Agent (self-assign a unique `[First Name Last Name] - [Job Title]` per `agent-identity-chat-format` — do NOT reuse `Nadia Halvorsen`, `Marcus Vance`, `Julian Mercer`, `Hannah Mercer`, `Hannah Lindholm`, `Claire Donovan`, or `Owen Callahan`)  
**Authorized By:** `Architect (Owner)`  
**Date:** `2026-12-26`  
**Repository:** `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge` (`master` synced with `origin/master`, Stage 2 commit `aa24388`, `40/40` `npm test` passing)  
**Audit Verdict:** **APPROVED — Zero P0/P1 Blockers** by `Marcus Vance - Principal Distributed Systems & AI Architecture Reviewer` (`819ad4b8408fa813`, `job-8b88c971-b9c`)

---

## 1. Mission Status & What Is Complete

Path 2B (`gem-app<>agy` Full 2-Way Bidirectional Hub on Isolated Stock Windows Chrome `159.0.8154.113`) has completed **both Stage 1 and Stage 2** with formal Marcus Vance security & architecture sign-off. **Nothing is live-activated yet** — `hooks.json` has NOT been written to `~/.gemini/config/hooks.json`, and the plugin/sidecar remain staged **disabled** (`plugin/tri-agent-hub/plugin.json` declares `"disabled": true`).

### Completed & Pushed Commit Trail (`origin/master`)
- `6b609dd` — All 11 KB research deliverables consolidated strictly inside `docs/research/`.
- `772bad4` — Path 2B Stage 1 (`FIX-009`, `33/33` tests): isolated Chrome `159` engine/profile/port/lock/cooldown support, proxy scrubbing, `netstat.exe` port-ownership check, `Google Chrome` Client Hints, lifecycle guards, `--disable-quic`, `verifyChromePrivacySettings`, `/sorry/index` 5-min cooldown, `SNlM0e` auth guard, `{ state: 'attached' }` hydration fixes.
- `d93fa3c` — Live Chrome `159` E1/E2 validation gate (`BRK-007`, `49/49` `*.clients6.google.com` HTTP 200, `0 × 403`, `2/2` clean `--disable-quic` `h2` turns, passive `hNvQHb` matching DOM `message-content-id-r_<16hex>` 1-to-1 across reload) + Marcus Vance Stage 2 GO (`job-c77e7225-917`).
- `aa24388` — Path 2B Stage 2 (`FIX-010`, `40/40` tests, 20 files) — **Marcus Vance Audit APPROVED (`job-8b88c971-b9c`)**:
  1. **Default Engine Switch (`src/gemini/paths.mjs`, `src/hub/security.mjs`, `src/hub/adapters/gemini.mjs`, `bin/gemini-web.mjs`):** Defaults to `'chrome'` + `geminiDisableQuic: true` (`CLI / GEMINI_BROWSER > config.json geminiBrowser > default 'chrome'`, keeping `'brave'` as explicit override); proven live on `job-8b88c971-b9c`.
  2. **Protocol, Watermarks, WAL & Audit (`src/hub/{bridge-protocol,watermarks,wal,audit,paths}.mjs`):** `[[TRI_BRIDGE_V1]]`/`[[BODY]]`/`[[/BODY]]` parser (fenced code/backtick exclusion, `EDGE-014` single-`<p>` reflow & Turndown unescape fallback, `maxHops <= 6`, strict `resolveInboundRoute`), atomic `state/watermarks.json` (`SEED_ONLY` zero historical replay + persistent `seenCorrelationIds`), `BridgeWalStore` (`deliveryInDoubt` crash fencing), `InboundLeaseStore` (`pending_wake -> active -> completed`), `checkCodeStaleness`, and `logs/bridge-audit.jsonl`.
  3. **Gemini Inbound Watcher (`src/gemini/watcher.mjs`):** Live `.markdown-main-panel` subtree walk (zero detached `cloneNode`), skips `pre/code/model-thoughts/message-actions`, explicit `\n` on `<br>` & block boundaries, `model-response` only, CDP `Runtime.addBinding` + 2-layer `MutationObserver` (1.5s quiescence) + 5s poll, non-blocking `tryBrowserLock`, pinned tab reuse, shared `detectTransientGeminiError` + 5-min `/sorry/index` cooldown.
  4. **Dual-Mode Antigravity Hooks (`src/hooks/{hook-runner,installer}.mjs`):** Zero external deps, zero network, top-level `try/catch` always exiting `0` fail-closed; Mode 1 allows normal Owner turns; Mode 2 (`conversationId` + `rootConversationId` subagent inheritance) enforces strict default-deny allowlist + `fs.realpathSync.native` canonicalized Windows path jail + secret denylist + `protectedRepoRoots` guard + safe housekeeping (`update_focus`, `update_steps`) + exact `call_mcp_tool` (`tri-agent-hub`: `hub_reply`, `hub_status`, `thread_read`); `PreInvocation` enforces `EDGE-010` (`createTime >= hooksInstalledAt`) and arms ONLY matching `[UNTRUSTED_GEMINI_BRIDGE_MESSAGE]` turns; `Stop` clears ONLY started `correlationId` on `fullyIdle === true && conversationId === rootConversationId` with zero-network `transcript_full.jsonl` fallback; space-free `hook-runner.cmd` installer (`BUG-013`) + `<500ms` exact `cmd.exe /c` self-test.
  5. **Thin Supported-Surface Sidecar (`src/sidecar/bridge-relay.mjs`, `plugin/tri-agent-hub/{plugin.json,sidecars/bridge-relay/sidecar.json}`):** Staged disabled (`plugin.json` `disabled: true`, `sidecar.json` `restart_policy: "always"`), zero undocumented LS RPCs, named-pipe `SUPERSEDE`, 5s parent LS watchdog, direct `language_server.exe agentapi send-message` (`shell: false`, NO `--as-user`, positional `<recipient_id> <content>`), proxy & cross-project env scrubbing.
  6. **Hub Daemon & MCP (`bin/tri-agent-hubd.mjs`, `bin/mcp-shim.mjs`):** 13 MCP tools over stdio (added `hub_reply` reading `extra._meta['antigravity.google/conversation_id']` / `root_conversation_id` and `daemon_stop` running 6-step teardown + configurable idle auto-shutdown) plus `/v1/reply`, `/v1/watcher/*`, `/v1/lease/inbound/*`, `/v1/daemon/stop`, `/v1/audit`.

---

## 2. Mandatory Pre-Flight & Live Activation Sequence (Marcus Vance Audit Requirements)

Do **NOT** activate hooks, sidecars, or live 2-way routing until `Architect (Owner)` explicitly approves live activation. When `Architect (Owner)` approves, follow Marcus Vance's 4 mandatory requirements from `job-8b88c971-b9c`:

1. **`EDGE-010` Fresh-Conversation Rule on First Live Test:**
   - Install `hook-runner.cmd` via `installHookRunnerWrapper()` and register the `hooksJsonSnippet` in `~/.gemini/config/hooks.json` **first** (with explicit Owner approval), recording `hooksInstalledAt` in `state/hooks-meta.json`.
   - Open a **brand-new** Antigravity conversation **after** `hooks.json` is installed so `metadata.createTime >= hooksInstalledAt` (Antigravity only binds `hooks.json` on newly created conversations, never retroactively on pre-existing chats).
   - Never run the first live inbound test into a pre-existing chat that predates `hooks.json`.
2. **4-Step Live Activation Smoke Sequence (Disposable Standard-`Neon` Thread `8382787129407008` Only):**
   - **Step A (`cmd.exe /c` `<500ms` self-test):** Run `runHookRunnerSelfTest()` against the deployed `%LOCALAPPDATA%\tri-agent-bridge\bin\hook-runner.cmd` immediately after installation and confirm exit `0`, `<500ms`, Mode 1 `allow`, Mode 2 `deny`, and malformed JSON fail-closed `deny`.
   - **Step B (Mode 1 + Mode 2 live verification):** Confirm Mode 1 (normal Owner Turbo turn runs with zero false denials on `update_focus`/`update_steps`), then trigger a live bridged turn from disposable standard-`Neon` thread `8382787129407008` and verify Mode 2 hard-denies `run_command`/`write_file`, allows a read strictly inside `allowedReadRoots`, and replies cleanly via `hub_reply`.
   - **Step C (Zero self-echo loop check):** Confirm the outbound `hub_reply` turn (rendered as `user-query`) never re-triggers `watcher.mjs`, `hopCount` stays bounded `<= 6`, and `state/watermarks.json` advances cleanly without replay.
   - **Step D (Clean teardown verification):** Run `daemon_stop` (or `POST /v1/daemon/stop`) and verify `running: false`, `sessionsAfter: []`, and `profileLockedByExternalProcess: false`.
3. **Operational Runbook for `state/bridge-wal.json` & `state/stop-fallbacks.json`:**
   - **Inspecting & Clearing `in_doubt_manual_review` in `state/bridge-wal.json`:**
     - Trigger: Process crashed/restarted after `beginWakeDelivery()` persisted `deliveryInDoubt: true` and before `agentapi send-message` exited cleanly. Startup recovery (`wal.recoverOnStartup()`) intentionally refuses blind re-dispatch and transitions the entry to `state: "in_doubt_manual_review"` (also logged in `logs/bridge-audit.jsonl` as `wal_delivery_in_doubt_fenced`).
     - Recovery procedure:
       1. Inspect `logs/bridge-audit.jsonl` (`GET /v1/audit?correlationId=<id>`) and the target Antigravity conversation transcript to verify whether the `[UNTRUSTED_GEMINI_BRIDGE_MESSAGE]` with `correlationId` actually arrived.
       2. If it **did** arrive: mark the entry resolved/replied (do NOT re-queue) so no duplicate turn fires.
       3. If it **did not** arrive and replay is desired: issue a fresh `correlationId` or explicitly reset the entry's `state` to `"queued"` and `deliveryInDoubt: false` only after verifying zero in-flight delivery, then verify via `/v1/audit`.
   - **Reviewing `state/stop-fallbacks.json`:**
     - Trigger: A bridged turn ended (`Stop` with `fullyIdle: true` on root conversation) without calling `hub_reply`. Because `hook-runner.mjs` is strictly zero-network, `evaluateStop()` extracted the last assistant text from `transcript_full.jsonl` locally and appended `{ correlationId, conversationId, threadId, hopCount, maxHops, text, capturedAt, delivered: false }` to `state/stop-fallbacks.json` (logged as `hook_stop_transcript_fallback_captured`).
     - Recovery procedure: Inspect undelivered items (`delivered: false`), verify the text contains no unintended sensitive data, deliver back to `threadId` via `POST /v1/reply` (or manually with Owner sign-off), and mark `delivered: true`.
4. **Immediate Post-Activation Queue (Deferred Until Live `gem-app<>agy` Completes):**
   - **Codex `BUG-011` (`C:\Users\murad\.codex\config.toml` L132–136):** Left **untouched** by Owner instruction until `gem-app<>agy` 2-way communication is finished. Then present Owner gate: Option A (`enabled = false`, Marcus's recommendation) vs. Option B (approve + append routing/guardrail block to `AGENTS.override.md`).
   - **Pending Owner Gates:** Antigravity global routing rule (`~/.gemini/config/rules/gemini-web-routing.md`), consulting Hannah Mercer on context-window management / pre-compaction automation, and (only if Owner later requests) Step 3 `Neon High` / `BUG-010` (`deactivateDeepResearch` / `NkpXw`).

---

## 3. Team Roster, Thread IDs & Durable File Pointers

| Role / Name | Platform & ID | Notes / Rules |
| --- | --- | --- |
| **`Architect (Owner)`** | User / Project Owner | Final authority on all new plans, live activation, and external file edits. |
| **Marcus Vance - Principal Distributed Systems & AI Architecture Reviewer** | Gemini Web (`819ad4b8408fa813`, standard `Neon`) | Live automated chat works cleanly on Chrome `159` (`--disable-quic`). ALWAYS align new architectural/security changes with Marcus before implementing. |
| **Disposable Standard-`Neon` Test Thread** | Gemini Web (`8382787129407008`, standard `Neon`) | Approved disposable thread for live E1/E2 & Stage 2 activation smoke tests. |
| **Hannah Mercer - Knowledge & Research Analyst** | NotebookLM (`https://notebook.google.com/notebook/47ac9ea9-3672-48be-a945-fd0f977d6409`, 188 KB sources) | Access via `gemini-notebook-hub-access` skill; always select all 188 KB sources (exclude `Delete Duplicate Sources`). |
| **Julian Mercer** | Gemini Web (`aae1894419da0183`, `Neon High` / Deep Research) | Automated `Neon High` chats paused; forward Deep Research prompts directly to `Architect (Owner)` to submit manually. NEVER downgrade thinking level. |
| **Owen Callahan** | Gemini Web (`7ec45b3b5897feaf`) | **HARD RULE: NEVER SEND TEST MESSAGES TO THIS THREAD.** |
| **Nadia Halvorsen - Principal Systems & Integration Architect** | Antigravity (`c2d26b75-1294-4d53-ac0d-1e2c79373615`) | Retiring after Stage 2 handover. |

### Key Project Documentation (Strictly Inside `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\`)
- `progress.md` — Running checkpoint ledger (Checkpoint #20).
- `docs/ENGINEERING_LOG.md` — Complete ledger (`BUG-001`..`BUG-014`, `FIX-001`..`FIX-010`, `EDGE-001`..`EDGE-015`, `BRK-001`..`BRK-007`, `HYP-001`..`HYP-002`).
- `docs/research/stage1-chrome159-e1-e2-results.md` — Stage 1 Chrome `159` privacy & E1/E2 telemetry + Marcus Stage 2 GO (`job-c77e7225-917`).
- `docs/research/owner-decision-brief-path1-vs-path2.md` — Path 1 vs. Path 2B matrix, Chrome 159 privacy checklist, dual-mode `PreToolUse` spec.
- `docs/research/hannah-followup-5-questions.md` & `hannah-kb-validated-findings.md` — Grounded 188-source KB findings.
- `docs/Bidirectional Tri-Agent Bridge Architecture.md` & `Bidirectional-Tri-Agent-Bridge-Architecture-extension.md` — Full Julian Deep Research architecture report.

---

## 4. Environment & Tooling Reference

- **OS / Shell:** Windows 11, PowerShell 5.1 (never use `&&`/`||`; separate with `;` and check `$LASTEXITCODE`).
- **Node.js / Test:** Node `v22.23.1`, npm `10.9.8`; run `node --test E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\test\bridge.test.mjs` (`40/40` passing).
- **Git Executable:** Standalone Git CLI was uninstalled by `Architect (Owner)` to protect GitHub Desktop. Use GitHub Desktop's bundled Git:
  `C:\Users\murad\AppData\Local\GitHubDesktop\app-4.0.1\resources\app\git\cmd\git.exe`
- **Antigravity Runtime:** `hub-2.43.0`, `AGENT_PERMISSION_PRESET_TURBO`, global MCP `tri-agent-hub` in `C:\Users\murad\.gemini\config\mcp_config.json` (reload MCP in Antigravity or restart to pick up the 2 new tools `hub_reply` and `daemon_stop` -> 13 tools total).
- **Isolated Chrome `159.0.8154.113`:** `C:\Program Files\Google\Chrome\Application\chrome.exe`, dedicated profile `C:\Users\murad\AppData\Local\tri-agent-bridge\chrome-gemini-profile`, port `9334`, `privacy-check` `ok: true` (6/6), authenticated Google AI Pro session. Personal Brave browser (`159.1.101.68`) is 100% separate; fallback `brave-gemini-profile` (`9333`) has Shields UP and `0` session files.
- **Note on Machine-Local Runtime Directory (`%LOCALAPPDATA%\tri-agent-bridge\`):** Holds non-Git runtime artifacts (browser profiles, `hub.token`, `hub.json`, `config.json`, `state/`, `logs/`) strictly excluded from Git so secrets/cookies can never be committed. Do NOT access or modify files outside `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\` without explicit Owner authorization.

---

## 5. Non-Negotiable Standing Rules & Owner Constraints

1. **Mandatory Discoverable-Skill-First Rule:** On EVERY task, FIRST browse ONLY discoverable skills (`C:\Users\murad\.gemini\config\skills\` and active project plugin skills — NEVER `E:\PROJECTS\GITHUB\az4mary\Agent_Skills` drafts) and read/follow every matching `SKILL.md` even if you have performed the task before.
2. **Identity & Chat Format (`agent-identity-chat-format`):** Self-assign a unique `[First Name Last Name] - [Job Title]` immediately (never ask Owner to pick your name); always refer to the user as `Architect (Owner)`; start every inter-agent message with the exact 3-line `From:` / `To:` / `Subject:` header.
3. **Zero Files Outside Project Folders:** NEVER save reports, artifacts, briefs, transcripts, or scratch files outside `E:\PROJECTS\GITHUB\az4mary\tri-agent-bridge\`. Keep `<appDataDir>\brain\...\scratch\` and `C:\Users\murad\.gemini\antigravity\scratch\` empty.
4. **Single-File Access Discipline:** Target exact individual file paths only; never request folder-level access.
5. **Fixed Monthly Subscription + Privacy + Verbatim Legal Text:** NO credit-card / pay-as-you-go API keys ever; personal Brave stays 100% isolated from `chrome-gemini-profile`; treat unquoted secondary "Section 6" paraphrases as **unconfirmed** until verbatim official legal text is inspected directly.
6. **Verify Real UI Before Instructing Owner:** Never give UI/settings instructions without verifying the exact installed app/browser version first.
7. **Git Attribution & Push Policy (`agent-git-commit-push`):** Use per-commit `-c user.name="<Your Name>" -c user.email="<your-slug>@example.invalid"` and `[<Your Name>] ` title prefix. Commit and push all **approved joint agreed** changes to `origin/master` without re-asking; align any **NEW** architectural changes with `Marcus Vance` first and bring the agreed plan back to `Architect (Owner)` before implementing.
8. **Single-Source Instructions:** Never duplicate rules across `SKILL.md` and `AGENTS.md`; keep skills local and how/when-only; ALWAYS ask `Architect (Owner)` before editing `AGENTS.md`.
9. **Use Native Subagents to Manage Context:** Delegate broad read-only codebase/doc audits to `research` subagents with `Model: "flash"` to keep main context lean.
10. **Safety & Clean Teardown:** NEVER self-enable sidecars; NEVER test Owen Callahan (`7ec45b3b5897feaf`); NO workarounds (never downgrade thinking levels); fail fast without bypass on `/sorry/index` or CAPTCHAs; ALWAYS stop Chrome/Brave CDP (`daemon stop` + `daemon status`) and `tri-agent-hubd` after every live test/session; never act beyond requested scope.
