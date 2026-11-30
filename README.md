<div align="center">

# ⬡ Hive

**A multi-agent AI workspace where a team of specialists plans, splits, and executes your mission while you watch every agent think and write live.**

[![License: MIT](https://img.shields.io/badge/License-MIT-34d399.svg?style=flat-square)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-60a5fa.svg?style=flat-square)](https://nodejs.org/)
[![Engines](https://img.shields.io/badge/Engines-Claude%20%7C%20Ollama-fbbf24.svg?style=flat-square)](#engines)
[![Tests](https://img.shields.io/badge/Tests-Passing-a3e635.svg?style=flat-square)](#testing)

<br />

![Hive AI Team Workspace](screenshots/hive-workspace.png)

</div>

---

## What Hive Does

Instead of prompting a single chatbot back and forth, you give **Hive** a high-level mission—like *"Build a Pomodoro web app"*, *"Plan a 4-week study schedule"*, or *"Write a product launch kit"*—and a coordinated team of 7 AI specialists handles it end to end:

1. **Plan (`Ava · Lead`)** — Breaks your mission into 3–8 concrete tasks with dependencies.
2. **Work in Parallel** — Specialists pick up tasks as soon as their dependencies finish. Multiple agents run at the same time and automatically receive the outputs they build on.
3. **Review (`Nora · Critic`)** — Audits all work against your original mission and lists exact fixes.
4. **Deliver (`Ava · Lead`)** — Applies the critic's fixes, updates any generated code/docs, and writes a polished `FINAL.md`.

Everything streams live to your browser over Server-Sent Events—including each agent's thinking, output, token count, Kanban board, team chat, and saved files.

---

## Meet the Team

| Agent | Role | Responsibility |
|---|---|---|
| **Ava** | Lead | Plans the mission into a dependency graph and assembles the final deliverable (`FINAL.md`). |
| **Ravi** | Researcher | Gathers facts, options, comparisons, and constraints. |
| **Kai** | Engineer | Designs systems and writes complete, runnable code files. |
| **Mira** | Designer | Defines structure, user flows, layout, visual direction, and microcopy. |
| **Theo** | Writer | Crafts clear documentation, landing page copy, scripts, and posts. |
| **Zoe** | Analyst | Produces budgets, estimates, metrics, timelines, and trade-off tables. |
| **Nora** | Critic | Reviews the entire team's output for gaps, bugs, or inconsistencies before delivery. |

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <strong>Kanban Board &amp; Dependencies</strong><br />
      <img src="screenshots/hive-board.png" alt="Hive Kanban Board" />
    </td>
    <td width="50%">
      <strong>Live Team Chat &amp; Notes</strong><br />
      <img src="screenshots/hive-chat.png" alt="Hive Team Chat" />
    </td>
  </tr>
  <tr>
    <td colspan="2" align="center">
      <strong>Engine Settings (Claude API &amp; Local Ollama)</strong><br />
      <img src="screenshots/hive-settings.png" alt="Hive Settings Modal" width="70%" />
    </td>
  </tr>
</table>

---

## Download & Install

### Prerequisites
- **[Node.js 18 or newer](https://nodejs.org/)**
- **Either** an [Anthropic API key](https://console.anthropic.com/) (for Claude) **or** [Ollama](https://ollama.com/) installed locally (for free offline models).

### Option 1: Clone with Git
```bash
git clone https://github.com/sparshy597-arch/hive.git
cd hive
npm install
npm start
```

### Option 2: Download ZIP (No Git required)
1. Click the green **`<> Code`** button at the top of this page and select **Download ZIP**.
2. Extract the folder anywhere on your PC.
3. **On Windows:** Double-click **`start-hive.cmd`** — it automatically installs dependencies on first run, opens your browser, and starts Hive.
4. **On macOS / Linux:** Open a terminal in the extracted folder and run:
   ```bash
   npm install && npm start
   ```

Then open **[http://localhost:4777](http://localhost:4777)** in your browser.

---

## How to Use

### 1. Choose your AI Engine
Click **Settings** in the top-right corner:
- **Claude (Recommended):** Select **Claude**, choose a model and effort level, set how many agents can work in parallel (1–6), and paste your `sk-ant-...` API key (stored locally in `config.json`, or set `ANTHROPIC_API_KEY` in your environment).
- **Ollama (Free & Offline):** Make sure the Ollama app is running locally with at least one model pulled (e.g. `ollama pull qwen2.5:7b`), then select **Ollama** and pick your model.

### 2. Launch a Mission
1. Type your goal in **New mission** (or click one of the **Try one** examples).
2. Toggle which team members you want active using the role chips.
3. Click **Launch mission** (or press `Ctrl+Enter` / `Cmd+Enter`).

### 3. Inspect & Export Results
- **Center cards:** Watch each agent think and stream code/prose in real time.
- **Board tab:** Track tasks across *Working*, *Queued*, and *Done*.
- **Team chat tab:** Read summaries and `NOTE:` decisions posted by agents.
- **Files tab:** Click any generated file to inspect or **Download** it (or click **Open folder** on Windows).
- **Result tab:** View the rendered `FINAL.md` deliverable.

---

## Configuration & Hosting

Hive works out of the box on `localhost`, and also supports self-hosting / cloud deployment via environment variables:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `4777` | HTTP server port. |
| `HOST` | `127.0.0.1` (or `0.0.0.0` when `PORT` is set) | Network interface to bind to. |
| `ANTHROPIC_API_KEY` | — | Optional Claude API key (used if none is saved in `config.json`). |
| `HIVE_ACCESS_CODE` | — | Optional access code required by all `/api/*` endpoints when hosting publicly. |

Health check endpoint: `GET /api/health` → `{"ok":true,"status":"healthy"}`.

---

## Testing

Hive uses Node's built-in test runner (`node --test`) with zero extra test dependencies:

```bash
npm test
```

---

## Architecture

| File | Responsibility |
|---|---|
| `server.js` | HTTP server, REST API, access-code guard, and Server-Sent Events stream |
| `mission.js` | Planning, cycle-safe dependency scheduler, review, file extraction, and disk persistence |
| `agents.js` | Team definitions (`ROLES`, `WORKERS`, `SHARED_RULES`) |
| `providers.js` | Streaming providers for Claude (`@anthropic-ai/sdk`) and Ollama |
| `public/` | Zero-framework frontend (`index.html`, `app.js`, `style.css`) |
| `test/` | Automated unit & HTTP integration tests |

---

## Contributing

Contributions are welcome! Feel free to open an issue or submit a pull request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feat/my-feature`)
3. Run tests (`npm test`)
4. Commit and push your changes

---

## License

Released under the [MIT License](LICENSE).
