import React, { useEffect, useRef, useState } from 'react'

import type { AgentSetupMode } from '../../../../../../packages/studio-protocol/src/public'
import { agentConfigRuntimeOfCli } from '../../../../../shared/agent-config-runtimes'
import { NO_TERMINAL_SIGN_IN_CLIS } from '../../../../../shared/conversation-harness'
import { copy } from '../../../../../shared/copy'
import type { AgentCliAvailabilityMap, PluginCatalogEntry } from '../../../../../shared/workspace'
import { readWindowAgentSetup, readWindowAgentSignIns } from '../../../studio/agentSetupImport'
import { cancelForgeSignIn, pasteSignInCode, startAgentSignIn, waitForForgeSignIn } from '../../../studio/forgeSetup'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import CliIcon from '../../CliIcon'
import { Input } from '../../ui/Input'
import { resolveCliProviderState } from '../../ui/cliProviderState'
import { orderInstalledPlugins } from '../../workspace/newWorkspace/cliRuntimeOptions'
import { SetupCard, SetupGlyphTile, SetupOk, SetupProgressBar, SetupRow, SetupSmallButton } from '../parts'
import { setupAgentInstall, splitAgentRows, useSetupAgentInstalls, type AgentInstall } from '../setupAgents'
import { useSetupState, type SetupStep } from '../setupStep'

// The sign-in step: one row for each agent on this computer that is not
// signed in, in the setup that the setup step chose, each with Sign in. The
// agent's own login runs with no terminal, because setup covers the window and
// its terminals. The row shows the page to open and any code to type there,
// or a box for the code that the page gives back.
//
// An agent that is known not to be signed in is listed, and so is one that
// setup's agents step has just installed, or is still installing, unless it
// is known to be signed in. Some sign-ins cannot be read (Claude Code keeps
// its own in the macOS keychain). With BuildDog's own setup, such an agent is
// listed when BuildDog gives it a folder of its own, because the agent signs
// in once inside BuildDog. With the existing setup, it shares its sign-in
// with the terminal and is not listed. The step shows only when some agent is.

const words = copy.setup.signIn

/** What the machine says about its agents' sign-ins, in the setup that it uses. */
type SignInsKnown = { setup: AgentSetupMode; signedIn: Record<string, boolean | null> }

async function readSignIns(): Promise<SignInsKnown> {
  const [setup, signedIn] = await Promise.all([readWindowAgentSetup(), readWindowAgentSignIns()])
  return { setup, signedIn }
}

/** How an agent came to be on this computer: found there, or installed (or being installed) by setup. */
type Presence = 'found' | 'setup' | null

/** Whether an agent is to be signed in to here, as the step decides it. */
export function needsSignIn(cli: string, presence: Presence, known: SignInsKnown): boolean {
  if (!presence || !NO_TERMINAL_SIGN_IN_CLIS.includes(cli)) return false
  const signedIn = known.signedIn[cli]
  if (signedIn === true) return false
  if (signedIn === false || presence === 'setup') return true
  return known.setup === 'builddog' && agentConfigRuntimeOfCli(cli) !== null
}

/** The agents on this computer that are to be signed in to, in the order that the agents step lists them. */
export function agentsToSignIn(
  entries: readonly PluginCatalogEntry[],
  availability: Readonly<Partial<AgentCliAvailabilityMap>>,
  presence: (id: string) => Presence,
  known: SignInsKnown,
): PluginCatalogEntry[] {
  const { first, rest } = splitAgentRows(orderInstalledPlugins([...entries]), availability)
  return [...first, ...rest].filter((entry) => needsSignIn(entry.id, presence(entry.id), known))
}

type AvailabilityRead = Pick<ReturnType<typeof useWorkspaceStore.getState>, 'cliAvailability' | 'cliAvailabilityStatus'>

/** Whether an agent is on this computer. One that setup's agents step is still installing counts. */
function presenceOf(id: string, read: AvailabilityRead, install: (cli: string) => AgentInstall | undefined): Presence {
  const status = install(id)?.status
  if (status === 'installed' || status === 'installing') return 'setup'
  return resolveCliProviderState(read.cliAvailability[id], read.cliAvailabilityStatus).installed ? 'found' : null
}

async function shows(): Promise<boolean> {
  const known = await readSignIns()
  const state = useWorkspaceStore.getState()
  const presence = (id: string) => presenceOf(id, state, setupAgentInstall)
  return agentsToSignIn(state.pluginCatalogEntries, state.cliAvailability, presence, known).length > 0
}

type AgentSignIn =
  | { kind: 'starting' }
  | { kind: 'waiting'; id: string; url: string; code: string | null; paste: boolean }
  | { kind: 'failed'; message: string }

function openLink(url: string): void {
  void window.api?.openExternal?.(url)
}

/**
 * The sign-ins that this step started. One still waiting when the person
 * moves on is ended. A finished one is kept by setup and agent, so a sign-in
 * to one setup does not show as done in the other.
 */
function useAgentSignIns(setup: AgentSetupMode) {
  const [flows, setFlows] = useState<Record<string, AgentSignIn>>({})
  const [done, setDone] = useSetupState<string[]>('signIn.done', [])
  const signedIn = (cli: string) => done.includes(`${setup}:${cli}`)
  const running = useRef(new Map<string, string>())

  useEffect(() => {
    const held = running.current
    return () => {
      for (const id of held.values()) void cancelForgeSignIn(id).catch(() => undefined)
    }
  }, [])

  const put = (cli: string, flow: AgentSignIn | null) =>
    setFlows((all) => {
      const next = { ...all }
      if (flow) next[cli] = flow
      else delete next[cli]
      return next
    })

  const signIn = async (cli: string) => {
    put(cli, { kind: 'starting' })
    try {
      const started = await startAgentSignIn(cli)
      if (!started.ok) {
        put(cli, { kind: 'failed', message: started.message })
        return
      }
      running.current.set(cli, started.id)
      put(cli, { kind: 'waiting', id: started.id, url: started.url, code: started.code, paste: started.paste })
      openLink(started.url)
      const done = await waitForForgeSignIn(started.id)
      running.current.delete(cli)
      if (!done.ok) {
        put(cli, { kind: 'failed', message: done.message })
        return
      }
      put(cli, null)
      const key = `${setup}:${cli}`
      setDone((previous) => [...previous.filter((other) => other !== key), key])
    } catch (error) {
      running.current.delete(cli)
      put(cli, { kind: 'failed', message: error instanceof Error ? error.message : String(error) })
    }
  }

  const paste = (cli: string, id: string, code: string) => {
    if (!code.trim()) return
    void pasteSignInCode(id, code.trim()).catch((error: unknown) =>
      put(cli, { kind: 'failed', message: error instanceof Error ? error.message : String(error) }),
    )
  }

  return { flows, signedIn, signIn, paste }
}

/** The box for the code that the sign-in page gives back, sent with Return. */
function PasteCode({ onCode }: { onCode: (code: string) => void }) {
  const [code, setCode] = useState('')
  return (
    <Input
      size="sm"
      fullWidth={false}
      aria-label={words.codeFromPage}
      value={code}
      spellCheck={false}
      onChange={(event) => setCode(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          onCode(code)
        }
      }}
    />
  )
}

function SignInBody() {
  const entries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  // Read here, so that the rows follow an install that ends while the step shows.
  const cliAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const cliAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const installOf = useSetupAgentInstalls()
  const [known, setKnown] = useState<SignInsKnown | null>(null)
  const signIns = useAgentSignIns(known?.setup ?? 'builddog')

  useEffect(() => {
    let alive = true
    readSignIns().then(
      (read) => {
        if (alive) setKnown(read)
      },
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [])

  if (!known) return null
  // An agent signed in here stays listed, with a tick, until the person moves on.
  const presence = (id: string) => presenceOf(id, { cliAvailability, cliAvailabilityStatus }, installOf)
  const rows = agentsToSignIn(entries, cliAvailability, presence, known)

  return (
    <SetupCard>
      {rows.map((entry) => {
        const row = signIns.signedIn(entry.id)
          ? { description: null, trailing: <SetupOk /> }
          : installOf(entry.id)?.status === 'installing'
            ? {
                description: null,
                trailing: <SetupProgressBar value={null} label={copy.setup.agents.installingName(entry.displayName)} />,
              }
            : signInRow(entry.id, entry.displayName, signIns)
        return (
          <SetupRow
            key={entry.id}
            glyph={
              <SetupGlyphTile tone="plain">
                <CliIcon cli={entry.id} />
              </SetupGlyphTile>
            }
            title={entry.displayName}
            description={row.description}
            trailing={row.trailing}
          />
        )
      })}
    </SetupCard>
  )
}

/** What the row of an agent that is not signed in says, as its sign-in goes. */
function signInRow(
  cli: string,
  name: string,
  signIns: ReturnType<typeof useAgentSignIns>,
): { description: React.ReactNode; trailing: React.ReactNode } {
  const flow = signIns.flows[cli]
  if (!flow || flow.kind === 'failed')
    return {
      description: flow ? words.signInFailed(flow.message) : null,
      trailing: (
        <SetupSmallButton onClick={() => void signIns.signIn(cli)} aria-label={words.signInName(name)}>
          {words.signIn}
        </SetupSmallButton>
      ),
    }
  if (flow.kind === 'starting')
    return {
      description: words.startingSignIn,
      trailing: <SetupProgressBar value={null} label={words.startingSignIn} />,
    }
  const openPage = (
    <SetupSmallButton quiet onClick={() => openLink(flow.url)}>
      {words.openPage}
    </SetupSmallButton>
  )
  if (flow.paste)
    return {
      description: words.pasteCode,
      trailing: (
        <>
          <PasteCode onCode={(code) => signIns.paste(cli, flow.id, code)} />
          {openPage}
        </>
      ),
    }
  return {
    description: flow.code ? (
      <>
        {words.typeCode} <strong>{flow.code}</strong>
      </>
    ) : (
      words.finishInBrowser
    ),
    trailing: openPage,
  }
}

export const step: SetupStep = { words: copy.setup.signIn, Body: SignInBody, shows }
