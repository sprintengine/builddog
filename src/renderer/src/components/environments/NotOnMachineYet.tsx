import type { JSX } from 'react'

import { EmptyState } from '../ui/EmptyState'
import { copy } from '../../../../shared/copy'

// What a pane says beside a chat whose machine this window cannot open it on
// (`paneReachOf`): the files and shells of a machine that a paired desktop
// carries this window to. Never this computer's files or shell in its place.

/**
 * What Files says in a chat on another machine: its folder is that machine's,
 * which this version does not open from here. No folder of this computer's is
 * offered in its place: picking one would move the chat off its machine.
 */
export function FilesOnMachineLater({ machine }: { machine: string }): JSX.Element {
  return <EmptyState title={copy.environments.notOnMachineYet.thisChatSFolderIs(machine)} />
}

export function NotOnMachineYet({ what, machine }: { what: string; machine: string }): JSX.Element {
  return <EmptyState title={copy.environments.notOnMachineYet.onCannotBeOpened(what, machine)} />
}
