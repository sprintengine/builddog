import React, { useCallback, useEffect, useId, useMemo, useRef, useState, type JSX } from 'react'

import type { CapabilityManifest, ThirdPartyModuleView } from '../../../../shared/modules/manifest'
import { selectModuleEnabled } from '../../modules'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import { orThrow, reportFailure } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { UnreadableRow, WaitingLine } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { studioModuleSwitchStore, useWorkspaceStore } from '../../store/workspaceStore'
import { extensionInstallRefusalOf, listingRefusalOf } from '../../studio/extensionsPolicy'
import { useMachineManagedPolicy } from '../../studio/machineManagedPolicy'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { windowModuleSwitches } from '../../studio/moduleSwitches'
import { schedulesRefusalOf } from '../../studio/schedulesPolicy'
import type { StudioCatalogueView, StudioModuleSummary } from '../../../../../packages/studio-protocol/src/public'
import { ChevronDownIcon, FolderPlusIcon, GitBranchGlyph, ProjectFolderGlyph } from '../AppIcons'
import {
  ActionResultMessage,
  EmptyState,
  FilterMenu,
  InboxSearchInput,
  InlineNotice,
  LinkButton,
  MENU_LIST_CLASS,
  MenuItem,
  OutlineButton,
  OverflowMenu,
  Popover,
  SettingCard,
  Switch,
  roveMenuFocus,
  type FilterMenuGroup,
  type OverflowMenuItem,
} from '../ui'
import { Chevron, Disclosure } from '../ui/Disclosure'
import { ExtensionIcon } from '../ui/ExtensionIcon'
import {
  CatalogueListingRows,
  CatalogueTroubles,
  ExtensionCatalogueApiContext,
  ExtensionCataloguePage,
  type CatalogueInstallSource,
  type ListingRefusal,
} from './ExtensionCatalogueBrowse'
import { fromHiddenCatalogue, shownListings } from './extensionCatalogueModel'
import { onExtensionPageRequest, takeExtensionPageRequest, type ExtensionPageRequest } from './extensionPageRequest'
import { useExtensionCatalogues } from './useExtensionCatalogues'
import { GitInstallDialog, type GitInstallRequest } from './GitInstallDialog'
import { extensionCatalogueApi } from '../../studio/extensionCatalogue'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import {
  accessItems,
  matchesQuery,
  moduleMatchesQuery,
  modulesAwaitingRestart,
  needsReview,
  publisherName,
  resolveModuleEnabled,
  restartBannerTitle,
  sourceLabel,
} from './extensionsModel'
import { ExtensionMark } from './ExtensionRow'
import { COMING_SOON_IDS, MODULE_CATEGORY_GROUPS } from './ModuleControls'
import { RestartBanner } from './RestartBanner'
import { SettingsPageHeader, SettingsSectionTitle } from './SettingsAtoms'
import { ExtensionListRow, NoExtensionsInstalled, RejectedFolders, type ExtensionActions } from './ThirdPartyModuleList'
import { ApprovalReviewDialog } from './ApprovalReviewDialog'
import { useThirdPartyExtensions } from './useThirdPartyExtensions'
import { extensionsMachineReason, useExtensionsMachines, useMachineExtensions } from './useMachineExtensions'
import { MachineScopePicker } from '../workspace/agentComposer/MachineScopePicker'
import { environmentRouteOf } from '../../../../shared/environments'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { policyAllows } from '../../../../shared/policy/policy-limits'
import { copy as appCopy } from '../../../../shared/copy'

// Settings → Extensions (route id `modules`, kept so every deep link still
// lands): everything that plugs into the app, on one page.
//
// The page title; a restart line when an extension waits on the next launch;
// a search across the whole width with the filter's glyph at its end, then
// Install and a More menu; then two lists. Installed holds the ones a person
// installed (those that need review before anything else, then the approved
// ones with their one switch); Available holds what the catalogues offer, each
// with its Install button. The built-in modules are
// folded away below the list. Short, factual labels and nothing explaining
// the page to itself.
//
// The filter keeps to what is installed, and shows or hides each catalogue
// (all of them by default). An extension installed from a git URL or a folder,
// or loaded for development, came from no catalogue, so it is always among
// what is installed. Refreshing the catalogues, adding one and removing one
// are rarer, so they wait in the More menu.
//
// In a window that reaches other machines, the machine chip in the header
// picks whose extensions the page shows: this computer's, or a WSL
// distribution's, an SSH machine's, a container's or a paired desktop's.
// Installing, approving, switching, updating, removing and an extension's
// declared settings all happen on the machine picked, over the window's
// connection to it, as far as that connection's grant allows. The built-in
// modules are this app's own, so they are listed for this computer only.

// "Later" holds for the rest of the session, for the extensions it was
// pressed on. One that starts waiting afterwards brings the line back.
let restartDismissedFor: string | null = null

// Built-in modules in category order, as one list: the category headings were
// structure for a page that showed only these.
const BUILT_IN_MANIFESTS: CapabilityManifest[] = MODULE_CATEGORY_GROUPS.flatMap((group) => group.manifests)

function InstallMenu({
  installing,
  onFromFolder,
  onDevelopmentFolder,
  onFromGit,
}: {
  installing: boolean
  /** Null where the window cannot install on the Studio at all. A browser tab types the folder's path. */
  onFromFolder: (() => void) | null
  /** A folder that loads where it is and again on every save, for building an extension. */
  onDevelopmentFolder: (() => void) | null
  /** A git repository: an extension, or a Claude Code plugin's skills and MCP servers. */
  onFromGit: (() => void) | null
}): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const surfaceRef = useRef<HTMLElement | null>(null)
  const pick = (run: () => void) => () => {
    setOpen(false)
    run()
  }
  const rove = (event: React.KeyboardEvent) => roveMenuFocus(event, surfaceRef.current)
  // A connection that may change nothing there has nothing to install with.
  if (!onFromFolder && !onDevelopmentFolder && !onFromGit) return null
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel={appCopy.settings.modulesSettingsTab.install}
      popupRole="menu"
      placement="bottom-end"
      surfaceClassName={`min-w-[200px] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={(surface) => {
        surfaceRef.current = surface
        surface.querySelector<HTMLElement>('[data-menu-item="true"]')?.focus()
      }}
      renderTrigger={({ ref, togglePopover, triggerProps }) => (
        <OutlineButton ref={ref} {...triggerProps} busy={installing} onClick={togglePopover}>
          {appCopy.settings.modulesSettingsTab.install}
          <ChevronDownIcon className="icon-xs shrink-0" />
        </OutlineButton>
      )}
    >
      {onFromFolder ? (
        <MenuItem icon={<FolderPlusIcon className="icon-sm" />} onClick={pick(onFromFolder)} onKeyDown={rove}>
          {appCopy.settings.modulesSettingsTab.fromAFolder}
        </MenuItem>
      ) : null}
      {onDevelopmentFolder ? (
        <MenuItem
          icon={<ProjectFolderGlyph className="icon-sm" />}
          onClick={pick(onDevelopmentFolder)}
          onKeyDown={rove}
        >
          {appCopy.settings.modulesSettingsTab.asADevelopmentFolder}
        </MenuItem>
      ) : null}
      {onFromGit ? (
        <MenuItem icon={<GitBranchGlyph className="icon-sm" />} onClick={pick(onFromGit)} onKeyDown={rove}>
          {appCopy.settings.modulesSettingsTab.fromAGitUrl}
        </MenuItem>
      ) : null}
    </Popover>
  )
}

/**
 * The window's Studio's word on its modules: what it holds, switched on or
 * off and whether each runs there now (`extension.list`), and a switch that waits
 * for it. Without a Studio of this window's own (a browser tab) a switch is
 * this window's copy alone.
 */
function useStudioModules(): {
  modules: ReadonlyMap<string, StudioModuleSummary>
  switchModule: (moduleId: string, enabled: boolean) => void
  /** Whether that module's switch waits for the Studio's answer. */
  switching: (moduleId: string) => boolean
} {
  const setModuleEnabled = useWorkspaceStore((state) => state.setModuleEnabled)
  const [switches] = useState(() => windowModuleSwitches(studioModuleSwitchStore))
  const [modules, setModules] = useState<ReadonlyMap<string, StudioModuleSummary>>(
    () => switches?.modules() ?? new Map(),
  )
  const { run, busy } = useAction()
  useEffect(() => {
    if (!switches) return
    const stop = switches.onChange(() => setModules(switches.modules()))
    // What runs now, not what the window last heard.
    void switches.refresh()
    return stop
  }, [switches])
  const switchModule = useCallback(
    (moduleId: string, enabled: boolean) => {
      if (!switches) {
        setModuleEnabled(moduleId, enabled)
        return
      }
      void run({
        key: moduleId,
        failed: appCopy.settings.useThirdPartyExtensions.couldntSwitchIt,
        act: () => switches.switchModule(moduleId, enabled),
      })
    },
    [run, setModuleEnabled, switches],
  )
  return { modules, switchModule, switching: busy }
}

function BuiltInRow({
  manifest,
  enabled,
  lockedBy,
  studio,
  busy,
  onToggle,
}: {
  manifest: CapabilityManifest
  enabled: boolean
  /** The organisation whose policy turns it off; null when the person decides. */
  lockedBy: string | null
  /** What the window's Studio says of it, when it holds it. */
  studio: StudioModuleSummary | undefined
  busy: boolean
  onToggle: (next: boolean) => void
}): JSX.Element {
  const comingSoon = COMING_SOON_IDS.has(manifest.id)
  // On, but not running where the Studio is: say so rather than show a switch that lies.
  const notRunning = lockedBy
    ? appCopy.settings.settingsPanel.managedBy(lockedBy)
    : studio && studio.enabled && !studio.running
      ? (studio.blocked ?? appCopy.settings.modulesSettingsTab.notRunningYet)
      : null
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2.5">
      <ExtensionIcon name={manifest.displayName} size={28} />
      <div className="min-w-0">
        <div className="text-body font-medium text-[color:var(--text-strong)]">{manifest.displayName}</div>
        {manifest.summary ? (
          <div className="text-meta leading-4 text-[color:var(--text-muted)]">{manifest.summary}</div>
        ) : null}
        {notRunning ? (
          <div className="text-meta leading-4 text-[color:var(--text-subtle)]" data-testid="module-not-running">
            {notRunning}
          </div>
        ) : null}
      </div>
      {comingSoon ? (
        <span className="text-meta text-[color:var(--text-subtle)]">
          {appCopy.settings.modulesSettingsTab.comingSoon}
        </span>
      ) : manifest.core ? (
        <span className="text-meta text-[color:var(--text-subtle)]">
          {appCopy.settings.modulesSettingsTab.alwaysOn}
        </span>
      ) : (
        <Switch
          checked={enabled && !lockedBy}
          disabled={busy || lockedBy !== null}
          onChange={onToggle}
          ariaLabel={appCopy.settings.modulesSettingsTab.enable(manifest.displayName)}
        />
      )}
    </li>
  )
}

export function ModulesSettingsTab(): JSX.Element {
  const windowOverrides = useWorkspaceStore((state) => state.appSettings.modules)
  const studioModules = useStudioModules()
  const managed = useManagedPolicy()
  const schedulesLockedBy = managed && schedulesRefusalOf(managed) ? managed.organization : null
  const setModuleEnabled = studioModules.switchModule
  const machines = useExtensionsMachines()
  const [machineTarget, setMachineTarget] = useState<EnvironmentTarget | null>(null)
  // A machine that the list no longer holds (a pairing forgotten, an SSH machine removed) is left.
  const machineListed =
    machineTarget !== null && machines.some((entry) => environmentRouteOf(entry) === machineTarget.route)
  const far = useMachineExtensions(machineListed ? machineTarget : null)
  const extensions = useThirdPartyExtensions(setModuleEnabled, far)
  // What the managed policy of the machine shown lets a person install there.
  const machineManaged = useMachineManagedPolicy(
    machineListed ? machineTarget.route : null,
    machineListed ? machineTarget.name : '',
  )
  const extensionsOff = machineManaged !== null && !policyAllows(machineManaged.policy, 'extensions')
  const folderRefusal = extensionInstallRefusalOf(machineManaged, { origin: 'folder' })
  const developmentRefusal = extensionInstallRefusalOf(machineManaged, { origin: 'development' })
  // Another machine's switches are that machine's; this window's copy is for its own Studio.
  const overrides = extensions.farSwitches ?? windowOverrides

  const [query, setQueryOnly] = useState('')
  // The filter: only what is installed, and the catalogues hidden (none by default).
  const [installedOnly, setInstalledOnly] = useState(false)
  const [hiddenCatalogues, setHiddenCatalogues] = useState<ReadonlySet<string>>(() => new Set())
  // Null until the person folds it or unfolds it.
  const [builtInExpanded, setBuiltInExpanded] = useState<boolean | null>(null)
  const [reviewing, setReviewing] = useState<ThirdPartyModuleView | null>(null)
  // A folder just installed that waits for approval opens its review at once.
  const { awaitingReview, clearAwaitingReview, modules: installedModules } = extensions
  useEffect(() => {
    if (!awaitingReview) return
    const installed = installedModules.find((candidate) => candidate.manifest.id === awaitingReview)
    if (!installed) return
    clearAwaitingReview()
    setReviewing(installed)
  }, [awaitingReview, clearAwaitingReview, installedModules])
  const [detailsFor, setDetailsFor] = useState<string | null>(null)
  // A folder just installed that asks nothing opens its details instead.
  const { justInstalled, clearJustInstalled } = extensions
  useEffect(() => {
    if (!justInstalled) return
    if (!installedModules.some((candidate) => candidate.manifest.id === justInstalled)) return
    clearJustInstalled()
    setDetailsFor(justInstalled)
  }, [justInstalled, clearJustInstalled, installedModules])
  const [restartDismissed, setRestartDismissed] = useState<string | null>(restartDismissedFor)
  // One extension's page in a catalogue, open in place of the list. Searching
  // or changing the filter goes back to the list, which is what they change.
  const [page, setPage] = useState<ExtensionPageRequest | null>(null)
  const setQuery = (next: string) => {
    setQueryOnly(next)
    setPage(null)
  }
  const catalogueState = useExtensionCatalogues(
    far ? { api: far.catalogue, lifecycle: extensions.installFrom ? far.lifecycle : null } : null,
  )
  const catalogueApi = far?.catalogue ?? extensionCatalogueApi
  // Installing and updating from a catalogue, from its list or an
  // extension's page. Either way the catalogue is read again afterwards:
  // installed, or refused because it lists another release now.
  const [installingId, setInstallingId] = useState<string | null>(null)
  const installFrom = extensionsOff ? null : extensions.installFrom
  const installFromCatalogue = installFrom
    ? (from: CatalogueInstallSource): Promise<void> => {
        setInstallingId(from.id)
        return installFrom(from)
          .then((outcome) => {
            if (!outcome.ok)
              reportFailure(appCopy.settings.useThirdPartyExtensions.couldntInstallIt, new Error(outcome.message))
          })
          .finally(() => {
            setInstallingId(null)
            void catalogueState.reload()
          })
      }
    : null
  const update = extensionsOff ? null : extensions.update
  const updateFromCatalogue = update
    ? (id: string, version: string) => {
        const module = extensions.modules.find((candidate) => candidate.manifest.id === id)
        if (module) void update(module, version).then(() => catalogueState.reload())
      }
    : null
  const { confirm: confirmDialog, prompt: promptDialog } = useConfirmDialog()
  // Where only the BuildDog catalogue may be installed from, one that the person adds could install nothing.
  const addCatalogue = folderRefusal ? null : catalogueState.add
  // Adding a catalogue asks first: Studio reads it from then on, and labels
  // what it lists with its name and owner.
  const askToAddCatalogue = useCallback(
    async (url: string): Promise<string | null> => {
      if (!addCatalogue) return null
      const confirmed = await confirmDialog({
        title:
          url === 'community'
            ? appCopy.settings.modulesSettingsTab.addTheCommunityCatalogue
            : appCopy.settings.modulesSettingsTab.addCatalogueUrl(url),
        body: appCopy.settings.modulesSettingsTab.catalogueReadsFromThenOn,
        confirmLabel: appCopy.settings.modulesSettingsTab.addCatalogue,
      })
      if (!confirmed) return null
      try {
        return (orThrow(await addCatalogue(url)) as { id: string }).id
      } catch (error) {
        reportFailure(appCopy.settings.modulesSettingsTab.couldNotAddCatalogue, error)
        return null
      }
    },
    [addCatalogue, confirmDialog],
  )
  // An install link opens a page and never installs; a catalogue not added yet is asked about first.
  const openRequestedPage = useCallback(
    async (request: ExtensionPageRequest) => {
      let catalogue = request.catalogue
      // The community catalogue too, once the person removed it. Asked of the
      // Studio now: a link that opened Settings comes before its first list.
      const known = async () => {
        try {
          return (await catalogueApi.catalogues()).some((candidate) => candidate.id === catalogue)
        } catch {
          return catalogueState.catalogues.some((candidate) => candidate.id === catalogue)
        }
      }
      if ((catalogue.startsWith('git:') || catalogue === 'community') && !(await known())) {
        const added = await askToAddCatalogue(catalogue.startsWith('git:') ? catalogue.slice(4) : catalogue)
        if (!added) return
        catalogue = added
      }
      setPage({ catalogue, id: request.id })
    },
    [askToAddCatalogue, catalogueApi, catalogueState.catalogues],
  )
  useEffect(() => {
    const take = () => {
      const request = takeExtensionPageRequest()
      if (request) void openRequestedPage(request)
    }
    take()
    return onExtensionPageRequest(take)
  }, [openRequestedPage])
  // From a git URL: the URL and an optional folder. A refusal comes back to
  // the dialog, with a marketplace's plugin folders to pick from.
  const [gitDialog, setGitDialog] = useState<{ url: string; folders: string[]; message?: string } | null>(null)
  const installFromGit = extensions.installFrom && !folderRefusal ? () => setGitDialog({ url: '', folders: [] }) : null
  const submitGitInstall = async (request: GitInstallRequest) => {
    setGitDialog(null)
    const outcome = await extensions.installFrom?.(request)
    if (outcome && !outcome.ok) {
      setGitDialog({
        url: `${request.git}${request.ref ? `#${request.ref}` : ''}`,
        folders: outcome.folders ?? [],
        message: outcome.message,
      })
    }
  }
  const ids = { installed: useId(), available: useId(), builtIn: useId(), builtInList: useId() }

  const { modules } = extensions
  const enabledFor = useCallback((module: ThirdPartyModuleView) => resolveModuleEnabled(overrides, module), [overrides])

  // ── Restart ──
  // Restarting this app starts nothing on another machine.
  const waiting = useMemo(() => (far ? [] : modulesAwaitingRestart(modules, enabledFor)), [far, modules, enabledFor])
  const waitingKey = waiting
    .map((module) => module.manifest.id)
    .sort()
    .join('\n')
  const restartTitle = waitingKey && waitingKey !== restartDismissed ? restartBannerTitle(waiting) : null
  const restartApp = window.api.restartApp

  // ── Filtering ──
  // The installed ones first, those that need review at the top; then what the
  // catalogues offer that is not installed, unless the filter keeps to what is.
  const keep = (module: ThirdPartyModuleView) =>
    moduleMatchesQuery(module, query) && !fromHiddenCatalogue(module, hiddenCatalogues)
  const visibleReview = modules.filter((module) => needsReview(module) && keep(module))
  const visibleInstalled = modules.filter((module) => !needsReview(module) && keep(module))
  const installedIds = useMemo(() => new Set(modules.map((module) => module.manifest.id)), [modules])
  const { catalogues } = catalogueState
  const listings = installedOnly ? [] : shownListings(catalogues, hiddenCatalogues, installedIds, query)
  const readingCatalogues =
    !installedOnly && catalogueState.loading && catalogues.every((catalogue) => catalogue.entries.length === 0)
  const builtInVisible = BUILT_IN_MANIFESTS.filter((manifest) =>
    matchesQuery(query, manifest.displayName, manifest.summary, manifest.id),
  )
  // With extensions off, the line above the list says it once for every row.
  const refusalOf: ListingRefusal = (catalogueId, listing) =>
    extensionsOff
      ? null
      : listingRefusalOf(
          machineManaged,
          catalogues.find((catalogue) => catalogue.id === catalogueId)?.kind ?? 'added',
          listing,
        )
  const searching = query.trim().length > 0
  const showBuiltIn = !far && builtInVisible.length > 0
  const rowCount = visibleReview.length + visibleInstalled.length + listings.length
  const showList = rowCount > 0
  // Open while they are all that the page has, so that it does not look empty.
  const builtInOpen =
    (searching && builtInVisible.length > 0) ||
    (builtInExpanded ?? (rowCount === 0 && extensions.loaded && !catalogueState.loading))
  const filtered = installedOnly || catalogues.some((catalogue) => hiddenCatalogues.has(catalogue.id))
  // Nothing to list: what the search found nowhere, what the filter left out,
  // or nothing installed at all.
  const emptyList =
    showList || !extensions.loaded || extensions.listError || readingCatalogues
      ? null
      : searching
        ? showBuiltIn
          ? null
          : 'nothing-matches'
        : filtered && modules.length > 0
          ? 'nothing-here'
          : 'nothing-installed'

  const actions: ExtensionActions = {
    pendingId: extensions.pendingId,
    onReview: (module) => {
      setDetailsFor(null)
      setReviewing(module)
    },
    // An installed extension's switch reaches the Studio from a browser tab too.
    onSetEnabled: extensions.setEnabled,
    onUninstall: extensions.uninstall
      ? (module) => {
          setDetailsFor(null)
          void extensions.uninstall?.(module)
        }
      : null,
    onReveal: extensions.reveal ? (module) => void extensions.reveal?.(module) : null,
    // The details close first: an update that asks again opens its review, which the popover would cover.
    onUpdate: update
      ? (module) => {
          setDetailsFor(null)
          void update(module)
        }
      : null,
    onCopyId: (module) => void copyToClipboardWithToast(module.manifest.id),
  }

  // A development folder waiting to replace an installed extension is listed
  // beside it under the same id, so a row is told apart by its folder.
  const rowId = (module: ThirdPartyModuleView) =>
    module.development ? `dev:${module.development.folder}` : module.manifest.id
  const row = (module: ThirdPartyModuleView) => (
    <ExtensionListRow
      key={rowId(module)}
      module={module}
      overrides={overrides}
      actions={actions}
      detailsOpen={detailsFor === rowId(module)}
      onDetailsOpenChange={(open) =>
        setDetailsFor((current) => (open ? rowId(module) : current === rowId(module) ? null : current))
      }
      farSettings={extensions.farSettings}
      manages={far === null || extensions.manages}
    />
  )

  const reviewAccess = reviewing ? accessItems(reviewing.manifest.permissions) : { care: [], standard: [] }

  // The page's controls, in the page (owner, 2026-12-17: never in the bar
  // above it). The machine scopes everything on the page, so it leads the
  // toolbar; the search and its filter follow, and Install and More close it.
  const machinePicker =
    machines.length > 1 ? (
      <MachineScopePicker
        environments={machines}
        selectedRoute={machineListed ? machineTarget.route : WINDOW_STUDIO_ROUTE}
        onSelect={(entry) => {
          const route = environmentRouteOf(entry)
          setDetailsFor(null)
          setReviewing(null)
          setMachineTarget(route === WINDOW_STUDIO_ROUTE ? null : { route, name: entry.displayName })
        }}
        reasonOf={extensionsMachineReason}
        ariaLabel={appCopy.settings.modulesSettingsTab.machineExtensionsRunOn}
      />
    ) : null
  // The filter's menu: Installed, then a box for each catalogue. Ticking or
  // unticking one goes back to the list, which is what it changes.
  const catalogueWords = (catalogue: StudioCatalogueView) =>
    catalogue.kind === 'official'
      ? appCopy.settings.extensionCatalogueBrowse.official
      : catalogue.kind === 'community'
        ? appCopy.settings.extensionCatalogueBrowse.community
        : catalogue.name
  const filterGroups: FilterMenuGroup[] = [
    {
      kind: 'checks',
      label: appCopy.settings.modulesSettingsTab.show,
      items: [
        {
          value: 'installed',
          label: appCopy.settings.modulesSettingsTab.installed,
          checked: installedOnly,
          defaultChecked: false,
        },
      ],
      onToggle: () => {
        setInstalledOnly(!installedOnly)
        setPage(null)
      },
    },
    ...(catalogues.length > 0
      ? [
          {
            kind: 'checks' as const,
            label: appCopy.settings.modulesSettingsTab.catalogues,
            items: catalogues.map((catalogue) => ({
              value: catalogue.id,
              label: catalogueWords(catalogue),
              checked: !hiddenCatalogues.has(catalogue.id),
              defaultChecked: true,
            })),
            onToggle: (id: string) => {
              const next = new Set(hiddenCatalogues)
              if (next.has(id)) next.delete(id)
              else next.add(id)
              setHiddenCatalogues(next)
              setPage(null)
            },
          },
        ]
      : []),
  ]

  // Adding and removing a catalogue ask first; see askToAddCatalogue.
  const promptToAddCatalogue = addCatalogue
    ? () =>
        void promptDialog({
          title: appCopy.settings.modulesSettingsTab.addACatalogue,
          inputLabel: appCopy.settings.modulesSettingsTab.gitUrl,
          placeholder: 'https://github.com/acme/studio-catalogue.git',
          required: true,
          confirmLabel: appCopy.settings.modulesSettingsTab.continue,
        }).then(async (url) => {
          if (!url) return
          const added = await askToAddCatalogue(url.trim())
          // A catalogue just added is shown, whatever the filter held for it before.
          if (added && hiddenCatalogues.has(added)) {
            const next = new Set(hiddenCatalogues)
            next.delete(added)
            setHiddenCatalogues(next)
          }
        })
    : null
  const removeCatalogue = catalogueState.remove
  const askToRemoveCatalogue = removeCatalogue
    ? (url: string) =>
        void confirmAction({
          title:
            url === 'community'
              ? appCopy.settings.modulesSettingsTab.removeTheCommunityCatalogue
              : appCopy.settings.modulesSettingsTab.removeCatalogueUrl(url),
          body: appCopy.settings.modulesSettingsTab.installedStays,
          confirmLabel: appCopy.settings.modulesSettingsTab.remove,
          pendingLabel: appCopy.settings.modulesSettingsTab.removing,
          failed: appCopy.settings.modulesSettingsTab.couldNotRemoveCatalogue,
          act: () => removeCatalogue(url),
        })
    : null
  // The rarer actions: reading the catalogues again, adding one, and removing
  // the community catalogue or one that the person added.
  const removable = askToRemoveCatalogue
    ? catalogues.flatMap((catalogue) =>
        catalogue.kind === 'community'
          ? [
              {
                id: catalogue.id,
                url: 'community',
                label: appCopy.settings.modulesSettingsTab.removeCommunityCatalogue,
              },
            ]
          : catalogue.kind === 'added' && catalogue.url
            ? [
                {
                  id: catalogue.id,
                  url: catalogue.url,
                  label: appCopy.settings.modulesSettingsTab.removeNamedCatalogue(catalogue.name),
                },
              ]
            : [],
      )
    : []
  const moreItems: OverflowMenuItem[] = [
    { id: 'refresh', label: appCopy.settings.modulesSettingsTab.refreshCatalogues, onSelect: catalogueState.refresh },
    ...(promptToAddCatalogue
      ? [{ id: 'add', label: appCopy.settings.modulesSettingsTab.addCatalogue, onSelect: promptToAddCatalogue }]
      : []),
    ...(removable.length > 0 ? [{ kind: 'separator' as const, id: 'remove-separator' }] : []),
    ...removable.map((entry) => ({
      id: `remove:${entry.id}`,
      label: entry.label,
      destructive: true,
      onSelect: () => askToRemoveCatalogue?.(entry.url),
    })),
  ]

  return (
    <div role="tabpanel" id="settings-panel-modules" aria-labelledby="settings-tab-modules" className="space-y-5">
      <SettingsPageHeader title={appCopy.settings.modulesSettingsTab.extensions} />

      <RestartBanner
        title={restartTitle}
        onLater={() => {
          restartDismissedFor = waitingKey
          setRestartDismissed(waitingKey)
        }}
        onRestart={
          typeof restartApp === 'function'
            ? async () => {
                await restartApp().catch((error: unknown) =>
                  reportFailure(appCopy.settings.modulesSettingsTab.couldNotRestart, error),
                )
              }
            : null
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        {machinePicker}
        {/* The search takes the row's width, and a narrow window gives it a row of its own. */}
        <div className="flex min-w-[min(100%,16rem)] flex-1">
          <InboxSearchInput
            value={query}
            onChange={setQuery}
            ariaLabel={appCopy.settings.modulesSettingsTab.searchExtensions}
            placeholder={appCopy.settings.modulesSettingsTab.searchExtensions}
            trailing={
              <FilterMenu ariaLabel={appCopy.settings.modulesSettingsTab.filterExtensions} groups={filterGroups} />
            }
          />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <InstallMenu
            installing={extensions.installing}
            onFromFolder={
              extensions.installFromFolder && !folderRefusal ? () => void extensions.installFromFolder?.() : null
            }
            onDevelopmentFolder={
              extensions.installFromFolder && !developmentRefusal
                ? () => void extensions.installFromFolder?.('development')
                : null
            }
            onFromGit={installFromGit ? () => void installFromGit() : null}
          />
          <OverflowMenu
            ariaLabel={appCopy.settings.modulesSettingsTab.more}
            triggerTooltip={appCopy.settings.modulesSettingsTab.more}
            items={moreItems}
          />
        </div>
      </div>

      {(folderRefusal ?? developmentRefusal) ? (
        <InlineNotice tone="warn">{folderRefusal ?? developmentRefusal}</InlineNotice>
      ) : null}
      <ActionResultMessage message={extensions.message} />
      {extensions.listError ? (
        <SettingCard>
          <UnreadableRow
            label={appCopy.settings.modulesSettingsTab.installed}
            error={extensions.listError}
            onRetry={extensions.reload}
          />
        </SettingCard>
      ) : null}

      <ExtensionCatalogueApiContext.Provider value={catalogueApi}>
        {page ? (
          <ExtensionCataloguePage
            catalogue={page.catalogue}
            id={page.id}
            busy={extensions.installing || extensions.pendingId === page.id}
            refusalOf={refusalOf}
            onBack={() => setPage(null)}
            onInstall={installFromCatalogue}
            onUpdate={updateFromCatalogue}
          />
        ) : (
          <>
            {installedOnly ? null : (
              <CatalogueTroubles
                catalogues={catalogues.filter((catalogue) => !hiddenCatalogues.has(catalogue.id))}
                readError={catalogueState.error}
                reading={catalogueState.loading}
                onRetry={catalogueState.refresh}
              />
            )}

            {emptyList === 'nothing-matches' ? (
              <EmptyState density="list" title={appCopy.settings.modulesSettingsTab.nothingMatches(query.trim())} />
            ) : emptyList === 'nothing-here' ? (
              <EmptyState density="list" title={appCopy.settings.modulesSettingsTab.nothingHere} />
            ) : emptyList === 'nothing-installed' ? (
              <NoExtensionsInstalled />
            ) : null}

            {visibleReview.length + visibleInstalled.length > 0 ? (
              <section aria-labelledby={ids.installed} className="space-y-2">
                <SettingsSectionTitle id={ids.installed} count={visibleReview.length + visibleInstalled.length}>
                  {appCopy.settings.modulesSettingsTab.installed}
                </SettingsSectionTitle>
                <SettingCard as="ul" ariaLabel={appCopy.settings.modulesSettingsTab.installed}>
                  {visibleReview.map(row)}
                  {visibleInstalled.map(row)}
                </SettingCard>
              </section>
            ) : null}

            {listings.length > 0 ? (
              <section aria-labelledby={ids.available} className="space-y-2">
                <SettingsSectionTitle id={ids.available} count={listings.length}>
                  {appCopy.settings.modulesSettingsTab.available}
                </SettingsSectionTitle>
                <SettingCard as="ul" ariaLabel={appCopy.settings.modulesSettingsTab.available}>
                  <CatalogueListingRows
                    listings={listings}
                    onOpen={(catalogue, id) => setPage({ catalogue, id })}
                    busyId={extensions.pendingId ?? (extensions.installing ? installingId : null)}
                    refusalOf={refusalOf}
                    onInstall={installFromCatalogue}
                    onUpdate={updateFromCatalogue}
                  />
                </SettingCard>
              </section>
            ) : null}
            {readingCatalogues ? (
              <WaitingLine label={appCopy.settings.modulesSettingsTab.readingTheCatalogues} />
            ) : null}

            <RejectedFolders rejected={extensions.rejected} />

            {showBuiltIn ? (
              <section aria-labelledby={ids.builtIn} className="space-y-2">
                <SettingsSectionTitle id={ids.builtIn} count={builtInVisible.length}>
                  <LinkButton
                    ink="name"
                    size="inherit"
                    underline="never"
                    aria-expanded={builtInOpen}
                    aria-controls={ids.builtInList}
                    onClick={() => setBuiltInExpanded(!builtInOpen)}
                  >
                    <Chevron
                      open={builtInOpen}
                      className="mr-1 inline-block icon-sm align-middle text-[color:var(--text-subtle)]"
                    />
                    {appCopy.settings.modulesSettingsTab.builtIn}
                  </LinkButton>
                </SettingsSectionTitle>
                <Disclosure open={builtInOpen} id={ids.builtInList}>
                  <SettingCard as="ul" ariaLabel={appCopy.settings.modulesSettingsTab.builtIn}>
                    {builtInVisible.map((manifest) => (
                      <BuiltInRow
                        key={manifest.id}
                        manifest={manifest}
                        enabled={
                          studioModules.modules.get(manifest.id)?.enabled ?? selectModuleEnabled(overrides, manifest.id)
                        }
                        lockedBy={manifest.id === 'scheduled-agents' ? schedulesLockedBy : null}
                        studio={studioModules.modules.get(manifest.id)}
                        busy={studioModules.switching(manifest.id)}
                        onToggle={(next) => setModuleEnabled(manifest.id, next)}
                      />
                    ))}
                  </SettingCard>
                </Disclosure>
              </section>
            ) : null}
          </>
        )}
      </ExtensionCatalogueApiContext.Provider>

      {gitDialog ? (
        <GitInstallDialog
          initialUrl={gitDialog.url}
          folders={gitDialog.folders}
          {...(gitDialog.message ? { message: gitDialog.message } : {})}
          onCancel={() => setGitDialog(null)}
          onSubmit={(request) => void submitGitInstall(request)}
        />
      ) : null}
      <ApprovalReviewDialog
        module={reviewing}
        machine={extensions.machine}
        icon={reviewing ? <ExtensionMark module={reviewing} doorIcon={null} size={40} /> : null}
        meta={
          reviewing
            ? [publisherName(reviewing.manifest), sourceLabel(reviewing), `v${reviewing.manifest.version}`]
                .filter(Boolean)
                .join(' · ')
            : ''
        }
        care={reviewAccess.care}
        standard={reviewAccess.standard}
        busy={reviewing !== null && extensions.pendingId === reviewing.manifest.id}
        onCancel={() => setReviewing(null)}
        onApprove={() => {
          if (!reviewing) return
          void extensions.approveAndEnable(reviewing).then((ok) => {
            if (ok) setReviewing(null)
          })
        }}
      />
    </div>
  )
}
