/** The timer tab: one big button, the clock, and what today has come to so far. */

import { overlapMs } from "../shared/analytics";
import { dayStart, nextDayStart } from "../shared/date";
import { formatClockTime, formatDuration, formatElapsed } from "../shared/format";
import { strings } from "../shared/i18n";
import { sessionsSorted, startTimer, stopTimer, store } from "../shared/store";
import { el, icon, onDispose } from "../ui/dom";
import type { AppView } from "./context";
import { openRecordDialog } from "./open-record";

/** Recorded time that falls inside today, cross-midnight stretches split at midnight. */
function todayStats(now: number): { totalMs: number; segments: number } {
  const start = dayStart(now);
  const end = nextDayStart(now);
  let totalMs = 0;
  let segments = 0;
  for (const session of sessionsSorted()) {
    const ms = overlapMs(session, start, end);
    if (ms > 0) {
      totalMs += ms;
      segments += 1;
    }
  }
  return { totalMs, segments };
}

export function renderTimerView(ctx: AppView, now: number): HTMLElement {
  const t = strings();
  const timer = store.timer;
  const view = el("section", { class: "timer-view" });

  const statusLabel = timer.status === "running" ? t.timer.running : timer.status === "pending" ? t.timer.pending : t.timer.ready;
  const elapsed = timer.status === "running" ? Math.max(0, now - timer.startedAt) : timer.status === "pending" ? timer.endedAt - timer.startedAt : 0;
  const clockText = formatElapsed(elapsed);
  const clock = el("div", { class: "timer-clock", role: "timer", "aria-label": t.timer.elapsedLabel(clockText) }, clockText);
  const status = el("div", { class: `timer-status state-${timer.status}` }, el("span", { class: "status-dot" }), el("span", {}, statusLabel));
  const sub = timer.status === "running" ? t.timer.runningHint(formatClockTime(timer.startedAt)) : timer.status === "pending" ? t.timer.pendingHint : t.timer.readyHint;

  const hero = el("div", { class: "timer-hero" });
  hero.append(status, clock, el("div", { class: "timer-sub" }, sub));

  if (timer.status !== "idle" && timer.prefill) {
    const prefill = timer.prefill;
    const fromPlan = !!prefill.planId;
    const text = fromPlan ? t.timer.fromPlan(prefill.activity) : t.timer.fromTask(prefill.activity);
    hero.append(
      el(
        "div",
        { class: "timer-prefill" },
        icon(fromPlan ? "flag" : "list", 15),
        el("span", { class: "timer-prefill-text" }, text),
      ),
    );
  }

  const actionLabel = timer.status === "running" ? t.timer.stop : timer.status === "pending" ? t.timer.record : t.timer.start;
  const actionIcon = timer.status === "running" ? "square" : timer.status === "pending" ? "pencil" : "play";
  const action = el(
    "button",
    {
      type: "button",
      class: `timer-btn state-${timer.status}`,
      "aria-label": actionLabel,
      onClick: () => void onAction(),
    },
    icon(actionIcon, 32),
    el("span", { class: "timer-btn-label" }, actionLabel),
  );

  let acting = false;
  async function onAction(): Promise<void> {
    if (acting) return;
    acting = true;
    try {
      const current = store.timer;
      if (current.status === "idle") {
        try {
          await startTimer();
        } catch {
          await nt.ui.toast(t.saveFailed);
          return;
        }
        ctx.redraw();
        return;
      }
      if (current.status === "running") {
        try {
          await stopTimer();
        } catch {
          await nt.ui.toast(t.saveFailed);
          return;
        }
        // What is in the page behind the dialog already shows the stretch waiting to be recorded.
        await ctx.refresh();
      }
      await openRecordDialog(ctx.refresh, t.record.title);
    } finally {
      acting = false;
    }
  }

  const stats = todayStats(now);
  const card = el("nt-card", { class: "timer-today" });
  const statsRow = el(
    "div",
    { class: "stats" },
    el("div", { class: "stat" }, el("span", { class: "stat-label" }, t.today), el("span", { class: "stat-value" }, formatDuration(stats.totalMs))),
    el("div", { class: "stat-divider" }),
    el("div", { class: "stat" }, el("span", { class: "stat-label" }, t.timer.todaySegments), el("span", { class: "stat-value" }, String(stats.segments))),
  );
  card.append(statsRow);
  if (timer.status === "running") card.append(el("div", { slot: "note" }, t.timer.runningNote));

  view.append(hero, el("div", { class: "timer-action" }, action), card);

  // The clock alone, as it runs: the rest of the view stays as it is.
  if (timer.status === "running") {
    const startedAt = timer.startedAt;
    const handle = setInterval(() => {
      const text = formatElapsed(Math.max(0, Date.now() - startedAt));
      if (clock.textContent !== text) {
        clock.textContent = text;
        clock.setAttribute("aria-label", t.timer.elapsedLabel(text));
      }
    }, 250);
    onDispose(() => clearInterval(handle));
  }

  return view;
}
