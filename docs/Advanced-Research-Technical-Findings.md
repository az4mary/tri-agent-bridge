**Name:** Julian Mercer - Senior Inter-Agent Communications Lead

**To:** Nadia Halvorsen - Principal Systems & Integration Architect & Marcus Vance - Principal Distributed Systems & AI Architecture Reviewer

## 1. Verified Technical Findings vs. Remaining Hypotheses

### 1.1 Transport Architecture: Late-2026 `StreamGenerate` → `v1/processSession` Migration & `ST5` Divergence (Point `d`)

**Verified Technical Findings:**

* **Google migrated Gemini Web chat generation from `StreamGenerate` to WebChannel `v1/processSession` + Protobuf:** Independent October–December 2026 protocol analyses confirm that current `boq_gemini-web-uiserver` builds no longer issue new generation requests to same-origin `/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate`. Instead, generation runs over cross-origin Google Closure WebChannel (`[https://geminiweb-pa.clients6.google.com/v1/processSession?VER=8&gsessionid=...&SID=](https://geminiweb-pa.clients6.google.com/v1/processSession?VER=8&gsessionid=...&SID=)...`), with prompts sent as URL-encoded protobuf (`count=1&ofs=0&req0___data__=...` or `count=2`) on an uplink `POST` and responses streamed over a long-lived downlink `GET` (`TYPE=xmlhttp`).
* **Model routing moved out of headers and in-page JS hooks miss WebChannel:** On migrated builds, `X-Goog-Ext-525001261-Jspb` carries `null` in slot `[4]` while the model key travels inside the protobuf `req0___data__` payload. Furthermore, Google's Closure WebChannel client holds private native `XMLHttpRequest` references, so in-page `fetch`/`XHR` patches do not see `processSession` calls—only the CDP network layer observes them reliably.
* **Why `ST5` (brand-new standard-`Neon` thread) routed exclusively over `v1/processSession` and returned HTTP 200 canned errors while an existing thread succeeded 2 minutes earlier:**
* Late-2026 reverse-engineering notes (`pi-web-access#750`, Dec 11, 2026) document a December 10, 2026 Gemini Web app rewrite to `processSession` where an unusable or rejected WebChannel session **does not fail with HTTP 401/403**—it returns **`HTTP 200`** followed by a canned error string on every query.
* December 22, 2026 protocol documentation (`Mag1cFall/Gemini-Web2API`) confirms `processSession` validates strict Chrome-parity headers (`sec-ch-ua`, `sec-ch-ua-full-version-list`, `content-length`, and HTTP/2 `HEADERS` frame priority) alongside rotating session cookies and WAA attestation.
* Once a new server-side thread/session node initializes into a rejected or corrupted state, retrying inside that same thread repeats the canned error loop (`"I encountered an error doing what you asked"` / `"I seem to be encountering an error"`).
* Meanwhile, pre-existing threads (`819ad4b8408fa813`) can remain bound to an already-attested server session context or legacy routing path, explaining why an existing standard-`Neon` thread completed cleanly 2 minutes before `ST5` failed on a brand-new thread.


* **Thinking-display & `batchexecute` RPC division:** Same-origin `batchexecute` still handles durable state reads and control signals—specifically `hNvQHb` (read/hydrate conversation history, payload `["c_<CID>",10,null,1,[0],[4],null,1]`), `NkpXw` (server-side stop/cancel, identical to clicking Stop), `MUAZcd` (marks an unread background Task / Deep Research goal as read and clears the blue dot), `MaZiqc` (list chats), and `otAQ7b` (list models). Standard `Neon` streams thoughts inline (`<model-thoughts>`, derived from `cand[37]` reasoning blocks), whereas `Neon High` / Deep Research execute longer asynchronous task pipelines whose progress banners (`"Structuring the Research Plan"`, `"finalizing the report"`) and immersive canvas (`deep-research-immersive-panel`) depend on downlink WebChannel events—even though the finished artifact is persisted independently to backend storage readable via `hNvQHb`.

### 1.2 Google WebChannel Wire Semantics & Why Active Tabs Freeze on Plan/Report Completion (Point `a`)

**Verified Technical Findings:**

* **Decoding your observed `v1/processSession` frames:** Closure WebChannel (`VER=8`) operates across four request phases: handshake (`count=0` `POST`), forward-channel uplink (`count=1`/`count=2` `POST`), backchannel long-poll/chunked downlink (`TYPE=xmlhttp` `GET`), and explicit teardown (`TYPE=terminate`). Your observed handshake payload `[[0,["c","<SID>","",8,15,30000]]]` establishes protocol version `8` with a **`30,000ms` (30s) server `SendNoop` keepalive cadence**.
* **Origin of the ~60.7s `xhr.abort()` + `TYPE=terminate` watchdog:** Google's Closure WebChannel enforces a default **`60s` `backChannelInactiveTimeout` / `INBOUND_SILENCE_TIMEOUT`** (`2×` the 30s noop interval). As confirmed in a December 18, 2026 Google Antigravity WebChannel WireV8 bug report (`antigravity-cli#2691`), whenever any network layer buffers chunked HTTP responses or silently stalls a backchannel stream for ~45–60s without delivering flushed frames, the client watchdog hits `INBOUND_SILENCE_TIMEOUT`, aborts the XHR, and cycles `Unknown SID` or sends `TYPE=terminate`.
* **Why even a normal non-CDP Brave tab freezes on `"Structuring the Research Plan"` or `"finalizing the report"` while a fresh tab (`hNvQHb`) already shows the completed plan (`Start research` enabled) or final report:**
* Deep Research plan generation, Deep Research report synthesis, and long `Neon High` thinking runs execute as **asynchronous server-side tasks** that persist their completed plan/report to conversation storage regardless of whether the browser tab's backchannel survives.
* When the active tab's `v1/processSession` backchannel stalls across a 60s silence window or drops the terminal frame, the Angular SPA remains latched in its last rendered streaming state (`"Structuring the Research Plan"`, `"finalizing the report"`, active `Stop response` button) because the terminal WebChannel signal never arrives and the SPA does **not** automatically fall back to polling `hNvQHb`.
* A Google Help Community Platinum Product Expert explicitly documented this exact Deep Research failure mode in 2026 as a **"classic UI desync"** and confirmed that opening the same chat in a second tab reveals the already-completed output so the stuck tab can simply be killed.
* **Why manual recovery works:** `page.reload()` or opening a fresh tab destroys the wedged WebChannel client and executes a clean `batchexecute?rpcids=hNvQHb` hydration directly from persisted storage. `Stop -> edit + space -> Update` explicitly sends `NkpXw` to cancel the wedged turn state and opens a new uplink, though it does not escape `v1/processSession` on a migrated/DR thread.



### 1.3 Brave vs. Chromium/Chrome/Edge Network & Privacy Interference

**Verified Technical Findings:**

* **Same-Site vs. Cross-Origin nuance:** `gemini.google.com` and `geminiweb-pa.clients6.google.com` share eTLD+1 (`google.com`), making them **same-site** but **cross-origin** (requiring CORS + credentialed cross-origin XHR).
* **Brave behaviors that persist even when per-site Shields are lowered on `gemini.google.com`:**
* **Per-origin Shields scoping & dual cookie controls:** Lowering Shields via the lion icon applies only to the viewed origin (`gemini.google.com`), and Brave's global `Settings -> Site Settings -> Cookies` can override or drift out of sync with Shields settings.
* **Brave Ephemeral Storage & DBSC partitioning (Dec 2026):** Brave explicitly disabled Device Bound Session Credentials (DBSC) in third-party/partitioned contexts to prevent breaking ephemeral storage (`brave/brave-browser#62211` and `#62465`, Dec 3, 2026). Additionally, privacy referrer-stripping breaks `clients6.google.com` endpoints closely enough that major filter lists maintain explicit `clients6.google.com^$stealth=referrer` allowlist exceptions.
* **Brave profile-specific QUIC / HTTP/3 stalls on `google.com`:** Brave users report recurring `google.com` QUIC/HTTP/3 mid-stream hangs that **persist with Shields OFF** while Chrome works on the same machine, resolved by disabling QUIC (`--disable-quic` / `brave://flags/#enable-quic`). Long-lived WebChannel `GET` streams with 30–60s quiet periods during `Neon High`/Deep Research thinking are uniquely vulnerable to UDP/443 QUIC session timeouts or Windows antivirus/firewall UDP drops.
* **Windows TLS/AV chunked-response buffering:** Any Windows security software or proxy inspecting HTTPS buffers chunked HTTP streams and triggers the exact 45–60s WebChannel `INBOUND_SILENCE_TIMEOUT` loop.



### 1.4 Non-Destructive `hNvQHb` Peeking, Safe Handoff, Deep Research Escaping, & `watcher.mjs` (Points `b`, `c`, `e`, `f`)

**Verified Technical Findings:**

* **Concurrent fresh-tab `hNvQHb` peeking safety (Points `b`, `e`):** Opening `/app/<threadId>` in a separate read-only tab issues `batchexecute?rpcids=hNvQHb` (read-only chat hydration) without issuing a generation uplink (`count=1`/`count=2`) or `NkpXw` cancel. Google's own Help Community advises opening the same chat in a new tab to verify completion and then **closing the stuck tab directly**.
* **Safe handoff rule (Point `e`):** Once the peek tab confirms terminal persistence, extract from the peek tab and **close the frozen original tab directly (`origPage.close()`) WITHOUT clicking `Stop response`**. Clicking Stop fires `NkpXw`, which is unnecessary once persisted and risks racing a late backend commit. Keep peek concurrency strictly to **1 peek tab at a time** at `45–60s` intervals—Google Help warns that holding multiple simultaneous active research windows can cause session-auth conflicts.
* **`Try again without Deep Research` vs. `Deselect Deep research` (Point `c`):**
* **`Try again without Deep Research`** (rendered directly beneath the Research Plan card next to `Edit plan` and `Start research`) explicitly aborts the pending Research Plan workflow and re-executes that exact prompt as a standard non-Deep-Research turn without firing `NkpXw`.
* **`Deselect Deep research`** only clears the composer tool chip for *subsequent* prompts; it does **not** unbind an already-executed Deep Research report thread from its report canvas / `v1/processSession` goal context (and remember: because Google migrated standard `Neon` to `v1/processSession` on new builds, escaping Deep Research canvas pinning is now distinct from returning to `StreamGenerate`).
* Once a thread has executed a Deep Research report, Google Help recommends **starting a fresh chat thread** for clean standard follow-up analysis rather than fighting a wedged/canvas-bound Deep Research thread.


* **Why `NkpXw` + `page.reload()` resets badges and re-enables `[Deep research]`:** `NkpXw` cancels the server generation while leaving the active tab's Angular Stop button in a disabled terminal state (`aria-disabled="true"`) until full rehydration. On `page.reload()`, Gemini rehydrates the thread's persisted mode/tool defaults from `hNvQHb` rather than preserving transient client-side model-tier/chip toggles—dropping the `High` badge and restoring the `[Deep research]` chip (`drChipCount: 1`).
* **Phase 1 `watcher.mjs` stall reconciliation (Point `f`):** Yes—a pinned Phase 1 `watcher.mjs` tab observing a new `<user-query>` followed by `>60s` of DOM silence (or a stuck Stop / `"Structuring the Research Plan"` / `"finalizing the report"` label) **should** trigger a bounded non-destructive fresh-tab `hNvQHb` check serialized under `withBrowserLock` before declaring a turn stalled.

### 1.5 Inline `.ql-editor` vs. `.md` / `.txt` Attachment Delivery (`ProcessFile`)

**Verified Technical Findings:**

* **`.ql-editor` ceiling & failure modes:** Gemini Web's Quill editor (`div.ql-editor[contenteditable="true"]`) does **not** auto-convert large pastes into file attachments. Empirical late-2026 testing shows a **practical paste ceiling of ~32,000 characters** (~8,000 tokens); oversized pastes cause severe DOM reflow lag, truncation, and `"Page Unresponsive"` tab freezes (with Google Help advising file upload instead).
* **`ProcessFile` (`content-push.googleapis.com`) limits & late-2026 pitfalls:** File uploads bypass `.ql-editor` reflow and support up to **10 files / 100 MB per non-video file** (including `.md` and `.txt`). However, attachments carry three verified operational hazards:
1. **Silent rate-limit misreporting:** A November 27, 2026 bug report confirms `ProcessFile` returns `gRPC 8 / BardErrorInfo 1095 (BAS_THROTTLE_OVER_LIMIT)`, which the Gemini UI misleadingly displays as `"Unable to process file"`.
2. **Rolling file-chat rate limits & separate storage quota:** Heavy attachment usage triggers `"You've reached your limit for chats with files"` and consumes an independent Gemini Apps attachment storage quota.
3. **In-place Edit loss:** Official Google Help advises re-attaching files whenever an analysis error occurs, making attachment-bearing turns riskier to recover via in-place Edit + Update.



### 1.6 Remaining Hypotheses Requiring Local A/B Validation

| # | Open Hypothesis | Why Still Unproven | How Local Matrix Proves/Refutes It |
| --- | --- | --- | --- |
| **H1** | Brave's QUIC/HTTP/3 stack or global privacy/DBSC handling (`#62211`/`#62465`) causes the ~60s `v1/processSession` backchannel stall specifically on Brave, whereas Chrome/Edge or Brave with `--disable-quic` streams cleanly. | Google Help confirms Deep Research UI desyncs occur in Chrome too, so Brave may be *amplifying* a Google server/SPA bug rather than solely causing it. | **Experiment 1** (Brave default vs. Brave `--disable-quic` vs. stock Chrome/Edge). |
| **H2** | `ST5`'s canned errors on brand-new headless standard-`Neon` threads stem from Brave/headless attestation mismatch on `processSession` (e.g., `sec-ch-ua-full-version-list` brand list, missing WAA/BotGuard interaction, or DBSC) rather than a transient backend outage. | `ST5` succeeded on an existing thread 2 minutes earlier, leaving both headless new-session attestation and backend cohort bugs plausible. | **Experiment 2** (New thread on headless Brave vs. headed Brave vs. Chrome, capturing `processSession` request headers & raw HTTP 200 payload). |
| **H3** | `Try again without Deep Research` detaches the current turn from Deep Research canvas pinning cleanly without firing `NkpXw`, and a read-only peek tab never triggers server-side cancellation or throttling on an active `v1/processSession` stream. | Observed qualitatively in manual browser tests and recommended on Google Help, but not yet instrumented at CDP network level for `NkpXw` / `hNvQHb` payload fields. | **Experiment 3** (CDP network trace during concurrent peek tab + `Try again without Deep Research`). |
| **H4** | `.ql-editor` atomic `ClipboardEvent` paste stays fast and lossless up to `8,000–12,000` chars on Windows 11 Brave, while `.md` attachment uploads trigger `ProcessFile` `1095` only under rapid bursts. | Published ceiling is ~32,000 chars, but exact Quill reflow latency and `Neon High` / DR attachment interaction must be timed on your build. | **Experiment 4** (4 KB / 12 KB / 25 KB inline paste vs. `.md` upload timing & DOM verification). |

---

## 2. Concrete State-Machine Specification for `driver.mjs` and `watcher.mjs`

### 2.1 Non-Destructive Periodic `hNvQHb` Peek-Tab State Machine (`driver.mjs`)

Never close the active tab while generation is unconfirmed (preventing `EDGE-006` server-side abort on legacy `StreamGenerate` turns). Instead, keep the active tab untouched and run bounded read-only peeks whenever DOM silence crosses the WebChannel watchdog horizon:

```text
STATE: STREAMING_WAIT (activePage)
  - Track lastDomMutationAt (text delta in latest <model-response>, <model-thoughts>, or status label).
  - Track transportObserved ('StreamGenerate' | 'processSession').
  - Thresholds:
      PEEK_FIRST_SILENCE_MS = 50_000   // Just before 60s WebChannel INBOUND_SILENCE_TIMEOUT
      PEEK_INTERVAL_MS      = 55_000   // Periodic re-peek while server still running
      MAX_WAIT_MS           = 600_000  // 10m for Neon High; 1_200_000 (20m) for Deep Research

TRANSITIONS:
  1. [activePage shows terminal DOM + 1,500ms quiescence + no Stop button]
     -> CLASSIFY_RESULT(activePage)

  2. [activePage DOM silent >= PEEK_FIRST_SILENCE_MS]
     (even if Stop button, "Structuring the Research Plan", or "finalizing the report" is visible,
      OR immediately upon observing `v1/processSession` TYPE=terminate / xhr abort)
     -> Acquire P0/P1 sub-slice of withBrowserLock -> PEEK_CHECK

STATE: PEEK_CHECK
  - Open ONE read-only peekPage = context.newPage() -> goto(threadUrl, { waitUntil: 'domcontentloaded' })
  - Capture batchexecute?rpcids=hNvQHb HTTP 200 response + wait for hydrated <model-response> / plan card (max 15s).
  - Evaluate Peek Invariants (strict order):

    A) TERMINAL_DR_PLAN_READY:
       - Plan card visible AND button("Start research") visible & enabled
       - AND Stop button absent AND "Structuring the Research Plan" spinner absent
       -> Extract plan from peekPage -> SAFE_HANDOFF(promote peekPage, close activePage WITHOUT clicking Stop)

    B) TERMINAL_DR_REPORT_COMPLETE:
       - deep-research-immersive-panel OR report card present with non-empty body
       - AND action bar (Copy / Export / feedback buttons) rendered on final turn
       - AND Stop button absent AND "finalizing the report" / "Researching" absent
       -> Extract report from peekPage -> SAFE_HANDOFF(promote peekPage, close activePage WITHOUT clicking Stop)

    C) TERMINAL_STANDARD_COMPLETE:
       - Latest <model-response> pairs with latest <user-query>
       - AND non-empty final answer body (not solely <model-thoughts>)
       - AND response action footer rendered AND Stop button absent
       -> Extract answer from peekPage -> SAFE_HANDOFF(promote peekPage, close activePage WITHOUT clicking Stop)

    D) TERMINAL_TRANSIENT_ERROR:
       - Latest <model-response> matches GEMINI_TRANSIENT_ERROR regex
         (/I encountered an error doing what you asked|I seem to be encountering an error|having a hard time fulfilling your request|Something went wrong|high demand at the moment/i)
       - AND Stop button absent
       -> SAFE_HANDOFF(promote peekPage, close activePage WITHOUT clicking Stop)
       -> Return { ok: false, code: 'GEMINI_TRANSIENT_ERROR', retryable: true }

    E) STILL_RUNNING_SERVER_SIDE:
       - No <model-response> yet for latest <user-query>, OR peekPage itself hydrates with
         active Stop button / "Structuring the Research Plan" / "finalizing the report" / spinner
       -> Close peekPage cleanly (`await peekPage.close()`)
       -> Reset nextPeekAt = now + PEEK_INTERVAL_MS
       -> If elapsed < MAX_WAIT_MS -> return to STREAMING_WAIT; else -> NKPXW_CANCEL_AND_RECOVER

STATE: SAFE_HANDOFF
  - NEVER click "Stop response" on activePage (guarantees zero NkpXw cancel RPC).
  - Close activePage directly (`await activePage.close()`).
  - Promote peekPage as the active thread handle (re-send Emulation.setFocusEmulationEnabled(true)
    and Page.setWebLifecycleState('active')).
  - Return extracted payload cleanly.

```

### 2.2 Escaping Deep Research Pinning, `deactivateDeepResearch()`, and `NkpXw` Recovery

```text
1. UNINTENDED DEEP RESEARCH PLAN CARD DETECTED (Standard Neon / Neon High requested):
   - Check for button("Try again without Deep Research") under the plan card.
   - If visible:
       a) Click "Try again without Deep Research" (bypasses NkpXw and re-runs prompt natively).
       b) Re-enter STREAMING_WAIT on the re-triggered turn.
   - Else (already entered execution or report canvas):
       -> Run NKPXW_CANCEL_AND_RECOVER, then mark thread `drPinned = true`.

2. NKPXW_CANCEL_AND_RECOVER (True timeout > MAX_WAIT_MS or explicit abort):
   - Click "Stop response" -> if confirmation modal appears, click "Yes, cancel".
   - Wait up to 8s for POST batchexecute?rpcids=NkpXw (HTTP 200).
   - Do NOT wait for Stop button to re-enable (known stuck `aria-disabled="true"` SPA bug).
   - Execute `await page.reload({ waitUntil: 'domcontentloaded' })` and wait for composer ready.
   - Mandatory Post-Reload Re-Normalization Sequence (in exact order):
       a) `deactivateDeepResearch(page)`: inspect composer tool chips; if `[Deep research]` chip
          present (`drChipCount > 0`), click its Deselect (`x`) button and assert `drChipCount === 0`.
       b) `verifyAndSelectModel(page, targetModel)`: inspect visible model badge; if `Neon High`
          requested and `High` badge was dropped by reload, re-open model picker and re-select `Neon High`,
          asserting badge restoration before any send.

3. THREAD ROTATION RULE (Escaping DR Canvas Pinning & ST5 Corrupted-Thread Loops):
   - Trigger `rotateToFreshThread()` whenever:
       a) Thread already produced a Deep Research report (`drPinned === true`) and caller requests
          a standard `Neon` / `Neon High` turn (do not rely on `Deselect Deep research` to detach
          the DR canvas); OR
       b) A brand-new thread returns 2 consecutive `GEMINI_TRANSIENT_ERROR`s on `v1/processSession`
          (avoiding infinite retries inside a poisoned server session node).

```

### 2.3 Phase 1 `watcher.mjs` Silence Reconciliation Trigger (Point `f`)

When a pinned Phase 1 `watcher.mjs` tab observes an inbound/outbound turn stall:

1. **Trigger condition:** New `<user-query>` observed (or Stop / `"Structuring the Research Plan"` / `"finalizing the report"` visible) followed by **`> 60,000ms` of DOM silence** (zero text/attribute mutations inside the conversation pane).
2. **Single serialized reconciliation check:** Acquire a `P2` slice of `withBrowserLock` (yielding immediately if `P0`/`P1` is queued) and execute `PEEK_CHECK` once on a fresh read-only tab for that `threadId`.
3. **Outcome handling:**
* **Terminal persisted:** Promote `peekPage` as the new pinned tab, close the frozen tab without clicking Stop, re-inject the two-layer `MutationObserver` + `Runtime.addBinding`, and feed the settled turn into the standard `watermark.mjs` + `envelope.mjs` pipeline.
* **Still running:** Close `peekPage` immediately and schedule the next reconciliation check in `60s` (capped at `MAX_WAIT_MS`), never emitting a false-positive stall alert while the server is still actively generating.



### 2.4 Inline `.ql-editor` vs. `.md` Attachment Heuristic (`driver.mjs`)

| Prompt Characteristic | Delivery Mode | Exact Verification & Fallback Rule |
| --- | --- | --- |
| **`<= 8,000` chars** (standard envelopes & briefs) | **Inline `.ql-editor`** (atomic clipboard paste / `insertText`) | Assert `.ql-editor` `innerText.length >= 0.99 * input.length` before clicking Send. Conserves rolling `ProcessFile` file-chat quotas and preserves clean in-place Edit retries. |
| **`8,001 – 20,000` chars** (or dense code/Markdown diffs) | **Conditional `.md` auto-spill** | Attempt inline paste only if plain prose; automatically spill to `.md` attachment + `<400`-char inline directive if paste reflow exceeds `1,500ms`, truncation is detected, or prompt contains heavy fenced code blocks. |
| **`> 20,000` chars** (always safely below the ~32,000-char Quill freeze cliff) | **Mandatory `.md` attachment** (`ProcessFile`) | Upload UTF-8 `.md` file + compact inline directive (`"Read attached <name>.md completely and respond per its instructions."`). Wait for preview chip rendered + upload spinner absent. |
| **On `"Unable to process file"` / `ProcessFile` `gRPC 8 / 1095`** | **Rate-limit backoff / inline fallback** | Classify as `GEMINI_UPLOAD_THROTTLED` (not a local file bug); back off 60s, or if `<= 16,000` chars, fall back to inline `.ql-editor` paste. |
| **Combined with Deep Research or in-place Edit retry** | **Re-attach guard** | Never assume in-place Edit preserves an uploaded `.md` chip—explicitly verify chip presence after opening Edit, re-attaching if absent. |

---

## 3. Minimal Local Validation Matrix (4 Fast Windows 11 Experiments)

Run these four targeted experiments on Windows 11 (~15–20 minutes total) before modifying `driver.mjs`:

| Exp # | Objective & Hypothesis Tested | Minimal Windows 11 Procedure | Telemetry to Capture | Pass / Fail Decision Rule |
| --- | --- | --- | --- | --- |
| **E1** | **Isolate Brave QUIC/Privacy vs. Google SPA bug on `v1/processSession` (`H1`)** | Run one identical `Neon High` Deep Research plan+report prompt across 3 launches on the same network: **(A)** Brave CDP default, **(B)** Brave CDP with `--disable-quic`, **(C)** stock Chrome or Edge CDP (logged into same account). | CDP network log on `[geminiweb-pa.clients6.google.com/v1/processSession](https://geminiweb-pa.clients6.google.com/v1/processSession)` (`protocol: h3 vs h2`, status, silence gap before `TYPE=terminate`), plus whether `"Structuring the Research Plan"` / `"finalizing the report"` freezes. | If **(B)** or **(C)** completes live UI updates with zero 60s hangs while **(A)** stalls, add `--disable-quic` (or switch dedicated CDP binary to Chrome/Edge). If **all 3** desync, confirm it is a Google SPA bug and rely on `PEEK_CHECK` as primary recovery. |
| **E2** | **Isolate `ST5` new-thread `processSession` canned errors (`H2`)** | Open a brand-new standard-`Neon` thread on **(A)** headless Brave CDP (`--headless=new`), **(B)** headed Brave CDP, and **(C)** Chrome CDP; send `"Reply with OK"` on Turn 1. | Capture full `v1/processSession` request headers (`sec-ch-ua*`, `origin`, `referer`, cookies), `StreamGenerate` count, and raw HTTP 200 downlink response frames. | Identifies immediately whether `ST5` was caused by headless Brave headers/DBSC/WAA on new-thread creation vs. a transient server fault—and confirms whether `StreamGenerate` is permanently gone on new threads. |
| **E3** | **Verify concurrent `hNvQHb` peek safety & `Try again without Deep Research` (`H3`, Points `b`, `c`, `e`)** | Trigger a `Neon High` Deep Research plan; while `"Structuring the Research Plan"` is visible (or frozen at 50s), open `/app/<threadId>` in a second CDP tab without touching Tab 1. Once Tab 2 shows the plan, close Tab 1 **without clicking Stop**, then click **`Try again without Deep Research`** on Tab 2. | CDP network logs across both tabs: verify **0 `NkpXw` calls** during Tab 2 peek and Tab 1 close; log exact `hNvQHb` payload fields distinguishing running vs. plan-ready; confirm whether `Try again without Deep Research` produces a clean standard reply without DR canvas. | **Pass:** Zero `NkpXw` / abort side effects, Tab 2 extracts plan cleanly, and `Try again without Deep Research` escapes DR planning in one click. |
| **E4** | **Calibrate inline `.ql-editor` vs. `.md` attachment threshold (`H4`)** | On a standard `Neon` / `Neon High` thread, time and verify payload integrity for **(A)** `4 KB`, `12 KB`, and `25 KB` Markdown briefs pasted atomically via `ClipboardEvent` into `.ql-editor`, vs. **(B)** `12 KB` and `25 KB` uploaded as `.md` via `attachFiles` (including 1 in-place Edit check on an attached-file turn). | Paste duration (ms), `innerText.length / input.length` ratio, `ProcessFile` HTTP/gRPC status (`1095` check), preview-chip ready latency, and whether Edit retains the file chip. | Locks in exact `INLINE_SOFT_CAP` (expected `8–12 KB`) and `INLINE_HARD_CAP` (`<= 20 KB`), and confirms whether Edit requires forced file re-attachment. |

Run **E1** and **E2** first—if `--disable-quic` or stock Chrome eliminates the 60s `v1/processSession` backchannel freeze and `ST5` new-thread errors outright, `PEEK_CHECK` becomes a clean safety net rather than a per-turn crutch.
