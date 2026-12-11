import { RotateCcw } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getReplayColours, loadReplayColours, REPLAY_TOKENS, saveReplayColours, subscribeReplayColours, type ReplayColours, type ReplayToken } from '../../lib/theme';
import { Button, CardBody, IconButton, Section, Tooltip } from '../ui';

/** Names (long for settings, short for the replay's own settings) and what each colours. */
const LABELS: Record<ReplayToken, { label: string; short: string; note: string }> = {
  trail: { label: 'Trail', short: 'Trail', note: 'Where the crosshair went; lighter or darker with speed.' },
  hit: { label: 'Hit · on target', short: 'Hit · on target', note: 'Hits, and the trail while tracking on the target.' },
  'miss-1': { label: 'Overshoot · ahead', short: 'Overshoot', note: 'Past the target, or ahead of it while tracking.' },
  'miss-2': { label: 'Undershoot · behind', short: 'Undershoot', note: 'Short of the target, or behind it while tracking.' },
  'flick-over': { label: 'Flick past the target', short: 'Flick past', note: 'A flick to a target (after a dash or to the next one) that ended past it.' },
  'flick-under': { label: 'Flick short of the target', short: 'Flick short', note: 'A flick to a target (after a dash or to the next one) that ended short of it.' },
  'miss-3': { label: 'Early click', short: 'Early click', note: 'Clicked before reaching the target.' },
  'miss-4': { label: 'Late click', short: 'Late click', note: 'Clicked after passing the target.' },
  'miss-5': { label: 'Off-axis', short: 'Off-axis', note: 'Above or below the target.' },
  'miss-6': { label: 'Still, off target', short: 'Still', note: 'Clicked while not moving, off the target.' },
};

/** A CSS colour as #rrggbb (what a colour input takes), via the canvas's own parsing. */
function toHex(css: string): string {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return '#000000';
  ctx.fillStyle = '#000000';
  ctx.fillStyle = css;
  const v = ctx.fillStyle;
  return v.startsWith('#') ? v : '#000000';
}

/** The colour in use now (the user's, else the theme's). */
const inUse = (k: ReplayToken) => toHex(getComputedStyle(document.documentElement).getPropertyValue(`--${k}`).trim());

/**
 * The replay colours, shared by every place that shows them (Settings and the
 * replay's own settings), so they always agree.
 */
function useReplayColours() {
  const colours = useSyncExternalStore(subscribeReplayColours, getReplayColours);
  // Shown colours follow theme changes (the theme sets the variables on <html>).
  const [, setThemeTick] = useState(0);

  useEffect(() => {
    void loadReplayColours();
    const watch = new MutationObserver(() => setThemeTick((n) => n + 1));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    return () => watch.disconnect();
  }, []);
  const save = (next: ReplayColours) => void saveReplayColours(next);
  const set = (k: ReplayToken, v: string) => save({ ...colours, [k]: v });
  const reset = (k: ReplayToken) => {
    const { [k]: _, ...rest } = colours;
    save(rest);
  };
  const changed = Object.keys(colours).length > 0;
  /** The colour shown for `k`: the user's, else the theme's. */
  const shown = (k: ReplayToken) => colours[k] ?? inUse(k);
  return { colours, shown, set, reset, resetAll: () => save({}), changed };
}

const swatch = 'shrink-0 cursor-pointer rounded border border-line-strong bg-transparent p-0';

/** Colours of the trail and markers in recording replays, on top of the theme (in Settings). */
export function ReplayColourSettings() {
  const { colours, shown, set, reset, resetAll, changed } = useReplayColours();
  return (
    <Section
      title="Replay colours"
      description="The trail and markers in recording replays and exported clips. They stay when you change theme; reset one to use the theme's."
      actions={
        changed && (
          <Button size="sm" variant="ghost" icon={<RotateCcw />} onClick={resetAll}>
            Reset all
          </Button>
        )
      }
    >
      <CardBody className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {REPLAY_TOKENS.map((k) => (
          <div key={k} className="flex items-center gap-3">
            <input
              type="color"
              value={shown(k)}
              onChange={(e) => set(k, e.target.value)}
              className={`size-8 ${swatch}`}
              aria-label={`${LABELS[k].label} colour`}
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-ink">{LABELS[k].label}</div>
              <div className="text-xs text-ink-3">{LABELS[k].note}</div>
            </div>
            {colours[k] && (
              <Tooltip label="Use the theme's colour">
                <IconButton size="icon-sm" variant="ghost" label={`Reset ${LABELS[k].label}`} onClick={() => reset(k)}>
                  <RotateCcw />
                </IconButton>
              </Tooltip>
            )}
          </div>
        ))}
      </CardBody>
    </Section>
  );
}

/** The same colours, compact, for the replay's own settings (next to trail length). */
export function ReplayColourPickers() {
  const { colours, shown, set, reset, resetAll, changed } = useReplayColours();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-ink">Colours</span>
        {changed && (
          <Button size="sm" variant="ghost" icon={<RotateCcw />} onClick={resetAll}>
            Reset
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
        {REPLAY_TOKENS.map((k) => (
          <Tooltip key={k} label={colours[k] ? `${LABELS[k].note} Right-click to use the theme's colour.` : LABELS[k].note}>
            <label
              className="flex min-w-0 cursor-pointer items-center gap-2 text-xs text-ink-2"
              onContextMenu={(e) => {
                if (!colours[k]) return;
                e.preventDefault();
                reset(k);
              }}
            >
              <input type="color" value={shown(k)} onChange={(e) => set(k, e.target.value)} className={`size-5 ${swatch}`} aria-label={`${LABELS[k].label} colour`} />
              <span className="truncate">{LABELS[k].short}</span>
            </label>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
