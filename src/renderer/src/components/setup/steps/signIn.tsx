import React, { useEffect, useState } from 'react'

import { agentSignInName } from '../../../../../../packages/client-runtime/src/public'
import type { AgentSetupMode } from '../../../../../../packages/studio-protocol/src/public'
import { agentConfigRuntimeOfCli } from '../../../../../shared/agent-config-runtimes'
import { copy } from '../../../../../shared/copy'
import { plainError } from '../../../utils/plainError'
import { plainReason } from '../../../utils/reportFailure'
import type { AgentCliAvailabilityMap, PluginCatalogEntry } from '../../../../../shared/workspace'
import { readWindowAgentSetup, readWindowAgentSignIns } from '../../../studio/agentSetupImport'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { useManagedPolicy, windowManagedPolicy } from '../../../studio/managedPolicy'
import type { ManagedPolicy } from '../../../../../shared/policy/policy-schema'
import CliIcon from '../../CliIcon'
import { resolveCliProviderState } from '../../ui/cliProviderState'
import { orderInstalledPlugins, withoutRefusedClis } from '../../workspace/newWorkspace/cliRuntimeOptions'
import { LinkButton } from '../../ui/LinkButton'
import { CliInstallButton, cliInstallLine, CliInstallStatus, shownInstall } from '../../settings/CliInstall'
import {
  SetupCard,
  SetupGlyphTile,
  SetupOk,
  SetupProblem,
  SetupProgressBar,
  SetupRow,
  SetupSmallButton,
} from '../parts'
import { setupAgentInstall, splitAgentRows, useSetupAgentInstalls, type AgentInstall } from '../setupAgents'
import { PasteCode, useAgentSignIns } from '../../settings/agentSignIns'
import { openLink, useSetupState, type SetupStep } from '../setupStep'
import { LoadingLine } from '../../ui'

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
  if (!presence || agentSignInName(cli) === null) return false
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
  policy: ManagedPolicy | null = null,
): PluginCatalogEntry[] {
  // An agent that the policy refuses never runs, so there is nothing to sign in for.
  const allowed = withoutRefusedClis(orderInstalledPlugins([...entries]), policy, () => false)
  const { first, rest } = splitAgentRows(allowed, availability)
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
  const policy = windowManagedPolicy()?.policy ?? null
  return agentsToSignIn(state.pluginCatalogEntries, state.cliAvailability, presence, known, policy).length > 0
}

/**
 * The sign-ins that this step started. A finished one is kept by setup and
 * agent, so a sign-in to one setup does not show as done in the other.
 */
function useStepSignIns(setup: AgentSetupMode) {
  const [done, setDone] = useSetupState<string[]>('signIn.done', [])
  const signIns = useAgentSignIns((cli) => {
    const key = `${setup}:${cli}`
    setDone((previous) => [...previous.filter((other) => other !== key), key])
  })
  return { ...signIns, signedIn: (cli: string) => done.includes(`${setup}:${cli}`) }
}

function SignInBody() {
  const entries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  // Read here, so that the rows follow an install that ends while the step shows.
  const cliAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const cliAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const installOf = useSetupAgentInstalls()
  const policy = useManagedPolicy()?.policy ?? null
  const [known, setKnown] = useState<SignInsKnown | null>(null)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  // The agents whose install was running while this step showed, so that one
  // that then fails says so in its row rather than leaving the list.
  const [watched, setWatched] = useState<ReadonlySet<string>>(() => new Set())
  const signIns = useStepSignIns(known?.setup ?? 'builddog')

  useEffect(() => {
    let alive = true
    setReadFailed(null)
    readSignIns().then(
      (read) => {
        if (alive) setKnown(read)
      },
      (error: unknown) => {
        if (alive) setReadFailed(plainReason(words.reading, error))
      },
    )
    return () => {
      alive = false
    }
  }, [attempt])

  const installing = entries.map((entry) => entry.id).filter((id) => installOf(id)?.status === 'installing')
  if (installing.some((id) => !watched.has(id))) setWatched(new Set([...watched, ...installing]))

  if (!known) {
    if (!readFailed) return <LoadingLine label={words.reading} />
    return (
      <SetupProblem onRetry={() => setAttempt((count) => count + 1)}>{words.couldNotRead(readFailed)}</SetupProblem>
    )
  }
  // An agent signed in here stays listed, with a tick, until the person moves on.
  const presence = (id: string) =>
    presenceOf(id, { cliAvailability, cliAvailabilityStatus }, installOf) ??
    (watched.has(id) && installOf(id)?.status === 'failed' ? 'setup' : null)
  const rows = agentsToSignIn(entries, cliAvailability, presence, known, policy)

  return (
    <SetupCard>
      {rows.map((entry) => {
        const install = shownInstall(installOf(entry.id), presence(entry.id) === 'found')
        const row = signIns.signedIn(entry.id)
          ? { description: words.signedIn, trailing: <SetupOk /> }
          : install && install.status !== 'installed'
            ? {
                description: cliInstallLine(install),
                trailing: <CliInstallButton cli={entry.id} name={entry.displayName} />,
                below: <CliInstallStatus cli={entry.id} name={entry.displayName} />,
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
            wrap
            trailing={row.trailing}
            {...('below' in row ? { below: row.below } : {})}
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
  signIns: ReturnType<typeof useStepSignIns>,
): { description: React.ReactNode; trailing: React.ReactNode } {
  const flow = signIns.flows[cli]
  if (!flow || flow.kind === 'failed')
    return {
      description: flow ? words.signInFailed(plainError(flow.message).text) : null,
      trailing: (
        <SetupSmallButton onClick={() => void signIns.signIn(cli)} aria-label={words.signInName(name)}>
          {flow ? words.tryAgain : words.signIn}
        </SetupSmallButton>
      ),
    }
  if (flow.kind === 'starting')
    return {
      description: words.startingSignIn,
      trailing: <SetupProgressBar value={null} label={words.startingSignIn} />,
    }
  const openPage = (
    <>
      <SetupSmallButton quiet onClick={() => openLink(flow.url)}>
        {words.openPage}
      </SetupSmallButton>
      <LinkButton ink="quiet" underline="never" onClick={() => signIns.cancel(cli)}>
        {words.cancel}
      </LinkButton>
    </>
  )
  if (flow.paste)
    return {
      description: flow.pasted ? words.checkingCode : words.pasteCode,
      trailing: (
        <>
          {flow.pasted ? null : <PasteCode onCode={(code) => void signIns.paste(cli, flow.id, code)} />}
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
