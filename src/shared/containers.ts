// Containers (docs/design/container-chats.md). A container is a machine:
// Studio runs its own server in it, reached over `docker exec` the way an SSH
// machine is reached over ssh, and keeps it in the same list of saved machines
// (`SavedSshEnvironment.container`). It runs on a host: this computer, or an
// SSH machine the person saved.
//
// Pure and shared: no fs, no electron.

import type { SavedSshEnvironment } from './ssh-environments'
import { parseStudioChatLayout, type StudioChatLayoutRow } from '../../packages/studio-protocol/src/chat-layout'
import { copy } from './copy'

/** The machine a container runs on: this computer, or one of its saved SSH machines by id. */
export type ContainerHost = { kind: 'local' } | { kind: 'ssh'; machine: string }

/** Docker on a host, in words (never a dot). */
export type DockerStatus = {
  /**
   * `ready`: Docker answers. `stopped`: Colima is installed and stopped, or
   * Docker Desktop is installed on Windows and nothing answers, and Studio
   * can start it. `not-running`: Docker's command is there and its
   * engine does not answer. `missing`: no Docker. `unreachable`: the SSH
   * machine could not be asked. `unusable`: Docker answers, but BuildDog
   * cannot make containers with it, as `words` says (on Windows, Docker set
   * to Windows containers), or the managed policy turns containers off.
   */
  state: 'ready' | 'stopped' | 'not-running' | 'missing' | 'unreachable' | 'unusable'
  /** The sentence shown: "Docker 29.2 is running on this Mac (Colima)." */
  words: string
  /** Whether Studio's image is there already (the first container downloads it, or builds it when it cannot). */
  imageReady: boolean
  /** What starting it would run, when Studio can: Colima's own `colima start`, or Docker Desktop on Windows. */
  canStart: 'colima' | 'docker-desktop' | null
  /** Docker's own version (`ready` only). */
  version?: string
  /** The host's system, as `uname -s` names it (`Darwin`, `Linux`), or `Windows_NT` for this PC on Windows; absent when it did not say. */
  os?: string
  /** Homebrew is there, so a Mac with no Docker can be offered Colima from it. */
  homebrew?: true
  /** The Docker context that answered (`ready` only); a container made now is kept on it. */
  context?: string | null
  /**
   * On Windows, the WSL distribution whose Docker answered (`ready` only); a
   * container made now is kept on it.
   */
  wslDistro?: string
  /**
   * On Windows, the Docker that answered is Docker on Windows itself, driven
   * with `docker.exe` (`ready` only); a container made now is kept on it.
   */
  dockerOnWindows?: true
  /** The image a container made now gets: from the agents set up in Studio. */
  image?: ContainerImagePlan
  /** Why that image cannot be worked out now (which agents are set up could not be told), in words. */
  imageProblem?: string
  /**
   * This build has no server to put in a container (a checkout that skipped
   * the server build), so none can be made; the log says how to fix it.
   */
  noServer?: true
}

/**
 * A place's one line, as Settings › Machines › Containers shows it: whether
 * it can make containers, in words. The agents' `container.places` says the
 * same line.
 */
export function placeLine(status: DockerStatus): string {
  const words = copy.settings.containerPlaces
  switch (status.state) {
    case 'ready':
      return words.ready(
        status.version ?? '',
        status.context === 'colima' || status.context?.startsWith('colima-') === true,
      )
    case 'stopped':
      return status.canStart === 'docker-desktop' ? words.dockerDesktopStopped : words.colimaStopped
    case 'not-running':
      return words.notRunning
    case 'missing':
      return words.missing
    case 'unusable':
      // Said by main, since only it knows why: the words fit a place's row as they are.
      return status.words
    default:
      return words.unreachable
  }
}

/**
 * A place where a chat's fresh container can be made, as the agents'
 * `container.places` lists it: ready when Docker answers there and this build
 * has a server to put in a container, with the words that Settings shows.
 */
export type ContainerPlaceView = {
  place: ContainerHost
  /** "this Mac", or the SSH machine's label. */
  name: string
  ready: boolean
  words: string
  /** Whether the image is there already; the first container there downloads or builds it, which can take minutes. */
  imageReady: boolean
}

/** What a host's repository cache holds: its size on disk, and how many repositories. */
export type RepoCache = { bytes: number; mirrors: number }

/** One agent in a container's image: its name and its version in words. */
export type ContainerImageAgent = { cli: string; name: string; version: string }

/**
 * The image a container gets: its tag, the agents that a container made from
 * it can be given from the place's agent cache, and none that it refuses (an
 * agent with no Linux install is refused when a chat starts on it).
 */
export type ContainerImagePlan = {
  tag: string
  agents: ContainerImageAgent[]
  refused: Array<{ cli: string; why: string }>
}

/** A container to make: where it runs, its name, and a repository to clone into it, if any. */
export type ContainerCreateRequest = {
  host: ContainerHost
  label: string
  /** A repository's address (`https://…`, `git@…`, or `owner/repo` on GitHub); null for none. */
  clone: string | null
  /** Made for a chat, which then owns it: its name need not be unique, since it is never listed as a machine. */
  forChat?: boolean
  /**
   * The agent CLI that the chat starts on, by its id (`claude-code`): it is
   * installed in the place's agent cache first when the cache lacks it.
   */
  agent?: string
}

/**
 * A container made: its saved machine's id, and the folder the clone landed
 * in (null with no clone, or one that failed, said in `cloneFailed`).
 */
export type ContainerCreateResult =
  { ok: true; id: string; folder: string | null; cloneFailed?: string } | { ok: false; message: string }

/**
 * What exists only inside a container, which deleting it would lose: branches
 * with commits no remote has, worktrees with uncommitted or untracked changes,
 * commits on a detached HEAD on no branch or remote, and stashes; and how many
 * chats are in it, in any phase (null when its server could not be asked).
 */
export type ContainerWork = {
  branches: Array<{ repo: string; branch: string; commits: number }>
  dirty: Array<{ worktree: string; files: number }>
  detached: Array<{ worktree: string; commits: number }>
  stashes: Array<{ repo: string; count: number }>
  chats: number | null
  /** Only the logins stay once it is deleted (`SavedContainer.loginFiles`). */
  loginFiles?: true
}

/** What deleting a container would lose, or why that could not be read. */
export type ContainerUnpushed = ({ ok: true } & ContainerWork) | { ok: false; message: string }

/** A container Studio made, as the desktop keeps it with its saved machines. */
export type SavedContainer = {
  host: ContainerHost
  /** Docker's name for it: `builddog-<saved id>`. */
  name: string
  /**
   * The Docker context it was made under on its host (`docker context show`),
   * named on every later call so a changed default context cannot lose it;
   * null for the host's own default.
   */
  context?: string | null
  /**
   * On Windows, the WSL distribution whose Docker made it, which every later
   * call runs in, so that it is never looked for in another engine. Unset
   * for a container that is not on Windows.
   */
  wslDistro?: string | null
  /**
   * On Windows, Docker on Windows itself made it, so every later call goes
   * to `docker.exe` and never to a WSL distribution. Unset for a container
   * that is not on Windows, or that a distribution's Docker made.
   */
  dockerOnWindows?: boolean
  /**
   * Set from the moment Studio asks Docker to start it until it is ready, so a
   * container whose making was cut short (Studio quit, the machine went away)
   * is still listed, to be deleted.
   */
  provisioning?: boolean
  /** The image it was started from. */
  image: string
  /**
   * The agents that it has, by CLI id: those its image links to the agent
   * cache and those installed in the cache for it since.
   */
  agents?: string[]
  /**
   * Its image carries BuildDog's server, so its connect uses the image's
   * install directory and installs nothing while the versions match. Unset
   * for a container whose image has no server: its server is installed in
   * its home.
   */
  serverInImage?: boolean
  /**
   * Its CLIs' folders are in its own home, and it shares only the login files
   * with the other containers on its host. Unset for one made before that,
   * whose CLIs keep their whole folders in the volume that it shares, and for
   * the long-lived agents' container.
   */
  loginFiles?: boolean
  createdAt: number
  /**
   * The extensions that the desktop put in it, by their keys there
   * (container-extensions.ts). Only these are the desktop's to switch off or
   * uninstall; anything else in the container was installed there and is left alone.
   */
  carriedExtensions?: string[]
  /**
   * The chat that owns it: a container made for one chat, which is never
   * listed as a machine, is stopped while its chat is idle or settled, and is
   * removed with it. `workspaceId` is the chat's id on the container's own
   * server, null while that chat is still being started, and null again
   * once its server answers that the chat is gone. `environmentId` is the
   * environment id of the server that the chat was started on, when it said
   * one: only that server can say that the chat is gone. Unset on a
   * container that a person made by hand.
   */
  chat?: { workspaceId: string | null; environmentId?: string }
  /**
   * The one container that the person's long-lived agents share
   * (docs/design/long-lived-agents.md). It is never listed as a machine, a
   * place or a chat's container, nor offered for deletion as one that no chat
   * owns. Only their own switch and "Delete the agents' computer" end it.
   */
  residents?: true
  /** Whether the long-lived agents' container was started with a browser allowed; a policy that changes makes it again. */
  residentsBrowser?: boolean
  /**
   * Stopped because its chat, or every long-lived agent, is at rest. Nothing connects to it in
   * the background while this is set; sending its chat a message starts it.
   */
  stopped?: boolean
}

/** Whether a saved machine is a container that a chat owns. */
export function isChatContainer(
  saved: { container?: Pick<SavedContainer, 'chat'> | null } | null | undefined,
): boolean {
  return Boolean(saved?.container?.chat)
}

/** Whether a saved machine is the container that the long-lived agents share. */
export function isResidentsContainer(
  saved: { container?: Pick<SavedContainer, 'residents'> | null } | null | undefined,
): boolean {
  return saved?.container?.residents === true
}

/**
 * The chat containers that no chat owns: one that was being made for a chat
 * when BuildDog quit or crashed, one whose chat started but was never
 * written down as its owner, and one whose chat its own server no longer
 * lists (deleted from a paired desktop or the phone, which reach only the
 * chat). Each is listed for the person to delete, never swept, since it may
 * hold a chat's work. One being made now (`working`) is not among them, nor
 * is any that a chat owns.
 */
export function unownedChatContainers<T extends { container?: Pick<SavedContainer, 'chat'> | null; working?: boolean }>(
  machines: readonly T[],
): T[] {
  return machines.filter((machine) => machine.container?.chat?.workspaceId === null && machine.working !== true)
}

/**
 * A container that this desktop made, as main tells its server
 * (`SERVER_EVENTS.chatContainers`): what the server needs to list a chat
 * container's chat for a paired device and to carry the device's socket
 * there. A container made by hand is listed too, with `chat: false`: the
 * server carries only the owner's own devices to it, and lists no chat for
 * it. The long-lived agents' container is told the same way, with
 * `residents: true`: a device of the owner's starts it when it is stopped. The server reaches each at `ssh:<machine>`, a route of this desktop's
 * own records, never one a device names.
 */
export type ChatContainerEntry = {
  /** The saved machine's id. */
  machine: string
  /** The environment id of the server in the container, once it has said it. */
  environmentId: string | null
  /** The chat's id on that server, once it has started. */
  workspaceId: string | null
  stopped: boolean
  /** The SSH machine it runs on, by its label here; null for this computer. */
  place: string | null
  /** Present, and false, for a container that no chat owns. Absent for a chat's own container. */
  chat?: false
  /** The container that the long-lived agents share. */
  residents?: true
}

/**
 * Main's containers, from its saved machines, each with the label of the SSH
 * machine it runs on: the chat containers, then those made by hand
 * and the long-lived agents'.
 */
export function chatContainerEntriesOf(
  saved: readonly SavedSshEnvironment[],
  labelOf: (machine: string) => string | null,
): ChatContainerEntry[] {
  const placeOf = (container: SavedContainer) =>
    container.host.kind === 'ssh' ? labelOf(container.host.machine) : null
  const chats = saved.flatMap((machine) =>
    machine.container?.chat
      ? [
          {
            machine: machine.id,
            environmentId: machine.environmentId,
            workspaceId: machine.container.chat.workspaceId,
            stopped: machine.container.stopped === true,
            place: placeOf(machine.container),
          },
        ]
      : [],
  )
  const handMade = saved.flatMap((machine) =>
    machine.container && !machine.container.chat
      ? [
          {
            machine: machine.id,
            environmentId: machine.environmentId,
            workspaceId: null,
            stopped: machine.container.stopped === true,
            place: placeOf(machine.container),
            chat: false as const,
            ...(machine.container.residents ? { residents: true as const } : {}),
          },
        ]
      : [],
  )
  return [...chats, ...handMade]
}

/** Main's list as the server reads it: entries in the shape above, anything else dropped. */
export function parseChatContainerEntries(value: unknown): ChatContainerEntry[] {
  if (!Array.isArray(value)) return []
  const text = (field: unknown): string | null => (typeof field === 'string' && field ? field : null)
  return value.flatMap((entry: unknown) => {
    const record = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : null
    if (!record || typeof record.machine !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/u.test(record.machine)) return []
    return [
      {
        machine: record.machine,
        environmentId: text(record.environmentId),
        workspaceId: text(record.workspaceId),
        stopped: record.stopped === true,
        place: text(record.place),
        ...(record.chat === false ? { chat: false as const } : {}),
        ...(record.chat === false && record.residents === true ? { residents: true as const } : {}),
      },
    ]
  })
}

/** Docker's names for what Studio makes: `builddog-` and sixteen hex digits. */
export const CONTAINER_NAME = /^builddog-[a-f0-9]{16}$/u

/** The label every container, volume and image Studio makes carries; nothing without it is ever removed. */
export const CONTAINER_LABEL = 'builddog.container'
/** The label that names the saved machine a container belongs to. */
export const CONTAINER_MACHINE_LABEL = 'builddog.machine'
export const IMAGE_LABEL = 'builddog.image'

/** A host as a window sends it, checked: this computer, or a saved SSH machine's id. */
export function parseContainerHost(value: unknown): ContainerHost | null {
  if (value === null || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record.kind === 'local') return { kind: 'local' }
  if (record.kind === 'ssh' && typeof record.machine === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(record.machine))
    return { kind: 'ssh', machine: record.machine }
  return null
}

/**
 * What a chat that asked for a fresh container passes on to the server in
 * that container: how the chat starts there. Its folder is the clone's, and
 * the rest of a create (worktrees, this computer's skills and tool lists)
 * means nothing inside a fresh container.
 */
export type ChatContainerChat = {
  cli?: string
  model?: string
  prompt?: string
  name?: string
  permissionPreset?: string
  permissionMode?: string
  effort?: string
  /** The id that its agent takes, where the project that started it lists it under one. */
  agentId?: string
  /** The chat runs at its model's faster speed, which can cost more. */
  fast?: true
  mode?: 'plan' | 'ask'
  /** The layout the chat opens with (`Workspace.openLayout`), which the container's chat keeps and lists. */
  openLayout?: StudioChatLayoutRow
}

/**
 * The server's request to the shell (`SHELL_METHODS.chatContainerCreate`):
 * make a container in `place`, clone `repository` into it, and start the chat
 * there under the create's own id, so a retry is the same chat there.
 */
export type ChatContainerRequest = {
  place: ContainerHost
  /** The project's repository, as its remote names it; null for a chat under no project. */
  repository: string | null
  chat: ChatContainerChat
  commandId: string
}

/** A chat started in its own container, or why not, in words. */
export type ChatContainerAnswer =
  | {
      ok: true
      /** As `conversation.create` answers it there, without its container. */
      conversation: {
        workspaceId: string
        agentId: string
        sessionId: string | null
        name: string
        cli: string
        providerId: string
        modelId: string
        permissionPreset?: string
        permissionMode?: string
      }
      /** The container's id among this desktop's machines, and its server's environment id. */
      container: { machine: string; environmentId: string | null }
      /** The steps that its making took, in words, as they were said while it was made. */
      setup?: string[]
    }
  | { ok: false; code: string; message: string }

const CHAT_TEXT_MEMBERS = ['cli', 'model', 'name', 'permissionPreset', 'permissionMode', 'effort', 'agentId'] as const

/**
 * The server's request as main reads it: every member checked, and nothing
 * else passed on. The reason, for a request only a broken caller sends.
 */
export function parseChatContainerRequest(
  value: unknown,
): { ok: true; request: ChatContainerRequest } | { ok: false; reason: string } {
  // not-copy: The desktop's own server builds the request, so only a broken caller is told this.
  if (value === null || typeof value !== 'object') return { ok: false, reason: 'not an object' }
  const record = value as Record<string, unknown>
  const place = parseContainerHost(record.place)
  // not-copy: The desktop's own server builds the request, so only a broken caller is told this.
  if (!place) return { ok: false, reason: 'no place' }
  const repository = record.repository
  if (repository !== null && (typeof repository !== 'string' || !repository.trim() || repository.length > 2048))
    // not-copy: The desktop's own server builds the request, so only a broken caller is told this.
    return { ok: false, reason: 'no repository' }
  const commandId = record.commandId
  if (typeof commandId !== 'string' || !/^[\w:.-]{1,200}$/u.test(commandId))
    // not-copy: The desktop's own server builds the request, so only a broken caller is told this.
    return { ok: false, reason: 'no command id' }
  const given = record.chat
  // not-copy: The desktop's own server builds the request, so only a broken caller is told this.
  if (given === null || typeof given !== 'object') return { ok: false, reason: 'no chat' }
  const asked = given as Record<string, unknown>
  const chat: ChatContainerChat = {}
  for (const member of CHAT_TEXT_MEMBERS) {
    const text = asked[member]
    if (text === undefined) continue
    if (typeof text !== 'string' || !text.trim() || text.length > 200) return { ok: false, reason: member }
    chat[member] = text
  }
  if (asked.prompt !== undefined) {
    if (typeof asked.prompt !== 'string' || asked.prompt.length > 200_000) return { ok: false, reason: 'prompt' }
    if (asked.prompt) chat.prompt = asked.prompt
  }
  if (asked.fast !== undefined) {
    if (asked.fast !== true) return { ok: false, reason: 'fast' }
    chat.fast = true
  }
  if (asked.mode !== undefined) {
    if (asked.mode !== 'plan' && asked.mode !== 'ask') return { ok: false, reason: 'mode' }
    chat.mode = asked.mode
  }
  if (asked.openLayout !== undefined) {
    const layout = parseStudioChatLayout(asked.openLayout)
    // not-copy: The desktop's own server builds the request, so only a broken caller is told this.
    if (!layout) return { ok: false, reason: 'openLayout' }
    chat.openLayout = layout
  }
  return { ok: true, request: { place, repository: repository === null ? null : repository.trim(), chat, commandId } }
}
