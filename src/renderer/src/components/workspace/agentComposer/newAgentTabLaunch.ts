import { TabNode } from 'flexlayout-react'
import { getModel, NEW_AGENT_TAB_COMPONENT } from '../../../utils/modelRegistry'
import { keepNewChatDraft, type NewChatDraft } from './newChatDraft'

// What a New agent tab sent to another machine, held outside its panel from
// the send on. The panel unmounts whenever the person turns to another chat,
// and that machine may refuse only then: the tab opens again on what was sent.
// Held until the tab becomes something else or closes, in memory only.

type TabLaunch = {
  workspaceId: string
  draft: NewChatDraft
  /** That machine has not answered yet, so the tab must not send again. */
  starting: boolean
}

const launches = new Map<string, TabLaunch>()
const listeners = new Set<() => void>()

function set(tabId: string, launch: TabLaunch | null): void {
  if (launch) launches.set(tabId, launch)
  else launches.delete(tabId)
  for (const listener of listeners) listener()
}

export function holdTabLaunch(workspaceId: string, tabId: string, draft: NewChatDraft): void {
  set(tabId, { workspaceId, draft, starting: true })
}

export function heldTabDraft(tabId: string): NewChatDraft | null {
  return launches.get(tabId)?.draft ?? null
}

export function tabLaunchStarting(tabId: string): boolean {
  return launches.get(tabId)?.starting ?? false
}

/** Keep what is held in step with the panel, so that it never opens on older words. */
export function updateTabDraft(tabId: string, draft: NewChatDraft): void {
  const held = launches.get(tabId)
  if (held) held.draft = draft
}

export function subscribeTabLaunches(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The agent started: nothing is left to hand back. */
export function tabLaunchStarted(tabId: string): void {
  set(tabId, null)
}

/**
 * The machine refused. An open tab keeps what it sent; the message of one that
 * was closed meanwhile goes to Drafts. The skills stay behind there, because
 * they were that machine's.
 */
export function tabLaunchRefused(tabId: string): 'tab' | 'drafts' {
  const held = launches.get(tabId)
  if (!held || isNewAgentTab(held.workspaceId, tabId)) {
    if (held) set(tabId, { ...held, starting: false })
    return 'tab'
  }
  set(tabId, null)
  keepNewChatDraft({ ...held.draft, skills: [], mcpServers: [] })
  return 'drafts'
}

/** Let go of what is held for this layout's tabs that closed or became something else. */
export function dropClosedTabLaunches(workspaceId: string): void {
  for (const [tabId, held] of launches)
    if (held.workspaceId === workspaceId && !held.starting && !isNewAgentTab(workspaceId, tabId)) set(tabId, null)
}

function isNewAgentTab(workspaceId: string, tabId: string): boolean {
  const node = getModel(workspaceId)?.getNodeById(tabId)
  return node instanceof TabNode && node.getComponent() === NEW_AGENT_TAB_COMPONENT
}
