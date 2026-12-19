/** The things the plugin keeps and shows, in the words Tally used where the meaning is the same. */

export type CategoryId = string;

export interface Category {
  id: CategoryId;
  label: string;
  /** A NextTodo folder colour: a preset name (`blue`) or `#rrggbb`. */
  color: string;
  /** A folder glyph name, shown beside the category where there is room. */
  icon?: string;
  archived: boolean;
  /** Hidden from settings and pickers; kept so past records still resolve. */
  deleted?: boolean;
  countsAsFocus: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface CategoryState {
  version: 1;
  categories: Category[];
}

export interface CategoryLookup {
  byId: ReadonlyMap<CategoryId, Category>;
  /** Not archived and not deleted: what pickers offer. */
  active: readonly Category[];
  /** Every category in display order, deleted ones too (history needs them). */
  ordered: readonly Category[];
  focusIds: ReadonlySet<CategoryId>;
}

export interface Session {
  id: string;
  /** The id a Tally backup gave it, so importing the same backup twice merges instead of doubling. */
  originalId?: string;
  /** The NextTodo task (or todo) that was timed, when it was started from one. */
  taskId?: string;
  activity: string;
  category: CategoryId;
  startedAt: number;
  endedAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface Prefill {
  activity: string;
  category: CategoryId;
  /** The NextTodo task it was started from: a todo in the Plan tab or a task's menu item. */
  taskId?: string;
}

export type TimerState =
  | { status: "idle" }
  | { status: "running"; id: string; startedAt: number; prefill?: Prefill }
  | { status: "pending"; id: string; startedAt: number; endedAt: number; prefill?: Prefill };

export interface Prefs {
  lastCategory: CategoryId;
  /** Whether each day's recorded total shows as a mark on NextTodo's calendar. */
  showCalendarMarks?: boolean;
  updatedAt?: number;
}

export interface StoredFolders {
  /** The plugin's hidden folder that holds time records. */
  sessions?: string;
  /** Where todos from a Tally backup are put when imported. */
  imports?: string;
}

/** The groups the Plan tab sorts NextTodo todos into, top to bottom. */
export const TODO_GROUPS = ["overdue", "today", "next7", "later", "unscheduled", "waiting", "doneToday"] as const;
export type TodoGroupKey = (typeof TODO_GROUPS)[number];
