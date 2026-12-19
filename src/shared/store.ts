/** The plugin's state and every read and write of it.
 *
 * Where the data lives:
 * - Time records are completed tasks in the plugin's own hidden folder, their exact start and category in the
 *   task's description (JSON). They scale past the plugin storage cap, import in batches and sync as tasks do.
 * - The Plan tab's todos are the user's own NextTodo tasks: read from `nt.data()` and written with `nt.apply`
 *   (ticked done, new ones made) — nothing of them is stored in the plugin.
 * - Only preferences, categories, per-task category memory, the import map and the timer sit in `nt.storage`.
 */

import type { Folder, Json, PluginOp, Task } from "@nexttodo/plugin";
import { dateKey, dayStart, parseDateKey, todayKey } from "./date";
import { strings } from "./i18n";
import type {
  Category,
  CategoryId,
  CategoryLookup,
  CategoryState,
  Prefill,
  Prefs,
  Session,
  StoredFolders,
  TimerState,
} from "./types";

type DataTask = Task & { status: "ready" | "waiting" | "paused" | "done" | "dropped" };

/** `nt.storage.set` takes JSON that isn't null; what is kept is built by hand and checked on the way in. */
const stored = (value: unknown) => value as unknown as NonNullable<Json>;

const KEYS = {
  categories: "categories",
  prefs: "prefs",
  folders: "folders",
  taskCats: "task-cats",
  importsFolder: "imports-folder",
  planMap: "plan-map",
  timer: "timer",
  /** Left by versions up to 1.0.x: read once for migration, then removed. */
  legacyPlanCats: "plan-cats",
  legacyPlanPrefs: "plan-prefs",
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

const SESSION_FOLDER_NAMES = ["时间记录", "Time log"];
const IMPORT_FOLDER_NAMES = ["时间账本导入", "Time ledger import"];

export const store = {
  loaded: false,
  categories: [] as Category[],
  sessions: new Map<string, Session>(),
  timer: { status: "idle" } as TimerState,
  prefs: { lastCategory: DEFAULT_CATEGORY_ID } as Prefs,
  folders: {} as StoredFolders,
  /** The category each todo was last timed in, by task id. */
  taskCats: {} as Record<string, CategoryId>,
  /** A Tally backup's plan id → the NextTodo todo it became, so importing the same backup merges. */
  planMap: {} as Record<string, string>,
  tasks: [] as DataTask[],
  foldersData: [] as Folder[],
};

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

/** Categories past records or todos point at, kept so history still resolves after a delete. */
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
  Object.values(store.taskCats).forEach(refer);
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

/** The category a new record or todo timing starts in: the one suggested, else the last used, else the fallback. */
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
  /** The NextTodo todo this stretch was timed from. */
  t?: string;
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
  return {
    v: 1,
    s: parsed.s,
    c: parsed.c,
    ...(typeof parsed.t === "string" && parsed.t ? { t: parsed.t } : {}),
    ...(typeof parsed.o === "string" && parsed.o ? { o: parsed.o } : {}),
  };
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
    ...(meta.t ? { taskId: meta.t } : {}),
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
    if (folder.id === store.folders.sessions || SESSION_FOLDER_NAMES.includes(folder.name)) ids.add(folder.id);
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
      (folder.id === store.folders.sessions || SESSION_FOLDER_NAMES.includes(folder.name)),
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
export async function createSession(input: { id?: string; activity: string; category: CategoryId; startedAt: number; endedAt: number; originalId?: string; taskId?: string }): Promise<Session> {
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
    description: metaText({ v: 1, s: startedAt, c: input.category, ...(input.taskId ? { t: input.taskId } : {}), ...(input.originalId ? { o: input.originalId } : {}) }),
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
export async function rewriteSessionsBulk(inputs: { id: string; activity: string; category: CategoryId; startedAt: number; endedAt: number; originalId?: string; taskId?: string }[]): Promise<void> {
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
      description: metaText({ v: 1, s: startedAt, c: input.category, ...(input.taskId ? { t: input.taskId } : {}), ...(input.originalId ? { o: input.originalId } : {}) }),
      done: true,
      done_at: endedAt,
    });
  }
  if (ops.length === 0) return;
  for (let index = 0; index < ops.length; index += 100) await nt.apply(ops.slice(index, index + 100));
  await refreshData();
}

/** Changes an existing record's activity and category; its times stay. */
export async function updateSession(input: { id: string; activity: string; category: CategoryId; startedAt: number; originalId?: string; taskId?: string }): Promise<void> {
  const activity = input.activity.trim();
  if (!activity) throw new Error("invalid: empty activity");
  await nt.apply([
    {
      op: "task.update",
      id: input.id,
      title: activity,
      description: metaText({ v: 1, s: input.startedAt, c: input.category, ...(input.taskId ? { t: input.taskId } : {}), ...(input.originalId ? { o: input.originalId } : {}) }),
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
  const taskId = timer.prefill?.taskId;
  const session = await createSession({
    id: timer.id,
    activity: trimmed,
    category,
    startedAt: timer.startedAt,
    endedAt: timer.endedAt,
    ...(taskId ? { taskId } : {}),
  });
  if (store.timer.status === "pending" && store.timer.id === timer.id) {
    await writeTimer({ status: "idle" });
  }
  await savePrefs({ lastCategory: category, updatedAt: Date.now() });
  if (taskId) await rememberTaskCategory(taskId, category).catch(() => undefined);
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

// ---------------------------------------------------------------- todos

type DataFolder = Folder;

/** The ids of the plugin's hidden folders holding time records: their tasks are never shown as todos. */
export function hiddenTodoFolderIds(): Set<string> {
  return sessionFolderIds();
}

/** The category a todo was last timed in, when it still names a category in use. */
export function taskCategoryFor(taskId: string): CategoryId | undefined {
  const remembered = store.taskCats[taskId];
  if (!remembered) return undefined;
  return store.categories.some((category) => category.id === remembered && !category.deleted) ? remembered : undefined;
}

async function saveTaskCategories(next: Record<string, CategoryId>): Promise<void> {
  await nt.storage.set(KEYS.taskCats, stored(next));
  store.taskCats = next;
}

/** Remembers the category a todo was just timed in, so timing it again starts there. */
export async function rememberTaskCategory(taskId: string, category: CategoryId): Promise<void> {
  if (!taskId || store.taskCats[taskId] === category) return;
  await saveTaskCategories({ ...store.taskCats, [taskId]: category });
}

/** Creates a todo in the user's own NextTodo; no folder puts it at the root. Needs `write`. */
export async function createTodo(input: { title: string; folderId?: string | null; dueDate?: string | null }): Promise<string> {
  const title = input.title.trim().slice(0, 200);
  if (!title) throw new Error("invalid: empty title");
  const dueDate = input.dueDate && Number.isFinite(parseDateKey(input.dueDate)) ? input.dueDate : null;
  const id = nt.id();
  const op: Extract<PluginOp, { op: "task.create" }> = {
    op: "task.create",
    id,
    title,
    ...(input.folderId ? { folder_id: input.folderId } : {}),
    ...(dueDate ? { due: { date: dueDate } } : {}),
  };
  await nt.apply([op]);
  await refreshData();
  return id;
}

/** Ticks a todo done, or puts it back. A repeating todo counts its next due date from today. */
export async function setTodoDone(taskId: string, done: boolean): Promise<void> {
  const task = store.tasks.find((item) => item.id === taskId);
  const repeats = !!task?.due && task.due.repeat !== undefined && task.due.repeat !== null;
  const op: Extract<PluginOp, { op: "task.update" }> = {
    op: "task.update",
    id: taskId,
    done,
    ...(done && repeats ? { today: todayKey() } : {}),
  };
  await nt.apply([op]);
  await refreshData();
}

export interface TodoFolderOption {
  /** Empty string means the root, no folder. */
  id: string;
  label: string;
}

/** Folders a new todo may go into: every folder the user can see except the plugin's hidden ones, as paths. */
export function todoFolderOptions(): TodoFolderOption[] {
  const folders = store.foldersData.filter((folder) => folder.plugin?.access !== "hidden");
  const byParent = new Map<string | null, DataFolder[]>();
  for (const folder of folders) {
    const key = folder.parent_id ?? null;
    const list = byParent.get(key) ?? [];
    list.push(folder);
    byParent.set(key, list);
  }
  for (const list of byParent.values()) list.sort((a, b) => (a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : a.created_at - b.created_at));
  const out: TodoFolderOption[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, prefix: string) => {
    for (const folder of byParent.get(parent) ?? []) {
      if (seen.has(folder.id)) continue;
      seen.add(folder.id);
      const label = prefix ? `${prefix} / ${folder.name}` : folder.name;
      out.push({ id: folder.id, label });
      walk(folder.id, label);
    }
  };
  walk(null, "");
  return out;
}

// ---------------------------------------------------------------- plans coming in with a backup

/** The sections a Tally plan had; kept only to turn imported plans into todos. */
export type ImportedPlanSection = "week" | "month" | "deadline";

export interface PlanTodoImport {
  originalId: string;
  section: ImportedPlanSection;
  title: string;
  category: CategoryId;
  periodStart: number | null;
  dueAt: number | null;
  completedAt: number | null;
}

/** The todo a Tally backup's plan became, while it still exists. */
export function planTodoIdForOriginal(originalId: string): string | undefined {
  const id = store.planMap[originalId];
  return id && store.tasks.some((task) => task.id === id) ? id : undefined;
}

function importedPlanFolder(): DataFolder | undefined {
  const own = ownFolders("edit");
  const storedId = store.folders.imports;
  return own.find((folder) => folder.id === storedId) ?? own.find((folder) => IMPORT_FOLDER_NAMES.includes(folder.name));
}

/** Finds (or makes) the plain folder imported plans become todos in. */
async function ensureImportedFolder(): Promise<string> {
  const existing = importedPlanFolder();
  if (existing) {
    if (store.folders.imports !== existing.id) {
      store.folders = { ...store.folders, imports: existing.id };
      await nt.storage.set(KEYS.folders, stored(cleanFolders(store.folders)));
    }
    return existing.id;
  }
  const id = nt.id();
  await nt.apply([{ op: "folder.create", id, name: nt.context.language === "en" ? "Time ledger import" : "时间账本导入", access: "edit", color: "gray", icon: "file" }]);
  store.folders = { ...store.folders, imports: id };
  await nt.storage.set(KEYS.folders, stored(cleanFolders(store.folders)));
  await refreshData();
  return id;
}

function planDates(section: ImportedPlanSection, periodStart: number | null, dueAt: number | null): { due?: { date: string }; start?: string } {
  if (section === "deadline") return { due: { date: dateKey(dueAt ?? dayStart(Date.now())) } };
  return { start: dateKey(periodStart ?? dayStart(Date.now())) };
}

/** Creates todos from a backup's plans in the import folder, keeping the original ids in the plan map. */
export async function importPlansBulk(inputs: readonly PlanTodoImport[]): Promise<void> {
  const valid = inputs.filter((input) => input.title.trim().length > 0);
  if (valid.length === 0) return;
  const folderId = await ensureImportedFolder();
  const taskCats = { ...store.taskCats };
  const planMap = { ...store.planMap };
  const ops: PluginOp[] = [];
  for (const input of valid) {
    const id = nt.id();
    ops.push({
      op: "task.create",
      id,
      title: input.title.trim().slice(0, 200),
      folder_id: folderId,
      ...planDates(input.section, input.periodStart, input.dueAt),
      ...(input.completedAt !== null ? { done: true, done_at: input.completedAt } : {}),
    });
    taskCats[id] = input.category;
    planMap[input.originalId] = id;
  }
  for (let index = 0; index < ops.length; index += 100) await nt.apply(ops.slice(index, index + 100));
  await nt.storage.set(KEYS.taskCats, stored(taskCats));
  store.taskCats = taskCats;
  await nt.storage.set(KEYS.planMap, stored(planMap));
  store.planMap = planMap;
  await refreshData();
}

/** Rewrites imported todos whose backup copy is newer. */
export async function rewriteImportedPlansBulk(
  inputs: readonly { id: string; section: ImportedPlanSection; title: string; category: CategoryId; periodStart: number | null; dueAt: number | null; completedAt: number | null }[],
): Promise<void> {
  const ops: PluginOp[] = [];
  const taskCats = { ...store.taskCats };
  for (const input of inputs) {
    const title = input.title.trim().slice(0, 200);
    if (!title) continue;
    ops.push({
      op: "task.update",
      id: input.id,
      title,
      ...planDates(input.section, input.periodStart, input.dueAt),
      done: input.completedAt !== null,
      ...(input.completedAt !== null ? { done_at: input.completedAt } : {}),
    });
    taskCats[input.id] = input.category;
  }
  if (ops.length === 0) return;
  for (let index = 0; index < ops.length; index += 100) await nt.apply(ops.slice(index, index + 100));
  await nt.storage.set(KEYS.taskCats, stored(taskCats));
  store.taskCats = taskCats;
  await refreshData();
}

// ---------------------------------------------------------------- loading

/** Reads nt.data() again and rebuilds what is drawn from tasks. */
export async function refreshData(): Promise<void> {
  const data = await nt.data();
  store.tasks = data.tasks as DataTask[];
  store.foldersData = data.folders;
  rebuildSessions();
}

function cleanStringMap(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const out: Record<string, string> = {};
  Object.entries(value).forEach(([key, val]) => {
    if (typeof val === "string" && val) out[key] = val;
  });
  return out;
}

function cleanFoldersFromStorage(value: Record<string, unknown>): StoredFolders {
  const out: StoredFolders = {};
  (["sessions", "imports"] as const).forEach((key) => {
    const v = value[key];
    if (typeof v === "string" && v) out[key] = v;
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

/** Best-effort storage cleanup: a failure here must never stop the app from opening. */
async function tidyStorage(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch {
    /* try again next time */
  }
}

async function readAll(): Promise<void> {
  const [categories, prefs, foldersRaw, taskCatsRaw, legacyPlanCats, legacyPlanPrefs, planMapRaw, timer] = await Promise.all([
    nt.storage.get(KEYS.categories),
    nt.storage.get(KEYS.prefs),
    nt.storage.get(KEYS.folders),
    nt.storage.get(KEYS.taskCats),
    nt.storage.get(KEYS.legacyPlanCats),
    nt.storage.get(KEYS.legacyPlanPrefs),
    nt.storage.get(KEYS.planMap),
    nt.storage.get(KEYS.timer),
  ]);
  store.categories = normalizeCategories(categories);
  store.prefs =
    isRecord(prefs) && typeof prefs.lastCategory === "string"
      ? { lastCategory: prefs.lastCategory, ...(prefs.showCalendarMarks === true ? { showCalendarMarks: true } : {}), ...(isFiniteNumber(prefs.updatedAt) ? { updatedAt: prefs.updatedAt } : {}) }
      : { lastCategory: DEFAULT_CATEGORY_ID };

  const rawFolders = isRecord(foldersRaw) ? foldersRaw : {};
  const folders = cleanFoldersFromStorage(rawFolders);
  const legacyFolderKeys = "week" in rawFolders || "month" in rawFolders || "deadline" in rawFolders;
  if (legacyFolderKeys) await tidyStorage(() => nt.storage.set(KEYS.folders, stored(cleanFolders(folders))));
  store.folders = folders;

  // 1.0.x kept a plan's category in `plan-cats`; it is the same memory for todos now, under `task-cats`.
  let taskCats = cleanStringMap(taskCatsRaw);
  if (Object.keys(taskCats).length === 0 && legacyPlanCats !== undefined) {
    const legacy = cleanStringMap(legacyPlanCats);
    if (Object.keys(legacy).length > 0) {
      taskCats = legacy;
      await tidyStorage(() => nt.storage.set(KEYS.taskCats, stored(taskCats)));
    }
  }
  // Only touch keys that are really there: removing one that isn't can wake the host's data event for nothing.
  if (legacyPlanCats !== undefined) await tidyStorage(() => nt.storage.remove(KEYS.legacyPlanCats));
  if (legacyPlanPrefs !== undefined) await tidyStorage(() => nt.storage.remove(KEYS.legacyPlanPrefs));
  store.taskCats = taskCats;
  store.planMap = cleanStringMap(planMapRaw);
  store.timer = normalizeTimer(timer);

  const data = await nt.data();
  store.tasks = data.tasks as DataTask[];
  store.foldersData = data.folders;
  rebuildSessions();

  // Forget ids of tasks that are gone, so a deleted todo's memory doesn't linger; an imported plan that was
  // deleted can be brought back by importing the backup again.
  const alive = new Set(store.tasks.map((task) => task.id));
  const keptCats: Record<string, CategoryId> = {};
  let catsChanged = false;
  for (const [id, category] of Object.entries(store.taskCats)) {
    if (alive.has(id)) keptCats[id] = category;
    else catsChanged = true;
  }
  if (catsChanged) {
    store.taskCats = keptCats;
    await tidyStorage(() => nt.storage.set(KEYS.taskCats, stored(keptCats)));
  }
  const keptMap: Record<string, string> = {};
  let mapChanged = false;
  for (const [original, id] of Object.entries(store.planMap)) {
    if (alive.has(id)) keptMap[original] = id;
    else mapChanged = true;
  }
  if (mapChanged) {
    store.planMap = keptMap;
    await tidyStorage(() => nt.storage.set(KEYS.planMap, stored(keptMap)));
  }

  // A save that wrote the record but was cut off before clearing the timer: the record is safe.
  if (store.timer.status === "pending") {
    if (store.sessions.has(store.timer.id)) {
      await writeTimer({ status: "idle" });
    }
  }
  store.loaded = true;
}

export { todayKey };
