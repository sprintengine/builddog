import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  CloneProgress,
  VersionControlForgeId,
  VersionControlProviderProbe,
  VersionControlRepository,
} from '../../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../../shared/copy'
import { gitApi } from '../../../studio/git'
import {
  cancelForgeSignIn,
  installForgeTool,
  listForgeRepositories,
  startForgeSignIn,
  waitForForgeSignIn,
} from '../../../studio/forgeSetup'
import { cloneProgressShare, describeCloneProgress } from '../../workspace/newWorkspace/githubClone'
import { versionControlProviderSpec, type VersionControlProbeStatus } from '../../settings/versionControlProviders'
import { Input } from '../../ui/Input'
import { LinkButton } from '../../ui/LinkButton'
import {
  SetupCard,
  SetupGlyphTile,
  SetupNote,
  SetupOk,
  SetupProblem,
  SetupProgressBar,
  SetupRow,
  SetupSmallButton,
  SetupTick,
} from '../parts'
import { openLink, useSetupContinue, useSetupState, type SetupStep } from '../setupStep'
import {
  addClonedProjects,
  clonedPath,
  CLONE_FORGES,
  FORGE_INSTALL_PAGES,
  filterRepositories,
  folderWords,
  forgeName,
  forgeRow,
  installCommand,
  mergeRepositories,
  serverHost,
  updatedWords,
  type ClonedProject,
  type ForgeRow,
  type ForgeRowAction,
} from '../cloneRepositories'

// The clone sub-step, opened from the projects step. A row for each forge
// walks from "its tool is missing" through installing and signing in to
// "signed in as". Once one is signed in, its repositories are listed under a
// search, newest first, and the ticked ones are cloned when the person presses
// Done. Each clone is handed to the projects step through `clonedProjects`.

const words = copy.setup.clone

/** How many pages of a large account are fetched before the rest is left to the search. */
const MAX_PAGES = 10

const platform = (): string => window.api?.platform ?? ''

type ProviderRowProps = {
  forge: VersionControlForgeId
  row: ForgeRow
  server: string
  onServer: (value: string) => void
  onInstall: () => void
  onSignIn: () => void
  onCheck: () => void
  onCancel: () => void
}

function ProviderRow({ forge, row, server, onServer, onInstall, onSignIn, onCheck, onCancel }: ProviderRowProps) {
  const name = forgeName(forge)
  const glyph = <SetupGlyphTile>{versionControlProviderSpec(forge).monogram}</SetupGlyphTile>
  let description: React.ReactNode
  let trailing: React.ReactNode = null
  switch (row.kind) {
    case 'checking':
      description = words.checking
      trailing = <SetupProgressBar value={null} label={words.checking} />
      break
    case 'probe-failed':
      description = words.couldNotCheck
      trailing = <SetupSmallButton onClick={onCheck}>{words.checkAgain}</SetupSmallButton>
      break
    case 'missing':
      description = forge === 'tea' ? words.needsTea : words.needsTool(name)
      trailing = <SetupSmallButton onClick={onInstall}>{words.setUp}</SetupSmallButton>
      break
    case 'installing': {
      const label = forge === 'tea' ? words.installingTea : words.installing(name)
      description = label
      trailing = <SetupProgressBar value={null} label={label} />
      break
    }
    case 'manual': {
      const command = installCommand(forge, platform())
      description = (
        <>
          {row.message} {command ? words.installByHand(command) : words.installFromPage}{' '}
          <LinkButton ink="accent" size="inherit" onClick={() => openLink(FORGE_INSTALL_PAGES[forge])}>
            {words.itsPage}
          </LinkButton>
        </>
      )
      trailing = <SetupSmallButton onClick={onCheck}>{words.checkAgain}</SetupSmallButton>
      break
    }
    case 'install-failed':
      description = words.couldNotInstall(row.message)
      trailing = <SetupSmallButton onClick={onInstall}>{words.tryAgain}</SetupSmallButton>
      break
    case 'signed-out':
    case 'sign-in-failed':
      description =
        row.kind === 'sign-in-failed'
          ? words.signInFailed(row.message)
          : forge === 'tea'
            ? words.signInToServer
            : words.signInToFinish
      trailing = (
        <>
          {forge === 'tea' ? (
            <Input
              size="sm"
              fullWidth={false}
              aria-label={words.serverAddress}
              value={server}
              spellCheck={false}
              onChange={(event) => onServer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  event.stopPropagation()
                  onSignIn()
                }
              }}
            />
          ) : null}
          <SetupSmallButton onClick={onSignIn} disabled={forge === 'tea' && !serverHost(server)}>
            {words.signIn}
          </SetupSmallButton>
        </>
      )
      break
    case 'signing-in':
      if (!row.url) {
        description = words.startingSignIn
        trailing = <SetupProgressBar value={null} label={words.startingSignIn} />
      } else {
        description = row.code ? (
          <>
            {words.typeCode} <strong>{row.code}</strong>
          </>
        ) : (
          words.finishInBrowser
        )
        const url = row.url
        trailing = (
          <>
            <SetupSmallButton quiet onClick={() => openLink(url)}>
              {words.openPage}
            </SetupSmallButton>
            <LinkButton ink="quiet" underline="never" onClick={onCancel}>
              {words.cancel}
            </LinkButton>
          </>
        )
      }
      break
    case 'signed-in':
      description = words.signedInAs(row.login)
      trailing = <SetupOk />
      break
  }
  return <SetupRow glyph={glyph} title={name} description={description} wrap trailing={trailing} />
}

/** How a ticked repository's clone is going, once Done was pressed. */
type CloneState =
  | { kind: 'waiting' }
  | { kind: 'cloning'; progress: CloneProgress | null }
  | { kind: 'cloned' }
  | { kind: 'here' }
  | { kind: 'failed'; message: string }

type Listing = { repositories: VersionControlRepository[]; loading: boolean; error: string | null }

/** Each signed-in forge's repositories, fetched a page at a time so that a large account shows its first page at once. */
function useRepositories(signedIn: readonly VersionControlForgeId[]) {
  const [listings, setListings] = useState<Partial<Record<VersionControlForgeId, Listing>>>({})
  const [cloneFolder, setCloneFolder] = useState<string | null>(null)
  const started = useRef(new Set<VersionControlForgeId>())
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const load = useCallback(async (forge: VersionControlForgeId) => {
    const set = (listing: Listing) => {
      if (alive.current) setListings((all) => ({ ...all, [forge]: listing }))
    }
    let repositories: VersionControlRepository[] = []
    set({ repositories, loading: true, error: null })
    for (let page = 1; page <= MAX_PAGES && alive.current; page += 1) {
      const answer = await listForgeRepositories(forge, page).catch(
        (error: unknown) => ({ ok: false, message: (error as Error).message }) as const,
      )
      if (!answer.ok) {
        set({ repositories, loading: false, error: answer.message })
        return
      }
      if (alive.current) setCloneFolder((folder) => folder ?? answer.cloneFolder)
      repositories = [...repositories, ...answer.repositories]
      const more = answer.more && page < MAX_PAGES
      set({ repositories, loading: more, error: null })
      if (!more) return
    }
  }, [])

  useEffect(() => {
    for (const forge of signedIn) {
      if (started.current.has(forge)) continue
      started.current.add(forge)
      void load(forge)
    }
  }, [load, signedIn])

  return { listings, cloneFolder, reload: load }
}

function CloneBody() {
  const [probes, setProbes] = useState<VersionControlProviderProbe[]>([])
  const [status, setStatus] = useState<VersionControlProbeStatus>('loading')
  const [actions, setActions] = useState<Partial<Record<VersionControlForgeId, ForgeRowAction>>>({})
  // not-copy: Codeberg's host, the server that tea signs in to unless another is typed.
  const [server, setServer] = useState('codeberg.org')
  const [ticked, setTicked] = useSetupState<string[]>('clone.ticked', [])
  const [chosenFolder, setChosenFolder] = useSetupState<string | null>('clone.folder', null)
  const [, setClonedProjects] = useSetupState<ClonedProject[]>('clonedProjects', [])
  const [query, setQuery] = useState('')
  const [clones, setClones] = useState<Record<string, CloneState>>({})
  const signIns = useRef(new Map<VersionControlForgeId, string>())

  const check = useCallback(async () => {
    setStatus('loading')
    try {
      setProbes(await gitApi.probeVersionControlProviders())
      setStatus('ready')
    } catch {
      setStatus('error')
    }
  }, [])

  useEffect(() => {
    void check()
    const running = signIns.current
    // A sign-in still waiting when the person leaves the step is ended.
    return () => {
      for (const id of running.values()) void cancelForgeSignIn(id).catch(() => undefined)
    }
  }, [check])

  const setAction = useCallback((forge: VersionControlForgeId, action: ForgeRowAction | undefined) => {
    setActions((all) => {
      const next = { ...all }
      if (action) next[forge] = action
      else delete next[forge]
      return next
    })
  }, [])

  const install = async (forge: VersionControlForgeId) => {
    setAction(forge, { kind: 'installing' })
    const result = await installForgeTool(forge).catch(
      (error: unknown) => ({ ok: false, reason: 'failed', message: (error as Error).message }) as const,
    )
    if (result.ok) {
      setAction(forge, undefined)
      await check()
    } else {
      setAction(forge, { kind: result.reason === 'manual' ? 'manual' : 'install-failed', message: result.message })
    }
  }

  const recheck = async (forge: VersionControlForgeId) => {
    setAction(forge, undefined)
    await check()
  }

  const signIn = async (forge: VersionControlForgeId) => {
    setAction(forge, { kind: 'signing-in', id: null, url: null, code: null })
    const host = forge === 'tea' ? serverHost(server) : undefined
    try {
      const started = await startForgeSignIn(forge, host)
      if (!started.ok) {
        setAction(forge, { kind: 'sign-in-failed', message: started.message })
        return
      }
      signIns.current.set(forge, started.id)
      setAction(forge, { kind: 'signing-in', id: started.id, url: started.url, code: started.code })
      // tea opens the browser itself; GitHub's and GitLab's tools only print the page.
      if (forge !== 'tea') openLink(started.url)
      const done = await waitForForgeSignIn(started.id)
      // Cancelled from its row, which already offers Sign in again.
      if (signIns.current.get(forge) !== started.id) return
      signIns.current.delete(forge)
      if (!done.ok) {
        setAction(forge, { kind: 'sign-in-failed', message: done.message })
        return
      }
      setAction(forge, undefined)
      await check()
    } catch (error) {
      signIns.current.delete(forge)
      setAction(forge, { kind: 'sign-in-failed', message: (error as Error).message })
    }
  }

  /** Stop waiting for a sign-in, for a person who closed the page. */
  const cancelSignIn = (forge: VersionControlForgeId) => {
    const id = signIns.current.get(forge)
    signIns.current.delete(forge)
    setAction(forge, undefined)
    if (id) void cancelForgeSignIn(id).catch(() => undefined)
  }

  const rows = CLONE_FORGES.map((forge) => ({
    forge,
    row: forgeRow(forge, probes, status, actions[forge], platform()),
  }))
  const signedInKey = rows
    .filter(({ row }) => row.kind === 'signed-in')
    .map(({ forge }) => forge)
    .join(',')
  const signedIn = useMemo(
    () => (signedInKey ? (signedInKey.split(',') as VersionControlForgeId[]) : []),
    [signedInKey],
  )
  const { listings, cloneFolder, reload } = useRepositories(signedIn)
  const folder = chosenFolder ?? cloneFolder

  const entries = useMemo(
    () => mergeRepositories(Object.fromEntries(signedIn.map((forge) => [forge, listings[forge]?.repositories ?? []]))),
    [listings, signedIn],
  )
  const shown = useMemo(() => filterRepositories(entries, query), [entries, query])
  const failedClones = entries.filter(
    (entry) => ticked.includes(entry.key) && clones[entry.key]?.kind === 'failed',
  ).length
  const loading = signedIn.some((forge) => listings[forge]?.loading !== false)
  const errors = signedIn.flatMap((forge) => {
    const error = listings[forge]?.error
    return error ? [{ forge, error }] : []
  })

  // Each clone's progress, as git reports it, onto the row that it is for.
  const cloneRows = useRef(new Map<string, string>())
  useEffect(
    () =>
      gitApi.onRepositoryCloneProgress((progress) => {
        const key = cloneRows.current.get(progress.cloneId)
        if (key) setClones((all) => ({ ...all, [key]: { kind: 'cloning', progress } }))
      }),
    [],
  )

  useSetupContinue(async () => {
    const chosen = entries.filter((entry) => {
      const kind = clones[entry.key]?.kind
      return ticked.includes(entry.key) && kind !== 'cloned' && kind !== 'here'
    })
    if (chosen.length === 0 || !folder) return true
    setClones((all) => {
      const next = { ...all }
      for (const entry of chosen) next[entry.key] = { kind: 'waiting' }
      return next
    })
    let failed = false
    // One at a time, so that each clone has the connection to itself and its progress reads plainly.
    for (const entry of chosen) {
      const cloneId = `setup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
      cloneRows.current.set(cloneId, entry.key)
      setClones((all) => ({ ...all, [entry.key]: { kind: 'cloning', progress: null } }))
      const result = await gitApi
        .cloneRepository({ url: entry.cloneUrl, parentDir: folder, folderName: entry.name, cloneId })
        .catch((error: unknown) => ({ ok: false as const, message: (error as Error).message }))
      cloneRows.current.delete(cloneId)
      // A clone of this repository that is already there is used as it is. A
      // different folder in its place fails the row, in the result's words.
      const path = clonedPath(result)
      if (path) {
        setClonedProjects((before) => addClonedProjects(before, [{ name: entry.name, path }]))
        setClones((all) => ({ ...all, [entry.key]: { kind: result.ok ? 'cloned' : 'here' } }))
      } else if (!result.ok) {
        failed = true
        const message = result.message
        setClones((all) => ({ ...all, [entry.key]: { kind: 'failed', message } }))
      }
    }
    return !failed
  })

  const chooseFolder = async () => {
    const picked = await window.api?.openDir?.(folder ? { defaultPath: folder } : undefined).catch(() => null)
    if (picked) setChosenFolder(picked)
  }

  const toggle = (key: string) =>
    setTicked((all) => (all.includes(key) ? all.filter((each) => each !== key) : [...all, key]))

  return (
    <>
      <SetupCard>
        {rows.map(({ forge, row }) => (
          <ProviderRow
            key={forge}
            forge={forge}
            row={row}
            server={server}
            onServer={setServer}
            onInstall={() => void install(forge)}
            onSignIn={() => void signIn(forge)}
            onCheck={() => void recheck(forge)}
            onCancel={() => cancelSignIn(forge)}
          />
        ))}
      </SetupCard>

      {signedIn.length > 0 ? (
        <>
          <Input
            size="md"
            type="search"
            aria-label={words.search(entries.length)}
            placeholder={words.search(entries.length)}
            value={query}
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
          />
          <SetupCard>
            {errors.map(({ forge, error }) => (
              <SetupRow
                key={`error-${forge}`}
                title={forgeName(forge)}
                description={error}
                wrap
                trailing={
                  <SetupSmallButton quiet onClick={() => void reload(forge)}>
                    {words.tryAgain}
                  </SetupSmallButton>
                }
              />
            ))}
            {shown.map((entry) => {
              const state = clones[entry.key]
              const checked = ticked.includes(entry.key)
              return (
                <SetupRow
                  key={entry.key}
                  title={entry.fullName}
                  description={cloneWords(state) ?? updatedWords(entry.updatedAt)}
                  wrap={state?.kind === 'failed'}
                  trailing={cloneTrailing(state, checked)}
                  checked={checked}
                  onClick={state?.kind === 'cloning' ? undefined : () => toggle(entry.key)}
                />
              )
            })}
            {loading ? (
              <SetupRow title={words.loading} trailing={<SetupProgressBar value={null} label={words.loading} />} />
            ) : shown.length === 0 && errors.length === 0 ? (
              <SetupRow title={entries.length === 0 ? words.noRepositories : words.noMatch} />
            ) : null}
          </SetupCard>
          {failedClones > 0 ? <SetupProblem>{words.someNotCloned(failedClones)}</SetupProblem> : null}
          {folder ? (
            <SetupNote>
              {words.cloneInto}{' '}
              <LinkButton
                ink="name"
                size="inherit"
                aria-label={words.chooseFolder}
                title={words.chooseFolder}
                onClick={() => void chooseFolder()}
              >
                {folderWords(folder)}
              </LinkButton>
            </SetupNote>
          ) : null}
        </>
      ) : null}
    </>
  )
}

function cloneWords(state: CloneState | undefined): string | null {
  switch (state?.kind) {
    case undefined:
      return null
    case 'waiting':
      return words.waiting
    case 'cloning':
      return describeCloneProgress(state.progress)
    case 'cloned':
      return words.cloned
    case 'here':
      return words.alreadyHere
    case 'failed':
      return state.message
  }
}

function cloneTrailing(state: CloneState | undefined, checked: boolean): React.ReactNode {
  if (state?.kind === 'cloning')
    return <SetupProgressBar value={cloneProgressShare(state.progress)} label={describeCloneProgress(state.progress)} />
  if (state?.kind === 'cloned' || state?.kind === 'here') return <SetupOk />
  return <SetupTick checked={checked} />
}

export const step: SetupStep = { words: copy.setup.clone, Body: CloneBody }
