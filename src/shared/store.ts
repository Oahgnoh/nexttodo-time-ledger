/** The plugin's state and every read and write of it.
 *
 * Where the data lives:
 * - Time records are completed tasks in the plugin's own hidden folder, their exact start and category in the
 *   task's description (JSON). They scale past the plugin storage cap, import in batches and sync as tasks do.
 * - Plans are tasks in three plugin folders of their own (edit): weekly and monthly plans start on their Monday or
 *   first of the month; a deadline has its due date.
 * - Only preferences, categories and the timer sit in `nt.storage`.
 */

import type { Folder, FolderColor, FolderIcon, Json, PluginOp, Task } from "@nexttodo/plugin";
import { dateKey, dayStart, parseDateKey, PLAN_FUTURE_PERIODS, startOfMonth, startOfWeekMonday, todayKey } from "./date";
import { strings } from "./i18n";
import type {
  Category,
  CategoryId,
  CategoryLookup,
  CategoryState,
  PlanItem,
  PlanPrefs,
  PlanSection,
  Prefill,
  Prefs,
  Session,
  StoredFolders,
  TimerState,
} from "./types";
import { PLAN_SECTIONS } from "./types";

type DataTask = Task & { status: "ready" | "waiting" | "paused" | "done" | "dropped" };

/** `nt.storage.set` takes JSON that isn't null; what is kept is built by hand and checked on the way in. */
const stored = (value: unknown) => value as unknown as NonNullable<Json>;

const KEYS = {
  categories: "categories",
  prefs: "prefs",
  planPrefs: "plan-prefs",
  folders: "folders",
  planCats: "plan-cats",
  planMap: "plan-map",
  timer: "timer",
} as const;

export const DEFAULT_CATEGORY_ID = "other";

export const SEED_CATEGORIES: Category[] = [
  { id: "work", label: "", color: "blue", archived: false, countsAsFocus: true, order: 0, createdAt: 0, updatedAt: 0 },
  { id: "study", label: "", color: "orange", archived: false, countsAsFocus: true, order: 1, createdAt: 0, updatedAt: 0 },
  { id: "rest", label: "", color: "teal", archived: false, countsAsFocus: false, order: 2, createdAt: 0, updatedAt: 0 },
  { id: "exercise", label: "", color: "amber", archived: false, countsAsFocus: false, order: 3, createdAt: 0, updatedAt: 0 },
  { id: "life", label: "", color: "pink", archived: false, countsAsFocus: false, order: 4, createdAt: 0, updatedAt: 0 },
  { id: "other", label: "", color: "green", archived: false, countsAsFocus: false, order: 5, createdAt: 0, updatedAt: 0 },
];

/** The seed labels follow the interface's language until the user renames them. */
function seedCategories(): Category[] {
  const f = strings().focus;
  return SEED_CATEGORIES.map((category) => ({
    ...category,
    label: f[category.id as keyof typeof f] ?? category.id,
  }));
}

const FOLDER_ALIASES: Record<"sessions" | PlanSection, string[]> = {
  sessions: ["时间记录", "Time log"],
  week: ["周计划", "Weekly plans", "Week plans"],
  month: ["月计划", "Monthly plans", "Month plans"],
  deadline: ["Deadline", "Deadlines", "截止"],
};

function folderName(kind: "sessions" | PlanSection): string {
  const t = strings();
  if (kind === "sessions") return nt.context.language === "en" ? "Time log" : "时间记录";
  if (kind === "deadline") return "Deadline";
  return kind === "week" ? t.plan.week : t.plan.month;
}

const FOLDER_LOOK: Record<"week" | "month" | "deadline", { color: FolderColor; icon: FolderIcon }> = {
  week: { color: "blue", icon: "flag" },
  month: { color: "orange", icon: "target" },
  deadline: { color: "red", icon: "rocket" },
};

export const store = {
  loaded: false,
  categories: [] as Category[],
  sessions: new Map<string, Session>(),
  timer: { status: "idle" } as TimerState,
  prefs: { lastCategory: DEFAULT_CATEGORY_ID } as Prefs,
  planPrefs: defaultPlanPrefs(),
  folders: {} as StoredFolders,
  planCats: {} as Record<string, CategoryId>,
  planMap: {} as Record<string, string>,
  tasks: [] as DataTask[],
  foldersData: [] as Folder[],
};

export function defaultPlanPrefs(): PlanPrefs {
  return { showWeek: true, showMonth: true, showDeadlines: true, sectionOrder: [...PLAN_SECTIONS] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

// ---------------------------------------------------------------- categories

function isCategoryId(value: unknown): value is CategoryId {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f]/.test(value);
}

function normalizeCategory(value: unknown): Category | null {
  if (!isRecord(value)) return null;
  if (!isCategoryId(value.id) || typeof value.label !== "string" || typeof value.color !== "string") return null;
  if (typeof value.archived !== "boolean" || typeof value.countsAsFocus !== "boolean") return null;
  if (!isFiniteNumber(value.order) || !isFiniteNumber(value.createdAt) || !isFiniteNumber(value.updatedAt)) return null;
  const deleted = value.deleted === true;
  const label = value.label.trim().replace(/\s+/g, " ").slice(0, 24);
  if (!label) return null;
  return {
    id: value.id,
    label,
    color: value.color,
    ...(typeof value.icon === "string" && value.icon ? { icon: value.icon } : {}),
    archived: deleted ? true : value.archived,
    ...(deleted ? { deleted: true } : {}),
    countsAsFocus: value.countsAsFocus,
    order: value.order,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

/** Reads stored categories; missing storage gives the six seed categories, damaged rows are dropped. */
export function normalizeCategories(value: unknown): Category[] {
  const rawList = Array.isArray(value) ? value : isRecord(value) && Array.isArray((value as unknown as CategoryState).categories) ? (value as unknown as CategoryState).categories : null;
  if (!rawList) return seedCategories();

  const byId = new Map<string, Category>();
  rawList.forEach((item) => {
    const category = normalizeCategory(item);
    if (category) byId.set(category.id, category);
  });
  seedCategories().forEach((seed) => {
    if (!byId.has(seed.id)) byId.set(seed.id, seed);
  });

  const categories = [...byId.values()].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  categories.forEach((category, index) => {
    category.order = index;
  });

  const visible = categories.filter((category) => !category.deleted);
  if (!visible.some((category) => !category.archived) && visible[0]) {
    visible[0].archived = false;
    visible[0].updatedAt = Date.now();
  }
  return categories;
}

function sortCategories(categories: Category[]): Category[] {
  const sorted = [...categories].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  sorted.forEach((category, index) => {
    category.order = index;
  });
  return sorted;
}

export function getLookup(categories: readonly Category[] = store.categories): CategoryLookup {
  const ordered = [...categories].sort((a, b) => a.order - b.order);
  const byId = new Map(ordered.map((category) => [category.id, category]));
  return {
    byId,
    active: ordered.filter((category) => !category.archived && !category.deleted),
    ordered,
    focusIds: new Set(ordered.filter((category) => category.countsAsFocus && !category.deleted).map((category) => category.id)),
  };
}

function fallbackCategory(id: CategoryId): Category {
  return {
    id,
    label: strings().unclassified,
    color: "gray",
    archived: true,
    countsAsFocus: false,
    order: Number.MAX_SAFE_INTEGER,
    createdAt: 0,
    updatedAt: 0,
  };
}

export function resolveCategory(id: CategoryId): Category {
  return store.categories.find((category) => category.id === id) ?? fallbackCategory(id);
}

/** Categories past records or plans point at, kept so history still resolves after a delete. */
function ensureReferencedCategories(): void {
  const known = new Set(store.categories.map((category) => category.id));
  let added = false;
  const refer = (id: string) => {
    if (!known.has(id)) {
      known.add(id);
      store.categories.push(fallbackCategory(id));
      added = true;
    }
  };
  store.sessions.forEach((session) => refer(session.category));
  Object.values(store.planCats).forEach(refer);
  if (added) store.categories = sortCategories(store.categories);
}

export function defaultCategoryId(): CategoryId {
  const lookup = getLookup();
  if (lookup.active.some((category) => category.id === store.prefs.lastCategory)) return store.prefs.lastCategory;
  return lookup.active[0]?.id ?? DEFAULT_CATEGORY_ID;
}

export async function saveCategories(next: Category[]): Promise<void> {
  const sorted = sortCategories(next.map((category) => ({ ...category })));
  const state: CategoryState = { version: 1, categories: sorted };
  await nt.storage.set(KEYS.categories, stored(state));
  store.categories = sorted;
}

/** The category a new record or plan starts in: the one suggested, else the last used, else the fallback. */
export function preferredCategory(preferred?: CategoryId): CategoryId {
  for (const candidate of [preferred, store.prefs.lastCategory]) {
    if (candidate && store.categories.some((category) => category.id === candidate && !category.deleted && !category.archived)) return candidate;
  }
  return defaultCategoryId();
}

export function findCategoryByLabel(label: string, exceptId?: string): Category | undefined {
  const normalized = label.trim().toLowerCase();
  return store.categories.find((category) => !category.deleted && category.id !== exceptId && category.label.toLowerCase() === normalized);
}

export async function addCategory(input: { label: string; color: string; icon?: string; countsAsFocus: boolean }): Promise<Category> {
  const now = Date.now();
  const id = `c-${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const category: Category = {
    id,
    label: input.label.trim(),
    color: input.color,
    ...(input.icon ? { icon: input.icon } : {}),
    archived: false,
    countsAsFocus: input.countsAsFocus,
    order: store.categories.length,
    createdAt: now,
    updatedAt: now,
  };
  await saveCategories([...store.categories, category]);
  return category;
}

export async function updateCategory(id: CategoryId, patch: { label?: string; color?: string; icon?: string | null; countsAsFocus?: boolean }): Promise<void> {
  const now = Date.now();
  const next = store.categories.map((category) => {
    if (category.id !== id) return category;
    const { icon, ...rest } = patch;
    const merged: Category = { ...category, ...rest, updatedAt: now };
    if (icon === null) delete merged.icon;
    else if (typeof icon === "string" && icon) merged.icon = icon;
    return merged;
  });
  await saveCategories(next);
}

export async function archiveCategory(id: CategoryId): Promise<boolean> {
  const active = store.categories.filter((category) => !category.deleted && !category.archived);
  if (active.length <= 1 && active.some((category) => category.id === id)) return false;
  const now = Date.now();
  await saveCategories(store.categories.map((category) => (category.id === id ? { ...category, archived: true, updatedAt: now } : category)));
  return true;
}

export async function restoreCategory(id: CategoryId): Promise<void> {
  const now = Date.now();
  await saveCategories(store.categories.map((category) => (category.id === id ? { ...category, archived: false, deleted: undefined, updatedAt: now } : category)));
}

export async function deleteCategory(id: CategoryId): Promise<boolean> {
  const active = store.categories.filter((category) => !category.deleted && !category.archived);
  if (active.length <= 1 && active.some((category) => category.id === id)) return false;
  const now = Date.now();
  await saveCategories(store.categories.map((category) => (category.id === id ? { ...category, archived: true, deleted: true, updatedAt: now } : category)));
  return true;
}

export async function moveCategory(id: CategoryId, direction: -1 | 1): Promise<boolean> {
  const active = store.categories.filter((category) => !category.deleted && !category.archived);
  const index = active.findIndex((category) => category.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= active.length) return false;
  const a = active[index];
  const b = active[target];
  const now = Date.now();
  const orderA = a.order;
  const orderB = b.order;
  // Swap positions across the whole order so archived rows between them stay put.
  const next = store.categories.map((category) => {
    if (category.id === a.id) return { ...category, order: orderB, updatedAt: now };
    if (category.id === b.id) return { ...category, order: orderA, updatedAt: now };
    return category;
  });
  await saveCategories(next);
  return true;
}

// ---------------------------------------------------------------- sessions as tasks

interface SessionMeta {
  v: 1;
  /** Start, milliseconds since 1970. */
  s: number;
  /** Category id. */
  c: string;
  /** The id a Tally backup gave it. */
  o?: string;
}

function parseMeta(description: string): SessionMeta | null {
  if (!description) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(description);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.v !== 1 || !isFiniteNumber(parsed.s) || typeof parsed.c !== "string") return null;
  return { v: 1, s: parsed.s, c: parsed.c, ...(typeof parsed.o === "string" && parsed.o ? { o: parsed.o } : {}) };
}

function metaText(meta: SessionMeta): string {
  return JSON.stringify(meta);
}

function sessionFromTask(task: DataTask): Session | null {
  if (task.dropped || task.done_at === null) return null;
  const meta = parseMeta(task.description);
  if (!meta) return null;
  return {
    id: task.id,
    ...(meta.o ? { originalId: meta.o } : {}),
    activity: task.title,
    category: meta.c,
    startedAt: meta.s,
    endedAt: task.done_at,
    createdAt: task.done_at,
    updatedAt: task.updated_at,
  };
}

function ownFolders(access: "edit" | "view" | "hidden"): Folder[] {
  return store.foldersData.filter((folder) => folder.plugin?.id === nt.context.plugin && folder.plugin.access === access);
}

/** All plugin hidden folders that hold time records (the stored one, or one left from another language). */
function sessionFolderIds(): Set<string> {
  const ids = new Set<string>();
  for (const folder of ownFolders("hidden")) {
    if (folder.id === store.folders.sessions || FOLDER_ALIASES.sessions.includes(folder.name)) ids.add(folder.id);
  }
  if (store.folders.sessions) ids.add(store.folders.sessions);
  return ids;
}

function rebuildSessions(): void {
  const folders = sessionFolderIds();
  const sessions = new Map<string, Session>();
  store.tasks.forEach((task) => {
    if (task.folder_id && folders.has(task.folder_id)) {
      const session = sessionFromTask(task);
      if (session) sessions.set(session.id, session);
    }
  });
  store.sessions = sessions;
  ensureReferencedCategories();
}

export function sessionsSorted(): Session[] {
  return [...store.sessions.values()].sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
}

/** The plugin's hidden records folder, making it when missing. Returns the folder id. */
async function ensureSessionsFolder(): Promise<{ id: string; created: boolean }> {
  const existing = store.foldersData.find(
    (folder) =>
      folder.plugin?.id === nt.context.plugin &&
      folder.plugin.access === "hidden" &&
      (folder.id === store.folders.sessions || FOLDER_ALIASES.sessions.includes(folder.name)),
  );
  if (existing) {
    if (store.folders.sessions !== existing.id) {
      store.folders = { ...store.folders, sessions: existing.id };
      await nt.storage.set(KEYS.folders, stored(cleanFolders(store.folders)));
    }
    return { id: existing.id, created: false };
  }
  const id = nt.id();
  return { id, created: true };
}

function cleanFolders(folders: StoredFolders): Json {
  const out: Record<string, string> = {};
  (Object.keys(folders) as (keyof StoredFolders)[]).forEach((key) => {
    const value = folders[key];
    if (typeof value === "string" && value) out[key] = value;
  });
  return out;
}

/** Adds a finished record. `startedAt` and `endedAt` come from the wall clock; the id is the timer's. */
export async function createSession(input: { id?: string; activity: string; category: CategoryId; startedAt: number; endedAt: number; originalId?: string }): Promise<Session> {
  const activity = input.activity.trim();
  if (!activity) throw new Error("invalid: empty activity");
  const startedAt = Math.min(input.startedAt, input.endedAt);
  const endedAt = Math.max(input.startedAt, input.endedAt);
  const id = input.id ?? nt.id();

  // A record with this id already exists (a save that got this far before): keep it, never double it.
  const existing = store.sessions.get(id);
  if (existing) return existing;

  const folder = await ensureSessionsFolder();
  const ops: PluginOp[] = [];
  if (folder.created) {
    ops.push({ op: "folder.create", id: folder.id, name: nt.context.language === "en" ? "Time log" : "时间记录", access: "hidden" });
  }
  ops.push({
    op: "task.create",
    id,
    title: activity,
    folder_id: folder.id,
    description: metaText({ v: 1, s: startedAt, c: input.category, ...(input.originalId ? { o: input.originalId } : {}) }),
    done: true,
    done_at: endedAt,
  });
  await nt.apply(ops);

  if (folder.created) {
    store.folders = { ...store.folders, sessions: folder.id };
    await nt.storage.set(KEYS.folders, stored(cleanFolders(store.folders)));
  }
  await refreshData();
  const created = store.sessions.get(id);
  if (!created) throw new Error("failed: session not found after create");
  return created;
}

/** Adds many records at once (a backup being imported), a batch of them per write. */
export async function importSessionsBulk(inputs: { activity: string; category: CategoryId; startedAt: number; endedAt: number; originalId: string }[]): Promise<void> {
  if (inputs.length === 0) return;
  const folder = await ensureSessionsFolder();
  const batches: PluginOp[][] = [];
  let batch: PluginOp[] = [];
  if (folder.created) batch.push({ op: "folder.create", id: folder.id, name: nt.context.language === "en" ? "Time log" : "时间记录", access: "hidden" });
  for (const input of inputs) {
    const activity = input.activity.trim().slice(0, 200) || strings().untitledActivity;
    const startedAt = Math.min(input.startedAt, input.endedAt);
    const endedAt = Math.max(input.startedAt, input.endedAt);
    batch.push({
      op: "task.create",
      id: nt.id(),
      title: activity,
      folder_id: folder.id,
      description: metaText({ v: 1, s: startedAt, c: input.category, ...(input.originalId ? { o: input.originalId } : {}) }),
      done: true,
      done_at: endedAt,
    });
    if (batch.length >= 100) {
      batches.push(batch);
      batch = [];
    }
  }
  if (batch.length) batches.push(batch);
  for (const ops of batches) await nt.apply(ops);
  if (folder.created) {
    store.folders = { ...store.folders, sessions: folder.id };
    await nt.storage.set(KEYS.folders, stored(cleanFolders(store.folders)));
  }
  await refreshData();
}

/** Rewrites records in full, times included; for merging a backup whose copies are newer. One batch per write. */
export async function rewriteSessionsBulk(inputs: { id: string; activity: string; category: CategoryId; startedAt: number; endedAt: number; originalId?: string }[]): Promise<void> {
  const ops: PluginOp[] = [];
  for (const input of inputs) {
    const activity = input.activity.trim();
    if (!activity) continue;
    const startedAt = Math.min(input.startedAt, input.endedAt);
    const endedAt = Math.max(input.startedAt, input.endedAt);
    ops.push({
      op: "task.update",
      id: input.id,
      title: activity,
      description: metaText({ v: 1, s: startedAt, c: input.category, ...(input.originalId ? { o: input.originalId } : {}) }),
      done: true,
      done_at: endedAt,
    });
  }
  if (ops.length === 0) return;
  for (let index = 0; index < ops.length; index += 100) await nt.apply(ops.slice(index, index + 100));
  await refreshData();
}

/** Changes an existing record's activity and category; its times stay. */
export async function updateSession(input: { id: string; activity: string; category: CategoryId; startedAt: number; originalId?: string }): Promise<void> {
  const activity = input.activity.trim();
  if (!activity) throw new Error("invalid: empty activity");
  await nt.apply([
    {
      op: "task.update",
      id: input.id,
      title: activity,
      description: metaText({ v: 1, s: input.startedAt, c: input.category, ...(input.originalId ? { o: input.originalId } : {}) }),
    },
  ]);
  await refreshData();
}

// ---------------------------------------------------------------- timer

const MAX_ACTIVITY = 120;

export function cleanPrefill(prefill: Prefill | undefined): Prefill | undefined {
  if (!prefill) return undefined;
  const activity = prefill.activity.trim().slice(0, MAX_ACTIVITY);
  if (!activity) return undefined;
  const category = isCategoryId(prefill.category) ? prefill.category : defaultCategoryId();
  return {
    activity,
    category,
    ...(prefill.taskId ? { taskId: prefill.taskId } : {}),
    ...(prefill.planId ? { planId: prefill.planId } : {}),
  };
}

function normalizeTimer(value: unknown): TimerState {
  if (!isRecord(value)) return { status: "idle" };
  if (value.status === "idle") return { status: "idle" };
  if (value.status !== "running" && value.status !== "pending") return { status: "idle" };
  if (typeof value.id !== "string" || !value.id || !isFiniteNumber(value.startedAt)) return { status: "idle" };
  const prefill = cleanPrefill(isRecord(value.prefill) ? (value.prefill as unknown as Prefill) : undefined);
  if (value.status === "running") {
    return { status: "running", id: value.id, startedAt: value.startedAt, ...(prefill ? { prefill } : {}) };
  }
  if (!isFiniteNumber(value.endedAt)) return { status: "idle" };
  return { status: "pending", id: value.id, startedAt: value.startedAt, endedAt: Math.max(value.endedAt, value.startedAt), ...(prefill ? { prefill } : {}) };
}

async function writeTimer(next: TimerState): Promise<void> {
  const value: unknown = next.status === "idle" ? { status: "idle" } : next.status === "running" ? { status: "running", id: next.id, startedAt: next.startedAt, ...(next.prefill ? { prefill: next.prefill } : {}) } : { status: "pending", id: next.id, startedAt: next.startedAt, endedAt: next.endedAt, ...(next.prefill ? { prefill: next.prefill } : {}) };
  await nt.storage.set(KEYS.timer, stored(value));
  store.timer = next;
}

/** Starts a fresh stretch. The id is made once here: the record later uses it, so saving twice can't double it. */
export async function startTimer(prefill?: Prefill): Promise<TimerState> {
  if (store.timer.status !== "idle") throw new Error("conflict: timer not idle");
  const cleaned = cleanPrefill(prefill);
  const id = nt.id();
  const next: TimerState = { status: "running", id, startedAt: Date.now(), ...(cleaned ? { prefill: cleaned } : {}) };
  await writeTimer(next);
  return next;
}

export async function stopTimer(): Promise<TimerState> {
  const timer = store.timer;
  if (timer.status !== "running") return timer;
  const next: TimerState = {
    status: "pending",
    id: timer.id,
    startedAt: timer.startedAt,
    endedAt: Math.max(Date.now(), timer.startedAt),
    ...(timer.prefill ? { prefill: timer.prefill } : {}),
  };
  await writeTimer(next);
  return next;
}

export async function discardPending(): Promise<void> {
  if (store.timer.status !== "pending") return;
  await writeTimer({ status: "idle" });
}

/** Saves the pending stretch: the record first, then the timer cleared, then the last category remembered. */
export async function savePending(activity: string, category: CategoryId): Promise<Session> {
  const timer = store.timer;
  if (timer.status !== "pending") throw new Error("conflict: no pending record");
  const trimmed = activity.trim();
  if (!trimmed) throw new Error("invalid: empty activity");
  const session = await createSession({
    id: timer.id,
    activity: trimmed,
    category,
    startedAt: timer.startedAt,
    endedAt: timer.endedAt,
  });
  if (store.timer.status === "pending" && store.timer.id === timer.id) {
    await writeTimer({ status: "idle" });
  }
  await savePrefs({ lastCategory: category, updatedAt: Date.now() });
  return session;
}

export async function savePrefs(prefs: Prefs): Promise<void> {
  const value: Record<string, unknown> = { lastCategory: prefs.lastCategory };
  if (prefs.showCalendarMarks) value.showCalendarMarks = true;
  if (prefs.updatedAt) value.updatedAt = prefs.updatedAt;
  await nt.storage.set(KEYS.prefs, stored(value));
  store.prefs = prefs;
}

export async function setShowCalendarMarks(on: boolean): Promise<void> {
  await savePrefs({ ...store.prefs, showCalendarMarks: on, updatedAt: Date.now() });
}

// ---------------------------------------------------------------- plans as tasks

/** Finds (or creates) the three plan folders. Folders live at the root, readable and editable by the user. */
export async function ensurePlanFolders(): Promise<Record<PlanSection, string>> {
  const own = ownFolders("edit");
  const result: Record<PlanSection, string> = { week: "", month: "", deadline: "" };
  const ops: PluginOp[] = [];
  let foldersChanged = false;

  for (const section of PLAN_SECTIONS) {
    const storedId = store.folders[section];
    const found =
      own.find((folder) => folder.id === storedId) ??
      own.find((folder) => FOLDER_ALIASES[section].includes(folder.name));
    if (found) {
      result[section] = found.id;
      if (store.folders[section] !== found.id) foldersChanged = true;
    } else {
      const id = nt.id();
      ops.push({ op: "folder.create", id, name: folderName(section), access: "edit", color: FOLDER_LOOK[section as "week" | "month" | "deadline"].color, icon: FOLDER_LOOK[section as "week" | "month" | "deadline"].icon });
      result[section] = id;
      foldersChanged = true;
    }
  }

  if (ops.length) await nt.apply(ops);
  if (foldersChanged) {
    store.folders = { ...store.folders, ...result };
    await nt.storage.set(KEYS.folders, stored(cleanFolders(store.folders)));
  }
  if (ops.length) await refreshData();
  return result;
}

/** The three plan folders as they currently stand, with no writes. */
export function currentPlanFolders(): Partial<Record<PlanSection, string>> {
  const own = ownFolders("edit");
  const result: Partial<Record<PlanSection, string>> = {};
  for (const section of PLAN_SECTIONS) {
    const storedId = store.folders[section];
    const found = own.find((folder) => folder.id === storedId) ?? own.find((folder) => FOLDER_ALIASES[section].includes(folder.name));
    if (found) result[section] = found.id;
  }
  return result;
}

export function plansFromData(): PlanItem[] {
  const folderToSection = new Map<string, PlanSection>();
  const folders = currentPlanFolders();
  for (const section of PLAN_SECTIONS) {
    const id = folders[section];
    if (id) folderToSection.set(id, section);
  }
  const plans: PlanItem[] = [];
  store.tasks.forEach((task) => {
    if (!task.folder_id) return;
    const section = folderToSection.get(task.folder_id);
    if (!section || task.dropped) return;
    const created = task.created_at;
    let periodStart: number | null = null;
    let dueAt: number | null = null;
    if (section === "deadline") {
      const parsed = task.due ? parseDateKey(task.due.date) : Number.NaN;
      dueAt = Number.isFinite(parsed) ? parsed : dayStart(created);
    } else if (section === "week") {
      const parsed = task.start ? parseDateKey(task.start) : Number.NaN;
      periodStart = startOfWeekMonday(Number.isFinite(parsed) ? parsed : dayStart(created));
    } else {
      const parsed = task.start ? parseDateKey(task.start) : Number.NaN;
      periodStart = startOfMonth(Number.isFinite(parsed) ? parsed : dayStart(created));
    }
    plans.push({
      id: task.id,
      section,
      title: task.title,
      category: store.planCats[task.id] ?? defaultCategoryId(),
      periodStart,
      dueAt,
      completedAt: task.done_at,
      createdAt: task.created_at,
      updatedAt: task.updated_at,
    });
  });
  return plans;
}

export function plansForPeriod(items: readonly PlanItem[], section: PlanSection, periodStart: number): PlanItem[] {
  return items.filter((item) => item.section === section && item.periodStart === periodStart);
}

/** Finished plans sink to the bottom; deadlines sort by the day due, then creation. */
export function sortPlans(items: readonly PlanItem[], section: PlanSection): PlanItem[] {
  return [...items].sort((a, b) => {
    const aDone = a.completedAt !== null;
    const bDone = b.completedAt !== null;
    if (aDone !== bDone) return aDone ? 1 : -1;
    if (section === "deadline") {
      const aDue = a.dueAt ?? Number.MAX_SAFE_INTEGER;
      const bDue = b.dueAt ?? Number.MAX_SAFE_INTEGER;
      if (aDue !== bDue) return aDue - bDue;
    }
    return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  });
}

export function planProgress(items: readonly PlanItem[]): { total: number; completed: number; percent: number } {
  const total = items.length;
  const completed = items.filter((item) => item.completedAt !== null).length;
  return { total, completed, percent: total > 0 ? Math.round((completed / total) * 100) : 0 };
}

export function planTaskForOriginal(originalId: string): string | undefined {
  return store.planMap[originalId];
}

/** The id a plan is exported under: the one it had in the Tally backup it came from, or its own. */
export function exportPlanId(taskId: string): string {
  for (const [original, mapped] of Object.entries(store.planMap)) {
    if (mapped === taskId) return original;
  }
  return taskId;
}

/** Leaves a plan map entry pointing at nothing (the plan was deleted). */
export async function forgetPlanMapping(originalId: string): Promise<void> {
  if (!(originalId in store.planMap)) return;
  const next = { ...store.planMap };
  delete next[originalId];
  await nt.storage.set(KEYS.planMap, stored(next));
  store.planMap = next;
}

export interface PlanImport {
  originalId: string;
  section: PlanSection;
  title: string;
  category: CategoryId;
  periodStart: number | null;
  dueAt: number | null;
  completedAt: number | null;
}

/** Creates plans from a backup, keeping their original ids in the map; one read at the end. */
export async function importPlansBulk(inputs: readonly PlanImport[]): Promise<void> {
  const valid = inputs.filter((input) => input.title.trim().length > 0);
  if (valid.length === 0) return;
  const folders = await ensurePlanFolders();
  const planCats = { ...store.planCats };
  const planMap = { ...store.planMap };
  const ops: PluginOp[] = [];
  for (const input of valid) {
    const id = nt.id();
    ops.push({
      op: "task.create",
      id,
      title: input.title.trim(),
      folder_id: folders[input.section],
      ...(input.section === "deadline" ? { due: { date: dateKey(input.dueAt ?? dayStart(Date.now())) } } : { start: dateKey(input.periodStart ?? dayStart(Date.now())) }),
      ...(input.completedAt !== null ? { done: true, done_at: input.completedAt } : {}),
    });
    planCats[id] = input.category;
    planMap[input.originalId] = id;
  }
  for (let index = 0; index < ops.length; index += 100) await nt.apply(ops.slice(index, index + 100));
  await nt.storage.set(KEYS.planCats, stored(planCats));
  store.planCats = planCats;
  await nt.storage.set(KEYS.planMap, stored(planMap));
  store.planMap = planMap;
  await refreshData();
}

/** Rewrites imported plans' fields and completion in one go. */
export async function rewriteImportedPlansBulk(
  inputs: readonly { id: string; section: PlanSection; title: string; category: CategoryId; periodStart: number | null; dueAt: number | null; completedAt: number | null }[],
): Promise<void> {
  const ops: PluginOp[] = [];
  const planCats = { ...store.planCats };
  for (const input of inputs) {
    const title = input.title.trim();
    if (!title) continue;
    ops.push({
      op: "task.update",
      id: input.id,
      title,
      ...(input.section === "deadline" ? { due: { date: dateKey(input.dueAt ?? dayStart(Date.now())) } } : { start: dateKey(input.periodStart ?? dayStart(Date.now())) }),
      done: input.completedAt !== null,
      ...(input.completedAt !== null ? { done_at: input.completedAt } : {}),
    });
    planCats[input.id] = input.category;
  }
  if (ops.length === 0) return;
  for (let index = 0; index < ops.length; index += 100) await nt.apply(ops.slice(index, index + 100));
  await nt.storage.set(KEYS.planCats, stored(planCats));
  store.planCats = planCats;
  await refreshData();
}

async function savePlanCategory(taskId: string, category: CategoryId): Promise<void> {
  const next = { ...store.planCats };
  if (category) next[taskId] = category;
  else delete next[taskId];
  await nt.storage.set(KEYS.planCats, stored(next));
  store.planCats = next;
}

export async function createPlan(input: { section: PlanSection; title: string; category: CategoryId; periodStart: number | null; dueAt: number | null }): Promise<string> {
  const title = input.title.trim();
  if (!title) throw new Error("invalid: empty title");
  const folders = await ensurePlanFolders();
  const id = nt.id();
  const op: Extract<PluginOp, { op: "task.create" }> = {
    op: "task.create",
    id,
    title,
    folder_id: folders[input.section],
    ...(input.section === "deadline" ? { due: { date: dateKey(input.dueAt ?? dayStart(Date.now())) } } : { start: dateKey(input.periodStart ?? dayStart(Date.now())) }),
  };
  await nt.apply([op]);
  await savePlanCategory(id, input.category);
  await refreshData();
  return id;
}

export async function updatePlan(input: { id: string; section: PlanSection; title: string; category: CategoryId; periodStart: number | null; dueAt: number | null }): Promise<void> {
  const title = input.title.trim();
  if (!title) throw new Error("invalid: empty title");
  await nt.apply([
    {
      op: "task.update",
      id: input.id,
      title,
      ...(input.section === "deadline" ? { due: { date: dateKey(input.dueAt ?? dayStart(Date.now())) } } : { start: dateKey(input.periodStart ?? dayStart(Date.now())) }),
    },
  ]);
  await savePlanCategory(input.id, input.category);
  await refreshData();
}

export async function togglePlanDone(id: string, done: boolean): Promise<void> {
  await nt.apply([{ op: "task.update", id, done }]);
  await refreshData();
}

export async function deletePlan(id: string): Promise<void> {
  await nt.apply([{ op: "task.delete", id }]);
  if (id in store.planCats) await savePlanCategory(id, "");
  for (const [original, mapped] of Object.entries(store.planMap)) {
    if (mapped === id) await forgetPlanMapping(original);
  }
  await refreshData();
}

// ---------------------------------------------------------------- plan preferences

function normalizeSectionOrder(value: unknown): PlanSection[] {
  const order: PlanSection[] = [];
  if (Array.isArray(value)) {
    value.forEach((item) => {
      if ((PLAN_SECTIONS as readonly string[]).includes(item as string) && !order.includes(item as PlanSection)) order.push(item as PlanSection);
    });
  }
  PLAN_SECTIONS.forEach((section) => {
    if (!order.includes(section)) order.push(section);
  });
  return order;
}

export function normalizePlanPrefs(value: unknown): PlanPrefs {
  if (!isRecord(value) || typeof value.showWeek !== "boolean" || typeof value.showMonth !== "boolean" || typeof value.showDeadlines !== "boolean") {
    return defaultPlanPrefs();
  }
  return {
    showWeek: value.showWeek,
    showMonth: value.showMonth,
    showDeadlines: value.showDeadlines,
    sectionOrder: normalizeSectionOrder(value.sectionOrder),
    ...(isFiniteNumber(value.updatedAt) ? { updatedAt: value.updatedAt } : {}),
  };
}

export async function savePlanPrefs(next: PlanPrefs): Promise<void> {
  const normalized: PlanPrefs = { ...next, updatedAt: Date.now() };
  await nt.storage.set(
    KEYS.planPrefs,
    stored({
      showWeek: normalized.showWeek,
      showMonth: normalized.showMonth,
      showDeadlines: normalized.showDeadlines,
      sectionOrder: normalized.sectionOrder,
      ...(normalized.updatedAt ? { updatedAt: normalized.updatedAt } : {}),
    }),
  );
  store.planPrefs = normalized;
}

// ---------------------------------------------------------------- loading

/** Reads nt.data() again and rebuilds what is drawn from tasks. */
export async function refreshData(): Promise<void> {
  const data = await nt.data();
  store.tasks = data.tasks as DataTask[];
  store.foldersData = data.folders;
  rebuildSessions();
}

function cleanPlanCats(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const out: Record<string, string> = {};
  Object.entries(value).forEach(([key, val]) => {
    if (typeof val === "string" && val) out[key] = val;
  });
  return out;
}

let syncing: Promise<void> | null = null;
let syncAgain = false;

/** Reads every stored key and the data it can see. Callers may hammer it; reads are cheap and coalesce. */
export function synchronize(): Promise<void> {
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = (async () => {
    do {
      syncAgain = false;
      await readAll();
    } while (syncAgain);
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

async function readAll(): Promise<void> {
  const [categories, prefs, planPrefs, folders, planCats, planMap, timer] = await Promise.all([
    nt.storage.get(KEYS.categories),
    nt.storage.get(KEYS.prefs),
    nt.storage.get(KEYS.planPrefs),
    nt.storage.get(KEYS.folders),
    nt.storage.get(KEYS.planCats),
    nt.storage.get(KEYS.planMap),
    nt.storage.get(KEYS.timer),
  ]);
  store.categories = normalizeCategories(categories);
  store.prefs =
    isRecord(prefs) && typeof prefs.lastCategory === "string"
      ? { lastCategory: prefs.lastCategory, ...(prefs.showCalendarMarks === true ? { showCalendarMarks: true } : {}), ...(isFiniteNumber(prefs.updatedAt) ? { updatedAt: prefs.updatedAt } : {}) }
      : { lastCategory: DEFAULT_CATEGORY_ID };
  store.planPrefs = normalizePlanPrefs(planPrefs);
  store.folders = isRecord(folders) ? cleanFoldersFromStorage(folders) : {};
  store.planCats = cleanPlanCats(planCats);
  store.planMap = cleanStringMap(planMap);
  store.timer = normalizeTimer(timer);

  const data = await nt.data();
  store.tasks = data.tasks as DataTask[];
  store.foldersData = data.folders;
  rebuildSessions();

  // A save that wrote the record but was cut off before clearing the timer: the record is safe.
  if (store.timer.status === "pending") {
    if (store.sessions.has(store.timer.id)) {
      await writeTimer({ status: "idle" });
    } else {
      // Never let a stale "saving…" flag linger; nothing else to fix.
    }
  }
  store.loaded = true;
}

function cleanFoldersFromStorage(value: Record<string, unknown>): StoredFolders {
  const out: StoredFolders = {};
  (["sessions", "week", "month", "deadline"] as const).forEach((key) => {
    const v = value[key];
    if (typeof v === "string" && v) out[key] = v;
  });
  return out;
}

function cleanStringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const out: Record<string, string> = {};
  Object.entries(value).forEach(([key, val]) => {
    if (typeof val === "string" && val) out[key] = val;
  });
  return out;
}

// ---------------------------------------------------------------- helpers for callers

/** Whether a plan belongs to the current week / month / today state. */
export function currentPeriodStart(kind: "week" | "month", now = Date.now()): number {
  const today = dayStart(now);
  return kind === "week" ? startOfWeekMonday(today) : startOfMonth(today);
}

export function planFutureLimit(kind: "week" | "month"): number {
  return PLAN_FUTURE_PERIODS[kind];
}

export { todayKey };
