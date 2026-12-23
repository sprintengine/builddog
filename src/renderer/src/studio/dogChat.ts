import { useWorkspaceStore } from '../store/workspaceStore'
import { getCurrentWorkspaceWindowIdForSlice } from '../store/slices/workspacesSlice'
import { agentSettingsApi } from './agentSettings'
import { windowStudioClient } from './windowStudioClient'

// Dog's chat, as the window opens it: asked of the window's own BuildDog
// (`dog.chat`, which makes it the first time), then opened in this window by
// its address, as any chat of that BuildDog is. The BuildDog keeps the chat, so
// the same chat opens after a restart, from the desktop's window, a paired
// desktop's or a web tab.

function commandId(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Whether the window's own BuildDog answers, and so serves Dog; it shows no button when it does not. */
export async function windowServesDog(): Promise<boolean> {
  try {
    await windowStudioClient()
    return true
  } catch {
    return false
  }
}

/**
 * Whether this window may open Dog's chat: its BuildDog answers, and the
 * window's grant there is the owner's, since `dog.chat` is refused to any other.
 */
export async function windowOpensDog(): Promise<boolean> {
  try {
    const client = await windowStudioClient()
    return client.grant.owner !== false
  } catch {
    return false
  }
}

/**
 * Tell the window's own BuildDog whether Dog is turned on (`DogSettings.enabled`).
 * A window that may not write settings is refused, which is not worth a notice.
 */
export function tellStudioDogIs(on: boolean): void {
  agentSettingsApi.launchSettingsUpdate({ dog: { enabled: on } }).catch(() => undefined)
}

/** Dog's chat on the window's own BuildDog, made the first time, and brought back when the person put it away. */
export async function askDogChat(): Promise<{ workspaceId: string; agentId: string }> {
  const client = await windowStudioClient()
  const chat = await client.request('dog.chat', { commandId: commandId() })
  const store = useWorkspaceStore.getState()
  // A chat the person put away comes back, as Un-settle brings it back.
  const record = store.workspaces.find((workspace) => workspace.id === chat.workspaceId)
  if (record?.settledAt) await store.setWorkspaceSettled(chat.workspaceId, false)
  return { workspaceId: chat.workspaceId, agentId: chat.agentId }
}

/**
 * Open Dog's chat in this window, making it the first time. Resolves to the
 * layer that it opened in, or null when it did not open here.
 */
export async function openDogChat(): Promise<string | null> {
  const chat = await askDogChat()
  const store = useWorkspaceStore.getState()
  const record = store.workspaces.find((workspace) => workspace.id === chat.workspaceId)
  const agentName = record?.agents?.[chat.agentId]?.name
  return store.openChatInWindow(
    getCurrentWorkspaceWindowIdForSlice(),
    { chatId: chat.workspaceId, route: null, environmentId: null },
    agentName ? { revealAgent: { agentId: chat.agentId, name: agentName } } : {},
  )
}

/**
 * The agent CLIs installed on the window's own BuildDog, by id, which it picks
 * Dog's model from when nobody chose one (`dogDefaultModel`). A CLI that it
 * has not checked is absent.
 */
export async function windowInstalledClis(): Promise<Record<string, boolean>> {
  try {
    const client = await windowStudioClient()
    const readiness = await client.request('environment.readiness', {})
    return Object.fromEntries(
      readiness.clis.flatMap((cli) => (cli.installed === null ? [] : [[cli.id, cli.installed] as const])),
    )
  } catch {
    return {}
  }
}
