import { useLiveQuery } from 'dexie-react-hooks';
import { AimPage } from './components/aim/AimPage';
import { AimRecordingPage } from './components/aim/AimRecordingPage';
import { AimScenarioPage } from './components/aim/AimScenarioPage';
import { AimStatusDot } from './components/aim/AimStatusDot';
import { Analysis } from './components/Analysis';
import { Benchmarks } from './components/Benchmarks';
import { DesktopImportBar } from './components/DesktopImportBar';
import { db } from './lib/db';
import { isDesktop } from './lib/desktop';
import { href, useRoute } from './lib/router';

export default function App() {
  const runs = useLiveQuery(() => db.runs.toArray(), []);
  const route = useRoute();

  if (!isDesktop) {
    return (
      <div className="mx-auto max-w-prose px-4 py-16 text-ink-2">
        Hone runs as a desktop app. Start it with <code>npm run tauri dev</code>.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 pb-16">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 py-5">
        <a href={href({ page: 'aim' })} className="flex items-center gap-2 text-lg font-semibold">
          <img src="/favicon.svg" alt="" className="size-6" />
          Hone
        </a>
        <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <NavLink active={route.page === 'aim' || route.page === 'aimRecording' || route.page === 'aimScenario'} to={href({ page: 'aim' })}>
            Aim
          </NavLink>
          <NavLink active={route.page === 'benchmarks'} to={href({ page: 'benchmarks' })}>
            Benchmarks
          </NavLink>
          <NavLink active={route.page === 'analysis'} to={href({ page: 'analysis' })}>
            Analysis
          </NavLink>
        </nav>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <AimStatusDot />
          <DesktopImportBar />
        </div>
      </header>

      <main>
        {route.page === 'aim' ? (
          <AimPage />
        ) : route.page === 'aimRecording' ? (
          <AimRecordingPage id={route.id} />
        ) : route.page === 'aimScenario' ? (
          <AimScenarioPage name={route.name} />
        ) : runs === undefined ? null : runs.length === 0 ? (
          <EmptyState />
        ) : route.page === 'analysis' ? (
          <Analysis runs={runs} selectedId={route.id} />
        ) : (
          <Benchmarks runs={runs} selectedId={route.id} />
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
      <h1 className="text-2xl font-semibold">Connect your KovaaK's stats folder</h1>
      <p className="mt-2 max-w-prose text-ink-2">
        KovaaK's writes one CSV file per finished run. Hone reads that folder to name your aim recordings by scenario,
        turn mouse movement into degrees using your sensitivity, and rank you on benchmarks. Everything stays on your
        computer.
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
        Hone looks for the folder through Steam and imports new runs automatically after each challenge.
      </p>
    </div>
  );
}
