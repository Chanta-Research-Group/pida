import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

const programs = [
  ["opencode", "opencode"], ["codex", "codex"], ["claude", "claude-code"],
  ["grok", "grok-build"], ["dsh", "deepseek-harness"],
] as const;

/** Only inspect operator PATH entries. Never start a program or return its location. */
export function listCodingTerminals() {
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
  return programs.map(([command, adapterId]) => {
    const path = resolveProgram(command, dirs);
    return { command, adapterId, available: !!path };
  });
}

export function terminalExecutable(command: string) {
  if (!programs.some(([name]) => name === command)) throw Error("Unknown terminal");
  const path = resolveProgram(command, (process.env.PATH ?? "").split(delimiter).filter(isAbsolute));
  if (!path) throw Error("Terminal unavailable. Run pida terminal list");
  return path;
}

function resolveProgram(command: string, dirs: string[]) {
  for (const dir of dirs) {
    const file = join(dir, process.platform === "win32" ? command + ".exe" : command);
    try {
      if (!statSync(file).isFile()) continue;
      accessSync(file, constants.X_OK);
      return file;
    } catch { /* skip unavailable entries */ }
  }
}
