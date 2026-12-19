/** The record dialog: names the stretch that just stopped, or edits one activity's name and category. */

import "../styles.css";
import { dayStart } from "../shared/date";
import { formatClockTime, formatDuration } from "../shared/format";
import { strings } from "../shared/i18n";
import { discardPending, preferredCategory, savePending, store, synchronize, updateSession } from "../shared/store";
import type { CategoryId, Session } from "../shared/types";
import { el, icon } from "../ui/dom";
import { categoryChips } from "../ui/widgets";

const root = document.querySelector<HTMLElement>("#dialog")!;
const args = (nt.context.args ?? {}) as { id?: string };

let ready = false;
let editing: Session | null = null;
let busy = false;
const state = { activity: "", category: "other" as CategoryId };

interface Stretch {
  startedAt: number;
  endedAt: number;
  fromPlan: boolean;
  fromTask: boolean;
}

/** The stretch being recorded: the pending timer, or the session being edited. */
function stretch(): Stretch | null {
  if (editing) return { startedAt: editing.startedAt, endedAt: editing.endedAt, fromPlan: false, fromTask: false };
  const timer = store.timer;
  if (timer.status !== "pending") return null;
  return {
    startedAt: timer.startedAt,
    endedAt: timer.endedAt,
    fromPlan: !!timer.prefill?.planId,
    fromTask: !!timer.prefill?.taskId && !timer.prefill?.planId,
  };
}

function draw(): void {
  if (!ready) return;
  const t = strings();
  const data = stretch();
  if (!data) return;
  const crosses = dayStart(data.startedAt) !== dayStart(data.endedAt);
  // A redraw (language or theme change) keeps the caret where the user was typing.
  const previous = root.querySelector<HTMLInputElement>("#activity");
  const typing = previous !== null && document.activeElement === previous;
  const caretStart = typing ? previous.selectionStart : null;
  const caretEnd = typing ? previous.selectionEnd : null;

  const input = el("input", {
    id: "activity",
    type: "text",
    maxlength: 120,
    value: state.activity,
    autocomplete: "off",
    enterkeyhint: "done",
    placeholder: t.record.activityPlaceholder,
    "aria-label": t.record.activityLabel,
  }) as HTMLInputElement;
  input.value = state.activity;

  const catsHost = el("div", { class: "chips-host" });
  const paintChips = () => {
    catsHost.replaceChildren(
      categoryChips(state.category, (id) => {
        state.category = id;
        paintChips();
        input.focus();
      }),
    );
  };

  const save = el(
    "nt-button",
    { id: "save", type: "button", disabled: state.activity.trim().length === 0 || busy, onClick: () => void onSave() },
    t.save,
  );

  const paintSave = () => {
    save.toggleAttribute("disabled", state.activity.trim().length === 0 || busy);
  };

  input.addEventListener("input", () => {
    state.activity = input.value;
    paintSave();
  });
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    void onSave();
  });

  const view = el("div", { class: "dlg" });
  view.append(el("p", { class: "dlg-sub" }, t.record.subtitle(formatDuration(data.endedAt - data.startedAt), formatClockTime(data.startedAt), formatClockTime(data.endedAt))));

  if (!editing && (data.fromPlan || data.fromTask)) {
    view.append(el("p", { class: "dlg-hint dlg-hint-row" }, icon(data.fromPlan ? "flag" : "list", 15), el("span", {}, data.fromPlan ? t.record.planHint : t.record.taskHint)));
  }

  const field = el("label", { class: "field" }, el("span", {}, t.record.activityLabel), input);
  view.append(field);
  view.append(el("div", { class: "field" }, el("span", {}, t.record.categoryLabel), catsHost));
  if (crosses) view.append(el("p", { class: "dlg-hint" }, t.record.crossMidnight));

  const actions = el("div", { class: "actions" });
  if (editing) {
    const cancel = el("nt-button", { variant: "text", type: "button", onClick: () => void nt.ui.close() }, t.cancel);
    cancel.classList.add("lead");
    actions.append(cancel, save);
  } else {
    const discard = el("nt-button", { variant: "danger", type: "button", onClick: () => void onDiscard() }, t.discard);
    actions.append(discard, save);
  }
  view.append(actions);

  root.replaceChildren(view);
  paintChips();
  if (!previous || typing) {
    input.focus();
    const start = Math.min(caretStart ?? input.value.length, input.value.length);
    const end = Math.min(caretEnd ?? input.value.length, input.value.length);
    input.setSelectionRange(start, end);
  }

  async function onSave(): Promise<void> {
    if (busy) return;
    const activity = state.activity.trim();
    if (!activity) {
      input.focus();
      await nt.ui.toast(t.record.inactivity);
      return;
    }
    busy = true;
    paintSave();
    try {
      if (editing) {
        await updateSession({ id: editing.id, activity, category: state.category, startedAt: editing.startedAt, originalId: editing.originalId });
        await nt.ui.close({ saved: true, id: editing.id });
      } else {
        const session = await savePending(activity, state.category);
        await nt.ui.close({ saved: true, id: session.id });
      }
    } catch {
      busy = false;
      paintSave();
      await nt.ui.toast(t.saveFailed);
    }
  }

  async function onDiscard(): Promise<void> {
    if (busy) return;
    const ok = await nt.ui.confirm(`${t.record.discardConfirmTitle}\n${t.record.discardConfirmBody}`);
    if (!ok) return;
    busy = true;
    paintSave();
    try {
      await discardPending();
      await nt.ui.close({ discarded: true });
    } catch {
      busy = false;
      paintSave();
      await nt.ui.toast(t.saveFailed);
    }
  }
}

async function init(): Promise<void> {
  try {
    await synchronize();
  } catch {
    await nt.ui.toast(strings().loadFailed);
    await nt.ui.close();
    return;
  }
  if (typeof args.id === "string" && args.id) {
    const session = store.sessions.get(args.id);
    if (!session) {
      await nt.ui.close();
      return;
    }
    editing = session;
    state.activity = session.activity;
    state.category = session.category;
  } else {
    const timer = store.timer;
    if (timer.status !== "pending") {
      await nt.ui.close();
      return;
    }
    state.activity = timer.prefill?.activity ?? "";
    state.category = preferredCategory(timer.prefill?.category);
  }
  ready = true;
  draw();
  nt.on("context", () => draw());
}

void init();
