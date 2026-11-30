import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Mission } from "../mission.js";
import { createServer } from "../server.js";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "hive-test-"));
}

test("Mission.parsePlan handles valid plans, duplicate IDs, and dependency cycles", () => {
  const root = makeTempDir();
  const m = new Mission({
    id: "m-plan",
    goal: "Build a test app",
    team: ["researcher", "engineer", "writer"],
    provider: { label: "Mock" },
    concurrency: 2,
    root,
  });

  const plan = m.parsePlan(`Here is the plan:
\`\`\`json
{
  "tasks": [
    { "id": "t1", "title": "Research", "role": "researcher", "brief": "Do research", "depends": ["t2"] },
    { "id": "t1", "title": "Code", "role": "engineer", "brief": "Write code", "depends": ["t1"] },
    { "id": "t2", "title": "Docs", "role": "writer", "brief": "Write docs", "depends": ["t1"] }
  ]
}
\`\`\``);

  assert.equal(plan.length, 3);
  const ids = new Set(plan.map((t) => t.id));
  assert.equal(ids.size, 3, "Duplicate IDs must be deduplicated");
  // Verify no cycles exist
  const byId = Object.fromEntries(plan.map((t) => [t.id, t]));
  const visiting = new Set();
  const visited = new Set();
  function hasCycle(id) {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const d of byId[id].depends) {
      if (hasCycle(d)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  }
  for (const t of plan) assert.equal(hasCycle(t.id), false, "Cycle must be broken");
  fs.rmSync(root, { recursive: true, force: true });
});

test("Mission.collect extracts safe files, blocks path traversal, and captures NOTE lines", () => {
  const root = makeTempDir();
  const m = new Mission({
    id: "m-collect",
    goal: "Test collect",
    team: ["engineer"],
    provider: { label: "Mock" },
    concurrency: 1,
    root,
  });

  m.collect("engineer", [
    "NOTE: Using plain JS.",
    "```file:src/app.js",
    "console.log('ok');",
    "```",
    "```file:../../evil.txt",
    "should not be written outside filesDir",
    "```",
  ].join("\n"));

  assert.ok(m.files["src/app.js"], "src/app.js should be saved");
  assert.equal(fs.readFileSync(path.join(m.filesDir, "src", "app.js"), "utf8"), "console.log('ok');\n");
  assert.equal(fs.existsSync(path.resolve(m.filesDir, "../../evil.txt")), false, "Traversal must not write outside filesDir");
  assert.ok(m.events.some((e) => e.type === "feed" && e.text === "Using plain JS."));
  fs.rmSync(root, { recursive: true, force: true });
});

test("Mission.run executes full pipeline end-to-end with mock provider", async () => {
  const root = makeTempDir();
  const mockProvider = {
    label: "MockProvider",
    async run({ user, onThinking, onText }) {
      onThinking("Thinking...");
      if (user.includes("Write a short plan")) {
        const text = `Plan:\n\`\`\`json\n{"tasks":[{"id":"t1","title":"Research","role":"researcher","brief":"Gather facts","depends":[]},{"id":"t2","title":"Build","role":"engineer","brief":"Write code","depends":["t1"]}]}\n\`\`\``;
        onText(text);
        return { text, tokens: 100, truncated: false };
      }
      if (user.includes("Your task: Build")) {
        const text = "```file:index.js\nexport const ok = true;\n```\nSUMMARY: Built index.js.";
        onText(text);
        return { text, tokens: 120, truncated: false };
      }
      if (user.includes("Write the final deliverable")) {
        const text = "```file:FINAL.md\n# Final Result\nAll done.\n```\nSUMMARY: Delivered FINAL.md.";
        onText(text);
        return { text, tokens: 150, truncated: false };
      }
      const text = "Completed.\nSUMMARY: Done.";
      onText(text);
      return { text, tokens: 80, truncated: false };
    },
  };

  const m = new Mission({
    id: "m-e2e",
    goal: "Build a tiny module",
    team: ["researcher", "engineer"],
    provider: mockProvider,
    concurrency: 2,
    root,
  });

  await m.run();

  assert.equal(m.status, "done");
  assert.equal(m.tasks.length, 2);
  assert.ok(m.tasks.every((t) => t.status === "done"));
  assert.ok(m.files["index.js"]);
  assert.ok(m.files["FINAL.md"]);
  assert.equal(m.tokens, 530);
  assert.ok(fs.existsSync(path.join(m.dir, "mission.json")));
  fs.rmSync(root, { recursive: true, force: true });
});

test("HTTP server serves UI, validates config, and blocks path traversal", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.ok(html.includes("<title>Hive"));

    const state = await fetch(`${base}/api/state`).then((r) => r.json());
    assert.ok(Array.isArray(state.workers));
    assert.ok(Array.isArray(state.claudeModels));

    const badCfg = await fetch(`${base}/api/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "invalid-provider" }),
    });
    assert.equal(badCfg.status, 400);

    const badMission = await fetch(`${base}/api/missions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ goal: "short" }),
    });
    assert.equal(badMission.status, 400);

    const trav = await fetch(`${base}/api/missions/nonexistent/file?path=../../package.json`);
    assert.equal(trav.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
