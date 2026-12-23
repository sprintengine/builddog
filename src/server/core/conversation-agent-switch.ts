import type { StudioCliRuntime } from '../../../packages/studio-protocol/src/public'
import { conversationPermissionModes } from '../../shared/conversation-harness'
import { isLooserCliPermissionPreset, type CliPermissionPreset } from '../../shared/cli-permission-preset'

// What a chat may do once another agent has it (`setModel` with a `cli`): the
// preset it ran at where that agent has it, else the nearest stricter one.
// Never a looser one, because the person chose it for the agent they had.

/** A mode that an agent's row on `cliRuntimes.list` offers, as much of it as is read here. */
type RowMode = { id: string; label: string; preset: CliPermissionPreset; readOnly: boolean }

/** `row.permissionModes`, whose members the protocol leaves open. */
export function rowModes(row: StudioCliRuntime | undefined): RowMode[] {
  const modes = Array.isArray(row?.permissionModes) ? (row.permissionModes as Array<Partial<RowMode>>) : []
  return modes.flatMap((mode) =>
    typeof mode?.id === 'string' && mode.preset
      ? [{ id: mode.id, label: mode.label ?? mode.id, preset: mode.preset, readOnly: mode.readOnly === true }]
      : [],
  )
}

export type SwitchPermission = { preset: CliPermissionPreset; mode?: { id: string; label: string } }

/**
 * The permission for the new agent, or null when it has none as strict.
 * `offered` is what a chat with that agent can run at. `none` is never chosen,
 * and never kept: it leaves an agent to its own configuration, and one that
 * asks says nothing of how much the other one asks.
 */
export function switchPermission(
  current: { preset: CliPermissionPreset; readOnly: boolean },
  row: StudioCliRuntime,
  offered: readonly CliPermissionPreset[] | undefined,
): SwitchPermission | null {
  const has = (preset: CliPermissionPreset) =>
    (!row.permissionPresets || row.permissionPresets.includes(preset)) && (!offered || offered.includes(preset))
  if (current.readOnly) {
    // Only a mode that a chat can run: the row lists a terminal's as well.
    const runs = conversationPermissionModes(row.id)
    const mode = rowModes(row).find((entry) => entry.readOnly && runs.includes(entry.id) && has(entry.preset))
    return mode ? { preset: mode.preset, mode: { id: mode.id, label: mode.label } } : null
  }
  const strictest: readonly CliPermissionPreset[] = ['bypass', 'auto', 'manual']
  const preset = strictest.find((entry) => has(entry) && !isLooserCliPermissionPreset(entry, current.preset))
  return preset ? { preset } : null
}
