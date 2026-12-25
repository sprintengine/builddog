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
  { key: 'fail', messages: [{ text: '!fail', until: 'finish this turn' }] },
  // Going on to the next chat answers its question: Escape turns it down.
  { key: 'permission', messages: [{ text: '!permission', until: 'echo hello' }] },
]

async function pickEngine(ui, name) {
  const { page } = ui
  const engine = page
    .getByRole('button', { name: /^Engine: / })
    .filter({ visible: true })
    .first()
  await engine.waitFor({ timeout: 15_000 })
  if ((await engine.getAttribute('aria-label')) === `Engine: ${name}`) return
  await engine.click()
  await page.getByRole('radio', { name, exact: true }).click()
  await page.getByRole('option').filter({ hasText: name }).first().click()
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

/** Opens New chat set up for the stand-in agent in the demo project. */
export async function newStandInChat(ui, { mainCheckout = false, engine = 'OpenCode' } = {}) {
  await ui.newChat()
  const toConversation = ui.page.locator('[aria-label="Start as a conversation instead of terminal"]')
  if (await toConversation.count()) await toConversation.first().evaluate((button) => button.click())
  await pickEngine(ui, engine)
  await pickProject(ui)
  if (mainCheckout) await leaveWorktree(ui)
}

/**
 * Makes a chat of a screen's own with one message, and waits for the words
 * that end its turn (`until`). Without them the turn may still be running. It
 * runs in the project's own checkout, so it leaves no worktree behind, and the
 * screen's `after` deletes it (`deleteChat`).
 */
export async function startChat(ui, text, { until, engine } = {}) {
  await newStandInChat(ui, { mainCheckout: true, engine })
  await sendMessage(ui, text, until)
  await ui.moveMouseAway()
}

async function sendMessage(ui, text, until) {
  await ui.typeInComposer(text)
  await ui.page.keyboard.press('Enter')
  // The words that end the turn, which its row in the sidebar may show too.
  if (until) await ui.page.getByText(until).filter({ visible: true }).last().waitFor({ timeout: REPLY_MS })
  await ui.wait(800)
}

/**
 * Deletes a chat that a screen made, by its first message: stops its turn,
 * settles it and deletes it, which its menu offers once it is settled.
 */
export async function deleteChat(ui, text) {
  const { page } = ui
  await ui.dismiss()
  const row = page.getByRole('treeitem').filter({ hasText: text }).filter({ visible: true }).first()
  await row.click()
  await ui.wait(400)
  const stop = ui.button('Stop responding')
  if (await stop.count()) await stop.click()
  await ui.wait(600)
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Settle', exact: true }).click()
  await ui.wait(600)
  // Settling the chat that shows moves on to another. Back shows it again, and
  // its row with it, which is where a settled chat can be deleted from.
  await ui.command('workspace.history.back')
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete chat…' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Delete/ })
    .last()
    .click()
  await row.waitFor({ state: 'hidden' })
}

export async function seed(ui, log) {
  for (const chat of SEED_CHATS) {
    await newStandInChat(ui, chat)
    for (const { text, until } of chat.messages) await sendMessage(ui, text, until)
    // A chat is named after its first message until it is renamed.
    ui.chats[chat.key] = chat.messages[0].text
    log(`made the "${chat.key}" chat`)
  }
}
