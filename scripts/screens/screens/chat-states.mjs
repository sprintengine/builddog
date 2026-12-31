// What a chat looks like in each state that a turn can bring it to, and the
// menus and cards that open in it. The stand-in agents make the states.
// What a screen is made of is said in ../screens.mjs.

import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

import { deleteChat, startChat } from '../seed.mjs'
import { STAND_IN_CLAUDE, ownChat, showsText, useClaudeCommand } from './chat.mjs'

const menuItem = (ui, name) => ui.page.getByRole('menuitem', { name }).filter({ visible: true }).first()

/** Picks a small picture and a text file, as a person does. They are files on disk, because the chat keeps their paths. */
export async function attachFiles(ui) {
  const files = [
    { path: join(ui.world.home, 'spans.png'), bytes: stripes(320, 200) },
    { path: join(ui.world.home, 'lexer.log'), bytes: 'lexed 84 tokens\n' },
  ]
  for (const { path, bytes } of files) writeFileSync(path, bytes)
  await ui.page
    .locator('input[type=file]')
    .last()
    .setInputFiles(files.map((each) => each.path))
  await ui.waitFor(ui.button('Remove lexer.log'))
}

/** Comments on two spots of a picture that was sent, and sends the comments: the copy that goes with them has the rings. */
async function sendPictureComments(ui) {
  const { page } = ui
  const path = join(ui.world.home, 'checkout.png')
  writeFileSync(path, stripes(1440, 900))
  await page.locator(':has(> input[type=file]):visible').last().locator('> input[type=file]').setInputFiles(path)
  await ui.waitFor(ui.button('Remove checkout.png'))
  await ui.typeInComposer('What do you make of this?')
  await page.keyboard.press('Enter')
  const sent = page.locator('[data-sent-pictures] img')
  await sent.first().click()
  const viewer = page.getByRole('dialog').last()
  await ui.waitFor(viewer.getByRole('img'))
  await ui.wait(500)
  const box = await viewer.getByRole('img').last().boundingBox()
  for (const [x, y, words] of [
    [0.8, 0.72, 'Make this green'],
    [0.2, 0.3, 'This heading is too small'],
  ]) {
    await page.mouse.dblclick(box.x + box.width * x, box.y + box.height * y)
    await ui.wait(500)
    await page.keyboard.type(words)
    await page.keyboard.press('Enter')
    await ui.wait(500)
  }
  await viewer.getByRole('button', { name: /^Send 2 comments/ }).click()
  await ui.waitFor(sent.nth(1))
  await ui.waitFor(page.getByText('Attached image').last())
  // The reply says back all that it was sent, which is taller than the window.
  await sent.nth(1).evaluate((picture) => picture.scrollIntoView({ block: 'center' }))
  await ui.wait(800)
  await ui.moveMouseAway()
}

/** Sends pictures of the shapes that people paste: a window, a phone's screen, a strip and an icon. */
async function sendPictures(ui) {
  const shapes = { window: [1440, 900], phone: [390, 844], strip: [900, 120], icon: [24, 24] }
  const paths = Object.entries(shapes).map(([name, [width, height]]) => {
    const path = join(ui.world.home, `${name}.png`)
    writeFileSync(path, stripes(width, height))
    return path
  })
  // New chat keeps a file field of its own, out of sight, behind the chat it began.
  await ui.page.locator(':has(> input[type=file]):visible').last().locator('> input[type=file]').setInputFiles(paths)
  await ui.waitFor(ui.button('Remove icon.png'))
  await ui.typeInComposer('What do these show?')
  await ui.page.keyboard.press('Enter')
  await ui.waitFor(ui.page.locator('[data-sent-pictures] img').nth(3))
  await ui.waitFor(ui.page.getByText('you said "What do these show?'))
  await ui.moveMouseAway()
}

/** A PNG of blue and white stripes, written here so that no picture has to be kept in the tree. */
function stripes(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const size = Buffer.alloc(4)
    size.writeUInt32BE(data.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([size, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const rows = Array.from({ length: height }, (_, y) => {
    const colour = Math.floor(y / 25) % 2 ? [255, 255, 255] : [58, 110, 165]
    return Buffer.from([0, ...Array.from({ length: width }, () => colour).flat()])
  })
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const data = chunk('IDAT', deflateSync(Buffer.concat(rows)))
  return Buffer.concat([signature, chunk('IHDR', header), data, chunk('IEND', Buffer.alloc(0))])
}

export async function removeAttachments(ui) {
  await ui.click('Remove spans.png')
  await ui.click('Remove lexer.log')
}

/** A menu page of the "+" menu, opened in the chat that has two turns. */
const optionsPage = (name, item, until) => ({
  name,
  group: 'Chat',
  run: async (ui) => {
    await ui.openChat('reply')
    await ui.click('Options')
    await menuItem(ui, item).click()
    await ui.waitFor(ui.page.getByText(until, { exact: true }))
    await ui.moveMouseAway()
  },
})

const withClaude = {
  engine: 'Claude Code',
  before: (ui) => useClaudeCommand(ui, STAND_IN_CLAUDE, STAND_IN_CLAUDE),
  after: (ui) => useClaudeCommand(ui, 'claude', 'Couldn’t find claude'),
}

const PLAN_MESSAGE = '!plan the start offsets'

const FAILS_LATER = '!fail later, out of sight'

// OpenCode is sent a picture as a file, and a click opens a file in the
// system's own app. New chat keeps the picture itself, and opens it here.
async function openPicture(ui) {
  await ui.newChat()
  await attachFiles(ui)
  // The middle of the thumbnail belongs to its Remove button.
  await ui.button('Open spans.png').click({ position: { x: 8, y: 40 } })
  const viewer = ui.page.getByRole('dialog').last()
  await ui.waitFor(viewer.getByRole('img'))
  return viewer
}

// A wide window keeps the details beside the chat until they are hidden.
async function hideDetails(ui) {
  await ui.dismiss()
  const hide = ui.button('Hide agent details')
  if (await hide.count()) await hide.click()
}

// One Escape for each thing that is open, because one more leaves New chat.
async function closePicture(ui) {
  const open = ui.page.locator('[role=menu], [role=dialog]').filter({ visible: true })
  for (let left = await open.count(); left > 0; left -= 1) {
    await ui.press('Escape')
    await ui.wait(300)
  }
  await removeAttachments(ui)
}

async function openTabMenu(ui) {
  await ui.openChat('reply')
  await ui.page
    .getByRole('tab', { name: /^Walk me through/ })
    .first()
    .click({ button: 'right' })
}

/** Selects the first words of the last reply with the pointer, as a person does. */
async function selectReply(ui) {
  const box = await ui.page.getByText('you said "Now keep').filter({ visible: true }).last().boundingBox()
  await ui.page.mouse.move(box.x + 2, box.y + 8)
  await ui.page.mouse.down()
  await ui.page.mouse.move(box.x + 200, box.y + 8, { steps: 5 })
  await ui.page.mouse.up()
  await ui.wait(500)
}

const clearSelection = (ui) => ui.page.evaluate(() => window.getSelection()?.removeAllRanges())

const drag = (ui, events) =>
  ui.page.evaluate((names) => {
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'spans.png', { type: 'image/png' }))
    const over = [...document.querySelectorAll('[data-composer-field]')].at(-1)
    const options = { dataTransfer: data, bubbles: true, cancelable: true }
    for (const name of names) over.dispatchEvent(new DragEvent(name, options))
  }, events)

export default [
  ownChat({
    name: 'chat-tasks',
    covers: ['pill:tasks'],
    message: '!tasks for the offsets',
    until: 'One step is done and two are left.',
    show: async (ui) => {
      await ui.click('Tasks, 1 of 3 done')
      await ui.waitFor(ui.page.getByRole('list', { name: /^Task list/ }))
    },
  }),
  ownChat({
    name: 'chat-agents',
    covers: ['pill:agents'],
    message: '!agents on the parser',
    show: async (ui) => {
      await ui.waitFor(ui.button('See subagents'))
      await ui.click('1 sub-agent working')
      await ui.waitFor(ui.page.getByRole('dialog', { name: '1 sub-agent working' }))
      await ui.moveMouseAway()
    },
  }),
  ownChat({
    // The chat of an agent that the chat's own agent sent off.
    name: 'chat-agent-open',
    message: '!agents and open one',
    show: async (ui) => {
      await ui.click(/^general agent: Check the parser/)
      await ui.waitFor(ui.page.getByRole('navigation', { name: 'Back up to the chat' }))
      await ui.moveMouseAway()
    },
    leave: (ui) => ui.click(/^Go to/),
  }),
  ownChat({
    name: 'chat-failed-step',
    message: '!broken test',
    until: 'One test fails',
    show: async (ui) => {
      await ui.click(/^Ran npm script test/)
      await ui.waitFor(ui.button('Copy output'))
      await ui.moveMouseAway()
    },
  }),
  ownChat({
    name: 'chat-context-full',
    message: '!full of files',
    until: 'This chat has read a lot of files.',
    show: showsText(/^This chat is 93% full/),
  }),
  ownChat({
    name: 'chat-context-window',
    covers: ['menu:ContextBreakdown'],
    message: '!full and how much of it',
    until: 'This chat has read a lot of files.',
    show: async (ui) => {
      await ui.button(/^Context 93% used/).click()
      await ui.waitFor(ui.page.getByRole('dialog', { name: 'Context window' }))
    },
  }),
  ownChat({
    // A message sent while the agent works waits for its turn.
    name: 'chat-queued-message',
    message: '!working with one waiting',
    until: 'how the parser reads its tokens',
    show: async (ui) => {
      await ui.typeInComposer('Then add a test for empty input')
      await ui.press('Enter')
      await ui.waitFor(ui.page.getByRole('group', { name: 'Queued message' }))
      await ui.moveMouseAway()
    },
    leave: (ui) => ui.click('Remove'),
  }),
  ownChat({
    name: 'chat-stopped',
    message: '!working until it is stopped',
    until: 'how the parser reads its tokens',
    show: async (ui) => {
      await ui.click('Stop responding')
      await ui.waitFor(ui.button('Continue'))
      await ui.moveMouseAway()
    },
  }),
  ownChat({
    name: 'chat-plan',
    ...withClaude,
    message: PLAN_MESSAGE,
    show: (ui) => ui.waitFor(ui.button('Approve plan')),
  }),
  ownChat({
    // A plan that was sent back stays in the chat, with its answer.
    name: 'chat-plan-answered',
    ...withClaude,
    message: '!plan and send it back',
    show: async (ui) => {
      await ui.click('Keep planning')
      await showsText('Sent back for more planning')(ui)
      await ui.moveMouseAway()
    },
  }),
  ownChat({
    name: 'chat-api-billing',
    ...withClaude,
    message: '!key pays for this',
    until: 'you said "!key',
    show: showsText(/^This chat uses an API key/),
  }),
  ownChat({
    // A message set to go out later, in the chat's row of pills.
    name: 'chat-scheduled-message',
    covers: ['pill:scheduled'],
    message: 'What does the lexer drop?',
    until: 'you said "What does',
    show: async (ui) => {
      await ui.typeInComposer('Now write that down')
      await ui.click('Options')
      await menuItem(ui, 'Schedule').click()
      await ui.page.getByRole('menuitemradio', { name: /^Tomorrow morning/ }).click()
      // Picking a time leaves the menu open.
      await ui.dismiss()
      await ui.click('Schedule')
      await ui.click('1 scheduled message')
      await ui.waitFor(ui.page.getByRole('dialog').getByText('Now write that down'))
      await ui.moveMouseAway()
    },
  }),
  {
    name: 'chat-attachments',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await attachFiles(ui)
      await ui.moveMouseAway()
    },
    after: removeAttachments,
  },
  ownChat({
    name: 'chat-sent-pictures',
    message: 'Pictures are next',
    until: 'Turn 1.',
    show: sendPictures,
  }),
  ownChat({
    // An agent that reads pictures is sent them whole, rather than by their paths.
    name: 'chat-sent-pictures-claude',
    ...withClaude,
    message: 'More pictures are next',
    until: 'you said "More pictures',
    show: sendPictures,
  }),
  {
    name: 'chat-details',
    group: 'Chat',
    covers: ['menu:BandPanelToggle'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.click('Show agent details')
      await ui.waitFor(ui.page.getByLabel('Agent details', { exact: true }).getByText('Permissions', { exact: true }))
      await ui.moveMouseAway()
    },
    after: hideDetails,
  },
  {
    // The time that the message being written goes out, and its card.
    name: 'chat-send-time',
    group: 'Chat',
    covers: ['menu:SendTimeEditor'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.click('Options')
      await menuItem(ui, 'Schedule').click()
      await ui.page.getByRole('menuitemradio', { name: /^Tomorrow morning/ }).click()
      await ui.page
        .getByRole('button', { name: /Tomorrow/ })
        .filter({ visible: true })
        .first()
        .click()
      await ui.waitFor(ui.page.getByRole('dialog').getByRole('button', { name: /^In 1 hour/ }))
      await ui.moveMouseAway()
    },
    after: async (ui) => {
      await ui.page.keyboard.press('Escape')
      await ui.click(/^Don't schedule/)
    },
  },
  {
    name: 'chat-permissions-menu',
    group: 'Chat',
    covers: ['menu:spawnFooter'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.click('Show agent details')
      await ui.click(/^Permissions:/)
      await ui.waitFor(ui.page.getByRole('menuitemradio'))
      await ui.moveMouseAway()
    },
    after: hideDetails,
  },
  {
    name: 'chat-file-menu',
    group: 'Chat',
    covers: ['menu:ComposerFileChip'],
    run: async (ui) => {
      await ui.openChat('reply')
      await attachFiles(ui)
      await ui.button('Open lexer.log').click({ button: 'right' })
      await ui.waitFor(ui.page.getByRole('menuitem'))
    },
    after: async (ui) => {
      await ui.dismiss()
      await removeAttachments(ui)
    },
  },
  ownChat({
    // What a comment on a picture sends: the picture, with a ring at each spot.
    ...withClaude,
    name: 'chat-picture-ringed',
    message: 'Look at this',
    until: 'you said',
    show: sendPictureComments,
  }),
  {
    // A picture of the message that is being written, opened large.
    name: 'chat-picture',
    group: 'Chat',
    run: async (ui) => {
      await openPicture(ui)
    },
    after: closePicture,
  },
  {
    name: 'chat-picture-menu',
    group: 'Chat',
    covers: ['menu:pictureViewer'],
    run: async (ui) => {
      const picture = await openPicture(ui)
      await picture.getByRole('img').last().click({ button: 'right' })
      await ui.waitFor(ui.page.getByRole('menuitem'))
    },
    after: closePicture,
  },
  ownChat({
    name: 'chat-link-menu',
    covers: ['menu:TerminalLinkMenu'],
    message: 'See https://example.com/docs for the grammar',
    until: 'Turn 1.',
    show: async (ui) => {
      await ui.page.getByRole('log').getByRole('link').last().click({ button: 'right' })
      await ui.waitFor(ui.page.getByRole('menuitem'))
    },
  }),
  ownChat({
    // What a person can allow beside this one step.
    name: 'chat-allow-menu',
    covers: ['menu:pendingDock'],
    message: '!permission and what else',
    show: async (ui) => {
      await ui.page.getByRole('button', { name: /^More ways to allow/i }).click()
      await ui.waitFor(ui.page.getByRole('menuitem'))
    },
  }),
  optionsPage('chat-schedule-menu', 'Schedule', 'Send this message later'),
  optionsPage('chat-knowledge-menu', 'Knowledge base', 'GitHub repository'),
  optionsPage('chat-fork-menu', 'Fork from…', 'Fork from'),
  optionsPage('chat-rewind-menu', 'Rewind to…', 'Rewind to'),
  {
    name: 'chat-all-actions',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.click('Options')
      await menuItem(ui, 'All actions for this chat…').click()
      await ui.waitFor(ui.page.getByRole('dialog', { name: 'Actions' }))
      await ui.moveMouseAway()
    },
  },
  {
    // A chat whose agent has no skill to offer.
    name: 'chat-skills-empty',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.click('Skills')
      await ui.waitFor(ui.page.getByText(/has no skills yet/))
    },
  },
  ownChat({
    // A file really changes while the turn runs: with none, there is only a toast that says so.
    name: 'chat-revert-files',
    message: '!working while a file changes',
    until: 'how the parser reads its tokens',
    show: async (ui) => {
      writeFileSync(join(ui.world.project, 'offsets.ts'), 'export type Offset = number\n')
      await ui.click('Stop responding')
      await ui.waitFor(ui.button('Continue'))
      await ui.page.getByRole('log').getByText('!working while a file changes').first().hover()
      await ui.page.getByRole('button', { name: 'Revert to before this turn' }).last().click()
      await ui.waitFor(ui.page.getByRole('dialog', { name: 'Revert to before this turn?' }))
      await ui.moveMouseAway()
    },
    leave: (ui) => ui.click('Cancel'),
    after: (ui) => rmSync(join(ui.world.project, 'offsets.ts'), { force: true }),
  }),
  {
    name: 'chat-message-menu',
    group: 'Chat',
    covers: ['menu:messageCopyMenu'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.page.getByText('you said "Now keep').filter({ visible: true }).last().click({ button: 'right' })
      await ui.waitFor(menuItem(ui, 'Copy as Markdown'))
    },
  },
  {
    name: 'chat-composer-menu',
    group: 'Chat',
    covers: ['menu:composerControls'],
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.composer().click({ button: 'right' })
      await ui.waitFor(menuItem(ui, /^Select all/))
    },
  },
  {
    // The words that a person selects in a reply can be quoted in the next message.
    name: 'chat-quote-selection',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await selectReply(ui)
      await ui.waitFor(ui.button('Quote'))
    },
    after: clearSelection,
  },
  {
    // The quote in the message box, with its card.
    name: 'chat-quote',
    group: 'Chat',
    covers: ['menu:chatQuotes'],
    run: async (ui) => {
      await ui.openChat('reply')
      await selectReply(ui)
      await ui.click('Quote')
      await ui.wait(600)
    },
    after: async (ui) => {
      await clearSelection(ui)
      await ui.dismiss()
      await ui.clearComposer()
    },
  },
  ownChat({
    name: 'chat-table-menu',
    covers: ['menu:markdown'],
    message: '!rich table',
    until: 'Hand them to the parser.',
    show: async (ui) => {
      await ui.click('Copy table as')
      await ui.waitFor(ui.page.getByRole('menuitem'))
    },
  }),
  {
    name: 'chat-tab-menu',
    group: 'Chat',
    covers: ['menu:WorkspaceLayout'],
    run: async (ui) => {
      await openTabMenu(ui)
      await ui.waitFor(menuItem(ui, 'Move to new window'))
    },
  },
  {
    name: 'chat-export-menu',
    group: 'Chat',
    run: async (ui) => {
      await openTabMenu(ui)
      await menuItem(ui, 'Export chat').hover()
      await ui.press('ArrowRight')
      await ui.waitFor(menuItem(ui, 'Word document…'))
    },
  },
  {
    name: 'chat-replay',
    group: 'Chat',
    run: async (ui) => {
      await openTabMenu(ui)
      await menuItem(ui, 'Replay conversation').click()
      await ui.waitFor(ui.page.getByText(/^Replay/))
      // On to the end of the chat, so that the picture does not depend on the moment.
      for (let turn = 0; turn < 3; turn += 1) await ui.press('ArrowRight')
      await ui.waitFor(ui.page.getByText('Turn 2.'))
      await ui.moveMouseAway()
    },
  },
  {
    // A picture dragged over the chat, before it is let go.
    name: 'chat-drop-files',
    group: 'Chat',
    run: async (ui) => {
      await ui.openChat('reply')
      await drag(ui, ['dragenter', 'dragover'])
      await ui.wait(300)
    },
    after: (ui) => drag(ui, ['dragleave', 'dragend']),
  },
  ownChat({
    // Restarting the server while a chat works asks first, and names the chat.
    name: 'settings-restart-server',
    group: 'Settings',
    message: '!working',
    until: 'how the parser reads its tokens',
    show: async (ui) => {
      await ui.settings('advanced')
      await ui.click('Restart server')
      await ui.waitFor(ui.page.getByRole('dialog').getByText('is still working'))
      await ui.moveMouseAway()
    },
    // Out of Settings too, whose sidebar has no chats in it.
    leave: async (ui) => {
      await ui.page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
      await ui.openChat('reply')
    },
  }),
  {
    // A chat that failed out of sight says so in a toast.
    name: 'toast-error',
    group: 'Toasts',
    covers: ['component:ToastHost'],
    run: async (ui) => {
      await startChat(ui, FAILS_LATER)
      await ui.openChat('reply')
      await ui.page
        .getByRole('button', { name: 'Dismiss' })
        .filter({ visible: true })
        .first()
        .waitFor({ timeout: 15_000 })
    },
    after: (ui) => deleteChat(ui, FAILS_LATER),
  },
  {
    // What can be taken back is offered in the toast that says it was done.
    name: 'toast-undo',
    group: 'Toasts',
    run: async (ui) => {
      await ui.openChat('reply')
      await ui.chatRow('tool').click({ button: 'right' })
      await menuItem(ui, 'Settle').click()
      await ui.waitFor(ui.button('Undo'))
      await ui.moveMouseAway()
    },
    after: async (ui) => {
      await ui.click('Undo')
      await ui.waitFor(ui.chatRow('tool'))
    },
  },
]
