import { expect, test } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

import { ProjectAroundProvider, type WindowProject } from '../../projects/projectsModel'
import { ConversationLinkProvider } from './conversationLinks'
import type { TranscriptToolEntry } from './conversationProjection'
import { SubagentStartRow } from './subagentStartRow'
import { SubagentDepthProvider } from './subagentViewStack'
import { WorkingTimelineRow } from './timelineRows'

// The live line under a running turn.

const row = {
  kind: 'working' as const,
  id: 'working-indicator-row',
  stage: 'tool' as const,
  label: 'Working…',
  turnId: 'turn-thought',
}

test('the working line is one line: its label and nothing of the thinking', () => {
  const html = renderToStaticMarkup(<WorkingTimelineRow row={row} />)
  expect(html).toContain('Working…')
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
    // Only what the project's own agent starts is a thread.
    expect(html).toContain(project && agentId === 'main' ? 'Started a thread' : 'Started a subagent')
    return html.match(/<button/gu)?.length ?? 0
  }
  expect(buttons(null, 'sub', 1)).toBe(2)
  expect(buttons(PROJECT, 'main', 0)).toBe(2)
  expect(buttons(PROJECT, 'thread', 1)).toBe(0)
  expect(buttons(PROJECT, 'second', 0)).toBe(0)
})
