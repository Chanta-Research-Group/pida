import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

test("CLI help, command dispatch and published command reference stay aligned", () => {
  const read = path => readFileSync(path, "utf8");
  const source = read("src/cli.ts");
  const help = execFileSync(process.execPath, ["dist/cli.js", "--help"], {encoding:"utf8"});
  const lines = text => text.split(/\r?\n/).filter(line => line.startsWith("  pida "));
  const rows = lines(help);
  const doc = read("docs/COMMANDS.md").split("## 명령 목록")[1].split("## ")[0];
  assert.deepEqual(lines(doc), rows);
  assert.ok(JSON.parse(read("package.json")).files.includes("docs/COMMANDS.md"));
  const commands = new Set(["help", ...Array.from(source.matchAll(/^    case "([^"]+)":/gm), m => m[1])]);
  const forms = rows.map(line => line.trim().split(/  +/)[0]);
  assert.equal(new Set(forms).size, forms.length);
  assert.deepEqual(new Set(forms.map(form => form.split(" ")[1])), commands);
  for (const form of forms) {
    assert.match(form, /^pida [a-z][a-z0-9-]*(?: |$)/);
    assert.doesNotMatch(form, /\[(?:dir|workspace|workspace-directory)\]|--[\w-]*[_A-Z]/);
  }
  const options = text => new Set(text.match(/--[a-z][a-z0-9-]*/g) ?? []);
  const handler = source.slice(source.indexOf("async function main("));
  assert.ok(handler.includes("switch (command)"));
  const declared = options(help);
  for (const flag of options(handler)) assert.ok(declared.has(flag), "Undocumented option " + flag);
});

test("documented forms include literal subcommands selected by the dispatcher", () => {
  const source = readFileSync("src/cli.ts", "utf8").split("switch (command) {")[1];
  const doc = readFileSync("docs/COMMANDS.md", "utf8");
  for (const block of source.split(/^    case "/m).slice(1)) {
    const command = block.split('"')[0];
    for (const [, action] of block.matchAll(/(?:args\[0\]|action) [!=]== "([a-z][a-z0-9-]*)"/g)) {
      const form = "  pida " + command + " " + action + " ";
      assert.ok(doc.includes(form), "Missing usage for " + form.trim());
    }
  }
});

test("interactive menu rejects invalid arguments before opening a workspace", () => {
  assert.throws(() => execFileSync(process.execPath, ["dist/cli.js", "menu", "--unknown"], {stdio:"pipe"}), /Use pida menu/);
});
