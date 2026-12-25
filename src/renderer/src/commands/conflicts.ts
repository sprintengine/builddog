import { collapseDuplicateKeybindings } from './keybindings'
import type { CommandDefinition, CommandScope } from './types'
import { defaultKeybindingsHere } from './browserKeymap'

type KeybindingConflictSeverity = 'blocking' | 'warning'

export type KeybindingConflict = {
  severity: KeybindingConflictSeverity
  keybinding: string
  conflictingCommandId: string
  conflictingCommandTitle: string
}

export type KeybindingConflictCandidate = {
  commandId: string
  commandTitle?: string
  keybindings: readonly string[]
  scopes: readonly CommandScope[]
}

// `panel:*` scopes form one open family that is USUALLY exclusive (module
// panel scopes derive from the single active workspace's mode), so same-key
// bindings across two panel scopes warn rather than block. They are not
// strictly exclusive — a module can push more than one panel scope, and
// feature contexts can ride foreign modes — in which co-active cases the
// dispatcher resolves the tie by registration order (shell first).
// Editor/terminal keep their fixed exclusive pair.
const EXCLUSIVE_PAIR: readonly CommandScope[] = ['editor', 'terminal']

function isPanelScope(scope: CommandScope): boolean {
  return scope.startsWith('panel:')
}

function scopesOverlap(a: readonly CommandScope[], b: readonly CommandScope[]): boolean {
  return a.includes('global') || b.includes('global') || a.some((scope) => b.includes(scope))
}

/** How the same keys clash in these scopes: outright, only in name, or not at all. */
function conflictSeverity(a: readonly CommandScope[], b: readonly CommandScope[]): KeybindingConflictSeverity | null {
  if (scopesOverlap(a, b)) return 'blocking'
  const bothPanels = a.some(isPanelScope) && b.some(isPanelScope)
  const bothExclusive =
    a.some((scope) => EXCLUSIVE_PAIR.includes(scope)) && b.some((scope) => EXCLUSIVE_PAIR.includes(scope))
  return bothPanels || bothExclusive ? 'warning' : null
}

function toCandidate(command: CommandDefinition | KeybindingConflictCandidate): KeybindingConflictCandidate {
  const isDefinition = 'id' in command
  return {
    commandId: isDefinition ? command.id : command.commandId,
    commandTitle: isDefinition ? command.title : command.commandTitle,
    keybindings: isDefinition ? defaultKeybindingsHere(command.defaultKeybindings ?? []) : command.keybindings,
    scopes: command.scopes,
  }
}

export function findKeybindingConflicts(
  candidateInput: CommandDefinition | KeybindingConflictCandidate,
  commandInputs: readonly (CommandDefinition | KeybindingConflictCandidate)[],
): KeybindingConflict[] {
  const candidate = toCandidate(candidateInput)
  const candidateKeys = collapseDuplicateKeybindings(candidate.keybindings)
  const conflicts: KeybindingConflict[] = []

  for (const commandInput of commandInputs) {
    const command = toCandidate(commandInput)
    if (command.commandId === candidate.commandId) continue
    const severity = conflictSeverity(candidate.scopes, command.scopes)
    if (!severity) continue
    const commandKeys = collapseDuplicateKeybindings(command.keybindings)
    for (const keybinding of candidateKeys) {
      if (!commandKeys.includes(keybinding)) continue
      conflicts.push({
        severity,
        keybinding,
        conflictingCommandId: command.commandId,
        conflictingCommandTitle: command.commandTitle ?? command.commandId,
      })
    }
  }

  return conflicts
}

export function hasBlockingKeybindingConflict(conflicts: readonly KeybindingConflict[]): boolean {
  return conflicts.some((conflict) => conflict.severity === 'blocking')
}
