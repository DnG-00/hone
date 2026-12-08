import { gameName, type AimSettings } from '../../lib/aim/settings';
import { href } from '../../lib/router';
import { Button, Empty, Select } from '../ui';

/** Game filter for the Aim and Recordings pages; hidden with only one game. */
export function GameSelect({
  games,
  game,
  onChange,
  settings,
}: {
  games: string[];
  game: string;
  onChange: (g: string) => void;
  settings?: AimSettings;
}) {
  if (games.length <= 1) return null;
  return (
    <Select
      aria-label="Game"
      className="w-44"
      value={game}
      onChange={onChange}
      options={[{ value: 'all', label: 'All games' }, ...games.map((g) => ({ value: g, label: gameName(settings, g) }))]}
    />
  );
}

/** Shown when there are no recordings: aim capture off, or nothing recorded yet. */
export function AimEmpty({ settings }: { settings?: AimSettings }) {
  return settings && !settings.enabled ? (
    <Empty
      title="Aim capture is off"
      action={
        <Button variant="primary" asChild>
          <a href={href({ page: 'settings', tab: 'capture' })}>Set up aim capture</a>
        </Button>
      }
    >
      Hone records your mouse and the targets while your aim trainer is focused, then shows how you miss: overshooting,
      stopping short, clicking early or late, trailing a moving target.
    </Empty>
  ) : (
    <Empty title="No recordings yet">
      Play a scenario in one of your aim trainers; the recording appears here a few seconds after the targets stop.
    </Empty>
  );
}
