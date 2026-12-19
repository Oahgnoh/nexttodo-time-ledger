/** The Plan tab: the user's own open NextTodo todos, grouped by when they are due.
 *  Tapping a row opens its details; the timer button on the right starts timing it. */

import { cssColor } from "../shared/colors";
import { dateKey, dayStart, parseDateKey } from "../shared/date";
import { strings, type Strings } from "../shared/i18n";
import { hiddenTodoFolderIds, preferredCategory, resolveCategory, startTimer, store, taskCategoryFor } from "../shared/store";
import { buildTodoGroups, type TodoGroup, type TodoGroupKey, type TodoRow, type TodoTask } from "../shared/todos";
import { el } from "../ui/dom";
import { iconButton } from "../ui/widgets";
import type { AppView } from "./context";

const UNSCHEDULED_PREVIEW = 5;

/** Whether the collapsed unscheduled group is showing everything; kept while the page stays open. */
let unscheduledOpen = false;
/** Guards against two taps starting two timers before the first write lands. */
let starting = false;

/** Host-formatted day labels, by language and `YYYY-MM-DD`; the host's own wording, never hand-written dates. */
const dayLabels = new Map<string, string>();

function formatDay(key: string): Promise<string> {
  const cacheKey = `${nt.context.language}|${key}`;
  const cached = dayLabels.get(cacheKey);
  if (cached !== undefined) return Promise.resolve(cached);
  return nt.format
    .date(key)
    .then((text) => {
      dayLabels.set(cacheKey, text);
      return text;
    })
    .catch(() => key);
}

function groupTitle(key: TodoGroupKey, t: Strings): string {
  return t.todo.groups[key];
}

async function openTodo(taskId: string): Promise<void> {
  await nt.ui.open(taskId).catch(() => undefined);
}

async function startFromTodo(ctx: AppView, task: TodoTask): Promise<void> {
  const t = strings();
  if (starting) return;
  if (store.timer.status !== "idle") {
    await nt.ui.toast(t.todo.busyTimer);
    return;
  }
  starting = true;
  try {
    await startTimer({ activity: task.title, category: preferredCategory(taskCategoryFor(task.id)), taskId: task.id });
  } catch {
    await nt.ui.toast(t.saveFailed);
    return;
  } finally {
    starting = false;
  }
  await nt.ui.toast(t.todo.started(task.title));
  ctx.goTab("timer");
}

function renderTodoRow(ctx: AppView, now: number, row: TodoRow, group: TodoGroupKey, pending: Promise<void>[]): HTMLElement {
  const t = strings();
  const task = row.task;
  const today = dayStart(now);
  const todayKey = dateKey(today);

  const categoryLabel = resolveCategory(preferredCategory(taskCategoryFor(task.id))).label;
  const meta = el("span", { class: "todo-meta" });
  if (row.folder) {
    const dot = el("span", { class: "legend-dot small" });
    dot.style.background = cssColor(row.folder.color ?? undefined);
    meta.append(dot, el("span", { class: "todo-folder" }, row.folder.name), el("span", { class: "todo-sep" }, "·"));
  }

  const dueKeyRaw = task.due?.date;
  const dueKey = typeof dueKeyRaw === "string" && Number.isFinite(parseDateKey(dueKeyRaw)) ? dueKeyRaw : null;
  const startKeyRaw = task.start;
  const startKey = typeof startKeyRaw === "string" && Number.isFinite(parseDateKey(startKeyRaw)) ? startKeyRaw : null;

  if (dueKey) {
    const time = typeof task.due?.time === "string" && task.due.time ? ` ${task.due.time}` : "";
    const tone = group === "overdue" ? "tone-overdue" : group === "today" ? "tone-soon" : "tone-later";
    const dueText = el("span", { class: `todo-due ${tone}` });
    if (dueKey === todayKey) {
      dueText.textContent = `${t.todo.dueToday}${time}`;
    } else {
      pending.push(
        formatDay(dueKey).then((label) => {
          dueText.textContent = `${label}${time}`;
        }),
      );
    }
    meta.append(dueText);
  } else if (startKey && startKey > todayKey) {
    const startText = el("span", { class: "todo-due tone-later" });
    pending.push(
      formatDay(startKey).then((label) => {
        startText.textContent = t.todo.startsOn(label);
      }),
    );
    meta.append(startText);
  }

  if (task.status === "waiting" && group !== "waiting") {
    meta.append(el("span", { class: "todo-badge" }, t.todo.waitingBadge));
  }

  const main = el(
    "button",
    {
      type: "button",
      class: "todo-main",
      "aria-label": t.todo.openLabel(task.title),
      onClick: () => void openTodo(task.id),
    },
    el("span", { class: "todo-title" }, task.title),
    meta,
  );

  const start = iconButton("timer", t.todo.startLabel(task.title, categoryLabel), () => void startFromTodo(ctx, task), { className: "todo-start" });

  const root = el("div", { class: "todo-row" }, main, el("div", { class: "todo-actions" }, start));
  return root;
}

function renderRows(ctx: AppView, now: number, rows: TodoRow[], group: TodoGroupKey, pending: Promise<void>[]): HTMLElement[] {
  const nodes: HTMLElement[] = [];
  for (const row of rows) nodes.push(renderTodoRow(ctx, now, row, group, pending));
  return nodes;
}

function collapseButton(label: string, onClick: () => void): HTMLElement {
  const button = el("button", { type: "button", class: "todo-more-btn", onClick }, label);
  return el("div", { class: "todo-more" }, button);
}

function renderGroup(ctx: AppView, now: number, group: TodoGroup, pending: Promise<void>[]): HTMLElement {
  const t = strings();
  const card = el("nt-card", { class: "todo-group", label: `${groupTitle(group.key, t)} · ${group.items.length}` });
  const list = el("div", { class: "todo-list" });

  if (group.key === "next7" && group.days) {
    for (const day of group.days) {
      const head = el("div", { class: "todo-day" });
      pending.push(
        formatDay(day.day).then((label) => {
          head.textContent = label;
        }),
      );
      list.append(head, ...renderRows(ctx, now, day.items, group.key, pending));
    }
  } else if (group.key === "unscheduled" && group.items.length > UNSCHEDULED_PREVIEW) {
    const shown = unscheduledOpen ? group.items : group.items.slice(0, UNSCHEDULED_PREVIEW);
    list.append(...renderRows(ctx, now, shown, group.key, pending));
    const rest = group.items.length - UNSCHEDULED_PREVIEW;
    list.append(
      collapseButton(unscheduledOpen ? t.todo.collapse : t.todo.loadMore(rest), () => {
        unscheduledOpen = !unscheduledOpen;
        ctx.redraw();
      }),
    );
  } else {
    list.append(...renderRows(ctx, now, group.items, group.key, pending));
  }

  card.append(list);
  return card;
}

export function renderPlanView(ctx: AppView, now: number): HTMLElement {
  const t = strings();
  const view = el("section", { class: "todo-view" });
  view.append(
    el(
      "div",
      { class: "view-head" },
      el("div", { class: "view-titles" }, el("h2", { class: "view-title" }, t.todo.title), el("p", { class: "view-sub" }, t.todo.subtitle)),
    ),
  );

  const groups = buildTodoGroups(store.tasks, store.foldersData, { now, hiddenFolderIds: hiddenTodoFolderIds() });
  const pending: Promise<void>[] = [];

  if (groups.length === 0) {
    const empty = el("div", { class: "empty-box" }, el("nt-empty", { icon: "list" }, t.todo.emptyTitle, el("span", { slot: "sub" }, t.todo.emptyText)));
    view.append(empty);
    return view;
  }

  for (const group of groups) view.append(renderGroup(ctx, now, group, pending));

  if (pending.length) void Promise.all(pending).catch(() => undefined);
  return view;
}
