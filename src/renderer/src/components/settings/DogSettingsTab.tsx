// Settings ▸ Dog: whether he shows on New chat and above the message box, the
// model that his chat runs on, and the size above which his chat compacts
// before its cache expires. The switch is the window's own (it sat on
// Appearance until Settings was regrouped, owner 2026-12-13); the rest are his
// BuildDog's.
//
// The settings are the window's own BuildDog's (`AgentLaunchSettings.dog`),
// read and followed here as that BuildDog serves them, because it reads them
// with no window open. A BuildDog from before Dog keeps none, and the page
// says so.

import { useEffect, useMemo, useState, type JSX } from 'react'

import type { DogSettings } from '../../../../shared/dog'
import {
  DOG_COMPACT_FLOOR_MAX,
  DOG_COMPACT_FLOOR_MIN,
  dogDefaultModel,
  effectiveDogSettings,
} from '../../../../shared/dog'
import { conversationProviderForCli } from '../../../../shared/conversation-harness'
import type { AgentCli } from '../../../../shared/workspace'
import { agentSettingsApi } from '../../studio/agentSettings'
import { windowInstalledClis, windowServesDog } from '../../studio/dogChat'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { showToast } from '../../store/toastStore'
import { isImeKey } from '../../utils/imeKey'
import { CliModelPickerButton, Input } from '../ui'
import { selectAgentCliCatalog } from '../workspace/newWorkspace/cliRuntimeOptions'
import { SettingCard, SettingsPageHeader, SettingsRow, SettingToggle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

const words = copy.settings.dogSettingsTab

export function DogSettingsTab(): JSX.Element {
  const [served, setServed] = useState<boolean | null>(null)
  const [stored, setStored] = useState<DogSettings | undefined>(undefined)
  const [installedClis, setInstalledClis] = useState<Record<string, boolean>>({})
  const shown = useWorkspaceStore((s) => s.appSettings.appearance.dog)
  const setShown = useWorkspaceStore((s) => s.setAppearanceDog)

  useEffect(() => {
    let live = true
    void windowServesDog().then((serves) => {
      if (!live) return
      setServed(serves)
      if (!serves) return
      void agentSettingsApi.launchSettingsGet().then((snapshot) => {
        if (live) setStored(snapshot.settings.dog)
      })
      void windowInstalledClis().then((installed) => {
        if (live) setInstalledClis(installed)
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

  return (
    <div role="tabpanel" id="settings-panel-dog" aria-labelledby="settings-tab-dog" className="space-y-3">
      <SettingsPageHeader title={words.dog} />
      <SettingCard>
        <SettingToggle label={copy.settings.settingsPanel.dog} enabled={shown} onChange={setShown} />
        {served === false ? null : (
          <>
            <ChatModelRow
              model={settings.model ?? dogDefaultModel(installedClis)}
              onChange={(model) => update({ model })}
            />
            <FloorRow
              value={settings.compactFloorTokens}
              onCommit={(compactFloorTokens) => update({ compactFloorTokens })}
            />
          </>
        )}
      </SettingCard>
      {served === false ? (
        <p className="text-body text-[color:var(--text-muted)]">{words.thisBuildDogHasNoDog}</p>
      ) : null}
    </div>
  )
}

function effectiveNulls(settings: DogSettings | undefined): DogSettings {
  return { enabled: null, model: null, compactFloorTokens: null, ...settings }
}

/** The CLI and model that a chat of the app's own runs on: Dog's, and the long-lived agents'. */
export function ChatModelRow({
  model,
  help,
  onChange,
}: {
  model: { cli: string; model: string }
  help?: string
  onChange: (model: { cli: string; model: string }) => void
}): JSX.Element {
  const cliRuntimes = useWorkspaceStore((s) => s.appSettings.cliRuntimes)
  const cliModelCatalog = useWorkspaceStore((s) => s.appSettings.cliModelCatalog)
  const pluginCatalogEntries = useWorkspaceStore((s) => s.pluginCatalogEntries)
  const pluginCatalogStatus = useWorkspaceStore((s) => s.pluginCatalogStatus)
  const cliAvailability = useWorkspaceStore((s) => s.cliAvailability)
  const cliAvailabilityStatus = useWorkspaceStore((s) => s.cliAvailabilityStatus)
  // The CLIs that run as a chat, since Dog's is one. Not an agent that the person
  // added: Dog works through BuildDog's tools, which nothing says it can use.
  const options = useMemo(
    () =>
      selectAgentCliCatalog(
        pluginCatalogStatus,
        pluginCatalogEntries,
        cliRuntimes,
        { map: cliAvailability, status: cliAvailabilityStatus },
        cliModelCatalog,
      ).filter((option) => conversationProviderForCli(option.value) !== null && !option.chatOnly),
    [pluginCatalogStatus, pluginCatalogEntries, cliRuntimes, cliAvailability, cliAvailabilityStatus, cliModelCatalog],
  )
  return (
    <SettingsRow label={words.model} help={help}>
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
      />
    </SettingsRow>
  )
}
