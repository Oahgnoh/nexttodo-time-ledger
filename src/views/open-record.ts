/** Opens the record dialog for the pending stretch and tells how it ended. */

import { formatDuration } from "../shared/format";
import { strings } from "../shared/i18n";
import { store } from "../shared/store";

/** `refresh` reads the data again (the dialog saved or discarded); the toast is shown once it has. */
export async function openRecordDialog(refresh: () => Promise<unknown>, title: string): Promise<void> {
  const t = strings();
  const res = await nt.ui.dialog("record", { title });
  let savedId: string | undefined;
  if (res && typeof res === "object" && !Array.isArray(res)) {
    if (res.saved === true) savedId = typeof res.id === "string" ? res.id : "";
    else if (res.discarded === true) await nt.ui.toast(t.record.discarded);
  }
  await refresh();
  if (savedId !== undefined) {
    const session = savedId ? store.sessions.get(savedId) : undefined;
    await nt.ui.toast(session ? t.record.saved(formatDuration(session.endedAt - session.startedAt)) : t.saved);
  }
}
