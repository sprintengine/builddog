import type { IJsonModel } from 'flexlayout-react'

/**
 * For tests: a chat's layout as it was saved while the agent's summary was a
 * tab. Files are on the left, an open file is behind the chat, the summary has
 * a strip of its own on the right with that strip in front, and a terminal is
 * along the bottom. `beside` puts more tools in the summary's strip.
 */
export function savedLayoutWithAgentTab(beside: { id: string; name: string }[] = []): IJsonModel {
  const tool = (id: string, name: string) => ({
    type: 'tab' as const,
    id: `pane-${id}`,
    name,
    component: 'pane-tab',
    config: { paneTabId: id },
  })
  return {
    global: { tabEnableClose: true, tabSetEnableMaximize: true },
    borders: [],
    layout: {
      type: 'row',
      id: 'root',
      weight: 100,
      children: [
        {
          type: 'row',
          id: 'column',
          weight: 100,
          children: [
            {
              type: 'row',
              id: 'top',
              weight: 70,
              children: [
                {
                  type: 'tabset',
                  id: 'left',
                  weight: 20,
                  config: { dock: 'left' },
                  children: [tool('files', 'Files')],
                },
                {
                  type: 'tabset',
                  id: 'chats',
                  weight: 50,
                  children: [
                    { type: 'tab', id: 'chat', name: 'Release notes', component: 'agent', config: { agentId: 'chat' } },
                    {
                      type: 'tab',
                      id: 'file',
                      name: 'a.ts',
                      component: 'file-editor',
                      config: { filePath: '/Users/dev/app/a.ts' },
                    },
                  ],
                },
                {
                  type: 'tabset',
                  id: 'right',
                  weight: 30,
                  config: { dock: 'right' },
                  selected: beside.length,
                  active: true,
                  children: [
                    ...beside.map(({ id, name }) => tool(id, name)),
                    { type: 'tab', id: 'agent-card', name: 'Agent', component: 'agent-card' },
                  ],
                },
              ],
            },
            {
              type: 'tabset',
              id: 'bottom',
              weight: 30,
              config: { dock: 'bottom' },
              children: [tool('shell', 'Terminal')],
            },
          ],
        },
      ],
    },
  }
}
