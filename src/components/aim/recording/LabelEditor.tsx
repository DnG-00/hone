import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '../../../lib/db';
import { Button, Input } from '../../ui';

/** A recording's name (outside KovaaK's), with Rename / Name it; earlier names are suggested. */
export function LabelEditor({ id, value, title }: { id: string; value: string | null; title: string }) {
  // Labels straight from the index (recordings without one aren't in it).
  const suggestions = useLiveQuery(async () => ((await db.aimRecordings.orderBy('label').uniqueKeys()) as string[]).filter(Boolean).sort(), []);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value ?? '');
  if (!editing) {
    return (
      <span>
        {title}{' '}
        <Button size="sm" variant="ghost" className="align-middle text-sm font-normal" onClick={() => setEditing(true)}>
          {value ? 'Rename' : 'Name it'}
        </Button>
      </span>
    );
  }
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        await db.aimRecordings.update(id, { label: text.trim() || null });
        setEditing(false);
      }}
    >
      <Input autoFocus list="aim-labels" value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Gridshot" aria-label="Recording name" className="min-w-0 text-base font-normal" />
      <datalist id="aim-labels">
        {(suggestions ?? []).map((l) => (
          <option key={l} value={l} />
        ))}
      </datalist>
      <Button type="submit" variant="primary">
        Save
      </Button>
      <Button variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
    </form>
  );
}
