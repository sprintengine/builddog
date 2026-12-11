// Settings ▸ Dog: the model Dog's chat starts on, the size above which his
// chat compacts before its cache expires, and what he may do without asking.
//
// The settings are the window's own BuildDog's (`AgentLaunchSettings.dog`),
// read and followed here as that BuildDog serves them, because it holds Dog's
// tool calls to them with no window open. A BuildDog from before Dog keeps
// none, and the page says so.

import { useEffect, useMemo, useState, type JSX } from 'react'

import type { DogSettings } from '../../../../shared/dog'
import {
  DOG_COMPACT_FLOOR_MAX,
  DOG_COMPACT_FLOOR_MIN,
  dogDefaultModel,
  effectiveDogSettings,
  type DogSwitch,
} from '../../../../shared/dog'
import { conversationProviderForCli } from '../../../../shared/conversation-harness'
import type { AgentCli } from '../../../../shared/workspace'
import { agentSettingsApi } from '../../studio/agentSettings'
import { windowClaudeSignedIn, windowServesDog } from '../../studio/dogChat'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { showToast } from '../../store/toastStore'
import { isImeKey } from '../../utils/imeKey'
import { CliModelPickerButton, Input } from '../ui'
import { selectAgentCliCatalog } from '../workspace/newWorkspace/cliRuntimeOptions'
import { SettingCard, SettingsRow, SettingsSectionTitle, SettingToggle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

const words = copy.settings.dogSettingsTab

const SWITCH_LABELS: ReadonlyArray<[DogSwitch, string]> = [
  ['startAgents', words.startAgents],
  ['messageChats', words.messageOtherChats],
  ['stopChats', words.stopChats],
  ['mergePullRequests', words.mergePullRequests],
]

export function DogSettingsTab(): JSX.Element {
  const [served, setServed] = useState<boolean | null>(null)
  const [stored, setStored] = useState<DogSettings | undefined>(undefined)
  const [claudeSignedIn, setClaudeSignedIn] = useState(true)

  useEffect(() => {
    let live = true
    void windowServesDog().then((serves) => {
      if (!live) return
      setServed(serves)
      if (!serves) return
      void agentSettingsApi.launchSettingsGet().then((snapshot) => {
        if (live) setStored(snapshot.settings.dog)
      })
      void windowClaudeSignedIn().then((signedIn) => {
        if (live) setClaudeSignedIn(signedIn)
      })
    })
    const stop = agentSettingsApi.onLaunchSettingsChanged((record) => setStored(record.settings.dog))
    return () => {
      live = false
      stop()
    }
  }, [])

  const settings = effectiveDogSettings(stored)
  const update = (patch: Partial<DogSettings>) => {
    setStored((before) => ({ ...effectiveNulls(before), ...patch }))
    agentSettingsApi.launchSettingsUpdate({ dog: patch }).catch((error: unknown) => {
      showToast({
        tone: 'error',
        title: words.dogsSettingsWereNotSaved,
        description: error instanceof Error ? error.message : String(error),
      })
    })
  }

  if (served === false)
    return (
      <section className="space-y-3 pt-2">
        <SettingsSectionTitle>{words.dog}</SettingsSectionTitle>
        <p className="text-body text-[color:var(--text-muted)]">{words.thisBuildDogHasNoDog}</p>
      </section>
    )

  return (
    <section className="space-y-3 pt-2">
      <SettingsSectionTitle>{words.dog}</SettingsSectionTitle>
      <SettingCard>
        <DogModelRow
          model={settings.model ?? dogDefaultModel(claudeSignedIn)}
          onChange={(model) => update({ model })}
        />
        <FloorRow
          value={settings.compactFloorTokens}
          onCommit={(compactFloorTokens) => update({ compactFloorTokens })}
        />
      </SettingCard>
      <SettingsSectionTitle>{words.withoutAsking}</SettingsSectionTitle>
      <SettingCard>
        {SWITCH_LABELS.map(([key, label]) => (
          <SettingToggle key={key} label={label} enabled={settings[key]} onChange={(on) => update({ [key]: on })} />
        ))}
      </SettingCard>
    </section>
  )
}

function effectiveNulls(settings: DogSettings | undefined): DogSettings {
  return {
    model: null,
    compactFloorTokens: null,
    startAgents: null,
    messageChats: null,
    stopChats: null,
    mergePullRequests: null,
    ...settings,
  }
}

function DogModelRow({
  model,
  onChange,
}: {
  model: { cli: string; model: string }
  onChange: (model: { cli: string; model: string }) => void
}): JSX.Element {
  const cliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)
  const cliModelCatalog = useWorkspaceStore((s) => s.appSettings.cliModelCatalog)
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const pluginCatalogStatus = useWorkspaceStore((s) => s.pluginCatalogStatus)
  const cliAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const cliAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  // The CLIs that run as a chat, since Dog's is one.
  const options = useMemo(
    () =>
      selectAgentCliCatalog(
        pluginCatalogStatus,
        pluginCatalogEntries,
        cliRuntimes,
        { map: cliAvailability, status: cliAvailabilityStatus },
        cliModelCatalog,
      ).filter((option) => conversationProviderForCli(option.value) !== null),
    [pluginCatalogStatus, pluginCatalogEntries, cliRuntimes, cliAvailability, cliAvailabilityStatus, cliModelCatalog],
  )
  return (
    <SettingsRow label={words.model}>
      <CliModelPickerButton
        ariaLabel={words.model}
        options={options}
        cli={model.cli as AgentCli}
        effectiveModelFor={(cli) => (cli === model.cli ? model.model : undefined)}
        onSelectCli={(cli) => onChange({ cli, model: model.cli === cli ? model.model : '' })}
        // No model picked is the CLI's own default, kept as an empty model.
        onSelectModel={(cli, picked) => onChange({ cli, model: picked ?? '' })}
      />
    </SettingsRow>
  )
}

// The floor is written when the field is left or Enter is pressed, so a
// half-typed number is never stored; a blank or unreadable one goes back.
function FloorRow({ value, onCommit }: { value: number; onCommit: (value: number) => void }): JSX.Element {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const commit = () => {
    const parsed = draft.trim() === '' ? NaN : Number(draft)
    if (!Number.isFinite(parsed)) {
      setDraft(String(value))
      return
    }
    const clamped = Math.max(DOG_COMPACT_FLOOR_MIN, Math.min(DOG_COMPACT_FLOOR_MAX, Math.round(parsed)))
    setDraft(String(clamped))
    if (clamped !== value) onCommit(clamped)
  }
  return (
    <SettingsRow label={words.compactHisChatAbove} help={words.onlyAClaudeChatCompacts} htmlFor="dog-compact-floor">
      <Input
        id="dog-compact-floor"
        type="number"
        inputMode="numeric"
        min={DOG_COMPACT_FLOOR_MIN}
        max={DOG_COMPACT_FLOOR_MAX}
        step={10_000}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (isImeKey(event)) return
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        size="md"
        variant="well"
      />
    </SettingsRow>
  )
}
