# Hone

A KovaaK's aim trainer tracker. Import your stats folder to see personal bests,
score trends and sessions. Everything runs in the browser: no account and no backend.

## Run it

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # parser and stats unit tests
npm run build
```

## Importing runs

KovaaK's writes one CSV per finished run to

```
C:\Program Files (x86)\Steam\steamapps\common\FPSAimTrainer\FPSAimTrainer\stats
```

(Steam → right-click KovaaK's → Manage → Browse local files → FPSAimTrainer → stats.)

- **Chrome / Edge:** "Choose stats folder" uses the File System Access API. The folder
  handle is saved in IndexedDB, so after each session you only press **Sync**.
- **Any browser:** "Upload folder" (`<input webkitdirectory>`) reads the folder once.

Runs are deduplicated by filename, so re-importing is safe and only new files are parsed.

## Project layout

| Path | What it does |
| --- | --- |
| `src/lib/types.ts` | `Run` data model |
| `src/lib/parser.ts` | Filename + CSV parser (kill log, weapon table, `Key:,Value` section) |
| `src/lib/stats.ts` | Scenario summaries, rolling average, PB detection, session grouping |
| `src/lib/db.ts` | Dexie (IndexedDB) schema |
| `src/lib/importer.ts` | Folder upload and File System Access sync |
| `src/components/` | Scenario list, scenario detail with charts, sessions |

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
- [ ] **v2 – Analysis:** scenario categories, per-category rating, skill radar, accuracy vs TTK, sens/FOV impact, plateau detection
- [ ] **v3 – Recommendations:** weakest-category suggestions, routines, warm-up detection, optional LLM coach
- [ ] Tauri desktop wrapper that auto-detects and watches the stats folder

## Credits

Built with help from [Claude Code](https://claude.com/claude-code), Anthropic's AI coding assistant.
