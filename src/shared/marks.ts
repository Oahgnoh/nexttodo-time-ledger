/** Calendar marks: each day's recorded total on NextTodo's calendar, when the option is on in settings. */

import type { Mark } from "@nexttodo/plugin";
import { dailyTotals } from "./backup";
import { dateKey, dayStart, minCustomDay, nextDayStart } from "./date";
import { formatMark } from "./format";
import { store } from "./store";

const CHUNK = 1000;

async function write(map: Record<string, Mark | null>): Promise<void> {
  const entries = Object.entries(map);
  for (let index = 0; index < entries.length; index += CHUNK) {
    const batch: Record<string, Mark | null> = {};
    for (const [day, mark] of entries.slice(index, index + CHUNK)) batch[day] = mark;
    await nt.marks.set(batch);
  }
}

/** Writes every recorded day's total as a short mark; clears them all when the option is off. */
export async function syncCalendarMarks(): Promise<void> {
  const now = Date.now();
  const today = dayStart(now);
  const from = minCustomDay(now);
  const first = dateKey(from);
  const last = dateKey(today);

  // What marks this plugin has in the days a record can live in (at most 2000 for `marks.list`).
  const existing = await nt.marks.list(first, last);

  if (!store.prefs.showCalendarMarks) {
    if (existing.length === 0) return;
    const clear: Record<string, Mark | null> = {};
    for (const entry of existing) clear[entry.day] = null;
    await write(clear);
    return;
  }

  const totals = dailyTotals(from, nextDayStart(today));
  if (totals.size === 0 && existing.length === 0) return;

  const next: Record<string, Mark | null> = {};
  for (const entry of existing) {
    if (!totals.has(entry.day)) next[entry.day] = null;
  }
  for (const [day, ms] of totals) {
    if (ms > 0) next[day] = { text: formatMark(ms), color: "primary" };
  }
  await write(next);
}
