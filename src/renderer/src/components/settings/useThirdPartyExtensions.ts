import { useCallback, useEffect, useRef, useState } from 'react'

import type { ModuleManifestIssue, ThirdPartyModuleView } from '../../../../shared/modules/manifest'
import { onThirdPartyRendererModulesLoaded, refreshThirdPartyRendererModules } from '../../modules'
import { studioModuleSwitchStore, useWorkspaceStore } from '../../store/workspaceStore'
import { plainError, type PlainError } from '../../utils/plainError'
import { orThrow, reportFailure } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import type { ActionResult } from '../ui'
import { windowCatalogueLifecycle, windowModuleLifecycle } from '../../studio/moduleLifecycle'
import { windowModuleSwitches } from '../../studio/moduleSwitches'
import type { StudioExtensionInstallSource } from '../../../../../packages/studio-protocol/src/public'
import { addThirdPartyModuleFromFolder } from './addThirdPartyModuleFromFolder'
import { forgetExtensionReplacementSwitch } from '../../modules/extension-replacements'
import { extensionsApi, windowHasStudio } from '../../studio/extensions'
import { windowStudioIsAnotherMachine } from '../../studio/windowStudioClient'
import type { MachineExtensions } from '../../studio/machineExtensions'
import { copy } from '../../../../shared/copy'
import { useEnvironmentMachineName } from '../../hooks/useMachineIdentity'

// Settings → Extensions, the third-party half. It lists what is installed,
// and installs, approves, switches and uninstalls through the window's Studio
// (`extension.*`), which owns what runs there: from any window whose Studio
// lets its owner do it, a browser tab included. A folder is picked with this
// computer's picker only in a window on the Studio's own machine. A browser
// tab has no picker, so it types the folder's path on the Studio's machine.
// The page and its rows only render what this hands them.
//
// Given another machine (machineExtensions.ts), the same is done there, over
// the window's connection to it, as far as that connection's grant allows. A
// folder on that machine is typed, since this computer's picker shows only
// this computer's folders. Nothing of it touches this window's own copy of
// the switches or the window halves that it loads.

/** How an install from a catalogue or a git URL ended; a marketplace's refusal names its plugin folders. */
export type InstallOutcome = { ok: true } | { ok: false; message: string; folders?: string[] }

export function useThirdPartyExtensions(
  onSetEnabled: (moduleId: string, enabled: boolean) => void,
  far: MachineExtensions | null = null,
) {
  const [modules, setModules] = useState<ThirdPartyModuleView[]>([])
  // The machine that they are installed on, which a question that asks to
  // approve one names. Empty for the window's own server, which the question
  // calls this computer, as the app never names the machine that it runs on
  // (machine-identity.ts). A tab on another machine's server takes the name
  // that the server gives itself.
  const [machine, setMachine] = useState('')
  // What the other machine is called here: the name the person gave it, else its own.
  const farName = useEnvironmentMachineName(far?.target ?? null)
  const [rejected, setRejected] = useState<Array<{ path: string; issues: ModuleManifestIssue[] }>>([])
  const [loaded, setLoaded] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [pendingId, setPendingId] = useState<string | null>(null)
  // What an install did beside what was asked, such as links it left out. A
  // failure is a toast instead: the row that was pressed can be far from here.
  const [message, setMessage] = useState<ActionResult | null>(null)
  /** Why the list could not be read; null while it can. */
  const [listError, setListError] = useState<PlainError | null>(null)
  // An install that waits for approval: the page opens its review once listed,
  // so installing asks once, there and then.
  const [awaitingReview, setAwaitingReview] = useState<string | null>(null)
  const clearAwaitingReview = useCallback(() => setAwaitingReview(null), [])
  const [justInstalled, setJustInstalled] = useState<string | null>(null)
  const clearJustInstalled = useCallback(() => setJustInstalled(null), [])
  const forgetModules = useWorkspaceStore((state) => state.forgetModules)
  const { prompt: promptDialog } = useConfirmDialog()
  const [ownLifecycle] = useState(() => windowModuleLifecycle())
  // Installing from a catalogue or a git URL, approving, switching and
  // uninstalling name nothing on this window's disk, so any window whose
  // Studio lets its owner do it may (a browser tab too).
  const [ownCatalogueLifecycle] = useState(() => windowCatalogueLifecycle())
  // The window's switches, where they reach its Studio, keep the window's
  // copy in step with it; a browser tab has none.
  const [ownSwitches] = useState(() => windowModuleSwitches(studioModuleSwitchStore))
  // Another machine's: whether each extension is switched on there, and
  // whether this window's grant there lets it change what runs.
  const [farSwitches, setFarSwitches] = useState<Record<string, boolean>>({})
  const [farManages, setFarManages] = useState(false)
  const lifecycle = far ? (farManages ? far.lifecycle : null) : ownLifecycle
  const catalogueLifecycle = far ? (farManages ? far.lifecycle : null) : ownCatalogueLifecycle
  const switches = far ? null : ownSwitches
  // A folder is typed where this window cannot pick one on the Studio's disk:
  // on another machine, and in a browser tab, which has no folder picker.
  const typedFolder = far !== null || ownLifecycle === null
  const folderLifecycle = far ? lifecycle : (ownLifecycle ?? ownCatalogueLifecycle)

  // What another machine listed is not this one's: start again when the machine changes.
  const shown = useRef(far)
  shown.current = far
  useEffect(() => {
    setModules([])
    setRejected([])
    setFarSwitches({})
    setFarManages(false)
    setLoaded(false)
    setMessage(null)
    setListError(null)
  }, [far])

  const load = useCallback(async () => {
    if (far) {
      try {
        const [result, on, manages] = await Promise.all([far.installed(), far.switches(), far.manages()])
        // An answer from a machine that the page has left is dropped.
        if (shown.current !== far) return
        setMachine(far.target.name)
        setModules(result.modules)
        setRejected(result.rejected)
        setFarSwitches(on)
        setFarManages(manages)
        setListError(null)
      } catch (error) {
        if (shown.current === far) setListError(plainError(error))
      } finally {
        if (shown.current === far) setLoaded(true)
      }
      return
    }
    if (!windowHasStudio()) {
      setLoaded(true)
      return
    }
    try {
      const result = await extensionsApi.listThirdPartyModules()
      // This computer's list is dropped when the page has moved to another machine meanwhile.
      if (shown.current !== far) return
      setMachine(windowStudioIsAnotherMachine() ? result.machine : '')
      setModules(result.modules)
      setRejected(result.rejected)
      setListError(null)
    } catch (error) {
      if (shown.current === far) setListError(plainError(error))
    } finally {
      if (shown.current === far) setLoaded(true)
    }
  }, [far])

  useEffect(() => {
    void load()
  }, [load])
  // A renderer batch that landed after the first list (an approval, a slow
  // boot) changes what the rows say about running.
  useEffect(() => (far ? undefined : onThirdPartyRendererModulesLoaded(() => void load())), [far, load])
  // What is installed changed under the window: an install elsewhere, or a
  // module copied into the drop-in folder while Studio runs.
  useEffect(() => {
    if (far) return far.onChanged(() => void load())
    return windowHasStudio() ? extensionsApi.onThirdPartyModulesChanged(() => void load()) : undefined
  }, [far, load])
  // The window's own half of what was installed, removed or switched: another machine's has none here.
  const refreshOwnWindow = useCallback(async () => {
    if (!far) await refreshThirdPartyRendererModules()
  }, [far])

  const installFromFolder = useCallback(
    async (as: 'install' | 'development' = 'install') => {
      setInstalling(true)
      setMessage(null)
      try {
        // A folder on another machine is typed: this computer's picker shows this computer's folders.
        const where = far ? farName : machine
        const picker = typedFolder
          ? {
              openDir: () =>
                promptDialog({
                  title:
                    as === 'development'
                      ? copy.settings.useThirdPartyExtensions.developmentFolderOn(where)
                      : copy.settings.useThirdPartyExtensions.folderOn(where),
                  inputLabel: copy.settings.useThirdPartyExtensions.folderPath,
                  placeholder: copy.settings.useThirdPartyExtensions.folderPathPlaceholder,
                  required: true,
                  confirmLabel:
                    as === 'development'
                      ? copy.settings.useThirdPartyExtensions.load
                      : copy.settings.useThirdPartyExtensions.install,
                }).then((typed) => typed?.trim() || null),
            }
          : window.api
        const result = await addThirdPartyModuleFromFolder(picker, folderLifecycle, as)
        if (result.status === 'failed')
          reportFailure(copy.settings.useThirdPartyExtensions.couldntInstallIt, new Error(result.message))
        if (result.status === 'installed') {
          // Links were left out of the copy: say which, so nothing is missing
          // without a word.
          if (result.strippedLinks.length > 0) {
            setMessage({
              tone: 'warn',
              text: copy.settings.useThirdPartyExtensions.symbolicLinksWereLeftOut(result.strippedLinks.join(', ')),
            })
          }
          await load()
          // A development folder loads as it is, so only an older server
          // answers that one waits; it is reviewed in Settings, not here.
          if (result.approval?.state === 'pending' && result.id) {
            if (as !== 'development') setAwaitingReview(result.id)
          }
          // One that asks nothing still shows what it added, its skills and
          // hosted MCP servers among it: the install's own review.
          else if (result.id) setJustInstalled(result.id)
        }
      } catch (error) {
        reportFailure(copy.settings.useThirdPartyExtensions.couldntInstallIt, error)
      } finally {
        setInstalling(false)
      }
    },
    [far, farName, machine, typedFolder, folderLifecycle, load, promptDialog],
  )

  // An install the catalogue made (from an entry, a git URL, or an update):
  // it waits for review, or shows what it added, as a folder install does.
  const afterInstall = useCallback(
    async (
      result:
        | { ok: true; moduleId: string; approval: { state: string }; strippedLinks: string[]; leftOut?: string[] }
        | { ok: false; message: string },
    ): Promise<InstallOutcome> => {
      if (!result.ok) {
        return {
          ok: false,
          message: result.message,
          ...('folders' in result ? { folders: result.folders as string[] } : {}),
        }
      }
      const notes = [
        ...(result.strippedLinks.length > 0
          ? [copy.settings.useThirdPartyExtensions.symbolicLinksWereLeftOut2(result.strippedLinks.join(', '))]
          : []),
        ...(result.leftOut && result.leftOut.length > 0
          ? [copy.settings.useThirdPartyExtensions.buildDogInstalledTheClaudeCode(result.leftOut.join('; '))]
          : []),
      ]
      if (notes.length > 0) setMessage({ tone: 'warn', text: notes.join(' ') })
      await refreshOwnWindow()
      await load()
      if (result.approval.state === 'pending') setAwaitingReview(result.moduleId)
      else setJustInstalled(result.moduleId)
      return { ok: true }
    },
    [load, refreshOwnWindow],
  )

  const installFrom = useCallback(
    async (from: StudioExtensionInstallSource): Promise<InstallOutcome> => {
      if (!catalogueLifecycle) return { ok: false, message: copy.settings.useThirdPartyExtensions.cannotInstallHere }
      setInstalling(true)
      setMessage(null)
      try {
        return await afterInstall(await catalogueLifecycle.installFrom(from))
      } catch (error) {
        return { ok: false, message: plainError(error).text }
      } finally {
        setInstalling(false)
      }
    },
    [afterInstall, catalogueLifecycle],
  )

  // "Review version X" and "Update to X": exactly the version the person was
  // shown; a catalogue that lists another now is refused, and the row reloads.
  const update = useCallback(
    async (module: ThirdPartyModuleView, version = module.update?.version) => {
      if (!catalogueLifecycle) return
      setPendingId(module.manifest.id)
      setMessage(null)
      try {
        const outcome = await afterInstall(await catalogueLifecycle.update(module.manifest.id, version))
        if (!outcome.ok) throw new Error(outcome.message)
      } catch (error) {
        reportFailure(copy.settings.useThirdPartyExtensions.couldntUpdate(module.manifest.displayName), error)
        await load()
      } finally {
        setPendingId(null)
      }
    },
    [afterInstall, catalogueLifecycle, load],
  )

  // Switch an installed extension on or off on the Studio, then in the
  // window's copy (which decides the window halves that load): through the
  // window's switches where it has them, else through the owner's lifecycle.
  // A browser tab switching only its own copy would leave the Studio's as it was.
  const setEnabled = useCallback(
    async (moduleId: string, enabled: boolean): Promise<boolean> => {
      // Another machine's switch is never this window's: without the owner's grant there, nothing changes.
      if (far && !catalogueLifecycle) return false
      if (switches || !catalogueLifecycle) {
        onSetEnabled(moduleId, enabled)
        return true
      }
      setPendingId(moduleId)
      try {
        orThrow(await catalogueLifecycle.setEnabled(moduleId, enabled))
      } catch (error) {
        reportFailure(copy.settings.useThirdPartyExtensions.couldntSwitchIt, error)
        await load()
        return false
      } finally {
        setPendingId(null)
      }
      // Another machine's switch is that machine's alone: this window's copy is for its own.
      if (!far) onSetEnabled(moduleId, enabled)
      await refreshOwnWindow()
      await load()
      return true
    },
    [catalogueLifecycle, far, load, onSetEnabled, refreshOwnWindow, switches],
  )

  // Approve and turn on, in one step: the review is the consent, and an
  // approved extension left off would make the person find a second switch
  // for the same decision. The approval is written first and on its own, so a
  // refused one never turns anything on. It names the fingerprint the review
  // showed: an extension that changed since is refused, not approved unseen.
  const approveAndEnable = useCallback(
    async (module: ThirdPartyModuleView): Promise<boolean> => {
      if (!catalogueLifecycle || module.approval.state !== 'pending') return false
      const id = module.manifest.id
      setPendingId(id)
      setMessage(null)
      try {
        // An install from a browser tab is approved there too: approving names nothing on a disk.
        const result = await catalogueLifecycle.approve(id, module.approval.fingerprint)
        if (!result.ok) {
          reportFailure(
            copy.settings.useThirdPartyExtensions.couldntApprove(module.manifest.displayName),
            new Error(result.message),
          )
          await load()
          return false
        }
        if (!(await setEnabled(id, true))) return false
        await refreshOwnWindow()
        await load()
        return true
      } catch (error) {
        reportFailure(copy.settings.useThirdPartyExtensions.couldntApprove(module.manifest.displayName), error)
        return false
      } finally {
        setPendingId(null)
      }
    },
    [catalogueLifecycle, load, refreshOwnWindow, setEnabled],
  )

  const uninstall = useCallback(
    async (module: ThirdPartyModuleView) => {
      if (!catalogueLifecycle) return
      const name = module.manifest.displayName
      // A development folder is only taken out: its files are the author's, and
      // stay. It names a folder on the Studio's disk, so a window there does it.
      if (module.development) {
        if (!lifecycle) {
          reportFailure(
            copy.settings.useThirdPartyExtensions.couldntRemove(name),
            new Error(copy.settings.useThirdPartyExtensions.isADevelopmentFolderRemove(name)),
          )
          return
        }
        setPendingId(module.manifest.id)
        setMessage(null)
        try {
          orThrow(await lifecycle.devUnload(module.development.folder))
          await refreshOwnWindow()
        } catch (error) {
          reportFailure(copy.settings.useThirdPartyExtensions.couldntRemove(name), error)
        } finally {
          await load()
          setPendingId(null)
        }
        return
      }
      await confirmAction({
        title: copy.settings.useThirdPartyExtensions.uninstall(name),
        // What leaves and what stays. What the app kept for it outside any
        // project is deleted, so a module installed under the same id later
        // starts empty; work it saved inside a project is the person's and is
        // never touched — saying so is what makes the button pressable.
        body: copy.settings.useThirdPartyExtensions.itsFilesAreRemoved,
        confirmLabel: copy.settings.useThirdPartyExtensions.uninstall2,
        pendingLabel: copy.settings.useThirdPartyExtensions.uninstalling,
        failed: copy.settings.useThirdPartyExtensions.couldNotUninstall(name),
        act: async () => {
          setPendingId(module.manifest.id)
          try {
            const result = orThrow(await catalogueLifecycle.uninstall(module.manifest.id))
            if (result.ok && !far) {
              // What it added leaves before its switch is forgotten, so the
              // default (on) never brings an uninstalled extension back.
              await refreshThirdPartyRendererModules()
              forgetModules(result.removedModuleIds)
              // Its takeover switch, kept in this window's storage, goes with it.
              for (const key of result.removedModuleIds) forgetExtensionReplacementSwitch(key)
            }
          } finally {
            setPendingId(null)
            await load()
          }
        },
      })
    },
    [catalogueLifecycle, far, lifecycle, load, forgetModules, refreshOwnWindow],
  )

  const reveal = useCallback(async (module: ThirdPartyModuleView) => {
    if (typeof window.api.revealThirdPartyModule !== 'function') return
    try {
      orThrow(await window.api.revealThirdPartyModule(module.manifest.id))
    } catch (error) {
      reportFailure(copy.settings.useThirdPartyExtensions.couldntOpenItsFolder, error)
    }
  }, [])

  // Its files are on another machine's disk, which this window cannot show.
  const revealable = !far && typeof window.api.revealThirdPartyModule === 'function'

  return {
    machine: far && machine ? farName : machine,
    /** Another machine's switches, by id; null for the window's own Studio, whose switches are the window's copy. */
    farSwitches: far ? farSwitches : null,
    /** Another machine's declared settings; null for the window's own, which registers them as Settings sections. */
    farSettings: far ? far.settings : null,
    /** Whether this window's grant lets it change what runs there: install, approve, switch and remove. */
    manages: catalogueLifecycle !== null,
    modules,
    rejected,
    loaded,
    installing,
    pendingId,
    message,
    listError,
    reload: () => void load(),
    installFromFolder: folderLifecycle ? installFromFolder : null,
    approveAndEnable,
    awaitingReview,
    clearAwaitingReview,
    justInstalled,
    clearJustInstalled,
    setEnabled: (moduleId: string, enabled: boolean) => void setEnabled(moduleId, enabled),
    uninstall: catalogueLifecycle ? uninstall : null,
    installFrom: catalogueLifecycle ? installFrom : null,
    update: catalogueLifecycle ? update : null,
    reveal: revealable ? reveal : null,
  }
}
