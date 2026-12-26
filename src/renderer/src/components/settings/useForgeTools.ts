import { useCallback, useEffect } from 'react'
import { create } from 'zustand'

import type {
  VersionControlForgeId,
  VersionControlProviderProbe,
} from '../../../../../packages/studio-protocol/src/public'
import { gitApi } from '../../studio/git'
import { cancelForgeSignIn, installForgeTool, startForgeSignIn, waitForForgeSignIn } from '../../studio/forgeSetup'
import { logFailure, plainError, type PlainError } from '../../utils/plainError'
import { openLink } from '../setup/setupStep'
import { serverHost, type ForgeRowAction } from '../setup/cloneRepositories'
import type { VersionControlProbeStatus } from './versionControlProviders'
import { copy } from '../../../../shared/copy'

// The command-line tools of GitHub, GitLab and Gitea on this computer: what
// was found, installing one, and signing in to it through the browser. The
// window holds it, because Homebrew can take minutes: a person who leaves the
// page finds the install still running when they come back. First-run setup's
// clone step and Settings ▸ Git and issues both draw it.

type ForgeTools = {
  probes: VersionControlProviderProbe[]
  status: VersionControlProbeStatus
  /** Why the last check failed; null while it works. */
  error: PlainError | null
  checking: boolean
  actions: Partial<Record<VersionControlForgeId, ForgeRowAction>>
}

const useStore = create<ForgeTools>()(() => ({
  probes: [],
  status: 'loading',
  error: null,
  checking: false,
  actions: {},
}))

/** Forget everything, for a test that starts afresh. */
export function resetForgeTools(): void {
  useStore.setState({ probes: [], status: 'loading', error: null, checking: false, actions: {} })
  signIns.clear()
}

/** The sign-ins that wait for the browser, by the tool they are for. */
const signIns = new Map<VersionControlForgeId, string>()

const setAction = (forge: VersionControlForgeId, action: ForgeRowAction | undefined) =>
  useStore.setState((state) => {
    const actions = { ...state.actions }
    if (action) actions[forge] = action
    else delete actions[forge]
    return { actions }
  })

const failed = (kind: 'install-failed' | 'sign-in-failed', error: unknown): ForgeRowAction => {
  const plain = plainError(error)
  logFailure(copy.settings.forgeTools.log, plain)
  return { kind, message: plain.text }
}

/** Ask what is there. What was found stays while it is asked again, and when that fails. */
async function check(): Promise<void> {
  // A check that failed is asked again from the start, and its rows say so.
  useStore.setState((state) => ({ checking: true, status: state.status === 'error' ? 'loading' : state.status }))
  try {
    const probes = [...(await gitApi.probeVersionControlProviders())]
    useStore.setState({ probes, status: 'ready', error: null, checking: false })
  } catch (error) {
    useStore.setState({ status: 'error', error: plainError(error), checking: false })
  }
}

async function install(forge: VersionControlForgeId): Promise<void> {
  setAction(forge, { kind: 'installing' })
  try {
    const result = await installForgeTool(forge)
    if (!result.ok) {
      // The server's own words here are already a sentence for a person.
      setAction(forge, { kind: result.reason === 'manual' ? 'manual' : 'install-failed', message: result.message })
      return
    }
    await check()
    setAction(forge, undefined)
  } catch (error) {
    setAction(forge, failed('install-failed', error))
  }
}

/** `server` is a Gitea or Forgejo server, for its tool. */
async function signIn(forge: VersionControlForgeId, server?: string): Promise<void> {
  setAction(forge, { kind: 'signing-in', id: null, url: null, code: null })
  let id: string | null = null
  try {
    const started = await startForgeSignIn(forge, forge === 'tea' && server ? serverHost(server) : undefined)
    if (!started.ok) {
      setAction(forge, { kind: 'sign-in-failed', message: started.message })
      return
    }
    id = started.id
    signIns.set(forge, id)
    setAction(forge, { kind: 'signing-in', id, url: started.url, code: started.code })
    // tea opens the browser itself; GitHub's and GitLab's tools only print the page.
    if (forge !== 'tea') openLink(started.url)
    const done = await waitForForgeSignIn(id)
    // Cancelled from its row, which already offers Sign in again.
    if (signIns.get(forge) !== id) return
    signIns.delete(forge)
    if (!done.ok) {
      setAction(forge, { kind: 'sign-in-failed', message: done.message })
      return
    }
    await check()
    setAction(forge, undefined)
  } catch (error) {
    if (id !== null && signIns.get(forge) !== id) return
    signIns.delete(forge)
    setAction(forge, failed('sign-in-failed', error))
  }
}

/** Stop waiting for a sign-in, for a person who closed the page. */
function cancelSignIn(forge: VersionControlForgeId): void {
  const id = signIns.get(forge)
  signIns.delete(forge)
  setAction(forge, undefined)
  if (id) void cancelForgeSignIn(id).catch(() => undefined)
}

export function useForgeTools() {
  const state = useStore()
  useEffect(() => {
    void check()
    // A sign-in still waiting when the person leaves the screen is ended: the code that it asks for is shown there.
    return () => {
      for (const forge of [...signIns.keys()]) cancelSignIn(forge)
    }
  }, [])
  const recheck = useCallback(async (forge: VersionControlForgeId) => {
    setAction(forge, undefined)
    await check()
  }, [])
  return { ...state, check, install, signIn, cancelSignIn, recheck }
}
