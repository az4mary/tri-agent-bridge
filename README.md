# Tri-Agent Bridge

If coordinating work across Antigravity Desktop, Codex Desktop, and Gemini Web means relaying requests by hand, Tri-Agent Bridge is intended to bring that coordination into one local Node.js project. The checkout includes the CLI, hub, platform adapters, and an MCP plugin. It is not a hosted service, and live connections have not been verified.

## Current status

The CLI, hub, platform adapters, and plugin files are checked in. This snapshot has no tracked test suite or package test command. Live connections were not verified.

## Start here

Read [package.json](package.json) for the package metadata and entry points. See [progress.md](progress.md) for project history, not proof of current connectivity.

## Repository map

| Area | Where to look |
| --- | --- |
| Package metadata and dependencies | [Package manifest](package.json) and [dependency lockfile](package-lock.json). |
| CLI and local processes | [Command-line entry points](bin/) contain the Windows wrappers, CLI, hub process, Gemini entry point, and MCP shim. |
| Hub implementation | [Hub source](src/hub/), [broker](src/hub/broker.mjs), [client](src/hub/client.mjs), and [registry](src/hub/registry.mjs) are the coordination components. |
| Platform integrations | [Platform adapters](src/hub/adapters/) contain Antigravity, Codex, and Gemini interfaces; [Gemini Web source](src/gemini/) contains browser integration, local state, and Markdown handling. |
| Plugin package and guidance | [Plugin manifest](plugin/tri-agent-hub/plugin.json), [MCP configuration](plugin/tri-agent-hub/mcp_config.json), [plugin rules](plugin/tri-agent-hub/rules/AGENTS.md), and [plugin skill](plugin/tri-agent-hub/skills/tri-agent-hub/SKILL.md). |
| History and reference material | [Progress notes](progress.md) record project history; [reference docs](docs/) contain research and consultation notes, not runtime source. |
