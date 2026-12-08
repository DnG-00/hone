// Development-only page (#/ui) showing every component, to check them in a browser.
import { Download, MoreHorizontal, Play, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { applyTheme, BUILT_IN, parseTheme } from '../../lib/theme';
import { Badge, Button, Card, CardBody, CardHeader, Empty, Field, Heading, IconButton, ImportSummary, Input, Menu, MenuItem, PageHeader, Popover, PrivacyNote, Segmented, Select, Stat, Switch, TabList, TabPanel, Tabs, UnitInput, useConfirm } from '.';

const SAMPLE = parseTheme(':root { --bg: #0d1017; --surface: #141923; --surface-2: #1b2230; --border: #232c3d; --accent: #ff4d6d; --accent-soft: #3a1b26; --ring: #ff4d6d; }', 'Crimson.css');

export default function Gallery() {
  const [on, setOn] = useState(true);
  const [sel, setSel] = useState(60);
  const [tab, setTab] = useState('a');
  const confirm = useConfirm();
  return (
    <div className="mx-auto max-w-4xl space-y-8 px-8 py-8">
      <PageHeader
        title="Components"
        description="Every UI building block, for checking themes."
        actions={
          <>
            <Button size="sm" onClick={() => applyTheme(null)}>System</Button>
            {BUILT_IN.map((t) => (
              <Button key={t.id} size="sm" onClick={() => applyTheme(t)}>
                {t.name}
              </Button>
            ))}
            <Button size="sm" onClick={() => applyTheme(SAMPLE)}>Imported sample</Button>
          </>
        }
      />
      <Heading level="section">Section heading</Heading>
      <Card>
        <CardHeader emphasis="title" title="Ground Plaza Sparky v3" description="A card titled with a name." />
      </Card>
      <Card>
        <CardHeader title="Buttons" description="Primary, secondary, ghost, danger, link; sizes and icons." />
        <CardBody className="flex flex-wrap items-center gap-2">
          <Button variant="primary" icon={<Play />}>Primary</Button>
          <Button>Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger" icon={<Trash2 />}>Delete</Button>
          <Button variant="link">Link</Button>
          <Button size="sm">Small</Button>
          <Button loading>Loading</Button>
          <Button disabled>Disabled</Button>
          <IconButton label="Keep" aria-pressed>
            <Star />
          </IconButton>
          <IconButton label="Download" variant="secondary">
            <Download />
          </IconButton>
          <Menu trigger={<Button size="icon" variant="ghost" aria-label="More"><MoreHorizontal /></Button>}>
            <MenuItem onSelect={() => {}}>Re-analyse</MenuItem>
            <MenuItem danger icon={<Trash2 />} onSelect={() => confirm({ title: 'Delete this recording?', confirm: 'Delete', danger: true })}>
              Delete
            </MenuItem>
          </Menu>
          <Popover trigger={<Button>Popover</Button>}>Some details in a popover.</Popover>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Form controls" />
        <CardBody className="flex flex-wrap items-start gap-6">
          <Field label="Text" hint="A hint below.">{(id) => <Input id={id} placeholder="Placeholder" />}</Field>
          <Field label="With unit" error="An error.">{(id) => <UnitInput id={id} unit="GB" placeholder="No limit" />}</Field>
          <Field label="Select">
            {(id) => <Select id={id} className="w-40" value={sel} onChange={setSel} options={[30, 60, 120].map((v) => ({ value: v, label: `${v} fps` }))} />}
          </Field>
          <Switch checked={on} onChange={setOn} label="A switch" description="With a description underneath." />
        </CardBody>
      </Card>
      <div className="grid grid-cols-4 gap-3">
        <Stat label="Hit rate" value="72%" sub="+3% vs last" />
        <Stat label="On target" value="54%" hint="Share of frames on the target" />
        <Stat label="Recordings" value="18" />
        <Stat label="Score" value="1,234" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Badge>Neutral</Badge>
        <Badge tone="accent">Accent</Badge>
        <Badge tone="good">Good</Badge>
        <Badge tone="bad">Bad</Badge>
        <Badge tone="warn">Warn</Badge>
        <ImportSummary result={{ added: 3, skipped: 10, failed: [{ name: 'a.csv', error: 'Bad header' }] }} />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <PrivacyNote title="What aim capture reads and keeps">Frames are analysed in memory and discarded.</PrivacyNote>
        <PrivacyNote title="Saved video shows your whole screen" tone="caution">
          Anything on screen during a scenario is in the copies.
        </PrivacyNote>
      </div>
      <Segmented label="Sample view" value={tab} onChange={setTab} options={[{ value: 'a', label: 'Recent' }, { value: 'b', label: 'Kept' }]} />
      <Tabs value={tab} onChange={setTab}>
        <TabList tabs={[{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }]} />
        <TabPanel value="a">
          <Empty title="Nothing here yet" action={<Button variant="primary">Do something</Button>}>
            An empty state with a description.
          </Empty>
        </TabPanel>
        <TabPanel value="b">Second tab.</TabPanel>
      </Tabs>
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <span key={i} className="size-6 rounded-full" style={{ background: `var(--miss-${i})` }} />
        ))}
      </div>
    </div>
  );
}
