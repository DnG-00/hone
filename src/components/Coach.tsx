import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Benchmark } from '../lib/benchmark';
import { buildCoachContext, buildCoachContextWithSheetRank, describeCoachError, streamCoachReply, COACH_MODEL, type CoachMessage } from '../lib/coach';
import { db } from '../lib/db';
import type { Run } from '../lib/types';
import { btn, primary, secondary } from './ImportBar';

const KEY_STORAGE = 'hone.anthropicApiKey';
const SUGGESTIONS = [
  'What should I focus on this week?',
  'Why have I plateaued, and how do I break through?',
  'Did my sensitivity change help or hurt?',
  'Build me a 30-minute routine and explain why.',
];

function loadKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

interface Turn {
  role: 'user' | 'assistant';
  text: string;
  error?: boolean;
}

/** Bring-your-own-key AI coach that answers questions about the player's stats. */
export function Coach({ runs }: { runs: Run[] }) {
  const benchmarks = useLiveQuery(() => db.benchmarks.toArray(), []);
  const [apiKey, setApiKey] = useState(loadKey);

  if (!apiKey) return <KeySetup onSave={setApiKey} />;
  if (!benchmarks) return null;
  return <Chat runs={runs} benchmarks={benchmarks} apiKey={apiKey} onForget={() => setApiKey('')} />;
}

function KeySetup({ onSave }: { onSave: (key: string) => void }) {
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(false);

  return (
    <section className="mx-auto max-w-2xl rounded-lg border border-line bg-surface p-6 sm:p-8">
      <h2 className="text-2xl font-semibold">AI coach</h2>
      <p className="mt-2 text-ink-2">
        Ask questions about your training and get advice based on your own stats: trends, plateaus, benchmark ranks,
        warm-up and settings changes. The coach uses Claude through your own Anthropic API key.
      </p>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-ink-2">
        <li>
          Create a key in the{' '}
          <a className="text-accent" href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">
            Anthropic Console
          </a>
          . Usage is billed to your Anthropic account (a question usually costs a few cents).
        </li>
        <li>Your key is sent only to api.anthropic.com, directly from this browser. Hone has no server.</li>
        <li>A summary of your stats is sent with each conversation. You can see exactly what before asking.</li>
      </ul>
      <form
        className="mt-5 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const k = key.trim();
          if (!k) return;
          if (remember) {
            try {
              localStorage.setItem(KEY_STORAGE, k);
            } catch {
              /* storage unavailable: keep for this visit only */
            }
          }
          onSave(k);
        }}
      >
        <input
          type="password"
          autoComplete="off"
          placeholder="sk-ant-…"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          aria-label="Anthropic API key"
          className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-accent"
        />
        <label className="flex items-center gap-2 text-sm text-ink-2">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          Remember the key in this browser
        </label>
        <button className={primary} disabled={!key.trim()}>
          Start coaching
        </button>
      </form>
    </section>
  );
}

function Chat({
  runs,
  benchmarks,
  apiKey,
  onForget,
}: {
  runs: Run[];
  benchmarks: Benchmark[];
  apiKey: string;
  onForget: () => void;
}) {
  // The stats summary is frozen per conversation so the cached prompt stays valid.
  const [context, setContext] = useState(() => buildCoachContext(runs, benchmarks));
  const [history, setHistory] = useState<CoachMessage[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState<string | null>(null);
  const [showContext, setShowContext] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [turns, streaming]);

  // Swap in the summary with the sheet-formula rank before the first question
  // (the summary stays fixed during a conversation so its cache stays valid).
  const [contextVersion, setContextVersion] = useState(0);
  const started = history.length > 0 || streaming !== null;
  useEffect(() => {
    if (started) return;
    let live = true;
    buildCoachContextWithSheetRank(runs, benchmarks).then((c) => live && setContext(c), () => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runs, benchmarks, contextVersion]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || streaming !== null) return;
    const nextHistory: CoachMessage[] = [...history, { role: 'user', content: q }];
    setTurns((t) => [...t, { role: 'user', text: q }]);
    setDraft('');
    setStreaming('');
    abort.current = new AbortController();
    try {
      const reply = await streamCoachReply({
        apiKey,
        context,
        history: nextHistory,
        onText: setStreaming,
        signal: abort.current.signal,
      });
      // Keep the full assistant content (including thinking blocks) in the history.
      setHistory([...nextHistory, { role: 'assistant', content: reply.content }]);
      setTurns((t) => [
        ...t,
        reply.refused
          ? { role: 'assistant', text: 'The model declined to answer that. Try rephrasing your question.', error: true }
          : { role: 'assistant', text: reply.text },
      ]);
    } catch (e) {
      // The failed question is not added to the history, so it can be asked again.
      const message = await describeCoachError(e);
      setTurns((t) => [...t, { role: 'assistant', text: message, error: true }]);
    } finally {
      setStreaming(null);
      abort.current = null;
    }
  }

  function reset() {
    abort.current?.abort();
    setHistory([]);
    setTurns([]);
    setContext(buildCoachContext(runs, benchmarks));
    setContextVersion((v) => v + 1);
  }

  function forget() {
    try {
      localStorage.removeItem(KEY_STORAGE);
    } catch {
      /* nothing stored */
    }
    onForget();
  }

  return (
    <section className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div>
          <h2 className="text-2xl font-semibold">AI coach</h2>
          <p className="text-sm text-ink-3">Answers are based on your Hone stats · {COACH_MODEL}</p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <button className={`${btn} text-ink-3 hover:text-ink`} onClick={() => setShowContext(!showContext)}>
            {showContext ? 'Hide' : 'What the coach sees'}
          </button>
          <button className={secondary} onClick={reset} disabled={!turns.length && streaming === null}>
            New conversation
          </button>
          <button className={`${btn} text-ink-3 hover:text-bad`} onClick={forget}>
            Forget key
          </button>
        </div>
      </div>

      {showContext && (
        <pre className="max-h-80 overflow-auto rounded-lg border border-line bg-surface-2 p-3 text-xs whitespace-pre-wrap text-ink-2">
          {context}
        </pre>
      )}

      {turns.length === 0 && streaming === null && (
        <div className="flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button key={s} className={secondary} onClick={() => ask(s)}>
              {s}
            </button>
          ))}
        </div>
      )}

      <div className="space-y-4" aria-live="polite">
        {turns.map((t, i) => (
          <Bubble key={i} turn={t} />
        ))}
        {streaming !== null && <Bubble turn={{ role: 'assistant', text: streaming || 'Thinking…' }} pending />}
        <div ref={bottom} />
      </div>

      <form
        className="sticky bottom-4 flex gap-2 rounded-lg border border-line bg-surface p-2 shadow-lg"
        onSubmit={(e) => {
          e.preventDefault();
          ask(draft);
        }}
      >
        <textarea
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              ask(draft);
            }
          }}
          placeholder="Ask about your training…"
          aria-label="Question"
          className="min-w-0 flex-1 resize-none bg-transparent px-2 py-1 text-sm outline-none"
        />
        {streaming !== null ? (
          <button type="button" className={secondary} onClick={() => abort.current?.abort()}>
            Stop
          </button>
        ) : (
          <button className={primary} disabled={!draft.trim()}>
            Ask
          </button>
        )}
      </form>
    </section>
  );
}

function Bubble({ turn, pending = false }: { turn: Turn; pending?: boolean }) {
  if (turn.role === 'user') {
    return (
      <div className="ml-auto max-w-[85%] rounded-lg bg-accent px-3 py-2 text-sm whitespace-pre-wrap text-white">{turn.text}</div>
    );
  }
  return (
    <div
      className={`max-w-[95%] rounded-lg border border-line bg-surface px-4 py-3 text-sm ${turn.error ? 'text-bad' : 'text-ink'} ${pending ? 'opacity-90' : ''}`}
    >
      <Markdown text={turn.text} />
    </div>
  );
}

/** Minimal Markdown (headings, lists, bold, inline code) rendered as React nodes. */
function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? 'ol' : 'ul';
    blocks.push(
      <Tag key={blocks.length} className={`my-1 space-y-0.5 pl-5 ${list.ordered ? 'list-decimal' : 'list-disc'}`}>
        {list.items.map((it, i) => (
          <li key={i}>{inline(it)}</li>
        ))}
      </Tag>,
    );
    list = null;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]);
      continue;
    }
    flush();
    if (heading) blocks.push(<p key={blocks.length} className="mt-2 font-semibold">{inline(heading[1])}</p>);
    else if (line.trim()) blocks.push(<p key={blocks.length} className="my-1">{inline(line)}</p>);
  }
  flush();
  return <>{blocks}</>;
}

function inline(s: string): ReactNode {
  return s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : part.startsWith('`') && part.endsWith('`') ? (
      <code key={i} className="rounded bg-surface-2 px-1 text-[0.9em]">
        {part.slice(1, -1)}
      </code>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}
