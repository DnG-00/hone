import { FolderOpen, RefreshCw } from 'lucide-react';
import { setUpdateCheckEnabled, useUpdateCheckEnabled } from '../../lib/benchmarkUpdates';
import { isDesktop } from '../../lib/desktop';
import { href } from '../../lib/router';
import { changeStatsDir, rescanStats, STATS_DIR_IN_STEAM, useStatsSync, USUAL_STATS_DIR } from '../../lib/statsSync';
import { canRememberDir } from '../../lib/webStats';
import { CaptureSettings, DebugSettings, GamesAndFolders, StorageSettings, VideoSettings } from '../aim/AimSettings';
import { Button, CardBody, HintTooltips, ImportSummary, PageHeader, PrivacyNote, Section, Switch, TabList, TabPanel, Tabs } from '../ui';
import { AppearanceSettings } from './AppearanceSettings';
import { ReplayColourSettings } from './ReplayColourSettings';

const SETTINGS_TABS = [
  { value: 'capture', label: 'Capture' },
  // Everything that points Hone at a folder or a program, in one place.
  { value: 'games', label: 'Games & folders' },
  { value: 'video', label: 'Video' },
  { value: 'storage', label: 'Storage' },
  { value: 'appearance', label: 'Appearance' },
] as const;

/** Tabs that were merged into another (old links still land in the right place). */
const MOVED: Record<string, string> = { data: 'games' };

/** Capture, video and storage are about aim capture: desktop only. In the browser, Games & folders holds only the stats folder. */
const TABS = isDesktop
  ? [...SETTINGS_TABS]
  : SETTINGS_TABS.filter((t) => t.value === 'games' || t.value === 'appearance').map((t) => (t.value === 'games' ? { ...t, label: 'Stats folder' } : t));

const DEFAULT_TAB = isDesktop ? 'capture' : 'games';

export function SettingsPage({ tab = DEFAULT_TAB }: { tab?: string }) {
  const wanted = MOVED[tab] ?? tab;
  const current = TABS.some((t) => t.value === wanted) ? wanted : DEFAULT_TAB;
  return (
    // One step larger than the shared components' defaults, for this page only;
    // card headings (`h3.text-xs`) two steps, so they stand out.
    <div className="[&_.text-sm]:text-[15px] [&_.text-xs]:text-[13px] [&_h3.text-xs]:text-[15px]">
      <HintTooltips>
        <PageHeader title="Settings" />
        <Tabs value={current} onChange={(t) => (location.hash = href({ page: 'settings', tab: t }))}>
          <TabList tabs={TABS} />
          <TabPanel value="capture">
            <CaptureSettings />
            <DebugSettings />
          </TabPanel>
          <TabPanel value="games">
            <StatsFolderCard />
            <BenchmarkUpdatesCard />
            {isDesktop && <GamesAndFolders />}
          </TabPanel>
          <TabPanel value="video">
            <VideoSettings />
          </TabPanel>
          <TabPanel value="storage">
            <StorageSettings />
          </TabPanel>
          <TabPanel value="appearance">
            <AppearanceSettings />
            {isDesktop && <ReplayColourSettings />}
          </TabPanel>
        </Tabs>
      </HintTooltips>
    </div>
  );
}

/** Whether Hone reads imported benchmark sheets again at launch to spot changes. */
function BenchmarkUpdatesCard() {
  const on = useUpdateCheckEnabled();
  if (on === undefined) return null;
  return (
    <Section title="Benchmark updates">
      <CardBody>
        <Switch
          checked={on}
          onChange={(v) => void setUpdateCheckEnabled(v)}
          label="Check imported benchmark sheets for changes when Hone starts"
          description="Reads each sheet from Google again (at most every 6 hours) and tells you on the Benchmarks page when its rank scores, scenarios or tabs have changed. Nothing is updated until you press Refresh."
        />
      </CardBody>
    </Section>
  );
}

function StatsFolderCard() {
  const { dir, status } = useStatsSync();
  return (
    <Section
      title="KovaaK's stats folder"
      description={
        isDesktop
          ? 'Hone reads it to name recordings by scenario, convert movement to degrees using your sensitivity, and rank you on benchmarks. Found through Steam and watched for new runs.'
          : canRememberDir
            ? 'Hone reads it to rank you on benchmarks and analyse your scores. Your browser remembers the folder: press Sync after playing to import new runs.'
            : 'Hone reads it to rank you on benchmarks and analyse your scores. This browser can’t remember the folder: press Sync and choose it again after playing to import new runs (Chrome and Edge remember it).'
      }
    >
      <CardBody className="space-y-3">
        <PrivacyNote>
          {isDesktop
            ? 'Hone reads only the stats CSV files in this folder, and only on this PC.'
            : 'Hone reads only the stats CSV files in this folder, inside your browser. Nothing is uploaded: your runs are stored in this browser only, so clearing its site data removes them.'}
        </PrivacyNote>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded-ui bg-surface-2 px-2.5 py-1.5 text-xs break-all">{dir === undefined ? 'Looking…' : (dir ?? (isDesktop ? 'Not found' : 'None chosen'))}</code>
          <Button size="sm" icon={<FolderOpen />} onClick={changeStatsDir}>
            {dir ? 'Change…' : 'Choose…'}
          </Button>
          {dir && (
            <Button size="sm" variant="ghost" icon={<RefreshCw />} loading={status.kind === 'busy'} onClick={rescanStats}>
              {isDesktop ? 'Rescan' : 'Sync again'}
            </Button>
          )}
        </div>
        {status.kind === 'done' && <ImportSummary result={status.result} />}
        {status.kind === 'error' && <p className="text-xs text-bad">{status.message}</p>}
        {dir === null && (
          <p className="text-xs text-ink-3">
            Usually <code>{USUAL_STATS_DIR}</code>. In Steam: {STATS_DIR_IN_STEAM}.
          </p>
        )}
      </CardBody>
    </Section>
  );
}
