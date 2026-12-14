import { settingsFlow } from "/settings-flow.js";

function el(tag, text, className) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (className) n.className = className;
  return n;
}
export async function showSettings(client) {
  const modal = el("dialog", undefined, "ops-dialog");
  modal.setAttribute("aria-labelledby", "ops-title");
  document.body.append(modal);
  let cancel;
  modal.oncancel = (e) => {
    e.preventDefault();
    cancel?.();
  };
  const draw = (title, note, finish) => {
    cancel = finish;
    const h = el("h2", title);
    h.id = "ops-title";
    const header = el("header");
    header.append(h);
    if (finish) {
      const back = el("button", title === "설정 및 운영" ? "닫기  Esc" : "뒤로  Esc", "quiet");
      back.type = "button";
      back.onclick = () => finish();
      header.append(back);
    }
    modal.replaceChildren(header);
    if (note) {
      const message = el("p", note, "ops-note");
      message.setAttribute("role", "status");
      modal.append(message);
    }
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
  };
  const ui = {
    pick: (title, items, note) =>
      new Promise((resolve) => {
        draw(title, note, resolve);
        const list = el("div", undefined, "ops-list");
        const filter = el("input");
        if (items.length > 12) {
          filter.type = "search";
          filter.placeholder = "이름으로 검색";
          filter.setAttribute("aria-label", filter.placeholder);
          filter.oninput = () => {
            for (const b of list.children)
              b.hidden = !b.textContent.toLowerCase().includes(filter.value.trim().toLowerCase());
          };
          modal.append(filter);
        }
        for (const [value, label, hint] of items) {
          const b = el("button");
          b.type = "button";
          b.append(el("strong", label));
          if (hint) b.append(el("span", hint));
          b.onclick = () => resolve(value);
          list.append(b);
        }
        modal.append(list);
        (items.length > 12 ? filter : (list.firstChild ?? modal.querySelector("button"))).focus();
      }),
    ask: (title, initial = "", secret = false) =>
      new Promise((resolve) => {
        draw(title, undefined, resolve);
        const form = el("form"),
          field = el("input"),
          submit = el("button", "확인");
        field.type = secret ? "password" : "text";
        field.autocomplete = "off";
        field.spellcheck = false;
        field.setAttribute("aria-label", title);
        field.value = initial;
        form.onsubmit = (e) => {
          e.preventDefault();
          const value = field.value.trim();
          field.value = "";
          resolve(value);
        };
        form.append(field, submit);
        modal.append(form);
        field.focus();
        field.select();
      }),
    busy: (title) => draw(title, "잠시 기다려 주세요…"),
  };
  try {
    await settingsFlow(client, ui);
  } finally {
    modal.close();
    modal.remove();
  }
}
