import { useEffect, useRef } from 'react'

import {
  STUDIO_AGENT_SYNC_TAKEN_CAPABILITY,
  type AgentSyncTaken,
} from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { machineNameOf, resolveMachineIdentity } from '../../../../shared/machine-identity'
import { showToast } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { followWindowStudioPush } from '../../studio/windowStudioPush'
import { openPathOnThisComputer } from '../../utils/openAnyFile'
import { LinkButton } from '../ui/LinkButton'

// When agent sync on this machine takes a newer setup from a paired machine
// and that changes files in BuildDog's agent folders here, the person is told
// once, in a toast that names the machine and lists the files. Each file in
// the list opens in the app's own editor. The server says so once for each
// sync that changed files (`agentSync.taken`), never for a sync that changed
// nothing. Only this window's own machine is followed, because the files are
// on its disk, and only the primary window says it, so that two windows do
// not show the same toast twice. The phone has no file to open and is not
// told. The server's log keeps the same line, so a toast that was missed
// loses nothing. When this machine joined and took the setup that its paired
// machines share, the toast says so, and says that its own copy was kept.

/** How many files the toast lists before it says how many more there are. */
const LISTED = 5

/** The file's own name, from the name that the server gives it (`claude/CLAUDE.md`). */
function baseName(name: string): string {
  return name.slice(name.lastIndexOf('/') + 1)
}

/** Show the toast for one sync that changed files here. `open` opens one file by its full path. */
export function showAgentSyncTakenToast(taken: AgentSyncTaken, open: (path: string) => void): void {
  const words = copy.workspace.useAgentSyncTakenToast
  const { files } = taken
  if (files.length === 0) return
  // The name that the owner gave the machine in Settings › Machines, else its own.
  const marks = useWorkspaceStore.getState().appSettings.machineMarks
  const machineName = machineNameOf(
    resolveMachineIdentity({ kind: 'paired', name: taken.machineName }, marks),
    taken.machineName,
  )
  const listed = files.slice(0, LISTED)
  const more = files.length - listed.length
  showToast({
    tone: 'neutral',
    // A machine that joined took the setup that the others share, and kept its own first (owner ruling 2026-12-19).
    title: taken.kept
      ? words.tookSetupFrom(machineName)
      : files.length === 1
        ? words.oneFileUpdated(baseName(files[0]!.name), machineName)
        : words.filesUpdated(files.length, machineName),
    ...(taken.kept ? { description: words.keptYourCopy } : {}),
    content: (
      <div className="mt-1 flex flex-col gap-0.5">
        {listed.map((file) => (
          <LinkButton key={file.path} layout="row" title={file.path} onClick={() => open(file.path)}>
            <span className="truncate">{file.name}</span>
          </LinkButton>
        ))}
        {more > 0 ? <div className="text-meta text-[color:var(--text-muted)]">{words.andMore(more)}</div> : null}
      </div>
    ),
  })
}

/**
 * Follow `agentSync.taken` on this window's own machine while `enabled`, and
 * show its toast. `workspaceId` answers the workspace that the person is in
 * when a file is opened (empty for none).
 */
export function useAgentSyncTakenToast(enabled: boolean, workspaceId: string | null): void {
  const workspace = useRef(workspaceId)
  workspace.current = workspaceId
  useEffect(() => {
    if (!enabled) return
    return followWindowStudioPush({
      topic: 'agentSync.taken',
      params: {},
      capability: STUDIO_AGENT_SYNC_TAKEN_CAPABILITY,
      onPayload: (taken) =>
        showAgentSyncTakenToast(taken, (path) =>
          openPathOnThisComputer({ workspaceId: workspace.current ?? '', path }),
        ),
    })
  }, [enabled])
}
