/** The analysis tab: today, a week, a month or any range the user picks, drawn from the time records. */

import type { Breakdown, TrendBucket } from "../shared/analytics";
import { buildBreakdown, buildTrendAnalysis, focusLabel, studyWorkPercent } from "../shared/analytics";
import { cssColor } from "../shared/colors";
import { addDays, calendarDayCount, dayStart, minCustomDay, nextDayStart, shiftMonth, startOfMonth, startOfWeekMonday, type DateRange } from "../shared/date";
import { formatDuration, formatPercent, makeDayBuckets, rangeLabel, todayLabel } from "../shared/format";
import { strings } from "../shared/i18n";
import { getLookup, sessionsSorted, store } from "../shared/store";
import { buildTimelineDays, type TimelineSegment } from "../shared/timeline";
import { ALL_ZOOM_OPTIONS, MONTH_ZOOM_OPTIONS } from "../ui/chartkit";
import { dailyCharts, stackedBarChart, trendLineChart } from "../ui/charts";
import { el, icon, responsive } from "../ui/dom";
import { activityDonut, legendList, notePill } from "../ui/donut";
import { dayTimeline, weekTimeline } from "../ui/timeline";
import { activityLegendRows, distributionCard, overviewCard, periodSwitcher, trendOverviewCard } from "../ui/widgets";
import type { AppView } from "./context";

type AnalysisView = "today" | "week" | "month" | "custom";
const VIEWS: readonly AnalysisView[] = ["today", "week", "month", "custom"];

/** The view being looked at, the periods browsed to (null follows today), and the range picked by hand. */
let view: AnalysisView = "today";
let chosenWeek: number | null = null;
let chosenMonth: number | null = null;
let customRange: DateRange | null = null;
/** The activity highlighted on today's ring, by its key in the breakdown. */
let selectedKey: string | null = null;
/** The back level of the sub-view open, while one is. */
let backDrop: (() => void) | null = null;

function dropBack(): void {
  const drop = backDrop;
  backDrop = null;
  if (!drop) return;
  try {
    drop();
  } catch {
    /* the level was already gone */
  }
}

/** Leaving the analysis tab: the next visit starts at today again. */
export function leaveAnalysis(): void {
  dropBack();
  view = "today";
  selectedKey = null;
  chosenWeek = null;
  chosenMonth = null;
}

function tabLabel(v: AnalysisView, t: ReturnType<typeof strings>): string {
  if (v === "today") return t.analysis.tabToday;
  if (v === "week") return t.analysis.tabWeek;
  if (v === "month") return t.analysis.tabMonth;
  return t.analysis.tabCustom;
}

function subTitle(v: AnalysisView, t: ReturnType<typeof strings>): string {
  if (v === "week") return t.analysis.weekTitle;
  if (v === "month") return t.analysis.monthTitle;
  return t.analysis.customTitle;
}

function setView(next: AnalysisView, ctx: AppView): void {
  if (next === view) return;
  dropBack();
  view = next;
  selectedKey = null;
  if (next === "week") chosenWeek = null;
  if (next === "month") chosenMonth = null;
  ctx.redraw();
}

function registerBack(ctx: AppView): void {
  dropBack();
  try {
    backDrop = nt.ui.onBack(
      () => {
        backDrop = null;
        view = "today";
        selectedKey = null;
        ctx.redraw();
      },
      { title: subTitle(view, strings()) },
    );
  } catch {
    backDrop = null;
  }
}

// ---------------------------------------------------------------- dialogs and shared pieces

async function openDayDialog(ctx: AppView, start: number): Promise<void> {
  await nt.ui.dialog("day", { title: strings().day.title, args: { dayStart: start } });
  await ctx.refresh();
}

async function openSegmentDialog(ctx: AppView, segment: TimelineSegment): Promise<void> {
  await nt.ui.dialog("day", { title: strings().day.title, args: { sessionId: segment.sessionId, dayStart: segment.dayStart } });
  await ctx.refresh();
}

async function openRangeDialog(ctx: AppView, range: DateRange): Promise<void> {
  const t = strings();
  const res = await nt.ui.dialog("range", { title: t.range.title, args: { start: range.start, end: range.end } });
  if (res && typeof res === "object" && !Array.isArray(res)) {
    if (typeof res.start === "number" && typeof res.end === "number" && res.end > res.start) {
      customRange = { start: dayStart(res.start), end: res.end };
      selectedKey = null;
      ctx.redraw();
    }
  }
}

function viewHead(title: string, sub: string, action?: HTMLElement): HTMLElement {
  const head = el("div", { class: "view-head" }, el("div", { class: "view-titles" }, el("h2", { class: "view-title" }, title), el("p", { class: "view-sub" }, sub)));
  if (action) head.append(action);
  return head;
}

function emptyBox(iconName: string, title: string, text: string, actionLabel?: string, onAction?: () => void): HTMLElement {
  const box = el("div", { class: "empty-box" }, el("nt-empty", { icon: iconName }, title, el("span", { slot: "sub" }, text)));
  if (actionLabel && onAction) {
    box.append(el("div", { class: "empty-action" }, el("nt-button", { variant: "tonal", type: "button", onClick: onAction }, actionLabel)));
  }
  return box;
}

function bucketsMax(buckets: readonly TrendBucket[]): number {
  return buckets.reduce((max, bucket) => Math.max(max, bucket.totalMs), 0);
}

function categorySwatchRow(breakdown: Breakdown): HTMLElement {
  const row = el("div", { class: "swatch-row" });
  for (const category of breakdown.categories) {
    const dot = el("span", { class: "legend-dot" });
    dot.style.background = cssColor(category.color);
    row.append(el("span", { class: "swatch" }, dot, el("span", {}, category.label)));
  }
  return row;
}

function lineLegendRow(solid: string, dashed: string): HTMLElement {
  return el(
    "div",
    { class: "line-legend" },
    el("span", { class: "line-key" }, el("span", { class: "line-sample solid" }), el("span", {}, solid)),
    el("span", { class: "line-key" }, el("span", { class: "line-sample dashed" }), el("span", {}, dashed)),
  );
}

function activitySummary(breakdown: Breakdown, title: string): string {
  if (breakdown.activities.length === 0) return title;
  return `${title} · ${breakdown.activities.map((activity) => `${activity.label} ${formatDuration(activity.ms)} ${formatPercent(activity.percentage, activity.ms)}`).join(", ")}`;
}

// ---------------------------------------------------------------- today

function renderToday(ctx: AppView, now: number): HTMLElement {
  const t = strings();
  const wrap = el("div", { class: "analysis-body" });
  const range: DateRange = { start: dayStart(now), end: nextDayStart(now) };
  const sessions = sessionsSorted();
  const lookup = getLookup();
  const breakdown = buildBreakdown(sessions, range, lookup);

  wrap.append(viewHead(t.analysis.todayTitle, todayLabel(now)));
  if (store.timer.status === "running") wrap.append(notePill(t.analysis.runningNote));

  if (breakdown.totalMs <= 0) {
    wrap.append(emptyBox("timer", t.analysis.todayEmptyTitle, t.analysis.todayEmptyText, t.analysis.goTimer, () => ctx.goTab("timer")));
    return wrap;
  }

  wrap.append(
    overviewCard({
      title: t.analysis.todayStats,
      totalMs: breakdown.totalMs,
      focusMs: breakdown.studyWorkMs,
      focusPercent: studyWorkPercent(breakdown),
      focusText: focusLabel(lookup),
    }),
  );

  const toggle = (key: string) => {
    selectedKey = selectedKey === key ? null : key;
    ctx.redraw();
  };
  const chartCard = el("nt-card", { label: t.analysis.todayChartTitle });
  chartCard.append(
    responsive(
      (width) => {
        const donut = activityDonut(breakdown, Math.max(220, width), selectedKey, toggle);
        donut.setAttribute("aria-label", activitySummary(breakdown, t.analysis.todayChartTitle));
        return donut;
      },
      320,
      "chart-host donut-host",
    ),
  );
  chartCard.append(legendList(activityLegendRows(breakdown, selectedKey, toggle)));
  chartCard.append(el("div", { slot: "note" }, t.analysis.todayChartHint));
  wrap.append(chartCard);

  const days = buildTimelineDays(sessions, range, lookup);
  const tlCard = el("nt-card", { label: t.analysis.todayTimelineTitle });
  if (days[0]) tlCard.append(dayTimeline(days[0], now, (segment) => void openSegmentDialog(ctx, segment)));
  tlCard.append(el("div", { slot: "note" }, t.analysis.todayTimelineHint));
  wrap.append(tlCard);
  return wrap;
}

/** Local midnight of the Monday (week) or the first (month) of the period `now` falls in. */
function currentPeriodStart(kind: "week" | "month", now = Date.now()): number {
  const today = dayStart(now);
  return kind === "week" ? startOfWeekMonday(today) : startOfMonth(today);
}

// ---------------------------------------------------------------- week

function weekRange(now: number): { start: number; end: number; isCurrent: boolean } {
  const currentStart = currentPeriodStart("week", now);
  const start = chosenWeek ?? currentStart;
  const isCurrent = start === currentStart;
  const end = isCurrent ? nextDayStart(dayStart(now)) : addDays(start, 7);
  return { start, end, isCurrent };
}

function renderWeek(ctx: AppView, now: number): HTMLElement {
  const t = strings();
  const wrap = el("div", { class: "analysis-body" });
  const { start, end, isCurrent } = weekRange(now);
  const range: DateRange = { start, end };
  const sessions = sessionsSorted();
  const lookup = getLookup();
  const breakdown = buildBreakdown(sessions, range, lookup);
  const buckets = makeDayBuckets(range);
  const trend = buildTrendAnalysis(sessions, range, buckets, lookup);
  const maxMs = bucketsMax(trend.buckets);

  wrap.append(viewHead(t.analysis.weekTitle, `${isCurrent ? t.analysis.weekToDate : t.analysis.fullWeek} · ${t.analysis.byDay}`));
  if (store.timer.status === "running") wrap.append(notePill(t.analysis.runningNote));
  wrap.append(
    periodSwitcher({
      kind: "week",
      start,
      now,
      future: 0,
      onSelect: (next) => {
        chosenWeek = next;
        ctx.redraw();
      },
    }),
  );

  if (breakdown.totalMs <= 0) {
    wrap.append(emptyBox("chart-column", t.analysis.weekEmptyTitle, t.analysis.weekEmptyText, t.analysis.goTimer, () => ctx.goTab("timer")));
    return wrap;
  }

  wrap.append(trendOverviewCard(t.analysis.weekStats, trend, breakdown));
  wrap.append(distributionCard(breakdown));

  const barsCard = el("nt-card", { label: t.analysis.weekBarsTitle });
  barsCard.append(stackedBarChart({ buckets: trend.buckets, maxMs, fitContent: true, onSelect: (bucket) => void openDayDialog(ctx, bucket.start) }));
  barsCard.append(categorySwatchRow(breakdown));
  barsCard.append(el("div", { slot: "note" }, t.analysis.weekBarsHint));
  wrap.append(barsCard);

  const focusText = focusLabel(lookup);
  const trendCard = el("nt-card", { label: t.analysis.weekTrendTitle });
  trendCard.append(trendLineChart({ buckets: trend.buckets, maxMs }));
  trendCard.append(lineLegendRow(focusText, t.analysis.legendAll));
  trendCard.append(el("div", { slot: "note" }, t.analysis.weekTrendHint(focusText)));
  wrap.append(trendCard);

  const days = buildTimelineDays(sessions, range, lookup);
  const tlCard = el("nt-card", { label: t.analysis.weekTimelineTitle });
  tlCard.append(weekTimeline(days, now, (segment) => void openSegmentDialog(ctx, segment)));
  tlCard.append(el("div", { slot: "note" }, t.analysis.weekTimelineHint));
  wrap.append(tlCard);
  return wrap;
}

// ---------------------------------------------------------------- month

function monthRange(now: number): { start: number; end: number; isCurrent: boolean } {
  const currentStart = currentPeriodStart("month", now);
  const start = chosenMonth ?? currentStart;
  const isCurrent = start === currentStart;
  const end = isCurrent ? nextDayStart(dayStart(now)) : shiftMonth(start, 1);
  return { start, end, isCurrent };
}

function renderMonth(ctx: AppView, now: number): HTMLElement {
  const t = strings();
  const wrap = el("div", { class: "analysis-body" });
  const { start, end, isCurrent } = monthRange(now);
  const range: DateRange = { start, end };
  const sessions = sessionsSorted();
  const lookup = getLookup();
  const breakdown = buildBreakdown(sessions, range, lookup);
  const buckets = makeDayBuckets(range);
  const trend = buildTrendAnalysis(sessions, range, buckets, lookup);
  const maxMs = bucketsMax(trend.buckets);

  wrap.append(viewHead(t.analysis.monthTitle, `${isCurrent ? t.analysis.monthToDate : t.analysis.fullMonth} · ${t.analysis.byDay}`));
  if (store.timer.status === "running") wrap.append(notePill(t.analysis.runningNote));
  wrap.append(
    periodSwitcher({
      kind: "month",
      start,
      now,
      future: 0,
      onSelect: (next) => {
        chosenMonth = next;
        ctx.redraw();
      },
    }),
  );

  if (breakdown.totalMs <= 0) {
    wrap.append(emptyBox("chart-column", t.analysis.weekEmptyTitle, t.analysis.weekEmptyText, t.analysis.goTimer, () => ctx.goTab("timer")));
    return wrap;
  }

  wrap.append(trendOverviewCard(t.analysis.rangeStats, trend, breakdown));
  wrap.append(distributionCard(breakdown));
  wrap.append(
    dailyCharts({
      buckets: trend.buckets,
      maxMs,
      zoomOptions: MONTH_ZOOM_OPTIONS,
      onSelectBucket: (bucket) => void openDayDialog(ctx, bucket.start),
    }),
  );
  return wrap;
}

// ---------------------------------------------------------------- custom range

function customRangeFor(now: number): DateRange {
  const today = dayStart(now);
  const min = minCustomDay(now);
  const maxEnd = nextDayStart(today);
  let start = customRange ? dayStart(customRange.start) : addDays(today, -13);
  let end = customRange ? customRange.end : maxEnd;
  start = Math.max(min, Math.min(start, today));
  end = Math.min(end, maxEnd);
  if (end <= start) end = nextDayStart(start);
  return { start, end };
}

function renderCustom(ctx: AppView, now: number): HTMLElement {
  const t = strings();
  const wrap = el("div", { class: "analysis-body" });
  const range = customRangeFor(now);
  const days = calendarDayCount(range.start, range.end);
  const change = el(
    "nt-button",
    { variant: "text", type: "button", onClick: () => void openRangeDialog(ctx, range) },
    icon("pencil", 16),
    el("span", {}, t.analysis.editRange),
  );
  wrap.append(viewHead(t.analysis.customTitle, `${rangeLabel(range.start, range.end)} · ${t.analysis.daysCount(days)}`, change));
  if (store.timer.status === "running") wrap.append(notePill(t.analysis.runningNote));

  const sessions = sessionsSorted();
  const lookup = getLookup();
  const breakdown = buildBreakdown(sessions, range, lookup);
  const buckets = makeDayBuckets(range);
  const trend = buildTrendAnalysis(sessions, range, buckets, lookup);
  const maxMs = bucketsMax(trend.buckets);

  if (breakdown.totalMs <= 0) {
    wrap.append(emptyBox("chart-column", t.analysis.rangeEmptyTitle, t.analysis.rangeEmptyText, t.analysis.goTimer, () => ctx.goTab("timer")));
    return wrap;
  }

  wrap.append(trendOverviewCard(t.analysis.rangeStats, trend, breakdown));
  wrap.append(distributionCard(breakdown));
  wrap.append(
    dailyCharts({
      buckets: trend.buckets,
      maxMs,
      zoomOptions: ALL_ZOOM_OPTIONS,
      onSelectBucket: (bucket) => void openDayDialog(ctx, bucket.start),
    }),
  );
  return wrap;
}

// ---------------------------------------------------------------- the view

export function renderAnalysisView(ctx: AppView, now: number): HTMLElement {
  const t = strings();
  const root = el("section", { class: "analysis-view" });

  const seg = el("nt-segmented", { class: "analysis-tabs", value: view, "aria-label": t.tabs.analysis }) as HTMLElement & { value: string };
  for (const option of VIEWS) seg.append(el("option", { value: option }, tabLabel(option, t)));
  seg.addEventListener("change", () => setView(seg.value as AnalysisView, ctx));
  root.append(el("div", { class: "analysis-nav" }, seg));

  if (view !== "today") registerBack(ctx);

  if (view === "today") root.append(renderToday(ctx, now));
  else if (view === "week") root.append(renderWeek(ctx, now));
  else if (view === "month") root.append(renderMonth(ctx, now));
  else root.append(renderCustom(ctx, now));
  return root;
}
