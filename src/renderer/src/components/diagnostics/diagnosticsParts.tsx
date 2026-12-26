import React from 'react'

import { copy } from '../../../../shared/copy'
import { CheckIcon } from '../AppIcons'
import { Heading, LifecycleGlyph, Spinner, StatusDot } from '../ui'
import { Table } from '../ui/Table'

// What the Diagnostics tabs are drawn with: the sentence each one opens with,
// its figures as tiles, and its tables.

const words = copy.diagnostics.diagnosticsOverview

/** A finding's mark: a tick, the kit's "!", or the working mark, never a coloured disc. */
export function FindingMark({ state }: { state: 'fine' | 'attention' | 'measuring' }) {
  return (
    <span className="flex h-5 min-w-4 shrink-0 items-center justify-center">
      {state === 'measuring' ? (
        <Spinner size={12} />
      ) : state === 'attention' ? (
        <LifecycleGlyph state="needs_input" live={false} label={words.needsALook} />
      ) : (
        <span role="img" aria-label={words.fine} className="inline-flex text-[color:var(--tone-good)]">
          <CheckIcon className="icon-sm" />
        </span>
      )}
    </span>
  )
}

/** The first thing on a tab: whether anything is wrong, and what to do about it. */
export function Verdict({
  state,
  title,
  detail,
}: {
  state: 'fine' | 'attention' | 'measuring'
  title: string
  detail: string
}) {
  return (
    <div className="flex items-start gap-3" role="status">
      <FindingMark state={state} />
      <div className="min-w-0">
        <Heading step="section" level={2} className="leading-5">
          {title}
        </Heading>
        <p className="mt-0.5 text-meta text-[color:var(--text-muted)]">{detail}</p>
      </div>
    </div>
  )
}

/** A few figures side by side, in one card. Each tile draws the rule on its own
 *  left and top, over its neighbour: a 1px gap falls between pixels and vanishes. */
export function Tiles({ children }: { children: React.ReactNode }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] overflow-hidden rounded-lg border border-[color:var(--border-subtle)]">
      {children}
    </dl>
  )
}

export function Tile({
  label,
  value,
  note,
  flagged = false,
}: {
  label: string
  value: string
  /** What the figure is out of, or when it was. */
  note?: string
  flagged?: boolean
}) {
  return (
    <div className="-ml-px -mt-px flex flex-col gap-0.5 border-l border-t border-[color:var(--border-subtle)] px-3 py-2.5">
      <dt className="text-micro text-[color:var(--text-muted)]">{label}</dt>
      <dd className="m-0">
        <WarnMetric
          flagged={flagged}
          label={copy.diagnostics.diagnosticsContent.needsAttention(label)}
          className={`text-title font-semibold tabular-nums ${flagged ? '' : 'text-[color:var(--text-strong)]'}`}
        >
          {value}
        </WarnMetric>
        {note ? <span className="block text-micro text-[color:var(--text-muted)]">{note}</span> : null}
      </dd>
    </div>
  )
}

// Every cell is `whitespace-nowrap`: a wrapped process ID or byte count
// destroys the column scan that these tables exist for.
export function Th({ children, numeric }: { children: React.ReactNode; numeric?: boolean }) {
  return <Table.Head numeric={numeric}>{children}</Table.Head>
}

export function Td({ children, numeric, title }: { children: React.ReactNode; numeric?: boolean; title?: string }) {
  return (
    <Table.Cell numeric={numeric} title={title} nowrap>
      {children}
    </Table.Cell>
  )
}

export const ROW_CLASS = 'border-b border-[color:var(--border-subtle)]'

// A flagged metric is DEGRADED, not failed: the app still runs, a number has
// crossed a threshold. So the warn tone (never the error red the `warn` prop
// used to paint), and a mark beside the figure so the state reads without
// colour — a number in red ink was colour alone.
export function WarnMetric({
  flagged,
  label,
  className,
  children,
}: {
  flagged: boolean
  /** Accessible name for the mark; names the threshold that was crossed. */
  label: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 ${flagged ? 'text-[color:var(--tone-warn)]' : ''} ${className ?? ''}`}
    >
      {flagged ? <StatusDot tone="warn" label={label} /> : null}
      {children}
    </span>
  )
}

export function Section({
  title,
  action,
  children,
}: {
  title: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="mb-1 flex min-h-control-xs items-center justify-between gap-3">
        <Heading step="group" level={2}>
          {title}
        </Heading>
        {action}
      </div>
      {children}
    </section>
  )
}

/** What a section says in place of its figures. */
export function Note({ children }: { children: string }) {
  return <p className="text-[color:var(--text-muted)]">{children}</p>
}
