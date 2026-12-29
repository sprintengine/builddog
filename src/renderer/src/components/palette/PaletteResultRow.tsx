import React, { memo, type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import type { BranchPullRequest } from '../../../../shared/git/pull-request'
import {
  AgentsSettingsIcon,
  ChatGlyph,
  ExtensionsGlyph,
  GeneralSettingsIcon,
  NewChatIcon,
  RemoteMachineGlyph,
  ScheduleGlyph,
  UsageGlyph,
  WorkspaceTypeIcon,
} from '../AppIcons'
import CliIcon from '../CliIcon'
import { SearchGlyph } from '../ui/CommonGlyphs'
import { ComposerPlusGlyph, WorktreeGlyph } from '../ui/ComposerGlyphs'
import { OpenInEditorGlyph, SideBySideGlyph } from '../ui/GitActionGlyphs'
import { FilesGlyph, GitGlyph } from '../workspace/pane/paneKinds'
import { ProjectTile } from '../projects/ProjectTile'
import { ExtensionIcon } from '../ui/ExtensionIcon'
import { FileTypeGlyph, FolderGlyph } from '../ui/FileTypeGlyph'
import { KbdChord } from '../ui/KbdChord'
import { SkillMark } from '../ui/SkillMark'
import { TruncatedText } from '../ui/TruncatedText'
import { chatMatchReason, chatPullRequestShown, type EnvironmentChatFacts } from './chatSearchTerms'
import { ConversationResultRow } from './ConversationResultRow'
import { shapeSnippet, snippetSpeaker } from '../../../../shared/conversation-snippet'
import { PALETTE_ROW_ICON_SIZE } from './extensionsProvider'
import type { PaletteCommand, PaletteRowMark } from './paletteProvider'

const words = copy.palette.conversationResultRow

// The palette's rows. Each is memoised, because the palette holds the highlight
// and so renders on every arrow key and every row the pointer crosses, with
// hundreds of rows under a short query: a move draws the row left and the row
// reached, and no other. That holds only while every prop keeps its identity
// between moves, so a row is handed the command itself and one callback for the
// whole list, never a closure of its own.

type PaletteOptionProps = {
  command: PaletteCommand
  selected: boolean
  /** Put on the highlighted row alone, which the palette scrolls into view. */
  selectedRef: React.Ref<HTMLDivElement>
  /** The pointer moved over this row. The same function on every render. */
  onHighlight: (commandId: string) => void
}

function PaletteOption({
  command,
  selected,
  selectedRef,
  onHighlight,
  className,
  children,
}: PaletteOptionProps & { className: string; children: React.ReactNode }): JSX.Element {
  return (
    <div
      ref={selected ? selectedRef : undefined}
      id={`palette-option-${command.id}`}
      role="option"
      aria-selected={selected}
      onClick={command.run}
      onMouseMove={() => {
        if (!selected) onHighlight(command.id)
      }}
      // The row's ink is the sidebar's: `text.default` at rest, `text.strong`
      // under the cursor. It shipped at `text.muted`, which put the one thing a
      // person came to read a step below its own heading.
      className={`flex cursor-pointer items-center transition-colors ${className} ${
        selected
          ? 'bg-[color:var(--bg-selected)] text-[color:var(--text-strong)]'
          : 'text-[color:var(--text-default)] hover:bg-[color:var(--bg-hover)] hover:text-[color:var(--text-strong)]'
      }`}
    >
      {children}
    </div>
  )
}

/** The folder a workspace-relative path sits in; empty at the root. */
function parentDirectory(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return slash === -1 ? '' : path.slice(0, slash)
}

/**
 * A text hit sits under its file, the way a search tool lists them: one heading
 * per file — its kind glyph, its name, its folder, how many lines matched —
 * then the lines, each with its number in the gutter. The heading is not an
 * option: Enter acts on a line, never a file.
 */
export const PaletteFileHeading = memo(function PaletteFileHeading({
  file,
  path,
  hits,
}: {
  file: string
  path: string
  hits: number
}): JSX.Element {
  return (
    <div
      role="presentation"
      className="flex items-center gap-2 px-4 pb-1 pt-2 text-meta text-[color:var(--text-default)]"
    >
      <FileTypeGlyph name={file} tone="kind" className="icon-sm shrink-0" />
      <span className="shrink-0 font-medium">{file}</span>
      <TruncatedText as="span" text={parentDirectory(path)} className="min-w-0 text-[color:var(--text-subtle)]" />
      <span className="ml-auto shrink-0 tabular-nums text-micro text-[color:var(--text-muted)]">{hits}</span>
    </div>
  )
})

/** One matching line of a file, under its `PaletteFileHeading`. */
export const PaletteTextRow = memo(function PaletteTextRow(props: PaletteOptionProps): JSX.Element {
  const { command } = props
  return (
    <PaletteOption {...props} className="gap-3 py-1 pl-4 pr-4 font-mono text-meta">
      <span className="w-10 shrink-0 text-right tabular-nums text-[color:var(--text-disabled)]">{command.line}</span>
      <TruncatedText as="span" text={command.label} className="min-w-0 flex-1" />
    </PaletteOption>
  )
})

/** The agent a chat's mark shows: its CLI, or that it is a chat whose CLI is not known. */
type ChatMarkProps = { agentCli: string | null; agentChat: boolean }

function PaletteMark({
  mark,
  agentCli,
  agentChat,
}: { mark: PaletteRowMark } & Partial<ChatMarkProps>): JSX.Element | null {
  switch (mark.kind) {
    case 'new-chat':
      return <NewChatIcon className="icon-sm shrink-0" />
    case 'go-to-file':
      return <FileTypeGlyph kind="generic" className="icon-sm shrink-0" />
    case 'search':
      return <SearchGlyph className="icon-sm shrink-0" />
    case 'settings':
      return <GeneralSettingsIcon className="icon-sm shrink-0" />
    case 'remote':
      return <RemoteMachineGlyph className="icon-sm shrink-0" />
    case 'files':
      return <FilesGlyph className="icon-sm shrink-0" />
    case 'editor':
      return <OpenInEditorGlyph className="icon-sm shrink-0" />
    case 'git':
      return <GitGlyph className="icon-sm shrink-0" />
    case 'worktree':
      return <WorktreeGlyph className="icon-sm shrink-0" />
    case 'agents':
      return <AgentsSettingsIcon className="icon-sm shrink-0" />
    case 'folder':
      return <FolderGlyph className="icon-sm shrink-0" />
    case 'usage':
      return <UsageGlyph className="icon-sm shrink-0" />
    case 'schedule':
      return <ScheduleGlyph className="icon-sm shrink-0" />
    case 'layout':
      return <SideBySideGlyph className="icon-sm shrink-0" />
    case 'chat-command':
      return <ChatGlyph className="icon-sm shrink-0" />
    case 'extension':
      return <ExtensionsGlyph className="icon-sm shrink-0" />
    case 'project':
      return <ProjectTile glyph={mark.glyph} hue={mark.hue} size={PALETTE_ROW_ICON_SIZE} />
    case 'new-project':
      return <ComposerPlusGlyph className="icon-sm shrink-0" />
    case 'chat':
      if (mark.project) return <ProjectTile {...mark.project} size={PALETTE_ROW_ICON_SIZE} />
      return (
        // The sidebar's provider chip, so a chat is recognised here by the
        // same mark it wears there.
        <span
          aria-hidden="true"
          className="flex size-icon-sm shrink-0 items-center justify-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)]"
        >
          {agentCli ? (
            <CliIcon cli={agentCli} className="icon-xs" />
          ) : agentChat ? (
            <ChatGlyph className="icon-xs text-[color:var(--text-muted)]" />
          ) : (
            <WorkspaceTypeIcon mode={mark.mode} className="icon-xs text-[color:var(--text-muted)]" />
          )}
        </span>
      )
  }
}

/**
 * A chat, drawn the way the sidebar draws it — title, project, pull request,
 * and the line that says why it matched — rather than as a launcher row with
 * its path under it.
 */
export const PaletteChatRow = memo(function PaletteChatRow({
  query,
  facts,
  pullRequests,
  marked,
  agentCli,
  agentChat,
  machine,
  activity,
  failed,
  age,
  ...option
}: PaletteOptionProps &
  ChatMarkProps & {
    /** What is in the field, trimmed. */
    query: string
    facts: EnvironmentChatFacts | null
    pullRequests: readonly BranchPullRequest[]
    /** The leading mark, wanted only where chats share the list with files, skills and actions. */
    marked: boolean
    /** The other machine the chat runs on; null for this computer's. */
    machine: string | null
    activity: 'working' | 'needs-input' | 'idle'
    failed: boolean
    /** Said short, and as text, so the row draws again only when what it says changes. */
    age: string
  }): JSX.Element {
  const { command } = option
  // The pull request the query names when it names one, so a search for
  // `#482` shows which chat holds it; otherwise the one the sidebar shows.
  const pullRequest = chatPullRequestShown(pullRequests, query)
  const said = command.conversationMatch
  const shaped = said ? shapeSnippet(said.snippet, query) : null
  const reason =
    !shaped && facts
      ? chatMatchReason(
          { name: command.label, folderPath: facts.folderPath, pullRequests, branch: facts.branch },
          query,
        )
      : null
  return (
    <PaletteOption {...option} className="gap-2.5 px-4 py-2">
      <ConversationResultRow
        title={command.label}
        query={query}
        project={facts?.project ?? null}
        pullRequest={pullRequest ? { number: pullRequest.number, state: pullRequest.state } : null}
        line={
          shaped && said
            ? { speaker: snippetSpeaker(said.from), text: shaped, more: said.count - 1 }
            : reason
              ? { text: reason.text }
              : null
        }
        machine={machine}
        state={
          activity === 'needs-input'
            ? { words: words.needsYou, tone: 'warn' }
            : activity === 'working'
              ? { words: words.working, tone: 'quiet' }
              : failed
                ? { words: words.failed, tone: 'error' }
                : null
        }
        age={age}
        mark={
          marked && command.mark ? <PaletteMark mark={command.mark} agentCli={agentCli} agentChat={agentChat} /> : null
        }
      />
    </PaletteOption>
  )
})

/** Every other result: an action, a file, a skill, a plugin or a source. */
export const PaletteResultRow = memo(function PaletteResultRow(props: PaletteOptionProps): JSX.Element {
  const { command } = props
  return (
    <PaletteOption {...props} className="gap-2.5 px-4 py-2">
      {/* The row's mark. A file wears the kind glyph the File Explorer draws for
          the same name, in its kind's hue — the tile is how a list of forty
          hits is scanned before it is read. A skill or plugin wears its own
          artwork, down the same ladder the Extensions door draws (glyph → logo
          → the publishing account's avatar → monogram), so a row reads the same
          in both places. A row with no mark keeps the mark's place, so that
          every label starts on one edge. */}
      {command.file ? (
        <FileTypeGlyph name={command.file} tone="kind" className="icon-sm shrink-0" />
      ) : command.mark ? (
        <PaletteMark mark={command.mark} />
      ) : command.icon?.skill ? (
        <SkillMark name={command.label} size={PALETTE_ROW_ICON_SIZE} logo={command.icon} />
      ) : command.icon ? (
        <ExtensionIcon name={command.label} size={PALETTE_ROW_ICON_SIZE} {...command.icon} />
      ) : (
        <span aria-hidden="true" className="icon-sm shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-2">
          {/* A content hit's label is a line of source, not a title: it reads in
              mono at body size, with the file:line beneath it as the locator. */}
          <TruncatedText
            as="div"
            text={command.label}
            className={`min-w-0 ${command.group === 'content' ? 'font-mono text-meta' : 'text-heading'}`}
          />
          {/* Where it came from, or that you already have it — the one fact a
              cross-source list cannot leave out, because the same skill name
              appears in several marketplaces. */}
          {command.badge ? (
            <span className="shrink-0 rounded-[var(--radius-xs)] bg-[color:var(--bg-surface-raised)] px-1.5 py-0.5 text-micro text-[color:var(--text-subtle)]">
              {command.badge}
            </span>
          ) : null}
        </div>
        {command.description && (
          <TruncatedText
            as="div"
            text={command.description}
            className={`mt-0.5 text-micro text-[color:var(--text-disabled)] ${command.group === 'content' ? 'font-mono' : ''}`}
          />
        )}
      </div>
      {command.shortcut && (
        // The chord arrives already rendered for this platform ("⌘K"), so it is
        // one capsule, not a parse.
        <KbdChord keys={[command.shortcut]} ariaLabel={command.shortcut} className="ml-3 shrink-0" />
      )}
    </PaletteOption>
  )
})
