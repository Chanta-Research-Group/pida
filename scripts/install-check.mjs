// Smoke-test the checkout with its own npm ci dependencies. Never resolve a second graph.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const dir = await mkdtemp(fileURLToPath(new URL("../.pida-test-smoke-", import.meta.url)));
let server;
try {
  const init = spawn(process.execPath, [cli, "init"], {cwd:dir, stdio:["ignore","ignore","inherit"]});
  assert.equal((await once(init, "exit"))[0], 0, "CLI init failed");
  const configPath = join(dir, "pida.config.json"),
    config = JSON.parse(await readFile(configPath, "utf8"));
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  config.port = probe.address().port;
  await new Promise((ok) => probe.close(ok));
  await writeFile(configPath, JSON.stringify(config));
  const token = (await readFile(join(dir, ".env"), "utf8")).match(
    /PIDA_API_TOKEN=(.*)/,
  )[1];
  // Use the installed Node CLI for the long-running child to avoid orphaning package-manager grandchildren.
  server = spawn(
    process.execPath,
    [cli, "start"],
    { cwd: dir, stdio: ["ignore", "pipe", "pipe"] },
  );
  let out = "",
    err = "";
  server.stderr.on("data", (c) => (err += c));
  await new Promise((ok, fail) => {
    server.stdout.on("data", (c) => {
      out += c;
      if (out.includes("Pida ready:")) ok();
    });
    server.once("error", fail);
    server.once("exit", () => fail(new Error(err)));
  });
  assert.ok(!out.includes(token));
  const base = `http://127.0.0.1:${config.port}`;
  const request = async (path, body) => {
    const r = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(r.ok, true);
    return r;
  };
  const { sessionId } = await (await request("/v1/sessions", {})).json();
  const stream = await (
    await request(`/v1/sessions/${sessionId}/runs`, { prompt: "LOT-001" })
  ).text();
  assert.match(stream, /"status":"completed"/);
  assert.match(stream, /inspection/);
  assert.equal(
    (await (await request("/v1/provider")).json()).provider.kind,
    "mock",
  );
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await (await request("/v1/workbench")).json()).enabled, true);
  await request("/v1/workbench/file", { path: "input.txt", content: "installed" });
  assert.equal((await (await request("/v1/workbench/file?path=input.txt")).json()).content, "installed");
  // Exercise the compiled worker and WASM in the locked source installation.
  const runner = spawn(process.execPath, ["--input-type=module", "-e", `
    import { PidaWorkbench, createLocalPersonaProvider, workbenchPermissions } from 'pida-core';
    if (typeof createLocalPersonaProvider !== 'function') throw new Error('Packaged local memory provider is missing');
    const w = new PidaWorkbench('./worker-check');
    const principal = {id:'check', permissions:workbenchPermissions};
    await w.write(principal, 'test.js', 'assert(6*7===42); console.log("installed WASM");');
    const tool = w.tools().find(t=>t.name==='workspace_test');
    const result = await tool.execute({path:'test.js'}, {principal, signal:new AbortController().signal});
    if (!result.ok || result.assertions!==1) throw new Error('Packaged worker failed');
  `], {cwd:dir, stdio:["ignore","pipe","pipe"]});
  let workerError = ""; runner.stderr.on("data", c => workerError += c);
  assert.equal((await once(runner,"exit"))[0], 0, workerError);
  console.log(
    "PASS CLI init/start, sample tool, mock provider, UI response, workbench files and QuickJS worker.",
  );
} finally {
  if (server?.exitCode === null && server?.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill("SIGTERM");
    await stopped;
  }
  await rm(dir, { recursive: true, force: true });
}
