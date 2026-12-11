<div align="center">

# Hone
Web: http://hone.dng-00.com

Desktop App: https://github.com/DnG-00/hone/releases

## Benchmark tracking and aim analysis for KovaaK's

Hone tracks your KovaaK's scores against benchmarks imported from Google Sheets, such as Viscose's benchmarks, so you no longer have to type every score in by hand. Hone can also analyse your aim, if you want it to. Turn on Aim capture, and it records your mouse movement during each scenario to show where you missed. Turn on Steam's background recording as well, and Hone draws your mouse movement over the game footage, so you can see exactly where your aim went wrong.

</div>

## What Hone does

<img src="docs/images/replay-flick.gif" alt="A replay of a KovaaK's run in Hone: the mouse trail is drawn over the game footage, and a caption names a flick that overshot the next target" width="100%">

- **[See why you miss](#see-why-you-miss):** every miss sorted by cause: overshoot, undershoot, early or late click.
- **[Replays](#replays-with-your-real-footage):** your mouse trail and shots drawn over your game footage.
- **[Recordings](#every-recording-organised):** every run saved by scenario, with cleanup and compression built in.
- **[Benchmarks](#benchmarks-ranked-the-way-the-sheet-ranks-them):** your PBs ranked with the sheet's own formulas.
- **[Skill analysis](#skill-analysis):** strengths, weaknesses, plateaus and what to play next.

### See why you miss

Score and accuracy say *that* you missed. Hone records your mouse and the targets while you play, and sorts every miss by its cause:

- **Overshoot:** you flicked past the target.
- **Undershoot:** you stopped short of it.
- **Early click:** you clicked before reaching it.
- **Late click:** you clicked after leaving it.
- **Off-axis:** your flick went in the wrong direction.

For tracking, Hone shows how much of the time you were on the target, behind it or ahead of it. The Advice card turns your last two weeks of runs into a few concrete tips. Each tip shows the numbers it's based on and links to a clip of the habit.

<img src="docs/images/aim.png" alt="Hone's Aim page: a breakdown of misses by type, a shot-grouping chart, and an Advice card with a video clip" width="100%">

### Replays with your real footage

Every recording can be replayed frame by frame. Hone draws a mouse trail shaded by speed, and marks every shot by miss type. Clicking a tick on the timeline jumps to that shot.

If Steam's background recording is on, the replay plays your actual game footage with the trail drawn on top. You can also download it as an MP4.

<img src="docs/images/replay-click.gif" alt="A clicking scenario replayed in Hone: the mouse trail flicks between targets, and each shot is marked green for a hit" width="100%">

### Organised recordings

Recordings are grouped by scenario and linked to their KovaaK's run, so each one has its scenario name, FOV, sensitivity and score.

Press **Keep** on a recording to keep it from auto-deletion. You can choose how the rest are managed in Settings:

| Setting | What it does | Default |
| --- | --- | --- |
| **Keep PB recordings automatically** | Keeps the recording of each scenario's best score until you beat it: for benchmark scenarios, all scenarios, or off | Benchmark scenarios |
| **Remove after** | Removes the replay and video of recordings older than this. Their findings stay | 30 days |
| **Storage limit** | Removes the oldest replays and videos once they take up more than this | No limit |
| **Keep only the newest** | Keeps replays and videos for only this many recordings | No limit |
| **Delete unfinished KovaaK's attempts** | Deletes recordings of attempts you restarted or quit, which have no score | On |
| **Use Steam's background recording as replay video** | Copies the game footage of each recording from Steam | On |
| **Compress videos** | Shrinks videos in the background while you're not playing, often to about an eighth of their size: Medium (smallest), High, or Off | Medium |

Kept recordings are never removed, and don't count toward the limits.

<p>
<img src="docs/images/recordings.png" alt="Hone's Recordings page: recordings grouped by scenario" width="49%">
<img src="docs/images/recording.png" alt="A recording in Hone: the run's settings, findings, stats, and the replay with game footage" width="49%">
</p>

### Benchmarks, ranked the way the sheet ranks them

Paste the link to any public benchmark spreadsheet, such as Viscose or Voltaic. Hone ranks your personal bests against it. Your current rank is calculated with the spreadsheet's own formulas, so it matches what the sheet would show, tags like "Complete" included.

The page also shows the scores you need for the next rank, and which subcategories are holding you back.

<img src="docs/images/benchmarks.png" alt="Hone's Benchmarks page: the current rank, counts per rank, and each scenario's personal best against the rank thresholds" width="100%">

### Skill analysis

The Analysis page shows where you're strong and weak on a benchmark: a skill radar, ratings by category and subcategory, and what to play next. It also has:

- **Progress trends:** whether each scenario is improving, steady, on a plateau or declining.
- **Settings changes:** how changing your sensitivity or FOV affected your scores.

<img src="docs/images/analysis.png" alt="Hone's Analysis page: current rank, strongest and weakest category, a skill radar in the benchmark's rank colours, and category breakdowns" width="100%">

## Web version vs desktop app

Benchmark tracking also runs as a website. Aim capture needs the Windows app, which reads the screen and mouse while you play.

| | Web version | Desktop app (Windows) |
| --- | :---: | :---: |
| **Benchmarks:** import sheets, rank with the sheet's formulas | ✅ | ✅ |
| **Analysis:** skill radar, categories, what to play next | ✅ | ✅ |
| **Trends and plateaus, sensitivity/FOV changes** | ✅ | ✅ |
| **Themes** (built in and imported) | ✅ | ✅ |
| **Reading your KovaaK's stats** | You pick the folder and press Sync after playing | Found through Steam; new runs come in as you play |
| **Aim capture:** mouse and targets while you play | — | ✅ |
| **Why you miss, shot grouping, Advice** | — | ✅ |
| **Replays** with trail, shot markers and miss captions | — | ✅ |
| **Steam game footage** in replays, MP4 export | — | ✅ |
| **Recordings:** keep, auto-keep PBs, cleanup, compression | — | ✅ |
| **Install** | None: open the page | Windows installer |
| **Where your data is kept** | That browser's storage, for that site | The app's local database, and a video folder you choose |
| **Uploaded anywhere** | No | No |

In the browser, Chrome and Edge remember the stats folder between visits.
Other browsers require you to pick it again each time you sync.

## Getting started

**Desktop app**
1. Start Hone. It finds KovaaK's stats folder through Steam. If it doesn't, pick the folder: Steam → right-click KovaaK's → Manage → Browse local files → `FPSAimTrainer/stats`.
2. Turn on **Aim capture** in the sidebar.
3. For replays with game footage, turn on *Steam → Settings → Game Recording → Record in background*, and launch KovaaK's through Steam.
4. Play. Each run shows up in Recordings when it ends.

**Web version**
1. Open the [site](http://hone.dng-00.com).
2. Choose your stats folder.
3. Add a benchmark from its Google Sheets link.

## Privacy

Hone has no server, and nothing about your runs leaves your PC. Settings shows a highlighted note wherever Hone reads, keeps or sends something.

- **Aim capture** reads the screen of the game's monitor, only while KovaaK's is the focused window. Frames are analysed in memory and thrown away. Only target positions, mouse movement and left clicks are kept, locally. The keyboard is never read, and nothing touches the game's memory.
- **Steam video** copies are real video of the game, so anything on screen is in them: overlays, notifications, chat. They stay on your PC until the cleanup rules remove them or you delete them.
- **Benchmarks** are downloaded from Google when you import or refresh one. Nothing about your runs is sent.
- The **stats folder** is only read, locally. Hone checks that a folder or file you pick is what it expects before reading it.

## How it works

<details>
<summary><b>Aim capture and analysis</b></summary>

- **Capture:** Hone uses DXGI Desktop Duplication of the monitor the game is on, like OBS's "Display Capture". This works while the game runs fullscreen with fullscreen optimisations.
  - Only the centre of the game area (its size is set in Settings) is copied, on the GPU, into a ring of small staging textures.
  - Detection reads every 2nd pixel at 60 frames/s by default, on a below-normal-priority thread. It lowers the rate if it runs over budget.
  - Mouse movement and left clicks come from Raw Input.
- **Recordings:** Each recording is linked to its KovaaK's run, which gives the scenario name, FOV and sensitivity.
- **Detection:** Targets are found by colour (Auto, a picked colour, or White) as blobs that fill at least 40% of their box, and are tracked between frames. Each target keeps its outline (its edge in 16 directions), so hits on tiles and bodies follow the real shape rather than a circle.
- **Hits:** A click counts as a hit when the crosshair is inside the target's outline. The crosshair position is corrected for the mouse movement between the last frame and the click. A target that disappears within 150 ms of the click also counts.
  - When the recording has about the same number of shots as its KovaaK's run (±15%), Hone matches the game's hit count: the clicks closest to their target are the hits.
- **Analysis:**
  - Each miss is classified from the error at the click, relative to the direction of the flick.
  - Flicks get reaction time, flick time, peak speed, corrections and settle time.
  - Tracking gets time on target, lag or lead, jitter, and horizontal versus vertical error. Every frame is marked as on the target, behind it or ahead of it.
  - After each dash (a sudden speed-up of the target), the flick to catch it is judged where it ends: past the target, short of it, or landed.
  - Errors are in degrees (from the FOV) and in target radii.
- **Steam video:** Steam stores its background recording as fragmented-MP4 chunks. Right after a recording ends, Hone joins the chunks that cover it into one MP4 in its video folder. Steam deletes old footage, so the copy has to be made then.
  - The delay between Steam's footage and Hone's recording is learned per PC, from the recordings themselves.
  - Steam's own files are never changed.
- **Storage:** a recording takes about 150–400 KB per minute.
  - Cleanup rules remove the replay and video of the oldest recordings past an age, a size limit or a number of recordings. Their findings stay.
  - Recordings you keep are never removed.
  - Videos are re-encoded to H.264 in the background, at least 60 s after you stop playing. Compressing stops as soon as KovaaK's is focused again.

</details>

<details>
<summary><b>Benchmarks and ranks</b></summary>

- Hone reads a public benchmark sheet through Google's `gviz` CSV endpoint, which allows cross-origin requests, so no server is needed. The sheet must be shared as "Anyone with the link can view".
- Every tab with a `Scenario` column becomes a benchmark: scenarios grouped by category, with one score threshold per rank.
- **Current rank uses the sheet's own formulas.**
  - At import, Hone also downloads the sheet as .xlsx, which keeps its formulas. It finds the cells where scores are entered and the cell that shows the rank, and stores the formulas the rank depends on.
  - Your personal bests are written into those score cells, and the rank cell is evaluated with [HyperFormula](https://hyperformula.handsontable.com/).
  - Google-specific parts are translated first: `__xludf.DUMMYFUNCTION` wrappers are unwrapped, and `IMPORTRANGE` data is fetched and inlined.
  - If the layout isn't recognised, Hone falls back to its built-in method. The Current rank tile says which one was used.
- **Built-in method:**
  - *Energy benchmarks* (coded from Voltaic's formulas): a score's energy is interpolated between rank thresholds. Your overall energy is the harmonic mean of the counted subcategories.
  - *Other benchmarks* (coded from Viscose's formulas): your rank is the lowest rank across subcategories.
  - The rules are in `src/lib/rating.ts`.
- **Trends:** a robust (Theil–Sen) trend over each scenario's last 20 runs, plus the runs since your last PB.
- **Settings changes:** runs are split into periods of unchanged settings. For each change, Hone compares your first 10 runs after it with what your last 10 runs before it predicted.

</details>

<details>
<summary><b>Themes</b></summary>

Settings → Appearance has Light, Dark and System, plus themes you import. A theme sets the colour variables the app is drawn with (`src/index.css`):

```json
{
  "name": "Crimson",
  "mode": "dark",
  "tokens": { "bg": "#0d1017", "surface": "#141923", "accent": "#ff4d6d", "miss-1": "#4da3ff" }
}
```

- **Export current** saves the active theme as JSON with every token, to use as a template.
- **CSS files** work too: Hone reads their `--name: value;` declarations. The CSS itself is never loaded, so a theme can only change colours, not the layout.
- **Tokens:**
  - surfaces: `bg`, `surface`, `surface-2`, `surface-3`
  - lines: `border`, `border-strong`
  - text: `ink`, `ink-2`, `ink-3`
  - accent: `accent`, `accent-ink`, `accent-soft`, `ring`
  - corners: `radius`
  - states: `good`, `bad`, `warn`
  - chart series: `series-1..3`
  - miss types: `miss-1..6`

</details>

<details>
<summary><b>Project layout</b></summary>

| Path | What it does |
| --- | --- |
| `src/lib/parser.ts` | Stats file name and CSV parser |
| `src/lib/importer.ts` | Imports new stats files, deduplicated by name |
| `src/lib/db.ts` | Dexie (IndexedDB) schema |
| `src/lib/stats.ts` | Scenario summaries, PB detection, sessions |
| `src/lib/insights.ts` | Trends, plateaus, settings changes |
| `src/lib/benchmark.ts` | Benchmark sheet import, parsing and ranks |
| `src/lib/sheetFormulas.ts`, `sheetRank.ts` | .xlsx reader, formula translation, rank from the sheet's formulas |
| `src/lib/rating.ts` | Built-in ratings for scenarios, subcategories and categories |
| `src/lib/aim/` | Recordings: analysis, replay, video matching and compression, capture service |
| `src/lib/desktop.ts`, `webStats.ts` | Stats folder access in the app and in the browser |
| `src/components/` | Pages: Aim, Recordings, Benchmarks, Analysis, Settings |
| `src/components/ui/` | Components on Radix primitives and Tailwind; `#/ui` shows them all in `npm run dev` |
| `src-tauri/src/steam.rs` | Finds the Steam libraries and the stats folder |
| `src-tauri/src/stats.rs` | Lists, reads and watches stats files |
| `src-tauri/src/aim/` | Screen capture, target detection and tracking, raw input, Steam video |

The stats file date comes from its name (`<Scenario> - Challenge - YYYY.MM.DD-HH.MM.SS Stats.csv`), in local time. The CSVs in `src/lib/__fixtures__` are hand-written to match the game's 3.9.3 format.

</details>

---

## Roadmap

- [x] Import KovaaK's stats; the desktop app finds and watches the stats folder
- [x] Benchmarks ranked with the sheet's own formulas, and skill analysis
- [x] Aim capture: miss types, flicks, tracking, replays with Steam video
- [x] Advice from your recent recordings
- [x] Web version for Benchmarks and Analysis
- [ ] Other aim trainers (Aim Lab, Aimbeast, …): in progress

## Credits

Built with help from [Claude Code](https://claude.com/claude-code), Anthropic's AI coding assistant.

## License

Hone is free software, licensed under the [GNU General Public License v3.0](LICENSE) (GPL-3.0-only). You can use, study, share and modify it. If you distribute it or a modified version, you must do so under the same license, with the source code available.

It builds on [HyperFormula](https://github.com/handsontable/hyperformula) (GPL-3.0), [Mediabunny](https://mediabunny.dev) (MPL-2.0), and MIT-licensed libraries including React, Vite, Dexie, PapaParse, Recharts, fflate and Tauri.
