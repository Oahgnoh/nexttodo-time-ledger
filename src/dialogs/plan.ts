/** The plan dialog: adds a weekly, monthly or deadline plan, or edits and removes one. */

import "../styles.css";
import { addDays, dayStart, parseDateKey } from "../shared/date";
import { fullDateWithYear, monthTitle, rangeLabel } from "../shared/format";
import { strings } from "../shared/i18n";
import { createPlan, currentPeriodStart, deletePlan, plansFromData, preferredCategory, store, synchronize, updatePlan } from "../shared/store";
import { PLAN_SECTIONS, type CategoryId, type PlanItem, type PlanSection } from "../shared/types";
import { el } from "../ui/dom";
import { categoryChips } from "../ui/widgets";

const root = document.querySelector<HTMLElement>("#dialog")!;
const args = (nt.context.args ?? {}) as { section?: string; periodStart?: number; planId?: string };

type Mode = { kind: "new"; section: PlanSection; periodStart: number | null } | { kind: "edit"; plan: PlanItem };

let ready = false;
let busy = false;
let mode: Mode | null = null;
let category: CategoryId = "other";
let title = "";
let dueAt: number | null = null;

function sectionOf(): PlanSection {
  return mode?.kind === "edit" ? mode.plan.section : (mode?.section ?? "week");
}

function periodOf(): number | null {
  return mode?.kind === "edit" ? mode.plan.periodStart : (mode?.periodStart ?? null);
}

function periodText(section: PlanSection, periodStart: number | null): string {
  if (section === "deadline" || periodStart === null) return "";
  const t = strings();
  return section === "week" ? `${t.plan.week} · ${rangeLabel(periodStart, addDays(periodStart, 7))}` : `${t.plan.month} · ${monthTitle(periodStart)}`;
}

function draw(): void {
  if (!ready || !mode) return;
  const t = strings();
  const section = sectionOf();
  const periodStart = periodOf();
  const editing = mode.kind === "edit";

  const input = el("input", {
    id: "title",
    type: "text",
    maxlength: 120,
    autocomplete: "off",
    enterkeyhint: "done",
    placeholder: t.plan.activityPlaceholder,
    "aria-label": t.plan.activityLabel,
  }) as HTMLInputElement;
  input.value = title;
  input.addEventListener("input", () => {
    title = input.value;
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    void onSave();
  });

  const catsHost = el("div", { class: "chips-host" });
  const paintChips = () => {
    catsHost.replaceChildren(
      categoryChips(category, (id) => {
        category = id;
        paintChips();
        input.focus();
      }),
    );
  };

  const view = el("div", { class: "dlg" });
  const period = periodText(section, periodStart);
  if (period) view.append(el("p", { class: "dlg-sub" }, period));
  view.append(el("label", { class: "field" }, el("span", {}, t.plan.activityLabel), input));
  view.append(el("div", { class: "field" }, el("span", {}, t.plan.categoryLabel), catsHost));

  if (section === "deadline") {
    const dueValue = el("span", { slot: "end", class: "due-value" }, dueAt !== null ? fullDateWithYear(dueAt) : "");
    const dueRow = el("nt-row", { id: "due", clickable: true, chevron: true, onClick: () => void pickDue() }, el("span", {}, t.plan.dueLabel), dueValue);
    const card = el("nt-card", { class: "due-card" });
    card.append(dueRow);
    view.append(card);
  }

  const remove = el("nt-button", { id: "remove", variant: "danger", type: "button", onClick: () => void onRemove() }, t.plan.remove);
  remove.hidden = !editing;
  const cancel = el("nt-button", { id: "cancel", variant: "text", type: "button", onClick: () => void nt.ui.close() }, t.cancel);
  const save = el("nt-button", { id: "save", type: "button", disabled: title.trim().length === 0 || busy, onClick: () => void onSave() }, t.save);
  input.addEventListener("input", () => save.toggleAttribute("disabled", title.trim().length === 0 || busy));
  const actions = el("div", { class: "actions" });
  actions.append(remove, cancel, save);
  view.append(actions);

  root.replaceChildren(view);
  paintChips();
  input.focus();
  const end = input.value.length;
  input.setSelectionRange(end, end);

  async function pickDue(): Promise<void> {
    const key = await nt.ui.pickDate();
    if (!key) return;
    const ts = parseDateKey(key);
    if (!Number.isFinite(ts)) return;
    dueAt = dayStart(ts);
    draw();
  }

  async function onRemove(): Promise<void> {
    if (busy || !mode || mode.kind !== "edit") return;
    const ok = await nt.ui.confirm(`${t.plan.deleteConfirmTitle}\n${t.plan.deleteConfirmBody}`);
    if (!ok) return;
    const id = mode.plan.id;
    busy = true;
    try {
      await deletePlan(id);
      await nt.ui.close({ removed: true });
    } catch {
      busy = false;
      await nt.ui.toast(t.saveFailed);
    }
  }

  async function onSave(): Promise<void> {
    if (busy || !mode) return;
    const value = title.trim();
    if (!value) {
      input.focus();
      await nt.ui.toast(t.plan.emptyTitle);
      return;
    }
    busy = true;
    save.toggleAttribute("disabled", true);
    try {
      if (mode.kind === "edit") {
        await updatePlan({
          id: mode.plan.id,
          section,
          title: value,
          category,
          periodStart: section === "deadline" ? null : periodStart,
          dueAt: section === "deadline" ? dueAt ?? dayStart(Date.now()) : null,
        });
        await nt.ui.close({ saved: true, id: mode.plan.id });
      } else {
        const id = await createPlan({
          section,
          title: value,
          category,
          periodStart: section === "deadline" ? null : periodStart,
          dueAt: section === "deadline" ? dueAt ?? dayStart(Date.now()) : null,
        });
        await nt.ui.close({ saved: true, id });
      }
    } catch {
      busy = false;
      save.toggleAttribute("disabled", false);
      await nt.ui.toast(t.saveFailed);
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
  if (typeof args.planId === "string" && args.planId) {
    const plan = plansFromData().find((item) => item.id === args.planId);
    if (!plan) {
      await nt.ui.close();
      return;
    }
    mode = { kind: "edit", plan };
    title = plan.title;
    category = plan.category;
    dueAt = plan.dueAt ?? (plan.section === "deadline" ? dayStart(addDays(Date.now(), 7)) : null);
  } else {
    const wanted = typeof args.section === "string" && (PLAN_SECTIONS as readonly string[]).includes(args.section) ? (args.section as PlanSection) : "week";
    const periodStart =
      wanted === "deadline"
        ? null
        : typeof args.periodStart === "number" && Number.isFinite(args.periodStart)
          ? dayStart(args.periodStart)
          : currentPeriodStart(wanted, Date.now());
    mode = { kind: "new", section: wanted, periodStart };
    category = preferredCategory();
    dueAt = wanted === "deadline" ? dayStart(addDays(Date.now(), 7)) : null;
  }
  // A category that is no longer offered falls back to the preferred one.
  if (!store.categories.some((item) => item.id === category && !item.deleted && !item.archived)) category = preferredCategory();
  ready = true;
  draw();
  nt.on("context", () => draw());
}

void init();
