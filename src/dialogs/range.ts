/** The custom range dialog: picks the first and last day of the analysis range. */

import "../styles.css";
import { addDays, dateKey, dayStart, minCustomDay, nextDayStart, parseDateKey } from "../shared/date";
import { dateKeyLabel } from "../shared/format";
import { strings } from "../shared/i18n";
import { el } from "../ui/dom";

const root = document.querySelector<HTMLElement>("#dialog")!;
const args = (nt.context.args ?? {}) as { start?: number; end?: number };

let ready = false;
let startDay = 0;
let endDay = 0;

function limits(): { min: number; max: number } {
  const now = Date.now();
  const today = dayStart(now);
  return { min: minCustomDay(now), max: today };
}

function draw(): void {
  if (!ready) return;
  const t = strings();
  const invalid = startDay > endDay;

  const startValue = el("span", { slot: "end", class: "date-value" }, dateKeyLabel(dateKey(startDay)));
  const startRow = el(
    "nt-row",
    { id: "start-row", clickable: true, chevron: true, onClick: () => void pick("start") },
    el("span", {}, t.range.start),
    startValue,
  );
  const endValue = el("span", { slot: "end", class: "date-value" }, dateKeyLabel(dateKey(endDay)));
  const endRow = el(
    "nt-row",
    { id: "end-row", clickable: true, chevron: true, onClick: () => void pick("end") },
    el("span", {}, t.range.end),
    endValue,
  );
  const card = el("nt-card");
  card.append(startRow, endRow);

  const view = el("div", { class: "dlg" });
  view.append(card);
  if (invalid) view.append(el("p", { class: "dlg-error" }, t.range.invalid));
  view.append(el("p", { class: "dlg-hint" }, t.range.hint));

  const cancel = el("nt-button", { id: "cancel", variant: "text", type: "button", onClick: () => void nt.ui.close() }, t.cancel);
  const apply = el("nt-button", { id: "apply", type: "button", disabled: invalid, onClick: () => void applyRange() }, t.range.apply);
  view.append(el("div", { class: "actions end" }, cancel, apply));
  root.replaceChildren(view);

  async function pick(which: "start" | "end"): Promise<void> {
    const key = await nt.ui.pickDate();
    if (!key) return;
    const parsed = parseDateKey(key);
    if (!Number.isFinite(parsed)) return;
    const { min, max } = limits();
    const day = Math.max(min, Math.min(dayStart(parsed), max));
    if (which === "start") startDay = day;
    else endDay = day;
    draw();
  }

  async function applyRange(): Promise<void> {
    if (startDay > endDay) {
      await nt.ui.toast(t.range.invalid);
      return;
    }
    await nt.ui.close({ start: startDay, end: nextDayStart(endDay) });
  }
}

async function init(): Promise<void> {
  const { min, max } = limits();
  const rawStart = typeof args.start === "number" && Number.isFinite(args.start) ? args.start : addDays(max, -13);
  const rawEnd = typeof args.end === "number" && Number.isFinite(args.end) ? args.end : nextDayStart(max);
  startDay = Math.max(min, Math.min(dayStart(rawStart), max));
  // `end` is the midnight after the last day in.
  endDay = Math.max(min, Math.min(dayStart(rawEnd - 1), max));
  if (!Number.isFinite(endDay)) endDay = max;
  ready = true;
  draw();
  nt.on("context", () => draw());
}

void init();
