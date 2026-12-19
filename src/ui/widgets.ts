/** Shared pieces of the plugin's own screens: category chips, period switchers, stat cards and legends. */

import type { Breakdown, CategoryGroup, TrendAnalysis } from "../shared/analytics";
import { focusLabel, studyWorkPercent } from "../shared/analytics";
import { cssColor } from "../shared/colors";
import { addDays, dayStart, shiftedMonth, shiftedWeek, startOfMonth, startOfWeekMonday } from "../shared/date";
import { formatDuration, formatPercent, monthTitle, rangeLabel } from "../shared/format";
import { strings } from "../shared/i18n";
import { getLookup, resolveCategory } from "../shared/store";
import type { CategoryId } from "../shared/types";
import { categoryDonut, legendList, type LegendRow } from "./donut";
import { el, icon, responsive } from "./dom";

/** A round icon-only button with a 44px tap target. */
export function iconButton(name: string, label: string, onClick: () => void, opts?: { disabled?: boolean; className?: string; size?: number }): HTMLButtonElement {
  return el(
    "button",
    {
      type: "button",
      class: `icon-btn${opts?.className ? ` ${opts.className}` : ""}`,
      "aria-label": label,
      disabled: opts?.disabled ?? false,
      onClick,
    },
    icon(name, opts?.size ?? 20),
  );
}

/** The categories a record or plan can be put in, as chips; an archived one the value still points at is shown too. */
export function categoryChips(value: CategoryId, onChange: (id: CategoryId) => void, disabled = false): HTMLElement {
  const t = strings();
  const items = [...getLookup().active];
  const current = resolveCategory(value);
  if (current.archived && !items.some((item) => item.id === value)) items.push(current);
  const wrap = el("div", { class: "chips", role: "radiogroup" });
  for (const item of items) {
    const selected = item.id === value;
    const dot = el("span", { class: "chip-dot" });
    dot.style.background = cssColor(item.color);
    const chip = el(
      "button",
      {
        type: "button",
        class: `chip${selected ? " selected" : ""}${item.archived ? " archived" : ""}`,
        role: "radio",
        "aria-checked": String(selected),
        disabled: disabled || null,
        onClick: () => {
          if (!selected && !disabled) onChange(item.id);
        },
      },
      dot,
      el("span", { class: "chip-text" }, item.archived ? `${item.label} (${t.settingsPage.archivedTag})` : item.label),
    );
    wrap.append(chip);
  }
  return wrap;
}

// ---------------------------------------------------------------- period switcher

const DAY_MS = 24 * 60 * 60 * 1000;

function periodOffset(kind: "week" | "month", start: number, current: number): number {
  if (kind === "week") return Math.round((start - current) / (7 * DAY_MS));
  const a = new Date(start);
  const b = new Date(current);
  return (a.getFullYear() - b.getFullYear()) * 12 + (a.getMonth() - b.getMonth());
}

/**
 * The ‹ label › row above a week or month. `onSelect(null)` asks for the current period; a number is the local
 * midnight of the Monday or the first of the month chosen.
 */
export function periodSwitcher(opts: { kind: "week" | "month"; start: number; now: number; future: number; onSelect: (start: number | null) => void }): HTMLElement {
  const t = strings();
  const nowDay = dayStart(opts.now);
  const current = opts.kind === "week" ? startOfWeekMonday(nowDay) : startOfMonth(nowDay);
  const isCurrent = opts.start === current;
  const label = opts.kind === "week" ? rangeLabel(opts.start, addDays(opts.start, 7)) : monthTitle(opts.start);
  const prev = opts.kind === "week" ? shiftedWeek(opts.start, -1, opts.future, opts.now) : shiftedMonth(opts.start, -1, opts.future, opts.now);
  const next = opts.kind === "week" ? shiftedWeek(opts.start, 1, opts.future, opts.now) : shiftedMonth(opts.start, 1, opts.future, opts.now);
  const offset = periodOffset(opts.kind, opts.start, current);

  const row = el("div", { class: "period-row" });
  row.append(
    iconButton("chevron-left", opts.kind === "week" ? t.plan.prevWeek : t.plan.prevMonth, () => opts.onSelect(prev), { disabled: prev === null }),
  );

  const center = el("button", {
    type: "button",
    class: "period-center",
    "aria-label": opts.kind === "week" ? t.analysis.pickWeek : t.analysis.pickMonth,
    onClick: async () => {
      // A short menu of nearby periods, the current one named: a quick way to jump without stepping.
      const options: { value: string; label: string }[] = [];
      for (const step of [0, -1, -2, -3, -4, -5, -6, -7, -8, 1, 2, 3, 4, 5, 6, 7, 8]) {
        if (step > 0 && opts.future <= 0) continue;
        if (step !== 0 && Math.abs(step) > opts.future && step > 0) continue;
        const target = opts.kind === "week" ? shiftedWeek(current, step, opts.future, opts.now) : shiftedMonth(current, step, opts.future, opts.now);
        if (target === null) continue;
        const text = opts.kind === "week" ? rangeLabel(target, addDays(target, 7)) : monthTitle(target);
        options.push({ value: String(step), label: step === 0 ? `${text} · ${opts.kind === "week" ? t.thisWeek : t.thisMonth}` : text });
      }
      const chosen = await nt.ui.choose(options, { at: center, value: String(offset) });
      if (chosen === null) return;
      const step = Number(chosen);
      const target = opts.kind === "week" ? shiftedWeek(current, step, opts.future, opts.now) : shiftedMonth(current, step, opts.future, opts.now);
      if (target !== null) opts.onSelect(step === 0 ? null : target);
    },
  });
  center.append(el("span", { class: "period-label" }, label), el("small", { class: "period-hint" }, opts.kind === "week" ? t.plan.pickPeriod : t.analysis.pickMonth));
  row.append(center);

  row.append(
    iconButton("chevron-right", opts.kind === "week" ? t.plan.nextWeek : t.plan.nextMonth, () => opts.onSelect(next), { disabled: next === null }),
  );
  if (!isCurrent) {
    const back = el("nt-button", { variant: "text", type: "button", onClick: () => opts.onSelect(null) }, opts.kind === "week" ? t.analysis.backToWeek : t.analysis.backToMonth);
    row.append(back);
  }
  return row;
}

// ---------------------------------------------------------------- analysis cards

export function overviewCard(opts: { title: string; totalMs: number; focusMs: number; focusPercent: number; focusText: string; days?: number; dailyAverageMs?: number }): HTMLElement {
  const t = strings();
  const card = el("nt-card", { label: opts.title });
  const row = el("div", { class: "stats" });
  const left = el("div", { class: "stat" }, el("span", { class: "stat-label" }, t.analysis.allActivities), el("span", { class: "stat-value" }, formatDuration(opts.totalMs)));
  const right = el(
    "div",
    { class: "stat" },
    el("span", { class: "stat-label" }, opts.focusText),
    el("span", { class: "stat-value" }, formatDuration(opts.focusMs)),
    el("span", { class: "stat-meta" }, t.analysis.shareOf(formatPercent(opts.focusPercent, opts.focusMs))),
  );
  row.append(left, el("div", { class: "stat-divider" }), right);
  card.append(row);
  if (opts.days !== undefined && opts.dailyAverageMs !== undefined) {
    card.append(el("div", { class: "stats-foot" }, t.analysis.daysAverage(opts.days, formatDuration(opts.dailyAverageMs))));
  }
  return card;
}

export function trendOverviewCard(title: string, trend: TrendAnalysis, breakdown: Breakdown): HTMLElement {
  return overviewCard({
    title,
    totalMs: trend.totalMs,
    focusMs: trend.studyWorkMs,
    focusPercent: studyWorkPercent(breakdown),
    focusText: focusLabel(getLookup()),
    days: trend.days,
    dailyAverageMs: trend.dailyAverageMs,
  });
}

/** The category distribution card: a ring labelled inside or out, its legend below, a hint under the card. */
export function distributionCard(breakdown: Breakdown): HTMLElement {
  const t = strings();
  const card = el("nt-card", { label: t.analysis.distributionTitle });
  const host = responsive((width) => {
    const donut = categoryDonut(breakdown.categories, breakdown.totalMs, Math.max(220, width - 16));
    donut.setAttribute("aria-label", categorySummary(breakdown.categories, breakdown.totalMs));
    return donut;
  });
  host.classList.add("dist-host");
  card.append(host);
  card.append(
    legendList(
      breakdown.categories.map<LegendRow>((category) => ({
        key: category.id,
        label: category.label,
        color: category.color,
        ms: category.ms,
        percent: formatPercent(category.percentage, category.ms),
        depth: 0,
      })),
    ),
  );
  const note = el("div", { slot: "note" }, t.analysis.distributionHint);
  card.append(note);
  return card;
}

function categorySummary(categories: readonly CategoryGroup[], totalMs: number): string {
  const t = strings();
  if (categories.length === 0) return t.analysis.distributionTitle;
  return `${t.analysis.distributionTitle} · ${categories.map((category) => `${category.label} ${formatDuration(category.ms)} ${formatPercent(category.percentage, category.ms)}`).join(", ")} · ${t.analysis.allActivities} ${formatDuration(totalMs)}`;
}

/** Legend rows for a breakdown, categories and their activities; picking an activity toggles it. */
export function activityLegendRows(breakdown: Breakdown, selectedKey: string | null, onSelect: (key: string) => void): LegendRow[] {
  const rows: LegendRow[] = [];
  for (const category of breakdown.categories) {
    rows.push({ key: `cat-${category.id}`, label: category.label, color: category.color, ms: category.ms, percent: formatPercent(category.percentage, category.ms), depth: 0 });
    for (const activity of category.activities) {
      rows.push({
        key: activity.key,
        label: activity.label,
        color: activity.color,
        ms: activity.ms,
        percent: formatPercent(activity.percentage, activity.ms),
        depth: 1,
        selected: selectedKey === activity.key,
        onClick: () => onSelect(activity.key),
      });
    }
  }
  return rows;
}
