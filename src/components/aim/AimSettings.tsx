import { useLiveQuery } from 'dexie-react-hooks';
import { open } from '@tauri-apps/plugin-dialog';
import { FolderOpen, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { parseColour, rangeFromRgb, rgbOfRange, toHex } from '../../lib/aim/colour';
import { formatBytes } from '../../lib/aim/format';
import { isKept, toPrune, type CleanupRules } from '../../lib/aim/retention';
import { listWindows, retryVideoCompression, saveDebugFrames, useAimStatus, useCompressProgress, type WindowInfo } from '../../lib/aim/service';
import type { AimGame, AimSettings as Settings, ColorRange } from '../../lib/aim/settings';
import { deleteAllAimData, pruneRecordings, relinkVideos, storageBytes, syncPbRecordings } from '../../lib/aim/store';
import { pickVideoFolder, resetVideoFolder, setVideoFolder, steamInfo, type SteamInfo, type VideoFolder as Folder } from '../../lib/aim/videos';
import { db } from '../../lib/db';
import { Button, CardBody, Field, Input, PrivacyNote, Section, Select, Switch, Tooltip, UnitInput, useConfirm } from '../ui';
import { useAimSettings, type Update } from './useAimSettings';
import { errorMessage, plural } from '../../lib/format';

// ---- Capture ---------------------------------------------------------------

/** Turn recording on or off, the games list, frame rate and capture area. */
export function CaptureSettings() {
  const { s, update, error } = useAimSettings();
  const status = useAimStatus();
  if (!s) return null;
  return (
    <>
      <Section
        title="Aim capture"
        description="Hone captures your mouse and the targets (not video) while one of your aim trainers is the focused window. Each scenario you play becomes a recording you can replay and analyse."
      >
        <CardBody className="space-y-4">
          <Switch
            checked={s.enabled}
            onChange={(enabled) => update({ ...s, enabled })}
            label="Capture my aim"
            description="Finds the targets by colour in the centre of the screen and follows your mouse and clicks. Costs a few percent of one CPU core."
          />
          {status.state === 'unsupported' && <p className="text-sm text-bad">{status.message}</p>}
          {status.state === 'warning' && status.message && <p className="text-sm text-warn">{status.message}</p>}
          {error && <p className="text-sm text-bad">{error}</p>}
          <PrivacyNote title="What aim capture reads and keeps">
            <p>
              It <strong className="font-medium text-ink">reads your screen</strong> (the monitor the game is on, like OBS
              does) only while one of your games (Games &amp; folders tab) is the focused window. Frames are analysed in memory and
              discarded straight away; no screenshots or video are saved.
            </p>
            <p>
              Kept, on this PC only: target positions, your mouse movement and left clicks. The keyboard is never read
              and nothing is uploaded.
            </p>
          </PrivacyNote>
          <PrivacyNote title="Anti-cheat" tone="caution">
            Hone never touches a game's memory, but some games have anti-cheat (Aim Lab has one for ranked modes).
            Screen capture is what streaming tools do; use it there at your own judgement.
          </PrivacyNote>
        </CardBody>
      </Section>
      <Section title="Performance">
        <CardBody className="flex flex-wrap gap-x-8 gap-y-4">
          <Field label="Frames analysed per second" hint="Higher is smoother; lowers itself if the PC can't keep up.">
            {(id) => (
              <Select
                id={id}
                className="w-40"
                value={s.rateHz}
                onChange={(rateHz) => update({ ...s, rateHz })}
                options={[30, 60, 120, 144].map((r) => ({ value: r, label: `${r}${r === 60 ? ' (default)' : ''}` }))}
              />
            )}
          </Field>
          <Field
            label="Area captured around the crosshair"
            hint="Hone only looks for targets inside this box, centred on your crosshair, to measure your flicks, reactions and misses. Targets outside it aren't tracked. A bigger box catches wide flicks but uses more CPU; if your PC can't keep up, fewer frames are recorded."
          >
            {(id) => (
              <Select
                id={id}
                className="w-48"
                value={s.crop}
                onChange={(crop) => update({ ...s, crop })}
                options={[0.3, 0.5, 0.7, 1].map((c) => ({
                  value: c,
                  label: c === 1 ? 'Full screen (100%)' : `${Math.round(c * 100)}%${c === 0.5 ? ' (default)' : ''}`,
                }))}
              />
            )}
          </Field>
        </CardBody>
      </Section>
    </>
  );
}

/** A positive number from a text box, or null when it's empty or not one. */
const num = (v: string) => (v.trim() === '' || !Number.isFinite(+v) || +v <= 0 ? null : +v);

function GamesCard({ s, update }: { s: Settings; update: Update }) {
  const status = useAimStatus();
  const [windows, setWindows] = useState<WindowInfo[] | null>(null);
  const setGame = (i: number, g: Partial<AimGame>) => update({ ...s, games: s.games.map((x, j) => (j === i ? { ...x, ...g } : x)) });
  const blank: AimGame = { exe: '', name: '', hfov: null, cm360: null, dpi: null, color: null };
  const cell = 'h-8 text-xs';

  return (
    <Section
      title="Games"
      description="KovaaK's recordings use the run's FOV and sensitivity. For other games, set them for exact angles (otherwise sensitivity is estimated)."
      actions={
        <>
          <Button size="sm" icon={<Plus />} onClick={async () => setWindows(await listWindows())}>
            From running programs
          </Button>
          <Button size="sm" variant="ghost" onClick={() => update({ ...s, games: [...s.games, blank] })}>
            Add manually
          </Button>
        </>
      }
    >
      <CardBody>
        {windows && (
          <div className="mb-4 max-h-60 overflow-y-auto rounded-ui border border-line">
            <div className="flex items-center justify-between border-b border-line px-3 py-2 text-xs text-ink-3">
              Pick the aim trainer's window
              <Button size="sm" variant="ghost" onClick={() => setWindows(null)}>
                Close
              </Button>
            </div>
            {windows.length === 0 && <p className="p-3 text-sm text-ink-3">No other program windows found.</p>}
            {windows.map((w) => (
              <button
                key={w.exe}
                className="flex w-full cursor-pointer items-baseline gap-3 px-3 py-2 text-left text-sm hover:bg-surface-2"
                onClick={() => {
                  setWindows(null);
                  if (s.games.some((g) => g.exe.toLowerCase() === w.exe.toLowerCase())) return;
                  update({ ...s, games: [...s.games, { ...blank, exe: w.exe, name: w.title.slice(0, 30) }] });
                }}
              >
                <span className="font-mono text-xs">{w.exe}</span>
                <span className="truncate text-ink-3">{w.title}</span>
              </button>
            ))}
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-ink-3">
              <tr>
                <th className="pb-2 pr-2 font-medium">Name</th>
                <th className="pb-2 pr-2 font-medium">Program</th>
                <th className="pb-2 pr-2 font-medium">FOV</th>
                <th className="pb-2 pr-2 font-medium">cm/360</th>
                <th className="pb-2 pr-2 font-medium">DPI</th>
                <th className="pb-2 pr-2 font-medium">Target colour</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.games.map((g, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-2 pr-2">
                    <Input className={`${cell} w-28`} value={g.name} onChange={(e) => setGame(i, { name: e.target.value })} aria-label="Name" />
                  </td>
                  <td className="py-2 pr-2">
                    <Input className={`${cell} w-56 font-mono`} value={g.exe} onChange={(e) => setGame(i, { exe: e.target.value })} aria-label="Program" />
                  </td>
                  <td className="py-2 pr-2">
                    <Input className={`${cell} w-16`} inputMode="decimal" defaultValue={g.hfov ?? ''} placeholder="auto" onBlur={(e) => setGame(i, { hfov: num(e.target.value) })} aria-label="FOV" />
                  </td>
                  <td className="py-2 pr-2">
                    <Input className={`${cell} w-16`} inputMode="decimal" defaultValue={g.cm360 ?? ''} onBlur={(e) => setGame(i, { cm360: num(e.target.value) })} aria-label="cm/360" />
                  </td>
                  <td className="py-2 pr-2">
                    <Input className={`${cell} w-16`} inputMode="numeric" defaultValue={g.dpi ?? ''} onBlur={(e) => setGame(i, { dpi: num(e.target.value) })} aria-label="DPI" />
                  </td>
                  <td className="py-2 pr-2">
                    <ColorPicker
                      value={g.color}
                      detected={status.game?.toLowerCase() === g.exe.toLowerCase() ? status.color : null}
                      onChange={(color) => setGame(i, { color })}
                    />
                  </td>
                  <td className="py-2 text-right">
                    <Tooltip label="Remove">
                      <Button size="icon-sm" variant="ghost" aria-label="Remove game" onClick={() => update({ ...s, games: s.games.filter((_, j) => j !== i) })}>
                        <Trash2 />
                      </Button>
                    </Tooltip>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardBody>
    </Section>
  );
}

function ColorPicker({ value, detected, onChange }: { value: ColorRange | null; detected: ColorRange | null; onChange: (c: ColorRange | null) => void }) {
  const shown = value ?? detected;
  const hex = shown ? toHex(rgbOfRange(shown)) : null;
  const [text, setText] = useState(hex ?? '');
  const [bad, setBad] = useState(false);
  // Follow changes from outside (the swatch, the mode, the detected colour).
  const [seen, setSeen] = useState(hex);
  if (seen !== hex) {
    setSeen(hex);
    setText(hex ?? '');
    setBad(false);
  }
  const commit = (t: string) => {
    const c = parseColour(t);
    setBad(!c);
    if (c) onChange(rangeFromRgb(c));
  };
  return (
    <div className="flex items-center gap-2">
      <Select
        className="h-8 w-24 text-xs"
        aria-label="Target colour mode"
        value={value ? 'custom' : 'auto'}
        onChange={(m) => onChange(m === 'auto' ? null : rangeFromRgb(detected ? rgbOfRange(detected) : [255, 255, 255]))}
        options={[
          { value: 'auto', label: 'Auto' },
          { value: 'custom', label: 'Custom' },
        ]}
      />
      {value ? (
        <>
          <Tooltip label="Pick a colour">
            <input
              type="color"
              value={hex ?? '#ffffff'}
              onChange={(e) => commit(e.target.value)}
              className="size-7 shrink-0 cursor-pointer rounded border border-line-strong bg-transparent p-0"
              aria-label="Target colour"
            />
          </Tooltip>
          <Tooltip label={bad ? 'Not a colour. Use hex (#ff8800), RGB (255, 136, 0) or HSL (hsl(32, 100%, 50%)).' : 'Hex, RGB or HSL'}>
            <Input
              className={`h-8 w-36 font-mono text-xs ${bad ? 'border-bad focus-visible:ring-bad' : ''}`}
              value={text}
              placeholder="#ff8800"
              onChange={(e) => setText(e.target.value)}
              onBlur={(e) => commit(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && commit(e.currentTarget.value)}
              aria-label="Target colour value"
              aria-invalid={bad}
            />
          </Tooltip>
        </>
      ) : (
        <Tooltip label={detected ? `Detected from what you aim at: ${hex}` : 'Not detected yet'}>
          <span
            className="inline-block size-4 shrink-0 rounded-full border border-line-strong"
            style={{ background: hex ?? 'transparent' }}
          />
        </Tooltip>
      )}
    </div>
  );
}

// ---- Video -----------------------------------------------------------------

/** Steam game recording as replay video, and where the copies are stored. */
export function VideoSettings() {
  const { s, update } = useAimSettings();
  if (!s) return null;
  return (
    <>
      <SteamVideo s={s} update={update} />
      <CompressVideos s={s} update={update} />
    </>
  );
}

/** The games to capture, and the folders for video (the stats folder's card is in SettingsPage). */
export function GamesAndFolders() {
  const { s, update } = useAimSettings();
  if (!s) return null;
  return (
    <>
      <GamesCard s={s} update={update} />
      <SteamFolder s={s} update={update} />
      <VideoFolder s={s} update={update} />
    </>
  );
}

/** Steam's recording folders as found (or as picked), checked every 15 s while Steam video is on. */
function useSteamInfo(s: Settings) {
  const [info, setInfo] = useState<(SteamInfo & { at: number }) | null>(null);
  useEffect(() => {
    if (!s.steamVideo) return;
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
  return info;
}

function SteamVideo({ s, update }: { s: Settings; update: Update }) {
  const info = useSteamInfo(s);
  const recent = info?.newest != null && info.at - info.newest < 10 * 60_000;

  return (
    <Section
      title="Steam video"
      description="Optional. Aim capture doesn't record video; this shows the real game behind the replay by borrowing Steam's background recording."
    >
      <CardBody className="space-y-4">
        <Switch
          checked={s.steamVideo}
          onChange={(steamVideo) => update({ ...s, steamVideo })}
          label="Use Steam's background recording as replay video"
          description="Turn on Steam → Settings → Game Recording → Record in background and launch the trainer through Steam. Right after each recording Hone copies the matching part (video only, no audio) into its own folder; Steam's files are left alone."
        />
        <PrivacyNote title="Saved video shows your whole screen" tone="caution">
          The copies are real video of the game window, so anything on screen during a scenario is in them: overlays,
          notifications, chat or your name. They stay on this PC in the video folder (Games &amp; folders tab) until the
          cleanup rules or you delete them.
        </PrivacyNote>
        {s.steamVideo && info && info.roots.length === 0 && (
          <p className="text-xs text-warn">
            Hone can't find Steam's recordings. If you moved the folder in Steam's Game Recording settings, choose it in
            the Games &amp; folders tab.
          </p>
        )}
        {s.steamVideo && info && info.roots.length > 0 && (
          <p className="text-xs text-ink-3">
            {recent
              ? 'Steam is recording.'
              : info.newest
                ? `Steam last recorded ${new Date(info.newest).toLocaleString()}. If it should be recording now, check that background recording is on.`
                : 'No footage yet. Check that background recording is on in Steam.'}{' '}
            Steam's own buffer has its own size limit in Steam's Game Recording settings.
          </p>
        )}
      </CardBody>
    </Section>
  );
}

function SteamFolder({ s, update }: { s: Settings; update: Update }) {
  const info = useSteamInfo(s);
  const choose = async () => {
    const dir = await open({ directory: true, title: "Select Steam's game recording folder" });
    if (typeof dir === 'string') await update({ ...s, steamFolder: dir });
  };
  return (
    <Section title="Steam recording folder" description="Where Steam keeps its background recording, for the replay video.">
      <CardBody className="space-y-3">
        {s.steamVideo ? (
          <>
            <Field label="Folder" hint={s.steamFolder ? 'Chosen by you.' : 'Found automatically.'}>
              {() => (
                <div className="flex flex-wrap items-center gap-2">
                  <code className="rounded-ui bg-surface-2 px-2.5 py-1.5 text-xs break-all">
                    {info === null ? '…' : (info.roots[0] ?? (s.steamFolder ? 'not a Steam recording folder' : 'not found'))}
                  </code>
                  <Button size="sm" icon={<FolderOpen />} onClick={choose}>
                    Choose…
                  </Button>
                  {s.steamFolder && (
                    <Button size="sm" variant="ghost" onClick={() => update({ ...s, steamFolder: '' })}>
                      Find automatically
                    </Button>
                  )}
                </div>
              )}
            </Field>
            {info && info.roots.length === 0 && (
              <p className="text-xs text-warn">
                Hone can't find Steam's recordings. If you moved the folder in Steam's Game Recording settings, choose
                it here (the folder that holds <span className="font-mono">gamerecordings</span>, or that folder
                itself).
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-ink-3">Only used when Steam video is on (Video tab).</p>
        )}
      </CardBody>
    </Section>
  );
}

function VideoFolder({ s, update }: { s: Settings; update: Update }) {
  const [folder, setFolder] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setVideoFolder(s.videoFolder).then(setFolder, (e) => setError(String(e)));
  }, [s.videoFolder]);

  // The app picks, moves and remembers the folder; the settings keep a copy for showing it.
  const move = async (to: () => Promise<Folder | null>, isDefault: boolean) => {
    setMoving(true);
    setError(null);
    try {
      const done = await to();
      if (!done) return;
      await relinkVideos(done.videos);
      setFolder(done.dir);
      await update({ ...s, videoFolder: isDefault ? '' : done.dir });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setMoving(false);
    }
  };

  return (
    <Section title="Video folder" description="Where Hone keeps its copies. Changing it moves the existing videos.">
      <CardBody className="flex flex-wrap items-center gap-2">
        <code className="rounded-ui bg-surface-2 px-2.5 py-1.5 text-xs break-all">{folder ?? '…'}</code>
        <Button size="sm" icon={<FolderOpen />} loading={moving} onClick={() => move(pickVideoFolder, false)}>
          {moving ? 'Moving videos…' : 'Change…'}
        </Button>
        {s.videoFolder && (
          <Button size="sm" variant="ghost" disabled={moving} onClick={() => move(resetVideoFolder, true)}>
            Use default
          </Button>
        )}
        {error && <p className="w-full text-xs text-bad">{error}</p>}
      </CardBody>
    </Section>
  );
}

function CompressVideos({ s, update }: { s: Settings; update: Update }) {
  const recs = useLiveQuery(() => db.aimRecordings.toArray(), []);
  const videos = new Map((recs ?? []).flatMap((r) => (r.video ? [[r.video.name, r.video] as const] : [])));
  const compressed = [...videos.values()].filter((v) => v.compressed).length;
  const failed = [...videos.values()].filter((v) => v.compressFailed).length;
  const running = useCompressProgress();
  return (
    <Section
      title="Compression"
      description="Steam records at a high fixed quality, far more than a replay needs. Hone re-encodes each saved video once, while you're not playing (it stops when a game is focused)."
    >
      <CardBody className="space-y-3">
        <Field
          label="Compress videos"
          hint={`Medium is about 8× smaller than Steam's footage, High about 4×; both look the same in the replay.${videos.size ? ` ${compressed} of ${plural(videos.size, 'video')} done.` : ''}`}
        >
          {(id) => (
            <Select
              id={id}
              className="w-56"
              value={s.compressVideos}
              onChange={(compressVideos) => void update({ ...s, compressVideos })}
              options={[
                { value: 'medium', label: 'Medium (smallest)' },
                { value: 'high', label: 'High' },
                { value: 'off', label: 'Off' },
              ]}
            />
          )}
        </Field>
        {running && (
          <p className="flex items-center gap-2 text-xs text-ink-2">
            <span className="inline-block size-1.5 animate-pulse rounded-full bg-accent" aria-hidden />
            Compressing now: {Math.floor(running.done * 100)}% of this video,{' '}
            {running.left === 1 ? 'the last one' : `${running.left} left`}.
          </p>
        )}
        {failed > 0 && s.compressVideos !== 'off' && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
            {plural(failed, 'video')} couldn't be compressed after 3 tries, so {failed === 1 ? "it's" : "they're"} kept
            as they are.
            <Button size="sm" variant="ghost" onClick={() => void retryVideoCompression()}>
              Try again
            </Button>
          </div>
        )}
      </CardBody>
    </Section>
  );
}

// ---- Storage ---------------------------------------------------------------

const RULES: { key: keyof CleanupRules; label: string; unit: string }[] = [
  { key: 'retentionDays', label: 'Remove after', unit: 'days' },
  { key: 'maxStorageGB', label: 'Storage limit', unit: 'GB' },
  { key: 'maxRecordings', label: 'Keep only the newest', unit: 'recordings' },
];

const draftOf = (s: Settings) => Object.fromEntries(RULES.map((r) => [r.key, s[r.key] ? String(s[r.key]) : ''])) as Record<keyof CleanupRules, string>;
/** A rule's limit; 0 is no limit. */
const parseRule = (v: string) => num(v) ?? 0;

/** Cleanup rules, usage, and deleting everything. */
export function StorageSettings() {
  const { s, update } = useAimSettings();
  if (!s) return null;
  return <StorageCard s={s} update={update} />;
}

function StorageCard({ s, update }: { s: Settings; update: Update }) {
  const confirm = useConfirm();
  const [draft, setDraft] = useState(() => draftOf(s));
  // Fixed while the page is open, so the preview count doesn't change between renders.
  const [now] = useState(() => Date.now());
  const recs = useLiveQuery(() => db.aimRecordings.toArray(), []);
  const bytes = useLiveQuery(storageBytes, []);
  const kept = recs?.filter(isKept).length ?? 0;

  const rules: CleanupRules = {
    retentionDays: parseRule(draft.retentionDays),
    maxStorageGB: parseRule(draft.maxStorageGB),
    maxRecordings: Math.round(parseRule(draft.maxRecordings)),
  };
  const changed = RULES.some((r) => rules[r.key] !== s[r.key]);
  const removes = recs ? toPrune(recs, rules, now).length : 0;

  const setAutoKeep = async (autoKeepPbs: Settings['autoKeepPbs']) => {
    if (autoKeepPbs === 'off' && recs) {
      // PB recordings no longer kept fall under the cleanup rules, which may remove some at once.
      const released = recs.map((r) => (r.autoKeep && !r.keep ? { ...r, autoKeep: undefined } : r));
      const lost = toPrune(released, s, now).length - toPrune(recs, s, now).length;
      if (
        lost > 0 &&
        !(await confirm({
          title: `Remove ${plural(lost, 'PB replay')}?`,
          body: "Without the automatic keep, the cleanup rules remove their replay and video. Findings and stats stay, and they keep their trophy. Recordings you marked Keep aren't affected.",
          confirm: 'Remove',
          danger: true,
        }))
      )
        return;
    }
    await update({ ...s, autoKeepPbs });
    // Apply now, even with aim capture off.
    void syncPbRecordings(autoKeepPbs);
  };

  const apply = async () => {
    if (
      removes &&
      !(await confirm({
        title: `Remove ${plural(removes, 'replay')}?`,
        body: 'Their replay and video are deleted now. Findings and stats stay.',
        confirm: 'Remove',
        danger: true,
      }))
    )
      return;
    const next = { ...s, ...rules };
    await update(next);
    await pruneRecordings(next);
  };

  return (
    <>
      <Section
        title="Cleanup rules"
        description="A recording past any limit loses its replay and video, oldest first; its findings stay. Leave a box empty for no limit."
      >
        <CardBody className="space-y-4">
          <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
            {RULES.map((r) => (
              <Field key={r.key} label={r.label}>
                {(id) => <UnitInput id={id} unit={r.unit} placeholder="No limit" value={draft[r.key]} onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })} />}
              </Field>
            ))}
          </div>
          {changed && (
            <div className="flex items-center gap-2">
              <Button variant="primary" onClick={apply}>
                Apply{removes ? ` (removes ${removes})` : ''}
              </Button>
              <Button variant="ghost" onClick={() => setDraft(draftOf(s))}>
                Cancel
              </Button>
            </div>
          )}
          <p className="text-xs text-ink-3">
            Recordings marked <span className="font-medium text-ink-2">Keep</span> on their page, and PB recordings kept
            automatically (below), are never removed and don't count toward the limits{kept ? ` (${kept} kept)` : ''}.
          </p>
          <Field
            label="Keep PB recordings automatically"
            hint="The recording of each scenario's best score is kept until you beat it, then released (unless you kept it yourself). Off keeps none, so the cleanup rules treat PBs like any other recording. Every PB recording gets a trophy either way."
          >
            {(id) => (
              <Select
                id={id}
                className="w-56"
                value={s.autoKeepPbs}
                onChange={(v) => void setAutoKeep(v)}
                options={[
                  { value: 'benchmarks', label: 'Benchmark scenarios' },
                  { value: 'all', label: 'All scenarios' },
                  { value: 'off', label: 'Off' },
                ]}
              />
            )}
          </Field>
          <div className="border-t border-line pt-4">
            <Switch
              checked={s.dropUnfinished}
              onChange={(dropUnfinished) => update({ ...s, dropUnfinished })}
              label="Delete unfinished KovaaK's attempts"
              description="Restarted or quit attempts get no stats file, so they can't be named and would pile up as unnamed recordings. They're deleted a few minutes after they end. Kept or labelled recordings are never deleted."
            />
          </div>
        </CardBody>
      </Section>
      <Section
        title="Usage"
        description="Replay data is about 150–400 KB per minute of play; video depends on Steam's recording quality."
      >
        <CardBody className="flex flex-wrap items-center gap-4">
          <span className="num text-2xl font-semibold">{bytes === undefined ? '…' : formatBytes(bytes)}</span>
          <span className="text-sm text-ink-3">replays and videos</span>
          <Button
            className="ml-auto"
            variant="danger"
            icon={<Trash2 />}
            onClick={async () => {
              if (await confirm({ title: 'Delete all aim data?', body: 'Every recording, replay and video is deleted. This cannot be undone.', confirm: 'Delete everything', danger: true }))
                await deleteAllAimData();
            }}
          >
            Delete all aim data
          </Button>
        </CardBody>
      </Section>
    </>
  );
}

// ---- Debugging (Capture tab) ------------------------------------------------

/** Debug frames for checking detection on a new game. */
export function DebugSettings() {
  const [debugDir, setDebugDir] = useState<string | null>(null);
  return (
    <Section title="Detection debugging" description="Saves 10 captured images with what was detected, to check detection on a new game.">
      <CardBody className="space-y-3">
        <PrivacyNote title="Saves screenshots" tone="caution">
          Unlike normal capture, this writes images of the captured area to the app data folder. Delete them when you
          are done.
        </PrivacyNote>
        <Button onClick={async () => setDebugDir(await saveDebugFrames(10))}>Save debug frames</Button>
        {debugDir && (
          <p className="text-xs text-ink-3">
            The next 10 frames (one every 10th, while the game is focused) are saved to <code>{debugDir}</code>
          </p>
        )}
      </CardBody>
    </Section>
  );
}
