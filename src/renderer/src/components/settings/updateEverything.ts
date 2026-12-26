import { create } from 'zustand'

import { cliUpdateFailureSentence } from '../../../../shared/cli-update-failure'
import type { CliUpdateAllItem } from '../../../../shared/ipc/cli-update-all'
import type { ExecutionHostId } from '../../../../shared/execution-host'
import { copy } from '../../../../shared/copy'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { agentSettingsApi } from '../../studio/agentSettings'
import { plainError, type PlainError } from '../../utils/plainError'
import { cliRuntimeOnMachine } from '../workspace/newWorkspace/cliRuntimeOptions'

// "Update everything", held by the window. It runs for minutes, and the card
// that started it goes away with its page: kept in the card, coming back
// showed nothing running and a button that could start it all a second time.

type Run = {
  running: boolean
  /** Each update as it stands; null before the first run. */
  items: CliUpdateAllItem[] | null
  /** Why none of them could be started. */
  error: PlainError | null
}

export const useUpdateEverything = create<Run>()(() => ({ running: false, items: null, error: null }))

/** Main detected each CLI again as its update finished; these reads take the new versions up without probing. */
async function readVersionsAgain(): Promise<void> {
  const store = useWorkspaceStore.getState()
  await store.refreshCliAvailability({ cliRuntimes: store.appSettings.cliRuntimes })
  void store.refreshCliVersionAdvisories()
}

export async function updateEverything(): Promise<void> {
  if (useUpdateEverything.getState().running) return
  useUpdateEverything.setState({ running: true, items: null, error: null })
  const unfollow = agentSettingsApi.onCliUpdateAllProgress((items) => useUpdateEverything.setState({ items }))
  try {
    const result = await agentSettingsApi.cliUpdateAll()
    if (result.ok) useUpdateEverything.setState({ items: result.items })
    else useUpdateEverything.setState({ error: plainError(result.message) })
  } catch (failure) {
    useUpdateEverything.setState({ error: plainError(failure) })
  } finally {
    unfollow()
    useUpdateEverything.setState({ running: false })
  }
  await readVersionsAgain()
}

/** Run one of them again, on its own, once the rest have ended. */
export async function updateAgain(item: CliUpdateAllItem): Promise<void> {
  if (useUpdateEverything.getState().running) return
  const put = (patch: Partial<CliUpdateAllItem>) =>
    useUpdateEverything.setState(({ items }) => ({
      items:
        items?.map((each) => (each.cli === item.cli && each.hostId === item.hostId ? { ...each, ...patch } : each)) ??
        null,
    }))
  useUpdateEverything.setState({ running: true })
  put({ state: 'updating', error: undefined })
  try {
    const runtime = cliRuntimeOnMachine(
      item.cli,
      item.hostId as ExecutionHostId,
      useWorkspaceStore.getState().appSettings,
    )
    const result = await agentSettingsApi.cliUpdate(item.cli, runtime)
    if (!result.ok) put({ state: 'failed', error: result.log || result.error || undefined })
    else if (result.outcome === 'unchanged') put({ state: 'unchanged' })
    else put({ state: 'updated', to: result.version ?? undefined })
  } catch (failure) {
    put({ state: 'failed', error: plainError(failure).text })
  } finally {
    useUpdateEverything.setState({ running: false })
  }
  await readVersionsAgain()
}

/** Why one did not update: the line of its output that says so, or the reason in plain words. */
export function whyNotUpdated(error: string, name: string): PlainError {
  const telling = cliUpdateFailureSentence(error, name)
  const plain = plainError(error)
  if (telling && plain.text === copy.utils.plainError.unknown) return { text: telling, detail: error }
  return plain
}
