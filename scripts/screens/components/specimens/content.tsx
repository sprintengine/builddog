import type { ReactNode } from 'react'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'
import { DefinitionList } from '@renderer/components/ui/DefinitionList'
import { FrontTruncatedText } from '@renderer/components/ui/FrontTruncatedText'
import { InlineDiff } from '@renderer/components/ui/InlineDiff'
import { SafeMarkdown } from '@renderer/components/ui/SafeMarkdown'
import { SealedVisualFrame } from '@renderer/components/ui/SealedVisualFrame'
import { Table } from '@renderer/components/ui/Table'
import { Timeline } from '@renderer/components/ui/Timeline'
import { VisualFrame } from '@renderer/components/ui/VisualFrame'
import { deriveEditHunks } from '../../../../src/shared/conversation/editHunks'
import { LONG, LONG_PATH, noop, within, type Specimen } from '../specimen'

const code = `export function retry(times: number): void {
  // Wait a little longer each time.
  for (let attempt = 0; attempt < times; attempt += 1) schedule(attempt * 200)
}`
const longCode = Array.from({ length: 40 }, (_, index) => `const value${index} = ${index}`).join('\n')
/** In a grey that shows on both themes, since a drawing brings its own colours. */
const drawing = '<!doctype html><body style="margin:0;padding:8px;color:gray;font:14px sans-serif">Two machines</body>'
const wideCode = `const message = '${LONG}. ${LONG}.'`

const edit = (oldText: string, newText: string) => deriveEditHunks({ path: 'src/retry.ts', oldText, newText })[0]!

const markdown = `# Release notes

Fixes **two** bugs, one of them in \`retry.ts\`. See [the plan](https://example.com).

- The queue is shared
- The old scheduler is gone
  1. Its table too

> Kept for a week.

| Machine | Chats |
| --- | --- |
| mac-mini | 12 |

\`\`\`ts
schedule(200)
\`\`\`
`

const minute = 60_000
const timeline = [
  { key: 'ask', kind: 'note' as const, title: 'Ship it' },
  {
    key: 'build',
    title: 'Build',
    description: 'Ran 3 commands',
    state: 'done' as const,
    startedAt: 0,
    endedAt: minute,
  },
  { key: 'side', kind: 'branch' as const, title: 'Side line', state: 'done' as const },
  { key: 'test', branch: 'side', title: 'Test', state: 'failed' as const, added: 118, removed: 45 },
  { key: 'gone', title: 'Wait longer', state: 'abandoned' as const },
  { key: 'long', title: LONG, description: LONG, state: 'done' as const },
  { key: 'now', title: 'Run again', state: 'running' as const },
  { key: 'later', title: 'Publish', state: 'pending' as const },
]
const noIcon = (): ReactNode => null

export const specimens: Specimen[] = [
  {
    name: 'CodeBlock',
    covers: ['CodeBlock'],
    cells: {
      default: within(460, () => <CodeBlock code={code} language="ts" />),
      'file name': within(460, () => <CodeBlock code={code} language="ts" filename={LONG_PATH} />),
      'plain text': within(460, () => <CodeBlock code="All tests passed." />),
      'to paste in a terminal': within(460, () => (
        <CodeBlock code="$ npm run build" language="sh" onPasteInTerminal={noop} />
      )),
      'wide line': within(300, () => <CodeBlock code={wideCode} language="ts" />),
      'wide line, wrapped': within(300, () => <CodeBlock code={wideCode} language="ts" defaultWrap />),
      'being written': within(460, () => <CodeBlock code={code} language="ts" streaming />),
      note: within(460, () => (
        <CodeBlock
          code="graph TD"
          language="mermaid"
          note="Couldn’t draw it."
          noteAction={{ label: 'Try again', onClick: noop }}
        />
      )),
      'being drawn': within(460, () => <CodeBlock code="graph TD" language="mermaid" drawingPending />),
      folded: within(300, () => <CodeBlock code={longCode} language="ts" />),
    },
  },
  {
    name: 'InlineDiff',
    covers: ['InlineDiff'],
    cells: {
      edit: within(460, () => (
        <InlineDiff edit={edit(code, code.replace('200', '500').replace('a little', 'much'))} onOpen={noop} />
      )),
      'new file': within(460, () => <InlineDiff edit={{ ...edit('', longCode), newFile: true }} />),
      'wide line': within(300, () => <InlineDiff edit={edit(wideCode, wideCode.replace('shared', 'one'))} />),
    },
  },
  {
    name: 'SafeMarkdown',
    covers: ['SafeMarkdown'],
    cells: {
      default: within(420, () => <SafeMarkdown text={markdown} />),
      compact: within(420, () => <SafeMarkdown text={markdown} compact />),
      'no links, narrow': within(220, () => <SafeMarkdown text={markdown} links="none" />),
    },
  },
  {
    name: 'Table',
    covers: ['Table'],
    cells: Object.fromEntries(
      [
        ['default', 460],
        ['narrow place', 220],
      ].map(([label, width]) => [
        label,
        within(width as number, () => (
          <Table ariaLabel="Machines">
            <thead>
              <tr>
                <Table.Head>Machine</Table.Head>
                <Table.Head>Working on</Table.Head>
                <Table.Head numeric aria-sort="descending">
                  Chats
                </Table.Head>
              </tr>
            </thead>
            <tbody>
              <Table.Row>
                <Table.Cell nowrap>mac-mini</Table.Cell>
                <Table.Cell>{LONG}</Table.Cell>
                <Table.Cell numeric>12</Table.Cell>
              </Table.Row>
              <Table.Row>
                <Table.Cell nowrap>build-box</Table.Cell>
                <Table.Cell>Nothing</Table.Cell>
                <Table.Cell numeric>1,204</Table.Cell>
              </Table.Row>
            </tbody>
          </Table>
        )),
      ]),
    ),
  },
  {
    name: 'DefinitionList',
    covers: ['DefinitionList'],
    cells: Object.fromEntries(
      (['two-column', 'stack', 'compact-grid'] as const).map((layout) => [
        layout,
        within(320, () => (
          <DefinitionList
            layout={layout}
            items={[
              { term: 'Machine', description: 'mac-mini' },
              { term: 'Folder', description: LONG_PATH },
              { term: 'What it is doing', description: LONG },
            ]}
          />
        )),
      ]),
    ),
  },
  {
    name: 'FrontTruncatedText',
    covers: ['FrontTruncatedText'],
    cells: {
      fits: within(300, () => <FrontTruncatedText text="src/retry.ts" />),
      cut: within(200, () => <FrontTruncatedText text={LONG_PATH} />),
    },
  },
  {
    name: 'Timeline',
    covers: ['Timeline'],
    cells: {
      graph: within(640, () => (
        <Timeline
          label="Release"
          items={timeline}
          selected="build"
          onSelect={noop}
          layout="graph"
          renderIcon={noIcon}
        />
      )),
      list: within(420, () => (
        <Timeline label="Release" items={timeline} selected="build" onSelect={noop} layout="list" renderIcon={noIcon} />
      )),
      'narrow place': within(220, () => (
        <Timeline label="Release" items={timeline} selected="" onSelect={noop} renderIcon={noIcon} />
      )),
      empty: within(220, () => <Timeline label="Release" items={[]} selected="" onSelect={noop} renderIcon={noIcon} />),
    },
  },
  {
    name: 'VisualFrame',
    covers: ['VisualFrame', 'SealedVisualFrame'],
    cells: {
      drawing: within(320, () => <VisualFrame title="A drawing" srcDoc={drawing} />),
      'with scripts': within(320, () => (
        <SealedVisualFrame title="A drawing" url={`data:text/html,${encodeURIComponent(drawing)}`} appearance="light" />
      )),
    },
  },
]
