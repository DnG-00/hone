/** One finished KovaaK's run, parsed from a single "... Stats.csv" file. */
export interface Run {
  /** Original filename. Unique per run, used for deduplication. */
  id: string;
  scenario: string;
  /** Identifies the scenario version; the same name can have several hashes. */
  scenarioHash: string;
  /** Local date + time taken from the filename (the CSV only stores a time). */
  playedAt: Date;
  /** Raw score. Scoring rules differ per scenario: only compare within one scenario. */
  score: number;
  hits: number;
  misses: number;
  /** hits / (hits + misses), 0..1. Comparable across scenarios. */
  accuracy: number;
  kills: number;
  /** Seconds. null when the scenario has no kills (tracking). */
  avgTtk: number | null;
  /** Horizontal sensitivity in cm/360, or null when the run used another sens scale. */
  sensCm360: number | null;
  /** Raw sensitivity, kept so non-cm/360 runs can be converted later. */
  sensScale: string;
  horizSens: number;
  dpi: number | null;
  fov: number;
  fovScale: string;
  avgFps: number;
  gameVersion: string;
  /** Mode from the filename, normally "Challenge". */
  mode: string;
  /** Time the run started, "HH:MM:SS.mmm", as written by the game. */
  challengeStart: string | null;
  pauseCount: number;
  /**
   * The kill log: when each target died and the shots spent on it. Absent in
   * runs imported before it was read; empty when the scenario has no kills.
   */
  killLog?: KillEvent[];
}

/** One row of a stats file's kill log. */
export interface KillEvent {
  /** When the target died, epoch ms. */
  t: number;
  /** Shots fired at it, and how many hit. */
  shots: number;
  hits: number;
}
