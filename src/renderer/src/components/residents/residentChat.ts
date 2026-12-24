import { createContext, useContext, type ReactNode } from 'react'

import type { ResidentLook } from '../../../../../packages/studio-protocol/src/public'

/**
 * What an agent's page tells the ordinary chat view about the chat that it
 * shows there: draw it as bubbles, with this face at its foot, and this under
 * the last message.
 */
export type ResidentChat = {
  face: { name: string; look: ResidentLook }
  foot: ReactNode
  /** Whether its desktop keeps the keys that it is given, so that none belongs in its container. */
  keepsKeys: boolean
}

export const ResidentChatContext = createContext<ResidentChat | null>(null)

/** The agent whose page this chat is on, or null for a chat anywhere else. */
export function useResidentChat(): ResidentChat | null {
  return useContext(ResidentChatContext)
}
