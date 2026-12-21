import React from 'react'

import {
  AttachGlyph,
  CardButton,
  ConversationGlyph,
  MENU_DIVIDER_CLASS,
  MenuItem,
  PluginsGlyph,
  TerminalAgentGlyph,
} from '../../ui'
import { TerminalPromptGlyph } from '../../ui/CodeBlockGlyphs'
import type { AgentComposerSelection } from './useAgentComposer'
import { ScheduleMenuRow, type ScheduleMenuModel } from './schedule/ScheduleMenu'
import { copy } from '../../../../../shared/copy'

// What the New chat composer's "+" opens (owner ruling 2026-10-04): how the
// launch starts, then what it starts with. It replaces the ⋯ menu that chose
// the kind of launch and the Chat | Scheduled agent switch above the box, so
// everything a launch rarely changes is in one place and the row under the
// prompt is a picture of this launch — each choice that is not the default
// rises next to the "+" as a tag.
//
// Every row is a feature the panel already had: "Start as" is the launch kind,
// Attach files the image attachment the box takes by paste and drop, Skills,
// plugins & MCPs the picker that was a chip on the row, and Schedule slides to
// its page of times — in New chat the launch starts later through the Scheduled
// agents module, in an open chat the message is sent later as a scheduled
// message. A row whose feature is not there is not drawn.

export type StartAs = AgentComposerSelection['kind']

const START_AS: ReadonlyArray<{ kind: StartAs; label: string; glyph: (className: string) => React.ReactNode }> = [
  {
    kind: 'conversation',
    label: copy.workspace.agentComposer.composerOptionsMenu.conversation,
    glyph: (className) => <ConversationGlyph className={className} />,
  },
  {
    kind: 'general',
    label: copy.workspace.agentComposer.composerOptionsMenu.terminalAgent,
    glyph: (className) => <TerminalAgentGlyph className={className} />,
  },
  {
    kind: 'terminal',
    label: copy.workspace.agentComposer.composerOptionsMenu.terminal,
    glyph: (className) => <TerminalPromptGlyph className={className} />,
  },
]

/** What a "Start as" choice is called, for the tag it raises beside the "+". */
export function startAsLabel(kind: StartAs): string {
  return START_AS.find((entry) => entry.kind === kind)!.label
}

/** A "Start as" choice's glyph, for the tag it raises beside the "+". */
export function StartAsGlyph({ kind, className }: { kind: StartAs; className?: string }): React.JSX.Element {
  return <>{START_AS.find((entry) => entry.kind === kind)!.glyph(className ?? 'icon-xs')}</>
}

export type ComposerOptionsProps = {
  startAs: StartAs
  /** The kinds this launch may start as; one that is not offered is not drawn. */
  offered: ReadonlySet<StartAs>
  onStartAs: (kind: StartAs) => void
  /** Attach files; absent where the launch takes none. */
  onAttach?: () => void
  /** Open the skills, plugins and MCP picker; absent where the launch reads none. */
  onSkills?: () => void
  /** How many skills and MCP servers are picked, said on the row. */
  skillsCount: number
  /**
   * The schedule row, which slides to the Schedule page (`schedule/ScheduleMenu`);
   * absent where scheduling is not offered.
   */
  schedule?: ScheduleMenuModel
  /**
   * Ask the open chat a side question that stays out of its agent's conversation; absent where it
   * answers none. `shortcut` is the chord that does the same, said on the row.
   */
  sideQuestion?: { onAsk: () => void; shortcut?: string | null }
  /** The Knowledge base row, which slides to its own pages; absent where there is no project to keep one for. */
  knowledge?: React.ReactNode
  /** New chat's Container row, which slides to where the chat runs; absent everywhere else. */
  container?: React.ReactNode
  /** New chat's Layout row, which slides to the layout templates; absent where the chat's layout is not offered. */
  layoutTemplate?: React.ReactNode
  /**
   * The open chat's own group, "This chat" (compact, hand off, fork, rewind,
   * all actions), after a divider at the foot; absent in New chat, which has
   * no chat yet to act on.
   */
  thisChat?: React.ReactNode
  close: () => void
}

/**
 * The menu's rows: the first page of the host's sliding menu. The host's
 * Popover is the surface (role="menu") and carries the list class.
 */
export function ComposerOptions({
  startAs,
  offered,
  onStartAs,
  onAttach,
  onSkills,
  skillsCount,
  schedule,
  sideQuestion,
  knowledge,
  container,
  layoutTemplate,
  thisChat,
  close,
}: ComposerOptionsProps): React.JSX.Element {
  const plainShell = startAs === 'terminal'
  const choices = START_AS.filter((entry) => offered.has(entry.kind))
  return (
    // The arrow keys rove every row and tile of this page: the sliding menu
    // that hosts it answers them, for the page in view only. Tab leaves.
    <>
      {choices.length > 1 ? (
        // The tiles say what a chat starts as; a heading over them adds nothing.
        <div role="group" aria-label={copy.workspace.agentComposer.composerOptionsMenu.startAs}>
          <div className="grid grid-cols-3 gap-0.5 px-1 pb-0.5 pt-1">
            {choices.map((entry) => {
              const checked = entry.kind === startAs
              return (
                <CardButton
                  key={entry.kind}
                  role="menuitemradio"
                  aria-checked={checked}
                  aria-pressed={undefined}
                  selected={checked}
                  data-menu-item="true"
                  data-start-as={entry.kind}
                  tabIndex={-1}
                  onClick={() => {
                    onStartAs(entry.kind)
                    close()
                  }}
                  className={`h-14 items-center justify-center gap-1.5 text-meta font-medium ${
                    checked ? '' : 'text-[color:var(--text-muted)] hover:text-[color:var(--text-strong)]'
                  }`}
                >
                  {entry.glyph('icon-md')}
                  <span>{entry.label}</span>
                </CardButton>
              )
            })}
          </div>
          <div className={MENU_DIVIDER_CLASS} role="separator" />
        </div>
      ) : null}
      {onAttach ? (
        <MenuItem
          icon={<AttachGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />}
          disabled={plainShell}
          onClick={() => {
            close()
            onAttach()
          }}
        >
          {copy.workspace.agentComposer.composerOptionsMenu.attachFiles}
        </MenuItem>
      ) : null}
      {knowledge ?? null}
      {container ?? null}
      {layoutTemplate ?? null}
      {onSkills ? (
        <MenuItem
          icon={<PluginsGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />}
          disabled={plainShell}
          hint={skillsCount > 0 ? String(skillsCount) : undefined}
          onClick={() => {
            close()
            onSkills()
          }}
        >
          {copy.workspace.agentComposer.composerOptionsMenu.skillsPluginsMCPs}
        </MenuItem>
      ) : null}
      {sideQuestion ? (
        <MenuItem
          icon={<ConversationGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />}
          shortcut={sideQuestion.shortcut ?? undefined}
          data-composer-side-question="true"
          onClick={() => {
            // The menu hands focus back to the "+" as it closes; the drawer
            // takes it from there once it opens.
            close()
            sideQuestion.onAsk()
          }}
        >
          {copy.workspace.agentComposer.composerOptionsMenu.sideQuestion}
        </MenuItem>
      ) : null}
      {schedule ? (
        <>
          <div className={MENU_DIVIDER_CLASS} role="separator" />
          <ScheduleMenuRow model={schedule} />
        </>
      ) : null}
      {thisChat ? (
        <>
          <div className={MENU_DIVIDER_CLASS} role="separator" />
          {thisChat}
        </>
      ) : null}
      {plainShell ? (
        <p className="px-2.5 pb-1.5 pt-1 text-micro text-[color:var(--text-muted)]">
          {copy.workspace.agentComposer.composerOptionsMenu.aPlainShellTakesNo}
        </p>
      ) : null}
    </>
  )
}
