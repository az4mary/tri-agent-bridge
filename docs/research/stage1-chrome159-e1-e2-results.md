# Path 2B Stage 1 — Isolated Stock Windows Chrome 159.0.8154.113 & E1/E2 Validation Results

- **Date:** 2026-12-26
- **Author:** Nadia Halvorsen - Principal Systems & Integration Architect
- **Reviewer Gate:** Marcus Vance - Principal Distributed Systems & AI Architecture Reviewer (`job-2be07971-7d0`)
- **Stage 1 Commit:** `772bad4` (`origin/master`, `33/33` unit tests passing, `0` failures)
- **Browser Tested:** Stock Windows Google Chrome `159.0.8154.113` (`C:\Program Files\Google\Chrome\Application\chrome.exe`)
- **Dedicated Isolated Profile:** `C:\Users\murad\AppData\Local\tri-agent-bridge\chrome-gemini-profile` (personal Brave untouched)
- **Disposable Test Thread:** `https://gemini.google.com/app/8382787129407008` (brand-new standard-`Neon` thread; zero automated `Neon High`; Owen Callahan untouched)

---

## 1. Stage 1 Implementation & Unit Test Matrix (`33/33` PASS)

| Suite / Module | Verified Behavior | Status |
|---|---|---|
| `src/shared/detached-spawn.mjs` | `buildCleanLocalEnv` & `scrubLoopbackProxyEnv` strip `http_proxy`, `HTTP_PROXY`, `https_proxy`, `HTTPS_PROXY`, `all_proxy`, `ALL_PROXY` and enforce `NO_PROXY`/`no_proxy` loopback (`127.0.0.1,localhost,::1`) | PASS |
| `src/gemini/paths.mjs` | Engine-scoped isolation (`chrome` vs `brave`): profiles (`chrome-gemini-profile` vs `brave-gemini-profile`), default CDP ports (`9334` vs `9333`), daemon state (`chrome-cdp.json` vs `brave-cdp.json`), locks (`chrome-browser.lock` vs `gemini-browser.lock`), and cooldown files (`chrome-cooldown.json` vs `brave-cooldown.json`) | PASS |
| `src/gemini/store.mjs` | Non-blocking `tryBrowserLock` + `isBrowserLockHeld`, engine-isolated locks, automatic dead-PID stale lock recovery | PASS |
| `src/gemini/browser.mjs` | `netstat.exe -ano -p tcp` exact `LISTENING` token match (`127.0.0.1:<port>` / `[::1]:<port>`, no `:9334` vs `:93340` substring false match), fail-closed `port_owned_by_foreign_process`; `pruneStaleChromiumSessions` (+ `pruneStaleBraveSessions` alias); engine-aware `Google Chrome` / `Brave` Client Hints; `applyPageLifecycleGuards` (`Emulation.setFocusEmulationEnabled(true)` + `Page.setWebLifecycleState('active')` on attach and main-frame `framenavigated`); `resolveDisableQuic`; `verifyChromePrivacySettings` checking both `Local State` and `Default\Preferences` | PASS |
| `src/gemini/driver.mjs` | Start-anchored `<= 220`-char `/^I seem to be encountering an error/i` (+ both variants); persisted engine-scoped 5-min `/sorry/index` `GEMINI_BOT_CHALLENGE` cooldown checked at entry with zero retries; `SNlM0e` presence + DOM + model badge auth-downgrade guard; all 4 missing `{ state: 'attached' }` `waitForSelector('user-query, model-response')` calls fixed; `waitForExistingThreadHydration` bumped `12s -> 20s`; `peekPage.close({ runBeforeUnload: false })`; `selectModelMode` `1500ms` badge-settle polling; `evaluatePromptDeliveryPolicy` (`<= 8K`/`<= 150` inline, `> 12K`/`> 300` `.txt` spill + 60K fallback) | PASS |
| `src/hub/client.mjs` & `bin/gemini-web.mjs` | Loopback proxy scrubbing in `client.mjs`; CLI `--browser chrome|brave`, `--disable-quic`, `--enable-quic`, and `privacy-check` subcommand | PASS |

---

## 2. Chrome 159.0.8154.113 Privacy Isolation & Live UI Findings

Live Shadow-DOM inspection of `chrome://settings` on Chrome `159.0.8154.113` established the actual Chrome 159 UI layout (differs from older Chromium docs):
- `chrome://settings/adPrivacy` **no longer exists** in Chrome `159` (redirects to `chrome://settings/`).
- `chrome://settings/syncSetup` redirects to `chrome://settings/people` -> **`chrome://settings/googleServices`**.
- `chrome://settings/ai` ("AI in Chrome") had **`On-device AI`** (`synthetic.settings.on_device_ai_enabled`) ON by default -> flipped **OFF** (`false`) visibly on screen.
- All verified live toggles OFF:
  - `Allow Chrome sign-in` (`signin.allowed_on_next_startup`): `false` (`signin.allowed: false`, all `sync.data_type_status_for_sync_to_signin` entries `false`)
  - `Make searches and browsing better` (`url_keyed_anonymized_data_collection.enabled`): `false`
  - `Enhanced spell check` (`spellcheck.use_spelling_service`): `false`
  - `Improve search suggestions` (`search.suggest_enabled`): `false`
  - `On-device AI` (`#onDeviceAiToggle`): `false`
  - `Safe Browsing` (`chrome://settings/security`): **Standard protection** (`Enhanced protection: false`)
  - `Local State` `user_experience_metrics.reporting_enabled`: absent/falsy (`usageAndCrashReportingOff: pass`)
- Post-sign-in verification:
  - `gemini-web privacy-check --browser chrome --json`: **`ok: true`** (6/6 checks PASS, `localStateExists: true`, `preferencesExists: true`, `unlocked: true`).
  - `gemini-web doctor --browser chrome --json`: **`authenticated: true`**, `browserVersion: "Chrome/159.0.8154.113"`, `port: 9334`, `headless: true`, `disableQuic: true`, `activeModel: "Neon"`.
  - Live `navigator.userAgentData.brands`: `Chromium 159`, `Not-A.Brand 24`, **`Google Chrome 159`** (`hasHeadlessChrome: false`).

---

## 3. Live E1 / E2 Empirical Validation Results (`8382787129407008`)

### E1 — QUIC A/B Delta (`--enable-quic` vs. `--disable-quic`)

| Metric | E1-A (`disableQuic: false`, QUIC ON) | E1-B (`disableQuic: true`, `--disable-quic`) |
|---|---|---|
| Chrome PID / Listening PID | `8396` / `8396` (port `9334`) | `9808` / `9808` (port `9334`) |
| Observed Protocols | `h3` + `h2` (`batchexecute`, `v1/processSession`, `signaler-pa`) | **100% `h2`** (zero `h3` packets) |
| Active Transport for New `Neon` Thread | `geminiweb-pa.clients6.google.com/v1/processSession` | `geminiweb-pa.clients6.google.com/v1/processSession` |
| Turn Outcomes | **1/2 PASS**: Turn 1 echo PASS (`10.0s`); Turn 2 ping hit canned error (`12.2s`: `"I encountered an error doing what you asked. Could you try again?"`, caught by `detectTransientGeminiError`) | **2/2 PASS**: Turn 3 ping PASS (`14.1s`, `E1B-TURN3-OK`); Turn 4 echo PASS (`12.5s`, exact `[[TRI_BRIDGE_V1]]` envelope) |
| Freezes / Stalls | `0` | `0` |
| `*.clients6.google.com` Statuses | `21 × HTTP 200`, **`0 × HTTP 403`** | `28 × HTTP 200`, **`0 × HTTP 403`** |
| Teardown (`stopDaemon`) | `stopped: true`, `unlockWaitMs: 349ms`, `sessionsPruned: 2` | `stopped: true`, `unlockWaitMs: 538ms`, `sessionsPruned: 2`, `running: false` |

**E1 Conclusion:** Keep **`--disable-quic` ON by default for Chrome `159`**. It forces 100% `h2`, produced 2/2 clean turns with zero transient errors and zero freezes, and avoids the QUIC 30s idle vs. WebChannel `["noop"]` mismatch.

### E2 — `clients6` 403s, Passive `hNvQHb`, `[[TRI_BRIDGE_V1]]` Echo (`EDGE-014`), & Reload Determinism

1. **`*.clients6.google.com` HTTP 403 A/B Verdict:** **0 HTTP 403s across all 49 `clients6` responses** (`waa-pa`, `ogads-pa`, `signaler-pa`, `geminiweb-pa` all returned `HTTP 200`). Confirms the `clients6` 403s and immediate brand-new-thread failures observed on Brave were Brave-specific, NOT Chrome `159`.
2. **Passive `hNvQHb` Payload Shape (CDP `Network.getResponseBody`, zero page-JS patching):**
   - Cold hydration capture: `HTTP 200`, `h2`, `2,252` bytes, `startsWithXssi: true` (`)]}'`), `hasWrbFr: true`, `rIdCount: 2` (`r_caeebaec05fe5bf2`, `r_83348d0e89d8f1ef`), `c_8382787129407008`.
   - Post-reload capture: `HTTP 200`, `h2`, `4,300` bytes, `startsWithXssi: true`, `hasWrbFr: true`, `rIdCount: 4` (`r_caeebaec05fe5bf2`, `r_83348d0e89d8f1ef`, `r_721afb12de2442e6`, `r_26e15bce7c9f86ba`).
   - Exact 1-to-1 match between `hNvQHb` `r_<16hex>` IDs and DOM `message-content-id-r_<16hex>` / `div.conversation-container[id]` (`<16hex>`).
3. **`[[TRI_BRIDGE_V1]]` CommonMark Echo & `EDGE-014` Confirmation:**
   - Gemini rendered the echoed envelope inside a single `<p>` (`pCount: 1, preCount: 0`).
   - `htmlToMarkdown` (`Turndown`) escaped brackets/underscores and collapsed line breaks: `\[\[TRI\_BRIDGE\_V1\]\] correlationId: e2-verify-002 ...`.
   - **Raw DOM `innerText`** preserved the exact unescaped multiline envelope verbatim:
     ```text
     [[TRI_BRIDGE_V1]]
     correlationId: e2-verify-002
     hopCount: 1
     maxHops: 4
     [[BODY]]
     CHROME-159-E1B-ECHO-OK
     [[/BODY]]
     ```
   - Confirms Stage 2 `watcher.mjs` MUST extract envelope candidates from raw DOM `innerText` (after cloning and stripping `pre, code, model-thoughts, message-actions` so fenced code blocks and inline backticks are ignored) with secondary unescape tolerance.
4. **Reload Determinism:**
   - Cold hydration (`waitForExistingThreadHydration`): `hydrated: true, userCount: 2, modelCount: 2`.
   - Post-reload hydration: `hydrated: true, userCount: 4, modelCount: 4`.
   - `turn4McIdPreserved: true` (`message-content-id-r_26e15bce7c9f86ba`), `turn4ContainerIdPreserved: true` (`26e15bce7c9f86ba`). All 4 turn IDs matched before and after reload.

---

## 4. Stage 2 Readiness Gate & Marcus Vance Sign-Off (`job-c77e7225-917`, **GO**)

All Stage 1 and E1/E2 pass criteria are satisfied:
- Clean isolated Chrome `159.0.8154.113` profile authenticated + 6/6 privacy checks verified.
- `0` `clients6` 403s, `0` freezes, `2/2` clean `--disable-quic` `h2` turns, deterministic `message-content-id-r_<16hex>` anchors, verified passive `hNvQHb` capture, and verified raw `innerText` envelope extraction.

### Marcus Vance Stage 2 GO Conditions (`job-c77e7225-917`, 2026-12-26)
1. **Stage 2 Authorization: GO** — proceed with `bridge-protocol`/`watermarks`/`wal`/`audit`, `watcher.mjs`, dual-mode `hook-runner.mjs` + space-free `hook-runner.cmd`, staged-disabled `bridge-relay` Sidecar, and `hub_reply` + `daemon_stop` MCP tools.
2. **Live Subtree DOM Walk (No Detached-Clone `.innerText`):** In Chromium, `.innerText` on a detached `node.cloneNode(true)` degrades to `textContent` and collapses `<p>`/`<div>`/`<br>` line breaks. In `watcher.mjs`, walk the live `.markdown-main-panel` subtree directly (skipping `pre, code, model-thoughts, message-actions`) and preserve explicit `\n` on `<br>` and block-element boundaries with zero live DOM mutation.
3. **Default Engine Switch:** Make `chrome` with `--disable-quic: true` the code default (precedence: CLI / `GEMINI_BROWSER` > `config.json` `geminiBrowser` > default `'chrome'`, retaining `brave` as explicit override) and explicitly persist `geminiBrowser: "chrome"` in `config.json`.
4. **Stage 2 Audit Gate:** Keep `sidecar.json` staged **disabled** through all Stage 2 unit tests and synthetic smoke verification (`hook-runner` `<500ms` exact `cmd.exe /c` self-test, lease deny/allow, `createTime >= hooksInstalledAt`, `Stop` `fullyIdle: true`, `watermarks`/`wal` fencing, `daemon_stop` teardown), then return the Stage 2 test matrix to Marcus Vance for final audit before live end-to-end activation with `Architect (Owner)`.

