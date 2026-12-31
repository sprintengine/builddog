import { JSDOM } from 'jsdom'
import type { ResidentChat } from '../../residents/residentChat'
import { LOOK } from '../../residents/residents.double'
import { forwardRef, Fragment, useImperativeHandle, useRef, type ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { StudioError, type ConversationFollowFrame } from '../../../../../../packages/client-runtime/src/public'
import type {
  StudioMethod,
  StudioMethodResult,
  StudioScope,
} from '../../../../../../packages/studio-protocol/src/public'
import { quoteToken } from '../../../../../shared/chat-quotes'
import { visualCitation } from '../../../../../shared/visual-pick'
import type { ConversationEvent, ConversationEventType } from '../../../../../shared/conversation-runtime'
import type { MeshConversation, MeshConversationKey } from '../../../../../shared/tailnet-mesh'
import type { ConversationThread } from '../../../../../../packages/conversation-protocol/src/public'
import type { PairedStudiosDouble } from '../../../studio/environmentStudio.double'
import { pendingUserMessages, resetPendingChatChanges } from '../../../studio/pendingChatChanges'
import { CONNECTION_QUIET_MS } from '../../../hooks/useLasting'

// The virtual list measures a real viewport, which jsdom does not have; this
// stand-in renders every row.
// The window's BuildDog reads a web picture for the window (`useArtworkSrc`).
// Here it answers each one as it is, so the picture that a mark chose shows.
vi.mock('../../../studio/remoteArtwork', () => ({ useArtworkSrc: (src: string | null | undefined) => src ?? null }))
vi.mock('@legendapp/list/react', () => ({
  LegendList: forwardRef(function LegendList(
    {
      data,
      renderItem,
      keyExtractor,
      className,
      ListFooterComponent,
    }: {
      data: unknown[]
      renderItem: (props: { item: unknown; index: number }) => ReactNode
      keyExtractor: (item: unknown) => string
      className?: string
      ListFooterComponent?: ReactNode
    },
    ref,
  ) {
    const scroller = useRef<HTMLDivElement>(null)
    useImperativeHandle(ref, () => ({
      scrollToEnd: async () => undefined,
      scrollToIndex: async () => undefined,
      scrollToOffset: async () => undefined,
      getScrollableNode: () => scroller.current,
      getState: () => ({ positionAtIndex: () => 0, positionByKey: () => 0 }),
    }))
    return (
      <div ref={scroller} className={className}>
        {data.map((item, index) => (
          <Fragment key={keyExtractor(item)}>{renderItem({ item, index })}</Fragment>
        ))}
        {ListFooterComponent}
      </div>
    )
  }),
}))

// Decoding an image needs a real <img> and canvas, which jsdom lacks; what the
// pane does with the decoded attachment is what these tests drive.
// The policy of the machine that the chat is on, where a test gives it one.
const machinePolicy = vi.hoisted(() => ({ managed: null as unknown }))
vi.mock('../../../studio/machineManagedPolicy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../studio/machineManagedPolicy')>()
  return {
    ...actual,
    useMachineManagedPolicy: (...of: Parameters<typeof actual.useMachineManagedPolicy>) => {
      const said = actual.useMachineManagedPolicy(...of)
      return (machinePolicy.managed as typeof said) ?? said
    },
  }
})
vi.mock('./imageAttachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./imageAttachments')>()),
  readImageAttachment: async (file: File, id: string) => ({
    id,
    mediaType: file.type || 'image/png',
    dataBase64: 'iVBORw0KGgo=',
    name: file.name,
    byteLength: 8,
  }),
  readRingedPicture: async (_src: string, picture: { imageName: string }, id: string) => ({
    id,
    mediaType: 'image/png',
    dataBase64: 'iVBORw0KGgo=',
    name: picture.imageName,
    byteLength: 8,
  }),
}))

// What this window keeps of other machines' chats: none, unless a test gives
// it a database of its own.
const keptChats = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('../../../studio/environmentChatSnapshots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../studio/environmentChatSnapshots')>()),
  windowEnvironmentChatSnapshots: () => keptChats.current,
}))

/** How the pane names the chat: the pairing, and the chat's ids on that machine. */
const key: MeshConversationKey = {
  connectionId: 'connection',
  workspaceId: 'remote-workspace',
  agentId: 'remote-agent',
}
/** How every call to that machine's Studio names it: by its ids there. */
const ref = { workspaceId: key.workspaceId, agentId: key.agentId }

let seq = 0
function event(type: ConversationEventType, payload: Record<string, unknown>): ConversationEvent {
  seq++
  return {
    id: `event-${seq}`,
    seq,
    sessionId: 'remote-session',
    workspaceId: key.workspaceId,
    agentId: key.agentId,
    providerId: 'claude-agent',
    modelId: 'opus',
    type,
    createdAt: seq * 1000,
    payload,
  }
}

const thread: MeshConversation = {
  workspaceId: key.workspaceId,
  agentId: key.agentId,
  title: 'Fix the flaky upload test',
  phase: 'waiting_for_approval',
  updatedAt: 5,
  createdAt: 1,
  providerId: 'claude-agent',
  modelId: 'opus',
  turnCount: 1,
  lastSeq: 9,
  sessionId: 'remote-session',
  capabilities: { images: true, approvals: true, questions: true, planMode: true, interrupt: true, checkpoints: true },
}

/** What a frame of that machine's chat, or of one of its push topics, says: as the test plays it. */
type PlayedFrame =
  | ConversationFollowFrame
  | { type: 'queued'; messages: unknown[] }
  | { type: 'scheduled'; messages: unknown[] }
  | { type: 'subagents'; subagents: unknown[] }
  | ({ type: 'usageLimits' } & Record<string, unknown>)

// The pane is mounted against that machine's Studio, as this window's own
// client of it reaches it (`fakePairedStudios`). The local conversation API is
// absent altogether: nothing in this view may reach it.
// The Work tab's home page, beside the chat. It reads the chat
// only through what the chat publishes, so a paired machine's facts reach it
// the way a local chat's do. Its reading of a local checkout is not in play.
vi.mock('../../workspace/pane/panel/useWorkspaceCheckoutFacts', () => ({
  useWorkspaceCheckoutFacts: () => ({ branch: null, changes: null }),
}))
const panelProps = (workspaceId: string) => ({ workspaceId, rootAgentId: key.agentId, shows: true })

/**
 * What a call to that machine's Studio was asked, its command id left out (a
 * fresh one per call): what each method's double below is called with.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Asked = Record<string, any>

/** One method of that machine's Studio, answering as the protocol says it does. */
const typed = <M extends StudioMethod>(_method: M, answer: (asked: Asked) => StudioMethodResult<M>) =>
  vi.fn<(asked: Asked) => StudioMethodResult<M> | Promise<StudioMethodResult<M>>>(answer)

/** The methods of that machine's Studio a chat over there is driven and read by, each answering as it would. */
function farMethods(
  listed: () => MeshConversation,
  recordPullRequest: () => void,
  commands: Array<{
    name: string
    description: string
    source: 'cli' | 'custom' | 'skill'
    pluginArtwork?: { icon?: string; logo?: string }
  }> = [{ name: 'review-pr', description: 'Review a pull request over there', source: 'custom' }],
) {
  let uploads = 0
  const far = {
    // As the machine lists the chat: its row's phase is one this build knows.
    'conversation.list': typed('conversation.list', () => ({ conversations: [listed() as ConversationThread] })),
    // No live session listed: the chat's row says what it can do, as one a send there wakes.
    'session.list': typed('session.list', () => ({ ok: true, sessions: [] })),
    // A turn's changed files are listed as soon as its card is drawn.
    'conversation.turnDiff': typed('conversation.turnDiff', () => ({
      diff: {
        files: [{ path: 'src/upload.ts', status: 'modified', addedLines: 1, removedLines: 1, binary: false }],
        submodulesExcluded: true,
      },
    })),
    'conversation.send': typed('conversation.send', () => ({})),
    'conversation.cancelQueued': typed('conversation.cancelQueued', () => ({})),
    'conversation.sendQueuedNow': typed('conversation.sendQueuedNow', () => ({})),
    'conversation.moveQueued': typed('conversation.moveQueued', () => ({})),
    'conversation.resumeQueued': typed('conversation.resumeQueued', () => ({})),
    'conversation.resolveApproval': typed('conversation.resolveApproval', () => ({})),
    'conversation.answerQuestion': typed('conversation.answerQuestion', () => ({})),
    'conversation.interrupt': typed('conversation.interrupt', () => ({})),
    'conversation.handoff': typed('conversation.handoff', () => ({ ok: true, path: '/Users/dev/handoff.md' })),
    'conversation.messageSubagent': typed('conversation.messageSubagent', () => ({})),
    'conversation.stopSubagent': typed('conversation.stopSubagent', () => ({})),
    'conversation.rewind': typed('conversation.rewind', () => ({ ok: true })),
    // What the machine's checkout would put back, and then puts back.
    'conversation.revert': typed('conversation.revert', (asked) => ({
      ok: true,
      files: [{ path: 'src/upload.ts', status: 'modified', addedLines: 1, removedLines: 1, binary: false }],
      reverted: asked.confirmed === true,
    })),
    'conversation.fork': typed('conversation.fork', (asked) => ({
      ok: true,
      address: { environmentId: 'env-connection', chatId: key.workspaceId, agentId: asked.newAgentId },
      name: 'Fork of Fix the flaky upload test',
    })),
    'conversation.askSideQuestion': typed('conversation.askSideQuestion', () => ({
      ok: true,
      answer: 'In src/upload.test.ts.',
    })),
    'conversation.cancelSideQuestion': typed('conversation.cancelSideQuestion', () => ({ ok: true })),
    'conversation.contextBreakdown': typed('conversation.contextBreakdown', () => ({
      ok: true,
      breakdown: {
        model: 'opus',
        usedTokens: 76_000,
        windowTokens: 200_000,
        categories: [
          { name: 'MCP tools', tokens: 20_000, kind: 'used' },
          { name: 'Messages', tokens: 56_000, kind: 'used' },
          { name: 'Free space', tokens: 124_000, kind: 'free' },
        ],
        mcpServers: [{ name: 'linear', tokens: 20_000, tools: [] }],
        skills: [],
        memoryFiles: [],
        agents: [],
        autoCompactAt: null,
        estimated: true,
        measuredAt: 0,
      },
    })),
    'conversation.scheduleSend': typed('conversation.scheduleSend', () => ({})),
    'conversation.sendScheduledNow': typed('conversation.sendScheduledNow', () => ({})),
    'conversation.cancelScheduled': typed('conversation.cancelScheduled', () => ({})),
    'conversation.usageLimitResume': typed('conversation.usageLimitResume', () => ({})),
    'conversation.setPermissionPreset': typed('conversation.setPermissionPreset', (asked) => ({
      permissionPreset: asked.preset,
      ...(asked.permissionMode ? { permissionMode: asked.permissionMode } : {}),
    })),
    'conversation.restartSession': typed('conversation.restartSession', () => ({})),
    'conversation.mcpServerAction': typed('conversation.mcpServerAction', () => ({})),
    'conversation.setReasoningEffort': typed('conversation.setReasoningEffort', () => ({
      notice: 'The new reasoning effort starts with your next message.',
    })),
    'conversation.setModel': typed('conversation.setModel', (asked) => ({
      modelId: asked.modelId,
      notice: 'The new model starts with your next message.',
    })),
    // The agents that machine runs: the chat's own, another, and a CLI with no chats.
    'cliRuntimes.list': typed('cliRuntimes.list', () => ({
      clis: [
        { id: 'claude-code', displayName: 'Claude Code', catalog: { conversational: true, models: [] } },
        {
          id: 'codex',
          displayName: 'Codex',
          catalog: { conversational: true, models: [{ id: 'gpt-6', label: 'GPT-6' }] },
        },
        {
          id: 'cursor',
          displayName: 'Cursor',
          catalog: {
            conversational: true,
            chatNamesModels: true,
            models: [{ id: 'terminal-id', label: 'Terminal model' }],
          },
        },
        { id: 'plain', displayName: 'Plain', catalog: { conversational: false, models: [] } },
      ],
    })),
    // The composer's reads of the chat's folder over there, by the chat's key.
    'conversation.searchFiles': typed('conversation.searchFiles', () => ({
      entries: [{ path: 'docs/release-notes.md', kind: 'file' }],
      truncated: false,
    })),
    'conversation.listCommands': typed('conversation.listCommands', () => ({
      cli: 'claude-code',
      fetchedAt: 1_700_000_000_000,
      commands,
    })),
    // What a send carries beside its words goes up first, on the same connection.
    'uploads.begin': typed('uploads.begin', () => ({ uploadId: `upload-${++uploads}`, chunkBytes: 65_536 })),
    'uploads.append': typed('uploads.append', (asked) => ({ received: asked.offset + 8 })),
    'uploads.discard': typed('uploads.discard', (asked) => ({ discarded: asked.uploadIds.length })),
    // Create PR on the machine the chat runs on: each step answers as that
    // machine would, and a creation records the pull request there.
    'pullRequests.createState': typed('pullRequests.createState', () => ({
      state: {
        readiness: { ready: true },
        gitRoot: null,
        branch: 'agent/remote-pr',
        headSha: 'abc1234def',
        uncommittedChanges: 2,
        commits: 3,
        base: 'main',
        forge: 'github',
      },
    })),
    'pullRequests.draft': typed('pullRequests.draft', () => ({
      ok: true,
      title: 'feat: create a pull request from a paired machine',
      body: 'Drafted over there.',
    })),
    'pullRequests.draftCancel': typed('pullRequests.draftCancel', () => ({})),
    'pullRequests.push': typed('pullRequests.push', () => ({ ok: true, pushed: true })),
    'pullRequests.create': typed('pullRequests.create', () => {
      recordPullRequest()
      return { ok: true, kind: 'created', url: 'https://github.com/acme/studio/pull/290', recorded: true }
    }),
  }
  return far
}

type Far = ReturnType<typeof farMethods>

/** A refusal from that machine's Studio, in its own words. */
const refused = (code: string, message: string) => {
  throw new StudioError(code, message)
}

async function mountRemote({
  access,
  route,
  permissionPreset,
  models,
  modelSwitch = false,
  agentSwitch = false,
  permissionModes = false,
  cliPermissionModes = false,
  queuedSends = false,
  queuedAttachments = false,
  permanentApprovals = false,
  quotes = false,
  steerSends = false,
  declineSends = true,
  stopSubagents = false,
  messageSubagents = false,
  handoff = false,
  rewind = false,
  checkpointRevert = false,
  agentReads = {},
  reasoningEffort = false,
  mcpServerActions = false,
  extensions = {
    skills: [
      {
        id: 'systematic-debugging',
        name: 'systematic-debugging',
        description: 'Find the root cause first.',
        source: 'custom',
        harnesses: [],
        installState: 'installed',
      },
    ],
    servers: [],
  },
  capabilities = thread.capabilities,
  listed = {},
  createPullRequest = false,
  sendSkills = false,
  mentions = false,
  messageFiles = false,
  scheduledSends = false,
  usageLimits = false,
  restartSession = false,
  knowledgeBase = false,
  knowledgeBaseThere = null,
  resident = null,
  commands,
  refused,
  worktreeExtensions,
}: {
  /** The route that the machine is reached over, when it is not a paired desktop's. */
  route?: string
  /** What the pairing's grant there reaches: driving the chat, or following it only. */
  access: 'read' | 'operate'
  permissionPreset?: MeshConversation['permissionPreset']
  models?: MeshConversation['models']
  modelSwitch?: boolean
  /** The machine moves a chat to another of its agents (`conversation-agent-switch`). */
  agentSwitch?: boolean
  permissionModes?: boolean
  /** The machine runs chats on their CLI's own modes (`conversation-cli-permission-modes`). */
  cliPermissionModes?: boolean
  queuedSends?: boolean
  /** The machine holds a queued message's images, files, skills and mentions (`conversation-queued-attachments`). */
  queuedAttachments?: boolean
  /** The machine saves an "always allow" rule chosen here (`conversation-permanent-approvals`). */
  permanentApprovals?: boolean
  quotes?: boolean
  steerSends?: boolean
  /** The machine takes words that decline a request (`conversation-decline-sends`). */
  declineSends?: boolean
  /** The machine stops one agent of a chat by itself (`conversation-stop-subagent`). */
  stopSubagents?: boolean
  messageSubagents?: boolean
  /** The machine hands its chats off to a fresh session (`conversation-handoff`). */
  handoff?: boolean
  /** The machine takes a chat back to before one of its messages (`conversation-rewind`). */
  rewind?: boolean
  /** The machine's Studio puts a turn's files back from its checkpoint (`conversation-checkpoints`). */
  checkpointRevert?: boolean
  /**
   * The machine forks its chats, answers side questions about them and says
   * what fills their windows (`conversation-fork`, `conversation-side-questions`,
   * `conversation-context-breakdown`).
   */
  agentReads?: { fork?: boolean; sideQuestions?: boolean; contextBreakdown?: boolean }
  /** The machine lists its chats' effort and takes a change of it (`conversation-reasoning-effort`). */
  reasoningEffort?: boolean
  /** The machine reconnects and switches a live chat's servers (`conversation-mcp-server-actions`). */
  mcpServerActions?: boolean
  /** The skills and MCP servers the machine lists for the chat's project there. */
  extensions?: { skills: unknown[]; servers: unknown[] }
  /**
   * What the machine lists where the chat runs, when the read names the chat
   * and the chat runs in a worktree of its own there; `extensions` otherwise.
   */
  worktreeExtensions?: { skills: unknown[]; servers: unknown[] }
  /** What the machine lists the chat as able to do; null for a chat at rest there, listed with no session. */
  capabilities?: MeshConversation['capabilities'] | null
  /** More of what the machine lists about the chat: its branch, changed files, worktree and pull requests. */
  listed?: Partial<
    Pick<
      MeshConversation,
      'branch' | 'pullRequests' | 'changes' | 'worktree' | 'permissionMode' | 'reasoningEffort' | 'localServers'
    >
  >
  /** The machine's Studio opens pull requests for its chats (`pull-request-create`). */
  createPullRequest?: boolean
  /** The machine takes its skills with a message and lists them (`conversation-send-skills`). */
  sendSkills?: boolean
  /** The machine takes mentions of its chats' files (`conversation-send-mentions`). */
  mentions?: boolean
  /** The machine takes files with a message (`conversation-message-files`). */
  messageFiles?: boolean
  /** The machine keeps messages scheduled into its chats for a time (`conversation-scheduled-sends`). */
  scheduledSends?: boolean
  /** The machine says what it knows of its agents' usage limits (`conversation-usage-limits`). */
  usageLimits?: boolean
  /** The machine ends one of its chats' agent sessions from here (`conversation-restart-session`). */
  restartSession?: boolean
  /**
   * The machine lists the chat's folder, and keeps its projects' knowledge
   * bases (`knowledge-base`), or is a build from before them.
   */
  knowledgeBase?: false | 'served' | 'outdated'
  /** The knowledge base the chat's project has there, as that machine keeps it. */
  knowledgeBaseThere?: { kind: 'folder'; path: string } | null
  /** Why this window's connection to that machine is refused, where it is: it then follows nothing. */
  refused?: StudioError
  /** The long-lived agent whose page shows the chat. */
  resident?: ResidentChat | null
  /** What the machine lists as the chat's CLI commands. */
  commands?: Parameters<typeof farMethods>[2]
}) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost', pretendToBeVisual: true })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    MutationObserver: dom.window.MutationObserver,
    // jsdom has no CSS namespace; the skill type-ahead escapes a row's id with it.
    CSS: { escape: (value: string) => value.replace(/["\\]/gu, '\\$&') },
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  // Nor does it scroll: the type-ahead keeps its highlighted row in view.
  dom.window.HTMLElement.prototype.scrollIntoView = () => undefined
  Object.assign(globalThis, globals)
  // The model the machine says the chat is on: what an accepted switch moves.
  let listedModel = thread.modelId
  // The permissions it lists for the chat, which an accepted change moves too.
  // A fake that went on listing the old preset put the pill back on it
  // whenever the window read the list again after the change, which under
  // load it sometimes did before the test looked.
  let listedPreset = permissionPreset
  let listedPermissionMode: string | undefined
  // What the machine lists once a Create PR there has recorded one as the chat's.
  let recordedPullRequests: NonNullable<MeshConversation['pullRequests']> | null = null
  const far: Far = farMethods(
    () => ({
      ...thread,
      ...(capabilities ? { capabilities } : { capabilities: undefined, sessionId: undefined }),
      modelId: listedModel,
      ...(listedPreset ? { permissionPreset: listedPreset } : {}),
      ...(listedPermissionMode ? { permissionMode: listedPermissionMode } : {}),
      ...(models ? { models } : {}),
      ...listed,
      ...(recordedPullRequests ? { pullRequests: recordedPullRequests } : {}),
    }),
    () => {
      recordedPullRequests = [
        {
          number: 290,
          state: 'open',
          url: 'https://github.com/acme/studio/pull/290',
          title: 'feat: create a pull request from a paired machine',
        },
      ]
    },
    commands,
  )
  far['conversation.setModel'].mockImplementation((asked) => {
    listedModel = asked.modelId
    return { modelId: asked.modelId, notice: 'The new model starts with your next message.' }
  })
  far['conversation.setPermissionPreset'].mockImplementation((asked) => {
    listedPreset = asked.preset
    listedPermissionMode = asked.permissionMode
    return { permissionPreset: asked.preset, ...(asked.permissionMode ? { permissionMode: asked.permissionMode } : {}) }
  })
  // The bytes of a file this window attaches, read by its shell (`attached-files:read`).
  const readAttachedFile = vi.fn(async (path: string) => ({
    ok: true as const,
    name: path.split('/').at(-1)!,
    dataBase64: 'JVBERi0=',
  }))
  const api = { platform: 'darwin', readAttachedFile }
  Object.assign(dom.window, {
    matchMedia: () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }),
    api,
  })
  // That machine's Studio, as this window's own client of it reaches it: the
  // chat's project's skills and its CLI's servers there.
  const workspaceExtensions = vi.fn((params: Record<string, unknown>, _connectionId: string) => ({
    workspaceId: key.workspaceId,
    ...(worktreeExtensions && params.agentId === key.agentId ? worktreeExtensions : extensions),
  }))
  const { fakePairedStudios } = await import('../../../studio/environmentStudio.double')
  // Every method is asked without its command id, which is fresh for each call.
  const answers = Object.fromEntries(
    Object.entries(far).map(([method, answer]) => [
      method,
      ({ commandId: _commandId, ...asked }: Record<string, unknown>) => answer(asked),
    ]),
  )
  // What that machine's Studio serves, as each option says: the Studio-wide
  // capabilities a method needs, and the conversation capabilities its chats
  // are served with. Everything else a current Studio serves is served.
  const served = (flags: Record<string, boolean>) =>
    Object.entries(flags)
      .filter(([, on]) => on)
      .map(([name]) => name)
  // The project's knowledge base there, and the chat's folder in what the machine holds.
  const knowledgeAnswers: Record<string, (params: Record<string, unknown>) => unknown> = knowledgeBase
    ? {
        'workspaces.list': () => ({
          workspaces: [{ id: key.workspaceId, name: 'studio', folderPath: '/Users/dev/studio', agents: {} }],
        }),
        'knowledgeBase.get': vi.fn(() => ({
          projectRoot: '/Users/dev/studio',
          knowledgeBase: knowledgeBaseThere,
          home: '/Users/dev',
          choices: { folders: [], mcpServers: [{ id: 'docs-search', name: 'docs-search' }] },
        })),
        'knowledgeBase.set': vi.fn(() => ({
          projectRoot: '/Users/dev/studio',
          knowledgeBase: { kind: 'mcp', serverId: 'docs-search', name: 'docs-search' },
        })),
      }
    : {}
  const studio: PairedStudiosDouble = fakePairedStudios(
    api,
    { ...answers, 'workspaces.extensions': workspaceExtensions, ...knowledgeAnswers },
    {
      capabilities: served({
        conversations: true,
        'conversation-sessions': true,
        'session-controls': true,
        workspaces: true,
        'chat-lifecycle': true,
        'approval-rules': true,
        schedules: true,
        'pull-request-watch': true,
        'conversation-checkpoints': checkpointRevert,
        'pull-request-create': createPullRequest,
        'knowledge-base': knowledgeBase === 'served',
      }),
      conversationCapabilities: served({
        'conversation-models': modelSwitch,
        'conversation-agent-switch': agentSwitch,
        'conversation-permission-modes': permissionModes,
        'conversation-cli-permission-modes': cliPermissionModes,
        'conversation-queued-sends': queuedSends,
        'conversation-queued-attachments': queuedAttachments,
        'conversation-permanent-approvals': permanentApprovals,
        'conversation-quote-tokens': quotes,
        'conversation-browser-quotes': quotes,
        'conversation-steer-sends': steerSends,
        'conversation-decline-sends': declineSends,
        'conversation-stop-subagent': stopSubagents,
        'conversation-agent-message': messageSubagents,
        'conversation-handoff': handoff,
        'conversation-rewind': rewind,
        'conversation-fork': agentReads.fork === true,
        'conversation-side-questions': agentReads.sideQuestions === true,
        'conversation-context-breakdown': agentReads.contextBreakdown === true,
        'conversation-reasoning-effort': reasoningEffort,
        'conversation-mcp-server-actions': mcpServerActions,
        'conversation-send-skills': sendSkills,
        'conversation-send-mentions': mentions,
        'conversation-message-files': messageFiles,
        'conversation-scheduled-sends': scheduledSends,
        'conversation-usage-limits': usageLimits,
        'conversation-restart-session': restartSession,
      }),
      scopes: (access === 'operate'
        ? ['workspaces:read', 'workspaces:operate', 'conversation:read', 'conversation:operate', 'conversation:create']
        : ['workspaces:read', 'conversation:read']) satisfies StudioScope[],
    },
  )
  if (refused) studio.refuse = () => refused
  const { act, createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  // The one chat pane, given a paired chat's tab as the layout reads it.
  const { default: AgentChatView } = await import('../AgentChatView')
  const { paneChatOfPairedTab } = await import('./paneChat')
  const opened = paneChatOfPairedTab({
    connectionId: key.connectionId,
    machineName: 'mac-mini',
    remoteWorkspaceId: key.workspaceId,
    remoteAgentId: key.agentId,
  })!
  if (route) opened.chat = { ...opened.chat, environment: { route, name: 'mac-mini' } }
  // A chat's `/` list is kept for the window under the chat; each test's chat asks afresh.
  const { resetConversationCommandsCache } = await import('./useConversationCommands')
  resetConversationCommandsCache()
  // Edit from here and Revert ask before they act, as the app's own root lets them.
  const { ConfirmDialogProvider } = await import('../../ui/ConfirmDialog')
  const { WorkHome } = await import('../../workspace/pane/panel/WorkHome')
  const { ResidentChatContext } = await import('../../residents/residentChat')
  const { EditorView } = await import('@codemirror/view')
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () =>
    root.render(
      createElement(
        ConfirmDialogProvider,
        null,
        createElement(WorkHome, panelProps('local-workspace')),
        createElement(
          ResidentChatContext.Provider,
          { value: resident },
          createElement(AgentChatView, {
            workspaceId: 'local-workspace',
            agentId: opened.agentId,
            chat: opened.chat,
          }),
        ),
      ),
    ),
  )
  const earlier = event('user_message', { turnId: 'earlier', text: 'Bump the timeout' })
  const events = [
    earlier,
    event('turn_started', { turnId: 'earlier' }),
    event('content_delta', { turnId: 'earlier', text: 'Raised it to ten seconds.' }),
    event('turn_completed', {
      turnId: 'earlier',
      checkpointTurnSeq: earlier.seq,
      checkpointAvailable: true,
      checkpointSummary: { files: 1, addedLines: 1, removedLines: 1 },
    }),
    event('user_message', { turnId: 'a', text: 'Why does the upload test flake?' }),
    event('turn_started', { turnId: 'a' }),
    event('content_delta', { turnId: 'a', text: 'Let me run it.' }),
    event('approval_requested', {
      turnId: 'a',
      requestId: 'approval-1',
      action: 'Bash',
      summary: 'npm test',
      input: { command: 'npm test' },
    }),
  ]
  // The reads the pane starts as it opens (the machine's list, its sessions) land first.
  const settleReads = async () => {
    for (let i = 0; i < 4; i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  }
  await settleReads()
  if (!refused)
    await act(async () => {
      studio.frame({ type: 'snapshot', page: { events, hasMore: false, beforeCursor: null }, generation: 'g' })
      studio.frame({ type: 'synchronized', seq: events.at(-1)!.seq!, generation: 'g' })
    })
  // The composer is an editor: its editable element takes the keys, and the
  // draft is the editor's document.
  const composer = () => host.querySelector<HTMLElement>('.cm-content')!
  const editor = () => EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!
  /** A frame of the chat, or of one of its push topics there, as that machine sends it. */
  const emit = (frame: PlayedFrame, agentId?: string) => {
    if (frame.type === 'snapshot' || frame.type === 'event' || frame.type === 'synchronized')
      studio.frame(frame, agentId)
    else studio.push(`conversation.${frame.type}`, frame, { ...ref, ...(agentId ? { agentId } : {}) })
  }
  return {
    host,
    document: dom.window.document,
    act,
    api,
    far,
    studio,
    workspaceExtensions,
    readAttachedFile,
    settleReads,
    /** Each chat followed there, as the pane names it. */
    get followed() {
      return studio.follows.map((follow) => ({ connectionId: follow.connectionId, ...follow.ref }))
    },
    emit,
    /** To the chat's own follow, when a sub-agent has been followed since. */
    emitToChat: (frame: PlayedFrame) => emit(frame, key.agentId),
    button: (label: string) =>
      Array.from(host.querySelectorAll('button')).find((item) => item.textContent?.trim() === label),
    type: (value: string) => {
      const view = editor()
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        selection: { anchor: value.length },
        userEvent: 'input.type',
      })
    },
    enter: () =>
      composer().dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      ),
    /** Writes and sends in the box on top, for a sub-agent drawn over its hidden parent. */
    sendInTopBox: async (value: string) => {
      const editors = host.querySelectorAll<HTMLElement>('.cm-editor')
      const top = editors[editors.length - 1]!
      const view = EditorView.findFromDOM(top)!
      await act(async () =>
        view.dispatch({
          changes: { from: 0, insert: value },
          selection: { anchor: value.length },
          userEvent: 'input.type',
        }),
      )
      await act(async () =>
        top
          .querySelector('.cm-content')!
          .dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
      )
    },
    composer,
    draft: () => editor().state.doc.toString(),
    async unmount() {
      await act(async () => root.unmount())
      dom.window.close()
      for (const name of Object.keys(globals)) {
        if (previous[name]) Object.defineProperty(globalThis, name, previous[name])
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}

test('the strip under a paired machine’s chat names its branch, its changed files and its pull request, as a local chat’s does', async () => {
  const chat = await mountRemote({
    access: 'operate',
    listed: {
      branch: 'agent/chat-5v54',
      worktree: true,
      changes: { added: 3, updated: 2, removed: 1, scope: 'worktree' },
      pullRequests: [
        { number: 283, state: 'open', url: 'https://github.com/acme/studio/pull/283', title: 'Remote parity' },
      ],
    },
  })
  try {
    const panel = chat.host.querySelector('[data-work-home]')!
    expect(panel.querySelector('[data-panel-branch="agent/chat-5v54"]')).not.toBeNull()
    expect(panel.querySelector('[data-panel-pull-request-slot]')?.textContent).toContain('283')
    // The files that machine counted, as "+5 −1", and the worktree it names.
    expect(panel.querySelector('[aria-label^="3 files added, 2 updated, 1 removed"]')).not.toBeNull()
    expect(panel.querySelector('[data-panel-branch]')?.getAttribute('aria-label')).toContain('in a worktree')
    // Its Git and its changes are asked of that machine's own server, so each
    // row opens them there.
    const row = (name: string) =>
      [...panel.querySelectorAll('[data-panel-row]')].find((item) => item.textContent?.startsWith(name))
    for (const name of ['Branch', 'Changes']) expect(row(name)?.getAttribute('data-panel-row'), name).toBe('action')
  } finally {
    await chat.unmount()
  }
})

test('a conversation on a paired machine renders in the chat view and is driven from here', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    expect(chat.followed).toEqual([key])
    expect(chat.host.textContent).toContain('Why does the upload test flake?')
    expect(chat.host.textContent).toContain('Let me run it.')
    // No header line above the transcript repeats the agent and the machine:
    // the tab and the panel say them (owner, 2026-10-08).
    expect(chat.host.textContent).not.toContain('· On mac-mini')

    // An approval is answered there, and no rule that would outlive
    // the conversation is offered.
    expect(chat.host.textContent).not.toMatch(/always/i)
    await chat.act(async () => chat.button('Allow once')!.click())
    expect(chat.far['conversation.resolveApproval']).toHaveBeenCalledWith({
      key: ref,
      requestId: 'approval-1',
      decision: 'once',
    })

    // Neither the model nor the permission preset of a conversation over
    // there is this machine's to pick. The "+" is drawn because the machine
    // lists this chat as taking images, which go over with the message; a
    // chat that does not take them draws none (below).
    expect(chat.host.querySelector('[data-composer-options]')).not.toBeNull()
    // The panel's head names the machine the chat runs on; this computer has
    // no checkout of it, so no branch and no counts.
    const machine = chat.host.querySelector('[data-work-home] [data-panel-machine]')
    expect(machine?.textContent).toContain('mac-mini')
    expect(chat.host.querySelector('[data-work-home] [data-panel-branch]')).toBeNull()
    expect(chat.host.querySelector('[data-work-home] [data-diff-stat-pill]')).toBeNull()
    // A turn's changes can be read, but its files are on the other machine's
    // disk, and this machine does not say it reverts them itself, so nothing
    // offers to.
    expect(chat.host.textContent).toContain('1 file changed')
    expect(chat.host.textContent).not.toContain('Revert to before this turn')
    // Its tree is listed, but the diff window and the editor open this disk's files.
    expect(chat.host.querySelector('[aria-label^="src/upload.ts, modified"]')).not.toBeNull()
    expect(chat.host.querySelector('[aria-label="Open diff"]')).toBeNull()
    expect(chat.host.querySelector('[aria-label="Open src/upload.ts"]')).toBeNull()
    // A machine whose list does not name the preset in force gets no switcher:
    // a picker showing a guess would be worse than none.
    expect(chat.host.textContent).not.toContain('Bypass permissions')
    expect(chat.host.textContent).not.toContain('CLI default')
  } finally {
    await chat.unmount()
  }
})

test('a chat that New chat just started takes the keyboard, and the words typed before it was drawn', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    const { openChatView } = await import('./mountedChatViews')
    const { carryKeyboardToStartedChat } = await import('./startedChatKeyboard')
    const box = chat.host.querySelector<HTMLElement>('[data-composer-field] .cm-content')!
    const press = (key: string) =>
      chat.document.body.dispatchEvent(
        new (chat.document.defaultView as unknown as typeof globalThis).KeyboardEvent('keydown', {
          key,
          bubbles: true,
        }),
      )
    // The approval that this chat opens on is answered, so nothing in it holds the focus.
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) })
    })
    await chat.act(async () => (chat.document.activeElement as HTMLElement | null)?.blur())
    expect(openChatView('local-workspace')?.isFocused()).toBe(false)
    await chat.act(async () => {
      const keyboard = carryKeyboardToStartedChat()
      for (const key of ['a', 'n', 'd', ' ', 'm', 'e']) press(key)
      keyboard.openedAs('local-workspace')
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(box.textContent).toBe('and me')
    expect(chat.document.activeElement).toBe(box)
  } finally {
    await chat.unmount()
  }
})

test('an approval over there can be allowed for the rest of the conversation, never for good', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) })
      chat.emit({
        type: 'event',
        event: event('approval_requested', {
          turnId: 'a',
          requestId: 'approval-2',
          action: 'Bash',
          summary: 'git status',
          input: { command: 'git status' },
          // The folder the request runs in on that machine.
          cwd: '/Users/dev/project',
        }),
      })
    })
    await chat.act(async () =>
      chat.host.querySelector<HTMLButtonElement>('button[aria-label="Remember permission"]')!.click(),
    )
    const rows = Array.from(chat.document.querySelectorAll<HTMLElement>('[data-menu-item="true"]'))
    expect(rows.map((row) => row.textContent?.trim())).toEqual(['Allow "git status …" for this conversation'])
    await chat.act(async () => rows[0]!.click())
    expect(chat.far['conversation.resolveApproval']).toHaveBeenCalledWith({
      key: ref,
      requestId: 'approval-2',
      decision: 'conversation',
    })
  } finally {
    await chat.unmount()
  }
})

test('a machine that saves the rule offers "always allow" in its workspace, and the rule is saved there', async () => {
  const chat = await mountRemote({ access: 'operate', permanentApprovals: true })
  try {
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) })
      chat.emit({
        type: 'event',
        event: event('approval_requested', {
          turnId: 'a',
          requestId: 'approval-2',
          action: 'Bash',
          summary: 'git status',
          input: { command: 'git status' },
          cwd: '/Users/dev/project',
        }),
      })
    })
    await chat.act(async () =>
      chat.host.querySelector<HTMLButtonElement>('button[aria-label="Remember permission"]')!.click(),
    )
    const rows = Array.from(chat.document.querySelectorAll<HTMLElement>('[data-menu-item="true"]'))
    expect(rows).toHaveLength(2)
    expect(rows[1]!.textContent).toContain('workspace')
    await chat.act(async () => rows[1]!.click())
    expect(chat.far['conversation.resolveApproval']).toHaveBeenCalledWith({
      key: ref,
      requestId: 'approval-2',
      decision: 'always',
    })
  } finally {
    await chat.unmount()
  }
})

test('a send goes to the machine that holds the conversation, with no session started here', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await chat.act(async () => chat.button('Deny')!.click())
    expect(chat.far['conversation.resolveApproval']).toHaveBeenCalledWith({
      key: ref,
      requestId: 'approval-1',
      decision: 'deny',
    })
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) }),
    )
    // The turn still runs, so a send queues, and goes when it ends.
    await chat.act(async () => chat.type('Try it with --runInBand'))
    await chat.act(async () => chat.enter())
    expect(chat.host.querySelector('[aria-label="Queued message"]')).not.toBeNull()
    expect(pendingUserMessages().size, 'a queued message moves no row until it leaves').toBe(0)
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) })
    })
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: 'Try it with --runInBand',
      localTurnId: expect.any(String),
    })
    // The chat's row moves up the sidebar as it leaves, before that machine's list says so.
    expect([...pendingUserMessages().values()].map((message) => [message.route, message.chatId])).toEqual([
      ['tailnet:connection', key.workspaceId],
    ])
    // Its bubble shows at once, under the id the send carried, as a local chat's does.
    const { localTurnId } = chat.far['conversation.send'].mock.calls[0]![0]
    expect(chat.host.textContent?.match(/Try it with --runInBand/g) ?? []).toHaveLength(1)
    // The machine's own `user_message` echoes that id and takes the bubble's place: one message, not two.
    await chat.act(async () =>
      chat.emit({
        type: 'event',
        event: event('user_message', { turnId: 'b', text: 'Try it with --runInBand', localTurnId }),
      }),
    )
    expect(chat.host.textContent?.match(/Try it with --runInBand/g) ?? []).toHaveLength(1)
    expect(chat.studio.calls.map((call) => call.method)).not.toContain('session.start')
  } finally {
    resetPendingChatChanges()
    await chat.unmount()
  }
})

test('a message queued for a machine that holds its own queue is handed to it at once, and shown from what it holds', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) }),
    )
    await chat.act(async () => chat.type('Try it with --runInBand'))
    await chat.act(async () => chat.enter())
    // Handed over now, mid-turn, so it goes even if this machine sleeps.
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: 'Try it with --runInBand',
      queue: true,
    })
    expect(chat.draft()).toBe('')
    await chat.act(async () =>
      chat.emit({
        type: 'queued',
        messages: [{ id: 'sm-1', text: 'Try it with --runInBand', createdAt: 1_700_000_000_000 }],
      }),
    )
    const row = chat.host.querySelector('[aria-label="Queued message"]')
    expect(row?.textContent).toContain('Try it with --runInBand')
    // The turn ending here sends nothing from here: that machine sends it.
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) })
      chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) })
    })
    expect(chat.far['conversation.send']).toHaveBeenCalledTimes(1)
    // A click on it takes it back from there into this composer.
    await chat.act(async () => chat.button('Try it with --runInBand')!.click())
    expect(chat.far['conversation.cancelQueued']).toHaveBeenCalledExactlyOnceWith({ key: ref, queuedId: 'sm-1' })
    expect(chat.draft()).toBe('Try it with --runInBand')
    await chat.act(async () => chat.emit({ type: 'queued', messages: [] }))
    expect(chat.host.querySelector('[aria-label="Queued message"]')).toBeNull()
  } finally {
    await chat.unmount()
  }
})

/** Mounts a chat whose turn runs on (its card answered), with a message the machine holds for its end. */
async function holdingMessage(options: { steerSends: boolean }) {
  const chat = await mountRemote({
    access: 'operate',
    queuedSends: true,
    steerSends: options.steerSends,
    capabilities: { ...thread.capabilities!, steer: options.steerSends },
  })
  await chat.act(async () =>
    chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) }),
  )
  await chat.act(async () => chat.type('Keep the print styles square'))
  await chat.act(async () => chat.enter())
  expect(chat.far['conversation.send']).toHaveBeenLastCalledWith({
    key: ref,
    message: 'Keep the print styles square',
    queue: true,
  })
  await chat.act(async () =>
    chat.emit({
      type: 'queued',
      messages: [{ id: 'sm-1', text: 'Keep the print styles square', createdAt: 1_700_000_000_000 }],
    }),
  )
  return chat
}

test('Send now on a message the machine holds is asked of that machine, and the turn is not stopped from here', async () => {
  const chat = await holdingMessage({ steerSends: true })
  try {
    await chat.act(async () => chat.button('Send now')!.click())
    expect(chat.far['conversation.sendQueuedNow']).toHaveBeenCalledExactlyOnceWith({ key: ref, queuedId: 'sm-1' })
    expect(chat.far['conversation.cancelQueued']).not.toHaveBeenCalled()
    expect(chat.far['conversation.interrupt']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test('a steer that machine refuses busy is sent again quietly, never told as a lost connection', async () => {
  const chat = await mountRemote({
    access: 'operate',
    steerSends: true,
    capabilities: { ...thread.capabilities!, steer: true },
  })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) }),
    )
    await chat.act(async () => chat.type('Keep the print styles square'))
    await chat.act(async () => chat.enter())
    chat.far['conversation.send'].mockImplementationOnce(() => {
      throw new StudioError('busy', 'Another message is already being sent.', 10)
    })
    await chat.act(async () => chat.button('Send now')!.click())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 300)))
    const steers = chat.far['conversation.send'].mock.calls.filter(([asked]) => (asked as { steer?: boolean }).steer)
    expect(steers, 'refused once, then taken').toHaveLength(2)
    expect(chat.host.textContent).not.toContain('lost its connection')
    expect(chat.host.textContent).not.toContain('Another message is already being sent.')
    expect(chat.host.querySelector('[aria-label="Queued message"]')).toBeNull()
  } finally {
    await chat.unmount()
  }
})

test('Primary+Enter with nothing typed steers in the message the machine holds', async () => {
  const chat = await holdingMessage({ steerSends: true })
  try {
    await chat.act(async () =>
      chat.composer().dispatchEvent(
        new chat.document.defaultView!.KeyboardEvent('keydown', {
          key: 'Enter',
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    )
    expect(chat.far['conversation.sendQueuedNow']).toHaveBeenCalledExactlyOnceWith({ key: ref, queuedId: 'sm-1' })
    expect(chat.far['conversation.cancelQueued']).not.toHaveBeenCalled()
    expect(chat.far['conversation.interrupt']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test('a held message that could not be sent now is left to that machine, and the turn is not stopped', async () => {
  const chat = await holdingMessage({ steerSends: true })
  chat.far['conversation.sendQueuedNow'].mockImplementationOnce(() =>
    refused('conflict', 'That message is already being sent.'),
  )
  try {
    await chat.act(async () => chat.button('Send now')!.click())
    expect(chat.far['conversation.send']).toHaveBeenCalledTimes(1)
    expect(chat.far['conversation.interrupt']).not.toHaveBeenCalled()
    expect(chat.host.textContent).toContain('That message is already being sent.')
  } finally {
    await chat.unmount()
  }
})

test('several held messages are a row each, and one is moved, removed or, as a command, never steered', async () => {
  const chat = await holdingMessage({ steerSends: true })
  try {
    const at = 1_700_000_000_000
    await chat.act(async () =>
      chat.emit({
        type: 'queued',
        messages: [
          { id: 'sm-1', text: 'First', createdAt: at },
          { id: 'sm-2', text: '/compact', createdAt: at + 1, command: true },
          { id: 'sm-3', text: 'Last', createdAt: at + 2 },
        ],
      }),
    )
    const rows = () => [...chat.host.querySelectorAll<HTMLElement>('[aria-label="Queued message"]')]
    const buttons = (row: HTMLElement) => [...row.querySelectorAll('button')].map((button) => button.textContent)
    expect(rows().map((row) => buttons(row).slice(0, 2))).toEqual([
      ['First', 'Send now'],
      ['/compact', 'Stop and send'],
      ['Last', 'Send now'],
    ])
    const up = new chat.document.defaultView!.KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true })
    await chat.act(async () => void chat.button('Last')!.dispatchEvent(up))
    expect(chat.far['conversation.moveQueued']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      queuedId: 'sm-3',
      beforeId: 'sm-2',
    })
    await chat.act(async () => rows()[0]!.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!.click())
    expect(chat.far['conversation.cancelQueued']).toHaveBeenCalledExactlyOnceWith({ key: ref, queuedId: 'sm-1' })
    expect(chat.draft(), 'let go of, not taken back').toBe('')
  } finally {
    await chat.unmount()
  }
})

test('two messages queued in a row are handed over one at a time, and one behind a refused one waits behind it here', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) }),
    )
    let refuse = () => undefined as void
    chat.far['conversation.send'].mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          refuse = () => reject(new StudioError('unavailable', 'This chat’s queue is full.'))
        }) as never,
    )
    for (const text of ['First', 'Second']) {
      await chat.act(async () => chat.type(text))
      await chat.act(async () => chat.enter())
    }
    expect(chat.far['conversation.send'], 'the second waits for the first').toHaveBeenCalledTimes(1)
    await chat.act(async () => refuse())
    const rows = [...chat.host.querySelectorAll('[aria-label="Queued message"]')].map((row) => row.textContent)
    expect(rows.map((text) => text?.replace(/Send now|Stop and send/u, ''))).toEqual(['First', 'Second'])
    expect(chat.far['conversation.send'], 'nor does it go ahead of it').toHaveBeenCalledTimes(1)
  } finally {
    await chat.act(async () => {
      for (const button of chat.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Remove"]')) button.click()
    })
    await chat.unmount()
  }
})

/** Queues `text` on a machine that then refuses it, once `leave` has run. */
async function refusedAfter(text: string, leave: (chat: Awaited<ReturnType<typeof mountRemote>>) => Promise<void>) {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  await chat.act(async () =>
    chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) }),
  )
  let refuse = () => undefined as void
  chat.far['conversation.send'].mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        refuse = () => reject(new StudioError('unavailable', 'This chat’s queue is full.'))
      }) as never,
  )
  await chat.act(async () => chat.type(text))
  await chat.act(async () => chat.enter())
  // The window outlives the view, though the harness takes its own away with it.
  const held = globalThis.window
  await leave(chat)
  const closed = globalThis.window === undefined
  if (closed) globalThis.window = held
  refuse()
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (closed) Reflect.deleteProperty(globalThis, 'window')
}

test('a queued message that its machine refuses after the chat was left is back in the composer when it is opened again', async () => {
  await refusedAfter('Check the logs too', (chat) => chat.unmount())
  const again = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    expect(again.draft()).toBe('Check the logs too')
    expect(await toastTitles()).toContain('Your queued message wasn’t sent')
    await again.act(async () => again.type(''))
  } finally {
    await again.unmount()
  }
})

test('one refused once the chat is open again waits in the queue of the view that is open', async () => {
  let again: Awaited<ReturnType<typeof mountRemote>> | null = null
  await refusedAfter('Check the logs too', async (chat) => {
    await chat.unmount()
    again = await mountRemote({ access: 'operate', queuedSends: true })
  })
  const open = again!
  try {
    await open.act(async () => undefined)
    expect(open.host.querySelector('[aria-label="Queued message"]')?.textContent).toContain('Check the logs too')
  } finally {
    await open.act(async () => open.host.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')?.click())
    await open.unmount()
  }
})

test('a message written while the machine still holds others goes behind them, though no turn runs', async () => {
  const chat = await holdingMessage({ steerSends: true })
  try {
    await chat.act(async () => chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) }))
    await chat.act(async () => chat.type('And then this'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith({ key: ref, message: 'And then this', queue: true })
  } finally {
    await chat.unmount()
  }
})

test('a machine that takes no steer offers Stop and send for the message it holds, and stops the turn itself', async () => {
  const chat = await holdingMessage({ steerSends: false })
  try {
    expect(chat.button('Send now')).toBeUndefined()
    await chat.act(async () => chat.button('Stop and send')!.click())
    expect(chat.far['conversation.sendQueuedNow']).toHaveBeenCalledExactlyOnceWith({ key: ref, queuedId: 'sm-1' })
    expect(chat.far['conversation.cancelQueued']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test('words sent while a request waits decline it, and the send says so; a command is queued', async () => {
  const chat = await mountRemote({
    access: 'operate',
    queuedSends: true,
    commands: [{ name: 'compact', description: 'Compact', source: 'cli' }],
  })
  try {
    expect(chat.button('Decline and send'), 'nothing is typed').toBeUndefined()
    await chat.act(async () => chat.type('/compact'))
    expect(chat.button('Decline and send')).toBeUndefined()
    await chat.act(async () => chat.type('Use the dry run first'))
    await chat.act(async () => chat.button('Decline and send')!.click())
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'Use the dry run first', steer: true, declines: 'approval-1' }),
    )
    expect(chat.draft()).toBe('')
  } finally {
    await chat.unmount()
  }
})

test('with several requests waiting, words decline the one that the dock shows', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    await chat.act(async () =>
      chat.emit({
        type: 'event',
        event: event('approval_requested', { requestId: 'approval-2', turnId: 'a', action: 'Bash', kind: 'tool' }),
      }),
    )
    await chat.act(async () => chat.host.querySelector<HTMLElement>('[aria-label="Next request"]')!.click())
    await chat.act(async () => chat.type('Not that one'))
    await chat.act(async () => chat.button('Decline and send')!.click())
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'Not that one', steer: true, declines: 'approval-2' }),
    )
  } finally {
    await chat.unmount()
  }
})

test('a machine that knows no such send is offered the ordinary queue while a request waits', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true, declineSends: false })
  try {
    await chat.act(async () => chat.type('Use the dry run first'))
    expect(chat.button('Decline and send')).toBeUndefined()
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: 'Use the dry run first',
      queue: true,
    })
  } finally {
    await chat.unmount()
  }
})

test('a queue that a Stop held back over there offers Resume here, and a new message goes straight in', async () => {
  const chat = await holdingMessage({ steerSends: true })
  try {
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('turn_failed', { turnId: 'a', reason: 'interrupted' }) })
      chat.emit({
        type: 'queued',
        messages: [{ id: 'sm-1', text: 'Keep the print styles square', createdAt: 1_700_000_000_000, onHold: true }],
      })
    })
    await chat.act(async () => chat.button('Resume')!.click())
    expect(chat.far['conversation.resumeQueued']).toHaveBeenCalledExactlyOnceWith({ key: ref })
    await chat.act(async () => chat.button('Send now')!.click())
    expect(chat.far['conversation.sendQueuedNow']).toHaveBeenCalledExactlyOnceWith({ key: ref, queuedId: 'sm-1' })
    await chat.act(async () => chat.type('Something else'))
    await chat.act(async () => chat.enter())
    const sent = chat.far['conversation.send'].mock.lastCall![0] as Record<string, unknown>
    expect(sent.message).toBe('Something else')
    expect(sent.queue, 'not behind the held one').toBeUndefined()
  } finally {
    await chat.unmount()
  }
})

test('a turn running in a chat over there has the Stop a local turn has, which stops it there', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    const stop = chat.host.querySelector<HTMLButtonElement>('button[aria-label="Stop responding"]')
    expect(stop).not.toBeNull()
    await chat.act(async () => stop!.click())
    expect(chat.far['conversation.interrupt']).toHaveBeenCalledOnce()
  } finally {
    await chat.unmount()
  }
})

/** Starts an agent in the turn the mounted chat is running, as that machine's events say. */
async function startAgent(chat: Awaited<ReturnType<typeof mountRemote>>) {
  await chat.act(async () =>
    chat.emit({
      type: 'event',
      event: event('tool_started', {
        turnId: 'a',
        toolUseId: 'toolu_agent',
        name: 'Agent',
        subagentLane: true,
        subagentType: 'general',
        input: { description: 'Restyle the boxes' },
      }),
    }),
  )
}
const agentStops = (chat: Awaited<ReturnType<typeof mountRemote>>) =>
  chat.host.querySelectorAll<HTMLButtonElement>('button[aria-label="Stop this agent"]')

test('an agent in a chat over there has a Stop of its own, which stops that agent and not the turn', async () => {
  const chat = await mountRemote({
    access: 'operate',
    stopSubagents: true,
    capabilities: { ...thread.capabilities!, stopSubagent: true },
  })
  try {
    await startAgent(chat)
    expect(agentStops(chat)).toHaveLength(1)
    await chat.act(async () => agentStops(chat)[0]!.click())
    expect(chat.far['conversation.stopSubagent']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      toolUseId: 'toolu_agent',
    })
    expect(chat.far['conversation.interrupt']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test("an agent at work in a chat over there has a Stop on its row in the panel's Subagents list, which stops it there", async () => {
  const chat = await mountRemote({
    access: 'operate',
    stopSubagents: true,
    capabilities: { ...thread.capabilities!, stopSubagent: true },
  })
  try {
    await startAgent(chat)
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 450)))
    const rowStop = chat.host.querySelector<HTMLButtonElement>(
      'section[aria-label="Subagents"] button[aria-label="Stop this agent"]',
    )
    expect(rowStop).not.toBeNull()
    await chat.act(async () => rowStop!.click())
    expect(chat.far['conversation.stopSubagent']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      toolUseId: 'toolu_agent',
    })
    expect(chat.far['conversation.interrupt']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test('no Stop on an agent where the machine cannot stop one by itself, or lists its chat as unable', async () => {
  for (const options of [
    { stopSubagents: false, capabilities: { ...thread.capabilities!, stopSubagent: true } },
    { stopSubagents: true, capabilities: { ...thread.capabilities!, stopSubagent: false } },
    { stopSubagents: true, capabilities: thread.capabilities },
  ]) {
    const chat = await mountRemote({ access: 'operate', ...options })
    try {
      await startAgent(chat)
      expect(chat.host.textContent).toContain('Restyle the boxes')
      expect(agentStops(chat)).toHaveLength(0)
    } finally {
      await chat.unmount()
    }
  }
})

// A chat over there, with an agent in it that finished, opened in the chat's place.
async function openFinishedAgent(options: Parameters<typeof mountRemote>[0]) {
  const chat = await mountRemote(options)
  await startAgent(chat)
  await chat.act(async () =>
    chat.emit({
      type: 'event',
      event: event('subagent_status', { toolUseId: 'toolu_agent', taskId: 'task-1', status: 'completed', endedAt: 2 }),
    }),
  )
  const card = Array.from(chat.host.querySelectorAll('button')).find((button) =>
    button.getAttribute('aria-label')?.endsWith('Open it'),
  )
  await chat.act(async () => card!.click())
  return chat
}

test('an agent in a chat over there opens in the chat’s place, and its box goes to that machine', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await openFinishedAgent({
    access: 'operate',
    messageSubagents: true,
    capabilities: { ...thread.capabilities!, messageSubagent: true },
  })
  try {
    expect(chat.host.querySelector('[data-subagent-header]')?.textContent).toContain('Restyle the boxes')
    expect(chat.host.querySelector('[data-subagent-blocked]')).toBeNull()
    expect(chat.host.querySelector('[data-lane-composer]')).not.toBeNull()
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})

/** Opens a running agent of a chat over there in the chat's place. */
async function openRunningAgent() {
  const chat = await mountRemote({
    access: 'operate',
    messageSubagents: true,
    stopSubagents: true,
    capabilities: { ...thread.capabilities!, messageSubagent: true, stopSubagent: true },
  })
  await startAgent(chat)
  await chat.act(async () =>
    chat.emit({
      type: 'event',
      event: event('subagent_status', { toolUseId: 'toolu_agent', taskId: 'task-1', status: 'running' }),
    }),
  )
  const card = Array.from(chat.host.querySelectorAll('button')).find((button) =>
    button.getAttribute('aria-label')?.endsWith('Open it'),
  )
  await chat.act(async () => card!.click())
  return chat
}

const colourQuestion = (more: Record<string, unknown>) => ({
  turnId: 'a',
  requestId: 'colour',
  kind: 'question',
  summary: 'Which colour?',
  questions: [
    {
      question: 'Which colour?',
      header: 'Colour',
      options: [
        { label: 'Blue', description: 'As the sea' },
        { label: 'Red', description: '' },
      ],
      multiSelect: false,
    },
  ],
  ...more,
})

test('a question over there is asked in the conversation, and words sent skip it', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    await chat.act(async () => {
      chat.emit({
        type: 'event',
        event: event('approval_resolved', { turnId: 'a', requestId: 'approval-1', approved: true }),
      })
      chat.emit({ type: 'event', event: event('approval_requested', colourQuestion({})) })
    })
    const card = chat.host.querySelector('[role="log"] [data-transcript-question]')
    expect(card?.textContent).toContain('Which colour?')
    expect(chat.host.querySelector('[data-chat-composer]')?.className.split(' ')).not.toContain('hidden')
    expect(chat.host.querySelector('button[aria-label="Stop responding"]')).not.toBeNull()
    await chat.act(async () => chat.type('Neither, stop painting'))
    await chat.act(async () => chat.button('Skip and send')!.click())
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'Neither, stop painting', steer: true, declines: 'colour' }),
    )
  } finally {
    await chat.unmount()
  }
})

test('with two questions waiting, words skip the one that the card shows', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    await chat.act(async () => {
      chat.emit({
        type: 'event',
        event: event('approval_resolved', { turnId: 'a', requestId: 'approval-1', approved: true }),
      })
      chat.emit({ type: 'event', event: event('approval_requested', colourQuestion({})) })
      chat.emit({ type: 'event', event: event('approval_requested', colourQuestion({ requestId: 'second' })) })
    })
    await chat.act(async () =>
      chat.host.querySelector<HTMLElement>('[data-transcript-question] [aria-label="Next request"]')!.click(),
    )
    await chat.act(async () => chat.type('Neither'))
    await chat.act(async () => chat.button('Skip and send')!.click())
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'Neither', steer: true, declines: 'second' }),
    )
  } finally {
    await chat.unmount()
  }
})

test('a question that the agent did not wait for is not skipped by a message', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    await chat.act(async () => {
      chat.emit({
        type: 'event',
        event: event('approval_resolved', { turnId: 'a', requestId: 'approval-1', approved: true }),
      })
      chat.emit({ type: 'event', event: event('approval_requested', colourQuestion({ blocking: false })) })
    })
    expect(chat.host.querySelector('[data-transcript-question]')).not.toBeNull()
    await chat.act(async () => chat.type('Also check the docs'))
    expect(chat.button('Skip and send')).toBeUndefined()
    // A draft outlives its chat, so the next test would open with these words.
    await chat.act(async () => chat.type(''))
  } finally {
    await chat.unmount()
  }
})

test('a running agent over there with a question waiting keeps its box and its Stop, and words skip the question', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await openRunningAgent()
  await chat.act(async () =>
    chat.emit({
      type: 'event',
      event: event('approval_requested', colourQuestion({ requestId: 'agent-question', originAgentId: 'task-1' })),
    }),
  )
  // An opened agent reads its chat a few times a second, not on every event.
  await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 450)))
  try {
    const box = chat.host.querySelector('[data-lane-composer]')
    expect(box?.querySelector('button[aria-label="Stop this agent"]')).not.toBeNull()
    expect(box?.textContent).toContain('Send a message to skip the question')
    expect(chat.host.querySelector('[role="log"] [data-transcript-question]')?.textContent).toContain('Which colour?')
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})

test('a running agent over there, opened, has its Stop in its box beside Send, where a chat’s Stop is', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await mountRemote({
    access: 'operate',
    messageSubagents: true,
    stopSubagents: true,
    capabilities: { ...thread.capabilities!, messageSubagent: true, stopSubagent: true },
  })
  await startAgent(chat)
  await chat.act(async () =>
    chat.emit({
      type: 'event',
      event: event('subagent_status', { toolUseId: 'toolu_agent', taskId: 'task-1', status: 'running' }),
    }),
  )
  const card = Array.from(chat.host.querySelectorAll('button')).find((button) =>
    button.getAttribute('aria-label')?.endsWith('Open it'),
  )
  await chat.act(async () => card!.click())
  try {
    const box = chat.host.querySelector('[data-lane-composer]')
    expect(box).not.toBeNull()
    expect(chat.host.querySelector('[data-subagent-header] button[aria-label="Stop this agent"]')).toBeNull()
    const stop = box!.querySelector<HTMLButtonElement>('button[aria-label="Stop this agent"]')
    expect(stop).not.toBeNull()
    await chat.act(async () => stop!.click())
    expect(chat.far['conversation.stopSubagent']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      toolUseId: 'toolu_agent',
    })
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})

test('a message an agent over there did not take is said in the warning area above its box, not as a card of its own', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await openFinishedAgent({
    access: 'operate',
    messageSubagents: true,
    capabilities: { ...thread.capabilities!, messageSubagent: true },
  })
  try {
    chat.far['conversation.messageSubagent'].mockImplementationOnce(() => {
      throw new StudioError('unavailable', 'mac-mini is offline.')
    })
    await chat.sendInTopBox('Use the shorter name')
    await until(chat, () => chat.host.querySelector('[data-tray-warning-area]') !== null)
    const area = chat.host.querySelector('[data-tray-warning-area]')!
    expect(area.closest('[data-composer-tray]')).not.toBeNull()
    expect(area.textContent).toContain('Couldn’t send your message. Try again.')
    expect(area.textContent).toContain('mac-mini is offline.')
    // One warning area, and no notice card of its own beside the box.
    expect(chat.host.querySelectorAll('[data-tray-warning-area]')).toHaveLength(1)
    expect(chat.host.querySelector('[data-lane-composer]')?.previousElementSibling?.matches('[role="alert"]')).not.toBe(
      true,
    )
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})

test.each([
  ['a machine without the capability', { messageSubagents: false }, 'to message a subagent from here.'],
  [
    'a chat whose provider cannot',
    { messageSubagents: true, messageSubagent: false },
    'can’t pass messages to a subagent.',
  ],
])('%s gets the bar and no box, and it leads back to the chat', async (_name, facts, words) => {
  const { messageSubagent, ...rest } = facts as { messageSubagents: boolean; messageSubagent?: boolean }
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await openFinishedAgent({
    access: 'operate',
    ...rest,
    capabilities: { ...thread.capabilities!, messageSubagent: messageSubagent ?? true },
  })
  try {
    expect(chat.host.querySelector('[data-lane-composer]')).toBeNull()
    const bar = chat.host.querySelector('[data-subagent-blocked]')
    expect(bar?.textContent).toContain(words)
    await chat.act(async () => bar!.querySelector('button')!.click())
    expect(chat.host.querySelector('[data-subagent-header]')).toBeNull()
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})

test('a pairing that may only follow sees no Stop on an agent', async () => {
  const chat = await mountRemote({
    access: 'read',
    stopSubagents: true,
    capabilities: { ...thread.capabilities!, stopSubagent: true },
  })
  try {
    await startAgent(chat)
    expect(agentStops(chat)).toHaveLength(0)
  } finally {
    await chat.unmount()
  }
})

/** What the composer's "+" offers, by each row's words. */
async function optionsMenu(chat: Awaited<ReturnType<typeof mountRemote>>): Promise<string[]> {
  const plus = chat.host.querySelector<HTMLButtonElement>('button[aria-label="Options"]')
  expect(plus, 'the composer has its "+"').not.toBeNull()
  await chat.act(async () => plus!.click())
  return Array.from(document.querySelectorAll<HTMLElement>('[data-menu-item="true"]')).map(
    (row) => row.textContent?.trim() ?? '',
  )
}

test('a chat over there offers that machine\'s skills from the "+", where it takes them with a message', async () => {
  const takes = await mountRemote({ access: 'operate', sendSkills: true })
  try {
    expect((await optionsMenu(takes)).some((row) => row.startsWith('Skills'))).toBe(true)
  } finally {
    await takes.unmount()
  }
  // A machine that takes no attached skills still runs its CLI's own, which
  // go in as text: the row opens the Skills card there too.
  const older = await mountRemote({ access: 'operate', sendSkills: false })
  try {
    expect((await optionsMenu(older)).some((row) => row.startsWith('Skills'))).toBe(true)
  } finally {
    await older.unmount()
  }
})

const FAR_SKILLS = [
  { name: 'review-pr', description: 'Review a pull request over there', source: 'custom' as const },
  { name: 'github:file-pr', description: 'Open a pull request that leads with the problem', source: 'skill' as const },
]

test("a chat over there has the Skills button: its card lists that machine's skills once opened, and a pick goes in the box", async () => {
  const chat = await mountRemote({ access: 'operate', sendSkills: true, commands: FAR_SKILLS })
  try {
    await settleTurn(chat)
    const pill = chat.host.querySelector<HTMLButtonElement>('[data-chat-skills-button]')
    expect(pill, 'the pill is there before anything is asked').not.toBeNull()
    expect(pill!.getAttribute('aria-label')).toBe('Skills')
    expect(chat.far['conversation.listCommands'], 'nothing is asked as the chat opens').not.toHaveBeenCalled()
    await chat.act(async () => pill!.click())
    await settleSearch(chat)
    expect(chat.far['conversation.listCommands']).toHaveBeenCalledWith({ key: ref })
    const rows = () =>
      Array.from(chat.host.querySelectorAll<HTMLElement>('[data-chat-skill]')).map((row) => row.dataset.chatSkill)
    // The CLI's skill over there, and the skill that machine's app installed
    // that its CLI has not listed; a command that is not a skill is not here.
    expect(rows()).toEqual(['systematic-debugging', 'github:file-pr'])
    expect(chat.host.querySelector('[data-chat-skills-button]')!.getAttribute('aria-label')).toBe(
      'Skills, 2 this chat can use',
    )
    // Adding installs on this machine, so a chat over there is not offered it.
    expect(chat.host.querySelector('[data-chat-pill-card]')?.textContent).not.toContain('Add skills')
    await chat.act(async () => chat.host.querySelector<HTMLElement>('[data-chat-skill="github:file-pr"]')!.click())
    expect(chat.host.querySelector('[data-chat-skills-card]'), 'a pick closes the card').toBeNull()
    expect(chat.composer().textContent).toBe('/github:file-pr ')
    await chat.act(async () => chat.type('/github:file-pr fix the flaky test'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: ref, message: '/github:file-pr fix the flaky test' }),
    )
  } finally {
    await chat.unmount()
  }
})

test('a chat over there draws each skill with the plugin artwork that machine found for it', async () => {
  const chat = await mountRemote({
    access: 'operate',
    sendSkills: true,
    commands: [{ ...FAR_SKILLS[1], pluginArtwork: { logo: 'https://example.com/github.png' } }],
    extensions: {
      skills: [
        {
          id: 'systematic-debugging',
          name: 'systematic-debugging',
          source: 'custom',
          harnesses: [],
          installState: 'installed',
          pluginArtwork: { icon: '🛰️' },
        },
      ],
      servers: [],
    },
  })
  try {
    await settleTurn(chat)
    await chat.act(async () => chat.host.querySelector<HTMLButtonElement>('[data-chat-skills-button]')!.click())
    await settleSearch(chat)
    // The CLI's plugin skill wears the picture the far machine put on its command.
    const filePr = chat.host.querySelector('[data-chat-skill="github:file-pr"]')!
    expect(filePr.querySelector('[data-skill-glyph]')).toBeNull()
    expect(filePr.querySelector('img')?.getAttribute('src')).toBe('https://example.com/github.png')
    // The installed skill it has not listed wears the glyph that machine's inventory carries.
    const debugging = chat.host.querySelector('[data-chat-skill="systematic-debugging"]')!
    expect(debugging.querySelector('[data-skill-glyph]')).toBeNull()
    expect(debugging.textContent).toContain('🛰️')
  } finally {
    await chat.unmount()
  }
})

test('the "+" menu\'s Skills row opens the same card as the Skills button in a chat over there', async () => {
  const chat = await mountRemote({ access: 'operate', sendSkills: true, commands: FAR_SKILLS })
  try {
    await settleTurn(chat)
    await optionsMenu(chat)
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-menu-item="true"]')).find((item) =>
      item.textContent?.startsWith('Skills'),
    )
    await chat.act(async () => row!.click())
    await settleSearch(chat)
    expect(chat.host.querySelector('[data-chat-skills-card]')).not.toBeNull()
    expect(chat.host.querySelector('[data-chat-skills-button]')!.getAttribute('aria-expanded')).toBe('true')
  } finally {
    await chat.unmount()
  }
})

test('a pairing that may only follow has no Skills button', async () => {
  const chat = await mountRemote({ access: 'read', commands: FAR_SKILLS })
  try {
    await settleTurn(chat)
    expect(chat.host.querySelector('[data-chat-skills-button]')).toBeNull()
  } finally {
    await chat.unmount()
  }
})

test.each([false, true])(
  'a dog bot\'s box is a plain message box, the "+" and the send alone (bot: %s)',
  async (bot) => {
    const chat = await mountRemote({
      access: 'operate',
      resident: bot ? { face: { name: 'Biscuit', look: LOOK }, foot: null, keepsKeys: false } : null,
      sendSkills: true,
      agentReads: allAgentReads,
      capabilities: ableChat,
      commands: FAR_SKILLS,
      extensions: {
        skills: [],
        servers: [{ id: 'github', transport: 'http', scope: 'session', status: 'connected', toolCount: 0, tools: [] }],
      },
    })
    try {
      await settleTurn(chat)
      await chat.act(async () =>
        chat.emit({ type: 'event', event: event('usage_updated', { contextWindow: 200_000, contextUsed: 76_000 }) }),
      )
      const shown = (selector: string) => chat.host.querySelector(selector) !== null
      // An ordinary chat has them all, so the same reads finding none in a bot's say something.
      expect(shown('[data-chat-skills-button]')).toBe(!bot)
      expect(shown('[data-composer-context]')).toBe(!bot)
      expect(shown('[aria-label^="Engine:"]')).toBe(!bot)
      expect(shown('[data-chat-mcp-button]')).toBe(!bot)
    } finally {
      await chat.unmount()
    }
  },
)

test('a chat over there opens the same sliding "+" menu, and Escape closes it back onto the "+"', async () => {
  const chat = await mountRemote({ access: 'operate', sendSkills: true })
  try {
    await optionsMenu(chat)
    const surface = chat.document.querySelector<HTMLElement>('[role="menu"][aria-label="Options"]')
    const page = surface?.querySelector<HTMLElement>('[data-sliding-menu-page="root"][data-active="true"]')
    expect(page, "the rows are the sliding menu's first page").not.toBeNull()
    expect(page!.contains(chat.document.activeElement), 'focus is on the page in view').toBe(true)
    await chat.act(async () => {
      chat.document.activeElement!.dispatchEvent(
        new chat.document.defaultView!.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
    })
    expect(chat.document.querySelector('[role="menu"][aria-label="Options"]')).toBeNull()
    expect(chat.document.activeElement?.getAttribute('aria-label')).toBe('Options')
  } finally {
    await chat.unmount()
  }
})

test('the "+" in a chat over there sets the project\'s knowledge base on that machine, by its folder there', async () => {
  const chat = await mountRemote({ access: 'operate', knowledgeBase: 'served' })
  try {
    const rows = () =>
      Array.from(
        chat.document.querySelectorAll<HTMLButtonElement>(
          '[data-sliding-menu-page][data-active="true"] [data-menu-item="true"]',
        ),
      )
    const click = async (text: string) => {
      const found = rows().find((row) => row.textContent?.includes(text))
      expect(found, `a row "${text}"`).toBeTruthy()
      await chat.act(async () => found!.click())
      await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    }
    // The chat's folder there comes with what that machine holds.
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    await optionsMenu(chat)
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    await click('Knowledge base')
    await click('MCP server')
    await click('docs-search')
    const asked = chat.studio.calls.filter((call) => call.method.startsWith('knowledgeBase.'))
    // Read as the chat opens (its Knowledge pill) and as the menu opens, set, then read again.
    expect(asked.map((call) => call.method)).toEqual([
      'knowledgeBase.get',
      'knowledgeBase.get',
      'knowledgeBase.set',
      'knowledgeBase.get',
    ])
    expect(asked[2]?.params).toMatchObject({
      folder: '/Users/dev/studio',
      choice: { kind: 'mcp', serverId: 'docs-search' },
    })
  } finally {
    await chat.unmount()
  }
})

test('a chat over there shows the Knowledge pill for its project there, and its card names the folder there', async () => {
  const chat = await mountRemote({
    access: 'read',
    knowledgeBase: 'served',
    knowledgeBaseThere: { kind: 'folder', path: '/Users/dev/notes/studio-knowledge' },
  })
  try {
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    const asked = chat.studio.calls.filter((call) => call.method === 'knowledgeBase.get')
    expect(asked[0]?.params).toMatchObject({ folder: '/Users/dev/studio' })
    const pill = chat.document.querySelector<HTMLButtonElement>('[data-chat-pill="knowledge"]')
    expect(pill?.getAttribute('aria-label')).toBe('Knowledge base: ~/notes/studio-knowledge')
    await chat.act(async () => pill!.click())
    const card = chat.document.querySelector<HTMLElement>('[data-chat-pill-card]')
    expect(card?.querySelector('[data-knowledge-location]')?.textContent).toBe('~/notes/studio-knowledge')
  } finally {
    await chat.unmount()
  }
})

test("a dog bot's chat offers no knowledge base and shows no Knowledge pill, since the bot is never given one", async () => {
  const chat = await mountRemote({
    access: 'operate',
    knowledgeBase: 'served',
    knowledgeBaseThere: { kind: 'folder', path: '/Users/dev/notes/studio-knowledge' },
    resident: { face: { name: 'Biscuit', look: LOOK }, foot: null, keepsKeys: false },
  })
  try {
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(chat.document.querySelector('[data-chat-pill="knowledge"]')).toBeNull()
    await optionsMenu(chat)
    expect(chat.document.querySelector('[data-composer-knowledge="true"]')).toBeNull()
    expect(chat.studio.calls.filter((call) => call.method.startsWith('knowledgeBase.'))).toEqual([])
  } finally {
    await chat.unmount()
  }
})

test('a chat over there whose project has no knowledge base there, or whose machine predates them, has no Knowledge pill', async () => {
  for (const knowledgeBase of ['served', 'outdated'] as const) {
    const chat = await mountRemote({ access: 'operate', knowledgeBase })
    try {
      await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
      expect(chat.document.querySelector('[data-chat-pill="knowledge"]')).toBeNull()
    } finally {
      await chat.unmount()
    }
  }
})

test('a chat over there whose machine predates knowledge bases says so on the page, and offers no kind', async () => {
  const chat = await mountRemote({ access: 'operate', knowledgeBase: 'outdated' })
  try {
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    await optionsMenu(chat)
    const knowledge = Array.from(chat.document.querySelectorAll<HTMLButtonElement>('[data-composer-knowledge="true"]'))
    expect(knowledge).toHaveLength(1)
    await chat.act(async () => knowledge[0]!.click())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    const page = chat.document.querySelector<HTMLElement>('[data-sliding-menu-page="knowledge"]')
    expect(page?.textContent).toContain("mac-mini can't keep a knowledge base yet. Update BuildDog there.")
    const kinds = Array.from(page!.querySelectorAll<HTMLButtonElement>('[data-knowledge-kind]'))
    expect(kinds.map((row) => row.disabled)).toEqual([true, true, true])
  } finally {
    await chat.unmount()
  }
})

/** The chat's cache went cold long ago, with the whole conversation to re-read. */
async function coldCache(chat: Awaited<ReturnType<typeof mountRemote>>) {
  await settleTurn(chat)
  await chat.act(async () => {
    chat.emit({
      type: 'event',
      event: event('usage_updated', { promptCache: { ttl: '5m', cached: true, recacheTokens: 221_000 } }),
    })
  })
}
const handoffButton = (chat: Awaited<ReturnType<typeof mountRemote>>) =>
  Array.from(chat.host.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === 'Handoff',
  )

test('a cold chat over there offers Handoff, which that machine carries out', async () => {
  const chat = await mountRemote({
    access: 'operate',
    handoff: true,
    capabilities: { ...thread.capabilities!, handoff: true },
  })
  try {
    await coldCache(chat)
    const button = handoffButton(chat)
    expect(button, 'the cache notice leads with Handoff').toBeDefined()
    await chat.act(async () => button!.click())
    expect(chat.far['conversation.handoff']).toHaveBeenCalledExactlyOnceWith({ key: ref })
  } finally {
    await chat.unmount()
  }
})

const allAgentReads = { fork: true, sideQuestions: true, contextBreakdown: true }
const ableChat = { ...thread.capabilities!, fork: true, sideQuestion: true, contextBreakdown: true }

test('Fork from here on a chat over there forks it there, by its ids there', async () => {
  const chat = await mountRemote({ access: 'operate', agentReads: allAgentReads, capabilities: ableChat })
  try {
    await settleTurn(chat)
    const forks = Array.from(chat.host.querySelectorAll('button')).filter(
      (button) => button.textContent?.trim() === 'Fork from here',
    )
    expect(forks.length, 'offered on the replies and the messages').toBeGreaterThan(0)
    await chat.act(async () => forks.at(-1)!.click())
    expect(chat.far['conversation.fork']).toHaveBeenCalledOnce()
    const [asked] = chat.far['conversation.fork'].mock.calls[0]!
    expect(asked).toEqual({ key: ref, side: 'assistant', turnId: 'a', newAgentId: expect.any(String) })
    expect(String(asked.newAgentId)).toMatch(/^conversation-claude-agent-/)
  } finally {
    await chat.unmount()
  }
})

test('no Handoff where the machine cannot hand a chat off, lists its chat as unable, or the pairing only follows', async () => {
  for (const options of [
    { access: 'operate' as const, handoff: false, capabilities: { ...thread.capabilities!, handoff: true } },
    { access: 'operate' as const, handoff: true, capabilities: { ...thread.capabilities!, handoff: false } },
    { access: 'operate' as const, handoff: true, capabilities: thread.capabilities },
    { access: 'read' as const, handoff: true, capabilities: { ...thread.capabilities!, handoff: true } },
  ]) {
    const chat = await mountRemote(options)
    try {
      await coldCache(chat)
      expect(handoffButton(chat)).toBeUndefined()
    } finally {
      await chat.unmount()
    }
  }
})

test('/btw in a chat over there is asked of its agent there, and the chat is sent nothing', async () => {
  const chat = await mountRemote({ access: 'operate', agentReads: allAgentReads, capabilities: ableChat })
  try {
    await chat.act(async () => chat.type('/btw which file flakes?'))
    await chat.act(async () => chat.enter())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(chat.far['conversation.askSideQuestion']).toHaveBeenCalledOnce()
    expect(chat.far['conversation.askSideQuestion'].mock.calls[0]![0]).toMatchObject({
      key: ref,
      question: 'which file flakes?',
    })
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()
    expect(chat.document.body.textContent).toContain('In src/upload.test.ts.')
  } finally {
    await chat.unmount()
  }
})

test("the ring of a chat over there opens what fills its window, read from that machine's agent", async () => {
  const chat = await mountRemote({ access: 'operate', agentReads: allAgentReads, capabilities: ableChat })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('usage_updated', { contextWindow: 200_000, contextUsed: 76_000 }) }),
    )
    const ring = () => chat.host.querySelector<HTMLButtonElement>('[data-composer-context]')!
    await chat.act(async () => ring().click())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(chat.far['conversation.contextBreakdown']).toHaveBeenCalledExactlyOnceWith({ key: ref })
    const panel = chat.document.querySelector('[data-context-breakdown]')
    // The MCP tools row opens to the servers the reading names.
    const mcp = [...(panel?.querySelectorAll('[data-context-category] button[aria-expanded]') ?? [])].find((button) =>
      button.textContent?.startsWith('MCP tools'),
    ) as HTMLButtonElement | undefined
    await chat.act(async () => mcp!.click())
    expect(panel?.querySelector('[data-context-mcp-server="linear"]')?.textContent).toContain('linear')
  } finally {
    await chat.unmount()
  }
})

test('none of the three where the machine does not take them, or lists its chat as unable', async () => {
  for (const options of [
    { agentReads: {}, capabilities: ableChat },
    { agentReads: allAgentReads, capabilities: thread.capabilities },
  ]) {
    const chat = await mountRemote({ access: 'operate', ...options })
    try {
      await settleTurn(chat)
      expect(chat.button('Fork from here')).toBeUndefined()
      await chat.act(async () =>
        chat.emit({ type: 'event', event: event('usage_updated', { contextWindow: 200_000, contextUsed: 76_000 }) }),
      )
      await chat.act(async () => chat.host.querySelector<HTMLButtonElement>('[data-composer-context]')?.click())
      expect(chat.far['conversation.contextBreakdown']).not.toHaveBeenCalled()
      await chat.act(async () => chat.type('/btw which file flakes?'))
      await chat.act(async () => chat.enter())
      expect(chat.far['conversation.askSideQuestion']).not.toHaveBeenCalled()
    } finally {
      await chat.unmount()
    }
  }
})

/** Settles the turn the mounted chat is waiting on, so a send goes at once rather than queueing. */
async function settleTurn(chat: Awaited<ReturnType<typeof mountRemote>>) {
  await chat.act(async () => {
    chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) })
    chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) })
  })
}

const dialog = (chat: Awaited<ReturnType<typeof mountRemote>>) =>
  chat.document.querySelector<HTMLElement>('[role="dialog"]')
const dialogButton = (chat: Awaited<ReturnType<typeof mountRemote>>, label: string) =>
  Array.from(dialog(chat)?.querySelectorAll('button') ?? []).find((item) => item.textContent?.trim() === label)
const buttons = (chat: Awaited<ReturnType<typeof mountRemote>>, label: string) =>
  Array.from(chat.host.querySelectorAll('button')).filter((item) => item.textContent?.trim() === label)
/** Waits out the reads a click starts before its dialog opens. */
async function settle(chat: Awaited<ReturnType<typeof mountRemote>>) {
  for (let i = 0; i < 5; i++) await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}

/** The rows of the "+" menu, opened and closed again; none where there is no "+". */
async function plusRows(chat: Awaited<ReturnType<typeof mountRemote>>): Promise<string[]> {
  const plus = chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')
  if (!plus) return []
  await chat.act(async () => plus.click())
  const rows = Array.from(chat.document.querySelectorAll<HTMLElement>('[role="menu"] [data-menu-item="true"]')).map(
    (row) => row.textContent?.trim() ?? '',
  )
  await chat.act(async () => plus.click())
  return rows
}

const chatAction = (chat: Awaited<ReturnType<typeof mountRemote>>, id: string) =>
  chat.document.querySelector<HTMLButtonElement>(`[data-chat-actions-menu] [data-chat-action="${id}"]`)

test('the "+" of a chat over there has its This chat group, and each action runs on that machine', async () => {
  const chat = await mountRemote({
    access: 'operate',
    handoff: true,
    rewind: true,
    agentReads: allAgentReads,
    capabilities: { ...ableChat, handoff: true, rewind: true },
  })
  try {
    await settleTurn(chat)
    const plus = chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')!
    await chat.act(async () => plus.click())
    const group = Array.from(
      chat.document.querySelectorAll<HTMLElement>('[data-chat-actions-menu] [data-chat-action]'),
    ).map((row) => row.dataset.chatAction)
    expect(group).toEqual(['compact', 'handoff', 'fork', 'rewind', 'all'])
    // Hand off is one click, carried out over there.
    await chat.act(async () => chatAction(chat, 'handoff')!.click())
    expect(chat.far['conversation.handoff']).toHaveBeenCalledExactlyOnceWith({ key: ref })
    // Fork from… slides to the person's messages; one forks before it, over there.
    await chat.act(async () => plus.click())
    await chat.act(async () => chatAction(chat, 'fork')!.click())
    const messages = chat.document.querySelectorAll<HTMLElement>(
      '[data-chat-action-page="fork"] [data-chat-action-message]',
    )
    expect(messages.length).toBeGreaterThan(0)
    const seq = Number(messages[0]!.dataset.chatActionMessage)
    await chat.act(async () => messages[0]!.click())
    await settle(chat)
    expect(chat.far['conversation.fork']).toHaveBeenCalledOnce()
    expect(chat.far['conversation.fork'].mock.calls[0]![0]).toMatchObject({ key: ref, side: 'user', turnSeq: seq })
    // Rewind to… asks, then takes the chat back over there.
    await chat.act(async () => plus.click())
    await chat.act(async () => chatAction(chat, 'rewind')!.click())
    const rewindTo = chat.document.querySelector<HTMLElement>(
      '[data-chat-action-page="rewind"] [data-chat-action-message]',
    )!
    await chat.act(async () => rewindTo.click())
    await settle(chat)
    await chat.act(async () => dialogButton(chat, 'Rewind')!.click())
    await settle(chat)
    expect(chat.far['conversation.rewind']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      turnSeq: Number(rewindTo.dataset.chatActionMessage),
    })
    // The message is back in the box, as Edit from here leaves it. Cleared, so
    // the chat's kept draft does not carry into the next test.
    expect(chat.draft()).toBe('Why does the upload test flake?')
    await chat.act(async () => chat.type(''))
  } finally {
    await chat.unmount()
  }
})

test('the Actions card of a chat over there lists what its agent has there', async () => {
  const chat = await mountRemote({ access: 'operate', agentReads: allAgentReads, capabilities: ableChat })
  try {
    await settleTurn(chat)
    const plus = chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')!
    await chat.act(async () => plus.click())
    await chat.act(async () => chatAction(chat, 'all')!.click())
    const rows = Array.from(chat.host.querySelectorAll<HTMLElement>('[data-chat-action-row]')).map(
      (row) => row.dataset.chatActionRow,
    )
    // The machine forks and answers side questions, but neither hands off nor rewinds this chat.
    expect(rows).toEqual(['compact', 'fork', 'sideQuestion'])
  } finally {
    await chat.unmount()
  }
})

test('a chat over there that this pairing may only follow has no This chat group', async () => {
  const chat = await mountRemote({ access: 'read', agentReads: allAgentReads, capabilities: ableChat })
  try {
    await settleTurn(chat)
    expect(chat.document.querySelector('[data-chat-actions-menu]')).toBeNull()
    const rows = await plusRows(chat)
    expect(rows.some((row) => row.startsWith('Compact') || row.startsWith('Fork from'))).toBe(false)
  } finally {
    await chat.unmount()
  }
})

test('Edit from here on a chat over there takes it back over there, and restores its files there when asked', async () => {
  const chat = await mountRemote({
    access: 'operate',
    rewind: true,
    checkpointRevert: true,
    capabilities: { ...thread.capabilities!, rewind: true },
  })
  try {
    await settleTurn(chat)
    // Each message offers it; the first is the one whose turn kept a checkpoint.
    expect(buttons(chat, 'Edit from here')).toHaveLength(2)
    await chat.act(async () => buttons(chat, 'Edit from here')[0]!.click())
    await settle(chat)
    // The files a restore would put back are listed by that machine first.
    const preview = chat.far['conversation.revert'].mock.calls[0]![0]
    expect(preview).toEqual({ key: ref, turnSeq: expect.any(Number) })
    const restore = dialog(chat)!.querySelector<HTMLElement>('[role="checkbox"], input[type="checkbox"]')!
    expect(dialog(chat)!.textContent).toContain('Also restore 1 file to before this message')
    await chat.act(async () => restore.click())
    expect(dialog(chat)!.textContent).toContain('src/upload.ts')
    await chat.act(async () => dialogButton(chat, 'Edit from here')!.click())
    await settle(chat)
    expect(chat.far['conversation.rewind']).toHaveBeenCalledExactlyOnceWith({ key: ref, turnSeq: preview.turnSeq })
    expect(chat.far['conversation.revert']).toHaveBeenLastCalledWith({
      key: ref,
      turnSeq: preview.turnSeq,
      confirmed: true,
      files: ['src/upload.ts'],
    })
    // The message is back in the composer, to be edited and sent again.
    expect(chat.draft()).toBe('Bump the timeout')
  } finally {
    await chat.unmount()
  }
})

test('Edit from here over there leaves the files alone where that machine does not restore them', async () => {
  const chat = await mountRemote({
    access: 'operate',
    rewind: true,
    capabilities: { ...thread.capabilities!, rewind: true },
  })
  try {
    await settleTurn(chat)
    await chat.act(async () => buttons(chat, 'Edit from here')[0]!.click())
    await settle(chat)
    expect(chat.far['conversation.revert']).not.toHaveBeenCalled()
    expect(dialog(chat)!.textContent).not.toContain('Also restore')
    await chat.act(async () => dialogButton(chat, 'Edit from here')!.click())
    await settle(chat)
    expect(chat.far['conversation.rewind']).toHaveBeenCalledOnce()
    expect(chat.far['conversation.revert']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test('no Edit from here where the machine cannot go back, lists its chat as unable, or the pairing may only follow', async () => {
  for (const options of [
    { access: 'operate' as const, rewind: false, capabilities: { ...thread.capabilities!, rewind: true } },
    { access: 'operate' as const, rewind: true, capabilities: { ...thread.capabilities!, rewind: false } },
    { access: 'operate' as const, rewind: true, capabilities: thread.capabilities },
    { access: 'read' as const, rewind: true, capabilities: { ...thread.capabilities!, rewind: true } },
  ]) {
    const chat = await mountRemote(options)
    try {
      await settleTurn(chat)
      expect(chat.host.textContent).toContain('Bump the timeout')
      expect(buttons(chat, 'Edit from here')).toHaveLength(0)
    } finally {
      await chat.unmount()
    }
  }
})

test('a turn over there is reverted by that machine, and files that moved are shown again before it acts', async () => {
  const chat = await mountRemote({ access: 'operate', checkpointRevert: true })
  try {
    await settleTurn(chat)
    chat.far['conversation.revert']
      .mockImplementationOnce(() => ({
        ok: true,
        files: [{ path: 'src/upload.ts', status: 'modified', addedLines: 1, removedLines: 1, binary: false }],
        reverted: false,
      }))
      .mockImplementationOnce(() => ({
        ok: false,
        message: 'The files changed since you saw this list. Check the new list and confirm again.',
        changed: true,
      }))
      .mockImplementationOnce(() => ({
        ok: true,
        files: [
          { path: 'src/upload.ts', status: 'modified', addedLines: 1, removedLines: 1, binary: false },
          { path: 'src/retry.ts', status: 'added', addedLines: 4, removedLines: 0, binary: false },
        ],
        reverted: false,
      }))
    const revert = buttons(chat, 'Revert to before this turn')
    expect(revert.length).toBeGreaterThan(0)
    await chat.act(async () => revert[0]!.click())
    await settle(chat)
    expect(dialog(chat)!.textContent).toContain('src/upload.ts')
    await chat.act(async () => dialogButton(chat, 'Revert files')!.click())
    await settle(chat)
    // The list moved over there: the new one is shown, with why.
    expect(dialog(chat)!.textContent).toContain(
      'The files changed since you saw this list. Check the new list and confirm again.',
    )
    expect(dialog(chat)!.textContent).toContain('src/retry.ts')
    await chat.act(async () => dialogButton(chat, 'Revert files')!.click())
    await settle(chat)
    const turnSeq = chat.far['conversation.revert'].mock.calls[0]![0].turnSeq
    expect(chat.far['conversation.revert'].mock.calls.map(([input]) => input)).toEqual([
      { key: ref, turnSeq },
      { key: ref, turnSeq, confirmed: true, files: ['src/upload.ts'] },
      { key: ref, turnSeq },
      { key: ref, turnSeq, confirmed: true, files: ['src/upload.ts', 'src/retry.ts'] },
    ])
    expect(dialog(chat)).toBeNull()
  } finally {
    await chat.unmount()
  }
})

test('a turn over there with nothing left to put back says so and asks nothing', async () => {
  const chat = await mountRemote({ access: 'operate', checkpointRevert: true })
  try {
    await settleTurn(chat)
    chat.far['conversation.revert'].mockImplementationOnce(() => ({ ok: true, files: [], reverted: false }))
    await chat.act(async () => buttons(chat, 'Revert to before this turn')[0]!.click())
    await settle(chat)
    expect(dialog(chat)).toBeNull()
    expect(await toastTitles()).toContain('Nothing to revert')
    expect(chat.far['conversation.revert']).toHaveBeenCalledOnce()
  } finally {
    await chat.unmount()
  }
})

test('a pairing that may only follow sees no Revert, even where the machine reverts', async () => {
  const chat = await mountRemote({ access: 'read', checkpointRevert: true })
  try {
    await settleTurn(chat)
    expect(chat.host.textContent).toContain('1 file changed')
    expect(buttons(chat, 'Revert to before this turn')).toHaveLength(0)
  } finally {
    await chat.unmount()
  }
})

/** A drop of files from the system, each with its path on this disk. */
function dropFiles(
  chat: Awaited<ReturnType<typeof mountRemote>>,
  files: Array<{ name: string; type: string; path?: string }>,
) {
  const dropped = files.map((file) => new File(['x'], file.name, { type: file.type }))
  const paths = new Map(dropped.map((file, index) => [file, files[index]!.path]))
  // A browser tab's files have none, and the tab has its own way to hold one.
  if (files.some((file) => file.path !== undefined))
    Object.assign(chat.api, {
      getPathForFile: (file: File) => paths.get(file) ?? '',
      attachFile: (file: File) => paths.get(file) ?? '',
    })
  const drop = new chat.document.defaultView!.MouseEvent('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(drop, 'dataTransfer', {
    value: {
      types: ['Files'],
      items: dropped.map((file) => ({ kind: 'file', getAsFile: () => file })),
      files: dropped,
      getData: () => '',
    },
  })
  chat.composer().dispatchEvent(drop)
  return drop
}

test('an image dropped on a chat over there that takes images is attached, and goes up with the message', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await settleTurn(chat)
    let drop: Event | undefined
    await chat.act(async () => {
      drop = dropFiles(chat, [{ name: 'shot.png', type: 'image/png', path: '/Users/dev/Desktop/shot.png' }])
    })
    expect(drop!.defaultPrevented, 'the drop is claimed, not handed to the field').toBe(true)
    expect(chat.composer().textContent, 'the path is not typed into the message').not.toContain('/Users/dev')
    expect(chat.host.querySelector('[aria-label="Remove shot.png"]'), 'the image waits in the composer').not.toBeNull()
    await chat.act(async () => chat.type('What is wrong here?'))
    await chat.act(async () => chat.enter())
    // The picture goes up first, on the same connection, and the send names it.
    expect(chat.far['uploads.begin']).toHaveBeenCalledExactlyOnceWith({
      mediaType: 'image/png',
      byteLength: 8,
      name: 'shot.png',
    })
    expect(chat.far['uploads.append']).toHaveBeenCalledExactlyOnceWith({
      uploadId: 'upload-1',
      offset: 0,
      dataBase64: 'iVBORw0KGgo=',
    })
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: 'What is wrong here?',
      uploadIds: ['upload-1'],
      localTurnId: expect.any(String),
    })
  } finally {
    await chat.unmount()
  }
})

test('a Stop takes back a message whose picture is still going up, and Resume sends it after the held ones', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true, queuedAttachments: true })
  const held = { id: 'sm-1', text: 'First', createdAt: 1_700_000_000_000 }
  try {
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) })
      chat.emit({ type: 'queued', messages: [held] })
    })
    let uploaded = () => undefined as void
    chat.far['uploads.append'].mockImplementationOnce(
      () => new Promise((resolve) => (uploaded = () => resolve({ received: 8 }))) as never,
    )
    await chat.act(async () => {
      dropFiles(chat, [{ name: 'shot.png', type: 'image/png', path: '/Users/dev/Desktop/shot.png' }])
    })
    await chat.act(async () => chat.type('With a picture'))
    await chat.act(async () => chat.enter())
    await chat.act(async () =>
      chat.host.querySelector<HTMLButtonElement>('button[aria-label="Stop responding"]')!.click(),
    )
    expect(chat.far['conversation.interrupt']).toHaveBeenCalledTimes(1)
    await chat.act(async () => {
      chat.emit({ type: 'queued', messages: [{ ...held, onHold: true }] })
      chat.emit({ type: 'event', event: event('turn_failed', { turnId: 'a', reason: 'interrupted' }) })
    })
    await chat.act(async () => uploaded())
    expect(chat.far['conversation.send'], 'nothing goes after the Stop').not.toHaveBeenCalled()
    expect(chat.far['uploads.discard']).toHaveBeenCalledExactlyOnceWith({ uploadIds: ['upload-1'] })
    const rows = [...chat.host.querySelectorAll('[aria-label="Queued message"]')].map((row) => row.textContent)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain('First')
    expect(rows[1]).toContain('With a picture')
    await chat.act(async () => chat.button('Resume')!.click())
    expect(chat.far['conversation.resumeQueued']).toHaveBeenCalledTimes(1)
    await chat.act(async () => chat.emit({ type: 'queued', messages: [held] }))
    expect(chat.far['conversation.send'], 'behind the one written before it').not.toHaveBeenCalled()
    await chat.act(async () => chat.emit({ type: 'queued', messages: [] }))
    expect(chat.far['conversation.send']).toHaveBeenCalledTimes(1)
    expect(chat.far['conversation.send'].mock.lastCall![0]).toMatchObject({
      message: 'With a picture',
      uploadIds: ['upload-2'],
    })
  } finally {
    await chat.unmount()
  }
})

test('a message with a picture queued for a machine that holds it whole goes over at once, and nothing waits here', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true, queuedAttachments: true })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) }),
    )
    await chat.act(async () => {
      dropFiles(chat, [{ name: 'shot.png', type: 'image/png', path: '/Users/dev/Desktop/shot.png' }])
    })
    await chat.act(async () => chat.type('And this one'))
    await chat.act(async () => chat.enter())
    expect(chat.far['uploads.begin']).toHaveBeenCalledExactlyOnceWith({
      mediaType: 'image/png',
      byteLength: 8,
      name: 'shot.png',
    })
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: 'And this one',
      queue: true,
      uploadIds: ['upload-1'],
    })
    expect(chat.draft()).toBe('')
    expect(chat.host.querySelector('[aria-label="Remove shot.png"]'), 'the picture left the composer').toBeNull()
    await chat.act(async () =>
      chat.emit({
        type: 'queued',
        messages: [
          { id: 'sm-1', text: 'And this one', createdAt: 1_700_000_000_000, images: ['shot.png'], skills: ['review'] },
        ],
      }),
    )
    const row = chat.host.querySelector('[aria-label="Queued message"]')
    expect(row?.textContent).toContain('1 picture, 1 skill')
    // The turn ending sends nothing from here.
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) })
      chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) })
    })
    expect(chat.far['conversation.send']).toHaveBeenCalledTimes(1)
    // A click on it brings back the words and the skill, and says the picture did not come.
    await chat.act(async () => chat.host.querySelector<HTMLButtonElement>('button[aria-label^="Edit: "]')!.click())
    expect(chat.far['conversation.cancelQueued']).toHaveBeenCalledExactlyOnceWith({ key: ref, queuedId: 'sm-1' })
    expect(chat.draft()).toBe('And this one')
    expect(chat.host.textContent).toContain("Couldn't restore 1 picture from mac-mini. Attach them again to send.")
  } finally {
    await chat.unmount()
  }
})

test('a message with a picture waits here for a machine that holds words only', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) }),
    )
    await chat.act(async () => {
      dropFiles(chat, [{ name: 'shot.png', type: 'image/png', path: '/Users/dev/Desktop/shot.png' }])
    })
    await chat.act(async () => chat.type('And this one'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()
    expect(chat.host.querySelector('[aria-label="Queued message"]')?.textContent).toContain('And this one')
  } finally {
    await chat.unmount()
  }
})

test('Send now on a held message carrying a picture leaves it whole on the machine that sends it', async () => {
  const chat = await mountRemote({
    access: 'operate',
    queuedSends: true,
    queuedAttachments: true,
    steerSends: true,
    capabilities: { ...thread.capabilities!, steer: true },
  })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) }),
    )
    await chat.act(async () =>
      chat.emit({
        type: 'queued',
        messages: [{ id: 'sm-1', text: 'Look', createdAt: 1_700_000_000_000, images: ['shot.png'] }],
      }),
    )
    await chat.act(async () => chat.button('Send now')!.click())
    expect(chat.far['conversation.cancelQueued']).not.toHaveBeenCalled()
    expect(chat.far['conversation.sendQueuedNow']).toHaveBeenCalledExactlyOnceWith({ key: ref, queuedId: 'sm-1' })
  } finally {
    await chat.unmount()
  }
})

test('a message the machine could not hold waits here without a word above the composer, and goes from here when the turn ends', async () => {
  const chat = await mountRemote({ access: 'operate', queuedSends: true })
  try {
    chat.far['conversation.send'].mockImplementationOnce(() => refused('unavailable', 'This chat’s queue is full.'))
    await chat.act(async () => chat.type('Try it with --runInBand'))
    await chat.act(async () => chat.enter())
    expect(chat.host.querySelector('[aria-label="Queued message"]')?.textContent).toContain('Try it with --runInBand')
    // The Queued row shows it waiting; no error is drawn for it.
    expect(chat.host.textContent).not.toContain('could not hold the message')
    expect(chat.host.querySelector('[role="alert"]')).toBeNull()
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) })
      chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) })
    })
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith({
      key: ref,
      message: 'Try it with --runInBand',
      localTurnId: expect.any(String),
    })
  } finally {
    await chat.unmount()
  }
})

test('a chat over there that does not take images offers none, and a dropped image is typed as its path', async () => {
  const chat = await mountRemote({ access: 'operate', capabilities: { ...thread.capabilities!, images: false } })
  try {
    await settleTurn(chat)
    // The "+" holds the chat's own actions (it compacts), but no way to attach.
    expect(await plusRows(chat)).not.toContain('Attach files')
    await chat.act(async () => {
      dropFiles(chat, [{ name: 'shot.png', type: 'image/png', path: '/Users/dev/Desktop/shot.png' }])
    })
    expect(chat.composer().textContent).toContain('/Users/dev/Desktop/shot.png')
    expect(chat.host.querySelector('[aria-label="Remove shot.png"]')).toBeNull()
  } finally {
    await chat.unmount()
  }
})

test('a chat at rest over there is read again once its first message is answered, to learn whether it takes images', async () => {
  const chat = await mountRemote({ access: 'operate', capabilities: null })
  try {
    await settleTurn(chat)
    expect(await plusRows(chat), 'a chat listed without a session offers no images').not.toContain('Attach files')
    const reads = chat.far['conversation.list'].mock.calls.length
    await chat.act(async () => chat.type('Wake up'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: 'Wake up',
      localTurnId: expect.any(String),
    })
    // Read again at least once: a slow machine can let another refresh in too.
    expect(chat.far['conversation.list'].mock.calls.length).toBeGreaterThan(reads)
  } finally {
    await chat.unmount()
  }
})

test('a pairing that may only follow sees the conversation with every action closed', async () => {
  const chat = await mountRemote({ access: 'read' })
  try {
    expect(chat.host.textContent).toContain('Let me run it.')
    expect(chat.host.textContent).toContain("View only: this pairing can't send messages to chats on mac-mini.")
    expect(chat.composer().getAttribute('contenteditable')).toBe('false')
    expect(chat.button('Deny')?.disabled).toBe(true)
    expect(chat.button('Allow once')?.disabled).toBe(true)
    expect(chat.host.querySelector('[aria-label="Stop responding"]')).toBeNull()
  } finally {
    await chat.unmount()
  }
})

// The chat's permissions are on the engine picker's trailing row, as a
// launch's are: opened through the engine chip when the picker is not open.
const permissionsChip = async (chat: Awaited<ReturnType<typeof mountRemote>>) => {
  const find = () =>
    Array.from(chat.document.querySelectorAll('button')).find((item) =>
      item.getAttribute('aria-label')?.startsWith('Permissions:'),
    )
  if (!find()) await chat.act(async () => engineChip(chat.host)!.click())
  return find()
}

/** Wait, in the pane's own time, until the permissions read `label`: a pick
 *  goes to the machine first, and the pill follows its answer. */
async function permissionsSettleOn(chat: Awaited<ReturnType<typeof mountRemote>>, label: string) {
  for (let tries = 0; tries < 200; tries++) {
    if ((await permissionsChip(chat))?.getAttribute('aria-label') === label) return
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
  }
  expect((await permissionsChip(chat))?.getAttribute('aria-label')).toBe(label)
}

test('a chat on a machine that runs only two presets dims the other two, and a pick goes to that machine', async () => {
  const chat = await mountRemote({ access: 'operate', permissionPreset: 'bypass' })
  try {
    // Bypass is a safeguard off: the engine chip says so while the picker
    // holding the permissions is closed.
    expect(engineChip(chat.host)?.getAttribute('aria-label')).toMatch(/— Permissions: Bypass permissions$/)
    expect(engineChip(chat.host)?.getAttribute('data-engine-warn')).toBe('true')
    // The permissions sit on the engine picker's trailing row.
    expect((await permissionsChip(chat))?.getAttribute('aria-label')).toBe('Permissions: Bypass permissions')
    const chip = await permissionsChip(chat)
    await chat.act(async () => chip!.click())
    const rows = Array.from(chat.document.querySelectorAll<HTMLButtonElement>('[data-preset-option="true"]'))
    expect(rows).toHaveLength(4)
    // An older machine reads Manual and Auto as Own settings, so neither is offered
    // as if it would hold, and each says why. Strictest first, Own settings last.
    expect(rows.map((row) => row.disabled)).toEqual([true, true, false, false])
    expect(rows[0]!.textContent).toContain('mac-mini needs a newer version of BuildDog for this.')
    await chat.act(async () => rows[3]!.click())
    expect(chat.far['conversation.setPermissionPreset']).toHaveBeenCalledExactlyOnceWith({ key: ref, preset: 'none' })
    await permissionsSettleOn(chat, 'Permissions: Own settings')
  } finally {
    await chat.unmount()
  }
})

test('a chat on a machine that runs all four presets offers them, and Auto goes to that machine', async () => {
  const chat = await mountRemote({ access: 'operate', permissionPreset: 'none', permissionModes: true })
  try {
    const chip = await permissionsChip(chat)
    await chat.act(async () => chip!.click())
    const rows = Array.from(chat.document.querySelectorAll<HTMLButtonElement>('[data-preset-option="true"]'))
    expect(rows.map((row) => row.disabled)).toEqual([false, false, false, false])
    await chat.act(async () => rows[1]!.click())
    expect(chat.far['conversation.setPermissionPreset']).toHaveBeenCalledExactlyOnceWith({ key: ref, preset: 'auto' })
    await permissionsSettleOn(chat, 'Permissions: Auto')
  } finally {
    await chat.unmount()
  }
})

test("a permission card's Allow and switch allows that request first, then moves the chat there", async () => {
  const chat = await mountRemote({ access: 'operate', permissionPreset: 'none', permissionModes: true })
  try {
    const order: string[] = []
    chat.far['conversation.resolveApproval'].mockImplementation(() => {
      order.push('allow')
      return {}
    })
    // Records the order, then answers as the machine does, which lists the change.
    const answer = chat.far['conversation.setPermissionPreset'].getMockImplementation()!
    chat.far['conversation.setPermissionPreset'].mockImplementation((asked) => {
      order.push('switch')
      return answer(asked)
    })
    const menu = Array.from(chat.host.querySelectorAll('button')).find(
      (item) => item.getAttribute('aria-label') === 'More ways to allow',
    )
    expect(menu).toBeDefined()
    await chat.act(async () => menu!.click())
    const row = (label: string) =>
      Array.from(chat.document.querySelectorAll('button')).find((item) => item.textContent?.trim() === label)
    // Looser than Own settings, and runnable there: Auto and Bypass.
    expect(row('Allow and switch to Auto')).toBeDefined()
    await chat.act(async () => row('Allow and switch to Bypass permissions')!.click())
    expect(chat.far['conversation.resolveApproval']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      requestId: 'approval-1',
      decision: 'once',
    })
    expect(chat.far['conversation.setPermissionPreset']).toHaveBeenCalledExactlyOnceWith({ key: ref, preset: 'bypass' })
    expect(order).toEqual(['allow', 'switch'])
    await permissionsSettleOn(chat, 'Permissions: Bypass permissions')
  } finally {
    await chat.unmount()
  }
})

test('a refused allow leaves the chat on the mode it was on', async () => {
  const chat = await mountRemote({ access: 'operate', permissionPreset: 'none', permissionModes: true })
  try {
    chat.far['conversation.resolveApproval'].mockImplementation(() =>
      refused('conflict', 'This request has already been answered.'),
    )
    const menu = Array.from(chat.host.querySelectorAll('button')).find(
      (item) => item.getAttribute('aria-label') === 'More ways to allow',
    )
    await chat.act(async () => menu!.click())
    const row = Array.from(chat.document.querySelectorAll('button')).find(
      (item) => item.textContent?.trim() === 'Allow and switch to Auto',
    )
    await chat.act(async () => row!.click())
    expect(chat.far['conversation.setPermissionPreset']).not.toHaveBeenCalled()
    expect(chat.host.textContent).toContain('This request has already been answered.')
    expect((await permissionsChip(chat))?.getAttribute('aria-label')).toBe('Permissions: Own settings')
  } finally {
    await chat.unmount()
  }
})

/** Opens the "+" menu's skills and MCP servers picker, on its MCP servers where `mcp`. */
async function openExtensions(chat: Awaited<ReturnType<typeof mountRemote>>, mcp = false) {
  const plus = chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')
  if (!plus) return false
  await chat.act(async () => plus.click())
  const row = Array.from(chat.document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) =>
    item.textContent?.includes('Skills, plugins'),
  )
  if (!row) return false
  await chat.act(async () => row.click())
  if (mcp) {
    const tab = Array.from(chat.document.querySelectorAll<HTMLElement>('button, [role="tab"], [role="radio"]')).find(
      (item) => item.textContent?.trim() === 'MCP servers',
    )
    await chat.act(async () => tab?.click())
  }
  return true
}

test('a chat over there that takes that machine\'s skills lists them in the "+" menu', async () => {
  const chat = await mountRemote({
    access: 'operate',
    sendSkills: true,
    extensions: {
      skills: [
        {
          id: 'review',
          name: 'review',
          description: 'Review a change',
          source: 'custom',
          harnesses: [],
          installState: 'installed',
        },
      ],
      servers: [],
    },
  })
  try {
    expect(await openExtensions(chat)).toBe(true)
    // Named by the chat, so that machine reads them where the chat runs.
    expect(chat.workspaceExtensions).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: key.workspaceId, agentId: key.agentId }),
      key.connectionId,
    )
    expect(chat.document.body.textContent).toContain('Review a change')
  } finally {
    await chat.unmount()
  }
})

// A server the machine lists for the chat's CLI there, failed when its chat last said.
const failedServer = { id: 'tracker', transport: 'http', scope: 'user', status: 'failed', error: 'timed out' }

test("a chat over there has the MCP button for that machine's servers, and clicking a connected one lists its tools", async () => {
  const github = {
    id: 'plugin:github:github',
    transport: 'http',
    scope: 'session',
    status: 'connected',
    toolCount: 2,
    tools: [
      { name: 'get_pull_request', description: 'Read a pull request', readOnly: true },
      { name: 'merge_pull_request', description: 'Merge a pull request', destructive: true },
    ],
  }
  const chat = await mountRemote({
    access: 'operate',
    sendSkills: true,
    mcpServerActions: true,
    capabilities: { ...thread.capabilities!, mcpServerActions: ['reconnect'] },
    extensions: { skills: [], servers: [failedServer, github] },
  })
  try {
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    const pill = chat.host.querySelector<HTMLButtonElement>('[data-chat-mcp-button]')
    // The failed server is not counted, but it needs the person, which the
    // button says in words and in the warning tone, as it does for a chat here.
    expect(pill?.getAttribute('aria-label')).toBe('MCP, 1 server connected, 1 needs attention')
    expect(pill?.dataset.attention).toBe('warn')
    await chat.act(async () => pill!.click())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    const servers = () =>
      Array.from(chat.host.querySelectorAll<HTMLElement>('[data-chat-mcp-server]')).map(
        (row) => row.dataset.chatMcpServer,
      )
    expect(servers()).toEqual(['plugin:github:github', 'tracker'])
    const tools = Array.from(chat.host.querySelectorAll<HTMLElement>('[data-chat-mcp-tool]'))
    expect(tools.map((row) => row.dataset.chatMcpTool)).toEqual(['get_pull_request', 'merge_pull_request'])
    expect(tools[0].textContent).toContain('read-only')
    expect(tools[1].textContent).toContain('destructive')
    // Servers arrive in plugins installed on this machine, so a chat over there is not offered Add a server.
    expect(chat.host.querySelector('[data-chat-pill-card]')?.textContent).not.toContain('Add a server')
    await chat.act(async () => chat.host.querySelector<HTMLElement>('[data-chat-mcp-server="tracker"]')!.click())
    const reads = chat.workspaceExtensions.mock.calls.length
    await chat.act(async () =>
      chat.host.querySelector<HTMLButtonElement>('[data-chat-mcp-action="reconnect"]')!.click(),
    )
    expect(chat.far['conversation.mcpServerAction']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      serverId: 'tracker',
      action: 'reconnect',
    })
    expect(chat.workspaceExtensions.mock.calls.length).toBeGreaterThan(reads)
  } finally {
    await chat.unmount()
  }
})

test("a chat over there in a worktree of its own shows the servers that machine reports for that worktree, not its project's folder", async () => {
  // The chat runs in a worktree apart from its workspace's folder, and its
  // CLI reports its servers under that worktree, so the read names the chat
  // and the machine answers for where it runs. The folder has no report.
  const linear = {
    id: 'linear',
    transport: 'http',
    scope: 'user',
    status: 'connected',
    toolCount: 1,
    tools: [{ name: 'list_issues', description: 'List issues', readOnly: true }],
  }
  const chat = await mountRemote({
    access: 'operate',
    sendSkills: true,
    extensions: { skills: [], servers: [] },
    worktreeExtensions: { skills: [], servers: [linear] },
  })
  try {
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(chat.workspaceExtensions).toHaveBeenCalledWith(
      { workspaceId: key.workspaceId, cli: 'claude-code', agentId: key.agentId },
      key.connectionId,
    )
    const pill = chat.host.querySelector<HTMLButtonElement>('[data-chat-mcp-button]')
    expect(pill?.getAttribute('aria-label')).toBe('MCP, 1 server connected')
    expect(pill?.dataset.attention).toBeUndefined()
    await chat.act(async () => pill!.click())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(
      Array.from(chat.host.querySelectorAll<HTMLElement>('[data-chat-mcp-tool]')).map((row) => row.dataset.chatMcpTool),
    ).toEqual(['list_issues'])
  } finally {
    await chat.unmount()
  }
})

test('a server that failed over there is retried from the card that "+" opens, there, and read again', async () => {
  const chat = await mountRemote({
    access: 'operate',
    sendSkills: true,
    mcpServerActions: true,
    capabilities: { ...thread.capabilities!, mcpServerActions: ['reconnect', 'enable', 'disable'] },
    extensions: { skills: [], servers: [failedServer] },
  })
  try {
    expect(await openExtensions(chat, true)).toBe(true)
    const reads = chat.workspaceExtensions.mock.calls.length
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    // "+" opens the Skills card, whose MCP servers link opens the MCP card.
    const reconnect = Array.from(chat.document.querySelectorAll('button')).find(
      (item) => item.textContent?.trim() === 'Try again',
    )
    expect(reconnect).toBeDefined()
    await chat.act(async () => reconnect!.click())
    expect(chat.far['conversation.mcpServerAction']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      serverId: 'tracker',
      action: 'reconnect',
    })
    expect(chat.workspaceExtensions.mock.calls.length).toBeGreaterThan(reads)
  } finally {
    await chat.unmount()
  }
})

test('a server over there is signed in to from here, and the address the browser ended on goes back to that machine', async () => {
  const chat = await mountRemote({
    access: 'operate',
    sendSkills: true,
    mcpServerActions: true,
    capabilities: { ...thread.capabilities!, mcpServerActions: ['reconnect', 'sign-in'] },
    extensions: { skills: [], servers: [{ ...failedServer, status: 'needs-auth', error: undefined }] },
  })
  const asked = chat.far['conversation.mcpServerAction']
  asked.mockImplementation(async () => ({ authUrl: 'https://auth.example.com/authorize', takesCallbackUrl: true }))
  const openExternal = vi.fn()
  Object.assign((chat.document.defaultView as unknown as { api: object }).api, { openExternal })
  try {
    expect(await openExtensions(chat, true)).toBe(true)
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    await chat.act(async () =>
      chat.document.querySelector<HTMLButtonElement>('[data-chat-mcp-action="sign-in"]')!.click(),
    )
    expect(openExternal).toHaveBeenCalledWith('https://auth.example.com/authorize')
    const form = chat.document.querySelector<HTMLFormElement>('[data-mcp-sign-in-finish]')!
    const box = form.querySelector('input')!
    const view = chat.document.defaultView!
    const address = 'http://localhost:4100/callback?code=abc&state=st-1'
    await chat.act(async () => {
      Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')!.set!.call(box, address)
      box.dispatchEvent(new view.Event('input', { bubbles: true }))
    })
    await chat.act(async () => {
      form.dispatchEvent(new view.Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(asked.mock.calls.map(([params]) => params)).toEqual([
      { key: ref, serverId: 'tracker', action: 'sign-in' },
      { key: ref, serverId: 'tracker', action: 'sign-in', callbackUrl: address },
    ])
    expect(chat.document.querySelector('[data-mcp-sign-in-finish]')).toBeNull()
  } finally {
    await chat.unmount()
  }
})

test('a sign-in over there that no pasted address can finish says so, and offers no box', async () => {
  const chat = await mountRemote({
    access: 'operate',
    sendSkills: true,
    mcpServerActions: true,
    capabilities: { ...thread.capabilities!, mcpServerActions: ['sign-in'] },
    extensions: { skills: [], servers: [{ ...failedServer, status: 'needs-auth', error: undefined }] },
  })
  chat.far['conversation.mcpServerAction'].mockImplementation(async () => ({
    authUrl: 'https://auth.example.com/authorize',
  }))
  Object.assign((chat.document.defaultView as unknown as { api: object }).api, { openExternal: vi.fn() })
  try {
    expect(await openExtensions(chat, true)).toBe(true)
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    await chat.act(async () =>
      chat.document.querySelector<HTMLButtonElement>('[data-chat-mcp-action="sign-in"]')!.click(),
    )
    expect(chat.document.querySelector('[data-mcp-sign-in-finish]')).toBeNull()
    expect(chat.document.body.textContent).toContain('sign in on the machine that runs this chat instead')
    expect(chat.document.body.textContent).not.toContain('Finish signing in from your browser.')
  } finally {
    await chat.unmount()
  }
})

test('no server action where the machine does not take one, or lists the chat as taking none', async () => {
  for (const options of [
    { mcpServerActions: false, capabilities: { ...thread.capabilities!, mcpServerActions: ['reconnect' as const] } },
    { mcpServerActions: true, capabilities: thread.capabilities },
  ]) {
    const chat = await mountRemote({
      access: 'operate',
      sendSkills: true,
      extensions: { skills: [], servers: [failedServer] },
      ...options,
    })
    try {
      expect(await openExtensions(chat, true)).toBe(true)
      expect(chat.document.body.textContent).toContain('tracker')
      const buttons = Array.from(chat.document.querySelectorAll('button'))
      expect(buttons.some((item) => item.textContent?.trim() === 'Reconnect')).toBe(false)
    } finally {
      await chat.unmount()
    }
  }
})

// From the palette, with the chat focused: the focused chat is the one restarted.
async function restartSession(chat: Awaited<ReturnType<typeof mountRemote>>) {
  const view = chat.document.defaultView!
  await chat.act(async () => {
    chat.composer().focus()
    view.dispatchEvent(new view.CustomEvent('builddog:panel-command', { detail: { id: 'chat.restartSession' } }))
  })
}

async function toastTitles() {
  const { useToastStore } = await import('../../../store/toastStore')
  return useToastStore.getState().toasts.map((toast) => toast.title)
}

test('Restart agent session on a chat over there is carried out by that machine once the turn is over', async () => {
  const chat = await mountRemote({ access: 'operate', restartSession: true })
  const { useToastStore } = await import('../../../store/toastStore')
  try {
    useToastStore.setState({ toasts: [] })
    // The turn still waits on its approval: refused here, as a local chat's is.
    await restartSession(chat)
    expect(chat.far['conversation.restartSession']).not.toHaveBeenCalled()
    expect(await toastTitles()).toContain('The agent is still working')
    await settleTurn(chat)
    await restartSession(chat)
    expect(chat.far['conversation.restartSession']).toHaveBeenCalledExactlyOnceWith({ key: ref })
    expect(await toastTitles()).toContain('Agent session restarted')
    expect(await toastTitles()).not.toContain('This chat runs on another machine')
  } finally {
    await chat.unmount()
  }
})

test('a machine that had no agent running, or cannot restart one from here, says so', async () => {
  const chat = await mountRemote({ access: 'operate', restartSession: true })
  const { useToastStore } = await import('../../../store/toastStore')
  try {
    await settleTurn(chat)
    useToastStore.setState({ toasts: [] })
    chat.far['conversation.restartSession'].mockReturnValueOnce({
      notice: 'This chat has no agent running. Your next message starts one.',
    })
    await restartSession(chat)
    expect(await toastTitles()).toEqual(['No agent session to restart'])
    useToastStore.setState({ toasts: [] })
    chat.far['conversation.restartSession'].mockImplementationOnce(() =>
      refused('unsupported_command', "mac-mini cannot restart a chat's agent from here yet."),
    )
    await restartSession(chat)
    expect(useToastStore.getState().toasts.map((toast) => [toast.title, toast.description])).toEqual([
      ['Couldn’t restart the agent session', "mac-mini cannot restart a chat's agent from here yet."],
    ])
  } finally {
    await chat.unmount()
  }
})

test('a machine that does not restart sessions is not asked, and the toast says to update it', async () => {
  const chat = await mountRemote({ access: 'operate', restartSession: false })
  const { useToastStore } = await import('../../../store/toastStore')
  try {
    await settleTurn(chat)
    useToastStore.setState({ toasts: [] })
    await restartSession(chat)
    expect(chat.far['conversation.restartSession']).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts.map((toast) => [toast.title, toast.description])).toEqual([
      ['This chat can’t be restarted from here', 'Update BuildDog on mac-mini to restart its chats.'],
    ])
  } finally {
    await chat.unmount()
  }
})

// Claude Code's own modes, as its manifest names them to the picker.
const claudeModes = [
  { id: 'manual', label: 'Manual', level: 'manual' },
  { id: 'acceptEdits', label: 'Accept edits', level: 'auto' },
  { id: 'auto', label: 'Auto', level: 'auto' },
  { id: 'bypass', label: 'Bypass permissions', level: 'bypass' },
  { id: 'none', label: 'Own settings', level: 'none' },
]

async function withClaudeModes(run: () => Promise<void>) {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  const before = useWorkspaceStore.getState().pluginCatalogEntries
  useWorkspaceStore.setState({ pluginCatalogEntries: [{ id: 'claude-code', permissionModes: claudeModes }] as never })
  try {
    await run()
  } finally {
    useWorkspaceStore.setState({ pluginCatalogEntries: before })
  }
}

test("a chat on a machine that runs its CLI's own modes offers them, and Accept edits goes to that machine", () =>
  withClaudeModes(async () => {
    const chat = await mountRemote({
      access: 'operate',
      permissionPreset: 'none',
      permissionModes: true,
      cliPermissionModes: true,
      capabilities: { ...thread.capabilities!, permissionModes: ['acceptEdits'] },
    })
    try {
      const chip = await permissionsChip(chat)
      await chat.act(async () => chip!.click())
      const row = Array.from(chat.document.querySelectorAll<HTMLButtonElement>('[data-preset-option="true"]')).find(
        (item) => item.textContent?.includes('Accept edits'),
      )
      expect(row).toBeDefined()
      await chat.act(async () => row!.click())
      expect(chat.far['conversation.setPermissionPreset']).toHaveBeenCalledExactlyOnceWith({
        key: ref,
        preset: 'auto',
        permissionMode: 'acceptEdits',
      })
      await permissionsSettleOn(chat, 'Permissions: Accept edits')
    } finally {
      await chat.unmount()
    }
  }))

test('a chat listed on a mode of its CLI shows that mode, and a machine that runs none of them offers none', () =>
  withClaudeModes(async () => {
    const on = await mountRemote({
      access: 'operate',
      permissionPreset: 'auto',
      permissionModes: true,
      cliPermissionModes: true,
      capabilities: { ...thread.capabilities!, permissionModes: ['acceptEdits'] },
      listed: { permissionMode: 'acceptEdits' },
    })
    try {
      expect((await permissionsChip(on))?.getAttribute('aria-label')).toBe('Permissions: Accept edits')
    } finally {
      await on.unmount()
    }
    const older = await mountRemote({
      access: 'operate',
      permissionPreset: 'auto',
      permissionModes: true,
      cliPermissionModes: false,
      capabilities: { ...thread.capabilities!, permissionModes: ['acceptEdits'] },
      listed: { permissionMode: 'acceptEdits' },
    })
    try {
      const chip = await permissionsChip(older)
      expect(chip?.getAttribute('aria-label')).toBe('Permissions: Auto')
      await older.act(async () => chip!.click())
      const rows = Array.from(older.document.querySelectorAll<HTMLButtonElement>('[data-preset-option="true"]'))
      expect(rows.some((item) => item.textContent?.includes('Accept edits'))).toBe(false)
    } finally {
      await older.unmount()
    }
  }))

test('a chat over there runs at the effort it lists, and /effort sets another there, not as a message', async () => {
  const chat = await mountRemote({
    access: 'operate',
    reasoningEffort: true,
    capabilities: { ...thread.capabilities!, reasoningEfforts: ['low', 'high'] },
    listed: { reasoningEffort: 'low' },
  })
  try {
    await settleTurn(chat)
    await chat.act(async () => chat.type('/effort high'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.setReasoningEffort']).toHaveBeenCalledExactlyOnceWith({ key: ref, effort: 'high' })
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()
    expect(chat.host.textContent).toContain('The new reasoning effort starts with your next message.')
  } finally {
    await chat.unmount()
  }
})

test('/effort alone steps on from the effort the machine lists the chat at', async () => {
  const chat = await mountRemote({
    access: 'operate',
    reasoningEffort: true,
    capabilities: { ...thread.capabilities!, reasoningEfforts: ['low', 'high'] },
    listed: { reasoningEffort: 'low' },
  })
  try {
    await settleTurn(chat)
    await chat.act(async () => chat.type('/effort'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.setReasoningEffort']).toHaveBeenCalledExactlyOnceWith({ key: ref, effort: 'high' })
  } finally {
    await chat.unmount()
  }
})

test('a machine that keeps no effort a change can reach is never asked to change one', async () => {
  const chat = await mountRemote({
    access: 'operate',
    reasoningEffort: false,
    capabilities: { ...thread.capabilities!, reasoningEfforts: ['low', 'high'] },
  })
  try {
    await settleTurn(chat)
    await chat.act(async () => chat.type('/effort high'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.setReasoningEffort']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

// The catalog the machine lists for the chat's CLI. This machine's own catalog
// for that CLI is empty here, so every model row the picker shows is the
// machine's.
const remoteModels: NonNullable<MeshConversation['models']> = {
  cli: 'claude-code',
  cliLabel: 'Claude Code',
  liveModelSwitch: true,
  options: [
    { id: 'opus', label: 'Opus' },
    { id: 'sonnet', label: 'Sonnet' },
  ],
}

const engineChip = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('button')).find((item) => item.getAttribute('aria-label')?.startsWith('Engine:'))

test("a chat on a machine that offers model switching lists that machine's models, and a pick goes to that machine", async () => {
  const chat = await mountRemote({ access: 'operate', models: remoteModels, modelSwitch: true })
  try {
    expect(engineChip(chat.host)?.textContent).toContain('Opus')
    await chat.act(async () => engineChip(chat.host)!.click())
    const rows = () => Array.from(chat.document.querySelectorAll<HTMLElement>('[data-model-row="true"]'))
    expect(rows().some((row) => row.textContent?.includes('Sonnet'))).toBe(true)
    const listReads = chat.far['conversation.list'].mock.calls.length
    await chat.act(async () =>
      rows()
        .find((row) => row.textContent?.includes('Sonnet'))!
        .click(),
    )
    expect(chat.far['conversation.setModel']).toHaveBeenCalledExactlyOnceWith({ key: ref, modelId: 'sonnet' })
    // The chip names the model the machine accepted, the machine is asked
    // again, and its word that the switch waits for the next turn is shown.
    expect(engineChip(chat.host)?.textContent).toContain('Sonnet')
    expect(chat.far['conversation.list'].mock.calls.length).toBeGreaterThan(listReads)
    expect(chat.host.textContent).toContain('The new model starts with your next message.')
  } finally {
    await chat.unmount()
  }
})

const railAgents = (document: Document) =>
  ['Claude Code', 'Codex', 'Plain'].filter((name) => document.querySelector(`button[aria-label="${name}"]`))

test("the picker offers that machine's other agents, says that one gets the conversation, and moves the chat to it", async () => {
  const chat = await mountRemote({ access: 'operate', models: remoteModels, modelSwitch: true, agentSwitch: true })
  try {
    await chat.act(async () => engineChip(chat.host)!.click())
    expect(railAgents(chat.document)).toEqual(['Claude Code', 'Codex'])
    const says = () => chat.document.body.textContent?.includes('gets this conversation with your next message')
    expect(says()).toBe(false)
    await chat.act(async () => chat.document.querySelector<HTMLElement>('button[aria-label="Codex"]')!.click())
    expect(says()).toBe(true)
    // One that names its own models is offered at its default, not at its terminal's ids.
    await chat.act(async () => chat.document.querySelector<HTMLElement>('button[aria-label="Cursor"]')!.click())
    expect(chat.document.querySelectorAll('[data-model-row="true"]')).toHaveLength(1)
    expect(chat.document.body.textContent).not.toContain('Terminal model')
    await chat.act(async () => chat.document.querySelector<HTMLElement>('button[aria-label="Codex"]')!.click())
    const row = Array.from(chat.document.querySelectorAll<HTMLElement>('[data-model-row="true"]')).find((item) =>
      item.textContent?.includes('GPT-6'),
    )!
    const listReads = chat.far['conversation.list'].mock.calls.length
    await chat.act(async () => row.click())
    expect(chat.far['conversation.setModel']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      modelId: 'gpt-6',
      cli: 'codex',
    })
    expect(chat.far['conversation.list'].mock.calls.length).toBeGreaterThan(listReads)
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test('a machine that does not move chats offers the chat its own agent alone', async () => {
  const chat = await mountRemote({ access: 'operate', models: remoteModels, modelSwitch: true })
  try {
    await chat.act(async () => engineChip(chat.host)!.click())
    expect(railAgents(chat.document)).toEqual(['Claude Code'])
    expect(chat.far['cliRuntimes.list']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test('a machine that does not offer model switching keeps the chat on its model, whatever its list carries', async () => {
  const chat = await mountRemote({ access: 'operate', models: remoteModels, modelSwitch: false })
  try {
    await chat.act(async () => engineChip(chat.host)!.click())
    const rows = Array.from(chat.document.querySelectorAll<HTMLElement>('[data-model-row="true"]'))
    expect(rows.some((row) => row.textContent?.includes('Sonnet'))).toBe(false)
    expect(chat.far['conversation.setModel']).not.toHaveBeenCalled()
  } finally {
    await chat.unmount()
  }
})

test("another chat's work over there does not have this one read that machine's list again", async () => {
  const chat = await mountRemote({ access: 'operate' })
  const settle = () => chat.act(async () => new Promise((resolve) => setTimeout(resolve, 700)))
  const other = { sessionId: 'other-session', workspaceId: 'other-workspace', agentId: 'other-agent' }
  const sessions = [{ ...other, providerId: 'claude-agent', modelId: 'opus', status: 'ready', createdAt: 1 }]
  let moved = 1
  chat.far['session.list'].mockImplementation(
    () => ({ ok: true, sessions: sessions.map((each) => ({ ...each, updatedAt: moved++ })) }) as never,
  )
  try {
    await settle()
    const reads = () => chat.far['conversation.list'].mock.calls.length
    let before = reads()
    chat.studio.push('conversation.events', { ...other, type: 'session_updated' })
    await settle()
    expect(reads() - before, 'its session moving').toBe(0)
    before = reads()
    chat.studio.push('conversation.events', { ...other, type: 'turn_started' })
    chat.studio.push('conversations.changed', { what: 'conversations' })
    await settle()
    expect(reads() - before, 'its turn starting: the one read of the window').toBe(1)
  } finally {
    await chat.unmount()
  }
})

test("the machine's list as the window reads it reaches the pane, and so does a change that only its session tells", async () => {
  const listed: { branch: string } = { branch: 'agent/one' }
  const chat = await mountRemote({ access: 'operate', listed })
  const settle = () => chat.act(async () => new Promise((resolve) => setTimeout(resolve, 700)))
  try {
    await settle()
    expect(chat.host.textContent).toContain('agent/one')
    listed.branch = 'agent/two'
    chat.studio.push('conversations.changed', { what: 'conversations' })
    await settle()
    expect(chat.host.textContent).toContain('agent/two')
    // Someone changes the chat at that machine: it tells of the session alone.
    listed.branch = 'agent/three'
    chat.far['session.list'].mockImplementation(
      () =>
        ({ ok: true, sessions: [{ ...ref, sessionId: 'remote-session', updatedAt: 9, modelId: 'sonnet' }] }) as never,
    )
    chat.studio.push('conversation.events', { ...ref, sessionId: 'remote-session', type: 'session_updated' })
    await settle()
    expect(chat.host.textContent).toContain('agent/three')
    // Or of what it holds alone.
    listed.branch = 'agent/four'
    chat.studio.push('conversations.changed', { what: 'workspaces' })
    await settle()
    expect(chat.host.textContent).toContain('agent/four')
  } finally {
    await chat.unmount()
  }
})

test('a link that drops does not list the machine; one that comes back live does', async () => {
  const chat = await mountRemote({ access: 'operate' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  try {
    const reads = () => chat.far['conversation.list'].mock.calls.length
    const before = reads()
    // This window's connection to that machine drops, then parks with the machine away.
    await chat.act(async () => chat.studio.setState(key.connectionId, 'reconnecting'))
    await chat.act(async () => chat.studio.setState(key.connectionId, 'parked'))
    expect(reads()).toBe(before)
    // A short drop says nothing, and the box still takes what is typed.
    const tray = chat.host.querySelector<HTMLElement>('[data-composer-tray]')!
    expect(tray.querySelectorAll('[data-tray-tone="warn"]')).toHaveLength(0)
    expect(chat.composer().getAttribute('contenteditable')).toBe('true')
    // Once it has lasted, it is said once, with what becomes of a message
    // sent meanwhile, and the box still takes what is typed.
    await chat.act(async () => vi.advanceTimersByTime(CONNECTION_QUIET_MS))
    expect(tray.querySelectorAll('[data-tray-tone="warn"]')).toHaveLength(1)
    expect(tray.textContent).toContain('… Your messages will send once it connects.')
    expect(chat.host.textContent).toContain('Let me run it.')
    expect(chat.composer().getAttribute('contenteditable')).toBe('true')
    await chat.act(async () => chat.studio.setState(key.connectionId, 'open'))
    await chat.settleReads()
    // Read again once it is back: as it goes live, and again if the sessions
    // list it follows is read again in a later tick (on a slow runner it is),
    // so at least once rather than exactly once.
    expect(reads()).toBeGreaterThan(before)
    expect(tray.querySelectorAll('[data-tray-tone="warn"]')).toHaveLength(0)
  } finally {
    vi.useRealTimers()
    await chat.unmount()
  }
})

test('a message queued while the machine is away is back in the composer when the chat is opened again', async () => {
  const { useToastStore } = await import('../../../store/toastStore')
  const first = await mountRemote({ access: 'operate' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  try {
    await first.act(async () => {
      first.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) })
      first.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) })
    })
    await first.act(async () => first.studio.setState(key.connectionId, 'reconnecting'))
    await first.act(async () => first.studio.setState(key.connectionId, 'parked'))
    await first.act(async () => vi.advanceTimersByTime(CONNECTION_QUIET_MS))
    await first.act(async () => first.type('Try it with --runInBand'))
    await first.act(async () => first.enter())
    expect(first.host.querySelector('[aria-label="Queued message"]')?.textContent).toContain('Try it with --runInBand')
  } finally {
    vi.useRealTimers()
    // The pane is switched away, or the window reloaded, before the machine is back.
    await first.unmount()
  }
  useToastStore.setState({ toasts: [] })
  const again = await mountRemote({ access: 'operate' })
  try {
    // It never went, so it is not queued to go behind the person's back: it
    // waits in the composer, to be sent again, and a toast says so.
    expect(again.draft()).toBe('Try it with --runInBand')
    expect(again.host.querySelector('[aria-label="Queued message"]')).toBeNull()
    expect(again.far['conversation.send']).not.toHaveBeenCalled()
    expect(await toastTitles()).toContain('Your queued message wasn’t sent')
  } finally {
    resetPendingChatChanges()
    await again.unmount()
  }
  // Taken once: a third view of the chat finds nothing left to put back.
  const third = await mountRemote({ access: 'operate' })
  try {
    expect(third.draft()).toBe('Try it with --runInBand')
    // Left empty, so that no later check in this file opens on it.
    await third.act(async () => third.type(''))
  } finally {
    await third.unmount()
  }
})

test('a message sent while the machine is away waits in the queue, and goes once it is back', async () => {
  const chat = await mountRemote({ access: 'operate' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  try {
    // The turn under way ends, so a send would go at once.
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) })
      chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) })
    })
    await chat.act(async () => chat.studio.setState(key.connectionId, 'reconnecting'))
    await chat.act(async () => chat.studio.setState(key.connectionId, 'parked'))
    await chat.act(async () => vi.advanceTimersByTime(CONNECTION_QUIET_MS))
    await chat.act(async () => chat.type('Try it with --runInBand'))
    await chat.act(async () => chat.enter())
    // Kept in sight as a queued message, not sent into a connection that is down.
    expect(chat.draft()).toBe('')
    expect(chat.host.querySelector('[aria-label="Queued message"]')?.textContent).toContain('Try it with --runInBand')
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()
    await chat.act(async () => chat.studio.setState(key.connectionId, 'open'))
    await chat.settleReads()
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: 'Try it with --runInBand',
      localTurnId: expect.any(String),
    })
  } finally {
    vi.useRealTimers()
    resetPendingChatChanges()
    await chat.unmount()
  }
})

test('a paired desktop on a build that speaks only the older lane is told to update Studio there, in the chat', async () => {
  // Its ticket answer names no Studio socket: the window's connection is refused `outdated`.
  const chat = await mountRemote({
    access: 'operate',
    refused: new StudioError('outdated', 'mac-mini runs a copy of BuildDog from before this one.'),
  })
  try {
    expect(chat.host.textContent).toContain('Update BuildDog on mac-mini to use its chats from here.')
    expect(chat.host.textContent).not.toContain('Connecting to mac-mini.')
    expect(chat.composer().getAttribute('contenteditable')).toBe('false')
    // Nothing is asked of it, and no chat is followed there.
    expect(chat.studio.calls).toEqual([])
    expect(chat.followed).toEqual([])
  } finally {
    await chat.unmount()
  }
})

test('a pairing that machine no longer admits says so in the chat, rather than connecting forever', async () => {
  const chat = await mountRemote({
    access: 'operate',
    refused: new StudioError('unauthorized', 'mac-mini no longer admits this pairing. Pair again to reach it.'),
  })
  try {
    expect(chat.host.textContent).toContain('mac-mini no longer admits this pairing. Pair again to reach it.')
    expect(chat.host.textContent).not.toContain('Connecting to mac-mini.')
  } finally {
    await chat.unmount()
  }
})

test('a steer to a chat over there clears once its message is in, and a failure after that brings back nothing', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.getState().setFollowUpBehavior('steer')
  const chat = await mountRemote({
    access: 'operate',
    steerSends: true,
    capabilities: { ...thread.capabilities!, steer: true },
  })
  let failFirst: (error: StudioError) => void = () => undefined
  chat.far['conversation.send'].mockImplementationOnce(() => new Promise((_resolve, reject) => (failFirst = reject)))
  try {
    // The card is answered: the turn runs on, and can take a message.
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) }),
    )
    await chat.act(async () => chat.type('Keep it to one file'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith({
      key: ref,
      message: 'Keep it to one file',
      steer: true,
      localTurnId: expect.any(String),
    })
    const { localTurnId } = chat.far['conversation.send'].mock.lastCall![0]
    // Its message arrives over there, under the id this window's send carried.
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a', steered: true }) })
      chat.emit({
        type: 'event',
        event: event('user_message', { turnId: 'b', text: 'Keep it to one file', localTurnId }),
      })
      chat.emit({ type: 'event', event: event('turn_started', { turnId: 'b' }) })
    })
    // Delivered, so the next message may steer too rather than wait behind it.
    await chat.act(async () => chat.type('And the docs'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith({
      key: ref,
      message: 'And the docs',
      steer: true,
      localTurnId: expect.any(String),
    })
    // The turn it opened fails: the words are in the chat, not back in the composer.
    await chat.act(async () => failFirst(new StudioError('unavailable', 'The agent’s reply failed.')))
    expect(chat.draft()).toBe('')
  } finally {
    useWorkspaceStore.getState().setFollowUpBehavior('queue')
    await chat.unmount()
  }
})

test('a paired machine that opens pull requests offers Create PR, and every step runs over there', async () => {
  const chat = await mountRemote({ access: 'operate', createPullRequest: true, listed: { branch: 'agent/remote-pr' } })
  try {
    const createButton = () =>
      Array.from(chat.host.querySelectorAll('button')).find((item) => item.textContent?.includes('Create PR'))
    // The machine is asked whether the chat's checkout is ready, by the chat's key.
    expect(chat.far['pullRequests.createState']).toHaveBeenCalledWith({ conversation: ref })
    expect(createButton()?.getAttribute('aria-label')).toBe('Create a pull request from this branch')

    await chat.act(async () => createButton()!.click())
    // The draft is written over there, with that machine's settings.
    expect(chat.far['pullRequests.draft']).toHaveBeenCalledWith({ conversation: ref, draftId: expect.any(String) })
    const title = chat.document.querySelector<HTMLInputElement>('input[maxlength="300"]')!
    expect(title.value).toBe('feat: create a pull request from a paired machine')
    // What the checkout over there leaves out is said as it is for a local chat.
    expect(chat.document.querySelector('[data-create-pull-request-uncommitted]')?.textContent).toContain(
      '2 uncommitted changes',
    )

    const listReads = chat.far['conversation.list'].mock.calls.length
    const create = Array.from(chat.document.querySelectorAll('button')).find((item) => item.textContent === 'Create')
    await chat.act(async () => create!.click())
    const pin = { branch: 'agent/remote-pr', headSha: 'abc1234def' }
    expect(chat.far['pullRequests.push']).toHaveBeenCalledWith({ conversation: ref, pin })
    expect(chat.far['pullRequests.create']).toHaveBeenCalledWith({
      conversation: ref,
      title: 'feat: create a pull request from a paired machine',
      body: 'Drafted over there.',
      pin,
    })
    // The machine recorded it; the list is read again and the slot is that pull request's.
    expect(chat.far['conversation.list'].mock.calls.length).toBeGreaterThan(listReads)
    expect(chat.host.querySelector('[data-create-pull-request-error]')).toBeNull()
    expect(chat.host.querySelector('[data-panel-pull-request-slot]')?.textContent).toContain('290')
  } finally {
    await chat.unmount()
  }
})

test.each(['wsl:Ubuntu', 'ssh:box1', 'relay:connection.env-1'])(
  'a chat on %s offers Create PR, and says which machine to sign in to when gh there is signed out',
  async (route) => {
    const chat = await mountRemote({
      access: 'operate',
      route,
      createPullRequest: true,
      listed: { branch: 'agent/remote-pr' },
    })
    try {
      expect(chat.far['pullRequests.createState']).toHaveBeenCalledWith({ conversation: ref })
      chat.far['pullRequests.create'].mockImplementation(() => ({
        ok: false,
        message: 'To get started with GitHub CLI, please run:  gh auth login',
      }))
      const button = (words: string) =>
        Array.from(chat.document.querySelectorAll('button')).find((item) => item.textContent?.trim() === words)
      await chat.act(async () => button('Create PR')!.click())
      await chat.act(async () => button('Create')!.click())
      expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain(
        'On mac-mini: To get started with GitHub CLI, please run:  gh auth login',
      )
    } finally {
      await chat.unmount()
    }
  },
)

test('no Create PR for a machine that does not open pull requests, or a pairing that may only follow', async () => {
  for (const options of [
    { access: 'operate' as const, createPullRequest: false },
    { access: 'read' as const, createPullRequest: true },
  ]) {
    const chat = await mountRemote({ ...options, listed: { branch: 'agent/remote-pr' } })
    try {
      expect(chat.far['pullRequests.createState']).not.toHaveBeenCalled()
      expect(
        Array.from(chat.host.querySelectorAll('button')).some((item) => item.textContent?.includes('Create PR')),
      ).toBe(false)
    } finally {
      await chat.unmount()
    }
  }
})

// ── The composer's reach into a chat's folder over there ────────────────────

/** Past the mention search's debounce, with its answer in. */
async function settleSearch(chat: Awaited<ReturnType<typeof mountRemote>>) {
  await chat.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200))
  })
}

test("an @ in a chat over there searches the chat's folder there, and the send names the pick", async () => {
  const chat = await mountRemote({ access: 'operate', mentions: true })
  try {
    await settleTurn(chat)
    await chat.act(async () => chat.type('@release'))
    await settleSearch(chat)
    expect(chat.far['conversation.searchFiles']).toHaveBeenLastCalledWith({ key: ref, query: 'release', limit: 50 })
    const option = Array.from(chat.document.querySelectorAll('[role="option"]')).find((row) =>
      row.textContent?.includes('docs/release-notes.md'),
    )
    expect(option, 'the match over there is offered').toBeDefined()
    await chat.act(async () => chat.enter())
    expect(chat.host.querySelector('[aria-label="Remove docs/release-notes.md"]'), 'it waits as a chip').not.toBeNull()
    await chat.act(async () => chat.type('Summarise this'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith({
      key: ref,
      message: 'Summarise this',
      mentions: [{ path: 'docs/release-notes.md', kind: 'file' }],
      localTurnId: expect.any(String),
    })
  } finally {
    await chat.unmount()
  }
})

test('an empty @ in a chat over there lists the files opened from it, as one here does', async () => {
  const chat = await mountRemote({ access: 'operate', mentions: true, knowledgeBase: 'served' })
  const { rememberFileVisit } = await import('../../../utils/recentFileVisits')
  try {
    await settleTurn(chat)
    // The chat's folder there comes with what that machine holds.
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
    // As the window spells a file of that machine's when one is opened in a pane.
    rememberFileVisit(`paired://${key.connectionId}/Users/dev/studio/docs/seen-there.md`)
    await chat.act(async () => chat.type('@'))
    await settleSearch(chat)
    const rows = Array.from(chat.document.querySelectorAll('[role="option"]')).map((row) => row.textContent)
    expect(rows.join(' ')).toContain('seen-there.md')
  } finally {
    await chat.unmount()
  }
})

test('a stopped turn offers Continue until its chat moves to another machine', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) })
      chat.emit({ type: 'event', event: event('turn_failed', { turnId: 'a', reason: 'interrupted' }) })
    })
    expect(chat.host.textContent).toContain('Stopped')
    expect(buttons(chat, 'Continue')).toHaveLength(1)
    await chat.act(async () =>
      chat.emit({
        type: 'event',
        event: event('chat_transferred', {
          state: 'moved',
          transferId: 'transfer-1',
          to: { environmentId: 'env-build-box', name: 'build-box' },
        }),
      }),
    )
    expect(chat.host.textContent).toContain('Stopped')
    expect(buttons(chat, 'Continue')).toHaveLength(0)
  } finally {
    await chat.unmount()
  }
})

test('the "+" schedules a message on a machine that keeps them: it goes there, and the Scheduled pill draws what it keeps', async () => {
  const chat = await mountRemote({ access: 'operate', scheduledSends: true })
  try {
    const plus = chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')
    await chat.act(async () => plus!.click())
    const row = chat.document.querySelector<HTMLElement>(
      '[role="menu"][aria-label="Options"] [data-composer-schedule="true"]',
    )
    expect(row?.textContent?.trim()).toBe('Schedule')
    // The row slides to the same page of times as a chat here; Custom… sets a day and a time.
    await chat.act(async () => row!.click())
    const menu = () => chat.document.querySelector<HTMLElement>('[role="menu"][aria-label="Options"]')
    expect(menu()?.querySelector('[role="group"][aria-label="Send this message later"]')).not.toBeNull()
    await chat.act(async () => menu()!.querySelector<HTMLElement>('[data-schedule-custom="true"]')!.click())
    await chat.act(async () => menu()!.querySelector<HTMLElement>('[data-schedule-commit="true"]')!.click())
    expect(chat.host.querySelector('[data-send-time-tag="true"]')).not.toBeNull()
    await chat.act(async () => chat.type('Start the migration.'))
    await chat.act(async () => chat.enter())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    // Kept and sent over there, not sent now, and nothing is kept here.
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()
    expect(chat.far['conversation.scheduleSend']).toHaveBeenCalledOnce()
    const asked = chat.far['conversation.scheduleSend'].mock.calls[0]![0]
    expect(asked).toMatchObject({ key: ref, message: 'Start the migration.' })
    expect(asked.sendAt).toBeGreaterThan(Date.now())
    expect(chat.draft()).toBe('')

    await chat.act(async () =>
      chat.emit({
        type: 'scheduled',
        messages: [{ id: 'sm-1', text: 'Start the migration.', sendAt: asked.sendAt, createdAt: Date.now() }],
      }),
    )
    // The Scheduled pill reads what that machine keeps, as a chat here does.
    const pill = () => chat.host.querySelector<HTMLButtonElement>('[data-chat-pill="scheduled"]')
    expect(pill()?.getAttribute('aria-label')).toBe('1 scheduled message')
    await chat.act(async () => pill()!.click())
    const tray = () => chat.host.querySelector<HTMLElement>('[role="group"][aria-label="Scheduled message"]')
    expect(tray()?.textContent).toContain('Sends ')
    expect(tray()?.textContent).toContain('Start the migration.')
    const inTray = (label: string) =>
      Array.from(tray()!.querySelectorAll('button')).find((item) => item.textContent?.trim() === label)!
    await chat.act(async () => inTray('Send now').click())
    expect(chat.far['conversation.sendScheduledNow']).toHaveBeenCalledExactlyOnceWith({ key: ref, scheduledId: 'sm-1' })
    await chat.act(async () => tray()!.querySelector<HTMLButtonElement>('button[aria-label="Remove"]')!.click())
    expect(chat.far['conversation.cancelScheduled']).toHaveBeenCalledExactlyOnceWith({ key: ref, scheduledId: 'sm-1' })
    // A press on its words takes it back from there, into this composer still set for its time.
    await chat.act(async () => inTray('Start the migration.').click())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(chat.far['conversation.cancelScheduled']).toHaveBeenCalledTimes(2)
    expect(chat.draft()).toBe('Start the migration.')
    expect(chat.host.querySelector('[data-send-time-tag="true"]'), 'still set for its time').not.toBeNull()
    await chat.act(async () => chat.emit({ type: 'scheduled', messages: [] }))
    expect(tray()).toBeNull()
    expect(pill()).toBeNull()
  } finally {
    await chat.unmount()
  }
})

test('a scheduled message the machine could not keep stays in the composer, and the refusal is in its words', async () => {
  const chat = await mountRemote({ access: 'operate', scheduledSends: true })
  try {
    chat.far['conversation.scheduleSend'].mockImplementationOnce(() =>
      refused('not_found', 'The chat is not on this machine any more.'),
    )
    await chat.act(async () => chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')!.click())
    await chat.act(async () =>
      chat.document
        .querySelector<HTMLElement>('[role="menu"][aria-label="Options"] [data-composer-schedule="true"]')!
        .click(),
    )
    await chat.act(async () =>
      chat.document
        .querySelector<HTMLElement>('[role="menu"][aria-label="Options"] [data-schedule-later="hour"]')!
        .click(),
    )
    await chat.act(async () => chat.type('Later, the docs.'))
    await chat.act(async () => chat.enter())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(chat.draft()).toBe('Later, the docs.')
    expect(chat.host.textContent).toContain(
      'mac-mini couldn’t schedule the message: The chat is not on this machine any more.',
    )
  } finally {
    await chat.unmount()
  }
})

test('a message is scheduled over there once however often Enter is pressed, and words typed on meanwhile stay', async () => {
  const chat = await mountRemote({ access: 'operate', scheduledSends: true })
  try {
    let answer = () => undefined as void
    chat.far['conversation.scheduleSend'].mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve({}))) as never,
    )
    await chat.act(async () => chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')!.click())
    const menu = '[role="menu"][aria-label="Options"]'
    await chat.act(async () =>
      chat.document.querySelector<HTMLElement>(`${menu} [data-composer-schedule="true"]`)!.click(),
    )
    await chat.act(async () =>
      chat.document.querySelector<HTMLElement>(`${menu} [data-schedule-later="hour"]`)!.click(),
    )
    await chat.act(async () => chat.type('Later, the docs.'))
    await chat.act(async () => chat.enter())
    await chat.act(async () => chat.enter())
    await chat.act(async () => chat.type('Later, the docs. And the tests.'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.scheduleSend']).toHaveBeenCalledOnce()
    expect(chat.draft(), 'the box can be typed in while the machine answers').toBe('Later, the docs. And the tests.')

    await chat.act(async () => answer())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(chat.draft()).toBe('And the tests.')
    expect(chat.host.querySelector('[data-send-time-tag="true"]'), 'the time went with its message').toBeNull()
    await chat.act(async () => chat.type(''))
  } finally {
    await chat.unmount()
  }
})

test('no Schedule for a machine that does not keep scheduled messages, or a pairing that may only follow', async () => {
  for (const options of [
    { access: 'operate' as const, scheduledSends: false },
    { access: 'read' as const, scheduledSends: true },
  ]) {
    const chat = await mountRemote(options)
    try {
      const plus = chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')
      if (plus) await chat.act(async () => plus.click())
      expect(chat.document.querySelector('[data-composer-schedule]')).toBeNull()
      await chat.act(async () =>
        chat.emit({ type: 'scheduled', messages: [{ id: 'sm-1', text: 'Kept there.', sendAt: 5, createdAt: 1 }] }),
      )
      expect(chat.host.querySelector('[role="group"][aria-label="Scheduled message"]')).toBeNull()
    } finally {
      await chat.unmount()
    }
  }
})

test('where the machine’s policy lets nothing go at a set time, "+" has no Schedule, and what is kept there says why', async () => {
  machinePolicy.managed = {
    policy: { version: 1, organization: 'Acme', limits: { schedules: { enabled: false } } },
    organization: 'Acme',
    supportUrl: null,
  }
  const chat = await mountRemote({ access: 'operate', scheduledSends: true })
  try {
    await chat.act(async () => chat.host.querySelector<HTMLButtonElement>('[data-composer-options]')!.click())
    expect(chat.document.querySelector('[role="menu"][aria-label="Options"]')).not.toBeNull()
    expect(chat.document.querySelector('[data-composer-schedule]')).toBeNull()
    const failure = 'On this machine, Acme doesn’t let agents start work at a set time'
    await chat.act(async () =>
      chat.emit({
        type: 'scheduled',
        messages: [{ id: 'sm-1', text: 'Start the migration.', sendAt: 5, createdAt: 1, failure }],
      }),
    )
    await chat.act(async () => chat.host.querySelector<HTMLButtonElement>('[data-chat-pill="scheduled"]')!.click())
    const tray = chat.host.querySelector('[role="group"][aria-label="Scheduled message"]')
    expect(tray?.textContent).toContain('Start the migration.')
    expect(tray?.textContent).toContain('on this machine, Acme doesn’t let agents start work')
    // Taken back to edit, it goes as an ordinary message: there is no time to give it.
    const edit = Array.from(tray!.querySelectorAll('button')).find(
      (item) => item.textContent?.trim() === 'Start the migration.',
    )!
    await chat.act(async () => edit.click())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(chat.draft()).toContain('Start the migration.')
    expect(chat.host.querySelector('[data-send-time-tag="true"]')).toBeNull()
  } finally {
    machinePolicy.managed = null
    await chat.unmount()
  }
})

test('the sub-agents a machine names reach the panel, each read and answered as its own chat', async () => {
  const chat = await mountRemote({ access: 'operate', permanentApprovals: true })
  const { readRemoteChat } = await import('./remoteChatRegistry')
  try {
    const open = () => readRemoteChat('local-workspace', key.agentId)!
    expect(open().subagents).toEqual([])
    const subagent = {
      workspaceId: key.workspaceId,
      agentId: 'remote-child',
      title: 'Reviewer',
      providerId: 'cursor-agent',
      modelId: 'grok-4.7',
      readOnly: false,
      status: 'working' as const,
      task: 'Review it',
      startedAt: 1,
    }
    await chat.act(async () => chat.emit({ type: 'subagents', subagents: [subagent] }))
    expect(open().subagents).toEqual([subagent])
    // A pane of its own it does not have, so nothing in the chat itself moved.
    expect(chat.followed).toEqual([key])

    const transport = open().subagentTransport('remote-child')
    expect(open().subagentTransport('remote-child')).toBe(transport)
    expect(transport.capabilities.operate).toBe(true)
    expect(transport.capabilities.permanentApprovals).toBe(true)
    const stop = transport.subscribe(
      { key: { workspaceRoot: '', workspaceId: '', agentId: '' }, turnLimit: 10 },
      () => undefined,
    )
    await chat.settleReads()
    expect(chat.followed.at(-1)).toEqual({ ...key, agentId: 'remote-child' })
    stop()
    await transport.respond({ sessionId: 'remote:remote-child', requestId: 'approval-9', approved: true })
    expect(chat.far['conversation.resolveApproval']).toHaveBeenLastCalledWith({
      key: { ...ref, agentId: 'remote-child' },
      requestId: 'approval-9',
      decision: 'once',
    })
  } finally {
    await chat.unmount()
  }
})

const farChild = {
  workspaceId: key.workspaceId,
  agentId: 'remote-child',
  title: 'Reviewer',
  providerId: 'cursor-agent',
  modelId: 'grok-4.7',
  readOnly: false,
  status: 'working' as const,
  task: 'Review it',
  startedAt: 1,
}

const panelRow = (host: HTMLElement, name: string) =>
  [...host.querySelectorAll<HTMLElement>('[data-work-home] [data-panel-row]')].find((row) =>
    row.textContent?.startsWith(name),
  )

const childEvent = (type: ConversationEventType, payload: Record<string, unknown>) => ({
  ...event(type, payload),
  sessionId: 'child-session',
  agentId: 'remote-child',
})

test('a sub-agent over there opens from the panel as a chat of its own: its transcript, and its box goes to it', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await mountRemote({ access: 'operate' })
  try {
    await chat.act(async () => chat.emit({ type: 'subagents', subagents: [farChild] }))
    const row = panelRow(chat.host, 'Reviewer')
    expect(row?.textContent).toContain('Working')
    expect(row?.querySelector('svg')).not.toBeNull()
    await chat.act(async () => row!.click())
    expect(chat.followed.at(-1)).toEqual({ ...key, agentId: 'remote-child' })

    await chat.act(async () => {
      const events = [
        childEvent('user_message', { turnId: 'c1', text: 'Review the calendar screen, closely' }),
        childEvent('turn_started', { turnId: 'c1' }),
        childEvent('content_delta', { turnId: 'c1', text: 'The week view overflows.' }),
        childEvent('turn_completed', { turnId: 'c1' }),
      ]
      chat.emit({ type: 'snapshot', page: { events, hasMore: false, beforeCursor: null } })
      chat.emit({ type: 'synchronized', seq: events.at(-1)!.seq! })
    })
    expect(chat.host.textContent).toContain('Review the calendar screen, closely')
    expect(chat.host.textContent).toContain('The week view overflows.')

    // The panel went with it: its name, a way back, and no children of its own.
    const panel = chat.host.querySelector<HTMLElement>('[data-work-home]')!
    expect(panel.querySelector('h2')?.textContent).toBe('Reviewer')
    expect(panel.querySelector('[data-panel-parent]')?.textContent).toContain('Main chat')
    expect(panel.querySelector('[data-panel-parent]')?.textContent).toContain('Fix the flaky upload test')
    expect(panel.textContent).not.toContain('Subagents')

    // A chat of its own takes a message directly, as `subagent.start`'s do.
    expect(chat.host.querySelector('[data-subagent-blocked]')).toBeNull()
    await chat.sendInTopBox('Check 320px too')
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: { ...ref, agentId: 'remote-child' },
      message: 'Check 320px too',
      localTurnId: expect.any(String),
    })

    await chat.act(async () => panel.querySelector<HTMLElement>('[data-panel-parent] button')!.click())
    expect(chat.host.querySelector('[data-subagent-header]')).toBeNull()
    expect(panel.querySelector('h2')?.textContent).toBe('Fix the flaky upload test')
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})
test('a turn over there that needs its CLI updated says so, with no button into this computer’s Settings', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('user_message', { turnId: 'f', text: 'Use the newest model' }) })
      chat.emit({ type: 'event', event: event('turn_started', { turnId: 'f' }) })
      chat.emit({
        type: 'event',
        event: event('turn_failed', {
          turnId: 'f',
          message: 'This model requires a newer version of Codex.',
          failure: { kind: 'cli_outdated', retryable: false },
        }),
      })
    })
    expect(chat.host.textContent).toContain('needs an update')
    // Its CLI is that machine's: Settings › Agents here would update this computer's.
    expect(chat.button('Update')).toBeFalsy()
  } finally {
    await chat.unmount()
  }
})

test('a config file a CLI over there could not read is named, and opened on that machine, never on this computer', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('user_message', { turnId: 'g', text: 'Go on' }) })
      chat.emit({ type: 'event', event: event('turn_started', { turnId: 'g' }) })
      chat.emit({
        type: 'event',
        event: event('turn_failed', {
          turnId: 'g',
          message: 'Could not parse config.toml',
          failure: { kind: 'config_unreadable', retryable: false, path: '/Users/dev/app/.codex/config.toml' },
        }),
      })
    })
    expect(chat.host.textContent).toContain('/Users/dev/app/.codex/config.toml')
    // Offered as that desktop's file, which its own server answers for.
    expect(chat.button('Open the file')).toBeTruthy()
  } finally {
    await chat.unmount()
  }
})

test('a sub-agent over there that failed says so by its name, what to do, and leads back to its parent', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await mountRemote({ access: 'operate' })
  try {
    const failed = { ...farChild, status: 'failed' as const, endedAt: 2, error: 'The process exited with code 1' }
    await chat.act(async () => chat.emit({ type: 'subagents', subagents: [failed] }))
    await chat.act(async () => panelRow(chat.host, 'Reviewer')!.click())
    const words = chat.host.textContent ?? ''
    expect(words).toContain('Reviewer ended with an error')
    expect(words).toContain('Ask Fix the flaky upload test to resume it, or start it again from there.')
    expect(words).toContain('The process exited with code 1')
    const back = [...chat.host.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Open Fix the flaky upload test',
    )
    expect(back).toBeDefined()
    await chat.act(async () => back!.click())
    expect(chat.host.querySelector('[data-subagent-header]')).toBeNull()
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})

test('what a sub-agent over there asks is answered above its parent’s box, through its own chat', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'subagents', subagents: [{ ...farChild, status: 'needs_input', sessionId: 'child-session' }] }),
    )
    expect(chat.followed.at(-1)).toEqual({ ...key, agentId: 'remote-child' })
    await chat.act(async () => {
      const events = [
        childEvent('turn_started', { turnId: 'c1' }),
        childEvent('approval_requested', { turnId: 'c1', requestId: 'child-ask', action: 'Bash', summary: 'npm test' }),
      ]
      chat.emit({ type: 'snapshot', page: { events, hasMore: false, beforeCursor: null } })
      chat.emit({ type: 'synchronized', seq: events.at(-1)!.seq! })
    })
    const asks = chat.host.querySelector<HTMLElement>('[data-subagent-request="remote-child"]')!
    expect(asks.textContent).toContain('Reviewer is asking')
    expect(asks.textContent).toContain('npm test')
    const allow = [...asks.querySelectorAll('button')].find((item) => item.textContent?.trim() === 'Allow once')!
    await chat.act(async () => allow.click())
    expect(chat.far['conversation.resolveApproval']).toHaveBeenLastCalledWith({
      key: { ...ref, agentId: 'remote-child' },
      requestId: 'child-ask',
      decision: 'once',
    })
  } finally {
    await chat.unmount()
  }
})

test('a question of a sub-agent over there is asked in the conversation, and stays there with its answer', async () => {
  const chat = await mountRemote({ access: 'operate' })
  const questions = [
    {
      question: 'Which provider?',
      multiSelect: false,
      options: [
        { label: 'Stripe (Recommended)', description: 'Cards and wallets' },
        { label: 'Adyen', description: 'More countries' },
      ],
    },
  ]
  try {
    await chat.act(async () =>
      chat.emit({ type: 'subagents', subagents: [{ ...farChild, status: 'needs_input', sessionId: 'child-session' }] }),
    )
    await chat.act(async () => {
      const events = [
        childEvent('turn_started', { turnId: 'c1' }),
        childEvent('approval_requested', { turnId: 'c1', requestId: 'child-ask', kind: 'question', questions }),
      ]
      chat.emit({ type: 'snapshot', page: { events, hasMore: false, beforeCursor: null } })
      chat.emit({ type: 'synchronized', seq: events.at(-1)!.seq! })
    })
    const asks = chat.host.querySelectorAll<HTMLElement>('[data-subagent-request="remote-child"]')
    // Once, in the conversation: not above the box as well.
    expect(asks).toHaveLength(1)
    expect(asks[0]!.closest('[data-transcript-foot]')).not.toBeNull()
    expect(asks[0]!.textContent).toContain('Question from')
    expect(asks[0]!.textContent).toContain('Reviewer')
    expect(asks[0]!.textContent).toContain('Cards and wallets')
  } finally {
    await chat.unmount()
  }
})

test('a pairing that may only read has no box in a sub-agent over there, only the bar', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await mountRemote({ access: 'read' })
  try {
    await chat.act(async () => chat.emit({ type: 'subagents', subagents: [farChild] }))
    await chat.act(async () => panelRow(chat.host, 'Reviewer')!.click())
    const bar = chat.host.querySelector('[data-subagent-blocked]')
    expect(bar?.textContent).toContain('lets you read this chat on mac-mini, but not send messages')
    // Nor can the chat that started it be messaged from here.
    expect(bar?.textContent).not.toContain('Message the chat that started it')
    await chat.act(async () => bar!.querySelector('button')!.click())
    expect(chat.host.querySelector('[data-subagent-header]')).toBeNull()
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})

test('a sub-agent read from a pairing that may only read cannot be answered from here', async () => {
  const chat = await mountRemote({ access: 'read' })
  const { readRemoteChat } = await import('./remoteChatRegistry')
  try {
    const transport = readRemoteChat('local-workspace', key.agentId)!.subagentTransport('remote-child')
    expect(transport.capabilities.operate).toBe(false)
  } finally {
    await chat.unmount()
  }
})

/** What a machine says of its usage limits while the chat's session limit is used up. */
function sessionLimitReached(resumeAt: number | null = null): PlayedFrame {
  const resetsAt = Date.now() + 2 * 60 * 60_000
  return {
    type: 'usageLimits',
    notice: { provider: 'claude', limit: 'session', resetsAt, hitAt: Date.now() - 60_000, resumeAt },
    autoResume: false,
    limits: [
      {
        provider: 'claude',
        plan: 'max',
        observedAt: Date.now(),
        windows: [
          {
            id: 'five_hour',
            label: 'Session (5h)',
            usedPercent: 100,
            resetsAt,
            status: 'rejected',
            observedAt: Date.now(),
          },
        ],
      },
    ],
  }
}

test('a chat over there that a usage limit stopped says so in the tray, and its resume is asked of that machine', async () => {
  const chat = await mountRemote({ access: 'operate', usageLimits: true })
  try {
    await chat.act(async () => chat.emit(sessionLimitReached()))
    expect(chat.host.textContent).toContain("Claude's session limit is used up.")
    // The composer draws that machine's reading of the plan, as a local chat's draws this one's.
    const mark = chat.host.querySelector<HTMLElement>('[data-composer-usage-limits="claude"]')
    // It names no machine: the limits are the account's, whichever machine reported them.
    expect(mark?.getAttribute('aria-label')).toMatch(/^Usage limits, Claude: \d+%$/u)
    await chat.act(async () => chat.button('Resume at reset')!.click())
    expect(chat.far['conversation.usageLimitResume']).toHaveBeenCalledExactlyOnceWith({ key: ref, action: 'schedule' })
    await chat.act(async () => chat.button('Always resume at reset')!.click())
    expect(chat.far['conversation.usageLimitResume']).toHaveBeenLastCalledWith({
      key: ref,
      action: 'schedule',
      always: true,
    })
    // That machine says it is scheduled: the row says when it goes, with Cancel.
    await chat.act(async () => chat.emit(sessionLimitReached(Date.now() + 2 * 60 * 60_000)))
    expect(chat.host.textContent).toContain('Resumes at')
    await chat.act(async () => chat.button('Cancel')!.click())
    expect(chat.far['conversation.usageLimitResume']).toHaveBeenLastCalledWith({ key: ref, action: 'cancel' })
  } finally {
    await chat.unmount()
  }
})

test('a machine that does not search its chats offers no @, and nothing is asked of it', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await settleTurn(chat)
    await chat.act(async () => chat.type('@release'))
    await settleSearch(chat)
    expect(chat.far['conversation.searchFiles']).not.toHaveBeenCalled()
    expect(chat.document.querySelector('[aria-label="Mention a project file"]')).toBeNull()
  } finally {
    await chat.unmount()
  }
})

test('the `/` menu of a chat over there lists what its CLI runs there, asked once the menu opens', async () => {
  // Every Studio that serves its chats lists a chat CLI's commands by the chat's key.
  const chat = await mountRemote({ access: 'operate' })
  try {
    await settleTurn(chat)
    expect(chat.far['conversation.listCommands'], 'nothing is asked as the chat opens').not.toHaveBeenCalled()
    await chat.act(async () => chat.type('/rev'))
    await settleSearch(chat)
    expect(chat.far['conversation.listCommands']).toHaveBeenCalledWith({ key: ref })
    expect(chat.document.body.textContent).toContain('review-pr')
  } finally {
    await chat.unmount()
  }
})

test('an agent over there that runs its own /model has it in the menu, and a typed /model goes to it', async () => {
  const chat = await mountRemote({
    access: 'operate',
    capabilities: { ...thread.capabilities!, agentCommands: true },
    commands: [{ name: 'model', description: 'Switch the agent over there', source: 'cli' }],
  })
  try {
    await settleTurn(chat)
    await chat.act(async () => chat.type('/mod'))
    await settleSearch(chat)
    const rows = [...chat.document.querySelectorAll('[role="option"]')].map((row) => row.textContent ?? '')
    expect(rows.some((row) => row.includes('Switch the agent over there'))).toBe(true)
    expect(
      rows.some((row) => row.includes('Choose the model')),
      "Studio's own /model gives way",
    ).toBe(false)
    // Typed whole and sent, past the menu.
    await chat.act(async () => chat.type('/model'))
    await chat.act(async () =>
      chat
        .composer()
        .dispatchEvent(
          new chat.document.defaultView!.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        ),
    )
    await chat.act(async () => chat.enter())
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(chat.far['conversation.send']).toHaveBeenCalledOnce()
    expect(chat.far['conversation.send'].mock.calls[0]![0]).toMatchObject({ message: '/model' })
  } finally {
    await chat.unmount()
  }
})

test("a $ in a chat over there lists that machine's skills, and the send carries the pick", async () => {
  const chat = await mountRemote({ access: 'operate', sendSkills: true })
  try {
    await settleTurn(chat)
    await chat.act(async () => chat.type('$systematic'))
    await settleSearch(chat)
    expect(chat.workspaceExtensions).toHaveBeenCalledWith(
      { workspaceId: key.workspaceId, agentId: key.agentId },
      key.connectionId,
    )
    expect(chat.document.body.textContent).toContain('Find the root cause first.')
    await chat.act(async () => chat.enter())
    await chat.act(async () => chat.type('Why does it flake?'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith({
      key: ref,
      message: 'Why does it flake?',
      // By its id there, which that machine resolves against its own folder.
      skills: ['systematic-debugging'],
      localTurnId: expect.any(String),
    })
  } finally {
    await chat.unmount()
  }
})

test('a long paste waits as a text file, and a shorter one is typed', async () => {
  const chat = await mountRemote({ access: 'operate', messageFiles: true })
  try {
    await settleTurn(chat)
    const attachPastedText = vi.fn(async () => '/Users/dev/pasted/pasted-text.txt')
    Object.assign(window.api, { attachPastedText })
    const paste = (text: string) => {
      const event = new window.Event('paste', { bubbles: true, cancelable: true })
      Object.assign(event, { clipboardData: { items: [], files: [], types: ['text/plain'], getData: () => text } })
      chat.composer().dispatchEvent(event)
      return event.defaultPrevented
    }
    const log = 'a line of the log\n'.repeat(2000)
    await chat.act(async () => void paste(log))
    expect(attachPastedText).toHaveBeenCalledExactlyOnceWith(log)
    expect(chat.composer().textContent).not.toContain('a line of the log')
    await chat.act(async () => chat.type('Read it'))
    await chat.act(async () => chat.enter())
    expect(chat.readAttachedFile).toHaveBeenCalledExactlyOnceWith('/Users/dev/pasted/pasted-text.txt')
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: 'Read it', uploadIds: ['upload-1'] }),
    )
    await chat.act(async () => void paste('short words'))
    expect(attachPastedText).toHaveBeenCalledOnce()
  } finally {
    await chat.unmount()
  }
})

test('a file dropped on a chat over there that takes files waits as a card, and goes up with the message', async () => {
  const chat = await mountRemote({ access: 'operate', messageFiles: true })
  try {
    await settleTurn(chat)
    await chat.act(async () => {
      dropFiles(chat, [{ name: 'brief.pdf', type: 'application/pdf', path: '/Users/dev/Desktop/brief.pdf' }])
    })
    expect(chat.composer().textContent, 'the path is not typed into the message').not.toContain('/Users/dev')
    await chat.act(async () => chat.type('Read the brief'))
    await chat.act(async () => chat.enter())
    // Its bytes are read here by the shell, from the path this window attached,
    // and go up on the connection; that machine never sees a path of this disk.
    expect(chat.readAttachedFile).toHaveBeenCalledExactlyOnceWith('/Users/dev/Desktop/brief.pdf')
    expect(chat.far['uploads.begin']).toHaveBeenCalledExactlyOnceWith({
      mediaType: 'application/octet-stream',
      byteLength: 5,
      name: 'brief.pdf',
      purpose: 'attachment',
    })
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith({
      key: ref,
      message: 'Read the brief',
      uploadIds: ['upload-1'],
      localTurnId: expect.any(String),
    })
    expect(JSON.stringify(chat.studio.calls)).not.toContain('/Users/dev')
  } finally {
    await chat.unmount()
  }
})

test('a machine that takes no files has a dropped file typed as its path, as before', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await settleTurn(chat)
    await chat.act(async () => {
      dropFiles(chat, [{ name: 'brief.pdf', type: 'application/pdf', path: '/Users/dev/Desktop/brief.pdf' }])
    })
    expect(chat.composer().textContent).toContain('/Users/dev/Desktop/brief.pdf')
  } finally {
    await chat.unmount()
  }
})

/** The window as a browser tab: no file has a path, and the tab holds what it attaches. */
async function asBrowserTab(chat: Awaited<ReturnType<typeof mountRemote>>) {
  const { holdTabFile } = await import('../../../utils/heldTabFiles')
  // jsdom's window reads only files of its own making, so the bytes are said here.
  const readAttachedFile = vi.fn(async (path: string) => ({
    ok: true as const,
    name: path.split('/').at(-1)!,
    dataBase64: 'JVBERi0=',
  }))
  const uploadFiles = vi.fn(async () => ['/home/dev/.builddog/uploads/never.pdf'])
  Object.assign(chat.api, {
    clientCapabilities: ['file-uploads'],
    getPathForFile: () => '',
    uploadFiles,
    attachFile: holdTabFile,
    readAttachedFile,
  })
  // The next draw reads what this kind of window can do.
  await chat.act(async () => chat.type(' '))
  return uploadFiles
}
/** A drop in a browser tab, which has no path for a file. */
const dropPathless = (chat: Awaited<ReturnType<typeof mountRemote>>, name: string) =>
  chat.act(async () => void dropFiles(chat, [{ name, type: 'application/pdf' }]))

test('a file dropped in a browser tab goes up to the machine that the chat runs on, and no path is typed', async () => {
  const chat = await mountRemote({ access: 'operate', messageFiles: true })
  try {
    await settleTurn(chat)
    const uploadFiles = await asBrowserTab(chat)
    await dropPathless(chat, 'brief.pdf')
    expect(chat.host.querySelector('[aria-label="Remove brief.pdf"]'), 'it waits as a card').not.toBeNull()
    expect(chat.draft().trim(), 'nothing is typed').toBe('')
    await chat.act(async () => chat.type('Read the brief'))
    await chat.act(async () => chat.enter())
    await settle(chat)
    expect(uploadFiles, 'not to the server that the page came from').not.toHaveBeenCalled()
    expect(chat.far['uploads.begin']).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'brief.pdf', purpose: 'attachment' }),
    )
    expect(chat.far['conversation.send']).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: 'Read the brief', uploadIds: ['upload-1'] }),
    )
  } finally {
    await chat.unmount()
  }
})

test('a browser tab says why a machine that takes no files was given none, and types no path', async () => {
  const chat = await mountRemote({ access: 'operate' })
  try {
    await settleTurn(chat)
    const uploadFiles = await asBrowserTab(chat)
    await dropPathless(chat, 'brief.pdf')
    await settle(chat)
    expect(uploadFiles).not.toHaveBeenCalled()
    expect(chat.draft().trim()).toBe('')
    expect(chat.host.textContent).toContain('can’t take files from a browser here. Nothing was attached.')
  } finally {
    await chat.unmount()
  }
})

test('a pairing that may only follow sees the notice without its buttons; a machine that says nothing draws neither', async () => {
  const reader = await mountRemote({ access: 'read', usageLimits: true })
  try {
    await reader.act(async () => reader.emit(sessionLimitReached()))
    expect(reader.host.textContent).toContain("Claude's session limit is used up.")
    expect(reader.button('Resume at reset')).toBeUndefined()
  } finally {
    await reader.unmount()
  }
  const older = await mountRemote({ access: 'operate', usageLimits: false })
  try {
    await older.act(async () => older.emit(sessionLimitReached()))
    expect(older.host.textContent).not.toContain('session limit is used up')
    expect(older.host.querySelector('[data-composer-usage-limits]')).toBeNull()
  } finally {
    await older.unmount()
  }
})

test("the strip under a paired machine's chat names its agents' local servers, as that machine's", async () => {
  const chat = await mountRemote({
    access: 'operate',
    listed: {
      localServers: [
        { id: 'srv-1', url: 'http://localhost:5173/', title: 'localhost:5173', port: 5173, state: 'running' },
      ],
    },
  })
  try {
    // The list is read as the pane opens; the strip draws what it named.
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    const mark = chat.host.querySelector<HTMLElement>('[data-panel-local-servers]')
    expect(mark?.getAttribute('aria-label')).toBe('Local server localhost:5173, running, on mac-mini')
    await chat.act(async () => mark!.click())
    expect(chat.document.querySelector('[data-local-server-elsewhere]')?.textContent).toBe('On mac-mini')
    // On that machine's own loopback: it opens there, not here, and nothing here acts on it.
    expect(chat.document.querySelector<HTMLButtonElement>('[data-local-server-action="open"]')?.disabled).toBe(true)
    expect(chat.document.querySelector('[data-local-server-action="remove"]')).toBeNull()
  } finally {
    await chat.unmount()
  }
})

/** Selects the words of the reply and saves the box that opens under them, as the person does. */
async function quoteReply(chat: Awaited<ReturnType<typeof mountRemote>>) {
  // A chat's draft outlives its pane, and these tests share one chat.
  await chat.act(async () => chat.type(''))
  await chat.act(async () => {
    chat.emit({ type: 'event', event: event('turn_started', { turnId: 'turn_reply' }) })
    chat.emit({ type: 'event', event: event('content_delta', { turnId: 'turn_reply', text: 'What was merged' }) })
    chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'turn_reply' }) })
  })
  const reply = chat.document.querySelector('[data-quote-source="turn_reply"]')
  const walker = chat.document.createTreeWalker(reply!, 4)
  const words = walker.nextNode() as Text
  const view = chat.document.defaultView!
  const range = chat.document.createRange()
  range.selectNodeContents(words)
  const place = { left: 0, right: 10, top: 0, bottom: 10, width: 10, height: 10, x: 0, y: 0, toJSON: () => '' }
  Object.assign(view.Range.prototype, {
    getClientRects: () => [place],
    getBoundingClientRect: () => place,
  })
  const selection = view.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  await chat.act(async () => {
    chat.document.dispatchEvent(new view.Event('selectionchange'))
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
  const box = chat.document.querySelector('[data-quote-box]')
  await chat.act(async () => box!.querySelector('button')!.click())
}

test('a machine that expands a quote gets a chip in the composer, as a chat here does', async () => {
  const chat = await mountRemote({ access: 'operate', quotes: true })
  try {
    await quoteReply(chat)
    expect(chat.draft()).toContain('builddog-quote:')
    expect(chat.draft()).toContain('turn=turn_reply')
    expect(chat.draft()).not.toContain('> What was merged')
  } finally {
    await chat.unmount()
  }
})

test('a machine that does not say it expands a quote keeps the blockquote', async () => {
  const chat = await mountRemote({ access: 'operate', quotes: false })
  try {
    await quoteReply(chat)
    expect(chat.draft()).toContain('> What was merged')
    expect(chat.draft()).not.toContain('builddog-quote:')
  } finally {
    await chat.unmount()
  }
})

test('a sent message that comes back with its token is drawn as the chip', async () => {
  const chat = await mountRemote({ access: 'operate', quotes: true })
  try {
    const token = quoteToken({
      turnId: 'turn_reply',
      n: 1,
      quote: 'What was merged',
      exact: 'What was merged',
      prefix: '',
      suffix: '',
      comment: 'Which pull request?',
    })
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('user_message', { turnId: 'turn_next', text: `Why ${token}` }) })
    })
    expect(chat.host.textContent).toContain('Which pull request?')
    expect(chat.host.textContent).not.toContain('builddog-quote:')
  } finally {
    await chat.unmount()
  }
})

/** Draws a picture in the transcript, as one is once its file has been read. */
function drawPicture(chat: Awaited<ReturnType<typeof mountRemote>>): string {
  const src = 'data:image/png;base64,iVBORw0KGgo='
  const picture = chat.document.createElement('img')
  picture.setAttribute('data-chat-picture', 'home.png')
  picture.src = src
  chat.document.querySelector('[role="log"]')!.append(picture)
  picture.dispatchEvent(new chat.document.defaultView!.Event('load'))
  return src
}

/** A picture that the transcript shows, and a comment on a spot of it in the draft. */
async function commentOnPicture(chat: Awaited<ReturnType<typeof mountRemote>>) {
  const src = drawPicture(chat)
  const token = quoteToken({
    ...visualCitation({ content: src, name: 'home.png', kind: 'picture' }, { spot: { x: 10, y: 20 }, pick: null }),
    n: 1,
    comment: 'Bigger',
  })
  await chat.act(async () => chat.type(token))
  return token
}

test('a comment on a picture goes to the machine with the marked copy of the picture', async () => {
  const chat = await mountRemote({ access: 'operate', quotes: true })
  try {
    await settleTurn(chat)
    const token = await commentOnPicture(chat)
    expect(chat.host.querySelector('[aria-label^="Remove home.png"]'), 'it is not in the strip').toBeNull()
    await chat.act(async () => chat.enter())
    expect(chat.far['uploads.begin']).toHaveBeenCalledExactlyOnceWith({
      mediaType: 'image/png',
      byteLength: 8,
      name: 'home.png · 1',
    })
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: token,
      uploadIds: ['upload-1'],
      localTurnId: expect.any(String),
    })
  } finally {
    await chat.unmount()
  }
})

test('a comment queued for a machine takes the marked copy along, and comes back without asking for it', async () => {
  const chat = await mountRemote({ access: 'operate', quotes: true, queuedSends: true, queuedAttachments: true })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: false }) }),
    )
    const token = await commentOnPicture(chat)
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: token,
      queue: true,
      uploadIds: ['upload-1'],
    })
    const held = { id: 'sm-1', text: token, createdAt: 1_700_000_000_000, images: ['home.png · 1'] }
    await chat.act(async () => chat.emit({ type: 'queued', messages: [held] }))
    await chat.act(async () => chat.host.querySelector<HTMLButtonElement>('button[aria-label^="Edit: "]')!.click())
    expect(chat.draft()).toBe(token)
    expect(chat.host.textContent).not.toContain("Couldn't restore")
    // The window keeps a draft, and the next test opens the same chat.
    await chat.act(async () => chat.type(''))
  } finally {
    await chat.unmount()
  }
})

test('a comment that waited in the draft takes its picture along when the chat is opened again', async () => {
  for (const comes of ['drawn', 'by the press', 'never'] as const) {
    const before = await mountRemote({ access: 'operate', quotes: true })
    const token = await commentOnPicture(before)
    await before.unmount()
    const chat = await mountRemote({ access: 'operate', quotes: true })
    try {
      await settleTurn(chat)
      await chat.settleReads()
      expect(chat.draft(), comes).toBe(token)
      // Its file is read only after the chat was drawn, and its draft with it.
      if (comes === 'drawn') await chat.act(async () => void drawPicture(chat))
      if (comes === 'by the press') {
        const muted = (event: Event) => event.stopImmediatePropagation()
        chat.document.defaultView!.addEventListener('load', muted, true)
        drawPicture(chat)
        chat.document.defaultView!.removeEventListener('load', muted, true)
      }
      await chat.act(async () => chat.enter())
      await chat.settleReads()
      expect(chat.far['conversation.send'], comes).toHaveBeenCalledExactlyOnceWith({
        key: ref,
        message: token,
        ...(comes === 'never' ? {} : { uploadIds: ['upload-1'] }),
        localTurnId: expect.any(String),
      })
      expect(chat.draft()).toBe('')
    } finally {
      await chat.unmount()
    }
  }
})

test('a comment steered into the running turn of a machine takes the marked copy along', async () => {
  const { useWorkspaceStore } = await import('../../../store/workspaceStore')
  useWorkspaceStore.getState().setFollowUpBehavior('steer')
  const chat = await mountRemote({
    access: 'operate',
    quotes: true,
    steerSends: true,
    capabilities: { ...thread.capabilities!, steer: true },
  })
  try {
    await chat.act(async () =>
      chat.emit({ type: 'event', event: event('approval_resolved', { requestId: 'approval-1', approved: true }) }),
    )
    const token = await commentOnPicture(chat)
    await chat.act(async () => chat.enter())
    expect(chat.far['uploads.begin']).toHaveBeenCalledExactlyOnceWith({
      mediaType: 'image/png',
      byteLength: 8,
      name: 'home.png · 1',
    })
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: ref,
      message: token,
      steer: true,
      uploadIds: ['upload-1'],
      localTurnId: expect.any(String),
    })
  } finally {
    useWorkspaceStore.getState().setFollowUpBehavior('queue')
    await chat.unmount()
  }
})

test('a comment on a picture that a thread saved goes to that thread, with the marked copy', async () => {
  const { createRoot } = await import('react-dom/client')
  const { ArtifactPane } = await import('./artifacts/ArtifactPane')
  const { paneChatOfPairedTab } = await import('./paneChat')
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await mountRemote({ access: 'operate', quotes: true })
  const beside = chat.document.body.appendChild(chat.document.createElement('div'))
  const root = createRoot(beside)
  try {
    chat.studio.capabilities.add('artifacts')
    chat.studio.answers['artifacts.read'] = () => ({ version: 2, mediaType: 'image/png', content: 'iVBORw0KGgo=' })
    // Its row says what it can do: no list of the machine's chats has a thread.
    const row = { ...farChild, capabilities: thread.capabilities }
    await chat.act(async () => chat.emit({ type: 'subagents', subagents: [row] }))
    const { agentId: rootAgentId, chat: paneChat } = paneChatOfPairedTab({
      connectionId: key.connectionId,
      machineName: 'mac-mini',
      remoteWorkspaceId: key.workspaceId,
      remoteAgentId: key.agentId,
    })!
    await chat.act(async () =>
      root.render(
        <ArtifactPane
          owner={{ workspaceId: 'local-workspace', rootAgentId, chat: paneChat }}
          opened={{
            rootAgentId,
            agentId: 'remote-child',
            under: [],
            artifactId: 'home',
            asked: { key: 'first', version: null, turnId: null },
          }}
          onOpenAgent={() => undefined}
        />,
      ),
    )
    await chat.settleReads()
    expect(chat.followed.at(-1), 'the thread is drawn for its artifact').toEqual({ ...key, agentId: 'remote-child' })
    await chat.act(async () => {
      const events = [
        childEvent('user_message', { turnId: 'c1', text: 'Draw the home screen' }),
        childEvent('turn_started', { turnId: 'c1' }),
        childEvent('turn_completed', { turnId: 'c1' }),
      ]
      chat.emit({ type: 'snapshot', page: { events, hasMore: false, beforeCursor: null } }, 'remote-child')
      chat.emit({ type: 'synchronized', seq: events.at(-1)!.seq! }, 'remote-child')
    })
    await chat.act(async () =>
      chat.studio.push(
        'artifacts.list',
        { artifacts: [{ id: 'home', title: 'Home', format: 'picture', versions: [{ version: 2, at: 2 }] }] },
        { ...ref, agentId: 'remote-child' },
      ),
    )
    await chat.settleReads()
    const picture = beside.querySelector('img')!
    beside.querySelector('[data-visual-comments]')!.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100 }) as DOMRect
    await chat.act(async () =>
      picture.dispatchEvent(
        new chat.document.defaultView!.MouseEvent('dblclick', { clientX: 20, clientY: 20, bubbles: true }),
      ),
    )
    await chat.settleReads()
    await chat.act(async () => beside.querySelector<HTMLButtonElement>('[aria-label="Send comment"]')!.click())
    await chat.settleReads()
    expect(chat.far['uploads.begin']).toHaveBeenCalledExactlyOnceWith({
      mediaType: 'image/png',
      byteLength: 8,
      name: 'Home, version 2 · 1',
    })
    expect(chat.far['conversation.send']).toHaveBeenCalledExactlyOnceWith({
      key: { ...ref, agentId: 'remote-child' },
      message: expect.stringMatching(/^\[Quote 1\]\(builddog-quote:.*&src=picture&.*&at=10%2C20\)$/u),
      uploadIds: ['upload-1'],
      localTurnId: expect.any(String),
    })
    expect(chat.draft(), "nothing went into the project's own box").toBe('')
  } finally {
    await chat.act(async () => {
      root.unmount()
      resetSubagentViews()
    })
    await chat.unmount()
  }
})

test('a comment on a picture goes as words to a chat over there that takes no images', async () => {
  const chat = await mountRemote({
    access: 'operate',
    quotes: true,
    capabilities: { ...thread.capabilities!, images: false },
  })
  try {
    await settleTurn(chat)
    const token = await commentOnPicture(chat)
    await chat.act(async () => chat.enter())
    expect(chat.far['uploads.begin']).not.toHaveBeenCalled()
    expect(chat.far['conversation.send'].mock.lastCall![0]).toMatchObject({ message: token })
  } finally {
    await chat.unmount()
  }
})

/** A database of this window's kept chats, of the test's own. */
async function keepChats() {
  const { IDBFactory } = await import('fake-indexeddb')
  const { indexedDbEnvironmentChatSnapshots } = await import('../../../studio/environmentChatSnapshots')
  const snapshots = indexedDbEnvironmentChatSnapshots(new IDBFactory())
  keptChats.current = snapshots
  return snapshots
}

/** Wait, in the pane's own time, until what it shows says so. */
async function until(chat: Awaited<ReturnType<typeof mountRemote>>, done: () => boolean) {
  for (let tries = 0; tries < 200 && !done(); tries++)
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 20)))
  expect(done()).toBe(true)
}

test('a chat whose machine is not connected shows what it last said, read only, until the machine answers', async () => {
  const snapshots = await keepChats()
  const asked = event('user_message', { turnId: 'kept', text: 'Bump the timeout' })
  const last = [
    asked,
    event('turn_started', { turnId: 'kept' }),
    event('content_delta', { turnId: 'kept', text: 'Raised it to ten seconds.' }),
    event('turn_completed', { turnId: 'kept' }),
  ]
  await snapshots.save({ environmentId: 'env-connection', chatId: key.workspaceId, agentId: key.agentId, events: last })
  // The window's list of machines names it, as it does from the start.
  const { knowEnvironments } = await import('../../../studio/environmentChats')
  knowEnvironments([{ environmentId: 'env-connection', routes: ['tailnet:connection'] }])
  const chat = await mountRemote({
    access: 'operate',
    refused: new StudioError('unavailable', 'mac-mini is not answering.'),
  })
  try {
    await until(chat, () => chat.host.textContent?.includes('Raised it to ten seconds.') === true)
    expect(chat.host.textContent).toContain('mac-mini isn’t connected. Showing the conversation as of')
    expect(chat.host.textContent).not.toContain('Connecting to mac-mini.')
    // Read only: the composer takes nothing, and nothing goes.
    expect(chat.composer().getAttribute('contenteditable')).toBe('false')
    await chat.act(async () => chat.type('Try again'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()

    // The row the copy drew, to find again once the live chat replaces it.
    const replyRow = () =>
      Array.from(chat.host.querySelectorAll<HTMLElement>('p, div')).find(
        (each) => each.childElementCount === 0 && each.textContent === 'Raised it to ten seconds.',
      )
    const drawn = replyRow()
    expect(drawn).toBeDefined()

    // The machine answers: its live chat replaces what was kept, whole.
    chat.studio.refuse = () => null
    await until(chat, () => chat.followed.length > 0)
    const live = [
      ...last,
      event('user_message', { turnId: 'since', text: 'And the retries?' }),
      event('turn_started', { turnId: 'since' }),
      event('content_delta', { turnId: 'since', text: 'Three, with backoff.' }),
      event('turn_completed', { turnId: 'since' }),
    ]
    await chat.act(async () => {
      chat.emit({ type: 'snapshot', page: { events: live, hasMore: false, beforeCursor: null }, generation: 'g' })
      chat.emit({ type: 'synchronized', seq: live.at(-1)!.seq!, generation: 'g' })
    })
    expect(chat.host.textContent).not.toContain('Showing the conversation as of')
    expect(chat.host.textContent).toContain('Three, with backoff.')
    // The same row, never drawn again: the list keeps its place at the hand-over.
    expect(replyRow()).toBe(drawn)
    expect(drawn!.isConnected).toBe(true)
  } finally {
    keptChats.current = null
    await chat.unmount()
  }
})

test('a chat over there is kept as last seen once it is at rest, never with its turn still running', async () => {
  const snapshots = await keepChats()
  const kept = () => snapshots.load({ environmentId: 'env-connection', chatId: key.workspaceId }, key.agentId)
  const chat = await mountRemote({ access: 'operate' })
  try {
    // Its turn waits on an approval: nothing is kept that would show it open.
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 700)))
    expect(await kept()).toBeNull()
    await chat.act(async () => {
      chat.emit({ type: 'event', event: event('approval_resolved', { turnId: 'a', requestId: 'approval-1' }) })
      chat.emit({ type: 'event', event: event('content_delta', { turnId: 'a', text: 'It passes now.' }) })
      chat.emit({ type: 'event', event: event('turn_completed', { turnId: 'a' }) })
    })
    await chat.act(async () => new Promise((resolve) => setTimeout(resolve, 700)))
    const saved = await kept()
    expect(saved?.events.at(-1)?.type).toBe('turn_completed')
    expect(saved?.events.some((each) => each.payload?.text === 'It passes now.')).toBe(true)
    expect(saved?.title).toBe('Fix the flaky upload test')
  } finally {
    keptChats.current = null
    await chat.unmount()
  }
})

test('a chat restored before the window knows its machine shows what it last said once the list names it', async () => {
  const { knowEnvironments } = await import('../../../studio/environmentChats')
  // The window's list of machines has not named this one yet.
  knowEnvironments([{ environmentId: 'env-elsewhere', routes: ['ssh:build-box'] }])
  const snapshots = await keepChats()
  const last = [
    event('user_message', { turnId: 'kept', text: 'Bump the timeout' }),
    event('turn_started', { turnId: 'kept' }),
    event('content_delta', { turnId: 'kept', text: 'Raised it to ten seconds.' }),
    event('turn_completed', { turnId: 'kept' }),
  ]
  await snapshots.save({ environmentId: 'env-connection', chatId: key.workspaceId, agentId: key.agentId, events: last })
  const chat = await mountRemote({
    access: 'operate',
    refused: new StudioError('unavailable', 'mac-mini is not answering.'),
  })
  try {
    await chat.settleReads()
    expect(chat.host.textContent).not.toContain('Raised it to ten seconds.')
    knowEnvironments([
      { environmentId: 'env-elsewhere', routes: ['ssh:build-box'] },
      { environmentId: 'env-connection', routes: ['tailnet:connection'] },
    ])
    await until(chat, () => chat.host.textContent?.includes('Raised it to ten seconds.') === true)
    expect(chat.host.textContent).toContain('mac-mini isn’t connected. Showing the conversation as of')
  } finally {
    keptChats.current = null
    await chat.unmount()
  }
})

test('while what a chat last said is drawn and the link is back, nothing the view offers reaches the machine', async () => {
  const snapshots = await keepChats()
  const last = [
    event('user_message', { turnId: 'kept', text: 'Bump the timeout' }),
    event('turn_started', { turnId: 'kept' }),
    event('content_delta', { turnId: 'kept', text: 'Raised it to ten seconds.' }),
    event('turn_completed', { turnId: 'kept' }),
  ]
  await snapshots.save({ environmentId: 'env-connection', chatId: key.workspaceId, agentId: key.agentId, events: last })
  const { knowEnvironments } = await import('../../../studio/environmentChats')
  knowEnvironments([{ environmentId: 'env-connection', routes: ['tailnet:connection'] }])
  const chat = await mountRemote({
    access: 'operate',
    refused: new StudioError('unavailable', 'mac-mini is not answering.'),
    restartSession: true,
    models: remoteModels,
    modelSwitch: true,
    reasoningEffort: true,
    mcpServerActions: true,
    capabilities: {
      ...thread.capabilities!,
      reasoningEfforts: ['low', 'high'],
      mcpServerActions: ['reconnect', 'enable', 'disable'],
    },
    extensions: { skills: [], servers: [failedServer] },
  })
  try {
    await until(chat, () => chat.host.textContent?.includes('Raised it to ten seconds.') === true)
    // The machine answers, and this window follows the chat there again; the
    // live conversation has not reached its fence yet.
    chat.studio.refuse = () => null
    await until(chat, () => chat.followed.length > 0)
    await chat.settleReads()
    expect(chat.host.textContent).toContain('Showing the conversation as of')

    await restartSession(chat)
    const chip = engineChip(chat.host)
    if (chip) {
      await chat.act(async () => chip.click())
      const sonnet = Array.from(chat.document.querySelectorAll<HTMLElement>('[data-model-row="true"]')).find((row) =>
        row.textContent?.includes('Sonnet'),
      )
      if (sonnet) await chat.act(async () => sonnet.click())
    }
    await chat.act(async () => chat.type('/effort high'))
    await chat.act(async () => chat.enter())
    // A message typed now does not go either, however the link stands.
    await chat.act(async () => chat.type('Is it back?'))
    await chat.act(async () => chat.enter())
    if (await openExtensions(chat, true)) {
      const reconnect = Array.from(chat.document.querySelectorAll('button')).find(
        (item) => item.textContent?.trim() === 'Reconnect',
      )
      if (reconnect) await chat.act(async () => reconnect.click())
    }
    for (const method of [
      'conversation.restartSession',
      'conversation.setModel',
      'conversation.setReasoningEffort',
      'conversation.mcpServerAction',
      'conversation.send',
    ] as const)
      expect(chat.far[method], method).not.toHaveBeenCalled()
  } finally {
    keptChats.current = null
    await chat.unmount()
  }
})

test('a live join that fails before its fence leaves what the chat last said drawn, read only', async () => {
  const snapshots = await keepChats()
  const last = [
    event('user_message', { turnId: 'kept', text: 'Bump the timeout' }),
    event('turn_started', { turnId: 'kept' }),
    event('content_delta', { turnId: 'kept', text: 'Raised it to ten seconds.' }),
    event('turn_completed', { turnId: 'kept' }),
  ]
  await snapshots.save({ environmentId: 'env-connection', chatId: key.workspaceId, agentId: key.agentId, events: last })
  const { knowEnvironments } = await import('../../../studio/environmentChats')
  knowEnvironments([{ environmentId: 'env-connection', routes: ['tailnet:connection'] }])
  const chat = await mountRemote({ access: 'operate', refused: new StudioError('unavailable', 'Not answering.') })
  try {
    await until(chat, () => chat.host.textContent?.includes('Raised it to ten seconds.') === true)
    chat.studio.refuse = () => null
    await until(chat, () => chat.followed.length > 0)
    const since = event('content_delta', { turnId: 'since', text: 'Three, with backoff.' })
    await chat.act(async () => {
      chat.emit({
        type: 'snapshot',
        page: { events: [...last, since], hasMore: false, beforeCursor: null },
        generation: 'g',
      })
      chat.studio.frame({ type: 'error', message: 'The stream broke.' })
    })
    expect(chat.host.textContent).toContain('Showing the conversation as of')
    expect(chat.host.textContent).toContain('Raised it to ten seconds.')
    expect(chat.host.textContent).not.toContain('Three, with backoff.')
    expect(chat.composer().getAttribute('contenteditable')).toBe('false')
    await chat.act(async () => chat.type('Is it back?'))
    await chat.act(async () => chat.enter())
    expect(chat.far['conversation.send']).not.toHaveBeenCalled()
  } finally {
    keptChats.current = null
    await chat.unmount()
  }
})

test('a sub-agent opened from what the chat last said takes no message while the copy is drawn', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const snapshots = await keepChats()
  const last = [
    event('user_message', { turnId: 'kept', text: 'Restyle it' }),
    event('turn_started', { turnId: 'kept' }),
    event('tool_started', {
      turnId: 'kept',
      toolUseId: 'toolu_agent',
      name: 'Agent',
      subagentLane: true,
      subagentType: 'general',
      input: { description: 'Restyle the boxes' },
    }),
    event('subagent_status', { toolUseId: 'toolu_agent', taskId: 'task-1', status: 'completed', endedAt: 2 }),
    event('content_delta', { turnId: 'kept', text: 'Restyled.' }),
    event('turn_completed', { turnId: 'kept' }),
  ]
  await snapshots.save({ environmentId: 'env-connection', chatId: key.workspaceId, agentId: key.agentId, events: last })
  const { knowEnvironments } = await import('../../../studio/environmentChats')
  knowEnvironments([{ environmentId: 'env-connection', routes: ['tailnet:connection'] }])
  const chat = await mountRemote({
    access: 'operate',
    refused: new StudioError('unavailable', 'Not answering.'),
    messageSubagents: true,
    capabilities: { ...thread.capabilities!, messageSubagent: true },
  })
  try {
    await until(chat, () => chat.host.textContent?.includes('Restyled.') === true)
    // The machine answers; its live chat has not reached its fence.
    chat.studio.refuse = () => null
    await until(chat, () => chat.followed.length > 0)
    await chat.settleReads()
    const card = Array.from(chat.host.querySelectorAll('button')).find((button) =>
      button.getAttribute('aria-label')?.endsWith('Open it'),
    )
    expect(card).toBeDefined()
    await chat.act(async () => card!.click())
    expect(chat.host.querySelector('[data-subagent-header]')?.textContent).toContain('Restyle the boxes')
    if (chat.host.querySelector('[data-lane-composer]')) await chat.sendInTopBox('Use the blue ones')
    expect(chat.far['conversation.messageSubagent']).not.toHaveBeenCalled()
  } finally {
    await chat.act(async () => resetSubagentViews())
    keptChats.current = null
    await chat.unmount()
  }
})

test('multiple active warnings in a paired chat unify into a single warning area with a dropdown switcher', async () => {
  const chat = await mountRemote({ access: 'operate', usageLimits: true })
  try {
    // Emit a usage-limit warning while live, then drop the paired machine offline so the
    // readiness warning also becomes active at the same time.
    await chat.act(async () => chat.emit(sessionLimitReached()))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    await chat.act(async () => chat.studio.setState(key.connectionId, 'reconnecting'))
    await chat.act(async () => chat.studio.setState(key.connectionId, 'parked'))
    // The drop is said once it has lasted past a short one.
    await chat.act(async () => vi.advanceTimersByTime(CONNECTION_QUIET_MS))

    const tray = chat.host.querySelector<HTMLElement>('[data-composer-tray]')!
    // One warning row is drawn, not two stacked banners.
    expect(tray.querySelectorAll('[data-tray-tone="warn"]')).toHaveLength(1)
    const toggle = tray.querySelector<HTMLButtonElement>('[data-tray-warning-switcher]')!
    expect(toggle).not.toBeNull()
    expect(toggle.textContent).toContain('2/2')
    expect(tray.textContent).toContain('… Your messages will send once it connects.')

    // Opening the dropdown lists the other warning, not the one already shown, and lets the user switch to it.
    await chat.act(async () => toggle.click())
    const items = Array.from(tray.querySelectorAll<HTMLButtonElement>('[role="option"]'))
    expect(items).toHaveLength(1)
    expect(items.some((item) => item.textContent?.includes('Messages you send will queue'))).toBe(false)
    const limitItem = items.find((item) => item.textContent?.includes("Claude's session limit is used up."))!
    await chat.act(async () => limitItem.click())
    expect(tray.querySelectorAll('[data-tray-tone="warn"]')).toHaveLength(1)
    expect(tray.textContent).toContain("Claude's session limit is used up.")
    expect(tray.querySelector('[data-tray-warning-switcher]')?.textContent).toContain('1/2')
  } finally {
    vi.useRealTimers()
    await chat.unmount()
  }
})

test('a workflow in a chat over there has its pill and its board, and Stop on the board stops it on that machine', async () => {
  const { resetSubagentViews } = await import('./subagentViewStack')
  const chat = await mountRemote({
    access: 'operate',
    stopSubagents: true,
    capabilities: { ...thread.capabilities!, stopSubagent: true },
  })
  try {
    await chat.act(async () => {
      chat.emit({
        type: 'event',
        event: event('tool_started', { turnId: 'a', toolUseId: 'toolu_flow', name: 'Workflow', input: {} }),
      })
      chat.emit({
        type: 'event',
        event: event('workflow_updated', {
          taskId: 'task_flow',
          toolUseId: 'toolu_flow',
          name: 'build-items',
          status: 'running',
          phases: [{ index: 1, title: 'Build' }],
          agents: [
            { index: 0, laneId: 'workflow:task_flow:0', label: 'item-a', state: 'running', lastStep: 'Bash: npm test' },
            { index: 1, laneId: 'workflow:task_flow:1', label: 'item-b', state: 'queued' },
          ],
          agentsReported: true,
        }),
      })
    })
    const pill = chat.host.querySelector<HTMLButtonElement>('[data-chat-pill="workflow"]')
    expect(
      Array.from(chat.host.querySelectorAll('[data-chat-pill]')).map((node) => node.getAttribute('data-chat-pill')),
    ).toContain('workflow')
    expect(pill?.textContent).toContain('0/2')
    await chat.act(async () => pill!.click())
    const board = chat.host.querySelector<HTMLElement>('[data-workflow-board]')
    expect(board?.textContent).toContain('build-items')
    expect(board?.textContent).toContain('Bash: npm test')
    const stop = Array.from(board!.querySelectorAll('button')).find((button) => button.textContent === 'Stop workflow')
    expect(stop).toBeDefined()
    await chat.act(async () => stop!.click())
    expect(chat.far['conversation.stopSubagent']).toHaveBeenCalledExactlyOnceWith({ key: ref, toolUseId: 'toolu_flow' })
  } finally {
    await chat.act(async () => resetSubagentViews())
    await chat.unmount()
  }
})

test.each([
  ['a passage too long to carry', true, '', 'あ'.repeat(6000)],
  ['a full message box', true, 'x'.repeat(119_950), 'Start your free trial'],
  ['a full message box, on a machine that gets a blockquote', false, 'x'.repeat(119_950), 'Start your free trial'],
] as const)(
  'a comment on a web page is not taken with %s, and the draft is as it was',
  async (_, quotes, draft, words) => {
    const { mountedChatViewFor } = await import('./mountedChatViews')
    const chat = await mountRemote({ access: 'operate', quotes })
    try {
      await chat.act(async () => chat.type(draft))
      const page = { url: 'http://localhost:5173/pricing', title: 'Pricing' }
      const citation = { turnId: 'browser', quote: words, exact: words, prefix: '', suffix: '', page }
      let taken: boolean | undefined
      await chat.act(async () => {
        const view = mountedChatViewFor('local-workspace', key.agentId)!
        taken = view.insertPageQuote!(citation, null, { comment: 'Too small', send: false })
      })
      expect(taken).toBe(false)
      expect(chat.draft()).toBe(draft)
    } finally {
      await chat.act(async () => chat.type(''))
      await chat.unmount()
    }
  },
)
