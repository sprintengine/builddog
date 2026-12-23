import React, { useEffect, useRef, useState } from 'react'

import type { ConversationTransfer } from '../../../../../../packages/conversation-protocol/src/events'
import type { ChatTransferProgress } from '../../../../../../packages/client-runtime/src/public'
import { copy } from '../../../../../shared/copy'
import { OutlineButton } from '../../ui'
import {
  chatTransferKey,
  keepTransferredChat,
  noteChatInFront,
  openTransferredChat,
  resumeTransfer,
  routeOfEnvironment,
  transferMachineName,
  useChatTransferStore,
  type TransferChat,
} from '../../workspace/otherMachines/chatTransfers'

// What stands in the composer's place while a chat goes to another machine and
// once it is there: how far the move is, or where the chat continues. A chat
// goes on in one place, so there is no box to write in here.

const words = copy.panels.agentChat.chatTransfer

function progressWords(machine: string, progress: ChatTransferProgress): string {
  switch (progress.stage) {
    case 'waiting':
      return words.waiting(machine, progress.message)
    case 'packing':
      return words.packing(machine)
    case 'sending':
      return words.sending(machine, Math.floor((progress.sent / Math.max(1, progress.total)) * 100))
    case 'arriving':
      return words.arriving(machine)
  }
}

/** Whether a move of this chat is carried by this window now. */
export function useChatTransferRunning(chat: Pick<TransferChat, 'route' | 'workspaceId'>, front: boolean): boolean {
  const key = chatTransferKey(chat)
  const frontNow = useRef(front)
  frontNow.current = front
  useEffect(() => noteChatInFront(key, () => frontNow.current), [key])
  return useChatTransferStore((state) => state.running[key] !== undefined)
}

export function ChatTransferBar({
  chat,
  title,
  transfer,
}: {
  chat: TransferChat
  title: string
  transfer: ConversationTransfer | null
}): React.JSX.Element | null {
  const running = useChatTransferStore((state) => state.running[chatTransferKey(chat)])
  const [keeping, setKeeping] = useState(false)
  if (!running && !transfer) return null
  const moved = !running && transfer?.state === 'moved' ? transfer.to : null
  const there = moved?.workspaceId
  const machine = running?.machine ?? transferMachineName(transfer!.to)
  return (
    <div
      data-chat-transfer=""
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-lg)] border border-dashed border-[color:var(--border-default)] bg-[color:var(--bg-surface)] px-5 py-3"
    >
      <p role="status" className="min-w-0 flex-1 basis-60 text-meta text-[color:var(--text-muted)]">
        {running
          ? progressWords(machine, running.progress)
          : moved
            ? words.continuesOn(machine)
            : words.cutShort(machine)}
      </p>
      {running ? (
        // Past this point the other machine is making the chat, and it is too late to call it off.
        running.progress.stage === 'arriving' ? null : (
          <OutlineButton size="xs" onClick={running.cancel}>
            {words.cancel}
          </OutlineButton>
        )
      ) : moved ? (
        there && routeOfEnvironment(moved.environmentId) ? (
          <OutlineButton
            size="xs"
            onClick={() => openTransferredChat({ environmentId: moved.environmentId, workspaceId: there })}
          >
            {words.open}
          </OutlineButton>
        ) : null
      ) : (
        <>
          <OutlineButton
            size="xs"
            disabled={keeping}
            onClick={() => {
              setKeeping(true)
              void keepTransferredChat(chat, title, transfer!).finally(() => setKeeping(false))
            }}
          >
            {words.keepItHere}
          </OutlineButton>
          <OutlineButton size="xs" disabled={keeping} onClick={() => resumeTransfer(chat, title, transfer!)}>
            {words.tryAgain}
          </OutlineButton>
        </>
      )}
    </div>
  )
}
