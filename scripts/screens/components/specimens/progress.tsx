import { useRef } from 'react'
import { EmptyState } from '@renderer/components/ui/EmptyState'
import { LoadingOverlay } from '@renderer/components/ui/LoadingOverlay'
import { Meter } from '@renderer/components/ui/Meter'
import { OutlineButton } from '@renderer/components/ui/Buttons'
import { SearchGlyph } from '@renderer/components/ui/CommonGlyphs'
import { Skeleton } from '@renderer/components/ui/Skeleton'
import { Spinner } from '@renderer/components/ui/Spinner'
import { StackedProgress } from '@renderer/components/ui/StackedProgress'
import { SuspenseFallback } from '@renderer/components/ui/SuspenseFallback'
import { TerminalReplaySkeleton } from '@renderer/components/ui/TerminalReplaySkeleton'
import { Callout } from '@renderer/components/ui/Callout'
import { InfoGlyph } from '@renderer/components/ui/CommonGlyphs'
import { ActionResultMessage, InlineNotice } from '@renderer/components/ui/InlineNotice'
import { ScrollArea } from '@renderer/components/ui/ScrollArea'
import { LONG, LONG_PATH, within, type Specimen } from '../specimen'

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
    covers: ['Spinner', 'Skeleton', 'LoadingOverlay', 'SuspenseFallback', 'TerminalReplaySkeleton'],
    cells: {
      spinners: () => (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <Spinner size={12} />
          <Spinner label="Loading" />
          <Spinner size={24} />
        </div>
      ),
      skeleton: within(200, () => <Skeleton className="h-3 w-full rounded-xs" />),
      overlay: () => (
        <div style={frame}>
          <LoadingOverlay label="Opening the chat" />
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
    covers: ['EmptyState'],
    cells: {
      pane: within(360, () => (
        <EmptyState
          glyph={<SearchGlyph className="icon-sm" />}
          title="No chats yet"
          body="Start one and it shows here."
          action={<OutlineButton>New chat</OutlineButton>}
        />
      )),
      list: within(240, () => <EmptyState density="list" title="Nothing found" body="Try other words." />),
      'long text in a narrow place': within(200, () => <EmptyState title={LONG} body={LONG} />),
    },
  },
  {
    name: 'notices',
    covers: ['Callout', 'InlineNotice', 'ActionResultMessage'],
    cells: {
      ...Object.fromEntries(
        (['neutral', 'accent', 'success', 'warning', 'danger'] as const).map((tone) => [
          `callout, ${tone}`,
          within(280, () => (
            <Callout tone={tone} title="Two machines share a name" glyph={<InfoGlyph className="icon-sm" />}>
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
              action={<OutlineButton size="xs">Try again</OutlineButton>}
            />
          )),
        ]),
      ),
      'notice, long text in a narrow place': within(200, () => (
        <InlineNotice tone="error" title={LONG} hint={LONG_PATH} />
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
