import { useCallback, useEffect, useState } from 'react';
import { applyAimSettings, useAimStatus } from '../../lib/aim/service';
import { loadAimSettings, saveAimSettings, type AimSettings as Settings } from '../../lib/aim/settings';
import { errorMessage } from '../../lib/format';

/** Saves the settings and applies them to the capture. */
export type Update = (next: Settings) => Promise<void>;

/** Aim settings, saved and sent to the capture on every change. */
export function useAimSettings(): { s: Settings | undefined; update: Update; error: string | null } {
  const [s, setS] = useState<Settings>();
  const [error, setError] = useState<string | null>(null);
  const status = useAimStatus();
  // Reload when capture is switched on or off elsewhere (the sidebar).
  const off = status.state === 'off';
  useEffect(() => {
    loadAimSettings().then(setS);
  }, [off]);
  const update = useCallback<Update>(async (next) => {
    setS(next);
    setError(null);
    try {
      await saveAimSettings(next);
      await applyAimSettings(next);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  return { s, update, error };
}
