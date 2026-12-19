/** Geometry for the charts: which slices get a label inside, where outside labels stack, and where blocks and their
 * labels sit on a true 0–24 clock axis. Ported from Tally's layout helpers. */

import { minutesOfDay, type TimelineDay, type TimelineSegment } from "./timeline";

// ---- Donut ----

export interface DonutArc {
  key: string;
  color: string;
  startAngle: number;
  endAngle: number;
}

export interface Point {
  x: number;
  y: number;
}

export function polar(cx: number, cy: number, radius: number, angle: number): Point {
  return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
}

export function donutSlicePath(
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  startAngle: number,
  endAngle: number,
): string {
  const sweep = endAngle - startAngle;
  const largeArc = sweep > Math.PI ? 1 : 0;
  const outerStart = polar(cx, cy, outerRadius, startAngle);
  const outerEnd = polar(cx, cy, outerRadius, endAngle);
  const innerEnd = polar(cx, cy, innerRadius, endAngle);
  const innerStart = polar(cx, cy, innerRadius, startAngle);
  return [
    `M ${outerStart.x.toFixed(3)} ${outerStart.y.toFixed(3)}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArc} 1 ${outerEnd.x.toFixed(3)} ${outerEnd.y.toFixed(3)}`,
    `L ${innerEnd.x.toFixed(3)} ${innerEnd.y.toFixed(3)}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${innerStart.x.toFixed(3)} ${innerStart.y.toFixed(3)}`,
    "Z",
  ].join(" ");
}

/** Fixed order, clockwise from 12 o'clock. */
export function buildDonutArcs(items: readonly { key: string; color: string; ms: number }[], totalMs: number): DonutArc[] {
  if (totalMs <= 0) return [];
  let offset = 0;
  return items.map((item) => {
    const startAngle = -Math.PI / 2 + (offset / totalMs) * Math.PI * 2;
    const endAngle = startAngle + (item.ms / totalMs) * Math.PI * 2;
    offset += item.ms;
    return { key: item.key, color: item.color, startAngle, endAngle };
  });
}

export function arcMidAngle(arc: DonutArc): number {
  return (arc.startAngle + arc.endAngle) / 2;
}

export const DONUT_LABEL = {
  ringWidthRatio: 0.55,
  minSize: 154,
  maxSize: 240,
  ringOuterRatio: 0.47,
  ringInnerRatio: 0.27,
  labelGap: 6,
  slotHeight: 28,
  slotGap: 5,
  verticalPad: 8,
  minColumnWidth: 44,
  fontSize: 10.5,
  lineHeight: 13,
  maxLines: 2,
} as const;

export interface DonutLabelInput {
  key: string;
  label: string;
  color: string;
  ms: number;
}

export interface DonutLabelSlot {
  key: string;
  label: string;
  color: string;
  side: "left" | "right";
  anchorX: number;
  anchorY: number;
  busX: number;
  top: number;
  centerY: number;
  labelLeft: number;
  labelWidth: number;
  textAlign: "left" | "right";
}

export interface DonutLabelLayout {
  width: number;
  height: number;
  size: number;
  centerX: number;
  centerY: number;
  ringOuter: number;
  ringInner: number;
  columnWidth: number;
  arcs: DonutArc[];
  slots: DonutLabelSlot[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function donutColumnHeight(count: number): number {
  if (count === 0) return 0;
  return DONUT_LABEL.verticalPad * 2 + count * DONUT_LABEL.slotHeight + (count - 1) * DONUT_LABEL.slotGap;
}

export function placeDonutColumn(slots: DonutLabelSlot[], height: number): void {
  if (slots.length === 0) return;
  let cursor = DONUT_LABEL.verticalPad;
  slots.forEach((slot) => {
    const desiredTop = clamp(slot.anchorY - DONUT_LABEL.slotHeight / 2, DONUT_LABEL.verticalPad, height - DONUT_LABEL.verticalPad - DONUT_LABEL.slotHeight);
    slot.top = Math.max(cursor, desiredTop);
    cursor = slot.top + DONUT_LABEL.slotHeight + DONUT_LABEL.slotGap;
  });
  cursor = height - DONUT_LABEL.verticalPad;
  for (let index = slots.length - 1; index >= 0; index -= 1) {
    const slot = slots[index];
    slot.top = Math.min(slot.top, cursor - DONUT_LABEL.slotHeight);
    cursor = slot.top - DONUT_LABEL.slotGap;
  }
  slots.forEach((slot) => {
    slot.centerY = slot.top + DONUT_LABEL.slotHeight / 2;
  });
}

/** One leader-line label per activity around a single ring. */
export function layoutDonutLabels(activities: readonly DonutLabelInput[], totalMs: number, width: number): DonutLabelLayout {
  const safeWidth = Math.max(1, width);
  const size = clamp(safeWidth * DONUT_LABEL.ringWidthRatio, DONUT_LABEL.minSize, DONUT_LABEL.maxSize);
  const centerX = safeWidth / 2;
  const columnWidth = Math.max(DONUT_LABEL.minColumnWidth, (safeWidth - size) / 2 - DONUT_LABEL.labelGap);
  const ringOuter = size * DONUT_LABEL.ringOuterRatio;
  const ringInner = size * DONUT_LABEL.ringInnerRatio;
  const arcs = buildDonutArcs(activities, totalMs);

  if (arcs.length === 0 || totalMs <= 0) {
    return { width: safeWidth, height: 0, size, centerX, centerY: 0, ringOuter, ringInner, columnWidth, arcs: [], slots: [] };
  }

  const slots: DonutLabelSlot[] = [];
  let leftCount = 0;
  let rightCount = 0;

  arcs.forEach((arc, index) => {
    const activity = activities[index];
    const angle = arcs.length === 1 ? -Math.PI / 2 : arcMidAngle(arc);
    const side = Math.cos(angle) >= 0 ? "right" : "left";
    const stagger = side === "right" ? rightCount : leftCount;
    if (side === "right") rightCount += 1;
    else leftCount += 1;
    slots.push({
      key: arc.key,
      label: activity.label,
      color: activity.color,
      side,
      anchorX: 0,
      anchorY: 0,
      busX: centerX + (side === "right" ? 1 : -1) * (size / 2 + 1.5 + (stagger % 3)),
      top: 0,
      centerY: 0,
      labelLeft: side === "right" ? centerX + size / 2 + DONUT_LABEL.labelGap : 0,
      labelWidth: columnWidth,
      textAlign: side === "right" ? "left" : "right",
    });
  });

  const height = Math.max(size + 28, donutColumnHeight(leftCount), donutColumnHeight(rightCount), 200);
  const centerY = height / 2;
  const anchorRadius = ringOuter + 2;

  slots.forEach((slot, index) => {
    const arc = arcs[index];
    const angle = arcs.length === 1 ? -Math.PI / 2 : arcMidAngle(arc);
    slot.anchorX = centerX + anchorRadius * Math.cos(angle);
    slot.anchorY = centerY + anchorRadius * Math.sin(angle);
  });

  const leftSlots = slots.filter((slot) => slot.side === "left").sort((a, b) => a.anchorY - b.anchorY || a.key.localeCompare(b.key));
  const rightSlots = slots.filter((slot) => slot.side === "right").sort((a, b) => a.anchorY - b.anchorY || a.key.localeCompare(b.key));
  placeDonutColumn(leftSlots, height);
  placeDonutColumn(rightSlots, height);

  return { width: safeWidth, height, size, centerX, centerY, ringOuter, ringInner, columnWidth, arcs, slots };
}

// ---- Category donut: big names inside the band, small ones outside ----

export const CATEGORY_LABEL = {
  insideFontSize: 10.5,
  insideLineHeight: 13,
  insidePadX: 2,
  insidePadY: 2,
  insideRadialPad: 2.5,
  insideTangentialPad: 3.5,
  outsideGutter: 32,
  outsideGap: DONUT_LABEL.labelGap,
  minHeight: 200,
  fullMinSize: 160,
  fullMaxSize: 260,
  gutterMinSize: 100,
  outerRatioFull: 0.47,
  innerOuterRatio: 0.532,
} as const;

export interface CategoryInsideLabel {
  key: string;
  label: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CategoryLabelLayout {
  width: number;
  height: number;
  size: number;
  centerX: number;
  centerY: number;
  ringOuter: number;
  ringInner: number;
  arcs: DonutArc[];
  insideLabels: CategoryInsideLabel[];
  slots: DonutLabelSlot[];
  usedGutters: boolean;
}

function normalizeAngle(angle: number): number {
  const twoPi = Math.PI * 2;
  return ((((angle + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI;
}

/** Approximate glyph width: CJK/fullwidth counts one em, ASCII 0.55 em. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  Array.from(text).forEach((character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    const isWide = codePoint >= 0x2e80 || (codePoint >= 0x1f300 && codePoint <= 0x1faff);
    width += isWide ? fontSize : fontSize * 0.55;
  });
  return width;
}

interface LabelBox {
  width: number;
  height: number;
}

function categoryLabelFitsArc(box: LabelBox, arc: DonutArc, centerX: number, centerY: number, ringOuter: number, ringInner: number): boolean {
  const sweep = arc.endAngle - arc.startAngle;
  if (sweep <= 0 || ringOuter <= ringInner) return false;
  const mid = arcMidAngle(arc);
  const midRadius = (ringOuter + ringInner) / 2;
  const midX = centerX + midRadius * Math.cos(mid);
  const midY = centerY + midRadius * Math.sin(mid);
  const halfWidth = box.width / 2;
  const halfHeight = box.height / 2;
  const samples: [number, number][] = [
    [-halfWidth, -halfHeight],
    [halfWidth, -halfHeight],
    [-halfWidth, halfHeight],
    [halfWidth, halfHeight],
    [0, -halfHeight],
    [0, halfHeight],
    [-halfWidth, 0],
    [halfWidth, 0],
  ];
  const halfSweep = sweep / 2 - CATEGORY_LABEL.insideTangentialPad / midRadius;
  if (halfSweep <= 0) return false;
  return samples.every(([dx, dy]) => {
    const x = midX + dx;
    const y = midY + dy;
    const radius = Math.hypot(x - centerX, y - centerY);
    if (radius < ringInner + CATEGORY_LABEL.insideRadialPad) return false;
    if (radius > ringOuter - CATEGORY_LABEL.insideRadialPad) return false;
    const delta = Math.abs(normalizeAngle(Math.atan2(y - centerY, x - centerX) - mid));
    return delta <= halfSweep;
  });
}

function makeBoxes(items: readonly DonutLabelInput[]): LabelBox[] {
  return items.map((item) => ({
    width: Math.ceil(estimateTextWidth(item.label, CATEGORY_LABEL.insideFontSize) + CATEGORY_LABEL.insidePadX * 2),
    height: CATEGORY_LABEL.insideLineHeight + CATEGORY_LABEL.insidePadY * 2,
  }));
}

function buildInsideLabels(
  items: readonly DonutLabelInput[],
  arcs: readonly DonutArc[],
  centerX: number,
  centerY: number,
  ringOuter: number,
  ringInner: number,
  fits: readonly boolean[],
  boxes: readonly LabelBox[],
): CategoryInsideLabel[] {
  const midRadius = (ringOuter + ringInner) / 2;
  const labels: CategoryInsideLabel[] = [];
  items.forEach((item, index) => {
    if (!fits[index]) return;
    const mid = arcMidAngle(arcs[index]);
    labels.push({
      key: item.key,
      label: item.label,
      color: item.color,
      x: centerX + midRadius * Math.cos(mid),
      y: centerY + midRadius * Math.sin(mid),
      width: boxes[index].width,
      height: boxes[index].height,
    });
  });
  return labels;
}

function buildOutsideSlots(
  items: readonly DonutLabelInput[],
  arcs: readonly DonutArc[],
  fits: readonly boolean[],
  centerX: number,
  centerY: number,
  ringOuter: number,
  columnWidth: number,
): DonutLabelSlot[] {
  const slots: DonutLabelSlot[] = [];
  const sideCounts = { left: 0, right: 0 };
  items.forEach((item, index) => {
    if (fits[index]) return;
    const mid = arcMidAngle(arcs[index]);
    const side = Math.cos(mid) >= 0 ? "right" : "left";
    const stagger = sideCounts[side];
    sideCounts[side] += 1;
    slots.push({
      key: item.key,
      label: item.label,
      color: item.color,
      side,
      anchorX: 0,
      anchorY: 0,
      busX: centerX + (side === "right" ? 1 : -1) * (ringOuter + 1.5 + (stagger % 3)),
      top: 0,
      centerY: 0,
      labelLeft: side === "right" ? centerX + ringOuter + CATEGORY_LABEL.outsideGap : 0,
      labelWidth: columnWidth,
      textAlign: side === "right" ? "left" : "right",
    });
  });

  const anchorRadius = ringOuter + 2;
  const byKey = new Map(items.map((item, index) => [item.key, { item, arc: arcs[index] }]));
  slots.forEach((slot) => {
    const entry = byKey.get(slot.key);
    if (!entry) return;
    const mid = arcMidAngle(entry.arc);
    slot.anchorX = centerX + anchorRadius * Math.cos(mid);
    slot.anchorY = centerY + anchorRadius * Math.sin(mid);
  });
  return slots;
}

/** Labels a category ring: names that fit inside the band go there, the rest get leader lines outside. */
export function layoutCategoryLabels(items: readonly DonutLabelInput[], totalMs: number, width: number): CategoryLabelLayout {
  const safeWidth = Math.max(1, width);
  const entries = items.filter((item) => item.ms > 0);
  if (entries.length === 0 || totalMs <= 0) {
    const size = clamp(safeWidth, CATEGORY_LABEL.fullMinSize, CATEGORY_LABEL.fullMaxSize);
    const ringOuter = size * CATEGORY_LABEL.outerRatioFull;
    return {
      width: safeWidth,
      height: size + 8,
      size,
      centerX: safeWidth / 2,
      centerY: (size + 8) / 2,
      ringOuter,
      ringInner: ringOuter * CATEGORY_LABEL.innerOuterRatio,
      arcs: [],
      insideLabels: [],
      slots: [],
      usedGutters: false,
    };
  }

  const arcs = buildDonutArcs(entries, totalMs);
  const boxes = makeBoxes(entries);

  const fullSize = clamp(safeWidth, CATEGORY_LABEL.fullMinSize, CATEGORY_LABEL.fullMaxSize);
  const fullOuter = fullSize * CATEGORY_LABEL.outerRatioFull;
  const fullInner = fullOuter * CATEGORY_LABEL.innerOuterRatio;
  const fullHeight = fullSize + 8;
  const fullCenterX = safeWidth / 2;
  const fullCenterY = fullHeight / 2;
  const fullFits = arcs.map((arc, index) => categoryLabelFitsArc(boxes[index], arc, fullCenterX, fullCenterY, fullOuter, fullInner));

  if (fullFits.every(Boolean)) {
    return {
      width: safeWidth,
      height: fullHeight,
      size: fullSize,
      centerX: fullCenterX,
      centerY: fullCenterY,
      ringOuter: fullOuter,
      ringInner: fullInner,
      arcs,
      insideLabels: buildInsideLabels(entries, arcs, fullCenterX, fullCenterY, fullOuter, fullInner, fullFits, boxes),
      slots: [],
      usedGutters: false,
    };
  }

  const gutterSize = clamp(safeWidth - CATEGORY_LABEL.outsideGutter * 2, CATEGORY_LABEL.gutterMinSize, CATEGORY_LABEL.fullMaxSize);
  const ringOuter = gutterSize / 2;
  const ringInner = ringOuter * CATEGORY_LABEL.innerOuterRatio;
  const columnWidth = Math.max(24, (safeWidth - gutterSize) / 2 - CATEGORY_LABEL.outsideGap);
  const leftCount = fullFits.filter((fitsInside, index) => !fitsInside && Math.cos(arcMidAngle(arcs[index])) < 0).length;
  const rightCount = fullFits.length - leftCount - fullFits.filter(Boolean).length;

  const height = Math.max(gutterSize + 28, donutColumnHeight(leftCount), donutColumnHeight(rightCount), CATEGORY_LABEL.minHeight);
  const centerX = fullCenterX;
  const centerY = height / 2;
  const finalFits = arcs.map((arc, index) => categoryLabelFitsArc(boxes[index], arc, centerX, centerY, ringOuter, ringInner));
  const insideLabels = buildInsideLabels(entries, arcs, centerX, centerY, ringOuter, ringInner, finalFits, boxes);
  const slots = buildOutsideSlots(entries, arcs, finalFits, centerX, centerY, ringOuter, columnWidth);
  const leftSlots = slots.filter((slot) => slot.side === "left").sort((a, b) => a.anchorY - b.anchorY || a.key.localeCompare(b.key));
  const rightSlots = slots.filter((slot) => slot.side === "right").sort((a, b) => a.anchorY - b.anchorY || a.key.localeCompare(b.key));
  placeDonutColumn(leftSlots, height);
  placeDonutColumn(rightSlots, height);

  return { width: safeWidth, height, size: gutterSize, centerX, centerY, ringOuter, ringInner, arcs, insideLabels, slots, usedGutters: true };
}

// ---- Vertical 0–24 day timeline ----

export const DAY_TIMELINE = {
  axisWidth: 36,
  axisGap: 8,
  hourHeight: 48,
  pxPerMinute: 0.8,
  trackHeight: 48 * 24,
  blockInset: 1,
  minBlockHeight: 3,
  barWidth: 48,
  barGap: 10,
  labelLeft: 58,
  labelPadLeft: 2,
  labelPadRight: 4,
  connectorStartX: 47,
  connectorEndX: 58,
  connectorBusXs: [50, 52, 54] as const,
  tickStepHours: 2,
} as const;

export type DayLabelMode = "twoLine" | "title" | "compact" | "dense";

export const DAY_LABEL_METRICS: Record<DayLabelMode, { height: number; gap: number; titleFontSize: number; titleLineHeight: number; showMeta: boolean }> = {
  twoLine: { height: 30, gap: 4, titleFontSize: 10.5, titleLineHeight: 13, showMeta: true },
  title: { height: 18, gap: 3, titleFontSize: 10.5, titleLineHeight: 13, showMeta: false },
  compact: { height: 15, gap: 1, titleFontSize: 10, titleLineHeight: 12, showMeta: false },
  dense: { height: 13, gap: 0, titleFontSize: 9.5, titleLineHeight: 12, showMeta: false },
};

export interface DayTimelineLabel {
  top: number;
  height: number;
  left: number;
  width: number;
  anchorY: number;
  centerY: number;
  busX: number;
  mode: DayLabelMode;
}

export interface DayTimelineBlock {
  segment: TimelineSegment;
  rawTop: number;
  rawHeight: number;
  top: number;
  height: number;
  label: DayTimelineLabel;
}

export interface DayTimelineLayout {
  width: number;
  axisWidth: number;
  axisGap: number;
  trackLeft: number;
  trackWidth: number;
  height: number;
  barWidth: number;
  labelLeft: number;
  labelWidth: number;
  labelMode: DayLabelMode;
  hourTicks: { hour: number; lineTop: number; labelTop: number }[];
  blocks: DayTimelineBlock[];
}

export function labelCapacity(height: number, gap: number): number {
  return Math.max(0, Math.floor((DAY_TIMELINE.trackHeight + gap) / (height + gap)));
}

export function pickLabelMode(count: number): DayLabelMode {
  if (count <= labelCapacity(30, 4)) return "twoLine";
  if (count <= labelCapacity(18, 3)) return "title";
  if (count <= labelCapacity(15, 1)) return "compact";
  return "dense";
}

export function layoutDayTimeline(segments: readonly TimelineSegment[], day: TimelineDay, width: number): DayTimelineLayout {
  const safeWidth = Math.max(1, width);
  const axisWidth = Math.min(DAY_TIMELINE.axisWidth, safeWidth);
  const trackLeft = axisWidth + DAY_TIMELINE.axisGap;
  const trackWidth = Math.max(0, safeWidth - trackLeft);
  const height = DAY_TIMELINE.trackHeight;
  const labelWidth = Math.max(0, trackWidth - DAY_TIMELINE.labelLeft);

  const hourTicks: DayTimelineLayout["hourTicks"] = [];
  for (let hour = 0; hour <= 24; hour += DAY_TIMELINE.tickStepHours) {
    const lineTop = hour * DAY_TIMELINE.hourHeight;
    hourTicks.push({ hour, lineTop, labelTop: clamp(lineTop - 6, 0, height - 12) });
  }

  const ordered = [...segments].sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));
  const mode = pickLabelMode(ordered.length);
  const metrics = DAY_LABEL_METRICS[mode];

  const blocks: DayTimelineBlock[] = ordered.map((segment) => {
    const startMin = clamp(minutesOfDay(segment.start), 0, 1440);
    const endMin = segment.end >= day.end ? 1440 : clamp(minutesOfDay(segment.end), 0, 1440);
    const rawTop = startMin * DAY_TIMELINE.pxPerMinute;
    const rawHeight = Math.max(0, endMin - startMin) * DAY_TIMELINE.pxPerMinute;
    const top = clamp(rawTop + DAY_TIMELINE.blockInset, 0, height - DAY_TIMELINE.minBlockHeight);
    const blockHeight = Math.max(DAY_TIMELINE.minBlockHeight, Math.min(rawHeight - DAY_TIMELINE.blockInset * 2, height - top));
    return {
      segment,
      rawTop,
      rawHeight,
      top,
      height: blockHeight,
      label: {
        top: 0,
        height: metrics.height,
        left: DAY_TIMELINE.labelLeft,
        width: labelWidth,
        anchorY: top + blockHeight / 2,
        centerY: 0,
        busX: DAY_TIMELINE.connectorBusXs[0],
        mode,
      },
    };
  });

  if (blocks.length > 0) {
    const entries = blocks
      .map((block, index) => ({
        block,
        index,
        desiredTop: clamp(block.top + block.height / 2 - metrics.height / 2, 0, height - metrics.height),
        top: 0,
      }))
      .sort((a, b) => a.desiredTop - b.desiredTop || a.block.segment.start - b.block.segment.start || a.block.segment.id.localeCompare(b.block.segment.id));

    let cursor = 0;
    entries.forEach((entry) => {
      entry.top = Math.max(entry.desiredTop, cursor);
      cursor = entry.top + metrics.height + metrics.gap;
    });
    const last = entries[entries.length - 1];
    if (last.top + metrics.height > height) {
      cursor = height;
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        entry.top = Math.min(entry.top, cursor - metrics.height);
        cursor = entry.top - metrics.gap;
      }
    }
    entries.forEach((entry) => {
      const top = clamp(entry.top, 0, height - metrics.height);
      const label = entry.block.label;
      label.top = top;
      label.centerY = top + metrics.height / 2;
      label.busX = DAY_TIMELINE.connectorBusXs[entry.index % DAY_TIMELINE.connectorBusXs.length];
    });
  }

  return { width: safeWidth, axisWidth, axisGap: DAY_TIMELINE.axisGap, trackLeft, trackWidth, height, barWidth: DAY_TIMELINE.barWidth, labelLeft: DAY_TIMELINE.labelLeft, labelWidth, labelMode: mode, hourTicks, blocks };
}
