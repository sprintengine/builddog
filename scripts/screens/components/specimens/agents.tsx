import { CliModelPickerButton, CliModelPopoverSurface } from '@renderer/components/ui/CliModelPicker'
import { CliProviderStateLine } from '@renderer/components/ui/CliProviderStateLine'
import { InlineSkillPicker } from '@renderer/components/ui/SkillPickerPopover'
import { ModalButton } from '@renderer/components/ui/Modal'
import { PointerPopover } from '@renderer/components/ui/PointerPopover'
import { ProviderRow, ProviderStateId } from '@renderer/components/ui/ProviderRow'
import { ReasoningSelector } from '@renderer/components/ui/ReasoningSelector'
import { TerminalAgentGlyph } from '@renderer/components/ui/ComposerGlyphs'
import type { WorkspaceSkill } from '../../../../src/shared/electron-api'
import { LONG, LONG_PATH, focus, hover, noop, within, type Specimen } from '../specimen'

const levels = {
  levels: ['Low', 'Medium', 'High', 'Max'].map((label) => ({ id: label.toLowerCase(), label })),
  default: 'medium',
}
const options = [
  {
    value: 'claude-code',
    label: 'Claude Code',
    modelSelection: {
      options: [
        { id: 'opus', label: 'Opus' },
        { id: 'sonnet', label: 'Sonnet' },
        { id: 'long', label: LONG },
      ],
      allowCustomId: true,
    },
    reasoningSelection: levels,
  },
  {
    value: 'codex',
    label: 'Codex',
    modelSelection: { options: [{ id: 'gpt', label: 'GPT' }], allowCustomId: false },
    reasoningSelection: levels,
  },
]

const skill = (name: string, installState: WorkspaceSkill['installState'], description?: string): WorkspaceSkill => ({
  id: name,
  name,
  description,
  source: 'custom',
  harnesses: [],
  installState,
})

/** The picker stands on the message box that it is typed in. */
const picker = (
  name: string,
  inventory: { skills: WorkspaceSkill[]; loading: boolean; error: string | null },
  query = '',
): Specimen => ({
  name,
  covers: ['InlineSkillPicker'],
  draw: () => (
    <div style={{ position: 'absolute', left: 48, top: 320, width: 420, height: 48 }}>
      <InlineSkillPicker workspaceRoot="/Users/dev/billing" query={query} onPick={noop} inventory={inventory} />
    </div>
  ),
})

const provider =
  (props: object, name = 'Claude Code') =>
  () => (
    <ProviderRow
      icon={<TerminalAgentGlyph className="icon-md" />}
      health="good"
      name={name}
      version="2.1.4"
      stateLine={
        <>
          Found at <ProviderStateId>/usr/local/bin/claude</ProviderStateId>
        </>
      }
      enabled
      onEnabledChange={noop}
      onExpandedChange={noop}
      {...props}
    />
  )

const known = { version: null, resolvedPath: null, installed: false }

export const specimens: Specimen[] = [
  {
    name: 'CliModelPickerButton',
    covers: ['CliModelPickerButton'],
    cells: Object.fromEntries(
      (['default', 'hover', 'focus', 'disabled', 'long name'] as const).map((state) => {
        const draw = () => (
          <CliModelPickerButton
            ariaLabel="Model"
            options={options}
            cli="claude-code"
            effectiveModelFor={() => (state === 'long name' ? 'long' : 'opus')}
            disabled={state === 'disabled'}
            onSelectCli={noop}
            onSelectModel={noop}
          />
        )
        return [state, state === 'hover' ? hover(draw) : state === 'focus' ? focus(draw) : draw]
      }),
    ),
  },
  {
    name: 'CliModelPopoverSurface',
    covers: ['CliModelPopoverSurface'],
    draw: () => (
      <PointerPopover x={48} y={24} ariaLabel="Model" popupRole="dialog" onClose={noop}>
        <CliModelPopoverSurface
          ariaLabel="Model"
          options={options}
          currentCli="claude-code"
          effectiveModelFor={() => 'opus'}
          effectiveReasoningFor={() => 'high'}
          onSelectReasoning={noop}
          onSelectCli={noop}
          onSelectModel={noop}
          showReasoning
        />
      </PointerPopover>
    ),
  },
  {
    name: 'ReasoningSelector',
    covers: ['ReasoningSelector'],
    cells: {
      default: within(260, () => (
        <ReasoningSelector
          ariaLabel="Effort"
          reasoningSelection={levels}
          reasoning="high"
          onSelectReasoning={noop}
          onSelectModel={noop}
        />
      )),
    },
  },
  {
    name: 'ProviderRow',
    covers: ['ProviderRow', 'ProviderStateId'],
    cells: {
      default: within(520, provider({})),
      'turned off': within(520, provider({ enabled: false, health: null, recessed: true })),
      failing: within(520, provider({ health: 'error', stateLine: 'Couldn’t find claude on this machine' })),
      open: within(520, provider({ expanded: true, children: <p>Its own settings</p> })),
      'with an action': within(520, provider({ actions: <ModalButton>Install</ModalButton> })),
      card: within(520, provider({ surface: 'card' })),
      hover: { ...hover(provider({ onSelect: noop })), width: 520 },
      'long text in a narrow place': within(300, provider({ stateLine: LONG_PATH }, LONG)),
    },
  },
  {
    name: 'CliProviderStateLine',
    covers: ['CliProviderStateLine'],
    cells: Object.fromEntries(
      (
        [
          { ...known, health: 'checking', tone: 'neutral' },
          { ...known, health: 'ready', tone: 'good', installed: true, resolvedPath: '/usr/local/bin/claude' },
          { ...known, health: 'missing', tone: 'neutral' },
          { ...known, health: 'unknown', tone: 'neutral' },
          { ...known, health: 'probe-failed', tone: 'error' },
        ] as const
      ).map((state) => [
        state.health,
        within(280, () => (
          <CliProviderStateLine state={state} binary="claude" machineLabel="mac-mini" probeError="No answer" />
        )),
      ]),
    ),
  },
  picker('InlineSkillPicker', {
    skills: [
      skill('changelog', 'installed', 'Writes the release notes.'),
      skill('review', 'installed', LONG),
      skill('deploy', 'available', 'Ships it.'),
    ],
    loading: false,
    error: null,
  }),
  picker('InlineSkillPicker-loading', { skills: [], loading: true, error: null }),
  picker('InlineSkillPicker-failed', { skills: [], loading: false, error: 'Couldn’t read the skills folder.' }),
  picker(
    'InlineSkillPicker-nothing',
    { skills: [skill('changelog', 'installed')], loading: false, error: null },
    'zzz',
  ),
]
