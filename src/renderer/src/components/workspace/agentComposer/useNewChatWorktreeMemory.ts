import React from 'react'

import { newChatWorktreeFor } from '../../../../../shared/new-chat-memory'
import { workspaceProjectRootOf } from '../../../../../shared/worktree-paths'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { type EnvironmentTarget, WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { NEW_CHAT_MEMORY_UNSUPPORTED, readNewChatMemory, rememberNewChatWorktree } from '../../../studio/newChatMemory'
import { publishDiagnosticSync } from '../../../utils/diagnostics'
import { rememberWorktreeAnswer, savedWorktree } from './newChatMachineCache'

/** The machine a new chat will run on, and the project folder there. */
export type NewChatWorktreePlace = { target: EnvironmentTarget; folder: string }

export type NewChatWorktreeMemory = {
  /**
   * Where the project's New chat last left the Worktree switch: true for on,
   * false for "No worktree", null while another machine has not answered yet
   * and has never answered for the project before. A machine whose Studio
   * predates the memory answers on.
   */
  remembered: boolean | null
  /** Remember the switch's new position for the project, on the machine its chats run on. */
  remember: (on: boolean) => void
}

/** One place as a key: the machine's route and the folder. */
export function newChatWorktreePlaceKey(place: NewChatWorktreePlace | null): string | null {
  return place ? `${place.target.route}\n${place.folder}` : null
}

/**
 * What the New chat of the project at `place` remembers about its Worktree
 * switch (owner ruling 2026-12-03). The memory is kept in the launch settings
 * of the machine that runs the chats. For this window's own machine it is
 * read from the launch settings the window already holds, so the switch
 * opens in place without waiting. Another machine is asked over its Studio
 * (`newChatMemory.get`), and its last answer for the project is used until
 * it answers again. Every machine is written the same way
 * (`newChatMemory.set`), and this window's read model follows its own
 * machine's write through `launchSettings.changed`.
 */
export function useNewChatWorktreeMemory(place: NewChatWorktreePlace | null): NewChatWorktreeMemory {
  const route = place?.target.route ?? null
  const name = place?.target.name ?? ''
  const folder = place?.folder ?? null
  const placeKey = newChatWorktreePlaceKey(place)
  const here = route === WINDOW_STUDIO_ROUTE

  // The project is read as the server files it: by the workspace record for
  // the folder where there is one (a worktree's is its repository's), else
  // by the folder's own path.
  const rememberedHere = useWorkspaceStore((state) => {
    if (!here || folder === null) return null
    const record = state.workspaces.find((workspace) => workspace.folderPath === folder)
    const projectRoot = workspaceProjectRootOf(record ?? { folderPath: folder }) ?? folder
    return newChatWorktreeFor(state.appSettings.projectNewChatWorktree, projectRoot)
  })

  // Another machine's answer, held with the place it is about: an answer for a
  // place left behind is never read as this one's.
  const [answered, setAnswered] = React.useState<{ key: string; on: boolean } | null>(null)
  React.useEffect(() => {
    if (here || route === null || folder === null || placeKey === null) return
    let current = true
    void readNewChatMemory({ route, name }, folder).then((answer) => {
      if (!current) return
      if (answer.ok) rememberWorktreeAnswer(placeKey, answer.value.worktree)
      // A machine that cannot say (one that predates the memory, or one not
      // answering) opens the switch as it answered last time, else on, as
      // every new chat did before.
      setAnswered({ key: placeKey, on: answer.ok ? answer.value.worktree : (savedWorktree(placeKey) ?? true) })
    })
    return () => {
      current = false
    }
  }, [here, route, name, folder, placeKey])

  const remember = React.useCallback(
    (on: boolean) => {
      if (route === null || folder === null || placeKey === null) return
      if (!here) {
        setAnswered({ key: placeKey, on })
        rememberWorktreeAnswer(placeKey, on)
      }
      void rememberNewChatWorktree({ route, name }, folder, on).then((answer) => {
        // Not kept: this chat still starts as the switch says, and nothing the
        // person can do about it here would keep it. The log says why.
        if (answer.ok || answer.code === NEW_CHAT_MEMORY_UNSUPPORTED) return
        publishDiagnosticSync({
          level: 'info',
          source: 'workspace',
          title: 'newChatMemory.set',
          message: answer.message,
        })
      })
    },
    [here, route, name, folder, placeKey],
  )

  const remembered = here
    ? rememberedHere
    : answered && answered.key === placeKey
      ? answered.on
      : placeKey === null
        ? null
        : savedWorktree(placeKey)
  return React.useMemo(() => ({ remembered, remember }), [remembered, remember])
}
