/** The things the plugin keeps and shows, in the words Tally used where the meaning is the same. */

export type Lang = "zh" | "en";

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
  /** The NextTodo task whose menu item started it. */
  taskId?: string;
  /** The plan item it was started from. */
  planId?: string;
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

export const PLAN_SECTIONS = ["week", "month", "deadline"] as const;
export type PlanSection = (typeof PLAN_SECTIONS)[number];

export interface PlanPrefs {
  showWeek: boolean;
  showMonth: boolean;
  showDeadlines: boolean;
  sectionOrder: PlanSection[];
  updatedAt?: number;
}

export interface PlanItem {
  id: string;
  section: PlanSection;
  title: string;
  category: CategoryId;
  /** Local day start of the Monday or the first of the month; null for a deadline. */
  periodStart: number | null;
  /** Local day start of the deadline day; null for a weekly or monthly plan. */
  dueAt: number | null;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface StoredFolders {
  sessions?: string;
  week?: string;
  month?: string;
  deadline?: string;
}

/** What a dialog hands back through `nt.ui.close`. */
export interface RecordResult {
  saved?: boolean;
  discarded?: boolean;
  id?: string;
}

export interface PlanResult {
  saved?: boolean;
  removed?: boolean;
  id?: string;
}

export interface CategoryResult {
  saved?: boolean;
}

export interface RangeValue {
  start: number;
  end: number;
}

export type NoticeTone = "info" | "error" | "success";
