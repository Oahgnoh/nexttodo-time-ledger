/** The two donuts: activities around one ring with leader-line labels, categories a ring labelled inside where the
 * slice is big enough and outside where it is not. Geometry comes from `shared/layout.ts`. */

import type { Breakdown, CategoryGroup } from "../shared/analytics";
import { cssColor, readableTextColor, resolvedColor } from "../shared/colors";
import { formatDuration } from "../shared/format";
import { DONUT_LABEL, donutSlicePath, layoutCategoryLabels, layoutDonutLabels, type DonutArc, type DonutLabelSlot } from "../shared/layout";
import { el, escapeHtml, icon } from "./dom";

const GAP = "var(--nt-group)";

function arcsMarkup(arcs: readonly DonutArc[], cx: number, cy: number, outer: number, inner: number, selectedKey: string | null, interactive: boolean): string {
  if (arcs.length === 0) return "";
  if (arcs.length === 1) {
    const arc = arcs[0];
    const opacity = selectedKey !== null && selectedKey !== arc.key ? 0.35 : 1;
    const data = interactive ? ` data-key="${escapeHtml(arc.key)}" class="donut-hit"` : "";
    return `<circle cx="${cx}" cy="${cy}" r="${(outer + inner) / 2}" fill="none" style="stroke:${cssColor(arc.color)}" stroke-width="${outer - inner}" stroke-opacity="${opacity}"${data}/>`;
  }
  return arcs
    .map((arc) => {
      const opacity = selectedKey !== null && selectedKey !== arc.key ? 0.35 : 1;
      const data = interactive ? ` data-key="${escapeHtml(arc.key)}" class="donut-hit"` : "";
      return `<path d="${donutSlicePath(cx, cy, outer, inner, arc.startAngle, arc.endAngle)}" style="fill:${cssColor(arc.color)};stroke:${GAP}" stroke-width="2" fill-opacity="${opacity}"${data}/>`;
    })
    .join("");
}

function slotLabel(slot: DonutLabelSlot, selected: boolean, dimmed: boolean, lines: number): HTMLElement {
  const align = slot.textAlign === "right" ? "flex-end" : "flex-start";
  const text = el("span", {
    class: `donut-slot-text${selected ? " selected" : ""}`,
    style: `text-align:${slot.textAlign};-webkit-line-clamp:${lines}`,
  });
  text.textContent = slot.label;
  const box = el("div", { class: "donut-slot" }, text);
  box.style.left = `${slot.labelLeft}px`;
  box.style.top = `${slot.top}px`;
  box.style.width = `${slot.labelWidth}px`;
  box.style.height = `${DONUT_LABEL.slotHeight}px`;
  box.style.justifyContent = align === "flex-end" ? "center" : "center";
  box.style.alignItems = align;
  box.style.opacity = dimmed ? "0.35" : "1";
  return box;
}

function leaderMarkup(slot: DonutLabelSlot, labelEdge: number, dimmed: boolean): string {
  const points = [`${slot.anchorX.toFixed(2)},${slot.anchorY.toFixed(2)}`, `${slot.busX.toFixed(2)},${slot.anchorY.toFixed(2)}`, `${slot.busX.toFixed(2)},${slot.centerY.toFixed(2)}`, `${labelEdge.toFixed(2)},${slot.centerY.toFixed(2)}`].join(" ");
  return `<polyline points="${points}" fill="none" style="stroke:${cssColor(slot.color)}" stroke-opacity="${dimmed ? 0.2 : 0.55}" stroke-width="1" stroke-linecap="round" stroke-linejoin="round"/>`;
}

function dotMarkup(slot: DonutLabelSlot, dimmed: boolean): string {
  return `<circle cx="${slot.anchorX.toFixed(2)}" cy="${slot.anchorY.toFixed(2)}" r="2.2" style="fill:${cssColor(slot.color)};stroke:${GAP}" fill-opacity="${dimmed ? 0.35 : 1}" stroke-width="1.5"/>`;
}

/** The activity ring: each activity a slice, named around it with a leader line; slices can be picked. */
export function activityDonut(breakdown: Breakdown, width: number, selectedKey: string | null, onSelect: (key: string) => void): HTMLElement {
  const layout = layoutDonutLabels(breakdown.activities, breakdown.totalMs, width);
  const container = el("div", { class: "donut", role: "img" });
  if (layout.arcs.length === 0) return container;

  const lines: string[] = [];
  const dots: string[] = [];
  for (const slot of layout.slots) {
    const dimmed = selectedKey !== null && selectedKey !== slot.key;
    const edge = slot.side === "right" ? layout.centerX + layout.size / 2 + DONUT_LABEL.labelGap : layout.centerX - layout.size / 2 - DONUT_LABEL.labelGap;
    lines.push(leaderMarkup(slot, edge, dimmed));
    dots.push(dotMarkup(slot, dimmed));
  }

  const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">
    ${arcsMarkup(layout.arcs, layout.centerX, layout.centerY, layout.ringOuter, layout.ringInner, selectedKey, true)}
    ${lines.join("")}
    ${dots.join("")}
  </svg>`;
  const holder = el("div", { class: "donut-holder" });
  holder.innerHTML = markup;
  container.append(holder);

  for (const slot of layout.slots) {
    const selected = selectedKey === slot.key;
    const dimmed = selectedKey !== null && !selected;
    container.append(slotLabel(slot, selected, dimmed, DONUT_LABEL.maxLines));
  }

  const pick = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return;
    const hit = target.closest("[data-key]");
    if (hit) onSelect(hit.getAttribute("data-key") ?? "");
  };
  container.addEventListener("click", (event) => pick(event.target));
  container.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") pick(event.target);
  });
  return container;
}

/** The category ring: names inside the band where they fit, leader lines outside where they do not. */
export function categoryDonut(categories: readonly CategoryGroup[], totalMs: number, width: number): HTMLElement {
  const container = el("div", { class: "donut", role: "img" });
  const layout = layoutCategoryLabels(
    categories.map((category) => ({ key: category.id, label: category.label, color: category.color, ms: category.ms })),
    totalMs,
    width,
  );
  if (layout.arcs.length === 0) return container;

  const lines = layout.slots.map((slot) => {
    const edge = slot.side === "right" ? layout.centerX + layout.ringOuter + 4 : layout.centerX - layout.ringOuter - 4;
    return leaderMarkup(slot, edge, false);
  });
  const dots = layout.slots.map((slot) => dotMarkup(slot, false));
  const inside = layout.insideLabels
    .map((label) => {
      const textColor = readableTextColor(resolvedColor(label.color));
      return `<div class="donut-inside" style="left:${(label.x - label.width / 2).toFixed(2)}px;top:${(label.y - label.height / 2).toFixed(2)}px;width:${label.width}px;height:${label.height}px;color:${textColor}">${escapeHtml(label.label)}</div>`;
    })
    .join("");

  const holder = el("div", { class: "donut-holder" });
  holder.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">
    ${arcsMarkup(layout.arcs, layout.centerX, layout.centerY, layout.ringOuter, layout.ringInner, null, false)}
    ${lines.join("")}
    ${dots.join("")}
  </svg>${inside}`;
  container.append(holder);
  for (const slot of layout.slots) container.append(slotLabel(slot, false, false, 1));
  return container;
}

/** Swatch rows (colour dot + name + value + percent) used under donuts and in legends. */
export interface LegendRow {
  key: string;
  label: string;
  color: string;
  ms: number;
  percent: string;
  /** 0 for a category, 1 for an activity under it. */
  depth: 0 | 1;
  selected?: boolean;
  onClick?: () => void;
}

export function legendList(rows: readonly LegendRow[]): HTMLElement {
  const list = el("div", { class: "legend" });
  for (const row of rows) {
    const dot = el("span", { class: row.depth === 0 ? "legend-dot" : "legend-dot small" });
    dot.style.background = cssColor(row.color);
    const main = el(
      "span",
      { class: "legend-main" },
      dot,
      el("span", { class: `legend-name${row.selected ? " selected" : ""}` }, row.label),
      el("span", { class: `legend-value${row.selected ? " selected" : ""}` }, formatDuration(row.ms)),
      el("span", { class: `legend-percent${row.selected ? " selected" : ""}` }, row.percent),
    );
    if (row.onClick) {
      list.append(
        el(
          "button",
          { class: `legend-row depth-${row.depth}${row.selected ? " selected" : ""}`, type: "button", "aria-pressed": String(!!row.selected), onClick: row.onClick },
          main,
        ),
      );
    } else {
      list.append(el("div", { class: `legend-row depth-${row.depth}` }, main));
    }
  }
  return list;
}

/** A small hint line with an icon, used for running-timer notes. */
export function notePill(text: string): HTMLElement {
  return el("p", { class: "note-pill" }, icon("timer", 15), el("span", {}, text));
}
