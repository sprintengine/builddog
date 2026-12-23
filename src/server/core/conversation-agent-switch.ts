import type { StudioCliRuntime } from '../../../packages/studio-protocol/src/public'
import { conversationPermissionModes } from '../../shared/conversation-harness'
import { isLooserCliPermissionPreset, type CliPermissionPreset } from '../../shared/cli-permission-preset'
import { policyAllowsPermissionLevel } from '../../shared/policy/policy-limits'
import { machinePolicy } from '../policy/machine-policy'
import type { ConversationSwitchUndo } from '../../shared/conversation-runtime'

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
 *
 * A mode of the chat's own is stricter in some way than its preset says
 * (Accept edits sits at Auto, and asks before each command). Where the new
 * agent has no such mode, the chat gets the next stricter preset.
 */
export function switchPermission(
  current: { preset: CliPermissionPreset; mode?: string; readOnly: boolean },
  row: StudioCliRuntime,
  offered: readonly CliPermissionPreset[] | undefined,
): SwitchPermission | null {
  const modes = chatModes(row, offered)
  const picked = ({ preset, id, label }: RowMode): SwitchPermission => ({ preset, mode: { id, label } })
  if (current.readOnly) {
    const mode = modes.find((entry) => entry.readOnly)
    return mode ? picked(mode) : null
  }
  const same = modes.find((entry) => entry.id === current.mode && entry.preset === current.preset)
  if (same) return picked(same)
  const loosest: readonly CliPermissionPreset[] = ['bypass', 'auto', 'manual']
  const preset = loosest.find(
    (entry) =>
      hasPreset(row, offered, entry) &&
      // Nothing is stricter than Manual, which asks about each step.
      (current.mode && entry !== 'manual'
        ? isLooserCliPermissionPreset(current.preset, entry)
        : !isLooserCliPermissionPreset(entry, current.preset)),
  )
  return preset ? { preset } : null
}

/** Whether a chat with the agent runs at a preset: as its adapter says, else the CLI's row, under the managed policy. */
function hasPreset(
  row: StudioCliRuntime,
  offered: readonly CliPermissionPreset[] | undefined,
  preset: CliPermissionPreset,
): boolean {
  const runs = offered ?? row.permissionPresets
  return (!runs || runs.includes(preset)) && policyAllowsPermissionLevel(machinePolicy(), preset)
}

/** The modes that a chat with the agent can run: the row lists a terminal's as well. */
function chatModes(row: StudioCliRuntime, offered: readonly CliPermissionPreset[] | undefined): RowMode[] {
  const runs = conversationPermissionModes(row.id)
  return rowModes(row).filter((mode) => runs.includes(mode.id) && hasPreset(row, offered, mode.preset))
}

export type SwitchDecision = {
  permission: SwitchPermission
  /** The permission is the one that the chat had before the move that this one takes back. */
  restored: boolean
  effort: string | undefined
  /** Whether the chat runs at the faster speed after the move. */
  fast: boolean
  /** What taking this move back would put back. */
  undo: ConversationSwitchUndo
}

/**
 * How a chat runs after a move, or null when the new agent has no permission
 * as strict. A move that takes the last one back (`back`) puts back the
 * permission and the effort that the chat had, `none` included. The permission
 * only while the person has not changed it since, the agent still offers it
 * under this machine's policy, and it is within the caller's own `limit`.
 *
 * The faster speed can cost more, so a move never turns it on for a person: it
 * stays on only where the new model has one (`hasFast`), and it comes back only
 * where a move had dropped it and the person has not changed it since.
 */
export function decideSwitch(input: {
  now: NonNullable<ConversationSwitchUndo['had']>
  readOnly: boolean
  undo: ConversationSwitchUndo | undefined
  back: boolean
  row: StudioCliRuntime
  offered: readonly CliPermissionPreset[] | undefined
  efforts: readonly string[]
  hasFast: boolean
  limit: CliPermissionPreset | undefined
}): SwitchDecision | null {
  const { now, undo, back, row, offered, efforts, limit } = input
  const gave = undo?.gave
  const before = undo?.had && gave?.preset === now.preset && gave.mode === now.mode ? undo.had : undefined
  const mode = before?.mode ? chatModes(row, offered).find((entry) => entry.id === before.mode) : undefined
  const restored =
    back &&
    before !== undefined &&
    hasPreset(row, offered, before.preset) &&
    (!before.mode || mode?.preset === before.preset) &&
    !(limit && isLooserCliPermissionPreset(before.preset, limit))
  const permission = restored
    ? { preset: before.preset, ...(mode ? { mode: { id: mode.id, label: mode.label } } : {}) }
    : switchPermission({ ...now, readOnly: input.readOnly }, row, offered)
  if (!permission) return null
  const { fast: _fast, ...ran } = before ?? now
  const hadFast = undo?.had && gave?.fast === now.fast ? undo.had.fast : now.fast
  const had = {
    ...ran,
    effort: undo?.had ? undo.had.effort : now.effort,
    ...(hadFast ? { fast: hadFast } : {}),
  }
  const fast = input.hasFast && (back ? hadFast : now.fast) === true
  return {
    permission,
    restored,
    effort: back ? had.effort : now.effort && efforts.includes(now.effort) ? now.effort : undefined,
    fast,
    undo: {
      had,
      gave: {
        preset: permission.preset,
        ...(permission.mode ? { mode: permission.mode.id } : {}),
        ...(fast ? { fast } : {}),
      },
    },
  }
}
