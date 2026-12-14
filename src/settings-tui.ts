import {
  Box,
  Input,
  SelectList,
  Text,
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
  type OverlayHandle,
  type TuiAltScreen,
} from "@earendil-works/pi-tui";
import type { PidaClient } from "./client.js";
import type { terminalPalette } from "./tui-theme.js";
import { settingsFlow, type SettingsUI } from "./settings-flow.js";

const clean = (value: string) =>
  stripTerminalSequences(value).replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, "");
const single = (s: string) => clean(s).replace(/\s+/g, " ").slice(0, 400);
export function terminalSettings(
  tui: TuiAltScreen,
  client: PidaClient,
  colors: ReturnType<typeof terminalPalette>,
  set: (handle: OverlayHandle | undefined) => void,
  restore: () => void,
) {
  let active = false,
    stopped = false,
    overlay: OverlayHandle | undefined;
  let accept: ((value?: string) => void) | undefined;
  const theme = {
    selectedPrefix: colors.accent,
    selectedText: colors.selected,
    description: colors.dim,
    scrollInfo: colors.dim,
    noMatch: colors.dim,
  };
  function display(title: string, note: string, control?: Input | SelectList, search?: () => void) {
    if (stopped) return;
    overlay?.hide();
    const box = new (class extends Box {
      handleInput(data: string) {
        if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) accept?.();
        else if (search && data === "/") search();
        else control?.handleInput(data);
      }
    })(1, 1, colors.panel);
    box.addChild(new Text(colors.strong(single(title)), 1, 0));
    if (note) box.addChild(new Text(colors.dim(clean(note).slice(0, 1600)), 1, 0));
    if (control) {
      box.addChild(control);
      box.addChild(new Text(colors.dim("Enter 확인  ·  Esc 뒤로"), 1, 0));
    }
    overlay = tui.showOverlay(box, { width: "90%", maxHeight: "92%" });
    set(overlay);
    tui.requestRender();
  }
  const ui: SettingsUI = {
    pick: (title, items, note = "") =>
      new Promise((resolve) => {
        if (stopped) return resolve(undefined);
        accept = resolve;
        const drawList = (filter = "") => {
          const choices = items
            .filter(([, label, hint]) =>
              (label + " " + (hint ?? "")).toLowerCase().includes(filter.toLowerCase()),
            )
            .map(([value, label, hint]) => ({
              value,
              label: single(label),
              description: single(hint ?? ""),
            }));
          const list = new SelectList(
            [...choices, { value: "", label: "‹ 뒤로", description: "Esc" }],
            Math.max(2, Math.min(13, tui.terminal.rows - 10)),
            theme,
            { minPrimaryColumnWidth: 14, maxPrimaryColumnWidth: 36 },
          );
          list.onSelect = (item) => resolve(item.value || undefined);
          list.onCancel = () => resolve(undefined);
          const search =
            items.length > 12
              ? async () => {
                  const value = await ui.ask("목록 검색 · 비우면 전체 표시", filter);
                  if (stopped) return resolve(undefined);
                  accept = resolve;
                  drawList(value ?? filter);
                }
              : undefined;
          display(
            title +
              (search ? "  ·  / 검색" + (filter ? "  " + filter + " (" + choices.length + ")" : "") : ""),
            note,
            list,
            search,
          );
        };
        drawList();
      }),
    ask: (title, initial = "", secret = false) =>
      new Promise((resolve) => {
        if (stopped) return resolve(undefined);
        accept = resolve;
        const input = new (class extends Input {
          override render(width: number) {
            return secret
              ? [truncateToWidth("> " + "•".repeat(Math.min(64, this.getValue().length)) + "▏", width)]
              : super.render(width);
          }
        })();
        input.setValue(clean(initial));
        input.focused = true;
        input.onSubmit = (text) => resolve(text.trim());
        display(title, "", input);
      }),
    busy: (title) => {
      accept = undefined;
      display(title, "잠시 기다려 주세요…");
    },
  };
  return {
    get active() {
      return active;
    },
    open() {
      if (active || stopped) return;
      active = true;
      void settingsFlow(client, ui).finally(() => {
        active = false;
        accept = undefined;
        if (!stopped) {
          overlay?.hide();
          set(undefined);
          restore();
          tui.requestRender();
        }
      });
    },
    stop() {
      stopped = true;
      accept?.();
    },
  };
}
