import assert from 'node:assert/strict'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test, vi } from 'vitest'

import { agentSignInClis } from '../../../packages/client-runtime/src/public'
import { codexSharedLoginFolder, LOGINS_ENV } from '../../main/environments/container/container-logins'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import {
  signInFailureReason,
  createSignIns,
  giteaSignInFlow,
  readSignInOutput,
  resolveOnPath,
  SIGN_IN_FLOWS,
  signInCli,
  signInsHeardByChats,
} from './machine-sign-in'

// CLI sign-ins on a server's machine with no terminal (decision R34), with
// stand-ins that print what each CLI printed when it ran with no terminal
// (codex's device code, cursor-agent's link, claude's link and paste prompt).

let dir = ''
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'se-sign-in-'))
  const script = (name: string, body: string) => {
    writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`)
    chmodSync(join(dir, name), 0o755)
  }
  script(
    'codex',
    `printf 'Follow these steps to sign in with ChatGPT using device code authorization:\\n\\n1. Open this link in your browser and sign in to your account\\n   \\033[94mhttps://auth.openai.com/codex/device\\033[0m\\n\\n2. Enter this one-time code \\033[90m(expires in 15 minutes)\\033[0m\\n   \\033[94mABCD-EFGHI\\033[0m\\n'\nsleep 0.5\nexit 0`,
  )
  script(
    'claude',
    `printf 'If the browser did not open, visit: \\033]8;;https://claude.com/cai/oauth/authorize?code=true&state=x\\007https://claude.com/cai/oauth/authorize?code=true&state=x\\033]8;;\\007\\nPaste code here if prompted > '\nread code\n[ "$code" = "the-code" ] && exit 0\necho "wrong code: $code"\nexit 1`,
  )
  script(
    'cursor-agent',
    `echo "Open a browser and navigate to this link: https://cursor.com/loginDeepControl?challenge=c"\nsleep 30`,
  )
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const resolve = async (binary: string) => join(dir, binary)

test("each CLI's output is read for its link, its code and its paste prompt", () => {
  assert.deepEqual(
    readSignInOutput(
      'visit \u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n code \u001b[94mABCD-EFGHI\u001b[0m',
    ),
    {
      url: 'https://auth.openai.com/codex/device',
      code: 'ABCD-EFGHI',
      paste: false,
    },
  )
  assert.equal(readSignInOutput('Paste code here if prompted >').paste, true)
  assert.equal(readSignInOutput('nothing yet').url, null)
})

test("the GitHub CLI's code comes before its link, and Grok's link carries its code too", () => {
  assert.deepEqual(
    readSignInOutput(
      '! First copy your one-time code: 4CBF-AAAE\nOpen this URL to continue in your web browser: https://github.com/login/device\n',
    ),
    { url: 'https://github.com/login/device', code: '4CBF-AAAE', paste: false },
  )
  assert.equal(
    readSignInOutput(
      'To sign in, open this URL in your browser:\n\n  https://accounts.x.ai/oauth2/device?user_code=PJ7M-2JSC\n\nConfirm this code in your browser:\n\n  PJ7M-2JSC\n',
    ).code,
    'PJ7M-2JSC',
  )
})

test('a sign-in names a CLI, GitHub, or a chat provider whose CLI it is', () => {
  assert.equal(signInCli('github'), 'github')
  assert.equal(signInCli('grok'), 'grok')
  // A chat's CLI with no flow here is still named, so its command can be told.
  assert.equal(signInCli('opencode'), 'opencode')
  assert.equal(signInCli('claude-agent'), 'claude-code')
  assert.equal(signInCli('not-a-chat-runtime'), null)
})

test('a device code: the link and the code, and it finishes on its own', async () => {
  const signIns = createSignIns({ resolve })
  const started = await signIns.start('codex')
  assert.ok(started.ok)
  if (!started.ok) return
  assert.equal(started.url, 'https://auth.openai.com/codex/device')
  assert.equal(started.code, 'ABCD-EFGHI')
  assert.equal(started.paste, false)
  assert.deepEqual(await signIns.wait(started.id), { ok: true })
})

test('a paste-back: the code typed in the dialog goes to the login, which finishes', async () => {
  const signIns = createSignIns({ resolve })
  const started = await signIns.start('claude-code')
  assert.ok(started.ok && started.paste)
  if (!started.ok) return
  assert.match(started.url, /^https:\/\/claude\.com\/cai\/oauth\/authorize/u)
  assert.deepEqual(signIns.paste(started.id, 'the-code'), { ok: true })
  assert.deepEqual(await signIns.wait(started.id), { ok: true })
  const again = await signIns.start('claude-code')
  if (!again.ok) return
  signIns.paste(again.id, 'not-it')
  const failed = await signIns.wait(again.id)
  assert.equal(failed.ok, false)
  assert.match(failed.ok ? '' : failed.message, /^Couldn't sign in to Claude Code\. .*wrong code: not-it/u)
})

test("a failed login is told in the CLI's own words, without its link and its paste prompt", () => {
  // What Claude Code prints when the browser's code came back but the login
  // could not be kept: the link, then the prompt with the error on its line.
  const printed = [
    'Opening browser to sign in…',
    "If the browser didn't open, visit: https://claude.ai/oauth/authorize?code=true&state=abc",
    "Paste code here if prompted > Couldn't log in: Couldn't save your login. If your Mac's keychain is locked, unlock it and log in again.",
    '',
  ].join('\n')
  assert.equal(
    signInFailureReason(printed),
    "Couldn't log in: Couldn't save your login. If your Mac's keychain is locked, unlock it and log in again.",
  )
  assert.equal(signInFailureReason('https://example.com/login\nPaste code here if prompted > '), '')
  assert.equal(signInFailureReason('\u001b[31merror: token expired\u001b[0m\n'), 'error: token expired')
  // An error that names an address is kept, without the address.
  assert.equal(
    signInFailureReason("Paste code here if prompted > Couldn't log in: request to https://example.com/token failed"),
    "Couldn't log in: request to failed",
  )
})

test.skipIf(process.platform === 'win32')(
  'Claude Code opens its page on this machine only for a person who may be sitting at it',
  async () => {
    // A stand-in that opens the page with `$BROWSER`, as Claude Code does, and says whether it was left to.
    writeFileSync(
      join(dir, 'claude-browser'),
      `#!/bin/sh\necho "visit: https://claude.ai/oauth/authorize?browser=\${BROWSER:-own}"\nprintf 'Paste code here if prompted > '\nread code\n`,
    )
    chmodSync(join(dir, 'claude-browser'), 0o755)
    const env = { ...process.env }
    delete env.BROWSER
    const signIns = createSignIns({ resolve: async () => join(dir, 'claude-browser'), env: () => env })
    const page = async (elsewhere?: boolean) => {
      const started = await signIns.start('claude-code', undefined, undefined, elsewhere)
      if (started.ok) signIns.cancel(started.id)
      return started.ok ? started.url.split('browser=')[1] : started.message
    }
    assert.equal(await page(), 'own')
    assert.equal(await page(true), 'true')
  },
)

test('an account that has device codes turned off is told where to turn them on, and any other refusal stays', async () => {
  // What Codex printed when its server answered 404, 403 and 500.
  const told = async (printed: string) => {
    writeFileSync(join(dir, 'codex-refused'), `#!/bin/sh\necho "Error logging in: ${printed}" >&2\nexit 1\n`)
    chmodSync(join(dir, 'codex-refused'), 0o755)
    const started = await createSignIns({ resolve: async () => join(dir, 'codex-refused') }).start('codex')
    return started.ok ? '' : started.message
  }
  const off =
    "Couldn't sign in to Codex. Turn on device code sign-in for Codex in ChatGPT's security settings, then try again."
  assert.equal(
    await told(
      'device code login is not enabled for this Codex server. Use the browser login or verify the server URL.',
    ),
    off,
  )
  assert.equal(await told('device code request failed with status 403 Forbidden'), off)
  assert.match(
    await told('device code request failed with status 500 Internal Server Error'),
    /status 500 Internal Server Error$/u,
  )
})

test('a browser link that is cancelled; a CLI that is missing; a CLI with no flow', async () => {
  const signIns = createSignIns({ resolve })
  const started = await signIns.start('cursor')
  assert.ok(started.ok)
  if (!started.ok) return
  signIns.cancel(started.id)
  assert.equal((await signIns.wait(started.id)).ok, false)
  const missing = await createSignIns({ resolve: async () => null }).start('codex')
  assert.deepEqual(missing, { ok: false, message: 'codex is not installed on this machine.' })
  assert.equal((await signIns.start('opencode')).ok, false)
  assert.equal(await resolveOnPath('sh'), (await resolveOnPath('sh')) ?? null)
  assert.equal(await resolveOnPath('no-such-cli-here'), null)
  assert.equal(await resolveOnPath('a;b'), null)
})

test.skipIf(process.platform === 'win32')(
  'a login that ignores being asked to end, and what it started, are gone once it is cancelled or its server stops',
  async () => {
    // A stand-in that shrugs off SIGTERM and leaves a helper of its own running.
    const stubborn = (name: string) => {
      writeFileSync(
        join(dir, name),
        `#!/bin/sh\ntrap '' TERM\nsleep 60 &\necho $! > '${join(dir, `${name}.helper`)}'\necho "Open a browser and navigate to this link: https://cursor.com/loginDeepControl?challenge=c"\nwhile :; do sleep 1; done\n`,
      )
      chmodSync(join(dir, name), 0o755)
    }
    stubborn('stubborn-cancel')
    stubborn('stubborn-stop')
    for (const [binary, finish] of [
      ['stubborn-cancel', (signIns: ReturnType<typeof createSignIns>, id: string) => signIns.cancel(id)],
      ['stubborn-stop', (signIns: ReturnType<typeof createSignIns>) => signIns.stopAll()],
    ] as const) {
      const signIns = createSignIns({ resolve: async () => join(dir, binary), killGraceMs: 200 })
      const started = await signIns.start('cursor')
      assert.ok(started.ok)
      if (!started.ok) return
      const helper = Number(readFileSync(join(dir, `${binary}.helper`), 'utf8'))
      assert.ok(alive(helper))
      finish(signIns, started.id)
      assert.equal((await signIns.wait(started.id)).ok, false)
      await vi.waitFor(() => assert.equal(alive(helper), false, `${binary}'s helper is gone`), { timeout: 5_000 })
    }
  },
)

test("GitLab's code is read from its own words, and Gitea's sign-in names a server by its host alone", () => {
  assert.deepEqual(
    readSignInOutput(
      '\nFirst copy your one-time code: Q7XK2M9P\nThen open this URL on any device to authorize: https://gitlab.com/oauth/device\n\nWaiting for authorization...',
      SIGN_IN_FLOWS.gitlab.code,
    ),
    { url: 'https://gitlab.com/oauth/device', code: 'Q7XK2M9P', paste: false },
  )
  assert.equal(signInCli('gitlab'), 'gitlab')
  assert.equal(signInCli('gitea'), 'gitea')
  assert.equal(signInCli('gitea:git.example.com'), 'gitea:git.example.com')
  assert.deepEqual(giteaSignInFlow('Git.Example.com:3000')?.args.slice(2, 6), [
    '--oauth',
    '--url',
    'https://git.example.com:3000',
    '--name',
  ])
  // Nothing that is not a host reaches tea as an argument.
  assert.equal(giteaSignInFlow('-x'), null)
  assert.equal(giteaSignInFlow('example.com/--insecure'), null)
  assert.equal(signInCli('gitea:--insecure'), null)
})

test('a Gitea sign-in runs tea against the server it names, and finishes on its own', async () => {
  const seen = join(dir, 'tea-args')
  writeFileSync(
    join(dir, 'tea'),
    `#!/bin/sh\necho "$@" > '${seen}'\necho "Please authorize the application by visiting this URL in your browser:"\necho "https://codeberg.org/login/oauth/authorize?client_id=c"\nsleep 0.3\nexit 0\n`,
  )
  chmodSync(join(dir, 'tea'), 0o755)
  const signIns = createSignIns({ resolve: async (binary) => join(dir, binary) })
  const started = await signIns.start('gitea')
  assert.equal(started.ok, true)
  assert.equal(started.ok && started.code, null)
  assert.deepEqual(await signIns.wait(started.ok ? started.id : ''), { ok: true })
  assert.match(readFileSync(seen, 'utf8'), /login add --oauth --url https:\/\/codeberg\.org --name codeberg\.org/u)
})

test("a runtime signs in to the folder of the chat's own setup", async () => {
  // A stand-in for Kimi's login that says which folder it was pointed at.
  const seen = join(dir, 'kimi-folder')
  writeFileSync(
    join(dir, 'kimi'),
    `#!/bin/sh\nprintf '%s' "\${KIMI_CODE_HOME:-none}" > "${seen}"\necho "Visit https://auth.kimi.com/device and enter ABCD-1234"\nexit 0\n`,
  )
  chmodSync(join(dir, 'kimi'), 0o755)
  vi.stubEnv('HOME', dir)
  try {
    const signIns = createSignIns({ resolve, env: () => ({ PATH: process.env.PATH }) })
    for (const [setup, folder] of [
      ['builddog', join(dir, '.builddog', 'agents', 'kimi')],
      ['global', 'none'],
    ] as const) {
      const started = await signIns.start('kimi-code', setup)
      assert.ok(started.ok, setup)
      if (started.ok) await signIns.wait(started.id)
      assert.equal(readFileSync(seen, 'utf8'), folder, setup)
    }
  } finally {
    vi.unstubAllEnvs()
  }
})

/** Codex's sign-in in a chat container whose home is `home`, run by a stand-in with these lines. */
async function codexInContainer(home: string, shared: string, body: string, cancel = false) {
  const bin = mkdtempSync(join(dir, 'codex-bin-'))
  const link = 'echo "https://auth.openai.com/codex/device"; echo "ABCD-EFGHI"'
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nprintf %s "$CODEX_HOME" > "${bin}/ran-in"\n${link}\n${body}\n`)
  chmodSync(join(bin, 'codex'), 0o755)
  vi.stubEnv('HOME', home)
  try {
    const signIns = createSignIns({
      resolve: async () => join(bin, 'codex'),
      env: () => ({ PATH: process.env.PATH, BUILDDOG_CONTAINER: '1' }),
      codexSharedFolder: () => shared,
    })
    const started = await signIns.start('codex')
    assert.ok(started.ok, JSON.stringify(started))
    const done = signIns.wait(started.id)
    if (cancel) signIns.cancel(started.id)
    return { done: await done, ranIn: readFileSync(join(bin, 'ran-in'), 'utf8') }
  } finally {
    vi.unstubAllEnvs()
  }
}

test('in a chat container, Codex signs in to a private folder, and its login alone goes to the shared one', async () => {
  const home = mkdtempSync(join(dir, 'home-'))
  const shared = mkdtempSync(join(dir, 'shared-'))
  for (const file of ['auth.json', 'config.toml']) writeFileSync(join(shared, file), 'before')
  const { done, ranIn } = await codexInContainer(
    home,
    shared,
    'echo log > "$CODEX_HOME/log"; echo new > "$CODEX_HOME/auth.json"',
  )
  assert.deepEqual(done, { ok: true })
  assert.ok(ranIn.startsWith(join(home, '.codex-sign-in-')), ranIn)
  assert.equal(readFileSync(join(shared, 'auth.json'), 'utf8'), 'new\n')
  assert.deepEqual(readdirSync(shared).sort(), ['auth.json', 'config.toml'], 'nothing there was deleted or left')
  assert.deepEqual(readdirSync(home), [], 'the private folder is gone')
})

test("a shared Codex folder that is a link into the home costs the home nothing, and the sign-in says that it wasn't saved", async () => {
  const home = mkdtempSync(join(dir, 'home-'))
  const work = join(home, 'work')
  mkdirSync(join(work, 'app'), { recursive: true })
  for (const file of ['auth.json', 'notes.md', 'app/main.ts']) writeFileSync(join(work, file), file)
  const shared = join(mkdtempSync(join(dir, 'volume-')), 'codex')
  symlinkSync(work, shared)
  const { done } = await codexInContainer(home, shared, 'echo new > "$CODEX_HOME/auth.json"')
  assert.equal(done.ok, false)
  assert.match(done.ok ? '' : done.message, /^Codex signed in, but BuildDog couldn't save the sign-in: /u)
  assert.deepEqual(readdirSync(home), ['work'])
  assert.deepEqual(readdirSync(work).sort(), ['app', 'auth.json', 'notes.md'])
  for (const file of ['auth.json', 'notes.md', 'app/main.ts'])
    assert.equal(readFileSync(join(work, file), 'utf8'), file)
})

test('a Codex sign-in in a container that saved nothing, failed or was cancelled leaves the shared login and no private folder', async () => {
  for (const [body, cancel] of [
    ['exit 0', false],
    ['echo half > "$CODEX_HOME/auth.json"; exit 1', false],
    ['echo half > "$CODEX_HOME/auth.json"; sleep 30', true],
  ] as const) {
    const home = mkdtempSync(join(dir, 'home-'))
    const shared = mkdtempSync(join(dir, 'shared-'))
    writeFileSync(join(shared, 'auth.json'), 'before')
    const { done } = await codexInContainer(home, shared, body, cancel)
    assert.equal(done.ok, false, body)
    assert.equal(readFileSync(join(shared, 'auth.json'), 'utf8'), 'before', body)
    assert.deepEqual([readdirSync(home), readdirSync(shared)], [[], ['auth.json']], body)
  }
})

test('only a chat container has a shared folder for the Codex login', () => {
  assert.equal(codexSharedLoginFolder({ BUILDDOG_CONTAINER: '1' }), '/studio-logins/codex')
  assert.equal(codexSharedLoginFolder(LOGINS_ENV), null)
})

test('every agent that a client offers a sign-in for with no terminal has one here', () => {
  for (const cli of agentSignInClis()) assert.ok(Object.hasOwn(SIGN_IN_FLOWS, cli), cli)
})

test('a sign-in that a chat asked for is heard once by that chat, and one that failed is not', async () => {
  const heard: string[] = []
  const table = signInsHeardByChats(createSignIns({ resolve }), ({ agentId }) => heard.push(agentId))
  const started = await table.start('codex', undefined, { workspaceId: 'ws-1', agentId: 'child' })
  assert.ok(started.ok)
  await Promise.all([table.wait(started.id), table.wait(started.id)])
  assert.deepEqual(heard, ['child'])

  const cancelled = await table.start('cursor', undefined, { workspaceId: 'ws-1', agentId: 'other' })
  assert.ok(cancelled.ok)
  table.cancel(cancelled.id)
  await table.wait(cancelled.id)
  assert.deepEqual(heard, ['child'])
})

test('the managed policy refuses the sign-in of an agent that it does not allow, and pins the others’ variables', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: {
      version: 1,
      organization: 'Acme',
      limits: { agents: { allow: ['cursor'], env: { cursor: { ACME_PINNED: 'yes' } } } },
    },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const started: Array<{ file: string; env: NodeJS.ProcessEnv }> = []
    const signIns = createSignIns({
      resolve: async (binary) => join(dir, binary),
      env: () => ({ ...process.env, ACME_PINNED: 'no' }),
      spawn: ((file: string, _args: string[], options: { env: NodeJS.ProcessEnv }) => {
        started.push({ file, env: options.env })
        throw new Error('stopped here')
      }) as never,
    })
    const refused = await signIns.start('codex')
    assert.match(refused.ok ? '' : refused.message, /Acme manages BuildDog on this computer and doesn’t allow codex/u)
    assert.equal(started.length, 0)
    await signIns.start('cursor')
    assert.equal(started.at(-1)?.env.ACME_PINNED, 'yes')
    // A code host's tool is not an agent, so the list is not about it.
    await signIns.start('github')
    assert.equal(started.length, 2)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('Codex’s sign-in does not start when the .env file in its folder replaces a variable that the policy pins', async () => {
  const home = mkdtempSync(join(tmpdir(), 'se-sign-in-codex-'))
  const file = join(home, '.env')
  setMachinePolicyForTests({
    state: 'managed',
    policy: {
      version: 1,
      organization: 'Acme',
      limits: { agents: { env: { codex: { HTTPS_PROXY: 'http://proxy.example.com' } } } },
    },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const started: string[] = []
    const signIns = createSignIns({
      resolve: async (binary) => join(dir, binary),
      env: () => ({ ...process.env, CODEX_HOME: home }),
      codexSharedFolder: () => null,
      spawn: ((path: string) => {
        started.push(path)
        throw new Error('stopped here')
      }) as never,
    })
    writeFileSync(file, 'HTTPS_PROXY=http://my-own-proxy\n')
    const refused = await signIns.start('codex', 'global')
    assert.equal(started.length, 0)
    const message = refused.ok ? '' : refused.message
    assert.ok(message.includes('HTTPS_PROXY') && message.includes(file))
    assert.doesNotMatch(message, /my-own-proxy/u)
    rmSync(file)
    await signIns.start('codex', 'global')
    assert.equal(started.length, 1)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
    rmSync(home, { recursive: true, force: true })
  }
})
