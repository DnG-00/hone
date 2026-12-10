import { invoke } from '@tauri-apps/api/core';
import { Download, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { exportRecordingVideo } from '../../lib/aim/exportVideo';
import type { RecordingAnalysis } from '../../lib/aim/recordingAnalysis';
import type { AimRecording } from '../../lib/aim/store';
import { isDesktop } from '../../lib/desktop';
import { Button, IconButton } from '../ui';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A file name for the export: scenario (or game), date and time, and the clip's start if it's part. */
function fileName(rec: AimRecording, from?: number): string {
  const name = (rec.scenario ?? rec.label ?? rec.game).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Recording';
  const d = rec.startedAt;
  const pad = (n: number) => String(n).padStart(2, '0');
  const when = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
  const part = from !== undefined ? ` at ${Math.floor(from / 60000)}m${pad(Math.floor((from / 1000) % 60))}s` : '';
  return `${name} ${when}${part}.mp4`;
}

/**
 * Download a recording's video, or a clip of it, as an MP4 with the replay's trail
 * and markers drawn in. The one export control: the recording page and the
 * Advice card's clips both show it (through `RecordingReplay`).
 */
export function ExportVideoButton({ rec, data, range }: { rec: AimRecording; data: RecordingAnalysis; range?: { from: number; to: number } }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const run = async () => {
    setError(null);
    const name = fileName(rec, range?.from);
    // Where to save is asked first (the video renders after); the app keeps the
    // path and hands back a one-time token to write it with.
    let token: number | null = null;
    if (isDesktop) {
      try {
        token = await invoke<number | null>('pick_video_path', { name });
      } catch (e) {
        setError(errorText(e));
        return;
      }
      if (token === null) return;
    }
    const ctl = new AbortController();
    abort.current = ctl;
    setProgress(0);
    try {
      const blob = await exportRecordingVideo({ rec, data, from: range?.from, to: range?.to, onProgress: setProgress, signal: ctl.signal });
      if (isDesktop) {
        // Raw bytes, not JSON: the token goes in a header.
        await invoke('write_video_file', new Uint8Array(await blob.arrayBuffer()), { headers: { token: String(token) } });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }
    } catch (e) {
      if (!ctl.signal.aborted) setError(errorText(e));
    } finally {
      if (abort.current === ctl) abort.current = null;
      setProgress(null);
    }
  };

  if (!rec.video) return null;
  if (progress !== null) {
    return (
      <Button size="sm" className="h-8 tabular-nums" icon={<X />} onClick={() => abort.current?.abort()} aria-label="Cancel export">
        Exporting {Math.round(progress * 100)}%
      </Button>
    );
  }
  return (
    <IconButton
      label={error ? `Export failed: ${error}` : range ? 'Download this clip (MP4, with trail and markers)' : 'Download video (MP4, with trail and markers)'}
      className={error ? 'h-8 text-bad' : 'h-8'}
      onClick={run}
    >
      <Download />
    </IconButton>
  );
}
