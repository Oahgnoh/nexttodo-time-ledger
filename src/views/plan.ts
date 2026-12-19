/** The plan tab: weekly and monthly plans and deadlines, as cards in the order settings choose. */

import type { Json } from "@nexttodo/plugin";
import { cssColor } from "../shared/colors";
import { addDays, calendarDayDifference, dayStart } from "../shared/date";
import { monthTitle, rangeLabel } from "../shared/format";
import { strings, type Strings } from "../shared/i18n";
import {
  currentPeriodStart,
  deletePlan,
  planFutureLimit,
  planProgress,
  plansForPeriod,
  plansFromData,
  resolveCategory,
  sortPlans,
  startTimer,
  store,
  togglePlanDone,
} from "../shared/store";
import type { PlanItem, PlanSection } from "../shared/types";
import { el, icon } from "../ui/dom";
import { iconButton, periodSwitcher } from "../ui/widgets";
import type { AppView } from "./context";

/** The week and month being looked at; null follows today. */
let chosenWeek: number | null = null;
let chosenMonth: number | null = null;

function copyFor(section: PlanSection, t: Strings): { title: string; emptyTitle: string; emptyMeta: string; addLabel: string; iconName: string } {
  if (section === "week") return { title: t.plan.week, emptyTitle: t.plan.weekEmpty, emptyMeta: t.plan.weekEmptyMeta, addLabel: t.plan.addWeek, iconName: "flag" };
  if (section === "month") return { title: t.plan.month, emptyTitle: t.plan.monthEmpty, emptyMeta: t.plan.monthEmptyMeta, addLabel: t.plan.addMonth, iconName: "target" };
  return { title: t.plan.deadline, emptyTitle: t.plan.deadlineEmpty, emptyMeta: t.plan.deadlineEmptyMeta, addLabel: t.plan.addDeadline, iconName: "rocket" };
}

function deadlineInfo(plan: PlanItem, now: number, t: Strings): { text: string; tone: "done" | "overdue" | "soon" | "later" } | null {
  if (plan.dueAt === null) return null;
  if (plan.completedAt !== null) return { text: t.plan.completed, tone: "done" };
  const days = calendarDayDifference(dayStart(now), dayStart(plan.dueAt));
  if (days < 0) return { text: t.plan.overdue(-days), tone: "overdue" };
  if (days === 0) return { text: t.plan.dueToday, tone: "soon" };
  return { text: t.plan.dueIn(days), tone: days <= 3 ? "soon" : "later" };
}

async function openPlanDialog(ctx: AppView, title: string, args: Record<string, string | number>): Promise<void> {
  const t = strings();
  const res = await nt.ui.dialog("plan", { title, args: args as Json });
  const result = res && typeof res === "object" && !Array.isArray(res) ? res : null;
  await ctx.refresh();
  if (result && result.saved === true) await nt.ui.toast(t.saved);
}

async function openPlanSettings(ctx: AppView): Promise<void> {
  await nt.ui.dialog("plan-settings", { title: strings().planSettings.title });
  await ctx.refresh();
}

function renderPlanRow(ctx: AppView, now: number, plan: PlanItem): HTMLElement {
  const t = strings();
  const category = resolveCategory(plan.category);
  const done = plan.completedAt !== null;
  const row = el("div", { class: `plan-row${done ? " done" : ""}` });

  const check = el(
    "button",
    {
      type: "button",
      class: "plan-check",
      role: "checkbox",
      "aria-checked": String(done),
      "aria-label": done ? t.plan.toggleUndone(plan.title) : t.plan.toggleDone(plan.title),
      onClick: () => void onToggle(),
    },
    icon("check", 16),
  );

  async function onToggle(): Promise<void> {
    try {
      await togglePlanDone(plan.id, !done);
      await ctx.refresh();
    } catch {
      await nt.ui.toast(t.saveFailed);
    }
  }

  const dot = el("span", { class: "legend-dot small" });
  dot.style.background = cssColor(category.color);
  const meta = el("span", { class: "plan-meta" }, dot, el("span", { class: "plan-cat" }, category.label));
  if (plan.section === "deadline") {
    const info = deadlineInfo(plan, now, t);
    if (info) meta.append(el("span", { class: "plan-sep" }, "·"), el("span", { class: `plan-due tone-${info.tone}` }, info.text));
  } else if (plan.periodStart !== null) {
    const span = plan.section === "week" ? rangeLabel(plan.periodStart, addDays(plan.periodStart, 7)) : monthTitle(plan.periodStart);
    meta.append(el("span", { class: "plan-sep" }, "·"), el("span", { class: "plan-period" }, span));
  }

  const main = el(
    "button",
    {
      type: "button",
      class: "plan-main",
      "aria-label": done ? t.plan.editPlanLabel(plan.title) : t.plan.startPlanLabel(plan.title, category.label),
      onClick: () => void onMain(),
    },
    el("span", { class: "plan-title" }, plan.title),
    meta,
  );

  async function openEdit(): Promise<void> {
    await openPlanDialog(ctx, t.plan.editTitle, { planId: plan.id });
  }

  async function onMain(): Promise<void> {
    if (done) {
      await openEdit();
      return;
    }
    if (store.timer.status !== "idle") {
      await nt.ui.toast(t.plan.busyTimer);
      return;
    }
    try {
      await startTimer({ activity: plan.title, category: plan.category, planId: plan.id });
    } catch {
      await nt.ui.toast(t.saveFailed);
      return;
    }
    await nt.ui.toast(t.plan.started(plan.title));
    ctx.goTab("timer");
  }

  async function onDelete(): Promise<void> {
    const ok = await nt.ui.confirm(`${t.plan.deleteConfirmTitle}\n${plan.title}\n${t.plan.deleteConfirmBody}`);
    if (!ok) return;
    try {
      await deletePlan(plan.id);
      await ctx.refresh();
    } catch {
      await nt.ui.toast(t.saveFailed);
    }
  }

  const actions = el("div", { class: "plan-actions" }, iconButton("pencil", t.plan.editPlanLabel(plan.title), () => void openEdit()));
  if (done) actions.append(iconButton("trash-2", t.plan.deletePlanLabel(plan.title), () => void onDelete()));

  row.append(check, main, actions);
  return row;
}

function renderSection(ctx: AppView, now: number, plans: PlanItem[], section: PlanSection): HTMLElement {
  const t = strings();
  const copy = copyFor(section, t);
  const start =
    section === "week" ? chosenWeek ?? currentPeriodStart("week", now) : section === "month" ? chosenMonth ?? currentPeriodStart("month", now) : null;
  const items =
    section === "deadline" || start === null
      ? sortPlans(
          plans.filter((plan) => plan.section === "deadline"),
          "deadline",
        )
      : sortPlans(plansForPeriod(plans, section, start), section);
  const progress = planProgress(items);

  const card = el("nt-card", { label: copy.title });
  if (progress.total > 0) card.append(el("div", { slot: "note" }, t.plan.progress(progress.completed, progress.total)));

  if (section !== "deadline" && start !== null) {
    card.append(
      periodSwitcher({
        kind: section,
        start,
        now,
        future: planFutureLimit(section),
        onSelect: (next) => {
          if (section === "week") chosenWeek = next;
          else chosenMonth = next;
          ctx.redraw();
        },
      }),
    );
  }

  const list = el("div", { class: "plan-list" });
  if (items.length === 0) {
    list.append(
      el(
        "div",
        { class: "plan-empty" },
        icon(copy.iconName, 22),
        el("span", { class: "plan-empty-title" }, copy.emptyTitle),
        el("span", { class: "plan-empty-sub" }, copy.emptyMeta),
      ),
    );
  } else {
    for (const plan of items) list.append(renderPlanRow(ctx, now, plan));
  }
  card.append(list);

  const args: Record<string, string | number> = { section };
  if (section !== "deadline" && start !== null) args.periodStart = start;
  const add = el(
    "button",
    {
      type: "button",
      class: "plan-add-btn",
      onClick: () => void openPlanDialog(ctx, t.plan.newTitle, args),
    },
    icon("plus", 18),
    el("span", {}, copy.addLabel),
  );
  card.append(el("div", { class: "plan-add" }, add));
  return card;
}

export function renderPlanView(ctx: AppView, now: number): HTMLElement {
  const t = strings();
  const view = el("section", { class: "plan-view" });
  const prefs = store.planPrefs;
  const shown: Record<PlanSection, boolean> = { week: prefs.showWeek, month: prefs.showMonth, deadline: prefs.showDeadlines };
  const sections = prefs.sectionOrder.filter((section) => shown[section]);

  view.append(
    el(
      "div",
      { class: "view-head" },
      el("div", { class: "view-titles" }, el("h2", { class: "view-title" }, t.plan.title), el("p", { class: "view-sub" }, t.plan.subtitle)),
      iconButton("settings", t.planSettings.title, () => void openPlanSettings(ctx)),
    ),
  );

  if (sections.length === 0) {
    const empty = el(
      "div",
      { class: "empty-box" },
      el("nt-empty", { icon: "settings" }, t.plan.allHiddenTitle, el("span", { slot: "sub" }, t.plan.allHiddenText)),
    );
    empty.append(el("div", { class: "empty-action" }, el("nt-button", { variant: "tonal", type: "button", onClick: () => void openPlanSettings(ctx) }, t.plan.openSettings)));
    view.append(empty);
    return view;
  }

  const plans = plansFromData();
  for (const section of sections) view.append(renderSection(ctx, now, plans, section));
  return view;
}
