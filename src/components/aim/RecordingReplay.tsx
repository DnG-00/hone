// A saved recording's replay: the video (when saved) or reconstruction, with
// the mouse trail, shot markers, tracking-miss stretches and timeline. Used by
// the recording page and the Advice card's evidence clips, so both look and
// behave the same.
import { useEffect, useMemo, type ReactNode } from 'react';
import { MISS_COLORS, MISS_KINDS, MISS_LABELS, type AimAnalysis } from '../../lib/aim/analysis';
import { FLICK_COLORS, shotMarks, TRACK_COLORS, trackSpans } from '../../lib/aim/overlay';
import type { RecordingAnalysis } from '../../lib/aim/recordingAnalysis';
import { buildReplay } from '../../lib/aim/replay';
import type { AimRecording } from '../../lib/aim/store';
import { holdVideo, videoSrc } from '../../lib/aim/videos';
import { db } from '../../lib/db';
import { ExportVideoButton } from './ExportVideoButton';
import { Replay, type LegendItem } from './Replay';
import { useVideoSync } from './useVideoSync';

export function RecordingReplay({
  rec,
  data,
  time,
  onTime,
  loop,
  autoPlay,
  zoom,
  compact,
  toolbar,
}: {
  rec: AimRecording;
  /** From `analyseRecording(rec, run)`. */
  data: RecordingAnalysis;
  time: number;
  onTime: (ms: number) => void;
  /** Play only this stretch (ms from the start), over and over. */
  loop?: { from: number; to: number };
  autoPlay?: boolean;
  /** Video view: magnify around the crosshair. */
  zoom?: number;
  /** Just the player, for a short clip (see `Replay`). */
  compact?: boolean;
  /** More controls at the right end of the toolbar. */
  toolbar?: ReactNode;
}) {
  const { frames, units, analysis, start } = data;
  const replay = useMemo(() => buildReplay(frames, units), [frames, units]);
  const marks = useMemo(() => shotMarks(analysis), [analysis]);
  const spans = useMemo(() => trackSpans(analysis), [analysis]);
  const v = rec.video;
  // Not replaced by a compressed copy while it's on screen.
  const name = v?.name;
  useEffect(() => (name ? holdVideo(name) : undefined), [name]);
  const video = useMemo(() => (v ? { src: videoSrc(v.path, v.compressed), start: v.start, offset: v.offset ?? 0, sync: v.sync } : null), [v]);
  // Measured on the recording page only, not in a short clip.
  const { measuring, measure } = useVideoSync(rec, frames, units.screenW, !compact);

  return (
    <Replay
      replay={replay}
      shots={marks}
      legend={replayLegend(analysis)}
      jumpLabel="Miss"
      states={analysis.track?.states}
      spans={spans}
      start={start}
      hfov={units.hfov}
      focal={units.focal}
      screenW={units.screenW}
      video={video}
      onVideoOffset={(offset) => v && db.aimRecordings.update(rec.id, { video: { ...v, offset, sync: 'manual' } })}
      videoSync={compact ? undefined : { measuring, measure }}
      time={time}
      onTime={onTime}
      loop={loop}
      autoPlay={autoPlay}
      zoom={zoom}
      compact={compact}
      toolbar={toolbar}
      // A clip (compact) places its own, among its controls.
      videoToolbar={compact ? undefined : <ExportVideoButton rec={rec} data={data} range={loop} />}
    />
  );
}

const CLICK_LEGEND: LegendItem[] = [
  { label: 'Hit', color: 'var(--hit)', hit: true },
  ...MISS_KINDS.map((k) => ({ label: MISS_LABELS[k], color: MISS_COLORS[k] })),
];
const TRACK_LEGEND: LegendItem[] = [
  { label: 'Overshoot', color: TRACK_COLORS.overshoot, shape: 'line' },
  { label: 'Undershoot', color: TRACK_COLORS.undershoot, shape: 'line' },
  { label: 'Flick past the target', color: FLICK_COLORS.overshoot, shape: 'line' },
  { label: 'Flick short of it', color: FLICK_COLORS.undershoot, shape: 'line' },
  { label: 'Flick that landed', color: FLICK_COLORS.landed, shape: 'line' },
];

const replayLegend = (a: AimAnalysis): LegendItem[] => (a.track ? TRACK_LEGEND : CLICK_LEGEND);
