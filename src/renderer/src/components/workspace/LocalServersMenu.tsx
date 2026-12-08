import React, { useCallback, useId, useRef, useState, type JSX } from 'react'

import type { StudioLocalServer, StudioLocalServerState } from '../../../../../packages/studio-protocol/src/public'
import { isLoopbackUrl, isTailnetShareableUrl, listensOnLoopbackOnly } from '../../../../shared/browser'
import type { TailnetShareStatus } from '../../../../shared/tailnet-share'
import { clientSupports } from '../../clientCapabilities'
import { showToast } from '../../store/toastStore'
import { MenuDivider, MenuFlyoutItem, MenuItem, Popover, roveMenuFocus, type PopoverProps } from '../ui'
import { useOptionalConfirmDialog, type ConfirmDialogOptions } from '../ui/ConfirmDialog'
import { MENU_LIST_CLASS } from '../ui/menuClasses'
import { openUrlInPane } from './pane/browser/openInPane'
import { isLocalServerRunConfirmed, rememberLocalServerRun, type LocalServerRun } from './localServerRunConfirmations'
import { removeLocalServer, runLocalServer, stopLocalServer, type LocalServerActionResult } from './useLocalServers'
import { tailnetApi } from '../../studio/tailnet'
import { copy as appCopy } from '../../../../shared/copy'

// The one menu for the local servers a conversation's agents started, opened
// from the open chat's composer strip and from the sidebar row's mark, so the
// two places agree about what a server offers.
//
// Each server says its state in a word — Running, Starting, Stopped — and,
// when a run the Studio started has ended, how it ended ("Exited with code 1")
// with the end of what it printed a click away. Then what can be done with it:
//
//   Open               in the workspace's own browser pane
//   Open in browser    the system browser
//   Copy link
//   Share on tailnet / Copy tailnet link and Stop sharing
//                      a loopback URL only, and only while Tailscale is up
//                      here: `tailscale serve` publishes the port and hands
//                      back an https URL a phone on the tailnet can open;
//                      Stop sharing takes it back off the tailnet. A share
//                      that a paired machine's Open made is stopped here too,
//                      in this machine's own menu for the chat
//   Run again          stopped, with the command the agent gave; the
//                      first run of a command, and any run after the agent
//                      changed it, asks the person first, showing the
//                      command and its folder
//   Stop               only a run the Studio started, while its process
//                      lives; an agent's own server
//                      belongs to the agent's process
//   Remove             forget the link
//
// Rows that cannot apply are left out rather than greyed, with the few
// exceptions a person reaches for and has to be told about: "Run again" on a
// stopped server the agent gave no command for, "Share on tailnet" while
// every port is taken, and "Open" on a paired machine's server that machine
// cannot share. Each stays, off, with its reason as a line of text under it.
// A disabled button never shows a tooltip, so a reason only there was never
// seen.
//
// A server a chat on a paired machine linked is that machine's, drawn from
// what its list says (`elsewhere`). One whose address reaches here (a tailnet
// name, the machine's own address) opens directly. One on that machine's
// loopback only is opened by asking that machine to publish it on the
// tailnet (`localServers.share`, Tailscale Serve, tailnet-only) and opening
// the https link it answers; a port it already shares answers its link. When
// that fails (Tailscale off there, the machine out of reach), the click says
// why in a toast; when the machine's BuildDog is too old to be asked, the
// menu says so before any click. Nothing else that acts on a server (Share,
// Run again, Stop, Remove) is offered: each would act on this computer's own
// servers, or its own tailnet.
//
// One server lists its actions in the menu itself. Several list one row per
// server, each opening its actions beside it, so the menu stays as tall as
// the number of servers rather than six times it.

/** The state, in the word the strip, the mark and the menu all say. */
export function localServerStateWord(state: StudioLocalServerState): string {
  if (state === 'running') return appCopy.workspace.localServersMenu.running
  if (state === 'starting') return appCopy.workspace.localServersMenu.starting
  return appCopy.workspace.localServersMenu.stopped
}

/** How the Studio's last run of a stopped server ended; null when there is nothing to say. */
export function localServerExitLine(server: StudioLocalServer): string | null {
  if (server.state !== 'stopped' || !server.lastExit) return null
  return server.lastExit.code === null
    ? appCopy.workspace.localServersMenu.endedByASignal
    : appCopy.workspace.localServersMenu.exitedWithCode(server.lastExit.code)
}

export type LocalServerActionId =
  | 'open'
  | 'open-external'
  | 'copy-link'
  | 'share-tailnet'
  | 'copy-tailnet-link'
  | 'unshare-tailnet'
  | 'run'
  | 'stop'
  | 'remove'

export type LocalServerAction = {
  id: LocalServerActionId
  label: string
  /** Off, and `reason` says why. */
  disabled?: boolean
  reason?: string
  destructive?: boolean
}

/** Why "Run again" is off for a server whose agent gave no command. */
export const NO_COMMAND_REASON = appCopy.workspace.localServersMenu.theAgentDidntSayHow

/**
 * Whether a server's address names the machine it runs on and nothing else:
 * its loopback (`localhost`, `127.0.0.1`, a `*.localhost` name), which from
 * another machine is that machine's own.
 */
export function localServerListensOnlyThere(url: string): boolean {
  return listensOnLoopbackOnly(url)
}

/**
 * How a chat elsewhere may open its servers on that machine's loopback: by
 * asking the machine to share them, only where this window may drive the
 * chat and the machine offers the share; a machine that lets this window
 * drive the chat but does not offer it runs a BuildDog too old to be asked.
 * A read-only pairing, or a machine not connected, gets neither: the server
 * opens only there.
 */
export function localServerShareOf<Share>(input: {
  operate: boolean
  hostLocalServerShare: boolean
  share: Share | undefined
}): { share?: Share; cannotShare?: true } {
  if (!input.operate) return {}
  if (!input.hostLocalServerShare) return { cannotShare: true }
  return input.share ? { share: input.share } : {}
}

/** What a paired machine's chat gives the menu about its servers. */
export type LocalServersElsewhere = {
  /** The machine, by the name the rest of the app gives it. */
  machineName: string
  /**
   * Ask that machine to publish a server on its loopback on the tailnet, and
   * answer the link to open here; absent where the chat cannot ask it.
   */
  share?: (
    server: StudioLocalServer,
  ) => Promise<{ ok: true; url: string; shared: boolean } | { ok: false; message: string }>
  /** That machine's BuildDog is known to be too old to be asked. */
  cannotShare?: boolean
}

/** Why a paired machine's server on its own loopback does not open here. */
export function onlyThereReason(machineName: string): string {
  return appCopy.workspace.localServersMenu.itListensOnOnlySo(machineName)
}

/**
 * What a server offers, in menu order (see the header). Pure, so the rules
 * are testable without a menu.
 *
 * @param context.tailnet What Tailscale said when the menu opened; null when it
 *   has not answered or this shell cannot ask.
 * @param context.canOpenInPane This shell has the in-app browser pane.
 * @param context.elsewhere The paired machine the server runs on, for a chat there.
 */
export function localServerActions(
  server: StudioLocalServer,
  context: { tailnet: TailnetShareStatus | null; canOpenInPane: boolean; elsewhere?: LocalServersElsewhere },
): LocalServerAction[] {
  const actions: LocalServerAction[] = []
  if (context.elsewhere) {
    const { elsewhere } = context
    // Shared only where Serve reaches the same server (`isTailnetShareableUrl`):
    // an https or another 127.x address opens only there.
    const shareable = isTailnetShareableUrl(server.url)
    if (localServerListensOnlyThere(server.url) && (!shareable || !elsewhere.share || elsewhere.cannotShare))
      actions.push({
        id: 'open',
        label: appCopy.workspace.localServersMenu.open,
        disabled: true,
        reason:
          shareable && elsewhere.cannotShare
            ? appCopy.workspace.localServersMenu.updateBuildDogThereToOpen(elsewhere.machineName)
            : onlyThereReason(elsewhere.machineName),
      })
    else {
      if (context.canOpenInPane) actions.push({ id: 'open', label: appCopy.workspace.localServersMenu.open })
      actions.push({ id: 'open-external', label: appCopy.workspace.localServersMenu.openInBrowser })
    }
    actions.push({ id: 'copy-link', label: appCopy.workspace.localServersMenu.copyLink })
    return actions
  }
  if (context.canOpenInPane) actions.push({ id: 'open', label: appCopy.workspace.localServersMenu.open })
  actions.push(
    { id: 'open-external', label: appCopy.workspace.localServersMenu.openInBrowser },
    { id: 'copy-link', label: appCopy.workspace.localServersMenu.copyLink },
  )
  if (context.tailnet?.available && isLoopbackUrl(server.url)) {
    const shared = context.tailnet.shares.some((share) => share.localPort === server.port)
    if (shared)
      actions.push(
        { id: 'copy-tailnet-link', label: appCopy.workspace.localServersMenu.copyTailnetLink },
        { id: 'unshare-tailnet', label: appCopy.workspace.localServersMenu.stopSharing },
      )
    else if (context.tailnet.ladderFull)
      actions.push({
        id: 'share-tailnet',
        label: appCopy.workspace.localServersMenu.shareOnTailnet,
        disabled: true,
        reason: appCopy.workspace.localServersMenu.everyTailnetPortBuildDogCan,
      })
    else actions.push({ id: 'share-tailnet', label: appCopy.workspace.localServersMenu.shareOnTailnet })
  }
  // A run the Studio started is stoppable for as long as its process lives,
  // whatever its port says: one that listens somewhere else, or takes longer
  // than the Studio waits, reads as stopped and still needs a way to end it.
  // It is not run again while it lives.
  if (server.state === 'stopped' && !server.startedByStudio) {
    actions.push(
      server.command
        ? { id: 'run', label: appCopy.workspace.localServersMenu.runAgain }
        : { id: 'run', label: appCopy.workspace.localServersMenu.runAgain, disabled: true, reason: NO_COMMAND_REASON },
    )
  }
  if (server.startedByStudio) actions.push({ id: 'stop', label: appCopy.workspace.localServersMenu.stop })
  actions.push({ id: 'remove', label: appCopy.workspace.localServersMenu.remove, destructive: true })
  return actions
}

/**
 * Tailscale's view of this machine's shares, or null when it did not answer or
 * this is not Studio's own window (a browser tab), which may not share a port
 * (`tailnet.share` is a window's).
 */
async function readTailnetStatus(): Promise<TailnetShareStatus | null> {
  if (!clientSupports('tailnet-admin')) return null
  try {
    return await tailnetApi.tailnetShareStatus()
  } catch {
    return null
  }
}

function sayFailure(title: string, result: LocalServerActionResult): void {
  if (!result.ok) showToast({ tone: 'error', title, description: result.message })
}

async function copy(text: string, title: string): Promise<void> {
  try {
    await window.api.clipboardWriteText(text)
    showToast({ tone: 'good', title })
  } catch (error) {
    showToast({
      tone: 'error',
      title: appCopy.workspace.localServersMenu.couldNotCopyTheLink,
      description: error instanceof Error ? error.message : String(error),
    })
  }
}

async function openExternal(url: string): Promise<void> {
  try {
    const result = await window.api.openExternal(url)
    if (result && !result.ok)
      showToast({
        tone: 'error',
        title: appCopy.workspace.localServersMenu.couldNotOpenTheLink,
        description: result.message,
      })
  } catch (error) {
    showToast({
      tone: 'error',
      title: appCopy.workspace.localServersMenu.couldNotOpenTheLink,
      description: error instanceof Error ? error.message : String(error),
    })
  }
}

/** What the person is shown before an agent's command runs as them: the command, and the folder. */
export function localServerRunQuestion(server: StudioLocalServer): ConfirmDialogOptions {
  return {
    title: appCopy.workspace.localServersMenu.run(server.title),
    body: (
      <div className="flex flex-col gap-2">
        <span>{appCopy.workspace.localServersMenu.anAgentSuggestedThisCommand}</span>
        <span className="break-all font-mono text-meta text-[color:var(--text-strong)]" data-local-server-confirm="">
          $ {server.command}
          <span className="block break-all text-[color:var(--text-subtle)]">
            {appCopy.workspace.localServersMenu.inFolder(server.cwd)}
          </span>
        </span>
      </div>
    ),
    confirmLabel: appCopy.workspace.localServersMenu.run2,
  }
}

/**
 * Whether to go on with "Run again": at once for the command and folder the
 * person already agreed to run for this server, else once they agree now.
 */
async function confirmRun(
  server: StudioLocalServer,
  workspaceId: string,
  ask: (options: ConfirmDialogOptions) => Promise<boolean>,
): Promise<boolean> {
  if (!server.command) return false
  const run: LocalServerRun = {
    workspaceId,
    agentId: server.agentId,
    serverId: server.id,
    command: server.command,
    cwd: server.cwd ?? null,
  }
  if (isLocalServerRunConfirmed(run)) return true
  if (!(await ask(localServerRunQuestion(server)))) return false
  rememberLocalServerRun(run)
  return true
}

/**
 * The page a linked server's address names, on the shared link's origin: the
 * share publishes the server's root, so its path, query and fragment carry
 * over as they are (`http://localhost:5173/admin?tab=2#top` opens as
 * `https://mac-mini.example.ts.net:8443/admin?tab=2#top`).
 */
export function onSharedOrigin(linkedUrl: string, sharedUrl: string): string {
  try {
    const linked = new URL(linkedUrl)
    return `${new URL(sharedUrl).origin}${linked.pathname}${linked.search}${linked.hash}`
  } catch {
    return sharedUrl
  }
}

/**
 * The link to open a paired machine's server by: its own address where that
 * reaches here, else the https link that machine answers once it has shared
 * it on the tailnet. Null when it could not, after saying why.
 */
async function reachableUrl(server: StudioLocalServer, elsewhere?: LocalServersElsewhere): Promise<string | null> {
  if (!elsewhere?.share || !localServerListensOnlyThere(server.url)) return server.url
  const words = appCopy.workspace.localServersMenu
  let answer: Awaited<ReturnType<NonNullable<LocalServersElsewhere['share']>>>
  try {
    answer = await elsewhere.share(server)
  } catch (error) {
    answer = { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
  if (!answer.ok) {
    showToast({
      tone: 'error',
      title: words.couldNotShareOnTheTailnet(elsewhere.machineName, server.title),
      description: answer.message,
    })
    return null
  }
  // A new share publishes the server to the whole tailnet and outlives the
  // app, so it is said once, plainly, with how to take it down there.
  if (answer.shared)
    showToast({
      tone: 'good',
      title: words.nowSharesOnYourTailnet(elsewhere.machineName, server.title),
      description: words.howToStopSharingThere(elsewhere.machineName),
    })
  return onSharedOrigin(server.url, answer.url)
}

async function runAction(
  action: LocalServerActionId,
  server: StudioLocalServer,
  workspaceId: string,
  tailnet: TailnetShareStatus | null,
  ask: (options: ConfirmDialogOptions) => Promise<boolean>,
  elsewhere?: LocalServersElsewhere,
): Promise<void> {
  // Run, stop and remove name the conversation that linked the server, which
  // the server itself says: a sidebar row's servers can be several agents'.
  const owner = { workspaceId, agentId: server.agentId }
  switch (action) {
    case 'open': {
      const url = await reachableUrl(server, elsewhere)
      // The pane refuses when it cannot take another tab; the system browser
      // still can.
      if (url && !openUrlInPane(workspaceId, url)) await openExternal(url)
      return
    }
    case 'open-external': {
      const url = await reachableUrl(server, elsewhere)
      if (url) await openExternal(url)
      return
    }
    case 'copy-link':
      await copy(server.url, appCopy.workspace.localServersMenu.linkCopied)
      return
    case 'copy-tailnet-link': {
      const url = tailnet?.shares.find((share) => share.localPort === server.port)?.url
      if (url) await copy(url, appCopy.workspace.localServersMenu.tailnetLinkCopied)
      return
    }
    case 'unshare-tailnet': {
      const servePort = tailnet?.shares.find((share) => share.localPort === server.port)?.servePort
      if (servePort === undefined) return
      const words = appCopy.workspace.localServersMenu
      try {
        const result = await tailnetApi.tailnetUnsharePort(servePort)
        showToast(
          result.ok
            ? { tone: 'good', title: words.noLongerSharedOnTheTailnet(server.title) }
            : { tone: 'error', title: words.couldNotStopSharing, description: result.message },
        )
      } catch {
        showToast({ tone: 'error', title: words.couldNotStopSharing, description: words.studioCouldNotReachTailscale })
      }
      return
    }
    case 'share-tailnet': {
      try {
        const result = await tailnetApi.tailnetSharePort(server.port)
        if (result.ok && result.share) {
          // The link is what the person shares it for, so it is on the
          // clipboard already.
          await window.api.clipboardWriteText(result.share.url).catch(() => undefined)
          showToast({
            tone: 'good',
            title: appCopy.workspace.localServersMenu.sharedOnYourTailnetLink,
            description: result.share.url,
          })
        } else {
          showToast({
            tone: 'error',
            title: appCopy.workspace.localServersMenu.couldNotShareThisServer,
            description: result.ok ? appCopy.workspace.localServersMenu.tailscaleDidNotSayWhere : result.message,
          })
        }
      } catch {
        showToast({
          tone: 'error',
          title: appCopy.workspace.localServersMenu.couldNotShareThisServer,
          description: appCopy.workspace.localServersMenu.studioCouldNotReachTailscale,
        })
      }
      return
    }
    case 'run':
      if (!(await confirmRun(server, workspaceId, ask))) return
      sayFailure(appCopy.workspace.localServersMenu.didNotStart(server.title), await runLocalServer(owner, server.id))
      return
    case 'stop':
      sayFailure(appCopy.workspace.localServersMenu.didNotStop(server.title), await stopLocalServer(owner, server.id))
      return
    case 'remove':
      sayFailure(
        appCopy.workspace.localServersMenu.wasNotRemoved(server.title),
        await removeLocalServer(owner, server.id),
      )
      return
  }
}

/** The state word's ink: a reinforcement of the word, never the message. */
const STATE_INK: Record<StudioLocalServerState, string> = {
  running: 'text-[color:var(--tone-good)]',
  starting: 'text-[color:var(--text-muted)]',
  stopped: 'text-[color:var(--text-subtle)]',
}

/** The state word, as the strip, the mark and the menu draw it. */
export function LocalServerStateWord({ state }: { state: StudioLocalServerState }): JSX.Element {
  return <span className={`shrink-0 whitespace-nowrap ${STATE_INK[state]}`}>{localServerStateWord(state)}</span>
}

type MenuProps = {
  /** The workspace whose browser pane "Open" uses. */
  workspaceId: string
  servers: readonly StudioLocalServer[]
  /** The menu's accessible name. */
  ariaLabel: string
  placement?: PopoverProps['placement']
  layer?: PopoverProps['layer']
  /** The face: the panel's row, the sidebar's mark. */
  renderTrigger: PopoverProps['renderTrigger']
  /** The face is a row: it takes the width it is given. */
  fill?: boolean
  /** The paired machine the servers run on, for a chat there: opened from here, and nothing else acts on them. */
  elsewhere?: LocalServersElsewhere
}

export function LocalServersMenu({
  workspaceId,
  servers,
  ariaLabel,
  placement = 'top-end',
  layer,
  renderTrigger,
  elsewhere,
  fill = false,
}: MenuProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const [tailnet, setTailnet] = useState<TailnetShareStatus | null>(null)
  const surfaceRef = useRef<HTMLElement | null>(null)
  const canOpenInPane = clientSupports('browser-pane')
  const dialog = useOptionalConfirmDialog()
  // Nowhere to ask, nothing an agent wrote runs: the click says so instead.
  const ask = useCallback(
    async (options: ConfirmDialogOptions): Promise<boolean> => {
      if (dialog) return dialog.confirm(options)
      showToast({
        tone: 'error',
        title: appCopy.workspace.localServersMenu.couldNotAskBeforeRunning,
        description: appCopy.workspace.localServersMenu.runItAgainFromThe,
      })
      return false
    },
    [dialog],
  )

  /** Which opening the tailnet read in flight is for: a read from an earlier one is not drawn. */
  const openingRef = useRef(0)

  const onOpenChange = useCallback(
    (next: boolean) => {
      setOpen(next)
      if (!next) return
      // Read when the menu opens, never polled: shares live in the Tailscale
      // daemon and can change from a terminal, so a remembered answer would
      // offer to share what is already shared. The last opening's answer is
      // dropped at once, so nothing tailnet is offered until this one's lands.
      const opening = ++openingRef.current
      setTailnet(null)
      // A paired machine's servers are never shared from this one's tailnet.
      if (!elsewhere && servers.some((server) => isLoopbackUrl(server.url))) {
        void readTailnetStatus().then((status) => {
          if (openingRef.current === opening) setTailnet(status)
        })
      }
    },
    [servers, elsewhere],
  )

  const focusFirstItem = useCallback((surface: HTMLElement) => {
    surfaceRef.current = surface
    requestAnimationFrame(() => {
      surface.querySelector<HTMLButtonElement>('[data-menu-item="true"]:not([disabled])')?.focus()
    })
  }, [])

  const choose = (action: LocalServerActionId, server: StudioLocalServer) => {
    setOpen(false)
    void runAction(action, server, workspaceId, tailnet, ask, elsewhere)
  }

  const context = { tailnet, canOpenInPane, ...(elsewhere ? { elsewhere } : {}) }

  return (
    // The hosts are click targets of their own (a sidebar row selects its chat
    // on a click), and the surface is portalled but still a React child of
    // this span: the menu's clicks and keys end here.
    <span
      className={fill ? 'flex w-full min-w-0' : 'inline-flex min-w-0'}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <Popover
        open={open}
        onOpenChange={onOpenChange}
        ariaLabel={ariaLabel}
        popupRole="menu"
        placement={placement}
        layer={layer}
        surfaceClassName={`min-w-[240px] max-w-[360px] ${MENU_LIST_CLASS}`}
        onOpenAutoFocus={focusFirstItem}
        className={fill ? 'w-full min-w-0' : 'min-w-0'}
        renderTrigger={renderTrigger}
      >
        <div role="none" onKeyDown={(event) => roveMenuFocus(event, surfaceRef.current)}>
          {servers.length === 1 ? (
            <ServerSection server={servers[0]} context={context} onChoose={choose} />
          ) : (
            servers.map((server) => (
              <MenuFlyoutItem
                key={server.id}
                label={
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{server.title}</span>
                    <LocalServerStateWord state={server.state} />
                  </span>
                }
                ariaLabel={`${server.title}, ${localServerStateWord(server.state)}`}
                surfaceClassName="min-w-[240px] max-w-[360px]"
              >
                <ServerSection server={server} context={context} onChoose={choose} />
              </MenuFlyoutItem>
            ))
          )}
        </div>
      </Popover>
    </span>
  )
}

/** One server: what it is and how it stands, then what it offers. */
function ServerSection({
  server,
  context,
  onChoose,
}: {
  server: StudioLocalServer
  context: Parameters<typeof localServerActions>[1]
  onChoose: (action: LocalServerActionId, server: StudioLocalServer) => void
}): JSX.Element {
  const [showOutput, setShowOutput] = useState(false)
  const exit = localServerExitLine(server)
  const output = exit ? server.lastExit?.output.trimEnd() : ''
  const actions = localServerActions(server, context)
  const reasonId = useId()
  return (
    <>
      <div className="flex min-w-0 flex-col gap-0.5 px-2.5 py-1.5" data-local-server={server.id}>
        <span className="flex min-w-0 items-center gap-2 text-meta">
          <span className="min-w-0 flex-1 truncate font-medium text-[color:var(--text-strong)]">{server.title}</span>
          <LocalServerStateWord state={server.state} />
        </span>
        {server.title !== hostOf(server.url) ? (
          <span className="truncate font-mono text-micro text-[color:var(--text-subtle)]">{server.url}</span>
        ) : null}
        {context.elsewhere ? (
          <span className="text-micro text-[color:var(--text-subtle)]" data-local-server-elsewhere="">
            {appCopy.workspace.localServersMenu.onMachine(context.elsewhere.machineName)}
          </span>
        ) : null}
        {server.command ? (
          // What "Run again" runs, and where: the agent wrote it, so the
          // person sees it before they run it.
          <span className="break-all font-mono text-micro text-[color:var(--text-subtle)]" data-local-server-command="">
            $ {server.command}
            {server.cwd ? (
              <span className="block truncate">{appCopy.workspace.localServersMenu.inFolder(server.cwd)}</span>
            ) : null}
          </span>
        ) : null}
        {exit ? (
          <span
            className={`text-micro ${
              server.lastExit?.code === 0 ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--tone-error)]'
            }`}
            data-local-server-exit=""
          >
            {exit}
          </span>
        ) : null}
      </div>
      {output ? (
        <>
          <MenuItem expanded={showOutput} onClick={() => setShowOutput((shown) => !shown)}>
            {showOutput ? appCopy.workspace.localServersMenu.hideOutput : appCopy.workspace.localServersMenu.showOutput}
          </MenuItem>
          {showOutput ? (
            // The end of what the run printed, as it printed it. Selectable,
            // so a person can copy the error out of it.
            <pre
              className="mx-2.5 my-1 max-h-48 select-text overflow-auto whitespace-pre-wrap break-all rounded-sm bg-[color:var(--bg-well)] px-2 py-1.5 font-mono text-micro text-[color:var(--text-muted)]"
              data-local-server-output=""
            >
              {output}
            </pre>
          ) : null}
        </>
      ) : null}
      <MenuDivider />
      {actions.map((action) => (
        <React.Fragment key={action.id}>
          <MenuItem
            data-local-server-action={action.id}
            disabled={action.disabled}
            variant={action.destructive ? 'danger' : undefined}
            aria-describedby={action.reason ? `${reasonId}-${action.id}` : undefined}
            onClick={() => onChoose(action.id, server)}
          >
            {action.label}
          </MenuItem>
          {action.reason ? (
            // Said in the menu, not in a tooltip: a disabled item never shows one.
            <span
              id={`${reasonId}-${action.id}`}
              className="block px-2.5 pb-1.5 text-micro text-[color:var(--text-subtle)]"
              data-local-server-reason={action.id}
            >
              {action.reason}
            </span>
          ) : null}
        </React.Fragment>
      ))}
    </>
  )
}

/** A URL's host and port, which is what a server's title falls back to. */
function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
