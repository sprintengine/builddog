// Settings ▸ Your agents: whether the long-lived agents are on, the model that
// their chats run on, and deleting the computer that they share. All of it is
// the window's own BuildDog's (`AgentLaunchSettings.residents`), which runs
// them with no window open. A managed policy can forbid them, and then the
// page says who does.

import { useEffect, useState, type JSX } from 'react'

import type { ResidentsSettings } from '../../../../shared/residents'
import { residentsAvailability } from '../../../../shared/residents'
import { dogDefaultModel } from '../../../../shared/dog'
import { agentSettingsApi } from '../../studio/agentSettings'
import { windowInstalledClis } from '../../studio/dogChat'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { residentsApi, useResidentDesktops } from '../../studio/residents'
import { showToast } from '../../store/toastStore'
import { OutlineButton, useConfirmDialog } from '../ui'
import { ChatModelRow } from './DogSettingsTab'
import { SettingCard, SettingsPageHeader, SettingsRow, SettingToggle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

const words = copy.settings.residentsSettingsTab

export function ResidentsSettingsTab(): JSX.Element {
  const [stored, setStored] = useState<ResidentsSettings | undefined>(undefined)
  const [installedClis, setInstalledClis] = useState<Record<string, boolean>>({})
  const [deleting, setDeleting] = useState(false)
  const own = useResidentDesktops().find((desktop) => desktop.name === null)
  const managed = useManagedPolicy()
  const dialog = useConfirmDialog()

  useEffect(() => {
    let live = true
    void agentSettingsApi.launchSettingsGet().then((snapshot) => {
      if (live) setStored(snapshot.settings.residents)
    })
    void windowInstalledClis().then((installed) => {
      if (live) setInstalledClis(installed)
    })
    const stop = agentSettingsApi.onLaunchSettingsChanged((record) => setStored(record.settings.residents))
    return () => {
      live = false
      stop()
    }
  }, [])

  const forbidden =
    own?.snapshot.availability === 'policy' || residentsAvailability(managed?.policy ?? null, stored) === 'policy'
  const update = (patch: Partial<ResidentsSettings>): void => {
    const before = stored
    setStored({ enabled: null, model: null, ...stored, ...patch })
    agentSettingsApi.launchSettingsUpdate({ residents: patch }).catch((error: unknown) => {
      setStored(before)
      showToast({
        tone: 'error',
        title: words.notSaved,
        description: error instanceof Error ? error.message : String(error),
      })
    })
  }
  const deleteComputer = async (): Promise<void> => {
    if (!own) return
    const sure = await dialog.confirm({
      title: words.deleteComputerTitle,
      body: words.deleteComputerBody,
      confirmLabel: words.deleteIt,
      tone: 'danger',
    })
    if (!sure) return
    setDeleting(true)
    try {
      await residentsApi.deleteComputer(own.target)
      showToast({ tone: 'good', title: words.computerDeleted })
    } catch (error) {
      showToast({
        tone: 'error',
        title: words.couldNotDeleteComputer,
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setDeleting(false)
    }
  }

  const on = !forbidden && stored?.enabled === true
  const computer = own?.snapshot.computer.state ?? 'none'
  return (
    <div role="tabpanel" id="settings-panel-residents" aria-labelledby="settings-tab-residents" className="space-y-3">
      <SettingsPageHeader title={words.yourAgents} />
      <SettingCard>
        <SettingToggle
          label={words.agents}
          description={
            forbidden
              ? managed
                ? words.heldByPolicy(managed.organization)
                : words.heldByPolicyPlain
              : words.whatTheyAre
          }
          enabled={on}
          onChange={(enabled) => update({ enabled })}
          disabled={forbidden}
        />
        {on ? (
          <ChatModelRow
            model={stored?.model ?? dogDefaultModel(installedClis)}
            onChange={(model) => update({ model })}
          />
        ) : null}
        {on && computer !== 'none' ? (
          <SettingsRow label={words.deleteComputer} help={words.deleteComputerHelp}>
            <OutlineButton tone="danger" busy={deleting} onClick={() => void deleteComputer()}>
              {words.deleteIt}
            </OutlineButton>
          </SettingsRow>
        ) : null}
      </SettingCard>
    </div>
  )
}
