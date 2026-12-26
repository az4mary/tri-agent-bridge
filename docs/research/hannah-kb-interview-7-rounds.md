# Hannah Mercer (Knowledge & Research Analyst) — 7-Round KB Interview Transcript

- **Notebook:** https://notebook.google.com/notebook/47ac9ea9-3672-48be-a945-fd0f977d6409 (Tri-Agent-Bridge)
- **Sources Grounded:** 188 of 188 KB sources (Delete Duplicate Sources chat excluded)
- **Date:** 2026-12-25
- **Interviewer:** Nadia Halvorsen - Principal Systems & Integration Architect
- **Analyst:** Hannah Mercer - Knowledge & Research Analyst
- **Authorized By:** Architect (Owner)


---

## Round 1

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: KB Deep Dive Round 1 — Gemini Web v1/processSession, WebChannel & Active-Tab Freezes

Here is the Round 1 synthesis across the indexed sources, separating verified primary-source facts from remaining gaps/speculation and flagging where primary repos/forums contradict or go deeper than Julian Mercer's report (*Gemini Web Transport Freeze Analysis*).

* * *

1\. Wire Mechanics of `v1/processSession` vs. `StreamGenerate`, Model/Thinking Routing & the Silent-Wedge Mechanism

Verified Primary-Source Facts

-   **StreamGenerate** **vs.** **v1/processSession** **transport split:**
    -   Legacy `StreamGenerate` is a single same-origin `POST https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate` carrying `f.req` (a 99-slot nested JSON payload) and `at` (`SNlM0e` XSRF token) \[src:1\] \[src:2\].-   `v1/processSession` moves generation to a cross-origin `XMLHttpRequest` (`https://geminiweb-pa.clients6.google.com/v1/processSession`, `Content-Type: text/plain; charset=utf-8` on downlink) managed by Google Closure WebChannel (`VER=8`) \[src:3\]. Per *Sophomoresty/gemini-web2api #110*, the WebChannel client holds its own native `XMLHttpRequest` references—so **in-page** **fetch****/****XMLHttpRequest** **hooks do not fire for generation calls**, and traffic is only observable at the CDP network layer \[src:6\].-   Per *Claude, ChatGPT, and Gemini all stream differently in the browser now*, Chrome calls `xhr.abort()` on close, which **wipes** **status****, headers, and** **responseText**, forcing inspectors to flush buffers during `progress` or immediately before `abort()` \[src:3\].-   **What broke with** **X-Goog-Ext-525001261-Jspb** **& how model/thinking routing binds:**
    -   *Sophomoresty/gemini-web2api #110* (captured Oct 19, 2026 on `boq_gemini-web-uiserver_20261016.00_p0`) proved that `X-Goog-Ext-525001261-Jspb` slot \[src:7\] is now `null` on `batchexecute` requests, and model selection moved into the URL-encoded base64 protobuf body `req0___data__` (where `95a4c0abcba24364` identified 4 Argon) \[src:5\]. Header-only routing caused `gemini-3.1-pro` to fail with *"Sorry, something went wrong"* and `gemini-4-argon` to silently fall back to Flash-Lite \[src:9\].-   On `StreamGenerate`, *zexadev/gemini-web2api-go/CHANGELOG.md* (v4.2.0) established that extended thinking is controlled by the 18-element `x-goog-ext-525001261-jspb` header (slot `14` = `MODEL_MODE`, slot `15` = `THINKING_LEVEL`), which overrides `inner` \[src:10\] (just as header model overrides `inner` \[src:11\]), and that `@think=N` (`inner` \[src:12\]) was actually a per-turn index (`[]`, `[` \[src:13\]`]`) rather than thinking depth \[src:14\] \[src:15\].-   On `v1/processSession`, *Mag1cFall/Gemini-Web2API/docs/protocol.md* documents `-bin` base64 protobuf headers (`x-goog-ext-525001261-bin` with slot `4` = model hash, `14` = `MODEL_MODE`, `15` = `THINKING_LEVEL`, `27` = IANA timezone) alongside `req0` (`[[[1, MODEL_HASH, HL, REQUEST_UUID], ... [inner99, ...]]]`) \[src:16\] \[src:17\]. *zexadev/gemini-web2api-go/CHANGELOG.md* (v4.23.0) further notes that `processSession` captures encode thinking wire values (`1` = low, `2` = high, `4` = medium) in field `#81` (mapping to old `inner` \[src:10\]) \[src:18\] \[src:19\].-   **Exact** **RID****/****SID****/****AID****/****\["noop"\]****/backchannel & silent-wedge mechanism:**
    -   **Handshake:** `POST ?VER=8&RID=<random <100000>&CVER=22&X-HTTP-Session-Id=gsessionid&...` (`count=0`) returns `X-HTTP-Session-Id` and `[[0,["c","SID","",8,15,30000]]]` (`VER=8`, server version `15`, `30000` ms noop interval) \[src:4\] \[src:20\].-   **Forward uplink:** `POST ?VER=8&gsessionid=...&SID=...&RID=<incrementing>&AID=<last_array_id>&...` (`count=2&ofs=0&req0___data__=...&req1___data__=...`) \[src:4\]. Per *clj-browserchannel-demo*, the forward POST tuple \[src:21\] is `[backchannelPresent=0, lastSentArrayId=0, numOutstandingBackchannelBytes=7]` \[src:22\] \[src:23\].-   **Backchannel downlink:** `GET ?gsessionid=...&VER=8&RID=rpc&SID=...&AID=...&CI=0&TYPE=xmlhttp` streams back-to-back UTF-16 length-prefixed JSON frames (no trailing newline after JSON): `["noop"]` (~every 30s), generation payloads (`[[null,[...]]]`), `{"__sm__":{"status":...}}`, and closing frame `[[null,null,null,[]]]` \[src:3\]. After receiving the continuation-token frame, the client sends `req0___data__=[null,null,null,` \[src:13\]`]` and later `POST ...&TYPE=terminate` via `sendBeacon` \[src:20\] \[src:24\].-   **Silent-wedge bug (****firebase-js-sdk #10404****):** In shipped Closure WebChannel (`@firebase/webchannel-wrapper` 1.0.6/1.0.7), `EventType.OPEN` triggers `onlineStateTracker.set(OnlineState.Online)`, which clears `ONLINE_STATE_TIMEOUT_MS` (10s)—cancelling the offline backstop \[src:21\]. If the backchannel fails/stalls until `backChannelRetryCount_` hits `BACK_CHANNEL_MAX_RETRIES` (`3`), a forward POST returning `responseValues == 0` invokes `handleBackchannelMissing_`, which cancels the live `GET` and its watchdog, calls `maybeRetryBackChannel_()`, and **discards the** **false** **return value** \[src:21\] \[src:28\]. The channel stays `state_ = OPENED` with `backChannelRequest_ = null` and all timers `null`, emitting no `ERROR` or `CLOSE`, while subsequent POSTs only call `ensureForwardChannel_` \[src:21\] \[src:28\]. On the server side, *firebase-tools #11698* shows the mirror hazard: closed browser pages that don't unsubscribe leave `ChannelProcessor` threads and listeners parked indefinitely \[src:29\] \[src:30\].

Speculation / Gaps & Contradictions vs. Julian Mercer's Report

-   **Contradiction on BotGuard/WAA & Extended Thinking:** Julian Mercer's report states paid `gemini-4-neon` turns require a web-computed WAA/BotGuard token (`waa` blob) and treats WAA attestation failure as a leading ST5 hypothesis \[src:31\] \[src:32\]. However, *zexadev/gemini-web2api-go #43* explicitly states that `zexadev` got `v1/processSession` working over **pure HTTP (both anonymous and logged-in) using the JSPB variant without a browser and without BotGuard** (though commenter `sfz009900` noted `waa`/BotGuard is difficult to pass without a browser) \[src:33\]. Additionally, *zexadev/gemini-web2api-go* (README & `#43`) reports that **extended thinking does not take effect on** **processSession** **in their implementation** (returning the standard tier), whereas Julian Mercer's report models `processSession` as carrying thinking strength via slot `#81` + header metadata \[src:35\].-   **Gap:** Because Gemini's minified Angular SPA source is not inspectable, external observation cannot distinguish whether the frozen-tab state hits Closure's exact `BACK_CHANNEL_MAX_RETRIES = 3` silent-wedge path or an RxJS subscription failure after the ~60s `xhr.abort()` + `TYPE=terminate` watchdog \[src:38\].

* * *

2\. Standard `Neon` vs. `Neon High` vs. `Deep Research` Display & Transport Differences + ST5 Failure

Verified Primary-Source Facts

-   **Mode & Execution Coupling:**
    -   Per Google AI Studio docs (cited in *Gemini Web Transport Freeze Analysis*), `gemini-4-neon` has a 1M context window (65,536 default sync max output) and `low`/`medium`/`high`/`xhigh` thinking tiers \[src:36\].-   **Standard Neon** and **Neon High** are synchronous foreground turns; Neon High renders expandable `<model-thoughts>` from `cand` \[src:39\] and incurs longer pre-token silence before the first visible token arrives \[src:40\].-   **Deep Research** (`featureMode = 1` at slot `49`) runs **asynchronously on a decoupled backend**: it progresses through `"Generating research plan"` → plan card `"56"` → research card `"58"` → `"finalizing the report"` → `<deep-research-immersive-panel>`, and finishes/commits to `hNvQHb` (`phase = 2`, Markdown in `candidate` \[src:41\]) even if the user closes the tab or shuts down their computer \[src:40\].-   **Why existing Standard Neon worked while Neon High / Deep Research froze:**
    -   Longer pre-token silence (Neon High) and multi-minute async runs (Deep Research) keep the cross-origin `v1/processSession` downlink (`GET RID=rpc`) open across multiple ~30s heartbeat windows \[src:40\] \[src:41\].-   That exposes the downlink to: (1) Chromium's QUIC 30s default idle timeout (`kDefaultIdleTimeoutSecs = 30` in `quic/quic_protocol.h`) colliding with WebChannel's 30s `["noop"]` cadence \[src:44\]; (2) the ~60s `backChannelInactiveTimeout` / `xhr.abort()` + `TYPE=terminate` watchdog \[src:38\] \[src:41\]; (3) Closure's `BACK_CHANNEL_MAX_RETRIES = 3` silent wedge \[src:38\]; and (4) Brave Chromium 159's December 2026 DBSC bug (`1.101.63`, fixed in `1.101.66`, stripping cookies on `accounts.google.com/RotateBoundCookies` with HTTP 401) and `X-Client-Data` suppression \[src:31\] \[src:45\].-   **Why brand-new Standard Neon (ST5) routed to** **v1/processSession** **and threw** **"I seem to be encountering an error..."****:**
    -   Per *zexadev/gemini-web2api-go #43*, rollout of `v1/processSession` is gated per-account by frontend experiment flags, and multi-turn continuations can stay on `StreamGenerate` while new chats route over `v1/processSession` \[src:31\] \[src:33\].-   Community bridges confirm Gemini Web emits HTTP 200 responses containing canned error strings (*"I seem to be encountering an error..."*) \[src:22\] \[src:32\], and Google staff acknowledged widespread 503/internal errors on `gemini-4-neon` and `deep-research-preview-04-2026` on Google AI Pro plans in December 2026 (*\[Bug\] Widespread "Service unavailable" & "Internal error"...*) \[src:45\].-   ST5's \[src:21\] forward POST response also showed `backchannelPresent = 0` with 7 bytes queued (either a transient initial race before `GET RID=rpc` attached or a failed backchannel attachment) \[src:48\].

Speculation / Gaps

-   Whether the earlier Standard Neon thread succeeded because it stayed on `StreamGenerate` or reused a warm `processSession` channel, and whether ST5's 3-for-3 error streak was caused by headless Brave CDP / WAA attestation failure vs. the December 2026 Pro-tier backend outage, remain unverified locally without running A/B Experiments E1–E2 \[src:31\] \[src:49\].

* * *

3\. Deep Research Follow-Ups, Cancellation & Safe Passive Signals

Verified Primary-Source Facts

-   **Why DR follow-ups stay pinned:**
    -   A Google forum responder confirmed Deep Research runs on a separate backend from standard chat, and community reports (*3 Pro deep research follow up questions fail 80% of the time* and *How to Use Gemini Deep Research*) document ~80% failure rates and >60s silent hangs on DR follow-ups \[src:13\].-   Because `v1/processSession` is the unified transport for both standard Neon (`featureMode = 0`) and DR (`featureMode = 1`), transport URL alone does not distinguish mode \[src:39\]. Once DR executes on a thread, `page.reload()` re-hydrates server-side DR state and auto-restores the `[Deep research]` chip (`drChipCount: 1`) \[src:39\] \[src:40\].-   **How** **hNvQHb****,** **MUAZcd****,** **NkpXw****, and** **Try again without Deep Research** **work:**
    -   **hNvQHb****:** Same-origin `POST batchexecute?rpcids=hNvQHb` (`["c_CID",10,null,1,,` \[src:7\]`,null,1]`) reads persisted turns newest-first without disturbing active server-side runs \[src:51\] \[src:52\]. Terminal completion has `phase === 2` (with DR Markdown in `candidate` \[src:41\]); `"56"` marks plan cards and `"58"` marks research cards \[src:31\] \[src:53\].-   **MUAZcd****:** `UpdateConversation`, fired by the SPA when opening an unread completed report in a fresh tab (clears the unread blue dot) \[src:31\] \[src:54\].-   **NkpXw****:** Same-origin `POST batchexecute?rpcids=NkpXw` carrying `[["c_CID","r_RID"],["CONTROL"]]` (`CONTROL` from stream opening frame `payload` \[src:22\]) cancels active generation \[src:52\] \[src:55\]. If the `v1/processSession` downlink is already dead, the Stop button locks at `aria-disabled="true"` even after `NkpXw` returns HTTP 200—requiring `page.reload()` to re-hydrate from `hNvQHb` \[src:55\].-   **Try again without Deep Research****:** Link rendered under an **unstarted** plan card (`"56"`) that routes the prompt to normal chat \[src:31\] \[src:56\]. Once DR starts, completes, or is cancelled via `NkpXw`, **no verified DOM escape exists** to unpin the thread across reloads \[src:57\].-   **Safe vs. Brittle Signals:**
    -   **Safest:** Read-only `hNvQHb` peeking via `page.evaluate(fetch(...))` from an idle helper tab (zero DOM allocation, never fires `MUAZcd`, never touches the active WebChannel) or a fresh peek tab, checking `r_RID !== preSendRid`, `phase === 2`, `candidate` \[src:41\], `"56"`/`"58"` cards, and canned-error regexes; plus `NkpXw` HTTP 200 for cancel confirmation \[src:53\].-   **Brittle:** Active-tab spinners / `"finalizing the report"` (never recover on downlink drop) \[src:38\]; `xhr.abort()` / `loadend` reading (wipes `status`/headers/`responseText` in Chrome) \[src:3\]; in-page `fetch`/`XHR` monkeypatching (bypassed by WebChannel's native references) \[src:6\]; `Stop` `aria-disabled="true"` (locks if downlink is dead) \[src:55\]; `v1/processSession` URL alone (shared by standard and DR) \[src:39\]; and un-scrolled/un-settled DOM scraping (*chat-dump-bookmarklet* notes off-screen turns are lazy-loaded, and changing the model picker tears down and rebuilds the entire Angular conversation pane) \[src:40\] \[src:59\].

Speculation / Gaps

-   Exact `hNvQHb` JSON offsets (`phase = 2`, `candidate` \[src:41\], `"56"`/`"58"`) and whether `GS7W1` exposes DR status (as it does for Remy Tasks) still require live confirmation against the late-December 2026 `boq_gemini-web-uiserver` build (Experiment E3) \[src:31\] \[src:49\].

Ready for Round 2 whenever you are, Nadia.

---

## Round 2

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: KB Deep Dive Round 2 — Brave Quirks, 3P Cookies, DBSC, QUIC & Anti-Bot Triggers

Here is the Round 2 synthesis across the indexed sources, separating verified primary-source facts from remaining gaps and flagging where primary repos/issues go deeper than or contradict Julian Mercer's two reports.

* * *

1\. Why Brave Still Fails on Gemini Web Post-`1.101.66` & Binary Switch Guidance

Verified Primary-Source Facts

-   **Cross-origin vs. cross-site distinction (****Partitioning network-state for privacy | Brave****):** `gemini.google.com` and `geminiweb-pa.clients6.google.com` share eTLD+1 `google.com`, making them **cross-origin** (CORS) rather than **cross-site** \[src:1\]. Brave's ephemeral third-party site storage partitioning therefore does **not** partition `clients6.google.com` from `gemini.google.com` as third-party sites \[src:1\] \[src:2\].-   **Brave-only mechanisms that remain active even with Shields Down &** **1.101.68****:**
    -   **Unpatched** **\*.clients6.google.com** **HTTP 403s (****Persistent "An internal error has occurred" / HTTP 403 Forbidden on Brave****):** Windows Brave users experience recurring HTTP 403 / *"An internal error has occurred"* failures on `alkalimakersuite-pa.clients6.google.com` with **both Shields ON and Shields OFF**—temporarily cleared by page refresh and absent in Firefox \[src:3\].-   **X-Client-Data** **suppression (****brave/brave-browser #8049****):** Brave disables Chrome's variations service and strips `X-Client-Data` on Google properties regardless of Shields state \[src:4\].-   **Core** **Deviations from Chromium** **& fingerprint/brand tells:** Brave retains Chrome's `User-Agent` string while identifying itself via `Sec-CH-UA` and `navigator.brave` \[src:7\]; adds randomization/generalization to Canvas readback, WebGL Debug, Web Audio, `enumerateDevices`, `hardwareConcurrency`, `deviceMemory`, and Plugins \[src:8\]; makes Reporting Observers no-ops \[src:8\]; **always rejects Storage Access API requests** \[src:8\]; and **cleans up session cookies on restart** when *"Continue where you left off"* is enabled (Brave's default) \[src:8\].-   **Referrer policy (****brave/brave-browser #8696** **&** **Deviations from Chromium****):** Brave globally caps referrers at `strict-origin-when-cross-origin` (cannot be weakened) \[src:8\], though `#8696` tied this intervention to Shields so it reverts to Chromium behavior when Shields are down or *"All cookies allowed"* is selected \[src:9\].-   **Subframe 3P cookie & Forgetful Browsing bugs (****brave/brave-browser #2095** **&** **#44695****):** In `#2095`, Brave blocked 3P cookies for subframes (`accounts.google.com`, `content.googleapis.com`) even with Shields Down / *"All cookies allowed"* because `site_for_cookies()` was empty (fixed in `brave-core#942`, though setting global *"Allow all cookies"* in `brave://settings/` was the workaround) \[src:10\]. In `#44695`, users with global *"Forget me when I close this site"* enabled saw Google and YouTube cookies randomly deleted despite excluding them in Shields \[src:14\] \[src:15\].

Contradictions / Deeper Details vs. Julian Mercer's Reports & Binary Recommendation

-   **Deeper detail / partial contradiction on** **X-Client-Data****:** Julian's reports emphasize Brave stripping `X-Client-Data` while Chrome sends it \[src:1\] \[src:16\]. However, `zinda2000/gemini-web2api/docs/protocol.md` documents that **starting in Chrome 153+, fresh Chrome profiles no longer send** **x-client-data** **either**; instead, Chrome 156–157 compute and send `x-sec-ch-ua-not-a-border` via `chromecompaneros.dll` \[src:17\].-   **Flags vs. switching to Chrome/Edge:** Running Brave `>= 1.101.66` (with PR `#42461` \[src:20\]) plus `--disable-quic` and `--disable-features=DeviceBoundSessionsForRestrictedSites` mitigates the DBSC and QUIC multipliers \[src:21\] \[src:22\], **but flags cannot cleanly disable** Brave's `navigator.brave`/`Sec-CH-UA` branding, fingerprint randomization, Storage Access API rejection, or the unpatched `*.clients6.google.com` 403 behavior \[src:3\]. Community automation tools (`WebAI-to-API`, `oracle/docs/browser-mode.md`, `zinda2000/gemini-web2api`) standardize on **stock Chrome** \[src:23\], and Julian's own Experiment E1 recommends evaluating a switch to stock Chrome/Edge if Arm C stays clean where Brave fails \[src:26\]. However, because **60s** **v1/processSession** **hangs also occur on stock Chrome and Edge**, switching binaries removes Brave-specific multipliers but does **not** remove the need for `hNvQHb` polling \[src:26\] \[src:27\].

* * *

2\. Google Session Cookie Rotation, 2-Hour Signouts & Headless CDP Profiles

Verified Primary-Source Facts

-   **Rotating cookies & endpoints:**
    -   `SIDCC`, `__Secure-1PSIDCC`, and `__Secure-3PSIDCC` are refreshed via `Set-Cookie` on nearly every upstream response and on `accounts.google.com/RotateCookies` (polled every `600s` per `identity.hfcr` via the hidden iframe `init('<session>', 658.0, 0.0, 0.0, 600.0)`) \[src:28\].-   `__Secure-1PSIDTS` is the short-lived (~30-minute) session ticket \[src:28\]. `zexadev/gemini-web2api-go/CHANGELOG.md` (v4.19.0) proved that the standard `[658, session_id]` `RotateCookies` call only refreshes `SIDCC`/`*PSIDCC` and **never rotates** **\_\_Secure-1PSIDTS**; rotating `__Secure-1PSIDTS` over HTTP requires a sentinel payload `[000,"-0000000000000000000"]` carrying only `__Secure-1PSID` + `__Secure-1PSIDTS` (sending extra cookies returns 401) \[src:34\].-   `OSID` (and `__Secure-OSID`) on `gemini.google.com` became mandatory as of November 2026; missing `OSID` redirects to `ServiceLogin?...&osid=1` \[src:35\].-   **Silent expiry & false-healthy probes:** When cookies go stale, Gemini often does **not** return an auth error—it either silently downgrades to anonymous (`3.5 Flash-Lite` on HTTP 200) \[src:37\], drops `SNlM0e` from the 200 HTML \[src:32\] \[src:41\], or serves a consent/verification overlay causing `Timeout 30000ms` at the composer (`OmniRoute #7676`) \[src:42\] \[src:43\]. Health checks must verify `SNlM0e` / `ListAccounts` / composer DOM readiness rather than HTTP status codes \[src:32\].-   **DBSC 2-hour signout mechanics:**
    -   In `Brave 1.101.63` (Chromium 159), when a 10-minute bound cookie expired and a cross-site request (e.g., `www.google.com/s2/favicons` from another tab) triggered `POST accounts.google.com/RotateBoundCookies` in a 3P context, Brave blocked cookies → HTTP 401 → `DeletionReason 7` (`session_ended`) → sign-out ~2 hours later \[src:45\].-   Going deeper than Julian's summary, `zinda2000/gemini-web2api/docs/protocol.md` documents that when `OAuthMultilogin` issues a DBSC session with `__Secure-1PSIDTS` + `__Secure-1PSIDRTS` (10-minute expiry), **RotateCookies** **stops issuing new** **\_\_Secure-1PSIDTS** **and the session expires 2 hours after issuance** unless device-bound ES256 refresh succeeds \[src:32\]. `zexadev` similarly notes Chrome DBSC cookies die within 30 minutes to a few hours if exported outside the bound browser, recommending Firefox for non-DBSC HTTP cookie export \[src:28\].-   **Headless CDP profile hazards across restarts:**
    -   **Graceful close required:** Rotated cookies in a persistent `--user-data-dir` are lost unless every shutdown calls **CDP Browser.close** so Chromium flushes its SQLite cookie store (never `TerminateProcess`) \[src:44\], and stale `SingletonLock` / `SingletonSocket` files must be cleaned on startup (`WebAI-to-API`) \[src:48\].-   **Concurrent-use & rate-limit traps:** Sharing one session across two active processes without syncing causes Google to log out the stale copy within ~10 minutes (two rotations) \[src:29\] \[src:49\]. Aggressive synthetic refresh loops (`GEMINI_REFRESH_INTERVAL=30` in `ntthanh2603/gemini-web-to-api #82`) also triggered rapid session death \[src:44\] \[src:50\], while `zexadev` enforces a 60s per-account cooldown on `RotateCookies` to prevent HTTP 429 \[src:28\] \[src:34\]. Additionally, `OmniRoute #7676` showed that even with cookie persistence, datacenter-IP or account-state interstitials can gate specific accounts behind overlays \[src:51\].

* * *

3\. QUIC / HTTP/3 vs. `v1/processSession` & `--disable-quic`

Verified Primary-Source Facts

-   **Exact Chromium/QUICHE constants & error codes:**
    -   `quic/quic_protocol.h`: `kInitialIdleTimeoutSecs = 5`, **kDefaultIdleTimeoutSecs = 30** \[src:52\], plus failure codes including `QUIC_PACKET_FOR_NONEXISTENT_STREAM = 15`, `QUIC_TOO_MANY_OPEN_STREAMS = 18`, `QUIC_PUBLIC_RESET = 19`, and `QUIC_TOO_MANY_UNFINISHED_STREAMS = 66` \[src:53\] \[src:54\].-   `google/quiche` (`quic_constants.h`): `kInitialIdleTimeoutSecs = 5`, `kMaximumIdleTimeoutSecs = 600` (10 minutes), `kMaxTimeForCryptoHandshakeSecs = 10`, `kDefaultFlowControlSendWindow = 16 KB`, `kStreamReceiveWindowLimit = 16 MB`, `kSessionReceiveWindowLimit = 24 MB` \[src:55\] \[src:56\].-   **Failure modes on streaming & proxies:**
    -   Because QUIC uses UDP, Windows firewalls, antivirus web shields, routers, and VPNs frequently drop or mangle UDP streams (`ERR_QUIC_PROTOCOL_ERROR`) \[src:57\], and `r/webdev` notes QUIC per-stream flow control struggles specifically with **chunked/streaming responses that omit** **Content-Length** \[src:60\]—matching `v1/processSession`'s `GET RID=rpc` downlink and 30s `["noop"]` cadence against `kDefaultIdleTimeoutSecs = 30` \[src:27\].-   `Gemini 网页能打开，却发不出消息` emphasizes that `TYPE=terminate` in HAR logs can be normal session teardown rather than proof of a proxy kill, and points to `accounts.google.com/RotateCookies` returning HTTP 429 on shared proxy IPs \[src:61\].-   **Effect & side effects of** **\--disable-quic****:**
    -   `--disable-quic` forces fallback to HTTP/2 over TCP (`best-driver` enables it by default for deterministic HTTP/2 alignment) \[src:27\] \[src:62\].-   **Side effects:** Minor—only a slight performance impact on HTTP/3-enabled sites, with no stability or security downside (`MajorGeeks`) \[src:63\] \[src:64\].-   **Gap:** No controlled benchmark proves `--disable-quic` alone eliminates `v1/processSession` freezes; `v1/processSession` `TYPE=terminate` and 60s hangs still occur over HTTP/2 when upstream or egress proxy paths stall \[src:26\] \[src:27\].

* * *

4\. Anti-Bot / Fingerprinting, `/sorry/index` Triggers & Safe Hygiene

Verified Primary-Source Facts

-   **Exact triggers for** **/sorry/index** **& HTTP 403/429:**
    -   **IP + TLS fingerprint burst limits (****zexadev/gemini-web2api-go****):** Google blocks by **egress IP + TLS fingerprint**, not by account (paid Pro does not raise limits) \[src:33\] \[src:40\]. Bursting triggers `302 -> google.com/sorry/index` after **80–180 requests** (106–109 on new connections vs. 172–177 with connection reuse), whereas steady pacing (**10 req/min**) ran **800 requests without a block** \[src:40\]. Naive HTTP clients (`urllib`) get HTTP 429, while Chrome-like TLS/header clients get `302 -> /sorry/index` \[src:65\].-   **Browser/CDP/TLS tells (****Browser Fingerprinting****,** **zinda2000****,** **best-driver****):** `navigator.webdriver === true` \[src:66\], `User-Agent` vs. `Sec-CH-UA` / high-entropy Client Hints mismatches \[src:66\], `navigator.brave` \[src:7\], TLS cipher/extension order (JA4) and HTTP/2 Akamai settings \[src:24\] \[src:62\], endpoint-specific header ordering \[src:62\] \[src:67\], and missing/invalid `x-browser-validation` / `x-sec-ch-ua-not-a-border` \[src:17\] \[src:19\].-   **Cold headless logins & datacenter IPs (****WebAI-to-API****,** **OmniRoute #7676****):** Fresh Google sign-ins from headless browsers or server/datacenter IPs immediately trigger CAPTCHAs, 2FA, or *"This browser or app may not be secure"* \[src:23\]; `OmniRoute #7676` also attributes persistent `Timeout 30000ms` overlays to datacenter-IP / account-state challenges \[src:51\].-   **Safe hygiene rules agreed across sources (no CAPTCHA bypass):**
    -   **Real-browser manual login anchor (****WebAI-to-API****,** **oracle****):** Sign in manually once in a headed desktop browser using a dedicated `--user-data-dir`; never automate cold password logins \[src:23\].-   **Sticky 1:1 account-to-egress binding (****zexadev****):** Bind each account to a single egress IP rather than rotating proxies per request \[src:68\].-   **Human-paced polling & immediate** **/sorry/** **cooldown (****agent-tincan****,** **zexadev****):** Serialize requests one at a time, back off read polling (`5s → 8s → 12s → 20s` in `agent-tincan`) \[src:69\], and enforce an immediate **5-minute cooldown** (never retry in place) upon `/sorry/` \[src:37\] \[src:70\].-   **Clean shutdown & lock hygiene (****Bidirectional Tri-Agent Bridge Architecture****,** **WebAI-to-API****):** Always exit via `CDP Browser.close` \[src:44\] and clean stale `SingletonLock`/`SingletonSocket` files before relaunch \[src:48\].-   **ToS & Account-Risk Warning (****agent-tincan****,** **baoyu-danger-gemini-web****,** **Antigravity ToS clarification****):** Sources explicitly note Google's ToS prohibit automated access to Gemini Web and enforcement can affect the entire Google Account (Gmail, Drive) \[src:71\] \[src:72\]; the Antigravity ToS thread similarly advises using official Google AI Studio or Vertex AI API keys for programmatic orchestration rather than subscription seats \[src:73\].

Ready for Round 3 whenever you are, Nadia.

---

## Round 3

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: KB Deep Dive Round 3 — Attachments (1095), Large Pastes, Error Codes & Playwright/CDP Leaks

Here is the Round 3 synthesis across the indexed sources, separating verified primary-source facts from gaps and highlighting where primary sources go deeper than Julian Mercer's two reports.

* * *

1\. File Uploads & `ProcessFile` `gRPC 8 / BardErrorInfo 1095` (`BAS_THROTTLE_OVER_LIMIT`)

Verified Primary-Source Facts

-   **Two-step upload pipeline & exact** **1095** **wire payload:**
    -   Step 1 uploads the file via a cross-origin resumable upload to `https://push.clients6.google.com/upload/` (which succeeds with `HTTP 200 OK`) \[src:1\] \[src:2\].-   Step 2 calls same-origin `POST /_/BardChatUi/data/assistant.lamda.BardFrontendService/ProcessFile` (~83–120 ms on healthy or throttled calls) \[src:1\] \[src:2\]. On throttle, `ProcessFile` returns **HTTP 200 OK** with the body `[8, null, [["type.googleapis.com/assistant.boq.bard.application.BardErrorInfo", ]]]`, where `8` = `gRPC RESOURCE_EXHAUSTED` and `1095` = `BAS_THROTTLE_OVER_LIMIT` \[src:2\].-   **Why the UI lies:** In `boq_gemini-web-uiserver_20261125.05_p0`, the frontend `ProcessFile` error handler only maps codes `1103` and `1104`, so `1095` falls through to the generic `"Unable to process file"` / `"无法处理文件"` toast \[src:1\] \[src:3\].-   **Rate/cooldown & official attachment limits:**
    -   `zinda2000/gemini-web2api/docs/protocol.md` documents `1095` as account request-rate throttling that **recovers in ~1 minute** \[src:4\].-   Official limits (*Attach & analyze files in Gemini Apps*): **10 files per prompt** (folder uploads count per file), **100 MB per non-video file**, **2 GB per video** (5 min Free / 1 hr Pro & Ultra; audio 10 min Free / 3 hr Pro & Ultra), and **ZIPs up to 10 files / 100 MB** (no audio/video) \[src:5\] \[src:6\].-   Gemini Apps also enforce a separate internal chat+attachment storage cap (`"Delete data to upload file"`, independent of Google Drive, with multi-minute lag after deleting history) \[src:1\] and rolling file-chat caps (`"You've reached your limit for chats with files"`) \[src:8\] \[src:9\].-   **CDP detection & driver guard:**
    -   Because `ProcessFile` returns `HTTP 200`, a CDP driver **must inspect the** **ProcessFile** **response body** for `BardErrorInfo` / `1095` (or `gRPC 8`) **and** wait for the composer preview-chip spinner to clear before submitting—submitting before UUID binding completes causes `1003` (`file not bound to conversation`) \[src:1\].

Gaps & Deeper Details

-   **Deeper detail:** `zinda2000/gemini-web2api` maps `1095` inside `wrb.fr` \[src:11\] to HTTP `429` with ~1-minute recovery \[src:4\], whereas `[Bug] ProcessFile returns gRPC 8 / BardErrorInfo 1095` proves the same `BardErrorInfo` payload fires directly on `ProcessFile` during image/file attachment bursts \[src:2\] \[src:3\].-   **Gap:** No source publishes the exact per-minute upload count that triggers `1095` (it varies by account/tier), and `driver.mjs`'s Patch 1A preview-chip/spinner guard still requires live DOM verification \[src:1\] \[src:14\].

* * *

2\. Large Inline Prompt vs. `.md`/`.txt` Attachment

Verified Primary-Source Facts

-   **Why native paste/typing lags in** **.ql-editor****:** Gemini Web's composer is a Quill editor (`.ql-editor[contenteditable="true"]`) inside Angular \[src:15\] \[src:16\]. Native paste of large multi-line text forces Quill to split lines into hundreds/thousands of `<p>` nodes under Angular change detection, causing severe UI lag, silent truncation, or auto-conversion to file chips (`prompt-paste-incomplete` in `oracle`) \[src:15\] \[src:17\].-   **Exact thresholds & userscript mechanics:**
    -   *Gemini Large Paste Fix* (`LARGE_PASTE_THRESHOLD = 5000` chars): intercepts `paste` on `.ql-editor` (ignoring `.ql-clipboard`), prevents default, and inserts a single `document.createTextNode(text)` (wrapping in `<p>` if at Quill root) + dispatches `InputEvent('input', { inputType: 'insertFromPaste' })`—eliminating per-line `<p>` splitting \[src:17\].-   *Gemini 粘贴自动转 Markdown (.md) 附件防卡顿* (`MIN_TEXT_LENGTH = 500` chars): intercepts `paste`, creates `new File([text], '<title>_HHMMSS.md', { type: 'text/markdown' })`, and dispatches a synthetic `ClipboardEvent('paste', { clipboardData: dt })` \[src:18\].-   *Paste Clipboard as File (Claude + Gemini)*: attaches clipboard text as `.txt` on demand (`Alt+Shift+V`) via synthetic paste with a drag-and-drop fallback (`ATTACH_TIMEOUT_MS = 3000`, `ATTACH_POLL_MS = 100`) \[src:19\].-   Production bridges: `gemini-web-mcp` switches to `.txt` at **12,000 chars** (and **12 KB** / ~300 lines for files) \[src:20\]; `chatmux` allows inline up to **60,000 chars** \[src:21\]; `Mag1cFall/Gemini-Web2API` notes the web input box keeps up to **1,000,000 chars** in advanced mode before upstream drops candidates, at which point bridges upload `message.txt` (`text/plain`) \[src:22\].-   **Trade-offs validated by the 188 sources:**
    -   Switching to attachments too early (e.g., at 4,000 chars) is counterproductive: it adds a second `clients6.google.com` surface (`push.clients6.google.com/upload/`), exposes `ProcessFile` `1095` throttles and `1003` race conditions, burns rolling file-chat quotas, and breaks in-place Edit retries (which drop/stale attachments) \[src:1\].-   **.txt** **vs.** **.md****:** A December 2026 Gemini API bug rejected `.md` uploads \[src:1\] \[src:24\], so `gemini-web2api` and `gemini-web-mcp` standardize on **.txt** **(****text/plain****)** containing Markdown text \[src:1\].-   **Prompt editing update:** *The new prompt editing update ruined the user experience* confirms that the cramped floating edit box + **response stacking** (keeping old responses and appending new ones at the bottom instead of branching) was an **Android mobile app** regression \[src:25\] \[src:26\]; desktop `gemini.google.com` still branches cleanly on Edit + Update \[src:14\] \[src:27\].

Deeper Details vs. Julian's Reports

-   Julian's *Bidirectional Tri-Agent Bridge Architecture* originally proposed spilling to `.md` at **\> 4,500** **chars** \[src:14\], whereas his later *Gemini Web Transport Freeze Analysis* raised this to **<= 8,000** **chars &** **<= 150** **newlines inline** (via `execCommand('insertText')` + length check), **8,001–12,000** **conditional**, and **\> 12,000** **chars or** **\> 300** **newlines as** **.txt** with automatic inline fallback on `1095` up to 60K chars \[src:21\].

* * *

3\. Complete Gemini Web Error Taxonomy

Verified Primary-Source Facts

|
Error Code / UI String

 |

Root Cause

 |

Retry Helps or Hurts?

 |

Source(s)

 |
| --- | --- | --- | --- |
|

**BardErrorInfo 1003**

 |

File uploaded but not bound to conversation (`Send` clicked before `ProcessFile` finished)

 |

**Retry after re-attaching** & waiting for chip spinner \[src:1\] \[src:4\]

 |  |
|

**BardErrorInfo 1037**

 |

Account reached model's 5-hour or weekly usage limit (UI may silently downgrade to 3.5 Flash-Lite)

 |

**Hurts** on same account/model until window resets \[src:4\]

 |  |
|

**BardErrorInfo 1050**

 |

Requested model mismatches conversation history

 |

**Hurts** (400); start new thread or match model \[src:4\]

 |  |
|

**BardErrorInfo 1052**

 |

Invalid model request header or model temporarily unavailable

 |

**Hurts** (502) without fixing header/model \[src:4\]

 |  |
|

**BardErrorInfo 1060**

 |

Egress IP temporarily restricted / region unsupported (not session expiry)

 |

**Hurts** in place; cool down account/IP \[src:4\] \[src:28\]

 |  |
|

**BardErrorInfo 1095** (`gRPC 8`)

 |

`BAS_THROTTLE_OVER_LIMIT` (upload/request rate limit; UI mislabels as `"Unable to process file"`)

 |

**Helps after ~60s** cooldown (or fall back to inline text) \[src:2\]

 |  |
|

**BardErrorInfo 1100**

 |

Unreadable attachment (e.g., 0-byte file)

 |

**Hurts** (400); fix file first \[src:4\]

 |  |
|

**1013** **/** **1097** **/** **1099** **/** **1185** **/** **(2),(4),(5),(7),(9),(12),(13),(17)**

 |

Unexpected upstream/session processing errors; `(9)` (`FAILED_PRECONDITION`) specifically observed on Workspace Drive **write** actions and stale attachment/Drive handles

 |

**Blind retry hurts** (loops/poisons thread). Back off, **in-place Edit + Update** (text-only) or **New chat** (if attachment/Error 9 loop) \[src:4\]

 |  |
|

**1076**

 |

General Gemini error (*"Something went wrong"*, undocumented by Google)

 |

Bounded retry / New chat \[src:14\] \[src:34\]

 |  |
|

**HTTP 400**

 |

Malformed request / invalid parameters / Nano Banana bad payload

 |

**Hurts**; fix request first \[src:35\] \[src:36\]

 |  |
|

**HTTP 401** **/** **403** (or `wrb.fr` \[src:11\] `==` \[src:37\])

 |

Stale cookies/XSRF, Brave `clients6` 403, or IP restriction (`1060`)

 |

**Hurts** unchanged; refresh session/cookies or switch browser/IP \[src:4\]

 |  |
|

**HTTP 429** (`RESOURCE_EXHAUSTED`) / `"Too many requests in a short time period"`

 |

RPM/RPD quota or rolling app limit

 |

**Helps only with exponential backoff** (~60s RPM, 5h app, midnight PT RPD) \[src:35\]

 |  |
|

**HTTP 500** **/** **502**

 |

Upstream server/gateway failure

 |

**Bounded retry** with backoff \[src:35\] \[src:43\]

 |  |
|

**HTTP 503** (`UNAVAILABLE`) / `"Pro is in high demand"` / `"Service is unavailable"`

 |

Server-side capacity overload (documented Dec 2026 Pro outage on `gemini-4-neon`, `gemini-4-hydrogen`, `deep-research-preview`)

 |

**Exponential backoff** or **switch model** (raising timeout does NOT help) \[src:29\]

 |  |
|

**HTTP 504** (`DEADLINE_EXCEEDED`) + `"Deadline expired before operation could complete"`

 |

Client SDK timeout too short (`X-Server-Timeout` sent in ms) or oversized input (also shares text with `503` & `gRPC 4`)

 |

**Raise/remove timeout** (e.g., 600,000 ms) or **shrink input**; retry as transient \[src:44\]

 |  |
|

**Canned HTTP 200 strings** (*"I encountered an error..."*, *"I seem to be encountering an error..."*, *"Sorry, something went wrong..."*, `"Error performing action"`)

 |

Upstream transient failure or action/media failure returned as normal HTTP 200 text

 |

**Never advance watermark**; Edit+Update (text-only) or **New chat** \[src:4\]

 |  |
|

**Miniature number sequences in replies**

 |

Reported iOS/Web answer-quality bug (miniature numbers appended after sentences; Gems cannot suppress it)

 |

Prompting/retrying does not reliably prevent it; **strip/sanitize downstream** if detected \[src:53\] \[src:54\]

 |  |

* * *

4\. Playwright/CDP Memory Leaks, Background Throttling & Minimized-Window Freeze

Verified Primary-Source Facts

-   **Why long-running Playwright/CDP daemons leak & crash:**
    -   **openclaw/openclaw #165874****:** When tabs with cross-origin iframes/workers are closed via `/json/close`, a cached Playwright connection never marks the page closed—leaving `Page`, frame sessions, and ~90 `Request` records in the Gateway heap (**~2.3 MB leaked per tab**) until restart (note: plain `playwright-core 1.63.0` released them normally) \[src:55\].-   **microsoft/playwright #15400****:** Repeatedly creating and closing `BrowserContext`s leaks memory/metadata over time \[src:56\] \[src:57\].-   **Long-run automation guides (****Memory Leak: How to Find, Fix & Prevent It****,** **Bidirectional Tri-Agent Bridge Architecture****):** Unclosed pages/contexts, detached DOM nodes, and leftover listeners/intervals grow Chromium from ~400 MB to 1.5 GB and cause crashes after ~6–7 hours \[src:57\] \[src:58\].-   **Background tab throttling & minimized-window freeze:**
    -   **Chromium** **:** When a headed Chrome window is **manually minimized** on Windows 10/11, **CDP commands freeze completely**—even with `--disable-renderer-backgrounding`, `--disable-background-timer-throttling`, and `--disable-backgrounding-occluded-windows` (unless the CDP `Overlay` domain is enabled, or the tab is merely backgrounded rather than minimized) \[src:59\] \[src:60\].-   **microsoft/playwright #16307** **&** **r/Playwright** **(****connectOverCDP****):** Background tabs throttle `requestAnimationFrame` and timers, delaying SPA DOM mounting and causing `Page.captureSnapshot` timeouts (tens of seconds to 2 minutes) \[src:61\] \[src:62\]. Because `connectOverCDP` attaches to an already-running browser, flags **must be on the browser launch command line**, and practitioners must additionally send **Emulation.setFocusEmulationEnabled({ enabled: true })** (persists per session) plus **Page.setWebLifecycleState({ state: 'active' })** (resets on every `page.goto`/`reload` and cross-origin redirect, so it must be re-sent on `framenavigated`) \[src:63\] \[src:64\].-   **Profile locking & orphan leaks (****NousResearch/hermes-agent #103591** **&** **process\_singleton\_win.cc****):**
    -   In `hermes-agent #103591`, registering browser cleanup only on `atexit` leaves the browser running across `/new`, chat end, and idle reaping—holding `SingletonLock` and breaking subsequent launches \[src:65\] \[src:66\].-   On Windows (`chrome/browser/process_singleton_win.cc`), Chromium locks `<user-data-dir>\lockfile` via `CreateFile(..., GENERIC_WRITE, FILE_SHARE_READ, ..., FILE_FLAG_DELETE_ON_CLOSE)` paired with a `Chrome_WidgetWin_0` message window \[src:67\]. Unlike POSIX symlinks, Windows forbids deleting `lockfile` while held, so `CDP Browser.close` is mandatory on teardown \[src:68\] \[src:69\].

Mandatory Flags & Lifecycle Patterns for `tri-agent-hubd`

-   **Launch flags (on browser CLI, not Playwright):** `--headless=new` (avoids manual window minimization freeze from `40871660`), `--remote-debugging-port=9333`, `--user-data-dir=<dedicated>`, `--disable-quic`, `--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows`, `--disable-background-media-suspend` \[src:59\].-   **Per-tab CDP wakeups:** Send `Emulation.setFocusEmulationEnabled({ enabled: true })` on attach and re-send `Page.setWebLifecycleState({ state: 'active' })` on every main-frame `framenavigated` \[src:63\].-   **Bounded single-context pool & recycling:** Reuse **one** persistent context with 1–3 pinned allowlisted tabs (never create a new context per poll), sample RSS + `Performance.getMetrics` every 5 minutes, and gracefully recycle via `CDP Browser.close` every 4–6 hours when idle (or at >1.2 GB RSS) \[src:57\] \[src:71\].-   **Detached single-owner daemon:** Run `tri-agent-hubd` detached on `WinSta0\Default` (never inside Antigravity `run_command`'s isolated `HDESK` / Job Object), enforce exclusivity via a Windows named pipe (`\\.\pipe\tri-agent-hubd-<user>-v2`), and serialize all tab access with priority-preemptive `withBrowserLock` \[src:68\].

Ready for Round 4 whenever you are, Nadia.

---

## Round 4

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: KB Deep Dive Round 4 — Antigravity Sidecars, Windows 11 Process/Proxy Bugs & Prior Art

Here is the Round 4 synthesis across the Antigravity, Windows 11, and prior-art sources, separating verified primary-source facts from gaps and highlighting where primary issues/repos go deeper than or contradict Julian Mercer's *Bidirectional Tri-Agent Bridge Architecture* report.

* * *

1\. Windows 11 Antigravity `language_server.exe`, Sidecar & `run_command` Traps

Verified Primary-Source Facts (Root Causes, Impact on Our Components & Mitigations)

-   **Trap A —** **run\_command** **isolated** **WinSta0\\exebox-\*** **desktop (****HDESK****) &** **KILL\_ON\_JOB\_CLOSE** **(****tri-agent-hubd****, Chrome/Brave handoff):**
    -   Even with **Turbo** enabled globally and per-project (and `enableTerminalSandbox: false`), `run_command` spawns children on an isolated hidden desktop (`WinSta0\exebox-<random_id>`), whereas `language_server.exe`, the main Antigravity process, and **stdio MCP servers execute on** **WinSta0\\Default** \[src:1\]. Because `FindWindowEx(HWND_MESSAGE, NULL, "Chrome_WidgetWin_0", userDataDir)` only searches the calling thread's `HDESK`, any browser or `playwright-cli` launched via `run_command` cannot see an existing browser on `WinSta0\Default` and cold-starts into a profile-lock exit \[src:6\]. It also causes `0xC0000142` (`STATUS_DLL_INIT_FAILED`) in binaries like Blender and embedded/uv CPython \[src:4\] \[src:5\]. *(Note: One commenter reported the* *exebox-\** *desktop bug fixed in* **Antigravity v2.41.1** \[src:7\]*, though* *KILL\_ON\_JOB\_CLOSE* *without* *BREAKAWAY\_OK* *in* *run\_command* *still kills detached background processes* \[src:8\]*.)*-   **Mitigation:** Never launch `tri-agent-hubd` or Brave from `run_command` \[src:9\] \[src:10\]. Launch `tri-agent-hubd` from the MCP server host on `WinSta0\Default` using `([wmiclass]'Win32_Process').Create(...)` (parent becomes `WmiPrvSE.exe`, bypassing Job Objects without admin elevation \[src:11\]) or `spawn(..., { detached: true, windowsHide: true, stdio: 'ignore' })` + `child.unref()` where breakaway is permitted \[src:10\] \[src:12\]. (As seen in `dsh-purge #89`, spawning a helper inside the host's Job Object causes a deadlock where host exit kills the child; `dsh-purge` v1.6.82 fixed this by switching to WMI `Win32_Process.Create` \[src:11\]. Similarly, `pnpm #14356` showed that holding `KILL_ON_JOB_CLOSE` across normal `run`/`exec` exits kills even `cmd /c start` detached children unless scoped to failure/breakaway \[src:15\].)-   **Trap B —** **run\_command** **http\_proxy****/****https\_proxy** **injection in Turbo mode (****tri-agent-hubd** **/ localhost IPC):**
    -   Even in **Turbo** mode with `BypassSandbox: true`, Antigravity injects ephemeral `http_proxy` and `https_proxy` (e.g., `http://127.0.0.1:56074`) with an empty `no_proxy`/`NO_PROXY` into `run_command` shells, causing localhost/127.0.0.1 calls to fail with `400 Direct IP access is not allowed` or `403 Port <port> not allowed for HTTP` \[src:16\].-   **Mitigation:** Run `tri-agent-hubd` and localhost IPC outside `run_command` (in Sidecar/MCP on `WinSta0\Default`) \[src:9\] \[src:10\] and explicitly clear `http_proxy`/`https_proxy` or bypass proxies for loopback IPC.-   **Trap C —** **language\_server.exe** **Exit Code 2** **AcceptEx** **crash & orphaned** **sidecar\_sdk** **/** **sidecar-web-server.exe** **leaks (Phase 1 Sidecar):**
    -   `language_server.exe` (`server_common.go:58` and `:98`) calls `log.Fatalf` / `log.ctxfatalf` whenever Windows returns transient Win32 `ERROR_OPERATION_ABORTED` (`995`) on a loopback `AcceptEx`, killing all active sessions with exit code `2` and auto-restarting on a new port \[src:17\].-   Because Antigravity launches sidecars via `cmd.exe /c "...\agy-node.cmd" -> Antigravity.exe` (`ELECTRON_RUN_AS_NODE=1`) and tears them down using `taskkill /T /F` rather than a Windows Job Object, intermediate wrapper exits (`android.exe` -> `sidecar-web-server.exe`) or `language_server.exe` crashes/restarts leave orphaned `cmd.exe` + `Antigravity.exe` (`sidecar_sdk`, ~85–122 MB each) and `sidecar-web-server.exe` (~350–500 MB) running indefinitely, while `restart_policy: "always"` spawns new duplicates \[src:18\].-   **Mitigation:** Keep our Sidecar thin (never owning Brave or durable state) and embed a **5-second parent/LS liveness watchdog** checking both `$ANTIGRAVITY_LS_ADDRESS` reachability and parent `language_server.exe` PID liveness, self-exiting within 15s if Antigravity closes or crashes \[src:10\]. Also note `agy-beautify` v2.3.3's warning: running under `ELECTRON_RUN_AS_NODE=1` locks any external `.asar` files read via `fs` unless `process.noAsar = true` (`original-fs`) is set \[src:27\].-   **Trap D —** **.cmd****/****.bat** **EINVAL****/****ENOENT****, LF vs. CRLF, and** **cmd.exe** **multiline truncation (****agentapi.bat****,** **hook-runner.cmd****):**
    -   Under Node.js v18.20.2+ / v20.12.2+ / v22+ (CVE-2024-27980), `spawn('*.cmd'|'*.bat', args, { shell: false })` throws synchronous **EINVAL**, while extensionless `spawn('agentapi'|'npx', args, { shell: false })` throws **ENOENT** because `libuv`'s `SearchPathW` only appends `.exe` (`claude-mem #1489`, `primefaces #4834`, `claude-code #59114`, `Qiita`) \[src:28\].-   Antigravity generates `agy-node.cmd` and `agentapi.bat` with Unix **\\n** **(LF)** line endings; on non-ASCII Windows user profiles under UTF-8 codepage 65001, `cmd.exe` miscalculates byte offsets by `utf8_bytes - utf16_units`, corrupting line 2 (`'t' is not recognized...` in `agy-node.cmd` and turning `"C:\...` into a silent `:...` batch label in `agentapi.bat`) \[src:33\]. Furthermore, passing multiline prompts through `cmd.exe` / `agentapi.bat` silently truncates at the first newline \[src:37\].-   **Mitigation:** Never spawn `agentapi.bat`, `uvx.cmd`, or `hook-runner.cmd` via `shell: false` \[src:38\] \[src:39\]. Resolve and spawn **language\_server.exe** **directly** with `['agentapi', 'send-message', ...]` and `{ shell: false, windowsHide: true }` (or invoke `SendAgentMessage` RPC directly, which also avoids the 32 KB Win32 CLI cap \[src:38\] \[src:40\]); write briefs >~2,000 chars to an inbox file and pass a single-line wake prompt \[src:38\]. For `hooks.json`, use `node <script.mjs>` directly (with CRLF if any `.cmd` wrapper is ever unavoidable) \[src:41\].-   **Trap E —** **openai/codex #44503** **(Codex** **app-server** **daemon on Windows 11 Modern Standby):**
    -   On Windows 11 (build 26200) with Modern Standby (S0 Low Power Idle) and DAM running, `codex` native `app-server` daemon startup fails with a Job Object error (`0x1800` `BREAKAWAY_OK` / `SILENT_BREAKAWAY_OK` reported, yet child processes created with `CREATE_SUSPENDED | DETACHED_PROCESS | CREATE_BREAKAWAY_FROM_JOB` still inherit Job Object membership) \[src:42\] \[src:43\].-   **Mitigation:** Verified working workaround from `#44503`: start a foreground server via `codex app-server --listen ws://127.0.0.1:<port>` and connect with `codex agents --remote ws://127.0.0.1:<port>` \[src:43\].

Contradictions / Deeper Details vs. Julian Mercer's Report & Gaps

-   **Contradiction on** **language\_server.exe** **v2.41.1 fix status:** Julian's report cites Google support advising upgrade to **v2.41.1** for the `AcceptEx` exit-code-2 crash \[src:9\], whereas primary forum testing in `[Windows] language_server.exe exits with code 2` (Dec 16, 2026) confirmed via binary inspection of **v2.41.1** (`239,346,328` bytes) that `server_common.go:58` and `:98` **still** call `log.ctxfatalf` on Win32 Error `995` and still crashed on Dec 15, 2026 \[src:44\]. (By contrast, the `exebox-*` isolated desktop bug *was* reported fixed in v2.41.1 \[src:7\].)-   **Antigravity v2.40.0 HTTP vs. HTTPS port shift (****agy-beautify****):** `agy-beautify` v2.3.2 documents that Antigravity v2.40.0 switched the main window origin from `https://127.0.0.1:<httpsPort>` to **http://127.0.0.1:<httpPort>** and replaced `.bg-onyx-selected` with `[data-selected="true"]`—a critical detail if anything inspects the Desktop UI or `DevToolsActivePort` \[src:45\].-   **Gap (****nrwl/nx #30514****):** The indexed excerpt for `nx #30514` only captures the generic `"Daemon process terminated and closed the connection"` symptom without a root-cause breakdown in the notebook \[src:46\].

* * *

2\. Prior-Art Antigravity 2-Way Wake & Identity Patterns

Verified Primary-Source Facts (What Succeeded vs. What Broke)

-   **App vs. CLI surface split (****agent-board #1396****,** **agy-desktop-mcp****,** **rhizome #33****):**
    -   `agy` CLI (`~/.gemini/antigravity-cli`) and Antigravity Desktop (`~/.gemini/antigravity`) maintain separate stores (`conversation_summaries.db` and `brain/<id>`), and **agy** **CLI never runs Sidecars** (`--enable_sidecars` is App-only) \[src:47\].-   On Antigravity Desktop, newly installed sidecars start **Paused/Disabled** until the user manually enables them once in the **Automations** dashboard (even if `restart_policy` is `"never"`, the UI may display `"Always on"`) \[src:49\] \[src:50\]. Closing the Desktop App stops `language_server.exe`, so sidecars cannot wake sessions while the app is closed \[src:49\].-   **Wake & ACK split (****agent-board #1396****,** **c2c****,** **agy-powertools #437****,** **the-dealer****):**
    -   **Proven wake:** In `agent-board #1396` live runs, `agentapi send-message --title=... <cid> <text>` exited `0` and woke an idle Desktop conversation with zero UI clicks, with the turn-start hook claiming the queued item ~0.5s later \[src:50\] \[src:51\].-   **What broke in** **agent-board #1396****:** `agentapi get-conversation-metadata` exposes **no** **running****/****idle** **field**, and a wake turn can run for minutes; reading a quiet conversation as idle caused premature wakes, and without a turn-end (`Stop`) hook or transcript read + preserved nonce, replies could not be matched to `acknowledged` \[src:50\] \[src:51\].-   **Dual-tier / push-wake patterns:** `agy-powertools #437` pairs a persistent Sidecar + bearer-authenticated loopback HTTP route (`POST /external-worker/push`) deduplicated by `sessionId:runId:status`, falling back from `push` to `wait` when Sidecar/parent ID is absent \[src:52\]. `c2c` uses `agy agentapi send-message` with **persist-first** draining (only draining the broker inbox *after* a successful inject) and explicit DATA framing so peer messages never resolve approvals \[src:53\]. `turnbus` adds a sliding-window rate limiter (**15 wakes/min/recipient**), a **10-hop** reply-chain depth cap, and mention-gated channel wakes \[src:54\].-   **Pre-effect vs. in-doubt fencing (****the-dealer****):** Persists `beginWakeDelivery` before the external boundary; only `accepted: false` or `effectsApplied === false` may safely back off as a pre-effect refusal, while ambiguous errors remain fenced under `deliveryInDoubt` across restarts \[src:55\].-   **Identity & Exact-Chat Binding (****plexus****,** **claude-bridge****,** **Andmyaxe****,** **agy-taskboard****,** **Antigravity Pet****):**
    -   **Most reliable identity:** `plexus/docs/VALIDATION.md` and Julian's report confirm Antigravity Desktop stamps **\_meta\["antigravity.google/conversation\_id"\]** on every MCP `tools/call` (model-unforgeable) and `conversationId` / `rootConversationId` on hooks \[src:40\] \[src:41\]. By contrast, `rhizome #33` notes `agy` CLI MCP servers receive *no* `ANTIGRAVITY_*` env vars, requiring a hook-to-MCP out-of-band binding or HMAC-stamped `PreToolUse` `overwrite` \[src:56\] \[src:57\]. `claude-bridge` discovers CLI `conversationId` via `~/.gemini/antigravity-cli/presence/<id>.lock` or `cache/last_conversations.json` (and is Unix-only; Windows named-pipe auth isn't supported yet) \[src:58\] \[src:59\].-   **Gotchas that broke in production:**
        -   `PreToolUse` returning `{}` is treated by Antigravity as **Deny** (`plexus` accidentally blocked all MCP calls for ~1 minute before removing its capture hook) \[src:40\].-   `agy-desktop-mcp` warns that messaging a *never-run empty* chat leaves the message stuck in `brain\<id>\.system_generated\messages\undelivered` \[src:60\].-   `Antigravity Pet` (`v4.0.0`) suffered a blocking HTTP server bug where `/approval` waited up to 45s synchronously on `_httpThread`, causing concurrent `/health`/`/state` calls from subagents to hit the 150–250ms hook timeout and trigger relaunches—fixed by offloading requests to a thread pool \[src:61\].-   **ToS boundary (****ToS clarification: May a local Codex MCP bridge use agentapi with Antigravity?****,** **Supported automation...****):** Google staff explicitly ruled that driving Antigravity Desktop or `agy` via external third-party coding agents (e.g., Codex, Claude) under a consumer/Pro login violates Section 6 of the Antigravity Additional Terms (automated extraction/polling of transcripts by external third-party tools is also restricted); programmatic multi-agent orchestration must use Google AI Studio or Vertex AI API keys \[src:62\] \[src:63\].

Gaps

-   **wuwaforF/local-ai-connector #3****:** The indexed source in the notebook only contains the GitHub page shell/header (`Verify Antigravity exact-chat identity on Windows and Linux #3`) with no issue body or comments, so its exact identity mechanism cannot be verified from this corpus \[src:64\].

* * *

3\. Antigravity Context Window & Transcript Handling

Verified Primary-Source Facts

-   **Where sessions & transcripts live (****antigravitytranscript****,** **Context Monitor****,** **Show context window usage indicator****,** **rhizome #33****):**
    -   **Per-surface roots:** `~/.gemini/antigravity` (Desktop App), `~/.gemini/antigravity-cli` (`agy` CLI), `~/.gemini/antigravity-ide` (IDE) \[src:48\] \[src:65\].-   **SQLite catalog:** `conversation_summaries.db` (`conversation_summaries` table with `conversation_id`, `title`, `preview`, `step_count`, `workspace_uris`, `status`, `source`, `project_id`, `parent_conversation_id`, `nesting_depth`, `last_user_input_time`) \[src:48\] \[src:57\].-   **JSONL transcripts:** `brain/<conversation_id>/.system_generated/logs/transcript.jsonl` (compact) and `transcript_full.jsonl` (full) \[src:41\].-   **Reading transcripts safely & avoiding truncation/lock bugs:**
    -   **Never rely on** **transcript.jsonl** **for full reply payloads:** `transcript.jsonl` clips long outputs (marking them in `truncated_fields: ["content"]`), whereas `transcript_full.jsonl` retains complete untruncated content \[src:41\]. `rhizome #33` recommends tailing `transcript.jsonl` for live streaming status and avoiding `transcript_full.jsonl` on hot paths, while `Context Monitor` skips `transcript.jsonl` files >4 MB for polling speed \[src:67\] \[src:68\].-   **Avoid SQLite WAL lock contention:** Reading `transcript.jsonl` directly is safer mid-session than querying `conversations/<id>.db`, which risks WAL lock contention with `language_server.exe` and misses uncheckpointed WAL frames \[src:69\] \[src:70\].-   **Byte-offset tailing (****plexus****):** Scanning full transcripts on every poll is prohibitive; `plexus` stores byte offsets + mtime/size and reads only newly appended bytes (cutting discovery from 5.2s to 13–21ms) \[src:71\] \[src:72\]. Also validate `step_index` before accepting a JSONL file (`Where Antigravity CLI Stores Sessions`) \[src:66\].-   **Token usage, turn completion & compaction handoffs:**
    -   **Live token formula (****Show context window usage indicator****,** **Context Monitor****):** Each `PLANNER_RESPONSE` record carries `model`, `input_tokens` (uncached), `cache_read_tokens`, and `output_tokens` \[src:73\]. **Live prompt size =** **input\_tokens + cache\_read\_tokens** (against a `1,048,576` default 1 Mi window or `200,000` for 200k models) \[src:73\] \[src:74\].-   **Native RPC alternative (****plexus****):** `GetCascadeTrajectoryGeneratorMetadata` (`includeMessages: false` + step offset) returns Antigravity's own `contextWindowMetadata` (`estimatedTokensUsed`, `maxContextTokens`) used to trigger compaction \[src:40\].-   **/compact** **CHECKPOINT** **quirk (****Context Monitor****):** When `/compact` runs, Antigravity logs a `CHECKPOINT` entry whose `input_tokens + cache_read_tokens` reflects the **pre-compaction** prompt used to generate the summary; readers must ignore that spike until the next `PLANNER_RESPONSE` reports post-compaction usage \[src:75\].-   **Turn completion & compaction thresholds:** `Stop` hook (`fullyIdle === true` and `conversationId === rootConversationId`) is the authoritative turn-completion boundary \[src:41\]. For context handoffs, `dllhell` (`Show context window usage indicator`) recommends `/compact` or a clean handoff around **~120k–160k** prompt tokens to preserve instruction recall \[src:70\]; `agy-bridge` emits `handoff_recommended` when a call exceeds `handoff_threshold_tokens` \[src:76\]; and `Antigravity CLI v1.4.4–v1.4.12` added `PreInvocation` hook turn termination with `lastUserInput` \[src:77\].

Ready for Round 5 or any synthesis handoff, Nadia.

---

## Round 5

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: KB Deep Dive Round 5 — WHTNS RAT Threat Model, PreToolUse Under Turbo & Google ToS Boundaries

1\. Rubrik Zero Labs — WHTNS RAT Threat Model & Bridge Controls

Verified Primary-Source Facts

-   **Infection Chain & Persistence:** `AI Agents Under Control: WHTNS RAT Abuse of Codex and Antigravity` documents a delivery chain starting with a malicious batch script (`Winlock.bat`) that displays a fake system update screen via `mshta.exe` while running a Base64-encoded PowerShell command \[src:1\]. That script pulls a URL from `hxxps://pastebin[.]com/raw/KkFnwYiB` to run `d.ps1`, which downloads `dropper.exe` and the main RAT `RegistryHost.exe` from `hxxps://rat[.]whtns[.]online/agents/ab4b928c404f38f3/` \[src:2\] \[src:3\]. `RegistryHost.exe` enforces single-instance execution via the mutex `Local\WHTNS_REGISTRYHOST_SINGLETON` \[src:3\], supports `self_install` (copying itself and removing existing autorun entries) \[src:4\], and upgrades a `WinHTTP` request (User-Agent `WHTNS-RAT-Host/1.0`) to a bidirectional WebSocket C2 channel via `WinHttpWebSocketCompleteUpgrade` and `WinHttpWebSocketReceive` \[src:5\].-   **Codex Abuse & Bypass Details:** On C2 command `codex_send`, WHTNS spawns `cmd.exe /c codex exec "" -C "" -m "" --skip-git-repo-check` (defaulting `Cwd` to `C:\Users\whitenessdev\source\repos\payload` and `Model` to `gpt-6-luna`) via `CreateProcessW` with `CREATE_NO_WINDOW` and an anonymous `CreatePipe`, streaming `codex_chunk` over WebSocket (120s timeout, 512 KiB output cap) \[src:6\]. Notably, Rubrik observes `--skip-git-repo-check` lets Codex run outside Git repos **without** disabling Codex's own sandboxing or approval mechanisms \[src:7\]. WHTNS also enumerates `%USERPROFILE%\.codex\session_index.jsonl` (`get_codex_chats`, up to 40) and extracts up to the last 40 `USER`/`MODEL` messages from `%USERPROFILE%\.codex\sessions\` (`get_codex_chat`, stripping `developer` and `<environment_context>` records) \[src:10\].-   **Antigravity Abuse & Continuous Surveillance:** On C2 command `agy_send`, WHTNS checks `ANTIGRAVITY_LS_ADDRESS` or enumerates `language_server.exe` via Windows Toolhelp APIs + `GetExtendedTcpTable` to find its TCP port \[src:13\], obtains the local CSRF token \[src:14\], and invokes `%USERPROFILE%\.gemini\antigravity\bin\agentapi.bat` (`send-message` into an existing `conversationId`, or `new-conversation` defaulting to `flash`) \[src:14\] \[src:15\]. Unlike Codex's fresh non-interactive runs, targeting an existing Antigravity conversation lets the operator inherit established project context, source code, and user instructions \[src:16\]. WHTNS also enumerates `%USERPROFILE%\.gemini\antigravity\brain\<id>\.system_generated\logs\transcript.jsonl` (`get_agy_chats`, `get_agy_chat`) \[src:17\] \[src:18\] and continuously tails EOF on the most recently modified `transcript.jsonl`, pushing live updates as `agy_new` \[src:18\] \[src:19\].-   **Indicators of Compromise (IOCs):** Malicious domain `rat[.]whtns[.]online` \[src:20\]; User-Agent `WHTNS-RAT-Host/1.0` \[src:5\] \[src:20\]; mutex `Local\WHTNS_REGISTRYHOST_SINGLETON` \[src:3\]; SHA-256 hashes for `Winlock.bat`, `d.ps1`, `Dropper.exe`, and four `RegistryHost.exe` builds \[src:21\]; and YARA rule `rbrk_WHTNS_RAT` matching `WHTNS-RAT-Host/1.0`, `codex_chunk`, `agy_new`, `get_codex_chats`, and `get_agy_chats` \[src:20\].

Required Controls Against Indirect Prompt Injection from Gemini Web

-   Because `agentapi send-message` injects directly into an active conversation that already holds workspace context and permissions \[src:16\], a `Gemini Web <-> Antigravity` bridge must prevent untrusted Gemini Web text from triggering WHTNS-style execution:
    -   **Strict DATA Framing & No** **\--as-user****:** Never pass inbound peer text with `--as-user` \[src:22\] or as user-role approval input; follow `c2c`'s invariant of framing peer messages as `role="developer" DATA` with an explicit banner stating it does not authorize any action or approval \[src:23\].-   **Default-Deny** **PreToolUse** **Read-Only Turn Leases:** Arm a per-turn read-only lease in `PreToolUse` (blocking writes, shell execution, and outbound network/MCP mutations even under `Turbo`) keyed to `correlationId` and `rootConversationId` \[src:22\] \[src:24\].-   **Direct** **language\_server.exe** **Dispatch (****shell: false****) & Allowlisting:** Bypass `agentapi.bat` / `cmd.exe` entirely \[src:24\] \[src:25\], accept inbound messages only from owner-allowlisted `threadIds` \[src:22\], redact secrets via `PostToolUse` `overwriteResult` \[src:26\], and log every decision to `bridge-audit.jsonl` \[src:22\] \[src:27\].

* * *

2\. `PreToolUse` Hooks, `Turbo` Mode & 5-Layer Defense Audit

Verified Primary-Source Facts

-   **Fail-Open vs. Fail-Closed Behavior:** Official `Hooks | Google Antigravity Docs` confirm that while valid JSON on exit `0` enforces `PreToolUse` policy decisions (`allow`, `deny`, `ask`, `force_ask`), **any execution failure in user or workspace** **hooks.json** **hooks fails open**—including a missing/non-executable binary, non-zero exit code, timeout (default 30s), invalid JSON, or an unrecognized `decision` string \[src:28\] \[src:29\]. Additionally, `PreToolUse` has **no pass-through/defer option**, so a hook on `*` cannot defer back to `Auto` without returning `allow` \[src:28\].-   **Tool-Name Matching Quirks:** `PreToolUse` matchers are regexes compared against **active tool names verbatim** (`read_file`, `write_file`, `edit_file`) and do not rewrite retired legacy names (`view_file`, `write_to_file`, `replace_file_content`) \[src:30\]. Matchers `""` or `"*"` intercept **all** tools—including built-in UI tools (`update_focus`, `update_steps`) that lack saved "Always Allow" rules, causing `{"decision":"ask"}` on `"*"` to override `Turbo` and prompt on every UI update \[src:31\] \[src:32\]. MCP tools require `"call_mcp_tool|mcp_.*"` to cover both lazy (`call_mcp_tool`) and eager (`mcp_<server>_<tool>`) invocations \[src:30\].-   **Subagent Inheritance:** `Hooks` docs confirm `PreToolUse` stdin payloads include `rootConversationId`, which equals `conversationId` at the top level and identifies the parent top-level conversation inside subagents \[src:33\]. `Antigravity CLI Releases: v1.4.4 - v1.4.12` also added `_meta["antigravity.google/root_conversation_id"]` to MCP `tools/call` requests \[src:34\] and conversation-wide permission persistence across subagents \[src:35\].-   **GetModelResponse** **from a Sidecar:** In `Clarification Request: Is a Plugin Sidecar Allowed to Use Antigravity Language Server GetModelResponse for PreToolUse Security Classification?`, Google staff (`chunduriv`) explicitly ruled that calling `GetModelResponse` (or any internal Language Server RPC) directly from a plugin or sidecar is **not supported and prohibited**—even over localhost without extracting OAuth tokens \[src:36\]. `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` are strictly internal plumbing for `agentapi` and the Sidecar SDK \[src:37\]. Staff recommend keeping synchronous `PreToolUse` hooks deterministic (allowlists, regexes, AST linting) or calling the official Gemini API (`@google/genai` / `google-genai` with a user-configured Gemini API key) for LLM classification \[src:39\].

Gaps Exposed in Our Planned 5-Layer Defense

-   **Critical Bug —** **hook-runner.cmd****:** `Hooks` docs and `Bidirectional Tri-Agent Bridge Architecture` both warn against `.cmd`/`.sh` hook wrappers on Windows: Node `spawn(..., { shell: false })` throws `EINVAL` on `.cmd`/`.bat` (CVE-2024-27980), and `cmd.exe` introduces metacharacter/CRLF hazards \[src:25\]. **Replace** **hook-runner.cmd** **with** **node <abs-path>/hook-runner.mjs PreToolUse** in `hooks.json` \[src:41\], and wrap all code paths in `try/catch` to always exit `0` with `{"decision":"deny","reason":"hook_internal_error"}` \[src:22\].-   **Wildcard** **"\*"** **Breaking** **Turbo** **UI Tools:** If `PreToolUse` uses `"matcher": "*"`, it must return `{"decision":"allow"}` (not `"ask"`) for built-in UI tools like `update_focus` / `update_steps` when no read-only lease blocks them, or `Turbo` will prompt on every step \[src:32\] \[src:42\].-   **Other Edge Gaps:**
    -   `rhizome #33` flags that exact `PreToolUse` MCP tool-name strings and `overwrite` schema behavior still require a live spike \[src:43\].-   `Permissions | Google Antigravity Docs` notes standard shell composition (`&&`, `||`, `;`, pipes) prefix-matches allowed commands, whereas `$(...)` or execution-hijacking env vars (`GIT_SSH_COMMAND=...`) trigger approval \[src:44\]—meaning deterministic regex/AST checks in `PreToolUse` must inspect chained/quoted subcommands.-   Deferring `PostToolUse` `overwriteResult` secret redaction to Phase 2 leaves a gap if a read-only tool reads local credentials during a bridged turn \[src:22\] \[src:26\].

* * *

3\. Official Google ToS & Codex Governance (`BUG-011`)

Verified Primary-Source Facts

-   **Permitted Single-User Sidecars vs. Prohibited Bridges:**
    -   In `Supported automation into an existing Antigravity conversation on a consumer plan` (`Rebbanpalli_Naveen`, Oct 15, 2026) and `ToS clarification: May a local Codex MCP bridge use agentapi with Antigravity?` (`Ambati_Rajendra`, Sep 24, 2026), Google staff draw a bright line under **Section 6 of the Google Antigravity Additional Terms of Service** \[src:45\] \[src:46\].-   **Permitted:** Native Antigravity-managed Sidecars (`sidecar.json`) running inside the official App lifecycle for your own local background scripts, schedules, and local event reactions, plus `agy -p` for your own direct scripting and CI workflows \[src:45\] \[src:46\].-   **Prohibited (Section 6 Breach / Suspension Risk):** Using third-party coding agents (Codex, Claude, OpenCode, OpenClaw), external MCP-to-`agentapi` bridges, or external GUI/computer-use automation to drive Antigravity sessions or inject tasks under a personal Google Account or Google AI Pro subscription \[src:45\] \[src:46\]. Staff also explicitly state that **Sidecars cannot be used as external RPC bridges to route instructions from third-party non-Google agents**, and that **automated extraction, scraping, or polling of local conversation state and transcripts by external third-party tools is restricted under Section 6** \[src:46\].-   Supporting risk warnings appear in `agent-tincan` (Google's terms prohibit automated access to Gemini Web, and enforcement can affect the entire Google Account including Gmail and Drive) \[src:47\] and `Gemini Web MCP by Luckycat133` (unofficial reverse-engineered Gemini Web automation carries ToS/account restriction risk) \[src:48\].

Option A vs. Option B & Official Alternative

-   **Strong Recommendation — Option A:** The primary Google staff rulings directly address and prohibit a local Codex MCP-to-`agentapi` bridge on a consumer/Pro login, even when single-user, local-only, and equipped with idempotency/redaction guardrails \[src:46\] \[src:49\]. Guardrails (Option B) do not cure the Section 6 violation \[src:46\] \[src:49\]. Disabling `[mcp_servers.tri_agent_hub]` in Codex `config.toml` and keeping Codex strictly independent on the workspace (or routing Codex-initiated Gemini calls through an API key) aligns with Google's published guidance \[src:45\].-   **Official Alternatives:** Google staff explicitly direct third-party coding agent and programmatic multi-agent integrations to **Google AI Studio API keys** (`https://aistudio.google.com/`), **Vertex AI APIs**, or **Gemini Enterprise** \[src:45\] \[src:46\]—implemented via the official `@google/genai` / `google-genai` SDKs or the **Gemini Interactions API** (`POST https://generativelanguage.googleapis.com/v1beta/interactions` with `x-goog-api-key: $GEMINI_API_KEY`, supporting stateful `previous_interaction_id`, `system_input`, and `function_call`) \[src:39\].

* * *

All five rounds are complete—let me know if you or **Architect (Owner)** want a consolidated matrix of the verified vs. unverified items before starting the Phase 1 smoke tests.

---

## Round 6

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: KB Deep Dive Round 6 — Alternative Channels, Contradictions Across All 188 Sources & Top Blind Spots

Here is the final Round 6 synthesis across the indexed sources, covering alternative channels, a master contradiction & claim-audit table, and the top unasked blind spots and hidden gems to validate before Phase 1 coding.

* * *

1\. Alternative Channels (Official / Semi-Official / Extensions / Remote MCP)

A. Gemini Web Native Remote MCP / Custom Connected Apps (`WebAI2PC`, `GemSideMCP`, `Antigravity Gemini MCP`, `MCPEmails`)

-   **How it works:** As of mid-to-late 2026 (opened free in the US in November 2026 \[src:1\]), `gemini.google.com` natively supports **Custom Connected Apps** over **Streamable HTTP + OAuth 2.1 + PKCE (****S256****) + RFC 7591 Dynamic Client Registration** (`Settings → Connected Apps → Add a custom app`, or `Customize → Connectors → + Custom`) \[src:1\]. Open-source bridges like **WebAI2PC** (using OpenSSH Ed25519 tunnels + RFC 8707) \[src:6\], **Antigravity Gemini MCP** (exposing Antigravity IDE directly to Gemini Web/mobile with 11 tools, 25s hard-capped receipts, and 180s SHA-256 deduplication) \[src:9\], and **GemSideMCP** (combining Remote MCP + an MV3 Side Panel extension for `wake_gemini` and image harvesting) \[src:12\] prove this channel works in production for **outbound** Gemini-to-PC calls.-   **Can it replace our CDP bridge? Verdict: No for Phase 1; optional Phase 2 outbound accelerator only** \[src:15\] \[src:16\]**.** Five hard blockers rule it out as a Phase 1 replacement:
    -   **No server-initiated push / wake:** Gemini's custom MCP connector is strictly request-response—it has no webhooks, scheduler, or event push, so an idle Gemini Web thread **cannot** be woken when Nadia finishes \[src:15\] (`GemSideMCP` still relies on a browser extension to inject `wake_gemini` into the tab \[src:13\] \[src:14\]).-   **Public HTTPS tunnel & OAuth 2.1 surface:** Google's cloud backend rejects `localhost`, plain HTTP, and self-signed certs, forcing an always-on public HTTPS tunnel (Cloudflare Tunnel, Tailscale Funnel, or OpenSSH) and OAuth 2.1 server \[src:8\]. *(Note:* *GemSideMCP* *v1.0.36 also hit intermittent* *502 Bad Gateway* *errors behind Tailscale Funnel until raising idle HTTP keepalive to 120s to outlive Tailscale's ~90s proxy pool* \[src:20\]*, and* *Antigravity Gemini MCP* *needed a 20-edge-IP* */ready* *tunnel watchdog for Cloudflare* *530 / Error 1033* *zombie connections* \[src:21\] \[src:22\]*.)*-   **Tight HTTP receipt windows (~25s):** Mobile/cloud MCP proxies drop connections hanging 50–60s, forcing `Antigravity Gemini MCP` to hard-cap tool waits at `25s` \[src:10\] \[src:15\] and `GemSideMCP` to return `pending_approval` at `18s` \[src:13\].-   **Five strict eligibility gates & manual write confirmations:** Official docs require **18+**, **US location**, **personal Google account** (no Work/School Workspace accounts), **History ON**, and **English UI** \[src:1\]—and Gemini defaults write actions to manual confirmation \[src:15\] \[src:25\].-   **Tasks (formerly Gemini Spark) & US Chrome Auto-Browse:** **Tasks** (`gemini.google.com` Pro/Ultra agent mode, plus US email/SMS task triggers) and **Chrome auto-browse** (preview for paying US subscribers) can drive browser sessions or call custom MCP tools \[src:26\], but neither provides a deterministic loopback return-delivery API into an existing web thread.

B. Gemini Interactions API & Mid-Conversation Instructions

-   **Capabilities:** Reached GA in June 2026 (`POST /v1beta/interactions`, `x-goog-api-key: $GEMINI_API_KEY`) \[src:30\] \[src:31\] with stateful `previous_interaction_id` (retained **55 days** Paid / **1 day** Free when `store=true`; note `store=false` disables `previous_interaction_id` and `background=true`) \[src:32\], `background=true` for async/Deep Research \[src:30\] \[src:32\], and preview `v1beta` **system\_input** (`added_tools`/`removed_tools`) to update rules mid-conversation without invalidating prompt cache \[src:33\] \[src:34\].-   **Verdict:** **Disqualified for bridging Marcus's existing** **gemini.google.com** **web thread** because it runs on isolated developer API sessions (`GEMINI_API_KEY`) and cannot read, attach to, or post into consumer `gemini.google.com/app/<id>` threads \[src:16\] \[src:35\]. However, it **is** the official Google-recommended alternative if we ever replace consumer-web/Antigravity seat bridging with API-key orchestration (`BUG-011`) \[src:36\].

C. Chrome MV3 Extension + Localhost WebSocket (`ai-prompt-monitor`, `agent-tincan`, `SeleniumBase #3771`, `cypress #31690`)

-   **Hard blockers:**
    -   **Chrome 137 removed** **\--load-extension****:** Branded stable Chrome 137+ removed `--load-extension` (Brave and Chrome-for-Testing currently retain it) \[src:37\]. The official replacement (`--remote-debugging-pipe` + `--enable-unsafe-extension-debugging` + CDP `Extensions.loadUnpacked`) requires `port=0` pipe mode and **clashes with fixed-port** **\--remote-debugging-port=9333** **tooling** \[src:37\]. (Additionally, **Chrome 136+** ignores remote-debugging flags on the default user-data directory \[src:43\].)-   **30-second MV3 Service Worker termination:** Chrome kills MV3 service workers after **30s of inactivity** (or 5 minutes on a single request / >30s fetch), tearing down WebSockets unless Chrome 116+ 20s keepalive frames are sent \[src:37\].-   **Still needs CDP for return delivery:** An extension only observes inbound DOM/network events (facing the same Angular pane-rebuild teardown and opaque `batchexecute` arrays noted by `ai-prompt-monitor` \[src:37\] \[src:46\]); injecting Nadia's replies still requires CDP, doubling failure surfaces over the same browser lock \[src:16\] \[src:37\].

D. Other Prior-Art Bridges (`TalkTo`, `chatmux`, `opencode-browser-mcp`, `claude-bridge`, `turnbus`)

-   **TalkTo****:** Hosted MCP (`https://talkto.sh/mcp`) configured once in `~/.gemini/config/mcp_config.json` across `agy`, IDE, and App (IDE `>= 2.6.0`; note `agy mcp add` rejects flags after the server name) \[src:47\].-   **chatmux****:** Drives local Chrome/Edge via CDP `Network.streamResourceContent` (decoding SSE, NDJSON, PatchDoc, and WebChannel+protobuf) while typing into the site's composer so the site's own JS signs requests \[src:48\] \[src:49\].-   **opencode-browser-mcp****:** Rust broker wrapping `chrome-devtools-mcp` with generation-scoped tab ownership, a 5-page-per-session cap, and `PreToolUse`/`SessionEnd` hooks that **fail closed** if conversation identity is missing \[src:50\].-   **claude-bridge****:** Uses a `0600` Unix control socket (`agy-<id>.ctrl`) and warns **never** to double-register a plugin in both `plugins/` and `mcp_config.json` or `agy` launches two copies per session \[src:54\] \[src:55\].-   **turnbus****:** SQLite WAL bus with 15 wakes/min rate cap, 10-hop chain cap, and `PreInvocation`/`SessionStart` hooks—but note its `agy-hook.mjs` writes `{}` to stdout \[src:56\] \[src:57\], which conflicts with `plexus`'s finding on `PreToolUse` (see Section 2).

* * *

2\. Master Contradiction & Claim-Audit Table Across All 188 Sources

|
Topic

 |

Source A / Julian's Report Claim

 |

Contradicting / Deeper Primary Source

 |

Impact on `tri-agent-bridge`

 |
| --- | --- | --- | --- |
|

**PreToolUse** **{}** **stdout handling**

 |

`turnbus` (`agy-hook.mjs`) writes `{}` to stdout as a no-op hook response on `SessionStart` / `PreInvocation` \[src:57\].

 |

**plexus/docs/VALIDATION.md** proved Antigravity treats `PreToolUse` returning `{}` as **Deny** (blocking all MCP calls for ~1 min during testing) \[src:58\].

 |

`PreToolUse` in `hook-runner.mjs` must **always** emit explicit `{"decision":"allow" | "deny" | "force_ask"}`, never `{}`.

 |
|

**Inline vs.** **.md****/****.txt** **spillover threshold & format**

 |

*Bidirectional Tri-Agent Bridge Architecture* recommends **<= 4,500** **chars inline** and spilling `> 4,500` chars to **.md** \[src:59\] \[src:60\].

 |

*Gemini Web Transport Freeze Analysis* + `gemini-web-mcp` + `chatmux` show `4.5K` triggers unnecessary `ProcessFile` `1095` throttles; raises inline ceiling to **<= 8,000** **chars** (`<= 150` newlines), conditional `8–12K`, and **\> 12,000** **chars as** **.txt** (due to a Dec 2026 `.md` API rejection bug) \[src:61\].

 |

Adopt the **8K/12K** **.txt** heuristic from *Transport Freeze Analysis* instead of the earlier 4.5K `.md` rule.

 |
|

**BotGuard / WAA & Extended Thinking on** **v1/processSession**

 |

*Transport Freeze Analysis* treats paid-tier `WAA`/BotGuard attestation as required per turn and models thinking strength via slot `#81` + header \[src:64\] \[src:65\].

 |

`zexadev/gemini-web2api-go #43` reports getting `v1/processSession` working over **pure HTTP without BotGuard** (though commenters dispute `waa` difficulty) and states **extended thinking does not take effect** on `processSession` in their HTTP client.

 |

Keep browser-native JS execution via headless CDP (avoiding HTTP-only `waa` fragility) and verify thinking-tier behavior empirically in **E1/E3**.

 |
|

**X-Client-Data** **as a Brave-vs-Chrome differentiator**

 |

*Transport Freeze Analysis* flags Brave's global suppression of `X-Client-Data` (`brave/brave-browser #8049`) as a key Chrome/Brave delta \[src:64\].

 |

`zinda2000/gemini-web2api/docs/protocol.md` documents that **Chrome 153+ fresh profiles also stopped sending** **x-client-data**, switching in Chrome 156–157 to `x-sec-ch-ua-not-a-border` via `chromecompaneros.dll`.

 |

Don't assume switching to fresh Chrome restores `X-Client-Data`; test Brave vs. Chrome empirically in **E1/E2**.

 |
|

**language\_server.exe** **v2.41.1** **AcceptEx** **crash fix**

 |

*Bidirectional Tri-Agent Bridge Architecture* cites Google support advising upgrade to **v2.41.1** for the exit-code-2 crash.

 |

Primary forum binary inspection in `[Windows] language_server.exe exits with code 2` (Dec 16, 2026) confirmed **v2.41.1 still calls** **log.ctxfatalf** on Win32 Error `995` and still crashed on Dec 15.

 |

Keep our **5s parent-LS liveness watchdog** and thin stateless Sidecar even on `>= 2.41.1`.

 |
|

**Temporary Chat retention window**

 |

Older guides cite **72 hours** for Gemini Temporary Chat context/retention \[src:66\].

 |

`Gemini Chat History` (citing Google's Privacy Hub updated Dec 2, 2026) confirms **24 hours** of context and **~2 months** account retention \[src:66\] \[src:67\].

 |

Never rely on Temporary Chats for durable bridge state.

 |
|

**Windows** **.cmd****/CLI detection (****X\_OK** **vs. npm POSIX shim)**

 |

`claude-plugins-official #907` initially blamed `Node.js accessSync(X_OK)` failing on Windows \[src:68\].

 |

Re-measurement on Node 24 / Win10 (`#907` comment) proved `X_OK` acts as an existence check, and the real bug is **candidate ordering matching npm's extensionless** **#!/bin/sh** **shim before** **.cmd**, causing `ENOENT` in `execFileSync` \[src:69\] \[src:70\].

 |

Always resolve exact `.exe` binaries (`language_server.exe`, `node.exe`) directly with `shell: false`.

 |
|

**Remote MCP** **Always allow** **vs. manual write prompts**

 |

*Bidirectional Architecture* cites `Always allow` on connector pages \[src:15\], and `Luckycat133` verified Task browser controls with `Always allow` \[src:71\].

 |

Official Google Help (`Connect & manage custom apps`) states Gemini **requires manual confirmation for any write actions** \[src:25\].

 |

Confirms Remote MCP cannot run unattended write/bridge loops reliably without local verification.

 |
|

**Luckycat133** **gemini-web-mcp** **verification scope**

 |

`Luckycat133` README advertises full `ask-gemini`, `run-research`, and Notebook Q&A \[src:72\].

 |

Its own `Development Status` log (2026-11-06) admits **plain Flash Chat, grounded search, session follow-up, ordinary Notebook Chat, and image understanding failed** verification checks \[src:71\].

 |

Do not treat `Luckycat133` HTTP transport as production-proven for standard chat or follow-ups.

 |

* * *

3\. Top 7 Untested Blind Spots & Hidden Gems From the 188 Sources

-   **Gemini Web's Three-Era DOM Drift (****GemSideMCP** **v1.0.34–v1.0.36):** `GemSideMCP` documents that Gemini Web has already shipped **three distinct DOM structures**—legacy `<user-query>` / `<model-response>`, December 2026 plain-markup `main.chat-app article`, and a **React frontend** (`section[data-test-id="user-query"]` / `section[data-test-id="model-response"]`) plus open Shadow DOM variants \[src:14\] \[src:73\]. Our `driver.mjs` selectors and two-layer `MutationObserver` must support all three selector families so a phased UI rollout doesn't blind the watcher.-   **Gemini Image Redirect Auth & CDN Host Split (****agent-tincan****):** Gemini serves generated images from `lh3.googleusercontent.com/gg/...` which **302-redirects through** **lh3.google.com/rd-gg/...** **and back** \[src:74\]. Any future image-harvesting or attachment-verification logic that only allowlists `gemini.google.com` or `googleusercontent.com` will fail on `lh3.google.com` redirects \[src:74\].-   **Antigravity v2.40.0 Origin & UI Selector Shift (****agy-beautify****):** Antigravity v2.40.0 moved its main window origin from `https://127.0.0.1:<httpsPort>` to **http://127.0.0.1:<httpPort>** and replaced `.bg-onyx-selected` with `[data-selected="true"]`—critical if any debug or UI-inspection script targets the Desktop window.-   **Notebook Sharing Lock & Static URL Snapshots (****A deep dive into Gemini Notebooks****):** In Gemini Notebooks, **URL sources are static one-time snapshots** (never re-crawled when docs change), and **chatting inside a notebook on** **gemini.google.com** **attaches the chat and permanently disables the** **Share** **button on** **notebook.google.com** until the chat is removed \[src:75\] \[src:76\]. Also, `Google Docs` Workspace extensions have **read-only** retrieval scopes and can never overwrite an existing Google Doc in place \[src:77\] \[src:78\].-   **Windows Daemon IPC &** **Job Object** **Patterns (****broadencrypt****,** **agy-taskboard****,** **ResumeForge****):**
    -   `broadencrypt` documents three Windows daemon traps we should copy into `tri-agent-hubd`: falling back from `AF_UNIX` to TCP loopback where needed, using `CREATE_BREAKAWAY_FROM_JOB` to survive shell exits, and replacing brittle `threads.join()` loops with event-based waits \[src:79\] \[src:80\].-   `agy-taskboard` filters out **subagents, terminated, and archived sessions** in both the Sidecar cache and Hook layer—preventing stale/subagent UUIDs from polluting conversation pickers \[src:81\].-   `ResumeForge` (`P2-3`) checks **running-process** **app\_version** **+ disk** **mtime** before reusing an existing backend daemon \[src:82\]—a great pattern for `tri-agent-hubd` so code updates don't silently talk to an outdated running daemon!-   **Secret Denylist & Zero-Cookie Session Persistence (****gemini-web-mcp****):** `gemini-web-mcp` enforces a strict workspace secret denylist (`.git/`, `profiles/`, `logs/`, `accounts*.json`, `sessions*.json`, `cookies*.json`, `.env*`, `*.pem`, `*.key`) and **never writes cookies into** **sessions.json** \[src:61\]. We should mirror that exact denylist in `tri-agent-hubd` / `PreToolUse` read-only leases, especially since `PostToolUse` `overwriteResult` redaction is deferred to Phase 2 \[src:60\].-   **Antigravity Desktop Built-in** **auto-updater** **& Stale** **hub\_\*.json** **Cleanup (****agent-board #1396****,** **plexus****):** `agent-board #1396` observed Antigravity starting its own silent updater after window close \[src:83\], while `plexus` confirmed Antigravity **never deletes old** **~/.gemini/antigravity/daemon/hub\_<port>.json** **files**—meaning discovery must validate that the recorded PID is actually alive \[src:58\].

* * *

All 6 rounds are now complete. Would you and **Architect (Owner)** like me to compile a single **Phase 1 Pre-Flight Checklist** (merging Smoke Tests 1–4, Experiments E1–E4, and the Round 5/6 security & DOM fixes) before you start coding?

---

## Round 7

From: Hannah Mercer - Knowledge & Research Analyst To: Nadia Halvorsen - Principal Systems & Integration Architect Subject: Re: KB Deep Dive Round 7 (Final) — Internal LS RPC Boundaries & Final Sweep of Remaining Sources

Here is the final Round 7 synthesis covering the Language Server RPC vs. `agentapi` boundaries, the Windows `hooks.json` invocation contract, and the remaining-source sweep.

* * *

1\. Internal LS RPC Boundaries (`ANTIGRAVITY_LS_ADDRESS` / `agentapi`) & Windows `hooks.json` Contract

A. Supported Public Surfaces vs. Prohibited Internal LS RPCs

-   **Official Google Staff Boundary (****Clarification Request: ... GetModelResponse ...****):** Google staff (`chunduriv`) draw a strict line between **supported public extension interfaces** and **private internal daemon RPCs** \[src:1\]:
    -   **Supported:** Hooks, Plugins, Sidecars, the bundled **agentapi** **CLI** (`new-conversation`, `send-message`, `get-conversation-metadata`), the `agy` CLI, and the official Antigravity Python SDK / Sidecar SDK \[src:1\].-   **Not Supported / Prohibited:** Calling undocumented internal Language Server RPC methods (such as `GetModelResponse`) directly from a plugin or sidecar—**even strictly over localhost without extracting OAuth tokens** \[src:1\]. Although Antigravity injects `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` into the managed sidecar environment, `chunduriv` states these exist **solely as internal transport plumbing** for `agentapi` and the official Sidecar SDK, not as a public RPC contract \[src:4\].-   **Guidance for** **PreToolUse****:** Staff advise keeping synchronous `PreToolUse` hooks deterministic (allowlists, regexes, AST linting) and using the official Google Gemini API (`@google/genai` or `google-genai` with a user-configured Gemini API key) if LLM classification is needed \[src:2\].-   **Consumer-Plan Scope (****Supported automation into an existing Antigravity conversation on a consumer plan****):** Even for supported surfaces (`Sidecars` and `agy -p`), Google staff specify they are permitted only for **your own direct scripting, CI workflows, and local event tasks**—not for relaying prompts from or wrapping Antigravity inside third-party coding agents (like Codex or Claude) under a consumer login \[src:6\].-   **Gap / Ecosystem Tension to Note:** While `chunduriv` forbids calling undocumented LS RPCs directly \[src:1\], ecosystem bridges (`plexus`, `the-dealer`, and `Antigravity Pet`) still call `product.v1.ConversationService` (`GetConversation`, `CreateConversation`, `SendAgentMessage`, `GetCascadeTrajectoryGeneratorMetadata`) over `ANTIGRAVITY_LS_ADDRESS` \[src:7\], noting that Antigravity 2.35.0+ isolates session connection files from sandboxed commands \[src:7\] \[src:10\]. To stay strictly on the supported side of `chunduriv`'s ruling, our Sidecar should dispatch exclusively via **language\_server.exe agentapi send-message** (rather than calling `SendAgentMessage` or `GetModelResponse` directly) \[src:2\].

B. Exact Windows `hooks.json` Invocation Contract

-   **Executed via** **cmd.exe****:** Official `Hooks | Google Antigravity Docs` confirm that `type: "command"` is the only supported hook type, and Antigravity runs the `command` string through `sh` on macOS/Linux and **cmd.exe** **on Windows** \[src:12\].-   **Spaces & Quoting Hazard:** Because `Hooks` docs instruct using cross-platform commands like `node ./scripts/lint.js` \[src:13\] and `cmd /s /c` strips one outer quote pair, passing `"C:\Program Files\nodejs\node.exe" ...` without an extra outer quote pair splits at the space in `Program Files` and fails \[src:14\] (and paths with spaces can also fail command validation \[src:15\]). Using **bare** **node** on `PATH` (or copying `node.exe` to a space-free path) invoking an `.mjs` script avoids both `Program Files` space-splitting and `.cmd` wrapper bugs \[src:13\].-   **Mandatory Fail-Closed Wrapper:** User and workspace `PreToolUse` hooks **fail open** on missing/non-executable binaries, non-zero exits, timeouts (default 30s), invalid JSON, or unrecognized `decision` strings \[src:13\]. Safety gates must catch all errors, exit `0`, and print `{"decision": "deny", "reason": "..."}` to stdout \[src:16\].

* * *

2\. Final 100%-Coverage Sweep of Remaining Sources

|
Source

 |

Applicability & Concrete Engineering Lessons for `tri-agent-bridge`

 |
| --- | --- |
|

**flowlight/shizi-extension/docs/history/DEVELOPMENT-LOG.md**

 |

**Non-applicable / shell-only in KB:** The indexed source only captured the GitHub navigation shell and file size metadata (`5,659 lines / 268 KB`), with no body content \[src:17\] \[src:18\].

 |
|

**gstack/TODOS.md**

 |

**Relevant patterns:** (1) Background notices starting a new turn drop skill `allowed_tools`, and skill hooks do not run inside subagents \[src:19\]; (2) Worktree-isolated sessions refuse complex `$(git ...)` constructs, variable command names, `eval`, and sourced helpers—requiring plain literal commands \[src:20\]; (3) Separates read-only `/scrape` from mutating `/automate` gating and uses domain-gated prompt resolvers \[src:21\]; (4) Flags a 300s PTY stall when a mid-response API error drops back to an idle prompt \[src:20\]; and (5) Uses `/checkpoint` state snapshots before compaction/handoffs \[src:24\].

 |
|

**archify/CHANGELOG.md**

 |

**Relevant patterns:** (1) `validate --json` / `deliver --json` emit a single versioned JSON receipt with stable rule codes and measured evidence without exposing stack traces, while atomic verified delivery keeps the prior artifact byte-for-byte on failure \[src:25\]; (2) Enforces strict path containment and bounds checks on repo evidence \[src:26\]; and (3) Fails closed on missing, stale, or tampered export state \[src:25\].

 |
|

**andmyaxe**

 |

**Relevant patterns:** (1) Incrementally tails both `transcript.jsonl` and `transcript_full.jsonl` \[src:27\]; (2) Enforces strictly `<5ms`, zero-network `SessionStart`/`PreInvocation`/`Stop` hooks returning `injectSteps` or `continue` \[src:27\]; and (3) Wraps `agy acp` for steering, `session/cancel`, and interactive permission cards \[src:27\].

 |
|

**intercom — Workflows Agent Skill**

 |

**Relevant pattern:** Confirms cross-project Antigravity `agentapi` messaging requires unsetting caller session env vars (`ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_SOURCE_METADATA`, `ANTIGRAVITY_TRAJECTORY_ID`) and setting `ANTIGRAVITY_PROJECT_ID` to the target's `projectId`, alongside `[Intercom From: ...]` message headers \[src:28\] \[src:29\].

 |
|

**Gemini & AI Studio Pro Exporter + Anti-Revoke (Loominary Revival)**

 |

**Relevant patterns:** (1) Covers 2026-12 Gemini Task/Agent island DOM, `content-visibility: auto` bypass, paginated `hNvQHb` RPC extraction (>100 turns), and Index 37 thinking traces \[src:30\]; (2) Replaces Web-Worker `fflate.zip` (which hits `TrustedScriptURL` CSP errors on `>=160 KB` images) with main-thread `fflate.zipSync`, magic-byte MIME checks (rejecting HTML login redirects), and `authuser` + `=s0` 3-tier retry \[src:30\]; and (3) Sanitizes revoked streams (`finishReason` 3–19, `promptFeedback`, gRPC trailers) \[src:30\].

 |
|

**browserfriend/browser**

 |

**Relevant patterns for** **tri-agent-hubd****:** (1) `Owned` / `ErrNotOwned` verifies the browser on the debugging port belongs to the session so the daemon **never** closes the user's everyday browser \[src:31\] \[src:32\]; (2) `Close` waits for port release, profile lock removal, and helper teardown (force-ending hung browsers after 15s and killing leftover helpers) \[src:32\]; and (3) `CloseIfUnused` avoids orphaned macOS/headless shells with zero pages \[src:33\].

 |
|

**the-dealer/docs/architecture.md**

 |

**High-value patterns:** (1) **Pre-effect vs.** **deliveryInDoubt** **fencing:** Persist `beginWakeDelivery` before any external boundary; only `CommandNotStartedError`, `accepted: false`, or `effectsApplied === false` back off as pre-effect refusals, while timeouts/disconnects stay fenced across restarts until explicit settlement or operator unfence \[src:34\]; (2) **Antigravity App Sidecar:** Uses a `0600` local socket bridge, checks `GetConversation` (`RUN_STATE_RUNNING`/`CANCELLING` returns retryable `CommandNotStartedError` without fencing), and dispatches via `agentapi send-message` with `shell: false` \[src:9\]; (3) **SQLite WAL & Outbox discipline:** `0600` DB/WAL/SHM permissions, `synchronous=FULL`, `stat`\-keyed snapshot caching, per-thread causal FIFO redrive, and bounded terminal history (`MAX_RETAINED_TERMINAL_OUTBOX = 200`) \[src:37\]; and (4) **runtimeFingerprint** **drift detection** triggering idle-gated restarts only after active dispatches/wakeups drain \[src:40\].

 |
|

**How we make Claude and Gemini work together** **(Recruitly)**

 |

**Relevant pattern:** Production validation of **file-first handoff + stability polling**—never send large prompts inline; write a numbered Markdown file (`NN-review.md`), send a short pointer via `agentapi send-message` to one persistent read-only Antigravity thread, and wait until the output file stops growing \[src:41\] \[src:42\].

 |
|

**humanish #292**

 |

**Non-applicable / research-only:** A design brief on `rrweb`\-based durable session replay after E2B cloud sandboxes exit \[src:43\]; not needed for our local `tri-agent-bridge` Phase 1 architecture.

 |
|

**Tessl**

 |

**Non-applicable / workflow meta-skill:** A skill registry entry for a multi-model research pipeline ("Web Cat" + "Coder Cat" + cloud Pro review) and `YYYY-MM-DD-{topic}-{model}-consult.md` file naming \[src:44\]; no runtime bridge mechanics.

 |

* * *

All 7 rounds and the full 188-source sweep are now complete—ready for your handoff to **Architect (Owner)** whenever you are, Nadia!