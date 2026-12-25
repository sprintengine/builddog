import { ipc } from '../ipc-router'
import {
  EDITOR_REVEAL_ACK_CHANNEL,
  EDITOR_REVEAL_CLAIM_CHANNEL,
  EDITOR_REVEAL_LIST_PENDING_CHANNEL,
  EDITOR_REVEAL_PENDING_CHANNEL,
  EDITOR_REVEAL_REQUEST_CHANNEL,
  EDITOR_STATE_QUERY_CHANNEL,
  EDITOR_STATE_REPLY_CHANNEL,
} from '../../shared/editor-reveal'
import type { ElectronApi } from '../../shared/electron-api'
import { subscribe } from './subscribe'

// The editor reveal's window half (src/main/editor-reveal): requests in,
// answers out. Every answer is attributed by main to the window that sent it.
export const editorRevealApi = {
  onEditorRevealRequest: (cb) => subscribe(EDITOR_REVEAL_REQUEST_CHANNEL, cb),
  ackEditorReveal: (ack) => ipc.send(EDITOR_REVEAL_ACK_CHANNEL, ack),
  onEditorRevealPending: (cb) => subscribe(EDITOR_REVEAL_PENDING_CHANNEL, cb),
  editorRevealClaim: (workspaceId) => ipc.invoke(EDITOR_REVEAL_CLAIM_CHANNEL, workspaceId),
  editorRevealListPending: () => ipc.invoke(EDITOR_REVEAL_LIST_PENDING_CHANNEL),
  onEditorStateQuery: (cb) => subscribe(EDITOR_STATE_QUERY_CHANNEL, cb),
  replyEditorState: (reply) => ipc.send(EDITOR_STATE_REPLY_CHANNEL, reply),
} satisfies Partial<ElectronApi>
