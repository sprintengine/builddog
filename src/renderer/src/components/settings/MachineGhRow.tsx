import React from 'react'

import {
  GH_NEEDED_FOR,
  ghInstallHint,
  ghSignInCommands,
  type HostGhMachine,
  type HostGhStatus,
} from '../../../../shared/host-gh'
import { CopyGlyphButton, LinkButton, OutlineButton, ProviderRow, ProviderStateId, SettingRow } from '../ui'
import { SettingCard } from './SettingsAtoms'
import { gitApi } from '../../studio/git'
import { copy } from '../../../../shared/copy'

// GitHub CLI on a WSL distribution or an SSH machine: listed beside that
// machine's agent CLIs, installed or missing, and whether it is signed in.
// A chat there opens its pull requests with that machine's `gh`, and the
// marks for its chats are looked up with it. BuildDog never installs it there:
// the row names the command, which the person copies into a terminal on that
// machine. An SSH machine that is connected signs in from its row, through this
// computer's browser, as a container does.

/** The mono `gh` mark, the binary's own name in the row's monogram box. */
export function GhMark(): React.JSX.Element {
  return (
    // not-copy: gh is the command's own name, drawn as a mark that screen readers skip.
    <span
      aria-hidden="true"
      className="flex size-icon-lg items-center justify-center rounded-[var(--radius-xs)] border border-[color:var(--border-subtle)] bg-[color:var(--bg-app)] font-mono text-micro font-semibold text-[color:var(--text-muted)]"
    >
      gh
    </span>
  )
}

/** A command to run on that machine, with a button that copies it. */
function Command({ text }: { text: string }): React.JSX.Element {
  return (
    <>
      <ProviderStateId>{text}</ProviderStateId>
      <CopyGlyphButton text={text} label={copy.settings.settingsPanel.copyTheCommand} />
    </>
  )
}

function InstallPage({ url }: { url: string }): React.JSX.Element {
  return (
    <LinkButton size="inherit" onClick={() => void window.api.openExternal(url)}>
      {url}
    </LinkButton>
  )
}

/**
 * One machine's `gh`, as a row: what it is now, and what to do about it.
 *
 * `provider` (the default) is the row of a list of tools, with the `gh` mark,
 * beside a machine's agent CLIs. `setting` is one row among a machine's own
 * settings, under its name in Settings › Machines: no mark, and its state said
 * about "there", since the card it sits in names the machine.
 */
export function MachineGhRow({
  status,
  machine,
  machineLabel,
  as = 'li',
  layout = 'provider',
  signIn,
}: {
  /** `loading` while it is asked; null when the machine did not answer. */
  status: HostGhStatus | null | 'loading'
  machine: HostGhMachine
  machineLabel: string
  as?: 'li' | 'div'
  layout?: 'provider' | 'setting'
  /** Signs in there through this computer's browser, where the machine is reached for it. */
  signIn?: { busy: boolean; onPress: () => void }
}): React.JSX.Element {
  const missing = status !== 'loading' && status !== null && !status.installed
  if (layout === 'setting')
    return (
      <SettingRow
        label={
          <>
            {copy.shared.cliTools.ghName}
            {status !== 'loading' && status?.installed && status.version ? (
              <span className="ml-2 font-mono text-micro font-normal tabular-nums text-[color:var(--text-subtle)]">
                {status.version}
              </span>
            ) : null}
          </>
        }
        help={<GhSettingState status={status} machine={machine} offered={signIn !== undefined} />}
      >
        {signIn && status !== 'loading' && status?.signedIn === false ? (
          <OutlineButton size="xs" busy={signIn.busy} disabled={signIn.busy} onClick={signIn.onPress}>
            {signIn.busy ? copy.settings.machineGhRow.signingIn : copy.settings.machineGhRow.signIn}
          </OutlineButton>
        ) : null}
      </SettingRow>
    )
  return (
    <ProviderRow
      as={as}
      surface="card"
      icon={<GhMark />}
      recessed={missing}
      name="GitHub CLI"
      version={status !== 'loading' && status?.installed ? status.version : null}
      stateLine={<GhStateLine status={status} machine={machine} machineLabel={machineLabel} />}
    />
  )
}

function GhStateLine({
  status,
  machine,
  machineLabel,
}: {
  status: HostGhStatus | null | 'loading'
  machine: HostGhMachine
  machineLabel: string
}): React.JSX.Element {
  const why = <span className="block">{GH_NEEDED_FOR}</span>
  // not-copy: gh is the command's own name, which a person types as it is.
  const gh = <ProviderStateId key="gh">gh</ProviderStateId>
  if (status === 'loading') return <>{copy.settings.machineGhRow.checkingMachine(machineLabel)}</>
  if (status === null)
    return (
      <>
        {copy.settings.machineGhRow.didNotSayWhetherInstalled(machineLabel, gh)}
        {why}
      </>
    )
  if (!status.installed) {
    const hint = ghInstallHint(machine)
    return (
      <>
        {copy.settings.machineGhRow.notInstalledOn(gh, machineLabel)}{' '}
        {hint.command
          ? copy.settings.machineGhRow.installItThereWithCommand(<Command key="command" text={hint.command} />)
          : copy.settings.machineGhRow.installItThereAsUrlDescribes(<InstallPage key="url" url={hint.url} />)}
        {why}
      </>
    )
  }
  if (status.signedIn === false) {
    const [login, reuse] = ghSignInCommands(machine)
    return (
      <>
        {copy.settings.machineGhRow.notSignedInRun(
          <Command key="login" text={login} />,
          machineLabel,
          reuse ? <Command key="reuse" text={reuse} /> : null,
        )}
        {why}
      </>
    )
  }
  return (
    <>
      {status.signedIn ? copy.settings.machineGhRow.installedAndSignedIn : copy.settings.machineGhRow.installed}
      {why}
    </>
  )
}

/**
 * The setting row's state: one sentence about the machine whose card it is
 * in, and why it matters only while something is still to be done.
 */
function GhSettingState({
  status,
  machine,
  offered,
}: {
  status: HostGhStatus | null | 'loading'
  machine: HostGhMachine
  /** The row has a Sign in button, so no command has to be typed. */
  offered: boolean
}): React.JSX.Element {
  const words = copy.settings.machineGhRow
  // not-copy: gh is the command's own name, which a person types as it is.
  const gh = <ProviderStateId key="gh">gh</ProviderStateId>
  const why = <span className="block">{GH_NEEDED_FOR}</span>
  if (status === 'loading') return <>{words.checking}</>
  if (status === null)
    return (
      <>
        {words.theMachineDidNotSay(gh)}
        {why}
      </>
    )
  if (!status.installed) {
    const hint = ghInstallHint(machine)
    return (
      <>
        {words.notInstalled}{' '}
        {hint.command
          ? words.installItThereWithCommand(<Command key="command" text={hint.command} />)
          : words.installItThereAsUrlDescribes(<InstallPage key="url" url={hint.url} />)}
        {why}
      </>
    )
  }
  if (status.signedIn === false) {
    if (offered)
      return (
        <>
          {words.notSignedIn}
          {why}
        </>
      )
    const [login, reuse] = ghSignInCommands(machine)
    return (
      <>
        {words.notSignedInThere(
          <Command key="login" text={login} />,
          reuse ? <Command key="reuse" text={reuse} /> : null,
        )}
        {why}
      </>
    )
  }
  return <>{status.signedIn ? words.signedIn : words.installed}</>
}

/** A WSL machine's `gh`, asked when the machine is shown and again on `recheck`. */
export function useWslGh(hostId: string | null, recheck: number): HostGhStatus | null | 'loading' {
  const [status, setStatus] = React.useState<HostGhStatus | null | 'loading'>('loading')
  React.useEffect(() => {
    if (!hostId) {
      setStatus(null)
      return
    }
    let cancelled = false
    setStatus('loading')
    void gitApi
      .probeHostGh(hostId)
      .then((next) => {
        if (!cancelled) setStatus(next ?? null)
      })
      .catch(() => {
        if (!cancelled) setStatus(null)
      })
    return () => {
      cancelled = true
    }
  }, [hostId, recheck])
  return status
}

/** The GitHub CLI card under a WSL machine's agent CLIs in Settings › Agents. */
export function WslGhSection({
  hostId,
  label,
  recheck,
}: {
  hostId: string
  label: string
  recheck: number
}): React.JSX.Element {
  const status = useWslGh(hostId, recheck)
  return (
    <SettingCard as="ul" ariaLabel={copy.settings.machineGhRow.gitHubCLIOn(label)}>
      <MachineGhRow status={status} machine={{ kind: 'wsl' }} machineLabel={label} />
    </SettingCard>
  )
}
