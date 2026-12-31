// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { agentSkillsDouble } from '../../../studio/agentSkills.double'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { EXTENSIONS_CATALOGUE_SURFACE_ID } from '../extensionsPage'
import { consumePendingExtensionsSurfaceTarget } from '../globalSurface/extensions/extensionsSurfaceTarget'
import { SkillsAndMcpsPicker } from './SkillsAndMcpsPicker'

vi.mock('../../../studio/agentSkills', () => import('../../../studio/agentSkills.double'))

test('the Skills trigger draws its star, so the label has no blank slot before it', () => {
  for (const includeMcps of [true, false]) {
    const markup = renderToStaticMarkup(
      createElement(SkillsAndMcpsPicker, {
        workspaceRoot: '/Users/dev/project',
        pluginId: null,
        skills: [],
        onSkillsChange: () => undefined,
        mcpServers: [],
        onMcpServersChange: () => undefined,
        includeMcps,
      }),
    )
    const glyph = /<svg[^>]*>/.exec(markup)?.[0] ?? ''
    // An unfilled star with no stroke paints nothing at all: that was the gap.
    expect(glyph).toContain('stroke="currentColor"')
    expect(markup).toContain(includeMcps ? 'Skills &amp; MCPs' : 'Skills')
  }
})

test('a sign-in that failed says why, not that the server was not added', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  agentSkillsDouble.agentCapabilities = async () =>
    ({ ok: true, skills: [], servers: [{ id: 'tracker', status: 'needs-auth' }] }) as never
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () =>
    root.render(
      createElement(SkillsAndMcpsPicker, {
        workspaceRoot: '/Users/dev/project',
        pluginId: null,
        mcpCli: 'claude-code',
        mcpPickable: false,
        skills: [],
        onSkillsChange: () => undefined,
        mcpServers: [],
        onMcpServersChange: () => undefined,
        open: true,
        initialTab: 'mcp',
        mcpActions: {
          available: ['sign-in'],
          run: async () => ({ ok: false, message: 'The server did not answer.' }) as never,
        },
      }),
    ),
  )
  const signIn = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Sign in')
  await act(async () => signIn!.click())
  expect(document.querySelector('[role="alert"]')?.textContent).toBe('The server did not answer.')
  await act(async () => root.unmount())
})

test('with no skills yet, “Browse skills to install” opens the skills in Extensions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  agentSkillsDouble.workspaceSkillsList = async () => ({ ok: true, skills: [] }) as never
  const onOpenChange = vi.fn()
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () =>
    root.render(
      createElement(SkillsAndMcpsPicker, {
        workspaceRoot: '/Users/dev/project',
        pluginId: null,
        skills: [],
        onSkillsChange: () => undefined,
        mcpServers: [],
        onMcpServersChange: () => undefined,
        open: true,
        onOpenChange,
      }),
    ),
  )
  expect([...document.querySelectorAll('[role="radio"]')].map((tab) => tab.textContent)).toEqual([
    'Skills',
    'MCP servers',
  ])
  const browse = [...document.querySelectorAll('button')].find(
    (button) => button.textContent === 'Browse skills to install',
  )
  await act(async () => browse!.click())
  expect(onOpenChange).toHaveBeenLastCalledWith(false)
  expect(useWorkspaceStore.getState().activeGlobalSurface).toBe(EXTENSIONS_CATALOGUE_SURFACE_ID)
  expect(consumePendingExtensionsSurfaceTarget()).toMatchObject({ view: 'skills' })
  await act(async () => root.unmount())
})
