import { useLiveQuery } from 'dexie-react-hooks';
import { BarChart3, Crosshair, FolderOpen, Trophy } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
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
import { Button, ConfirmProvider, Empty, PrivacyNote, TooltipProvider } from './components/ui';
import { db } from './lib/db';
import { isDesktop } from './lib/desktop';
import { href, useRoute, type Route } from './lib/router';
import { changeStatsDir, STATS_DIR_IN_STEAM, USUAL_STATS_DIR } from './lib/statsSync';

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

/** First run, before any KovaaK's runs are loaded: what Hone does and the one step to start. */
function NoRuns() {
  const steps: { icon: ReactNode; title: string; body: ReactNode }[] = [
    {
      icon: <FolderOpen />,
      title: 'Load your runs',
      body: isDesktop
        ? "Hone finds KovaaK's stats folder through Steam and watches it for new runs."
        : "Choose KovaaK's stats folder and Hone reads every run in it, with the scores and settings of each.",
    },
    {
      icon: <Trophy />,
      title: 'Import a benchmark',
      body: 'Paste the link to a benchmark sheet, such as Viscose or Voltaic, to see the rank of every personal best.',
    },
    {
      icon: <BarChart3 />,
      title: 'Find what to train',
      body: 'Analysis shows how your scores move over time and which scenarios hold you back from the next rank.',
    },
  ];
  return (
    <div className="mx-auto max-w-3xl rounded-xl border border-line bg-surface p-6 shadow-xs sm:p-8">
      <span className="flex size-11 items-center justify-center rounded-ui bg-accent-soft text-accent [&_svg]:size-5" aria-hidden>
        <Crosshair />
      </span>
      <h1 className="mt-4 text-xl font-semibold tracking-tight text-ink">No KovaaK's runs yet</h1>
      <p className="mt-1.5 text-ink-2">
        Hone ranks your KovaaK's scores against benchmarks and shows where to improve. Start by loading your runs.
      </p>
      <ol className="mt-6 grid gap-3 sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="rounded-ui border border-line p-4">
            <div className="flex items-center gap-2 text-accent [&_svg]:size-4">
              {s.icon}
              <span className="text-xs font-semibold uppercase tracking-wider">Step {i + 1}</span>
            </div>
            <p className="mt-2 font-medium text-ink">{s.title}</p>
            <p className="mt-1 text-sm text-ink-3">{s.body}</p>
          </li>
        ))}
      </ol>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        {isDesktop ? (
          <Button asChild>
            <a href={href({ page: 'settings', tab: 'games' })}>Stats folder settings</a>
          </Button>
        ) : (
          <Button onClick={changeStatsDir}>
            <FolderOpen /> Choose stats folder
          </Button>
        )}
        {isDesktop && <span className="text-sm text-ink-3">Not found? Choose it in Settings → Games & folders.</span>}
      </div>
      {!isDesktop && (
        <div className="mt-3 space-y-1 text-sm text-ink-3">
          <p>
            Usually <code className="break-all text-ink-2">{USUAL_STATS_DIR}</code>
          </p>
          <p>In Steam: {STATS_DIR_IN_STEAM}.</p>
        </div>
      )}
      <PrivacyNote title="Stays on this computer" className="mt-6">
        {isDesktop
          ? 'Your runs are read from the stats folder and stored on this computer. Nothing is uploaded.'
          : 'The files are read in your browser and stored in it. Nothing is uploaded.'}
      </PrivacyNote>
    </div>
  );
}
