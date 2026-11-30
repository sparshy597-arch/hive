const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ago = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

let S = null;            // server state
let M = null;            // current mission view
let es = null;
const team = new Set();

// ---------- markdown (small, safe) ----------
function md(src) {
  // models often wrap the whole answer in ```markdown, sometimes without closing it
  src = String(src).replace(/^\s*```(?:markdown|md)\s*$/gim, "");
  const fences = src.match(/^\s*```/gm) || [];
  if (fences.length % 2) src = src.replace(/\n\s*```\s*$/, "");
  const blocks = [];
  src = String(src).replace(/```([^\n]*)\n([\s\S]*?)```/g, (_, info, code) => {
    blocks.push(`<pre><code>${esc(code)}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  const inline = (s) => esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|\W)\*([^*\n]+)\*/g, "$1<i>$2</i>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const out = [];
  let list = null;
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const h = l.match(/^(#{1,4})\s+(.*)/), li = l.match(/^\s*([-*]|\d+\.)\s+(.*)/);
    if (!li && list) { out.push(`</${list}>`); list = null; }
    if (/^\u0000\d+\u0000$/.test(l.trim())) out.push(blocks[+l.trim().slice(1, -1)]);
    else if (/^\s*(-{3,}|\*{3,})\s*$/.test(l)) out.push("<hr>");
    else if (h) out.push(`<h${Math.min(3, h[1].length)}>${inline(h[2])}</h${Math.min(3, h[1].length)}>`);
    else if (li) {
      const tag = /\d/.test(li[1]) ? "ol" : "ul";
      if (list !== tag) { if (list) out.push(`</${list}>`); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline(li[2])}</li>`);
    } else if (/^\|.*\|$/.test(l.trim())) {
      const rows = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) { if (!/^\|[\s:|-]+\|$/.test(lines[i].trim())) rows.push(lines[i]); i++; }
      i--;
      out.push("<table>" + rows.map((r, n) => "<tr>" + r.trim().slice(1, -1).split("|").map((c) => `<${n ? "td" : "th"}>${inline(c.trim())}</${n ? "td" : "th"}>`).join("") + "</tr>").join("") + "</table>");
    } else if (l.trim()) out.push(`<p>${inline(l)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join("");
}

// ---------- api ----------
let accessCode = localStorage.getItem("hive_code") || "";
async function api(path, body, method) {
  const headers = {};
  if (accessCode) headers["x-hive-code"] = accessCode;
  if (body) headers["content-type"] = "application/json";
  let r = await fetch(path, { method: method || (body ? "POST" : "GET"), headers, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) {
    const code = prompt("This Hive instance requires an access code:");
    if (code !== null) {
      accessCode = code.trim();
      localStorage.setItem("hive_code", accessCode);
      headers["x-hive-code"] = accessCode;
      r = await fetch(path, { method: method || (body ? "POST" : "GET"), headers, body: body ? JSON.stringify(body) : undefined });
    }
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Request failed");
  return j;
}

async function load() {
  S = await api("/api/state");
  const c = S.config;
  const engine = $("[data-engine]");
  const ready = c.provider === "claude" ? c.hasKey : !!c.ollamaModel;
  engine.textContent = c.provider === "claude" ? (S.claudeModels.find((m) => m.id === c.claudeModel)?.label || c.claudeModel) + " · " + c.effort
    : c.ollamaModel ? "Ollama · " + c.ollamaModel : "Ollama not running";
  engine.classList.toggle("off", !ready);
  $("[data-openfolder]").hidden = !S.canOpenFolder;
  if (!team.size) S.workers.forEach((w) => team.add(w));
  renderTeam();
  renderHistory();
}

function renderTeam() {
  const box = $("[data-team]");
  const fixed = ["lead", "critic"].map((k) => `<span class="chip fixed" aria-pressed="true" style="--c:${S.roles[k].color}"><i></i>${S.roles[k].name} · ${S.roles[k].role}</span>`);
  const opt = S.workers.map((k) => `<button type="button" class="chip" data-role="${k}" aria-pressed="${team.has(k)}" style="--c:${S.roles[k].color}"><i></i>${S.roles[k].name} · ${S.roles[k].role}</button>`);
  box.innerHTML = fixed.join("") + opt.join("");
  $$("[data-role]", box).forEach((b) => b.onclick = () => {
    const k = b.dataset.role;
    if (team.has(k)) { if (team.size > 1) team.delete(k); } else team.add(k);
    renderTeam();
  });
}

function renderHistory() {
  $("[data-history]").innerHTML = S.missions.map((m) =>
    `<li><button type="button" data-mid="${m.id}" class="${M && M.id === m.id ? "on" : ""}"><b>${esc(m.goal)}</b><span>${m.status} · ${ago(m.started)} · ${m.tokens.toLocaleString()} tok</span></button><button type="button" class="del-m" data-del="${m.id}" title="Delete mission" aria-label="Delete mission">×</button></li>`
  ).join("") || `<li class="muted sm">No missions yet.</li>`;
  $$("[data-mid]").forEach((b) => b.onclick = () => open(b.dataset.mid));
  $$("[data-del]").forEach((b) => b.onclick = async (e) => {
    e.stopPropagation();
    const id = b.dataset.del;
    await api(`/api/missions/${id}`, null, "DELETE");
    if (M && M.id === id) {
      if (es) es.close();
      M = null;
      $("[data-empty]").hidden = false;
      $("[data-mission]").hidden = true;
      $("[data-panel]").hidden = true;
    }
    await load();
  });
}

// ---------- mission view ----------
function open(id) {
  if (es) es.close();
  M = { id, agents: {}, tasks: [], files: {}, feed: 0, status: "running", started: Date.now(), finished: null, tokens: 0, logs: {}, phase: 0 };
  $("[data-empty]").hidden = true;
  $("[data-mission]").hidden = false;
  $("[data-panel]").hidden = false;
  $("[data-agents]").innerHTML = "";
  $("[data-board]").innerHTML = "";
  $("[data-feed]").innerHTML = "";
  $("[data-files]").innerHTML = "";
  $("[data-feedcount]").textContent = "";
  $("[data-result]").innerHTML = `<p class="muted">The final deliverable appears here when the mission finishes.</p>`;
  renderHistory();
  es = new EventSource(`/api/missions/${id}/events${accessCode ? `?code=${encodeURIComponent(accessCode)}` : ""}`);
  es.onmessage = (e) => handle(JSON.parse(e.data));
  es.onerror = () => { if (M?.status !== "running") es.close(); };
}

function handle(ev) {
  switch (ev.type) {
    case "snapshot": {
      const m = ev.mission;
      Object.assign(M, { goal: m.goal, status: m.status, started: m.started, finished: m.finished, tokens: m.tokens || 0, replay: m.status !== "running" });
      $("[data-mgoal]").textContent = m.goal;
      for (const [k, a] of Object.entries(m.agents)) { M.agents[k] = { ...a, status: "idle", task: null }; agentCard(k); }
      setStatus(m.status === "running" ? "running" : m.status);
      break;
    }
    case "agent": {
      const a = M.agents[ev.agent];
      const prev = a.task;
      if (ev.status) a.status = ev.status;
      if (ev.task !== undefined) a.task = ev.task;
      if (ev.task && ev.task !== prev) logSep(ev.agent, ev.task);
      updateAgent(ev.agent);
      phase();
      break;
    }
    case "delta": M.logs[ev.agent] && (M.logs[ev.agent].streamed = true); appendLog(ev.agent, ev.kind, ev.text); break;
    case "output": {
      const L = M.logs[ev.agent];
      if (L && !L.streamed) appendLog(ev.agent, "text", ev.text.replace(/```file:[^\n]*\n[\s\S]*?```/g, (m) => "[saved " + m.split("\n")[0].slice(8) + "]") + "\n");
      if (L) L.node = null;
      break;
    }
    case "tokens":
      M.tokens = ev.total; M.agents[ev.agent].tokens = ev.agentTokens;
      $("[data-tokens]").textContent = M.tokens.toLocaleString();
      updateAgent(ev.agent);
      break;
    case "plan": M.tasks = ev.tasks; renderBoard(); phase(); break;
    case "task": {
      const i = M.tasks.findIndex((t) => t.id === ev.task.id);
      if (i >= 0) M.tasks[i] = { ...M.tasks[i], ...ev.task }; else M.tasks.push(ev.task);
      renderBoard(); phase();
      break;
    }
    case "feed": addFeed(ev); break;
    case "file": M.files[ev.path] = ev.by; renderFiles(); if (ev.path === "FINAL.md") loadResult(); break;
    case "status":
      M.status = ev.status; M.finished = ev.t; setStatus(ev.status); phase();
      if (ev.status !== "running") {
        if (es) es.close();
        for (const k in M.agents) { const c = $(`#ag-${k} .cur`); c && c.remove(); }
        if (!M.replay) load();
        if (M.files["FINAL.md"]) tab("result");
      }
      break;
  }
}

function agentCard(k) {
  const a = M.agents[k];
  const el = document.createElement("article");
  el.className = "agent"; el.id = "ag-" + k; el.style.setProperty("--c", a.color);
  el.innerHTML = `<div class="a-head"><div class="av">${a.name[0]}</div><div class="a-name"><b>${a.name}</b><span>${a.role}</span></div><span class="a-state">idle</span></div>
    <div class="a-task"><em>No task yet</em></div><div class="a-log" aria-live="off"><span class="idle">Waiting for work…</span></div>
    <div class="a-foot"><span data-tok>0 tokens</span><span data-files>0 files</span></div>`;
  $("[data-agents]").appendChild(el);
  M.logs[k] = { el: $(".a-log", el), node: null, kind: null, started: false };
}

function updateAgent(k) {
  const a = M.agents[k], el = $("#ag-" + k);
  if (!el) return;
  const st = $(".a-state", el);
  st.className = "a-state " + a.status; st.textContent = a.status;
  el.classList.toggle("live", a.status === "thinking" || a.status === "writing");
  $(".a-task", el).innerHTML = a.task ? esc(a.task) : "<em>No task yet</em>";
  $("[data-tok]", el).textContent = (a.tokens || 0).toLocaleString() + " tokens";
  $("[data-files]", el).textContent = Object.values(M.files).filter((v) => v === k).length + " files";
}

function logSep(k, title) {
  const L = M.logs[k];
  if (!L) return;
  if (!L.started) { L.el.innerHTML = ""; L.started = true; }
  else { const s = document.createElement("span"); s.className = "sep"; s.textContent = "▸ " + title; L.el.appendChild(s); }
  L.node = null;
}

function appendLog(k, kind, text) {
  const L = M.logs[k];
  if (!L) return;
  if (!L.started) { L.el.innerHTML = ""; L.started = true; }
  if (!L.node || L.kind !== kind) {
    $(".cur", L.el)?.remove();
    L.node = document.createElement("span");
    if (kind === "thinking") L.node.className = "th";
    L.el.appendChild(L.node);
    if (kind === "thinking") L.el.appendChild(document.createTextNode("\n"));
    L.kind = kind;
    const cur = document.createElement("span"); cur.className = "cur"; L.el.appendChild(cur);
  }
  L.node.textContent += text;
  const cur = $(".cur", L.el); if (cur) L.el.appendChild(cur);
  const near = L.el.scrollHeight - L.el.scrollTop - L.el.clientHeight < 80;
  if (near) L.el.scrollTop = L.el.scrollHeight;
}

function renderBoard() {
  const groups = [["running", "Working"], ["queued", "Queued"], ["done", "Done"], ["failed", "Failed"], ["skipped", "Skipped"]];
  const byId = Object.fromEntries(M.tasks.map((t) => [t.id, t]));
  $("[data-board]").innerHTML = groups.map(([st, label]) => {
    const ts = M.tasks.filter((t) => t.status === st);
    if (!ts.length) return "";
    return `<div class="col"><h4>${label}<span>${ts.length}</span></h4>${ts.map((t) => {
      const r = S.roles[t.role];
      return `<div class="task ${st}" style="--c:${r.color}"><div class="t-top"><span class="dot">${r.name[0]}</span><b>${esc(t.title)}</b></div>
        ${t.summary ? `<p>${esc(t.summary)}</p>` : `<p>${esc(t.brief || "")}</p>`}
        ${t.depends?.length ? `<div class="deps">after ${t.depends.map((d) => esc(byId[d]?.title || d)).join(", ")}</div>` : ""}
        ${st === "running" ? `<div class="bar"><i></i></div>` : ""}</div>`;
    }).join("")}</div>`;
  }).join("") || `<p class="muted">Ava is writing the plan…</p>`;
  const done = M.tasks.filter((t) => t.status === "done").length;
  $("[data-taskcount]").textContent = `${done}/${M.tasks.length}`;
}

function addFeed(ev) {
  const sys = ev.from === "system";
  const r = sys ? { name: "Hive", color: "#3f3f46" } : S.roles[ev.from] || { name: ev.from, color: "#888" };
  const li = document.createElement("li");
  if (sys) li.className = "sys";
  li.innerHTML = `<span class="dot" style="--c:${r.color};${sys ? "color:#fafafa" : ""}">${sys ? "⬡" : r.name[0]}</span><div><b>${esc(r.name)}</b><time>${ago(ev.t)}</time><p>${esc(ev.text)}</p></div>`;
  $("[data-feed]").appendChild(li);
  M.feed++;
  if ($('[data-tab="feed"]').getAttribute("aria-selected") !== "true") $("[data-feedcount]").textContent = M.feed;
  const body = $('[data-body="feed"]'); body.scrollTop = body.scrollHeight;
}

function renderFiles() {
  const entries = Object.entries(M.files);
  $("[data-filecount]").textContent = entries.length;
  $("[data-files]").innerHTML = entries.map(([p, by]) => `<li><button type="button" data-path="${esc(p)}"><span class="dot" style="--c:${S.roles[by]?.color || "#888"}"></span>${esc(p)}<small>${S.roles[by]?.name || ""}</small></button></li>`).join("")
    || `<li class="muted sm">Files the agents save show up here.</li>`;
  $$("[data-path]").forEach((b) => b.onclick = () => viewFile(b.dataset.path));
  for (const k in M.agents) updateAgent(k);
}

async function fileText(p) {
  const r = await fetch(`/api/missions/${M.id}/file?path=${encodeURIComponent(p)}`, accessCode ? { headers: { "x-hive-code": accessCode } } : {});
  return r.ok ? r.text() : "";
}
async function viewFile(p) {
  $("[data-vtitle]").textContent = p;
  $("[data-vdownload]").href = `/api/missions/${M.id}/file?path=${encodeURIComponent(p)}&download=1${accessCode ? `&code=${encodeURIComponent(accessCode)}` : ""}`;
  $("[data-vbody]").textContent = "Loading…";
  $("[data-viewer]").showModal();
  $("[data-vbody]").textContent = await fileText(p);
}
async function loadResult() { $("[data-result]").innerHTML = md(await fileText("FINAL.md")); }

function setStatus(st) {
  const el = $("[data-status]");
  el.className = "m-status " + st;
  el.textContent = { running: "Running", done: "Complete", stopped: "Stopped", failed: "Failed" }[st] || st;
  $("[data-stop]").hidden = st !== "running";
}

function phase() {
  const a = M.agents;
  const planning = a.lead && a.lead.task === "Planning the mission" && ["thinking", "writing"].includes(a.lead.status);
  const working = M.tasks.some((t) => t.status === "running");
  const reviewing = a.critic && ["thinking", "writing"].includes(a.critic.status);
  const finalizing = a.lead && a.lead.task === "Writing the final deliverable" && ["thinking", "writing"].includes(a.lead.status);
  const cur = M.status !== "running" ? (M.status === "done" ? 4 : -1) : finalizing ? 3 : reviewing ? 2 : working || M.tasks.length ? 1 : planning ? 0 : 0;
  M.phase = Math.max(M.phase, cur);
  const steps = ["Plan", "Work in parallel", "Review", "Final deliverable"];
  $("[data-flow]").innerHTML = steps.map((s, i) => `<span class="step ${i < M.phase || M.phase === 4 ? "ok" : i === M.phase && M.status === "running" ? "on" : ""}"><i></i>${i + 1}. ${s}</span>`).join("");
}

setInterval(() => {
  if (!M || !M.started) return;
  const end = M.status === "running" ? Date.now() : (M.finished || Date.now());
  const s = Math.max(0, Math.round((end - M.started) / 1000));
  $("[data-elapsed]").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}, 1000);

// ---------- tabs ----------
function tab(name) {
  $$("[data-tab]").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === name));
  $$("[data-body]").forEach((b) => (b.hidden = b.dataset.body !== name));
  if (name === "feed") $("[data-feedcount]").textContent = "";
}
$$("[data-tab]").forEach((b) => (b.onclick = () => tab(b.dataset.tab)));

// ---------- actions ----------
$("[data-new]").onsubmit = async (e) => {
  e.preventDefault();
  const goal = $("[data-goal]").value.trim();
  $("[data-err]").textContent = "";
  const btn = $("[data-launch]");
  btn.disabled = true;
  try {
    const { id } = await api("/api/missions", { goal, team: [...team] });
    await load();
    open(id);
    tab("board");
  } catch (err) {
    $("[data-err]").textContent = err.message;
  } finally {
    btn.disabled = false;
  }
};
$$("[data-ex]").forEach((b) => (b.onclick = () => { $("[data-goal]").value = b.dataset.ex; $("[data-goal]").focus(); }));
$("[data-stop]").onclick = () => M && api(`/api/missions/${M.id}/stop`, {});
$("[data-openfolder]").onclick = () => M && api(`/api/missions/${M.id}/open`, {});
$("[data-vclose]").onclick = () => $("[data-viewer]").close();
$("[data-goal]").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) $("[data-new]").requestSubmit(); });

// ---------- settings ----------
const dlg = $("[data-settings]"), form = $("[data-settings-form]");
function syncSettings() {
  const p = form.provider.value;
  $("[data-claude-opts]").hidden = p !== "claude";
  $("[data-ollama-opts]").hidden = p !== "ollama";
}
$("[data-open-settings]").onclick = async () => {
  await load();
  const c = S.config;
  $("[data-cmodels]").innerHTML = S.claudeModels.map((m) => `<option value="${m.id}">${m.label}</option>`).join("");
  $("[data-omodels]").innerHTML = S.ollamaModels.map((m) => `<option>${esc(m)}</option>`).join("") || `<option value="">Ollama isn't running</option>`;
  form.provider.value = c.provider;
  form.claudeModel.value = c.claudeModel; form.effort.value = c.effort; form.concurrency.value = String(c.concurrency);
  form.ollamaModel.value = c.ollamaModel || "";
  form.apiKey.value = "";
  $("[data-keystate]").textContent = c.hasKey ? "(saved)" : "(none yet)";
  $("[data-clearkey]").hidden = !c.hasKey;
  syncSettings();
  dlg.showModal();
};
$("[data-clearkey]").onclick = async () => {
  await api("/api/config", { clearKey: true });
  $("[data-keystate]").textContent = "(none yet)";
  $("[data-clearkey]").hidden = true;
  await load();
};
form.addEventListener("change", syncSettings);
dlg.addEventListener("close", async () => {
  if (dlg.returnValue !== "save") return;
  try {
    await api("/api/config", {
      provider: form.provider.value, claudeModel: form.claudeModel.value, effort: form.effort.value,
      concurrency: +form.concurrency.value, ollamaModel: form.ollamaModel.value, apiKey: form.apiKey.value,
    });
    await load();
  } catch (err) {
    $("[data-err]").textContent = err.message;
  }
});

load().then(() => { if (S.missions[0]) open(S.missions[0].id); });
