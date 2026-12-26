import { useState } from 'react'
import { AttachmentChip, AttachmentFileCard } from '@renderer/components/ui/AttachmentChip'
import { BoardLane, BoardLaneDropIndicator } from '@renderer/components/ui/BoardLane'
import { ChatPill, ChatPillCard, ChatPillRow, ChatToolButton, MinimiseButton } from '@renderer/components/ui/ChatPill'
import { Badge } from '@renderer/components/ui/Badge'
import { Chevron, Details, Disclosure } from '@renderer/components/ui/Disclosure'
import { MotionList } from '@renderer/components/ui/MotionList'
import { FileTypeGlyph } from '@renderer/components/ui/FileTypeGlyph'
import { FilterGlyph, SearchGlyph } from '@renderer/components/ui/CommonGlyphs'
import { GroupHeader, GroupHeaderAction } from '@renderer/components/ui/GroupHeader'
import { InboxRow } from '@renderer/components/ui/InboxRow'
import { KebabGlyph } from '@renderer/components/ui/KebabGlyph'
import { LifecycleGlyph } from '@renderer/components/ui/LifecycleGlyph'
import { TaskCard, TaskCardFooterText } from '@renderer/components/ui/TaskCard'
import { MicroChip } from '@renderer/components/ui/DefaultChip'
import { LONG, focus, hover, noop, within, type Specimen } from '../specimen'

function Group({ title = 'Changes', start = true }: { title?: string; start?: boolean }) {
  const [open, setOpen] = useState(start)
  return (
    <>
      <GroupHeader
        title={title}
        count="12 files"
        expanded={open}
        onExpandedChange={setOpen}
        controls="group-body"
        checked="mixed"
        onCheckedChange={noop}
        checkLabel="All changes"
        chip={<MicroChip>Active</MicroChip>}
        action={
          <GroupHeaderAction ariaLabel="More" menu expanded={false} onClick={noop}>
            <KebabGlyph className="icon-sm" />
          </GroupHeaderAction>
        }
      />
      <div id="group-body" />
    </>
  )
}

const card =
  (props: object, title = 'Retry failed payments') =>
  () => (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      <TaskCard
        leading={<LifecycleGlyph state="in_progress" label="Working" />}
        title={title}
        supporting="acme/billing"
        footer={<TaskCardFooterText>build-box</TaskCardFooterText>}
        focusable
        onSelect={noop}
        {...props}
      />
    </ul>
  )

const inbox =
  (props: object, title = 'Retry failed payments') =>
  () => <InboxRow title={title} supporting="acme/billing" trailing="3 files" onSelect={noop} {...props} />

function Fold({ start = false }: { start?: boolean }) {
  const [open, setOpen] = useState(start)
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        style={{ display: 'flex', alignItems: 'center', gap: 4 }}
      >
        <Chevron open={open} /> Advanced
      </button>
      <Disclosure open={open}>What the fold holds.</Disclosure>
    </div>
  )
}

export const specimens: Specimen[] = [
  {
    name: 'Disclosure',
    covers: ['Disclosure', 'Chevron', 'Details'],
    cells: {
      closed: within(280, () => <Fold />),
      open: within(280, () => <Fold start />),
      chevrons: () => (
        <div style={{ display: 'flex', gap: 12 }}>
          <Chevron open={false} />
          <Chevron open />
          <Chevron open={false} rest="down" />
          <Chevron open rest="down" />
        </div>
      ),
      details: within(280, () => <Details summary="Show details">connect ECONNREFUSED</Details>),
    },
  },
  {
    name: 'MotionList',
    covers: ['MotionList'],
    cells: {
      rows: within(280, () => (
        <MotionList>
          <div key="one">Add a test for empty input</div>
          <div key="two">Then update the notes</div>
        </MotionList>
      )),
    },
  },
  {
    name: 'InboxRow',
    covers: ['InboxRow'],
    cells: {
      default: within(320, inbox({})),
      ...Object.fromEntries((['good', 'warn', 'error'] as const).map((tone) => [tone, within(320, inbox({ tone }))])),
      'no mark': within(320, inbox({ hideDot: true })),
      selected: within(320, inbox({ selected: true })),
      disabled: within(320, inbox({ disabled: true })),
      hover: { ...hover(inbox({})), width: 320 },
      focus: { ...focus(inbox({})), width: 320 },
      'long text in a narrow place': within(200, inbox({ supporting: LONG }, LONG)),
    },
  },
  {
    name: 'GroupHeader',
    covers: ['GroupHeader', 'GroupHeaderAction'],
    cells: {
      open: within(320, () => <Group />),
      closed: within(320, () => <Group start={false} />),
      hover: { ...hover(() => <Group />), width: 320 },
      focus: { ...focus(() => <Group />, 'button'), width: 320 },
      'long text in a narrow place': within(200, () => <Group title={LONG} />),
    },
  },
  {
    name: 'TaskCard',
    covers: ['TaskCard', 'TaskCardFooterText'],
    cells: Object.fromEntries(
      (['row', 'card'] as const).flatMap((variant) => [
        [variant, within(280, card({ variant }))],
        [`${variant}, selected`, within(280, card({ variant, selected: true }))],
        [`${variant}, dimmed`, within(280, card({ variant, dimmed: true }))],
        [`${variant}, hover`, { ...hover(card({ variant }), 'li'), width: 280 }],
        [`${variant}, focus`, { ...focus(card({ variant }), 'li'), width: 280 }],
        [`${variant}, long text`, within(200, card({ variant, supporting: LONG }, LONG))],
      ]),
    ),
  },
  {
    name: 'BoardLane',
    covers: ['BoardLane', 'BoardLaneDropIndicator'],
    cells: {
      ...Object.fromEntries(
        (['default', 'dimmed', 'legal-drop-target', 'source'] as const).map((state) => [
          state,
          within(270, () => (
            <div style={{ height: 220, display: 'flex' }}>
              <BoardLane label="Working" count={2} flipKey={state} state={state}>
                <TaskCard variant="card" leading={null} title="Retry failed payments" />
                <BoardLaneDropIndicator />
                <TaskCard variant="card" leading={null} title={LONG} />
              </BoardLane>
            </div>
          )),
        ]),
      ),
      'empty, on a surface': within(270, () => (
        <div style={{ height: 220, display: 'flex' }}>
          <BoardLane label="Done" count={0} flipKey="done" surface emptyText="Nothing is done yet" foot="Add a task">
            {null}
          </BoardLane>
        </div>
      )),
    },
  },
  {
    name: 'AttachmentChip',
    covers: ['AttachmentChip', 'AttachmentFileCard'],
    cells: {
      chip: () => <AttachmentChip glyph={<FileTypeGlyph name="a.md" />} label="notes.md" />,
      'chip to take off': () => (
        <AttachmentChip glyph={<FileTypeGlyph name="a.md" />} label="notes.md" removeLabel="Remove" onRemove={noop} />
      ),
      'chip, long name': within(200, () => <AttachmentChip label={LONG} removeLabel="Remove" onRemove={noop} />),
      ...Object.fromEntries(
        [
          ['card', 'report.pdf'],
          ['card, long name', `${LONG}.pdf`],
        ].map(([label, name]) => [
          label,
          () => (
            <AttachmentFileCard
              preview={<FileTypeGlyph name="a.pdf" className="icon-lg" />}
              name={name!}
              fullName={name!}
              typeLabel="PDF"
              actionLabel={`Open ${name}`}
              onOpen={noop}
              removeLabel="Remove"
              onRemove={noop}
            />
          ),
        ]),
      ),
    },
  },
  {
    name: 'ChatPill',
    covers: ['ChatPill', 'ChatPillRow', 'ChatPillCard', 'ChatToolButton', 'MinimiseButton'],
    cells: {
      hues: within(600, () => (
        <ChatPillRow ariaLabel="About this chat">
          {(['agents', 'workflow', 'tasks', 'pr', 'running', 'scheduled', 'mcp', 'skills', 'knowledge'] as const).map(
            (hue) => (
              <ChatPill key={hue} hue={hue} glyph={<SearchGlyph className="icon-xs" />} label={hue} count={3} />
            ),
          )}
        </ChatPillRow>
      )),
      open: () => <ChatPill hue="tasks" open label="Tasks" count="2/5" />,
      warning: () => <ChatPill hue="pr" attention="warn" label="Checks" />,
      error: () => <ChatPill hue="pr" attention="error" label="Checks" />,
      hover: hover(() => <ChatPill hue="tasks" label="Tasks" />),
      focus: focus(() => <ChatPill hue="tasks" label="Tasks" />),
      'tool buttons': () => (
        <div style={{ display: 'flex', gap: 8 }}>
          <ChatToolButton glyph={<FilterGlyph className="icon-xs" />} label="Filter" count={2} />
          <ChatToolButton glyph={<FilterGlyph className="icon-xs" />} label="Open" open />
          <ChatToolButton glyph={<FilterGlyph className="icon-xs" />} label="Warn" warn />
          <MinimiseButton label="Minimise" />
          <MinimiseButton label="Restore" direction="up" />
        </div>
      ),
      card: within(360, () => (
        <ChatPillCard ariaLabel="Tasks" title={LONG} closeLabel="Close" onClose={noop} extra={<Badge>2 left</Badge>}>
          <InboxRow title="Retry failed payments" />
          <InboxRow title={LONG} />
        </ChatPillCard>
      )),
    },
  },
]
