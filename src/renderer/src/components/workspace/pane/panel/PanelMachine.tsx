import { machineNameOf } from '../../../../../../shared/machine-identity'
import type { ChatPanelMachine } from '../../../panels/agentChat/chatPanelStore'
import { shortMachineName } from '../../../remote/machineRowModel'
import { MachineGlyph } from '../../../ui'

/** The machine a chat runs on, by its mark and its name, in a card's head. */
export function PanelMachine({ machine }: { machine: ChatPanelMachine }) {
  return (
    <>
      <MachineGlyph identity={machine.identity} />
      <span className="min-w-0 truncate">{machineNameOf(machine.identity, shortMachineName(machine.name))}</span>
    </>
  )
}
