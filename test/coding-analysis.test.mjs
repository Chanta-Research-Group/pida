import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import {
  codexAnalysis,
  claudeCodeAnalysis,
  grokBuildAnalysis,
  deepSeekHarnessAnalysis,
  createAnalysisDelegation,
} from "../dist/index.js";

const id = "01234567-89ab-4cde-8765-0123456789ab";
const ctx = {
  sessionId: "session",
  principal: { id: "worker", permissions: ["delegate:analyze"] },
  signal: new AbortController().signal,
};
const args = { capability: "code.analyze", mode: "new", instruction: "review", targetRef: "project" };
function home(t) {
  const dir = mkdtempSync(join(tmpdir(), "analysis-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("host list, grant, replay and session scope all include the selected adapter", async (t) => {
  const calls = [];
  const make = (name) => ({
    id: name,
    binding: "same",
    turn: async () => {
      calls.push(name);
      return { report: "ok", sessionId: id };
    },
  });
  let requestId = "one",
    enabled = true;
  const o = {
    workspaceId: "workspace",
    directory: home(t),
    agentId: "worker",
    targetRef: "project",
    adapter: make("first"),
    alternatives: [make("second")],
    authorize: (_, name) => (enabled || name === "first" ? { requestId, revision: "v1" } : undefined),
  };
  assert.throws(() => createAnalysisDelegation({ ...o, alternatives: [o.adapter] }), /CONFIG/);
  const tool = createAnalysisDelegation(o);
  const input = { ...args, adapterId: "second" };
  await assert.rejects(tool.execute({ ...args, adapterId: "unknown" }, ctx), /INPUT/);
  const first = await tool.execute(input, ctx);
  assert.equal(first.adapterId, "second");
  await assert.rejects(tool.execute(args, ctx), /CONFLICT/);
  enabled = false;
  await assert.rejects(tool.execute(input, ctx), /FORBIDDEN/);
  enabled = true;
  requestId = "two";
  const next = { ...input, mode: "resume", resumeRef: first.resumeRef };
  await assert.rejects(tool.execute({ ...next, adapterId: "first" }, ctx), /RESUME/);
  await tool.execute(next, ctx);
  assert.deepEqual(calls, ["second", "second"]);
});

const cases = [
  [
    codexAnalysis,
    'exec --sandbox read-only -c approval_policy="never" resume ' + id + " --json -",
    [
      { type: "thread.started", thread_id: id },
      { type: "turn.started" },
      { type: "item.completed", item: { type: "agent_message", text: "done" } },
      { type: "turn.completed" },
    ],
  ],
  [
    claudeCodeAnalysis,
    "--bare --print --output-format json --permission-mode plan --strict-mcp-config --tools Read,Grep,Glob --resume " +
      id,
    [
      {
        type: "result",
        subtype: "success",
        session_id: id,
        stop_reason: "end_turn",
        is_error: false,
        result: "done",
      },
    ],
  ],
  [
    grokBuildAnalysis,
    "--permission-mode plan --no-memory --no-subagents --disable-web-search --tools read_file,grep,glob --output-format json --resume " +
      id +
      " -p",
    [
      {
        type: "result",
        subtype: "success",
        session_id: id,
        stopReason: "end_turn",
        is_error: false,
        result: "done",
      },
    ],
  ],
  [
    deepSeekHarnessAnalysis,
    "headless --permission-mode read-only --approval-policy never --json --session-id session-" + id + " -",
    [
      { type: "session", sessionId: "session-" + id },
      { type: "status", phase: "turn_end", reason: { kind: "completed" } },
      { type: "final", sessionId: "session-" + id, reason: { kind: "completed" }, text: "done" },
    ],
  ],
];
for (const [factory, expected, rows] of cases)
  test(
    factory.name + " checks argv, stdin, terminal status and session identity",
    { skip: process.platform === "win32" },
    async (t) => {
      const checkout = home(t),
        executable = join(checkout, "test-cli");
      const session = factory === deepSeekHarnessAnalysis ? "session-" + id : id;
      writeFileSync(
        executable,
        `#!/usr/bin/env node
const task=require("node:fs").readFileSync(0,"utf8");
if(process.argv.slice(2).join(" ")!==process.env.EXPECTED)process.exit(4);
const rows=JSON.parse(process.env.ROWS);
if(task==="partial")rows.pop();
if(task==="error")rows.push({type:"error"});
let raw=rows.map(x=>JSON.stringify(x)).join("\\n");
if(task==="changed")raw=raw.replaceAll("01234567","11234567");
if(task==="--literal 한글"||["partial","changed","error"].includes(task))console.log(raw);
`,
        { mode: 0o700 },
      );
      const adapter = factory({
        checkout,
        executable,
        isolatedHost: true,
        env: { EXPECTED: expected, ROWS: JSON.stringify(rows), PATH: process.env.PATH },
      });
      const turn = (task) => adapter.turn(task, ctx.signal, session);
      assert.deepEqual(await turn("--literal 한글"), { sessionId: session, report: "done" });
      for (const task of ["partial", "changed", "error"]) await assert.rejects(turn(task), /INCOMPLETE/);
    },
  );

test("terminal refuses pipes and unknown executables", () => {
  for (const [name, message] of [
    ["codex", /interactive terminal/],
    ["sh", /Use pida terminal/],
  ]) {
    const proc = spawnSync(process.execPath, ["dist/cli.js", "terminal", name], { encoding: "utf8" });
    assert.equal(proc.status, 1);
    assert.match(proc.stderr, message);
  }
});
test(
  "terminal hands a real tty and the requested directory to the native CLI",
  { skip: process.platform !== "linux" || spawnSync("script", ["--version"]).status !== 0 },
  (t) => {
    const dir = home(t);
    writeFileSync(
      join(dir, "codex"),
      '#!/bin/sh\ntest -t 0 && test -t 1 && test "$PWD" = "$TEST_ROOT" && echo NATIVE_OK && exit 7\n',
      { mode: 0o700 },
    );
    const proc = spawnSync("script", ["-qec", 'node dist/cli.js terminal codex "$TEST_ROOT"', "/dev/null"], {
      encoding: "utf8",
      env: { ...process.env, TEST_ROOT: dir, PATH: dir + ":" + process.env.PATH },
    });
    assert.equal(proc.status, 7, proc.stderr);
    assert.match(proc.stdout, /NATIVE_OK/);
  },
);
