import { analysisCli, type AnalysisCliOptions } from "./analysis-cli.js";

export function openCodeAnalysis(options: AnalysisCliOptions) {
  return analysisCli("opencode", options, previous =>
    ["run", "--format", "json", "--agent", "plan", ...(previous ? ["--session", previous] : [])], parseReport);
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
