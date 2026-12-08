import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis } from 'recharts';
import { analyseShots, MISS_COLORS, MISS_KINDS, MISS_LABELS, type MissKind } from '../../lib/aim/analysis';
import { aimUnits } from '../../lib/aim/geometry';
import { loadAimSettings, type AimSettings as Settings, gameName } from '../../lib/aim/settings';
import type { AimRecording } from '../../lib/aim/store';
import { decodeTrace } from '../../lib/aim/types';
import { db } from '../../lib/db';
import { href } from '../../lib/router';
import { ChevronRight, Star } from 'lucide-react';
import { Button, Card, CardBody, CardHeader, Empty, Heading, PageHeader, Segmented, Select } from '../ui';
import { MissBreakdown } from './MissBreakdown';
import { fmtDuration, groupByScenario, hitRateText, sumMisses, topMiss, type ScenarioGroup } from '../../lib/aim/format';
import { RecordingTable } from './RecordingTable';

const axis = { stroke: 'var(--ink-3)', fontSize: 12 };

/** Home: miss-type overview, shot grouping and recordings by scenario. */
export function AimPage() {
  const recordings = useLiveQuery(() => db.aimRecordings.orderBy('startedAt').reverse().toArray(), []);
  const [settings, setSettings] = useState<Settings>();
  const [game, setGame] = useState<string>('all');

  useEffect(() => {
    loadAimSettings().then(setSettings);
  }, []);

  const filtered = useMemo(() => (recordings ?? []).filter((r) => game === 'all' || r.game === game), [recordings, game]);
  const games = useMemo(() => [...new Set((recordings ?? []).map((r) => r.game))], [recordings]);

  if (!recordings) return null;

  return (
    <>
      <PageHeader
        title="Aim"
        description="How you miss, measured from recordings of your aim trainer."
        actions={
          games.length > 1 && (
            <Select
              aria-label="Game"
              className="w-44"
              value={game}
              onChange={setGame}
              options={[{ value: 'all', label: 'All games' }, ...games.map((g) => ({ value: g, label: gameName(settings, g) }))]}
            />
          )
        }
      />

      {filtered.length === 0 ? (
        settings && !settings.enabled ? (
          <Empty
            title="Aim capture is off"
            action={
              <Button variant="primary" asChild>
                <a href={href({ page: 'settings', tab: 'capture' })}>Set up aim capture</a>
              </Button>
            }
          >
            Hone records your mouse and the targets while your aim trainer is focused, then shows how you miss:
            overshooting, stopping short, clicking early or late, trailing a moving target.
          </Empty>
        ) : (
          <Empty title="No recordings yet">
            Play a scenario in one of your aim trainers; the recording appears here a few seconds after the targets
            stop.
          </Empty>
        )
      ) : (
        <div className="space-y-8">
          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader title="Why you miss" description="All misses in these recordings. Hover a row for what it means." />
              <CardBody>
                <MissBreakdown counts={sumMisses(filtered.map((r) => r.summary))} />
              </CardBody>
            </Card>
            <ShotGrouping recordings={filtered} />
          </div>
          <ScenarioGroups recordings={filtered} settings={settings} />
        </div>
      )}
    </>
  );
}

interface GroupPoint {
  x: number;
  y: number;
  kind: MissKind;
}

/**
 * Where misses land relative to the target, rotated so your movement points
 * right: right of centre = past the target, left = short of it.
 */
function ShotGrouping({ recordings }: { recordings: AimRecording[] }) {
  const points = useMemo(() => {
    const out: GroupPoint[] = [];
    for (const r of recordings.filter((x) => x.trace && x.summary.kind !== 'tracking').slice(0, 20)) {
      const { frames, clicks } = decodeTrace(r.trace!);
      const u = aimUnits(frames, r);
      for (const s of analyseShots(frames, clicks, u)) {
        if (s.hit || !s.kind || s.kind === 'static') continue;
        // Crosshair relative to target, in the movement frame.
        out.push({ x: -s.along, y: -s.across, kind: s.kind });
      }
    }
    return out;
  }, [recordings]);

  if (points.length < 5) {
    return (
      <Card>
        <CardHeader title="Shot grouping" description="Appears after a few misses in clicking scenarios." />
      </Card>
    );
  }
  const lim = Math.min(6, Math.max(1, ...points.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))) * 1.05;
  const byKind = MISS_KINDS.filter((k) => k !== 'static').map((k) => ({ k, data: points.filter((p) => p.kind === k) }));

  return (
    <Card>
      <CardHeader title="Shot grouping" description="Your crosshair at each miss relative to the target (centre), rotated so your movement points right." />
      <CardBody>
      <ResponsiveContainer width="100%" height={260}>
        <ScatterChart margin={{ top: 12, right: 12, bottom: 8, left: 0 }}>
          <CartesianGrid stroke="var(--border)" />
          <XAxis type="number" dataKey="x" domain={[-lim, lim]} tick={axis} tickFormatter={(v: number) => `${v.toFixed(1)}°`} allowDataOverflow />
          <YAxis type="number" dataKey="y" domain={[-lim, lim]} tick={axis} width={44} tickFormatter={(v: number) => `${v.toFixed(1)}°`} allowDataOverflow />
          <ZAxis range={[36, 36]} />
          <ReferenceLine x={0} stroke="var(--ink-3)" />
          <ReferenceLine y={0} stroke="var(--ink-3)" />
          <Tooltip
            cursor={false}
            content={({ active, payload }) => {
              const p = payload?.[0]?.payload as GroupPoint | undefined;
              if (!active || !p) return null;
              return (
                <div className="num rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-lg">
                  <div className="font-medium text-ink">{MISS_LABELS[p.kind]}</div>
                  <div className="text-ink-2">
                    {p.x >= 0 ? `${p.x.toFixed(2)}° past` : `${(-p.x).toFixed(2)}° short`}, {Math.abs(p.y).toFixed(2)}° to the side
                  </div>
                </div>
              );
            }}
          />
          {byKind.map(({ k, data }) => (
            <Scatter key={k} data={data} fill={MISS_COLORS[k]} stroke="var(--surface)" strokeWidth={1} isAnimationActive={false} />
          ))}
        </ScatterChart>
      </ResponsiveContainer>
      <div className="flex justify-between text-xs text-ink-3">
        <span>← short of the target</span>
        <span>past the target →</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-xs text-ink-2">
        {byKind
          .filter((x) => x.data.length)
          .map(({ k }) => (
            <span key={k} className="flex items-center gap-1">
              <span className="inline-block size-2 rounded-full" style={{ background: MISS_COLORS[k] }} />
              {MISS_LABELS[k]}
            </span>
          ))}
      </div>
      </CardBody>
    </Card>
  );
}

/** Recordings shown on each scenario card, and scenario cards before "Show all". */
const CARD_ROWS = 3;
const CARD_LIMIT = 6;
/** Unnamed recordings listed before "Show all". */
const LIST_ROWS = 8;

type View = 'recent' | 'kept';

/**
 * Recordings, either the latest or only the kept (favourited) ones. Named
 * scenarios get a card each in a grid, showing their newest few recordings;
 * recordings without a scenario name stay a plain list underneath.
 */
function ScenarioGroups({ recordings, settings }: { recordings: AimRecording[]; settings?: Settings }) {
  const [view, setView] = useState<View>('recent');
  const [allCards, setAllCards] = useState(false);
  const [allUnnamed, setAllUnnamed] = useState(false);
  const keptCount = useMemo(() => recordings.filter((r) => r.keep).length, [recordings]);
  const groups = useMemo(
    () => groupByScenario(view === 'kept' ? recordings.filter((r) => r.keep) : recordings),
    [recordings, view],
  );
  const named = groups.filter((g): g is ScenarioGroup & { name: string } => g.name !== null);
  const unnamed = groups.find((g) => g.name === null);
  const cards = allCards ? named : named.slice(0, CARD_LIMIT);
  const unnamedRows = unnamed && (allUnnamed ? unnamed.recordings : unnamed.recordings.slice(0, LIST_ROWS));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Heading level="section">Recordings</Heading>
        <Segmented
          label="Which recordings"
          value={view}
          onChange={setView}
          options={[
            { value: 'recent', label: 'Recent' },
            {
              value: 'kept',
              label: (
                <>
                  <Star />
                  Kept{keptCount > 0 && <span className="num text-ink-3">{keptCount}</span>}
                </>
              ),
            },
          ]}
        />
      </div>

      {groups.length === 0 && (
        <p className="rounded-xl border border-dashed border-line px-5 py-8 text-center text-sm text-ink-3">
          No kept recordings yet. Open a recording and press <span className="font-medium text-ink-2">Keep</span> to
          pin it here; kept recordings are never removed by the cleanup rules.
        </p>
      )}

      {cards.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {cards.map((g) => (
            <ScenarioCard key={g.name} group={g} />
          ))}
        </div>
      )}
      {named.length > CARD_LIMIT && (
        <div className="flex justify-center">
          <Button size="sm" variant="ghost" onClick={() => setAllCards((v) => !v)}>
            {allCards ? 'Show fewer scenarios' : `Show all ${named.length} scenarios`}
          </Button>
        </div>
      )}

      {unnamed && unnamedRows && (
        <Card className="overflow-hidden">
          <CardHeader
            className="pb-3"
            emphasis="title"
            title="Unnamed recordings"
            description={
              <span className="num">
                {unnamed.recordings.length} recording{unnamed.recordings.length === 1 ? '' : 's'} without a scenario name
              </span>
            }
            actions={
              unnamed.recordings.length > LIST_ROWS && (
                <Button size="sm" variant="ghost" onClick={() => setAllUnnamed((v) => !v)}>
                  {allUnnamed ? 'Show fewer' : `Show all ${unnamed.recordings.length}`}
                </Button>
              )
            }
          />
          <RecordingTable recordings={unnamedRows} settings={settings} bare />
        </Card>
      )}
    </section>
  );
}

const shortWhen = (d: Date) =>
  d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** One scenario: its name (opens the aim profile) and its newest recordings. */
function ScenarioCard({ group }: { group: ScenarioGroup & { name: string } }) {
  const profile = href({ page: 'aimScenario', name: group.name });
  const n = group.recordings.length;
  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="px-4 pt-4 pb-2">
        <a className="block truncate font-semibold text-ink hover:text-accent hover:underline" href={profile} title={group.name}>
          {group.name}
        </a>
        <p className="num text-xs text-ink-3">
          {n} recording{n === 1 ? '' : 's'} · last {shortWhen(group.last)}
        </p>
      </div>
      <ul className="flex-1 px-1.5">
        {group.recordings.slice(0, CARD_ROWS).map((r) => {
          const top = topMiss(r);
          return (
            <li key={r.id}>
              <a
                href={href({ page: 'aimRecording', id: r.id })}
                className="flex items-center gap-2 rounded-ui px-2.5 py-1.5 text-sm hover:bg-surface-2"
              >
                <span className="num min-w-0 flex-1 truncate text-ink-2">
                  {shortWhen(r.startedAt)}
                  <span className="text-ink-3"> · {fmtDuration(r.summary.durationMs)}</span>
                </span>
                {r.keep && <Star aria-label="Kept" className="size-3.5 shrink-0 fill-accent text-accent" />}
                <span className="num shrink-0 font-medium text-ink">{hitRateText(r)}</span>
                <span
                  className="inline-block size-2 shrink-0 rounded-full"
                  style={{ background: top ? MISS_COLORS[top] : 'transparent' }}
                  title={top ? `Most misses: ${MISS_LABELS[top]}` : undefined}
                />
              </a>
            </li>
          );
        })}
      </ul>
      <a
        href={profile}
        className="mt-2 flex items-center justify-between border-t border-line px-4 py-2 text-xs font-medium text-ink-3 hover:bg-surface-2 hover:text-accent"
      >
        {n > CARD_ROWS ? `All ${n} recordings` : 'Aim profile'}
        <ChevronRight className="size-3.5" />
      </a>
    </Card>
  );
}
