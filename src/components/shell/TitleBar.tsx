import { getCurrentWindow } from '@tauri-apps/api/window';
import { ArrowLeft, ArrowRight, Copy, Minus, Square, X } from 'lucide-react';
import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { Tooltip } from '../ui';

/** Height of the title bar (Tailwind h-9). */
export const TITLE_BAR = 'h-9';

/** The Navigation API (Chromium, so WebView2): whether there is history to go back or forward to. */
type NavigationLike = EventTarget & { canGoBack: boolean; canGoForward: boolean };
const navigation = (window as unknown as { navigation?: NavigationLike }).navigation;

/**
 * The window's title bar (the native one is turned off in tauri.conf.json):
 * back and forward on the left, an area to drag the window by (double-click
 * maximises), and minimise, maximise and close on the right.
 */
export function TitleBar() {
  return (
    <header data-tauri-drag-region className={cn(TITLE_BAR, 'flex shrink-0 select-none items-center border-b border-line bg-surface pl-4')}>
      <HistoryButtons />
      <div data-tauri-drag-region className="h-full flex-1" />
      <WindowControls />
    </header>
  );
}

/** Back and forward through the pages visited, like a browser's; also Alt+← / Alt+→ and a mouse's side buttons. */
function HistoryButtons() {
  const [, update] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!navigation) return;
    navigation.addEventListener('currententrychange', update);
    return () => navigation.removeEventListener('currententrychange', update);
  }, []);
  useEffect(() => {
    // Handled here, and the webview's own handling stopped, so a press never steps twice.
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
      if (e.key === 'ArrowLeft') history.back();
      else if (e.key === 'ArrowRight') history.forward();
      else return;
      e.preventDefault();
    };
    // Mouse buttons 3 and 4 are the side (back / forward) buttons.
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.type === 'mouseup') {
        if (e.button === 3) history.back();
        else history.forward();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onMouse);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onMouse);
      window.removeEventListener('mouseup', onMouse);
    };
  }, []);
  // Without the Navigation API, both stay enabled (going past either end does nothing).
  const canBack = navigation?.canGoBack ?? true;
  const canForward = navigation?.canGoForward ?? true;
  return (
    <div className="flex items-center gap-3">
      <ArrowButton label="Back (Alt+←)" disabled={!canBack} onClick={() => history.back()}>
        <ArrowLeft />
      </ArrowButton>
      <ArrowButton label="Forward (Alt+→)" disabled={!canForward} onClick={() => history.forward()}>
        <ArrowRight />
      </ArrowButton>
    </div>
  );
}

/** Just the arrow: no background, it brightens on hover and dims when there's nowhere to go. */
function ArrowButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip label={label} side="bottom">
      <button
        type="button"
        aria-label={label.replace(/ \(.*\)$/, '')}
        disabled={disabled}
        onClick={onClick}
        className="p-1 text-ink-2 transition-colors hover:text-ink disabled:text-ink-3/40 [&_svg]:size-4"
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** Minimise, maximise / restore and close, in the Windows style. */
function WindowControls() {
  const win = getCurrentWindow();
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let off: (() => void) | undefined;
    const check = () => win.isMaximized().then(setMaximized, () => {});
    check();
    win.onResized(check).then((u) => (off = u), () => {});
    return () => off?.();
  }, [win]);
  return (
    <div className="flex h-full">
      <ControlButton label="Minimise" onClick={() => win.minimize()}>
        <Minus />
      </ControlButton>
      <ControlButton label={maximized ? 'Restore' : 'Maximise'} onClick={() => win.toggleMaximize()}>
        {maximized ? <Copy className="-scale-x-100" /> : <Square />}
      </ControlButton>
      <ControlButton label="Close" danger onClick={() => win.close()}>
        <X />
      </ControlButton>
    </div>
  );
}

function ControlButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'flex h-full w-11 items-center justify-center text-ink-2 transition-colors [&_svg]:size-3.5 [&_svg]:stroke-[1.5]',
        danger ? 'hover:bg-[#c42b1c] hover:text-white' : 'hover:bg-surface-2 hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}
