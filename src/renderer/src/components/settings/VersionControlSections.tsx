import React, { useMemo, useState } from 'react'

import { copy } from '../../../../shared/copy'
import type { VersionControlProviderId } from '../../../../shared/version-control'
import { hostPlatform } from '../../clientCapabilities'
import {
  CopyGlyphButton,
  IconButton,
  InlineNotice,
  OutlineButton,
  ProviderRow,
  ProviderStateId,
  RefreshIcon,
  Tooltip,
} from '../ui'
import { ExtensionIcon } from '../ui/ExtensionIcon'
import { forgeRow } from '../setup/cloneRepositories'
import { ForgeActions, ForgeStateLine } from './ForgeToolRow'
import { SettingCard, SettingsPageHeader, SettingsSectionTitle } from './SettingsAtoms'
import { useForgeTools } from './useForgeTools'
import {
  resolveVersionControlRow,
  versionControlSections,
  type VersionControlProviderSpec,
  type VersionControlRowView,
} from './versionControlProviders'
import { useInstallsRefusal } from '../../studio/installsPolicy'

/** The provider's own mark, on the light plate that every shipped brand mark wears. */
function VersionControlMark({ spec }: { spec: VersionControlProviderSpec }) {
  return <ExtensionIcon slug={spec.brand} name={spec.label} size={22} />
}

// The state line for one provider row: the words from the view model, with the
// identifiers inside them mono. Every branch is a state the probe can actually
// report — there is no "unknown version" placeholder and no caption explaining
// what the provider is for.
//
// This is the line of git itself and of a WSL machine's git, which the app does
// not install. A forge's tool it does install and sign in, so its line and its
// button come from `ForgeRowState`.
function VersionControlStateLine({ view }: { view: VersionControlRowView }) {
  switch (view.kind) {
    case 'checking':
      return <>{copy.settings.settingsPanel.checking}</>
    case 'available':
      return <>{copy.settings.settingsPanel.available}</>
    case 'authenticated':
      return (
        <>{copy.settings.settingsPanel.authenticatedAs(<ProviderStateId key="login">{view.login}</ProviderStateId>)}</>
      )
    case 'unauthenticated':
      return (
        <>
          {copy.settings.settingsPanel.notAuthenticatedRun(
            <ProviderStateId key="command">{view.command}</ProviderStateId>,
          )}
        </>
      )
    case 'not-installed':
      return view.command ? (
        <>
          {copy.settings.settingsPanel.notInstalledRun(
            <ProviderStateId key="command">{view.command}</ProviderStateId>,
            Boolean(view.thenAuthenticate),
          )}{' '}
          <CopyGlyphButton text={view.command} label={copy.settings.settingsPanel.copyTheCommand} />
        </>
      ) : (
        <>
          {copy.settings.settingsPanel.notInstalledNoBinaryOnPath(
            <ProviderStateId key="binary">{view.binary}</ProviderStateId>,
          )}
        </>
      )
    case 'probe-failed':
      return <>{copy.settings.settingsPanel.availabilityUnknownTheCheckDid}</>
  }
}

// The version-control tab body: two spaced sections of provider rows over the
// read-only probe, and the GitHub access token behind the GitHub row's own
// disclosure.
//
// Its own component so the probe runs when the tab mounts, not when the Settings
// dialog opens: the channel spawns a login shell per provider plus `gh auth
// status` and has no cache in front of it, so it is called on mount and on an
// explicit re-check, never per render.
//
// **No enablement switch, deliberately.** The mockup draws one per row, but this
// product has no git or GitHub enablement to write to: git's backend is
// foundational (always registered, because editor and explorer decorations call
// it unconditionally), the `git` module override governs the Git *panel* — a
// different fact, already owned by the Modules tab — and GitHub has no module at
// all. ProviderRow's contract is explicit that a host with no real enablement
// state passes no switch rather than rendering a dead one, and a switch that
// only looks like it does something is worse than the absence of one. The dot
// and the state line carry health; nothing here pretends to carry enablement.
export function VersionControlSections({ githubToken }: { githubToken: React.ReactNode }) {
  const tools = useForgeTools()
  const installsRefused = useInstallsRefusal()
  const { status: probeStatus, checking } = tools
  const [expandedId, setExpandedId] = useState<VersionControlProviderId | null>(null)
  // not-copy: Codeberg's host, the server that tea signs in to unless another is typed.
  const [server, setServer] = useState('codeberg.org')
  const sections = useMemo(() => versionControlSections(), [])
  const platform = hostPlatform()
  const probeOf = (id: VersionControlProviderId) => tools.probes.find((probe) => probe.id === id && !probe.machine)
  // Git on the other machines of this computer (the WSL machines turned on in
  // Settings ▸ Machines), each its own row: a WSL workspace's git is its
  // distribution's (owner decision 2026-09-24). Empty on macOS and Linux.
  const machineProbes = tools.probes.filter((probe) => probe.machine)

  return (
    <div>
      {/* Both sections read from the same round-trip, so the control that
          refreshes it sits on the first section's band, beside what it checks
          (owner, 2026-12-17: a page's controls sit in the page, not in the bar). */}
      <SettingsPageHeader title={copy.settings.settingsPanel.gitAndIssues} />
      <div className="space-y-6">
        {sections.map((section, index) => (
          <section key={section.id} aria-labelledby={`version-control-${section.id}`} className="space-y-2">
            <SettingsSectionTitle
              id={`version-control-${section.id}`}
              action={
                index === 0 ? (
                  <Tooltip content={copy.settings.settingsPanel.reCheckNow}>
                    <IconButton
                      aria-label={copy.settings.settingsPanel.reCheckNow}
                      disabled={checking}
                      onClick={() => void tools.check()}
                    >
                      <RefreshIcon />
                    </IconButton>
                  </Tooltip>
                ) : undefined
              }
            >
              {section.title}
            </SettingsSectionTitle>

            {/* Why the check failed, once for the page. The rows keep what an
              earlier check found. */}
            {index === 0 && tools.error ? (
              <InlineNotice
                tone="warn"
                title={copy.settings.settingsPanel.versionControlCouldNotBe}
                hint={tools.error.text}
                detail={tools.error.detail}
                action={
                  <OutlineButton size="xs" busy={checking} onClick={() => void tools.check()}>
                    {copy.actions.tryAgain}
                  </OutlineButton>
                }
              />
            ) : null}

            {/* The list card (setting-row → The list card, 2026-09-15): the band
              above names the group, the card is its one edge, and the rows sit
              full-bleed inside it — as the Remote tab's machines do. */}
            <SettingCard as="ul" ariaLabel={section.title}>
              {section.providers.map((spec) => {
                const view = resolveVersionControlRow(spec, probeOf(spec.id), probeStatus, platform)
                const forge = spec.id === 'git' ? null : spec.id
                const row = forge
                  ? forgeRow(forge, tools.probes, probeStatus, tools.actions[forge], platform, installsRefused)
                  : null
                // Only GitHub has per-instance configuration to reveal (the app's own
                // access token). ProviderRow draws no chevron for a row with nothing
                // behind it, so git renders as a plain row rather than an empty
                // disclosure.
                const detail = spec.id === 'gh' ? githubToken : null
                // One row per machine for git: this one, then each WSL machine.
                const others = spec.id === 'git' ? machineProbes : []
                return (
                  <React.Fragment key={spec.id}>
                    <ProviderRow
                      as="li"
                      surface="card"
                      icon={<VersionControlMark spec={spec} />}
                      health={view.tone}
                      name={others.length > 0 ? copy.settings.settingsPanel.onThisPc(spec.label) : spec.label}
                      version={view.version}
                      stateLine={
                        forge && row ? (
                          <ForgeStateLine forge={forge} row={row} platform={platform} />
                        ) : (
                          <VersionControlStateLine view={view} />
                        )
                      }
                      actions={
                        forge && row ? (
                          <ForgeActions
                            forge={forge}
                            row={row}
                            server={server}
                            onServer={setServer}
                            onInstall={() => void tools.install(forge)}
                            onSignIn={() => void tools.signIn(forge, server)}
                            onCheck={() => void tools.recheck(forge)}
                            onCancel={() => tools.cancelSignIn(forge)}
                          />
                        ) : null
                      }
                      expanded={expandedId === spec.id}
                      onExpandedChange={(next) => setExpandedId(next ? spec.id : null)}
                    >
                      {detail}
                    </ProviderRow>
                    {others.map((probe) => {
                      // A distribution has no install command this app can name
                      // (apt, dnf, pacman…), so a missing git names the binary.
                      const machineView = resolveVersionControlRow(spec, probe, probeStatus, 'linux')
                      return (
                        <ProviderRow
                          key={`${spec.id}:${probe.machine?.hostId}`}
                          as="li"
                          surface="card"
                          icon={<VersionControlMark spec={spec} />}
                          health={machineView.tone}
                          name={`${spec.label} — ${probe.machine?.label ?? ''}`}
                          version={machineView.version}
                          stateLine={<VersionControlStateLine view={machineView} />}
                        />
                      )
                    })}
                  </React.Fragment>
                )
              })}
            </SettingCard>
          </section>
        ))}
      </div>
    </div>
  )
}
