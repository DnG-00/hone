import { Search } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AimSettings } from '../../../lib/aim/settings';
import { findSteamVideo, type AimRecording } from '../../../lib/aim/store';
import type { SteamClip } from '../../../lib/aim/videos';
import { Button } from '../../ui';

const clock = (ms: number) => new Date(ms).toLocaleTimeString();

/** Why a recording has no video, and a way to look for Steam's footage again. */
export function NoVideo({ rec, settings }: { rec: AimRecording; settings: AimSettings }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<SteamClip | { status: 'error'; reason: string } | null>(null);
  const look = useCallback(async () => {
    setBusy(true);
    try {
      const r = await findSteamVideo(rec, settings.steamFolder);
      setResult(r);
      return r;
    } catch (e) {
      setResult({ status: 'error', reason: String(e) });
      return null;
    } finally {
      setBusy(false);
    }
  }, [rec, settings.steamFolder]);

  // Look by itself once when the page opens (and again while Steam is still
  // writing the footage); the replay switches to the video when it is found.
  const looked = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!settings.steamVideo || looked.current === rec.id) return;
    looked.current = rec.id;
    const attempt = async (left: number) => {
      const r = await look();
      if (r?.status === 'pending' && left > 0)
        setTimeout(() => {
          if (mounted.current) attempt(left - 1);
        }, 5000);
    };
    attempt(12);
  }, [rec.id, settings.steamVideo, look]);
  return (
    <div className="mt-3 space-y-1 border-t border-line pt-3 text-sm text-ink-2">
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {settings.steamVideo
            ? busy
              ? 'Looking for Steam’s footage of this recording…'
              : 'No video for this recording.'
            : 'No video: Steam video is off (Settings → Video).'}
        </span>
        <Button size="sm" icon={<Search />} onClick={look} loading={busy}>
          {busy ? 'Looking…' : 'Look for Steam video'}
        </Button>
      </div>
      {result?.status === 'pending' && <p className="text-xs text-ink-3">Steam is still writing that footage; try again in a few seconds.</p>}
      {(result?.status === 'none' || result?.status === 'error') && (
        <div className="text-xs text-warn">
          <p className="break-words">{result.reason}</p>
          {'spans' in result && result.spans && result.spans.length > 0 && (
            <p className="text-ink-3">
              This recording: {clock(rec.startedAt.getTime())}–{clock(rec.endedAt.getTime())}. Steam has footage from{' '}
              {result.spans.map(([a, b]) => `${clock(a)}–${clock(b)}`).join(', ')}.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
