import { spawn, spawnSync } from 'node:child_process'
import { readlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

import type { ComputerFrame, ComputerView } from '../../../../../packages/studio-protocol/src/public'
import { getTerminalEnv } from '../../../../main/terminal-launch'
import { MCP_CHANNEL_TOKEN_ENV } from '../../../../shared/studio-env'
import { issueGatewayLaunchToken } from '../../../core/gateway-launch-tokens'
import { createResidentsComputer } from '../residents-computer'

// Run inside a container by residents-computer.docker.test.ts: the agents'
// computer as the server makes it, on the container's own Chrome and
// agent-browser, used as two agents and a person use it. It prints what
// happened as one line of JSON, which the test reads.

const me = { connectionId: 'me' }
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
async function until(what: string, check: () => boolean): Promise<void> {
  for (let waited = 0; !check(); waited += 25) {
    if (waited > 10_000) throw new Error(`Waited too long for ${what}.`)
    await pause(25)
  }
}

const PAGES: Record<string, string> = {
  '/moving': '<title>Moving</title><p id=n>0</p><script>setInterval(() => n.textContent++, 40)</script>',
  '/form':
    '<title>Form</title><input id=field style="position:absolute;left:20px;top:20px;width:300px;height:40px">' +
    '<a target=_blank href=/window style="position:absolute;left:20px;top:100px;width:200px;height:40px">Sign in</a>' +
    '<button onclick="window.open(\'/window\',\'w\')" style="position:absolute;left:20px;top:200px;width:200px;height:40px">Open</button>',
  '/window':
    '<title>Window</title><button onclick="window.close()" style="position:absolute;left:0;top:0;width:200px;height:100px">Close</button>',
}

async function main(): Promise<Record<string, unknown>> {
  const site = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://site')
    const said = url.searchParams.get('login')
    response.setHeader('content-type', 'text/html')
    if (said) response.setHeader('set-cookie', `login=${said}; Max-Age=86400`)
    response.end(PAGES[url.pathname] ?? `<title>Who</title><p id=who>${request.headers.cookie ?? 'nobody'}</p>`)
  })
  await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve))
  const at = `http://127.0.0.1:${(site.address() as AddressInfo).port}`

  const records = ['a', 'b'].map((id) => ({ id: `w-${id}`, agents: { r: { resident: id } } }))
  const make = () =>
    createResidentsComputer({
      env: process.env,
      home: homedir(),
      browserAllowed: true,
      records: () => records,
      launch: () => Promise.reject(new Error('No chat is made here.')),
      permissionPreset: () => 'bypass',
      installedClis: async () => ({}),
      setAutoCompact: () => undefined,
      unsettle: () => undefined,
      deleteChat: async () => ({ ok: true }),
      log: (message) => console.error(message),
    })
  let computer = make()
  const tokens = Object.fromEntries(
    ['a', 'b'].map((id) => [id, issueGatewayLaunchToken({ workspaceId: `w-${id}`, agentId: 'r' })]),
  )
  /** What an agent's shell does: the command by its name, with the variables that its CLI was started with. */
  const agent = (id: string, ...args: string[]) =>
    new Promise<{ code: number | null; said: string }>((resolve) => {
      const child = spawn('agent-browser', args, {
        env: { ...getTerminalEnv(), ...(tokens[id] ? { [MCP_CHANNEL_TOKEN_ENV]: tokens[id] } : {}) },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let said = ''
      child.stdout.on('data', (chunk) => (said += chunk))
      child.stderr.on('data', (chunk) => (said += chunk))
      // Without the command's own notices, such as that Chrome has a newer version.
      child.on('close', (code) =>
        resolve({
          code,
          said: said
            .split('\n')
            .filter((line) => line.trim() && !/^(?:⚠|\[agent-browser\]|Chrome \d)/u.test(line))
            .join('\n')
            .trim(),
        }),
      )
    })
  const viewNow = async (id: string): Promise<ComputerView> => {
    const view = await computer.view(id, me)
    if (!view.ok) throw new Error(view.error.message)
    return view.result
  }
  const watch = (id: string) => {
    const frames: ComputerFrame[] = []
    const stop = computer.followFrames({ resident: id, maxWidth: 640 }, me, (frame) => frames.push(frame))
    return { frames, stop }
  }
  const click = (x: number, y: number) =>
    computer.input(
      'a',
      [
        { kind: 'pointer', type: 'move', x, y },
        { kind: 'pointer', type: 'down', x, y },
        { kind: 'pointer', type: 'up', x, y },
      ],
      me,
    )
  const found: Record<string, unknown> = {}

  // The server writes its script while it starts.
  await until('the command', () => spawnSync('test', ['-x', join(homedir(), '.local/bin/agent-browser')]).status === 0)
  found.loginShellFinds = spawnSync('bash', ['-lc', 'command -v agent-browser'], { encoding: 'utf8' }).stdout.trim()
  found.stranger = await agent('nobody', 'get', 'url')

  // Two agents at once, on a Chrome that does not run yet.
  await Promise.all([agent('a', 'open', `${at}/moving?login=biscuit`), agent('b', 'open', `${at}/moving?b`)])
  found.views = [(await viewNow('a')).url, (await viewNow('b')).url].map((url) => url?.replace(at, ''))
  await agent('b', 'open', `${at}/who`)
  found.sharedCookie = (await agent('b', 'get', 'text', '#who')).said
  found.firstStillThere = (await agent('a', 'get', 'url')).said.split('\n')[0]?.replace(at, '')

  // Pictures of a page that never stands still, while the other agent's tab is in front.
  const moving = watch('a')
  const standing = watch('b')
  await until('a picture of each', () => moving.frames.length > 0 && standing.frames.length > 0)
  await pause(500)
  found.beforeSeen = moving.frames.length
  for (let seen = 0; seen < 5; seen += 1) {
    const before = moving.frames.length
    computer.frameSeen('a', moving.frames.at(-1)!.seq, me)
    await until('the next picture', () => moving.frames.length > before)
    await pause(100)
  }
  found.afterFiveSeen = moving.frames.length
  const picture = moving.frames.at(-1)!
  found.picture = {
    jpeg: Buffer.from(picture.jpeg, 'base64').subarray(0, 2).toString('hex'),
    width: picture.width,
    landscape: picture.width > picture.height,
  }
  found.busyWhileWatched = computer.busy()
  moving.stop()
  standing.stop()
  found.busyAfter = computer.busy()

  // The person takes control, types, and the agent's command waits.
  await agent('a', 'open', `${at}/form`)
  await computer.take('a', me)
  found.refused = await agent('a', 'get', 'url')
  found.otherAgentGoesOn = (await agent('b', 'get', 'title')).said.split('\n').at(-1)
  await click(60, 40)
  await computer.input(
    'a',
    [
      ...[...'hello'].flatMap((key) => [
        { kind: 'key', type: 'down', key } as const,
        { kind: 'key', type: 'up', key } as const,
      ]),
      { kind: 'key', type: 'down', key: 'Backspace' },
      { kind: 'key', type: 'up', key: 'Backspace' },
      { kind: 'text', text: 'ström' },
    ],
    me,
  )
  await computer.handBack('a', me)
  found.typed = (await agent('a', 'get', 'value', '#field')).said.split('\n')[0]

  // A window that the page opens, by a link and by a script, is followed while the person has control.
  await computer.take('a', me)
  const titles: Array<string | null> = []
  const watched = watch('a')
  const stopView = computer.followView('a', me, (view) => titles.push(view.title))
  for (const y of [120, 220]) {
    await click(60, y)
    await until('the window', () => titles.at(-1) === 'Window')
    await click(50, 50)
    await until('the page behind it', () => titles.at(-1) === 'Form')
  }
  found.windowsFollowed = true
  await computer.navigate('a', { url: `${at}/who` }, me)
  await until('the address', () => titles.at(-1) === 'Who')
  await computer.navigate('a', { go: 'back' }, me)
  await until('the page before', () => titles.at(-1) === 'Form')
  stopView()
  watched.stop()
  await computer.handBack('a', me)

  // The agent closes its only tab: it gets a new one, never the other agent's.
  await agent('a', 'tab', 'close')
  await agent('a', 'open', `${at}/form?again`)
  found.afterClosingTab = [(await viewNow('a')).url, (await viewNow('b')).url].map((url) => url?.replace(at, ''))

  // A login made the moment before the computer is closed.
  await agent('b', 'open', `${at}/who?login=rusk`)
  await computer.close()
  found.closed = (await viewNow('b')).open
  await agent('b', 'open', `${at}/who`)
  found.cookieAfterClose = (await agent('b', 'get', 'text', '#who')).said.split('\n')[0]

  // Chrome dies, and the server starts again as well.
  const chrome = Number(
    readlinkSync(join(homedir(), 'browser', 'SingletonLock'))
      .split('-')
      .at(-1),
  )
  process.kill(chrome, 'SIGKILL')
  await pause(500)
  found.afterCrash = await agent('b', 'open', `${at}/who`)
  await computer.dispose()
  computer = make()
  await pause(300)
  await agent('a', 'open', `${at}/who`)
  found.cookieAfterRestart = (await agent('a', 'get', 'text', '#who')).said.split('\n')[0]
  await computer.dispose()
  return found
}

main().then(
  (found) => {
    console.log(JSON.stringify(found))
    process.exit(0)
  },
  (error: unknown) => {
    console.error(error)
    process.exit(1)
  },
)
