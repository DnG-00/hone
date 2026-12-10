import { PageHeader } from '../../ui';
import { AdviceCard } from '../AdviceCard';
import { RecentRecordings, WeekTrend } from '../AimRecent';
import { AimEmpty, GameSelect } from '../AimShared';
import { ShotGrouping } from './ShotGrouping';
import { useAimRecordings } from '../useAimRecordings';
import { WhyYouMiss } from './WhyYouMiss';

/** Home: miss-type overview and shot grouping. The recordings themselves are on the Recordings page. */
export function AimPage() {
  const { recordings, settings, game, setGame, games, filtered } = useAimRecordings();
  if (!recordings) return null;

  return (
    <>
      <PageHeader
        title="Aim"
        description="How you miss, measured from recordings of your aim trainer."
        actions={<GameSelect games={games} game={game} onChange={setGame} settings={settings} />}
      />

      {filtered.length === 0 ? (
        <AimEmpty settings={settings} />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <WhyYouMiss recordings={filtered} />
            <ShotGrouping recordings={filtered} />
          </div>
          <AdviceCard recordings={recordings} />
          <div className="grid gap-4 xl:grid-cols-[3fr_2fr]">
            <RecentRecordings recordings={filtered} settings={settings} />
            <WeekTrend recordings={filtered} />
          </div>
        </div>
      )}
    </>
  );
}
