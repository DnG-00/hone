import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { isDesktop } from '../../lib/desktop';
import { applyAimSettings, listWindows, saveDebugFrames, useAimStatus, type WindowInfo } from '../../lib/aim/service';
import {
  loadAimSettings,
  saveAimSettings,
  type AimGame,
  type AimSettings as Settings,
  type ColorRange,
  isWhite,
  WHITE,
} from '../../lib/aim/settings';
import { deleteAllAimData, pruneRecordings, relinkVideos, storageBytes } from '../../lib/aim/store';
import { toPrune, type CleanupRules } from '../../lib/aim/retention';
import { db } from '../../lib/db';
import { moveVideos, setVideoFolder, steamInfo, type SteamInfo } from '../../lib/aim/videos';
import { open } from '@tauri-apps/plugin-dialog';
import { formatBytes } from '../../lib/aim/format';
import { btn, primary, secondary } from '../ui';

const field = 'rounded-md border border-line bg-surface px-2 py-1 text-sm outline-none focus:border-accent';

const hueRange = (h: number): ColorRange => ({
  h_min: (h - 20 + 360) % 360,
  h_max: (h + 20) % 360,
  s_min: 0.45,
  v_min: 0.35,
});
const rangeHue = (c: ColorRange) => Math.round(((c.h_min + ((c.h_max - c.h_min + 360) % 360) / 2) % 360));

/** Opt-in, games, performance and storage settings for aim recording. */
export function AimSettings() {
  const [s, setS] = useState<Settings>();
  const status = useAimStatus();
  const [windows, setWindows] = useState<WindowInfo[] | null>(null);
  const [debugDir, setDebugDir] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bytes = useLiveQuery(storageBytes, []);

  // Reload when capture is switched on or off elsewhere (the header dot).
  const off = status.state === 'off';
  useEffect(() => {
    loadAimSettings().then(setS);
  }, [off]);

  if (!s) return null;

  const update = async (next: Settings) => {
    setS(next);
    setError(null);
    try {
      await saveAimSettings(next);
      await applyAimSettings(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const setGame = (i: number, g: Partial<AimGame>) =>
    update({ ...s, games: s.games.map((x, j) => (j === i ? { ...x, ...g } : x)) });
  const num = (v: string) => (v.trim() === '' || !Number.isFinite(+v) || +v <= 0 ? null : +v);

  if (!isDesktop) {
    return (
      <div className="rounded-lg border border-line bg-surface p-4 text-sm text-ink-2">
        Aim recording needs the Hone desktop app on Windows: it captures the screen while your aim trainer is
        focused, which a browser can't do. Recordings made in the desktop app are shown here.
      </div>
    );
  }

  if (!s.enabled) {
    return (
      <div className="rounded-lg border border-line bg-surface p-4 sm:p-5">
        <h3 className="font-medium">Record your aim</h3>
        <div className="mt-2 max-w-prose space-y-2 text-sm text-ink-2">
          <p>
            While one of the aim trainers below is the focused window, Hone captures the centre of the screen,
            finds the targets by colour and records your mouse movement and clicks. From that it works out how you
            miss: overshooting, stopping short, clicking early or late, trailing a moving target.
          </p>
          <p>
            Screen frames are analysed in memory and discarded; only numbers are kept (target positions, mouse
            movement, clicks), on this PC. Nothing is uploaded. It reads the screen like OBS does and never touches
            the game's memory. Aim Lab has an anti-cheat for ranked modes; screen capture is what streaming tools
            do, but use it there at your own judgement.
          </p>
          <p>
            Optionally, replays can show the actual scenario: Hone copies the part of Steam's background game
            recording that matches each recording. You can switch that on in the settings afterwards.
          </p>
          <p>Capture costs a few percent of one CPU core. You can turn it off at any time from the dot in the header.</p>
        </div>
        <button className={`${primary} mt-4`} onClick={() => update({ ...s, enabled: true })}>
          Turn on aim recording
        </button>
        {status.state === 'unsupported' && <p className="mt-2 text-sm text-bad">{status.message}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-5 rounded-lg border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-medium">Aim recording settings</h3>
        <button className={`${secondary} ml-auto`} onClick={() => update({ ...s, enabled: false })}>
          Turn off
        </button>
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}

      <section>
        <h4 className="text-sm font-medium text-ink-2">Games</h4>
        <p className="text-xs text-ink-3">
          Recording runs while one of these programs is focused. KovaaK's recordings use the FOV and sensitivity
          from the run; for other games set them here for exact angles (otherwise sensitivity is estimated).
        </p>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-ink-3">
              <tr>
                <th className="py-1 pr-2 font-normal">Name</th>
                <th className="py-1 pr-2 font-normal">Program</th>
                <th className="py-1 pr-2 font-normal">FOV (horiz.)</th>
                <th className="py-1 pr-2 font-normal">cm/360</th>
                <th className="py-1 pr-2 font-normal">DPI</th>
                <th className="py-1 pr-2 font-normal">Target colour</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.games.map((g, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-1.5 pr-2">
                    <input className={`${field} w-28`} value={g.name} onChange={(e) => setGame(i, { name: e.target.value })} aria-label="Name" />
                  </td>
                  <td className="py-1.5 pr-2">
                    <input className={`${field} w-56 font-mono text-xs`} value={g.exe} onChange={(e) => setGame(i, { exe: e.target.value })} aria-label="Program" />
                  </td>
                  <td className="py-1.5 pr-2">
                    <input className={`${field} w-16`} inputMode="decimal" defaultValue={g.hfov ?? ''} placeholder="auto" onBlur={(e) => setGame(i, { hfov: num(e.target.value) })} aria-label="FOV" />
                  </td>
                  <td className="py-1.5 pr-2">
                    <input className={`${field} w-16`} inputMode="decimal" defaultValue={g.cm360 ?? ''} onBlur={(e) => setGame(i, { cm360: num(e.target.value) })} aria-label="cm/360" />
                  </td>
                  <td className="py-1.5 pr-2">
                    <input className={`${field} w-16`} inputMode="numeric" defaultValue={g.dpi ?? ''} onBlur={(e) => setGame(i, { dpi: num(e.target.value) })} aria-label="DPI" />
                  </td>
                  <td className="py-1.5 pr-2">
                    <ColorPicker value={g.color} detected={status.game?.toLowerCase() === g.exe.toLowerCase() ? status.color : null} onChange={(color) => setGame(i, { color })} />
                  </td>
                  <td className="py-1.5 text-right">
                    <button className={`${btn} text-ink-3 hover:text-bad`} onClick={() => update({ ...s, games: s.games.filter((_, j) => j !== i) })}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button className={secondary} onClick={async () => setWindows(await listWindows())}>
            Add from running programs
          </button>
          <button
            className={`${btn} text-ink-3 hover:text-ink`}
            onClick={() => update({ ...s, games: [...s.games, { exe: '', name: '', hfov: null, cm360: null, dpi: null, color: null }] })}
          >
            Add manually
          </button>
        </div>
        {windows && (
          <div className="mt-2 max-h-60 overflow-y-auto rounded-md border border-line">
            {windows.length === 0 && <p className="p-3 text-sm text-ink-3">No other program windows found.</p>}
            {windows.map((w) => (
              <button
                key={w.exe}
                className="flex w-full items-baseline gap-3 px-3 py-1.5 text-left text-sm hover:bg-surface-2"
                onClick={() => {
                  setWindows(null);
                  if (s.games.some((g) => g.exe.toLowerCase() === w.exe.toLowerCase())) return;
                  update({ ...s, games: [...s.games, { exe: w.exe, name: w.title.slice(0, 30), hfov: null, cm360: null, dpi: null, color: null }] });
                }}
              >
                <span className="font-mono text-xs">{w.exe}</span>
                <span className="truncate text-ink-3">{w.title}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <SteamVideo s={s} update={update} />

      <section className="flex flex-wrap gap-x-8 gap-y-4">
        <label className="text-sm">
          <span className="block text-ink-2">Frames analysed per second</span>
          <select className={`${field} mt-1`} value={s.rateHz} onChange={(e) => update({ ...s, rateHz: +e.target.value })}>
            {[30, 60, 120, 144].map((r) => (
              <option key={r} value={r}>
                {r}
                {r === 60 ? ' (default)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="block text-ink-2">Area captured around the crosshair</span>
          <select className={`${field} mt-1`} value={s.crop} onChange={(e) => update({ ...s, crop: +e.target.value })}>
            {[0.3, 0.5, 0.7].map((c) => (
              <option key={c} value={c}>
                {Math.round(c * 100)}% of the width and height{c === 0.5 ? ' (default)' : ''}
              </option>
            ))}
          </select>
        </label>
      </section>

      <StorageSettings s={s} update={update} bytes={bytes} />

      <section className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        <button
          className={secondary}
          title="Saves 10 of the captured images with what was detected, to check detection"
          onClick={async () => setDebugDir(await saveDebugFrames(10))}
        >
          Save debug frames
        </button>
        <button
          className={`${btn} text-ink-3 hover:text-bad`}
          onClick={async () => {
            if (confirm('Delete all aim recordings? This cannot be undone.')) await deleteAllAimData();
          }}
        >
          Delete all aim data
        </button>
        {debugDir && (
          <span className="text-xs text-ink-3">
            The next 10 frames (one every 10th, while the game is focused) are saved to <code>{debugDir}</code>
          </span>
        )}
      </section>
    </div>
  );
}

function ColorPicker({
  value,
  detected,
  onChange,
}: {
  value: ColorRange | null;
  detected: ColorRange | null;
  onChange: (c: ColorRange | null) => void;
}) {
  const shown = value ?? detected;
  return (
    <div className="flex items-center gap-2">
      <span
        className="inline-block size-4 shrink-0 rounded-full border border-line"
        style={{ background: shown ? (isWhite(shown) ? '#fff' : `hsl(${rangeHue(shown)} 90% 55%)`) : 'transparent' }}
        title={value ? 'Manual' : detected ? 'Detected automatically' : 'Not detected yet'}
      />
      <select
        className={field}
        value={value ? (isWhite(value) ? 'white' : 'manual') : 'auto'}
        onChange={(e) =>
          onChange(
            e.target.value === 'auto'
              ? null
              : e.target.value === 'white'
                ? WHITE
                : hueRange(detected && !isWhite(detected) ? rangeHue(detected) : 0),
          )
        }
        aria-label="Target colour mode"
      >
        <option value="auto">Auto</option>
        <option value="manual">Colour</option>
        <option value="white">White</option>
      </select>
      {value && !isWhite(value) && (
        <input
          type="range"
          min={0}
          max={359}
          value={rangeHue(value)}
          onChange={(e) => onChange(hueRange(+e.target.value))}
          className="w-24"
          style={{ accentColor: `hsl(${rangeHue(value)} 90% 50%)` }}
          aria-label="Target hue"
        />
      )}
    </div>
  );
}

/** Steam Game Recording as the video source for replays. */
function SteamVideo({ s, update }: { s: Settings; update: (next: Settings) => void }) {
  const [info, setInfo] = useState<(SteamInfo & { at: number }) | null>(null);
  useEffect(() => {
    if (!s.steamVideo || !isDesktop) return;
    let live = true;
    const load = () =>
      steamInfo(s.steamFolder)
        .catch((): SteamInfo => ({ roots: [], newest: null }))
        .then((i) => live && setInfo({ ...i, at: Date.now() }));
    load();
    const t = setInterval(load, 15_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [s.steamVideo, s.steamFolder]);

  const choose = async () => {
    const dir = await open({ directory: true, title: "Select Steam's game recording folder" });
    if (typeof dir === 'string') update({ ...s, steamFolder: dir });
  };
  const recent = info?.newest != null && info.at - info.newest < 10 * 60_000;

  return (
    <section>
      <h4 className="text-sm font-medium text-ink-2">Video</h4>
      <label className="mt-1 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={s.steamVideo} onChange={(e) => update({ ...s, steamVideo: e.target.checked })} />
        <span>
          Use Steam's game recording as replay video
          <span className="block text-xs text-ink-3">
            The replay then shows the actual scenario with your mouse trail and clicks on top. Hone doesn't record
            video itself: turn on <span className="text-ink-2">Steam → Settings → Game Recording → Record in background</span>{' '}
            and launch the aim trainer through Steam. Right after each recording Hone copies the matching part (video
            only) into its own folder, because Steam deletes old footage; Steam's own files are left alone. Copies are
            removed with the replays by the cleanup rules below.
          </span>
        </span>
      </label>
      {s.steamVideo && (
        <div className="mt-2 space-y-1 pl-6 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-ink-2">Steam recording folder:</span>
            <span className="break-all font-mono text-xs">
              {info === null ? '…' : (info.roots[0] ?? (s.steamFolder ? 'not a Steam recording folder' : 'not found'))}
            </span>
            <button className={secondary} onClick={choose}>
              Choose folder…
            </button>
            {s.steamFolder && (
              <button className={btn} onClick={() => update({ ...s, steamFolder: '' })}>
                Find automatically
              </button>
            )}
          </div>
          {info && info.roots.length === 0 && (
            <p className="text-xs text-warn">
              Hone can't find Steam's recordings. If you moved the folder in Steam's Game Recording settings, choose
              it here (the folder that holds <span className="font-mono">gamerecordings</span>, or that folder itself).
            </p>
          )}
          {info && info.roots.length > 0 && (
            <p className="text-xs text-ink-3">
              {recent
                ? 'Steam is recording.'
                : info.newest
                  ? `Steam last recorded ${new Date(info.newest).toLocaleString()}. If it should be recording now, check that background recording is on.`
                  : 'No footage yet. Check that background recording is on in Steam.'}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

const RULES: { key: keyof CleanupRules; label: string; unit: string }[] = [
  { key: 'retentionDays', label: 'Remove after', unit: 'days' },
  { key: 'maxStorageGB', label: 'Storage limit', unit: 'GB' },
  { key: 'maxRecordings', label: 'Keep only the newest', unit: 'recordings' },
];

const draftOf = (s: Settings) => Object.fromEntries(RULES.map((r) => [r.key, s[r.key] ? String(s[r.key]) : ''])) as Record<keyof CleanupRules, string>;

/** Cleanup rules (age, storage, count) and where videos are stored. */
function StorageSettings({ s, update, bytes }: { s: Settings; update: (next: Settings) => Promise<void>; bytes?: number }) {
  const [draft, setDraft] = useState(() => draftOf(s));
  const [folder, setFolder] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Fixed while the settings are open, so the preview count doesn't change between renders.
  const [now] = useState(() => Date.now());
  const recs = useLiveQuery(() => db.aimRecordings.toArray(), []);
  const kept = recs?.filter((r) => r.keep).length ?? 0;

  useEffect(() => {
    setVideoFolder(s.videoFolder).then(setFolder, (e) => setError(String(e)));
  }, [s.videoFolder]);

  const parse = (v: string) => (v.trim() === '' || !Number.isFinite(+v) || +v <= 0 ? 0 : +v);
  const rules: CleanupRules = { retentionDays: parse(draft.retentionDays), maxStorageGB: parse(draft.maxStorageGB), maxRecordings: Math.round(parse(draft.maxRecordings)) };
  const changed = RULES.some((r) => rules[r.key] !== s[r.key]);
  const removes = recs ? toPrune(recs, rules, now).length : 0;

  const apply = async () => {
    if (removes && !confirm(`This removes the replay and video of ${removes} recording${removes === 1 ? '' : 's'} now (their findings stay). Continue?`)) return;
    const next = { ...s, ...rules };
    await update(next);
    await pruneRecordings(next);
  };

  const move = async (dir: string) => {
    setMoving(true);
    setError(null);
    try {
      await relinkVideos(await moveVideos(dir));
      await update({ ...s, videoFolder: dir });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setMoving(false);
    }
  };
  const choose = async () => {
    const dir = await open({ directory: true, title: 'Select a folder for recording videos' });
    if (typeof dir === 'string') await move(dir);
  };

  return (
    <section className="space-y-3">
      <h4 className="text-sm font-medium text-ink-2">Storage</h4>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        {RULES.map((r) => (
          <label key={r.key} className="text-sm">
            <span className="block text-ink-2">{r.label}</span>
            <span className="mt-1 flex items-center gap-1.5">
              <input
                className={`${field} w-20`}
                inputMode="decimal"
                placeholder="No limit"
                value={draft[r.key]}
                onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })}
              />
              <span className="text-ink-3">{r.unit}</span>
            </span>
          </label>
        ))}
        {changed && (
          <span className="flex items-center gap-2">
            <button className={primary} onClick={apply}>
              Apply{removes ? ` (removes ${removes})` : ''}
            </button>
            <button className={`${btn} text-ink-3 hover:text-ink`} onClick={() => setDraft(draftOf(s))}>
              Cancel
            </button>
          </span>
        )}
      </div>
      <p className="text-xs text-ink-3">
        Leave a box empty for no limit. A recording past any limit loses its replay and video; its findings stay. The
        oldest go first. Recordings marked <span className="text-ink-2">Keep</span> (on the recording page) are never
        removed and don't count toward the limits{kept ? ` (${kept} kept)` : ''}. Replays and videos use{' '}
        {bytes === undefined ? '…' : formatBytes(bytes)}; replay data is about 150–400 KB per minute, video depends on
        Steam's recording quality.
      </p>
      <div className="text-sm">
        <span className="block text-ink-2">Video folder</span>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <code className="rounded-md bg-surface-2 px-2 py-1 text-xs">{folder ?? '…'}</code>
          <button className={secondary} disabled={moving} onClick={choose}>
            {moving ? 'Moving videos…' : 'Change…'}
          </button>
          {s.videoFolder && (
            <button className={`${btn} text-ink-3 hover:text-ink`} disabled={moving} onClick={() => move('')}>
              Use default
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-ink-3">Existing videos are moved to the new folder.</p>
        {error && <p className="mt-1 text-xs text-bad">{error}</p>}
      </div>
    </section>
  );
}
