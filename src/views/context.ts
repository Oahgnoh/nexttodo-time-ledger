/** What the three tabs of the page share while drawing. */

export type Tab = "timer" | "plan" | "analysis";

export interface AppView {
  readonly tab: Tab;
  /** Draws again, here and now, with the state already in memory. */
  redraw(): void;
  /** Reads everything again and draws. */
  refresh(): Promise<void>;
  /** Switches tab and draws it. */
  goTab(tab: Tab): void;
}
