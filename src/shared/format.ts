import { strings } from "./i18n";
import { dayStart, eachDay, MONTHS_EN, nextDayStart, pad2, WEEKDAYS_EN, WEEKDAYS_ZH, type Bucket, type DateRange } from "./date";

export function lang(): "zh" | "en" {
  return nt.context.language === "en" ? "en" : "zh";
}

/** Live timer display: HH:MM:SS (hours may exceed 99). */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
}

/** Human duration for summaries: 45秒 / 23分 / 1小时23分, or 45s / 23m / 1h 23m. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (lang() === "en") {
    if (totalSeconds < 60) return `${totalSeconds}s`;
    const totalMinutes = Math.floor(totalSeconds / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours === 0) return `${minutes}m`;
    if (minutes === 0) return `${hours}h`;
    return `${hours}h ${minutes}m`;
  }
  if (totalSeconds < 60) return `${totalSeconds}秒`;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}分`;
  if (minutes === 0) return `${hours}小时`;
  return `${hours}小时${minutes}分`;
}

/** Compact clock span for a day total on the calendar: at most 4 characters. */
export function formatMark(ms: number): string {
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  const hours = ms / 3600000;
  if (hours >= 10) return `${Math.round(hours)}h`;
  return `${(Math.floor(hours * 10) / 10).toFixed(1).replace(/\.0$/, "")}h`;
}

export function formatClockTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Largest-remainder allocation so the integer shares sum exactly to `totalUnits`. */
export function allocateShares(values: number[], totalUnits: number): number[] {
  const target = Math.max(0, Math.floor(totalUnits));
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0);
  if (total <= 0 || target <= 0) return values.map(() => 0);

  const raw = values.map((value) => (Math.max(0, value) / total) * target);
  const floors = raw.map((value) => Math.floor(value));
  const remainder = target - floors.reduce((sum, value) => sum + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);

  const result = [...floors];
  for (let index = 0; index < remainder; index += 1) {
    result[order[index % order.length].index] += 1;
  }
  return result;
}

/** Largest-remainder rounding so displayed percentages sum to 100. */
export function computePercentages(values: number[]): number[] {
  return allocateShares(values, 100);
}

/** Keep tiny non-zero shares honest instead of displaying 0%. */
export function formatPercent(percentage: number, valueMs: number): string {
  if (valueMs > 0 && percentage === 0) return "<1%";
  return `${percentage}%`;
}

export function weekdayShort(timestamp: number): string {
  const day = new Date(timestamp).getDay();
  return lang() === "en" ? WEEKDAYS_EN[day] : WEEKDAYS_ZH[day];
}

export function monthDay(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function fullDate(timestamp: number): string {
  const date = new Date(timestamp);
  return lang() === "en"
    ? `${WEEKDAYS_EN[date.getDay()]}, ${MONTHS_EN[date.getMonth()]} ${date.getDate()}`
    : `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS_ZH[date.getDay()]}`;
}

export function fullDateWithYear(timestamp: number): string {
  const date = new Date(timestamp);
  return lang() === "en"
    ? `${WEEKDAYS_EN[date.getDay()]}, ${MONTHS_EN[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`
    : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS_ZH[date.getDay()]}`;
}

export function monthTitle(timestamp: number): string {
  const date = new Date(timestamp);
  return lang() === "en" ? `${MONTHS_EN[date.getMonth()]} ${date.getFullYear()}` : `${date.getFullYear()}年${date.getMonth() + 1}月`;
}

/** A range of local days, end exclusive: one day, days in a month, or across months and years. */
export function rangeLabel(start: number, endExclusive: number): string {
  if (endExclusive <= start) return "";
  const a = new Date(start);
  const b = new Date(endExclusive - 1);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()) {
    return fullDate(start);
  }
  if (lang() === "en") {
    const left = `${MONTHS_EN[a.getMonth()]} ${a.getDate()}`;
    const right = `${MONTHS_EN[b.getMonth()]} ${b.getDate()}`;
    return a.getFullYear() === b.getFullYear() ? `${left} – ${right}` : `${left}, ${a.getFullYear()} – ${right}, ${b.getFullYear()}`;
  }
  const left = `${a.getMonth() + 1}月${a.getDate()}日`;
  const right = `${b.getMonth() + 1}月${b.getDate()}日`;
  return a.getFullYear() === b.getFullYear() ? `${left}–${right}` : `${a.getFullYear()}年${left}–${b.getFullYear()}年${right}`;
}

/** A date key as the date pickers show it. */
export function dateKeyLabel(key: string): string {
  const month = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!month) return key;
  const ts = new Date(Number(month[1]), Number(month[2]) - 1, Number(month[3])).getTime();
  return fullDateWithYear(ts);
}

/** One bucket a day for period analysis. */
export function makeDayBuckets(range: DateRange): Bucket[] {
  const days = eachDay(range);
  return days.map((day) => ({
    start: day,
    end: nextDayStart(day),
    granularity: "day" as const,
    label: days.length <= 7 ? weekdayShort(day) : monthDay(day),
    fullLabel: fullDateWithYear(day),
    dayKey: (() => {
      const d = new Date(day);
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    })(),
  }));
}

/** "Today" in the current language for notices. */
export function todayLabel(now = Date.now()): string {
  void strings();
  return fullDate(dayStart(now));
}
