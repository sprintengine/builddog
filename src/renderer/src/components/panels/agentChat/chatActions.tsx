// What can be done to a chat as a whole (app-shell redesign, owner
// 2026-12-03): the composer's "+" menu gains a "This chat" group, and its
// last row opens the Actions card. Actions live in "+" and only there; there
// is no Actions pill.
//
//   - Compact and Hand off are one click (owner, round 11: Hand off "is just
//     a button").
//   - Fork from… and Rewind to… slide to the person's past messages, each
//     with its time and nothing more.
//   - "All actions for this chat…" opens the Actions card on the pills' card
//     component: every action the app already has for this chat's agent CLI,
//     and nothing it does not (no "new" tags, owner 2026-12-03).
//
// Which actions a chat has is the timeline package's rule (`chatActions.ts`),
// shared with the phone, read off the chat's declared capabilities and what
// this view's transport carries, so a chat on a paired machine offers the
// same. Every action is one the app already did from somewhere else (the
// context notice's Compact, the cache notice's Hand off, each message's Fork
// from here and Edit from here, the "+" menu's Side question, `/terminal`),
// and it runs the same code.

import React, { useMemo, type JSX } from 'react'

import {
  chatActionMatches,
  chatActionMessages,
  type ChatActionId,
  type ChatActionMessage,
  type TranscriptEntry,
} from '../../../../../../packages/conversation-timeline/src/public'
import { copy } from '../../../../../shared/copy'
import {
  ActionsGlyph,
  ChatPillCard,
  CompactChatGlyph,
  ConversationGlyph,
  ForkChatGlyph,
  HandOffGlyph,
  Input,
  MenuItem,
  RewindChatGlyph,
  RowButton,
  SlidingMenuRow,
  Tooltip,
  type SlidingMenuPage,
} from '../../ui'
import { TerminalPromptGlyph } from '../../ui/CodeBlockGlyphs'
import type { ConversationCommand } from '../../../../../shared/conversation/commands'
import { showToast } from '../../../store/toastStore'
import type { ComposerPlusMenuSection } from '../../workspace/agentComposer/ComposerPlusMenu'
import { useEditFromHere, type EditFromHereDraft } from './editFromHere'
import { forkTargetAtMessage, type ForkFromHereTarget } from './forkFromHere'
import { formatMessageDateTime, formatMessageTime } from './liveElapsed'
import { useConversationTransport } from './conversationTransport'

const words = copy.panels.agentChat.chatActions

/** What the "+" menu's "This chat" group and the Actions card read and do. */
export type ChatActionsModel = {
  /** The actions this chat has here, in the order they are listed. */
  offered: readonly ChatActionId[]
  /** The transcript's shape, for the pages' messages: it moves when a step lands, never on a token. */
  entries: readonly TranscriptEntry[]
  /**
   * The commands the chat's agent CLI runs, listed in the card under the
   * actions (`chatActionCommands`): the chat's `/` list without the typing.
   */
  commands: readonly ConversationCommand[]
  /** The agent's list is being read and none is known yet. */
  commandsLoading?: boolean
  /** Puts a command in the box, opening the message. */
  onCommand: (command: ConversationCommand) => void
  /** A turn is running: a fork or a rewind waits for it to end. */
  running: boolean
  /** How full the context window is, for Compact's hint; null where the chat has not said. */
  contextPercent: number | null
  /** Compact cannot be sent now (the box is off). */
  compactDisabled: boolean
  onCompact: () => void
  onHandoff: () => void
  onFork: (target: ForkFromHereTarget) => Promise<void>
  /** Whether the turn at `seq` has a checkpoint its files can be restored from. */
  canRestoreFiles: (seq: number) => boolean
  onRestoreDraft: (draft: EditFromHereDraft) => void
  onSideQuestion: () => void
  onTerminal: () => void
  /** Open the Actions card. */
  onAllActions: () => void
}

const GLYPH: Readonly<Record<ChatActionId, (className: string) => React.ReactNode>> = {
  compact: (className) => <CompactChatGlyph className={className} />,
  handoff: (className) => <HandOffGlyph className={className} />,
  fork: (className) => <ForkChatGlyph className={className} />,
  rewind: (className) => <RewindChatGlyph className={className} />,
  sideQuestion: (className) => <ConversationGlyph className={className} />,
  terminal: (className) => <TerminalPromptGlyph className={className} />,
}

const ROW_GLYPH = 'icon-sm shrink-0 text-[color:var(--text-muted)]'

/** The ids of the "+" menu's pages this group slides to. */
export const CHAT_ACTION_PAGES = { fork: 'chat-actions:fork', rewind: 'chat-actions:rewind' } as const

/** The "This chat" group for the "+" menu, and the pages its rows slide to; null where the chat has none. */
export function chatActionsMenuSection(model: ChatActionsModel | null): ComposerPlusMenuSection | null {
  if (!model || model.offered.length === 0) return null
  return {
    rows: (close) => <ThisChatRows model={model} close={close} />,
    page: (id, close) => {
      if (id === CHAT_ACTION_PAGES.fork && model.offered.includes('fork'))
        return {
          title: words.forkFromTitle,
          icon: GLYPH.fork(ROW_GLYPH),
          content: <MessagePage model={model} verb="fork" close={close} />,
        } satisfies SlidingMenuPage
      if (id === CHAT_ACTION_PAGES.rewind && model.offered.includes('rewind'))
        return {
          title: words.rewindToTitle,
          icon: GLYPH.rewind(ROW_GLYPH),
          content: <MessagePage model={model} verb="rewind" close={close} />,
        } satisfies SlidingMenuPage
      return null
    },
  }
}

function ThisChatRows({ model, close }: { model: ChatActionsModel; close: () => void }): JSX.Element {
  const has = (id: ChatActionId) => model.offered.includes(id)
  const waiting = model.running ? words.afterThisTurn : undefined
  return (
    <div role="group" aria-label={words.thisChat} data-chat-actions-menu="">
      {has('compact') ? (
        <MenuItem
          icon={GLYPH.compact(ROW_GLYPH)}
          // Said quietly after the name, in words, not in a shortcut's type.
          // A compaction is a turn of its own, so it waits for the running one.
          trailing={
            model.running || model.contextPercent !== null ? (
              <span className="shrink-0 text-micro tabular-nums text-[color:var(--text-subtle)]">
                {model.running ? words.afterThisTurn : words.contextUsed(model.contextPercent!)}
              </span>
            ) : undefined
          }
          disabled={model.compactDisabled || model.running}
          data-chat-action="compact"
          onClick={() => {
            close()
            model.onCompact()
          }}
        >
          {words.name.compact}
        </MenuItem>
      ) : null}
      {has('handoff') ? (
        <MenuItem
          icon={GLYPH.handoff(ROW_GLYPH)}
          data-chat-action="handoff"
          onClick={() => {
            close()
            model.onHandoff()
          }}
        >
          {words.name.handoff}
        </MenuItem>
      ) : null}
      {has('fork') ? (
        <SlidingMenuRow
          to={CHAT_ACTION_PAGES.fork}
          icon={GLYPH.fork(ROW_GLYPH)}
          hint={waiting}
          disabled={model.running}
          data-chat-action="fork"
        >
          {words.name.fork}
        </SlidingMenuRow>
      ) : null}
      {has('rewind') ? (
        <SlidingMenuRow
          to={CHAT_ACTION_PAGES.rewind}
          icon={GLYPH.rewind(ROW_GLYPH)}
          hint={waiting}
          disabled={model.running}
          data-chat-action="rewind"
        >
          {words.name.rewind}
        </SlidingMenuRow>
      ) : null}
      <MenuItem
        icon={<ActionsGlyph className={ROW_GLYPH} />}
        data-chat-action="all"
        onClick={() => {
          close()
          model.onAllActions()
        }}
      >
        {words.allActions}
      </MenuItem>
    </div>
  )
}

/**
 * Fork from… or Rewind to…: the person's messages, newest first, each with its
 * time and its words and nothing more (owner, round 11: no line saying how
 * many replies go with it, and no label). Choosing one closes the menu and
 * runs the message's own Fork from here or Edit from here, dialog and all.
 */
function MessagePage({
  model,
  verb,
  close,
}: {
  model: ChatActionsModel
  verb: 'fork' | 'rewind'
  close: () => void
}): JSX.Element {
  const messages = useMemo(() => chatActionMessages(model.entries), [model.entries])
  const transport = useConversationTransport()
  const edit = useEditFromHere()
  // Read once as the page opens: the times are words ("Yesterday 14:20"), and
  // a page open across midnight keeps the words it opened with.
  const times = useMemo(() => messageTimes(messages, Date.now()), [messages])
  if (messages.length === 0)
    return <p className="px-2.5 pb-1.5 pt-1 text-meta text-[color:var(--text-muted)]">{words.noMessagesYet}</p>
  const choose = (message: ChatActionMessage) => {
    close()
    if (verb === 'rewind') {
      void edit.run(message.entry, {
        running: model.running,
        canRestoreFiles: model.canRestoreFiles(message.seq),
        onRestoreDraft: model.onRestoreDraft,
        asRewind: true,
      })
      return
    }
    void forkTargetAtMessage(message.entry, message.seq, transport)
      .then(model.onFork)
      .catch((error: unknown) =>
        showToast({
          tone: 'error',
          title: copy.panels.agentChat.forkFromHere.couldnTFork(error instanceof Error ? error.message : String(error)),
        }),
      )
  }
  return (
    // Its own scroll, so a long chat's page stays a menu's height; the sliding
    // menu reveals the row the arrows move to inside it.
    <div className="max-h-[min(320px,50vh)] overflow-y-auto" data-chat-action-page={verb}>
      {messages.map((message) => (
        <MessageRow
          key={message.id}
          message={message}
          time={times.byId.get(message.id) ?? ''}
          longestTime={times.longest}
          disabled={model.running}
          onChoose={choose}
        />
      ))}
    </div>
  )
}

/** Each message's time as the page shows it, and the longest of them, whose width every time on the page takes. */
export function messageTimes(
  messages: readonly ChatActionMessage[],
  now: number,
): { byId: ReadonlyMap<string, string>; longest: string } {
  const byId = new Map<string, string>()
  let longest = ''
  for (const message of messages) {
    const time = message.createdAt !== undefined ? formatMessageTime(message.createdAt, now) : ''
    byId.set(message.id, time)
    if (time.length > longest.length) longest = time
  }
  return { byId, longest }
}

function MessageRow({
  message,
  time,
  longestTime,
  disabled,
  onChoose,
}: {
  message: ChatActionMessage
  time: string
  longestTime: string
  disabled: boolean
  onChoose: (message: ChatActionMessage) => void
}): JSX.Element {
  const at = message.createdAt
  const text = message.text.trim() || '…'
  return (
    <MenuItem
      data-chat-action-message={message.seq}
      disabled={disabled}
      aria-label={at !== undefined ? `${formatMessageDateTime(at)}: ${text}` : text}
      icon={
        // Every time on the page takes the longest one's width, so the
        // messages start in one column whether a time says "14:20" or
        // "Yesterday 14:20": the longest sits unseen in the same cell.
        <span className="grid shrink-0 whitespace-nowrap text-micro tabular-nums text-[color:var(--text-subtle)]">
          <span aria-hidden="true" className="invisible [grid-area:1/1]">
            {longestTime}
          </span>
          <span data-chat-action-time="" className="[grid-area:1/1]">
            {time}
          </span>
        </span>
      }
      onClick={() => onChoose(message)}
    >
      {/* Up to two lines, so a message reads as itself rather than its first
          few words; the time sits level with the middle of them. */}
      <span data-chat-action-text="" className="line-clamp-2 whitespace-normal break-words">
        {text}
      </span>
    </MenuItem>
  )
}

/**
 * The Actions card: every action the app has for this chat's agent CLI, each
 * a row that does it, then every command the agent itself runs, each a row
 * that puts it in the box. Fork from… and Rewind to… open the "+" menu at
 * their page, since choosing a message is a menu's job, never a card's. It
 * floats above the pill row on the conversation's left edge, as a pill's card
 * does, and closes from its round button, Esc, or a press outside. A chat
 * whose agent lists commands has a search over both in place of the title.
 */
export function ChatActionsCard({
  model,
  onClose,
  onOpenMenuAt,
}: {
  model: ChatActionsModel
  onClose: (focusBack: boolean) => void
  /** Open the "+" menu at a page of its "This chat" group. */
  onOpenMenuAt: (page: string) => void
}): JSX.Element {
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [query, setQuery] = React.useState('')
  const searchable = model.commands.length > 0
  React.useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (rootRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[role="dialog"]')) return
      onClose(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [onClose])
  // Focus moves into the card as it opens, so Esc and the arrows reach it: to
  // the search where there is one (again when the agent's list arrives and
  // brings it), else to the first row.
  React.useEffect(() => {
    const root = rootRef.current
    if (root?.contains(document.activeElement) && document.activeElement !== root) return
    root?.querySelector<HTMLElement>(`[data-chat-actions-search],${CARD_ROWS}`)?.focus()
  }, [searchable])
  const cardRows = () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>(CARD_ROWS) ?? [])
  const onRowKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const rows = cardRows()
    const at = rows.indexOf(event.currentTarget)
    rows[(at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus()
  }
  const run = (id: ChatActionId) => {
    onClose(false)
    switch (id) {
      case 'compact':
        model.onCompact()
        return
      case 'handoff':
        model.onHandoff()
        return
      case 'fork':
        onOpenMenuAt(CHAT_ACTION_PAGES.fork)
        return
      case 'rewind':
        onOpenMenuAt(CHAT_ACTION_PAGES.rewind)
        return
      case 'sideQuestion':
        model.onSideQuestion()
        return
      case 'terminal':
        model.onTerminal()
    }
  }
  const actions = model.offered.filter((id) => chatActionMatches(query, words.name[id]))
  const commands = model.commands.filter((command) => chatActionMatches(query, command.name, command.description))
  const nothing = actions.length === 0 && commands.length === 0
  return (
    <div ref={rootRef} className="relative" data-chat-actions-card="">
      <ChatPillCard
        ariaLabel={words.actions}
        title={
          <span className="inline-flex items-center gap-1.5">
            <ActionsGlyph className="icon-sm text-[color:var(--text-muted)]" />
            {words.actions}
          </span>
        }
        search={
          searchable ? (
            <Input
              size="sm"
              aria-label={words.search}
              placeholder={words.search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  cardRows()[0]?.focus()
                } else if (event.key === 'Enter' && query.trim()) {
                  // What was searched for is the first row left.
                  event.preventDefault()
                  cardRows()[0]?.click()
                }
              }}
              data-chat-actions-search=""
            />
          ) : undefined
        }
        closeLabel={words.close}
        onClose={() => onClose(true)}
        // Short rows: as wide as they need, over the "+" at the
        // conversation's left edge (owner, 2026-12-04).
        fit
        className="absolute bottom-full left-0 z-[var(--z-float)] mb-2"
      >
        {nothing ? (
          <p role="status" className="px-2 py-1.5 text-meta text-[color:var(--text-muted)]">
            {query.trim() ? words.noMatch(query.trim()) : words.noActions}
          </p>
        ) : null}
        {actions.length > 0 ? (
          <ul className="flex flex-col">
            {actions.map((id) => {
              // Compact is a turn of its own; a fork or a rewind cuts at a point.
              const waits = (id === 'compact' || id === 'fork' || id === 'rewind') && model.running
              const disabled = waits || (id === 'compact' && model.compactDisabled)
              return (
                <li key={id}>
                  {/* What it does is the row's tooltip: the name says enough to pick it.
                  The card is narrow at the conversation's left edge, so it shows to
                  the right, over the transcript rather than the sidebar. */}
                  <Tooltip content={words.description[id]} placement="right" multiline wrapperClassName="flex w-full">
                    <RowButton
                      density="row"
                      data-chat-action-row={id}
                      disabled={disabled}
                      onClick={() => run(id)}
                      onKeyDown={onRowKeyDown}
                    >
                      <span className="flex shrink-0 text-[color:var(--text-muted)]">{GLYPH[id]('icon-sm')}</span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-baseline gap-2">
                          <span className="min-w-0 flex-1 truncate text-[color:var(--text-strong)]">
                            {words.name[id]}
                          </span>
                          {id === 'compact' && model.contextPercent !== null && !waits ? (
                            <span className="shrink-0 text-meta tabular-nums text-[color:var(--text-subtle)]">
                              {words.contextUsed(model.contextPercent)}
                            </span>
                          ) : null}
                          {waits ? (
                            <span className="shrink-0 text-meta text-[color:var(--text-subtle)]">
                              {words.afterThisTurn}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </RowButton>
                  </Tooltip>
                </li>
              )
            })}
          </ul>
        ) : null}
        {model.commandsLoading && !searchable ? (
          <p role="status" className="px-2 py-1.5 text-meta text-[color:var(--text-muted)]">
            {words.readingCommands}
          </p>
        ) : null}
        {commands.length > 0 ? (
          // The agent's commands sit apart from the app's actions by a rule;
          // each reads as what would be typed, so neither group needs a name.
          <ul
            className={[
              'flex flex-col',
              actions.length > 0 ? 'mt-1 border-t border-[color:var(--border-subtle)] pt-1' : '',
            ].join(' ')}
          >
            {commands.map((command) => {
              const row = (
                <RowButton
                  density="row"
                  data-chat-command-row={command.name}
                  onClick={() => {
                    onClose(false)
                    model.onCommand(command)
                  }}
                  onKeyDown={onRowKeyDown}
                >
                  <span className="flex min-w-0 flex-1 items-baseline gap-2 text-left">
                    <span className="shrink-0 font-mono text-[color:var(--text-strong)]">/{command.name}</span>
                    {command.description ? (
                      <span className="min-w-0 flex-1 truncate text-meta text-[color:var(--text-subtle)]">
                        {command.description}
                      </span>
                    ) : null}
                  </span>
                </RowButton>
              )
              return (
                <li key={command.name}>
                  {command.description ? (
                    <Tooltip content={command.description} placement="right" multiline wrapperClassName="flex w-full">
                      {row}
                    </Tooltip>
                  ) : (
                    row
                  )}
                </li>
              )
            })}
          </ul>
        ) : null}
      </ChatPillCard>
    </div>
  )
}

/** Every row of the card that can be picked, top to bottom. */
const CARD_ROWS = '[data-chat-action-row]:not([disabled]),[data-chat-command-row]'
