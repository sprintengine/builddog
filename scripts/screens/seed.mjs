// The chats that the screens show, made the way a person makes them: New chat,
// the stand-in agent, the demo project, and a message. The stand-in
// (tests/docker/bin/opencode) answers without a model, and a message that
// starts with `!` makes it use a tool, ask for permission or fail.

const REPLY_MS = 60_000

export const SEED_CHATS = [
  {
    key: 'reply',
    // In the project's own checkout, so the Git and diff panes beside it show
    // the project's changes. The other chats run in worktrees of their own.
    mainCheckout: true,
    messages: [
      { text: 'Walk me through how the lexer splits a line into tokens', until: 'Turn 1.' },
      { text: 'Now keep each token’s start offset', until: 'Turn 2.' },
    ],
  },
  { key: 'tool', messages: [{ text: '!tool', until: 'I pretended to read README.md.' }] },
  { key: 'edit', messages: [{ text: '!edit', until: 'I pretended to keep' }] },
  { key: 'fail', messages: [{ text: '!fail', until: 'failed this turn on purpose' }] },
  // Going on to the next chat answers its question: Escape turns it down.
  { key: 'permission', messages: [{ text: '!permission', until: 'echo hello' }] },
]

async function pickStandInEngine(ui) {
  const { page } = ui
  const engine = page
    .getByRole('button', { name: /^Engine: / })
    .filter({ visible: true })
    .first()
  await engine.waitFor({ timeout: 15_000 })
  if ((await engine.getAttribute('aria-label')) === 'Engine: OpenCode') return
  await engine.click()
  await page.getByRole('radio', { name: 'OpenCode', exact: true }).click()
  await page
    .getByRole('option', { name: /OpenCode/ })
    .first()
    .click()
  await ui.wait(300)
}

async function pickProject(ui) {
  const { page } = ui
  const choose = page.getByRole('button', { name: 'Choose a project' }).filter({ visible: true })
  if (!(await choose.count())) return
  await choose.first().click()
  // Open Folder is answered by BUILDDOG_TEST_OPEN_DIR, with no dialog.
  await page.getByText('Open a folder…').filter({ visible: true }).first().click()
  await ui.wait(800)
}

async function leaveWorktree(ui) {
  const chip = ui.page.getByRole('button', { name: 'Run in a worktree' }).filter({ visible: true }).first()
  if ((await chip.getAttribute('aria-pressed')) === 'false') return
  await chip.click()
  await ui.wait(300)
}

export async function seed(ui, log) {
  const { page } = ui
  for (const chat of SEED_CHATS) {
    await ui.newChat()
    const toConversation = page.locator('[aria-label="Start as a conversation instead of terminal"]')
    if (await toConversation.count()) await toConversation.first().evaluate((button) => button.click())
    await pickStandInEngine(ui)
    await pickProject(ui)
    if (chat.mainCheckout) await leaveWorktree(ui)
    for (const { text, until } of chat.messages) {
      await ui.typeInComposer(text)
      await page.keyboard.press('Enter')
      // The words that end the turn, which its row in the sidebar may show too.
      await page.getByText(until).filter({ visible: true }).last().waitFor({ timeout: REPLY_MS })
      await ui.wait(800)
    }
    // A chat is named after its first message until it is renamed.
    ui.chats[chat.key] = chat.messages[0].text
    log(`made the "${chat.key}" chat`)
  }
}
