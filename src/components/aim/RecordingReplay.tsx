// A saved recording's replay: the video (when saved) or reconstruction, with
// the mouse trail, shot markers, tracking-miss stretches and timeline. Used by
// the recording page and the Advice card's evidence clips, so both look and
// behave the same.
import { useMemo, type ReactNode } from 'react';
import { MISS_COLORS, MISS_KINDS, MISS_LABELS, type AimAnalysis, type TrackMiss } from '../../lib/aim/analysis';
import type { RecordingAnalysis } from '../../lib/aim/recordingAnalysis';
import { buildReplay } from '../../lib/aim/replay';
import type { AimRecording } from '../../lib/aim/store';
import { videoSrc } from '../../lib/aim/videos';
import { db } from '../../lib/db';
import { Replay, type LegendItem, type ReplayMark, type ReplaySpan } from './Replay';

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
  const video = useMemo(() => (v ? { src: videoSrc(v.path), start: v.start, offset: v.offset ?? 0 } : null), [v]);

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
      onVideoOffset={(offset) => v && db.aimRecordings.update(rec.id, { video: { ...v, offset } })}
      time={time}
      onTime={onTime}
      loop={loop}
      autoPlay={autoPlay}
      zoom={zoom}
      compact={compact}
      toolbar={toolbar}
    />
  );
}

const deg = (v: number) => `${v.toFixed(2)}°`;

/** One marker per click: hits filled, misses outlined in their kind's colour. */
const shotMarks = (a: AimAnalysis): ReplayMark[] =>
  a.shots.map((s) => ({
    t: s.t,
    hit: s.hit,
    color: s.hit ? 'var(--good)' : MISS_COLORS[s.kind ?? 'static'],
    label: `${s.hit ? 'Hit' : MISS_LABELS[s.kind ?? 'static']} · ${deg(Math.hypot(s.errX, s.errY))} off (${s.errRadii.toFixed(1)}r) · ${Math.round(s.speed)}°/s`,
  }));

/** Tracking misses use the click colours for overshoot and undershoot. */
const TRACK_COLORS = { overshoot: MISS_COLORS.overshoot, undershoot: MISS_COLORS.undershoot, landed: 'var(--good)' };
const TRACK_LABELS = { overshoot: 'Overshoot', undershoot: 'Undershoot', landed: 'Landed' };

const trackSpan = (m: TrackMiss): ReplaySpan => ({
  start: m.startT,
  end: m.endT,
  at: m.t,
  color: TRACK_COLORS[m.kind],
  label: m.group === 'dash' ? `Flick after dash: ${TRACK_LABELS[m.kind].toLowerCase()}` : TRACK_LABELS[m.kind],
});

/** Tracking misses are stretches, shown on the trail and timeline rather than as markers. */
const trackSpans = (a: AimAnalysis): ReplaySpan[] => (a.track?.misses ?? []).map(trackSpan);

const CLICK_LEGEND: LegendItem[] = [
  { label: 'Hit', color: 'var(--good)', hit: true },
  ...MISS_KINDS.map((k) => ({ label: MISS_LABELS[k], color: MISS_COLORS[k] })),
];
const TRACK_LEGEND: LegendItem[] = [
  { label: 'Overshoot', color: TRACK_COLORS.overshoot, shape: 'line' },
  { label: 'Undershoot', color: TRACK_COLORS.undershoot, shape: 'line' },
  { label: 'Flick after a dash that landed', color: TRACK_COLORS.landed, shape: 'line' },
];

const replayLegend = (a: AimAnalysis): LegendItem[] => (a.track ? TRACK_LEGEND : CLICK_LEGEND);
