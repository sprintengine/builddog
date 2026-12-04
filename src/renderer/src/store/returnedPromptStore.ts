import { create } from 'zustand'
import { persist } from 'zustand/middleware'

// First messages that never reached their agent CLI, kept in the chat they
// were written for (utils/undeliveredPrompt.ts). The bell used to be the only
// place this text survived; with the bell gone, the chat shows it with Copy
// until the person dismisses it. Settings ▸ Log keeps a row for the failure as
// well, so a message whose chat is gone is still there to copy.
//
// Persisted, because a message the CLI never read is often the only copy of
// what the person wrote, and a reload must not lose it. It lives in this
// window's storage only, never in a log file.

const RETURNED_PROMPT_STORAGE_KEY = 'sprintengine-returned-prompts'
// A cap, so a CLI that fails at every start cannot grow the list for ever. The
// oldest go first; each one is also on its log row.
const MAX_RETURNED_PROMPTS = 50

export type ReturnedPrompt = {
  /** The log entry's id, so the two can be told to be the same message. */
  id: string
  workspaceId: string
  agentId: string
  /** "Iris did not get your first message". */
  title: string
  /** Why nothing was typed, in one sentence. */
  reason: string
  /** The message exactly as written. */
  text: string
  /** ISO time it was handed back. */
  at: string
}

type ReturnedPromptState = {
  prompts: ReturnedPrompt[]
  add: (prompt: ReturnedPrompt) => void
  dismiss: (id: string) => void
}

export function isReturnedPrompt(value: unknown): value is ReturnedPrompt {
  if (!value || typeof value !== 'object') return false
  const prompt = value as Record<string, unknown>
  return (
    typeof prompt.id === 'string' &&
    typeof prompt.workspaceId === 'string' &&
    typeof prompt.agentId === 'string' &&
    typeof prompt.title === 'string' &&
    typeof prompt.reason === 'string' &&
    typeof prompt.text === 'string' &&
    typeof prompt.at === 'string'
  )
}

export const useReturnedPromptStore = create<ReturnedPromptState>()(
  persist(
    (set) => ({
      prompts: [],
      add: (prompt) =>
        set((state) => {
          if (state.prompts.some((held) => held.id === prompt.id)) return state
          const prompts = [...state.prompts, prompt]
          return { prompts: prompts.slice(Math.max(0, prompts.length - MAX_RETURNED_PROMPTS)) }
        }),
      dismiss: (id) => set((state) => ({ prompts: state.prompts.filter((prompt) => prompt.id !== id) })),
    }),
    {
      name: RETURNED_PROMPT_STORAGE_KEY,
      version: 1,
      partialize: (state) => ({ prompts: state.prompts }),
      merge: (persisted, current) => {
        const stored = (persisted as { prompts?: unknown } | null)?.prompts
        return { ...current, prompts: Array.isArray(stored) ? stored.filter(isReturnedPrompt) : current.prompts }
      },
    },
  ),
)

/** The messages handed back to one agent of one chat, oldest first. */
export function returnedPromptsFor(
  prompts: readonly ReturnedPrompt[],
  workspaceId: string,
  agentId: string,
): ReturnedPrompt[] {
  return prompts.filter((prompt) => prompt.workspaceId === workspaceId && prompt.agentId === agentId)
}

// The first window to hear of an undelivered message takes it from the server,
// but its chat may be open in another window. Every window reads the list
// again when another one writes it, so the chat shows it wherever it is.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key !== RETURNED_PROMPT_STORAGE_KEY) return
    void useReturnedPromptStore.persist.rehydrate()
  })
}
