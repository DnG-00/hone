// Decoding and analysing one saved recording: the one place this is done, for
// the recording page and the Advice card's evidence clips.
import type { Run } from '../types';
import { analyse, type AimAnalysis } from './analysis';
import { aimUnits, type AimUnits } from './geometry';
import type { AimRecording } from './store';
import { decodeTrace, type AimFrame, type AimTrace } from './types';

export interface RecordingAnalysis {
  frames: AimFrame[];
  units: AimUnits;
  analysis: AimAnalysis;
  /** Epoch ms of the first frame. */
  start: number;
}

/**
 * The recording's frames, units and full analysis; null once its replay data
 * was removed (or it is too short). With its KovaaK's run, hits are calibrated
 * against the run's own count.
 */
export function analyseRecording(
  rec: AimRecording,
  trace: AimTrace | null,
  run?: Pick<Run, 'hits' | 'misses' | 'killLog'> | null,
): RecordingAnalysis | null {
  if (!trace) return null;
  const { frames, clicks } = decodeTrace(trace);
  if (frames.length < 2) return null;
  const units = aimUnits(frames, rec);
  const analysis = analyse(frames, clicks, units, run ? { hits: run.hits, shots: run.hits + run.misses, kills: run.killLog } : undefined);
  return { frames, units, analysis, start: frames[0].t };
}
