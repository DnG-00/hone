# Hone

A KovaaK's aim trainer tracker. It reads your stats folder and shows personal bests,
score trends and sessions. Runs as a **desktop app** (Tauri) that finds the folder and
imports new runs automatically, or as a **web app** in the browser. No account and no backend.

## Run it

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # parser and stats unit tests (cargo test in src-tauri for Rust)
npm run build
```

## Desktop app

The desktop app wraps the same frontend in [Tauri](https://tauri.app). A small Rust layer
(`src-tauri/src`) does what a browser can't:

- **Finds the stats folder** through Steam: the `SteamPath` registry value, then every
  library listed in `steamapps/libraryfolders.vdf`, so installs on other drives work too.
- **Watches the folder** and imports each run a moment after the challenge ends.
- Reads only `... Stats.csv` files inside that folder.

Parsing, stats and storage are the shared TypeScript code.

```bash
npm run tauri dev     # run the desktop app with hot reload
npm run tauri build   # build installers into src-tauri/target/release/bundle
```

Requirements: [Rust](https://rustup.rs) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your OS (on Windows,
the Microsoft C++ Build Tools; WebView2 ships with Windows 10/11).

CI builds the Windows installer on every push to `main` or `dev`: open the workflow run
under **Actions** and download the `hone-windows` artifact.

## Importing runs (web app)

KovaaK's writes one CSV per finished run to

```
C:\Program Files (x86)\Steam\steamapps\common\FPSAimTrainer\FPSAimTrainer\stats
```

(Steam → right-click KovaaK's → Manage → Browse local files → FPSAimTrainer → stats.)

- **Chrome / Edge:** "Choose stats folder" uses the File System Access API. The folder
  handle is saved in IndexedDB, so after each session you only press **Sync**.
- **Any browser:** "Upload folder" (`<input webkitdirectory>`) reads the folder once.

Runs are deduplicated by filename, so re-importing is safe and only new files are parsed.

## Benchmarks

The **Benchmarks** page imports a public benchmark spreadsheet (Viscose, Voltaic, …) from its
Google Sheets link. Every tab with a `Scenario` column becomes a benchmark: scenarios grouped by
category, one score threshold per rank, and your personal best ranked against them.

- Data comes from Google's `gviz` CSV endpoint, which allows cross-origin requests, so it works
  in the browser and in the desktop app. The rank names are fetched as a separate header row,
  because that export blanks text cells in mostly-numeric columns.
- Rank columns are the first run of named numeric columns after the scenario column. Named
  columns after a gap (e.g. "Viscose") are reference players' scores, not ranks.
- Sheet scenario names are matched to played ones ignoring case and extra spaces.
- The sheet must be shared as "Anyone with the link can view".

## Analysis

The **Analysis** page rates you against a benchmark's rank thresholds:

- Each scenario is placed on the rank ladder: reaching the first rank = 1, the top rank = number of
  ranks, with progress towards the next rank in between (below the first rank: the fraction of
  its threshold).
- A subcategory counts its best scenario; categories and the overall rating average their
  subcategories, with unplayed ones counting as 0.
- Shows a skill radar (one axis per subcategory), category ratings, and the three weakest areas
  with what to play next. Defaults to the benchmark tab you've played most.

This is a generic rating; benchmarks with their own scoring (e.g. Voltaic energy, or Strafe
scenarios that don't count) may rank you differently.

## Project layout

| Path | What it does |
| --- | --- |
| `src/lib/types.ts` | `Run` data model |
| `src/lib/parser.ts` | Filename + CSV parser (kill log, weapon table, `Key:,Value` section) |
| `src/lib/stats.ts` | Scenario summaries, rolling average, PB detection, session grouping |
| `src/lib/db.ts` | Dexie (IndexedDB) schema |
| `src/lib/importer.ts` | Folder upload and File System Access sync |
| `src/lib/rating.ts` | Ladder-based scenario / subcategory / category ratings |
| `src/lib/categories.ts` | Maps played scenarios to benchmark categories |
| `src/lib/benchmark.ts` | Benchmark sheet import, parsing and rank calculation |
| `src/lib/desktop.ts` | Desktop bridge: folder detection, sync and live watching |
| `src/components/` | Scenario list, scenario detail with charts, sessions |
| `src-tauri/src/steam.rs` | Steam library / stats folder detection |
| `src-tauri/src/stats.rs` | Listing, reading and watching stats files |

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
- [ ] **v2 – Analysis:** ~~scenario categories, per-category rating, skill radar~~ (done), accuracy vs TTK, sens/FOV impact, plateau detection
- [ ] **v3 – Recommendations:** weakest-category suggestions, routines, warm-up detection, optional LLM coach
- [x] Tauri desktop app that auto-detects and watches the stats folder

## Credits

Built with help from [Claude Code](https://claude.com/claude-code), Anthropic's AI coding assistant.
