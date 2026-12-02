import { useEffect, useRef, useState } from 'react';
import { applyAimSettings, startAimService, useAimStatus } from '../../lib/aim/service';
import { gameName, loadAimSettings, saveAimSettings, type AimSettings } from '../../lib/aim/settings';
import { href } from '../../lib/router';
import { secondary } from '../ImportBar';

const colors = {
  off: 'bg-ink-3/40',
  idle: 'bg-ink-3',
  recording: 'bg-bad',
  warning: 'bg-warn',
  unsupported: 'bg-ink-3/40',
};

const labels = {
  off: 'Aim recording off',
  idle: 'Aim recording: waiting for a game',
  recording: 'Recording aim',
  warning: 'Aim recording: problem',
  unsupported: 'Aim recording unavailable',
};

/** Header indicator for aim capture, with a quick off switch. Starts the service. */
export function AimStatusDot() {
  const status = useAimStatus();
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<AimSettings>();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    startAimService().catch((e) => console.warn('aim service', e));
  }, []);

  useEffect(() => {
    if (!open) return;
    loadAimSettings().then(setSettings);
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  if (status.state === 'off' || status.state === 'unsupported') return null;

  const toggle = async () => {
    if (!settings) return;
    const next = { ...settings, enabled: !settings.enabled };
    await saveAimSettings(next);
    await applyAimSettings(next);
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative">
      <button
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-ink-2 hover:bg-surface-2"
        onClick={() => setOpen((o) => !o)}
        title={labels[status.state]}
        aria-expanded={open}
      >
        <span
          className={`inline-block size-2 rounded-full ${colors[status.state]} ${status.state === 'recording' ? 'animate-pulse' : ''}`}
          aria-hidden
        />
        Aim
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-72 rounded-lg border border-line bg-surface p-3 text-sm shadow-lg">
          <div className="font-medium">{labels[status.state]}</div>
          {status.game && <div className="text-ink-2">{gameName(settings, status.game)}</div>}
          {status.state === 'recording' && (
            <div className="num mt-1 text-xs text-ink-3">
              {status.fps.toFixed(0)} frames/s · {status.processMs.toFixed(1)} ms per frame
            </div>
          )}
          {status.message && <p className="mt-2 text-xs text-ink-2">{status.message}</p>}
          <div className="mt-3 flex gap-2">
            <button className={secondary} onClick={toggle}>
              Turn off
            </button>
            <a className={`${secondary} inline-flex items-center`} href={href({ page: 'aim' })} onClick={() => setOpen(false)}>
              Aim page
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
