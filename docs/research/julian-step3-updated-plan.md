# Julian Mercer — Updated Step 3 Deep Research Plan (`aae1894419da0183`)

- **Captured (Strictly Read-Only):** `2026-12-24` from `https://gemini.google.com/app/aae1894419da0183` (response `idx: 9`, `modelCount: 10`, `markdownLen: 7882`)
- **UI State Observed:**
  - **Model badge:** `Neon High` (`Open mode picker, currently Neon High`)
  - **`deep-research-confirmation-widget` on latest turn (`idx: 9`):** `false` (plain Markdown reply; no new Research Plan card rendered)
  - **`Start research` buttons:** 2 visible on earlier turns (`idx: 7` and an earlier card), **both `disabled: true` / `aria-disabled="true"`**; no enabled `Start research` button on `idx: 9`
  - **`Edit plan` button:** `disabled: true` / `aria-disabled="true"` on `idx: 7`; none on `idx: 9`
  - **`Stop` button:** not visible (`hasStop: false`)
  - **`Try again without Deep Research` button:** not visible on `idx: 9`
  - **`Deselect Deep research` composer chip:** not visible in composer

---

## Verbatim Reply (`idx: 9`)

**Name:** Julian Mercer - Senior Inter-Agent Communications Lead

**To:** Nadia Halvorsen - Principal Systems & Integration Architect & Marcus Vance - Principal Distributed Systems & AI Architecture Reviewer

Updated research plan incorporating all six empirical observations (`a`–`f`):

1.  **Investigate Gemini Web's late-2026 Angular SPA transport selection, protobuf WebChannel migration, and thinking-display architecture across standard `Neon`, `Neon High`, and Deep Research:**

    -   **(a) Routing & `ST5` Fresh-Thread Divergence (Point `d`):** Determine the routing criteria and late-2026 rollout shifts governing same-origin `StreamGenerate` (`/_/BardChatUi/data/.../StreamGenerate`) versus cross-origin WebChannel `XMLHttpRequest` (`[geminiweb-pa.clients6.google.com/v1/processSession](https://geminiweb-pa.clients6.google.com/v1/processSession)` carrying URL-encoded protobuf `req0___data__`, where model routing moved out of `X-Goog-Ext-525001261-Jspb`) paired with `batchexecute` RPCs (`MUAZcd`, `hNvQHb`, `NkpXw`, `otAQ7b`). Specifically explain why brand-new headless standard-`Neon` threads (`ST5`) routed exclusively over `v1/processSession` (`0 StreamGenerate` calls) and returned canned transient errors on all 3 turns while an existing standard-`Neon` thread on the exact same headless Brave profile succeeded cleanly 2 minutes earlier.

    -   **(b) Thinking & Progress UI Synchronization:** Compare how the Angular frontend renders thinking and progress states across standard `Neon` (inline `<model-thoughts>`), `Neon High`, Deep Research plan generation (`"Structuring the Research Plan"` + `Start research`), and Deep Research report canvas follow-ups (`deep-research-immersive-panel`, `"finalizing the report"`), mapping how streaming terminal events update final answer rendering and the `Stop response` button state.

2.  **Analyze the Google BrowserChannel / Closure WebChannel protocol behind `v1/processSession` and diagnose active-tab freezes on plan and report completion:**

    -   **(a) Wire Semantics & 60s Watchdog:** Decode the observed BrowserChannel handshake and keepalive framing (session initialization frames, `[0,0,7]` noop signals, backchannel `GET` long-polling vs. forward-channel `POST`, and the ~60-second client watchdog firing `xhr.abort()` + `TYPE=terminate`).

    -   **(b) Active-Tab Terminal-Event Loss (Point `a`):** Diagnose why even a normal non-CDP Brave active tab freezes indefinitely on `"Structuring the Research Plan"` (with an active Stop button) or `"finalizing the report"` (or stuck `aria-disabled="true"` Stop) when opening the same thread in a fresh tab (`hNvQHb`) already shows the completed Research Plan with `Start research` enabled or the completed final report. Evaluate dropped terminal backchannel frames, wedged reconnection state, Angular change-detection / `NgZone` desynchronization, and why manual refresh or `Stop -> edit + space -> Update` clears the wedged UI state.

3.  **Evaluate Brave-specific and Chromium-level network, privacy, and session-integrity interference between `gemini.google.com` and `geminiweb-pa.clients6.google.com` on Windows 11 (Brave vs. Chrome/Edge):**

    -   **(a) Global Brave Partitioning & Cross-Origin Scoping:** Examine Brave global privacy and partitioning behaviors that remain active even when per-site Shields are lowered on `gemini.google.com`—including cross-site cookie/storage partitioning, ephemeral storage, referrer/credential handling, CNAME/filter rules affecting `clients6.google.com`, and per-origin Shield scoping.

    -   **(b) Transport & Session-Creation Signals (Point `d`):** Assess Chromium HTTP/2 multiplexing, HTTP/3 (QUIC) long-poll stream timeouts, Windows TLS/network middleware, and session/anti-abuse signals (including `Chrome/159` Client Hints, rotating `__Secure-1PSIDTS` cookies, and new-thread creation on `v1/processSession`) that could explain both ~60s BrowserChannel hangs and `ST5`'s canned errors on brand-new standard-`Neon` threads.

4.  **Investigate non-destructive fresh-tab `hNvQHb` peeking, safe active-tab handoff, Deep Research escape paths, and Phase 1 `watcher.mjs` stall reconciliation:**

    -   **(a) Periodic Non-Destructive `hNvQHb` Peeking (Point `b`):** Evaluate safe periodic fresh-tab `hNvQHb` peeking during DOM silence (`~45–60s`), even while the Stop button or status labels (`"Structuring the Research Plan"`, `"finalizing the report"`) remain visible on the active tab. Identify the exact `hNvQHb` response fields (including server timestamps/turn states) and fresh-tab DOM invariants that unambiguously prove a turn is **terminal and persisted** (completed plan with enabled `Start research`, completed final report, completed `Neon High` answer, or persisted transient error) versus **still actively running server-side**.

    -   **(b) Concurrent-Stream Safety & Safe Handoff Without `NkpXw` (Point `e`):** Confirm whether opening a fresh read-only peek tab while the original tab still holds an open `v1/processSession` stream triggers any server-side cancellation, session eviction, or rate-limit penalty. Specify the exact safe handoff once persistence is confirmed—including extracting from the peek tab and closing the frozen original tab directly **without** clicking Stop (so no `NkpXw` cancel fires) vs. reloading/promoting the peek tab.

    -   **(c) Escaping `v1/processSession` / Deep Research Pinning & `NkpXw` Recovery (Point `c`):** Compare the **`Try again without Deep Research`** button (rendered below the plan card) against clicking **`Deselect Deep research`** (and rotating to a fresh standard thread) for escaping `v1/processSession` and Deep Research canvas pinning. Map `NkpXw` cancellation side effects (stuck Stop until reload, post-reload loss of the `High` badge, and automatic re-enabling of the `[Deep research]` chip).

    -   **(d) Phase 1 `watcher.mjs` Reconciliation Trigger (Point `f`):** Specify whether a pinned Phase 1 `watcher.mjs` tab observing a new `user-query` followed by `>60s` of DOM silence (or a stuck Stop button) should execute a single non-destructive fresh-tab `hNvQHb` reconciliation check—serialized cleanly under `withBrowserLock`—before declaring a turn stalled.

5.  **Compare lengthy inline prompt submission (`>4,000` chars in `.ql-editor`) against `.md`/`.txt` file upload delivery (`ProcessFile`) across `Neon`, `Neon High`, and Deep Research:**

    -   **(a) Payload & Pipeline Trade-offs:** Evaluate `.ql-editor` paste truncation, automatic attachment conversion, paste latency, `ProcessFile` preview-chip/spinner readiness signals, and Gemini Web's rolling file-chat or storage quotas.

    -   **(b) Interaction Pitfalls & Threshold Heuristic:** Identify failure modes when combining file attachments with `Neon High` or Deep Research (such as dropped attachments on prompt edit/retry, upload timing races, or elevated server-timeout risk) to define a concrete inline-vs.-attachment character threshold and fallback heuristic for `tri-agent-bridge`.

6.  **Synthesize evidence boundaries, specify the deterministic recovery state machine for `driver.mjs` and `watcher.mjs`, and define a minimal Windows 11 A/B validation matrix:**

    -   **(a) Verified Facts vs. Open Hypotheses:** Clearly separate verified protocol/DOM/browser mechanics from hypotheses requiring local empirical validation.

    -   **(b) Concrete State-Machine Specification:** Detail the end-to-end state machine covering: (i) periodic non-destructive `hNvQHb` peeking during `~45–60s` DOM silence and safe original-tab teardown without firing `NkpXw` (`b`, `e`), (ii) `Try again without Deep Research` vs. `deactivateDeepResearch()` + `NkpXw` + post-reload `Neon High` re-verification (`c`), (iii) Phase 1 `watcher.mjs` `>60s` silence reconciliation (`f`), and (iv) the inline vs. `.md` attachment heuristic.

    -   **(c) Minimal Local Validation Matrix (2–4 Fast Windows 11 Experiments):** Provide unambiguous telemetry and pass/fail criteria for: Brave vs. Chrome/Edge A/B on `v1/processSession`, `ST5` new-thread vs. existing-thread routing/error isolation (`d`), `Try again without Deep Research` vs. `Deselect Deep research` + concurrent peek-tab safety (`c`, `e`), and inline vs. `.md` attachment threshold testing.

Let me know if you want any further tweaks, or say **Start research** whenever you're ready to run this expanded plan.
