/** The plan settings dialog: which plan sections show, and their order from top to bottom. */

import "../styles.css";
import { strings, type Strings } from "../shared/i18n";
import { savePlanPrefs, store, synchronize } from "../shared/store";
import { PLAN_SECTIONS, type PlanSection } from "../shared/types";
import { el } from "../ui/dom";

const root = document.querySelector<HTMLElement>("#dialog")!;

let ready = false;
let busy = false;

function sectionName(section: PlanSection, t: Strings): string {
  if (section === "week") return t.plan.week;
  if (section === "month") return t.plan.month;
  return t.plan.deadline;
}

function draw(): void {
  if (!ready) return;
  const t = strings();
  const prefs = store.planPrefs;
  const view = el("div", { class: "dlg" });

  view.append(el("p", { class: "dlg-hint dlg-hint-top" }, t.planSettings.hint));

  const showCard = el("nt-card");
  const showKeys: { section: PlanSection; label: string; checked: boolean }[] = [
    { section: "week", label: t.planSettings.showWeek, checked: prefs.showWeek },
    { section: "month", label: t.planSettings.showMonth, checked: prefs.showMonth },
    { section: "deadline", label: t.planSettings.showDeadlines, checked: prefs.showDeadlines },
  ];
  for (const item of showKeys) {
    const toggle = el("nt-switch", { slot: "end", "aria-label": item.label, checked: item.checked }) as HTMLElement & { checked: boolean };
    toggle.addEventListener("change", () => void setShown(item.section, toggle.checked));
    showCard.append(el("nt-row", {}, el("span", {}, item.label), toggle));
  }
  view.append(showCard);

  const orderCard = el("nt-card", { label: t.planSettings.orderTitle });
  for (const section of prefs.sectionOrder) {
    const name = sectionName(section, t);
    const current = prefs.sectionOrder.indexOf(section);
    const row = el("div", { class: "order-row" }, el("span", { class: "order-name" }, name));
    const positions = el("div", { class: "order-positions", role: "radiogroup", "aria-label": `${name} · ${t.planSettings.orderTitle}` });
    for (let index = 0; index < PLAN_SECTIONS.length; index += 1) {
      const selected = index === current;
      positions.append(
        el(
          "button",
          {
            type: "button",
            class: `pos-btn${selected ? " selected" : ""}`,
            role: "radio",
            "aria-checked": String(selected),
            "aria-label": t.planSettings.position(name, index + 1),
            onClick: () => void move(section, index),
          },
          String(index + 1),
        ),
      );
    }
    row.append(positions);
    orderCard.append(row);
  }
  orderCard.append(el("div", { slot: "note" }, t.planSettings.orderHint));
  view.append(orderCard);

  const done = el("nt-button", { id: "done", type: "button", onClick: () => void nt.ui.close({ saved: true }) }, t.done);
  view.append(el("div", { class: "actions end" }, done));
  root.replaceChildren(view);

  async function setShown(section: PlanSection, on: boolean): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      await savePlanPrefs({
        ...store.planPrefs,
        ...(section === "week" ? { showWeek: on } : section === "month" ? { showMonth: on } : { showDeadlines: on }),
      });
    } catch {
      await nt.ui.toast(t.saveFailed);
      draw();
    } finally {
      busy = false;
    }
  }

  async function move(section: PlanSection, index: number): Promise<void> {
    if (busy) return;
    const order = [...store.planPrefs.sectionOrder];
    const from = order.indexOf(section);
    if (from === index) return;
    busy = true;
    try {
      order.splice(from, 1);
      order.splice(index, 0, section);
      await savePlanPrefs({ ...store.planPrefs, sectionOrder: order });
      busy = false;
      draw();
    } catch {
      busy = false;
      await nt.ui.toast(t.saveFailed);
      draw();
    }
  }
}

async function init(): Promise<void> {
  try {
    await synchronize();
  } catch {
    await nt.ui.toast(strings().loadFailed);
    await nt.ui.close();
    return;
  }
  ready = true;
  draw();
  nt.on("context", () => draw());
}

void init();
