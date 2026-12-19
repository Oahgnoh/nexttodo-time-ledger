/** The new-todo dialog: puts a todo into the user's own NextTodo — a title, a folder, a due date if wanted. */

import "../styles.css";
import { parseDateKey } from "../shared/date";
import { strings } from "../shared/i18n";
import { createTodo, synchronize, todoFolderOptions } from "../shared/store";
import { el, icon } from "../ui/dom";

const root = document.querySelector<HTMLElement>("#dialog")!;

let ready = false;
let busy = false;
let title = "";
let folderId = "";
let dueKey: string | null = null;

function isForbidden(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "forbidden";
}

function draw(): void {
  if (!ready) return;
  const t = strings();
  const previous = root.querySelector<HTMLInputElement>("#title");
  const typing = previous !== null && document.activeElement === previous;
  const caret = typing ? previous.selectionStart : null;

  const input = el("input", {
    id: "title",
    type: "text",
    maxlength: 200,
    autocomplete: "off",
    enterkeyhint: "done",
    placeholder: t.todo.titlePlaceholder,
    "aria-label": t.todo.titleLabel,
  }) as HTMLInputElement;
  input.value = title;
  input.addEventListener("input", () => {
    title = input.value;
    paintSave();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    void onSave();
  });

  const save = el("nt-button", { id: "save", type: "button", disabled: title.trim().length === 0 || busy, onClick: () => void onSave() }, t.save);
  const paintSave = () => {
    save.toggleAttribute("disabled", title.trim().length === 0 || busy);
  };

  const view = el("div", { class: "dlg" });
  view.append(el("label", { class: "field" }, el("span", {}, t.todo.titleLabel), input));

  const folders = todoFolderOptions();
  const select = el("nt-select", { id: "folder", value: folderId, "aria-label": t.todo.folderLabel }) as HTMLElement & { value: string };
  select.append(el("option", { value: "" }, t.todo.folderRoot));
  for (const option of folders) select.append(el("option", { value: option.id }, option.label));
  select.value = folderId;
  select.addEventListener("change", () => {
    folderId = select.value;
    input.focus();
  });
  view.append(el("label", { class: "field" }, el("span", {}, t.todo.folderLabel), select));

  const dueValue = el("span", { slot: "end", class: "due-value" }, dueKey ? dueKey : t.todo.dueNone);
  if (dueKey) {
    void nt.format
      .date(dueKey)
      .then((label) => {
        dueValue.textContent = label;
      })
      .catch(() => undefined);
  }
  const dueEnd = el("span", { slot: "end", class: "todo-due-end" });
  if (dueKey) {
    const clear = el("button", {
      type: "button",
      class: "icon-btn todo-due-clear",
      "aria-label": t.todo.clearDue,
      onClick: (event: Event) => {
        event.stopPropagation();
        dueKey = null;
        draw();
      },
    }, icon("x", 16));
    dueEnd.append(dueValue, clear);
  } else {
    dueEnd.append(dueValue);
  }
  const dueRow = el("nt-row", { id: "due", clickable: true, chevron: true, onClick: () => void pickDue() }, el("span", {}, t.todo.dueLabel), dueEnd);
  const card = el("nt-card", { class: "due-card" });
  card.append(dueRow);
  view.append(card);

  const cancel = el("nt-button", { id: "cancel", variant: "text", type: "button", onClick: () => void nt.ui.close() }, t.cancel);
  view.append(el("div", { class: "actions" }, cancel, save));

  root.replaceChildren(view);
  if (!typing) {
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
  } else {
    const at = Math.min(caret ?? input.value.length, input.value.length);
    input.focus();
    input.setSelectionRange(at, at);
  }

  async function pickDue(): Promise<void> {
    const key = await nt.ui.pickDate();
    if (!key || !Number.isFinite(parseDateKey(key))) return;
    dueKey = key;
    draw();
  }

  async function onSave(): Promise<void> {
    if (busy) return;
    const value = title.trim();
    if (!value) {
      input.focus();
      await nt.ui.toast(t.todo.titleEmpty);
      return;
    }
    busy = true;
    save.toggleAttribute("disabled", true);
    try {
      const id = await createTodo({ title: value, folderId: folderId || null, dueDate: dueKey });
      await nt.ui.close({ saved: true, id });
    } catch (error) {
      busy = false;
      save.toggleAttribute("disabled", false);
      await nt.ui.toast(isForbidden(error) ? t.todo.noPermission : t.saveFailed);
    }
  }
}

async function init(): Promise<void> {
  try {
    await synchronize();
  } catch {
    await nt.ui.toast(strings().loadFailed);
    await nt.ui.close();
    return;
  }
  ready = true;
  draw();
  nt.on("context", () => draw());
}

void init();
