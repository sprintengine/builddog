import React, { useEffect, useLayoutEffect, useRef } from 'react'

import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { normalizeAgentRuntime } from '../../../../store/slices/agentsSlice'
import { usePaneChat } from '../../../panels/agentChat/paneChat'
import { useCoveringSubagentViews, useSubagentBeside } from '../../../panels/agentChat/subagentViewStack'
import { useChatProject } from '../../../projects/projectsModel'
import { OVERLAY_SURFACE_CLASS } from '../../../ui/tokens'
import { copy } from '../../../../../../shared/copy'
import { CHAT_CARD_WIDTH, ChatPanel } from './ChatPanel'
import { placeChat, useChatCard } from './chatCardStore'

// A chat's tab, with the agent's card over its top right corner.
//
// The card never covers the chat's text. While it floats, the tab says how
// much room it takes (`--chat-card-room`), and the chat's column shifts left
// only as far as it has to (`--chat-card-reserve`, in assets/index.css). A
// chat where that would leave the text too narrow has no room for the card,
// and neither has one with no column to shift: a terminal, a workflow's
// board, which fills its tab, or a chat with a subagent open at its right.

/** The gap between the card and the chat's edge, and between the card and the text. */
const CARD_GAP = 12
/** The room beside the text that the card takes, its gaps with it. */
const CARD_ROOM = CHAT_CARD_WIDTH + 2 * CARD_GAP
/** The narrowest that the card may make the chat's text, and the column's own inset on its left. */
const MIN_TEXT_WIDTH = 480
const COLUMN_INSET = 16
/** What the turn marks at the chat's right edge need below the card before they are worth showing. */
const MIN_MARKS_HEIGHT = 240

/** Whether a chat this wide keeps a readable column of text beside the card. */
export function chatFitsCard(chatWidth: number): boolean {
  return chatWidth >= COLUMN_INSET + MIN_TEXT_WIDTH + CARD_ROOM
}

export function ChatCardHost({
  workspaceId,
  agentId,
  children,
}: {
  workspaceId: string
  agentId: string
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const cardRef = useRef<HTMLElement | null>(null)
  const agent = useWorkspaceStore((state) => state.workspaces.find((w) => w.id === workspaceId)?.agents[agentId])
  const chat = usePaneChat(workspaceId)
  const elsewhere = chat.environment !== null
  // An agent that no record here keeps is another machine's chat, as its pane reads it (AgentPanel).
  const conversation = agent ? normalizeAgentRuntime(agent).runtimeKind === 'conversation' : elsewhere
  const onBoard = useCoveringSubagentViews(workspaceId, agentId).at(-1)?.kind === 'workflow'
  // A subagent at the chat's right stands where the card would.
  const beside = useSubagentBeside(workspaceId, agentId)
  const hasColumn = conversation && !onBoard && !beside
  const card = useChatCard(workspaceId)
  const floats = card.agentId === agentId && card.fits && card.shown

  // A project's card is where its threads are, so a project's chat opens with
  // it. Once: from then on the card is as the person last left it.
  const isProject = useChatProject({ environment: chat.environment, chatId: chat.chatId }) !== null
  const cardFits = card.agentId === agentId && card.fits
  useLayoutEffect(() => {
    if (!isProject || !cardFits) return
    const state = useWorkspaceStore.getState()
    const view = chatViewOfWorkspace(state, workspaceId)
    if (view && !view.paneState) state.setPaneOpen(workspaceId, true)
  }, [isProject, cardFits, workspaceId])

  // Before the first paint, so a chat that opens with its card never shows its text shifting.
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return undefined
    const measure = () => {
      // A tab behind another has no size.
      const { width } = element.getBoundingClientRect()
      placeChat(workspaceId, agentId, width > 0 ? hasColumn && chatFitsCard(width) : null)
    }
    measure()
    if (typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [agentId, hasColumn, workspaceId])
  useEffect(() => () => placeChat(workspaceId, agentId, null), [agentId, workspaceId])

  // The turn marks down the chat's right edge start below the card.
  useLayoutEffect(() => {
    const element = ref.current
    const surface = cardRef.current
    if (!floats || !element || !surface || typeof ResizeObserver !== 'function') return undefined
    const measure = () => {
      const foot = surface.offsetTop + surface.offsetHeight
      element.style.setProperty('--chat-card-foot', `${foot}px`)
      element.toggleAttribute('data-chat-card-tall', element.clientHeight - foot < MIN_MARKS_HEIGHT)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(surface)
    return () => {
      observer.disconnect()
      element.style.removeProperty('--chat-card-foot')
      element.removeAttribute('data-chat-card-tall')
    }
  }, [floats])

  return (
    <div
      ref={ref}
      data-chat-card-host=""
      className="relative h-full w-full"
      style={
        floats
          ? ({ '--chat-card-room': `${CARD_ROOM}px`, '--chat-card-gap': `${CARD_GAP}px` } as React.CSSProperties)
          : undefined
      }
    >
      {children}
      {floats ? (
        <aside
          ref={cardRef}
          data-chat-card=""
          aria-label={copy.workspace.pane.panel.chatPanel.agentDetails}
          className={`chat-card absolute z-[var(--z-float)] flex flex-col overflow-hidden ${OVERLAY_SURFACE_CLASS}`}
        >
          <ChatPanel workspaceId={workspaceId} agentId={agentId} />
        </aside>
      ) : null}
    </div>
  )
}
