// Tab focus for module renderers (RendererHost.focusTab). Ports are injected
// so the contract is unit-testable; modules/index wires the real store and
// layout helpers at boot.
//
// A surface's `tabs.focus` reaches only the chats that this window holds: the
// views in its own window record, whichever machine each chat is on. A chat
// that another window holds, or that no window holds, answers false and
// changes nothing, because moving that chat's window would show the person
// nothing here.

import { agentsAbove } from '../../../shared/conversation/subagentPath'
import type { ChatView } from '../../../shared/chat-views'
import type { Workspace, WorkspaceWindowState } from '../../../shared/workspace'
import { chatViewByKey, workspaceOfChatView } from '../store/windowChatViews'

export type ModuleFocusTabInput = {
  /** The chat as this window names it: the layer it shows the chat as, or the chat's address. */
  workspaceId: string
  kind: 'chat' | 'file'
  /**
   * A chat's agent id (any chat in the workspace: one the conversation service
   * started, or one of the person's own), or a workspace-relative file path.
   */
  id: string
  /** For a file: the 1-based line that its editor scrolls to and puts the caret on. */
  line?: number
  /** For a file, beside `line`: the 1-based column on that line. */
  column?: number
}

/** Where in a file its editor lands: 1-based, as the editor counts. */
export type FileTabPosition = { line: number; column?: number }

/** A chat that this window holds, as `tabs.focus` reaches it. */
export type HeldChat = {
  /** The layer that this window shows the chat as: its record's id, or its view's key when no record here stands for it. */
  layerId: string
  /** The key of the chat's view, which is its address. */
  viewKey: string
  /** The working root that file paths resolve against; null with no folder, and for a chat on a paired machine. */
  workingRoot: string | null
  /**
   * The chat agents that this window can show in it, which are never terminal
   * agents. `under` is on a sub-agent: the agents above it, the chat's own first.
   */
  agents: Array<{ id: string; name: string; under?: string[] }>
  /** Where the chat is, for one on a paired machine, whose sub-agents only that machine knows. */
  paired?: { route: string; chatId: string }
}

export type WorkspaceTabPorts = {
  /** The chat that this window holds under `workspaceId`; null when it holds none. */
  heldChat: (workspaceId: string) => HeldChat | null
  /**
   * Bring the chat to the front of this window and focus (or add) the agent's
   * tab. Called only for an agent that the chat holds; false when it could not.
   */
  revealAgentTab: (chat: HeldChat, agentId: string, name: string) => boolean
  /**
   * Focus the file's tab in the chat's layout, and only then bring the chat to
   * the front, with its editor at `at` when one is given. False, with nothing
   * switched, when no tab shows the file.
   */
  focusFileTab: (chat: HeldChat, absolutePath: string, at?: FileTabPosition) => boolean
}

export type ModuleTabFocuser = (input: ModuleFocusTabInput) => boolean

export function createModuleTabFocuser(ports: WorkspaceTabPorts): ModuleTabFocuser {
  return (input) => {
    const chat = ports.heldChat(input.workspaceId)
    if (!chat) return false
    if (input.kind === 'chat') {
      // Only a chat that is there: a terminal agent's id is not a module's to
      // reveal, and an unknown id returns false before anything moves, rather
      // than bringing the chat forward or minting a phantom tab.
      const agent = chat.agents.find((candidate) => candidate.id === input.id)
      if (!agent) return false
      return ports.revealAgentTab(chat, agent.id, agent.name)
    }
    const absolute = chat.workingRoot ? workspaceFilePath(chat.workingRoot, input.id) : null
    if (!absolute) return false
    const at =
      input.line === undefined
        ? undefined
        : { line: input.line, ...(input.column === undefined ? {} : { column: input.column }) }
    return ports.focusFileTab(chat, absolute, at)
  }
}

/**
 * What the window opens for a surface that names a chat or a file of any
 * workspace on this machine, such as a door, which is in no workspace.
 */
export type WindowOpener = {
  chat(target: { workspaceId: string; agentId: string }): Promise<boolean>
  file(target: { workspaceId: string; path: string; line?: number; column?: number }): Promise<boolean>
}

export type WindowOpenerPorts = {
  /** Brings the chat into this window and in front, past any door, as the sidebar opens one; false when there is none. */
  bringChat: (workspaceId: string) => Promise<boolean>
  /** The working root of a chat of this machine, or null when it has none or there is no such chat. */
  workingRoot: (workspaceId: string) => string | null
  /** The window's tab focuser, which selects the agent's tab once the chat is in this window. */
  focusTab: ModuleTabFocuser
  /** Opens a file where the window's file opens go (`openFileSurface`). */
  openFile: (file: { workspaceId: string; path: string; name: string; line?: number; column?: number }) => void
}

/**
 * The window's opener: the chat comes into this window first, then its
 * agent's tab, or its file at a line. A file outside the chat's folder, or of
 * a chat with none, opens nothing, and nothing moves.
 */
export function createWindowOpener(ports: WindowOpenerPorts): WindowOpener {
  return {
    async chat({ workspaceId, agentId }) {
      if (!(await ports.bringChat(workspaceId))) return false
      return ports.focusTab({ workspaceId, kind: 'chat', id: agentId })
    },
    async file({ workspaceId, path, line, column }) {
      const root = ports.workingRoot(workspaceId)
      const absolute = root ? workspaceFilePath(root, path) : null
      if (!absolute) return false
      if (!(await ports.bringChat(workspaceId))) return false
      ports.openFile({
        workspaceId,
        path: absolute,
        name: path.split(/[\\/]/).pop() || path,
        ...(line === undefined ? {} : { line }),
        ...(line === undefined || column === undefined ? {} : { column }),
      })
      return true
    },
  }
}

/**
 * The full path of `relative` inside the working root `root`, or null for a
 * path that is not inside it: one that starts at a root or a drive, or that
 * climbs out with `..`.
 */
export function workspaceFilePath(root: string, relative: string): string | null {
  if (relative.startsWith('/') || /^[A-Za-z]:[\\/]/.test(relative) || relative.split(/[\\/]+/).includes('..'))
    return null
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  return `${root.replace(/[\\/]+$/, '')}${separator}${relative}`
}

/** The part of a window's store that `heldChatOfWindow` reads. */
export type HeldChatState = {
  workspaces: readonly Workspace[]
  chatViews: readonly ChatView[]
  workspaceWindows: readonly WorkspaceWindowState[]
  ownEnvironmentId?: string | null
}

/** Where `heldChatOfWindow` reads what a view's chat holds. */
export type HeldChatSources = {
  /**
   * The agents that a chat's machine lists in it now, read over this window's
   * link to that machine. This is what a window opens a paired chat on.
   */
  listedAgents: (route: string, chatId: string) => ReadonlyArray<{ agentId: string; name: string }>
  /** A record's effective working root. */
  workingRoot: (record: Workspace) => string | null
}

/**
 * The chat that window `windowId` holds under `workspaceId`, which names it by
 * the layer the window shows it as or by its address. Only the views in that
 * window's own record count, so a chat that another window holds is not found.
 * A chat on this machine has its record's chat agents, sub-agents included. A
 * chat on a paired machine has no record here, so it has the agents that its
 * machine lists, which leaves its sub-agents out.
 */
export function heldChatOfWindow(
  state: HeldChatState,
  windowId: string,
  workspaceId: string,
  sources: HeldChatSources,
): HeldChat | null {
  const windowState = state.workspaceWindows.find((candidate) => candidate.id === windowId)
  if (!windowState || !workspaceId) return null
  for (const key of windowState.chats) {
    const view = chatViewByKey(state, key)
    if (!view) continue
    const record = workspaceOfChatView(state, view)
    const layerId = record?.id ?? view.key
    if (layerId !== workspaceId && view.key !== workspaceId) continue
    if (record) {
      return {
        layerId,
        viewKey: view.key,
        workingRoot: sources.workingRoot(record),
        agents: Object.entries(record.agents).flatMap(([id, agent]) => {
          const under = agent.runtimeKind === 'conversation' ? agentsAbove(record.agents, id) : null
          return under ? [{ id, name: agent.name, ...(under.length > 0 ? { under } : {}) }] : []
        }),
      }
    }
    return {
      layerId,
      viewKey: view.key,
      workingRoot: null,
      agents:
        view.route === null
          ? []
          : sources.listedAgents(view.route, view.chatId).map((agent) => ({ id: agent.agentId, name: agent.name })),
      ...(view.route === null ? {} : { paired: { route: view.route, chatId: view.chatId } }),
    }
  }
  return null
}

/** What `createWindowTabFocuser` reads and moves in one window. */
export type WindowTabFocusDeps = {
  /** The window that the surfaces asking are drawn in. */
  windowId: string
  state: () => HeldChatState
  sources: HeldChatSources
  /** Bring a chat that this window holds to its front, which closes an open door or modal surface. */
  bringForward: (layerId: string) => void
  /** Bring an agent's tab forward in a layer now, or when the layer mounts, adding it when the layout has none. */
  revealAgentTab: (layerId: string, agentId: string, name: string, viewKey: string) => void
  /** Open a sub-agent in the tab of the chat it works for; `under` is the agents above it, the chat's own first. */
  openSubagent: (layerId: string, under: readonly string[], agentId: string) => void
  /** Select the tab that shows a file in a layer whose layout is mounted; false when there is none. */
  selectFileTab: (layerId: string, absolutePath: string) => boolean
  /**
   * Put a file's editor at a line once it shows the file, as the editor's
   * reveal does: at once when it is mounted, or when the selected tab mounts.
   */
  landFileAt: (layerId: string, absolutePath: string, at: FileTabPosition) => void
}

/**
 * Tab focus for one window. A chat on any machine takes one path, as the
 * sidebar opens a chat by its address: the chat comes to the front of this
 * window, and then its agent's tab comes forward. A sub-agent has no tab, so
 * it opens in the tab of the agent at its top. A file's tab is selected
 * first, and the chat comes forward only when the tab was there.
 */
export function createWindowTabFocuser(deps: WindowTabFocusDeps): ModuleTabFocuser {
  return createModuleTabFocuser({
    heldChat: (workspaceId) => heldChatOfWindow(deps.state(), deps.windowId, workspaceId, deps.sources),
    revealAgentTab: (chat, agentId, name) => {
      const agentAt = (id: string) => chat.agents.find((agent) => agent.id === id)
      const under = agentAt(agentId)?.under
      const top = under ? agentAt(under[0]!) : { id: agentId, name }
      if (!top) return false
      deps.bringForward(chat.layerId)
      deps.revealAgentTab(chat.layerId, top.id, top.name, chat.viewKey)
      if (under) deps.openSubagent(chat.layerId, under, agentId)
      return true
    },
    focusFileTab: (chat, absolutePath, at) => {
      if (!deps.selectFileTab(chat.layerId, absolutePath)) return false
      // After the tab is known to be there, so a refused focus queues nothing.
      if (at) deps.landFileAt(chat.layerId, absolutePath, at)
      deps.bringForward(chat.layerId)
      return true
    },
  })
}
