import { BarChart3, Crosshair, Film, FolderOpen, Pause, Play, RefreshCw, Settings, Trophy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { startBenchmarkUpdateCheck, usePendingUpdates } from '../../lib/benchmarkUpdates';
import {
  applyAimSettings,
  pauseCompression,
  resumeCompression,
  startAimService,
  useAimStatus,
  useCompressPaused,
  useCompressProgress,
} from '../../lib/aim/service';
import { gameName, loadAimSettings, saveAimSettings, type AimSettings } from '../../lib/aim/settings';
import { cn } from '../../lib/cn';
import { isDesktop } from '../../lib/desktop';
import { href, type Route } from '../../lib/router';
import { changeStatsDir, rescanStats, startStatsSync, STATS_DIR_IN_STEAM, useStatsSync, USUAL_STATS_DIR } from '../../lib/statsSync';
import { IconButton, Switch, Tooltip } from '../ui';

const NAV: { label: string; icon: ReactNode; to: Route; match: Route['page'][] }[] = [
  { label: 'Aim', icon: <Crosshair />, to: { page: 'aim' }, match: ['aim'] },
  { label: 'Recordings', icon: <Film />, to: { page: 'recordings' }, match: ['recordings', 'scenarioRecordings', 'aimRecording'] },
  { label: 'Benchmarks', icon: <Trophy />, to: { page: 'benchmarks' }, match: ['benchmarks'] },
  { label: 'Analysis', icon: <BarChart3 />, to: { page: 'analysis' }, match: ['analysis', 'aimScenario'] },
];

/** In the browser: no aim capture, so no Aim or Recordings; Benchmarks is the start page. */
const WEB_NAV: typeof NAV = [
  { label: 'Benchmarks', icon: <Trophy />, to: { page: 'benchmarks' }, match: ['benchmarks', 'aim'] },
  NAV[3],
];

/** App navigation, recording status and stats-folder sync. Starts both background services. */
export function Sidebar({ route }: { route: Route }) {
  useEffect(() => {
    startAimService().catch((e) => console.warn('aim service', e));
    startStatsSync();
    startBenchmarkUpdateCheck();
  }, []);
  const benchmarksChanged = usePendingUpdates().size > 0;

  return (
    <aside className="flex h-full w-56 shrink-0 flex-col overflow-y-auto border-r border-line bg-surface">
      <a href={href({ page: isDesktop ? 'aim' : 'benchmarks' })} className="flex items-center gap-2.5 px-5 py-5 text-lg font-semibold tracking-tight">
        <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-6" />
        Hone
      </a>
      <nav className="flex flex-col gap-0.5 px-3">
        {(isDesktop ? NAV : WEB_NAV).map((n) => (
          <NavItem
            key={n.label}
            icon={n.icon}
            to={href(n.to)}
            active={n.match.includes(route.page)}
            dot={n.to.page === 'benchmarks' && benchmarksChanged ? 'A benchmark sheet has changed online' : undefined}
          >
            {n.label}
          </NavItem>
        ))}
      </nav>
      <div className="mt-auto space-y-1 border-t border-line p-3">
        {isDesktop && <RecordingStatus />}
        <StatsStatus />
        {isDesktop && <CompressStatus />}
        <NavItem icon={<Settings />} to={href({ page: 'settings' })} active={route.page === 'settings'}>
          Settings
        </NavItem>
      </div>
    </aside>
  );
}

/** `dot`: marks the item with an accent dot; the text is its tooltip and screen-reader label. */
function NavItem({ icon, to, active, dot, children }: { icon: ReactNode; to: string; active: boolean; dot?: string; children: ReactNode }) {
  return (
    <a
      href={to}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex items-center gap-2.5 rounded-ui px-2.5 py-2 text-sm font-medium transition-colors [&_svg]:size-4',
        active ? 'bg-accent-soft text-accent' : 'text-ink-2 hover:bg-surface-2 hover:text-ink',
      )}
    >
      {icon}
      {children}
      {dot && (
        <Tooltip label={dot}>
          <span className="ml-auto inline-block size-2 shrink-0 rounded-full bg-accent">
            <span className="sr-only">{dot}</span>
          </span>
        </Tooltip>
      )}
    </a>
  );
}

const DOT = { off: 'bg-ink-3/40', idle: 'bg-ink-3', recording: 'bg-bad animate-pulse', warning: 'bg-warn', unsupported: 'bg-ink-3/40' };

/** Title, controls on the right, and a status line with a dot underneath. */
function StatusRow({
  title,
  dot,
  line,
  lineTitle,
  tip,
  children,
  flush,
}: {
  title: string;
  dot: string;
  line: React.ReactNode;
  lineTitle?: string;
  /** A tooltip on the status line (in place of `lineTitle`). */
  tip?: React.ReactNode;
  children?: React.ReactNode;
  flush?: boolean;
}) {
  const status = (
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-ink-3" title={tip ? undefined : lineTitle}>
      <span className={cn('inline-block size-1.5 shrink-0 rounded-full', dot)} aria-hidden />
      <span className="truncate">{line}</span>
    </p>
  );
  return (
    <div className="rounded-ui px-2.5 py-2">
      <div className="flex min-h-7 items-center gap-2">
        <span className="text-sm font-medium text-ink">{title}</span>
        {/* Icon buttons have padding around the icon: pull them out so the icon lines up with the switch's edge. */}
        <span className={cn('ml-auto flex items-center', flush && '-mr-1.5')}>{children}</span>
      </div>
      {tip ? (
        <Tooltip label={tip} side="right">
          {status}
        </Tooltip>
      ) : (
        status
      )}
    </div>
  );
}

function RecordingStatus() {
  const status = useAimStatus();
  const [settings, setSettings] = useState<AimSettings>();
  const off = status.state === 'off';
  useEffect(() => {
    loadAimSettings().then(setSettings);
  }, [off]);

  const toggle = async (enabled: boolean) => {
    if (!settings) return;
    const next = { ...settings, enabled };
    setSettings(next);
    await saveAimSettings(next);
    await applyAimSettings(next);
  };

  const line = {
    off: 'Off',
    idle: 'Waiting for your trainer',
    recording: `Capturing${status.game ? ` ${gameName(settings, status.game)}` : ''} · ${status.fps.toFixed(0)} fps`,
    warning: status.message ?? 'Something is wrong',
    unsupported: 'Not available on this PC',
  }[status.state];

  return (
    <StatusRow title="Aim capture" dot={DOT[status.state]} line={line} lineTitle={status.message ?? line}>
      {status.state !== 'unsupported' && settings && (
        <Switch checked={settings.enabled} onChange={toggle} label="Aim capture" hideLabel />
      )}
    </StatusRow>
  );
}

/** Shown only while saved videos are being compressed, or that is paused (see lib/aim/compressVideos.ts). */
function CompressStatus() {
  const p = useCompressProgress();
  const paused = useCompressPaused();
  const videosLeft = (n: number) => (n === 1 ? '1 video left' : `${n} videos left`);
  if (paused) {
    return (
      <StatusRow
        title="Compression paused"
        dot="bg-ink-3"
        line={paused.left ? `Paused · ${videosLeft(paused.left)}` : 'Paused'}
        lineTitle="Paused until you resume it or restart Hone. To stop it for good, set Compress videos to Off in the settings."
        flush
      >
        <IconButton size="icon-sm" variant="ghost" className="bg-transparent" label="Resume compressing" onClick={resumeCompression}>
          <Play />
        </IconButton>
      </StatusRow>
    );
  }
  if (!p) return null;
  const line = `${Math.floor(p.done * 100)}% · ${p.left === 1 ? 'last video' : videosLeft(p.left)}`;
  return (
    <StatusRow
      title="Compressing videos"
      dot="bg-accent animate-pulse"
      line={line}
      lineTitle="Shrinking saved videos while you're not playing. It stops as soon as a game is focused."
      flush
    >
      <IconButton size="icon-sm" variant="ghost" className="bg-transparent" label="Pause compressing" onClick={pauseCompression}>
        <Pause />
      </IconButton>
    </StatusRow>
  );
}

/** The folder in use, and where KovaaK's keeps it by default. */
function StatsFolderTip({ dir }: { dir: string | null | undefined }) {
  return (
    <div className="space-y-1.5 break-all">
      {dir && (
        <p>
          <span className="opacity-70">Reading:</span> {dir}
        </p>
      )}
      <p>
        <span className="opacity-70">Usually:</span> {USUAL_STATS_DIR}
      </p>
      <p className="break-normal opacity-70">In Steam: {STATS_DIR_IN_STEAM}.</p>
    </div>
  );
}

function StatsStatus() {
  const { dir, status } = useStatsSync();
  const busy = status.kind === 'busy';
  const runs = (n: number) => `${n.toLocaleString()} run${n === 1 ? '' : 's'}`;
  let line: React.ReactNode;
  let dot = 'bg-good';
  if (dir === undefined) [line, dot] = ['Looking for the folder…', 'bg-ink-3/40'];
  else if (dir === null) [line, dot] = [isDesktop ? 'Folder not found' : 'No folder chosen', 'bg-warn'];
  else if (busy) line = 'Importing…';
  else if (status.kind === 'error') [line, dot] = [status.message, 'bg-bad'];
  else if (status.kind === 'done') {
    const { added, skipped, failed } = status.result;
    line = (
      <>
        {added ? `${runs(added)} added` : `Up to date · ${runs(skipped)}`}
        {failed.length > 0 && (
          <>
            {' · '}
            <a className="text-bad hover:underline" href={href({ page: 'settings', tab: 'games' })}>
              {failed.length} failed
            </a>
          </>
        )}
      </>
    );
  } else if (isDesktop) line = 'Watching for new runs';
  // The browser can't watch the folder: new runs come in on a sync.
  else [line, dot] = ['Sync to import new runs', 'bg-ink-3'];

  return (
    <StatusRow title="KovaaK's stats" dot={dot} line={line} tip={<StatsFolderTip dir={dir} />} flush>
      {dir && (
        <IconButton size="icon-sm" variant="ghost" className="bg-transparent" label={isDesktop ? 'Check for new runs' : 'Sync again'} onClick={rescanStats} disabled={busy}>
          <RefreshCw className={busy ? 'animate-spin' : undefined} />
        </IconButton>
      )}
      <IconButton size="icon-sm" variant="ghost" className="bg-transparent" label={dir ? 'Change stats folder' : 'Choose stats folder'} onClick={changeStatsDir}>
        <FolderOpen />
      </IconButton>
    </StatusRow>
  );
}
