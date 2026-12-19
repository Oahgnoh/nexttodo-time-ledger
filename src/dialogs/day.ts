/** The activity dialog: a day's activities with their shares, or one stretch to see, rename, or move to another
 * category. Opened by the timelines and the analysis charts. */

import "../styles.css";
import { buildBreakdown } from "../shared/analytics";
import { cssColor } from "../shared/colors";
import { dayStart, nextDayStart, type DateRange } from "../shared/date";
import { formatClockTime, formatDuration, formatPercent, fullDate } from "../shared/format";
import { strings } from "../shared/i18n";
import { getLookup, resolveCategory, sessionsSorted, store, synchronize, updateSession } from "../shared/store";
import type { CategoryId, Session } from "../shared/types";
import { el } from "../ui/dom";
import { legendList, type LegendRow } from "../ui/donut";
import { categoryChips } from "../ui/widgets";

const root = document.querySelector<HTMLElement>("#dialog")!;
const args = (nt.context.args ?? {}) as { sessionId?: string; dayStart?: number };

let ready = false;
let sessionId: string | null = null;
let day: number | null = null;
let editing = false;
let busy = false;
let activity = "";
let category: CategoryId = "other";
let editBack: (() => void) | null = null;

function dropEditBack(): void {
  const drop = editBack;
  editBack = null;
  if (!drop) return;
  try {
    drop();
  } catch {
    /* already gone */
  }
}

function close(): void {
  dropEditBack();
  void nt.ui.close();
}

function drawDay(start: number): void {
  const t = strings();
  const range: DateRange = { start, end: nextDayStart(start) };
  const breakdown = buildBreakdown(sessionsSorted(), range, getLookup());
  const view = el("div", { class: "dlg" });
  view.append(el("p", { class: "dlg-sub" }, t.day.subtitle(fullDate(start), formatDuration(breakdown.totalMs))));

  if (breakdown.activities.length === 0) {
    view.append(el("p", { class: "dlg-hint" }, t.day.empty));
  } else {
    const rows: LegendRow[] = [];
    for (const group of breakdown.categories) {
      rows.push({ key: group.id, label: group.label, color: group.color, ms: group.ms, percent: formatPercent(group.percentage, group.ms), depth: 0 });
      for (const item of group.activities) {
        rows.push({ key: item.key, label: item.label, color: item.color, ms: item.ms, percent: formatPercent(item.percentage, item.ms), depth: 1 });
      }
    }
    view.append(el("div", { class: "day-list" }, legendList(rows)));
    view.append(el("p", { class: "dlg-hint" }, t.day.hint));
  }
  view.append(el("div", { class: "actions end" }, el("nt-button", { variant: "text", type: "button", onClick: close }, t.day.close)));
  root.replaceChildren(view);
}

function drawSessionView(session: Session): void {
  const t = strings();
  const group = resolveCategory(session.category);
  const crossed = session.endedAt > nextDayStart(session.startedAt);
  const swatch = el("span", { class: "session-swatch" });
  swatch.style.background = cssColor(group.color);
  const span = `${formatClockTime(session.startedAt)}–${crossed ? `${t.day.nextDay} ` : ""}${formatClockTime(session.endedAt)}`;

  const view = el("div", { class: "dlg" });
  view.append(
    el(
      "div",
      { class: "session-head" },
      swatch,
      el(
        "div",
        { class: "session-texts" },
        el("div", { class: "session-title" }, session.activity),
        el("div", { class: "session-meta" }, `${group.label} · ${formatDuration(session.endedAt - session.startedAt)} · ${span}`),
      ),
    ),
  );
  if (crossed) view.append(el("p", { class: "dlg-hint" }, t.day.crossesMidnight));

  const edit = el("nt-button", { type: "button", onClick: () => beginEdit(session) }, t.edit);
  const closeButton = el("nt-button", { variant: "text", type: "button", onClick: close }, t.close);
  view.append(el("div", { class: "actions end" }, closeButton, edit));
  root.replaceChildren(view);
}

function beginEdit(session: Session): void {
  editing = true;
  activity = session.activity;
  category = session.category;
  busy = false;
  dropEditBack();
  try {
    editBack = nt.ui.onBack(
      () => {
        editBack = null;
        editing = false;
        draw();
      },
      { title: session.activity.slice(0, 100) || strings().record.editTitle },
    );
  } catch {
    editBack = null;
  }
  draw();
}

function drawSessionEdit(session: Session): void {
  const t = strings();
  const crossed = session.endedAt > nextDayStart(session.startedAt);

  const input = el("input", {
    id: "activity",
    type: "text",
    maxlength: 120,
    autocomplete: "off",
    enterkeyhint: "done",
    placeholder: t.record.activityPlaceholder,
    "aria-label": t.record.activityLabel,
  }) as HTMLInputElement;
  input.value = activity;
  input.addEventListener("input", () => {
    activity = input.value;
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    void onSave();
  });

  const catsHost = el("div", { class: "chips-host" });
  const paintChips = () => {
    catsHost.replaceChildren(
      categoryChips(category, (id) => {
        category = id;
        paintChips();
        input.focus();
      }),
    );
  };

  const save = el("nt-button", { id: "save", type: "button", disabled: activity.trim().length === 0 || busy, onClick: () => void onSave() }, t.save);
  input.addEventListener("input", () => save.toggleAttribute("disabled", activity.trim().length === 0 || busy));

  const view = el("div", { class: "dlg" });
  view.append(el("p", { class: "dlg-sub" }, t.record.subtitle(formatDuration(session.endedAt - session.startedAt), formatClockTime(session.startedAt), formatClockTime(session.endedAt))));
  view.append(el("label", { class: "field" }, el("span", {}, t.record.activityLabel), input));
  view.append(el("div", { class: "field" }, el("span", {}, t.record.categoryLabel), catsHost));
  if (crossed) view.append(el("p", { class: "dlg-hint" }, t.record.crossMidnight));

  const cancel = el("nt-button", { variant: "text", type: "button", onClick: () => onCancel() }, t.cancel);
  view.append(el("div", { class: "actions end" }, cancel, save));
  root.replaceChildren(view);
  paintChips();
  input.focus();
  const end = input.value.length;
  input.setSelectionRange(end, end);

  function onCancel(): void {
    if (busy) return;
    dropEditBack();
    editing = false;
    draw();
  }

  async function onSave(): Promise<void> {
    if (busy) return;
    const value = activity.trim();
    if (!value) {
      input.focus();
      await nt.ui.toast(t.record.inactivity);
      return;
    }
    busy = true;
    save.toggleAttribute("disabled", true);
    try {
      await updateSession({ id: session.id, activity: value, category, startedAt: session.startedAt, originalId: session.originalId });
      dropEditBack();
      await nt.ui.close({ saved: true });
    } catch {
      busy = false;
      save.toggleAttribute("disabled", false);
      await nt.ui.toast(t.saveFailed);
    }
  }
}

function draw(): void {
  if (!ready) return;
  const t = strings();
  if (sessionId) {
    const session = store.sessions.get(sessionId);
    if (session) {
      if (editing) drawSessionEdit(session);
      else drawSessionView(session);
      return;
    }
    // The record was removed elsewhere while the dialog was open.
    dropEditBack();
    editing = false;
    if (day === null) {
      root.replaceChildren(
        el(
          "div",
          { class: "dlg" },
          el("p", { class: "dlg-hint" }, t.day.missing),
          el("div", { class: "actions end" }, el("nt-button", { variant: "text", type: "button", onClick: close }, t.day.close)),
        ),
      );
      return;
    }
  }
  if (day !== null) drawDay(day);
}

async function init(): Promise<void> {
  try {
    await synchronize();
  } catch {
    await nt.ui.toast(strings().loadFailed);
    await nt.ui.close();
    return;
  }
  if (typeof args.sessionId === "string" && args.sessionId) sessionId = args.sessionId;
  if (typeof args.dayStart === "number" && Number.isFinite(args.dayStart)) day = dayStart(args.dayStart);
  if (!sessionId && day === null) {
    await nt.ui.close();
    return;
  }
  ready = true;
  draw();
  nt.on("context", () => {
    if (!editing) draw();
  });
}

void init();
