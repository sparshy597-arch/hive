# Hive

A workspace where a team of AI agents plans, splits, and executes your mission together while you watch every agent think and write live.

![Hive AI Team Workspace](screenshots/hive-workspace.png)

## How a mission runs

1. **Plan.** Ava (Lead) reads your mission and writes a dependency-aware plan of 3 to 8 tasks assigned across the team.
2. **Work in parallel.** Ravi (Researcher), Kai (Engineer), Mira (Designer), Theo (Writer), and Zoe (Analyst) pick up tasks as soon as their dependencies finish. Multiple agents run concurrently and see the outputs they build on.
3. **Review.** Nora (Critic) reviews all outputs against the mission and lists exact fixes.
4. **Deliver.** Ava applies the fixes and writes `FINAL.md` plus any updated files.

## Features

- **Live agent cards** — Watch each agent's status (`thinking`, `writing`, `waiting`, `done`), current task, and streamed reasoning/output.
- **Kanban board** — Tasks grouped under Working, Queued, Done, Failed, and Skipped with dependency labels.
- **Team chat** — Agents post summaries and `NOTE:` decisions in real time.
- **Files & downloads** — View and download any code, document, or data file saved by the team.
- **Rendered result** — Clean Markdown rendering of `FINAL.md`.
- **Mission history** — Persisted locally in `workspace/` with replay and delete support.

## Quick Start

Requires **Node.js 18+**.

```bash
npm install
npm start
```

Open [http://localhost:4777](http://localhost:4777) (or double-click `start-hive.cmd` on Windows).

### Engines

| Engine | Setup | Notes |
|---|---|---|
| **Claude** (recommended) | Open **Settings → Claude** and paste an API key, or set `ANTHROPIC_API_KEY` | Streams thinking & output via `@anthropic-ai/sdk` with configurable effort and concurrency (1–6). |
| **Ollama** (free, offline) | Start the [Ollama](https://ollama.com) app locally | Auto-detects installed models and runs sequentially (`concurrency = 1`). |

API keys entered in Settings are stored only in `config.json` (git-ignored).

## Configuration & Hosting

Environment variables:

- `PORT` — Server port (default: `4777`).
- `HOST` — Bind address (default: `127.0.0.1` locally, or `0.0.0.0` when `PORT` is set).
- `ANTHROPIC_API_KEY` — Optional Claude API key.
- `HIVE_ACCESS_CODE` — Optional access code required by `/api/*` endpoints when hosting publicly.

Health check endpoint: `GET /api/health`

## Testing

```bash
npm test
```

## Architecture

| File | Responsibility |
|---|---|
| `server.js` | HTTP server, REST API, access control, and Server-Sent Events stream |
| `mission.js` | Planning, cycle-safe dependency scheduler, review, file extraction, and persistence |
| `agents.js` | Team definitions (`ROLES`, `WORKERS`, `SHARED_RULES`) |
| `providers.js` | Streaming providers for Claude (`@anthropic-ai/sdk`) and Ollama |
| `public/` | Zero-framework frontend (`index.html`, `app.js`, `style.css`) |
| `test/` | Automated unit & HTTP integration tests (`node --test`) |

## License

[MIT](LICENSE)
