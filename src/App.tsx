import { useLiveQuery } from 'dexie-react-hooks';
import { lazy, Suspense } from 'react';
import { AimPage } from './components/aim/overview/AimPage';
import { RecordingsPage } from './components/aim/RecordingsPage';
import { AimRecordingPage } from './components/aim/recording/AimRecordingPage';
import { AimScenarioPage } from './components/aim/AimScenarioPage';
import { ScenarioRecordingsPage } from './components/aim/ScenarioRecordingsPage';
import { Analysis } from './components/Analysis';
import { Benchmarks } from './components/Benchmarks';
import { SettingsPage } from './components/settings/SettingsPage';
import { Sidebar } from './components/shell/Sidebar';
import { TitleBar } from './components/shell/TitleBar';
import { Button, ConfirmProvider, Empty, TooltipProvider } from './components/ui';
import { db } from './lib/db';
import { isDesktop } from './lib/desktop';
import { href, useRoute, type Route } from './lib/router';
import { changeStatsDir } from './lib/statsSync';

const Gallery = import.meta.env.DEV ? lazy(() => import('./components/ui/Gallery')) : () => null;

export default function App() {
  const route = useRoute();

  if (import.meta.env.DEV && route.page === 'ui') {
    return (
      <Providers>
        <Suspense>
          <Gallery />
        </Suspense>
      </Providers>
    );
  }

  return (
    <Providers>
      {/* The title bar stays put; the page scrolls in its own area under it. In a browser, the browser's own bar does its job. */}
      <div className="flex h-screen flex-col">
        {isDesktop && <TitleBar />}
        <div className="flex min-h-0 flex-1">
          <Sidebar route={route} />
          <main id="page-scroll" className="min-w-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[1400px] px-5 py-5">
              <Page route={route} />
            </div>
          </main>
        </div>
      </div>
    </Providers>
  );
}

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider>
      <ConfirmProvider>{children}</ConfirmProvider>
    </TooltipProvider>
  );
}

/** Pages built on aim capture, which only the desktop app can do. */
const AIM_PAGES: Route['page'][] = ['recordings', 'scenarioRecordings', 'aimRecording', 'aimScenario'];

function Page({ route }: { route: Route }) {
  const runs = useLiveQuery(() => db.runs.toArray(), []);
  if (!isDesktop) {
    // The browser starts on Benchmarks (Aim is the desktop app's start page).
    if (route.page === 'aim' || route.page === 'ui') route = { page: 'benchmarks' };
    else if (AIM_PAGES.includes(route.page)) return <DesktopOnly />;
  }
  switch (route.page) {
    case 'aim':
    case 'ui':
      return <AimPage />;
    case 'recordings':
      return <RecordingsPage />;
    case 'aimRecording':
      return <AimRecordingPage id={route.id} />;
    case 'scenarioRecordings':
      return <ScenarioRecordingsPage name={route.name} />;
    case 'aimScenario':
      return <AimScenarioPage name={route.name} />;
    case 'settings':
      return <SettingsPage tab={route.tab} />;
  }
  if (runs === undefined) return null;
  if (runs.length === 0) return <NoRuns />;
  return route.page === 'analysis' ? <Analysis runs={runs} selectedId={route.id} /> : <Benchmarks runs={runs} selectedId={route.id} />;
}

function DesktopOnly() {
  return (
    <Empty
      title="Only in the desktop app"
      action={
        <Button asChild>
          <a href={href({ page: 'benchmarks' })}>Go to Benchmarks</a>
        </Button>
      }
    >
      Aim capture, recordings and replays record your screen and mouse while you play, which a web page can't do. The
      Hone desktop app for Windows has them; here you get Benchmarks and Analysis from your KovaaK's stats.
    </Empty>
  );
}

function NoRuns() {
  if (!isDesktop) {
    return (
      <Empty title="No KovaaK's runs yet" action={<Button onClick={changeStatsDir}>Choose stats folder</Button>}>
        Benchmarks and Analysis rank your KovaaK's scores. Choose KovaaK's stats folder, usually{' '}
        <code className="break-all">C:\Program Files (x86)\Steam\steamapps\common\FPSAimTrainer\FPSAimTrainer\stats</code>{' '}
        (in Steam: right-click KovaaK's → Manage → Browse local files → FPSAimTrainer → stats). The files are read in
        your browser and stay on this computer: nothing is uploaded.
      </Empty>
    );
  }
  return (
    <Empty
      title="No KovaaK's runs yet"
      action={
        <Button asChild>
          <a href={href({ page: 'settings', tab: 'games' })}>Stats folder settings</a>
        </Button>
      }
    >
      Benchmarks and Analysis rank your KovaaK's scores. Hone reads them from the stats folder, which it finds through
      Steam and watches for new runs. If it isn't found, choose it in Settings → Games & folders.
    </Empty>
  );
}
