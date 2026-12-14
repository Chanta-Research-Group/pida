import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { runLocalPair, startLocalPair } from "../dist/index.js";
import { initWorkspace } from "../dist/workspace.js";

const options = { cpu: "fast", npu: "reader" };
const parallel = { mode: "parallel", cpu: "foreground-only", npu: "background-only" };
const task = {
  mode: "selective", question: "Which row says the process stopped for item B?",
  rows: [{ id: "L1", text: "Item A stopped" }, { id: "L2", text: "Item B stopped" }],
};
const good = { id: "L2", quote: "B stopped" };
const select = (...evidence) => JSON.stringify({ evidence });
function answer(res, content, finish_reason = "stop") {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ choices: [{ finish_reason, message: { role: "assistant", content } }] }));
}
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pair-"));
  const calls = [], servers = [], handlers = {};
  t.after(() => {
    for (const server of servers) { server.close(); server.closeAllConnections(); }
    rmSync(dir, { force: true, recursive: true });
  });
  initWorkspace(dir);
  const file = join(dir, "pida.config.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  config.agentProviders = [];
  for (const role of ["cpu", "npu"]) {
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      calls.push({ role, path: req.url, headers: req.headers, body });
      if (handlers[role]) handlers[role](res);
      else answer(res, select(good));
    }).listen(0, "127.0.0.1");
    servers.push(server);
    await once(server, "listening");
    const apiKeyEnv = "PIDA_PAIR_TEST_" + role;
    appendFileSync(join(dir, ".env"), apiKeyEnv + "=synthetic-" + role + "\n");
    config.agentProviders.push({ id: options[role], provider: {
      kind: "endpoint", modelId: role + "-model", api: "openai-completions", apiKeyEnv,
      baseUrl: "http://127.0.0.1:" + server.address().port + "/v1/", allowInsecureHttp: true,
      contextWindow: 8192, maxTokens: 128,
      ...(role === "npu" ? { compat: { maxTokensField: "max_completion_tokens" } } : {}),
    } });
  }
  const save = () => writeFileSync(file, JSON.stringify(config));
  save();
  return { dir, calls, config, save, handlers };
}

test("both requests arrive before either responds, and CPU can finish independently", async t => {
  const { dir, calls, handlers } = await fixture(t);
  const waiting = {};
  let release;
  for (const role of ["cpu","npu"]) handlers[role] = res => {
    waiting[role] = res;
    if (waiting.cpu && waiting.npu) {
      release = () => answer(waiting.npu, "second");
      answer(waiting.cpu, "first");
    }
  };
  const pending = startLocalPair(dir, { ...options, timeoutMs: 4000 }, parallel);
  assert.equal((await pending.cpu).text, "first");
  assert.equal(calls.length, 2);
  assert.equal(waiting.npu.writableEnded, false);
  release();
  assert.equal((await pending.npu).text, "second");
  for (const { role, path, body, headers } of calls) {
    assert.equal(path, "/v1/chat/completions");
    assert.equal(headers.authorization, "Bearer synthetic-" + role);
    assert.deepEqual(body.messages, [{ role: "user", content: parallel[role] }]);
    assert.equal(body.model, role + "-model");
    assert.equal(body[role === "cpu" ? "max_tokens" : "max_completion_tokens"], 128);
    assert.equal(body.stream, false);
    assert.equal(body.tools, undefined);
  }
});

test("structured exact match has no model or credential dependency and never escalates", async () => {
  const input = { mode: "rules", where: { item: "B", event: "stop" }, rows: [
    { id: "L1", fields: { item: "A", event: "stop" } },
    { id: "L2", fields: { item: "B", event: "stop" } },
  ] };
  assert.deepEqual((await runLocalPair("missing-workspace", options, input)).ids, ["L2"]);
  input.where.item = "C";
  assert.deepEqual(await runLocalPair("missing-workspace", options, input),
    { mode: "rules", status: "abstained", ids: [], attempts: [] });
  await assert.rejects(runLocalPair(".", options, { ...input, where: {} }), /INVALID_TASK/);
});

test("CPU success skips NPU, single roles never escalate, invalid evidence never supplies numbers", async t => {
  const { dir, calls, handlers } = await fixture(t);
  const result = await runLocalPair(dir, options, task);
  assert.equal(result.status, "candidate");
  assert.deepEqual(result.evidence, [good]);
  handlers.cpu = res => answer(res, JSON.stringify({ evidence: [good], value: 777 }));
  assert.equal((await runLocalPair(dir, options, { ...task, mode: "cpu" })).status, "abstained");
  await runLocalPair(dir, options, { ...task, mode: "npu" });
  assert.deepEqual(calls.map(c => c.role), ["cpu", "cpu", "npu"]);
});

test("independent retry sees the identical original only, including after domain rejection", async t => {
  const { dir, calls, handlers } = await fixture(t);
  for (const bad of ["cpu-private-draft", select(), select(good, good), select({ ...good, id: "missing" }),
    select({ ...good, quote: "A stopped" }), select({ id: "L1", quote: "A stopped" })]) {
    handlers.cpu = res => answer(res, bad);
    const result = await runLocalPair(dir, {
      ...options, validateEvidence: items => items.length === 1 && items[0].id === "L2",
    }, task);
    assert.equal(result.status, "candidate");
    assert.deepEqual(result.evidence, [good]);
    assert.deepEqual(result.attempts.map(a => a.role), ["cpu", "npu"]);
    assert.deepEqual(calls.at(-1).body.messages, calls.at(-2).body.messages);
    assert.doesNotMatch(JSON.stringify(calls.at(-1)), /cpu-private-draft|synthetic-cpu/);
  }
  assert.equal(calls.length, 12);
  handlers.npu = res => answer(res, select());
  const result = await runLocalPair(dir, { ...options, validateEvidence: () => false }, task);
  assert.deepEqual(result.attempts.map(a => a.status), ["rejected", "abstained"]);
  assert.equal(result.status, "abstained");
  assert.deepEqual(result.evidence, []);
  assert.equal(calls.length, 14);
});

test("unavailable, truncated and oversized replies fail closed without leaking errors or following redirects", async t => {
  const { dir, calls, handlers, config } = await fixture(t);
  handlers.npu = res => answer(res, select(good), "length");
  handlers.cpu = res => {
    res.writeHead(307, { location: config.agentProviders[1].provider.baseUrl });
    res.end("private-error");
  };
  const result = await runLocalPair(dir, options, task);
  assert.deepEqual(result.attempts.map(a => a.status), ["unavailable", "invalid_response"]);
  assert.doesNotMatch(JSON.stringify(result), /private-error|synthetic|127\.0\.0\.1/);
  assert.equal(calls.length, 2);
  handlers.cpu = res => answer(res, "x".repeat(270_000));
  assert.equal((await runLocalPair(dir, options, task)).attempts[0].status, "invalid_response");
});

test("timeout keeps sibling result, cancellation stops escalation", async t => {
  const { dir, handlers, calls } = await fixture(t);
  handlers.npu = () => {};
  const result = await runLocalPair(dir, { ...options, timeoutMs: 500 }, parallel);
  assert.equal(result.cpu.attempt.status, "ok");
  assert.equal(result.npu.attempt.status, "timeout");
  const controller = new AbortController();
  handlers.cpu = () => controller.abort();
  const cancelled = await runLocalPair(dir, { ...options, signal: controller.signal }, task);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.attempts.length, 1);
  assert.equal(calls.length, 3);
});

test("closed tasks and trusted loopback targets only", async t => {
  const { dir, config, save, calls } = await fixture(t);
  await assert.rejects(runLocalPair(dir, options, { ...parallel, baseUrl: "http://other" }), /INVALID_TASK/);
  await assert.rejects(runLocalPair(dir, options, { ...task, rows: [task.rows[0], task.rows[0]] }), /DUPLICATE/);
  await assert.rejects(runLocalPair(dir, { ...options, npu: "fast" }, task), /SAME_TARGET/);
  await assert.rejects(runLocalPair(dir, { ...options, npu: "unknown" }, task), /INVALID_ROUTE/);
  config.agentProviders[1].provider.baseUrl = "https://example.invalid/v1";
  save();
  await assert.rejects(runLocalPair(dir, options, task), /LOOPBACK_REQUIRED/);
  assert.equal(calls.length, 0);
});

test("dual CLI reads one JSON task and rejects malformed input before dispatch", { timeout: 45000 }, async t => {
  const { dir, calls } = await fixture(t);
  async function cli(input) {
    const child = spawn(process.execPath, ["dist/cli.js", "dual", "fast", "reader", dir]);
    let out = "", err = "";
    child.stdout.on("data", chunk => out += chunk);
    child.stderr.on("data", chunk => err += chunk);
    child.stdin.end(input);
    const [code] = await once(child, "close");
    return { out, err, code };
  }
  const ok = await cli(JSON.stringify(parallel));
  assert.equal(ok.code, 0, ok.err);
  assert.equal(JSON.parse(ok.out).npu.attempt.role, "npu");
  const bad = await cli("secret-invalid");
  assert.equal(bad.code, 1);
  assert.match(bad.err, /DUAL_INVALID_JSON/);
  assert.doesNotMatch(bad.err, /secret-invalid/);
  assert.equal(calls.length, 2);
});

test("single route needs no sibling and pending host validation can be cancelled", {timeout:5000}, async t => {
  const {dir, config, save, calls} = await fixture(t);
  config.agentProviders.pop();
  save();
  const control = new AbortController();
  const result = await runLocalPair(dir, {...options, signal:control.signal,
    validateEvidence: (_, signal) => {
      queueMicrotask(() => control.abort());
      t.after(() => assert.equal(signal.aborted, true));
      return new Promise(() => {});
    }}, {...task, mode:"cpu"});
  assert.equal(result.status, "cancelled");
  assert.equal(result.attempts[0].status, "cancelled");
  assert.equal(calls.length, 1);
  const rules = await runLocalPair(dir, {...options, signal:control.signal},
    {mode:"rules",where:{item:"B"},rows:[{id:"r",fields:{item:"B"}}]});
  assert.equal(rules.status,"cancelled");
});

test("a stalled validator has a deadline and does not yield evidence", {timeout:5000}, async t => {
  const {dir, calls} = await fixture(t);
  let entered = false;
  const result = await runLocalPair(dir, {...options, timeoutMs:500,
    validateEvidence: () => { entered = true; return new Promise(() => {}); }
  }, {...task, mode:"npu"});
  assert.ok(entered);
  assert.equal(result.attempts[0].status, "timeout");
  assert.equal(result.status, "abstained");
  assert.equal(calls.length, 1);
});
