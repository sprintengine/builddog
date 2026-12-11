import {
  STUDIO_DOG_CAPABILITY,
  STUDIO_ENVIRONMENT_READINESS_CAPABILITY,
} from '../../../../packages/studio-protocol/src/public'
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

/** Whether the window's own BuildDog serves Dog. One from before him does not, and shows no button. */
export async function windowServesDog(): Promise<boolean> {
  try {
    return (await windowStudioClient()).supports(STUDIO_DOG_CAPABILITY)
  } catch {
    return false
  }
}

/**
 * Whether this window may open Dog's chat: its BuildDog serves him, and the
 * window's grant there is the owner's, since `dog.chat` is refused to any other.
 */
export async function windowOpensDog(): Promise<boolean> {
  try {
    const client = await windowStudioClient()
    return client.supports(STUDIO_DOG_CAPABILITY) && client.grant.owner !== false
  } catch {
    return false
  }
}

/**
 * Tell the window's own BuildDog whether Dog is turned on (`DogSettings.enabled`).
 * A BuildDog from before the setting drops it, and a window that may not
 * write settings is refused; neither is worth a notice.
 */
export function tellStudioDogIs(on: boolean): void {
  agentSettingsApi.launchSettingsUpdate({ dog: { enabled: on } }).catch(() => undefined)
}

/** Open Dog's chat in this window, making it the first time. True once it is open here. */
export async function openDogChat(): Promise<boolean> {
  const client = await windowStudioClient()
  const chat = await client.request('dog.chat', { commandId: commandId() })
  const store = useWorkspaceStore.getState()
  // A chat the person put away comes back, as Un-settle brings it back.
  const record = store.workspaces.find((workspace) => workspace.id === chat.workspaceId)
  if (record?.settledAt) await store.setWorkspaceSettled(chat.workspaceId, false)
  const agentName = record?.agents?.[chat.agentId]?.name
  const opened = await store.openChatInWindow(
    getCurrentWorkspaceWindowIdForSlice(),
    { chatId: chat.workspaceId, route: null, environmentId: null },
    agentName ? { revealAgent: { agentId: chat.agentId, name: agentName } } : {},
  )
  return opened !== null
}

/**
 * Whether Claude holds a sign-in on the window's own BuildDog, as that BuildDog
 * reads it when it picks Dog's model: a sign-in it cannot read (a keychain)
 * counts as one, and so does a BuildDog that cannot say.
 */
export async function windowClaudeSignedIn(): Promise<boolean> {
  try {
    const client = await windowStudioClient()
    if (!client.supports(STUDIO_ENVIRONMENT_READINESS_CAPABILITY)) return true
    const readiness = await client.request('environment.readiness', {})
    return readiness.clis.find((cli) => cli.id === 'claude-code')?.signedIn !== false
  } catch {
    return true
  }
}
