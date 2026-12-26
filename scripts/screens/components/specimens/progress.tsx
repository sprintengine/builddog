import { useRef } from 'react'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { LoadingLine } from '@renderer/components/ui/LoadingLine'
import { LoadingOverlay } from '@renderer/components/ui/LoadingOverlay'
import { MenuNotice } from '@renderer/components/ui/MenuNotice'
import { Meter } from '@renderer/components/ui/Meter'
import { OutlineButton } from '@renderer/components/ui/Buttons'
import { SearchGlyph } from '@renderer/components/ui/CommonGlyphs'
import { Skeleton, SkeletonRows } from '@renderer/components/ui/Skeleton'
import { NoSkillsNote } from '@renderer/components/ui/SkillPickerPopover'
import { Spinner } from '@renderer/components/ui/Spinner'
import { StackedProgress } from '@renderer/components/ui/StackedProgress'
import { SuspenseFallback } from '@renderer/components/ui/SuspenseFallback'
import { TerminalReplaySkeleton } from '@renderer/components/ui/TerminalReplaySkeleton'
import { Callout } from '@renderer/components/ui/Callout'
import { InfoGlyph } from '@renderer/components/ui/CommonGlyphs'
import { ActionResultMessage, InlineNotice } from '@renderer/components/ui/InlineNotice'
import { RetryButton } from '@renderer/components/ui/RetryButton'
import { ScrollArea } from '@renderer/components/ui/ScrollArea'
import { LONG, LONG_PATH, noop, within, type Specimen } from '../specimen'

const frame = { position: 'relative', width: 280, height: 140, border: '1px solid var(--border-subtle)' } as const

function Scrolled() {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <ScrollArea ref={ref} style={{ height: 96 }} tabIndex={0} role="region" aria-label="Machines">
      {Array.from({ length: 20 }, (_, index) => (
        <div key={index}>build-box {index + 1}</div>
      ))}
    </ScrollArea>
  )
}

export const specimens: Specimen[] = [
  {
    name: 'loading',
    covers: [
      'Spinner',
      'Skeleton',
      'SkeletonRows',
      'LoadingLine',
      'LoadingOverlay',
      'SuspenseFallback',
      'TerminalReplaySkeleton',
    ],
    cells: {
      spinners: () => (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Spinner size={12} />
          <Spinner label="Loading" />
          <Spinner size={24} />
        </div>
      ),
      skeleton: within(200, () => <Skeleton className="h-3 w-full rounded-xs" />),
      rows: within(320, () => <SkeletonRows label="Reading your extensions" twoLine leading />),
      line: within(280, () => <LoadingLine label="Loading the chat…" />),
      'line in a menu': within(220, () => <LoadingLine place="menu" label="Loading projects…" />),
      'line, long text': within(180, () => <LoadingLine label={LONG_PATH} />),
      overlay: () => (
        <div style={frame}>
          <LoadingOverlay label="Opening the chat…" />
        </div>
      ),
      'lazy page': () => (
        <div style={{ ...frame, display: 'flex' }}>
          <SuspenseFallback />
        </div>
      ),
      terminal: () => (
        <div style={frame}>
          <TerminalReplaySkeleton />
        </div>
      ),
    },
  },
  {
    name: 'progress',
    covers: ['Meter', 'StackedProgress'],
    cells: {
      meter: within(240, () => (
        <div style={{ display: 'grid', gap: 12 }}>
          <Meter value={0} ariaValueText="0%" />
          <Meter value={40} marker={60} ariaValueText="40%" />
          <Meter value={92} warn ariaValueText="92%" />
          <Meter value={null} ariaValueText="Not known" />
          <Meter value={40} compact ariaValueText="40%" />
        </div>
      )),
      stacked: within(240, () => (
        <div style={{ display: 'grid', gap: 12 }}>
          <StackedProgress counts={{ done: 4, review: 1, progress: 2, remaining: 3 }} />
          <StackedProgress counts={{ done: 4, review: 1, progress: 2, remaining: 3 }} live />
          <StackedProgress counts={{ done: 4, progress: 2, remaining: 3 }} cells />
          <StackedProgress counts={{ done: 0, remaining: 3 }} />
          <StackedProgress counts={{ done: 5, remaining: 0 }} />
        </div>
      )),
    },
  },
  {
    name: 'EmptyState',
    covers: ['EmptyState', 'NoSkillsNote'],
    cells: {
      pane: within(360, () => (
        <EmptyState
          glyph={<SearchGlyph className="icon-sm" />}
          title="No chats yet"
          body="Start one and it shows here."
          action={<OutlineButton>New chat</OutlineButton>}
        />
      )),
      'pane, no glyph': within(360, () => <EmptyState title="No chats yet" body="Start one and it shows here." />),
      'list, one line': within(240, () => <EmptyState density="list" title="This folder is empty" />),
      menu: within(220, () => <EmptyState density="menu" title="No projects match" />),
      'skills in a menu': within(320, () => <NoSkillsNote />),
      list: within(240, () => <EmptyState density="list" title="Nothing found" body="Try other words." />),
      'long text in a narrow place': within(200, () => <EmptyState title={LONG} body={LONG} />),
    },
  },
  {
    name: 'notices',
    covers: ['Callout', 'InlineNotice', 'ActionResultMessage', 'MenuNotice', 'RetryButton'],
    cells: {
      ...Object.fromEntries(
        (['neutral', 'accent', 'success', 'warning', 'danger'] as const).map((tone) => [
          `callout, ${tone}`,
          within(280, () => (
            <Callout tone={tone} title="Two machines share a name">
              Rename one so that you can tell them apart.
            </Callout>
          )),
        ]),
      ),
      ...Object.fromEntries(
        (['warn', 'error'] as const).map((tone) => [
          `notice, ${tone}`,
          within(320, () => (
            <InlineNotice
              tone={tone}
              title="Couldn’t reach mac-mini"
              hint="Check that it is on."
              detail="connect ECONNREFUSED"
              action={<RetryButton onClick={noop} />}
            />
          )),
        ]),
      ),
      'notice, long text in a narrow place': within(200, () => (
        <InlineNotice tone="error" title={LONG} hint={LONG_PATH} noAction="nothing-helps" />
      )),
      'callout, own glyph and a long path': within(200, () => (
        <Callout tone="accent" title={LONG_PATH} glyph={<InfoGlyph className="icon-sm" />}>
          {LONG_PATH}
        </Callout>
      )),
      'in a menu': within(260, () => <MenuNotice onRetry={noop}>Couldn’t read your skills.</MenuNotice>),
      'in a menu, long text': within(200, () => (
        <MenuNotice tone="warn" onRetry={noop}>
          {LONG}
        </MenuNotice>
      )),
      'results of an action': within(280, () => (
        <div style={{ display: 'grid', gap: 8 }}>
          {(['info', 'warn', 'error'] as const).map((tone) => (
            <ActionResultMessage key={tone} message={{ tone, text: `The branch was pushed (${tone}).` }} />
          ))}
        </div>
      )),
    },
  },
  { name: 'ScrollArea', covers: ['ScrollArea'], cells: { 'more below': within(200, Scrolled) } },
]
