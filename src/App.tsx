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

  if (!isDesktop) {
    return (
      <div className="mx-auto max-w-prose px-4 py-16 text-ink-2">
        Hone runs as a desktop app. Start it with <code>npm run tauri dev</code>.
      </div>
    );
  }

  return (
    <Providers>
      {/* The title bar stays put; the page scrolls in its own area under it. */}
      <div className="flex h-screen flex-col">
        <TitleBar />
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

function Page({ route }: { route: Route }) {
  const runs = useLiveQuery(() => db.runs.toArray(), []);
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

function NoRuns() {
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
