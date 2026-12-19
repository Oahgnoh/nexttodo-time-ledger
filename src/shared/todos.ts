/** The Plan tab's view of NextTodo's own todos: which group each one falls in and in what order.
 *
 * Nothing here writes or stores anything: every draw reads `store.tasks`, so whatever is changed in NextTodo
 * shows up here on the next `data` event.
 */

import type { Folder, Task } from "@nexttodo/plugin";
import { addDays, dateKey, dayStart, parseDateKey } from "./date";
import type { TodoGroupKey } from "./types";

export type { TodoGroupKey } from "./types";

export type TodoTask = Task & { status: "ready" | "waiting" | "paused" | "done" | "dropped" };

export interface TodoRow {
  task: TodoTask;
  folder: Folder | undefined;
}

export interface TodoDayGroup {
  /** `YYYY-MM-DD`. */
  day: string;
  items: TodoRow[];
}

export interface TodoGroup {
  key: TodoGroupKey;
  items: TodoRow[];
  /** Only for `next7`: its rows split by the day they are due. */
  days?: TodoDayGroup[];
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validDate(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  return Number.isFinite(parseDateKey(value)) ? value : null;
}

/** The time of day a due carries, `HH:MM`, or "" when it has none. Tasks without a time sort after those with one. */
function dueTime(task: TodoTask): string {
  return typeof task.due?.time === "string" && task.due.time ? task.due.time : "99:99";
}

/** Deadline-style order: the day first, then the time on it, then the host's own manual order. */
function compareByDue(a: TodoTask, b: TodoTask): number {
  const dayA = validDate(a.due?.date) ?? "9999-99-99";
  const dayB = validDate(b.due?.date) ?? "9999-99-99";
  return compareText(dayA, dayB) || compareText(dueTime(a), dueTime(b)) || compareText(a.sort_key, b.sort_key) || a.created_at - b.created_at || compareText(a.id, b.id);
}

/** The host's manual order (`sort_key`), then creation. */
function compareByManual(a: TodoTask, b: TodoTask): number {
  return compareText(a.sort_key, b.sort_key) || a.created_at - b.created_at || compareText(a.id, b.id);
}

/**
 * Splits the visible tasks into the Plan tab's groups. `hiddenFolderIds` are folders whose tasks are not todos
 * (the plugin's own time records).
 */
export function buildTodoGroups(tasks: readonly TodoTask[], folders: readonly Folder[], options: { now: number; hiddenFolderIds: ReadonlySet<string> }): TodoGroup[] {
  const today = dayStart(options.now);
  const todayKey = dateKey(today);
  const next7End = dateKey(addDays(today, 7));
  const folderById = new Map(folders.map((folder) => [folder.id, folder]));
  const buckets: Record<TodoGroupKey, TodoTask[]> = { overdue: [], today: [], next7: [], later: [], unscheduled: [], waiting: [], doneToday: [] };

  for (const task of tasks) {
    const folder = task.folder_id ? folderById.get(task.folder_id) : undefined;
    if (task.folder_id && options.hiddenFolderIds.has(task.folder_id)) continue;
    if (folder?.plugin?.access === "hidden") continue;
    if (task.dropped || task.status === "dropped" || task.status === "paused") continue;

    if (task.status === "done") {
      if (task.done_at !== null && task.done_at >= today) buckets.doneToday.push(task);
      continue;
    }

    const dueKey = validDate(task.due?.date);
    if (dueKey) {
      if (dueKey < todayKey) buckets.overdue.push(task);
      else if (dueKey === todayKey) buckets.today.push(task);
      else if (dueKey <= next7End) buckets.next7.push(task);
      else buckets.later.push(task);
      continue;
    }

    const startKey = validDate(task.start);
    if (startKey && startKey > todayKey) buckets.waiting.push(task);
    else buckets.unscheduled.push(task);
  }

  const asRows = (list: TodoTask[]): TodoRow[] => list.map((task) => ({ task, folder: task.folder_id ? folderById.get(task.folder_id) : undefined }));
  const groups: TodoGroup[] = [];

  if (buckets.overdue.length) groups.push({ key: "overdue", items: asRows(buckets.overdue.sort(compareByDue)) });
  if (buckets.today.length) groups.push({ key: "today", items: asRows(buckets.today.sort(compareByDue)) });

  if (buckets.next7.length) {
    const byDay = new Map<string, TodoTask[]>();
    for (const task of buckets.next7.sort(compareByDue)) {
      const day = validDate(task.due?.date)!;
      const list = byDay.get(day) ?? [];
      list.push(task);
      byDay.set(day, list);
    }
    const days: TodoDayGroup[] = [...byDay.entries()].sort((a, b) => compareText(a[0], b[0])).map(([day, list]) => ({ day, items: asRows(list) }));
    groups.push({ key: "next7", items: days.flatMap((group) => group.items), days });
  }

  if (buckets.later.length) groups.push({ key: "later", items: asRows(buckets.later.sort(compareByDue)) });
  if (buckets.unscheduled.length) groups.push({ key: "unscheduled", items: asRows(buckets.unscheduled.sort(compareByManual)) });

  if (buckets.waiting.length) {
    const sorted = [...buckets.waiting].sort((a, b) => compareText(validDate(a.start) ?? "9999-99-99", validDate(b.start) ?? "9999-99-99") || compareByManual(a, b));
    groups.push({ key: "waiting", items: asRows(sorted) });
  }

  if (buckets.doneToday.length) {
    const sorted = [...buckets.doneToday].sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0) || compareByManual(a, b));
    groups.push({ key: "doneToday", items: asRows(sorted) });
  }

  return groups;
}
