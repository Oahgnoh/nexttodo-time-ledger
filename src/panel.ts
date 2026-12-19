/** The panel at the top of 接下来 and in the tray: the timer while it runs, or a stretch waiting to be recorded. */

import "./styles.css";
import { formatElapsed } from "./shared/format";
import { strings } from "./shared/i18n";
import { stopTimer, store, synchronize } from "./shared/store";
import { el } from "./ui/dom";
import { openRecordDialog } from "./views/open-record";

const host = document.querySelector<HTMLElement>("#panel")!;

let ready = false;
let acting = false;
let clockEl: HTMLElement | null = null;

function tick(): void {
  const timer = store.timer;
  if (timer.status !== "running" || !clockEl) return;
  const text = formatElapsed(Math.max(0, Date.now() - timer.startedAt));
  if (clockEl.textContent !== text) clockEl.textContent = text;
}

async function refresh(): Promise<void> {
  try {
    await synchronize();
    ready = true;
  } catch {
    /* keep what is shown; the next change tries again */
  }
  draw();
}

function draw(): void {
  if (!ready) return;
  const t = strings();
  const timer = store.timer;
  if (timer.status === "idle") {
    host.replaceChildren();
    clockEl = null;
    return;
  }

  const elapsed = timer.status === "running" ? Math.max(0, Date.now() - timer.startedAt) : timer.endedAt - timer.startedAt;
  const clock = el("span", { class: "panel-clock" }, formatElapsed(elapsed));
  const primaryLabel = timer.status === "running" ? t.timer.stop : t.timer.record;
  const primary = el("nt-button", { variant: "tonal", type: "button", onClick: () => void onPrimary() }, primaryLabel);

  const row = el(
    "div",
    { class: `panel-row state-${timer.status}` },
    el("span", { class: "status-dot" }),
    el("span", { class: "panel-status" }, timer.status === "running" ? t.timer.running : t.timer.pending),
    clock,
    el("span", { class: "panel-activity" }, timer.prefill?.activity || t.untitledActivity),
    el("div", { class: "panel-actions" }, primary),
  );
  host.replaceChildren(row);
  clockEl = clock;

  async function onPrimary(): Promise<void> {
    if (acting) return;
    const current = store.timer;
    if (current.status === "idle") return;
    acting = true;
    try {
      if (current.status === "running") {
        await stopTimer();
        await refresh();
      }
      await openRecordDialog(refresh, t.record.title);
    } catch {
      await nt.ui.toast(t.saveFailed);
    } finally {
      acting = false;
    }
  }
}

async function init(): Promise<void> {
  // Listeners go on even when the first read fails, so the next change brings the panel back.
  nt.on("data", () => void refresh());
  nt.on("context", () => draw());
  setInterval(tick, 250);
  try {
    await synchronize();
  } catch {
    return;
  }
  ready = true;
  draw();
}

void init();
