import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { stdin, stdout } from "node:process";
import xterm, { type IBufferCell, type Terminal } from "@xterm/headless";

const names = { o: "opencode", p: "pi", m: "omp", i: "pida", n: "powershell" } as const;
type Kind = (typeof names)[keyof typeof names];
const usage = "Use pida tui [directory] --panes [--agents opencode,pi,omp,pida,powershell]";
const prefix = "\x07";
const reset = "\x1b[0m";
const move = (x: number, y: number) => `\x1b[${y + 1};${x + 1}H`;

// Keep the native module optional even during a build without optional packages.
type Child = {
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  onData(fn: (data: string) => void): void;
  onExit(fn: (e: { exitCode: number; signal?: number }) => void): void;
};
type Driver = {
  spawn(
    file: string,
    args: string[],
    options: {
      name: string;
      cwd: string;
      cols: number;
      rows: number;
      env: NodeJS.ProcessEnv;
    },
  ): Child;
};
type Pane = { kind: Kind; term: Terminal; child?: Child; state: string; offset: number };
type Box = { x: number; y: number; width: number; height: number; index: number };

export function paneArgs(args: string[]) {
  let directory: string | undefined,
    list: string | undefined,
    panes = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--panes" && !panes) panes = true;
    else if (a === "--agents" && list === undefined && args[i + 1]) list = args[++i];
    else if (a && !a.startsWith("-") && directory === undefined) directory = a;
    else throw Error(usage);
  }
  const agents = list === undefined ? [] : list.split(",");
  if (!panes || agents.length > 4 || agents.some((name) => !Object.values(names).includes(name as Kind)))
    throw Error(usage);
  const cwd = realpathSync(directory ?? ".");
  if (!statSync(cwd).isDirectory()) throw Error(usage);
  return { cwd, agents: agents as Kind[] };
}

export function layout(count: number, active: number, zoom: boolean, cols: number, rows: number): Box[] {
  if (!count || cols < 28 || rows < 8) return [];
  const columns = cols >= 82 && count > 1 ? 2 : 1;
  const bands = Math.ceil(count / columns);
  if (zoom || Math.floor((rows - 2) / bands) < 8)
    return [{ x: 0, y: 1, width: cols, height: rows - 2, index: active }];
  return Array.from({ length: count }, (_, index) => {
    const band = Math.floor(index / columns),
      slot = index % columns;
    const n = Math.min(columns, count - band * columns);
    const x = Math.floor((slot * cols) / n),
      y = Math.floor((band * (rows - 2)) / bands);
    return {
      index,
      x,
      y: y + 1,
      width: Math.floor(((slot + 1) * cols) / n) - x,
      height: Math.floor(((band + 1) * (rows - 2)) / bands) - y,
    };
  });
}

// Resolve only sibling npm shims. Keep profile functions, native binaries and user aliases intact.
const bootstrap = [
  "& { foreach ($tool in 'opencode','omp','pi') {",
  "$cmd = Get-Command -Name $tool -ErrorAction SilentlyContinue | Select-Object -First 1;",
  "if ($cmd -and $cmd.CommandType -eq 'ExternalScript' -and $cmd.Source -like '*.ps1') {",
  "$shim = [IO.Path]::ChangeExtension($cmd.Source, 'cmd');",
  "if (Test-Path -LiteralPath $shim -PathType Leaf) { Set-Alias -Name $tool -Value $shim -Scope Global }",
  "} } }",
].join(" ");

function program(kind: Kind) {
  if (kind === "pida")
    return {
      file: process.execPath,
      args: [fileURLToPath(new URL("./cli.js", import.meta.url)), "tui", "--main"],
    };
  const windows = process.platform === "win32";
  const shell = kind === "powershell";
  const args = !shell ? [] : windows ? ["-NoLogo", "-NoExit", "-Command", bootstrap] : ["-NoLogo"];
  const files = (process.env.PATH ?? "").split(delimiter).filter(isAbsolute)
    .map(dir => join(dir, (shell ? "pwsh" : kind) + (windows ? ".exe" : "")));
  const root = process.env.SystemRoot;
  if (shell && windows && root && isAbsolute(root))
    files.push(join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"));
  for (const file of files) {
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return { file, args };
    } catch {
      /* continue searching */
    }
  }
  if (kind === "pi")
    return {
      file: process.execPath,
      args: [
        fileURLToPath(new URL("./bundle/cli.js", import.meta.resolve("@earendil-works/pi-coding-agent"))),
      ],
    };
  throw Error("missing");
}

function color(base: number, rgb: boolean, palette: boolean, value: number) {
  if (rgb) return `;${base};2;${(value >> 16) & 255};${(value >> 8) & 255};${value & 255}`;
  return palette ? `;${base};5;${value & 255}` : "";
}
function style(c: IBufferCell) {
  return (
    "\x1b[0" +
    (c.isBold() ? ";1" : "") +
    (c.isDim() ? ";2" : "") +
    (c.isItalic() ? ";3" : "") +
    (c.isUnderline() ? ";4" : "") +
    (c.isInverse() ? ";7" : "") +
    color(38, c.isFgRGB(), c.isFgPalette(), c.getFgColor()) +
    color(48, c.isBgRGB(), c.isBgPalette(), c.getBgColor()) +
    "m"
  );
}

// Render parsed cells only. A child's cursor, title, clipboard and erase sequences
// must never reach the enclosing terminal or another pane.
export function screenLine(term: Terminal, row: number) {
  const line = term.buffer.active.getLine(row);
  if (!line) return " ".repeat(term.cols);
  let out = "",
    last = "";
  const cell = term.buffer.active.getNullCell();
  for (let x = 0; x < term.cols; x++) {
    const c = line.getCell(x, cell);
    if (!c) {
      out += " ";
      continue;
    }
    const w = c.getWidth();
    if (!w) continue;
    const sgr = style(c);
    if (sgr !== last) {
      out += sgr;
      last = sgr;
    }
    const str = c.getChars().replace(/[\x00-\x1f\x7f-\x9f]/g, "");
    out += c.isInvisible() || !str || x + w > term.cols ? " ".repeat(Math.min(w, term.cols - x)) : str;
  }
  return out + reset;
}

export async function runPanes(args: string[]) {
  const { cwd, agents } = paneArgs(args);
  if (!stdin.isTTY || !stdout.isTTY) throw Error("Interactive terminal required for --panes");
  let driver: Driver;
  try {
    driver = createRequire(import.meta.url)("node-pty");
  } catch {
    throw Error("Missing native node-pty for --panes. Install optional dependencies and rebuild node-pty.");
  }
  const panes: Pane[] = [];
  let focus = 0,
    zoom = false,
    menu = true,
    confirm = "",
    done = false;
  let boxes: Box[] = [],
    timer: NodeJS.Timeout | undefined,
    previous: string[] = [];
  let finish!: () => void;
  const closed = new Promise<void>((resolve) => {
    finish = resolve;
  });
  function schedule() {
    if (!done && !timer) timer = setTimeout(draw, 32);
  }
  function arrange() {
    boxes = layout(panes.length, focus, zoom, stdout.columns, stdout.rows);
    for (const b of boxes) {
      const p = panes[b.index]!,
        cols = b.width - 1,
        rows = b.height - 1;
      if (p.term.cols !== cols || p.term.rows !== rows) {
        p.term.resize(cols, rows);
        try {
          p.child?.resize(cols, rows);
        } catch {
          /* exit can race resize */
        }
      }
    }
    previous = [];
    schedule();
  }
  function draw() {
    timer = undefined;
    if (done) return;
    const w = stdout.columns,
      h = stdout.rows,
      lines = Array<string>(h).fill("");
    const bar = (text: string, width: number, selected: boolean) =>
      (selected ? "\x1b[1;38;5;16;48;5;80m" : "\x1b[38;5;252;48;5;237m") +
      text.slice(0, width).padEnd(width) +
      reset;
    lines[0] = bar(
      " DS-PIDA  /  " +
        panes.map((p, i) => (focus === i ? ">" : " ") + (i + 1) + " " + p.kind).join("   ") +
        (zoom ? "   ZOOM" : ""),
      w,
      false,
    );
    let cursor = "";
    for (const b of boxes) {
      const p = panes[b.index]!,
        buf = p.term.buffer.active;
      p.offset = Math.min(p.offset, buf.baseY);
      lines[b.y] += bar(
        ` ${b.index + 1}  ${p.kind}   ${p.state}${p.offset ? "  -" + p.offset : ""}`,
        b.width,
        b.index === focus,
      );
      for (let y = 0; y < p.term.rows; y++)
        lines[b.y + y + 1] += screenLine(p.term, buf.baseY - p.offset + y) + "\x1b[38;5;239m│" + reset;
      if (b.index === focus && !menu && !confirm && p.child && !p.offset)
        cursor = move(b.x + Math.min(buf.cursorX, p.term.cols - 1), b.y + 1 + buf.cursorY) + "\x1b[?25h";
    }
    if (!boxes.length && h >= 5)
      lines[2] = (panes.length ? " Resize terminal" : " Choose a CLI below").slice(0, w);
    const hint = confirm
      ? " " + confirm + "?  y: yes  n: cancel"
      : menu
        ? " n PowerShell  o OpenCode  p Pi  m OMP  i Pida  |  1-4 focus  z zoom  r restart  x close  q quit  Esc back"
        : " ^G menu   ^G n PowerShell   ^G 1-4 focus   ^G z zoom   ^G [ ] scroll   ^G q quit";
    const chunks = hint.match(new RegExp(".{1," + Math.max(1, w) + "}", "g")) ?? [];
    const n = Math.min(h, menu || confirm ? chunks.length : 1);
    for (let i = 0; i < n; i++) lines[h - n + i] = bar(chunks[i]!, w, !!confirm || menu);
    let output = "\x1b[?25l";
    for (let i = 0; i < h; i++) if (previous[i] !== lines[i]) output += move(0, i) + "\x1b[2K" + lines[i];
    previous = lines;
    stdout.write(output + cursor);
  }
  function launch(kind: Kind, replace = false) {
    if (!replace && panes.length >= 4) return;
    const p: Pane = {
      kind,
      term: new xterm.Terminal({ cols: 80, rows: 24, scrollback: 1500, allowProposedApi: true }),
      state: "starting",
      offset: 0,
    };
    if (replace) {
      panes[focus]!.term.dispose();
      panes[focus] = p;
    } else {
      focus = panes.push(p) - 1;
      zoom = false;
    }
    menu = false;
    arrange();
    try {
      const { file, args } = program(kind);
      const env = { ...process.env, TERM: "xterm-256color" };
      for (const name of [
        "COLUMNS",
        "LINES",
        "TMUX",
        "TMUX_PANE",
        "STY",
        "WINDOW",
        "TERM_PROGRAM",
        "TERM_PROGRAM_VERSION",
      ])
        delete (env as NodeJS.ProcessEnv)[name];
      const child = driver.spawn(file, args, {
        name: "xterm-256color",
        cwd,
        cols: p.term.cols,
        rows: p.term.rows,
        env,
      });
      p.child = child;
      p.state = "live";
      p.term.onData((data) => p.child?.write(data));
      child.onData((data) => {
        if (p.child) p.term.write(data, schedule);
      });
      child.onExit(({ exitCode, signal }) => {
        if (!p.child) return;
        p.child = undefined;
        p.state = (signal ? "signal " + signal : "exit " + exitCode) + "   ^G r restart";
        schedule();
      });
    } catch {
      p.state = "unavailable   ^G r retry";
    }
  }
  function dispose(p: Pane) {
    const child = p.child;
    p.child = undefined;
    try {
      child?.kill();
    } catch {
      /* already exited */
    }
    p.term.dispose();
  }
  function key(k: string) {
    if (done) return;
    const p = panes[focus];
    if (confirm) {
      if (k === "y") {
        if (confirm === "Quit all") {
          done = true;
          finish();
          return;
        }
        if (p) {
          dispose(p);
          panes.splice(focus, 1);
          focus = Math.max(0, focus - 1);
          zoom = false;
        }
      }
      confirm = "";
      menu = !panes.length;
    } else if (!menu) {
      if (k === prefix) menu = true;
      else if (p) {
        if (!boxes.length) return;
        if (p.offset) {
          p.offset = 0;
          schedule();
        }
        p.child?.write(k);
        return;
      }
    } else if (k === "q") {
      if (!panes.length) {
        done = true;
        finish();
        return;
      }
      confirm = "Quit all";
    } else if (k === "x" && p) confirm = "Close " + p.kind;
    else if (k === "r" && p && !p.child) launch(p.kind, true);
    else if (Object.hasOwn(names, k)) launch(names[k as keyof typeof names]);
    else if (p) {
      if (/^[1-4]$/.test(k) && panes[Number(k) - 1]) focus = Number(k) - 1;
      if (k === "z") zoom = !zoom;
      if (k === "[" || k === "]")
        p.offset = Math.max(0, p.offset + (k === "[" ? 1 : -1) * Math.max(1, p.term.rows - 1));
      if (k === prefix) p.child?.write(prefix);
      menu = false;
    }
    arrange();
  }
  function keys(data: string) {
    if (!menu && !confirm && !data.includes(prefix)) {
      key(data);
      return;
    }
    for (const k of data) key(k);
  }
  // Pasted text must never trigger launcher actions, even if it contains the prefix.
  let pending = "",
    pasting = false,
    target: Pane | undefined,
    wrapped = false;
  function input(data: string) {
    pending += data;
    while (pending) {
      const marker = pasting ? "\x1b[201~" : "\x1b[200~";
      const found = pending.indexOf(marker);
      let end = found < 0 ? pending.length : found;
      if (found < 0)
        for (let n = Math.min(marker.length - 1, end); n > 1; n--) {
          if (pending.endsWith(marker.slice(0, n))) {
            end -= n;
            break;
          }
        }
      const chunk = pending.slice(0, end);
      pending = pending.slice(end);
      if (chunk) {
        if (pasting) target?.child?.write(chunk);
        else keys(chunk);
      }
      if (found < 0) break;
      pending = pending.slice(marker.length);
      if (!pasting) {
        target = menu || confirm || !boxes.length ? undefined : panes[focus];
        wrapped = !!target?.term.modes.bracketedPasteMode;
      }
      if (wrapped) target?.child?.write(marker);
      pasting = !pasting;
      if (!pasting) target = undefined;
    }
  }
  const stop = () => {
    done = true;
    finish();
  };
  const raw = stdin.isRaw;
  try {
    stdout.write("\x1b[?1049h\x1b[?2004h\x1b[?7l\x1b[2J");
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.on("data", input);
    stdout.on("resize", arrange);
    stdin.on("end", stop);
    for (const sig of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.on(sig, stop);
    for (const kind of agents) launch(kind);
    arrange();
    await closed;
  } finally {
    done = true;
    clearTimeout(timer);
    for (const sig of ["SIGTERM", "SIGHUP", "SIGINT"] as const) process.off(sig, stop);
    stdout.off("resize", arrange);
    stdin.off("data", input);
    stdin.off("end", stop);
    for (const p of panes) dispose(p);
    stdin.setRawMode(raw);
    stdin.pause();
    stdout.write(reset + "\x1b[?2004l\x1b[?7h\x1b[?25h\x1b[?1049l");
  }
}
