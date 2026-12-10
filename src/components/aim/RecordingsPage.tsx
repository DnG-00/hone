import { ChevronRight, Star, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { MISS_COLORS, MISS_LABELS } from '../../lib/aim/analysis';
import { fmtDuration, groupByScenario, hitRateText, topMiss, type ScenarioGroup } from '../../lib/aim/format';
import type { AimSettings as Settings } from '../../lib/aim/settings';
import { isKept } from '../../lib/aim/retention';
import { deleteRecording, type AimRecording } from '../../lib/aim/store';
import { href } from '../../lib/router';
import { matchesSearch } from '../../lib/search';
import { Button, Card, PageHeader, SearchInput, Section, Segmented, useConfirm } from '../ui';
import { AimEmpty, GameSelect } from './AimShared';
import { KeptMarks, RecordingTable } from './RecordingTable';
import { useAimRecordings } from './useAimRecordings';

/** Every aim recording: named scenarios as cards, unnamed recordings as a list. */
export function RecordingsPage() {
  const { recordings, settings, game, setGame, games, filtered } = useAimRecordings();
  const [view, setView] = useState<View>('recent');
  const [query, setQuery] = useState('');
  const keptCount = useMemo(() => filtered.filter(isKept).length, [filtered]);
  if (!recordings) return null;

  return (
    <>
      <PageHeader
        title="Recordings"
        description="Your aim capture recordings, grouped by scenario."
        actions={
          <>
            {filtered.length > 0 && (
              <>
                <SearchInput value={query} onChange={setQuery} placeholder="Search scenarios" className="w-56" />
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
              </>
            )}
            <GameSelect games={games} game={game} onChange={setGame} settings={settings} />
          </>
        }
      />
      {filtered.length === 0 ? <AimEmpty settings={settings} /> : <ScenarioGroups recordings={filtered} settings={settings} view={view} query={query} />}
    </>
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
 * recordings without a scenario name stay a plain list underneath. A search
 * shows every matching scenario and hides the unnamed list (no name to match).
 */
function ScenarioGroups({ recordings, settings, view, query }: { recordings: AimRecording[]; settings?: Settings; view: View; query: string }) {
  const [allCards, setAllCards] = useState(false);
  const [allUnnamed, setAllUnnamed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const confirm = useConfirm();
  const groups = useMemo(
    () => groupByScenario(view === 'kept' ? recordings.filter(isKept) : recordings),
    [recordings, view],
  );
  const searching = query.trim() !== '';
  const named = groups.filter((g): g is ScenarioGroup & { name: string } => g.name !== null && matchesSearch(g.name, query));
  const unnamed = searching ? undefined : groups.find((g) => g.name === null);
  const cards = allCards || searching ? named : named.slice(0, CARD_LIMIT);
  const unnamedRows = unnamed && (allUnnamed ? unnamed.recordings : unnamed.recordings.slice(0, LIST_ROWS));
  // Kept recordings are never deleted in bulk.
  const deletable = unnamed ? unnamed.recordings.filter((r) => !isKept(r)) : [];

  async function deleteUnnamed() {
    const n = deletable.length;
    const kept = (unnamed?.recordings.length ?? 0) - n;
    const ok = await confirm({
      title: `Delete ${n} unnamed recording${n === 1 ? '' : 's'}?`,
      body: `Their replays and saved videos are deleted for good; this can't be undone.${kept ? ` ${kept} kept recording${kept === 1 ? ' stays' : 's stay'}.` : ''}`,
      confirm: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      for (const r of deletable) await deleteRecording(r);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section className="space-y-4">
      {searching && named.length === 0 && (
        <p className="rounded-xl border border-dashed border-line px-5 py-8 text-center text-sm text-ink-3">
          No {view === 'kept' ? 'kept ' : ''}recordings of a scenario matching “{query.trim()}”.
        </p>
      )}

      {groups.length === 0 && !searching && (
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
      {named.length > CARD_LIMIT && !searching && (
        <div className="flex justify-center">
          <Button size="sm" variant="ghost" onClick={() => setAllCards((v) => !v)}>
            {allCards ? 'Show fewer scenarios' : `Show all ${named.length} scenarios`}
          </Button>
        </div>
      )}

      {unnamed && unnamedRows && (
        <Section
          className="pb-3"
          emphasis="title"
          title="Unnamed recordings"
          description={
            <span className="num">
              {unnamed.recordings.length} recording{unnamed.recordings.length === 1 ? '' : 's'} without a scenario name
            </span>
          }
          actions={
            <>
              {unnamed.recordings.length > LIST_ROWS && (
                <Button size="sm" variant="ghost" onClick={() => setAllUnnamed((v) => !v)}>
                  {allUnnamed ? 'Show fewer' : `Show all ${unnamed.recordings.length}`}
                </Button>
              )}
              {deletable.length > 0 && (
                <Button size="sm" variant="ghost" icon={<Trash2 />} className="hover:text-bad" loading={deleting} onClick={deleteUnnamed}>
                  Delete
                </Button>
              )}
            </>
          }
          cardClassName="overflow-hidden"
        >
          <RecordingTable recordings={unnamedRows} settings={settings} bare />
        </Section>
      )}
    </section>
  );
}

const shortWhen = (d: Date) =>
  d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** One scenario: its name and footer open all its recordings; its newest ones are listed. */
function ScenarioCard({ group }: { group: ScenarioGroup & { name: string } }) {
  const all = href({ page: 'scenarioRecordings', name: group.name });
  const n = group.recordings.length;
  return (
    <Card className="flex flex-col overflow-hidden">
      <div className="px-4 pt-4 pb-2">
        <a className="block truncate font-semibold text-ink hover:text-accent hover:underline" href={all} title={group.name}>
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
                <KeptMarks rec={r} />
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
        href={all}
        className="mt-2 flex items-center justify-between border-t border-line px-4 py-2 text-xs font-medium text-ink-3 hover:bg-surface-2 hover:text-accent"
      >
        {n === 1 ? 'Open list' : `All ${n} recordings`}
        <ChevronRight className="size-3.5" />
      </a>
    </Card>
  );
}
