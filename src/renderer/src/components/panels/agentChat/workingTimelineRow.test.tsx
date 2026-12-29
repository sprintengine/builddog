import { expect, test } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

import { ProjectAroundProvider, type WindowProject } from '../../projects/projectsModel'
import { ConversationLinkProvider } from './conversationLinks'
import type { TranscriptToolEntry } from './conversationProjection'
import { SubagentStartRow } from './subagentStartRow'
import { SubagentDepthProvider } from './subagentViewStack'
import { WorkingTimelineRow } from './timelineRows'

// The live line under a running turn, with the agent's latest thought on a
// line of its own.

const row = {
  kind: 'working' as const,
  id: 'working-indicator-row',
  stage: 'tool' as const,
  label: 'Reading pricing.css…',
  turnId: 'turn-thought',
  latestThought: 'Start with the card grid.',
}

test('the thought shows under the label', () => {
  const html = renderToStaticMarkup(<WorkingTimelineRow row={row} />)
  expect(html).toContain('Reading pricing.css…')
  expect(html).toContain('data-latest-thought')
  expect(html).toContain('Start with the card grid.')
})

test('a row with no thought draws the label alone', () => {
  const html = renderToStaticMarkup(<WorkingTimelineRow row={{ ...row, latestThought: undefined }} />)
  expect(html).not.toContain('data-latest-thought')
})

test('a project’s thread offers no way to a list of its subagents, since the project’s home page has none', () => {
  const PROJECT = { key: 'p', id: 'p', name: 'Storefront', agentId: 'main' } as WindowProject
  const starting = {
    kind: 'tool',
    id: 't',
    name: 'subagent_start',
    status: 'running',
    input: {},
  } as TranscriptToolEntry
  const buttons = (project: WindowProject | null, agentId: string, depth: number) => {
    const html = renderToStaticMarkup(
      <ProjectAroundProvider value={project}>
        <SubagentDepthProvider value={depth}>
          <ConversationLinkProvider viewKey="v" workspaceId="w" agentId={agentId} cwd="" workspaceRoot="">
            <WorkingTimelineRow row={{ ...row, agents: 1 }} />
            <SubagentStartRow tool={starting} />
          </ConversationLinkProvider>
        </SubagentDepthProvider>
      </ProjectAroundProvider>,
    )
    expect(html).toContain('Started a subagent')
    return html.match(/<button/gu)?.length ?? 0
  }
  expect(buttons(null, 'sub', 1)).toBe(2)
  expect(buttons(PROJECT, 'main', 0)).toBe(2)
  expect(buttons(PROJECT, 'thread', 1)).toBe(0)
  expect(buttons(PROJECT, 'second', 0)).toBe(0)
})
