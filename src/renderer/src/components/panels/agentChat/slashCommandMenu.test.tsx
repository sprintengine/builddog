import { JSDOM } from 'jsdom'
import { expect, test, vi } from 'vitest'
import type { ConversationCommand } from '../../../../../shared/conversation/commands'
import type { WorkspaceSkill } from '../../../../../shared/electron-api'
import {
  commandInsertText,
  commandSourceLabel,
  commandWorksMidMessage,
  rankConversationCommands,
  slashMenuRows,
} from './slashCommandMenu'

const command = (
  name: string,
  source: ConversationCommand['source'] = 'cli',
  extra: Partial<ConversationCommand> = {},
): ConversationCommand => ({ name, source, ...extra })
const skill = (name: string, installState: WorkspaceSkill['installState'] = 'installed'): WorkspaceSkill => ({
  id: name.toLowerCase().replaceAll(' ', '-'),
  name,
  source: 'custom',
  harnesses: [],
  installState,
})
const names = (rows: ConversationCommand[]) => rows.map((row) => row.name)

test('an exact name ranks first, then a prefix, then a match inside the name, then the description', () => {
  const commands = [
    command('code-review', 'cli', { description: 'Review the diff' }),
    command('pr-comments', 'cli', { description: 'Fetch review comments' }),
    command('reviewer', 'custom'),
    command('review', 'cli'),
    command('preview', 'cli'),
    command('refresh-view', 'skill'),
  ]
  expect(names(rankConversationCommands(commands, 'review'))).toEqual([
    'review',
    'reviewer',
    'code-review',
    'preview',
    'refresh-view',
    'pr-comments',
  ])
})

test("a project's namespaced command is found by its own name and inserted with its namespace", () => {
  const commands = [
    command('release', 'custom', { description: 'Deploy notes for the release' }),
    command('project:frontend:deploy-preview', 'custom'),
    command('project:deploy', 'custom', { description: '(project) Ship it' }),
  ]
  const rows = rankConversationCommands(commands, '/deploy')
  expect(names(rows)).toEqual(['project:deploy', 'project:frontend:deploy-preview', 'release'])
  expect(commandInsertText(rows[0]!)).toBe('/project:deploy ')
})

test('the query ignores case, surrounding space and a leading slash', () => {
  const commands = [command('compact'), command('context')]
  expect(names(rankConversationCommands(commands, '  /COMP '))).toEqual(['compact'])
})

test('an alias finds its command at the rank its own name would have', () => {
  const commands = [command('usage', 'cli', { aliases: ['cost', 'stats'] }), command('costly-thing', 'custom')]
  expect(names(rankConversationCommands(commands, 'cost'))).toEqual(['usage', 'costly-thing'])
  expect(names(rankConversationCommands(commands, 'stat'))).toEqual(['usage'])
})

test('equal matches go Studio, then CLI, then custom, then skills, then by name', () => {
  const commands = [
    command('deploy', 'skill'),
    command('docs', 'custom'),
    command('diff', 'cli'),
    command('doctor', 'cli'),
    command('dash', 'app'),
  ]
  expect(names(rankConversationCommands(commands, ''))).toEqual(['dash', 'diff', 'doctor', 'docs', 'deploy'])
  expect(names(rankConversationCommands(commands, 'd'))).toEqual(['dash', 'diff', 'doctor', 'docs', 'deploy'])
})

test('a query nothing matches leaves no rows', () => {
  expect(rankConversationCommands([command('compact', 'cli', { description: 'Summarize' })], 'zzz')).toEqual([])
})

test('a pick inserts the command with a trailing space, or the text the command asks for', () => {
  expect(commandInsertText(command('review'))).toBe('/review ')
  expect(commandInsertText(command('changelog', 'skill', { insertText: '$changelog ' }))).toBe('$changelog ')
})

test('later in the message a skill goes in as a phrase, and a row with its own text keeps it', () => {
  expect(commandInsertText(command('design-review', 'skill'), false)).toBe('the design-review skill ')
  expect(commandInsertText(command('design-review', 'skill'), true)).toBe('/design-review ')
  expect(commandInsertText(command('changelog', 'skill', { insertText: '$changelog ' }), false)).toBe('$changelog ')
})

test('later in the message only the rows that do something there are offered', () => {
  expect(commandWorksMidMessage(command('model', 'app'))).toBe(true)
  expect(commandWorksMidMessage(command('deploy', 'skill'))).toBe(true)
  expect(commandWorksMidMessage(command('changelog', 'skill', { insertText: '$changelog ' }))).toBe(true)
  expect(commandWorksMidMessage(command('compact', 'cli'))).toBe(false)
  expect(commandWorksMidMessage(command('release-notes', 'custom'))).toBe(false)
})

test('each source has its own quiet label, and the CLI is named', () => {
  expect(
    (['app', 'cli', 'custom', 'skill'] as const).map((source) => commandSourceLabel(source, 'Claude Code')),
  ).toEqual(['BuildDog', 'Claude Code', 'Custom', 'Skill'])
})

async function renderMenu({
  rows,
  skillRows = [],
  ...props
}: Partial<Omit<Parameters<typeof import('./slashCommandMenu').SlashCommandMenu>[0], 'rows'>> & {
  rows: ConversationCommand[]
  skillRows?: WorkspaceSkill[]
}) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost', pretendToBeVisual: true })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  Object.assign(globalThis, globals)
  const { act, createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { SlashCommandMenu } = await import('./slashCommandMenu')
  const onPick = vi.fn()
  // Made once, as the chat keeps them until the list changes.
  const menuRows = slashMenuRows(rows, skillRows, '', true)
  const root = createRoot(dom.window.document.createElement('div'))
  // Every render hands over callbacks of its own, as the chat does.
  const render = (extra: Partial<typeof props> = {}) =>
    root.render(
      createElement(SlashCommandMenu, {
        listId: 'commands',
        optionId: (index: number) => `commands-${index}`,
        activeIndex: 0,
        query: '',
        status: { cliLabel: 'Claude Code', loading: false, answered: true, reportedCount: rows.length },
        rows: menuRows,
        skills: { taken: false, loading: false, error: null },
        onActiveIndexChange: () => undefined,
        onPick: (picked) => onPick(picked),
        onDismiss: () => undefined,
        ...props,
        ...extra,
      }),
    )
  await act(async () => render())
  const body = dom.window.document.body
  return {
    body,
    act,
    onPick,
    rerender: (extra: Partial<typeof props>) => act(async () => render(extra)),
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

test('a row shows the name, its argument hint, its description and where it comes from', async () => {
  const menu = await renderMenu({
    rows: [
      command('compact', 'cli'),
      command('review', 'custom', { argumentHint: '[pr-number]', description: 'Review a pull request' }),
    ],
  })
  try {
    const rows = Array.from(menu.body.querySelectorAll('[role="option"]'))
    expect(rows.map((row) => row.id)).toEqual(['commands-0', 'commands-1'])
    expect(rows[0].textContent).toBe('/compactClaude Code')
    expect(rows[1].textContent).toBe('/review[pr-number]Review a pull requestCustom')
    expect(rows[0].getAttribute('aria-selected')).toBe('true')
    expect(menu.body.querySelector('[role="listbox"]')?.id).toBe('commands')
    await menu.act(async () => (rows[0] as HTMLElement).click())
    expect(menu.onPick).toHaveBeenCalledWith(
      expect.objectContaining({ command: expect.objectContaining({ name: 'compact' }) }),
    )
  } finally {
    await menu.unmount()
  }
})

test('while the CLI is asked, the menu says it is loading beside what it already has', async () => {
  const menu = await renderMenu({
    rows: [command('model', 'app')],
    status: { cliLabel: 'Claude Code', loading: true, answered: false, reportedCount: 0 },
  })
  try {
    expect(menu.body.querySelector('[role="status"]')?.textContent).toBe('Loading commands…')
    expect(menu.body.querySelectorAll('[role="option"]')).toHaveLength(1)
  } finally {
    await menu.unmount()
  }
})

test('a CLI that answered with nothing says so, naming the CLI', async () => {
  const menu = await renderMenu({
    rows: [command('model', 'app')],
    status: { cliLabel: 'Codex', loading: false, answered: true, reportedCount: 0 },
  })
  try {
    expect(menu.body.querySelector('[role="status"]')?.textContent).toBe('Codex reported no commands')
  } finally {
    await menu.unmount()
  }
})

test('a failed listing shows the error', async () => {
  const menu = await renderMenu({
    rows: [command('compact')],
    status: { cliLabel: 'Cursor', loading: false, answered: true, reportedCount: 1, error: 'cursor-agent exited' },
  })
  try {
    expect(menu.body.querySelector('[role="alert"]')?.textContent).toContain(
      'Couldn’t list Cursor commands: cursor-agent exited',
    )
  } finally {
    await menu.unmount()
  }
})

test('commands and skills are groups of their own, and only a command says where it comes from', async () => {
  const menu = await renderMenu({
    rows: [command('compact'), command('release-notes', 'skill')],
    skillRows: [skill('Design review'), skill('Pdf', 'available')],
  })
  try {
    const listbox = menu.body.querySelector('[role="listbox"]')!
    expect(Array.from(listbox.children).map((child) => child.textContent)).toEqual([
      'Commands',
      '/compactClaude Code',
      'Skills',
      'Design review',
      '/release-notes',
      'Browse one skill to install',
    ])
  } finally {
    await menu.unmount()
  }
})

test('a chat that takes skills and has none says where to get them, unless a command is being typed', async () => {
  const skills = { taken: true, loading: false, error: null }
  const menu = await renderMenu({ rows: [command('compact')], skills })
  try {
    expect(menu.body.textContent).toContain('SkillsNone yet. You can add some in Extensions.')
    await menu.rerender({ query: 'comp' })
    expect(menu.body.textContent).not.toContain('None yet')
    await menu.rerender({ skills: { ...skills, loading: true } })
    expect(menu.body.textContent).not.toContain('None yet')
  } finally {
    await menu.unmount()
  }
})

test('a skill the CLI lists itself is listed once, and a skill is offered anywhere in the message', () => {
  const commands = [command('compact'), command('design-review', 'skill')]
  const skills = [skill('Design-Review'), skill('Notes')]
  const keys = (query: string, opens = true) => slashMenuRows(commands, skills, query, opens).map((row) => row.key)
  expect(keys('')).toEqual(['cli:compact', 'skill:design-review', 'attach:notes'])
  expect(keys('', false)).toEqual(['skill:design-review', 'attach:notes'])
  // Later in a message a path is not a search: only the start of a word finds one.
  const mid = (query: string) =>
    slashMenuRows([command('templates', 'skill')], [skill('Template'), skill('Page Template')], query, false)
  expect(mid('tmp')).toEqual([])
  expect(mid('plate')).toEqual([])
  expect(mid('temp').map((row) => row.key)).toEqual(['attach:template', 'skill:templates', 'attach:page-template'])
  // The group with the closest name leads, so Enter picks it.
  expect(slashMenuRows([command('list-notes')], skills, 'notes', true).map((row) => row.key)).toEqual([
    'attach:notes',
    'cli:list-notes',
  ])
  // One not installed is behind the browse row, never picked by a name typed.
  expect(slashMenuRows(commands, [skill('Pdf', 'available')], 'pdf', true)).toEqual([])
})

test('the listbox holds the rows alone; the status line sits outside it', async () => {
  const menu = await renderMenu({
    rows: [command('model', 'app')],
    status: { cliLabel: 'Claude Code', loading: true, answered: false, reportedCount: 0 },
  })
  try {
    const listbox = menu.body.querySelector('[role="listbox"]')!
    expect(listbox.id).toBe('commands')
    expect(Array.from(listbox.children, (child) => child.getAttribute('role'))).toEqual(['presentation', 'option'])
    expect(listbox.querySelector('[role="status"]')).toBeNull()
  } finally {
    await menu.unmount()
  }
})

test('a row shows what choosing it inserts: a Codex skill as its $ mention', async () => {
  const menu = await renderMenu({
    rows: [command('release-notes', 'skill', { insertText: '$release-notes ' }), command('compact', 'cli')],
  })
  try {
    const rows = Array.from(menu.body.querySelectorAll('[role="option"]'))
    expect(rows[0].textContent).toMatch(/^\/compact/)
    expect(rows[1].textContent).toMatch(/^\$release-notes/)
  } finally {
    await menu.unmount()
  }
})

test('moving the highlight draws the row it left and the row it reached, and no other', async () => {
  const drawn = new Set<string>()
  const counted = (name: string): ConversationCommand => ({
    source: 'cli',
    name,
    // Read by the row each time that it draws.
    get argumentHint() {
      drawn.add(name)
      return undefined
    },
  })
  const rows = Array.from({ length: 30 }, (_, index) => counted(`command-${index}`))
  const menu = await renderMenu({ rows })
  try {
    expect(drawn.size).toBe(30)
    drawn.clear()
    await menu.rerender({ activeIndex: 1 })
    expect(menu.body.querySelector('[aria-selected="true"]')?.id).toBe('commands-1')
    expect([...drawn].sort()).toEqual(['command-0', 'command-1'])
  } finally {
    await menu.unmount()
  }
})
