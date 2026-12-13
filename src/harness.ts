import { randomUUID } from "node:crypto";
import { isAbsolute, join, relative, sep } from "node:path";
import { lstatSync, mkdirSync, readFileSync, realpathSync, readdirSync, statSync, rmdirSync } from "node:fs";
import { spawn } from "node:child_process";
import { canonical, savePrivate, sha256 } from "./private-state.js";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const bad = () => Error("HARNESS_INCOMPLETE");

function parse(raw: string, kind: string, expected?: string) {
  let id = "", report = "", complete = false, active = false;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    if (e.type === "error" || e.type === "session.error" || e.aborted) throw bad();
    if (kind === "opencode") {
      if (typeof e.sessionID !== "string" || !/^[\w-]{1,160}$/.test(e.sessionID) ||
          (id && id !== e.sessionID)) throw bad();
      id = e.sessionID;
      if (e.type === "step_start") { active = true; complete = false; report = ""; }
      if (active && e.type === "text" && typeof e.part?.text === "string") report += e.part.text;
      if (e.type === "step_finish") { complete = active && e.part?.reason === "stop"; active = false; }
    } else {
      if (e.type === "session") {
        if (id || e.id !== expected) throw bad();
        id = e.id;
      }
      if (e.type === "agent_start") { active = true; complete = false; }
      if (e.type === "agent_end") {
        const last = e.messages.at(-1);
        complete = active && last?.role === "assistant" && last.stopReason === "stop" &&
          !e.willRetry && e.isTerminal !== false;
        active = false;
        report = complete ? last.content.filter((c: any) => c.type === "text" &&
          typeof c.text === "string").map((c: any) => c.text).join("\n") : "";
      }
    }
  }
  if (!complete || !id || (expected && id !== expected) || !report.trim() || report.length > 12000) throw bad();
  return { id, report };
}

function run(bin: string, args: string[], cwd: string, env: Record<string,string>, task: string) {
  return new Promise<string>((resolve, reject) => {
    const grouped = process.platform !== "win32";
    const child = spawn(bin, args, { cwd, env, shell: false, detached: grouped, windowsHide: true });
    const chunks: Buffer[] = [];
    let size = 0, failed = false;
    function stop() {
      if (failed) return;
      failed = true;
      try {
        if (grouped && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill();
      } catch { /* leave the session locked */ }
      child.stdout.destroy(); child.stderr.destroy(); child.stdin.destroy();
      reject(bad());
    }
    const timer = setTimeout(stop, 90000);
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    for (const stream of [child, child.stdin, child.stdout, child.stderr]) stream.once("error", stop);
    child.stderr.resume();
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1048576) stop();
      else chunks.push(chunk);
    });
    child.once("close", code => {
      clearTimeout(timer);
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      if (failed || code !== 0) reject(bad());
      else resolve(Buffer.concat(chunks).toString("utf8"));
    });
    child.stdin.end(task);
  });
}

function history(dir: string, id: string) {
  const files = readdirSync(dir).filter(name => name.endsWith("_" + id + ".jsonl"));
  if (files.length !== 1) throw bad();
  const path = join(dir, files[0]!);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw bad();
  const raw = readFileSync(path, "utf8");
  const lines = raw.split("\n", 2);
  const first = JSON.parse(lines[0]!);
  const header = first.type === "title" ? JSON.parse(lines[1]!) : first;
  if (header.type !== "session" || header.id !== id) throw bad();
  return sha256(raw);
}

/** Trusted operator input only. Never expose profiles or executable selection as a model tool. */
export async function harnessCommand(args: string[]) {
  const [mode, profile, ref] = args;
  if (!profile || !(mode === "new" && args.length === 2 ||
      mode === "resume" && args.length === 3 && ref && uuid.test(ref)))
    throw Error("Use harness new PROFILE or harness resume PROFILE REF");
  const file = realpathSync(profile);
  const config = JSON.parse(readFileSync(file, "utf8"));
  const { kind, executable, checkout, home, model, envKeys = [] } = config;
  if (!["opencode","pi","omp"].includes(kind) || ![home, executable, checkout].every(isAbsolute) ||
      !statSync(executable).isFile() || ![home, checkout].every(p => statSync(p).isDirectory()) ||
      !Array.isArray(envKeys) || !envKeys.every(k => typeof k === "string" && /^[A-Z][A-Z0-9_]*$/.test(k)) ||
      (model !== undefined && (typeof model !== "string" || !/^[\w.][\w.:/-]{0,199}$/.test(model))))
    throw Error("HARNESS_PROFILE");
  const bin = realpathSync(executable), cwd = realpathSync(checkout);
  const env: Record<string,string> = {};
  for (const key of envKeys) {
    if (!process.env[key]) throw Error("HARNESS_ENV");
    env[key] = process.env[key]!;
  }
  env.HOME = realpathSync(home);
  env.PATH = process.env.PATH ?? "";
  const root = file + ".sessions";
  for (const path of [file, env.HOME]) {
    const rel = relative(cwd, path);
    if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) throw Error("HARNESS_PRIVATE_PATH");
  }
  const binding = sha256(canonical({ config, bin, cwd, env }));
  const sessionRef = ref ?? randomUUID();
  const dir = join(root, sessionRef), receipt = join(dir, "receipt.json"), lock = join(dir, "busy");
  let task = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    task += chunk;
    if (task.length > 8000) throw Error("HARNESS_INPUT");
  }
  if (!task.trim() || task.includes("\0")) throw Error("HARNESS_INPUT");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!lstatSync(root).isDirectory()) throw bad();
  if (!ref) mkdirSync(dir, { mode: 0o700 });
  if (!lstatSync(dir).isDirectory()) throw bad();
  try { mkdirSync(lock, { mode: 0o700 }); } catch { throw Error("HARNESS_BUSY_OR_UNKNOWN"); }
  let dispatched = false, saved = false;
  try {
    const old = ref ? JSON.parse(readFileSync(receipt, "utf8")) : undefined;
    if (ref && (old?.binding !== binding || old?.sessionRef !== ref ||
        typeof old.id !== "string" || !/^[\w-]{1,160}$/.test(old.id))) throw Error("HARNESS_DRIFT");
    const oc = kind === "opencode";
    const id = old?.id ?? (oc ? undefined : sessionRef);
    if (!oc && ref && (id !== ref || history(dir, id) !== old.history)) throw Error("HARNESS_HISTORY");
    const argv = oc ? ["run","--format","json","--agent","plan",...(ref ? ["--session",id] : [])] :
      ["--print","--mode","json","--session-dir",dir,"--session-id",id,
        ...(kind === "pi" ? ["--no-extensions","--no-mcp","--tools","read,grep,find,ls"] :
          ["--offline","--no-tools","--tools","read,grep,glob"])];
    if (model) argv.push("--model",model);
    dispatched = true;
    const raw = await run(bin, argv, cwd, env, task);
    let result;
    try { result = parse(raw, kind, id); } catch { throw bad(); }
    const digest = oc ? undefined : history(dir, result.id);
    if (!oc && old && old.history === digest) throw bad();
    savePrivate(receipt, { binding, sessionRef, id: result.id, history: digest, turns: (old?.turns ?? 0) + 1 });
    saved = true;
    console.log(JSON.stringify({ kind, sessionRef, report: result.report, verification: "pending" }));
  } finally {
    if (!dispatched || saved) rmdirSync(lock);
  }
}
