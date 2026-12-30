// The dock that holds what the agent is waiting on: permission requests and
// plans to approve sit in the tray above the composer, and a question to
// answer sits at the end of the conversation (owner ruling 2026-12-24).

import React, { useRef, useEffect, useState } from 'react'
import { markdownClipboardHtml } from '../../../utils/markdownClipboardHtml'
import {
  LifecycleGlyph,
  CopyGlyphButton,
  GhostButton,
  OutlineButton,
  MenuOption,
  Input,
  IconButton,
  OverflowMenu,
  type OverflowMenuItem,
  PrimaryButton,
  InlineNotice,
} from '../../ui'
import { Chevron } from '../../ui/Disclosure'
import { CheckboxBox, RadioMark } from '../../ui/Checkbox'
import { parseOptionLabel } from '../../../../../../packages/conversation-timeline/src/answeredQuestion'
import { type TranscriptEntry } from './conversationProjection'
import { toolObject } from './conversationTimeline'
import { ConversationFileLink, ConversationMarkdown } from './conversationLinks'
import { InlineDiff } from '../../ui/InlineDiff'
import { InlineMarkdown, plainInlineText } from './toolRows/InlineMarkdown'
import { withoutNoNewlineMarkers } from './toolRows/ToolRow'
import { presentedToolKind, presentToolItem } from '../../../../../shared/conversation/presentation'
import { attachedFileName } from '../../../utils/attachedFiles'
import { deriveEditHunks } from '../../../../../shared/conversation/editHunks'
import { summarizeToolInput, toolInputText } from '../../../../../shared/conversation/approvalSummary'
import { asRecord } from '../../../../../shared/records'
import { useConversationTransport } from './conversationTransport'
import { dropQuestionDraft, keepQuestionDraft, questionDraftKey, questionDraftOf } from './questionDrafts'
import { OpenPlanButton, planIsLong, usePlanOpener } from './planCard'
import type { ConversationApprovalDecision, ConversationQuestion } from '../../../../../shared/conversation-runtime'
import type { CliPermissionPreset } from '../../../../../shared/cli-permission-preset'
import {
  approvalFilePath,
  approvalRememberLabels,
  approvalRuleCandidate,
  isPathWithinApprovalRoot,
} from '../../../../../shared/conversation/approvalRules'
import { isImeKey } from '../../../utils/imeKey'
import { useClientToolOrigin } from '../../../studio/clientTools'
import { copy } from '../../../../../shared/copy'

type ApprovalEntry = Extract<TranscriptEntry, { kind: 'approval' }>
type ApprovalHandler = (
  requestId: string,
  approved: boolean,
  answers?: Record<string, string>,
  decision?: ConversationApprovalDecision,
) => void

/**
 * A permission mode a card can allow into: the request is allowed once, then
 * the chat moves to `preset`, which answers the requests still waiting that it
 * covers and every later one. `label` is the whole row ("Allow and switch to
 * Auto"), in the chat's own names for its modes.
 */
export type ApprovalModeSwitch = { preset: CliPermissionPreset; label: string }

export function orderedPendingRequests(entries: readonly ApprovalEntry[]): ApprovalEntry[] {
  const order = { tool: 0, question: 1, plan: 2 }
  return entries
    .filter((entry) => entry.status === 'pending')
    .sort((a, b) => order[a.requestKind ?? 'tool'] - order[b.requestKind ?? 'tool'])
}

/** The request that the dock shows: the one that the person paged to, while it still waits, else the first. */
export function shownPendingRequest<Entry extends ApprovalEntry>(
  ordered: readonly Entry[],
  selectedId: string | null,
): Entry | undefined {
  return ordered.find((entry) => entry.requestId === selectedId) ?? ordered[0]
}

/**
 * Whether a request is asked at the end of the conversation rather than in the
 * tray above the composer. A question is: it is part of what was said, and the
 * box stays free to write something else in or to stop the agent from. A
 * permission or a plan stays in the tray. A question that arrived without its
 * questions renders as a permission card, so it stays too.
 */
export function askedInTranscript(entry: ApprovalEntry): boolean {
  return entry.requestKind === 'question' && Boolean(entry.questions?.length)
}

// The shell that an agent wraps a command in, `/bin/zsh -lc '…'`: how the
// command is run, not a file that it uses.
const SHELL_WRAPPER = /^(?:\/usr|\/usr\/local|\/opt\/homebrew)?\/bin\/(?:ba|z|da|k|fi)?sh(?=\s+-[a-z]*c\s)/u

export function approvalOutsideWorkspace(entry: ApprovalEntry, workspaceRoot?: string): boolean {
  if (!workspaceRoot) return false
  if (entry.cwd && !isPathWithinApprovalRoot(entry.cwd.replaceAll('\\', '/'), workspaceRoot)) return true
  const path = approvalFilePath({ action: entry.action ?? '', input: entry.input }, entry.cwd ?? workspaceRoot)
  if (path && !isPathWithinApprovalRoot(path, workspaceRoot)) return true
  const check = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.some(check)
    if (value && typeof value === 'object') return Object.values(value).some(check)
    if (typeof value !== 'string') return false
    return value.split(/[\s'";|]+/u).some((token) => {
      if (!/^(?:\/|[A-Za-z]:[\\/]|\.\.\/)/u.test(token)) return false
      const candidate = approvalFilePath(
        { action: entry.action ?? '', input: { path: token } },
        entry.cwd ?? workspaceRoot,
      )
      return Boolean(candidate && !isPathWithinApprovalRoot(candidate, workspaceRoot))
    })
  }
  const { input } = entry
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.command !== 'string')
    return check(input)
  return check({ ...input, command: input.command.replace(SHELL_WRAPPER, '') })
}

// Where a card may put the keyboard when it arrives. A request lands while the
// person may be mid-sentence in the composer, and a card that took focus then
// would catch the Enter meant to send the message — approving a command nobody
// read. So focus moves only when nothing is being typed: nothing is focused, or
// focus is already inside the dock (the previous card just resolved). Anything
// being typed into keeps it, as does another request that is being answered
// (its Enter would answer this one), and the card announces itself instead; Shift+Tab
// from the composer reaches its buttons, and its shortcuts work once it has
// focus.
function isBusyOutside(dock: Element | null): boolean {
  const active = typeof document === 'undefined' ? null : document.activeElement
  if (!active || active === active.ownerDocument.body || dock?.contains(active)) return false
  // Another request is being answered: a chat shows what each of its sub-agents asks in a card of its own.
  const answering = active.closest('[data-request-dock]')
  if (answering && !answering.contains(dock)) return true
  // By tag, not `instanceof`: the element may come from another window's realm.
  if (active.tagName === 'TEXTAREA') return true
  if (active.tagName === 'INPUT') return !NON_TEXT_INPUTS.has((active as HTMLInputElement).type)
  return active.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]') !== null
}
const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'reset', 'submit'])

/**
 * Focus a newly shown card's target unless the person is typing elsewhere; in
 * that case return the sentence to announce politely instead. Re-runs when
 * `key` changes (a question card's next question).
 *
 * A card in the conversation may arrive out of sight, below what is being read.
 * `inSight` says whether it did not: a card nobody can see takes no keys.
 */
function useArrivalFocus(
  active: boolean,
  containerRef: React.RefObject<HTMLDivElement | null>,
  target: () => HTMLElement | null,
  message: string,
  key?: unknown,
  inSight?: () => boolean,
): string {
  const [announcement, setAnnouncement] = useState('')
  useEffect(() => {
    if (!active) return
    if (isBusyOutside(containerRef.current) || inSight?.() === false) setAnnouncement(message)
    else {
      setAnnouncement('')
      target()?.focus({ preventScroll: true })
    }
    // Only an arrival (or the next question) moves focus; a re-render must not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key])
  return announcement
}

// The polite line a card speaks when it did not take focus. Mounted empty with
// the card and filled after, so a screen reader hears the change.
function ArrivalAnnouncement({ text }: { text: string }) {
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {text}
    </span>
  )
}

// A card's keys: Enter answers yes, Escape no, and `others` are the card's own.
function cardKeys(busy: boolean, accept: () => void, refuse: () => void, others: Record<string, () => void> = {}) {
  return (event: React.KeyboardEvent): void => {
    if (busy || event.defaultPrevented || isImeKey(event)) return
    // The card's menu is drawn outside it, but React hands its keys to the card
    // too, ahead of the menu's own handler: Escape there closes the menu, and
    // must not refuse the request as well.
    const menuOpen = event.currentTarget.querySelector('[aria-haspopup="menu"][aria-expanded="true"]') !== null
    if (menuOpen || !event.currentTarget.contains(event.target as Node)) return
    // A held key answers once: a repeat would press a button again, or answer
    // the card that comes after this one. The arrows may be held to keep moving.
    const answers = event.key === 'Enter' || event.key === 'Escape' || (event.key in others && /^\d$/.test(event.key))
    if (event.repeat && answers) {
      event.preventDefault()
      return
    }
    // Buttons own Enter themselves; the card shortcut is only for its empty
    // focus target, so Deny or a menu trigger can never bubble into approval.
    if (event.key === 'Enter' && event.target !== event.currentTarget) return
    const run = event.key === 'Enter' ? accept : event.key === 'Escape' ? refuse : others[event.key]
    if (!run) return
    event.preventDefault()
    run()
  }
}

const DOCK_TONE_STATE = { warn: 'needs_input', error: 'failed', accent: 'in_progress' } as const

// The shared card shell docked above the composer: eyebrow row led by the
// lifecycle glyph of what is being asked, content, then a footer of actions. Question,
// permission and plan requests all render inside it so pending asks read as
// one consistent surface.
function DockShell({
  tone,
  eyebrow,
  heading,
  from,
  actions,
  onKeyDown,
  containerRef,
  ariaLabel,
  fullHeight = false,
  children,
}: {
  tone: 'warn' | 'error' | 'accent'
  /** The small line that names the kind of request; or `heading`, the request itself as a question. */
  eyebrow?: string
  heading?: string
  /** Said after the heading, quieter: what the request comes from. */
  from?: string | null
  /**
   * The dock's buttons, in reading order with the affirmative one last. A dock
   * offers a two-button choice, and the two are never the same button twice.
   * While the agent waits, the answer is the view's one primary: the composer
   * under it is empty, so its Send is not lit, and the yes is a
   * `PrimaryButton`. Its counterpart is a `GhostButton`, and any other way to
   * say yes an `OutlineButton` between them.
   */
  actions: React.ReactNode
  onKeyDown?: (event: React.KeyboardEvent) => void
  containerRef?: React.Ref<HTMLDivElement>
  ariaLabel: string
  /** In the conversation, which scrolls, so the card does not scroll within itself. */
  fullHeight?: boolean
  children: React.ReactNode
}) {
  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      // A row of the composer tray, which draws the surface around it.
      className={fullHeight ? 'outline-none' : 'max-h-[60vh] overflow-y-auto outline-none'}
    >
      <div className="flex items-center gap-2 px-3 pt-2.5">
        {/* Decorative: the eyebrow beside it is the same string, so a labelled
            glyph would announce the state twice. Waiting on you is a ring with
            "!", never a dot. */}
        <LifecycleGlyph state={DOCK_TONE_STATE[tone]} live={false} />
        {heading ? (
          <span className="min-w-0 text-body font-semibold text-[color:var(--text-strong)] [overflow-wrap:anywhere]">
            {heading}
            {from ? <span className="font-normal text-[color:var(--text-muted)]"> · {from}</span> : null}
          </span>
        ) : (
          <span className="text-micro font-medium tracking-normal text-[color:var(--text-subtle)]">{eyebrow}</span>
        )}
      </div>
      {children}
      {/* No row of key hints (owner ruling 2026-10-01): the keys still work —
          ⏎ and ⎋ on every card, the digits and arrows on a question — and no
          button wears its key either. A line spelling them out on every
          card cost a row of height in a dock that is already the tallest
          thing above the composer, to tell a regular what they know. */}
      <div className="flex items-center gap-2.5 px-3 pb-2.5 pt-2">
        <div className="ml-auto flex shrink-0 gap-2">{actions}</div>
      </div>
    </div>
  )
}

/** What a permission request asks, as the question the card puts: "Run this command?", "Edit parser.ts?". */
export function permissionQuestion(entry: Pick<ApprovalEntry, 'action' | 'input' | 'toolKind'>): string {
  const words = copy.panels.agentChat.pendingDock
  const input = asRecord(entry.input)
  const name = entry.action ?? ''
  const path = [input?.file_path, input?.path, input?.filePath, input?.notebook_path].find(
    (value): value is string => typeof value === 'string' && value !== '',
  )
  const file = path ? attachedFileName(path) : null
  // An MCP server's tool is named even where its input is a command: that
  // command may run on another host, and is not this chat's shell.
  const named = presentedToolKind({ name })
  const isMcp = named === 'mcp' || entry.toolKind === 'mcp'
  switch (isMcp ? 'mcp' : typeof input?.command === 'string' ? 'command' : named) {
    case 'command':
      return words.runThisCommand
    case 'file_read':
      return words.readIt(file)
    case 'file_edit':
      return words.editIt(file)
    case 'file_write':
      return words.writeIt(file)
    case 'web':
      return name === 'WebSearch' ? words.searchTheWeb : words.openThisPage
    case 'mcp':
      if (named === 'mcp') return words.useIt(presentToolItem({ name }).title)
  }
  // Anything else is named as the agent names it: a tool ("Glob"), or what it
  // would do in words ("Use Linear").
  if (!name.trim()) return words.allowThis
  return /\s/.test(name.trim()) ? words.doIt(name.trim()) : words.useIt(name.trim())
}

/**
 * What a request asks for, whole and as it was written: a path or a command
 * read as Markdown, or cut short, would name something else.
 */
export function requestedText(entry: Pick<ApprovalEntry, 'action' | 'input' | 'summary'>): string {
  const action = entry.action ?? ''
  const input = asRecord(entry.input)
  if (!action || !input) return entry.summary
  const whole = toolInputText(action, input)
  if (entry.summary === summarizeToolInput(action, input)) return whole
  // An agent that words its request itself is quoted. One that only names its
  // tool leaves what the tool is given to be said.
  if (entry.summary !== action) return entry.summary
  return action.includes(whole.slice(action.length + 2)) ? action : whole
}

/** A settled request's record: the tool, and what it was asked to do. */
export function settledRequestText(entry: Pick<ApprovalEntry, 'action' | 'input' | 'summary' | 'requestKind'>): string {
  if (entry.requestKind === 'question') return entry.summary
  const action = entry.action ?? ''
  const input = asRecord(entry.input)
  const command = typeof input?.command === 'string' ? input.command.trim() : ''
  const paths = [...new Set(deriveEditHunks(entry.input).map((edit) => edit.path))].join(', ')
  const asked = command || paths
  const said = requestedText(entry)
  if (!action || said.startsWith(`${action}: `)) return said
  if (asked) return action.includes(asked) ? action : `${action}: ${asked}`
  return said.includes(action) ? said : `${action}: ${said}`
}

/**
 * A settled request's record with the command it asked to run held apart, so
 * that it can be drawn as code. The command is the one in the request itself,
 * never a copy out of the agent's words. Null where the request runs none.
 */
export function settledRequestParts(
  entry: Pick<ApprovalEntry, 'action' | 'input' | 'summary' | 'requestKind'>,
): { before: string; command: string; after: string } | null {
  if (entry.requestKind === 'question') return null
  const input = asRecord(entry.input)
  const command = typeof input?.command === 'string' ? input.command.trim() : ''
  if (!command) return null
  const said = settledRequestText(entry)
  // The agent's own backticks only said "this is code", which the type now says.
  for (const quoted of [`\`${command}\``, command]) {
    const at = said.indexOf(quoted)
    // A short command can also be part of a word: the "ls" in "tools" is not it.
    if (at < 0 || (quoted === command && !standsAlone(said, at, command.length))) continue
    return {
      before: said.slice(0, at).trim().replace(/:$/u, ''),
      command,
      after: said.slice(at + quoted.length).trim(),
    }
  }
  return { before: entry.action ?? '', command, after: '' }
}

const standsAlone = (text: string, at: number, length: number): boolean =>
  !/\w/u.test(text[at - 1] ?? '') && !/\w/u.test(text[at + length] ?? '')

/** Why the agent asks, in its own words, where it said so beside what it asks for. */
export function permissionReason(
  entry: Pick<ApprovalEntry, 'action' | 'input' | 'summary'>,
  command: string,
): string | null {
  const input = asRecord(entry.input)
  const said = [input?.description, input?.reason, input?.justification].find(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  )
  if (said) return said.trim()
  // Codex puts its reason in the summary. Every other summary there names the
  // tool, or is the command again, and with neither a command nor an edit to
  // show the card prints the summary itself.
  const action = entry.action ?? ''
  if (!command && deriveEditHunks(entry.input).length === 0) return null
  if (entry.summary === action || entry.summary.startsWith(`${action}: `)) return null
  const summary = plainInlineText(entry.summary).trim()
  // One that was cut is the command cut short, not a reason.
  if (!summary || summary.endsWith('…') || !/\s/.test(summary)) return null
  const first = (command.trim().split('\n', 1)[0] ?? '').slice(0, 40)
  return first && (summary.includes(first) || entry.summary.includes(first)) ? null : summary
}

export const ConversationPendingDock = React.memo(function ConversationPendingDock({
  pendingApprovals,
  workspaceRoot,
  onApprove,
  modeSwitches,
  onApproveAndSwitch,
  busy,
  placement,
  inSight,
  selectedId: heldSelectedId,
  onSelect,
  chat,
}: {
  pendingApprovals: ApprovalEntry[]
  workspaceRoot?: string
  onApprove: ApprovalHandler
  /** The looser modes a permission card offers to allow into; none offers none. */
  modeSwitches?: ApprovalModeSwitch[]
  onApproveAndSwitch?: (requestId: string, preset: CliPermissionPreset) => void
  busy: boolean
  /**
   * Which requests this dock holds: the tray's (permissions and plans) or the
   * conversation's (questions, see `askedInTranscript`). Unset, it holds them all.
   */
  placement?: 'tray' | 'transcript'
  /** Whether the end of the conversation, where a question arrives, is on screen. */
  inSight?: () => boolean
  /** The request that the person paged to, held by a view that acts on it too; without it the dock holds its own. */
  selectedId?: string | null
  onSelect?: (requestId: string | null) => void
  /** The chat that asks, for keeping a half-answered question (`ConversationQuestionCard`). */
  chat?: string
}) {
  const entries = orderedPendingRequests(pendingApprovals).filter(
    (entry) => !placement || askedInTranscript(entry) === (placement === 'transcript'),
  )
  const [ownSelectedId, setOwnSelectedId] = useState<string | null>(null)
  const selectedId = heldSelectedId === undefined ? ownSelectedId : heldSelectedId
  const shown = shownPendingRequest(entries, selectedId)
  const selectedIndex = shown ? entries.indexOf(shown) : 0
  const navigate = (delta: number) =>
    (onSelect ?? setOwnSelectedId)(
      entries[(selectedIndex + delta + entries.length) % entries.length]?.requestId ?? null,
    )
  if (!entries.length) return null
  return (
    <div
      data-request-dock=""
      onKeyDownCapture={(event) => {
        if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
        // In a typed answer, Option and an arrow move the caret by a word.
        if ((event.target as Element).tagName === 'INPUT') return
        event.preventDefault()
        event.stopPropagation()
        navigate(event.key === 'ArrowLeft' ? -1 : 1)
      }}
    >
      {entries.length > 1 ? (
        <div
          className="flex items-center justify-end gap-2 px-1.5 pt-1"
          aria-label={copy.panels.agentChat.pendingDock.pendingRequests}
        >
          <IconButton aria-label={copy.panels.agentChat.pendingDock.previousRequest} onClick={() => navigate(-1)}>
            ←
          </IconButton>
          <span className="text-meta tabular-nums" role="status">
            {selectedIndex + 1}/{entries.length}
          </span>
          <IconButton aria-label={copy.panels.agentChat.pendingDock.nextRequest} onClick={() => navigate(1)}>
            →
          </IconButton>
        </div>
      ) : null}
      {entries.map((entry, index) => (
        <div key={entry.requestId} hidden={index !== selectedIndex}>
          {entry.requestKind === 'question' && entry.questions?.length ? (
            <ConversationQuestionCard
              requestId={entry.requestId}
              questions={entry.questions}
              onAnswer={onApprove}
              busy={busy}
              active={index === selectedIndex}
              inTranscript={placement === 'transcript'}
              {...(chat ? { chat } : {})}
              {...(inSight ? { inSight } : {})}
            />
          ) : entry.requestKind === 'plan' ? (
            <ConversationPlanCard entry={entry} onApprove={onApprove} busy={busy} active={index === selectedIndex} />
          ) : (
            <ConversationPermissionCard
              entry={entry}
              workspaceRoot={workspaceRoot}
              onApprove={onApprove}
              {...(modeSwitches?.length && onApproveAndSwitch ? { modeSwitches, onApproveAndSwitch } : {})}
              busy={busy}
              active={index === selectedIndex}
            />
          )}
        </div>
      ))}
    </div>
  )
})

/** The questions that wait on the person, as a card at the end of the conversation. */
export function TranscriptQuestions(
  props: Pick<
    React.ComponentProps<typeof ConversationPendingDock>,
    'pendingApprovals' | 'onApprove' | 'busy' | 'inSight' | 'selectedId' | 'onSelect' | 'chat'
  >,
) {
  return (
    <div
      data-transcript-question=""
      className="mb-3 overflow-hidden rounded-lg border border-[color:var(--border-default)] bg-[color:var(--bg-surface-raised)]"
    >
      <ConversationPendingDock placement="transcript" {...props} />
    </div>
  )
}

// Permission request: lead with WHAT (the literal command in a terminal block
// for Bash, the summary otherwise) and WHERE (the workspace), not tool jargon.
// Enter approves, Escape denies.
//
// "Allow once" is the primary; the menu beside it holds the other routes to the same
// yes: remembering the grant, and allowing it while moving the whole chat to a
// looser permission mode, for the person who is tired of being asked. Both are
// alternatives rather than targets, so the primary never moves.
export function ConversationPermissionCard({
  entry,
  workspaceRoot,
  onApprove,
  modeSwitches = [],
  onApproveAndSwitch,
  busy,
  active = true,
}: {
  entry: Extract<TranscriptEntry, { kind: 'approval' }>
  workspaceRoot?: string
  onApprove: ApprovalHandler
  modeSwitches?: ApprovalModeSwitch[]
  onApproveAndSwitch?: (requestId: string, preset: CliPermissionPreset) => void
  busy: boolean
  active?: boolean
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const denyRef = useRef<HTMLButtonElement | null>(null)
  const question = permissionQuestion(entry)
  // Which answer is on its way, so that its own button says so.
  const [answered, setAnswered] = useState<'allow' | 'deny' | null>(null)
  const sent = busy ? answered : null
  const transport = useConversationTransport()
  const { permanentApprovals } = transport.capabilities
  // "Allow" on an app's tool is visibly an allow for that app.
  const origin = useClientToolOrigin(entry.action)
  const announcement = useArrivalFocus(
    active,
    containerRef,
    () => (entry.defaultToNo ? denyRef.current : containerRef.current),
    copy.panels.agentChat.pendingDock.permissionRequestShiftTabFrom(question),
  )
  // The folder a remembered rule is scoped to, for its words: the chat's
  // workspace, else the folder the request runs in, which is the one its
  // server scopes the rule to when it saves it (a paired machine's chat has
  // no workspace folder here). That server also says when it keeps no rule for
  // the request, as under an organization's policy, and then none is offered.
  const ruleRoot = workspaceRoot ?? entry.cwd
  const rememberable =
    ruleRoot && entry.rememberable !== false
      ? approvalRuleCandidate(
          {
            action: entry.action ?? '',
            input: entry.input,
            requestKind: entry.requestKind,
            defaultToNo: entry.defaultToNo,
            suppressAlwaysAllowRule: entry.suppressAlwaysAllowRule,
          },
          ruleRoot,
        )
      : null
  // The menu names exactly what a remembered rule grants ("git status …"),
  // not a generic "allow", since the rule outlives this one request.
  const rememberLabels = rememberable ? approvalRememberLabels(rememberable) : null
  const rememberItems = rememberLabels
    ? [
        {
          id: 'conversation',
          label: rememberLabels.conversation,
          onSelect: () => onApprove(entry.requestId, true, undefined, 'conversation'),
        },
        // A rule that outlives the conversation is saved by the machine the
        // chat runs on, in its own rules; a transport whose machine does not
        // save one does not offer it.
        ...(permanentApprovals
          ? [
              {
                id: 'always',
                label: rememberLabels.always,
                onSelect: () => onApprove(entry.requestId, true, undefined, 'always'),
              },
            ]
          : []),
      ]
    : []
  const switchItems = onApproveAndSwitch
    ? modeSwitches.map((option) => ({
        id: `switch-${option.preset}`,
        label: option.label,
        onSelect: () => onApproveAndSwitch(entry.requestId, option.preset),
      }))
    : []
  // Headings only when both kinds are there: one run of rows needs no title.
  const grouped = rememberItems.length > 0 && switchItems.length > 0
  const allowItems: OverflowMenuItem[] = [
    ...(grouped
      ? [{ kind: 'heading' as const, id: 'remember', label: copy.panels.agentChat.pendingDock.remember }]
      : []),
    ...rememberItems,
    ...(grouped
      ? [{ kind: 'heading' as const, id: 'switch', label: copy.panels.agentChat.pendingDock.changePermissions }]
      : []),
    ...switchItems,
  ]
  const literalCommand = asRecord(entry.input)?.command
  // not-copy: The harness's own tool name, which the tool line matches on and which is not a word to translate.
  const command =
    typeof literalCommand === 'string'
      ? literalCommand
      : entry.action === 'Bash'
        ? toolObject({ name: 'Bash', summary: entry.summary })
        : ''
  const reason = permissionReason(entry, command)
  const asked = requestedText(entry)
  // The filled button is the answer that Enter gives: not the yes where the CLI rests on no.
  const AllowButton = entry.defaultToNo ? OutlineButton : PrimaryButton
  const answer = (approved: boolean) => {
    setAnswered(approved ? 'allow' : 'deny')
    onApprove(entry.requestId, approved, undefined, approved ? 'once' : 'deny')
  }
  const edits = React.useMemo(() => deriveEditHunks(entry.input), [entry.input])
  return (
    <DockShell
      tone="warn"
      heading={question}
      from={origin ? copy.panels.agentChat.pendingDock.from(origin) : null}
      containerRef={containerRef}
      onKeyDown={cardKeys(
        busy,
        () => answer(!entry.defaultToNo),
        () => answer(false),
      )}
      ariaLabel={copy.panels.agentChat.pendingDock.permissionRequest}
      actions={
        <>
          <GhostButton
            ref={denyRef}
            onClick={() => answer(false)}
            busy={sent === 'deny'}
            disabled={busy && sent !== 'deny'}
          >
            {copy.panels.agentChat.pendingDock.deny}
          </GhostButton>
          {allowItems.length > 0 ? (
            <OverflowMenu
              ariaLabel={
                switchItems.length > 0
                  ? copy.panels.agentChat.pendingDock.moreWaysToAllow
                  : copy.panels.agentChat.pendingDock.rememberPermission
              }
              items={allowItems}
              renderTriggerControl={(props, opened) => (
                <OutlineButton size="sm" disabled={busy} {...props}>
                  {copy.panels.agentChat.pendingDock.more}
                  <Chevron open={opened} rest="down" className="icon-xs" />
                </OutlineButton>
              )}
            />
          ) : null}
          <AllowButton
            size="sm"
            onClick={() => answer(true)}
            busy={sent === 'allow'}
            disabled={busy && sent !== 'allow'}
          >
            {copy.panels.agentChat.pendingDock.allowOnce}
          </AllowButton>
        </>
      }
    >
      {entry.originAgentId ? (
        <InlineNotice tone="warn" className="mx-3 mt-2">
          {copy.panels.agentChat.pendingDock.requestedBySubagent}
          {entry.originAgentId}.
        </InlineNotice>
      ) : null}
      {approvalOutsideWorkspace(entry, workspaceRoot) ? (
        <InlineNotice tone="warn" className="mx-3 mt-2">
          {copy.panels.agentChat.pendingDock.touchesAPathOutsideThis}
        </InlineNotice>
      ) : null}
      <ArrivalAnnouncement text={announcement} />
      {reason ? (
        <p className="px-3 pt-1 text-body text-[color:var(--text-muted)] [overflow-wrap:anywhere]">
          <InlineMarkdown text={reason} />
        </p>
      ) : null}
      {command ? (
        // The command exactly as it will run: its line breaks and indentation
        // are part of it, so they are kept, and long lines wrap rather than
        // hide past the card's edge.
        <div className="group/command mx-3 mt-2 flex items-start gap-2 rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--terminal-bg)] py-1.5 pl-3 pr-1 font-mono text-meta leading-relaxed text-[color:var(--terminal-fg)]">
          <span aria-hidden="true" className="select-none py-0.5 text-[color:var(--accent-primary)]">
            $
          </span>
          <pre className="m-0 min-w-0 flex-1 whitespace-pre-wrap break-words py-0.5 font-mono">{command}</pre>
          <CopyGlyphButton
            text={command}
            label={copy.panels.agentChat.pendingDock.copyCommand}
            size="xs"
            className="opacity-0 group-hover/command:opacity-100 focus-within:opacity-100"
          />
        </div>
      ) : (
        // What it asks for, whole: a path or an address that the heading only
        // names. An edit says its own path over its lines.
        edits.length === 0 &&
        !(asked === entry.action && question.includes(asked)) && (
          <p className="whitespace-pre-wrap px-3 pt-1 text-body text-[color:var(--text-default)] [overflow-wrap:anywhere]">
            {asked}
          </p>
        )
      )}
      {edits.map((edit, index) => (
        <div key={`${index}:${edit.path}`} className="mx-3 mt-2">
          <ConversationFileLink token={edit.path} source="inlineCode" />
          <InlineDiff edit={withoutNoNewlineMarkers(edit)} />
        </div>
      ))}
    </DockShell>
  )
}

export function ConversationPlanCard({
  entry,
  onApprove,
  busy,
  active = true,
}: {
  entry: Extract<TranscriptEntry, { kind: 'approval' }>
  onApprove: (requestId: string, approved: boolean, answers?: Record<string, string>) => void
  busy: boolean
  active?: boolean
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [expanded, setExpanded] = useState(false)
  const announcement = useArrivalFocus(
    active,
    containerRef,
    () => containerRef.current,
    copy.panels.agentChat.pendingDock.aPlanIsReadyFor,
  )
  const plan = entry.plan?.trim() ?? ''
  const openPlan = usePlanOpener()
  // A plan past a screenful gets a taller box and a way to read it whole; the
  // dock itself still stops at 60% of the window and scrolls.
  const long = planIsLong(plan)
  return (
    <DockShell
      tone="warn"
      eyebrow={copy.panels.agentChat.pendingDock.planReviewApprove}
      containerRef={containerRef}
      onKeyDown={cardKeys(
        busy,
        () => onApprove(entry.requestId, true),
        () => onApprove(entry.requestId, false),
      )}
      ariaLabel={copy.panels.agentChat.pendingDock.planApproval}
      actions={
        <>
          {/* Read it as a document in the pane, decide here: the dock keeps
              the answer beside the composer while the plan gets the room. */}
          {plan && openPlan ? <OpenPlanButton onOpen={() => openPlan(plan, entry.planFilePath)} /> : null}
          <GhostButton onClick={() => onApprove(entry.requestId, false)} disabled={busy}>
            {copy.panels.agentChat.pendingDock.keepPlanning}
          </GhostButton>
          <PrimaryButton size="sm" onClick={() => onApprove(entry.requestId, true)} disabled={busy}>
            {copy.panels.agentChat.pendingDock.approvePlan}
          </PrimaryButton>
        </>
      }
    >
      <ArrivalAnnouncement text={announcement} />
      {plan ? (
        <>
          <div className="group/plan relative mx-3 mt-2 rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--bg-app)]">
            <div className="absolute right-1 top-1 opacity-0 group-hover/plan:opacity-100 focus-within:opacity-100">
              <CopyGlyphButton
                text={plan}
                html={() => markdownClipboardHtml(plan)}
                label={copy.panels.agentChat.pendingDock.copyPlan}
                size="xs"
              />
            </div>
            <div className={`overflow-y-auto px-3 py-2.5 ${expanded || !long ? '' : 'max-h-80'}`}>
              <ConversationMarkdown size="compact" text={plan} />
            </div>
          </div>
          {long ? (
            <div className="mx-3 mt-1">
              <GhostButton size="inline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                {expanded ? copy.panels.agentChat.pendingDock.showLess : copy.panels.agentChat.pendingDock.showFullPlan}
              </GhostButton>
            </div>
          ) : null}
        </>
      ) : (
        <p className="px-3 pt-1.5 text-body leading-5 text-[color:var(--text-default)]">{entry.summary}</p>
      )}
    </DockShell>
  )
}

// Structured question card, one question at a time ("1 of N" when the model
// bundles several). Keyboard-first: 1–9 pick options, ↑↓ move, ⏎ picks the row
// it is pressed on and, once that is picked, advances or submits, ⎋ dismisses. Answers submit with the ORIGINAL option labels so the
// tool call round-trips; only the display strips "(Recommended)".
//
// Where the question takes free text, "Something else" is a row of its own,
// picked like any option, and picking it opens the field for the reply. In a
// choose-one question it is the answer instead of an option, not beside one: a
// field that sat under the rows unpicked read as a note to add to a pick, and
// typing in it without a pick did not look like an answer at all.
export function ConversationQuestionCard({
  requestId,
  questions,
  onAnswer,
  busy,
  active = true,
  inTranscript = false,
  inSight,
  chat,
}: {
  requestId: string
  questions: ConversationQuestion[]
  onAnswer: (requestId: string, approved: boolean, answers?: Record<string, string>) => void
  busy: boolean
  active?: boolean
  /** The card sits at the end of the conversation rather than in the tray. */
  inTranscript?: boolean
  inSight?: () => boolean
  /** The chat that asks, in this window: what is picked so far is kept by it (`questionDrafts.ts`). */
  chat?: string
}) {
  const { environment } = useConversationTransport()
  const draftKey = chat ? questionDraftKey(environment.route, chat, requestId) : null
  const [kept] = useState(() => questionDraftOf(draftKey))
  const [stepIndex, setStepIndex] = useState(kept?.stepIndex ?? 0)
  const [selected, setSelected] = useState<Record<string, string[]>>(kept?.selected ?? {})
  const [otherText, setOtherText] = useState<Record<string, string>>(kept?.otherText ?? {})
  const [otherPicked, setOtherPicked] = useState<Record<string, boolean>>(kept?.otherPicked ?? {})
  // An answer on its way is not a draft; one that was refused is again, since
  // the card is still there and no longer busy.
  useEffect(() => {
    if (draftKey && !busy) keepQuestionDraft(draftKey, { stepIndex, selected, otherText, otherPicked })
  }, [draftKey, busy, stepIndex, selected, otherText, otherPicked])
  const answer = (approved: boolean, answers?: Record<string, string>): void => {
    if (draftKey) dropQuestionDraft(draftKey)
    if (answers) onAnswer(requestId, approved, answers)
    else onAnswer(requestId, approved)
  }
  const containerRef = useRef<HTMLDivElement | null>(null)
  const optionsRef = useRef<HTMLDivElement | null>(null)
  const otherInputRef = useRef<HTMLInputElement | null>(null)
  // Set when "Something else" is picked, so the field it opens takes the caret
  // once it has rendered.
  const focusOtherInput = useRef(false)
  const announcement = useArrivalFocus(
    active,
    containerRef,
    () => containerRef.current,
    copy.panels.agentChat.pendingDock.theAgentAskedAQuestion,
    stepIndex,
    inSight,
  )

  const question = questions[Math.min(stepIndex, questions.length - 1)]
  const otherOpen = question ? question.allowFreeText !== false && otherPicked[question.question] === true : false
  useEffect(() => {
    if (!otherOpen || !focusOtherInput.current) return
    focusOtherInput.current = false
    otherInputRef.current?.focus()
  }, [otherOpen])
  if (!question) return null
  const picks = selected[question.question] ?? []
  const isLast = stepIndex >= questions.length - 1
  const offersOther = question.allowFreeText !== false

  const answerFor = (target: ConversationQuestion): string => {
    const targetPicks = selected[target.question] ?? []
    const other =
      target.allowFreeText !== false && otherPicked[target.question] ? otherText[target.question]?.trim() : ''
    return [...targetPicks, ...(other ? [other] : [])].join(', ')
  }
  const currentAnswered = answerFor(question).length > 0

  const optionRows = () => [...(optionsRef.current?.querySelectorAll<HTMLElement>(':scope > button') ?? [])]

  const toggleOther = (): void => {
    const next = !otherPicked[question.question]
    focusOtherInput.current = next
    setOtherPicked((current) => ({ ...current, [question.question]: next }))
    if (next && !question.multiSelect) setSelected((current) => ({ ...current, [question.question]: [] }))
  }

  const toggleOption = (label: string): void => {
    if (!question.multiSelect) setOtherPicked((current) => ({ ...current, [question.question]: false }))
    setSelected((current) => {
      const currentPicks = current[question.question] ?? []
      if (question.multiSelect) {
        const next = currentPicks.includes(label)
          ? currentPicks.filter((value) => value !== label)
          : [...currentPicks, label]
        return { ...current, [question.question]: next }
      }
      return { ...current, [question.question]: currentPicks.includes(label) ? [] : [label] }
    })
  }

  // The arrows step through the options, from the row with the keyboard or else
  // the one picked, and the keyboard goes with them, so that Enter then acts on
  // the row that shows. In a choose-one question each step is the pick; where
  // several may be picked it only moves, and Space or Enter picks.
  const step = (delta: -1 | 1): void => {
    const rows = optionRows()
    const labels = question.options.map((option) => option.label)
    const count = question.multiSelect ? rows.length : labels.length
    if (count === 0) return
    const focused = rows.indexOf(document.activeElement as HTMLElement)
    const from = focused >= 0 ? focused : picks[0] ? labels.indexOf(picks[0]) : -1
    const to = delta > 0 ? (from + 1 < count ? from + 1 : 0) : from > 0 ? from - 1 : count - 1
    rows[to]?.focus()
    if (question.multiSelect) return
    setOtherPicked((current) => ({ ...current, [question.question]: false }))
    setSelected((current) => ({ ...current, [question.question]: [labels[to]] }))
  }

  const advance = (): void => {
    if (!currentAnswered || busy) return
    if (!isLast) {
      setStepIndex((index) => index + 1)
      return
    }
    const answers: Record<string, string> = {}
    for (const target of questions) answers[target.question] = answerFor(target)
    answer(true, answers)
  }

  // Enter picks the row that it is pressed on, as a click does; on a row that is
  // already picked it goes on, rather than taking the pick back.
  const onRowEnter = (picked: boolean, goOn: () => void) => (event: React.KeyboardEvent) => {
    if (!picked || event.key !== 'Enter' || event.repeat || isImeKey(event)) return
    event.preventDefault()
    goOn()
  }

  // The digits pick the options, and the one after them "Something else". The
  // keyboard goes to the row, so that Enter does not act on the one it left.
  const rowKeys = [
    ...question.options.map((option, index) => () => {
      optionRows()[index]?.focus()
      toggleOption(option.label)
    }),
    ...(offersOther ? [toggleOther] : []),
  ].slice(0, 9)
  const next = () => step(1)
  const previous = () => step(-1)
  const handleKeyDown = cardKeys(busy, advance, () => answer(false), {
    ...Object.fromEntries(rowKeys.map((pick, index) => [`${index + 1}`, pick])),
    ArrowDown: next,
    ArrowRight: next,
    ArrowUp: previous,
    ArrowLeft: previous,
  })

  const eyebrow = copy.panels.agentChat.pendingDock.questionOf(question.header, stepIndex + 1, questions.length)
  return (
    <DockShell
      tone="warn"
      eyebrow={eyebrow}
      containerRef={containerRef}
      onKeyDown={handleKeyDown}
      ariaLabel={copy.panels.agentChat.pendingDock.questionFromTheAgent}
      fullHeight={inTranscript}
      actions={
        <>
          <GhostButton onClick={() => answer(false)} disabled={busy}>
            {copy.panels.agentChat.pendingDock.dismiss}
          </GhostButton>
          <PrimaryButton size="sm" onClick={advance} disabled={busy || !currentAnswered}>
            {isLast ? copy.panels.agentChat.pendingDock.answer : copy.panels.agentChat.pendingDock.next}
          </PrimaryButton>
        </>
      }
    >
      <ArrivalAnnouncement text={announcement} />
      <div className="px-3 pt-1.5 font-medium text-[color:var(--text-strong)]">
        <ConversationMarkdown size="compact" text={question.question} />
      </div>
      <div
        ref={optionsRef}
        role={question.multiSelect ? 'group' : 'radiogroup'}
        aria-label={question.header ?? plainInlineText(question.question)}
        className="flex flex-col px-2 pt-1"
      >
        {question.options.map((option) => {
          const checked = picks.includes(option.label)
          const parsed = parseOptionLabel(option.label)
          return (
            // `role="checkbox"` is not one of the value-row roles, and inside a
            // `group` a multi-select answer is a `menuitemcheckbox`; the single
            // answer stays a `radio` in its radiogroup. Both take `aria-checked`,
            // which is what the primitive emits for either.
            <MenuOption
              key={option.label}
              role={question.multiSelect ? 'menuitemcheckbox' : 'radio'}
              stacked
              selected={checked}
              ownMark
              disabled={busy}
              onClick={() => toggleOption(option.label)}
              onKeyDown={onRowEnter(checked, advance)}
              // The marker says what kind of answer this is — a radio for one, a
              // box for several — not which digit picks it. The digits still
              // work; a numbered square on every row was a key hint by another
              // name, and the only square corner on a card of rounded ones.
              icon={
                <span className="mt-0.5 flex shrink-0">
                  {question.multiSelect ? <CheckboxBox checked={checked} /> : <RadioMark checked={checked} />}
                </span>
              }
            >
              <span className="block text-body font-semibold leading-5 text-[color:var(--text-strong)]">
                <InlineMarkdown text={parsed.text} />
                {parsed.recommended ? (
                  <span className="ml-2 text-micro font-medium tracking-normal text-[color:var(--text-muted)]">
                    {copy.panels.agentChat.pendingDock.recommended}
                  </span>
                ) : null}
              </span>
              {option.description ? (
                <span className="block text-meta leading-[1.45] text-[color:var(--text-muted)]">
                  <InlineMarkdown text={option.description} />
                </span>
              ) : null}
            </MenuOption>
          )
        })}
        {offersOther ? (
          <MenuOption
            role={question.multiSelect ? 'menuitemcheckbox' : 'radio'}
            stacked
            selected={otherOpen}
            ownMark
            disabled={busy}
            onClick={toggleOther}
            onKeyDown={onRowEnter(otherOpen, () =>
              otherText[question.question]?.trim() ? advance() : otherInputRef.current?.focus(),
            )}
            icon={
              <span className="mt-0.5 flex shrink-0">
                {question.multiSelect ? <CheckboxBox checked={otherOpen} /> : <RadioMark checked={otherOpen} />}
              </span>
            }
          >
            <span className="block text-body font-semibold leading-5 text-[color:var(--text-strong)]">
              {copy.panels.agentChat.pendingDock.somethingElse}
            </span>
            <span className="block text-meta leading-[1.45] text-[color:var(--text-muted)]">
              {copy.panels.agentChat.pendingDock.typeYourOwnAnswer}
            </span>
          </MenuOption>
        ) : null}
      </div>
      {otherOpen ? (
        <div className="px-5 pb-1 pt-1.5">
          <Input
            ref={otherInputRef}
            variant="quiet"
            size="content"
            value={otherText[question.question] ?? ''}
            onChange={(event) => setOtherText((current) => ({ ...current, [question.question]: event.target.value }))}
            onKeyDown={(event) => {
              // The card's container hotkeys (digits pick options, arrows move)
              // must not fire while typing a free-text answer.
              event.stopPropagation()
              cardKeys(busy, advance, () => answer(false))(event)
            }}
            placeholder={copy.panels.agentChat.pendingDock.yourAnswer}
            disabled={busy}
            aria-label={copy.panels.agentChat.pendingDock.otherAnswerFor(plainInlineText(question.question))}
          />
        </div>
      ) : null}
    </DockShell>
  )
}
