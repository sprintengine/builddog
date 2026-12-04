import React from 'react'

import type { Tone } from '../ui/tokens'
import { sessionCounts, sessionsAttentionTone } from './workspaceManagerHelpers'
import {
  REMOTE_PAGE_WIDTH,
  remoteGlyphState,
  remoteGlyphToneClass,
  remoteGlyphTooltip,
  useOpenRemoteSettings,
} from './topbar/remoteGlyph'
import { SESSIONS_PAGE_WIDTH, SessionsPopover, type SessionGroup, type SessionItem } from './topbar/SessionsPopover'
import { useTailnetPresence } from './topbar/useTailnetPresence'
import { useEnvironments } from '../../hooks/useEnvironments'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { PROCESSES_PAGE_WIDTH, ProcessesPopover } from './topbar/ProcessesPopover'
import type { KnownChat } from './topbar/processesModel'
import { processesRowCounts, useProcesses } from './topbar/useProcesses'
import type { AccountBadge, AccountMenuOpenAt, AccountMenuRow } from './SidebarAccountBar'
import { copy } from '../../../../shared/copy'

// Remote, Sessions and Processes, behind the avatar (owner ruling 2026-11-07).
// Processes is what agents started on this machine and left running, and the
// built-in browser's tabs, beside Sessions, the agents themselves. Each is a
// page of the account menu: its row slides the menu to its list, and the back
// arrow, ArrowLeft and Escape slide back (one sliding menu everywhere, owner
// ruling 2026-12-03). The avatar wears what the rows say, or it would go quiet
// inside a menu: a pair request waiting, which asks for a person, else how many
// sessions are running or failed, its tone saying which.
//
// An OS notification about a pair request opens the account menu at its
// Remote page.

// The Remote page's body arrives when it is first opened, not with the boot
// chunk: machine rows, pair-request cards and the tailnet panel model.
const RemotePopover = React.lazy(() => import('./topbar/RemotePopover').then((m) => ({ default: m.RemotePopover })))

/** What the Sessions page needs to act on a session: the window's own handlers. */
export type AccountSessionActions = {
  workspaceOrder: Map<string, number>
  onOpen: (item: SessionItem) => void | Promise<void>
  onPause: (item: SessionItem) => void
  onStop: (item: SessionItem) => void
  onStopGroup: (group: SessionGroup, items: SessionItem[]) => void | Promise<void>
}

/** Tells its owner whether the page that holds it is on the account menu's stack. */
function WhileShown({ onShown, children }: { onShown: (shown: boolean) => void; children: React.ReactNode }) {
  React.useEffect(() => {
    onShown(true)
    return () => onShown(false)
  }, [onShown])
  return <>{children}</>
}

function ProcessesPage({
  processes,
  onShown,
}: {
  processes: ReturnType<typeof useProcesses>
  onShown: (shown: boolean) => void
}) {
  const workspaces = useWorkspaceStore((state) => state.workspaces)
  const chats = React.useMemo(
    () => new Map<string, KnownChat>(workspaces.map((workspace) => [workspace.id, workspace])),
    [workspaces],
  )
  return (
    // The list is read every few seconds while its page is in the menu, as it
    // was while its own pop-up was open.
    <WhileShown onShown={onShown}>
      <ProcessesPopover view={processes.view} chats={chats} onStop={processes.stop} onCloseTab={processes.closeTab} />
    </WhileShown>
  )
}

function RemotePage({
  presence,
  onLeave,
}: {
  presence: ReturnType<typeof useTailnetPresence>
  /** The menu closes as Settings opens in its place. */
  onLeave: () => void
}) {
  const openRemoteSettings = useOpenRemoteSettings()
  const environments = useEnvironments()
  return (
    <React.Suspense fallback={null}>
      <RemotePopover
        presence={presence}
        environments={environments}
        onOpenRemoteSettings={() => {
          onLeave()
          openRemoteSettings()
        }}
      />
    </React.Suspense>
  )
}

export function useAccountSurfaces({
  sessions,
  sessionsOffered,
  accountOpen,
  setAccountOpen,
  setNotificationsOpen,
}: {
  sessions: readonly SessionItem[]
  sessionsOffered: boolean
  accountOpen: boolean
  setAccountOpen: React.Dispatch<React.SetStateAction<boolean>>
  setNotificationsOpen: React.Dispatch<React.SetStateAction<boolean>>
}) {
  // Remote presence: pushed, never polled.
  const presence = useTailnetPresence()
  const environments = useEnvironments()
  const remoteState = remoteGlyphState(presence, environments)
  // Whether the Processes page is on the menu's stack: the list is read every
  // few seconds then, and now and then otherwise for the row's count.
  const [processesShown, setProcessesShown] = React.useState(false)
  const processes = useProcesses(processesShown)
  // Where the menu opens when something outside it asked for a page. It is
  // spent as the menu closes, so the avatar itself always opens the first page.
  const [openAt, setOpenAt] = React.useState<AccountMenuOpenAt | null>(null)
  React.useEffect(() => {
    if (!accountOpen) setOpenAt(null)
  }, [accountOpen])
  // An OS notification about a pair request or a machine's answer was clicked
  // (pair-from-the-scan-and-stay-paired, phase 3): main brought the window
  // forward, and this opens the account menu at Remote, the page that the
  // banner pointed at.
  React.useEffect(() => {
    if (typeof window.api.onRemoteOpenRequested !== 'function') return
    return window.api.onRemoteOpenRequested(() => {
      setNotificationsOpen(false)
      setOpenAt((current) => ({ page: 'remote', request: (current?.request ?? 0) + 1 }))
      setAccountOpen(true)
    })
  }, [setAccountOpen, setNotificationsOpen])
  const closeMenu = React.useCallback(() => setAccountOpen(false), [setAccountOpen])

  // Counted apart: a failed session wants looking at, but it is not running.
  const sessionCount = sessionCounts(sessions)
  const sessionsListed = sessionCount.running + sessionCount.failed
  const sessionsMeta =
    sessionsListed > 0 ? copy.workspace.accountSurfaces.sessionsMeta(sessionCount.running, sessionCount.failed) : null
  // Absent while the feature is off and no machine is paired, as the glyph was:
  // not present-but-empty. A pair request either way keeps it, so the page an
  // OS notification about one asks for is always there.
  const pairingWaiting = (presence.status?.pairRequests.length ?? 0) > 0 || presence.meshRequests.length > 0
  const remoteRow: AccountMenuRow | null =
    remoteState.visible || pairingWaiting
      ? {
          meta:
            remoteState.requestCount > 0
              ? `${remoteState.requestCount} waiting`
              : remoteState.answering === 1
                ? '1 machine'
                : remoteState.answering > 1
                  ? `${remoteState.answering} machines`
                  : null,
          tooltip: remoteGlyphTooltip(remoteState),
          toneClass: remoteGlyphToneClass(remoteState),
          content: <RemotePage presence={presence} onLeave={closeMenu} />,
          width: REMOTE_PAGE_WIDTH,
        }
      : null
  // Offered where the window's Studio serves either list, whichever machine it
  // is. The count leads with what was left behind, then with what is playing
  // sound, the two things nobody can see from anywhere else.
  const counts = processesRowCounts(processes.view)
  const processesRow: AccountMenuRow | null = processes.view.offered
    ? {
        meta:
          counts.leftBehind > 0
            ? copy.workspace.accountSurfaces.leftBehind(counts.leftBehind)
            : counts.playing > 0
              ? copy.workspace.accountSurfaces.playingSound(counts.playing)
              : counts.total > 0
                ? String(counts.total)
                : null,
        content: <ProcessesPage processes={processes} onShown={setProcessesShown} />,
        width: PROCESSES_PAGE_WIDTH,
      }
    : null
  // The Sessions row's page acts through the window's own handlers, which the
  // window defines after this hook runs, so it hands them over as it mounts
  // the menu.
  const sessionsRow = (actions: AccountSessionActions): AccountMenuRow | null =>
    sessionsOffered
      ? {
          meta: sessionsMeta,
          content: (
            <SessionsPopover
              items={sessions as SessionItem[]}
              workspaceOrder={actions.workspaceOrder}
              onOpen={actions.onOpen}
              onPause={actions.onPause}
              onStop={actions.onStop}
              onStopGroup={actions.onStopGroup}
            />
          ),
          width: SESSIONS_PAGE_WIDTH,
        }
      : null
  const sessionsTone: Tone = sessionsAttentionTone(sessions as SessionItem[])
  const badge: AccountBadge | null =
    remoteState.requestCount > 0
      ? {
          count: remoteState.requestCount,
          tone: 'warn',
          label:
            remoteState.requestCount === 1
              ? copy.workspace.accountSurfaces.n1PairRequest
              : copy.workspace.accountSurfaces.pairRequests(remoteState.requestCount),
        }
      : sessionsListed > 0
        ? {
            count: sessionsListed,
            tone: sessionsTone,
            label: copy.workspace.accountSurfaces.sessionsBadge(sessionCount.running, sessionCount.failed),
          }
        : null

  return { openAt, sessionsRow, remoteRow, processesRow, badge }
}
