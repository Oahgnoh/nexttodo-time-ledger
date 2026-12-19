/** The category dialog: adds a category or changes one — its name, colour and icon, whether it counts as focus, and
 * whether it is put away or removed. */

import "../styles.css";
import type { FolderColor, FolderIcon } from "@nexttodo/plugin";
import { COLOR_PRESETS, isHexColor, isPreset } from "../shared/colors";
import { strings } from "../shared/i18n";
import { addCategory, archiveCategory, deleteCategory, findCategoryByLabel, restoreCategory, store, synchronize, updateCategory } from "../shared/store";
import type { Category } from "../shared/types";
import { el, glyph } from "../ui/dom";

const root = document.querySelector<HTMLElement>("#dialog")!;
const args = (nt.context.args ?? {}) as { categoryId?: string };

let ready = false;
let busy = false;
let category: Category | undefined;
let name = "";
let color = "purple";
let icon: string | null = null;
let focus = false;

function lookColor(value: string): FolderColor | null {
  if (isPreset(value)) return value;
  if (isHexColor(value)) return value as FolderColor;
  return null;
}

function draw(): void {
  if (!ready) return;
  const t = strings();
  const editing = !!category;

  const input = el("input", {
    id: "name",
    type: "text",
    maxlength: 24,
    autocomplete: "off",
    enterkeyhint: "done",
    placeholder: t.category.namePlaceholder,
    "aria-label": t.category.nameLabel,
  }) as HTMLInputElement;
  input.value = name;
  input.addEventListener("input", () => {
    name = input.value;
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    void onSave();
  });

  const lookGlyph = el("span", { id: "look-glyph", slot: "end", class: "look-glyph" }, glyph(icon ?? "", color, 22));
  const lookRow = el(
    "nt-row",
    { id: "look", clickable: true, chevron: true, onClick: () => void pickLook() },
    el("div", { class: "look-main" }, el("span", { class: "look-title" }, t.category.lookup), el("span", { class: "look-sub" }, t.category.lookupHint)),
    lookGlyph,
  );

  const toggle = el("nt-switch", { id: "focus", slot: "end", checked: focus, "aria-label": t.category.focusLabel }) as HTMLElement & { checked: boolean };
  toggle.addEventListener("change", () => {
    focus = toggle.checked;
  });
  const focusRow = el(
    "nt-row",
    { id: "focus-row" },
    el("div", { class: "look-main" }, el("span", { class: "look-title" }, t.category.focusLabel), el("span", { class: "look-sub" }, t.category.focusSub)),
    toggle,
  );

  const view = el("div", { class: "dlg" });
  view.append(el("label", { class: "field" }, el("span", {}, t.category.nameLabel), input));

  const card = el("nt-card");
  card.append(lookRow, focusRow);
  view.append(card);

  if (editing && category) {
    const current = category;
    const archive = el(
      "nt-row",
      { id: "archive", clickable: true, onClick: () => void onArchive(current) },
      el("span", {}, current.archived ? t.category.restore : t.category.archive),
      el("span", { slot: "sub" }, current.archived ? t.category.restoreSub : t.category.archiveSub),
    );
    const remove = el(
      "nt-row",
      { id: "delete", clickable: true, onClick: () => void onDelete(current) },
      el("span", { class: "danger-text" }, t.category.deleteCategory),
      el("span", { slot: "sub" }, t.category.deleteSub),
    );
    const extra = el("nt-card");
    extra.append(archive, remove);
    view.append(extra);
  }

  const cancel = el("nt-button", { id: "cancel", variant: "text", type: "button", onClick: () => void nt.ui.close() }, t.cancel);
  const save = el("nt-button", { id: "save", type: "button", disabled: name.trim().length === 0 || busy, onClick: () => void onSave() }, t.save);
  input.addEventListener("input", () => save.toggleAttribute("disabled", name.trim().length === 0 || busy));
  view.append(el("div", { class: "actions end" }, cancel, save));

  root.replaceChildren(view);

  async function pickLook(): Promise<void> {
    const picked = await nt.ui.pickLook({
      name: name.trim() || t.category.addTitle,
      color: lookColor(color),
      icon: (icon ?? null) as FolderIcon | null,
    });
    if (!picked) return;
    if (picked.color) color = picked.color;
    icon = picked.icon ?? null;
    draw();
  }

  async function onArchive(current: Category): Promise<void> {
    if (busy) return;
    if (current.archived) {
      busy = true;
      try {
        await restoreCategory(current.id);
        await nt.ui.close({ saved: true });
      } catch {
        busy = false;
        await nt.ui.toast(t.saveFailed);
      }
      return;
    }
    const ok = await nt.ui.confirm(`${t.category.archiveConfirmTitle(current.label)}\n${t.category.archiveConfirmBody}`);
    if (!ok) return;
    busy = true;
    try {
      const done = await archiveCategory(current.id);
      if (!done) {
        busy = false;
        await nt.ui.toast(t.category.cannotArchiveLast);
        return;
      }
      await nt.ui.close({ saved: true });
    } catch {
      busy = false;
      await nt.ui.toast(t.saveFailed);
    }
  }

  async function onDelete(current: Category): Promise<void> {
    if (busy) return;
    const ok = await nt.ui.confirm(`${t.category.deleteConfirmTitle(current.label)}\n${t.category.deleteConfirmBody}`);
    if (!ok) return;
    busy = true;
    try {
      const done = await deleteCategory(current.id);
      if (!done) {
        busy = false;
        await nt.ui.toast(t.category.cannotDeleteLast);
        return;
      }
      await nt.ui.close({ saved: true });
    } catch {
      busy = false;
      await nt.ui.toast(t.saveFailed);
    }
  }

  async function onSave(): Promise<void> {
    if (busy) return;
    const label = name.trim().replace(/\s+/g, " ").slice(0, 24);
    if (!label) {
      input.focus();
      await nt.ui.toast(t.category.nameEmpty);
      return;
    }
    if (findCategoryByLabel(label, category?.id)) {
      input.focus();
      await nt.ui.toast(t.category.nameDuplicate);
      return;
    }
    busy = true;
    save.toggleAttribute("disabled", true);
    try {
      if (category) {
        await updateCategory(category.id, { label, color, icon, countsAsFocus: focus });
      } else {
        await addCategory({ label, color, icon: icon ?? undefined, countsAsFocus: focus });
      }
      await nt.ui.close({ saved: true });
    } catch {
      busy = false;
      save.toggleAttribute("disabled", false);
      await nt.ui.toast(t.saveFailed);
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
  if (typeof args.categoryId === "string" && args.categoryId) {
    const found = store.categories.find((item) => item.id === args.categoryId && !item.deleted);
    if (!found) {
      await nt.ui.close();
      return;
    }
    category = found;
    name = found.label;
    color = found.color;
    icon = found.icon ?? null;
    focus = found.countsAsFocus;
  } else {
    const used = new Set(store.categories.map((item) => item.color));
    color = COLOR_PRESETS.find((preset) => !used.has(preset)) ?? "purple";
  }
  ready = true;
  draw();
  root.querySelector<HTMLInputElement>("#name")?.focus();
  nt.on("context", () => draw());
}

void init();
