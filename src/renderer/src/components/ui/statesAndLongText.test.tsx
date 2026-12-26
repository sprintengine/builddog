import React from 'react'
import { renderToStaticMarkup as html } from 'react-dom/server'
import { expect, test } from 'vitest'

import { Badge } from './Badge'
import { GroupHeader } from './GroupHeader'
import { Callout } from './Callout'
import { CheckRow, DescribedCheckRow } from './CheckRow'
import { EmptyState } from './EmptyState'
import { InlineNotice } from './InlineNotice'
import { LoadingLine } from './LoadingLine'
import { MenuNotice } from './MenuNotice'
import { Pager } from './Pager'
import { Select } from './Select'
import { SkeletonRows } from './Skeleton'
import { Table } from './Table'
import { Tabs } from './Tabs'

const noop = () => {}

test('a loading line and skeleton rows say what is read, and wait before they show', () => {
  const line = html(<LoadingLine label="Reading the chat…" />)
  expect(line).toMatch(/role="status"/)
  expect(line).toContain('Reading the chat…')
  expect(line).toContain('loading-delay')
  const rows = html(<SkeletonRows label="Reading extensions" count={3} />)
  expect(rows).toMatch(/role="status" aria-label="Reading extensions"/)
  expect(rows.match(/skeleton-shimmer/g)).toHaveLength(3)
})

test('a menu notice is an alert, and offers Try again only where it can', () => {
  expect(html(<MenuNotice onRetry={noop}>Couldn’t read them.</MenuNotice>)).toMatch(/role="alert".*Try again/)
  expect(html(<MenuNotice>Couldn’t read them.</MenuNotice>)).not.toContain('Try again')
})

test('a failure without an action or a reason is refused by the types', () => {
  // @ts-expect-error -- a dead end: neither `action` nor `noAction`
  const deadEnd = <InlineNotice tone="error" title="It failed" />
  expect(html(deadEnd)).toContain('It failed')
  html(<InlineNotice tone="error" title="It failed" noAction="control-beside" />)
  html(<InlineNotice tone="warn" title="It is slow" />)
})

test('an empty state is a heading once something hangs under it, and a remark alone in a list', () => {
  expect(html(<EmptyState title="No chats yet" />)).toContain('font-medium')
  expect(html(<EmptyState density="list" title="This folder is empty" />)).not.toContain('font-medium')
  expect(html(<EmptyState density="list" title="Nothing found" body="Try other words." />)).toContain('font-medium')
  expect(html(<EmptyState density="menu" title="No project matches" />)).toMatch(/^<p role="status"/)
})

test('each callout tone but neutral has a glyph of its own shape', () => {
  const glyph = (tone: React.ComponentProps<typeof Callout>['tone']) =>
    html(<Callout tone={tone}>Words</Callout>).match(/<svg.*<\/svg>/)?.[0]
  expect(glyph('neutral')).toBeUndefined()
  const drawn = (['accent', 'success', 'warning', 'danger'] as const).map(glyph)
  expect(new Set(drawn).size).toBe(4)
  expect(drawn).not.toContain(undefined)
})

test('one focus ring on a described row, and a resting row is not drawn as the active one', () => {
  const row = html(<DescribedCheckRow id="a" title="Read" description="Reads" checked onChange={noop} />)
  expect(row).toContain('focus-visible]:focus-ring-inset')
  expect(row).not.toContain('peer-focus-visible:focus-ring')
  const resting = html(<CheckRow checked selected resting name="a.ts" />)
  expect(resting).toContain('--bg-selected-resting')
  expect(resting).toContain('aria-selected="true"')
})

test('an invalid select has the red edge', () => {
  const select = html(
    <Select ariaLabel="Branch" items={[{ value: 'a', label: 'a' }]} value="a" onChange={noop} aria-invalid />,
  )
  expect(select).toContain('aria-invalid="true"')
  expect(select).toContain('aria-invalid:border-[color:var(--tone-error)]')
})

test('long words are cut or kept on one line', () => {
  expect(html(<Badge>Long words</Badge>)).toMatch(/whitespace-nowrap.*<span class="min-w-0 truncate">Long words/)
  // The count gives way before the name does.
  expect(
    html(<GroupHeader title="Changes" count="12 files" expanded onExpandedChange={() => {}} controls="files" />),
  ).toMatch(/class="min-w-0 shrink-\[1000\] truncate[^"]*">12 files/)
  // Two children, one word: no gap may open inside it.
  expect(html(<Badge>v{2}</Badge>)).toContain('>v2</span>')
  const cell = html(
    <table>
      <tbody>
        <tr>
          <Table.Cell nowrap>mac-mini</Table.Cell>
        </tr>
      </tbody>
    </table>,
  )
  expect(cell).toContain('whitespace-nowrap')
})

test('a pager says its position in a narrow place without the numbers', () => {
  const pager = html(
    <Pager page={9} pageCount={20} rangeLabel="161–180 of 400" onPageChange={noop} ariaLabel="Chats" />,
  )
  expect(pager).toMatch(/aria-hidden="true" class="hidden [^"]*group-data-\[narrow\]\/pager:inline">9\/20/)
})

test('an unsaved tab wears a named pencil, not a dot', () => {
  const tabs = html(
    <Tabs
      ariaLabel="Files"
      value="a"
      onChange={noop}
      onCloseItem={noop}
      items={[{ id: 'a', label: 'a.ts', modified: true, modifiedLabel: 'Not saved', closeLabel: 'Close a.ts' }]}
    />,
  )
  expect(tabs).toMatch(/role="img" aria-label="Not saved"[^>]*><svg/)
  expect(tabs).not.toContain('•')
})
