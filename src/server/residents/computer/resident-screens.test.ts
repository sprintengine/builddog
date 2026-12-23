import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ComputerFrame, ComputerView } from '../../../../packages/studio-protocol/src/public'
import type { McpConnectionContext } from '../../../shared/modules/mcp-tools'
import { bindGatewayConversation } from '../../tools/client-tool-gateway'
import { ASK_FOR_HELP_TOOL, createComputerTools, forResidentsOnly } from './computer-tools'
import { createResidentScreens } from './resident-screens'
import type { Browser, Page, SharedBrowserEvents } from './shared-browser'

// Who sees, who has the mouse and which tab, with a stand-in for Chrome. The
// real one is in residents-computer.docker.test.ts.

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

function harness() {
  const pages = new Map<string, Page>()
  const at = new Map<string, string>()
  const sent: Array<{ method: string; params?: Record<string, unknown>; session?: string }> = []
  const ran: string[][] = []
  let events!: SharedBrowserEvents
  let up = false
  let made = 0
  let sessions = 0
  const openPage = (openerId: string | null = null, url = 'about:blank'): Page => {
    const page = { id: `p${++made}`, url, title: '', openerId }
    pages.set(page.id, page)
    events.opened(page)
    return page
  }
  const browser: Browser = {
    async send(method, params, session) {
      sent.push({ method, ...(params ? { params } : {}), ...(session ? { session } : {}) })
      if (method === 'Target.attachToTarget') return { sessionId: `s${++sessions}` }
      if (method === 'Page.getFrameTree')
        return { frameTree: { frame: { id: 'main' }, childFrames: [{ frame: { id: 'inner' } }] } }
      if (method === 'CSS.createStyleSheet') return { styleSheetId: `style of ${String(params?.frameId)}` }
      return {}
    },
    pages,
    settled: async () => undefined,
    envOf: (resident) => ({ AGENT_BROWSER_SESSION: resident }),
    pageOf: async (resident) => at.get(resident) ?? null,
    endSession: async (resident) => void at.delete(resident),
  }
  const screens = createResidentScreens({
    known: (id) => id !== 'nobody',
    browser: (heard) => {
      events = heard
      return {
        now: () => (up ? browser : null),
        running: async () => {
          up = true
          return browser
        },
        close: async () => {
          up = false
          pages.clear()
          heard.ended()
        },
      }
    },
    run: async (args, env) => {
      ran.push([env.AGENT_BROWSER_SESSION!, ...args])
      at.set(env.AGENT_BROWSER_SESSION!, args[1] === 'new' ? openPage().id : args[1]!)
    },
  })
  const closePage = (id: string) => {
    const page = pages.get(id)!
    pages.delete(id)
    events.closed(page)
  }
  const picture = (session: string, data: string) =>
    events.fromSession({
      method: 'Page.screencastFrame',
      sessionId: session,
      params: { data, sessionId: 1, metadata: { deviceWidth: 1280, deviceHeight: 813 } },
    })
  const navigated = (session: string, frame: string) =>
    events.fromSession({ method: 'Page.frameNavigated', sessionId: session, params: { frame: { id: frame } } })
  return { screens, sent, ran, at, pages, openPage, closePage, picture, navigated }
}

const me = { connectionId: 'me' }
const other = { connectionId: 'other' }

test('each agent gets a tab of its own, once', async () => {
  const { screens, ran, at } = harness()
  await Promise.all([screens.begin('a'), screens.begin('a'), screens.begin('b')])
  assert.deepEqual(ran.map((each) => each.join(' ')).sort(), ['a tab new', 'b tab new'])
  assert.notEqual(at.get('a'), at.get('b'))
})

test('an agent whose session is on another agent’s tab is given its own', async () => {
  const { screens, at, ran } = harness()
  await screens.begin('a')
  at.set('b', at.get('a')!)
  await screens.begin('b')
  assert.deepEqual(ran.at(-1), ['b', 'tab', 'new'])
})

test('one client has control at a time, and the agent’s commands wait for it', async () => {
  const { screens } = harness()
  const taken = await screens.take('a', me)
  assert.equal(taken.ok && taken.result.control, 'you')
  const refused = await screens.take('a', other)
  assert.equal(!refused.ok && refused.error.code, 'conflict')
  const seen = await screens.view('a', other)
  assert.equal(seen.ok && seen.result.control, 'someone-else')
  const typed = await screens.input('a', [{ kind: 'text', text: 'x' }], other)
  assert.equal(!typed.ok && typed.error.code, 'conflict')
  const back = await screens.handBack('a', other)
  assert.equal(!back.ok && back.error.code, 'conflict')

  const command = await screens.begin('a')
  assert.match(command.ok ? '' : command.message, /Wait until they hand back/u)
  assert.ok((await screens.begin('b')).ok)
  assert.ok(screens.busy())
  screens.connectionClosed('me')
  assert.equal(screens.busy(), false)
  assert.ok((await screens.begin('a')).ok)
  const nobody = await screens.take('nobody', me)
  assert.equal(!nobody.ok && nobody.error.code, 'not_found')
})

test('drop-down lists are drawn in the page while the person has control, and no longer', async () => {
  const { screens, sent, navigated } = harness()
  await screens.begin('a')
  const styled = () =>
    sent
      .filter((each) => each.method === 'CSS.setStyleSheetText')
      .map((each) => [each.params?.styleSheetId, each.params?.text !== ''])
  await settle()
  assert.deepEqual(styled(), [])
  await screens.take('a', me)
  await settle()
  assert.deepEqual(styled(), [
    ['style of main', true],
    ['style of inner', true],
  ])
  const hand = sent.find((each) => each.method === 'CSS.enable')!.session!
  navigated(hand, 'later')
  await settle()
  assert.deepEqual(styled().at(-1), ['style of later', true])
  await screens.handBack('a', me)
  await settle()
  assert.deepEqual(styled().slice(3), [
    ['style of main', false],
    ['style of inner', false],
    ['style of later', false],
  ])
  assert.equal(sent.at(-1)?.method, 'Target.detachFromTarget')
  navigated(hand, 'after')
  await settle()
  assert.equal(styled().length, 6)
})

test('the newest picture alone is sent, each after the last was seen, and nothing after stopping', async () => {
  const { screens, sent, picture } = harness()
  await screens.begin('a')
  const frames: ComputerFrame[] = []
  const stop = screens.followFrames({ resident: 'a', maxWidth: 600 }, me, (frame) => frames.push(frame))
  await settle()
  const cast = sent.find((each) => each.method === 'Page.startScreencast')!
  assert.equal(cast.params?.maxWidth, 600)
  for (const data of ['one', 'two', 'three']) picture(cast.session!, data)
  assert.deepEqual(
    frames.map((frame) => frame.jpeg),
    ['one'],
  )
  screens.frameSeen('a', frames[0]!.seq + 7, me)
  screens.frameSeen('a', frames[0]!.seq, other)
  assert.equal(frames.length, 1)
  screens.frameSeen('a', frames[0]!.seq, me)
  assert.deepEqual(
    frames.map((frame) => frame.jpeg),
    ['one', 'three'],
  )
  assert.deepEqual([frames[1]!.width, frames[1]!.height], [1280, 813])
  assert.ok(screens.busy())
  stop()
  assert.equal(screens.busy(), false)
  assert.ok(sent.some((each) => each.method === 'Target.detachFromTarget' && each.params?.sessionId === cast.session))
  picture(cast.session!, 'four')
  assert.equal(frames.length, 2)
})

test('while the person has control, the view follows a window that the page opens and goes back when it closes', async () => {
  const { screens, ran, at, openPage, closePage } = harness()
  await screens.begin('a')
  const first = at.get('a')!
  const views: ComputerView[] = []
  screens.followView('a', me, (view) => views.push(view))
  await screens.take('a', me)
  const popup = openPage(first, 'https://example.com/sign-in')
  await settle()
  assert.deepEqual(ran.at(-1), ['a', 'tab', popup.id])
  assert.equal(views.at(-1)?.url, 'https://example.com/sign-in')
  closePage(popup.id)
  await settle()
  assert.deepEqual(ran.at(-1), ['a', 'tab', first])
})

test('a request for help is shown until the person hands back', async () => {
  const { screens } = harness()
  const views: ComputerView[] = []
  screens.followView('a', me, (view) => views.push(view))
  const asked = screens.askForHelp('a', 'Please sign in.')
  assert.equal(views.at(-1)?.help?.reason, 'Please sign in.')
  assert.equal(await screens.askForHelp('a', 'Again.'), 'already-asked')
  await screens.take('a', me)
  screens.connectionClosed('me')
  assert.equal(views.at(-1)?.help?.reason, 'Please sign in.')
  await screens.handBack('a', me)
  assert.equal(await asked, 'handed-back')
  assert.equal(views.at(-1)?.help, null)
  assert.equal(await screens.askForHelp('a', 'Please.', { limitMs: 5 }), 'timed-out')
  const stopped = new AbortController()
  const waiting = screens.askForHelp('a', 'Please.', { signal: stopped.signal })
  stopped.abort()
  assert.equal(await waiting, 'cancelled')
  assert.equal(screens.busy(), false)
})

test('without a browser nothing opens, and the view says so', async () => {
  const screens = createResidentScreens({ known: () => true, browser: null, run: async () => undefined })
  const view = await screens.view('a', me)
  assert.equal(view.ok && view.result.available, false)
  assert.equal((await screens.take('a', me)).ok, false)
  assert.equal((await screens.begin('a')).ok, false)
  assert.ok((await screens.close()).ok)
})

test('only an agent’s own chat is offered computer.ask_for_help', async () => {
  const asked: string[] = []
  const deps = {
    browser: true,
    residentOf: ({ workspaceId }: { workspaceId?: string }) => (workspaceId === 'w-1' ? 'a' : null),
    askForHelp: async (resident: string, reason: string) => {
      asked.push(`${resident}: ${reason}`)
      return 'handed-back' as const
    },
  }
  const tools = createComputerTools(deps)
  const contextOf = (workspaceId: string): McpConnectionContext => {
    const context: McpConnectionContext = { metadata: { kind: 'studio-agent' } }
    bindGatewayConversation(context, { workspaceId, agentId: 'r' })
    return context
  }
  const names = (context?: McpConnectionContext) => forResidentsOnly(deps, tools, context).map((tool) => tool.name)
  assert.deepEqual(names(contextOf('w-1')), [ASK_FOR_HELP_TOOL])
  assert.deepEqual(names(contextOf('w-2')), [])
  // What a connection only says about itself is not enough.
  assert.deepEqual(names({ metadata: { kind: 'external-local', workspaceId: 'w-1' } }), [])

  const answered = await tools[0]!.handler({ reason: 'Please sign in.' }, contextOf('w-1'))
  assert.equal(answered.structuredContent?.outcome, 'handed-back')
  assert.deepEqual(asked, ['a: Please sign in.'])
  assert.ok((await tools[0]!.handler({ reason: 'Please sign in.' }, contextOf('w-2'))).isError)
  assert.ok((await tools[0]!.handler({ reason: ' ' }, contextOf('w-1'))).isError)
})
