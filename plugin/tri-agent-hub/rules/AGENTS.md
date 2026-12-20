# Tri-Agent Hub Rules

- When delegating to `codex`, `antigravity`, or `gemini`, default to `allowWrite: false` (read-only).
- For Gemini Web research turns (`thinkingLevel: "high"`), expect 2–8+ minutes and poll with `job_poll` instead of aborting early.
- Never write `ANTIGRAVITY_CSRF_TOKEN` or `hub.token` to logs, markdown files, or Git commits.
