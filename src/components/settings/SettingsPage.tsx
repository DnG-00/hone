import { FolderOpen, RefreshCw } from 'lucide-react';
import { href } from '../../lib/router';
import { changeStatsDir, rescanStats, useStatsSync } from '../../lib/statsSync';
import { CaptureSettings, DebugSettings, StorageSettings, VideoSettings } from '../aim/AimSettings';
import { Button, CardBody, HintTooltips, ImportSummary, PageHeader, PrivacyNote, Section, TabList, TabPanel, Tabs } from '../ui';
import { AppearanceSettings } from './AppearanceSettings';
import { ReplayColourSettings } from './ReplayColourSettings';

const SETTINGS_TABS = [
  { value: 'capture', label: 'Capture' },
  { value: 'video', label: 'Video' },
  { value: 'storage', label: 'Storage' },
  { value: 'appearance', label: 'Appearance' },
  { value: 'data', label: 'Data' },
] as const;

export function SettingsPage({ tab = 'capture' }: { tab?: string }) {
  const current = SETTINGS_TABS.some((t) => t.value === tab) ? tab : 'capture';
  return (
    // One step larger than the shared components' defaults, for this page only;
    // card headings (`h3.text-xs`) two steps, so they stand out.
    <div className="[&_.text-sm]:text-[15px] [&_.text-xs]:text-[13px] [&_h3.text-xs]:text-[15px]">
      <HintTooltips>
        <PageHeader title="Settings" />
        <Tabs value={current} onChange={(t) => (location.hash = href({ page: 'settings', tab: t }))}>
          <TabList tabs={[...SETTINGS_TABS]} />
          <TabPanel value="capture">
            <CaptureSettings />
          </TabPanel>
          <TabPanel value="video">
            <VideoSettings />
          </TabPanel>
          <TabPanel value="storage">
            <StorageSettings />
          </TabPanel>
          <TabPanel value="appearance">
            <AppearanceSettings />
            <ReplayColourSettings />
          </TabPanel>
          <TabPanel value="data">
            <StatsFolderCard />
            <DebugSettings />
          </TabPanel>
        </Tabs>
      </HintTooltips>
    </div>
  );
}

function StatsFolderCard() {
  const { dir, status } = useStatsSync();
  return (
    <Section
      title="KovaaK's stats folder"
      description="Hone reads it to name recordings by scenario, convert movement to degrees using your sensitivity, and rank you on benchmarks. Found through Steam and watched for new runs."
    >
      <CardBody className="space-y-3">
        <PrivacyNote>Hone reads only the stats CSV files in this folder, and only on this PC.</PrivacyNote>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded-ui bg-surface-2 px-2.5 py-1.5 text-xs break-all">{dir === undefined ? 'Looking…' : (dir ?? 'Not found')}</code>
          <Button size="sm" icon={<FolderOpen />} onClick={changeStatsDir}>
            {dir ? 'Change…' : 'Choose…'}
          </Button>
          {dir && (
            <Button size="sm" variant="ghost" icon={<RefreshCw />} loading={status.kind === 'busy'} onClick={rescanStats}>
              Rescan
            </Button>
          )}
        </div>
        {status.kind === 'done' && <ImportSummary result={status.result} />}
        {status.kind === 'error' && <p className="text-xs text-bad">{status.message}</p>}
        {dir === null && (
          <p className="text-xs text-ink-3">
            Usually <code>C:\Program Files (x86)\Steam\steamapps\common\FPSAimTrainer\FPSAimTrainer\stats</code>. In
            Steam: right-click KovaaK's → Manage → Browse local files → FPSAimTrainer → stats.
          </p>
        )}
      </CardBody>
    </Section>
  );
}
