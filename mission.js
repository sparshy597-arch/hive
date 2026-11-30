// A mission: the lead plans, workers run tasks in parallel as their dependencies finish,
// the critic reviews, and the lead writes the final deliverable.
import fs from "node:fs";
import path from "node:path";
import { ROLES, WORKERS, SHARED_RULES } from "./agents.js";
import { describeError } from "./providers.js";

const CLIP = 7000;
const clip = (s, n = CLIP) => (s.length > n ? s.slice(0, n) + "\n…(trimmed)" : s);

export class Mission {
  constructor({ id, goal, team, provider, concurrency, root }) {
    this.id = id;
    this.goal = goal;
    this.team = team.filter((r) => WORKERS.includes(r));
    if (!this.team.length) this.team = ["researcher", "writer"];
    this.provider = provider;
    this.concurrency = Math.max(1, concurrency || 1);
    this.dir = path.join(root, id);
    this.filesDir = path.join(this.dir, "files");
    fs.mkdirSync(this.filesDir, { recursive: true });
    this.events = [];
    this.listeners = new Set();
    this.tasks = [];
    this.files = {};
    this.tokens = 0;
    this.status = "running";
    this.started = Date.now();
    this.finished = null;
    this.ctrl = new AbortController();
    this.agents = {};
    for (const key of ["lead", ...this.team, "critic"]) {
      const r = ROLES[key];
      this.agents[key] = { key, name: r.name, role: r.role, color: r.color, status: "idle", task: null, tokens: 0 };
    }
  }

  // ---------- events ----------
  emit(ev) {
    ev.t = Date.now();
    this.events.push(ev);
    for (const fn of this.listeners) fn(ev);
  }

  snapshot() {
    return {
      id: this.id, goal: this.goal, status: this.status, started: this.started, finished: this.finished,
      tokens: this.tokens, provider: this.provider.label, agents: this.agents, tasks: this.tasks,
      files: Object.keys(this.files),
    };
  }

  setAgent(key, patch) {
    Object.assign(this.agents[key], patch);
    this.emit({ type: "agent", agent: key, ...patch });
  }

  feed(from, text) { this.emit({ type: "feed", from, text }); }

  stop() {
    if (this.status !== "running") return;
    this.ctrl.abort();
    this.status = "stopped";
    this.finished = Date.now();
    this.feed("system", "Mission stopped.");
    this.emit({ type: "status", status: this.status });
    this.save();
  }

  save() {
    const data = { ...this.snapshot(), events: this.events.filter((e) => e.type !== "delta") };
    fs.writeFileSync(path.join(this.dir, "mission.json"), JSON.stringify(data, null, 1));
  }

  // ---------- running one agent ----------
  async ask(key, taskTitle, user) {
    const r = ROLES[key];
    this.setAgent(key, { status: "thinking", task: taskTitle });
    let wrote = false;
    try {
      const out = await this.provider.run({
        system: r.prompt + "\n" + SHARED_RULES,
        user,
        signal: this.ctrl.signal,
        onThinking: (s) => this.emit({ type: "delta", agent: key, kind: "thinking", text: s }),
        onText: (s) => {
          if (!wrote) { wrote = true; this.setAgent(key, { status: "writing" }); }
          this.emit({ type: "delta", agent: key, kind: "text", text: s });
        },
      });
      this.tokens += out.tokens;
      this.agents[key].tokens += out.tokens;
      this.emit({ type: "tokens", total: this.tokens, agent: key, agentTokens: this.agents[key].tokens });
      this.collect(key, out.text);
      this.emit({ type: "output", agent: key, text: out.text.slice(0, 20000) });
      this.setAgent(key, { status: "done" });
      return out.text;
    } catch (e) {
      if (this.ctrl.signal.aborted) throw e;
      this.setAgent(key, { status: "error" });
      throw new Error(r.name + ": " + describeError(e));
    }
  }

  // file blocks, NOTE: lines
  collect(key, text) {
    const baseDir = path.resolve(this.filesDir);
    const re = /```file:([^\n`]+)\n([\s\S]*?)```/g;
    let m;
    while ((m = re.exec(text))) {
      const rel = m[1].trim().replace(/\\/g, "/").replace(/^(\.?\/)+/, "");
      if (!rel) continue;
      const full = path.resolve(baseDir, rel);
      if (!full.startsWith(baseDir + path.sep)) continue;
      const safe = path.relative(baseDir, full).replace(/\\/g, "/");
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, m[2]);
      this.files[safe] = key;
      this.emit({ type: "file", path: safe, by: key });
    }
    for (const line of text.split("\n")) {
      const n = line.match(/^\s*\**NOTE:\**\s*(.+)/i);
      if (n) this.feed(key, n[1].trim());
    }
  }

  static summaryOf(text) {
    const m = text.match(/SUMMARY:\**\s*(.+)/i);
    if (m) return m[1].trim().slice(0, 300);
    const plain = text.replace(/```[\s\S]*?```/g, "").replace(/[#*>`]/g, "").trim();
    return plain.split("\n").find((l) => l.trim().length > 20)?.slice(0, 220) || "Done.";
  }

  // ---------- plan ----------
  parsePlan(text) {
    const block = text.match(/```json\s*([\s\S]*?)```/) || text.match(/(\{[\s\S]*"tasks"[\s\S]*\})/);
    if (!block) return null;
    try {
      const j = JSON.parse(block[1]);
      const seen = new Set();
      const tasks = (j.tasks || []).slice(0, 10).map((t, i) => {
        let id = String(t.id || "t" + (i + 1)).trim() || "t" + (i + 1);
        while (seen.has(id)) id = id + "_" + (i + 1);
        seen.add(id);
        return {
          id,
          title: String(t.title || "Task " + (i + 1)).slice(0, 120),
          role: this.team.includes(t.role) ? t.role : this.team[i % this.team.length],
          brief: String(t.brief || t.description || t.title || ""),
          depends: Array.isArray(t.depends) ? t.depends.map(String) : [],
        };
      });
      if (!tasks.length) return null;
      const byId = Object.fromEntries(tasks.map((t) => [t.id, t]));
      for (const t of tasks) t.depends = [...new Set(t.depends.filter((d) => byId[d] && d !== t.id))];
      // Break any dependency cycles so the scheduler never deadlocks
      const state = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = done
      const breakCycles = (id) => {
        state.set(id, 1);
        const t = byId[id];
        t.depends = t.depends.filter((d) => {
          if (state.get(d) === 1) return false;
          if (!state.get(d)) breakCycles(d);
          return true;
        });
        state.set(id, 2);
      };
      for (const t of tasks) if (!state.get(t.id)) breakCycles(t.id);
      return tasks;
    } catch {
      return null;
    }
  }

  fallbackPlan() {
    const t = [];
    const has = (r) => this.team.includes(r);
    if (has("researcher")) t.push({ id: "t1", role: "researcher", title: "Research the mission", brief: "Collect the facts, options and constraints the rest of the team needs.", depends: [] });
    const base = t.length ? ["t1"] : [];
    const jobs = {
      analyst: ["Numbers and trade-offs", "Estimate costs, effort, timelines and compare the main options."],
      designer: ["Structure and design", "Decide the structure, flow and look of the deliverable."],
      engineer: ["Build it", "Write the code or technical parts the mission needs, as complete files."],
      writer: ["Write it", "Write the main written content of the deliverable."],
    };
    let n = t.length;
    for (const r of ["analyst", "designer", "engineer", "writer"]) if (has(r)) {
      n++;
      t.push({ id: "t" + n, role: r, title: jobs[r][0], brief: jobs[r][1], depends: base });
    }
    return t;
  }

  // ---------- run ----------
  async run() {
    try {
      this.feed("system", `Mission started with ${this.team.length + 2} agents on ${this.provider.label}.`);
      const teamList = this.team.map((k) => `- ${k}: ${ROLES[k].name}, ${ROLES[k].role}`).join("\n");
      const planText = await this.ask("lead", "Planning the mission", `Mission from the user:\n${this.goal}\n\nYour team:\n${teamList}\n\n` +
        `Write a short plan (3-6 sentences) explaining your approach, then a JSON block with 3 to 8 tasks:\n` +
        "```json\n{\"tasks\":[{\"id\":\"t1\",\"title\":\"...\",\"role\":\"researcher\",\"brief\":\"exactly what to produce\",\"depends\":[]}]}\n```\n" +
        `Use only these roles: ${this.team.join(", ")}. Use depends to order work; tasks with no shared dependency run at the same time. ` +
        `Make each brief specific enough that the teammate can finish it alone.`);
      let tasks = this.parsePlan(planText);
      if (!tasks) { tasks = this.fallbackPlan(); this.feed("lead", "Using the standard plan for this team."); }
      this.tasks = tasks.map((t) => ({ ...t, status: "queued", summary: "", output: "" }));
      this.emit({ type: "plan", tasks: this.tasks });
      this.feed("lead", `Plan ready: ${this.tasks.length} tasks across ${new Set(this.tasks.map((t) => t.role)).size} teammates.`);

      await this.schedule(planText);

      // review
      const work = this.tasks.map((t) => `## ${t.title} (${ROLES[t.role].name}, ${t.role})\n${clip(t.output, 5000)}`).join("\n\n");
      const fileList = Object.keys(this.files).join(", ") || "none";
      const review = await this.ask("critic", "Reviewing the team's work",
        `Mission:\n${this.goal}\n\nThe team's work:\n${work}\n\nFiles saved: ${fileList}\n\n` +
        `Review it. List the most important problems (wrong, missing, inconsistent, risky), each with the exact fix. Then rate readiness out of 10.`);
      this.feed("critic", Mission.summaryOf(review));

      // final
      const final = await this.ask("lead", "Writing the final deliverable",
        `Mission:\n${this.goal}\n\nYour plan:\n${clip(planText, 3000)}\n\nThe team's work:\n${work}\n\nCritic's review:\n${clip(review, 4000)}\n\n` +
        `Files already saved: ${fileList}\n\nWrite the final deliverable for the user: integrate the team's work, apply the critic's fixes, ` +
        `and make it complete and ready to use. Save it as one file block named FINAL.md (and fix any saved file that needs it by writing it again with the same path).`);
      if (!this.files["FINAL.md"]) {
        const body = final.trim().replace(/^```[\w-]*\n([\s\S]*?)\n?```$/, "$1");
        fs.writeFileSync(path.join(this.filesDir, "FINAL.md"), body);
        this.files["FINAL.md"] = "lead";
        this.emit({ type: "file", path: "FINAL.md", by: "lead" });
      }
      this.status = "done";
      this.feed("system", `Mission complete. ${Object.keys(this.files).length} files saved.`);
    } catch (e) {
      if (!this.ctrl.signal.aborted) {
        this.status = "failed";
        this.feed("system", "Mission failed: " + (e.message || e));
      }
    } finally {
      if (!this.finished) this.finished = Date.now();
      this.emit({ type: "status", status: this.status });
      for (const k of Object.keys(this.agents)) if (["thinking", "writing", "waiting"].includes(this.agents[k].status)) this.setAgent(k, { status: "idle" });
      this.save();
    }
  }

  async schedule(planText) {
    const byId = Object.fromEntries(this.tasks.map((t) => [t.id, t]));
    const busy = new Set();
    const running = new Map();
    const ready = (t) => t.status === "queued" && !busy.has(t.role) && t.depends.every((d) => byId[d]?.status === "done");
    for (const t of this.tasks) if (t.depends.length) this.setTask(t, { status: "queued" });

    const startTask = (t) => {
      busy.add(t.role);
      this.setTask(t, { status: "running" });
      const deps = t.depends.filter((d) => byId[d]).map((d) => `## From ${ROLES[byId[d].role].name} (${byId[d].role}): ${byId[d].title}\n${clip(byId[d].output)}`).join("\n\n");
      const p = this.ask(t.role, t.title,
        `Mission from the user:\n${this.goal}\n\nThe lead's plan:\n${clip(planText, 2500)}\n\nYour task: ${t.title}\n${t.brief}\n\n` +
        (deps ? `Work your task builds on:\n${deps}\n\n` : "") +
        `Files the team has saved so far: ${Object.keys(this.files).join(", ") || "none"}\n\nDo the task now.`)
        .then((text) => {
          this.setTask(t, { status: "done", output: text, summary: Mission.summaryOf(text) });
          this.feed(t.role, Mission.summaryOf(text));
        })
        .catch((e) => {
          if (this.ctrl.signal.aborted) throw e;
          this.setTask(t, { status: "failed", summary: e.message });
          this.feed("system", e.message);
        })
        .finally(() => { busy.delete(t.role); running.delete(t.id); });
      running.set(t.id, p);
    };

    for (;;) {
      if (this.ctrl.signal.aborted) throw new Error("stopped");
      for (const t of this.tasks) {
        if (running.size >= this.concurrency) break;
        if (ready(t)) startTask(t);
      }
      // waiting agents show as waiting
      for (const t of this.tasks) if (t.status === "queued" && this.agents[t.role].status === "idle") this.setAgent(t.role, { status: "waiting", task: t.title });
      if (!running.size) {
        const blocked = this.tasks.filter((t) => t.status === "queued");
        for (const t of blocked) this.setTask(t, { status: "skipped", summary: "Skipped: a task it depends on failed." });
        break;
      }
      await Promise.race(running.values()).catch(() => {});
    }
  }

  setTask(t, patch) {
    Object.assign(t, patch);
    const { output, ...rest } = t;
    this.emit({ type: "task", task: rest });
    if (patch.status && patch.status !== "running") this.save();
  }
}
