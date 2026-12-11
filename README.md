# Hone

Aim analysis for aim trainers, as a Windows desktop app (Tauri). Hone records your mouse and the
targets while you play, then shows *how* you miss: overshoots, undershoots, late or early clicks,
tracking that falls behind or runs ahead, all on a replay with your mouse trail. It reads KovaaK's
stats folder to name recordings by scenario, convert movement to degrees, and rank you on
benchmarks. No account and no backend.

## Run it

```bash
npm install
npm run tauri dev     # run the desktop app with hot reload
npm test              # TypeScript unit tests (cargo test in src-tauri for Rust)
npm run tauri build   # build installers into src-tauri/target/release/bundle
```

`npm run dev` opens the same frontend in a normal browser: the web version below.

## Web version

Benchmarks and Analysis also run as a plain website, with no server code: everything is static
files, and each visitor's runs and benchmarks are stored in their own browser (IndexedDB). Nothing
is uploaded; the only requests leave for Google Sheets when importing or refreshing a benchmark.

```bash
npm run build         # type-checks and writes the static site to dist/
npx vite preview      # serve dist/ locally to check it
```

Host the contents of `dist/` on any static host (GitHub Pages, Netlify, Cloudflare Pages, an
nginx folder). Pages are addressed by `#/…` hashes, so no rewrite rules are needed. The build uses
absolute asset paths (`/assets/…`): to serve it from a subfolder such as
`https://user.github.io/hone/`, build with `npx vite build --base=/hone/`.

In the browser:

- **Stats folder**: Settings → Stats folder → Choose, or the folder button in the sidebar. Chrome and Edge
  remember the folder: after playing, press **Sync again** (the browser may ask once per visit to
  allow reading it). Firefox and Safari can't remember a folder, so Sync asks you to pick it again.
  Either way only new runs are imported. The browser can't watch the folder, so new runs come in
  only when you sync.
- **Desktop only**: aim capture, Recordings, replays and videos, Steam clips and the capture,
  video and storage settings. They need the Windows app, which records the screen and mouse.
- Data stays per browser and per site address: another browser, a private window or clearing the
  site's data starts empty.

Security: the build adds a Content-Security-Policy `<meta>` tag (only `self` and Google Sheets;
left out of the desktop build, which has its own in `tauri.conf.json`). Browser storage is shared
by everything on the same origin, so give Hone its own one (a custom domain or subdomain), not a
subfolder of a site that hosts other people's pages. On `user.github.io/hone`, any other project
under `user.github.io` could read visitors' Hone data. If the host can set headers, also send
`Content-Security-Policy: frame-ancestors 'none'` (a `<meta>` tag can't), so other sites can't
frame it.

## Desktop app

The app is a React frontend in [Tauri](https://tauri.app). The Rust layer (`src-tauri/src`)
handles the stats folder and aim capture:

- **Finds the stats folder** through Steam: the `SteamPath` registry value, then every
  library listed in `steamapps/libraryfolders.vdf`, so installs on other drives work too.
- **Watches the folder** and imports each run a moment after the challenge ends.
- Reads only `... Stats.csv` files inside that folder.

Runs are deduplicated by filename, so re-importing is safe and only new files are parsed. If
Steam can't find the folder, pick it yourself: Steam → right-click KovaaK's → Manage → Browse
local files → FPSAimTrainer → stats.

Requirements: [Rust](https://rustup.rs) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS (on Windows,
the Microsoft C++ Build Tools; WebView2 ships with Windows 10/11).

CI builds the Windows installer on every push to `main` or `dev`: open the workflow run
under **Actions** and download the `hone-windows` artifact.

## Benchmarks

The **Benchmarks** page imports a public benchmark spreadsheet (Viscose, Voltaic, …) from its
Google Sheets link. Every tab with a `Scenario` column becomes a benchmark: scenarios grouped by
category, one score threshold per rank, and your personal best ranked against them.

- Data comes from Google's `gviz` CSV endpoint, which allows cross-origin requests, so it works
  without a server. The rank names are fetched as a separate header row,
  because that export blanks text cells in mostly-numeric columns.
- Rank columns are the first run of named numeric columns after the scenario column. Named
  columns after a gap (e.g. "Viscose") are reference players' scores, not ranks.
- Sheet scenario names are matched to played ones ignoring case and extra spaces.
- The sheet must be shared as "Anyone with the link can view".
- **Current rank is calculated with the sheet's own formulas.** At import Hone also downloads
  the sheet as .xlsx (which keeps formulas), finds the cells where scores are entered and the
  cell that shows the rank (plus the overall energy cell, if any), and stores the formulas the
  rank depends on. Your PBs are written into those score cells and the rank cell is evaluated,
  so the result matches the sheet, including tags like "Complete", and follows formula
  changes after a Refresh.
  - Evaluation uses [HyperFormula](https://hyperformula.handsontable.com/) (GPL-3.0), with
    array arithmetic on. Before evaluating, Hone translates the export: Google's
    `__xludf.DUMMYFUNCTION("…")` wrappers are unwrapped to the original formula (or the
    sheet's last value for drawing functions and spilled ranges), `IMPORTRANGE` data is
    fetched from public sheets at import and inlined, and scientific notation / bare
    booleans are rewritten. `TRUNC`/`INT` snap floating-point noise (e.g. 799.9999999999 → 800).
  - If the layout isn't recognised or a formula can't be evaluated, Hone falls back to its
    built-in method (energy as in Voltaic, or the lowest rank across subcategories as in
    Viscose). The Current rank tile says which was used.
- The per-subcategory breakdown (radar, categories, Focus next) uses the built-in method,
  since sheets don't consistently calculate it.

## Analysis

The **Analysis** page rates you with the selected benchmark's **own method** (the same rules as
"Current rank" on the Benchmarks page):

- **Energy benchmarks** (the sheet lists energy per rank; coded from Voltaic's formulas): a score's
  energy is interpolated between rank thresholds, keeps growing past the top rank up to the next
  difficulty's first rank, and below the first rank starts from the previous difficulty's top
  energy. A subcategory is the whole-number best energy in it; your overall energy is the
  whole-number harmonic mean of the counted subcategories (Strafe doesn't count); your rank is
  the highest whose energy you meet.
- **Other benchmarks** (coded from Viscose's formulas): each subcategory is the best rank you've
  reached in it; your current rank is the lowest rank across subcategories.
- "Complete" is shown when every scenario, including uncounted ones, reaches your current rank.
- Rank thresholds, names, colours and energy values are read from the sheet (Refresh picks up
  changes); the calculation rules themselves are coded in `src/lib/rating.ts`.
- Either way a rank needs a score in every counted subcategory.
- Shows your current rank, strongest and weakest category, a skill radar (one axis per counted
  subcategory, rings in the sheet's rank colours), a category breakdown, and the three weakest
  subcategories with what to play next. Defaults to the benchmark tab you've played most.

Also on the Analysis page:

- **Progress trends / plateaus:** a robust (Theil–Sen) trend over each scenario's last 20 runs
  plus runs since the last PB → improving / steady / plateau / declining.
- **Sensitivity & FOV changes:** runs are split into periods of unchanged settings; for each
  change, every scenario played on both sides compares its first 10 runs after the change with
  what its last 10 runs before (and their trend) predicted.

## Aim analysis (Windows)

Stats files say how well you scored, not *how* you missed. The **Aim** page measures that from
recordings of your aim trainer: any trainer (KovaaK's, Aim Lab, Aimbeast, …), since it works from the
screen rather than the game's files.

- **Aim capture (opt-in, automatic):** once turned on, Hone captures your mouse and the targets (not video) while one of the configured programs is the
  focused window (games list with "Add from running programs"). A recording starts when targets
  appear and ends after 3 s without targets; KovaaK's recordings are linked to their run, which
  provides the scenario name, FOV and sensitivity.
- **Capture:** DXGI Desktop Duplication of the monitor the game is on (like OBS "Display
  Capture"), so it works while the game runs fullscreen with fullscreen optimisations (true
  exclusive fullscreen gives black frames, and Hone says so). Only the centre of the game area is
  copied, on the GPU, into a ring of small staging textures; detection reads every 2nd pixel at
  60 frames/s by default on a below-normal-priority thread and lowers the rate if it runs over
  budget. Mouse movement and left clicks come from Raw Input (the keyboard is never read). Nothing
  touches the game's memory.
- **Detection:** targets are found by colour (Auto, a picked colour, or White; set per game), as
  blobs that fill at least 40% of their box and aren't thinner than 1:5 (so pills and bodies
  count, not lines), and tracked between frames. White targets (bright and nearly unsaturated)
  are supported; Auto picks white when it outnumbers any single hue. Each target keeps its
  outline (its edge in 16 directions), so hits on tiles and bodies follow the real shape rather
  than a circle; "Show detections" in the replay draws them.
- **Hits:** a click counts as a hit when the crosshair, corrected for the mouse movement between
  the last frame and the click, is inside the target's outline (or within 1.1× its radius when it
  has none). A target that disappears within 150 ms of the click and stays gone also counts, with
  a little extra margin. When a recording is linked to a KovaaK's run with about the same number
  of shots (±15%), Hone calibrates its hits to the game's hit rate: the clicks closest to their
  target are the hits (this corrects targets that look bigger than they are because of glow).
  The recording page shows both counts.
- **Analysis (no AI; deterministic maths in `src/lib/aim`):** each miss is classified as
  overshoot, undershoot, early click, late click, off-axis or still, from the error at the click
  relative to the direction of the flick. Flicks get reaction time, flick time, peak speed,
  corrections and settle time; tracking gets time on target, lag/lead, jitter, horizontal vs
  vertical error, and, per frame, whether you are on the target, *behind* it (trailing along its
  movement) or *ahead* of it (shown as a strip under the replay). Overshoot and undershoot come in
  two groups, since they are different skills. *While tracking* (the target not dashing), each
  stretch off the target (150 ms or more) is typed by how you came off it: your crosshair moving
  away from the target means you went past it (overshoot), the target moving away from you means
  you didn't keep up (undershoot). After each *dash* (a sudden speed-up), the flick you make to
  catch it is judged where it ends: past the target, short of it, or landed; with reaction time
  and time to get back on. On the replay these colour the trail where they happened, with a tick
  on the timeline (hover for what it was, click to jump) and a caption while they play (drag it
  away from the game's own UI; double-click to reset), so nothing covers the target. Direction
  changes also get your reaction time and how far you carried on the old way. These need a known
  sensitivity.
  Errors are in degrees (from the FOV) and
  target radii; sensitivity comes from the run, the game's settings, or is estimated from how
  targets move with the mouse. Findings are written in plain language.
- **Replay:** a reconstruction from the recorded numbers: mouse movement integrated into view
  angles with the targets placed in the same space, a fading mouse trail shaded by speed, click
  markers by miss type (or tracking events), world/crosshair/whole-path views, 0.25–1× speed,
  frame stepping and jumping between misses. "Markers" can be turned off to see only the trail.
- **Steam video (optional, on by default):** aim capture doesn't record video. With *Steam → Settings → Game
  Recording → Record in background* on and the trainer launched through Steam, Hone copies the
  part of Steam's footage that matches each recording right after it ends (Steam deletes old
  footage). The replay then shows the real scenario, with the game's own crosshair, and the trail
  and markers drawn on top. Steam stores footage as fragmented-MP4 chunks (`gamerecordings/video/bg_*`); Hone
  joins the video chunks covering the recording (±1 s) into one MP4 in its app data folder
  (`aim-video/`), with timestamps moved to start at 0. Wall-clock timing comes from the chunks'
  file times (median over chunks); a *Sync* control shifts the video a frame at a time if it is
  off. The recording folder is found through the Steam install (it can be moved in Steam's
  settings; pick it in Hone if it isn't found). Steam's own files are never changed.
- **Pages:** the Aim home lists recordings grouped by scenario, with misses and shot grouping
  across all of them. Each scenario opens an aim profile: findings from the latest recording, a
  trend of its aim metrics (hit rate and overshoot/undershoot share for clicking; on target,
  behind/ahead and dash flicks landed for tracking) with the KovaaK's score as a faint line, the
  miss breakdown, and every recording. Benchmark and Analysis scenario links open this page.
- **Storage:** screen frames are analysed in memory and discarded. Recordings (target positions,
  mouse movement, clicks; about 150–400 KB per minute) and their summaries are kept in the app's
  local database; video copies go to `aim-video/` in the app data folder, or a folder you pick
  (existing videos are moved there). Cleanup rules remove the replay and video of the oldest
  recordings past an age (30 days by default), a storage limit in GB, or a number of recordings;
  findings stay. Recordings marked **Keep** are never removed and don't count toward the limits.
  The rules apply after you press Apply, which says how many replays would go. Nothing is
  uploaded. Steam's own background recording has its own size limit in Steam's settings.
- "Save debug frames" writes a few captured crops with the detections to the app data folder, for
  checking detection on a new game.

## Privacy

Settings shows a highlighted note wherever Hone reads, keeps or sends something:

- **Aim capture** reads the screen of the game's monitor only while a listed game is focused. Frames are analysed in memory and discarded; only target positions, mouse movement and left clicks are kept, locally. The keyboard is never read.
- **Steam video** copies are real video of the game, so anything on screen (overlays, notifications, chat) is in them. They stay local until the cleanup rules or you delete them.
- **Save debug frames** writes screenshots of the captured area to the app data folder.
- **Benchmarks** download the sheet from Google (import and Refresh); nothing about your runs is sent.
- The **stats folder** is only read, locally. Nothing is uploaded anywhere; Hone has no server.

## Themes

Settings → Appearance has Light, Dark and System (follows Windows), plus themes you import. A theme
sets the colour variables the app is drawn with (`src/index.css`):

```json
{
  "name": "Crimson",
  "mode": "dark",
  "tokens": { "bg": "#0d1017", "surface": "#141923", "accent": "#ff4d6d", "miss-1": "#4da3ff" }
}
```

- **Export current** saves the active theme as JSON with every token, as a template.
- A `.css` file works too: Hone reads its `--name: value;` declarations and ignores the rest. The
  CSS itself is never loaded, so a theme can only change colours (and `radius`), not the layout.
- Unknown names and invalid colours are dropped; missing tokens come from Light or Dark (`mode`,
  or guessed from `bg`). Tokens: surfaces (`bg`, `surface`, `surface-2`, `surface-3`), lines
  (`border`, `border-strong`), text (`ink`, `ink-2`, `ink-3`), `accent`, `accent-ink`,
  `accent-soft`, `ring`, `radius`, states (`good`, `bad`, `warn`), chart series (`series-1..3`)
  and miss types (`miss-1..6`: overshoot, undershoot, early, late, off-axis, still).

## Project layout

| Path | What it does |
| --- | --- |
| `src/lib/types.ts` | `Run` data model |
| `src/lib/parser.ts` | Filename + CSV parser (kill log, weapon table, `Key:,Value` section) |
| `src/lib/stats.ts` | Scenario summaries, PB detection, session grouping |
| `src/lib/db.ts` | Dexie (IndexedDB) schema |
| `src/lib/importer.ts` | Imports new stats files, deduplicated by name |
| `src/lib/insights.ts` | Trends/plateaus, settings periods and changes |
| `src/lib/sheetFormulas.ts` | .xlsx reader, formula translation, HyperFormula evaluation, discovery of score/rank cells |
| `src/lib/sheetRank.ts` | Current rank from sheet formulas with built-in fallback |
| `src/lib/rating.ts` | Ladder-based scenario / subcategory / category ratings |
| `src/lib/benchmark.ts` | Benchmark sheet import, parsing and rank calculation |
| `src/lib/desktop.ts` | Desktop bridge: folder detection, sync and live watching |
| `src/components/ui/` | Components (Button, Select, Switch, Card, Dialog, …) on Radix primitives and Tailwind; `#/ui` shows them all in `npm run dev` |
| `src/components/shell/`, `settings/` | Sidebar, Settings page and its tabs |
| `src/lib/theme.ts` | Built-in and imported themes |
| `src/components/` | Benchmarks and Analysis pages |
| `src-tauri/src/steam.rs` | Steam library / stats folder detection |
| `src-tauri/src/stats.rs` | Listing, reading and watching stats files |
| `src-tauri/src/aim/` | Aim capture: colour detection and tracking, frame buffer, Windows focus/capture/raw input, Steam Game Recording clips |
| `src/lib/aim/` | Recordings: splitting, units, miss/flick/tracking analysis, replay, storage, capture service |
| `src/components/aim/` | Aim home (recordings by scenario), scenario aim profile, recording page with replay, settings, header status |

### Parsing notes

- The date comes from the filename (`<Scenario> - Challenge - YYYY.MM.DD-HH.MM.SS Stats.csv`), in local time.
- Accuracy is `Hit Count / (Hit Count + Miss Count)`, falling back to the weapon table.
- Scores use different rules per scenario, so they are only compared within a scenario.
- `avgTtk` is `null` for scenarios without kills (tracking).
- `sensCm360` is `null` when the run used a sens scale other than cm/360; the raw
  `sensScale`/`horizSens`/`dpi` are kept so these can be converted later.

The CSVs in `src/lib/__fixtures__` are hand-written to match the game 3.9.3 format.
Dropping real exported files in there and adding cases is the best way to harden the parser.

## Roadmap

- [x] **v1 – Tracker:** import, scenario list with PBs and play counts, score/accuracy charts with rolling average, sessions
- [x] **v2 – Analysis:** scenario categories, per-category rating, skill radar, accuracy vs TTK, sens/FOV impact, plateau detection
- [x] **v3 – Recommendations:** weakest-category suggestions, routines, warm-up detection, optional LLM coach
- [x] **v4 – Aim first:** Aim is the home page with a per-scenario aim profile; the score pages, Train, Coach and the web version were removed
- [ ] Optional: global comparison via the unofficial KovaaK's leaderboard endpoints (undocumented, may break)
- [x] Tauri desktop app that auto-detects and watches the stats folder
- [x] Aim analysis from screen capture: miss types, flicks, tracking, replays (Windows)

## Credits

Built with help from [Claude Code](https://claude.com/claude-code), Anthropic's AI coding assistant.

## License

Hone is free software, licensed under the [GNU General Public License v3.0](LICENSE)
(GPL-3.0-only). You can use, study, share and modify it; if you distribute it or a modified
version, you must do so under the same license with the source code available.

It builds on [HyperFormula](https://github.com/handsontable/hyperformula) (GPL-3.0), plus
MIT-licensed libraries including React, Vite, Dexie, PapaParse, Recharts, fflate and Tauri.
