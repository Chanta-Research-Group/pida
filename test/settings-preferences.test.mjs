import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { initWorkspace, createWorkspace, workspaceEnvironment } from "../dist/workspace.js";
import { PidaClient } from "../dist/client.js";

test("operator settings · isolated credential, live route, team, tools, restart and deletion guards", async (t) => {
  const root = mkdtempSync(join(process.cwd(), ".pida-test-settings-"));
  initWorkspace(root);
  const calls = [];
  const endpoint = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (req.url === "/v1/models") {
      res.end(JSON.stringify({ data: [{ id: "local" }] }));
      return;
    }
    const payload = JSON.parse(body);
    calls.push({ auth: req.headers.authorization, model: payload.model, tools: payload.tools });
    if (payload.model === "wrong") {
      res.writeHead(400);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (delta, finish_reason) =>
      res.write(
        "data: " +
          JSON.stringify({
            id: "reply",
            object: "chat.completion.chunk",
            created: 1,
            model: payload.model,
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          "\n\n",
      );
    if (payload.tools?.length === 1 && payload.tools[0].function.name === "check_connection") {
      const receipt = payload.messages.find((m) => m.role === "tool")?.content;
      if (!receipt) {
        chunk(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: "call_1",
                type: "function",
                function: { name: "check_connection", arguments: "{}" },
              },
            ],
          },
          null,
        );
        chunk({}, "tool_calls");
      } else {
        chunk(
          { role: "assistant", content: JSON.stringify(receipt).match(/[a-f0-9]{8}/)?.[0] ?? "missing" },
          null,
        );
        chunk({}, "stop");
      }
      res.end("data: [DONE]\n\n");
      return;
    }
    for (const stop of [false, true])
      res.write(
        "data: " +
          JSON.stringify({
            id: "reply",
            object: "chat.completion.chunk",
            created: 1,
            model: payload.model,
            choices: [
              {
                index: 0,
                delta: stop ? {} : { role: "assistant", content: "OK" },
                finish_reason: stop ? "stop" : null,
              },
            ],
          }) +
          "\n\n",
      );
    res.end("data: [DONE]\n\n");
  }).listen(0, "127.0.0.1");
  await once(endpoint, "listening");
  let app;
  async function start() {
    app = await createWorkspace(root);
    app.server.listen(0, "127.0.0.1");
    await once(app.server, "listening");
    return new PidaClient({
      baseUrl: "http://127.0.0.1:" + app.server.address().port,
      token: () => workspaceEnvironment(root).PIDA_API_TOKEN,
    });
  }
  async function stop() {
    if (app) {
      app.server.closeAllConnections();
      await new Promise((ok) => app.server.close(ok));
      await app.close();
      app = undefined;
    }
  }
  t.after(async () => {
    await stop();
    endpoint.closeAllConnections();
    endpoint.close();
    rmSync(root, { force: true, recursive: true });
  });
  let client = await start(),
    p = await client.preferences();
  const change = async (d) => (p = await client.updatePreferences({ revision: p.revision, ...d }));
  const draft = {
    kind: "endpoint",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:" + endpoint.address().port + "/v1",
    authMode: "api-key",
    modelId: "local",
    apiKey: "test-secret",
    allowInsecureHttp: true,
    contextWindow: 4096,
    maxTokens: 512,
    reasoning: false,
    thinkingLevel: "off",
  };
  const save = { action: "save", id: "home", draft };
  const old = p.revision;
  await assert.rejects(change({ ...save, id: "invalid route" }));
  await assert.rejects(change({ ...save, draft: { ...draft, modelId: "wrong" } }));
  assert.equal((await client.preferences()).revision, old);
  await change(save);
  assert.equal(p.restart, false);
  const diagnostic = await client.diagnoseRoute("home", p.revision);
  assert.ok(diagnostic.verified, JSON.stringify(diagnostic));
  assert.ok(diagnostic.first >= 0);
  assert.ok(calls.slice(-2).every((c) => c.auth === "Bearer test-secret"));
  assert.doesNotMatch(
    JSON.stringify(p) + readFileSync(join(root, "pida.config.json"), "utf8"),
    /test-secret/,
  );
  await assert.rejects(change({ revision: old, action: "delete", id: "home" }), {
    code: "SETTINGS_CONFLICT",
  });
  await assert.rejects(change({ action: "resource", id: "tool/evil.js", enabled: true }));
  await change({ ...save, id: "other", draft: { ...draft, apiKey: "second-secret" } });
  await change({ action: "delete", id: "other" });
  assert.equal((await client.getAgentOverview()).providerRoutes.length, 1);
  const a = await client.createAgent({ name: "분석", providerRef: "home" });
  const b = await client.createAgent({ name: "검증" });
  const renamed = await client.renameAgent(b.id, "검토자", b.name);
  assert.equal(renamed.name, "검토자");
  await assert.rejects(client.renameAgent(b.id, "오래된 이름", b.name), { code: "SETTINGS_CONFLICT" });
  await assert.rejects(change({ action: "delete", id: "home" }), { code: "ROUTE_IN_USE" });
  await assert.rejects(change({ action: "team", lead: a.id, workers: [a.id] }));
  await change({ action: "team", lead: a.id, workers: [b.id] });
  await change({ action: "resource", id: "tool/lot-status.mjs", enabled: false });
  await change({ action: "concurrency", value: 1 });
  assert.ok(p.restart);
  await stop();
  client = await start();
  p = await client.preferences();
  assert.equal(p.restart, false);
  assert.equal(p.concurrency, 1);
  assert.deepEqual(p.team, { lead: a.id, workers: [b.id] });
  assert.deepEqual(app.config.tools.enabled, []);
  const job = await client.enqueueAgentJob(a.id, { input: "hello", requestId: "route-test" });
  for (let i = 0; i < 200; i++) {
    const current = await client.getAgentJob(a.id, job.id);
    if (!["running", "queued"].includes(current.status)) {
      assert.equal(current.status, "completed", current.code);
      break;
    }
    await wait(25);
  }
  const actual = calls.findLast((call) => call.tools);
  assert.ok(actual);
  assert.equal(app.getComposition().restartRequired, false);
  assert.equal(actual.auth, "Bearer test-secret");
  assert.ok(actual.tools.some((x) => x.function.name === "agent_delegate_batch"));
  assert.ok(!actual.tools.some((x) => x.function.name === "lot_status"));
  await change({
    ...save,
    id: "small",
    toolMode: "chat",
    draft: { ...draft, apiKey: "", authMode: "none", modelId: "small" },
  });
  const chat = await client.createAgent({ name: "요약", providerRef: "small" });
  const summary = await client.enqueueAgentJob(chat.id, { input: "hello", requestId: "chat-only" });
  for (let i = 0; i < 200; i++) {
    if ((await client.getAgentJob(chat.id, summary.id)).status === "completed") break;
    await wait(15);
  }
  assert.equal((await client.getAgentJob(chat.id, summary.id)).status, "completed");
  const chatCalls = calls.filter((c) => c.model === "small");
  assert.ok(chatCalls.length >= 2 && chatCalls.every((c) => !c.tools?.length));
  assert.ok(chatCalls.every((c) => c.auth !== "Bearer test-secret"));
  await assert.rejects(change({ action: "team", lead: chat.id, workers: [a.id] }), {
    code: "TEAM_LEAD_TOOLS",
  });
  await change({ action: "team", lead: null });
  await change({ action: "resource", id: "tool/lot-status.mjs", enabled: true });
});
