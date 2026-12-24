import React, { useCallback, useEffect, useMemo, useState } from 'react'

import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import type { VersionControlProviderId, VersionControlProviderProbe } from '../../../../shared/version-control'
import { hostPlatform } from '../../clientCapabilities'
import { gitApi } from '../../studio/git'
import { IconButton, InlineNotice, ProviderRow, ProviderStateId, RefreshIcon, Spinner, Tooltip } from '../ui'
import { SettingCard, SettingsPageHeader, SettingsSectionTitle } from './SettingsAtoms'
import {
  resolveVersionControlRow,
  versionControlSections,
  type VersionControlProbeStatus,
  type VersionControlRowView,
} from './versionControlProviders'

// The mono mark for a version-control provider. The repo ships no brand logo for
// either of these — `git` and `gh` are command-line binaries whose identity IS
// their name — so the mark is the binary's name in the same 22px monogram box
// the tracker connections list uses, sized by ProviderRow's slot.
function VersionControlMark({ monogram }: { monogram: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-icon-lg items-center justify-center rounded-[var(--radius-xs)] border border-[color:var(--border-subtle)] bg-[color:var(--bg-app)] font-mono text-micro font-semibold text-[color:var(--text-muted)]"
    >
      {monogram}
    </span>
  )
}

// The state line for one provider row: the words from the view model, with the
// identifiers inside them mono. Every branch is a state the probe can actually
// report — there is no "unknown version" placeholder and no caption explaining
// what the provider is for.
//
// The install and auth lines are the only sentences on this page that carry more
// than a state, and they earn it: the one command that fixes the row is a
// consequence the screen cannot otherwise show.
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
          )}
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
  const [probes, setProbes] = useState<Partial<Record<VersionControlProviderId, VersionControlProviderProbe>>>({})
  // Git on the other machines of this computer (the WSL machines turned on in
  // Settings ▸ Machines), each its own row: a WSL workspace's git is its
  // distribution's (owner decision 2026-09-24). Empty on macOS and Linux.
  const [machineProbes, setMachineProbes] = useState<VersionControlProviderProbe[]>([])
  const [probeStatus, setProbeStatus] = useState<VersionControlProbeStatus>('loading')
  const [probeError, setProbeError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [expandedId, setExpandedId] = useState<VersionControlProviderId | null>(null)
  const sections = useMemo(() => versionControlSections(), [])
  const platform = hostPlatform()

  const runProbe = useCallback(async () => {
    setChecking(true)
    try {
      const results = await gitApi.probeVersionControlProviders()
      // Replace rather than merge: a re-check is a fresh reading of the machine,
      // so a provider that disappeared must not keep its old version line.
      setProbes(Object.fromEntries(results.filter((result) => !result.machine).map((result) => [result.id, result])))
      setMachineProbes(results.filter((result) => result.machine))
      setProbeStatus('ready')
      setProbeError(null)
    } catch (error) {
      // The whole round-trip failed, which is one fact about the list — stated
      // once under the first band rather than repeated down every row. The rows
      // keep whatever they had already resolved; only the ones with no answer
      // read as unknown.
      setProbeStatus('error')
      setProbeError(errorMessage(error))
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    void runProbe()
  }, [runProbe])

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
                      onClick={() => void runProbe()}
                    >
                      {checking ? <Spinner className="icon-sm" /> : <RefreshIcon />}
                    </IconButton>
                  </Tooltip>
                ) : undefined
              }
            >
              {section.title}
            </SettingsSectionTitle>

            {/* The app's one error card, not a tone-bar: a 1px hairline, the soft
              tint, and the tone glyph, with the raw message behind "Show
              details" rather than inline. No action of its own — the re-check
              control that would retry it sits on the band above. */}
            {index === 0 && probeStatus === 'error' ? (
              <InlineNotice
                tone="warn"
                title={copy.settings.settingsPanel.versionControlCouldNotBe}
                detail={probeError ?? undefined}
              />
            ) : null}

            {/* The list card (setting-row → The list card, 2026-09-15): the band
              above names the group, the card is its one edge, and the rows sit
              full-bleed inside it — as the Remote tab's machines do. */}
            <SettingCard as="ul" ariaLabel={section.title}>
              {section.providers.map((spec) => {
                const view = resolveVersionControlRow(spec, probes[spec.id], probeStatus, platform)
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
                      icon={<VersionControlMark monogram={spec.monogram} />}
                      health={view.tone}
                      name={others.length > 0 ? copy.settings.settingsPanel.onThisPc(spec.label) : spec.label}
                      version={view.version}
                      stateLine={<VersionControlStateLine view={view} />}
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
                          icon={<VersionControlMark monogram={spec.monogram} />}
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
