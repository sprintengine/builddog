import { Field } from '@renderer/components/ui/Field'
import { InboxSearchInput } from '@renderer/components/ui/InboxSearchInput'
import { Input, Textarea } from '@renderer/components/ui/Input'
import { Select } from '@renderer/components/ui/Select'
import { SettingCard, SettingRow } from '@renderer/components/ui/SettingRow'
import { Switch } from '@renderer/components/ui/Switch'
import { LONG, LONG_PATH, focus, hover, noop, within, type Specimen } from '../specimen'

const variants = ['default', 'quiet', 'seamless', 'composer', 'inline'] as const

export const specimens: Specimen[] = [
  {
    name: 'Input',
    covers: ['Input'],
    cells: {
      ...Object.fromEntries(
        variants.flatMap((variant) => {
          const draw = () => <Input variant={variant} aria-label="Name" defaultValue="mac-mini" />
          return [
            [variant, within(200, draw)],
            [`${variant}, hover`, { ...hover(draw), width: 200 }],
            [`${variant}, focus`, { ...focus(draw), width: 200 }],
          ]
        }),
      ),
      sizes: within(200, () => (
        <div style={{ display: 'grid', gap: 8 }}>
          {(['none', 'xs', 'sm', 'content', 'md'] as const).map((size) => (
            <Input key={size} size={size} aria-label={size} defaultValue={size} />
          ))}
        </div>
      )),
      placeholder: within(200, () => <Input aria-label="Name" placeholder="Name this machine" />),
      disabled: within(200, () => <Input aria-label="Name" defaultValue="mac-mini" disabled />),
      'read only': within(200, () => <Input aria-label="Name" defaultValue="mac-mini" readOnly />),
      invalid: within(200, () => <Input aria-label="Name" defaultValue="mac mini" aria-invalid />),
      'long text': within(200, () => <Input aria-label="Path" defaultValue={LONG_PATH} />),
    },
  },
  {
    name: 'Textarea',
    covers: ['Textarea'],
    cells: {
      default: within(240, () => <Textarea aria-label="Note" defaultValue={LONG} />),
      placeholder: within(240, () => <Textarea aria-label="Note" placeholder="Say what to do" />),
      focus: { ...focus(() => <Textarea aria-label="Note" defaultValue="Ship it" />), width: 240 },
      disabled: within(240, () => <Textarea aria-label="Note" defaultValue="Ship it" disabled />),
      invalid: within(240, () => <Textarea aria-label="Note" defaultValue="Ship it" aria-invalid />),
      'cannot be resized': within(240, () => <Textarea aria-label="Note" defaultValue="Ship it" resize="none" />),
    },
  },
  {
    name: 'InboxSearchInput',
    covers: ['InboxSearchInput'],
    cells: {
      empty: within(240, () => (
        <InboxSearchInput value="" onChange={noop} ariaLabel="Find a chat" placeholder="Find a chat" />
      )),
      typed: within(240, () => <InboxSearchInput value="retries" onChange={noop} ariaLabel="Find a chat" />),
      focus: {
        ...focus(() => <InboxSearchInput value="retries" onChange={noop} ariaLabel="Find a chat" />, 'input'),
        width: 240,
      },
      'long text': within(240, () => <InboxSearchInput value={LONG} onChange={noop} ariaLabel="Find a chat" />),
    },
  },
  {
    name: 'Field',
    covers: ['Field'],
    cells: {
      default: within(260, () => (
        <Field htmlFor="field-1" label="Name">
          <Input defaultValue="mac-mini" />
        </Field>
      )),
      help: within(260, () => (
        <Field htmlFor="field-2" label="Name" help="Shown on your other machines.">
          <Input defaultValue="mac-mini" />
        </Field>
      )),
      required: within(260, () => (
        <Field htmlFor="field-3" label="Name" required>
          <Input />
        </Field>
      )),
      error: within(260, () => (
        <Field htmlFor="field-4" label="Name" help="Shown on your other machines." error="Type a name.">
          <Input />
        </Field>
      )),
      'long text': within(260, () => (
        <Field htmlFor="field-5" label={LONG} error={LONG}>
          <Input defaultValue={LONG} />
        </Field>
      )),
    },
  },
  {
    name: 'SettingRow',
    covers: ['SettingRow', 'SettingCard'],
    cells: {
      card: within(560, () => (
        <SettingCard ariaLabel="Sound">
          <SettingRow label="Play a sound" help="When an agent finishes." labelId="sound">
            <Switch checked onChange={noop} ariaLabelledBy="sound" />
          </SettingRow>
          <SettingRow label="Which sound">
            <Select ariaLabel="Which sound" items={[{ value: 'a', label: 'Bell' }]} value="a" onChange={noop} />
          </SettingRow>
          <SettingRow label="Say it out loud" requirement="Needs a voice." disabled labelId="voice">
            <Switch checked={false} disabled onChange={noop} ariaLabelledBy="voice" />
          </SettingRow>
          <SettingRow label="Message" help="What it says." htmlFor="message" stacked>
            <Input id="message" defaultValue="Done" />
          </SettingRow>
        </SettingCard>
      )),
      'long text in a narrow place': within(300, () => (
        <SettingCard>
          <SettingRow label={LONG} help={LONG} labelId="long">
            <Switch checked onChange={noop} ariaLabelledBy="long" />
          </SettingRow>
          <SettingRow label="Which sound">
            <Select ariaLabel="Which sound" items={[{ value: 'a', label: LONG }]} value="a" onChange={noop} />
          </SettingRow>
        </SettingCard>
      )),
      'two columns': within(560, () => (
        <SettingCard columns={2}>
          {['Chats', 'Files', 'Terminals', 'Reviews'].map((label) => (
            <SettingRow key={label} label={label} labelId={`two-${label}`}>
              <Switch checked onChange={noop} ariaLabelledBy={`two-${label}`} />
            </SettingRow>
          ))}
        </SettingCard>
      )),
    },
  },
]
