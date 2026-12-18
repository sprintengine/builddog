// The worker: it owns the workspaces door, a page of its own that fills the
// window. The door is data: a layout made of BuildDog's components, and one
// shared model that every window and phone which opens the door sees. Every
// BuildDog client draws it with its own controls, and none of this code runs
// in a client.
//
// The door says `"sidebar": true` in extension.json, so while it is open its
// list stands in the sidebar at the window's left, where the chats are
// listed. The worker keeps that list in the model at `/nav`. A press on a row
// selects it in that viewer at once, at `/view/nav/selected`, so the layout
// follows by binding that path and the worker hears nothing. A door that must
// do work when a row is pressed handles the action `nav.select` in
// `viewActions` (the `panels` topic of the guide).
//
// The worker loads as written, with its types stripped, so the layout is
// made with the builders.

import { bind, call, definePanel, each, EmptyState, Heading, Stack, Text } from '@builddog/extension-sdk/surfaces'
import { WorkspaceContextToken, type MainHost, type ModuleWorkspaceView } from '@builddog/extension-sdk'

export type Workspace = { id: string; name: string; where: string }
export type WorkspacesModel = {
  nav: { items: Array<{ id: string; label: string; section?: string }> }
  workspaces: Workspace[]
  ids: string[]
  count: number
}

/** The door's model for the open workspaces: a row in the sidebar for each, and what the door shows of it. */
export function workspacesModel(workspaces: readonly ModuleWorkspaceView[]): WorkspacesModel {
  return {
    nav: {
      // The workspaces without a folder are listed in a section of their own.
      items: workspaces.map((workspace) => ({
        id: workspace.id,
        label: workspace.name,
        ...(workspace.folderPath ? {} : { section: 'Without a folder' }),
      })),
    },
    workspaces: workspaces.map((workspace) => ({
      id: workspace.id,
      name: workspace.name,
      where: workspace.folderPath ?? 'This workspace has no folder.',
    })),
    ids: workspaces.map((workspace) => workspace.id),
    count: workspaces.length,
  }
}

// The row that this viewer picked, as a text. It is read through formatString, which gives an empty text
// until the viewer picks a row: a call that is handed a path holding nothing answers nothing, which would
// hide the hint below rather than show it.
const picked = call('formatString', { value: '${/view/nav/selected}' })
const none = call('equals', { a: bind('/count'), b: 0 })

const layout = Stack({
  gap: 'md',
  children: [
    EmptyState({ title: 'No workspace is open', icon: 'folder', visible: none }),
    Text({
      muted: true,
      text: 'Pick a workspace to see where it lives.',
      // Shown until the viewer picks a row, and again when the workspace that it picked is removed.
      visible: call('and', {
        values: [
          call('not', { value: none }),
          call('not', { value: call('includes', { list: bind('/ids'), value: picked }) }),
        ],
      }),
    }),
    // Each workspace's page, of which only the picked one shows. It reads the shared model, so a rename shows at once.
    Stack({
      children: each(
        '/workspaces',
        'id',
        Stack({
          gap: 'xs',
          visible: call('equals', { a: bind('id'), b: picked }),
          children: [Heading({ text: bind('name') }), Text({ text: bind('where') })],
        }),
      ),
    }),
  ],
})

export function activate(studio: MainHost): void {
  // A BuildDog that cannot serve a surface door yet would throw at registerPanels, so the worker asks first.
  if (!studio.supports('surface-panels')) return
  // The open workspaces of this machine (permission `workspace:read`).
  const workspaces = studio.requireService(WorkspaceContextToken)

  const door = definePanel<WorkspacesModel>({
    id: 'workspaces',
    layout,
    // A door is in no workspace, so its one model is read with the workspace null, when the first viewer opens it.
    load: async () => workspacesModel(await workspaces.list()),
  })

  // Keep the list right while the door is open: extension.json lists these events, so the worker hears them.
  async function refresh(): Promise<void> {
    // Nobody has the door open, so drop its model, and the next viewer lists the workspaces afresh.
    if (door.forget(null)) return
    const model = door.model(null)
    await model.ready()
    model.replace(workspacesModel(await workspaces.list()))
  }
  studio.events.on('workspace.created', refresh)
  studio.events.on('workspace.removed', refresh)
  studio.events.on('workspace.changed', refresh)

  studio.registerPanels([door])
}
