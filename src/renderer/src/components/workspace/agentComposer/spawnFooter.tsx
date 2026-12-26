import React, { type JSX } from 'react'

import {
  ChipButton,
  Popover,
  Tooltip,
  setCliPermissionPreset,
  useCliPermissionMode,
  useCliPermissionPreset,
} from '../../ui'
import { ChevronDownIcon } from '../../AppIcons'
import { MENU_GROUP_LABEL_CLASS, MENU_LIST_CLASS } from '../../ui/menuClasses'
import {
  agentPermissionOptions,
  agentPermissionChipLabel,
  focusActivePresetRow,
  PermissionPresetMenuRows,
  PresetGlyph,
  selectedPermissionOption,
  type PermissionModeOption,
} from './agentSpawnShared'
import type { AgentCli, CliPermissionPreset } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import {
  conversationPermissionModes,
  conversationPermissionPresetRefusals,
} from '../../../../../shared/conversation-harness'
import { copy as appCopy } from '../../../../../shared/copy'
import { policyAllowsPermissionLevel } from '../../../../../shared/policy/policy-limits'
import { useManagedPolicy, type WindowManagedPolicy } from '../../../studio/managedPolicy'
import { permissionUnderPolicy } from '../newWorkspace/policyCliOptions'

// The permission choice of the launch surface's model picker, and of a running chat.

// The accessible name carries the mode's full name: "Permissions: Bypass
// permissions" says which safeguard is off.
function permissionAccessibleName(
  options: readonly PermissionModeOption[],
  preset: CliPermissionPreset,
  mode: string | null | undefined,
): string {
  return appCopy.workspace.agentComposer.spawnFooter.permissions2(agentPermissionChipLabel(options, preset, mode))
}

/**
 * The rows a permission menu for `cli` lists: the CLI's modes under its own
 * names, from its manifest. A chat lists only the CLI's own modes its runtime
 * maps (`modes`, a running chat's capability, else what the CLI's chat
 * runtime declares); a preset's own mode is always listed, and a preset the
 * chat cannot run is dimmed by the caller with its reason.
 */
export function usePermissionModeOptions(
  cli: AgentCli | null | undefined,
  launch?: 'chat' | 'terminal',
  chatModes?: readonly string[],
): PermissionModeOption[] {
  const specs = useWorkspaceStore((state) =>
    cli ? state.pluginCatalogEntries.find((entry) => entry.id === cli)?.permissionModes : undefined,
  )
  return React.useMemo(
    () => (launch === 'chat' ? chatPermissionModeOptions(cli, specs, chatModes) : agentPermissionOptions(specs)),
    [chatModes, cli, launch, specs],
  )
}

/** The rows for a chat on `cli`, from the modes that its manifest names. */
export function chatPermissionModeOptions(
  cli: AgentCli | null | undefined,
  specs: Parameters<typeof agentPermissionOptions>[0],
  chatModes?: readonly string[],
): PermissionModeOption[] {
  const own = chatModes ?? conversationPermissionModes(cli)
  return agentPermissionOptions(specs).filter((option) => !option.mode || own.includes(option.mode))
}

/**
 * Permissions for the CLI of the row the picker is currently on — a dropdown at the
 * trailing end of the picker's one row, sitting immediately right of the effort
 * dropdown (owner, 2026-09-05). Two controls of the same kind, on the same
 * line: effort on the left, permissions on the right.
 *
 * A menu rather than an inline strip, deliberately. Each preset carries a
 * sentence explaining what it does — and one of them turns a safeguard off —
 * which is exactly the case the design system sends to radio rows rather than a
 * segmented control ("longer labels, or choices that need a hint sentence each,
 * belong to radio rows"). The rows are the ones the live-agent pill opens, so
 * there is one rendering of the choice in the app, not two.
 *
 * The value is remembered PER CLI (`cliPermissionPresets`), not once for the
 * app and not per model: the preset is a property of the runtime the row
 * names, which is why this control moved inside the picker rather than
 * standing beside it, and choosing it on one Claude Code model chooses it for
 * every Claude Code model. A CLI nobody has set reads `fallback` — the
 * app-wide default Settings still owns — so nothing moves until someone
 * chooses here.
 */
export function SpawnPermissionFooter({
  cli,
  fallback,
  launch,
  managed: machine,
}: {
  cli: AgentCli
  fallback: CliPermissionPreset
  /**
   * What the launch starts: a chat, or an agent in a terminal. Each can be held
   * to a different set of presets, and the rows it cannot take are dimmed with
   * the reason. Absent, every row is offered.
   */
  launch?: 'chat' | 'terminal'
  /** The managed policy of the launch's machine, null for none. Absent reads this window's own. */
  managed?: WindowManagedPolicy | null
}): JSX.Element {
  const own = useManagedPolicy()
  const managed = machine === undefined ? own : machine
  const { preset, mode } = permissionUnderPolicy(
    managed?.policy ?? null,
    useCliPermissionPreset(cli, fallback),
    useCliPermissionMode(cli),
  )
  const options = usePermissionModeOptions(cli, launch)
  const refusals = useLaunchPermissionRefusals(cli, launch)
  const disabledReasons = { ...refusals, ...policyPermissionRefusals(managed, options) }
  return (
    <PermissionFooter
      options={options}
      preset={preset}
      mode={mode}
      disabledReasons={disabledReasons}
      onSelect={(next) => setCliPermissionPreset(cli, next.value, next.mode)}
    />
  )
}

/** The rows above the managed policy's permission cap, by row id, each with the line that says who refuses it. */
export function policyPermissionRefusals(
  managed: WindowManagedPolicy | null,
  options: readonly PermissionModeOption[],
): Partial<Record<string, string>> {
  if (!managed) return {}
  const reason = appCopy.workspace.agentComposer.spawnFooter.notAllowedBy(managed.organization)
  return Object.fromEntries(
    options
      .filter((option) => !policyAllowsPermissionLevel(managed.policy, option.value))
      .map((option) => [option.id, reason]),
  )
}

/**
 * The presets a launch of `cli` cannot be held to, each with the one line its
 * row shows. A chat's come from the runtime's own limits
 * (`conversationPermissionPresetRefusals`); a terminal agent's from the presets
 * its manifest names a setting for, which main lists with the plugin. A CLI
 * the catalog has not listed yet dims nothing: the launch refuses a preset it
 * cannot take and says why.
 */
export function useLaunchPermissionRefusals(
  cli: AgentCli,
  launch: 'chat' | 'terminal' | undefined,
): Partial<Record<CliPermissionPreset, string>> | undefined {
  const entry = useWorkspaceStore((state) =>
    launch === 'terminal' ? state.pluginCatalogEntries.find((candidate) => candidate.id === cli) : undefined,
  )
  return React.useMemo(() => {
    if (launch === 'chat') return conversationPermissionPresetRefusals(cli)
    if (launch !== 'terminal' || !entry?.permissionPresets) return undefined
    const declared = entry.permissionPresets
    return Object.fromEntries(
      (['none', 'manual', 'auto', 'bypass'] as const)
        .filter((preset) => !declared.includes(preset))
        .map((preset) => [preset, appCopy.workspace.agentComposer.spawnFooter.noTerminalSetting(entry.displayName)]),
    )
  }, [cli, entry, launch])
}

// The permission chip's name on its trigger, which the shortcut presses.
const PERMISSION_MENU_ID = 'permissions'

/**
 * Press the permission chip the way a click would, the one in an open model
 * picker first. Whether a chip was there to press.
 */
export function pressPermissionMenu(): boolean {
  const selector = `[data-footer-menu="${PERMISSION_MENU_ID}"]`
  const trigger =
    document.querySelector<HTMLElement>(`[data-model-picker] ${selector}`) ??
    document.querySelector<HTMLElement>(selector)
  if (!trigger) return false
  trigger.click()
  return true
}

/**
 * The permission shortcut (`chat.permissionMode.open`) for a composer whose
 * model picker holds the permission chip: with the picker open the chip is
 * pressed at once, and with it closed the picker opens and the chip is pressed
 * once the picker has drawn.
 */
export function usePermissionMenuShortcut(pickerOpen: boolean, openPicker: () => void): () => void {
  const pending = React.useRef(false)
  React.useEffect(() => {
    if (!pickerOpen || !pending.current) return
    pending.current = false
    const frame = requestAnimationFrame(() => void pressPermissionMenu())
    return () => cancelAnimationFrame(frame)
  }, [pickerOpen])
  return React.useCallback(() => {
    if (pickerOpen) {
      pressPermissionMenu()
      return
    }
    pending.current = true
    openPicker()
  }, [pickerOpen, openPicker])
}

/**
 * The permission dropdown itself, over a value the host owns. The launcher's
 * `SpawnPermissionFooter` binds it to the per-CLI memory, on the picker's
 * trailing row; a running chat binds it to that chat's own preset, which a
 * live session changes in place, as a chip of its own in the chat box. Same
 * chip and same rows either way.
 */
export function PermissionFooter({
  options,
  preset,
  mode,
  onSelect,
  disabled = false,
  disabledReasons,
  placement = 'top-end',
  clearOf,
}: {
  /** The CLI's modes, from `usePermissionModeOptions`. */
  options: readonly PermissionModeOption[]
  preset: CliPermissionPreset
  /** The CLI's own mode at `preset`, when it is not the preset's own. */
  mode?: string | null
  onSelect: (next: PermissionModeOption) => void
  /** Locks the rows while a live change is in flight. */
  disabled?: boolean
  /** Rows this agent cannot run, by row id (a preset's own mode is keyed by the preset), each with its reason. */
  disabledReasons?: Partial<Record<string, string>>
  /** Which side the menu opens on: the end of a trailing row, the start of a leading one. */
  placement?: 'top-start' | 'top-end' | 'bottom-end'
  /** The card that the menu opens off the edge of (`Popover`). */
  clearOf?: string
}): JSX.Element {
  const [open, setOpen] = React.useState(false)
  const ariaLabel = permissionAccessibleName(options, preset, mode)
  const refused = disabledReasons?.[preset]
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel={ariaLabel}
      popupRole="menu"
      placement={placement}
      clearOf={clearOf}
      // The rows need the width their summaries were written for, and they land
      // focus on the checked row.
      surfaceClassName={`w-[300px] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={focusActivePresetRow}
      renderTrigger={({ ref, triggerProps, togglePopover }) => {
        // The tooltip wraps the BUTTON, never the Popover: it attaches its
        // handlers by cloning its child, and a component that does not forward
        // them swallows the tooltip silently.
        const button = (
          <ChipButton
            ref={ref}
            variant="raised"
            // Bypass is WARN, not danger: `danger` is the error tone, and the preset
            // wears amber everywhere else in the app. So is a preset this agent
            // cannot run (an app-wide default a CLI has no setting for), which says
            // why on hover rather than reading as if it would hold.
            tint={preset === 'bypass' || refused ? 'var(--tone-warn)' : undefined}
            aria-label={ariaLabel}
            onClick={togglePopover}
            className="shrink-0"
            data-footer-menu={PERMISSION_MENU_ID}
            {...triggerProps}
          >
            <PresetGlyph preset={preset} mode={selectedPermissionOption(options, preset, mode)?.mode} />
            {/* The chip names the mode, not the sentence behind it — the surface
                carries no explanatory copy (owner, 2026-08-04). */}
            {agentPermissionChipLabel(options, preset, mode)}
            <ChevronDownIcon className="size-icon-xs shrink-0 text-[color:var(--text-disabled)]" />
          </ChipButton>
        )
        return refused ? (
          <Tooltip content={refused} placement="top">
            {button}
          </Tooltip>
        ) : (
          button
        )
      }}
    >
      <div className="w-full">
        <p className={MENU_GROUP_LABEL_CLASS}>{appCopy.workspace.agentComposer.spawnFooter.permissions}</p>
        <PermissionPresetMenuRows
          options={options}
          value={preset}
          mode={mode}
          disabled={disabled}
          disabledReasons={disabledReasons}
          onSelect={(next) => {
            onSelect(next)
            setOpen(false)
          }}
        />
      </div>
    </Popover>
  )
}
