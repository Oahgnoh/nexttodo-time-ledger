/** The plugin's settings page: categories, plan sections, data (export and import), calendar marks, about. */

import "./styles.css";
import { buildSessionsCsv, buildSnapshot, exportFileName, importSnapshot, isTallySnapshot, type TallySnapshot } from "./shared/backup";
import { cssColor } from "./shared/colors";
import { strings } from "./shared/i18n";
import { syncCalendarMarks } from "./shared/marks";
import { moveCategory, plansFromData, setShowCalendarMarks, store, synchronize } from "./shared/store";
import type { Category } from "./shared/types";
import { el, glyph } from "./ui/dom";
import { iconButton } from "./ui/widgets";

const root = document.querySelector<HTMLElement>("#settings")!;
const APP_VERSION = "1.0.1";

let ready = false;
let busy = false;

function leadingGlyph(category: Category): HTMLElement {
  if (category.icon) return glyph(category.icon, category.color, 20);
  const dot = el("span", { class: "cat-dot" });
  dot.style.background = cssColor(category.color);
  return dot;
}

function actionRow(label: string, iconName: string, onClick: () => void): HTMLElement {
  return el("nt-row", { clickable: true, onClick }, el("span", {}, label), el("nt-icon", { slot: "end", name: iconName, size: 20 }));
}

async function openCategory(categoryId: string | undefined, title: string): Promise<void> {
  await nt.ui.dialog("category", { title, args: categoryId ? { categoryId } : {} });
  await synchronize().catch(() => undefined);
  draw();
}

async function openPlanSettings(): Promise<void> {
  await nt.ui.dialog("plan-settings", { title: strings().planSettings.title });
  await synchronize().catch(() => undefined);
  draw();
}

async function moveCategoryRow(id: string, direction: -1 | 1): Promise<void> {
  const t = strings();
  if (busy) return;
  busy = true;
  try {
    const moved = await moveCategory(id, direction);
    if (moved) {
      await synchronize().catch(() => undefined);
    }
  } catch {
    await nt.ui.toast(t.saveFailed);
  } finally {
    busy = false;
  }
  draw();
}

async function exportBackup(): Promise<void> {
  const t = strings();
  if (busy) return;
  if (store.sessions.size === 0 && plansFromData().length === 0) {
    await nt.ui.toast(t.settingsPage.exportEmpty);
    return;
  }
  busy = true;
  try {
    const blob = new Blob([JSON.stringify(buildSnapshot(), null, 2)], { type: "application/json" });
    await nt.files.save(blob, exportFileName("backup", "json"));
    await nt.ui.toast(t.settingsPage.exported);
  } catch {
    await nt.ui.toast(t.settingsPage.exportFailed);
  } finally {
    busy = false;
  }
}

async function exportCsv(): Promise<void> {
  const t = strings();
  if (busy) return;
  if (store.sessions.size === 0) {
    await nt.ui.toast(t.settingsPage.exportEmpty);
    return;
  }
  busy = true;
  try {
    const blob = new Blob([buildSessionsCsv()], { type: "text/csv;charset=utf-8" });
    await nt.files.save(blob, exportFileName("sessions", "csv"));
    await nt.ui.toast(t.settingsPage.exported);
  } catch {
    await nt.ui.toast(t.settingsPage.exportFailed);
  } finally {
    busy = false;
  }
}

async function importBackup(): Promise<void> {
  const t = strings();
  if (busy) return;
  if (store.timer.status !== "idle") {
    await nt.ui.toast(t.settingsPage.importBusy);
    return;
  }
  let files: File[];
  try {
    files = await nt.files.open({ accept: ".json,application/json" });
  } catch {
    await nt.ui.toast(t.settingsPage.importReadFailed);
    return;
  }
  const file = files[0];
  if (!file) return;

  let text: string;
  try {
    text = await file.text();
  } catch {
    await nt.ui.toast(t.settingsPage.importReadFailed);
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    await nt.ui.toast(t.settingsPage.importBad);
    return;
  }
  if (!isTallySnapshot(parsed)) {
    await nt.ui.toast(t.settingsPage.importBad);
    return;
  }
  const snapshot: TallySnapshot = parsed;
  const ok = await nt.ui.confirm(`${t.settingsPage.importConfirmTitle}\n${t.settingsPage.importConfirm(snapshot.sessions.length)}`);
  if (!ok) return;

  busy = true;
  try {
    const merged = await importSnapshot(snapshot);
    await synchronize();
    if (store.prefs.showCalendarMarks) await syncCalendarMarks().catch(() => undefined);
    await nt.ui.toast(`${t.settingsPage.importDoneCount(merged.sessions, merged.plans)}`);
  } catch {
    // Part of the backup may have been written before the failure: read it back so the lists match what is stored.
    await synchronize().catch(() => undefined);
    await nt.ui.toast(t.settingsPage.importWriteFailed);
  } finally {
    busy = false;
  }
  draw();
}

async function toggleMarks(on: boolean): Promise<void> {
  const t = strings();
  if (busy) return;
  busy = true;
  try {
    await setShowCalendarMarks(on);
    await syncCalendarMarks();
  } catch {
    await nt.ui.toast(t.saveFailed);
  } finally {
    busy = false;
  }
  draw();
}

function draw(): void {
  if (!ready) return;
  const t = strings();
  const main = el("main", { class: "settings-page" });

  // ---- categories
  const active = store.categories.filter((category) => !category.deleted && !category.archived);
  const archived = store.categories.filter((category) => !category.deleted && category.archived);
  const catCard = el("nt-card", { label: t.settingsPage.categories });
  catCard.append(el("div", { slot: "note" }, t.settingsPage.categoriesHint(active.length, archived.length)));

  active.forEach((category, index) => {
    const row = el("nt-row", {});
    row.append(
      el(
        "button",
        { type: "button", class: "row-main", "aria-label": t.settingsPage.editCategory(category.label), onClick: () => void openCategory(category.id, t.category.editTitle) },
        leadingGlyph(category),
        el("span", { class: "row-label" }, category.label),
      ),
    );
    const up = iconButton("chevron-up", t.settingsPage.moveUp(category.label), () => void moveCategoryRow(category.id, -1), { disabled: index === 0, className: "cat-move" });
    const down = iconButton("chevron-down", t.settingsPage.moveDown(category.label), () => void moveCategoryRow(category.id, 1), { disabled: index === active.length - 1, className: "cat-move" });
    row.append(el("div", { slot: "end", class: "cat-actions" }, up, down));
    catCard.append(row);
  });

  if (archived.length > 0) {
    catCard.append(el("div", { class: "archive-head" }, t.settingsPage.archivedTag));
    for (const category of archived) {
      const row = el("nt-row", {});
      row.append(
        el(
          "button",
          { type: "button", class: "row-main", "aria-label": t.settingsPage.editCategory(category.label), onClick: () => void openCategory(category.id, t.category.editTitle) },
          leadingGlyph(category),
          el("span", { class: "row-label" }, category.label),
          el("span", { class: "row-tag" }, t.settingsPage.archivedTag),
        ),
      );
      catCard.append(row);
    }
  }

  const addCategory = el("nt-button", { variant: "tonal", type: "button", onClick: () => void openCategory(undefined, t.category.addTitle) });
  addCategory.append(el("nt-icon", { name: "plus", size: 18 }), el("span", {}, t.settingsPage.addCategory));
  main.append(catCard, el("div", { class: "section-add" }, addCategory));

  // ---- plan sections
  const planCard = el("nt-card", { label: t.settingsPage.planSection });
  planCard.append(
    el(
      "nt-row",
      { clickable: true, chevron: true, onClick: () => void openPlanSettings() },
      el("span", {}, t.settingsPage.editPlanSettings),
      el("span", { slot: "sub" }, t.settingsPage.planSectionHint),
    ),
  );
  main.append(planCard);

  // ---- data
  const dataCard = el("nt-card", { label: t.settingsPage.data });
  dataCard.append(
    actionRow(t.settingsPage.exportJson, "download", () => void exportBackup()),
    actionRow(t.settingsPage.exportCsv, "download", () => void exportCsv()),
    actionRow(t.settingsPage.importJson, "upload", () => void importBackup()),
  );
  dataCard.append(el("div", { slot: "note" }, t.settingsPage.syncNote));
  main.append(dataCard);

  // ---- calendar marks
  const marksCard = el("nt-card", { label: t.settingsPage.calendarMarks });
  const marksSwitch = el("nt-switch", { slot: "end", checked: !!store.prefs.showCalendarMarks, "aria-label": t.settingsPage.showMarks }) as HTMLElement & { checked: boolean };
  marksSwitch.addEventListener("change", () => void toggleMarks(marksSwitch.checked));
  marksCard.append(
    el(
      "nt-row",
      {},
      el("div", { class: "look-main" }, el("span", { class: "look-title" }, t.settingsPage.showMarks), el("span", { class: "look-sub" }, t.settingsPage.showMarksSub)),
      marksSwitch,
    ),
  );
  main.append(marksCard);

  // ---- about
  const aboutCard = el("nt-card", { label: t.settingsPage.about });
  aboutCard.append(
    el(
      "div",
      { class: "about-text" },
      el("p", {}, t.settingsPage.aboutHint(APP_VERSION)),
      el("p", {}, t.settingsPage.appearanceNote),
      el("p", {}, t.settingsPage.sourceNote),
    ),
  );
  main.append(aboutCard);

  root.replaceChildren(main);
}

async function refresh(): Promise<void> {
  try {
    await synchronize();
  } catch {
    /* keep what is shown */
  }
  if (!busy) draw();
}

let listening = false;

async function init(): Promise<void> {
  root.replaceChildren(el("main", { class: "settings-page boot" }, el("p", { class: "boot-text" }, strings().appName)));
  try {
    await synchronize();
  } catch {
    const t = strings();
    const box = el("div", { class: "empty-box" }, el("nt-empty", { icon: "triangle-alert" }, t.loadFailed));
    box.append(el("div", { class: "empty-action" }, el("nt-button", { variant: "tonal", type: "button", onClick: () => void init() }, t.retry)));
    root.replaceChildren(el("main", { class: "settings-page" }, box));
    return;
  }
  ready = true;
  draw();
  if (listening) return;
  listening = true;
  nt.on("data", () => {
    if (ready && !busy) void refresh();
  });
  nt.on("context", () => {
    if (ready && !busy) void refresh();
  });
}

void init();
