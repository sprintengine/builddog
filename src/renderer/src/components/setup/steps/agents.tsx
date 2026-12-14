import React, { useEffect, useMemo, useRef, useState } from 'react'

import { agentSignInName } from '../../../../../../packages/client-runtime/src/public'
import { copy } from '../../../../../shared/copy'
import { cancelForgeSignIn, pasteSignInCode, startAgentSignIn, waitForForgeSignIn } from '../../../studio/forgeSetup'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import CliIcon from '../../CliIcon'
import { Input } from '../../ui/Input'
import { LinkButton } from '../../ui/LinkButton'
import { resolveCliProviderState } from '../../ui/cliProviderState'
import { orderInstalledPlugins } from '../../workspace/newWorkspace/cliRuntimeOptions'
import { SetupCard, SetupGlyphTile, SetupNote, SetupOk, SetupProgressBar, SetupRow, SetupSmallButton } from '../parts'
import {
  installSetupAgent,
  shortVersion,
  shownDefaultAgent,
  splitAgentRows,
  useSetupAgentInstalls,
} from '../setupAgents'
import { useSetupContinue, useSetupState, type SetupStep } from '../setupStep'
import './agents.css'

// The agents step: each agent CLI that the app supports, with its own mark.
// One that is on this computer says its version and wears a tick, and one of
// those is the default that a new chat starts with. One that is not has
// Install, which installs it in its row by the method that Settings ▸ Agents
// would pick. The common agents come first and the rest wait behind one row.
//
// What is installed comes from the availability check that the app runs at
// boot (the same answer that Settings ▸ Agents draws), so the step probes
// nothing itself. Installs are held in setupAgents.ts, so Continue never
// waits for one. The default is written on Continue.
//
// An agent that setup installed is not signed in yet, so its row offers Sign
// in, where the agent's own login runs with no terminal: setup covers the
// window and its terminals. The row shows the page to open and any code to
// type there, or a box for the code that the page gives back. The app cannot
// tell whether an agent found already installed is signed in, so those rows
// offer nothing, and such an agent signs in with its first message as before.

const words = copy.setup.agents

type AgentSignIn =
  | { kind: 'starting' }
  | { kind: 'waiting'; id: string; url: string; code: string | null; paste: boolean }
  | { kind: 'failed'; message: string }

function openLink(url: string): void {
  void window.api?.openExternal?.(url)
}

/** The sign-ins that this step started. One still waiting when the person moves on is ended. */
function useAgentSignIns() {
  const [flows, setFlows] = useState<Record<string, AgentSignIn>>({})
  const [signedIn, setSignedIn] = useSetupState<string[]>('agents.signedIn', [])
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
      if (!started.signedIn) openLink(started.url)
      const done = await waitForForgeSignIn(started.id)
      running.current.delete(cli)
      if (!done.ok) {
        put(cli, { kind: 'failed', message: done.message })
        return
      }
      put(cli, null)
      setSignedIn((previous) => [...previous.filter((other) => other !== cli), cli])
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

function AgentsBody() {
  const entries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const catalogStatus = useWorkspaceStore((s) => s.pluginCatalogStatus)
  const catalogError = useWorkspaceStore((s) => s.pluginCatalogError)
  const availability = useWorkspaceStore((s) => s.cliAvailability)
  const availabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  const availabilityError = useWorkspaceStore((s) => s.cliAvailabilityError)
  const storedDefault = useWorkspaceStore((s) => s.appSettings.lastSelectedCli)
  const setLastSelectedCli = useWorkspaceStore((s) => s.setLastSelectedCli)
  const installOf = useSetupAgentInstalls()
  const signIns = useAgentSignIns()
  const [pickedDefault, setPickedDefault] = useSetupState<string | null>('agents.default', null)
  const [showAll, setShowAll] = useSetupState('agents.showAll', false)

  const { first, rest } = useMemo(
    () => splitAgentRows(orderInstalledPlugins(entries), availability),
    [entries, availability],
  )
  const rows = [...first, ...rest].map((entry) => {
    const state = resolveCliProviderState(availability[entry.id], availabilityStatus)
    const install = installOf(entry.id)
    const installed = state.installed || install?.status === 'installed'
    const version = state.version ?? (install?.status === 'installed' ? install.version : null)
    return { entry, state, install, installed, version }
  })
  // The default is chosen among every installed agent, shown or not.
  const installedIds = rows.filter((row) => row.installed).map((row) => row.entry.id)
  const defaultAgent = shownDefaultAgent(pickedDefault, storedDefault, installedIds)

  useSetupContinue(() => {
    if (defaultAgent && defaultAgent !== storedDefault) setLastSelectedCli(defaultAgent)
  })

  if (entries.length === 0) {
    return <SetupNote>{catalogStatus === 'error' ? words.listFailed(catalogError) : words.looking}</SetupNote>
  }

  const shown = showAll ? rows : rows.slice(0, first.length)
  const failures = rows.flatMap((row) => (row.install?.status === 'failed' ? [row.install.message] : []))
  const noneInstalled =
    availabilityStatus === 'ready' &&
    installedIds.length === 0 &&
    !rows.some((row) => row.install?.status === 'installing')

  return (
    <>
      <SetupCard>
        {shown.map(({ entry, state, install, installed, version }) => {
          const installing = install?.status === 'installing'
          const failed = install?.status === 'failed'
          const defaultControl =
            entry.id === defaultAgent ? (
              <span className="setup-agents-default">{words.default}</span>
            ) : (
              <LinkButton
                ink="quiet"
                underline="never"
                size="meta"
                onClick={() => setPickedDefault(entry.id)}
                aria-label={words.makeNameDefault(entry.displayName)}
              >
                {words.makeDefault}
              </LinkButton>
            )
          // Only an agent that setup installed is known not to be signed in.
          const signInRow =
            install?.status === 'installed' &&
            agentSignInName(entry.id) !== null &&
            !signIns.signedIn.includes(entry.id)
              ? agentSignInRow(entry.id, entry.displayName, signIns, defaultControl)
              : null
          if (signInRow) {
            return (
              <SetupRow
                key={entry.id}
                glyph={
                  <SetupGlyphTile tone="plain">
                    <CliIcon cli={entry.id} />
                  </SetupGlyphTile>
                }
                title={entry.displayName}
                description={signInRow.description}
                trailing={signInRow.trailing}
              />
            )
          }
          const description = installing
            ? words.installing
            : installed
              ? version
                ? words.versionInstalled(shortVersion(version))
                : words.installed
              : failed
                ? words.didNotInstall
                : state.health === 'missing'
                  ? words.notInstalled
                  : state.health === 'checking'
                    ? words.checking
                    : words.couldNotCheck
          const trailing = installing ? (
            <SetupProgressBar value={null} label={words.installingName(entry.displayName)} />
          ) : installed ? (
            <>
              {defaultControl}
              <SetupOk />
            </>
          ) : state.health === 'missing' || failed ? (
            <SetupSmallButton
              quiet
              onClick={() => void installSetupAgent(entry.id, entry.displayName)}
              aria-label={words.installName(entry.displayName)}
            >
              {words.install}
            </SetupSmallButton>
          ) : null
          return (
            <SetupRow
              key={entry.id}
              glyph={
                <SetupGlyphTile tone="plain">
                  <CliIcon cli={entry.id} />
                </SetupGlyphTile>
              }
              title={entry.displayName}
              description={description}
              trailing={trailing}
            />
          )
        })}
        {!showAll && rest.length > 0 ? (
          <SetupRow
            title={<span className="setup-agents-more">{words.showMore(rest.length)}</span>}
            onClick={() => setShowAll(true)}
          />
        ) : null}
      </SetupCard>
      {failures.map((message) => (
        <SetupNote key={message}>{message}</SetupNote>
      ))}
      {availabilityStatus === 'error' ? <SetupNote>{words.checkFailed(availabilityError)}</SetupNote> : null}
      {noneInstalled ? <SetupNote>{words.noneInstalled}</SetupNote> : null}
    </>
  )
}

/** What the row of an agent that setup installed says while it is not signed in. */
function agentSignInRow(
  cli: string,
  name: string,
  signIns: ReturnType<typeof useAgentSignIns>,
  defaultControl: React.ReactNode,
): { description: React.ReactNode; trailing: React.ReactNode } {
  const flow = signIns.flows[cli]
  const signInButton = (
    <SetupSmallButton onClick={() => void signIns.signIn(cli)} aria-label={words.signInName(name)}>
      {words.signIn}
    </SetupSmallButton>
  )
  if (!flow || flow.kind === 'failed')
    return {
      description: flow ? words.signInFailed(flow.message) : words.signInToFinish,
      trailing: (
        <>
          {defaultControl}
          {signInButton}
        </>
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

export const step: SetupStep = { words: copy.setup.agents, Body: AgentsBody }
