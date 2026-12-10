import React, { useEffect, useId, useState } from 'react'

import type { ContainerHost, ContainerImagePlan, ContainerUnpushed, DockerStatus } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import {
  GhostButton,
  InlineNotice,
  Input,
  OutlineButton,
  PrimaryButton,
  SegmentedControl,
  Select,
  Tooltip,
  useConfirmDialog,
  WorkingMark,
} from '../ui'
import { publishDiagnosticSync } from '../../utils/diagnostics'
import { SettingCard, SettingsRow } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Containers in Settings › Machines and New chat (docs/design/container-chats.md).
// A container is a machine: its row is the machine list's, as an SSH
// machine's is. What is a container's own is here: New container (where it
// runs, Docker there in a word, its name, a repository to clone), and a
// container's detail (where it runs, a clone, Delete, which first says what
// exists only in it).

export type ContainerApi = Pick<
  Window['api'],
  | 'containerDockerStatus'
  | 'containerStartDocker'
  | 'containerCreate'
  | 'containerClone'
  | 'containerUnpushed'
  | 'containerRebuild'
  | 'sshSignIn'
  | 'sshEnvironmentForget'
  | 'sshEnvironmentDiagnostics'
>

const MUTED = 'text-body leading-5 text-[color:var(--text-muted)]'
const COMPACT_LABEL = 'w-14 shrink-0 text-meta font-medium text-[color:var(--text-subtle)]'
const FIELD = 'w-60 max-w-full'

/** "this Mac", "this PC" or "this computer", as the window's platform says. */
export function thisComputerWords(): string {
  const platform = typeof navigator === 'undefined' ? '' : navigator.platform
  const words = copy.settings.containerMachinesSection
  return platform.startsWith('Mac') ? words.thisMac : platform.startsWith('Win') ? words.thisPC : words.thisComputer
}

/** Where a container runs, in words: "this Mac", or its SSH machine's name. */
export function containerHostWords(host: ContainerHost, machines: readonly SshEnvironmentSummary[]): string {
  if (host.kind === 'local') return thisComputerWords()
  return (
    machines.find((machine) => machine.id === host.machine)?.label ??
    copy.settings.containerMachinesSection.anSSHMachineNoLongerSaved
  )
}

/** The machines a container can be made on: this computer (not Windows itself, which Studio does not drive Docker on yet), and every SSH machine. */
function containerHosts(machines: readonly SshEnvironmentSummary[]): Array<{ value: string; label: string }> {
  const local =
    thisComputerWords() === copy.settings.containerMachinesSection.thisPC
      ? []
      : [{ value: 'local', label: thisComputerWords() }]
  return [
    ...local.map((each) => ({ ...each, label: each.label.replace(/^this/u, 'This') })),
    ...machines
      .filter((machine) => !machine.container)
      .map((machine) => ({ value: `ssh:${machine.id}`, label: machine.label })),
  ]
}

function hostOf(value: string): ContainerHost {
  return value === 'local' ? { kind: 'local' } : { kind: 'ssh', machine: value.slice('ssh:'.length) }
}

/**
 * Docker on the host in one quiet word beside where it runs: "Colima" or
 * "Docker" while it answers, else what is wrong ("Stopped", "No Docker").
 * The full sentence, with its version, is the word's tooltip.
 */
export function dockerWord(status: DockerStatus): string {
  const words = copy.settings.containerMachinesSection.dockerWord
  if (status.state !== 'ready') return words[status.state]
  return status.context === 'colima' || status.context?.startsWith('colima-') ? words.colima : words.docker
}

/**
 * Why Make container is off, for its tooltip; null when it can be pressed.
 * Docker's own sentence when it does not answer, so the reason is never a
 * guess.
 */
export function whyNotMake(status: DockerStatus | null, label: string): string | null {
  const words = copy.settings.containerMachinesSection
  if (!status) return words.lookingForDocker
  if (status.noServer) return copy.server.noServerInBuild.container
  if (status.state !== 'ready') return status.words
  if (status.imageProblem) return status.imageProblem
  if (!label.trim()) return words.giveItAName
  return null
}

/** A failure in one line, as the form shows it; the whole of it goes to the log. */
export function firstLine(message: string): string {
  return (
    message
      .split('\n')
      .find((line) => line.trim())
      ?.trim() ?? message
  )
}

/**
 * New container: where it runs, with Docker there in a word, its name and a
 * repository to clone into it, and Make container (owner, 2026-12-04: "just
 * Runs on and the selector, name and the box, clone and the box"). What Docker
 * says in full is the word's tooltip, why Make container is off is the
 * button's, and a failure is one line with the whole of it in the log. Making
 * one can take minutes (the first image build on a machine), and the new
 * machine's row says each step while it does.
 */
export function NewContainerForm({
  api,
  machines,
  onMade,
  initialHost,
  compact = false,
}: {
  api: ContainerApi
  /** Every saved machine: the SSH machines a container may run on, and the one being made, whose row says its step. */
  machines: readonly SshEnvironmentSummary[]
  /**
   * Made: the new machine's id, the folder the clone landed in, and why the
   * clone did not work when it did not (the container is made all the same).
   */
  onMade?: (made: { id: string; label: string; folder: string | null; cloneFailed: string | null }) => void
  initialHost?: ContainerHost
  /**
   * Laid out for a page of a sliding menu (New chat's "+" ▸ Container ▸ New
   * container…) rather than a settings card.
   */
  compact?: boolean
}): React.JSX.Element {
  const words = copy.settings.containerMachinesSection
  const hosts = containerHosts(machines)
  const nameId = useId()
  const cloneId = useId()
  const [hostValue, setHostValue] = useState<string>(
    () => (initialHost?.kind === 'ssh' ? `ssh:${initialHost.machine}` : (hosts[0]?.value ?? 'local')), // chat-locality-allow: a container's host machine, not a chat's
  )
  const [status, setStatus] = useState<DockerStatus | null>(null)
  const [starting, setStarting] = useState(false)
  const [label, setLabel] = useState('')
  const [clone, setClone] = useState('')
  const [making, setMaking] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Asked again after a container is made: its image is built there now.
  const [asked, setAsked] = useState(0)

  useEffect(() => {
    let cancelled = false
    setStatus(null)
    void api
      .containerDockerStatus(hostOf(hostValue))
      .then((next) => {
        if (!cancelled) setStatus(next)
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setStatus({
            state: 'unreachable',
            words: error instanceof Error ? error.message : String(error),
            imageReady: false,
            canStart: null,
          })
      })
    return () => {
      cancelled = true
    }
  }, [api, hostValue, asked])

  const startDocker = async () => {
    setStarting(true)
    try {
      setStatus(await api.containerStartDocker(hostOf(hostValue)))
    } finally {
      setStarting(false)
    }
  }

  // One line on the form; the whole of it, with where and what, in the log.
  const failed = (message: string) => {
    setProblem(firstLine(message))
    publishDiagnosticSync({ level: 'warning', source: 'workspace', title: words.makeContainer, message })
  }

  const make = async () => {
    setMaking(true)
    setProblem(null)
    try {
      const made = await api.containerCreate({ host: hostOf(hostValue), label, clone: clone.trim() || null })
      if (!made.ok) {
        failed(made.message)
        return
      }
      const madeLabel = label.trim()
      // Made all the same: the line says so, and the log says why the clone did not work.
      if (made.cloneFailed) {
        const said = copy.workspace.agentComposer.containerMenu.cloneFailed(madeLabel)
        setProblem(said)
        publishDiagnosticSync({ level: 'warning', source: 'workspace', title: said, message: made.cloneFailed })
      }
      setLabel('')
      setClone('')
      setAsked((count) => count + 1)
      onMade?.({ id: made.id, label: madeLabel, folder: made.folder, cloneFailed: made.cloneFailed ?? null })
    } catch (error) {
      failed(error instanceof Error ? error.message : String(error))
    } finally {
      setMaking(false)
    }
  }

  // The new machine's own row says which step it is on.
  const step = making
    ? machines.find((machine) => machine.container && machine.label === label.trim() && machine.working)?.stateText
    : null
  const offBecause = making ? null : whyNotMake(status, label)
  const canMake = !making && offBecause === null
  // Enter in either field makes the container once it can be made, as the
  // button would. The Enter that confirms composed text is the input
  // method's, not a submit.
  const makeOnEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || !canMake) return
    event.preventDefault()
    void make()
  }

  const hostControl =
    hosts.length === 0 ? (
      <span className={compact ? 'text-meta text-[color:var(--text-muted)]' : MUTED}>{words.addAnSSHMachineWith}</span>
    ) : compact && hosts.length <= 2 ? (
      // Two places at most fit the menu's width as segments, the way the
      // custom schedule's repeat does; more than that is a dropdown.
      <SegmentedControl
        ariaLabel={words.whereTheContainerRuns}
        size="sm"
        items={hosts.map((host) => ({ ...host, disabled: making }))}
        value={hostValue}
        onChange={setHostValue}
        className="min-w-0 max-w-full [&>*]:min-w-0 [&>*]:truncate"
      />
    ) : (
      <Select
        ariaLabel={words.whereTheContainerRuns}
        items={hosts}
        value={hostValue}
        onChange={(value) => setHostValue(value)}
        disabled={making}
      />
    )
  // Docker there, beside where it runs: the working mark while it is asked,
  // Start Colima where Colima is stopped, else one word with the sentence as
  // its tooltip.
  const docker =
    hosts.length === 0 ? null : !status || starting ? (
      <WorkingMark label={starting ? words.startingColima : words.lookingForDocker} />
    ) : status.canStart === 'colima' ? (
      <Tooltip content={status.words} multiline>
        <OutlineButton size="xs" data-menu-item={compact ? 'true' : undefined} onClick={() => void startDocker()}>
          {words.startColima}
        </OutlineButton>
      </Tooltip>
    ) : (
      <Tooltip content={status.words} multiline>
        <span
          tabIndex={0}
          data-container-docker={status.state}
          className={`shrink-0 text-meta ${status.state === 'ready' ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--tone-warn)]'}`}
        >
          {dockerWord(status)}
        </span>
      </Tooltip>
    )
  const runsOn = (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0">{hostControl}</span>
      {docker}
    </span>
  )
  const nameField = (
    <Input
      id={nameId}
      value={label}
      onChange={(event) => setLabel(event.target.value)}
      onKeyDown={makeOnEnter}
      placeholder={copy.settings.containerMachinesSection.sandbox}
      size={compact ? 'sm' : 'md'}
      variant="well"
      fullWidth={compact}
      className={compact ? undefined : FIELD}
      disabled={making}
      // On a page of a menu, the name is where typing starts, and the arrow
      // keys walk from field to field as they do from row to row.
      {...(compact ? { 'data-sliding-menu-autofocus': 'true', 'data-menu-item': 'true' } : {})}
    />
  )
  const cloneField = (
    <Input
      id={cloneId}
      value={clone}
      onChange={(event) => setClone(event.target.value)}
      onKeyDown={makeOnEnter}
      placeholder={words.ownerRepoOrAddress}
      size={compact ? 'sm' : 'md'}
      variant="well"
      fullWidth={compact}
      className={compact ? 'font-mono' : `${FIELD} font-mono`}
      disabled={making}
      {...(compact ? { 'data-menu-item': 'true' } : {})}
    />
  )
  // The one line under the fields: the step while it is being made, or what went wrong.
  const said = making ? (
    <span className="inline-flex min-w-0 items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
      <WorkingMark label={words.makingTheContainer} />
      <span className="min-w-0 truncate">{step ?? words.makingTheContainer}</span>
    </span>
  ) : problem ? (
    // One line of what went wrong, wrapped rather than cut, so how to fix it is never lost.
    <span
      role="alert"
      data-container-problem=""
      className="line-clamp-3 min-w-0 break-words text-meta text-[color:var(--tone-error)]"
    >
      {problem}
    </span>
  ) : null
  // A disabled button hears no pointer, so the tooltip that says why it is off
  // listens on a span around it, and the button lets the pointer through.
  const makeButton = (
    <Tooltip content={offBecause ?? ''} suppressed={offBecause === null} multiline>
      {/* Focusable while it is off, so the keyboard reaches the reason too. */}
      <span className="inline-flex" data-container-make="" tabIndex={offBecause === null ? undefined : 0}>
        {compact ? (
          <PrimaryButton
            size="sm"
            disabled={!canMake}
            data-menu-item="true"
            className="disabled:pointer-events-none"
            onClick={() => void make()}
          >
            {words.makeContainer}
          </PrimaryButton>
        ) : (
          <OutlineButton
            size="xs"
            disabled={!canMake}
            className="disabled:pointer-events-none"
            onClick={() => void make()}
          >
            {words.makeContainer}
          </OutlineButton>
        )}
      </span>
    </Tooltip>
  )

  if (compact) {
    // A page of a sliding menu: the menu's width, so each label sits in a
    // narrow column beside its field, and the one button is the page's commit.
    const field = (name: string, control: React.ReactNode, htmlFor?: string) => (
      <div className="flex items-center gap-3">
        {htmlFor ? (
          <label htmlFor={htmlFor} className={COMPACT_LABEL}>
            {name}
          </label>
        ) : (
          <span className={COMPACT_LABEL}>{name}</span>
        )}
        <div className="min-w-0 flex-1">{control}</div>
      </div>
    )
    return (
      <div data-new-container="true" className="flex flex-col gap-2">
        {field(words.runsOn, runsOn)}
        {field(words.name, nameField, nameId)}
        {field(words.clone, cloneField, cloneId)}
        <div className="flex min-w-0 items-center justify-end gap-2">
          {said ? <span className="flex min-w-0 flex-1">{said}</span> : null}
          {makeButton}
        </div>
      </div>
    )
  }

  return (
    // One card, as every settings page draws a group: the three fields, then
    // the button that commits them at the right of the last row, with the step
    // or the problem beside it.
    <SettingCard>
      <div data-new-container="true" className="divide-y divide-[color:var(--border-subtle)]">
        <SettingsRow label={words.runsOn}>{runsOn}</SettingsRow>
        <SettingsRow label={words.name} htmlFor={nameId}>
          {nameField}
        </SettingsRow>
        <SettingsRow label={words.clone} htmlFor={cloneId}>
          {cloneField}
        </SettingsRow>
        <div className="flex min-h-control-lg min-w-0 items-center justify-end gap-3 px-3 py-2.5">
          {said ? <span className="flex min-w-0 flex-1">{said}</span> : null}
          {makeButton}
        </div>
      </div>
    </SettingCard>
  )
}

const homePath = (path: string) => path.replace(/^\/home\/node\//u, '~/')

/** What deleting a container would lose, in words: only what was looked at, and what was found. */
export function ContainerWorkWords({ work }: { work: ContainerUnpushed }): React.JSX.Element {
  if (!work.ok)
    return (
      <>
        <p>{copy.settings.containerMachinesSection.couldNotCheckForUnsavedWork(work.message)}</p>
        <p className="mt-2">{copy.settings.containerMachinesSection.deletingItRemovesItsRepositories}</p>
      </>
    )
  const found = [
    ...work.branches.map((each) => ({
      key: `b:${each.repo}:${each.branch}`,
      what: (
        <>
          {copy.settings.containerMachinesSection.branchCommitsOnNoRemote(
            <span key="branch" className="font-mono">
              {each.branch}
            </span>,
            <span key="repo" className="font-mono">
              {homePath(each.repo)}
            </span>,
            each.commits,
          )}
        </>
      ),
    })),
    ...work.dirty.map((each) => ({
      key: `d:${each.worktree}`,
      what: (
        <>
          {copy.settings.containerMachinesSection.filesChangedNotCommitted(
            <span key="worktree" className="font-mono">
              {homePath(each.worktree)}
            </span>,
            each.files,
          )}
        </>
      ),
    })),
    ...work.detached.map((each) => ({
      key: `h:${each.worktree}`,
      what: (
        <>
          {copy.settings.containerMachinesSection.commitsOnDetachedHead(
            <span key="worktree" className="font-mono">
              {homePath(each.worktree)}
            </span>,
            each.commits,
          )}
        </>
      ),
    })),
    ...work.stashes.map((each) => ({
      key: `s:${each.repo}`,
      what: (
        <>
          {copy.settings.containerMachinesSection.stashCount(
            <span key="repo" className="font-mono">
              {homePath(each.repo)}
            </span>,
            each.count,
          )}
        </>
      ),
    })),
  ]
  const chats =
    work.chatsRunning === null
      ? copy.settings.containerMachinesSection.studioCouldNotAskIts
      : work.chatsRunning > 0
        ? copy.settings.containerMachinesSection.chatsRunningInItNow(work.chatsRunning)
        : copy.settings.containerMachinesSection.noChatIsRunningIn
  return (
    <>
      {found.length > 0 ? (
        <>
          <p>{copy.settings.containerMachinesSection.thisExistsOnlyInThe}</p>
          <ul data-unpushed-work="true" className="mt-2 list-disc space-y-0.5 pl-5">
            {found.map((each) => (
              <li key={each.key}>{each.what}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>{copy.settings.containerMachinesSection.inItsRepositoriesInThe}</p>
      )}
      <p className="mt-2">{chats}</p>
      <p className="mt-2">{copy.settings.containerMachinesSection.whatStaysIsOnThis}</p>
    </>
  )
}

/**
 * Delete a container, after saying what would be lost (`ContainerWorkWords`).
 * When Docker cannot remove it (not running, the machine away), the person
 * may forget only its record. Resolves with whether it went, and why not.
 */
export async function deleteContainer(
  machine: SshEnvironmentSummary,
  api: ContainerApi,
  askFirst: ReturnType<typeof useConfirmDialog>['confirm'],
): Promise<{ deleted: boolean; message: string | null }> {
  const work = await api.containerUnpushed(machine.id).catch((error: unknown): ContainerUnpushed => ({
    ok: false,
    message: error instanceof Error ? error.message : String(error),
  }))
  const yes = await askFirst({
    title: copy.settings.containerMachinesSection.delete(machine.label),
    body: <ContainerWorkWords work={work} />,
    confirmLabel: copy.settings.containerMachinesSection.deleteContainer,
    tone: 'danger',
  })
  if (!yes) return { deleted: false, message: null }
  // A container deleted is a machine removed: main takes its chats' views and
  // what this computer keeps of them once it went.
  const forgotten = await api.sshEnvironmentForget(machine.id)
  if (forgotten.ok) return { deleted: true, message: null }
  const recordOnly = await askFirst({
    title: copy.settings.containerMachinesSection.forgetOnlySRecord(machine.label),
    body: copy.settings.containerMachinesSection.forgettingItsRecordLeavesWhatever(forgotten.message),
    confirmLabel: copy.settings.containerMachinesSection.forgetItsRecord,
    tone: 'danger',
  })
  if (!recordOnly) return { deleted: false, message: forgotten.message }
  const dropped = await api.sshEnvironmentForget(machine.id, { recordOnly: true })
  if (!dropped.ok) return { deleted: false, message: dropped.message }
  return { deleted: true, message: null }
}

/** A container's detail in Settings › Machines: where it runs, a clone, its diagnostics, and Delete. */
export function ContainerMachineDetail({
  machine,
  machines,
  api,
}: {
  machine: SshEnvironmentSummary
  machines: readonly SshEnvironmentSummary[]
  api: ContainerApi
}): React.JSX.Element | null {
  const { confirm: askFirst } = useConfirmDialog()
  const cloneId = useId()
  const [clone, setClone] = useState('')
  const [busy, setBusy] = useState<'cloning' | 'deleting' | 'rebuilding' | 'signing-in' | null>(null)
  const [said, setSaid] = useState<{ tone: 'warn' | 'good'; text: string } | null>(null)
  const [diagnostics, setDiagnostics] = useState<string | null>(null)
  // The image a container on this host gets now, to say whether this one is on it.
  const [plan, setPlan] = useState<ContainerImagePlan | null>(null)
  const container = machine.container
  const hostKey = container ? JSON.stringify(container.host) : null
  useEffect(() => {
    if (!hostKey) return
    let cancelled = false
    void api
      .containerDockerStatus(JSON.parse(hostKey) as ContainerHost)
      .then((status) => {
        if (!cancelled) setPlan(status.image ?? null)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [api, hostKey, container?.image])
  if (!container) return null
  const agentName = (cli: string) => plan?.agents.find((agent) => agent.cli === cli)?.name ?? cli
  const outdated = plan !== null && plan.tag !== container.image
  const rebuild = async () => {
    setBusy('rebuilding')
    setSaid(null)
    try {
      // Its chats stop with the old container: said, and asked, first.
      const work = await api.containerUnpushed(machine.id).catch(() => null)
      const running = work?.ok ? work.chatsRunning : null
      const yes = await askFirst({
        title: copy.settings.containerMachinesSection.rebuild(machine.label),
        body: copy.settings.containerMachinesSection.itsRepositoriesWorktreesStudioS(
          running === null
            ? copy.settings.containerMachinesSection.studioCouldNotAskIts
            : running > 0
              ? copy.settings.containerMachinesSection.chatsCurrentlyRunning(running)
              : copy.settings.containerMachinesSection.noChatIsRunningIn,
        ),
        confirmLabel: copy.settings.containerMachinesSection.rebuild2,
      })
      if (!yes) return
      const rebuilt = await api.containerRebuild(machine.id)
      setSaid(
        rebuilt.ok
          ? { tone: 'good', text: copy.settings.containerMachinesSection.isMadeAgainOnThe(machine.label) }
          : { tone: 'warn', text: rebuilt.message },
      )
    } finally {
      setBusy(null)
    }
  }
  const signIn = async (cli: string, name: string) => {
    setBusy('signing-in')
    setSaid(null)
    try {
      const signed = await api.sshSignIn(machine.id, cli)
      setSaid(
        signed.ok
          ? {
              tone: 'good',
              text: copy.settings.containerMachinesSection.signedInToEveryContainer(
                name,
                containerHostWords(container.host, machines),
              ),
            }
          : { tone: 'warn', text: signed.message },
      )
    } finally {
      setBusy(null)
    }
  }
  const cloneNow = async () => {
    setBusy('cloning')
    setSaid(null)
    try {
      const cloned = await api.containerClone(machine.id, clone)
      setSaid(
        cloned.ok
          ? { tone: 'good', text: copy.settings.containerMachinesSection.clonedInto(cloned.folder) }
          : { tone: 'warn', text: cloned.message },
      )
      if (cloned.ok) setClone('')
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="space-y-4">
      <div className="divide-y divide-[color:var(--border-subtle)]">
        <SettingsRow label={copy.settings.containerMachinesSection.runsOn}>
          <span className="text-body text-[color:var(--text-default)]">
            {containerHostWords(container.host, machines)}
          </span>
        </SettingsRow>
        <SettingsRow
          label={copy.settings.containerMachinesSection.dockerName}
          help={copy.settings.containerMachinesSection.image2(container.image)}
        >
          <span className="font-mono text-body text-[color:var(--text-default)]">{container.name}</span>
        </SettingsRow>
        {outdated ? (
          <SettingsRow
            label={copy.settings.containerMachinesSection.image}
            help={copy.settings.containerMachinesSection.theAgentsSetUpIn}
          >
            <OutlineButton size="sm" disabled={busy !== null} onClick={() => void rebuild()}>
              {busy === 'rebuilding'
                ? copy.settings.containerMachinesSection.rebuilding
                : copy.settings.containerMachinesSection.rebuild2}
            </OutlineButton>
          </SettingsRow>
        ) : null}
        <SettingsRow label={copy.settings.containerMachinesSection.signIn} stacked>
          <span data-container-sign-in="true" className="flex flex-wrap gap-2">
            {(container.agents ?? []).map((cli) => (
              <OutlineButton
                key={cli}
                size="xs"
                disabled={busy !== null || machine.state !== 'connected'}
                onClick={() => void signIn(cli, agentName(cli))}
              >
                {agentName(cli)}
              </OutlineButton>
            ))}
            <OutlineButton
              size="xs"
              disabled={busy !== null || machine.state !== 'connected'}
              onClick={() => void signIn('github', 'GitHub')}
            >
              {copy.settings.containerMachinesSection.gitHub}
            </OutlineButton>
          </span>
        </SettingsRow>
        {machine.server ? (
          <SettingsRow label={copy.settings.containerMachinesSection.studioServer}>
            <span className="font-mono text-body text-[color:var(--text-default)]">{machine.server.version}</span>
          </SettingsRow>
        ) : null}
        <SettingsRow label={copy.settings.containerMachinesSection.cloneARepository} htmlFor={cloneId}>
          <span className="flex items-center gap-2">
            <Input
              id={cloneId}
              value={clone}
              onChange={(event) => setClone(event.target.value)}
              placeholder={copy.settings.containerMachinesSection.ownerRepoOrAddress}
              size="md"
              variant="well"
              fullWidth={false}
              className={`${FIELD} font-mono`}
              disabled={busy !== null}
            />
            <OutlineButton size="sm" disabled={busy !== null || !clone.trim()} onClick={() => void cloneNow()}>
              {busy === 'cloning'
                ? copy.settings.containerMachinesSection.cloning
                : copy.settings.containerMachinesSection.clone}
            </OutlineButton>
          </span>
        </SettingsRow>
      </div>
      {said?.tone === 'warn' ? <InlineNotice tone="warn" title={said.text} /> : null}
      {said?.tone === 'good' ? <p className={MUTED}>{said.text}</p> : null}
      <div className="flex flex-wrap gap-2">
        <GhostButton
          size="sm"
          onClick={() =>
            void api
              .sshEnvironmentDiagnostics(machine.id)
              .then((result) => setDiagnostics(result.ok ? result.text : result.message))
          }
        >
          {copy.settings.containerMachinesSection.diagnostics}
        </GhostButton>
        <GhostButton
          size="sm"
          disabled={busy !== null}
          onClick={() => {
            setBusy('deleting')
            void deleteContainer(machine, api, askFirst)
              .then((outcome) => setSaid(outcome.message ? { tone: 'warn', text: outcome.message } : null))
              .finally(() => setBusy(null))
          }}
        >
          {busy === 'deleting'
            ? copy.settings.containerMachinesSection.lookingForUnpushedWork
            : copy.settings.containerMachinesSection.deleteContainer}
        </GhostButton>
      </div>
      {diagnostics ? (
        <pre className="whitespace-pre-wrap break-words rounded-md border border-[color:var(--border-subtle)] px-3 py-2 font-mono text-meta text-[color:var(--text-default)]">
          {diagnostics}
        </pre>
      ) : null}
    </div>
  )
}
