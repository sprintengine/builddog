import assert from 'node:assert/strict'
import { beforeEach, test, vi } from 'vitest'

import type { MeshBrowse, MeshWorkspace } from '../../../../../shared/tailnet-mesh'
import type { EnvironmentChatCreated } from '../../../studio/environmentDiscovery'
import { pendingNewChats, resetPendingChatChanges, startingEnvironmentChat } from '../../../studio/pendingChatChanges'
import type { ShowToastInput } from '../../../store/toastStore'
import type { RemoteNewChatLaunch } from '../agentComposer/NewAgentPanel'
import {
  clearNewChatDraft,
  listNewChatDrafts,
  clearSentNewChatDraft,
  currentNewChatDraftId,
  readNewChatDraft,
  resetNewChatDraftsForTests,
  startAnotherNewChatDraft,
  writeNewChatDraft,
} from '../agentComposer/newChatDraft'
import {
  environmentChatRows,
  NEW_CHAT_GRACE_MS,
  type EnvironmentChatSourceView,
  type RemoteSessionOpenSpec,
} from '../otherMachines/remoteSessionsModel'
import { remoteTargetAnswered } from '../agentComposer/newChatMachines'
import { isRemoteNoProject, isRemoteTypedFolder } from '../agentComposer/remoteProjects'
import { storedRecentSetups } from '../agentComposer/recentSetups'
import { startEnvironmentNewChat, type StartingInFront } from './environmentNewChat'

// New chat on a paired machine draws the chat's row and a pane with the
// message at once, before that machine answers, and the chat takes their
// place when it does. The paired machine is simulated here: its answer is a
// promise that each test settles.

const ROUTE = 'tailnet:c1'
const MINI_ID = '3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a'
const COMMAND = 'cmd-0001'
const WINDOW = 'window-main'
const SENT_AT = 10_000

const launch: RemoteNewChatLaunch = {
  route: ROUTE,
  machineName: 'mac-mini',
  remoteWorkspaceId: 'ws-app',
  remoteWorkspaceName: 'app',
  remoteWorkspaceRoot: '/Users/dev/app',
  prompt: 'Fix the login redirect',
  cli: 'claude-code',
  permissionPreset: 'auto',
  branch: 'main',
  remoteRepository: null,
}

const browse = (workspaces: MeshWorkspace[] = []): MeshBrowse => ({
  connectionId: 'c1',
  reachable: true,
  unreachableReason: null,
  unauthorized: false,
  scopes: ['workspace:read', 'conversation:operate'],
  workspaces,
  gaps: [],
})

/** The paired machine's list as this window has it, asked at `browseAskedAt`. */
const rowsNow = (browseAskedAt: number) => {
  const source: EnvironmentChatSourceView = {
    route: ROUTE,
    machineName: 'mac-mini',
    environmentId: MINI_ID,
    connectionId: 'c1',
    live: true,
    entry: { browse: browse(), browseAskedAt, loading: false, error: null, at: 1, lifecycle: true, access: 'operate' },
  }
  return environmentChatRows({ sources: [source], environments: [], layers: new Map(), made: pendingNewChats() })
}

function harness(sent: RemoteNewChatLaunch = launch) {
  let answer!: (created: EnvironmentChatCreated) => void
  const asked: Array<{ commandId?: string; openLayout?: unknown }> = []
  let inFront: StartingInFront | null = null
  // A door the person opened over the starting pane, which hides it without letting it go.
  let doorOpen = false
  let newChatOpen = true
  const calls: string[] = []
  const toasts: ShowToastInput[] = []
  const opened: RemoteSessionOpenSpec[] = []
  let land!: (landed: boolean) => void
  let clock = SENT_AT
  const reopened: Array<{ draftId: string | null; remoteProject: unknown }> = []
  const remembered: Array<[folder: string, hostId: string | null]> = []
  const laidOut: Array<{ chat: { route: string; chatId: string }; agentId: string; layout: unknown }> = []
  const run = startEnvironmentNewChat(sent, {
    draftKey: WINDOW,
    create: (_target, sent) => {
      asked.push(sent)
      return new Promise((resolve) => (answer = resolve))
    },
    // As the window's own close on purpose does: the draft is forgotten.
    closeNewChat: () => {
      clearNewChatDraft(WINDOW)
      newChatOpen = false
      calls.push('close New chat')
    },
    // As the window does: only the draft that was sent goes, and only the door that shows it closes.
    closeSentNewChat: (sent) => {
      const shown = newChatOpen && currentNewChatDraftId(WINDOW) === sent.id
      if (!clearSentNewChatDraft(sent)) return false
      if (shown) newChatOpen = false
      return shown
    },
    newChatShows: (draftId) => newChatOpen && currentNewChatDraftId(WINDOW) === draftId,
    showStarting: (starting) => {
      inFront = starting
      calls.push('show starting')
    },
    letStartingGo: (commandId) => {
      if (inFront?.commandId === commandId) inFront = null
      calls.push('starting goes')
    },
    startingInFront: (commandId) => inFront?.commandId === commandId,
    startingShown: (commandId) => !doorOpen && inFront?.commandId === commandId,
    reopenNewChat: (draftId, remoteProject) => {
      newChatOpen = true
      reopened.push({ draftId, remoteProject })
    },
    openChat: (spec, options) => {
      opened.push(spec)
      calls.push(`open ${spec.chatId}${options.replacesStarting ? ' in the starting pane' : ''}`)
      return { landed: new Promise<boolean>((resolve) => (land = resolve)) }
    },
    toast: (toast) => void toasts.push(toast),
    rememberProject: (folder, hostId) => void remembered.push([folder, hostId]),
    rememberLayout: (chat, agent, layout) => void laidOut.push({ chat, agentId: agent.agentId, layout }),
    now: () => clock,
    commandId: () => COMMAND,
  })
  return {
    run,
    asked,
    calls,
    toasts,
    opened,
    reopened,
    laidOut,
    remembered,
    answer: (created: EnvironmentChatCreated) => answer(created),
    land: (landed: boolean) => land(landed),
    inFront: () => inFront,
    newChatOpen: () => newChatOpen,
    moveOn: () => (inFront = null),
    openDoor: () => (doorOpen = true),
    parkNewChat: () => (newChatOpen = false),
    tick: (ms: number) => (clock += ms),
  }
}

const startedChat: EnvironmentChatCreated = {
  ok: true,
  environmentId: MINI_ID,
  workspaceId: 'ws-new-chat',
  agentId: 'agent-1',
  title: 'Login redirect',
  providerId: 'claude-agent',
  modelId: 'opus',
  worktree: null,
}

/** Lets the answer reach the code that waits on it. */
const answered = async () => {
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve()
}

beforeEach(() => {
  resetPendingChatChanges()
  resetNewChatDraftsForTests()
  writeNewChatDraft(WINDOW, { prompt: 'Fix the login redirect', files: ['/Users/dev/notes.md'] })
})

test('Enter draws the chat’s row and its pane before the paired machine answers', async () => {
  const chat = harness()
  // Nothing has been answered yet.
  assert.deepEqual(chat.calls, ['close New chat', 'show starting'])
  assert.equal(chat.newChatOpen(), false)
  assert.equal(chat.asked[0]?.commandId, COMMAND, 'the create goes under the id the row is drawn by')
  const pane = chat.inFront()
  assert.equal(pane?.commandId, COMMAND)
  assert.equal(pane?.message.text, 'Fix the login redirect')
  assert.equal(pane?.message.machineName, 'mac-mini')
  const rows = rowsNow(SENT_AT + 100)
  assert.deepEqual(
    rows.map((row) => [row.workspaceId, row.title, row.activity, row.rowMenu]),
    [[COMMAND, 'Fix the login redirect', 'working', false]],
  )
  // A browse long after Enter that does not name it leaves it, since no list ever names a starting chat.
  assert.equal(rowsNow(SENT_AT + NEW_CHAT_GRACE_MS * 4).length, 1)
  chat.answer(startedChat)
  await answered()
  chat.land(true)
  await chat.run
})

test('the answer turns the row and the pane into the chat, in the same place, with no second row', async () => {
  const chat = harness()
  const before = rowsNow(SENT_AT + 100)
  chat.tick(7_000)
  chat.answer(startedChat)
  await answered()
  const after = rowsNow(SENT_AT + 100)
  assert.equal(after.length, 1, 'one row, not the starting one beside the chat')
  assert.equal(after[0]!.workspaceId, 'ws-new-chat')
  assert.equal(after[0]!.title, 'Login redirect')
  assert.equal(after[0]!.recencyAt, before[0]!.recencyAt, 'it keeps the starting row’s place')
  assert.equal(startingEnvironmentChat(ROUTE, COMMAND), null)
  // The chat opens in the starting pane's place, which stays up until the chat's own pane lands.
  assert.deepEqual(chat.calls.slice(2), ['open ws-new-chat in the starting pane'])
  assert.equal(chat.opened[0]?.agent?.agentId, 'agent-1')
  assert.equal(chat.inFront()?.commandId, COMMAND)
  chat.land(true)
  await chat.run
  assert.equal(chat.inFront(), null)
  assert.deepEqual(chat.toasts, [], 'the row and the pane say it started: no toast repeats them')
})

test('a person who moved on is left where they are when the chat starts', async () => {
  const chat = harness()
  chat.moveOn()
  chat.answer(startedChat)
  await chat.run
  assert.deepEqual(chat.opened, [], 'nothing is pulled in front of what the person opened')
  assert.deepEqual(
    rowsNow(SENT_AT + 100).map((row) => row.workspaceId),
    ['ws-new-chat'],
  )
})

test('a person who moved on still gets the layout they picked when they open the chat later', async () => {
  const openLayout = {
    type: 'row' as const,
    children: [
      { type: 'tabset' as const, weight: 20, dock: 'left' as const, tools: ['files' as const] },
      { type: 'tabset' as const, weight: 80, chats: true as const, tools: [] },
    ],
  }
  const chat = harness({ ...launch, openLayout })
  chat.moveOn()
  chat.answer(startedChat)
  await chat.run
  assert.deepEqual(chat.asked[0]?.openLayout, openLayout, 'that machine keeps the layout with the chat')
  assert.deepEqual(chat.opened, [], 'it is not opened in front of them now')
  assert.deepEqual(
    chat.laidOut,
    [{ chat: { route: ROUTE, chatId: 'ws-new-chat' }, agentId: 'agent-1', layout: openLayout }],
    'the layout waits for its view, which arrives when they open its row',
  )
})

test('a refusal takes the row away and opens New chat again on the prompt', async () => {
  const chat = harness()
  chat.answer({ ok: false, code: 'folder_missing', message: 'That folder is not on mac-mini.' })
  await chat.run
  assert.deepEqual(rowsNow(SENT_AT + 100), [], 'no starting row is left')
  assert.equal(chat.inFront(), null)
  assert.equal(chat.newChatOpen(), true)
  const [reopened] = chat.reopened
  assert.deepEqual(reopened?.remoteProject, { route: ROUTE, workspaceId: 'ws-app' })
  const kept = listNewChatDrafts().find((entry) => entry.id === reopened?.draftId)
  assert.equal(kept?.draft.prompt, 'Fix the login redirect')
  assert.deepEqual(kept?.draft.files, ['/Users/dev/notes.md'])
  assert.equal(readNewChatDraft(WINDOW), null, 'the window’s own draft was cleared on Enter')
  assert.deepEqual(
    chat.toasts.map((toast) => [toast.tone, toast.description]),
    [['error', 'That folder is not on mac-mini.']],
  )
})

test('the setup is remembered once that machine has started the chat, and not when it refuses', async () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    },
  })
  try {
    const refused = harness()
    refused.answer({ ok: false, code: 'folder_missing', message: 'That folder is not on mac-mini.' })
    await refused.run
    assert.deepEqual(storedRecentSetups(), [])
    const chat = harness()
    chat.moveOn()
    assert.deepEqual(storedRecentSetups(), [], 'not before the machine has answered')
    chat.answer(startedChat)
    await chat.run
    assert.deepEqual(storedRecentSetups(), [
      { cli: 'claude-code', model: null, reasoning: null, fast: false, preset: 'auto', mode: null },
    ])
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a refusal after the person moved on keeps the prompt in Drafts', async () => {
  const chat = harness()
  chat.moveOn()
  chat.answer({ ok: false, code: 'outdated', message: 'mac-mini is too old.' })
  await chat.run
  assert.deepEqual(chat.reopened, [])
  assert.deepEqual(
    listNewChatDrafts().map((entry) => entry.draft.prompt),
    ['Fix the login redirect'],
  )
  assert.deepEqual(rowsNow(SENT_AT + 100), [])
})

test('a refusal while a door covers the starting pane leaves the door open and keeps the prompt in Drafts', async () => {
  const chat = harness()
  chat.openDoor()
  chat.answer({ ok: false, code: 'folder_missing', message: 'That folder is not on mac-mini.' })
  await chat.run
  assert.deepEqual(chat.reopened, [], 'New chat does not open over the door, which would close it')
  assert.equal(chat.newChatOpen(), false)
  assert.equal(chat.inFront(), null, 'the starting pane is let go, so it does not come back when the door closes')
  assert.deepEqual(
    listNewChatDrafts().map((entry) => entry.draft.prompt),
    ['Fix the login redirect'],
  )
  assert.equal(chat.toasts[0]?.tone, 'error')
})

test('a refusal reopens New chat on the folder typed for that machine, or on no project there', async () => {
  const typed = harness({
    ...launch,
    remoteWorkspaceId: '',
    remoteWorkspaceRoot: '/srv/new-app',
    folder: '/srv/new-app',
  })
  typed.answer({ ok: false, code: 'folder_missing', message: 'That folder is not on mac-mini.' })
  await typed.run
  assert.deepEqual(typed.reopened[0]?.remoteProject, { route: ROUTE, workspaceId: '', folder: '/srv/new-app' })

  resetPendingChatChanges()
  const none = harness({ ...launch, remoteWorkspaceId: '', remoteWorkspaceRoot: null, noProject: true })
  none.answer({ ok: false, code: 'outdated', message: 'mac-mini is too old.' })
  await none.run
  assert.deepEqual(none.reopened[0]?.remoteProject, { route: ROUTE, workspaceId: '', noProject: true })
})

test('New chat reopened on a refused folder or no project keeps that place, not the machine’s one project', () => {
  const answered = (seed: Parameters<typeof remoteTargetAnswered>[2]['seed']) =>
    remoteTargetAnswered(
      {
        target: { route: ROUTE, name: 'mac-mini' },
        workspaces: null,
        projects: null,
        error: null,
        picked: null,
        checkout: null,
        reached: false,
        takesFolder: false,
      },
      {
        route: ROUTE,
        reachable: true,
        unreachableReason: null,
        unauthorized: false,
        workspaces: [
          {
            id: 'ws-app',
            name: 'app',
            mode: 'standard',
            folderPath: '/Users/dev/app',
            repository: null,
            settledAt: null,
          },
        ],
        gaps: [],
        takesFolder: true,
        grantScopes: [],
      },
      { keep: null, seed, folderSeed: null, editedOn: null },
      false,
    ).picked
  assert.equal(answered(null)?.workspaceId, 'ws-app', 'with nothing asked, the one project is picked')
  assert.ok(isRemoteTypedFolder(answered({ route: ROUTE, workspaceId: '', folder: '/srv/new-app' })))
  assert.ok(isRemoteNoProject(answered({ route: ROUTE, workspaceId: '', noProject: true })))
})

const inContainer: RemoteNewChatLaunch = { ...launch, container: { place: { kind: 'local' } } }
const draftWords = () => listNewChatDrafts().map((entry) => entry.draft.prompt)

test("a fresh container's chat takes the place of New chat, and the draft it was sent from goes", async () => {
  const chat = harness(inContainer)
  assert.equal(chat.newChatOpen(), true, 'New chat stays on the setup')
  chat.answer(startedChat)
  await answered()
  assert.equal(chat.newChatOpen(), false)
  assert.deepEqual(draftWords(), [])
  assert.equal(chat.opened.length, 1)
})

test('a draft begun while a fresh container is set up is kept, and New chat stays on it', async () => {
  const chat = harness(inContainer)
  startAnotherNewChatDraft(WINDOW)
  writeNewChatDraft(WINDOW, { prompt: 'Write the release notes' })
  chat.answer(startedChat)
  await answered()
  assert.deepEqual(draftWords(), ['Write the release notes'], 'only the draft that was sent goes')
  assert.equal(chat.newChatOpen(), true)
  assert.deepEqual(chat.opened, [], 'the person is left where they are')
  assert.equal(chat.toasts[0]?.tone, 'good', 'and is told that the chat started')
})

test('words typed on in New chat while a fresh container is set up stay in the box', async () => {
  const chat = harness(inContainer)
  writeNewChatDraft(WINDOW, { prompt: 'Fix the login redirect, and its test' })
  chat.answer(startedChat)
  await answered()
  assert.equal(readNewChatDraft(WINDOW)?.prompt, 'Fix the login redirect, and its test')
  assert.equal(chat.newChatOpen(), true)
})

test("a person who left New chat for another chat stays there when the container's chat is ready", async () => {
  const chat = harness(inContainer)
  chat.parkNewChat()
  chat.answer(startedChat)
  await answered()
  assert.deepEqual(draftWords(), [], 'the draft was sent, so it is not offered again')
  assert.deepEqual(chat.opened, [])
  assert.equal(chat.toasts[0]?.tone, 'good')
})

test('a container that fails says so in New chat, and as a toast to a person who has left it', async () => {
  const told: Array<string | undefined> = []
  const failing = { ...inContainer, onContainerSetup: (setup: { failed?: string }) => void told.push(setup.failed) }
  const refusal: EnvironmentChatCreated = { ok: false, code: 'container_failed', message: 'Docker stopped.' }
  const staying = harness(failing)
  staying.answer(refusal)
  await answered()
  assert.deepEqual(told, ['Docker stopped.'])
  assert.deepEqual(staying.toasts, [], 'the steps on screen say it')

  const left = harness(failing)
  left.parkNewChat()
  left.answer(refusal)
  await answered()
  assert.equal(left.toasts.length, 1)
  assert.equal(left.toasts[0]?.tone, 'error')
  assert.match(left.toasts[0]?.description ?? '', /Docker stopped\. Your message is in Drafts\./u)
  assert.deepEqual(draftWords(), ['Fix the login redirect'])
})

test('a folder that a WSL or fresh-container chat started in is kept as a project; another machine keeps its own', async () => {
  const rememberedFrom = async (sent: Partial<RemoteNewChatLaunch>, created: EnvironmentChatCreated = startedChat) => {
    const chat = harness({ ...launch, remoteWorkspaceId: '', ...sent })
    chat.answer(created)
    await answered()
    return chat.remembered
  }
  const windowsFolder = 'C:\\code\\app'
  const linuxFolder = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app'
  for (const folder of [windowsFolder, linuxFolder])
    assert.deepEqual(await rememberedFrom({ route: 'wsl:Ubuntu', folder, remoteWorkspaceRoot: folder }), [
      [folder, 'wsl:Ubuntu'],
    ])
  assert.deepEqual(
    await rememberedFrom({ route: 'wsl:Ubuntu', noProject: true, remoteWorkspaceRoot: null }),
    [],
    'a chat of no project adds none',
  )
  assert.deepEqual(
    await rememberedFrom({ route: 'ssh:build-box', folder: '/home/dev/app' }),
    [],
    "an SSH machine's path names nothing here, and that machine lists it",
  )
  assert.deepEqual(
    await rememberedFrom(
      { route: 'wsl:Ubuntu', folder: windowsFolder },
      { ok: false, code: 'not_found', message: 'No such folder.' },
    ),
    [],
    'a refused chat started nowhere',
  )
})
