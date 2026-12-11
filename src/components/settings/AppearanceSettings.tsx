import { invoke } from '@tauri-apps/api/core';
import { Check, Download, Monitor, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '../../lib/cn';
import { isDesktop } from '../../lib/desktop';
import { BUILT_IN, chooseTheme, exportTheme, loadThemes, parseTheme, resolveTheme, saveUserThemes, systemMode, type Theme, type ThemeChoice } from '../../lib/theme';
import { downloadText, pickTextFile } from '../../lib/webFiles';
import { Button, CardBody, IconButton, Section, useConfirm } from '../ui';
import { errorMessage } from '../../lib/format';

/** Pick a built-in or imported theme, import theme files, export a template. */
export function AppearanceSettings() {
  const [choice, setChoice] = useState<ThemeChoice>();
  const [user, setUser] = useState<Theme[]>([]);
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirm();

  useEffect(() => {
    loadThemes().then((t) => {
      setChoice(t.choice);
      setUser(t.user);
    });
  }, []);
  if (choice === undefined) return null;

  const pick = async (c: ThemeChoice, list = user) => {
    setChoice(c);
    await chooseTheme(c, list);
  };

  const importFile = async () => {
    setError(null);
    try {
      // The dialog opens in the app (Rust), which reads the file: the page never handles file paths.
      // In the browser, an ordinary file input.
      const picked = isDesktop
        ? await invoke<{ name: string; text: string } | null>('pick_theme_file')
        : await pickTextFile('.json,.css,application/json,text/css');
      if (!picked) return;
      const theme = parseTheme(picked.text, picked.name);
      const next = [...user, theme];
      setUser(next);
      await saveUserThemes(next);
      await pick(theme.id, next);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const exportCurrent = async () => {
    const t = resolveTheme(choice, user, systemMode());
    if (isDesktop) await invoke('save_theme_file', { name: `${t.name}.json`, contents: exportTheme(t) });
    else downloadText(`${t.name}.json`, exportTheme(t));
  };

  const remove = async (t: Theme) => {
    if (!(await confirm({ title: `Remove “${t.name}”?`, confirm: 'Remove', danger: true }))) return;
    const next = user.filter((x) => x.id !== t.id);
    setUser(next);
    await saveUserThemes(next);
    if (choice === t.id) await pick('system', next);
  };

  return (
    <Section
      title="Theme"
      description="Pick a theme or import one. A theme file is JSON (export one for a template) or CSS with --name: value lines."
      actions={
        <>
          <Button size="sm" icon={<Upload />} onClick={importFile}>
            Import…
          </Button>
          <Button size="sm" variant="ghost" icon={<Download />} onClick={exportCurrent}>
            Export current
          </Button>
        </>
      }
    >
      <CardBody className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <ThemeCard name="System" note="Follows Windows" icon={<Monitor />} tokens={BUILT_IN.find((t) => t.mode === systemMode())!.tokens} active={choice === 'system'} onPick={() => pick('system')} />
          {[...BUILT_IN, ...user].map((t) => (
            <ThemeCard
              key={t.id}
              name={t.name}
              note={t.id.startsWith('user-') ? 'Imported' : undefined}
              tokens={t.tokens}
              active={choice === t.id}
              onPick={() => pick(t.id)}
              onRemove={t.id.startsWith('user-') ? () => remove(t) : undefined}
            />
          ))}
        </div>
        {error && <p className="text-sm text-bad">{error}</p>}
      </CardBody>
    </Section>
  );
}

function ThemeCard({
  name,
  note,
  icon,
  tokens,
  active,
  onPick,
  onRemove,
}: {
  name: string;
  note?: string;
  icon?: React.ReactNode;
  tokens: Theme['tokens'];
  active: boolean;
  onPick: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className={cn('group relative rounded-xl border-2 transition-colors', active ? 'border-accent' : 'border-line hover:border-line-strong')}>
      <button className="block w-full cursor-pointer overflow-hidden rounded-[10px] text-left" onClick={onPick} aria-pressed={active}>
        <div className="flex h-16 gap-1.5 p-2.5" style={{ background: tokens.bg }}>
          <div className="w-8 rounded" style={{ background: tokens.surface, border: `1px solid ${tokens.border}` }} />
          <div className="flex-1 space-y-1.5 rounded p-1.5" style={{ background: tokens.surface, border: `1px solid ${tokens.border}` }}>
            <div className="h-1.5 w-2/3 rounded" style={{ background: tokens.ink }} />
            <div className="h-1.5 w-1/3 rounded" style={{ background: tokens['ink-3'] }} />
            <div className="flex gap-1">
              <div className="h-2.5 w-6 rounded-sm" style={{ background: tokens.accent }} />
              <div className="h-2.5 w-2.5 rounded-full" style={{ background: tokens['miss-1'] }} />
              <div className="h-2.5 w-2.5 rounded-full" style={{ background: tokens['miss-2'] }} />
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 bg-surface px-3 py-2 text-sm [&_svg]:size-4">
          {icon}
          <span className="font-medium text-ink">{name}</span>
          {note && <span className="text-xs text-ink-3">{note}</span>}
          {active && <Check className="ml-auto text-accent" />}
        </div>
      </button>
      {onRemove && (
        <span className="absolute right-1.5 top-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <IconButton size="icon-sm" variant="secondary" label="Remove theme" onClick={onRemove}>
            <Trash2 />
          </IconButton>
        </span>
      )}
    </div>
  );
}
