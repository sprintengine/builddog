import React, { useCallback, useEffect, useId, useRef, useState } from 'react'

import type { SshEnvironmentSettings, SshEnvironmentSummary, SshPaneTraffic } from '../../../../shared/ssh-environments'
import {
  Field,
  GhostButton,
  GroupHeader,
  InlineNotice,
  Input,
  MENU_LIST_CLASS,
  MenuOption,
  Popover,
  PrimaryButton,
  Select,
  type OverflowMenuItem,
} from '../ui'
import { Disclosure } from '../ui/Disclosure'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '../ui/Modal'
import { deleteContainer, type ContainerApi } from './ContainerMachinesSection'
import { MachineGhRow } from './MachineGhRow'
import { SettingsRow, SettingToggle } from './SettingsAtoms'
import { isImeKey } from '../../utils/imeKey'
import { copy } from '../../../../shared/copy'
import { plainError, type PlainError } from '../../utils/plainError'
import { orThrow, reportDone, reportFailure } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { WaitingLine } from '../actions/StateRows'
import { useAction, type Actions } from '../actions/useAction'
import { MachineDiagnosticsDialog } from './MachineDiagnosticsDialog'

// An SSH machine's parts of Settings › Machines: its row's own
// actions, its detail, and the dialog that adds one. The row itself is the
// machine list's (`MachinesSettingsTab`), as every machine's is. One field adds
// a machine: a host from the SSH config, picked from the list under the field,
// or any host, with a user name and a port when the config does not give them.

type Api = Pick<
  Window['api'],
  | 'sshEnvironmentsList'
  | 'sshEnvironmentResolve'
  | 'sshEnvironmentSuggestions'
  | 'sshEnvironmentAdd'
  | 'sshEnvironmentUpdate'
  | 'sshSignIn'
  | 'sshEnvironmentConnect'
  | 'sshEnvironmentDisconnect'
  | 'sshEnvironmentStopServer'
  | 'sshEnvironmentUpgradeServer'
  | 'sshEnvironmentForget'
  | 'sshEnvironmentDiagnostics'
  | 'onSshEnvironmentsChanged'
>

const words = copy.settings.sshMachinesSection

const PANE_TRAFFIC_ITEMS: Array<{ value: SshPaneTraffic; label: string }> = [
  { value: 'all', label: words.everythingThroughTheMachine },
  { value: 'loopback', label: words.onlyItsLocalhost },
  { value: 'off', label: words.nothingTabsUseThisComputer },
]

const ROW_FIELD = 'w-60 max-w-full font-mono'
const MUTED = 'text-body leading-5 text-[color:var(--text-muted)]'

/** The machine list, kept current from main's pushes. */
export function useSshMachines(api: Api | null = window.api): {
  machines: SshEnvironmentSummary[]
  /** Why the list could not be read. The last one read stays, so no machine looks as if it were gone. */
  error: PlainError | null
  reload: () => Promise<void>
} {
  const [machines, setMachines] = useState<SshEnvironmentSummary[]>([])
  const [error, setError] = useState<PlainError | null>(null)
  const reload = useCallback(async () => {
    if (typeof api?.sshEnvironmentsList !== 'function') return
    try {
      const listed = await api.sshEnvironmentsList()
      setMachines(Array.isArray(listed) ? listed : [])
      setError(null)
    } catch (failure) {
      setError(plainError(failure))
    }
  }, [api])
  useEffect(() => {
    void reload()
    const off =
      typeof api?.onSshEnvironmentsChanged === 'function' ? api.onSshEnvironmentsChanged(() => void reload()) : null
    return typeof off === 'function' ? off : undefined
  }, [api, reload])
  return { machines, error, reload }
}

/** Where `ssh -G` said a machine is reached, as `user@host:port`, with the jump host when there is one. */
export function sshAddress(resolved: NonNullable<SshEnvironmentSummary['resolved']>): string {
  return words.addressVia(`${resolved.user}@${resolved.hostname}:${resolved.port}`, resolved.proxyJump)
}

/**
 * What only an SSH machine offers in its row's More menu about its
 * connection: Disconnect while connected, and Update for a server this app
 * may replace, Retry update for one whose update did not start. Connect,
 * Retry and Sign in are the machine list's own action, the same for every
 * machine, and stay on the row.
 */
export function sshMachineMenuItems(
  machine: SshEnvironmentSummary,
  api: Api,
  action: Pick<Actions, 'run'>,
): OverflowMenuItem[] {
  if (machine.state === 'connected')
    return [
      {
        id: 'disconnect',
        label: words.disconnect2,
        onSelect: () =>
          void action.run({
            key: machine.id,
            failed: words.couldNotDisconnect(machine.label),
            act: () => api.sshEnvironmentDisconnect(machine.id),
          }),
      },
    ]
  // This app's own update of its server did not start (the row says why):
  // trying it again is the person's call, and needs no warning about others.
  if (machine.action === 'retry-update')
    return [
      {
        id: 'retry-update',
        label: words.retryUpdate,
        onSelect: () =>
          void action.run({
            key: machine.id,
            failed: words.couldNotUpdate(machine.label),
            act: () => api.sshEnvironmentUpgradeServer(machine.id),
          }),
      },
    ]
  if (machine.action === 'upgrade')
    return [
      {
        id: 'update-server',
        label: words.updateTheServer,
        onSelect: () =>
          void confirmAction({
            title: words.updateTheStudioServerOn(machine.label),
            body: words.itWasStartedOutsideThis,
            confirmLabel: words.updateIt,
            pendingLabel: words.updating,
            tone: 'default',
            failed: words.couldNotUpdate(machine.label),
            act: () => api.sshEnvironmentUpgradeServer(machine.id),
          }),
      },
    ]
  return []
}

/**
 * Forgets a machine once the person said so. Containers that this app made on
 * it would be stranded, so each is deleted first as a container is, or, the
 * machine being gone, only their records are dropped, as the person says.
 */
async function forgetSshMachine(
  machine: SshEnvironmentSummary,
  machines: readonly SshEnvironmentSummary[],
  api: Api & ContainerApi,
): Promise<void> {
  const pendingLabel = words.forgetting
  const failed = words.couldNotForget(machine.label)
  // A machine forgotten takes its chats' views from the windows, and what
  // each keeps of them: main records it once it went.
  const holding: { containers: string[]; message: string } = { containers: [], message: '' }
  const asked = await confirmAction({
    title: words.forget(machine.label),
    body: words.itsChatsStayOnThe,
    confirmLabel: words.forget2,
    pendingLabel,
    failed,
    act: async () => {
      const answer = await api.sshEnvironmentForget(machine.id)
      if (answer.ok || !answer.containers?.length) return answer
      // Not a failure: there is more to ask before it can go.
      Object.assign(holding, { containers: answer.containers, message: answer.message })
      return undefined
    },
  })
  if (!asked || holding.containers.length === 0) return
  const remove = await confirmAction({
    title: words.deleteTheContainersOnFirst(machine.label),
    body: words.eachIsShownWithWhat(holding.message),
    confirmLabel: words.deleteThemThenForget,
    pendingLabel,
    failed,
    act: async () => undefined,
  })
  if (remove) {
    for (const id of holding.containers) {
      const hosted = machines.find((each) => each.id === id)
      if (hosted && !(await deleteContainer(hosted, api))) return
    }
    await api
      .sshEnvironmentForget(machine.id)
      .then(orThrow)
      .catch((error: unknown) => reportFailure(failed, error))
    return
  }
  await confirmAction({
    title: words.forgetSContainerRecordsOnly(machine.label),
    body: words.theContainersStayOnUntracked(machine.label),
    confirmLabel: words.forgetTheRecords,
    pendingLabel,
    failed,
    act: () => api.sshEnvironmentForget(machine.id, { containers: 'forget-records' }),
  })
}

/**
 * Everything an SSH machine's More menu holds: its connection's items, then
 * Diagnostics, Stop the server for one this app started, and Forget. A
 * container's menu keeps only the connection's items, since its own detail
 * deletes it. `dialogs` is the diagnostics dialog, which the page renders.
 */
export function useSshMachineMenu(
  api: (Api & ContainerApi) | null,
  machines: readonly SshEnvironmentSummary[],
): { itemsFor: (machine: SshEnvironmentSummary) => OverflowMenuItem[]; dialogs: React.ReactNode } {
  const action = useAction()
  const [diagnosed, setDiagnosed] = useState<SshEnvironmentSummary | null>(null)
  const itemsFor = (machine: SshEnvironmentSummary): OverflowMenuItem[] => {
    if (!api) return []
    const connection = sshMachineMenuItems(machine, api, action)
    if (machine.container) return connection
    return [
      ...connection,
      { id: 'diagnostics', label: words.diagnostics, onSelect: () => setDiagnosed(machine) },
      ...(machine.server?.origin === 'bootstrap'
        ? [
            {
              id: 'stop-server',
              label: words.stopTheServer,
              onSelect: () =>
                void confirmAction({
                  title: words.stopTheStudioServerOn(machine.label),
                  body: words.runningChatsGetAMinute,
                  confirmLabel: words.stopIt,
                  pendingLabel: words.stopping,
                  failed: words.couldNotStop(machine.label),
                  act: () => api.sshEnvironmentStopServer(machine.id),
                }),
            },
          ]
        : []),
      { kind: 'separator', id: 'forget-separator' },
      {
        id: 'forget',
        label: words.forget2,
        destructive: true,
        onSelect: () => void forgetSshMachine(machine, machines, api),
      },
    ]
  }
  const dialogs =
    api && diagnosed ? (
      <MachineDiagnosticsDialog machine={diagnosed} api={api} onClose={() => setDiagnosed(null)} />
    ) : null
  return { itemsFor, dialogs }
}

export function SshMachineDetail({ machine, api }: { machine: SshEnvironmentSummary; api: Api }): React.JSX.Element {
  const installId = useId()
  const advancedId = useId()
  const [installDir, setInstallDir] = useState(machine.settings.installDir ?? '')
  const [advanced, setAdvanced] = useState(false)
  // Signed in to GitHub from this row. What the machine last said comes from its last connect, before that.
  const [signedIn, setSignedIn] = useState(false)
  const action = useAction()
  const write = (patch: Partial<SshEnvironmentSettings>) =>
    void action.run({
      key: Object.keys(patch).join(),
      failed: words.couldNotChange(machine.label),
      act: () => api.sshEnvironmentUpdate(machine.id, patch),
    })
  return (
    <div className="space-y-3">
      {/* Facts its last connect found that change what the person can expect
          of it, such as a login that ends every process on log-out. */}
      {machine.notes.map((note) => (
        <p key={note} className={MUTED}>
          {note}
        </p>
      ))}
      <div className="divide-y divide-[color:var(--border-subtle)]">
        {/* The machine's GitHub CLI, as its last connect found it: its chats
            open pull requests with it. Asked again on the next connect. */}
        {machine.gh ? (
          <MachineGhRow
            layout="setting"
            status={signedIn ? { ...machine.gh, signedIn: true } : machine.gh}
            machine={{ kind: 'ssh', os: machine.gh.os }}
            machineLabel={machine.label}
            signIn={
              machine.state === 'connected'
                ? {
                    busy: action.busy('sign-in-github'),
                    onPress: () =>
                      void action.run({
                        key: 'sign-in-github',
                        failed: copy.settings.machineGhRow.couldNotSignIn(machine.label),
                        act: () => api.sshSignIn(machine.id, 'github'),
                        done: () => {
                          setSignedIn(true)
                          reportDone(copy.settings.machineGhRow.signedInOn(machine.label))
                        },
                      }),
                  }
                : undefined
            }
          />
        ) : null}
        <SettingToggle
          label={words.keepTheServerRunning}
          enabled={machine.settings.keepRunning}
          disabled={action.busy('keepRunning')}
          onChange={(keepRunning) => write({ keepRunning })}
        />
      </div>
      {/* The settings few people change, folded away until asked for. */}
      <div>
        <GroupHeader title={words.advanced} expanded={advanced} onExpandedChange={setAdvanced} controls={advancedId} />
        <Disclosure open={advanced} id={advancedId} className="divide-y divide-[color:var(--border-subtle)]">
          <SettingsRow label={words.browserTabsNetwork}>
            <Select
              ariaLabel={words.browserTabTrafficThrough(machine.label)}
              items={PANE_TRAFFIC_ITEMS}
              value={machine.settings.paneTraffic}
              disabled={action.busy('paneTraffic')}
              onChange={(paneTraffic) => write({ paneTraffic })}
            />
          </SettingsRow>
          <SettingToggle
            label={words.downloadNodeJsOnThe}
            enabled={machine.settings.remoteDownload}
            disabled={action.busy('remoteDownload')}
            onChange={(remoteDownload) => write({ remoteDownload })}
          />
          <SettingsRow label={words.installDirectory} help={words.onlyForANoexecHome} htmlFor={installId}>
            <Input
              id={installId}
              value={installDir}
              onChange={(event) => setInstallDir(event.target.value)}
              onBlur={() => {
                const next = installDir.trim() || null
                // Leaving the field with nothing changed is not a write.
                if (next !== machine.settings.installDir) write({ installDir: next })
              }}
              placeholder={words.localShareBuilddogStudio}
              size="md"
              fullWidth={false}
              className={ROW_FIELD}
            />
          </SettingsRow>
        </Disclosure>
      </div>
    </div>
  )
}

/** How many of the SSH config's hosts the list shows at once: few enough that the fields under it stay in view. */
const SHOWN_SUGGESTIONS = 4

/**
 * The destination that `ssh` is given: the host, with the user name and the
 * port in front of and after it when they were typed. A host typed with its
 * own `user@` or `:port` keeps them unless the fields say otherwise.
 */
export function sshDestination(host: string, user: string, port: string): string {
  let destination = host.trim()
  const name = user.trim()
  const number = port.trim()
  if (name) destination = `${name}@${destination.replace(/^[^@]*@/u, '')}`
  if (number) destination = `${destination.replace(/:\d+$/u, '')}:${number}`
  return destination
}

/**
 * The dialog that adds an SSH machine: one field for the host, with the hosts
 * of the SSH config listed under it as it is typed in, and a user name and a
 * port for a host that the config does not describe. One button checks the
 * host with `ssh -G`, saves it, and connects to it. The dialog stays through
 * the connect, saying the step that it is at, and closes once the machine
 * answers: what goes wrong is said here, beside the fields that it is about.
 */
export function AddSshMachineDialog({
  api,
  open,
  onClose,
}: {
  api: Api
  open: boolean
  onClose: () => void
}): React.JSX.Element {
  const titleId = useId()
  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} size="standard">
      <ModalHeader
        title={words.addAnSSHMachine}
        subtitle={words.theFirstConnectionInstalls}
        titleId={titleId}
        onClose={onClose}
      />
      <AddSshMachineForm api={api} onClose={onClose} />
    </Modal>
  )
}

function AddSshMachineForm({ api, onClose }: { api: Api; onClose: () => void }): React.JSX.Element {
  const formId = useId()
  const hostId = useId()
  const userId = useId()
  const portId = useId()
  // The machine once it is saved: a connect that fails leaves it here, so that
  // trying again connects to it and never adds a second one.
  const saved = useRef<{ id: string; destination: string } | null>(null)
  const [savedId, setSavedId] = useState<string | null>(null)
  const { machines } = useSshMachines(api)
  const step = machines.find((machine) => machine.id === savedId)
  const closed = useRef(false)
  useEffect(() => {
    closed.current = false
    return () => {
      closed.current = true
    }
  }, [])
  const listId = useId()
  const [host, setHost] = useState('')
  const [user, setUser] = useState('')
  const [port, setPort] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<PlainError | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  // Where `ssh -G` says each listed host is, asked once per host as it is shown.
  const [addresses, setAddresses] = useState<Readonly<Record<string, string | null>>>({})
  const [listOpen, setListOpen] = useState(false)
  const [active, setActive] = useState(-1)

  useEffect(() => {
    void api
      .sshEnvironmentSuggestions()
      .then(setSuggestions)
      .catch(() => undefined)
  }, [api])

  const typed = host.trim().toLowerCase()
  const matching = suggestions.filter((name) => name.toLowerCase().includes(typed) && name.toLowerCase() !== typed)
  const matches = matching.slice(0, SHOWN_SUGGESTIONS)
  const showList = listOpen && matches.length > 0 && !busy

  // The address beside each host shown, asked of `ssh -G` without holding the
  // list up: a host shows by its name alone until its answer comes.
  const shownKey = showList ? matches.join('\n') : ''
  useEffect(() => {
    if (!shownKey) return
    for (const name of shownKey.split('\n')) {
      if (name in addresses) continue
      setAddresses((known) => ({ ...known, [name]: null }))
      void api
        .sshEnvironmentResolve(name)
        .then((resolved) => {
          if (resolved.ok) setAddresses((known) => ({ ...known, [name]: sshAddress(resolved.resolved) }))
        })
        .catch(() => undefined)
    }
    // An answer is kept however late it comes, since its host is not asked again.
    // `addresses` is read to skip the hosts already asked, not to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, shownKey])

  const pick = (name: string) => {
    setHost(name)
    setListOpen(false)
    setActive(-1)
    setError(null)
  }

  const add = async () => {
    if (!host.trim() || busy) return
    if (port.trim() && !/^\d{1,5}$/u.test(port.trim())) {
      setError({ text: words.thePortIsANumber })
      return
    }
    const destination = sshDestination(host, user, port)
    setBusy(true)
    setError(null)
    setListOpen(false)
    let name = destination
    try {
      // Another host than the one that did not answer: the first is not one they meant to keep.
      if (saved.current && saved.current.destination !== destination) {
        await api.sshEnvironmentForget(saved.current.id)
        saved.current = null
      }
      if (!saved.current) {
        // Saving checks the host with `ssh -G` first and says why when it cannot be reached that way.
        const added = orThrow(await api.sshEnvironmentAdd({ destination })) as { ok: true; id?: string }
        if (!added.id) return onClose()
        saved.current = { id: added.id, destination }
        setSavedId(added.id)
      }
      name = saved.current.destination
      // The person's own press, so ssh may ask them (a new host key, a password) in this app's dialogs.
      orThrow(await api.sshEnvironmentConnect(saved.current.id))
      reportDone(words.isConnected(name))
      if (!closed.current) onClose()
    } catch (thrown) {
      // Closed while it connected: the row says how it stands, and the toast why.
      if (closed.current) return reportFailure(words.couldNotConnect(name), thrown)
      setError(plainError(thrown))
    } finally {
      setBusy(false)
    }
  }

  const optionId = (index: number) => `${listId}-${index}`
  const onHostKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(event)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (matches.length === 0) return
      event.preventDefault()
      setListOpen(true)
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((index) => (index + step + matches.length + (index < 0 && step < 0 ? 1 : 0)) % matches.length)
      return
    }
    if (event.key === 'Enter' && showList && active >= 0 && matches[active]) {
      event.preventDefault()
      pick(matches[active]!)
    }
  }

  const failedToConnect = error !== null && savedId !== null
  return (
    <>
      <ModalBody>
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            void add()
          }}
        >
          <Field label={words.sshHostOrAlias} htmlFor={hostId} help={words.hostHelp}>
            <Popover
              open={showList}
              onOpenChange={setListOpen}
              ariaLabel={words.hostsFromYourSSHConfig}
              popupRole="listbox"
              className="w-full"
              surfaceClassName={`${MENU_LIST_CLASS} min-w-[var(--popover-trigger-width)] max-w-[var(--popover-trigger-width)]`}
              renderTrigger={({ ref, triggerProps }) => (
                <Input
                  ref={ref as unknown as React.Ref<HTMLInputElement>}
                  role="combobox"
                  id={hostId}
                  aria-label={words.sshHostOrAlias}
                  disabled={busy}
                  aria-autocomplete="list"
                  aria-expanded={triggerProps['aria-expanded']}
                  aria-controls={triggerProps['aria-controls']}
                  aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
                  placeholder={words.hostExample}
                  value={host}
                  autoFocus
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="off"
                  size="md"
                  // Opened by typing, the arrow keys or a click, not by the focus the dialog gives it as it opens.
                  onClick={() => setListOpen(true)}
                  onBlur={() => setListOpen(false)}
                  onChange={(event) => {
                    setHost(event.target.value)
                    setListOpen(true)
                    setActive(-1)
                    setError(null)
                  }}
                  onKeyDown={onHostKeyDown}
                />
              )}
            >
              {matches.map((name, index) => (
                <MenuOption
                  key={name}
                  id={optionId(index)}
                  role="option"
                  tabIndex={-1}
                  selected={index === active}
                  // The field keeps focus: a press on a row picks it without blurring the field.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(name)}
                >
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0">{name}</span>
                    {addresses[name] ? (
                      <span className="min-w-0 truncate text-[color:var(--text-muted)]">{addresses[name]}</span>
                    ) : null}
                  </span>
                </MenuOption>
              ))}
              {matching.length > matches.length ? (
                <p className="px-2 py-1 text-meta text-[color:var(--text-muted)]">
                  {words.moreHosts(matching.length - matches.length)}
                </p>
              ) : null}
            </Popover>
          </Field>
          <div className="flex gap-3">
            <Field label={words.username} htmlFor={userId} help={words.usernameHelp} className="min-w-0 flex-1">
              <Input
                id={userId}
                value={user}
                disabled={busy}
                spellCheck={false}
                autoComplete="off"
                autoCapitalize="off"
                size="md"
                onChange={(event) => {
                  setUser(event.target.value)
                  setError(null)
                }}
              />
            </Field>
            <Field label={words.port} htmlFor={portId} help={words.portHelp} className="w-32 shrink-0">
              <Input
                id={portId}
                placeholder="22"
                value={port}
                disabled={busy}
                inputMode="numeric"
                autoComplete="off"
                size="md"
                onChange={(event) => {
                  setPort(event.target.value)
                  setError(null)
                }}
              />
            </Field>
          </div>
          {error ? (
            <InlineNotice
              noAction="control-beside"
              tone="error"
              title={failedToConnect ? words.couldNotConnect(host.trim()) : error.text}
              {...(failedToConnect ? { hint: error.text } : {})}
              {...(error.detail ? { detail: error.detail } : {})}
            />
          ) : null}
          {busy ? (
            <WaitingLine label={step?.working ? step.stateText : savedId ? words.connecting : words.checkingTheHost} />
          ) : null}
        </form>
      </ModalBody>
      <ModalFooter>
        <GhostButton size="md" onClick={onClose}>
          {busy || failedToConnect ? words.close : words.cancel}
        </GhostButton>
        <PrimaryButton type="submit" form={formId} size="md" disabled={busy || !host.trim()} busy={busy}>
          {busy ? (savedId ? words.connecting : words.adding) : failedToConnect ? words.tryAgain : words.addMachine}
        </PrimaryButton>
      </ModalFooter>
    </>
  )
}
