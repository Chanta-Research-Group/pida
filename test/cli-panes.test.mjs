import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { setTimeout as wait } from "node:timers/promises";
import xterm from "@xterm/headless";
import { paneArgs, layout, screenLine } from "../dist/cli-panes.js";

test("fixed pane names and strict syntax", () => {
  assert.deepEqual(paneArgs([".", "--panes", "--agents", "pi,pi,omp,pida"]).agents, [
    "pi",
    "pi",
    "omp",
    "pida",
  ]);
  for (const a of [
    ["--agents", "bash"],
    ["--main"],
    ["--panes"],
    ["--agents", "pi,pi,pi,pi,pi"],
    ["--agents", "pi,"],
    ["--session", "1"],
    ["--agents", "pi;opencode"],
  ])
    assert.throws(() => paneArgs(["--panes", ...a]), /Use pida/);
});

test("layout tiles without overlap and keeps focus when space runs out", () => {
  for (const count of [1, 2, 3, 4])
    for (const w of [40, 81, 82, 121])
      for (const h of [9, 20, 39, 60]) {
        const boxes = layout(count, count - 1, false, w, h),
          cells = new Set();
        assert.ok(boxes.some((b) => b.index === count - 1));
        for (const b of boxes)
          for (let y = b.y; y < b.y + b.height; y++)
            for (let x = b.x; x < b.x + b.width; x++) {
              assert.ok(x >= 0 && x < w && y > 0 && y < h - 1 && !cells.has(y * w + x));
              cells.add(y * w + x);
            }
        assert.equal(cells.size, w * (h - 2));
      }
  assert.equal(layout(4, 2, true, 160, 40)[0].index, 2);
});

test("render wide cells and styles without forwarding terminal control strings", async () => {
  const t = new xterm.Terminal({ allowProposedApi: true, cols: 30, rows: 10 });
  await new Promise((resolve) =>
    t.write("\x1b]0;private-title\x07\x1b[31m한글 OK\x1b[0m\x1b]52;c;aaaa\x07", resolve),
  );
  const str = screenLine(t, 0);
  assert.match(str, /한글 OK/);
  assert.doesNotMatch(str, /private-title|aaaa|\x1b\]/);
  assert.match(str, /38;5;1m/);
  t.dispose();
});

let native;
try {
  native = createRequire(import.meta.url)("node-pty");
} catch {}
test(
  "real nested PTYs isolate keystrokes, resize, restart and restore the parent",
  {
    skip: !native || process.platform === "win32",
    timeout: 18000,
  },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), "panel test-"));
    for (const name of ["pi", "omp", "opencode"])
      writeFileSync(
        join(root, name),
        `#!/bin/sh
test -t 0 && test -t 1 || exit 5
echo READY-${name}
while read -r line; do
  echo "$line" >> "${name}.log"
  stty size > "${name}.size"
  if [ "$line" = stop ]; then exit 7; fi
  echo "reply-${name}-$line"
done
`,
        { mode: 0o700 },
      );
    const app = native.spawn(
      process.execPath,
      [resolve("dist/cli.js"), "tui", root, "--panes", "--agents", "pi,omp"],
      {
        cwd: root,
        cols: 110,
        rows: 30,
        env: { ...process.env, PATH: root + ":" + process.env.PATH, TERM: "xterm-256color" },
      },
    );
    let raw = "",
      exit;
    app.onData((s) => (raw += s));
    app.onExit((e) => (exit = e));
    t.after(() => {
      if (!exit) app.kill();
      rmSync(root, { recursive: true, force: true });
    });
    async function until(f) {
      for (let i = 0; i < 160; i++) {
        if (f()) return;
        await wait(40);
      }
      assert.fail(JSON.stringify(raw.slice(-700)));
    }
    const file = (name) => (existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : "");
    await until(() => raw.includes("READY-pi") && raw.includes("READY-omp"));
    app.write("\x1b[200~\x07qy\x1b[201~");
    await wait(100);
    assert.equal(exit, undefined);
    app.write("\x15");
    app.write("two\r");
    await until(() => file("omp.log") === "two\n");
    assert.equal(file("pi.log"), "");
    app.write("\x071one\r");
    await until(() => file("pi.log") === "one\n");
    assert.equal(file("pi.size").trim(), "27 54");
    app.write("\x07z");
    await until(() => raw.includes("ZOOM"));
    app.resize(99, 25);
    await wait(250);
    app.write("stop\r");
    await until(() => raw.includes("exit 7"));
    assert.equal(file("pi.size").trim(), "22 98");
    raw = "";
    app.write("\x07r");
    await until(() => raw.includes("READY-pi"));
    app.write("\x07o");
    await until(() => raw.includes("READY-opencode"));
    app.write("\x07xy\x072still\r");
    await until(() => file("omp.log") === "two\nstill\n");
    app.write("\x07qy");
    await until(() => exit);
    assert.equal(exit.exitCode, 0);
    assert.match(raw, /\x1b\[\?1049l/);
  },
);

test("shell starts independent terminals and routes bare commands without a server", {
  skip: !native || process.platform === "win32",
  timeout: 18000,
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "shell test-"));
  writeFileSync(join(root, "pwsh"), '#!/bin/sh\ntest "$1" = -NoLogo || exit 1\necho $$ >> shells\nexec /bin/sh -i\n', { mode: 0o700 });
  for (const name of ["opencode", "omp"])
    writeFileSync(join(root, name), `#!/bin/sh
echo ready >> ${name}.log
while read -r line; do echo "$line" >> ${name}.log; done
`, { mode: 0o700 });
  const app = native.spawn(process.execPath, [resolve("dist/cli.js"), "shell", root], {
    cwd: root, cols: 115, rows: 34,
    env: { ...process.env, PATH: root + ":" + process.env.PATH, TERM: "xterm-256color" },
  });
  let raw = "", exit;
  app.onData(s => (raw += s));
  app.onExit(e => (exit = e));
  t.after(() => {
    if (!exit) app.kill();
    rmSync(root, { recursive: true, force: true });
  });
  const file = name => existsSync(join(root, name)) ? readFileSync(join(root, name), "utf8") : "";
  async function until(f) {
    for (let i = 0; i < 160; i++) {
      if (f()) return;
      await wait(40);
    }
    assert.fail(JSON.stringify(raw.slice(-700)));
  }
  await until(() => file("shells"));
  app.write("opencode\r");
  await until(() => file("opencode.log"));
  app.write("\x07n");
  await until(() => new Set(file("shells").trim().split("\n")).size === 2);
  app.write("omp\r");
  await until(() => file("omp.log"));
  app.write("second\r\x071first\r");
  await until(() => file("opencode.log") === "ready\nfirst\n" && file("omp.log") === "ready\nsecond\n");
  assert.equal(existsSync(join(root, "pida.config.json")), false);
  app.write("\x07qy");
  await until(() => exit);
  assert.equal(exit.exitCode, 0);
});
