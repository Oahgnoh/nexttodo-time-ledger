/** Backup and merge, in the shape Tally's own backups have (schema version 2) so either side can read the other's.
 *
 * Export: categories, sessions, plans, prefs, plan preferences, tombstones.
 * Import: records merge by their Tally id (kept in the hidden record's meta / the plan map), the newer `updatedAt`
 * winning; categories merge by id or name; preferences move only to a newer copy.
 */

import { exportHex } from "./colors";
import { dateKey, dayStart } from "./date";
import { strings } from "./i18n";
import {
  defaultCategoryId,
  exportPlanId,
  importPlansBulk,
  importSessionsBulk,
  planTaskForOriginal,
  plansFromData,
  rewriteImportedPlansBulk,
  rewriteSessionsBulk,
  saveCategories,
  savePlanPrefs,
  savePrefs,
  sessionsSorted,
  store,
} from "./store";
import type { Category, CategoryId, PlanSection, Session } from "./types";
import { PLAN_SECTIONS } from "./types";

export interface SnapshotCategory {
  id: string;
  label: string;
  color: string;
  icon?: string;
  archived: boolean;
  deleted?: boolean;
  countsAsFocus: boolean;
  order: number;
  createdAt: number;
  updatedAt: number;
}

export interface SnapshotSession {
  id: string;
  activity: string;
  category: string;
  startedAt: number;
  endedAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface SnapshotPlan {
  id: string;
  section: PlanSection;
  title: string;
  category: string;
  periodStart: number | null;
  dueAt: number | null;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface TallySnapshot {
  schemaVersion: 2;
  exportedAt: number;
  categories: SnapshotCategory[];
  sessions: SnapshotSession[];
  plans: SnapshotPlan[];
  prefs: { lastCategory: string; updatedAt?: number };
  planPrefs: { showWeek: boolean; showMonth: boolean; showDeadlines: boolean; sectionOrder: PlanSection[]; updatedAt?: number };
  tombstones: { plans: Record<string, number> };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isCategoryIdText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && !/[\u0000-\u001f]/.test(value);
}

function isSection(value: unknown): value is PlanSection {
  return (PLAN_SECTIONS as readonly string[]).includes(value as string);
}

function isSnapshotCategory(value: unknown): value is SnapshotCategory {
  if (!isRecord(value)) return false;
  return (
    isCategoryIdText(value.id) &&
    typeof value.label === "string" &&
    value.label.trim().length > 0 &&
    typeof value.color === "string" &&
    /^#[0-9a-fA-F]{6}$/.test(value.color) &&
    typeof value.archived === "boolean" &&
    (value.deleted === undefined || typeof value.deleted === "boolean") &&
    typeof value.countsAsFocus === "boolean" &&
    isNumber(value.order) &&
    isNumber(value.createdAt) &&
    isNumber(value.updatedAt)
  );
}

function isSnapshotSession(value: unknown): value is SnapshotSession {
  if (!isRecord(value)) return false;
  return (
    isCategoryIdText(value.id) &&
    typeof value.activity === "string" &&
    isCategoryIdText(value.category) &&
    isNumber(value.startedAt) &&
    isNumber(value.endedAt) &&
    isNumber(value.createdAt) &&
    (value.updatedAt === undefined || isNumber(value.updatedAt))
  );
}

function isSnapshotPlan(value: unknown): value is SnapshotPlan {
  if (!isRecord(value)) return false;
  return (
    isCategoryIdText(value.id) &&
    isSection(value.section) &&
    typeof value.title === "string" &&
    value.title.trim().length > 0 &&
    isCategoryIdText(value.category) &&
    (value.periodStart === null || isNumber(value.periodStart)) &&
    (value.dueAt === null || isNumber(value.dueAt)) &&
    (value.completedAt === null || isNumber(value.completedAt)) &&
    isNumber(value.createdAt) &&
    isNumber(value.updatedAt)
  );
}

/** Whether `value` is a Tally backup (schema 2) this plugin can merge. */
export function isTallySnapshot(value: unknown): value is TallySnapshot {
  if (!isRecord(value) || value.schemaVersion !== 2) return false;
  if (!isNumber(value.exportedAt)) return false;
  if (!Array.isArray(value.categories) || !value.categories.every(isSnapshotCategory)) return false;
  if (!Array.isArray(value.sessions) || !value.sessions.every(isSnapshotSession)) return false;
  if (!Array.isArray(value.plans) || !value.plans.every(isSnapshotPlan)) return false;
  if (!isRecord(value.prefs) || !isCategoryIdText(value.prefs.lastCategory)) return false;
  if (value.prefs.updatedAt !== undefined && !isNumber(value.prefs.updatedAt)) return false;
  if (!isRecord(value.planPrefs)) return false;
  const pp = value.planPrefs;
  if (typeof pp.showWeek !== "boolean" || typeof pp.showMonth !== "boolean" || typeof pp.showDeadlines !== "boolean") return false;
  if (!Array.isArray(pp.sectionOrder) || !pp.sectionOrder.every(isSection)) return false;
  if (pp.updatedAt !== undefined && !isNumber(pp.updatedAt)) return false;
  if (!isRecord(value.tombstones) || !isRecord(value.tombstones.plans)) return false;
  if (!Object.values(value.tombstones.plans).every(isNumber)) return false;
  return true;
}

export function buildSnapshot(): TallySnapshot {
  return {
    schemaVersion: 2,
    exportedAt: Date.now(),
    categories: store.categories.map((category) => ({
      id: category.id,
      label: category.label,
      color: exportHex(category.color),
      ...(category.icon ? { icon: category.icon } : {}),
      archived: category.archived,
      ...(category.deleted ? { deleted: true } : {}),
      countsAsFocus: category.countsAsFocus,
      order: category.order,
      createdAt: category.createdAt,
      updatedAt: category.updatedAt,
    })),
    sessions: sessionsSorted().map((session) => ({
      id: session.originalId ?? session.id,
      activity: session.activity,
      category: session.category,
      startedAt: session.startedAt,
      endedAt: session.endedAt,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
    })),
    plans: plansFromData().map((plan) => ({
      id: exportPlanId(plan.id),
      section: plan.section,
      title: plan.title,
      category: plan.category,
      periodStart: plan.periodStart,
      dueAt: plan.dueAt,
      completedAt: plan.completedAt,
      createdAt: plan.createdAt,
      updatedAt: plan.updatedAt,
    })),
    prefs: { lastCategory: store.prefs.lastCategory, ...(store.prefs.updatedAt ? { updatedAt: store.prefs.updatedAt } : {}) },
    planPrefs: {
      showWeek: store.planPrefs.showWeek,
      showMonth: store.planPrefs.showMonth,
      showDeadlines: store.planPrefs.showDeadlines,
      sectionOrder: [...store.planPrefs.sectionOrder],
      ...(store.planPrefs.updatedAt ? { updatedAt: store.planPrefs.updatedAt } : {}),
    },
    tombstones: { plans: {} },
  };
}

// ---------------------------------------------------------------- CSV

function csvCell(value: string | number): string {
  let text = String(value);
  // A cell a spreadsheet would run as a formula is kept as text.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildSessionsCsv(): string {
  const t = strings();
  const labels = new Map(store.categories.map((category) => [category.id, category.label]));
  const header = ["id", "activity", "category_id", "category_label", "started_at", "ended_at", "duration_seconds", "created_at"];
  const rows = sessionsSorted().map((session) =>
    [
      session.originalId ?? session.id,
      session.activity,
      session.category,
      labels.get(session.category) ?? t.unclassified,
      new Date(session.startedAt).toISOString(),
      new Date(session.endedAt).toISOString(),
      Math.max(0, Math.round((session.endedAt - session.startedAt) / 1000)),
      new Date(session.createdAt).toISOString(),
    ]
      .map(csvCell)
      .join(","),
  );
  return `\ufeff${[header.join(","), ...rows].join("\r\n")}\r\n`;
}

/** `time-ledger-backup-20260304-0930.json` */
export function exportFileName(prefix: "backup" | "sessions", extension: "json" | "csv", now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `time-ledger-${prefix}-${stamp}.${extension}`;
}

// ---------------------------------------------------------------- merge

export interface MergeCounts {
  sessions: number;
  plans: number;
}

function cleanLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").slice(0, 24);
}

function mergeCategoryColor(color: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : exportHex(color).toLowerCase();
}

function newCategoryId(taken: Set<string>): string {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (!taken.has(id)) return id;
  }
  return `c-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

async function mergeCategories(backup: SnapshotCategory[]): Promise<{ map: Map<string, CategoryId>; changed: boolean }> {
  const map = new Map<string, CategoryId>();
  if (backup.length === 0) return { map, changed: false };

  const next: Category[] = store.categories.map((category) => ({ ...category }));
  const taken = new Set(next.map((category) => category.id));
  let changed = false;
  const now = Date.now();

  for (const incoming of backup) {
    const label = cleanLabel(incoming.label);
    if (!label) continue;
    const local =
      next.find((category) => category.id === incoming.id) ??
      next.find((category) => !category.deleted && category.label.toLowerCase() === label.toLowerCase());

    if (local) {
      map.set(incoming.id, local.id);
      if (incoming.updatedAt > local.updatedAt) {
        local.label = label;
        local.color = mergeCategoryColor(incoming.color);
        if (typeof incoming.icon === "string" && incoming.icon) local.icon = incoming.icon;
        else if (incoming.icon === undefined) delete local.icon;
        local.countsAsFocus = incoming.countsAsFocus;
        local.archived = incoming.deleted ? true : incoming.archived;
        if (incoming.deleted) local.deleted = true;
        local.updatedAt = incoming.updatedAt;
        changed = true;
      }
      continue;
    }

    const id = isCategoryIdText(incoming.id) && !taken.has(incoming.id) ? incoming.id : newCategoryId(taken);
    taken.add(id);
    map.set(incoming.id, id);
    next.push({
      id,
      label,
      color: mergeCategoryColor(incoming.color),
      ...(typeof incoming.icon === "string" && incoming.icon ? { icon: incoming.icon } : {}),
      archived: incoming.deleted ? true : incoming.archived,
      ...(incoming.deleted ? { deleted: true } : {}),
      countsAsFocus: incoming.countsAsFocus,
      order: next.length,
      createdAt: incoming.createdAt || now,
      updatedAt: incoming.updatedAt || now,
    });
    changed = true;
  }

  if (!changed) return { map, changed: false };

  // At least one category in use, as the settings always keep.
  const visible = next.filter((category) => !category.deleted);
  const active = visible.filter((category) => !category.archived);
  if (active.length === 0) {
    const fallback = visible[0] ?? next[0];
    if (fallback) {
      fallback.archived = false;
      fallback.updatedAt = now;
    }
  }
  next.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  next.forEach((category, index) => {
    category.order = index;
  });
  await saveCategories(next);
  return { map, changed: true };
}

export async function importSnapshot(snapshot: TallySnapshot): Promise<MergeCounts> {
  // Make sure every stored category that records point at is present before merging into them.
  const { map } = await mergeCategories(snapshot.categories);
  const categoryFor = (id: string): CategoryId => {
    const mapped = map.get(id);
    if (mapped) return mapped;
    if (store.categories.some((category) => category.id === id)) return id;
    return defaultCategoryId();
  };

  // ---- records
  const existingSessions = [...store.sessions.values()];
  const byOriginal = new Map<string, Session>();
  const byId = new Map<string, Session>();
  existingSessions.forEach((session) => {
    byId.set(session.id, session);
    if (session.originalId) byOriginal.set(session.originalId, session);
  });

  const fresh: { activity: string; category: CategoryId; startedAt: number; endedAt: number; originalId: string }[] = [];
  const newer: { id: string; activity: string; category: CategoryId; startedAt: number; endedAt: number; originalId?: string }[] = [];
  const seenNew = new Set<string>();
  for (const incoming of snapshot.sessions) {
    const activity = incoming.activity.trim();
    if (!activity) continue;
    const startedAt = Math.min(incoming.startedAt, incoming.endedAt);
    const endedAt = Math.max(incoming.startedAt, incoming.endedAt);
    const existing = byOriginal.get(incoming.id) ?? byId.get(incoming.id);
    if (existing) {
      if ((incoming.updatedAt ?? 0) > existing.updatedAt) {
        newer.push({
          id: existing.id,
          activity,
          category: categoryFor(incoming.category),
          startedAt,
          endedAt,
          originalId: existing.originalId ?? (incoming.id !== existing.id ? incoming.id : undefined),
        });
      }
      continue;
    }
    if (seenNew.has(incoming.id)) continue;
    seenNew.add(incoming.id);
    fresh.push({ activity, category: categoryFor(incoming.category), startedAt, endedAt, originalId: incoming.id });
  }

  if (fresh.length) await importSessionsBulk(fresh);
  if (newer.length) await rewriteSessionsBulk(newer);

  // ---- plans: work out what changes first, then write in batches
  const existingPlans = plansFromData();
  const planById = new Map(existingPlans.map((plan) => [plan.id, plan]));
  const freshPlans: Parameters<typeof importPlansBulk>[0][number][] = [];
  const newerPlans: Parameters<typeof rewriteImportedPlansBulk>[0][number][] = [];
  const seenPlans = new Set<string>();
  for (const incoming of snapshot.plans) {
    const title = incoming.title.trim();
    if (!title || seenPlans.has(incoming.id)) continue;
    seenPlans.add(incoming.id);
    const category = categoryFor(incoming.category);
    const mappedId = planTaskForOriginal(incoming.id) ?? (planById.has(incoming.id) ? incoming.id : undefined);
    const existing = mappedId ? planById.get(mappedId) : undefined;

    if (existing) {
      if (incoming.updatedAt > existing.updatedAt) {
        newerPlans.push({
          id: existing.id,
          section: incoming.section,
          title,
          category,
          periodStart: incoming.periodStart,
          dueAt: incoming.dueAt,
          completedAt: incoming.completedAt,
        });
      }
      continue;
    }

    // Imported under a fresh id; the original one is kept in the plan map.
    freshPlans.push({
      originalId: incoming.id,
      section: incoming.section,
      title,
      category,
      periodStart: incoming.periodStart,
      dueAt: incoming.dueAt,
      completedAt: incoming.completedAt,
    });
  }
  if (newerPlans.length) await rewriteImportedPlansBulk(newerPlans);
  if (freshPlans.length) await importPlansBulk(freshPlans);
  const plansMerged = freshPlans.length + newerPlans.length;

  // ---- preferences: only a newer copy replaces what is here
  const backupPrefsAt = snapshot.prefs.updatedAt ?? 0;
  if (backupPrefsAt > (store.prefs.updatedAt ?? 0)) {
    const wanted = categoryFor(snapshot.prefs.lastCategory);
    if (store.categories.some((category) => category.id === wanted && !category.archived && !category.deleted)) {
      await savePrefs({ ...store.prefs, lastCategory: wanted, updatedAt: backupPrefsAt });
    }
  }
  const backupPlanPrefsAt = snapshot.planPrefs.updatedAt ?? 0;
  if (backupPlanPrefsAt > (store.planPrefs.updatedAt ?? 0)) {
    const order: PlanSection[] = [];
    for (const section of snapshot.planPrefs.sectionOrder) {
      if (isSection(section) && !order.includes(section)) order.push(section);
    }
    for (const section of PLAN_SECTIONS) if (!order.includes(section)) order.push(section);
    await savePlanPrefs({
      showWeek: snapshot.planPrefs.showWeek,
      showMonth: snapshot.planPrefs.showMonth,
      showDeadlines: snapshot.planPrefs.showDeadlines,
      sectionOrder: order,
    });
  }

  return { sessions: fresh.length + newer.length, plans: plansMerged };
}

/** Time records for a day, used by calendar marks. */
export function dailyTotals(fromDay: number, toDayExclusive: number): Map<string, number> {
  const totals = new Map<string, number>();
  for (const session of store.sessions.values()) {
    if (session.endedAt <= fromDay || session.startedAt >= toDayExclusive) continue;
    let cursor = dayStart(Math.max(session.startedAt, fromDay));
    let guard = 0;
    while (cursor < toDayExclusive && cursor < session.endedAt && guard < 4000) {
      const next = new Date(cursor);
      const end = new Date(next.getFullYear(), next.getMonth(), next.getDate() + 1).getTime();
      const ms = Math.min(session.endedAt, end, toDayExclusive) - Math.max(session.startedAt, cursor, fromDay);
      if (ms > 0) {
        const key = dateKey(cursor);
        totals.set(key, (totals.get(key) ?? 0) + ms);
      }
      cursor = end;
      guard += 1;
    }
  }
  return totals;
}
