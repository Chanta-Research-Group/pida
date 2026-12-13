import { canonical, sha256 } from "./private-state.js";
import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { AnalysisAdapter } from "./analysis-delegation.js";

export interface AnalysisCliOptions {
  executable: string;
  checkout: string;
  env: Record<string, string>;
  timeoutMs?: number;
  isolatedHost: true;
}

export function analysisCli(id: string, options: AnalysisCliOptions,
  argv: (previous?: string) => string[],
  parseReport: (raw: string) => { sessionId: string; report: string }): AnalysisAdapter {
  const { executable, checkout, timeoutMs = 90000 } = options;
  if (options.isolatedHost !== true || !options.env || options.env === process.env ||
      !isAbsolute(executable) || !isAbsolute(checkout) || !statSync(executable).isFile() ||
      !statSync(checkout).isDirectory() || !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 || timeoutMs > 600000) throw Error(id.toUpperCase() + "_CONFIG");
  const bin = realpathSync(executable), cwd = realpathSync(checkout), env = { ...options.env };
  const adapter: AnalysisAdapter = {
    id,
    binding: sha256(canonical({ bin, cwd, env })),
    async analyze(instruction, signal) { return (await adapter.turn!(instruction, signal)).report; },
    turn(instruction, signal, previous) {
      signal.throwIfAborted();
      return new Promise<{report:string; sessionId:string}>((resolve,reject) => {
        const grouped = process.platform !== "win32";
        const child = spawn(bin, argv(previous), {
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
          reject(Error(id.toUpperCase() + "_INCOMPLETE"));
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
            if (!result.sessionId || typeof result.report !== "string" || !result.report.trim() ||
                result.report.length > 12000 || (previous && previous !== result.sessionId)) throw Error();
            resolve(result);
          } catch { reject(Error(id.toUpperCase() + "_INCOMPLETE")); }
        });
        if (signal.aborted) stop();
        else child.stdin.end(instruction);
      });
    },
  };
  return adapter;
}

