import { rmSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import {
  codexAnalysis,
  claudeCodeAnalysis,
  grokBuildAnalysis,
  deepSeekHarnessAnalysis,
  createAnalysisDelegation,
} from "../dist/index.js";

for (const [kind, factory] of Object.entries({
  codex: codexAnalysis,
  claude: claudeCodeAnalysis,
  grok: grokBuildAnalysis,
  dsh: deepSeekHarnessAnalysis,
})) {
  const executable = process.env[kind.toUpperCase() + "_TEST_BIN"];
  test(
    kind + " on loopback retains history after host reconstruction",
    { skip: !executable, timeout: 100000 },
    async (t) => {
      const home = mkdtempSync(join(tmpdir(), "mock-")),
        cwd = join(home, "repo");
      mkdirSync(cwd);
      execFileSync("git", ["init", "-q", cwd]);
      const server = createServer(async (req, res) => {
        let raw = "";
        for await (const p of req) raw += p;
        const text =
          raw.includes("SECOND_TASK") && raw.includes("FIRST_REPLY")
            ? "SECOND_REPLY"
            : raw.includes("FIRST_TASK")
              ? "FIRST_REPLY"
              : "MISSING";

        if (!raw) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        let seq = 0;
        const send = (o) =>
          res.write(
            "event: " + o.type + "\ndata: " + JSON.stringify({ sequence_number: seq++, ...o }) + "\n\n",
          );
        if (req.url.includes("/messages")) {
          send({
            type: "message_start",
            message: {
              id: "msg_1",
              type: "message",
              role: "assistant",
              model: "claude-sonnet-4-6",
              content: [],
              usage: { input_tokens: 15, output_tokens: 0 },
            },
          });
          send({ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
          send({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } });
          send({ type: "content_block_stop", index: 0 });
          send({
            type: "message_delta",
            delta: { stop_reason: "end_turn", stop_sequence: null },
            usage: { output_tokens: 1 },
          });
          send({ type: "message_stop" });
        } else if (req.url.includes("/responses")) {
          let item = {
            id: "msg_1",
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text, annotations: [] }],
            status: "completed",
          };
          send({
            type: "response.created",
            response: {
              id: "resp_1",
              object: "response",
              model: "grok-4.6",
              created_at: 1777777777,
              parallel_tool_calls: true,
              tools: [],
              tool_choice: "auto",
              status: "in_progress",
              output: [],
            },
          });
          send({
            type: "response.output_item.added",
            output_index: 0,
            item: { ...item, status: "in_progress", content: [] },
          });
          send({
            type: "response.output_text.delta",
            output_index: 0,
            content_index: 0,
            delta: text,
            item_id: "msg_1",
          });
          send({ type: "response.output_item.done", output_index: 0, item });
          send({
            type: "response.completed",
            response: {
              id: "resp_1",
              object: "response",
              model: "grok-4.6",
              created_at: 1777777777,
              parallel_tool_calls: true,
              tools: [],
              tool_choice: "auto",
              status: "completed",
              output: [item],
              usage: {
                input_tokens: 12,
                input_tokens_details: { cached_tokens: 0 },
                output_tokens_details: { reasoning_tokens: 0 },
                output_tokens: 1,
                total_tokens: 13,
              },
            },
          });
        } else {
          for (const finish_reason of [null, "stop"])
            res.write(
              "data: " +
                JSON.stringify({
                  id: "chatcmpl_1",
                  object: "chat.completion.chunk",
                  created: 1,
                  model: "deepseek-chat",
                  choices: [
                    {
                      index: 0,
                      delta: finish_reason ? {} : { role: "assistant", content: text },
                      finish_reason,
                    },
                  ],
                }) +
                "\n\n",
            );
          res.write("data: [DONE]\n\n");
        }
        res.end();
      }).listen(0, "127.0.0.1");
      await once(server, "listening");
      const base = "http://127.0.0.1:" + server.address().port;
      t.after(() => {
        server.closeAllConnections();
        server.close();
        rmSync(home, { recursive: true, force: true });
      });
      const env = {
        HOME: home,
        PATH: process.env.PATH,
        CODEX_HOME: home,
        ANTHROPIC_BASE_URL: base,
        ANTHROPIC_API_KEY: "fake",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        NO_PROXY: "127.0.0.1,localhost",
        GROK_XAI_API_BASE_URL: base,
        GROK_CLI_CHAT_PROXY_BASE_URL: base,
        XAI_API_KEY: "xai-test",
        XAI_API_BASE_URL: base,
        XAI_BASE_URL: base,
        GROK_API_BASE_URL: base,
        DEEPSEEK_API_KEY: "fake",
        DEEPSEEK_BASE_URL: base + "/v1",
      };
      writeFileSync(
        join(home, "config.toml"),
        'model = "gpt-5.4"\nmodel_provider = "stub"\n[model_providers.stub]\nname = "Stub"\nbase_url = "' +
          base +
          '/v1"\nwire_api = "responses"\n',
      );
      const make = (requestId) =>
        createAnalysisDelegation({
          workspaceId: "w",
          targetRef: "demo",
          agentId: "worker",
          directory: join(home, "ledger"),
          authorize: () => ({ requestId, revision: "rev" }),
          adapter: factory({ executable, env, checkout: cwd, isolatedHost: true, timeoutMs: 40000 }),
        });
      const ctx = {
        principal: { id: "owner", permissions: ["delegate:analyze"] },
        sessionId: "s",
        signal: new AbortController().signal,
      };
      const input = { targetRef: "demo", capability: "code.analyze", mode: "new", instruction: "FIRST_TASK" };
      const first = await make("one").execute(input, ctx);
      assert.equal(first.report.trim(), "FIRST_REPLY");
      const second = await make("two").execute(
        { ...input, mode: "resume", resumeRef: first.resumeRef, instruction: "SECOND_TASK" },
        ctx,
      );
      assert.equal(second.report.trim(), "SECOND_REPLY");
    },
  );
}
