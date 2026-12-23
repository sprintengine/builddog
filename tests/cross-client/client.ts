import type { StudioClient } from '../../packages/client-runtime/src/public'
import type { MachineFrameStudio } from '../../src/renderer/src/studio/extensionFrameStudio'
import type { ExtensionContributionsResult } from '../../packages/studio-protocol/src/public'
import type { SurfacePanelSession } from '../../packages/surface-reader/src/session'
import type { Feed } from './feed'

// One client of the gate: the code a surface of Studio really runs, behind one
// shape, with the transport it uses today named. A cut-over changes how one
// adapter reaches the server (its `transport`, and the code it constructs);
// the scenarios do not change.
//
// A member a client leaves out is something its code cannot do today. The
// scenario still runs for it and fails, which the gate reads against its list
// of known gaps (gaps.ts): never skipped without a word.

export type ClientId = 'desktop' | 'peer' | 'phone' | 'embed' | 'ssh' | 'wsl'

export type ChatRef = { workspaceId: string; agentId: string; workspaceRoot: string }

/** A paired device's own ways onto the desktop it paired with, for asks outside a chat. */
export type DeviceReach = {
  /** Ask the desktop's Studio something on this device's own connection to it. */
  ask<T>(work: (client: StudioClient) => Promise<T>): Promise<T>
  /**
   * A ticket for one socket on the desktop's tailnet listener, bought as this
   * device buys one, naming an environment of that desktop's as the removed
   * relay route did where this device's code can say one, or naming none.
   * Answers the socket URL that it is good for and the origin that the
   * device's sockets say, or the HTTP status with which the desktop refused it.
   */
  ticket(environmentId?: string): Promise<{ url: string; origin: string | null } | { refused: number }>
  /** The chats in the desktop's chat containers, read as this device lists them, where it lists them. */
  containerChats?(): Promise<unknown[]>
  /**
   * Open one of the desktop's chat containers as this device opens a chat in
   * one, and close it again: null when it opened, else the refusal's code and words.
   */
  openContainer?(environmentId: string): Promise<{ code: string; message: string } | null>
  /**
   * Open a server that the desktop carries this device to (a WSL distribution
   * or an SSH machine of its own) as this device's own code opens one, and say
   * which server answered and whether it took the device for the owner's own;
   * or the refusal's code and words. A desktop's window lends its client there
   * to `visit`, with the route that reaches it.
   */
  carried?(
    environmentId: string,
    visit?: (client: StudioClient, route: string) => Promise<void>,
  ): Promise<{ environmentId: string | null; owner: boolean } | { code: string; message: string }>
  /**
   * Hold the desktop's extension frames as a pane of this device's window
   * holds another machine's: their documents, calls and pushes over the
   * window's own connection there. Release it when done.
   */
  frames?(): MachineFrameStudio
}

/** One surface panel of the server's extensions, as a client names it. */
export type PanelRef = { extensionId: string; panelId: string; workspaceId: string }

/** The server's surface panels, as this client lists them and draws one. */
export type PanelReach = {
  /** The surface panels that the server's extensions offer, read the way this client reads them. */
  list(): Promise<Array<{ extensionId: string; panelId: string; title: string }>>
  /** One panel, held the way this client holds it while it shows: closed by the caller. */
  open(panel: PanelRef): Promise<SurfacePanelSession>
  /** Hear the sentence this client shows while the server is out of reach, and null once it is back; where it has one. */
  watchAway?(listener: (away: string | null) => void): () => void
}

/**
 * The surface panels in what a server's extensions contribute
 * (`extension.contributions`), as a window lists them. A window's own list is
 * drawn by modules that need a screen (its registry, its glyphs), so the gate
 * reads the same answer on the window's own connection.
 */
export function surfacePanelsIn(
  result: ExtensionContributionsResult,
): Array<{ extensionId: string; panelId: string; title: string }> {
  return result.extensions.flatMap((extension) =>
    (extension.extension.contributes.panels ?? [])
      .filter((panel) => panel.ui === 'surface')
      .map((panel) => ({ extensionId: extension.id, panelId: panel.id, title: panel.title })),
  )
}

export type Attachment = { name: string; mediaType: string; bytes: Buffer; path: string }

export interface GateClient {
  readonly id: ClientId
  /** What it is, in words, and the wire it reaches the server by. */
  readonly label: string
  readonly transport: string
  /** What of this client the gate stands in for, said in the output. */
  readonly simulated: readonly string[]
  /** A paired device's own reach onto the desktop, where it is one. */
  readonly device?: DeviceReach
  /** The server's surface panels, where this client draws them. */
  readonly panels?: PanelReach
  /** Follow one chat: everything it hears lands in the feed. */
  follow(chat: ChatRef): Promise<Feed>
  /** Start a chat on the fake provider, the way this client starts one. */
  createChat?(workspace: Omit<ChatRef, 'agentId'>, name: string): Promise<ChatRef>
  send?(chat: ChatRef, text: string): Promise<void>
  sendWithAttachment?(chat: ChatRef, text: string, attachment: Attachment): Promise<void>
  answerApproval?(chat: ChatRef, requestId: string, approve: boolean): Promise<void>
  messageSubagent?(chat: ChatRef, toolUseId: string, text: string): Promise<void>
  scheduleSend?(chat: ChatRef, text: string, sendAt: number): Promise<void>
  sendScheduledNow?(chat: ChatRef, scheduledId: string): Promise<void>
  /** Drop every connection this client holds, and refuse new ones until `heal`. */
  cut(): void
  heal(): void
  /** After `heal`: what the client does on its own to come back, for one that needs a nudge (the phone's foreground). */
  resume?(): void
  close(): Promise<void>
}

export class ClientCannot extends Error {
  constructor(client: string, what: string) {
    super(`${client} has no call to ${what}`)
    this.name = 'ClientCannot'
  }
}

/** The origin a desktop window loaded from the app's files says; its tickets are minted for it. */
export const GATE_WINDOW_ORIGIN = 'file://'

export const MOCK_PROVIDER = { providerId: 'mock-provider', modelId: 'mock-model' } as const
