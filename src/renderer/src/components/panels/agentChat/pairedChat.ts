import { StudioError } from '../../../../../../packages/client-runtime/src/public'
import { negotiateChatCapabilities } from '../../../../../../packages/client-runtime/src/public'
import {
  STUDIO_COMMAND_METHODS,
  STUDIO_LOCAL_SERVER_SHARE_CAPABILITY,
  type StudioMethodParams,
  type StudioWelcomeFrame,
} from '../../../../../../packages/studio-protocol/src/public'
import type { ConversationSendTurnInput } from '../../../../../shared/conversation-runtime'
import type { MeshConversationKey } from '../../../../../shared/tailnet-mesh'
import { randomId } from '../../../../../shared/random-id'
import { environmentChatSourceFor } from '../../../studio/environmentChats'
import { askEnvironment, pairedTarget, type EnvironmentTarget } from '../../../studio/environmentStudio'
import { changeEnvironmentChat } from '../../../studio/environmentChatRecords'
import { windowEnvironmentChatSnapshots, type EnvironmentChatSnapshots } from '../../../studio/environmentChatSnapshots'
import type {
  ChatEnvironment,
  ConversationTransport,
  ConversationTransportCapabilities,
  LastKnownConversation,
} from './conversationTransport'
import { environmentConversationTransport } from './environmentChat'
import { studioPullRequestHost } from './pullRequestHost'
import {
  ask,
  askToSend,
  askUntilAnswered,
  commanded,
  createStudioConversationParts,
  outcome,
  upload,
} from './studioChat'
import { copy } from '../../../../../shared/copy'
import { readyEnvironmentForSend } from '../../../studio/chatContainers'

// A chat on a paired desktop, as this window's chat view follows and drives
// it: over this window's own client of that machine's Studio (the route
// `tailnet:<pairing>`, `environmentStudio.ts`), the client the window's list
// of that machine's chats is read on too (`environmentChats.ts`).
//
// The chat is drawn in a pane of a workspace here, so the view names it by
// that workspace; every call names it by its own ids there. Its commands are
// the protocol's keyed ones (`conversation.send`, `.interrupt`, …), which
// that Studio carries out under this client's command id whether or not the
// chat has a session live: a message to a chat at rest wakes one there, so
// the view never starts a session itself. What it carries beside its words
// (pictures, files) goes up on the same connection first (`uploads.*`), and
// the send names them. Reads a device's grant reaches by the chat's key, not
// by a folder (it reads no file of that disk): the @ search, the `/` list, a
// step's picture.
//
// What it may do is read off that machine's welcome and this pairing's grant
// there (`negotiateChatCapabilities`), as every chat's is.

/** How another machine's chat's `/` list is kept in this window: under the chat, as no folder of this disk names it. */
export function pairedCommandsKey(route: string, key: Pick<MeshConversationKey, 'workspaceId' | 'agentId'>): string {
  return `${route}/${key.workspaceId}/${key.agentId}`
}

type Result = { ok: true; notice?: string } | { ok: false; message: string; code?: string }

const failed = (error: unknown): { ok: false; message: string; code?: string } => ({
  ok: false,
  message: error instanceof Error ? error.message : String(error),
  ...(error instanceof StudioError ? { code: error.code } : {}),
})

/** The keyed command methods by the command kind each carries. */
type CommandMethod = keyof typeof STUDIO_COMMAND_METHODS

/** A paired machine's chat, driven over this window's client of that machine. */
export function createPairedChatTransport(input: {
  key: MeshConversationKey
  /** The machine the chat is on (an SSH machine, a WSL distribution); by default the paired desktop of `key`. */
  target?: EnvironmentTarget
  machineName: string
  /** Told once a pull request Create PR opened there is recorded as the chat's. */
  onPullRequestRecorded?: () => void
  /** What the chat is called now, kept with its last-known conversation. */
  title?: () => string | undefined
  /** Where its last-known conversation is kept; the window's own unless a test says otherwise. */
  snapshots?: EnvironmentChatSnapshots | null
}): ConversationTransport {
  const { key, machineName } = input
  const target = input.target ?? pairedTarget({ id: key.connectionId, machineName })
  const source = environmentChatSourceFor(target)
  const client = () => source.client()
  // The view's key names the pane's workspace here; the chat is that
  // machine's, by its ids there. One transport per chat (a sub-agent's is its own).
  const ref = { workspaceId: key.workspaceId, agentId: key.agentId }
  const parts = createStudioConversationParts(client, { chatRef: () => ref })
  // That machine's providers, command lists and history, as its environment transport reads them.
  const { services } = environmentConversationTransport(target)

  const command = <M extends CommandMethod>(
    method: M,
    params: Omit<StudioMethodParams<M>, 'key' | 'commandId'>,
  ): Promise<Result> =>
    commanded(() =>
      ask(client, method, { ...params, key: ref, commandId: randomId() } as unknown as StudioMethodParams<M>),
    )

  // What a send carries beside its words goes up first, on the same connection.
  const staged = async (
    attachments: ConversationSendTurnInput['attachments'],
    files: ConversationSendTurnInput['files'],
  ): Promise<string[]> => {
    const ids: string[] = []
    for (const picture of attachments ?? []) ids.push(await upload(client, picture))
    for (const file of files ?? []) {
      const read = await window.api.readAttachedFile(file.path)
      if (!read.ok) throw new Error(read.message)
      ids.push(
        await upload(
          client,
          { mediaType: 'application/octet-stream', dataBase64: read.dataBase64, name: read.name },
          'attachment',
        ),
      )
    }
    return ids
  }
  const giveBack = (uploadIds: string[]) => {
    if (uploadIds.length) void ask(client, 'uploads.discard', { uploadIds }).catch(() => undefined)
  }

  const send = async (
    turn: Pick<
      ConversationSendTurnInput,
      | 'message'
      | 'localTurnId'
      | 'mentions'
      | 'files'
      | 'skills'
      | 'attachments'
      | 'mode'
      | 'steer'
      | 'declines'
      | 'composedAt'
      | 'confirmedStale'
      | 'commandId'
    > & { queue?: boolean; leaves?: () => boolean },
  ): Promise<Result> => {
    let uploadIds: string[] = []
    try {
      // A message is what starts a chat's container that rests (`chatContainers.ts`).
      await readyEnvironmentForSend(target.route)
      uploadIds = await staged(turn.attachments, turn.files)
    } catch (error) {
      return failed(error)
    }
    if (turn.leaves?.() === false) {
      giveBack(uploadIds)
      return { ok: false, message: copy.panels.agentChatView.stoppedBeforeItWent }
    }
    const params = {
      key: ref,
      commandId: turn.commandId ?? randomId(),
      message: turn.message,
      ...(uploadIds.length ? { uploadIds } : {}),
      ...(turn.localTurnId ? { localTurnId: turn.localTurnId } : {}),
      ...(turn.skills?.length ? { skills: turn.skills.map((skill) => skill.id) } : {}),
      ...(turn.mentions?.length ? { mentions: turn.mentions } : {}),
      ...(turn.steer ? { steer: true as const, ...(turn.declines ? { declines: turn.declines } : {}) } : {}),
      ...(turn.queue ? { queue: true as const } : {}),
      ...(turn.mode && turn.mode !== 'default' ? { mode: turn.mode } : {}),
      ...(turn.composedAt !== undefined ? { composedAt: turn.composedAt } : {}),
      ...(turn.confirmedStale ? { confirmedStale: true as const } : {}),
    } as StudioMethodParams<'conversation.send'>
    // A held message is asked again under its id while its answer is lost:
    // held there once, not once there and again when the view keeps it. A
    // message or a steer is sent again quietly while it is refused busy or
    // the connection is away (`askToSend`); its uploads went up once, above.
    const sent = await commanded(() =>
      turn.queue
        ? askUntilAnswered(client, 'conversation.send', params)
        : askToSend(client, 'conversation.send', params),
    )
    if (!sent.ok) giveBack(uploadIds)
    return sent
  }

  let said: { welcome: object | null; capabilities: ConversationTransportCapabilities } | null = null
  let where: ChatEnvironment | null = null
  const welcome = (): StudioWelcomeFrame | null => source.welcome()
  // When the conversation this pane follows was first read over the current
  // connection: a snapshot saved from one read before its machine was removed
  // is refused (`environmentChatSnapshots.ts`).
  let readOver = welcome()
  let readSince = Date.now()

  // The chat as this window last saw it, by its address there: drawn only
  // while the machine is not live (a live machine's stream is the chat), and
  // kept from that stream.
  const snapshots = input.snapshots === undefined ? windowEnvironmentChatSnapshots() : input.snapshots
  const lastKnown: LastKnownConversation | undefined = snapshots
    ? {
        load: async () => {
          // A pane restored as the window starts can open before the window's
          // list of machines says this one's id: it waits for it.
          const environmentId = source.environmentId() ?? (await source.whenEnvironmentId())
          if (!environmentId || (welcome() && !source.snapshot().stale)) return null
          const kept = await snapshots.load({ environmentId, chatId: ref.workspaceId }, ref.agentId)
          return kept ? { events: kept.events, savedAt: kept.savedAt } : null
        },
        save: (events) => {
          const environmentId = source.environmentId()
          if (!environmentId) return
          const title = input.title?.()
          if (welcome() !== readOver) {
            readOver = welcome()
            readSince = Date.now()
          }
          void snapshots
            .save({
              environmentId,
              chatId: ref.workspaceId,
              agentId: ref.agentId,
              events,
              since: readSince,
              ...(title ? { title } : {}),
            })
            .catch(() => undefined)
        },
      }
    : undefined

  return {
    get capabilities() {
      const now = welcome()
      if (said?.welcome !== now) {
        const negotiated = negotiateChatCapabilities(now ? { via: 'studio', welcome: now } : null)
        // A keyed send wakes the chat's session there; none is started from here.
        said = { welcome: now, capabilities: { ...negotiated, startSession: false } }
      }
      return said.capabilities
    },
    get environment() {
      const id = welcome()?.environment.id ?? null
      if (where?.id !== id) where = { id, label: machineName, route: target.route }
      return where
    },
    services,
    ...(lastKnown ? { lastKnown } : {}),
    // Every Create PR step over there, in the chat's own checkout there.
    pullRequestHost: () => {
      const host = studioPullRequestHost(ref, client, machineName)
      return {
        ...host,
        create: async (text, pin) => {
          const created = await host.create(text, pin)
          if (created.ok && created.kind === 'created') input.onPullRequestRecorded?.()
          return created
        },
      }
    },
    subscribe: (subscription, cb) => parts.subscribe(subscription, cb),
    loadEarlier: (page) => parts.loadEarlier(page),
    toolDetail: (detail) => parts.toolDetail(detail),
    readEvent: (read) => parts.readEvent(read),
    turnDiff: (diff) => parts.turnDiff(diff),
    conversationDiff: (diff) => parts.conversationDiff(diff),
    // A file the chat's agent showed, read and saved on that machine (`fileViews.*`).
    readFileView: (input) => parts.readFileView(input),
    readEditorState: (input) => parts.readEditorState(input),
    writeFileView: (input) => parts.writeFileView(input),
    // A surface that the chat's agent drew, followed and pressed on that machine (`agentSurfaces.*`).
    followAgentSurface: (input, follower) => parts.followAgentSurface(input, follower),
    actOnAgentSurface: (input) => parts.actOnAgentSurface(input),
    // What the chat's agent asks for in secret, seen and answered on that machine (`agentSecrets.*`).
    followSecretAsks: (input, follower) => parts.followSecretAsks(input, follower),
    saveSecret: (input) => parts.saveSecret(input),
    dismissSecret: (input) => parts.dismissSecret(input),
    attachment: (stored) => parts.attachment(stored),
    rewind: (turn) => parts.rewind(turn),
    handoff: (handed) => parts.handoff(handed),
    fork: (fork) => parts.fork(fork),
    revert: (turn) => parts.revert(turn),
    cancelQueued: (held) => parts.cancelQueued(held),
    sendQueuedNow: (held) => parts.sendQueuedNow(held),
    moveQueued: (held) => parts.moveQueued(held),
    resumeQueued: (chat) => parts.resumeQueued(chat),
    scheduleSend: (scheduled) => parts.scheduleSend(scheduled),
    sendScheduledNow: (scheduled) => parts.sendScheduledNow(scheduled),
    cancelScheduled: (scheduled) => parts.cancelScheduled(scheduled),
    usageLimitResume: (resume) => parts.usageLimitResume(resume),
    restartSession: (restart) => parts.restartSession(restart),
    send: (turn) => send(turn),
    queue: ({ key: _viewKey, ...turn }) => send({ ...turn, queue: true }),
    interrupt: () => command('conversation.interrupt', {}),
    respond: (response) =>
      response.answers && response.approved
        ? command('conversation.answerQuestion', {
            requestId: response.requestId,
            answers: response.answers,
          })
        : command('conversation.resolveApproval', {
            requestId: response.requestId,
            decision: !response.approved
              ? 'deny'
              : response.decision === 'always' || response.decision === 'conversation'
                ? response.decision
                : 'once',
          }),
    setPermissionPreset: (change) =>
      command('conversation.setPermissionPreset', {
        preset: change.permissionPreset,
        ...(change.permissionMode ? { permissionMode: change.permissionMode } : {}),
      }),
    setModel: (change) => command('conversation.setModel', { modelId: change.modelId }),
    switchAgent: ({ cli, modelId }) => command('conversation.setModel', { modelId, cli }),
    // That machine keeps the chat's effort and runs each turn at it.
    setReasoningEffort: (change) =>
      command('conversation.setReasoningEffort', change.effort ? { effort: change.effort } : {}),
    setFastMode: (change) => command('conversation.setFastMode', { on: change.on }),
    // A sign-in answers the page to sign in at, and is finished by the address it ended on.
    mcpServerAction: (asked) =>
      outcome(async () => {
        const { authUrl, takesCallbackUrl } = await ask(client, 'conversation.mcpServerAction', {
          key: ref,
          commandId: randomId(),
          serverId: asked.serverId,
          action: asked.action,
          ...(asked.callbackUrl === undefined ? {} : { callbackUrl: asked.callbackUrl }),
        })
        return {
          ok: true as const,
          ...(authUrl ? { authUrl } : {}),
          ...(takesCallbackUrl ? { takesCallbackUrl } : {}),
        }
      }),
    stopSubagent: (stop) => command('conversation.stopSubagent', { toolUseId: stop.toolUseId }),
    messageSubagent: (words) =>
      command('conversation.messageSubagent', { toolUseId: words.toolUseId, message: words.message }),
    askSideQuestion: (question) =>
      outcome(() =>
        ask(client, 'conversation.askSideQuestion', {
          key: ref,
          commandId: randomId(),
          questionId: question.requestId,
          question: question.question,
          ...(question.history?.length ? { history: question.history } : {}),
        }),
      ),
    cancelSideQuestion: (question) =>
      outcome(() => ask(client, 'conversation.cancelSideQuestion', { questionId: question.requestId })),
    readContextBreakdown: async () => {
      try {
        return await ask(client, 'conversation.contextBreakdown', { key: ref })
      } catch (error) {
        return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) }
      }
    },
    // Searched there, in the chat's own folder: what comes back is relative to it.
    searchMentions: ({ query }) =>
      outcome(async () => ({
        ok: true as const,
        entries: (await ask(client, 'conversation.searchFiles', { key: ref, query, limit: 50 })).entries,
      })),
    // Kept under the chat itself here (`pairedCommandsKey`), never a folder of this disk.
    listCommands: async ({ refresh }) => {
      const listed = await ask(client, 'conversation.listCommands', {
        key: ref,
        ...(refresh ? { refresh: true } : {}),
      })
      return {
        cli: listed.cli,
        cwd: pairedCommandsKey(target.route, key),
        commands: listed.commands,
        fetchedAt: listed.fetchedAt,
        ...(listed.error ? { error: listed.error } : {}),
      }
    },
    // By the step's id, never its path, which names a file over there.
    toolImage: async ({ toolUseId, image }) => {
      try {
        const picture = await ask(client, 'conversation.picture', {
          key: ref,
          toolUseId,
          ...(image === undefined ? {} : { image }),
        })
        return { ok: true, src: `data:${picture.mediaType};base64,${picture.dataBase64}` }
      } catch (error) {
        const unsupported = error instanceof StudioError && ['unknown_method', 'outdated'].includes(error.code)
        return { ok: false, unsupported, message: error instanceof Error ? error.message : String(error) }
      }
    },
    // The pull request's, on that machine's Studio; one that cannot take it says so in words.
    unwatchPullRequest: async (asked) => {
      const answer = await changeEnvironmentChat(target, key.workspaceId, {
        kind: 'unwatch-pull-request',
        agentId: key.agentId,
        url: asked.url,
      })
      return answer.ok ? { ok: true } : { ok: false, message: answer.message }
    },
    // A server the chat linked on that machine's loopback, published on the
    // tailnet there and opened here by its https link. That machine checks
    // the server is the chat's; one too old to take it says so in words.
    shareLocalServer: async ({ serverId }) => {
      const answer = await askEnvironment(
        target,
        STUDIO_LOCAL_SERVER_SHARE_CAPABILITY,
        (machineName) => ({
          code: 'share_unsupported',
          message: copy.studio.pairedChats.cannotShareItsServers(machineName),
        }),
        (client) => client.request('localServers.share', { conversation: ref, id: serverId }),
      )
      return answer.ok
        ? { ok: true, url: answer.value.url, shared: answer.value.shared }
        : { ok: false, message: answer.message }
    },
  }
}
