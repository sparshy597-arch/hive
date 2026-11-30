// Hive: HTTP server. Serves the UI, runs missions and streams every agent's work over Server-Sent Events.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Mission } from "./mission.js";
import { ROLES, WORKERS } from "./agents.js";
import { ClaudeProvider, OllamaProvider, CLAUDE_MODELS } from "./providers.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = +(process.env.PORT || 4777);
const HOST = process.env.HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
const ACCESS_CODE = process.env.HIVE_ACCESS_CODE || "";
const PUB = path.resolve(here, "public");
const ROOT = path.resolve(here, "workspace");
const CONFIG = path.resolve(here, "config.json");
const VALID_EFFORTS = new Set(["low", "medium", "high", "xhigh"]);
const VALID_PROVIDERS = new Set(["claude", "ollama"]);

fs.mkdirSync(ROOT, { recursive: true });

let config = { provider: "ollama", claudeModel: "claude-opus-5-5", effort: "medium", ollamaModel: "", apiKey: "", concurrency: 3 };
try { config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG, "utf8")) }; } catch {}
if (!fs.existsSync(CONFIG) && process.env.ANTHROPIC_API_KEY) config.provider = "claude";
const saveConfig = () => fs.writeFileSync(CONFIG, JSON.stringify(config, null, 1));

const missions = new Map();

// Load past missions from disk
for (const id of fs.readdirSync(ROOT)) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, id, "mission.json"), "utf8"));
    if (data.status === "running") data.status = "stopped"; // the server was closed mid-mission
    missions.set(id, { past: data });
  } catch {}
}

function makeProvider() {
  if (config.provider === "claude") return new ClaudeProvider({ apiKey: config.apiKey, model: config.claudeModel, effort: config.effort });
  return new OllamaProvider({ model: config.ollamaModel });
}

const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
};

const readBody = (req) => new Promise((ok, bad) => {
  let s = "";
  let tooBig = false;
  req.on("data", (c) => {
    s += c;
    if (s.length > 1e6) {
      tooBig = true;
      req.destroy();
      bad(Object.assign(new Error("Request body too large"), { status: 413 }));
    }
  });
  req.on("error", (e) => { if (!tooBig) bad(e); });
  req.on("end", () => {
    if (tooBig) return;
    try { ok(s ? JSON.parse(s) : {}); }
    catch { bad(Object.assign(new Error("Invalid JSON body"), { status: 400 })); }
  });
});

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".json": "application/json; charset=utf-8",
};

function safeResolve(base, rel) {
  const clean = String(rel || "").replace(/^[/\\]+/, "");
  const full = path.resolve(base, clean);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

function list() {
  return [...missions.values()].map((m) => {
    const s = m.past || m.live.snapshot();
    return { id: s.id, goal: s.goal, status: s.status, started: s.started, tokens: s.tokens };
  }).sort((a, b) => b.started - a.started);
}

function isAuthorized(req, url) {
  if (!ACCESS_CODE) return true;
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : (req.headers["x-hive-code"] || url.searchParams.get("code") || "");
  return token === ACCESS_CODE;
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const p = url.pathname;
    try {
      if (p === "/api/health" && req.method === "GET") {
        return json(res, 200, { ok: true, status: "healthy" });
      }

      if (p.startsWith("/api/") && !isAuthorized(req, url)) {
        return json(res, 401, { error: "Unauthorized. Provide a valid access code." });
      }

      if (p === "/api/state" && req.method === "GET") {
        const ollamaModels = await OllamaProvider.models();
        if (!config.ollamaModel && ollamaModels.length) config.ollamaModel = ollamaModels[0];
        return json(res, 200, {
          config: { ...config, apiKey: undefined, hasKey: !!config.apiKey || !!process.env.ANTHROPIC_API_KEY },
          claudeModels: CLAUDE_MODELS,
          ollamaModels,
          canOpenFolder: process.platform === "win32" && (req.socket.remoteAddress === "127.0.0.1" || req.socket.remoteAddress === "::1" || req.socket.remoteAddress === "::ffff:127.0.0.1"),
          roles: Object.fromEntries(Object.entries(ROLES).map(([k, r]) => [k, { name: r.name, role: r.role, color: r.color }])),
          workers: WORKERS,
          missions: list(),
        });
      }

      if (p === "/api/config" && req.method === "POST") {
        const b = await readBody(req);
        if (b.provider !== undefined) {
          if (!VALID_PROVIDERS.has(b.provider)) return json(res, 400, { error: "Invalid provider." });
          config.provider = b.provider;
        }
        if (b.effort !== undefined) {
          if (!VALID_EFFORTS.has(b.effort)) return json(res, 400, { error: "Invalid effort level." });
          config.effort = b.effort;
        }
        if (b.claudeModel !== undefined) config.claudeModel = String(b.claudeModel).slice(0, 100);
        if (b.ollamaModel !== undefined) config.ollamaModel = String(b.ollamaModel).slice(0, 100);
        if (b.concurrency !== undefined) {
          const c = Number(b.concurrency);
          if (!Number.isFinite(c) || c < 1 || c > 6) return json(res, 400, { error: "Concurrency must be between 1 and 6." });
          config.concurrency = Math.round(c);
        }
        if (typeof b.apiKey === "string" && b.apiKey.trim()) config.apiKey = b.apiKey.trim();
        if (b.clearKey) config.apiKey = "";
        saveConfig();
        return json(res, 200, { ok: true, hasKey: !!config.apiKey || !!process.env.ANTHROPIC_API_KEY });
      }

      if (p === "/api/missions" && req.method === "POST") {
        const b = await readBody(req);
        const goal = String(b.goal || "").trim();
        if (goal.length < 8) return json(res, 400, { error: "Describe the mission in a sentence or more." });
        if (goal.length > 10000) return json(res, 400, { error: "Mission description is too long (max 10,000 characters)." });
        if (config.provider === "ollama" && !config.ollamaModel) config.ollamaModel = (await OllamaProvider.models())[0] || "";
        if (config.provider === "ollama" && !config.ollamaModel) return json(res, 400, { error: "No Ollama model found. Start Ollama or switch to Claude in Settings." });
        if (config.provider === "claude" && !config.apiKey && !process.env.ANTHROPIC_API_KEY) {
          return json(res, 400, { error: "No Claude API key configured. Open Settings to paste one." });
        }
        const id = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14) + "-" + Math.random().toString(36).slice(2, 6);
        const conc = config.provider === "ollama" ? 1 : Math.max(1, Math.min(6, +config.concurrency || 3));
        const team = Array.isArray(b.team) ? b.team : WORKERS;
        const m = new Mission({ id, goal, team, provider: makeProvider(), concurrency: conc, root: ROOT });
        missions.set(id, { live: m });
        m.run();
        return json(res, 200, { id });
      }

      let mm = p.match(/^\/api\/missions\/([\w-]+)$/);
      if (mm && req.method === "DELETE") {
        const entry = missions.get(mm[1]);
        if (!entry) return json(res, 404, { error: "No such mission" });
        entry.live?.stop();
        missions.delete(mm[1]);
        const dir = safeResolve(ROOT, mm[1]);
        if (dir && fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
        return json(res, 200, { ok: true });
      }

      mm = p.match(/^\/api\/missions\/([\w-]+)\/stop$/);
      if (mm && req.method === "POST") {
        const entry = missions.get(mm[1]);
        if (!entry) return json(res, 404, { error: "No such mission" });
        entry.live?.stop();
        return json(res, 200, { ok: true });
      }

      mm = p.match(/^\/api\/missions\/([\w-]+)\/events$/);
      if (mm && req.method === "GET") {
        const entry = missions.get(mm[1]);
        if (!entry) return json(res, 404, { error: "No such mission" });
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        const send = (ev) => { if (!res.writableEnded) res.write("data: " + JSON.stringify(ev) + "\n\n"); };
        if (entry.past) {
          send({ type: "snapshot", mission: { ...entry.past, events: undefined } });
          for (const ev of entry.past.events || []) send(ev);
          return res.end();
        }
        const m = entry.live;
        send({ type: "snapshot", mission: m.snapshot() });
        for (const ev of m.events) send(ev);
        const fn = (ev) => send(ev);
        m.listeners.add(fn);
        const ping = setInterval(() => { if (!res.writableEnded) res.write(": ping\n\n"); }, 15000);
        req.on("close", () => { m.listeners.delete(fn); clearInterval(ping); });
        return;
      }

      mm = p.match(/^\/api\/missions\/([\w-]+)\/file$/);
      if (mm && req.method === "GET") {
        const base = safeResolve(ROOT, path.join(mm[1], "files"));
        if (!base) return json(res, 404, { error: "Not found" });
        const rel = url.searchParams.get("path") || "";
        const full = safeResolve(base, rel);
        if (!full || full === base || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
          return json(res, 404, { error: "Not found" });
        }
        const headers = { "content-type": "text/plain; charset=utf-8" };
        if (url.searchParams.get("download") === "1") {
          headers["content-disposition"] = `attachment; filename="${path.basename(full).replace(/"/g, "")}"`;
        }
        res.writeHead(200, headers);
        return fs.createReadStream(full).pipe(res);
      }

      mm = p.match(/^\/api\/missions\/([\w-]+)\/open$/);
      if (mm && req.method === "POST") {
        if (process.platform !== "win32") return json(res, 400, { error: "Open folder is only supported on Windows desktop." });
        const dir = safeResolve(ROOT, path.join(mm[1], "files"));
        if (dir && fs.existsSync(dir)) (await import("node:child_process")).spawn("explorer.exe", [dir], { detached: true }).unref();
        return json(res, 200, { ok: true });
      }

      // Static files
      const file = p === "/" ? path.join(PUB, "index.html") : safeResolve(PUB, p);
      if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
        return fs.createReadStream(file).pipe(res);
      }
      json(res, 404, { error: "Not found" });
    } catch (e) {
      json(res, e.status || 500, { error: e.message || "Internal error" });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createServer();
  server.listen(PORT, HOST, () => console.log(`Hive is running at http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`));
}
