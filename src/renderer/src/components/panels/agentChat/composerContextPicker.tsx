import React, { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useActiveRowInView } from '../../../hooks/useActiveRowInView'
import type { WorkspaceSkill } from '../../../../../shared/electron-api'
import type { FileSearchEntry } from '../../../../../shared/ipc/filesystem'
import {
  detectComposerTrigger,
  tokenOpensMessage,
  type ComposerTrigger,
} from '../../../../../shared/conversation/composerTrigger'
import type { ConversationMentionRef } from '../../../../../shared/conversation/mentions'
import { rankMentionCandidates } from '../../../../../shared/conversation/searchRanking'
import type { ConversationCommand } from '../../../../../shared/conversation/commands'
import {
  ChipButton,
  InlineSkillPicker,
  type InlinePickerCommand,
  type InlineSkillPickerHandle,
  LinkButton,
  MenuOption,
  Popover,
  PullRequestGlyph,
  ScrollArea,
  StarGlyph,
  EmptyState,
  LoadingLine,
  MenuNotice,
  usePickerSkills,
} from '../../ui'
import { MENU_GROUP_LABEL_CLASS } from '../../ui/menuClasses'
import { ChatGlyph } from '../../AppIcons'
import CliIcon from '../../CliIcon'
import { matchReferences, type ReferenceRow } from '../../../../../shared/chat-reference'
import { useComposerReferences, type ComposerChat } from './composerReferences'
import { AttachmentChip } from '../../ui/AttachmentChip'
import { recentFileVisit, workspaceFileVisits } from '../../../utils/recentFileVisits'
import {
  SlashCommandMenu,
  slashMenuRows,
  type SlashCommandMenuStatus,
  type SlashMenuRow,
  type SlashMenuSkills,
} from './slashCommandMenu'
import { useConversationTransport } from './conversationTransport'
import { useRemoteExtensions, type RemoteExtensionsPlace } from '../../workspace/agentComposer/SkillsAndMcpsPicker'
import { type ComposerKeyEvent } from './ComposerField'
import { isImeKey } from '../../../utils/imeKey'
import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'

const words = copy.panels.agentChat.composerContextPicker

type TriggerRange = ComposerTrigger['range']

// What the field carries while it drives the command menu, as attributes on
// the composer's editable element.
type ComboboxAttributes = {
  role?: 'combobox'
  'aria-autocomplete'?: 'list'
  'aria-expanded'?: boolean
  'aria-controls'?: string
  'aria-activedescendant'?: string
}

/** Only workspace-relative references leave the picker, including parent folders. */
export function fileMentionCandidates(root: string, files: FileSearchEntry[], query: string): ConversationMentionRef[] {
  const prefix = root.replaceAll('\\', '/').replace(/\/$/u, '') + '/'
  const candidates = new Map<string, ConversationMentionRef>()
  for (const file of files) {
    const normalized = file.path.replaceAll('\\', '/')
    const path = normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized
    if (!path || path.startsWith('/') || /^[A-Za-z]:\//u.test(path) || path.split('/').includes('..')) continue
    candidates.set(path, { path, kind: file.isDir ? 'folder' : 'file' })
    const parts = path.split('/')
    parts.pop()
    while (parts.length) {
      const parent = parts.join('/')
      candidates.set(parent, { path: parent, kind: 'folder' })
      parts.pop()
    }
  }
  return rankMentionCandidates(
    [...candidates.values()].map((candidate) => ({
      ...candidate,
      recentAt: recentFileVisit(prefix + candidate.path),
    })),
    query,
    50,
  ).map(({ path, kind }) => ({ path, kind }))
}

export function useFileMentionSearch(
  workspaceRoot: string | null,
  query: string | null,
  /** The chat's folder as this window opens it on the chat's machine, which the files opened there are remembered under. */
  visitedRoot: string | null = workspaceRoot,
) {
  const channel = `mention:${useId()}`
  const transport = useConversationTransport()
  const files = transport.services.files
  // A chat on a paired machine is searched there, in its own folder: what
  // comes back is already relative to it, and nothing on this disk is read.
  const searchThere = transport.searchMentions
  const searchable = Boolean(searchThere || workspaceRoot)
  const [state, setState] = useState<{ rows: ConversationMentionRef[]; loading: boolean; error: string | null }>({
    rows: [],
    loading: false,
    error: null,
  })
  useEffect(() => {
    let cancelled = false
    let started = false
    const searches = Boolean(searchable && query?.trim())
    // What the last search found and this one matches too stays listed until
    // this one answers: emptied at every letter, the list blinked, and an
    // Enter pressed between two answers had nothing to pick.
    setState((last) => ({
      rows: searches && query ? rankMentionCandidates(last.rows, query, 50) : [],
      loading: searches,
      error: null,
    }))
    if (!searchable || query === null || !query.trim()) return
    const timer = window.setTimeout(() => {
      started = true
      const searched: Promise<{ ok: true; rows: ConversationMentionRef[] } | { ok: false; message: string }> =
        searchThere
          ? searchThere({ query }).then((result) =>
              result.ok
                ? {
                    ok: true,
                    // Ranked, with each match's folders, as a search here is.
                    rows: fileMentionCandidates(
                      visitedRoot ?? '',
                      result.entries.map((entry) => ({
                        name: entry.path.split('/').pop() ?? entry.path,
                        path: entry.path,
                        parentPath: '',
                        isDir: entry.kind === 'folder',
                      })),
                      query,
                    ),
                  }
                : result,
            )
          : files
              .search(workspaceRoot!, query, {
                limit: 50,
                purpose: 'mention',
                channel,
                recentAt: workspaceFileVisits(workspaceRoot!),
              })
              .then((result) =>
                result.ok
                  ? { ok: true, rows: fileMentionCandidates(workspaceRoot!, result.results, query) }
                  : { ok: false, message: result.message },
              )
      void searched
        .then((result) => {
          if (cancelled) return
          setState(
            result.ok
              ? { rows: result.rows, loading: false, error: null }
              : { rows: [], loading: false, error: result.message },
          )
        })
        .catch((error: unknown) => {
          if (!cancelled) setState({ rows: [], loading: false, error: errorMessage(error) })
        })
    }, 120)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      // A search over there is superseded there by the next one.
      if (started && !searchThere) void files.cancelSearch(channel).catch(() => undefined)
    }
  }, [query, workspaceRoot, visitedRoot, channel, files, searchThere, searchable])
  return state
}

/**
 * The `$` type-ahead for a chat on a paired machine: that machine's skills for
 * the chat's project, read as its "+" reads them, picked as they are listed.
 * New chat uses it too, for a chat that it starts on another machine or in a
 * WSL distribution.
 */
export const RemoteInlineSkillPicker = forwardRef<
  InlineSkillPickerHandle,
  {
    remote: RemoteExtensionsPlace
    query: string
    onPick: (skill: WorkspaceSkill) => void
    onDismiss: () => void
    commands?: readonly InlinePickerCommand[]
    browse?: boolean
  }
>(function RemoteInlineSkillPicker({ remote, query, onPick, onDismiss, commands, browse }, ref) {
  const listed = useRemoteExtensions(remote, null, true)
  // Loading from the first frame, as a list read here is: an empty list
  // before the read has even begun is not "nothing matches".
  const asked = useRef(false)
  if (listed.loading) asked.current = true
  // A place with no project and no folder there is never read: nothing is coming.
  const placed = Boolean(remote.workspaceId || remote.folder)
  const loading = placed && (listed.loading || !asked.current)
  const inventory = useMemo(
    () => ({ skills: listed.skills, loading, error: listed.error }),
    [listed.skills, loading, listed.error],
  )
  return (
    <InlineSkillPicker
      ref={ref}
      workspaceRoot={null}
      query={query}
      inventory={inventory}
      {...(commands ? { commands } : {})}
      {...(browse ? { browse } : {})}
      onPick={onPick}
      onDismiss={onDismiss}
    />
  )
})

/** The `@` and `#` list, which can also take an Enter that its search has not answered yet. */
type MentionPickerHandle = InlineSkillPickerHandle & {
  /** Keeps an Enter until the search answers: it picks what is found, or `send` runs when nothing is. False when no search is out. */
  holdEnter?: (send: () => void) => boolean
}

type MentionRow = { file: ConversationMentionRef } | { reference: ReferenceRow }

const mentionRowKey = (row: MentionRow): string =>
  'file' in row ? `${row.file.kind}:${row.file.path}` : row.reference.key

type MentionKind = 'file' | ReferenceRow['mark']['kind']
const mentionKind = (row: MentionRow): MentionKind => ('file' in row ? 'file' : row.reference.mark.kind)
const KIND_HEADING: Record<MentionKind, string> = {
  file: words.files,
  chat: words.chats,
  model: words.models,
  'pull-request': words.pullRequests,
}

/** The files of the chat's folder that were open last, newest first: what an `@` with nothing after it offers. */
function recentFileMentions(root: string | null): ConversationMentionRef[] {
  if (!root) return []
  return Object.entries(workspaceFileVisits(root))
    .sort(([, a], [, b]) => b - a)
    .slice(0, RECENT_FILES)
    .map(([path]) => ({ path, kind: 'file' }))
}
const RECENT_FILES = 4

// With chats or models in the list too, the files give them room.
const FILES_BESIDE_REFERENCES = 8
const REFERENCES_PER_KIND = 5
const REFERENCES_ALONE = 50

function ReferenceMark({ mark }: { mark: ReferenceRow['mark'] }) {
  if (mark.kind === 'model') return <CliIcon cli={mark.cli} className="size-icon-sm shrink-0" />
  if (mark.kind === 'pull-request') return <PullRequestGlyph state={mark.state} className="icon-sm shrink-0" />
  if (mark.cli) return <CliIcon cli={mark.cli} className="size-icon-sm shrink-0" />
  return <ChatGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
}

const InlineMentionPicker = forwardRef<
  MentionPickerHandle,
  {
    workspaceRoot: string | null
    visitedRoot: string | null
    query: string
    /** Files are searched beside the references; off, the list is the references alone. */
    files: boolean
    /** Each kind of reference, in the order it is listed. */
    references: readonly ReferenceRow[][]
    label: string
    /** What the list says when it holds nothing. */
    empty: string
    onPick: (mention: ConversationMentionRef) => void
    onPickReference: (reference: ReferenceRow) => void
    onDismiss: () => void
  }
>(function InlineMentionPicker(
  {
    workspaceRoot,
    visitedRoot,
    query,
    files,
    references,
    label,
    empty,
    onPick: onPickFile,
    onPickReference,
    onDismiss,
  },
  ref,
) {
  const { rows: found, loading, error } = useFileMentionSearch(workspaceRoot, files ? query : null, visitedRoot)
  // Nothing is listed until there are files to list first: rows that arrive
  // above the highlighted one would change what Enter picks.
  const rows = useMemo((): MentionRow[] => {
    if (loading && found.length === 0) return []
    const listed = files && !query.trim() ? recentFileMentions(visitedRoot) : found
    const matched = references.flatMap((kind) =>
      matchReferences(kind, query, files ? REFERENCES_PER_KIND : REFERENCES_ALONE),
    )
    return [
      ...listed.slice(0, matched.length ? FILES_BESIDE_REFERENCES : undefined).map((file) => ({ file })),
      ...matched.map((reference) => ({ reference })),
    ]
  }, [loading, found, references, query, files, visitedRoot])
  // Beside chats and models the kinds are named, and the files say for themselves
  // that they are found by typing, or that none match.
  const filesNote =
    !files || error || loading || (rows[0] && 'file' in rows[0]) || rows.length === 0
      ? null
      : query.trim()
        ? words.noMatchingFiles
        : words.typeToFindAFile
  const onPick = useCallback(
    (row: MentionRow) => ('file' in row ? onPickFile(row.file) : onPickReference(row.reference)),
    [onPickFile, onPickReference],
  )
  // The row the person moved to, by name: it keeps the highlight when the
  // search answers with rows above it. With none, the first row has it.
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const active = Math.max(
    0,
    rows.findIndex((row) => mentionRowKey(row) === activeKey),
  )
  const heldEnter = useRef<(() => void) | null>(null)
  useEffect(() => {
    setActiveKey(null)
    // Typed on since: that Enter was for the words as they were.
    heldEnter.current = null
  }, [query])
  const pointedAt = useActiveRowInView(active, () =>
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }),
  )
  useEffect(() => {
    const send = heldEnter.current
    if (!send || loading) return
    heldEnter.current = null
    const row = rows[active]
    if (row) onPick(row)
    else send()
  }, [loading, rows, active, onPick])
  useImperativeHandle(
    ref,
    () => ({
      moveSelection(delta) {
        const row = rows[Math.max(0, Math.min(rows.length - 1, active + delta))]
        if (row) setActiveKey(mentionRowKey(row))
        return rows.length > 0
      },
      pickActive() {
        const row = rows[active]
        if (!row) return false
        onPick(row)
        return true
      },
      matchCount: () => rows.length,
      holdEnter(send) {
        if (!loading) return false
        heldEnter.current = send
        return true
      },
    }),
    [active, loading, onPick, rows],
  )
  return (
    <div className="pointer-events-none absolute inset-0 flex">
      <Popover
        open
        onOpenChange={(open) => {
          if (!open) onDismiss()
        }}
        ariaLabel={label}
        popupRole="listbox"
        placement="top-start"
        material="glass"
        className="w-full"
        renderTrigger={() => null}
        surfaceClassName="w-[var(--popover-trigger-width)]"
      >
        <ScrollArea ref={listRef} id={listId} className="max-h-64 py-1">
          {rows.length === 0 ? (
            error ? (
              <MenuNotice>{error}</MenuNotice>
            ) : loading ? (
              <LoadingLine place="menu" label={copy.panels.agentChat.composerContextPicker.searchingFiles} />
            ) : (
              <EmptyState density="menu" title={empty} />
            )
          ) : null}
          {filesNote ? (
            <>
              <div className={`${MENU_GROUP_LABEL_CLASS} pb-1 pt-1.5`}>{words.files}</div>
              <EmptyState density="menu" title={filesNote} />
            </>
          ) : null}
          {rows.map((row, index) => {
            const kind = mentionKind(row)
            const heads = files && (index === 0 || mentionKind(rows[index - 1]!) !== kind)
            const reference = 'reference' in row ? row.reference : null
            const file = 'file' in row ? row.file : null
            const trailing =
              reference?.detail ??
              (file?.kind === 'folder' ? copy.panels.agentChat.composerContextPicker.folder : undefined)
            return (
              <React.Fragment key={mentionRowKey(row)}>
                {heads ? (
                  <div role="presentation" className={`${MENU_GROUP_LABEL_CLASS} pb-1 pt-1.5`}>
                    {KIND_HEADING[kind]}
                  </div>
                ) : null}
                <MenuOption
                  role="option"
                  selected={index === active}
                  tabIndex={-1}
                  onPointerDown={(event) => event.preventDefault()}
                  onMouseMove={() => {
                    pointedAt(index)
                    setActiveKey(mentionRowKey(row))
                  }}
                  onClick={() => onPick(row)}
                  icon={reference ? <ReferenceMark mark={reference.mark} /> : undefined}
                  trailing={trailing}
                >
                  {file ? file.path : reference!.label}
                </MenuOption>
              </React.Fragment>
            )
          })}
        </ScrollArea>
      </Popover>
    </div>
  )
})

/** What picking "Browse skills" writes: the `$` whose list holds them. */
// not-copy: a sign that is typed into the message, not words
const BROWSE_SKILLS: ConversationCommand = { name: 'skills', source: 'cli', insertText: '$' }

/**
 * The skills that `/` lists after the commands: the ones the chat's project
 * and machine have, as `$` lists them. Picking one attaches it to the message,
 * which works for every CLI, whether or not it lists skills as commands.
 */
function useSlashSkills(
  workspaceRoot: string | null,
  remote: RemoteExtensionsPlace | null,
  open: boolean,
): SlashMenuSkills {
  const here = usePickerSkills(remote ? null : workspaceRoot, null, open && !remote)
  const there = useRemoteExtensions(remote, null, open && remote !== null)
  const { skills, loading: reading, error, retry } = remote ? there : here
  // Loading from the first frame: a list not asked for yet is not an empty one.
  // A chat elsewhere with no project and no folder there is never asked about.
  const asked = useRef(false)
  asked.current = open && (asked.current || reading)
  const placed = !remote || Boolean(remote.workspaceId || remote.folder)
  const loading = open && (reading || (placed && !asked.current))
  return useMemo(
    () => ({
      taken: open,
      skills: open ? skills : [],
      loading,
      error: open ? error : null,
      ...(retry ? { retry } : {}),
    }),
    [open, skills, loading, error, retry],
  )
}

/** The `/` menu's inputs: the merged command list and what is known about the CLI's answer. */
export type ComposerCommandMenuInput = {
  commands: readonly ConversationCommand[]
  status: SlashCommandMenuStatus
  /** The menu opened on a fresh `/`: a chance to ask the CLI again. */
  onOpen?: () => void
}

export function useComposerContextPicker({
  workspaceRoot,
  visitedRoot = workspaceRoot,
  draft,
  caret,
  skillsEnabled,
  mentionsEnabled = true,
  remoteSkills = null,
  commandMenu = null,
  chat = null,
  delegates = false,
  onPickSkill,
  onPickMention,
  onPickReference,
  onPickCommand,
  onSend,
}: {
  workspaceRoot: string | null
  /** The chat's folder as this window spells it on the chat's machine; the workspace's own where it is left out. */
  visitedRoot?: string | null
  draft: string
  caret: number
  skillsEnabled: boolean
  mentionsEnabled?: boolean
  /** A chat on a paired machine: its `$` lists that machine's skills for the chat's project there. */
  remoteSkills?: RemoteExtensionsPlace | null
  /** Null where the chat has no command list: `/` then stays literal text. */
  commandMenu?: ComposerCommandMenuInput | null
  /** The chat written in, whose Studio says which chats, pull requests and models it may name; null names none. */
  chat?: ComposerChat | null
  /** The chat's agent may start sub-agents, so `@` offers the models to start one on. */
  delegates?: boolean
  onPickSkill: (skill: WorkspaceSkill, range: TriggerRange) => void
  onPickMention: (mention: ConversationMentionRef, range: TriggerRange) => void
  onPickReference?: (reference: ReferenceRow, range: TriggerRange) => void
  onPickCommand?: (command: ConversationCommand, range: TriggerRange) => void
  /** Send the draft, for an Enter that waited on a file search which then found nothing. */
  onSend?: (how: { primary: boolean }) => void
}) {
  const detected = useMemo(() => detectComposerTrigger(draft, caret), [draft, caret])
  // A dismissal is remembered by where the token starts, not by what it
  // holds: Esc keeps the menu shut while the person goes on typing into the
  // same token, and a new token (or the caret leaving this one) forgets it.
  const tokenKey = detected ? `${detected.kind}:${detected.range.start}` : null
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  useEffect(() => {
    if (dismissedKey !== null && tokenKey !== dismissedKey) setDismissedKey(null)
  }, [dismissedKey, tokenKey])
  const enabled =
    detected?.kind === 'mention'
      ? mentionsEnabled || chat !== null
      : detected?.kind === 'pull-request'
        ? chat !== null
        : detected?.kind === 'skill'
          ? skillsEnabled
          : commandMenu !== null
  const trigger = detected && tokenKey !== dismissedKey && enabled ? detected : null
  const references = useComposerReferences(trigger?.kind ?? null, chat, delegates)
  // A model is offered once something is typed: the list of every model would bury the chats.
  const mentionQuery = trigger?.kind === 'mention' ? trigger.query : null
  const referenceKinds = useMemo(
    () =>
      trigger?.kind === 'pull-request'
        ? [references.pullRequests]
        : mentionQuery
          ? [references.chats, references.models]
          : [references.chats],
    [trigger?.kind, mentionQuery, references.pullRequests, references.chats, references.models],
  )
  const pickerRef = useRef<MentionPickerHandle>(null)
  const onSendRef = useRef(onSend)
  onSendRef.current = onSend
  const dismiss = useCallback(() => setDismissedKey(tokenKey), [tokenKey])

  // The command menu's rows and highlight live here rather than inside the
  // menu, because the field is the combobox: its `aria-activedescendant`
  // names the highlighted row, and the keys that move it arrive on the field.
  // A `/` later in the message lists only what does something there: the CLI
  // runs a command only as the message's first word (`commandWorksMidMessage`).
  const commandQuery = trigger?.kind === 'slash' ? trigger.query : null
  const commandOpensMessage = trigger?.kind === 'slash' && tokenOpensMessage(draft, trigger.range.start)
  const allCommands = commandMenu?.commands
  const slashSkills = useSlashSkills(
    workspaceRoot,
    remoteSkills,
    commandQuery !== null && commandMenu !== null && skillsEnabled,
  )
  const commandRows = useMemo(
    () =>
      commandQuery === null || !allCommands
        ? []
        : slashMenuRows(allCommands, slashSkills.skills, commandQuery, commandOpensMessage),
    [allCommands, slashSkills.skills, commandQuery, commandOpensMessage],
  )
  // Where the `$` that "Browse skills" put in the message starts: its list opens browsed.
  const [browsedAt, setBrowsedAt] = useState<number | null>(null)
  const skillTokenStart = detected?.kind === 'skill' ? detected.range.start : null
  useEffect(() => {
    if (browsedAt !== null && detected === null) setBrowsedAt(null)
  }, [browsedAt, detected])
  // The row moved to, by its key: the skills can land in the list after it has
  // opened, and the highlight stays on its row. Null, or gone, is the first row.
  const [commandKey, setCommandKey] = useState<string | null>(null)
  useEffect(() => setCommandKey(null), [commandQuery])
  const activeCommand = Math.max(
    0,
    commandRows.findIndex((row) => row.key === commandKey),
  )
  const highlightCommand = useCallback((index: number) => setCommandKey(commandRows[index]?.key ?? null), [commandRows])
  const commandOpen = trigger?.kind === 'slash'
  const onOpenCommands = commandMenu?.onOpen
  const commandTokenStart = commandOpen ? trigger.range.start : null
  useEffect(() => {
    if (commandTokenStart !== null) onOpenCommands?.()
  }, [commandTokenStart, onOpenCommands])
  const pickCommand = useCallback(
    (row: SlashMenuRow) => {
      if (trigger?.kind !== 'slash') return
      if (row.kind === 'command') onPickCommand?.(row.command, trigger.range)
      else if (row.kind === 'skill') onPickSkill(row.skill, trigger.range)
      else {
        // The skills to install have a list of their own, on `$`.
        setBrowsedAt(trigger.range.start)
        onPickCommand?.(BROWSE_SKILLS, trigger.range)
      }
    },
    [onPickCommand, onPickSkill, trigger],
  )

  const listId = useId()
  const optionId = useCallback((index: number) => `${listId}-option-${index}`, [listId])

  const handleKeyDown = useCallback(
    (event: ComposerKeyEvent): boolean => {
      if (!trigger || isImeKey(event)) return false
      // A token under the caret is not a request to pick: "ping @alice" + Enter
      // sends, arrows move the caret and Tab moves focus unless the open picker
      // has a highlighted result to act on. Shift+Enter is always a newline.
      // With no command matching, Enter sends what was typed — `/foo bar` for
      // a command the list does not know still reaches the CLI.
      const commands = trigger.kind === 'slash'
      const primary = event.metaKey || event.ctrlKey
      const picker = pickerRef.current
      const count = commands ? commandRows.length : (picker?.matchCount() ?? 0)
      const highlighted = count > 0
      if (event.key === 'Escape') dismiss()
      else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && highlighted) {
        const delta = event.key === 'ArrowUp' ? -1 : 1
        // The command list wraps, as a short menu does; the skill and file
        // lists stop at their ends.
        if (commands) highlightCommand((activeCommand + delta + count) % count)
        else picker?.moveSelection(delta)
      } else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && highlighted) {
        if (commands) pickCommand(commandRows[activeCommand])
        else if (!picker?.pickActive()) return false
      } else if (
        // The file search is still out, so it is not known yet whether the
        // Enter picks a file or sends: it waits for the answer.
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.altKey &&
        onSendRef.current &&
        picker?.holdEnter?.(() => onSendRef.current?.({ primary }))
      ) {
        // Held; nothing more to do until the search answers.
      } else return false
      event.preventDefault()
      event.stopPropagation()
      return true
    },
    [activeCommand, commandRows, dismiss, highlightCommand, pickCommand, trigger],
  )
  const picker =
    trigger?.kind === 'mention' || trigger?.kind === 'pull-request' ? (
      <InlineMentionPicker
        ref={pickerRef}
        workspaceRoot={workspaceRoot}
        visitedRoot={visitedRoot}
        query={trigger.query}
        files={trigger.kind === 'mention' && mentionsEnabled}
        references={referenceKinds}
        label={trigger.kind === 'mention' ? words.mentionAFileChatOrModel : words.mentionAPullRequest}
        empty={
          trigger.kind === 'pull-request'
            ? words.noMatchingPullRequests
            : trigger.query
              ? words.noMatches
              : words.typeAName
        }
        onPick={(mention) => onPickMention(mention, trigger.range)}
        onPickReference={(reference) => onPickReference?.(reference, trigger.range)}
        onDismiss={dismiss}
      />
    ) : trigger?.kind === 'skill' && remoteSkills ? (
      <RemoteInlineSkillPicker
        ref={pickerRef}
        remote={remoteSkills}
        query={trigger.query}
        browse={browsedAt === skillTokenStart}
        onPick={(skill) => onPickSkill(skill, trigger.range)}
        onDismiss={dismiss}
      />
    ) : trigger?.kind === 'skill' ? (
      <InlineSkillPicker
        ref={pickerRef}
        workspaceRoot={workspaceRoot}
        pluginId={null}
        query={trigger.query}
        browse={browsedAt === skillTokenStart}
        onPick={(skill) => onPickSkill(skill, trigger.range)}
        onDismiss={dismiss}
      />
    ) : trigger?.kind === 'slash' && commandMenu ? (
      <SlashCommandMenu
        listId={listId}
        optionId={optionId}
        rows={commandRows}
        activeIndex={activeCommand}
        query={trigger.query}
        status={commandMenu.status}
        skills={slashSkills}
        onActiveIndexChange={highlightCommand}
        onPick={pickCommand}
        onDismiss={dismiss}
      />
    ) : null
  // The field's combobox wiring, where the chat has a command menu. Only that
  // menu is a listbox the field points into; the skill and file pickers keep
  // their own semantics.
  const commandMenuOpen = commandOpen && commandMenu !== null
  const comboboxProps: ComboboxAttributes = commandMenu
    ? {
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-expanded': commandMenuOpen,
        'aria-controls': commandMenuOpen ? listId : undefined,
        'aria-activedescendant': commandMenuOpen && commandRows.length ? optionId(activeCommand) : undefined,
      }
    : {}
  return { trigger, pickerRef, handleKeyDown, dismiss, picker, comboboxProps }
}

/**
 * One skill attached to the next turn, as a tag: hover or click opens what the
 * skill is and a way to read it; its × takes it off. The composer row's tags
 * beside the "+" are these.
 */
export function SkillContextChip({
  skill,
  onRemove,
  onOpen,
}: {
  skill: WorkspaceSkill
  onRemove: () => void
  onOpen: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <AttachmentChip
      label={skill.name}
      removeLabel={copy.panels.agentChat.composerContextPicker.remove(skill.name)}
      onRemove={onRemove}
    >
      <Popover
        open={open}
        onOpenChange={setOpen}
        ariaLabel={skill.name}
        popupRole="dialog"
        placement="top-start"
        renderTrigger={({ ref, triggerProps, togglePopover }) => (
          <ChipButton
            ref={ref}
            {...triggerProps}
            variant="outline"
            onMouseEnter={() => setOpen(true)}
            onClick={togglePopover}
          >
            <StarGlyph filled={false} stroked className="icon-xs" />
            {skill.name}
          </ChipButton>
        )}
      >
        <div className="max-w-xs space-y-2 p-3 text-meta">
          <p className="font-medium">{skill.name}</p>
          {skill.description ? <p>{skill.description}</p> : null}
          <p className="text-[color:var(--text-muted)]">
            {skill.source} ·{' '}
            {skill.installState === 'available'
              ? copy.panels.agentChat.composerContextPicker.availableToInstall
              : copy.panels.agentChat.composerContextPicker.installed}
          </p>
          <LinkButton
            onClick={() => {
              setOpen(false)
              onOpen()
            }}
          >
            {copy.panels.agentChat.composerContextPicker.openSkill}
          </LinkButton>
        </div>
      </Popover>
    </AttachmentChip>
  )
}

/**
 * The files and folders @-mentioned into the draft, as removable chips above
 * the field. The skills attached to the turn are tags on the row under the
 * field instead (`SkillContextChip`), beside the "+" that attached them.
 */
export function ComposerContextChips({
  mentions,
  onRemoveMention,
}: {
  mentions: ConversationMentionRef[]
  onRemoveMention: (mention: ConversationMentionRef) => void
}) {
  if (mentions.length === 0) return null
  return (
    <div
      className="flex flex-wrap items-center gap-2 px-5 pt-3"
      aria-label={copy.panels.agentChat.composerContextPicker.attachedContext}
    >
      {mentions.map((mention) => (
        <AttachmentChip
          key={`${mention.kind}:${mention.path}`}
          label={mention.path + (mention.kind === 'folder' ? '/' : '')}
          removeLabel={copy.panels.agentChat.composerContextPicker.remove2(mention.path)}
          onRemove={() => onRemoveMention(mention)}
        />
      ))}
    </div>
  )
}
