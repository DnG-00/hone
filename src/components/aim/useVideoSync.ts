// Measures a recording's video offset in the background, once, the first time
// its replay is shown (see lib/aim/videoSyncRun.ts), and on request.
import { useCallback, useEffect, useState } from 'react';
import type { AimRecording } from '../../lib/aim/store';
import type { AimFrame } from '../../lib/aim/types';
import { measureVideoOffset, rememberVideoOffset } from '../../lib/aim/videoSyncRun';
import { db } from '../../lib/db';

/** Recordings being measured (shared, so a second mount doesn't start another). */
const busy = new Set<string>();

export function useVideoSync(rec: AimRecording, frames: readonly AimFrame[], screenW: number, enabled: boolean) {
  const [again, setAgain] = useState(false);
  const v = rec.video;

  const run = useCallback(async () => {
    if (!v || busy.has(rec.id)) return;
    busy.add(rec.id);
    try {
      const res = await measureVideoOffset(frames, screenW, v, null).catch(() => null);
      // The video may have changed (or been removed) meanwhile.
      const now = (await db.aimRecordings.get(rec.id))?.video;
      if (!now || now.name !== v.name) return;
      if (res) {
        rememberVideoOffset(res.offset);
        await db.aimRecordings.update(rec.id, { video: { ...now, offset: res.offset, sync: 'auto' } });
      } else {
        await db.aimRecordings.update(rec.id, { video: { ...now, sync: 'failed' } });
      }
    } finally {
      busy.delete(rec.id);
    }
  }, [rec.id, v, frames, screenW]);

  // Not measured yet: measure now (it counts as measuring until `sync` is saved).
  const due = enabled && !!v && v.sync === undefined && frames.length > 0;
  useEffect(() => {
    if (due) void run();
  }, [due, run]);

  const measure = useCallback(() => {
    setAgain(true);
    void run().finally(() => setAgain(false));
  }, [run]);

  return { measuring: due || again, measure };
}
