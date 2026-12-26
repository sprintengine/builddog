import { AccessCareList, AccessChips, AccessGlyphs } from '@renderer/components/ui/AccessSummary'
import { AgentEdge, AgentPill } from '@renderer/components/ui/AgentPresence'
import { Badge } from '@renderer/components/ui/Badge'
import { ContextRing } from '@renderer/components/ui/ContextRing'
import { DefaultChip, MicroChip } from '@renderer/components/ui/DefaultChip'
import { DiffStatPill } from '@renderer/components/ui/DiffStatPill'
import { KbdChord } from '@renderer/components/ui/KbdChord'
import { NewChip } from '@renderer/components/ui/NewChip'
import { ScopePill, ScopePillSet } from '@renderer/components/ui/ScopePill'
import { StatusDot } from '@renderer/components/ui/StatusDot'
import { WorkingEdge } from '@renderer/components/ui/WorkingEdge'
import { WorkingMark } from '@renderer/components/ui/WorkingMark'
import { LONG, within, type Specimen } from '../specimen'

const tones = ['neutral', 'accent', 'good', 'warn', 'error'] as const
const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } as const
const access = [
  { id: 'terminals.run', title: 'Run commands in your terminals', why: 'To start the build that you ask for.' },
  { id: 'files.write', title: 'Change files in your project' },
]

export const specimens: Specimen[] = [
  {
    name: 'Badge',
    covers: ['Badge'],
    cells: {
      words: () => (
        <div style={row}>
          {tones.map((tone) => (
            <Badge key={tone} tone={tone}>
              {tone}
            </Badge>
          ))}
        </div>
      ),
      counts: () => (
        <div style={row}>
          {tones.map((tone) => (
            <Badge key={tone} tone={tone} count={4} ariaLabel="4 waiting" />
          ))}
          <Badge count={1200} max={99} ariaLabel="1200 waiting" />
          <Badge count={0} ariaLabel="none waiting" />
        </div>
      ),
      corner: () => (
        <div style={{ position: 'relative', width: 32, height: 32, border: '1px solid var(--border-default)' }}>
          <Badge corner tone="accent" count={12} ariaLabel="12 waiting" />
        </div>
      ),
      'long text in a narrow place': within(120, () => <Badge>{LONG}</Badge>),
    },
  },
  {
    name: 'chips',
    covers: ['MicroChip', 'DefaultChip', 'NewChip', 'ScopePill', 'ScopePillSet', 'KbdChord', 'AgentPill', 'AgentEdge'],
    cells: {
      'micro chip': () => <MicroChip>Active</MicroChip>,
      default: () => <DefaultChip />,
      new: () => <NewChip />,
      scopes: within(200, () => (
        <ScopePillSet ariaLabel="Access">
          <ScopePill scope="files.read" />
          <ScopePill scope="files.write" missing />
          <ScopePill scope="conversations.read.everything.on.every.machine" />
        </ScopePillSet>
      )),
      keys: () => (
        <div style={row}>
          <KbdChord chord="Mod+K" platform="darwin" />
          <KbdChord chord="Mod+Shift+P" platform="linux" />
          <KbdChord keys={['Esc']} />
        </div>
      ),
      'agent pill': () => <AgentPill />,
      'agent edge': () => (
        <div style={{ position: 'relative', width: 160, height: 32, background: 'var(--bg-surface-raised)' }}>
          <AgentEdge />
        </div>
      ),
    },
  },
  {
    name: 'AccessSummary',
    covers: ['AccessGlyphs', 'AccessCareList', 'AccessChips'],
    cells: {
      glyphs: () => <AccessGlyphs items={access} subject="Token count" />,
      'care list': within(320, () => <AccessCareList items={access} ariaLabel="Can" />),
      'care list with ids': within(320, () => <AccessCareList items={access} showIds ariaLabel="Can" />),
      chips: within(320, () => <AccessChips items={access} ariaLabel="Can also" />),
    },
  },
  {
    name: 'status',
    covers: ['StatusDot', 'WorkingMark', 'WorkingEdge', 'ContextRing', 'DiffStatPill'],
    cells: {
      'status marks': () => (
        <div style={row}>
          {([...tones, 'merged'] as const).map((tone) => (
            <StatusDot key={tone} tone={tone} label={tone} />
          ))}
        </div>
      ),
      working: () => <WorkingMark label="Working" />,
      'working edge': () => (
        <div style={{ position: 'relative', width: 160, height: 32, background: 'var(--bg-surface-raised)' }}>
          <WorkingEdge label="Working" />
        </div>
      ),
      'context left': () => (
        <div style={row}>
          {[0, 5, 50, 80, 95, 100].map((used) => (
            <ContextRing key={used} usedPercentage={used} />
          ))}
        </div>
      ),
      'lines changed': () => (
        <div style={row}>
          <DiffStatPill added={118} removed={45} ariaLabel="118 lines added, 45 removed" />
          <DiffStatPill added={118} removed={0} ariaLabel="118 lines added" />
          <DiffStatPill added={118} removed={0} bothHalves ariaLabel="118 lines added, none removed" />
          <DiffStatPill added={123456} removed={98765} ariaLabel="123456 lines added, 98765 removed" />
        </div>
      ),
    },
  },
]
