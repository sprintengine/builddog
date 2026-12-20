/**
 * Whether WorkspaceManager should (re-)send a session's paint visibility to
 * main.
 *
 * It sends on a change of what it wants, and also when main reports something
 * else — but only for a pane of its own. A pane mounting states its own
 * visibility from its window alone (it cannot see which workspace is active),
 * so a pane in an inactive workspace can leave main believing it is painted:
 * that is hidden again, while the pane is mounted in this window. And a pane
 * that attached reporting itself hidden, in a window state this manager never
 * rendered, is shown again (see `utils/terminalPaneVisibility.ts`).
 *
 * Both corrections are limited to this window's own mounted panes so that two
 * windows can never take turns overruling each other, and the show is limited
 * to a pane that has finished attaching, so a pane between mount and attach is
 * never fed live output ahead of its replay.
 */
export function shouldSendTerminalPaintVisibility(input: {
  /** What this window wants: its active workspace, in a window that is visible. */
  shouldPaint: boolean
  /** What this manager last sent for the session, if anything. */
  lastSent: boolean | undefined
  /** What main reports (`TerminalSessionSnapshot.visible`). */
  mainVisible: boolean
  /** Whether a pane with a live xterm is mounted for the session here. */
  paneMounted: boolean
  /** Whether that pane attached reporting itself hidden, and has not been shown since. */
  paneAttachedHidden: boolean
}): boolean {
  if (input.lastSent !== input.shouldPaint) return true
  if (input.shouldPaint) return !input.mainVisible && input.paneAttachedHidden
  return input.mainVisible && input.paneMounted
}

/** A layer of another machine's chat whose shells that machine's own server runs, and the chat's id there. */
export type PairedShellLayer = {
  layerId: string
  server: { target: { route: string }; chatId: string }
}

/** One show or hide to send to the server that runs a shell. */
export type PairedShellPaint = { layerId: string; sessionId: string; key: string; visible: boolean }

/**
 * The shows and hides that the shells of other machines' chats held here
 * need, by the same rule as this window's own sessions. A shell counts only
 * while a pane here draws it: its server takes a hide or a show only from the
 * window that it sends the output to, and a shell that is on screen in that
 * machine's own window is not this window's to hide. `applied` is keyed by
 * route and session, since two machines can each run a session of one id.
 * Returns the sends and the keys still in play; the caller records the sends.
 */
export function pairedShellPaints(input: {
  layers: readonly PairedShellLayer[]
  sessionsByRoute: ReadonlyMap<string, readonly TerminalSessionSnapshot[]>
  /** The layer this window paints: its active one, in a window that is visible. */
  paintingLayerId: string | null
  applied: ReadonlyMap<string, boolean>
  paneMounted: (sessionId: string) => boolean
  paneAttachedHidden: (sessionId: string) => boolean
}): { paints: PairedShellPaint[]; keys: Set<string> } {
  const paints: PairedShellPaint[] = []
  const keys = new Set<string>()
  for (const { layerId, server } of input.layers) {
    const shouldPaint = layerId === input.paintingLayerId
    for (const session of input.sessionsByRoute.get(server.target.route) ?? []) {
      if (session.kind !== 'terminal' || session.workspaceId !== server.chatId) continue
      if (!input.paneMounted(session.sessionId)) continue
      const key = `${server.target.route}\n${session.sessionId}`
      keys.add(key)
      const send = shouldSendTerminalPaintVisibility({
        shouldPaint,
        lastSent: input.applied.get(key),
        mainVisible: session.visible !== false,
        paneMounted: true,
        paneAttachedHidden: input.paneAttachedHidden(session.sessionId),
      })
      if (send) paints.push({ layerId, sessionId: session.sessionId, key, visible: shouldPaint })
    }
  }
  return { paints, keys }
}
