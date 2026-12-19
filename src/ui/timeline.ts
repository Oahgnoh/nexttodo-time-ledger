/** Two ways of seeing recorded time on a 0–24 clock: today's vertical axis, and a week's rows side by side. */

import { readableTextColor, resolvedColor, cssColor } from "../shared/colors";
import { minutesOfDay, formatSegmentRange, type TimelineDay, type TimelineSegment } from "../shared/timeline";
import { DAY_LABEL_METRICS, DAY_TIMELINE, layoutDayTimeline } from "../shared/layout";
import { formatDuration } from "../shared/format";
import { strings } from "../shared/i18n";
import { pad2 } from "../shared/date";
import { afterLayout, clamp, el, icon, responsive } from "./dom";

/** How a list of words reads in a label: a comma in either language. */
function joinLabel(parts: string[]): string {
  return parts.join(nt.context.language === "en" ? ", " : "，");
}

/** Today's timeline: a true 0–24 axis with each segment at its real start and duration. */
export function dayTimeline(day: TimelineDay, now: number, onSelect: (segment: TimelineSegment) => void): HTMLElement {
  const t = strings();
  if (day.segments.length === 0) {
    return el("div", { class: "tl-empty" }, icon("clock", 28), el("span", {}, t.analysis.todayTimelineEmpty));
  }
  const host = responsive((width) => {
    const layout = layoutDayTimeline(day.segments, day, width);
    const wrap = el("div", { class: "dtl" });
    wrap.append(el("p", { class: "tl-hint" }, t.timeline.hint(day.segments.length)));

    const board = el("div", { class: "dtl-board", style: `height:${layout.height}px` });
    for (const tick of layout.hourTicks) {
      const label = el("span", { class: "dtl-tick" }, `${pad2(tick.hour)}:00`);
      label.style.top = `${tick.labelTop}px`;
      board.append(label);
    }

    const track = el("div", { class: "dtl-track" });
    track.style.left = `${layout.trackLeft}px`;
    track.style.width = `${layout.trackWidth}px`;
    track.style.height = `${layout.height}px`;
    for (let hour = 1; hour < 24; hour += 1) {
      const line = el("div", { class: `dtl-line ${hour % DAY_TIMELINE.tickStepHours === 0 ? "major" : "minor"}` });
      line.style.top = `${hour * DAY_TIMELINE.hourHeight}px`;
      track.append(line);
    }

    for (const block of layout.blocks) {
      const segment = block.segment;
      const label = block.label;
      // Elbow from the block out to its label: across, up or down the bus, then across again.
      const h1 = el("div", { class: "dtl-conn-h" });
      h1.style.left = `${DAY_TIMELINE.connectorStartX}px`;
      h1.style.top = `${label.anchorY - 0.5}px`;
      h1.style.width = `${Math.max(0, label.busX - DAY_TIMELINE.connectorStartX)}px`;
      h1.style.background = cssColor(segment.color);
      track.append(h1);
      if (Math.abs(label.anchorY - label.centerY) >= 0.5) {
        const v = el("div", { class: "dtl-conn-v" });
        v.style.left = `${label.busX - 0.5}px`;
        v.style.top = `${Math.min(label.anchorY, label.centerY)}px`;
        v.style.height = `${Math.abs(label.anchorY - label.centerY)}px`;
        v.style.background = cssColor(segment.color);
        track.append(v);
      }
      const h2 = el("div", { class: "dtl-conn-h" });
      h2.style.left = `${label.busX}px`;
      h2.style.top = `${label.centerY - 0.5}px`;
      h2.style.width = `${Math.max(0, DAY_TIMELINE.connectorEndX - label.busX)}px`;
      h2.style.background = cssColor(segment.color);
      track.append(h2);
    }

    for (const block of layout.blocks) {
      const segment = block.segment;
      const button = el("button", {
        type: "button",
        class: "dtl-block",
        "aria-label": joinLabel([formatSegmentRange(segment, day), segment.activity, segment.categoryLabel, formatDuration(segment.ms)]),
        onClick: () => onSelect(segment),
      });
      button.style.top = `${block.top}px`;
      button.style.height = `${block.height}px`;
      button.style.background = cssColor(segment.color);
      button.style.borderRadius = `${Math.min(6, block.height / 2)}px`;
      track.append(button);
    }

    const nowTop = day.end > day.start && now >= day.start && now < day.end ? ((now - day.start) / (day.end - day.start)) * layout.height : null;
    if (nowTop !== null) {
      const line = el("div", { class: "dtl-now-line" });
      line.style.top = `${nowTop}px`;
      const dot = el("div", { class: "dtl-now-dot" });
      dot.style.top = `${nowTop - 3}px`;
      track.append(line, dot);
    }

    const metrics = DAY_LABEL_METRICS;
    for (const block of layout.blocks) {
      const segment = block.segment;
      const label = block.label;
      const meta = `${formatSegmentRange(segment, day)} · ${formatDuration(segment.ms)}${segment.crossesMidnight ? ` · ${t.timeline.crossDay}` : ""}`;
      const button = el("button", {
        type: "button",
        class: `dtl-label mode-${label.mode}`,
        tabindex: "-1",
        "aria-hidden": "true",
        onClick: () => onSelect(segment),
      });
      button.style.left = `${label.left}px`;
      button.style.top = `${label.top}px`;
      button.style.width = `${label.width}px`;
      button.style.height = `${label.height}px`;
      button.append(el("span", { class: "dtl-label-title" }, segment.activity));
      if (metrics[label.mode].showMeta) button.append(el("span", { class: "dtl-label-meta" }, meta));
      track.append(button);
    }

    board.append(track);
    wrap.append(board);
    return wrap;
  });
  return host;
}

// ---------------------------------------------------------------- week board

const WEEK_HOUR_WIDTH = 48;
const WEEK_TRACK_WIDTH = WEEK_HOUR_WIDTH * 24;
const WEEK_AXIS_HEIGHT = 22;
const WEEK_ROW_HEIGHT = 46;
const WEEK_BLOCK_HEIGHT = 28;
const WEEK_TICKS = [0, 3, 6, 9, 12, 15, 18, 21, 24];

let savedScroll: { key: string; x: number } | null = null;

function dayRatio(timestamp: number, day: TimelineDay): number {
  const span = day.end - day.start;
  if (span <= 0) return 0;
  return clamp((timestamp - day.start) / span, 0, 1);
}

function initialScrollX(days: readonly TimelineDay[], now: number): number {
  const starts = days.flatMap((day) => day.segments.map((segment) => segment.start)).filter((value) => Number.isFinite(value));
  const hour = starts.length > 0 ? Math.min(...starts.map((value) => minutesOfDay(value) / 60)) : new Date(now).getHours() - 1;
  return Math.max(0, Math.min(WEEK_TRACK_WIDTH - WEEK_HOUR_WIDTH * 4, (hour - 1) * WEEK_HOUR_WIDTH));
}

/** A week's days as rows across a 0–24 axis that scrolls sideways. */
export function weekTimeline(days: readonly TimelineDay[], now: number, onSelect: (segment: TimelineSegment, day: TimelineDay) => void): HTMLElement {
  const t = strings();
  const wrap = el("div", { class: "tlw" });
  wrap.append(el("p", { class: "tl-hint" }, t.analysis.boardHint));
  const board = el("div", { class: "tlw-board" });

  const labels = el("div", { class: "tlw-labels" });
  labels.append(el("div", { class: "tlw-label-head" }));
  const todayStart = new Date(new Date(now).getFullYear(), new Date(now).getMonth(), new Date(now).getDate()).getTime();
  const nowMinutes = minutesOfDay(now);

  for (const day of days) {
    const cell = el("div", { class: "tlw-label", style: `height:${WEEK_ROW_HEIGHT}px` }, el("span", { class: "tlw-weekday" }, day.label), el("span", { class: "tlw-date" }, day.dateLabel));
    labels.append(cell);
  }

  const scroller = el("div", { class: "tlw-scroll" });
  const track = el("div", { class: "tlw-track", style: `width:${WEEK_TRACK_WIDTH}px` });
  const axis = el("div", { class: "tlw-axis", style: `height:${WEEK_AXIS_HEIGHT}px` });
  for (const hour of WEEK_TICKS) {
    const label = el("span", { class: "tlw-tick" }, `${hour}:00`);
    if (hour === 24) {
      label.style.left = `${WEEK_TRACK_WIDTH - 30}px`;
      label.style.textAlign = "right";
    } else if (hour === 0) {
      label.style.left = "0px";
    } else {
      label.style.left = `${hour * WEEK_HOUR_WIDTH - 15}px`;
      label.style.textAlign = "center";
    }
    axis.append(label);
  }
  track.append(axis);

  for (const day of days) {
    const row = el("div", { class: "tlw-row", style: `height:${WEEK_ROW_HEIGHT}px` });
    for (const hour of WEEK_TICKS.slice(0, -1)) {
      const line = el("span", { class: "tlw-grid" });
      line.style.left = `${hour * WEEK_HOUR_WIDTH}px`;
      row.append(line);
    }
    for (const segment of day.segments) {
      const startRatio = dayRatio(segment.start, day);
      const endRatio = dayRatio(segment.end, day);
      const width = Math.max(4, (endRatio - startRatio) * WEEK_TRACK_WIDTH - 1);
      const range = formatSegmentRange(segment, day);
      const block = el("button", {
        type: "button",
        class: "tlw-block",
        "aria-label": joinLabel([range, segment.activity, segment.categoryLabel, formatDuration(segment.ms)]),
        onClick: () => onSelect(segment, day),
      });
      block.style.left = `${startRatio * WEEK_TRACK_WIDTH}px`;
      block.style.width = `${width}px`;
      block.style.top = `${(WEEK_ROW_HEIGHT - WEEK_BLOCK_HEIGHT) / 2}px`;
      block.style.background = cssColor(segment.color);
      if (width >= 24) {
        const text = el("span", { class: "tlw-block-text" }, segment.activity);
        text.style.color = readableTextColor(resolvedColor(segment.color));
        text.title = segment.activity;
        block.append(text);
      }
      row.append(block);
    }
    if (day.start === todayStart) {
      const line = el("span", { class: "tlw-now" });
      line.style.left = `${(nowMinutes / 1440) * WEEK_TRACK_WIDTH}px`;
      row.append(line);
    }
    track.append(row);
  }

  scroller.append(track);
  board.append(labels, scroller);
  wrap.append(board);

  // Coming back to the same week after a redraw keeps where the user had scrolled to.
  const key = days.map((day) => day.start).join(",");
  afterLayout(() => {
    if (!scroller.isConnected) return;
    if (savedScroll && savedScroll.key === key) {
      scroller.scrollLeft = savedScroll.x;
    } else {
      const x = initialScrollX(days, now);
      scroller.scrollLeft = x;
      savedScroll = { key, x };
    }
  });
  scroller.addEventListener("scroll", () => {
    savedScroll = { key, x: scroller.scrollLeft };
  }, { passive: true });
  return wrap;
}
