/** Bar and line charts for 周 / 月 / 自定义 analysis, built as SVG with HTML labels around them. */

import type { TrendBucket } from "../shared/analytics";
import { focusLabel } from "../shared/analytics";
import { cssColor } from "../shared/colors";
import { formatDuration } from "../shared/format";
import { strings } from "../shared/i18n";
import { getLookup } from "../shared/store";
import {
  ALL_ZOOM_OPTIONS,
  HALO,
  bucketCenterX,
  computeChartMetrics,
  computePointLabelYs,
  computeVisibleRange,
  formatAxisDuration,
  linePath,
  niceTimeScale,
  roundedTopBarPath,
  selectPointLabelIndices,
  selectXTicks,
  shouldUpdateWindow,
  valueY,
  type ChartMetrics,
} from "./chartkit";
import { clamp, el, escapeHtml, onDispose, responsive } from "./dom";

const GAP = "var(--nt-group)";
const GRID = "var(--nt-outline-variant)";
const AXIS = "var(--nt-outline)";

function categoryOrderFor(buckets: readonly TrendBucket[]): string[] {
  const ids: string[] = getLookup().ordered.map((category) => category.id);
  const seen = new Set(ids);
  buckets.forEach((bucket) => {
    Object.keys(bucket.categoryMs).forEach((id) => {
      if (!seen.has(id) && bucket.categoryMs[id] > 0) {
        seen.add(id);
        ids.push(id);
      }
    });
  });
  return ids;
}

/** Text halo then fill, legible over lines and bars. */
function pointLabel(x: number, y: number, text: string, color: string, anchor: "start" | "middle" | "end", size = 9): string {
  return `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" text-anchor="${anchor}" font-size="${size}" font-weight="600" paint-order="stroke" style="fill:${color};stroke:${HALO};stroke-width:3;stroke-linejoin:round">${escapeHtml(text)}</text>`;
}

function anchorFor(index: number, total: number): "start" | "middle" | "end" {
  if (total === 1) return "middle";
  if (index === 0) return "start";
  if (index === total - 1) return "end";
  return "middle";
}

// ---------------------------------------------------------------- week bars and trend: one frame each

function chartFrame(
  buckets: readonly TrendBucket[],
  maxMs: number,
  fitContent: boolean,
  draw: (metrics: ChartMetrics, yMaxMs: number, width: number) => string,
  onSelect?: (bucket: TrendBucket) => void,
): HTMLElement {
  const host = responsive((width) => {
    const granularity = buckets[0]?.granularity ?? "day";
    const metrics = computeChartMetrics(width, buckets.length, granularity, fitContent);
    const scale = niceTimeScale(maxMs);
    const frame = el("div", { class: "chart-frame", style: `height:${metrics.height}px` });

    const yAxis = el("div", { class: "chart-yaxis", style: `height:${metrics.height}px` });
    for (const tick of scale.ticks) {
      const label = el("span", { class: "chart-ylabel" }, formatAxisDuration(tick));
      label.style.top = `${valueY(metrics, tick, scale.maxMs) - 7}px`;
      yAxis.append(label);
    }

    const plot = el("div", { class: "chart-plot", style: `height:${metrics.height}px` });
    const scroller = el("div", { class: "chart-scroll", style: `height:${metrics.height}px` });
    const content = el("div", { class: "chart-content", style: `width:${metrics.contentWidth}px;height:${metrics.height}px` });

    const grid: string[] = [];
    for (const tick of scale.ticks) {
      if (tick <= 0) continue;
      const y = valueY(metrics, tick, scale.maxMs).toFixed(2);
      grid.push(`<line x1="0" y1="${y}" x2="${metrics.contentWidth}" y2="${y}" style="stroke:${GRID}" stroke-width="1"/>`);
    }
    grid.push(`<line x1="0" y1="${metrics.baselineY}" x2="${metrics.contentWidth}" y2="${metrics.baselineY}" style="stroke:${AXIS}" stroke-width="1"/>`);

    const marks = el("div", { class: "chart-marks" });
    marks.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${metrics.contentWidth}" height="${metrics.baselineY}" viewBox="0 0 ${metrics.contentWidth} ${metrics.baselineY}" aria-hidden="true">${grid.join("")}${draw(metrics, scale.maxMs, width)}</svg>`;
    content.append(marks);

    if (onSelect) {
      buckets.forEach((bucket, index) => {
        if (bucket.totalMs <= 0) return;
        const hit = el("button", {
          type: "button",
          class: "chart-hit",
          "aria-label": `${bucket.fullLabel} · ${formatDuration(bucket.totalMs)}`,
          onClick: () => onSelect(bucket),
        });
        hit.style.left = `${index * metrics.slotWidth}px`;
        hit.style.width = `${metrics.slotWidth}px`;
        hit.style.top = `${metrics.plotTop}px`;
        hit.style.height = `${metrics.plotHeight}px`;
        content.append(hit);
      });
    }

    for (const tick of selectXTicks(buckets, metrics)) {
      const label = el("span", { class: "chart-xlabel" }, tick.label);
      const labelWidth = Math.min(Math.max(metrics.slotWidth, 30), 58);
      const center = bucketCenterX(metrics, tick.index);
      label.style.left = `${clamp(center - labelWidth / 2, 0, Math.max(0, metrics.contentWidth - labelWidth))}px`;
      label.style.width = `${labelWidth}px`;
      label.style.top = `${metrics.baselineY + 6}px`;
      content.append(label);
    }

    scroller.append(content);
    plot.append(scroller);
    frame.append(yAxis, plot);
    return frame;
  });
  return host;
}

/** Bars stacked by category, a week at a time (all buckets fitted into the width). */
export function stackedBarChart(opts: { buckets: readonly TrendBucket[]; maxMs: number; fitContent?: boolean; onSelect?: (bucket: TrendBucket) => void }): HTMLElement {
  const lookup = getLookup();
  const order = categoryOrderFor(opts.buckets);
  return chartFrame(
    opts.buckets,
    opts.maxMs,
    opts.fitContent ?? false,
    (metrics, yMaxMs) => {
      const parts: string[] = [];
      opts.buckets.forEach((bucket, index) => {
        if (bucket.totalMs <= 0 || yMaxMs <= 0) return;
        const visible = order.map((id) => ({ id, ms: bucket.categoryMs[id] ?? 0, color: lookup.byId.get(id)?.color ?? "gray" })).filter((segment) => segment.ms > 0);
        const top = visible.length - 1;
        const x = bucketCenterX(metrics, index) - metrics.barWidth / 2;
        let below = 0;
        visible.forEach((segment, position) => {
          const bottomY = valueY(metrics, below, yMaxMs);
          const topY = valueY(metrics, below + segment.ms, yMaxMs);
          const height = Math.max(0, bottomY - topY);
          if (position === top) {
            parts.push(`<path d="${roundedTopBarPath(x, topY, metrics.barWidth, height, 4)}" style="fill:${cssColor(segment.color)}"/>`);
          } else {
            parts.push(`<rect x="${x.toFixed(2)}" y="${topY.toFixed(2)}" width="${metrics.barWidth.toFixed(2)}" height="${height.toFixed(2)}" style="fill:${cssColor(segment.color)}"/>`);
          }
          below += segment.ms;
        });
        // Gaps between the segments of one bar, as wide as the card's background.
        let boundary = 0;
        for (let position = 0; position < visible.length - 1; position += 1) {
          boundary += visible[position].ms;
          const y = valueY(metrics, boundary, yMaxMs);
          parts.push(`<line x1="${x.toFixed(2)}" y1="${y.toFixed(2)}" x2="${(x + metrics.barWidth).toFixed(2)}" y2="${y.toFixed(2)}" style="stroke:${GAP}" stroke-width="2"/>`);
        }
      });
      return parts.join("");
    },
    opts.onSelect,
  );
}

/** Two lines: focus time solid, all activities dashed, with point labels where there is room. */
export function trendLineChart(opts: { buckets: readonly TrendBucket[]; maxMs: number }): HTMLElement {
  const total = opts.buckets.length;
  const showMarkers = total <= 14;
  const labelIndices = selectPointLabelIndices(total);
  return chartFrame(opts.buckets, opts.maxMs, false, (metrics, yMaxMs) => {
    const parts: string[] = [];
    const totalPath = linePath(
      opts.buckets.map((bucket) => bucket.totalMs),
      metrics,
      yMaxMs,
    );
    const focusPath = linePath(
      opts.buckets.map((bucket) => bucket.studyWorkMs),
      metrics,
      yMaxMs,
    );
    if (totalPath) parts.push(`<path d="${totalPath}" fill="none" style="stroke:var(--nt-text-variant)" stroke-width="2" stroke-dasharray="6 4" stroke-linecap="round" stroke-linejoin="round"/>`);
    if (focusPath) parts.push(`<path d="${focusPath}" fill="none" style="stroke:var(--nt-text)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);

    for (const index of labelIndices) {
      const bucket = opts.buckets[index];
      if (!bucket) continue;
      const x = bucketCenterX(metrics, index);
      const r = showMarkers ? 4 : 3;
      parts.push(`<circle cx="${x.toFixed(2)}" cy="${valueY(metrics, bucket.totalMs, yMaxMs).toFixed(2)}" r="${r}" style="fill:${GAP};stroke:var(--nt-text-variant)" stroke-width="2"/>`);
      parts.push(`<circle cx="${x.toFixed(2)}" cy="${valueY(metrics, bucket.studyWorkMs, yMaxMs).toFixed(2)}" r="${r}" style="fill:var(--nt-text);stroke:${GAP}" stroke-width="2"/>`);
    }
    for (const index of labelIndices) {
      const bucket = opts.buckets[index];
      if (!bucket) continue;
      const x = bucketCenterX(metrics, index);
      const ys = computePointLabelYs(valueY(metrics, bucket.studyWorkMs, yMaxMs), valueY(metrics, bucket.totalMs, yMaxMs), metrics.baselineY);
      const anchor = anchorFor(index, total);
      parts.push(pointLabel(x, ys.studyWork, formatAxisDuration(bucket.studyWorkMs), "var(--nt-text)", anchor));
      parts.push(pointLabel(x, ys.total, formatAxisDuration(bucket.totalMs), "var(--nt-text-variant)", anchor));
    }
    return parts.join("");
  });
}

// ---------------------------------------------------------------- daily bars + trend with zoom

/** The day window picked last, kept across redraws and views (falls back when a view does not offer it). */
let preferredZoom: number | null = null;

const BAR_HEIGHT = 132;
const LINE_HEIGHT = 132;
const PANEL_GAP = 28;
const X_LABEL_HEIGHT = 26;
const CHART_HEIGHT = BAR_HEIGHT + PANEL_GAP + LINE_HEIGHT + X_LABEL_HEIGHT;
const BAR_BASELINE = BAR_HEIGHT;
const LINE_BASELINE = BAR_HEIGHT + PANEL_GAP + LINE_HEIGHT;

interface Segment {
  id: string;
  ms: number;
  startMs: number;
  endMs: number;
  color: string;
}

/** Daily stacked bars above and the trend lines below, sharing one horizontal scroll and a day-window zoom. */
export function dailyCharts(opts: { buckets: readonly TrendBucket[]; maxMs: number; zoomOptions?: readonly number[]; onSelectBucket: (bucket: TrendBucket) => void }): HTMLElement {
  const t = strings();
  const lookup = getLookup();
  const buckets = opts.buckets;
  const totalDays = buckets.length;
  const options: readonly number[] = opts.zoomOptions?.length ? opts.zoomOptions : ALL_ZOOM_OPTIONS;
  let zoom: number = preferredZoom !== null && options.includes(preferredZoom) ? preferredZoom : options.includes(30) ? 30 : options[options.length - 1];
  const scale = niceTimeScale(opts.maxMs);
  const yMaxMs = scale.maxMs;
  const order = categoryOrderFor(buckets);
  const focusText = focusLabel(lookup);

  const present = order
    .map((id) => ({
      id,
      label: lookup.byId.get(id)?.label ?? t.unclassified,
      color: lookup.byId.get(id)?.color ?? "gray",
      ms: buckets.reduce((sum, bucket) => sum + (bucket.categoryMs[id] ?? 0), 0),
    }))
    .filter((category) => category.ms > 0);

  const segmentData: Segment[][] = buckets.map((bucket) => {
    let cumulative = 0;
    const segments: Segment[] = [];
    order.forEach((id) => {
      const ms = bucket.categoryMs[id] ?? 0;
      if (ms <= 0) return;
      segments.push({ id, ms, startMs: cumulative, endMs: cumulative + ms, color: lookup.byId.get(id)?.color ?? "gray" });
      cumulative += ms;
    });
    return segments;
  });

  const card = el("nt-card", { label: t.analysis.dailyTitle });
  const head = el("div", { class: "dac-head" });
  const zoomSeg = el("nt-segmented", { value: String(zoom), "aria-label": t.analysis.dailyTitle }) as HTMLElement & { value: string };
  options.forEach((value) => zoomSeg.append(el("option", { value: String(value) }, t.analysis.zoomDays(value))));
  const latest = el("nt-button", { variant: "text", type: "button", onClick: () => scrollToLatest() }, t.analysis.latest);
  head.append(zoomSeg, latest);

  const row = el("div", { class: "dac-row" });
  const yAxis = el("div", { class: "dac-yaxis", style: `height:${CHART_HEIGHT}px` });
  const plot = el("div", { class: "dac-plot", style: `height:${CHART_HEIGHT}px` });
  const canvas = el("div", { class: "dac-canvas", style: `height:${CHART_HEIGHT}px` });
  const svgHost = el("div", { class: "dac-svghost", role: "img" });
  const xHost = el("div", { class: "dac-xhost" });
  const hitHost = el("div", { class: "dac-hithost" });
  canvas.append(svgHost, xHost, hitHost);
  plot.append(canvas);
  row.append(yAxis, plot);

  const yFor = (valueMs: number, baseline: number, height: number): number => (yMaxMs <= 0 ? baseline : baseline - clamp(valueMs / yMaxMs, 0, 1) * height);
  for (const tick of scale.ticks) {
    for (const baseline of [BAR_BASELINE, LINE_BASELINE]) {
      const label = el("span", { class: "chart-ylabel" }, formatAxisDuration(tick));
      label.style.top = `${yFor(tick, baseline, baseline === BAR_BASELINE ? BAR_HEIGHT : LINE_HEIGHT) - 7}px`;
      yAxis.append(label);
    }
  }

  const swatches = el("div", { class: "swatch-row" });
  for (const category of present) {
    const dot = el("span", { class: "legend-dot" });
    dot.style.background = cssColor(category.color);
    swatches.append(el("span", { class: "swatch" }, dot, el("span", {}, category.label)));
  }
  const lineLegend = el("div", { class: "line-legend" });
  lineLegend.append(
    el("span", { class: "line-key" }, el("span", { class: "line-sample solid" }), el("span", {}, focusText)),
    el("span", { class: "line-key" }, el("span", { class: "line-sample dashed" }), el("span", {}, t.analysis.allActivities)),
  );
  const note = el("div", { slot: "note" });
  card.append(head, row, swatches, lineLegend, note);

  // ---- live state
  let plotWidth = 0;
  let canvasWidth = 0;
  let slotWidth = 0;
  let first = 0;
  let last = 0;
  let measured = false;
  let frame = 0;
  const visibleDays = () => Math.min(zoom, Math.max(1, totalDays));
  const overscan = () => Math.min(14, Math.max(7, Math.ceil(visibleDays() / 2)));

  function paintWindow(): void {
    if (!plotWidth || totalDays === 0) return;
    const sw = slotWidth;
    const cw = canvasWidth;
    const parts: string[] = [];

    for (const tick of scale.ticks) {
      if (tick <= 0) continue;
      const yBar = yFor(tick, BAR_BASELINE, BAR_HEIGHT).toFixed(2);
      const yLine = yFor(tick, LINE_BASELINE, LINE_HEIGHT).toFixed(2);
      parts.push(`<line x1="0" y1="${yBar}" x2="${cw}" y2="${yBar}" style="stroke:${GRID}" stroke-width="1"/>`);
      parts.push(`<line x1="0" y1="${yLine}" x2="${cw}" y2="${yLine}" style="stroke:${GRID}" stroke-width="1"/>`);
    }
    parts.push(`<line x1="0" y1="${BAR_BASELINE}" x2="${cw}" y2="${BAR_BASELINE}" style="stroke:${AXIS}" stroke-width="1"/>`);
    parts.push(`<line x1="0" y1="${LINE_BASELINE}" x2="${cw}" y2="${LINE_BASELINE}" style="stroke:${AXIS}" stroke-width="1"/>`);

    const barWidth = clamp(sw * 0.62, 2, 24);
    for (let index = first; index <= last; index += 1) {
      const bucket = buckets[index];
      if (!bucket || bucket.totalMs <= 0 || yMaxMs <= 0) continue;
      const segments = segmentData[index] ?? [];
      const x = index * sw + (sw - barWidth) / 2;
      segments.forEach((segment, position) => {
        const bottomY = yFor(segment.startMs, BAR_BASELINE, BAR_HEIGHT);
        const topY = yFor(segment.endMs, BAR_BASELINE, BAR_HEIGHT);
        const height = Math.max(segment.ms > 0 ? 1.5 : 0, bottomY - topY);
        const isTop = position === segments.length - 1;
        if (isTop && height >= 4) {
          parts.push(`<path d="${roundedTopBarPath(x, topY, barWidth, height, 3)}" style="fill:${cssColor(segment.color)}"/>`);
        } else {
          parts.push(`<rect x="${x.toFixed(2)}" y="${Math.max(0, bottomY - height).toFixed(2)}" width="${barWidth.toFixed(2)}" height="${height.toFixed(2)}" style="fill:${cssColor(segment.color)}"/>`);
        }
      });
      segments.slice(0, -1).forEach((segment) => {
        const y = yFor(segment.endMs, BAR_BASELINE, BAR_HEIGHT);
        parts.push(`<line x1="${x.toFixed(2)}" y1="${y.toFixed(2)}" x2="${(x + barWidth).toFixed(2)}" y2="${y.toFixed(2)}" style="stroke:${GAP}" stroke-width="1"/>`);
      });
    }

    if (totalDays >= 2 && sw > 0) {
      const points = (values: number[]): string =>
        values.map((value, index) => `${index === 0 ? "M" : "L"} ${(index * sw + sw / 2).toFixed(3)} ${yFor(value, LINE_BASELINE, LINE_HEIGHT).toFixed(3)}`).join(" ");
      parts.push(`<path d="${points(buckets.map((bucket) => bucket.totalMs))}" fill="none" style="stroke:var(--nt-text-variant)" stroke-width="2" stroke-dasharray="6 4" stroke-linecap="round" stroke-linejoin="round"/>`);
      parts.push(`<path d="${points(buckets.map((bucket) => bucket.studyWorkMs))}" fill="none" style="stroke:var(--nt-text)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
    }

    const count = last - first + 1;
    const labelIndices: number[] = [];
    if (count <= 14) {
      for (let index = first; index <= last; index += 1) labelIndices.push(index);
    } else {
      for (let slot = 0; slot < 7; slot += 1) {
        const index = Math.round(first + (slot * (count - 1)) / 6);
        if (labelIndices[labelIndices.length - 1] !== index) labelIndices.push(index);
      }
    }
    const markIndices: number[] = [];
    if (zoom === 7 && totalDays > 62) {
      for (let index = first; index <= last; index += 1) markIndices.push(index);
    } else {
      markIndices.push(...labelIndices);
    }

    const markerRadius = zoom === 7 ? 4 : 3;
    for (const index of markIndices) {
      const bucket = buckets[index];
      if (!bucket) continue;
      const x = (index * sw + sw / 2).toFixed(2);
      const totalY = yFor(bucket.totalMs, LINE_BASELINE, LINE_HEIGHT).toFixed(2);
      const studyY = yFor(bucket.studyWorkMs, LINE_BASELINE, LINE_HEIGHT).toFixed(2);
      parts.push(`<circle cx="${x}" cy="${totalY}" r="${markerRadius}" style="fill:${GAP};stroke:var(--nt-text-variant)" stroke-width="2"/>`);
      parts.push(`<circle cx="${x}" cy="${studyY}" r="${markerRadius}" style="fill:var(--nt-text);stroke:${GAP}" stroke-width="2"/>`);
    }
    for (const index of labelIndices) {
      const bucket = buckets[index];
      if (!bucket) continue;
      const x = index * sw + sw / 2;
      const studyY = yFor(bucket.studyWorkMs, LINE_BASELINE, LINE_HEIGHT);
      const totalY = yFor(bucket.totalMs, LINE_BASELINE, LINE_HEIGHT);
      const anchor = anchorFor(index, totalDays);
      parts.push(pointLabel(x, Math.max(10, studyY - 7), formatAxisDuration(bucket.studyWorkMs), "var(--nt-text)", anchor));
      parts.push(pointLabel(x, Math.min(LINE_BASELINE - 2, Math.max(studyY + 14, totalY + 14)), formatAxisDuration(bucket.totalMs), "var(--nt-text-variant)", anchor));
    }

    svgHost.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.max(canvasWidth, 1)}" height="${CHART_HEIGHT}" viewBox="0 0 ${Math.max(canvasWidth, 1)} ${CHART_HEIGHT}" aria-hidden="true">${parts.join("")}</svg>`;

    // x labels along the bottom, and the day hit targets over the plot.
    const visibleLabel = totalDays > 0 ? `${buckets[first]?.label ?? ""}–${buckets[last]?.label ?? ""}` : "";
    svgHost.setAttribute("aria-label", `${t.analysis.dailyTitle} · ${visibleLabel}`);
    note.textContent = t.analysis.dailyHint(visibleLabel);

    const maxLabels = Math.max(2, Math.floor(plotWidth / 56));
    const step = Math.max(1, Math.ceil(count / maxLabels));
    const tickIndices: number[] = [];
    for (let index = first; index <= last; index += step) tickIndices.push(index);
    if (tickIndices[tickIndices.length - 1] !== last) tickIndices.push(last);
    const labels: HTMLElement[] = tickIndices.map((index) => {
      const bucket = buckets[index];
      const span = el("span", { class: "chart-xlabel dac-xlabel" }, "");
      if (!bucket) return span;
      const date = new Date(bucket.start);
      span.textContent = index === first || date.getMonth() === 0 ? `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}` : bucket.label;
      const width = Math.min(Math.max(sw, 30), 58);
      span.style.left = `${clamp(index * sw + sw / 2 - width / 2, 0, Math.max(0, canvasWidth - width))}px`;
      span.style.width = `${width}px`;
      span.style.top = `${LINE_BASELINE + 6}px`;
      return span;
    });
    xHost.replaceChildren(...labels);

    const hits: HTMLElement[] = [];
    for (let index = first; index <= last; index += 1) {
      const bucket = buckets[index];
      if (!bucket || bucket.totalMs <= 0) continue;
      const hit = el(
        "button",
        {
          type: "button",
          class: "dac-hit",
          "aria-label": `${bucket.fullLabel} · ${formatDuration(bucket.totalMs)}`,
          onClick: () => opts.onSelectBucket(bucket),
        },
        el("span", { class: "sr-only" }, bucket.fullLabel),
      );
      hit.style.left = `${index * sw}px`;
      hit.style.width = `${sw}px`;
      hit.style.height = `${LINE_BASELINE}px`;
      hits.push(hit);
    }
    hitHost.replaceChildren(...hits);
  }

  function placeScroll(anchorCenter: number | null): void {
    if (!plotWidth || totalDays === 0) return;
    slotWidth = plotWidth / visibleDays();
    canvasWidth = Math.max(totalDays * slotWidth, 1);
    canvas.style.width = `${canvasWidth}px`;
    svgHost.style.width = `${canvasWidth}px`;
    let x: number;
    if (anchorCenter === null) {
      x = Math.max(0, canvasWidth - plotWidth);
    } else {
      x = clamp(anchorCenter * slotWidth + slotWidth / 2 - plotWidth / 2, 0, Math.max(0, canvasWidth - plotWidth));
    }
    plot.scrollLeft = x;
    const next = computeVisibleRange(x, slotWidth, plotWidth, totalDays, overscan());
    first = next.first;
    last = next.last;
    paintWindow();
  }

  function scrollToLatest(): void {
    if (!plotWidth) return;
    plot.scrollTo({ left: Math.max(0, canvasWidth - plotWidth), behavior: "smooth" });
  }

  zoomSeg.addEventListener("change", () => {
    const next = Number(zoomSeg.value);
    if (!Number.isFinite(next) || next === zoom || !options.includes(next) || totalDays === 0 || !plotWidth) {
      zoomSeg.value = String(zoom);
      return;
    }
    const center = Math.floor((plot.scrollLeft + plotWidth / 2) / Math.max(slotWidth, 1));
    zoom = next;
    preferredZoom = next;
    zoomSeg.value = String(zoom);
    placeScroll(clamp(center, 0, totalDays - 1));
  });

  plot.addEventListener("scroll", () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!plotWidth || totalDays === 0) return;
      const next = computeVisibleRange(plot.scrollLeft, slotWidth, plotWidth, totalDays, overscan());
      if (!shouldUpdateWindow({ first, last }, next, 2)) return;
      first = next.first;
      last = next.last;
      paintWindow();
    });
  });

  let resizeFrame = 0;
  let wantedWidth = 0;
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver((entries) => {
      const width = Math.round(entries[0].contentRect.width);
      if (width <= 0 || Math.abs(width - plotWidth) < 1) return;
      wantedWidth = width;
      // Outside the observer callback: laying out the window moves canvas and scrollbars, which would make the
      // observer loop within one frame and the host treat that as a crash.
      if (resizeFrame) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;
        if (wantedWidth <= 0 || Math.abs(wantedWidth - plotWidth) < 1) return;
        const wasMeasured = measured;
        plotWidth = wantedWidth;
        measured = true;
        placeScroll(wasMeasured ? totalDays - 1 : null);
      });
    });
    observer.observe(plot);
    onDispose(() => observer.disconnect());
  }

  onDispose(() => {
    if (frame) cancelAnimationFrame(frame);
    if (resizeFrame) cancelAnimationFrame(resizeFrame);
  });

  return card;
}
