/**
 * The tray (the menu bar on macOS): which agents are working, and that the app
 * keeps running after its last window closes.
 *
 * This module is the pure half — the status shape main assembles and the exact
 * lines the tray renders from it. Kept here (no Electron, no fs) because the
 * honesty rules for those lines are the feature: a tray that says "running"
 * while the gateway is down is the failure this presence exists to prevent.
 * Every counter below comes from a live main-process reader; there is no
 * placeholder branch.
 *
 * The Electron wiring lives in `src/main/background-presence.ts`; the persisted
 * setting in `src/main/background-mode-store.ts`.
 */

import { copy } from './copy'

/** A chat, or a long-lived agent, with a turn running, by the address that opens it. */
export type WorkingChat = {
  name: string
  environmentId: string
  chatId: string
}

/** What the app can honestly report about itself with no window open. */
export type BackgroundStatus = {
  /** What is working now, on every machine that is followed; each once. */
  working: readonly WorkingChat[]
  /** Live agent PTYs (process alive, not suspended). */
  agentSessions: number
  /** The Studio MCP gateway every agent's tool calls travel through. */
  gateway: { running: boolean }
}

export type BackgroundTrayItemId = 'chat' | 'header' | 'sessions' | 'gateway' | 'separator' | 'open' | 'quit'

export type BackgroundTrayItem = {
  id: BackgroundTrayItemId
  /** Absent for a separator. */
  label?: string
  /**
   * `info` items are status readouts and are rendered disabled — the tray is a
   * report plus two actions, never a control surface for the run itself.
   */
  kind: 'info' | 'action' | 'separator'
  /** The chat that a `chat` item opens. */
  chat?: WorkingChat
}

export type BackgroundTrayActions = {
  open(): void
  openChat(chat: WorkingChat): void
  quit(): void
}

/**
 * Dispatch for the actionable items. Kept here, beside the item list that
 * names them, so the id→action mapping is testable without Electron — the
 * menu adapter only knows how to render and click.
 */
export function runBackgroundTrayAction(
  item: Pick<BackgroundTrayItem, 'id' | 'chat'>,
  actions: BackgroundTrayActions,
): void {
  if (item.id === 'chat' && item.chat) actions.openChat(item.chat)
  if (item.id === 'open') actions.open()
  if (item.id === 'quit') actions.quit()
}

export function emptyBackgroundStatus(): BackgroundStatus {
  return { working: [], agentSessions: 0, gateway: { running: false } }
}

export function describeBackgroundSessions(status: BackgroundStatus): string {
  if (status.agentSessions === 0) return copy.shared.backgroundMode.noAgentSessionsRunning
  return copy.shared.backgroundMode.agentSessionsRunning(status.agentSessions)
}

export function describeBackgroundGateway(status: BackgroundStatus): string {
  return status.gateway.running
    ? copy.shared.backgroundMode.gatewayListening
    : copy.shared.backgroundMode.gatewayNotListening
}

/** The number beside the icon in the macOS menu bar; nothing at zero. */
export function describeWorkingCount(status: BackgroundStatus): string {
  return status.working.length === 0 ? '' : String(status.working.length)
}

/**
 * The tray tooltip. One line, because Windows truncates multi-line tooltips.
 * What is working goes first: on Windows and Linux no text can stand beside
 * the icon, so this is where the count is.
 */
export function describeBackgroundTooltip(status: BackgroundStatus): string {
  const working = status.working.length
  return copy.shared.backgroundMode.tooltip([
    ...(working === 0 ? [] : [copy.shared.backgroundMode.agentsWorking(working)]),
    describeBackgroundSessions(status),
    describeBackgroundGateway(status),
  ])
}

/** A chat can be named with a whole sentence, and a menu is as wide as its longest line. */
const NAME_MAX_CHARS = 60
const shortName = (name: string): string =>
  name.length > NAME_MAX_CHARS ? `${name.slice(0, NAME_MAX_CHARS - 1).trimEnd()}…` : name

/**
 * The tray menu, top to bottom. What is working comes first, each opening its
 * chat, then the status lines (disabled), then the two actions the backlog
 * names: open a window, and quit for real.
 */
export function buildBackgroundTrayItems(status: BackgroundStatus): BackgroundTrayItem[] {
  const items: BackgroundTrayItem[] = status.working.map((chat) => ({
    id: 'chat',
    label: shortName(chat.name),
    kind: 'action',
    chat,
  }))
  if (items.length > 0) items.push({ id: 'separator', kind: 'separator' })
  items.push({ id: 'header', label: copy.shared.backgroundMode.buildDogIsRunning, kind: 'info' })
  items.push({ id: 'sessions', label: describeBackgroundSessions(status), kind: 'info' })
  items.push({ id: 'gateway', label: describeBackgroundGateway(status), kind: 'info' })
  items.push({ id: 'separator', kind: 'separator' })
  items.push({ id: 'open', label: copy.shared.backgroundMode.openBuildDog, kind: 'action' })
  items.push({ id: 'quit', label: copy.shared.backgroundMode.quitBuildDog, kind: 'action' })
  return items
}
