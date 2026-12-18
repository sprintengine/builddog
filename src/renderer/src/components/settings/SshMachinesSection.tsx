import React, { useCallback, useEffect, useId, useState } from 'react'

import type { SshEnvironmentSettings, SshEnvironmentSummary, SshPaneTraffic } from '../../../../shared/ssh-environments'
import {
  CopyGlyphButton,
  GroupHeader,
  InlineNotice,
  Input,
  MENU_LIST_CLASS,
  MenuOption,
  Popover,
  PrimaryButton,
  Select,
  useConfirmDialog,
  type OverflowMenuItem,
} from '../ui'
import { Modal, ModalBody, ModalHeader } from '../ui/Modal'
import { deleteContainer, type ContainerApi } from './ContainerMachinesSection'
import { MachineGhRow } from './MachineGhRow'
import { SettingsRow, SettingToggle } from './SettingsAtoms'
import { showToast } from '../../store/toastStore'
import { isImeKey } from '../../utils/imeKey'
import { copy } from '../../../../shared/copy'

// An SSH machine's parts of Settings › Machines (phase 8): its row's own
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
  | 'sshEnvironmentConnect'
  | 'sshEnvironmentDisconnect'
  | 'sshEnvironmentStopServer'
  | 'sshEnvironmentUpgradeServer'
  | 'sshEnvironmentForget'
  | 'sshEnvironmentDiagnostics'
  | 'onSshEnvironmentsChanged'
>

const PANE_TRAFFIC_ITEMS: Array<{ value: SshPaneTraffic; label: string }> = [
  { value: 'all', label: copy.settings.sshMachinesSection.everythingThroughTheMachine },
  { value: 'loopback', label: copy.settings.sshMachinesSection.onlyItsLocalhost },
  { value: 'off', label: copy.settings.sshMachinesSection.nothingTabsUseThisComputer },
]

const ROW_FIELD = 'w-60 max-w-full font-mono'
const MUTED = 'text-body leading-5 text-[color:var(--text-muted)]'

/** The machine list, kept current from main's pushes. */
export function useSshMachines(api: Api | null = window.api): {
  machines: SshEnvironmentSummary[]
  reload: () => Promise<void>
} {
  const [machines, setMachines] = useState<SshEnvironmentSummary[]>([])
  const reload = useCallback(async () => {
    if (typeof api?.sshEnvironmentsList !== 'function') return
    const listed = await api.sshEnvironmentsList().catch(() => [])
    setMachines(Array.isArray(listed) ? listed : [])
  }, [api])
  useEffect(() => {
    void reload()
    const off =
      typeof api?.onSshEnvironmentsChanged === 'function' ? api.onSshEnvironmentsChanged(() => void reload()) : null
    return typeof off === 'function' ? off : undefined
  }, [api, reload])
  return { machines, reload }
}

/** Where `ssh -G` said a machine is reached, as `user@host:port`, with the jump host when there is one. */
export function sshAddress(resolved: NonNullable<SshEnvironmentSummary['resolved']>): string {
  return copy.settings.sshMachinesSection.addressVia(
    `${resolved.user}@${resolved.hostname}:${resolved.port}`,
    resolved.proxyJump,
  )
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
  confirmDialog: ReturnType<typeof useConfirmDialog>['confirm'],
): OverflowMenuItem[] {
  const words = copy.settings.sshMachinesSection
  if (machine.state === 'connected')
    return [
      {
        id: 'disconnect',
        label: words.disconnect2,
        onSelect: () => void api.sshEnvironmentDisconnect(machine.id),
      },
    ]
  // This app's own update of its server did not start (the row says why):
  // trying it again is the person's call, and needs no warning about others.
  if (machine.action === 'retry-update')
    return [
      {
        id: 'retry-update',
        label: words.retryUpdate,
        onSelect: () => void api.sshEnvironmentUpgradeServer(machine.id),
      },
    ]
  if (machine.action === 'upgrade')
    return [
      {
        id: 'update-server',
        label: words.updateTheServer,
        onSelect: () =>
          void confirmDialog({
            title: words.updateTheStudioServerOn(machine.label),
            body: words.itWasStartedOutsideThis,
            confirmLabel: words.updateIt,
          }).then((yes) => (yes ? api.sshEnvironmentUpgradeServer(machine.id) : undefined)),
      },
    ]
  return []
}

/**
 * Forgets a machine once the person said so. Containers that this app made on
 * it would be stranded, so each is deleted first as a container is, or, the
 * machine being gone, only their records are dropped, as the person says.
 * Resolves to what went wrong, in words, or null.
 */
async function forgetSshMachine(
  machine: SshEnvironmentSummary,
  machines: readonly SshEnvironmentSummary[],
  api: Api & ContainerApi,
  confirmDialog: ReturnType<typeof useConfirmDialog>['confirm'],
): Promise<string | null> {
  const words = copy.settings.sshMachinesSection
  const yes = await confirmDialog({
    title: words.forget(machine.label),
    body: words.itsChatsStayOnThe,
    confirmLabel: words.forget2,
    tone: 'danger',
  })
  if (!yes) return null
  // A machine forgotten takes its chats' views from the windows, and what
  // each keeps of them: main records it once it went.
  const forgotten = await api.sshEnvironmentForget(machine.id)
  if (forgotten.ok) return null
  if (!forgotten.containers?.length) return forgotten.message
  const remove = await confirmDialog({
    title: words.deleteTheContainersOnFirst(machine.label),
    body: words.eachIsShownWithWhat(forgotten.message),
    confirmLabel: words.deleteThemThenForget,
    tone: 'danger',
  })
  if (remove) {
    for (const id of forgotten.containers) {
      const hosted = machines.find((each) => each.id === id)
      if (!hosted) continue
      const outcome = await deleteContainer(hosted, api, confirmDialog)
      if (!outcome.deleted) return outcome.message
    }
    const after = await api.sshEnvironmentForget(machine.id)
    return after.ok ? null : after.message
  }
  const recordsOnly = await confirmDialog({
    title: words.forgetSContainerRecordsOnly(machine.label),
    body: words.theContainersStayOnUntracked(machine.label),
    confirmLabel: words.forgetTheRecords,
    tone: 'danger',
  })
  if (!recordsOnly) return null
  const dropped = await api.sshEnvironmentForget(machine.id, { containers: 'forget-records' })
  return dropped.ok ? null : dropped.message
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
  const { confirm: confirmDialog } = useConfirmDialog()
  const [diagnosed, setDiagnosed] = useState<SshEnvironmentSummary | null>(null)
  const words = copy.settings.sshMachinesSection
  const report = (message: string | null) => {
    if (message) showToast({ tone: 'error', title: message })
  }
  const itemsFor = (machine: SshEnvironmentSummary): OverflowMenuItem[] => {
    if (!api) return []
    const connection = sshMachineMenuItems(machine, api, confirmDialog)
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
                void confirmDialog({
                  title: words.stopTheStudioServerOn(machine.label),
                  body: words.runningChatsGetAMinute,
                  confirmLabel: words.stopIt,
                  tone: 'danger',
                }).then((yes) => (yes ? api.sshEnvironmentStopServer(machine.id) : undefined)),
            },
          ]
        : []),
      { kind: 'separator', id: 'forget-separator' },
      {
        id: 'forget',
        label: words.forget2,
        destructive: true,
        onSelect: () =>
          void forgetSshMachine(machine, machines, api, confirmDialog).then(report, (error: unknown) =>
            report(error instanceof Error ? error.message : String(error)),
          ),
      },
    ]
  }
  const dialogs =
    api && diagnosed ? <SshDiagnosticsDialog machine={diagnosed} api={api} onClose={() => setDiagnosed(null)} /> : null
  return { itemsFor, dialogs }
}

/** A machine's diagnostics, redacted for copying: read when the dialog opens. */
function SshDiagnosticsDialog({
  machine,
  api,
  onClose,
}: {
  machine: SshEnvironmentSummary
  api: Api
  onClose: () => void
}): React.JSX.Element {
  const titleId = useId()
  const [result, setResult] = useState<{ ok: true; text: string } | { ok: false; message: string } | null>(null)
  useEffect(() => {
    let current = true
    void api
      .sshEnvironmentDiagnostics(machine.id)
      .then(
        (read) => read,
        (error: unknown) => ({ ok: false as const, message: error instanceof Error ? error.message : String(error) }),
      )
      .then((read) => {
        if (current) setResult(read)
      })
    return () => {
      current = false
    }
  }, [api, machine.id])
  return (
    <Modal open onClose={onClose} labelledBy={titleId} size="wide">
      <ModalHeader
        title={copy.settings.sshMachinesSection.diagnosticsFor(machine.label)}
        titleId={titleId}
        onClose={onClose}
      />
      <ModalBody>
        {result === null ? null : result.ok ? (
          // The text alone, with the one thing to do with it in its corner.
          <div className="relative">
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-app)] py-2 pl-3 pr-8 font-mono text-meta text-[color:var(--text-default)]">
              {result.text}
            </pre>
            <span className="absolute right-1.5 top-1.5">
              <CopyGlyphButton
                text={result.text}
                label={copy.settings.sshMachinesSection.copyTheDiagnostics}
                size="xs"
              />
            </span>
          </div>
        ) : (
          <InlineNotice tone="error" title={result.message} />
        )}
      </ModalBody>
    </Modal>
  )
}

export function SshMachineDetail({ machine, api }: { machine: SshEnvironmentSummary; api: Api }): React.JSX.Element {
  const installId = useId()
  const advancedId = useId()
  const [installDir, setInstallDir] = useState(machine.settings.installDir ?? '')
  const [problem, setProblem] = useState<string | null>(null)
  const [advanced, setAdvanced] = useState(false)
  const words = copy.settings.sshMachinesSection
  const write = (patch: Partial<SshEnvironmentSettings>) =>
    void api.sshEnvironmentUpdate(machine.id, patch).then((result) => setProblem(result.ok ? null : result.message))
  return (
    <div className="space-y-3">
      {/* Facts its last connect found that change what the person can expect
          of it, such as a login that ends every process on log-out. */}
      {machine.notes.map((note) => (
        <p key={note} className={MUTED}>
          {note}
        </p>
      ))}
      {problem ? <InlineNotice tone="warn" title={problem} /> : null}
      <div className="divide-y divide-[color:var(--border-subtle)]">
        {/* The machine's GitHub CLI, as its last connect found it: its chats
            open pull requests with it. Asked again on the next connect. */}
        {machine.gh ? (
          <MachineGhRow
            layout="setting"
            status={machine.gh}
            machine={{ kind: 'ssh', os: machine.gh.os }}
            machineLabel={machine.label}
          />
        ) : null}
        <SettingToggle
          label={words.keepTheServerRunning}
          enabled={machine.settings.keepRunning}
          onChange={(keepRunning) => write({ keepRunning })}
        />
      </div>
      {/* The settings few people change, folded away until asked for. */}
      <div>
        <GroupHeader title={words.advanced} expanded={advanced} onExpandedChange={setAdvanced} controls={advancedId} />
        <div id={advancedId} hidden={!advanced} className="divide-y divide-[color:var(--border-subtle)]">
          <SettingsRow label={words.browserTabsNetwork}>
            <Select
              ariaLabel={words.browserTabTrafficThrough(machine.label)}
              items={PANE_TRAFFIC_ITEMS}
              value={machine.settings.paneTraffic}
              onChange={(paneTraffic) => write({ paneTraffic })}
            />
          </SettingsRow>
          <SettingToggle
            label={words.downloadNodeJsOnThe}
            enabled={machine.settings.remoteDownload}
            onChange={(remoteDownload) => write({ remoteDownload })}
          />
          <SettingsRow label={words.installDirectory} help={words.onlyForANoexecHome} htmlFor={installId}>
            <Input
              id={installId}
              value={installDir}
              onChange={(event) => setInstallDir(event.target.value)}
              onBlur={() => write({ installDir: installDir.trim() || null })}
              placeholder={words.localShareBuilddogStudio}
              size="md"
              variant="well"
              fullWidth={false}
              className={ROW_FIELD}
            />
          </SettingsRow>
        </div>
      </div>
    </div>
  )
}

/** How many of the SSH config's hosts the list under the field shows at once. */
const SHOWN_SUGGESTIONS = 8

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
 * host with `ssh -G`, saves it, and connects to it; what goes wrong is said in
 * the dialog, which stays open.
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
        title={copy.settings.sshMachinesSection.addAnSSHMachine}
        subtitle={copy.settings.sshMachinesSection.theFirstConnectionInstalls}
        titleId={titleId}
        onClose={onClose}
      />
      <ModalBody>
        <AddSshMachineForm api={api} onAdded={onClose} />
      </ModalBody>
    </Modal>
  )
}

function AddSshMachineForm({ api, onAdded }: { api: Api; onAdded: () => void }): React.JSX.Element {
  const words = copy.settings.sshMachinesSection
  const listId = useId()
  const [host, setHost] = useState('')
  const [user, setUser] = useState('')
  const [port, setPort] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<string[]>([])
  // Where `ssh -G` says each listed host is, asked once per host as it is shown.
  const [addresses, setAddresses] = useState<Readonly<Record<string, string | null>>>({})
  const [listOpen, setListOpen] = useState(false)
  const [active, setActive] = useState(-1)

  useEffect(() => {
    if (typeof api.sshEnvironmentSuggestions !== 'function') return
    void Promise.resolve(api.sshEnvironmentSuggestions())
      .then((names) => setSuggestions(Array.isArray(names) ? names : []))
      .catch(() => undefined)
  }, [api])

  const typed = host.trim().toLowerCase()
  const matches = suggestions
    .filter((name) => name.toLowerCase().includes(typed) && name.toLowerCase() !== typed)
    .slice(0, SHOWN_SUGGESTIONS)
  const showList = listOpen && matches.length > 0 && !busy

  // The address beside each host shown, asked of `ssh -G` without holding the
  // list up: a host shows by its name alone until its answer comes.
  const shownKey = showList ? matches.join('\n') : ''
  useEffect(() => {
    if (!shownKey) return
    let current = true
    for (const name of shownKey.split('\n')) {
      if (name in addresses) continue
      setAddresses((known) => ({ ...known, [name]: null }))
      void api
        .sshEnvironmentResolve(name)
        .then((resolved) => {
          if (current && resolved.ok) setAddresses((known) => ({ ...known, [name]: sshAddress(resolved.resolved) }))
        })
        .catch(() => undefined)
    }
    return () => {
      current = false
    }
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
      setError(words.thePortIsANumber)
      return
    }
    const destination = sshDestination(host, user, port)
    setBusy(true)
    setError(null)
    setListOpen(false)
    try {
      // Saving checks the host with `ssh -G` first and says why when it cannot be reached that way.
      const result = await api.sshEnvironmentAdd({ destination })
      if (!result.ok) {
        setError(result.message)
        return
      }
      onAdded()
      showToast({ tone: 'good', title: words.addedConnecting(destination) })
      // The person's own press, so ssh may ask them (a new host key, a password) in this app's dialogs.
      if (result.id) void api.sshEnvironmentConnect(result.id).catch(() => undefined)
    } catch (thrown) {
      setError(thrown instanceof Error ? thrown.message : String(thrown))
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

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        void add()
      }}
    >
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
            aria-label={words.sshHostOrAlias}
            aria-autocomplete="list"
            aria-expanded={triggerProps['aria-expanded']}
            aria-controls={triggerProps['aria-controls']}
            aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
            placeholder={words.sshHostOrAlias}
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
      </Popover>
      <div className="flex gap-2">
        <Input
          aria-label={words.username}
          placeholder={words.username}
          value={user}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          size="md"
          className="min-w-0 flex-1"
          fullWidth={false}
          onChange={(event) => {
            setUser(event.target.value)
            setError(null)
          }}
        />
        <Input
          aria-label={words.port}
          placeholder={words.port}
          value={port}
          inputMode="numeric"
          autoComplete="off"
          size="md"
          className="w-24 shrink-0"
          fullWidth={false}
          onChange={(event) => {
            setPort(event.target.value)
            setError(null)
          }}
        />
      </div>
      {error ? <InlineNotice tone="error" title={error} /> : null}
      <PrimaryButton type="submit" size="md" className="w-full" disabled={busy || !host.trim()} busy={busy}>
        {busy ? words.adding : words.addMachine}
      </PrimaryButton>
    </form>
  )
}
