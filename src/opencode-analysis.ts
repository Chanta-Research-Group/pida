import { canonical, sha256 } from "./private-state.js";
import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { AnalysisAdapter } from "./analysis-delegation.js";

/** The host must provide an isolated checkout, approved CLI and restricted provider environment. */
export function openCodeAnalysis(options: {
  executable: string; checkout: string; env: Record<string, string>;
  timeoutMs?: number; isolatedHost: true;
}): AnalysisAdapter {
  const { executable, checkout, timeoutMs = 90000 } = options;
  if (options.isolatedHost !== true || !options.env || options.env === process.env ||
      !isAbsolute(executable) || !isAbsolute(checkout) || !statSync(executable).isFile() ||
      !statSync(checkout).isDirectory() || !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 || timeoutMs > 600000) throw Error("OPENCODE_CONFIG");
  const bin = realpathSync(executable), cwd = realpathSync(checkout), env = { ...options.env };
  return {
    id: "opencode",
    binding: sha256(canonical({ bin, cwd, env })),
    async analyze(instruction, signal) { return (await this.turn!(instruction, signal)).report; },
    turn(instruction, signal, previous) {
      signal.throwIfAborted();
      return new Promise<{report:string; sessionId:string}>((resolve,reject) => {
        const grouped = process.platform !== "win32";
        const child = spawn(bin, ["run", "--format", "json", "--agent", "plan", ...(previous ? ["--session", previous] : [])], {
          cwd, env, shell: false, detached: grouped, windowsHide: true, stdio: "pipe",
        });
        const chunks: Buffer[] = [];
        let size = 0, failed = false;
        function stop() {
          if (failed) return;
          failed = true;
          if (child.pid) {
            try { if (grouped) process.kill(-child.pid, "SIGKILL"); else child.kill(); }
            catch { /* termination unconfirmed */ }
          }
          child.stdout.destroy(); child.stderr.destroy(); child.stdin.destroy();
          reject(Error("OPENCODE_INCOMPLETE"));
        }
        const timer = setTimeout(stop, timeoutMs);
        signal.addEventListener("abort", stop, { once: true });
        child.on("error", stop);
        child.stdin.on("error", stop);
        child.stdout.on("error", stop);
        child.stderr.on("error", stop);
        child.stderr.resume();
        child.stdout.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1048576) stop();
          else chunks.push(chunk);
        });
        child.once("close", code => {
          clearTimeout(timer);
          signal.removeEventListener("abort", stop);
          if (failed) return;
          try {
            if (code !== 0) throw Error();
            const result = parseReport(Buffer.concat(chunks).toString("utf8"));
            if (previous && previous !== result.sessionId) throw Error();
            resolve(result);
          } catch { reject(Error("OPENCODE_INCOMPLETE")); }
        });
        if (signal.aborted) stop();
        else child.stdin.end(instruction);
      });
    },
  };
}

function parseReport(raw: string) {
  let session: string | undefined, text = "", complete = false, active = false;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const e = JSON.parse(line);
    if (typeof e.sessionID !== "string" || !e.sessionID || (session && session !== e.sessionID)
        || e.type === "error" || e.type === "session.error") throw Error();
    session = e.sessionID;
    if (e.type === "step_start") { text = ""; complete = false; active = true; }
    if (e.type === "text" && active && typeof e.part?.text === "string") text += e.part.text;
    if (e.type === "step_finish") {
      complete = active && e.part?.reason === "stop";
      active = false;
    }
  }
  if (!session || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(session) || !complete || !text.trim() || text.length > 12000) throw Error();
  return { report: text, sessionId: session };
}
