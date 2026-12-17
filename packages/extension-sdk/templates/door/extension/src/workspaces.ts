import type { ExtensionDoorNav, ExtensionMount, ModuleWorkspaceView } from '@builddog/extension-sdk'

// A door: a full-window surface with its own row on the Extensions page,
// declared in extension.json (`contributes.doors`). Studio draws the
// row and the window around it, and the door in a sandboxed frame of its own:
// everything inside the element `mount` is handed is this extension's, and it
// reaches Studio only through `studio`. Another of the extension's surfaces
// opens it with `studio.host.call('doors.open', { id: 'workspaces' })`.
//
// The door says `"sidebar": true`, so its list stands in the sidebar at the
// window's left while it is open, where the chats are listed: `studio.nav.set`
// hands Studio the rows, and `studio.on('nav.select')` hears one pressed.
// Studio keeps the list, so it shows at once the next time the door opens.

const STYLES = `
.workspaces { padding: 16px; }
.workspaces__facts { display: grid; grid-template-columns: max-content 1fr; gap: 6px 16px; margin: 0; }
.workspaces__facts dd { margin: 0; }
`

/** What the door says about a workspace, as label and value. */
export function workspaceFacts(workspace: ModuleWorkspaceView): Array<[string, string]> {
  return [
    ['Folder', workspace.folderPath ?? 'None (a workspace without a folder)'],
    ['Type', workspace.mode],
  ]
}

/** The door's list in the sidebar: one row for each open workspace, those without a folder in a section of their own. */
export function workspaceNav(workspaces: readonly ModuleWorkspaceView[], selected: string | null): ExtensionDoorNav {
  return {
    items: workspaces.map((workspace) => ({
      id: workspace.id,
      label: workspace.name,
      ...(workspace.folderPath ? {} : { section: 'Without a folder' }),
    })),
    selected,
  }
}

export const mount: ExtensionMount = async (root, studio) => {
  const document = root.ownerDocument
  const style = document.createElement('style')
  style.textContent = STYLES
  document.head.append(style)

  // `workspace.list` answers the open workspaces now (permission
  // `workspace:read`); the door draws as soon as they arrive.
  const workspaces = await studio.host.call('workspace.list', {}).catch(() => [])

  const view = document.createElement('section')
  view.className = 'workspaces'
  root.append(view)

  const muted = (text: string) => {
    const note = document.createElement('p')
    note.className = 'se-muted'
    note.textContent = text
    return note
  }

  const show = (id: string) => {
    const workspace = workspaces.find((candidate) => candidate.id === id)
    if (!workspace) return
    const heading = document.createElement('h2')
    heading.className = 'se-heading'
    heading.textContent = workspace.name
    const facts = document.createElement('dl')
    facts.className = 'workspaces__facts'
    for (const [label, value] of workspaceFacts(workspace)) {
      const term = document.createElement('dt')
      term.className = 'se-muted'
      term.textContent = label
      const description = document.createElement('dd')
      description.textContent = value
      facts.append(term, description)
    }
    view.replaceChildren(heading, facts)
  }

  // Pressing a row selects it in the sidebar; the door shows what it is.
  const pressed = studio.on('nav.select', ({ id }) => show(id))
  await studio.nav?.set(workspaceNav(workspaces, null))
  view.append(muted(workspaces.length === 0 ? 'No workspace is open.' : 'Pick a workspace to see where it lives.'))

  studio.ready()
  return () => {
    pressed.dispose()
    view.remove()
    style.remove()
  }
}
