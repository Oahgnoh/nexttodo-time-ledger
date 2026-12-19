/** The plugin's page: 计时 / 计划 / 分析; and the "开始计时" item of a task's menu, which starts a timer on the task. */

import "./styles.css";
import { formatClockTime, formatElapsed, todayLabel } from "./shared/format";
import { strings } from "./shared/i18n";
import { preferredCategory, startTimer, stopTimer, store, synchronize } from "./shared/store";
import { el, dispose, onDispose } from "./ui/dom";
import { leaveAnalysis, renderAnalysisView } from "./views/analysis";
import type { AppView, Tab } from "./views/context";
import { openRecordDialog } from "./views/open-record";
import { renderPlanView } from "./views/plan";
import { renderTimerView } from "./views/timer";

const app = document.querySelector<HTMLElement>("#app")!;
const menuPlace = nt.context.place === "menu";

let tab: Tab = "timer";
let queued = 0;
let menuReady = false;

const ctx: AppView = {
  get tab() {
    return tab;
  },
  redraw() {
    draw();
  },
  async refresh() {
    try {
      await synchronize();
    } catch {
      await nt.ui.toast(strings().loadFailed);
    }
    draw();
  },
  goTab(next) {
    if (next === tab && next !== "analysis") return;
    if (tab === "analysis" || next === "analysis") leaveAnalysis();
    tab = next;
    draw();
  },
};

function drawFailure(): void {
  dispose();
  const t = strings();
  const box = el(
    "div",
    { class: "page" },
    el(
      "div",
      { class: "empty-box boot-fail" },
      el("nt-empty", { icon: "triangle-alert" }, t.loadFailed, el("span", { slot: "sub" }, t.appName)),
    ),
  );
  box.querySelector(".empty-box")!.append(
    el("div", { class: "empty-action" }, el("nt-button", { variant: "tonal", type: "button", onClick: () => void boot() }, t.retry)),
  );
  app.replaceChildren(box);
}

/** Reads again and draws when the next frame comes: several changes at once draw once. */
function scheduleDraw(): void {
  if (queued) return;
  queued = requestAnimationFrame(() => {
    queued = 0;
    if (menuPlace) drawMenu();
    else draw();
  });
}

async function reload(): Promise<void> {
  try {
    await synchronize();
  } catch {
    /* what is drawn stays; the next change tries again */
  }
  scheduleDraw();
}

function scheduleMidnight(): void {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1).getTime();
  const handle = setTimeout(() => void reload(), Math.max(1000, next - now.getTime()));
  onDispose(() => clearTimeout(handle));
}

function draw(): void {
  if (!store.loaded) return;
  dispose();
  const t = strings();
  const now = Date.now();
  const page = el("div", { class: `page page-${tab}` });

  const top = el(
    "header",
    { class: "top" },
    el("div", { class: "top-brand" }, el("h1", { class: "top-title" }, t.appName), el("p", { class: "top-sub" }, `${t.today} · ${todayLabel(now)}`)),
  );

  const tabs = el("nt-segmented", { class: "tabs", value: tab, "aria-label": t.appName }) as HTMLElement & { value: string };
  const tabValues: Tab[] = ["timer", "plan", "analysis"];
  for (const value of tabValues) {
    const label = value === "timer" ? t.tabs.timer : value === "plan" ? t.tabs.plan : t.tabs.analysis;
    tabs.append(el("option", { value }, label));
  }
  tabs.addEventListener("change", () => {
    const next = tabs.value as Tab;
    if (next !== tab) ctx.goTab(next);
  });

  let body: HTMLElement;
  if (tab === "plan") body = renderPlanView(ctx, now);
  else if (tab === "analysis") body = renderAnalysisView(ctx, now);
  else body = renderTimerView(ctx, now);
  body.classList.add("tab-body");

  page.append(top, el("div", { class: "tabs-row" }, tabs), body);
  app.replaceChildren(page);
  scheduleMidnight();
}

// ---------------------------------------------------------------- the task menu item

function drawMenu(): void {
  if (!menuReady) return;
  dispose();
  const t = strings();
  const timer = store.timer;

  const statusLabel = timer.status === "running" ? t.timer.running : timer.status === "pending" ? t.timer.pending : t.timer.ready;
  const elapsed = timer.status === "running" ? Math.max(0, Date.now() - timer.startedAt) : timer.status === "pending" ? timer.endedAt - timer.startedAt : 0;
  const clockText = formatElapsed(elapsed);
  const clock = el("div", { class: "menu-clock" }, clockText);
  const activity = timer.status !== "idle" && timer.prefill ? timer.prefill.activity : timer.status === "idle" ? "" : t.untitledActivity;
  const sub =
    timer.status === "running"
      ? t.timer.runningHint(formatClockTime(timer.startedAt))
      : timer.status === "pending"
        ? t.timer.pendingHint
        : t.timer.readyHint;

  const view = el("div", { class: "menu-view" });
  view.append(
    el("div", { class: `menu-status state-${timer.status}` }, el("span", { class: "status-dot" }), el("span", {}, statusLabel)),
    clock,
    el("div", { class: "menu-activity" }, activity),
    el("div", { class: "menu-sub" }, sub),
  );

  const actions = el("div", { class: "actions" });
  let acting = false;
  if (timer.status === "running") {
    const finish = el("nt-button", { type: "button", onClick: () => void finishAndRecord() }, t.timer.stop);
    actions.append(finish);
  } else if (timer.status === "pending") {
    const record = el("nt-button", { type: "button", onClick: () => void recordNow() }, t.timer.record);
    actions.append(record);
  }
  const close = el("nt-button", { variant: "text", type: "button", onClick: () => void nt.ui.close() }, t.close);
  actions.append(close);
  view.append(actions);

  app.replaceChildren(view);

  async function showRecord(): Promise<void> {
    const refresh = async () => {
      try {
        await synchronize();
      } catch {
        /* keep the last state */
      }
      drawMenu();
    };
    await openRecordDialog(refresh, t.record.title);
    await nt.ui.close();
  }

  async function finishAndRecord(): Promise<void> {
    if (acting) return;
    acting = true;
    try {
      await stopTimer();
      await showRecord();
    } catch {
      await nt.ui.toast(t.saveFailed);
    } finally {
      acting = false;
    }
  }

  async function recordNow(): Promise<void> {
    if (acting) return;
    acting = true;
    try {
      await showRecord();
    } catch {
      await nt.ui.toast(t.saveFailed);
    } finally {
      acting = false;
    }
  }

  if (timer.status === "running") {
    const startedAt = timer.startedAt;
    const handle = setInterval(() => {
      const text = formatElapsed(Math.max(0, Date.now() - startedAt));
      if (clock.textContent !== text) clock.textContent = text;
    }, 250);
    onDispose(() => clearInterval(handle));
  }
}

async function bootMenu(): Promise<void> {
  try {
    await synchronize();
  } catch {
    drawFailure();
    return;
  }
  const t = strings();
  const taskId = nt.context.task;
  const task = taskId ? store.tasks.find((item) => item.id === taskId) : undefined;
  if (store.timer.status === "idle" && task) {
    try {
      await startTimer({ activity: task.title, category: preferredCategory(), taskId: task.id });
    } catch {
      await nt.ui.close();
      return;
    }
    await nt.ui.toast(t.todo.started(task.title));
    await nt.ui.close();
    return;
  }
  menuReady = true;
  drawMenu();
}

// ---------------------------------------------------------------- start

function boot(): void {
  app.replaceChildren(el("div", { class: "page boot" }, el("p", { class: "boot-text" }, strings().appName)));
  if (menuPlace) {
    void bootMenu();
    return;
  }
  void (async () => {
    try {
      await synchronize();
    } catch {
      drawFailure();
      return;
    }
    draw();
    nt.on("data", () => void reload());
    nt.on("context", () => draw());
  })();
}

if (menuPlace) {
  nt.on("context", () => {
    if (menuReady) drawMenu();
  });
  nt.on("data", () => void reload());
}
boot();
