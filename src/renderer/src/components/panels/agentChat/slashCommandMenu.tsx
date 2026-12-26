import { Fragment, memo, useCallback, useRef } from 'react'
import { useActiveRowInView } from '../../../hooks/useActiveRowInView'
import type { ConversationCommand } from '../../../../../shared/conversation/commands'
import type { WorkspaceSkill } from '../../../../../shared/electron-api'
import { NoSkillsNote, MenuOption, Popover, ScrollArea, TruncatedText, MenuNotice, LoadingLine } from '../../ui'
import { MENU_GROUP_LABEL_CLASS } from '../../ui/menuClasses'
import { renderChatSkillMention } from '../../../utils/skillInvocation'
import { copy } from '../../../../../shared/copy'

// The `/` menu: the commands the chat's CLI said it runs in this folder, with
// Studio's own few first. Focus never leaves the composer — the field is the
// combobox and this is its listbox, so the view forwards ↑↓/⏎/⇥/esc and the
// highlighted row is named by `aria-activedescendant` rather than by focus.

const SOURCE_ORDER: Record<ConversationCommand['source'], number> = { app: 0, cli: 1, custom: 2, skill: 3 }

/** The quiet label at a row's trailing edge: where the command comes from. */
export function commandSourceLabel(source: ConversationCommand['source'], cliLabel: string): string {
  return source === 'app'
    ? 'BuildDog'
    : source === 'cli'
      ? cliLabel
      : source === 'custom'
        ? copy.panels.agentChat.slashCommandMenu.custom
        : copy.panels.agentChat.slashCommandMenu.skill
}

// Lower is better. A name (or an alias — `/cost` finds `usage`) beats any
// description match, so typing a command's name never loses it to a command
// that merely mentions the word; within names, the closer the match the
// earlier the row.
const WORD_START_SCORE = 2
function nameScore(name: string, query: string): number | null {
  if (name === query) return 0
  if (name.startsWith(query)) return 1
  for (let index = name.indexOf(query); index > 0; index = name.indexOf(query, index + 1))
    if (/[-_:.]/u.test(name[index - 1])) return WORD_START_SCORE
  if (name.includes(query)) return 3
  let next = 0
  for (const character of name) if (character === query[next]) next++
  return next === query.length ? 4 : null
}

const commandNeedle = (query: string): string => query.trim().toLowerCase().replace(/^\//u, '')

/** The best of its name and aliases, or null where none of them matches. */
function bestNameScore(command: ConversationCommand, query: string): number | null {
  let best: number | null = null
  for (const name of [command.name, ...(command.aliases ?? [])]) {
    const score = nameScore(name.toLowerCase(), query)
    if (score !== null && (best === null || score < best)) best = score
  }
  return best
}

const startsAWord = (command: ConversationCommand, query: string): boolean =>
  (bestNameScore(command, query) ?? Infinity) <= WORD_START_SCORE

function commandScore(command: ConversationCommand, query: string): number | null {
  const best = bestNameScore(command, query)
  if (best !== null) return best
  return command.description?.toLowerCase().includes(query) ? 5 : null
}

/**
 * The rows for a query, best first: exact name, name prefix, a match at a
 * word boundary inside the name, anywhere in the name, the name's letters in
 * order, then the description. Equal matches go Studio → CLI built-ins →
 * custom commands → skills, then by name.
 */
export function rankConversationCommands(
  commands: readonly ConversationCommand[],
  query: string,
): ConversationCommand[] {
  const needle = commandNeedle(query)
  return commands
    .map((command) => ({ command, score: needle ? commandScore(command, needle) : 0 }))
    .filter((entry): entry is { command: ConversationCommand; score: number } => entry.score !== null)
    .sort(
      (a, b) =>
        a.score - b.score ||
        SOURCE_ORDER[a.command.source] - SOURCE_ORDER[b.command.source] ||
        a.command.name.localeCompare(b.command.name),
    )
    .map((entry) => entry.command)
}

/**
 * Whether a row does anything when its token does not open the message. A CLI
 * runs `/name` only as the message's first word, so later in it a built-in or
 * a custom command would reach the model as prose; the rows kept are Studio's
 * own (they act in the composer and leave nothing behind), a row that inserts
 * its own text (Codex reads a `$name` skill mention anywhere), and a skill,
 * which goes in as a phrase the agent can follow.
 */
export function commandWorksMidMessage(command: ConversationCommand): boolean {
  return command.source === 'app' || command.insertText !== undefined || command.source === 'skill'
}

/**
 * What choosing a row puts in the composer in place of the `/query` token:
 * `/name ` where the token opens the message. Anywhere else a skill the CLI
 * lists as a command becomes "the name skill" — a `/name` there is not
 * expanded by any of the CLIs, and the phrase is what every agent follows.
 */
export function commandInsertText(command: ConversationCommand, opensMessage = true): string {
  if (command.insertText !== undefined) return command.insertText
  if (!opensMessage && command.source === 'skill') return `${renderChatSkillMention({ id: command.name })} `
  return `/${command.name} `
}

export type SlashCommandMenuStatus = {
  /** The CLI as the person knows it, e.g. "Claude Code". */
  cliLabel: string
  loading: boolean
  error?: string
  /** Asks for the list again after `error`. */
  retry?: () => void
  /** The CLI has answered for this folder, so an empty list is its answer rather than a gap. */
  answered: boolean
  /** How many of the commands came from the CLI rather than from Studio. */
  reportedCount: number
}

/** The skills this chat can take, as `$` lists them. */
export type SlashMenuSkills = {
  skills: readonly WorkspaceSkill[]
  /** Whether this chat takes skills at all. */
  taken: boolean
  loading: boolean
  error: string | null
  retry?: () => void
}

export type SlashMenuRow =
  | { kind: 'command'; key: string; command: ConversationCommand }
  | { kind: 'skill'; key: string; skill: WorkspaceSkill }
  /** Opens the list of the skills that could be installed. */
  | { kind: 'browse'; key: 'browse'; count: number }

const inSkillsGroup = (row: SlashMenuRow | undefined): boolean =>
  row !== undefined && (row.kind !== 'command' || row.command.source === 'skill')

/**
 * The menu's rows in the order they are drawn: the commands, then the skills,
 * each group best match first. While a query is typed the group with the best
 * match leads, so Enter still picks the closest name. A skill that the CLI
 * lists itself is its own `/name` row and is not listed twice.
 *
 * Later in a message a `/word` is as likely a path (`look in /tmp`), and Enter
 * there has to send it. So only a name that a word of it starts is listed, not
 * one that merely holds the letters (`template`) or mentions them.
 */
export function slashMenuRows(
  commands: readonly ConversationCommand[],
  skills: readonly WorkspaceSkill[],
  query: string,
  opensMessage: boolean,
): SlashMenuRow[] {
  const listed = new Set(commands.filter(({ source }) => source === 'skill').map(({ name }) => name.toLowerCase()))
  const attachable = new Map<ConversationCommand, WorkspaceSkill>()
  for (const skill of skills) {
    if (skill.installState === 'available') continue
    if (listed.has(skill.id.toLowerCase()) || listed.has(skill.name.toLowerCase())) continue
    attachable.set({ name: skill.name, aliases: [skill.id], description: skill.description, source: 'skill' }, skill)
  }
  const all = [...commands, ...attachable.keys()]
  const needle = commandNeedle(query)
  const offered = opensMessage
    ? all
    : all.filter((command) => commandWorksMidMessage(command) && (!needle || startsAWord(command, needle)))
  const ranked = rankConversationCommands(offered, query).map((command): SlashMenuRow => {
    const skill = attachable.get(command)
    return skill
      ? { kind: 'skill', key: `attach:${skill.id}`, skill }
      : { kind: 'command', key: `${command.source}:${command.name}`, command }
  })
  const skillRows = ranked.filter(inSkillsGroup)
  const commandRows = ranked.filter((row) => !inSkillsGroup(row))
  if (query.trim()) return inSkillsGroup(ranked[0]) ? [...skillRows, ...commandRows] : [...commandRows, ...skillRows]
  const count = skills.filter((skill) => skill.installState === 'available').length
  return [
    ...commandRows,
    ...skillRows,
    ...(count > 0 ? [{ kind: 'browse' as const, key: 'browse' as const, count }] : []),
  ]
}

// Memoised: the highlight moves by rendering the menu, and a CLI with skills and
// plugins lists over a hundred commands, so a move draws two rows, not all.
const SlashCommandRow = memo(function SlashCommandRow({
  id,
  row,
  index,
  selected,
  cliLabel,
  onHighlight,
  onPick,
}: {
  id: string
  /** The same object until the list changes. */
  row: SlashMenuRow
  index: number
  selected: boolean
  cliLabel: string
  /** This and `onPick` are the same functions on every render. */
  onHighlight: (index: number) => void
  onPick: (row: SlashMenuRow) => void
}) {
  const { name, hint, description } =
    row.kind === 'command'
      ? {
          name: commandInsertText(row.command).trim(),
          hint: row.command.argumentHint,
          description: row.command.description,
        }
      : row.kind === 'skill'
        ? { name: row.skill.name, hint: undefined, description: row.skill.description }
        : { name: null, hint: undefined, description: undefined }
  return (
    <MenuOption
      id={id}
      role="option"
      selected={selected}
      tabIndex={-1}
      onPointerDown={(event) => event.preventDefault()}
      onMouseMove={() => {
        if (!selected) onHighlight(index)
      }}
      onClick={() => onPick(row)}
      trailing={
        // A skill's group already says what it is.
        row.kind === 'command' && row.command.source !== 'skill' ? (
          <span className="shrink-0 text-micro text-[color:var(--text-subtle)]">
            {commandSourceLabel(row.command.source, cliLabel)}
          </span>
        ) : undefined
      }
    >
      {row.kind === 'browse' ? (
        copy.ui.skillPickerPopover.browseSkills(row.count)
      ) : (
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="max-w-[60%] shrink-0 truncate font-medium text-[color:var(--text-strong)]">{name}</span>
          {hint ? <span className="max-w-[30%] shrink-0 truncate text-[color:var(--text-subtle)]">{hint}</span> : null}
          {description ? (
            <TruncatedText as="span" text={description} className="min-w-0 flex-1 text-[color:var(--text-muted)]" />
          ) : null}
        </span>
      )}
    </MenuOption>
  )
})

export function SlashCommandMenu({
  listId,
  optionId,
  rows,
  activeIndex,
  query,
  status,
  skills,
  onActiveIndexChange,
  onPick,
  onDismiss,
}: {
  listId: string
  optionId: (index: number) => string
  /** As `slashMenuRows` orders them. */
  rows: readonly SlashMenuRow[]
  activeIndex: number
  query: string
  status: SlashCommandMenuStatus
  /** Whether the skills are still being read, or could not be. */
  skills: Pick<SlashMenuSkills, 'taken' | 'loading' | 'error' | 'retry'>
  onActiveIndexChange: (index: number) => void
  onPick: (row: SlashMenuRow) => void
  onDismiss: () => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  const pointedAt = useActiveRowInView(
    activeIndex,
    () => listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }),
    rows,
  )
  // The chat hands over new callbacks each time it renders. The rows take these
  // instead, which never change and reach the latest ones.
  const latest = useRef({ onActiveIndexChange, onPick })
  latest.current = { onActiveIndexChange, onPick }
  const highlight = useCallback(
    (index: number) => {
      pointedAt(index)
      latest.current.onActiveIndexChange(index)
    },
    [pointedAt],
  )
  const pick = useCallback((row: SlashMenuRow) => latest.current.onPick(row), [])
  const trimmed = query.trim()
  const notice = status.error ? (
    <MenuNotice onRetry={status.retry}>
      {copy.panels.agentChat.slashCommandMenu.couldnTList(status.cliLabel, status.error)}
    </MenuNotice>
  ) : status.loading ? (
    <LoadingLine place="menu" label={copy.panels.agentChat.slashCommandMenu.loadingCommands} />
  ) : rows.length === 0 && trimmed ? (
    <p role="status" className="px-2.5 py-2 text-meta text-[color:var(--text-muted)]">
      {copy.panels.agentChat.slashCommandMenu.noCommandMatches}
      {trimmed}
      {copy.panels.agentChat.slashCommandMenu.sendsItAsTyped}
    </p>
  ) : status.answered && status.reportedCount === 0 && !trimmed ? (
    <p role="status" className="px-2.5 py-2 text-meta text-[color:var(--text-muted)]">
      {status.cliLabel}
      {copy.panels.agentChat.slashCommandMenu.reportedNoCommands}
    </p>
  ) : null
  return (
    // A layer over the composer box, so the surface spans the field it
    // completes and sits on its top edge — the same anchor the file type-ahead
    // uses. Not `aria-hidden`: the popover shell reads a hidden anchor as its
    // trigger having left the screen, and closes.
    <div className="pointer-events-none absolute inset-0 flex">
      <Popover
        open
        onOpenChange={(open) => {
          if (!open) onDismiss()
        }}
        ariaLabel={copy.panels.agentChat.slashCommandMenu.commands}
        popupRole="dialog"
        placement="top-start"
        material="glass"
        className="w-full"
        renderTrigger={() => null}
        surfaceClassName="w-[var(--popover-trigger-width)] max-w-[calc(100vw-16px)]"
      >
        {/* `contain: inline-size` keeps the rows' text out of the surface's
            natural width. The shell measures the surface once, before it has
            the composer's width to wear, and a list as wide as its longest
            description would be clamped left off the composer's edge. */}
        <ScrollArea ref={listRef} className="max-h-72 py-1 [contain:inline-size]">
          {/* The listbox the field points into holds the rows alone: a status
              line or the key hints inside it would be read as options. */}
          <div role="listbox" id={listId} aria-label={copy.panels.agentChat.slashCommandMenu.commands}>
            {rows.map((row, index) => {
              const skill = inSkillsGroup(row)
              return (
                <Fragment key={row.key}>
                  {index === 0 || inSkillsGroup(rows[index - 1]) !== skill ? (
                    <div role="presentation" className={`${MENU_GROUP_LABEL_CLASS} pb-0.5 pt-1.5`}>
                      {skill ? copy.ui.skillPickerPopover.skills : copy.panels.agentChat.slashCommandMenu.commands}
                    </div>
                  ) : null}
                  <SlashCommandRow
                    id={optionId(index)}
                    row={row}
                    index={index}
                    selected={index === activeIndex}
                    cliLabel={status.cliLabel}
                    onHighlight={highlight}
                    onPick={pick}
                  />
                </Fragment>
              )
            })}
          </div>
          {notice}
          {skills.error ? (
            <MenuNotice onRetry={skills.retry}>{skills.error}</MenuNotice>
          ) : trimmed || rows.some(inSkillsGroup) ? null : skills.loading ? (
            status.loading ? null : (
              <LoadingLine place="menu" label={copy.ui.skillPickerPopover.loadingSkills} />
            )
          ) : skills.taken ? (
            <NoSkillsNote />
          ) : null}
        </ScrollArea>
      </Popover>
    </div>
  )
}
