import type { WorkspaceMemorySample } from '../../../../shared/electron-api'
import { copy } from '../../../../shared/copy'
import type { WorkspaceDiagnosticsRollup } from './aggregateDiagnostics'

export type RunningChat = {
  id: string
  name: string
  /** Null where this computer cannot say. */
  memoryBytes: number | null
  openedAt: number | null
  /** What this window knows of the chat's terminals; null when it has none. */
  terminals: WorkspaceDiagnosticsRollup | null
}

/**
 * Every chat that runs something, whether that is an agent, whose memory main
 * reports, or a terminal, which this window lists: heaviest first. A terminal
 * that ended or was suspended stays in the window's list and runs nothing, so
 * a chat with no other is left out.
 */
export function runningChats(input: {
  workspaces: readonly WorkspaceDiagnosticsRollup[]
  memory: ReadonlyMap<string, WorkspaceMemorySample>
  names: ReadonlyMap<string, string>
}): RunningChat[] {
  const terminals = new Map(input.workspaces.map((workspace) => [workspace.workspaceId, workspace]))
  const withTerminals = input.workspaces.filter((workspace) => workspace.liveTerminalCount > 0)
  return [...new Set([...input.memory.keys(), ...withTerminals.map((workspace) => workspace.workspaceId)])]
    .map((id) => {
      const memory = input.memory.get(id)
      return {
        id,
        name: input.names.get(id) ?? copy.diagnostics.diagnosticsContent.unnamedChat,
        memoryBytes: memory?.totalMemoryBytes ?? null,
        openedAt: memory?.becameLiveAt ?? null,
        terminals: terminals.get(id) ?? null,
      }
    })
    .sort((a, b) => (b.memoryBytes ?? 0) - (a.memoryBytes ?? 0) || a.name.localeCompare(b.name))
}
