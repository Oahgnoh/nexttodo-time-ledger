# Time ledger

[中文](README.md)

Keep time the way Lyubishchev did: start the clock, say what you just did when you stop; put the week's and month's plans and deadlines in the plan tab; then look back at where the time went — today, this week, this month, or any range of days. The idea is ported from [Tally](https://github.com/miaobianzhang/tally); everything on screen uses [NextTodo](https://github.com/JunieXD/NextTodo)'s own components, theme tokens and card/row styles.

- **Timer**: one big button to start, press it again to stop; name the stretch and pick a category to log it. A stretch you forgot to stop waits until you come back — nothing is lost, and it can be discarded. While it runs, the strip at the top of Next and in the tray offers to stop and log it right away.
- **Start from a plan or a task**: tap an open plan, or choose "Time this" in any task's menu, and the timer starts with its name and category; the entry is still about that same thing.
- **Plans**: weekly plans, monthly plans and deadlines as three cards. Weeks and months can be stepped through, jumped to from the middle button and brought back with one tap; deadlines read "Due today", "Due in 3 days" or "N days overdue". Done items are ticked, struck through and sink to the bottom, and can be deleted. Settings lets you hide a section or change the order of the three.
- **Today**: total time and the study/work share, a ring by activity (tap a legend row or an arc to highlight it) and a timeline placed by real clock time; tap a block on the timeline to inspect that stretch, rename it or change its category.
- **Week / Month**: totals, daily average, focus share, a category ring, stacked bars and trend lines by day (dashed for all activities, solid for study + work — sleep and commuting would otherwise drown it out), and the week's timeline. Month charts can show a 7 / 14 / 30 day window, scroll sideways and jump back to "Latest".
- **Custom range**: pick any start and end date (up to 5 years); the rest is the same as the month view.
- **Categories**: Work, Study, Rest, Exercise, Life and Other out of the box. Rename, recolour, pick an icon, reorder, mark whether it counts as study/work, put away and restore, or delete. Records of a put-away category are kept.
- **Calendar marks**: when on, each day's total (e.g. `2.5h`) is written under the date in NextTodo's calendar.
- **Backup**: export and import JSON in the same shape as Tally's backups (schemaVersion 2) — each app reads the other's. A CSV of entries with a BOM (safe against spreadsheet formulas) is also available. Import merges by `originalId`, the newer `updatedAt` winning. Data syncs with your NextTodo account; keep exported files safe yourself.

## Install

Paste this repository's address in NextTodo's Settings → Plugins → Add plugin, or install `dist/time-ledger-<version>.zip` from a file (a copy of `dist/plugin.zip`). Needs plugin API 1.2 or newer.

## Development

Requires Node.js 22.12 or newer.

| Command | What it does |
|---|---|
| `npm run dev` | Rebuilds on change and serves `http://127.0.0.1:5174` for NextTodo's developer mode |
| `npm run build` | Type-checks and writes `dist/plugin.zip` plus the versioned `dist/time-ledger-<version>.zip` |
| `npm run check` | Checks the package; with `-- --strict` even a style slip fails |

Source lives in `src/`: `shared/` holds the model and storage (`store.ts`), statistics (`analytics.ts`, `timeline.ts`), dates and formatting, backup merge (`backup.ts`), calendar marks and copy (`i18n.ts`); `ui/` holds the legend, charts, donut, timeline and layout; `views/` the three tabs; `dialogs/` the record, plan, plan settings, category, range and day dialogs; `panel.ts` the strip in Next and the tray; `settings-page.ts` the settings page; `main.ts` the page entry and the task menu item.

Time entries are kept in the plugin's own hidden folder as completed tasks (the title is the activity, `description` carries the start time and category); plans live in three editable folders. That way NextTodo's search, sync and backups carry them too.

## Release

1. Bump `version` in `plugin.json`, commit, and keep `package-lock.json` committed.
2. Tag and push; the tag message is the release note: `git tag -a v1.0.1 -m "…"`, `git push origin v1.0.1`.
3. GitHub Actions checks and publishes a Release with `plugin.zip`.

## Credits

- [Tally](https://github.com/miaobianzhang/tally) for the timer, plan and analysis ideas.
- [NextTodo](https://github.com/JunieXD/NextTodo) and its [plugin template](https://github.com/JunieXD/nexttodo-plugin-template) for the host, components and tooling.
