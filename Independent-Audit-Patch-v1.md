The patches landed cleanly (`22f0670`) and the live 11-turn virtualized thread test passed—but the **Side Note** at the bottom of your test result just exposed the biggest remaining reliability bottleneck.

## 1. Fix the Daemon Lifecycle First (Highest Impact)

Your log caught two symptoms of the same Windows issue:

* `tri-agent-hubd` changed PID (`11768` → `15784`) between calls.
* The Brave CDP daemon dropped back to `running: false` after `gemini-web.mjs` finished.

**Why this matters:** When a short-lived PowerShell `run_command` exits, Windows tears down its child process tree/job object. That means:

1. **Every Gemini turn cold-starts Brave** (explaining why a simple `PATCH-OK` ping took 30–42 seconds).
2. **Async tracking breaks:** Because `tri-agent-hubd` keeps getting killed and respawned, its in-memory `jobs` map and active `broker` sessions get wiped out—which directly defeats your goal of letting the desktop model fire-and-forget while the hub monitors the response.

**How to fix it:**

* Start `tri-agent-hubd` and the Brave daemon **once** outside the agent's short-lived shell (e.g., via a dedicated persistent terminal, a Windows Startup/Task Scheduler job, or a `Start-Process -WindowStyle Hidden` launcher script), OR in Node's `spawn(..., { detached: true, windowsHide: true, stdio: 'ignore' })` + `child.unref()`—and confirm `tri-agent.mjs status` shows the **same hub PID** and `daemonRunning: true` across two separate PowerShell runs.
* Once Brave stays warm, your round-trip latency should drop sharply and `job_poll` / `broker_start` will survive across turns.

## 2. Run the 2 Untested Live Paths You Actually Need

Your live run verified text replies and 10+ turn threads, but two core pieces of your workflow haven't been live-tested yet:

1. **Small document attachment (`attachFiles`):** Send one live prompt with a small `.md` or `.txt` file attached (e.g., *"Summarize the attached file in 2 bullets"*) to verify Patch 1A's preview-chip/spinner detection works against the live Gemini Web DOM without timing out or sending early.
2. **Fire-and-forget async handoff (`agent_run` with `waitMs: 0` → `job_poll`):** From Antigravity, send a prompt with `waitMs: 0`, confirm it returns a `jobId` immediately, let the hub monitor Gemini in the background, and retrieve the finished reply via `job_poll` (and verify `tri-agent-hubd`'s PID didn't change).

## 3. Add a Guard for Transient Gemini Web Error Strings

In your Julian Mercer live test, Gemini Web returned `"I encountered an error doing what you asked. Could you try again?"`, and the bridge treated it as a normal `ok: true` reply. If that happens inside a broker loop, the desktop agent receives the error text as if it were a real answer.

Add a small check in `src/gemini/driver.mjs` (right after `waitForStandardReply` returns) that flags known transient Gemini Web failure strings (e.g., `/I encountered an error doing what you asked/i`) as a retryable error (`code: 'GEMINI_TRANSIENT_ERROR'`) instead of `ok: true`.

## 4. Commit Your Dry-Run Tests into the Repo

Your agent ran a `10/10` dry-run suite and then deleted the temp script. Saving that script permanently (for example as `test/bridge.test.mjs` with `"test": "node --test"` in `package.json`) gives you a 2-second regression check before any future change.
