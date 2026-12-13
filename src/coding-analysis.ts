import { analysisCli, type AnalysisCliOptions } from "./analysis-cli.js";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function session(value: unknown, prefix = ""): string {
  if (typeof value !== "string" || !value.startsWith(prefix) || !uuid.test(value.slice(prefix.length)))
    throw Error("INVALID_SESSION");
  return value;
}

function events(raw: string) {
  return raw.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
}

export function codexAnalysis(options: AnalysisCliOptions) {
  return analysisCli("codex", options, previous => [
    "exec", "--sandbox", "read-only", "-c", 'approval_policy="never"',
    ...(previous ? ["resume", session(previous)] : []), "--json", "-"
  ], raw => {
    const rows = events(raw);
    const first = rows.shift();
    if (first?.type !== "thread.started" || rows.shift()?.type !== "turn.started" ||
        rows.pop()?.type !== "turn.completed") throw Error();
    const sessionId = session(first.thread_id);
    let report = "";
    for (const e of rows) {
      if (!["item.started","item.updated","item.completed"].includes(e.type) ||
          (e.thread_id !== undefined && e.thread_id !== sessionId)) throw Error();
      if (e.type === "item.completed" && e.item?.type === "agent_message") report = e.item.text;
    }
    return { sessionId, report };
  });
}

function result(raw: string, grok: boolean) {
  const e = JSON.parse(raw);
  if (e.type !== "result" || e.subtype !== "success" || e.is_error !== false ||
      (grok ? e.stopReason : e.stop_reason) !== "end_turn" ||
      (e.sessionId !== undefined && e.sessionId !== e.session_id)) throw Error();
  return { sessionId: session(e.session_id), report: e.result };
}

export function claudeCodeAnalysis(options: AnalysisCliOptions) {
  return analysisCli("claude-code", options, previous => [
    "--bare", "--print", "--output-format", "json", "--permission-mode", "plan",
    "--strict-mcp-config", "--tools", "Read,Grep,Glob", ...(previous ? ["--resume", session(previous)] : [])
  ], raw => result(raw, false));
}

export function grokBuildAnalysis(options: AnalysisCliOptions) {
  return analysisCli("grok-build", options, previous => [
    "--permission-mode", "plan", "--no-memory", "--no-subagents", "--disable-web-search",
    "--tools", "read_file,grep,glob", "--output-format", "json",
    ...(previous ? ["--resume", session(previous)] : []), "-p"
  ], raw => result(raw, true));
}

export function deepSeekHarnessAnalysis(options: AnalysisCliOptions) {
  return analysisCli("deepseek-harness", options, previous => [
    "headless", "--permission-mode", "read-only", "--approval-policy", "never", "--json",
    ...(previous ? ["--session-id", session(previous, "session-")] : []), "-"
  ], raw => {
    const rows = events(raw);
    const first = rows.shift(), last = rows.pop();
    if (first?.type !== "session" || last?.type !== "final" || last.sessionId !== first.sessionId ||
        last.reason?.kind !== "completed" || rows.at(-1)?.phase !== "turn_end" ||
        rows.at(-1)?.reason?.kind !== "completed" ||
        rows.some(e => ["session","final","error"].includes(e.type) ||
          (e.sessionId !== undefined && e.sessionId !== first.sessionId))) throw Error();
    return { sessionId: session(first.sessionId, "session-"), report: last.text };
  });
}
