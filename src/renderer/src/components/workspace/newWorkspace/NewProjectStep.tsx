import React from 'react'

import type { GitHubOwnerListResult, NewProjectInput, NewProjectResult } from '../../../../../shared/electron-api'
import { newProjectNameProblem } from '../../../../../shared/new-project-name'
import {
  Checkbox,
  GhostButton,
  Input,
  OutlineButton,
  PrimaryButton,
  SegmentedControl,
  Spinner,
  Tooltip,
} from '../../ui'
import { basename } from '../../../utils/paths'
import { isImeKey } from '../../../utils/imeKey'
import { thisMachineProjectSources, type ProjectSources } from '../../../studio/projectSources'
import { copy } from '../../../../../shared/copy'

// The New-chat project selector's "New project" step: a name, where it goes on
// this machine, and — only if the person ticks it — a GitHub repository for it.
//
// Publishing is the one thing here that reaches past this machine: it makes a
// repository on the person's own account. So it is off until ticked, private
// unless they pick public, and Create asks once more, naming the repository
// and its visibility, before anything is sent. Main refuses a publish that
// was not confirmed, too.

export type NewProjectRequest = NewProjectInput

type OwnersState = { status: 'idle' | 'loading' } | GitHubOwnerListResult

export function NewProjectStep({
  defaultParent,
  onCreate,
  onDone,
  sources = thisMachineProjectSources,
}: {
  /** Where the folder lands unless the person changes it; null on a cold start. */
  defaultParent: string | null
  /** Makes the project and ADOPTS it; the host outlives this step, as it does a clone. */
  onCreate: (request: NewProjectRequest) => Promise<NewProjectResult>
  /** The project was made: the host closes the menu. */
  onDone: () => void
  /** The machine the project is made on; this computer unless said. */
  sources?: ProjectSources
}) {
  const fieldId = React.useId()
  const [name, setName] = React.useState('')
  const [parentOverride, setParentOverride] = React.useState<string | null>(null)
  const [publish, setPublish] = React.useState(false)
  const [visibility, setVisibility] = React.useState<'private' | 'public'>('private')
  const [ownerDraft, setOwnerDraft] = React.useState<string | null>(null)
  const [owners, setOwners] = React.useState<OwnersState>({ status: 'idle' })
  const [confirming, setConfirming] = React.useState(false)
  const [creating, setCreating] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const parentDir = parentOverride ?? defaultParent
  const trimmed = name.trim()
  const nameProblem = trimmed ? newProjectNameProblem(trimmed) : null
  const login = 'ok' in owners && owners.ok ? owners.login : null
  const owner = (ownerDraft ?? login ?? '').trim()
  const publishReady = !publish || ('ok' in owners && owners.ok && Boolean(owner))
  const canCreate = Boolean(trimmed) && !nameProblem && Boolean(parentDir) && publishReady && !creating

  const loadOwners = () => {
    setOwners({ status: 'loading' })
    void sources
      .listOwners()
      .then((result) => {
        if (mounted.current) setOwners(result)
      })
      .catch((caught: unknown) => {
        if (mounted.current) {
          setOwners({
            ok: false,
            reason: 'network',
            message: caught instanceof Error ? caught.message : String(caught),
          })
        }
      })
  }

  const togglePublish = (next: boolean) => {
    setPublish(next)
    setConfirming(false)
    if (next && !('ok' in owners && owners.ok)) loadOwners()
  }

  const chooseFolder = sources.chooseFolder
  const chooseParent = async (): Promise<void> => {
    if (!chooseFolder) return
    const picked = await chooseFolder(parentDir).catch(() => null)
    if (!picked || !mounted.current) return
    setParentOverride(picked)
    setError(null)
  }

  const create = async (confirmed: boolean): Promise<void> => {
    if (!canCreate || !parentDir) return
    // A publish asks first: the next press is the confirmation.
    if (publish && !confirmed) {
      setConfirming(true)
      return
    }
    setCreating(true)
    setError(null)
    try {
      const result = await onCreate({
        parentDir,
        name: trimmed,
        publish: publish ? { owner: owner === login ? null : owner, visibility, confirmed: true } : null,
      })
      if (!mounted.current) return
      if (!result.ok) {
        setConfirming(false)
        setError(result.message)
        return
      }
      onDone()
    } catch (caught) {
      if (mounted.current)
        setError(
          caught instanceof Error
            ? caught.message
            : copy.workspace.newWorkspace.newProjectStep.couldNotCreateTheProject,
        )
    } finally {
      if (mounted.current) setCreating(false)
    }
  }

  const parentLabel = parentDir
    ? `${basename(parentDir) || parentDir}/`
    : copy.workspace.newWorkspace.newProjectStep.chooseAFolder
  const repositoryName = `${owner || 'you'}/${trimmed}`

  if (confirming) {
    return (
      <div
        className="flex w-full flex-col gap-3 px-2.5 pb-2.5 pt-1"
        role="group"
        aria-label={copy.workspace.newWorkspace.newProjectStep.confirmTheGitHubRepository}
      >
        <p className="text-body font-medium text-[color:var(--text-default)]">
          {copy.workspace.newWorkspace.newProjectStep.createRepositoryOnGitHub(visibility === 'private')}
        </p>
        <p className="text-meta text-[color:var(--text-muted)]">
          {copy.workspace.newWorkspace.newProjectStep.repositoryGoesOnYourGitHubAccount(
            <span key="repository" className="font-mono text-[color:var(--text-default)]">
              {repositoryName}
            </span>,
            visibility === 'public',
          )}
        </p>
        {error ? (
          <p role="alert" className="text-micro leading-4 text-[color:var(--tone-error)]">
            {error}
          </p>
        ) : null}
        {creating ? (
          <p className="flex items-center gap-1.5 text-micro text-[color:var(--text-muted)]" aria-live="polite">
            <Spinner size={12} />
            <span>{copy.workspace.newWorkspace.newProjectStep.creatingAndPublishingIt(trimmed)}</span>
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-1.5">
          <GhostButton size="sm" disabled={creating} onClick={() => setConfirming(false)}>
            {copy.workspace.newWorkspace.newProjectStep.back}
          </GhostButton>
          <PrimaryButton size="sm" disabled={creating} onClick={() => void create(true)}>
            {creating
              ? copy.workspace.newWorkspace.newProjectStep.creating2
              : copy.workspace.newWorkspace.newProjectStep.createRepository}
          </PrimaryButton>
        </div>
      </div>
    )
  }

  return (
    <div className="flex w-full flex-col gap-3 px-2.5 pb-2.5 pt-1">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${fieldId}-name`} className="text-body font-medium text-[color:var(--text-default)]">
          {copy.workspace.newWorkspace.newProjectStep.name}
        </label>
        <Input
          id={`${fieldId}-name`}
          aria-label={copy.workspace.newWorkspace.newProjectStep.projectName}
          data-sliding-menu-autofocus="true"
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            setError(null)
          }}
          onKeyDown={(event) => {
            if (isImeKey(event)) return
            if (event.key === 'Enter' && canCreate) {
              event.preventDefault()
              void create(false)
            }
          }}
          placeholder={copy.workspace.newWorkspace.newProjectStep.myProject}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={nameProblem ? true : undefined}
          aria-describedby={nameProblem ? `${fieldId}-name-note` : undefined}
          disabled={creating}
          className="font-mono"
        />
        {nameProblem ? (
          <p id={`${fieldId}-name-note`} className="px-0.5 text-micro leading-4 text-[color:var(--tone-error)]">
            {nameProblem}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2">
        <span className="text-meta text-[color:var(--text-muted)]">
          {copy.workspace.newWorkspace.newProjectStep.makeItIn}
        </span>
        {/* Another machine's disk shows in no dialog here: its folder is typed. */}
        {chooseFolder ? (
          <Tooltip
            content={
              parentDir
                ? copy.workspace.newWorkspace.newProjectStep.changeWhereItIsMade(parentDir)
                : copy.workspace.newWorkspace.newProjectStep.chooseWhereToMakeIt
            }
            wrapperClassName="min-w-0 justify-self-start"
          >
            <OutlineButton
              size="sm"
              onClick={() => void chooseParent()}
              disabled={creating}
              aria-label={
                parentDir
                  ? copy.workspace.newWorkspace.newProjectStep.changeWhereItIsMade2(parentDir)
                  : copy.workspace.newWorkspace.newProjectStep.chooseWhereToMakeIt
              }
              className="min-w-0"
            >
              <span className="min-w-0 truncate">{parentLabel}</span>
            </OutlineButton>
          </Tooltip>
        ) : (
          <Input
            size="sm"
            value={parentDir ?? ''}
            onChange={(event) => {
              setParentOverride(event.target.value)
              setError(null)
            }}
            placeholder={copy.workspace.agentComposer.projectSourceMenu.parentFolder}
            aria-label={copy.workspace.newWorkspace.newProjectStep.chooseWhereToMakeIt}
            spellCheck={false}
            autoComplete="off"
            disabled={creating}
            className="min-w-0 font-mono"
          />
        )}
      </div>

      <Checkbox
        checked={publish}
        onChange={togglePublish}
        disabled={creating}
        size="body"
        label={copy.workspace.newWorkspace.newProjectStep.publishToGitHub}
      />

      {publish ? (
        <div className="flex flex-col gap-2 pl-6">
          {'ok' in owners && !owners.ok ? (
            <div role="alert" className="flex items-start gap-2 text-micro leading-4">
              <p className="min-w-0 flex-1 text-[color:var(--tone-error)]">
                {owners.reason === 'no_token'
                  ? copy.workspace.newWorkspace.newProjectStep.addAGitHubTokenIn
                  : owners.message}
              </p>
              <GhostButton size="sm" onClick={loadOwners}>
                {copy.workspace.newWorkspace.newProjectStep.retry}
              </GhostButton>
            </div>
          ) : !('ok' in owners) ? (
            <p className="flex items-center gap-1.5 text-micro text-[color:var(--text-muted)]" aria-live="polite">
              <Spinner size={12} />
              <span>{copy.workspace.newWorkspace.newProjectStep.askingGitHubWhoYouAre}</span>
            </p>
          ) : (
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2">
              <label htmlFor={`${fieldId}-owner`} className="text-meta text-[color:var(--text-muted)]">
                {copy.workspace.newWorkspace.newProjectStep.owner}
              </label>
              <Input
                id={`${fieldId}-owner`}
                size="sm"
                value={ownerDraft ?? login ?? ''}
                onChange={(event) => setOwnerDraft(event.target.value)}
                placeholder={login ?? copy.workspace.newWorkspace.newProjectStep.owner2}
                spellCheck={false}
                autoComplete="off"
                disabled={creating}
                aria-describedby={owners.orgs.length > 0 ? `${fieldId}-owner-note` : undefined}
                className="font-mono"
              />
              {owners.orgs.length > 0 ? (
                <p id={`${fieldId}-owner-note`} className="col-start-2 text-micro text-[color:var(--text-subtle)]">
                  {copy.workspace.newWorkspace.newProjectStep.yourAccountOrOneOf(owners.orgs.join(', '))}
                </p>
              ) : null}
              <span className="text-meta text-[color:var(--text-muted)]">
                {copy.workspace.newWorkspace.newProjectStep.visibility}
              </span>
              <SegmentedControl
                ariaLabel={copy.workspace.newWorkspace.newProjectStep.repositoryVisibility}
                size="sm"
                items={[
                  { value: 'private', label: copy.workspace.newWorkspace.newProjectStep.private },
                  { value: 'public', label: copy.workspace.newWorkspace.newProjectStep.public },
                ]}
                value={visibility}
                onChange={(next) => setVisibility(next === 'public' ? 'public' : 'private')}
              />
            </div>
          )}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-micro leading-4 text-[color:var(--tone-error)]">
          {error}
        </p>
      ) : null}

      {creating ? (
        <p className="flex items-center gap-1.5 text-micro text-[color:var(--text-muted)]" aria-live="polite">
          <Spinner size={12} />
          <span>{copy.workspace.newWorkspace.newProjectStep.creatingName(trimmed)}</span>
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-1.5">
        <PrimaryButton size="sm" disabled={!canCreate} onClick={() => void create(false)}>
          {creating
            ? copy.workspace.newWorkspace.newProjectStep.creating2
            : publish
              ? copy.workspace.newWorkspace.newProjectStep.createAndPublish
              : copy.workspace.newWorkspace.newProjectStep.createProject}
        </PrimaryButton>
      </div>
    </div>
  )
}
