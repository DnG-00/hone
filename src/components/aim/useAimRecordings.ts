import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { loadAimSettings, type AimSettings } from '../../lib/aim/settings';
import { db } from '../../lib/db';

/** All aim recordings (newest first), the aim settings, and a per-page game filter. */
export function useAimRecordings() {
  const recordings = useLiveQuery(() => db.aimRecordings.orderBy('startedAt').reverse().toArray(), []);
  const [settings, setSettings] = useState<AimSettings>();
  const [game, setGame] = useState<string>('all');

  useEffect(() => {
    loadAimSettings().then(setSettings);
  }, []);

  const filtered = useMemo(() => (recordings ?? []).filter((r) => game === 'all' || r.game === game), [recordings, game]);
  const games = useMemo(() => [...new Set((recordings ?? []).map((r) => r.game))], [recordings]);
  return { recordings, settings, game, setGame, games, filtered };
}
