import React, { useEffect, useState } from 'react'

import type { ContainerHost, ContainerImagePlan, ContainerUnpushed } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { GhostButton, InlineNotice, OutlineButton, useConfirmDialog } from '../ui'
import { SettingsRow } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Containers in Settings › Machines (docs/design/container-chats.md). A
// container that a person made by hand, before containers were made only for
// chats, is still a machine: its row is the machine list's, as an SSH
// machine's is. Its detail says where it runs, offers its sign-ins and
// diagnostics, and Delete, which first says what exists only in it. Nothing
// makes one or changes one any more.

export type ContainerApi = Pick<
  Window['api'],
  'containerDockerStatus' | 'containerUnpushed' | 'sshSignIn' | 'sshEnvironmentForget' | 'sshEnvironmentDiagnostics'
>

const MUTED = 'text-body leading-5 text-[color:var(--text-muted)]'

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

/** A container's detail in Settings › Machines: where it runs, its sign-ins, its diagnostics, and Delete. */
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
  const [busy, setBusy] = useState<'deleting' | 'signing-in' | null>(null)
  const [said, setSaid] = useState<{ tone: 'warn' | 'good'; text: string } | null>(null)
  const [diagnostics, setDiagnostics] = useState<string | null>(null)
  // The image a container on this host gets now, for its agents' names.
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
