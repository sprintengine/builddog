import React, { useEffect, useState } from 'react'

import type { ContainerHost, ContainerImagePlan, ContainerUnpushed } from '../../../../shared/containers'
import type { SshEnvironmentSummary } from '../../../../shared/ssh-environments'
import { plainError } from '../../utils/plainError'
import { confirmAction } from '../actions/confirmAction'
import { useAction } from '../actions/useAction'
import { GhostButton, OutlineButton } from '../ui'
import { MachineDiagnosticsDialog } from './MachineDiagnosticsDialog'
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

const words = copy.settings.containerMachinesSection

const MUTED = 'text-body leading-5 text-[color:var(--text-muted)]'

/** "this Mac", "this PC" or "this computer", as the window's platform says. */
export function thisComputerWords(): string {
  const platform = typeof navigator === 'undefined' ? '' : navigator.platform
  return platform.startsWith('Mac') ? words.thisMac : platform.startsWith('Win') ? words.thisPC : words.thisComputer
}

/** Where a container runs, in words: "this Mac", or its SSH machine's name. */
export function containerHostWords(host: ContainerHost, machines: readonly SshEnvironmentSummary[]): string {
  if (host.kind === 'local') return thisComputerWords()
  return machines.find((machine) => machine.id === host.machine)?.label ?? words.anSSHMachineNoLongerSaved
}

const homePath = (path: string) => path.replace(/^\/home\/node\//u, '~/')

/** What deleting a container would lose, in words: only what was looked at, and what was found. */
export function ContainerWorkWords({ work }: { work: ContainerUnpushed }): React.JSX.Element {
  if (!work.ok)
    return (
      <>
        <p>{words.couldNotCheckForUnsavedWork(work.message)}</p>
        <p className="mt-2">{words.deletingItRemovesItsRepositories}</p>
      </>
    )
  const found = [
    ...work.branches.map((each) => ({
      key: `b:${each.repo}:${each.branch}`,
      what: (
        <>
          {words.branchCommitsOnNoRemote(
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
          {words.filesChangedNotCommitted(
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
          {words.commitsOnDetachedHead(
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
          {words.stashCount(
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
    work.chats === null ? words.studioCouldNotAskIts : work.chats > 0 ? words.chatsInIt(work.chats) : words.noChatIsInIt
  return (
    <>
      {found.length > 0 ? (
        <>
          <p>{words.thisExistsOnlyInThe}</p>
          <ul data-unpushed-work="true" className="mt-2 list-disc space-y-0.5 pl-5">
            {found.map((each) => (
              <li key={each.key}>{each.what}</li>
            ))}
          </ul>
        </>
      ) : (
        <p>{words.inItsRepositoriesInThe}</p>
      )}
      <p className="mt-2">{chats}</p>
      <p className="mt-2">{work.loginFiles ? words.onlySignInsStay : words.whatStaysIsOnThis}</p>
    </>
  )
}

/**
 * Delete a container, after saying what would be lost (`ContainerWorkWords`).
 * When Docker cannot remove it (not running, the machine away), the person
 * may forget only its record. Resolves with whether it went; a failure has
 * been said by then.
 */
export async function deleteContainer(machine: SshEnvironmentSummary, api: ContainerApi): Promise<boolean> {
  const work = await api.containerUnpushed(machine.id).catch((error: unknown): ContainerUnpushed => ({
    ok: false,
    message: plainError(error).text,
  }))
  // A container deleted is a machine removed: main takes its chats' views and
  // what this computer keeps of them once it went.
  let refused = ''
  const deleted = await confirmAction({
    title: words.delete(machine.label),
    body: <ContainerWorkWords work={work} />,
    confirmLabel: words.deleteContainer,
    pendingLabel: words.deleting,
    failed: words.couldNotDelete(machine.label),
    act: async () => {
      const answer = await api.sshEnvironmentForget(machine.id)
      if (!answer.ok) refused = answer.message
    },
  })
  if (!deleted || !refused) return deleted
  return confirmAction({
    title: words.forgetOnlySRecord(machine.label),
    body: words.forgettingItsRecordLeavesWhatever(refused),
    confirmLabel: words.forgetItsRecord,
    pendingLabel: words.forgetting,
    failed: words.couldNotForget(machine.label),
    act: () => api.sshEnvironmentForget(machine.id, { recordOnly: true }),
  })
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
  const action = useAction()
  const [signedIn, setSignedIn] = useState<string | null>(null)
  const [diagnosing, setDiagnosing] = useState(false)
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
  const signIn = (cli: string, name: string) => {
    setSignedIn(null)
    void action.run({
      key: `sign-in:${cli}`,
      failed: words.couldNotSignIn(name),
      act: () => api.sshSignIn(machine.id, cli),
      done: () => setSignedIn(words.signedIn(name)),
    })
  }
  const away = machine.state !== 'connected'
  const deleting = action.busy('delete')
  return (
    <div className="space-y-4">
      <div className="divide-y divide-[color:var(--border-subtle)]">
        <SettingsRow label={words.runsOn}>
          <span className="text-body text-[color:var(--text-default)]">
            {containerHostWords(container.host, machines)}
          </span>
        </SettingsRow>
        <SettingsRow label={words.dockerName} help={words.image2(container.image)}>
          <span className="font-mono text-body text-[color:var(--text-default)]">{container.name}</span>
        </SettingsRow>
        <SettingsRow label={words.signIn} help={away ? words.connectFirst : undefined} stacked>
          <span data-container-sign-in="true" className="flex flex-wrap gap-2">
            {(container.agents ?? []).map((cli) => (
              <OutlineButton
                key={cli}
                size="xs"
                busy={action.busy(`sign-in:${cli}`)}
                disabled={action.busy() || away}
                onClick={() => signIn(cli, agentName(cli))}
              >
                {agentName(cli)}
              </OutlineButton>
            ))}
            <OutlineButton
              size="xs"
              busy={action.busy('sign-in:github')}
              disabled={action.busy() || away}
              onClick={() => signIn('github', 'GitHub')}
            >
              {words.gitHub}
            </OutlineButton>
          </span>
        </SettingsRow>
        {machine.server ? (
          <SettingsRow label={words.studioServer}>
            <span className="font-mono text-body text-[color:var(--text-default)]">{machine.server.version}</span>
          </SettingsRow>
        ) : null}
      </div>
      {signedIn ? (
        <p role="status" className={MUTED}>
          {signedIn}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <GhostButton size="sm" onClick={() => setDiagnosing(true)}>
          {words.diagnostics}
        </GhostButton>
        <GhostButton
          size="sm"
          tone="danger"
          busy={deleting}
          disabled={action.busy()}
          onClick={() =>
            void action.run({
              key: 'delete',
              failed: words.couldNotDelete(machine.label),
              act: () => deleteContainer(machine, api),
            })
          }
        >
          {deleting ? words.lookingForUnpushedWork : words.deleteContainer}
        </GhostButton>
      </div>
      {diagnosing ? (
        <MachineDiagnosticsDialog machine={machine} api={api} onClose={() => setDiagnosing(false)} />
      ) : null}
    </div>
  )
}
