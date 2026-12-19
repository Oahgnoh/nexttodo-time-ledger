/** Geometry shared by the bar, line and daily charts; ported from Tally's chart helpers. */

import type { TrendBucket } from "../shared/analytics";
import type { Bucket } from "../shared/date";

export type Granularity = "day" | "week";

export interface ChartMetrics {
  /** Plot width visible after the fixed y-axis column. */
  viewportWidth: number;
  /** Full plot width when the chart scrolls horizontally. */
  contentWidth: number;
  /** Plot area plus the x-axis label band. */
  height: number;
  plotTop: number;
  plotHeight: number;
  baselineY: number;
  slotWidth: number;
  barWidth: number;
  xLabelHeight: number;
  scrollable: boolean;
}

export const Y_AXIS_WIDTH = 42;
export const PLOT_TOP = 8;
export const PLOT_HEIGHT = 184;
export const X_LABEL_HEIGHT = 26;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Minutes, then hours and days: labels stay short (15m / 1h / 12h / 2d). */
const STEP_CANDIDATES_MS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 480, 720, 1440, 2880, 4320, 10080, 20160, 43200].map((minutes) => minutes * MINUTE_MS);

export function computeChartMetrics(containerWidth: number, bucketCount: number, granularity: Granularity, fitContent = false): ChartMetrics {
  const viewportWidth = Math.max(0, containerWidth - Y_AXIS_WIDTH);
  const minSlotWidth = granularity === "week" ? 32 : 24;
  const contentWidth = bucketCount > 0 && !fitContent ? Math.max(viewportWidth, bucketCount * minSlotWidth) : viewportWidth;
  const slotWidth = bucketCount > 0 ? contentWidth / bucketCount : 0;
  const barWidth = bucketCount > 0 ? Math.max(6, Math.min(24, slotWidth * 0.52)) : 0;
  const height = PLOT_TOP + PLOT_HEIGHT + X_LABEL_HEIGHT;
  return {
    viewportWidth,
    contentWidth,
    height,
    plotTop: PLOT_TOP,
    plotHeight: PLOT_HEIGHT,
    baselineY: PLOT_TOP + PLOT_HEIGHT,
    slotWidth,
    barWidth,
    xLabelHeight: X_LABEL_HEIGHT,
    scrollable: !fitContent && contentWidth > viewportWidth + 0.5,
  };
}

export function niceTimeScale(maxMs: number): { maxMs: number; ticks: number[] } {
  if (!Number.isFinite(maxMs) || maxMs <= 0) return { maxMs: 0, ticks: [0] };
  const step = STEP_CANDIDATES_MS.find((candidate) => candidate * 4 >= maxMs) ?? STEP_CANDIDATES_MS[STEP_CANDIDATES_MS.length - 1];
  const niceMax = step * 4;
  return { maxMs: niceMax, ticks: [0, step, step * 2, step * 3, niceMax] };
}

export function selectXTicks(buckets: readonly Bucket[], metrics: ChartMetrics): { index: number; label: string }[] {
  const count = buckets.length;
  if (count === 0) return [];
  const maxLabels = Math.max(2, Math.floor(metrics.contentWidth / 32));
  if (count <= 7 || count <= maxLabels) return buckets.map((bucket, index) => ({ index, label: bucket.label }));
  const ticks: { index: number; label: string }[] = [];
  let previous = -1;
  for (let slot = 0; slot < maxLabels; slot += 1) {
    const index = Math.round((slot * (count - 1)) / (maxLabels - 1));
    if (index === previous) continue;
    ticks.push({ index, label: buckets[index].label });
    previous = index;
  }
  return ticks;
}

export function bucketCenterX(metrics: ChartMetrics, index: number): number {
  return index * metrics.slotWidth + metrics.slotWidth / 2;
}

export function selectPointLabelIndices(bucketCount: number): number[] {
  if (!Number.isFinite(bucketCount) || bucketCount <= 0) return [];
  const count = Math.floor(bucketCount);
  if (count <= 14) return Array.from({ length: count }, (_, index) => index);
  const indices: number[] = [];
  for (let slot = 0; slot < 7; slot += 1) {
    const index = Math.round((slot * (count - 1)) / 6);
    if (indices[indices.length - 1] !== index) indices.push(index);
  }
  return indices;
}

export interface PointLabelYs {
  studyWork: number;
  total: number;
}

/** Solid labels sit above their own point and dashed labels below theirs; close together they stack. */
export function computePointLabelYs(studyY: number, totalY: number, baselineY: number): PointLabelYs {
  const minY = 12;
  const maxY = Math.max(minY, baselineY - 4);
  const maxStudyY = Math.max(minY, maxY - 12);
  let studyWork = Math.max(minY, Math.min(maxStudyY, studyY - 7));
  let total = Math.max(minY, Math.min(maxY, totalY + 14));
  if (Math.abs(total - studyWork) < 12) {
    const mid = (studyWork + total) / 2;
    studyWork = Math.max(minY, Math.min(maxStudyY, mid - 6));
    total = Math.min(maxY, studyWork + 12);
  }
  return { studyWork, total };
}

export function valueY(metrics: ChartMetrics, valueMs: number, maxMs: number): number {
  if (maxMs <= 0) return metrics.baselineY;
  const ratio = Math.max(0, Math.min(1, valueMs / maxMs));
  return metrics.baselineY - ratio * metrics.plotHeight;
}

export function roundedTopBarPath(x: number, y: number, w: number, h: number, radius: number): string {
  if (w <= 0 || h <= 0) return "";
  const r = Math.max(0, Math.min(radius, w / 2, h));
  const bottom = y + h;
  return [
    `M ${x.toFixed(3)} ${bottom.toFixed(3)}`,
    `L ${x.toFixed(3)} ${(y + r).toFixed(3)}`,
    `Q ${x.toFixed(3)} ${y.toFixed(3)} ${(x + r).toFixed(3)} ${y.toFixed(3)}`,
    `L ${(x + w - r).toFixed(3)} ${y.toFixed(3)}`,
    `Q ${(x + w).toFixed(3)} ${y.toFixed(3)} ${(x + w).toFixed(3)} ${(y + r).toFixed(3)}`,
    `L ${(x + w).toFixed(3)} ${bottom.toFixed(3)}`,
    "Z",
  ].join(" ");
}

export function linePath(values: number[], metrics: ChartMetrics, maxMs: number): string {
  if (values.length < 2) return "";
  return values
    .map((value, index) => {
      const x = bucketCenterX(metrics, index);
      const y = valueY(metrics, value, maxMs);
      return `${index === 0 ? "M" : "L"} ${x.toFixed(3)} ${y.toFixed(3)}`;
    })
    .join(" ");
}

export function formatAxisDuration(ms: number): string {
  if (ms <= 0) return "0";
  if (ms < MINUTE_MS) return "<1m";
  if (ms < HOUR_MS) return `${Math.round(ms / MINUTE_MS)}m`;
  if (ms < DAY_MS) {
    const hours = ms / HOUR_MS;
    return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
  }
  const days = ms / DAY_MS;
  return Number.isInteger(days) ? `${days}d` : `${days.toFixed(1)}d`;
}

export const ALL_ZOOM_OPTIONS = [7, 14, 30, 90] as const;
export const MONTH_ZOOM_OPTIONS = [7, 14, 30] as const;
export type ChartZoom = (typeof ALL_ZOOM_OPTIONS)[number];

// ---------------------------------------------------------------- visible window

export interface WindowRange {
  first: number;
  last: number;
}

export function computeVisibleRange(scrollX: number, slotWidth: number, plotWidth: number, totalDays: number, overscan: number): WindowRange {
  if (totalDays <= 0 || slotWidth <= 0) return { first: 0, last: 0 };
  const first = Math.max(0, Math.min(totalDays - 1, Math.floor(scrollX / slotWidth) - overscan));
  const last = Math.max(0, Math.min(totalDays - 1, Math.ceil((scrollX + plotWidth) / slotWidth) + overscan));
  return { first: Math.min(first, last), last };
}

export function shouldUpdateWindow(current: WindowRange, next: WindowRange, threshold = 4): boolean {
  if (next.first === current.first && next.last === current.last) return false;
  return Math.abs(next.first - current.first) >= threshold || Math.abs(next.last - current.last) >= threshold;
}

/** Stroke halo for labels over marks: the card colour under the text. */
export const HALO = "var(--nt-group)";

export function barSeries(buckets: readonly TrendBucket[]): { categories: string[] } {
  const seen = new Set<string>();
  const categories: string[] = [];
  buckets.forEach((bucket) => {
    Object.keys(bucket.categoryMs).forEach((id) => {
      if (bucket.categoryMs[id] > 0 && !seen.has(id)) {
        seen.add(id);
        categories.push(id);
      }
    });
  });
  return { categories };
}
