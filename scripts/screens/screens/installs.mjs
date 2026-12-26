// Installing an agent: while it runs, once it has failed, and once it is done,
// in first-run setup, on the first-run card and in Settings. And the sub-steps
// of first-run setup, which the walk through setup itself (run.mjs) passes by.
// What a screen is made of is said in ../screens.mjs.
//
// The installers are Claude Code's own command lines, and a stand-in `curl` on
// the walk's PATH answers them, so nothing is downloaded and each state holds
// still for its picture.

import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { closeFreshApps, openFreshApp, worldOf } from '../ui.mjs'

const CLI = 'Claude Code'
/** An agent far down setup's list, whose installer is a `curl` too. */
const LOW_CLI = 'Cursor'

/** What the stand-in `curl` does: hand over a script that never ends, fail, or hand over one that installs. */
const CURL = {
  running: `cat <<'SCRIPT'
echo 'Setting up Claude Code'
echo 'Downloading version 2.1.0'
sleep 600
SCRIPT`,
  offline: 'echo "curl: (6) Could not resolve host: claude.ai" >&2; exit 6',
  working: `cat <<'SCRIPT'
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\\necho "2.1.0 (Claude Code)"\\n' > "$HOME/.local/bin/claude"
chmod +x "$HOME/.local/bin/claude"
echo 'Claude Code 2.1.0 is installed'
SCRIPT`,
}

function plantCurl(bin, how) {
  writeFileSync(join(bin, 'curl'), `#!/bin/sh\n${CURL[how]}\n`, { mode: 0o755 })
}

/** What shows that an install is in the state that its picture is of. */
const REACHED = {
  running: (page) => page.getByText('Downloading version 2.1.0').first(),
  offline: (page, cli) => page.getByText(`${cli} didn’t install`),
  working: (page) => page.getByText(/2\.1\.0 is installed/).first(),
}

async function installAndWait(page, how, cli = CLI) {
  await page.getByRole('button', { name: `Install ${cli}`, exact: true }).click()
  await REACHED[how](page, cli).waitFor({ timeout: 20_000 })
  await page.mouse.move(2, 400)
}

async function setupAgentsStep(ui, name, how) {
  const page = await openFreshApp(ui, {
    name,
    plant: ({ bin }) => plantCurl(bin, how),
    heading: /^Your agents/,
    firstRun: true,
  })
  await page.getByRole('button', { name: 'Get started' }).click()
  const agents = page.getByRole('heading', { name: 'Pick your agents.' })
  // The step before it shows only while there is a setup to bring over.
  await agents.or(page.getByRole('heading', { name: 'Start from your setup.' })).waitFor()
  if (!(await agents.count())) await page.getByRole('button', { name: 'Continue' }).click()
  await agents.waitFor()
  await page.getByRole('button', { name: `Install ${CLI}`, exact: true }).waitFor({ timeout: 20_000 })
  return page
}

/** Goes on through setup until the step with this headline shows. */
async function goOnTo(page, headline) {
  const wanted = page.getByRole('heading', { name: headline })
  const head = page.locator('.setup-headline')
  for (let step = 0; step < 12 && !(await wanted.count()); step += 1) {
    const before = await head.textContent()
    // The chats step waits for its scan, so the press is made again until the step changes.
    for (let press = 0; press < 20 && (await head.textContent()) === before; press += 1) {
      await page.locator('.setup-foot .setup-continue').click()
      await page.waitForTimeout(500)
    }
  }
  await wanted.waitFor()
}

const subStep = (name, parent, tile, headline, settled = null) => ({
  name: `setup-${name}`,
  group: 'First run',
  run: async (ui) => {
    const page = await setupAgentsStep(ui, `step-${name}`, 'offline')
    await goOnTo(page, parent)
    await page.locator('.setup-surface').getByRole('button', { name: tile }).click()
    await page.getByRole('heading', { name: headline }).waitFor()
    await page.waitForTimeout(3000)
    if (settled) await settled(page)
    return page
  },
  after: closeFreshApps,
})

async function settingsAgents(ui, how) {
  plantCurl((await worldOf(ui)).bin, how)
  await ui.settings('agents')
}

const setup = (state, how) => ({
  name: `setup-install-${state}`,
  group: 'First run',
  run: async (ui) => {
    const page = await setupAgentsStep(ui, `install-${state}`, how)
    await installAndWait(page, how)
    return page
  },
  after: closeFreshApps,
})

export default [
  setup('running', 'running'),
  setup('failed', 'offline'),
  setup('done', 'working'),
  // A row under the fold: what failed has to come into view by itself.
  {
    name: 'setup-install-failed-low',
    group: 'First run',
    run: async (ui) => {
      const page = await setupAgentsStep(ui, 'install-failed-low', 'offline')
      await installAndWait(page, 'offline', LOW_CLI)
      await page.waitForTimeout(600)
      return page
    },
    after: closeFreshApps,
  },
  {
    name: 'setup-install-options',
    group: 'First run',
    run: async (ui) => {
      const page = await setupAgentsStep(ui, 'install-options', 'running')
      await page.getByRole('button', { name: `Choose how to install ${CLI}` }).click()
      await page.getByRole('radiogroup', { name: `Installer for ${CLI}` }).waitFor()
      return page
    },
    after: closeFreshApps,
  },
  {
    name: 'setup-sign-in-installing',
    group: 'First run',
    run: async (ui) => {
      const page = await setupAgentsStep(ui, 'sign-in-installing', 'running')
      await installAndWait(page, 'running')
      await goOnTo(page, /^Sign in to/)
      await REACHED.running(page).waitFor()
      return page
    },
    after: closeFreshApps,
  },
  subStep('clone', 'Where do you work?', /^Clone a repository/, 'Clone your repositories.'),
  subStep('machines', 'Build your pack.', /^Other computers/, 'Reach your other computers.'),
  subStep('phone', 'Build your pack.', /^Your phone/, 'Take it with you.'),
  subStep('extensions', 'Build your pack.', /^Extensions/, 'Build your dev environment.'),
  subStep('plugins', 'Build your pack.', /^Connectors and plugins/, 'Plug in your tools.', (page) =>
    // The catalogue is read from the network, and a slow one is pictured as it is.
    page
      .getByRole('status', { name: 'Loading plugins…' })
      .waitFor({ state: 'hidden', timeout: 60_000 })
      .catch(() => undefined),
  ),
  {
    name: 'first-run-install-failed',
    group: 'First run',
    run: async (ui) => {
      const page = await openFreshApp(ui, {
        name: 'card-install',
        plant: ({ bin }) => {
          rmSync(join(bin, 'opencode'))
          plantCurl(bin, 'offline')
        },
        heading: 'Install an agent to start',
      })
      await installAndWait(page, 'offline')
      return page
    },
    after: closeFreshApps,
  },
  {
    name: 'settings-install-running',
    group: 'Settings',
    run: async (ui) => {
      await settingsAgents(ui, 'running')
      await installAndWait(ui.page, 'running')
    },
    after: async (ui) => {
      await ui.click(`Stop installing ${CLI}`)
      await ui.waitFor(ui.button(`Install ${CLI}`))
    },
  },
  {
    name: 'settings-install-failed',
    group: 'Settings',
    run: async (ui) => {
      await settingsAgents(ui, 'offline')
      await installAndWait(ui.page, 'offline')
    },
    // Tried again and then stopped, the row is as it was.
    after: async (ui) => {
      const { bin } = await worldOf(ui)
      plantCurl(bin, 'running')
      await ui.click('Try again')
      await REACHED.running(ui.page).waitFor()
      await ui.click(`Stop installing ${CLI}`)
      await ui.waitFor(ui.button(`Install ${CLI}`))
      rmSync(join(bin, 'curl'))
    },
  },
]
