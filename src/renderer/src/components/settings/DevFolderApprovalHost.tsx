import React, { useCallback, useEffect, useRef, useState, type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import type { ThirdPartyModuleView } from '../../../../shared/modules/manifest'
import { showToast } from '../../store/toastStore'
import { studioModuleSwitchStore, useWorkspaceStore } from '../../store/workspaceStore'
import { windowModuleSwitches } from '../../studio/moduleSwitches'
import { windowModuleLifecycle } from '../../studio/moduleLifecycle'
import { ApprovalReviewDialog } from './ApprovalReviewDialog'
import { ExtensionMark } from './ExtensionRow'
import { accessItems, publisherName, sourceLabel } from './extensionsModel'
import { useThirdPartyExtensions } from './useThirdPartyExtensions'
import { useExtensionsMachines, useMachineExtensions } from './useMachineExtensions'
import { environmentStatus } from '../../../../../packages/client-runtime/src/environments/environmentStatus'
import { environmentRouteOf, type EnvironmentEntry } from '../../../../shared/environments'
import { WINDOW_STUDIO_ROUTE } from '../../studio/environmentStudio'
import type { MachineExtensions } from '../../studio/machineExtensions'
import { useEnvironmentMachineName } from '../../hooks/useMachineIdentity'

// A development folder registered from outside the window (`sprintengine-
// extension dev load`, or an agent's `extension.dev.load`), or an extension
// installed from there (`builddog-extension install`, an agent's
// `extension.install`: `reviewAsked`), runs nothing until the person approves
// it, and only the person can: nothing over Studio's socket approves one. So
// the window asks as soon as one waits: the same review Settings ▸ Extensions
// opens, naming the folder, or the source, and what it may do.
// Closing it leaves the folder waiting, approvable in Settings; it is asked
// again when what it asks for changes. Only a window whose Studio is this
// machine's asks, as only its person may approve.
//
// Every other machine that the window reaches and that answers now is asked
// too: an agent on an SSH machine that installs an extension there, or loads
// a development folder, waits for the person at this desktop, and the
// question names that machine. It is asked only where this window's grant
// there lets it approve, so a paired desktop's person is asked on that
// desktop.

/** One question per folder and what it asks for: a save that asks for more asks again. */
const questionKey = (module: ThirdPartyModuleView) =>
  `${module.development?.folder ?? module.manifest.id}\n${module.approval.state === 'pending' ? module.approval.fingerprint : ''}`

function useSwitchOn(): (moduleId: string, enabled: boolean) => void {
  const setModuleEnabled = useWorkspaceStore((state) => state.setModuleEnabled)
  const [switches] = useState(() => windowModuleSwitches(studioModuleSwitchStore))
  return useCallback(
    (moduleId: string, enabled: boolean) => {
      if (switches) void switches.switchModule(moduleId, enabled)
      else setModuleEnabled(moduleId, enabled)
    },
    [setModuleEnabled, switches],
  )
}

export function DevFolderApprovalHost(): JSX.Element | null {
  const [ownStudio] = useState(() => windowModuleLifecycle() !== null)
  const machines = useExtensionsMachines()
  if (!ownStudio) return null
  return (
    <>
      <DevFolderApprovalQuestion far={null} />
      {machines.filter(answersNow).map((entry) => (
        <FarApprovalQuestion key={environmentRouteOf(entry)} entry={entry} />
      ))}
    </>
  )
}

/** Another machine that the window reaches and that answers now; this computer's own Studio is asked above. */
function answersNow(entry: EnvironmentEntry): boolean {
  return environmentRouteOf(entry) !== WINDOW_STUDIO_ROUTE && environmentStatus(entry).kind === 'ready'
}

function FarApprovalQuestion({ entry }: { entry: EnvironmentEntry }): JSX.Element | null {
  const route = environmentRouteOf(entry)
  const far = useMachineExtensions({ route, name: entry.displayName })
  return far ? <DevFolderApprovalQuestion far={far} /> : null
}

/** Another machine's switch is that machine's: approving there turns it on there, and nothing here. */
function ignoreSwitch(): void {}

function DevFolderApprovalQuestion({ far }: { far: MachineExtensions | null }): JSX.Element | null {
  const switchOn = useSwitchOn()
  const extensions = useThirdPartyExtensions(far ? ignoreSwitch : switchOn, far)
  const dismissed = useRef(new Set<string>())
  const [, setDismissals] = useState(0)
  // Asked only where this window's grant lets it approve.
  const asking = extensions.manages
    ? (extensions.modules.find(
        (module) =>
          (module.development !== undefined || module.reviewAsked === true) &&
          module.approval.state === 'pending' &&
          !dismissed.current.has(questionKey(module)),
      ) ?? null)
    : null
  const [approving, setApproving] = useState(false)
  const farName = useEnvironmentMachineName(far?.target ?? null)
  useEffect(() => setApproving(false), [asking?.development?.folder, asking?.manifest.id])
  if (!asking) return null
  // One on another machine is found in Settings by picking that machine.
  const failedTitle = far
    ? copy.settings.devFolderApprovalHost.couldNotApproveOn(asking.manifest.displayName, farName)
    : copy.settings.devFolderApprovalHost.couldNotApprove(asking.manifest.displayName)
  const access = accessItems(asking.manifest.permissions)
  return (
    <ApprovalReviewDialog
      module={asking}
      machine={extensions.machine}
      icon={<ExtensionMark module={asking} doorIcon={null} size={40} />}
      meta={[publisherName(asking.manifest), sourceLabel(asking), `v${asking.manifest.version}`]
        .filter(Boolean)
        .join(' · ')}
      care={access.care}
      standard={access.standard}
      busy={approving}
      onCancel={() => {
        dismissed.current.add(questionKey(asking))
        setDismissals((count) => count + 1)
      }}
      onApprove={() => {
        setApproving(true)
        void extensions.approveAndEnable(asking).then((ok) => {
          setApproving(false)
          if (!ok) {
            showToast({ tone: 'error', title: failedTitle })
            dismissed.current.add(questionKey(asking))
            setDismissals((count) => count + 1)
          }
        })
      }}
    />
  )
}
