import { useLiveQuery } from 'dexie-react-hooks';
import { AimPage } from './components/aim/AimPage';
import { AimRecordingPage } from './components/aim/AimRecordingPage';
import { AimStatusDot } from './components/aim/AimStatusDot';
import { Analysis } from './components/Analysis';
import { Benchmarks } from './components/Benchmarks';
import { Coach } from './components/Coach';
import { DesktopImportBar } from './components/DesktopImportBar';
import { ImportBar } from './components/ImportBar';
import { ScenarioDetail } from './components/ScenarioDetail';
import { ScenarioList } from './components/ScenarioList';
import { Sessions } from './components/Sessions';
import { Train } from './components/Train';
import { db } from './lib/db';
import { isDesktop } from './lib/desktop';
import { href, useRoute } from './lib/router';

export default function App() {
  const runs = useLiveQuery(() => db.runs.toArray(), []);
  const route = useRoute();

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 py-5">
        <a href={href({ page: 'scenarios' })} className="flex items-center gap-2 text-lg font-semibold">
          <img src="/favicon.svg" alt="" className="size-6" />
          Hone
        </a>
        {runs && (runs.length > 0 || isDesktop) && (
          <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <NavLink active={route.page === 'scenarios' || route.page === 'scenario'} to={href({ page: 'scenarios' })}>
              Scenarios
            </NavLink>
            <NavLink active={route.page === 'sessions'} to={href({ page: 'sessions' })}>
              Sessions
            </NavLink>
            <NavLink active={route.page === 'benchmarks'} to={href({ page: 'benchmarks' })}>
              Benchmarks
            </NavLink>
            <NavLink active={route.page === 'analysis'} to={href({ page: 'analysis' })}>
              Analysis
            </NavLink>
            <NavLink active={route.page === 'train'} to={href({ page: 'train' })}>
              Train
            </NavLink>
            <NavLink active={route.page === 'coach'} to={href({ page: 'coach' })}>
              Coach
            </NavLink>
            <NavLink active={route.page === 'aim' || route.page === 'aimRecording'} to={href({ page: 'aim' })}>
              Aim
            </NavLink>
          </nav>
        )}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {isDesktop && <AimStatusDot />}
          {isDesktop ? <DesktopImportBar /> : <ImportBar />}
        </div>
      </header>

      <main>
        {runs === undefined ? null : route.page === 'aim' ? (
          <AimPage />
        ) : route.page === 'aimRecording' ? (
          <AimRecordingPage id={route.id} />
        ) : runs.length === 0 ? (
          <EmptyState />
        ) : route.page === 'scenario' ? (
          <ScenarioDetail name={route.name} runs={runs} />
        ) : route.page === 'coach' ? (
          <Coach runs={runs} />
        ) : route.page === 'train' ? (
          <Train runs={runs} />
        ) : route.page === 'analysis' ? (
          <Analysis runs={runs} selectedId={route.id} />
        ) : route.page === 'benchmarks' ? (
          <Benchmarks runs={runs} selectedId={route.id} />
        ) : route.page === 'sessions' ? (
          <Sessions runs={runs} />
        ) : (
          <ScenarioList runs={runs} />
        )}
      </main>
    </div>
  );
}

function NavLink({ active, to, children }: { active: boolean; to: string; children: React.ReactNode }) {
  return (
    <a href={to} className={active ? 'font-medium text-ink' : 'text-ink-3 hover:text-ink'}>
      {children}
    </a>
  );
}

function EmptyState() {
  return (
    <div className="mt-8 rounded-lg border border-line bg-surface p-6 sm:p-8">
      <h1 className="text-2xl font-semibold">Track your KovaaK's progress</h1>
      <p className="mt-2 max-w-prose text-ink-2">
        KovaaK's writes one CSV file per finished run. {isDesktop ? 'Hone reads that folder and shows' : 'Import the folder and Hone shows'} your personal bests, score
        trends and sessions. {isDesktop ? 'Everything stays on your computer.' : 'Everything stays in your browser.'}
      </p>
      <h2 className="mt-6 text-sm font-medium uppercase tracking-wide text-ink-3">Where is the stats folder?</h2>
      <code className="mt-2 block overflow-x-auto rounded-md bg-surface-2 px-3 py-2 text-sm">
        C:\Program Files (x86)\Steam\steamapps\common\FPSAimTrainer\FPSAimTrainer\stats
      </code>
      <p className="mt-2 text-sm text-ink-2">
        Installed on another drive? In Steam, right-click KovaaK's → Manage → Browse local files, then open{' '}
        <span className="font-medium">FPSAimTrainer → stats</span>.
      </p>
      <p className="mt-4 text-sm text-ink-3">
        {isDesktop
          ? 'Hone looks for the folder through Steam and imports new runs automatically after each challenge.'
          : 'In Chrome or Edge, “Choose stats folder” remembers the folder so you can press Sync after each session.'}
      </p>
    </div>
  );
}
