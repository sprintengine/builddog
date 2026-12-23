import { createContext, useContext, type ReactNode } from 'react'

import type { ResidentLook } from '../../../../../packages/studio-protocol/src/public'

/**
 * What an agent's page tells the ordinary chat view about the chat that it
 * shows there: draw it as bubbles, with this face at its foot, and this under
 * the last message. `face` is null for Dog, who has his own.
 */
export type ResidentChat = { face: { name: string; look: ResidentLook } | null; foot: ReactNode }

export const ResidentChatContext = createContext<ResidentChat | null>(null)

/** The agent whose page this chat is on, or null for a chat anywhere else. */
export function useResidentChat(): ResidentChat | null {
  return useContext(ResidentChatContext)
}
