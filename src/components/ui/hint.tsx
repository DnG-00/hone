import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { HintsAsTooltips } from './hint-context';
import { Tooltip } from './tooltip';

/**
 * Inside this, card descriptions, field hints and switch descriptions are shown
 * as an info icon with a tooltip instead of text under the label.
 */
export function HintTooltips({ children }: { children: ReactNode }) {
  return <HintsAsTooltips.Provider value>{children}</HintsAsTooltips.Provider>;
}

/** Info icon that shows `children` on hover or keyboard focus. */
export function InfoTip({ children }: { children: ReactNode }) {
  return (
    <Tooltip label={<span className="block max-w-xs text-[13px] leading-snug normal-case tracking-normal">{children}</span>}>
      <button
        type="button"
        aria-label="More info"
        className="inline-flex shrink-0 cursor-help rounded-full text-ink-3 outline-none transition-colors hover:text-ink focus-visible:text-ink focus-visible:ring-2 focus-visible:ring-ring/30"
      >
        <Info className="size-3.5" aria-hidden />
      </button>
    </Tooltip>
  );
}
