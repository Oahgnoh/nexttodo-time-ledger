/** Local-time arithmetic. Days move at local midnight; `toISOString` is never used for a date key. */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
export const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
export const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export interface DateRange {
  /** Local day start, inclusive. */
  start: number;
  /** Local day start after the last included day, exclusive. */
  end: number;
}

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function dayStart(timestamp: number): number {
  const date = new Date(timestamp);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function nextDayStart(timestamp: number): number {
  const date = new Date(timestamp);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

export function addDays(timestamp: number, amount: number): number {
  const date = new Date(timestamp);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount).getTime();
}

export function startOfWeekMonday(timestamp: number): number {
  const date = new Date(timestamp);
  const offset = (date.getDay() + 6) % 7;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - offset).getTime();
}

export function startOfMonth(timestamp: number): number {
  const date = new Date(timestamp);
  return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
}

export function shiftMonth(timestamp: number, delta: number): number {
  const date = new Date(timestamp);
  return new Date(date.getFullYear(), date.getMonth() + delta, 1).getTime();
}

/** `YYYY-MM-DD` of the local day `timestamp` is in. */
export function dateKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function todayKey(now = Date.now()): string {
  return dateKey(now);
}

/** Local midnight of `YYYY-MM-DD`; NaN for a malformed key. */
export function parseDateKey(key: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return Number.NaN;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
}

/** Whole calendar days from `start` to `end` (exclusive end). */
export function calendarDayCount(start: number, end: number): number {
  if (end <= start) return 0;
  const a = new Date(start);
  const b = new Date(end);
  const aUtc = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const bUtc = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.max(0, Math.round((bUtc - aUtc) / DAY_MS));
}

/** Keep custom ranges bounded so bucket counts cannot grow without limit. */
export const MAX_CUSTOM_DAYS = 366 * 5;

export function minCustomDay(now = Date.now()): number {
  return addDays(dayStart(now), -(MAX_CUSTOM_DAYS - 1));
}

export function eachDay(range: DateRange): number[] {
  const days: number[] = [];
  let cursor = dayStart(range.start);
  let guard = 0;
  while (cursor < range.end && guard < 10000) {
    days.push(cursor);
    const next = nextDayStart(cursor);
    if (next <= cursor) break;
    cursor = next;
    guard += 1;
  }
  return days;
}

/** Whole days between two local midnights; positive when `to` is later. */
export function calendarDayDifference(from: number, to: number): number {
  const a = new Date(from);
  const b = new Date(to);
  return Math.round(
    (Date.UTC(b.getFullYear(), b.getMonth(), b.getDate()) - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / DAY_MS,
  );
}

export function isSameDay(a: number, b: number): boolean {
  return dayStart(a) === dayStart(b);
}

// ---- Analysis and plan period navigation ----

export const PLAN_FUTURE_PERIODS = { week: 52, month: 24 } as const;

/** The Monday, or first of month, `delta` steps from `start`, clamped to 5 years back and `future` ahead. */
export function shiftedWeek(start: number, delta: number, future: number, now = Date.now()): number | null {
  const current = startOfWeekMonday(dayStart(now));
  const earliest = startOfWeekMonday(minCustomDay(now));
  const latest = addDays(current, future * 7);
  const next = addDays(startOfWeekMonday(start), 7 * delta);
  return next < earliest || next > latest ? null : next;
}

export function shiftedMonth(start: number, delta: number, future: number, now = Date.now()): number | null {
  const current = startOfMonth(dayStart(now));
  const earliest = startOfMonth(minCustomDay(now));
  const latest = shiftMonth(current, future);
  const next = shiftMonth(startOfMonth(start), delta);
  return next < earliest || next > latest ? null : next;
}

export interface Bucket {
  start: number;
  end: number;
  granularity: "day" | "week";
  label: string;
  fullLabel: string;
  /** `YYYY-MM-DD` of the bucket's first day. */
  dayKey: string;
}
