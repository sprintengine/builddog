import { useState, type ComponentProps } from 'react'
import { Checkbox, CheckboxBox, RadioMark } from '@renderer/components/ui/Checkbox'
import { CheckRow, DescribedCheckRow, DescribedCheckRowList } from '@renderer/components/ui/CheckRow'
import { FileTypeGlyph } from '@renderer/components/ui/FileTypeGlyph'
import { RadioGroup } from '@renderer/components/ui/RadioGroup'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'
import { Select } from '@renderer/components/ui/Select'
import { Slider } from '@renderer/components/ui/Slider'
import { Switch, SwitchGlyph } from '@renderer/components/ui/Switch'
import { SideBySideGlyph, UnifiedGlyph } from '@renderer/components/ui/GitActionGlyphs'
import { LONG, LONG_PATH, focus, hover, noop, within, type Specimen } from '../specimen'

const branches = [
  { value: 'main', label: 'main' },
  { value: 'release', label: 'release' },
  { value: 'locked', label: 'locked', disabled: true },
]
const efforts = ['Low', 'Medium', 'High', 'Extra high', 'Max'].map((label) => ({ id: label.toLowerCase(), label }))

function Efforts({ disabled, ticks }: { disabled?: boolean; ticks?: 'all' | 'none' }) {
  const [value, setValue] = useState(2)
  return (
    <Slider stops={efforts} value={value} onChange={setValue} ariaLabel="Effort" disabled={disabled} ticks={ticks} />
  )
}

const boxes = (state: { disabled?: boolean }) => () => (
  <div style={{ display: 'grid', gap: 6 }}>
    <Checkbox checked={false} onChange={noop} label="Off" {...state} />
    <Checkbox checked onChange={noop} label="On" {...state} />
    <Checkbox checked={false} indeterminate onChange={noop} label="Some" {...state} />
  </div>
)

const radios = (props: Partial<ComponentProps<typeof RadioGroup>>) => () => (
  <RadioGroup
    ariaLabel="Where to run"
    options={[
      { value: 'here', label: 'This machine', description: 'Uses your own files.' },
      { value: 'away', label: 'mac-mini' },
      { value: 'cloud', label: 'A container', disabled: true },
    ]}
    value="here"
    onChange={noop}
    {...props}
  />
)

export const specimens: Specimen[] = [
  {
    name: 'Checkbox',
    covers: ['Checkbox', 'CheckboxBox', 'RadioMark'],
    cells: {
      default: boxes({}),
      disabled: boxes({ disabled: true }),
      'read only': () => <Checkbox checked readOnly label="On" />,
      body: () => <Checkbox checked onChange={noop} label="Body size" size="body" />,
      'hover, off': hover(() => <Checkbox checked={false} onChange={noop} label="Off" />),
      'focus, off': focus(() => <Checkbox checked={false} onChange={noop} label="Off" />),
      'focus, on': focus(() => <Checkbox checked onChange={noop} label="On" />),
      'long text in a narrow place': within(200, () => <Checkbox checked onChange={noop} label={LONG} />),
      'boxes alone': () => (
        <div style={{ display: 'flex', gap: 8 }}>
          <CheckboxBox checked={false} />
          <CheckboxBox checked />
          <CheckboxBox checked={false} indeterminate />
          <CheckboxBox checked disabled />
        </div>
      ),
      'radio marks': () => (
        <div style={{ display: 'flex', gap: 8 }}>
          <RadioMark checked={false} />
          <RadioMark checked />
          <RadioMark checked disabled />
        </div>
      ),
    },
  },
  {
    name: 'CheckRow',
    covers: ['CheckRow'],
    cells: {
      states: within(320, () => (
        <div role="listbox" aria-label="Files" aria-multiselectable>
          <CheckRow checked={false} onCheckedChange={noop} name="server.ts" directory="src/server" />
          <CheckRow checked onCheckedChange={noop} name="server.ts" directory="src/server" />
          <CheckRow checked="mixed" onCheckedChange={noop} name="server.ts" directory="src/server" />
          <CheckRow checked selected onCheckedChange={noop} name="selected.ts" directory="src/server" />
          <CheckRow checked selected resting onCheckedChange={noop} name="resting.ts" directory="src/server" />
          <CheckRow checked cursor onCheckedChange={noop} name="cursor.ts" directory="src/server" />
          <CheckRow checked glyph={<FileTypeGlyph name="a.ts" />} onCheckedChange={noop} name="glyph.ts" />
          <CheckRow checked onCheckedChange={noop} name="attachmentPreviewCard.tsx" directory={LONG_PATH} />
        </div>
      )),
      hover: {
        ...hover(
          () => (
            <div role="listbox" aria-label="Files">
              <CheckRow checked onCheckedChange={noop} name="server.ts" directory="src/server" />
            </div>
          ),
          '[role=option]',
        ),
        width: 320,
      },
    },
  },
  {
    name: 'DescribedCheckRow',
    covers: ['DescribedCheckRow', 'DescribedCheckRowList'],
    cells: {
      list: within(420, () => (
        <DescribedCheckRowList ariaLabel="What it may do">
          <DescribedCheckRow
            id="read"
            title="Read files"
            code="files.read"
            description="Opens the files in your project."
            checked
            onChange={noop}
          />
          <DescribedCheckRow
            id="write"
            title={LONG}
            code="files.write"
            description={LONG}
            checked={false}
            onChange={noop}
          />
          <DescribedCheckRow
            id="run"
            title="Run commands"
            description="Your organisation turned this off."
            checked={false}
            onChange={noop}
            disabled
          />
        </DescribedCheckRowList>
      )),
      focus: {
        ...focus(
          () => (
            <DescribedCheckRowList ariaLabel="What it may do">
              <DescribedCheckRow id="one" title="Read files" description="Opens them." checked onChange={noop} />
            </DescribedCheckRowList>
          ),
          'input',
        ),
        width: 320,
      },
    },
  },
  {
    name: 'RadioGroup',
    covers: ['RadioGroup'],
    cells: {
      vertical: within(320, radios({})),
      horizontal: within(320, radios({ orientation: 'horizontal' })),
      disabled: within(320, radios({ disabled: true })),
      'read only': within(320, radios({ readOnly: true })),
      'nothing picked': within(320, radios({ value: null })),
      hover: { ...hover(radios({ value: null }), '[role=radio]'), width: 320 },
      focus: { ...focus(radios({}), '[role=radio]'), width: 320 },
    },
  },
  {
    name: 'Switch',
    covers: ['Switch', 'SwitchGlyph'],
    cells: {
      off: () => <Switch checked={false} onChange={noop} ariaLabel="Sound" />,
      on: () => <Switch checked onChange={noop} ariaLabel="Sound" />,
      'off, hover': hover(() => <Switch checked={false} onChange={noop} ariaLabel="Sound" />),
      'on, hover': hover(() => <Switch checked onChange={noop} ariaLabel="Sound" />),
      'off, focus': focus(() => <Switch checked={false} onChange={noop} ariaLabel="Sound" />),
      'on, focus': focus(() => <Switch checked onChange={noop} ariaLabel="Sound" />),
      'off, disabled': () => <Switch checked={false} disabled onChange={noop} ariaLabel="Sound" />,
      'on, disabled': () => <Switch checked disabled onChange={noop} ariaLabel="Sound" />,
      glyphs: () => (
        <div style={{ display: 'flex', gap: 8 }}>
          <SwitchGlyph checked={false} />
          <SwitchGlyph checked />
        </div>
      ),
    },
  },
  {
    name: 'Slider',
    covers: ['Slider'],
    cells: {
      default: within(240, () => <Efforts />),
      'no ticks': within(240, () => <Efforts ticks="none" />),
      disabled: within(240, () => <Efforts disabled />),
      focus: { ...focus(() => <Efforts />, '[role=slider], input'), width: 240 },
    },
  },
  {
    name: 'SegmentedControl',
    covers: ['SegmentedControl'],
    cells: {
      ...Object.fromEntries(
        (['sm', 'md'] as const).map((size) => [
          size,
          () => <SegmentedControl ariaLabel="Branch" items={branches} value="main" onChange={noop} size={size} />,
        ]),
      ),
      'icons only': () => (
        <SegmentedControl
          ariaLabel="Layout"
          iconOnly
          items={[
            { value: 'split', label: 'Side by side', icon: <SideBySideGlyph className="icon-sm" /> },
            { value: 'one', label: 'Unified', icon: <UnifiedGlyph className="icon-sm" /> },
          ]}
          value="split"
          onChange={noop}
        />
      ),
      'with a count': () => (
        <SegmentedControl
          ariaLabel="Show"
          items={[
            { value: 'all', label: 'All' },
            { value: 'waiting', label: 'Waiting', badge: { count: 3, label: '3 waiting' } },
          ]}
          value="all"
          onChange={noop}
        />
      ),
      'hover, not picked': hover(
        () => <SegmentedControl ariaLabel="Branch" items={branches} value="main" onChange={noop} />,
        'button:nth-of-type(2), [role=radio]:nth-of-type(2)',
      ),
      focus: focus(
        () => <SegmentedControl ariaLabel="Branch" items={branches} value="main" onChange={noop} />,
        'button',
      ),
      'narrow place': within(140, () => (
        <SegmentedControl
          ariaLabel="Branch"
          items={[
            { value: 'a', label: 'Every machine' },
            { value: 'b', label: 'Only this machine' },
          ]}
          value="a"
          onChange={noop}
        />
      )),
    },
  },
  {
    name: 'Select',
    covers: ['Select'],
    cells: {
      ...Object.fromEntries(
        (['xs', 'sm', 'md'] as const).map((size) => [
          size,
          () => <Select ariaLabel="Branch" items={branches} value="main" onChange={noop} size={size} />,
        ]),
      ),
      'nothing picked': () => <Select ariaLabel="Branch" items={branches} value={null} onChange={noop} />,
      hover: hover(() => <Select ariaLabel="Branch" items={branches} value="main" onChange={noop} />, 'button'),
      focus: focus(() => <Select ariaLabel="Branch" items={branches} value="main" onChange={noop} />, 'button'),
      disabled: () => <Select ariaLabel="Branch" items={branches} value="main" onChange={noop} disabled />,
      invalid: () => <Select ariaLabel="Branch" items={branches} value="main" onChange={noop} aria-invalid />,
      'long text in a narrow place': within(180, () => (
        <Select ariaLabel="Task" items={[{ value: 'a', label: LONG }]} value="a" onChange={noop} />
      )),
    },
  },
  {
    name: 'Select-open',
    covers: ['Select'],
    draw: () => (
      <div style={{ padding: 48 }}>
        <Select
          ariaLabel="Branch"
          items={[...branches, { value: 'long', label: LONG }, { value: 'old', label: 'Old', tone: 'error' }]}
          value="main"
          onChange={noop}
        />
      </div>
    ),
    steps: [{ click: 'Branch' }, { press: 'ArrowDown' }],
  },
]
