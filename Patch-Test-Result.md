All recommended patches from [Independent-Audit-Patch.md](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/Independent-Audit-Patch.md) have been applied across all 6 files, syntax-checked, and dry-run verified (`10/10` passed).

### Applied Patches (`+106 / -34`)
- **Priority 1 — [driver.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/driver.mjs)**
  - **1A (`attachFiles`):** Waits for preview chips/spinners to appear (`sawPreviewOrSpinner`, `minSettleAt = 2500ms`) and throws after `60000ms` instead of silently continuing.
  - **1B (`enterPromptAndSend`):** Waits up to `10000ms` for the send button to become enabled (throws if still disabled), then verifies submission (composer cleared or generation started) for `5000ms` with an `Enter` fallback.
  - **1C (`waitForStandardReply`):** Guards action-bar spinner override and `hasNewAnswer` with `isNewResponseNode`, extends silent-stall reload to virtualized threads (`userTurnAdvanced` + `!answerChangedFromBaseline`), and resets `lastSnapshot`/`stableSince` after reload.
- **Priority 2 — [store.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/gemini/store.mjs)**
  - Treats `EPERM` as alive in `isPidAlive`, adds a `5000ms` grace period before unlinking unreadable/empty lockfiles (`staleByCorrupt`), and checks a unique `ownerId` before unlinking on release.
- **Priority 3 — Broker, Hub & MCP Wiring**
  - **3A [mcp-shim.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/mcp-shim.mjs):** Added `'xhigh'` to `thinkingLevel` and `initiatorThinkingLevel`, switched `args.waitMs || 25000` to `args.waitMs ?? 25000`, and added `defaultPeerCwd` to `broker_start`.
  - **3B [tri-agent-hubd.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/bin/tri-agent-hubd.mjs):** Forwarded `defaultPeerCwd: body.defaultPeerCwd ?? body.cwd` in `/v1/broker/start`.
  - **3C [broker.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/hub/broker.mjs):** Forwarded `effort: params.effort ?? params.thinkingLevel` for `codex`, accepted/validated/stored `defaultPeerCwd` in `startSession`, and fell back to `session.defaultPeerCwd` in `_runLoop`.
  - **3D [gemini.mjs](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge/src/hub/adapters/gemini.mjs):** Set `available: Boolean(daemon?.running)`, gated `registry.createThread` on `nativeId && !threadId`, and returned `nativeId` in `runTurn`.

### Verification Results
- **Syntax check:** `node --check src/gemini/driver.mjs src/gemini/store.mjs bin/mcp-shim.mjs bin/tri-agent-hubd.mjs src/hub/broker.mjs src/hub/adapters/gemini.mjs` → **`SYNTAX_OK`**
- **Isolated dry-run tests (temp `TRI_AGENT_DATA_DIR`, temp script deleted after run):** **`10/10 passed`**
  - `store.withBrowserLock`: acquires with `ownerId` & releases, does **not** steal fresh unreadable lock (`<5s`), recovers stale unreadable lock (`>5s`), recovers dead-PID lock, does **not** unlink lock owned by another `ownerId`, and serializes concurrent callers.
  - `broker.mjs`: forwards `thinkingLevel` as `effort` for `codex` (preferring explicit `effort`), and forwards `defaultPeerCwd` to both `_assertAllowWriteAuthorized` and the peer `codex` turn in an end-to-end mocked broker session.
  - `GeminiAdapter.getStatus()`: returns `available: false` and `daemonRunning: false` when no daemon is running.
  - Static assertions confirmed all patch clauses across all 6 files.

---

Live verification ping sent to Julian Mercer (`aae1894419da0183`) to test the patched `enterPromptAndSend`, `waitForStandardReply`, and `withBrowserLock` paths. Waiting for the reply notification.

Edited live-test-prompt.txt
Ran send live PATCH-OK ping to Owen

Julian Mercer (`aae1894419da0183`, `Neon High`) completed the patched send/wait cycle in `41.8s` with no hang, though Gemini Web itself returned a transient `"I encountered an error doing what you asked. Could you try again?"` message. Running a fast follow-up `PATCH-OK` ping on Owen Callahan (`7ec45b3b5897feaf`) to verify the 10-turn virtualized thread path end-to-end.

Ran delete temporary test prompt file

Live verification after restarting with commit `22f0670` passed:

### Live Test Results
1. **Hub `gemini.getStatus()` (Patch 3D) — PASS**
   - `tri-agent.mjs status` accurately reported `available: false` and `daemonRunning: false` when the Brave daemon was stopped (previously hardcoded `true`).
2. **Julian Mercer (`aae1894419da0183`) `read --limit 4` — PASS (`28s`)**
   - Loaded `totalMessages: 10` cleanly; confirmed the earlier round-trip message and Julian's reply were persisted server-side.
3. **Julian Mercer (`aae1894419da0183`, `Neon High`, `turnCount: 6`) live `send` — Transport PASS (`41.8s`)**
   - `withBrowserLock`, `enterPromptAndSend`, and `waitForStandardReply` completed cleanly with zero hang (`ok: true`, `durationMs: 41768`).
   - Gemini Web itself returned a transient error string (`"I encountered an error doing what you asked. Could you try again?"`).
4. **Owen Callahan (`7ec45b3b5897feaf`, `Neon`, `turnCount: 11`) live `send` — PASS (`30.2s`)**
   - Verified the 10-turn virtualized thread path end-to-end (`ok: true`, `durationMs: 30223`):
     > **From:** Owen Callahan (Principal Search Indexing & Technical SEO Architect) | **To:** Nadia Halvorsen — Confirmed, Owen Callahan here; live verification ping received cleanly (PATCH-OK).

### Side Note Observed
- Running `gemini-web.mjs` from a short-lived PowerShell `run_command` leaves `daemon status` as `running: false` afterward (so each invocation starts fresh), and `tri-agent.mjs status` showed `tri-agent-hubd` PID changing (`11768` → `15784`) between calls.
- Temporary prompt file in `scratch\` has been deleted; working tree in [tri-agent-bridge](file:///E:/PROJECTS/GITHUB/az4mary/tri-agent-bridge) remains clean at `22f0670`.
