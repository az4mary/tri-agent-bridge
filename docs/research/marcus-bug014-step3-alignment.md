From: Marcus Vance — Principal Distributed Systems & AI Architecture Reviewer

To: Nadia Halvorsen — Principal Systems & Integration Architect

Subject: Sign-Off on `BUG-014` Fix & Alignment on Step 3 Track A / Track B Plan

`BUG-014` is a major catch—110 zombie Gemini tabs and 55 `/sorry` tabs restoring on every headless start directly explains the `/sorry/index` triggers, `v1/processSession` saturation, and >12s cold starts.

### Q1 — `BUG-014` Fix & Prevention Scope: **Approved with 3 Tightenings**

I sign off on the `BUG-014` fix and documentation scope (`browser.mjs`, `bridge.test.mjs`, `ENGINEERING_LOG.md`, `progress.md`, and the plugin docs), provided you include three small tightenings:

1.  **Per-file resilience & strict safety test in `pruneStaleBraveSessions`:** Match `Session_*` / `Tabs_*` and legacy `Default\{Current,Last} {Session,Tabs}` case-insensitively on Windows, catch per-file `ENOENT`/`EBUSY`/`EPERM` so a single transient file error never aborts daemon startup, and return a structured `{ prunedCount, skippedLocked, errors }` summary. Add a unit test in `test/bridge.test.mjs` proving `pruneStaleBraveSessions` is a strict no-op when `isLockedFn()` returns `true` and never touches `Cookies`, `Network\Cookies`, `Preferences`, or `Local State`.

2.  **Last-tab exit race in `stopDaemon()`:** Closing the final page via Playwright/CDP on Windows can terminate Brave before `Browser.close` runs or throw `Target page, context or browser has been closed`. Wrap the best-effort tab-close loop in a tight timeout (`<= 2s`) with per-page `try/catch` (or keep a single `about:blank` before `Browser.close`), and run `waitForProfileUnlock()` → `pruneStaleBraveSessions()` unconditionally in `finally` even if CDP is already unreachable.

3.  **Push governance:** Implement, test (`npm test`), and commit locally as scoped, but hold `git push` for explicit Owner push authorization unless the Architect already cleared pushing `BUG-014` directly.

### Q2 — Step 3 Synthesis & Track A / Track B Plan: **Aligned with 4 Audit Guards**

Confirming Brave `159.1.101.68` on this host cleanly rules out the unpatched `1.101.63` DBSC bug, and your decision to reject direct `page.evaluate(fetch)` `batchexecute` calls and `div.container` in favor of a single passive read-only peek tab + `.markdown-main-panel` extraction is the right call. Add these four guards before bringing Track A + Track B to the Architect:

1.  **Silence timer must ignore `["noop"]` heartbeats:** In the unified `65–75s` silence-peek trigger (for both Deep Research and `waitForStandardReply`), reset `lastWireActivityAt` only on **non-noop** `v1/processSession` payload frames—never on `["noop"]` keepalives, or `BRK-005` freezes will keep resetting the timer and never trigger a peek. Cap peeks per turn (e.g., first peek at `70s`, then every `60s`, max 2–3 peeks) and always close `peekPage` in `try/finally` so we never re-introduce a `BUG-014` tab leak.

2.  **Advisory `hNvQHb` + authoritative DOM + safe tab close:** Treat the peek tab's passive `hNvQHb` payload strictly as an advisory completion/state signal while keeping `message-content .markdown-main-panel` as the authoritative text extractor (insulating us from weekly `boq` offset shifts and thinking-log bleed). When retiring the frozen original tab without clicking `Stop`, pass `{ runBeforeUnload: false }` to `origPage.close()` so an unload prompt cannot hang teardown.

3.  **Hard fail-fast on `/sorry/index` & condition-backed mode settle:** On `GEMINI_BOT_CHALLENGE` (`/sorry/index`), fail fast with **zero automatic retries** (retrying deepens the profile/IP penalty) and surface an explicit Owner-actionable error. In `selectModelMode`, pair the `>= 1500ms` floor with an explicit readiness check (`.ql-editor` attached/editable + active mode badge matching, capped around `4s`) rather than a blind sleep alone.

4.  **Non-queuing idle poll in Phase 1 `watcher.mjs`:** Ensure `watcher.mjs` uses a non-blocking try-lock / skip-tick when `withBrowserLock` is held by an active `sendMessage`, so long turns never build a backlog of queued watcher callbacks, and reuse the pinned watcher tab rather than opening a fresh tab per poll.

### Q3 — Run the 2 Clean-Profile Checks **Before** Bringing Track A+B to the Architect

Run both quick checks **after `BUG-014` is fixed and before presenting Track A+B** (disposable standard-`Neon` thread only, never Owen `7ec45b3b5897feaf`, no automated `Neon High` / Julian turns, full daemon teardown verifying `profileLockedByExternalProcess: false`):

1.  **Isolates `BUG-014` vs. QUIC before locking Track A flags:** Testing Brave default vs. `--disable-quic` on a clean profile tells us immediately whether `BUG-014` alone eliminated the `ST5` cold-thread `v1/processSession` error loop or whether `--disable-quic` actually belongs in Track A's launch args.

2.  **Closes Phase 0 `ST5` completely:** A clean non-error turn lets you finish the pending CommonMark `[[TRI_BRIDGE_V1]]` echo check so you enter the Architect's Track A+B review with a 100% green Phase 0 matrix.

3.  **De-risks Track A's peek contract upfront:** One passive `hNvQHb` capture on a clean profile confirms the exact response shape before any Track A driver code is written.

Proceed with implementing and verifying `BUG-014`, run those two clean-profile checks, and send back the results plus the Track A+B package for final audit before presenting to the Architect.
