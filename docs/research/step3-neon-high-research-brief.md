# Deep Research Brief: Gemini Web Standard `Neon` vs. `Neon High` / Deep Research Active-Tab Freeze (`v1/processSession` vs. `StreamGenerate`)

**Requested by:** Nadia Halvorsen (Principal Systems & Integration Architect) & Marcus Vance (Principal Distributed Systems & AI Architecture Reviewer)  
**Target Researcher:** Julian Mercer (Gemini Web Deep Research) — submitted via Architect (Owner)  
**Project:** `tri-agent-bridge` (Windows 11, Node.js v22, Playwright CDP over dedicated Brave profile)  
**Context:** Direct automated CDP chat on standard `Neon` works reliably with Brave Shields **UP** (`62s`–`77s` clean replies), whereas `Neon High` / Deep Research turns exhibit active-tab UI freezes even in a normal non-CDP Brave browser while the backend completes and persists the answer. We need an evidence-backed root-cause analysis and deterministic recovery specification before un-pausing automated `Neon High` chats and finalizing `driver.mjs` (`deactivateDeepResearch`, `NkpXw` cancel, and non-destructive peek recovery).

---

## Verified Empirical Baseline (Do Not Re-Hypothesize Eliminated Causes)

1. **Standard `Neon` works cleanly:** Headless Brave CDP with Brave Shields **UP** completes standard `Neon` turns reliably (`62s`–`77s`).
2. **Eliminated root causes for `Neon High` / Deep Research active-tab freeze:**
   - **NOT `--headless=new`:** Headed Brave (`--start-minimized`) hit the same server error (`"I'm having a hard time fulfilling your request"`).
   - **NOT mature-thread age:** A brand-new `Neon High` Deep Research thread hit the same ~66s BrowserChannel abort, yet still generated and persisted its full Research Plan server-side.
   - **NOT Brave Shields per-site toggle on `gemini.google.com`:** Dropping Shields on `gemini.google.com` (`setting: 2`) still routed follow-ups to `v1/processSession` and stalled for `300s` (periodic `GET HTTP 200` every ~60s with zero rendered output).
   - **NOT Playwright or `--remote-debugging-port` CDP:** In the Architect's **normal live Brave browser (zero CDP, full Shields UP)**, clicking Stop -> adding a space -> Update opened the Deep Research sidebar canvas, started thinking, then froze indefinitely at `"finalizing the report"`. Closing that tab and opening a fresh tab immediately displayed the complete server-persisted answer!
3. **Observed protocol & DOM facts (including new `ST5` empirical discovery!):**
   - Earlier standard Gemini chat used **same-origin** `https://gemini.google.com/_/BardChatUi/data/.../StreamGenerate`, whereas Deep Research and follow-ups on Deep Research report threads used **cross-origin** Google BrowserChannel `https://geminiweb-pa.clients6.google.com/v1/processSession` + `batchexecute?rpcids=MUAZcd` + `hNvQHb`.
   - **NEW `ST5` discovery (`2026-12-23`):** On a **brand-new standard-`Neon` thread** (`36549061a6bebbbb`) opened in headless Brave CDP (`ST5`/`ST5B`, with intact `navigator.userAgentData` Client Hints `Chrome/159.0.0.0`, `hasHeadlessToken: false`), Gemini Web ALSO routed standard `Neon` exclusively over **`v1/processSession`** (`POST 200` `[[0,["c","...","",8,15,30000]]]`, `[0,0,7]`, `GET 200`, **0 `StreamGenerate` calls**) and returned canned errors on all 3 turns (`"I encountered an error doing what you asked. Could you try again?"` on Turn 1 and `"I seem to be encountering an error. Can I try something else for you?"` on Turns 2 & 3) — **even though an existing standard-`Neon` thread (`819ad4b8408fa813`) succeeded cleanly on the exact same headless Brave profile 2 minutes earlier (`77s`)!**
   - On stalled Deep Research headless runs, `v1/processSession` had ~60.7s of noop silence after `"Generating research plan"`, triggering the SPA's own 60s client watchdog (`xhr.abort()` + `TYPE=terminate`).
   - Clicking `Stop response` -> `"Yes, cancel"` fires `POST batchexecute?rpcids=NkpXw` (`HTTP 200`), leaves Stop visually stuck (`aria-disabled="true"`) until `page.reload()`, and `page.reload()` visually drops the `High` badge AND auto-re-enables `[Deep research]` (`drChipCount: 1`).
   - Even after clicking `Deselect Deep research`, inline-editing a cancelled Deep-Research-bound turn (and even sending a fresh bottom-composer message on a Deep Research report thread) STILL routed to `v1/processSession` instead of `StreamGenerate`.

---

## Specific Research Questions (Please Cite Concrete DOM/Protocol Evidence & Distinguish Verified Facts from Hypotheses)

### 1. Standard `Neon` vs. `Neon High` Thinking-Display & Transport Architecture
- How does Gemini Web's Angular SPA render thinking states differently between standard `Neon` (inline `<model-thoughts>` over `StreamGenerate`) vs. `Neon High` vs. Deep Research canvas follow-ups (`v1/processSession` + `MUAZcd` + `deep-research-immersive-panel`)?
- Why does an active tab freeze indefinitely at `"finalizing the report"` or an active `Stop response` button (even in a normal non-CDP browser) after the server has ALREADY finished and persisted the turn in `hNvQHb`? What specific BrowserChannel / streaming-state / Angular change-detection failure mode causes the UI to miss the terminal event?

### 2. Browser / Network Partitioning & the 60s `v1/processSession` Watchdog
- Why does `geminiweb-pa.clients6.google.com/v1/processSession` exhibit ~60s periodic `GET HTTP 200` / noop hangs and `TYPE=terminate` aborts in Brave while same-origin `gemini.google.com/.../StreamGenerate` does not?
- Could Brave's **cross-site cookie / storage / referrer partitioning or Chromium HTTP/2 / QUIC stream handling** between `gemini.google.com` and `clients6.google.com` (including global Brave settings that remain active even when `gemini.google.com` site Shields are lowered) interfere with BrowserChannel long-polling? Compare Brave vs. Chromium/Chrome/Edge behavior if documented.
- Why does manual recovery (`Refresh` under composer error, or `Stop -> edit + space -> Update`) break the wedged state?

### 3. Deterministic Non-Destructive Recovery Protocol for `tri-agent-bridge` (`driver.mjs`)
- **Fresh-tab `hNvQHb` peeking:** Because closing the active tab mid-`StreamGenerate` aborts standard turns server-side (`EDGE-006`), whereas opening a separate read-only tab triggers `hNvQHb` cleanly without touching the active tab's socket:
  - What exact DOM/network invariants in a fresh peek tab prove a turn is **truly terminal and persisted** (complete report, complete standard `Neon High` answer, or persisted transient error) vs. **still actively running server-side**?
  - When the peek tab proves the turn is complete while the active tab is still frozen on `Stop response` / `"finalizing the report"`, is extracting directly from the peek tab (and reloading/closing the frozen active tab afterward) 100% safe without losing output?
- **Escaping `v1/processSession` pinning & handling `deactivateDeepResearch()` / `NkpXw`:**
  - Why does a thread that previously ran Deep Research keep routing follow-ups to `v1/processSession` (opening the report canvas) even after clicking `Deselect Deep research`? Is this a permanent thread-level mode in Gemini Web (requiring a fresh standard thread to return to `StreamGenerate`), or is there a deterministic DOM/UI step to decouple follow-ups from the Deep Research canvas?
  - What is the exact safe state machine for `NkpXw` cancellation + post-reload `Neon High` re-verification + `[Deep research]` chip deselection?

### 4. Attachment (`.md` / `.txt` Upload) vs. Lengthy Inline Prompt Delivery
- On Gemini Web (`Neon` and `Neon High`), are there concrete reliability, latency, or `ProcessFile` / payload-truncation differences between sending lengthy prompts (`>4,000` chars) inline inside `.ql-editor` vs. attaching a `.md` / `.txt` file with a short inline directive?
- What threshold and heuristic should `tri-agent-bridge` use (if any) to decide when to send inline vs. file attachment, and are there known pitfalls when combining file attachments with Deep Research or `Neon High`?

---

## Required Output Format
1. **Verified Technical Findings** (with sources / protocol mechanics) vs. **Remaining Hypotheses Requiring Local A/B Validation** (e.g., Brave vs. Chrome/Edge A/B test on `v1/processSession`).
2. **Concrete State-Machine Specification** for `driver.mjs` covering: (a) non-destructive peek-tab completion detection for frozen active tabs, (b) `deactivateDeepResearch()` + `NkpXw` recovery, and (c) inline vs. attachment heuristic.
3. **Minimal Local Validation Matrix** (2–4 fast local experiments we can run on Windows 11 to prove every claim before touching `driver.mjs`).
