import type { StudioAccess } from '../../../../packages/studio-protocol/src/permissions'
import type { TailnetScope } from '../../../shared/tailnet'
import { EXTENSION_READ_TOOLS } from '../../../shared/extension-read-tools'
import { copy } from '../../../shared/copy'

// What everything a paired device can ask of this machine requires, in the
// permissions every remote method declares
// (packages/studio-protocol/src/permissions.ts): the gateway's tools and its
// authenticated routes. A device's
// scopes are translated to permissions where it asks
// (`tailnetDevicePrincipal`, src/shared/tailnet.ts), and the gateway judges
// every one of these with the same `authorizeStudioAccess`.
//
// Tools are a rule rather than a table, because they are registered at run
// time (modules and client tools add their own): the family comes from the
// name and read-or-operate from the gateway's own mutation classification. A
// tool name nobody registered is refused by the dispatcher before this is
// asked.

/**
 * Every route a paired device's token opens, and what it needs. Pairing and
 * health come before a token and are not here; a path not listed is not
 * found. `mcp` and `stream` carry tools, each judged by `tailnetToolAccess`.
 */
export const TAILNET_ROUTE_ACCESS = {
  identity: { permissions: [] },
  'ws-ticket': { permissions: [] },
  mcp: { permissions: [] },
  stream: { permissions: [] },
  // The Studio protocol: opening it needs only the pairing; every method and
  // topic it carries is judged by the Studio router against the device's
  // grant as it stands at that request (`tailnetDeviceStudioScopes`).
  studio: { permissions: [] },
  // A chat's own container that this desktop carries a device to: following
  // its chat is the least a device reaching it does. The server there judges
  // every request by the device's grant cut to the carried ceiling.
  relay: { permissions: ['conversation:read'] },
} as const satisfies Readonly<Record<string, StudioAccess>>

export type TailnetDeviceRoute = keyof typeof TAILNET_ROUTE_ACCESS
/** The routes a ticket opens as a WebSocket upgrade; every other route is an HTTP request. */
export type TailnetUpgradeRoute = Extract<TailnetDeviceRoute, 'stream' | 'studio' | 'relay'>
export type TailnetHttpRoute = Exclude<TailnetDeviceRoute, TailnetUpgradeRoute>

/**
 * What a tool call over the tailnet needs: nothing a grant can give for a
 * local-only tool, else its family's permission. `ownersDevice` is a device
 * paired with `machine:operate`, which is refused fewer tools as local-only
 * (`localOnlyGatewayToolReason`).
 */
export function tailnetToolAccess(toolName: string, isMutation: boolean, ownersDevice = false): StudioAccess {
  const localOnly = localOnlyGatewayToolReason(toolName, ownersDevice)
  if (localOnly) return { localOnly }
  return { permissions: [requiredScopeForTool(toolName, isMutation)] }
}

// Mapping the gateway's tool surface onto the shared scope vocabulary
// (src/shared/tailnet.ts). The vocabulary is shared because Settings shows it;
// this mapping is not, because it is about gateway tool NAMES, which only the
// gateway knows.

/**
 * Tools that start an agent in a terminal on this machine.
 *
 * Terminals stopped crossing the tailnet on 2026-09-29: a paired device can
 * neither watch nor type into one, so a terminal it started would be a process
 * it could not see, answer or stop. What a paired device starts is a chat
 * (`conversation.create`), which it can follow. These stay on the local
 * socket, where the agents that call them can see the
 * terminals they start. The rest of the `terminal.*` family is local-only by
 * its prefix, below.
 */
const TERMINAL_LAUNCH_TOOLS: ReadonlySet<string> = new Set(['terminal.create', 'agent.launch'])

/**
 * One chat's agent driving another chat here (conversation-chat-tools.ts). A
 * paired device follows and drives this machine's chats on the Studio
 * protocol (`conversation.*`), which has its own methods for the same, so
 * these are for the agents on this machine alone.
 */
const CHAT_TO_CHAT_TOOLS: ReadonlySet<string> = new Set([
  'conversation.send',
  'conversation.read',
  'conversation.wait',
  'conversation.interrupt',
  // A sub-agent belongs to a chat here, and only a chat here starts one.
  'subagent.start',
  'subagent.status',
  'subagent.resume',
  'subagent.cancel',
  // An agent here asking Dog to orchestrate; a paired device opens his chat (`dog.chat`).
  'dog.message',
  // A long-lived agent asking for help in its own browser; a paired device watches it on the protocol.
  'computer.ask_for_help',
])

/**
 * Why a tool is served on the local socket only and never to a paired device,
 * whatever its scopes — or null for a tool the tailnet may serve.
 *
 * The `tailnet.*` family configures who may drive this machine. A device that
 * could call it could mint a pairing code granting scopes wider than its own,
 * and revoking the device it came in on would not take those away — one grant
 * manufacturing the next is not something a scope can express, so the family
 * sits outside the scope vocabulary entirely rather than behind a very wide one.
 * A prefix rule rather than a list: a tool added to the family later is
 * local-only by default, which is the direction a mistake here should fail.
 *
 * The terminal tools are the other kind: not dangerous to name in a grant,
 * just of no use to anyone who cannot see a terminal. The `terminal.*` family
 * is a prefix rule for the same reason the `tailnet.*` one is; the launchers
 * outside it are named.
 *
 * The `pull_request.*` family records a pull request as the calling agent's
 * conversation's, or watches one for it and wakes its chat, and a paired
 * device has no conversation to record it under or chat to wake.
 * The `local_server.*` family is the same, for a server the agent started.
 *
 * The `visual.*` family draws an agent's markup, scripts and all, in a hidden
 * window on this machine; it is for an agent writing a reply here.
 *
 * The `browser.*` family drives and reads the in-app browser pane on this
 * machine's screen. The pane carries the person's own sign-ins, so even a read
 * (a snapshot, a screenshot, the console or the network log) hands a device
 * whatever page the person has open; and opening a page there reaches this
 * machine's loopback servers. It is for an agent working here, whatever scope
 * a device holds.
 *
 * The `extension.*` family makes an extension project in a folder on this
 * machine that the caller names, and teaches an agent about to work in it; a
 * paired device has neither the folder nor the agent.
 *
 * The `file.*` family shows files in the calling agent's own chat; a paired
 * device reads and saves what a chat showed with `fileViews.*`.
 *
 * `conversation.compact` compacts the calling agent's own chat; a paired
 * device has no chat of its own to compact.
 *
 * The `plugin.*` family finds a plugin and draws it as a card in the calling
 * agent's chat, for the person at this machine to install or not.
 *
 * `container.places` names every SSH machine that this desktop is connected
 * to, and runs ssh to each of them on every call, for an agent here.
 *
 * `machine.list` names every other machine that this desktop reaches and the
 * chats on each, and asks those machines on every call. A guest device
 * reaches a machine itself, never through this desktop.
 *
 * Settling, visiting, marking, snoozing and highlighting a chat are an
 * agent's tools; a paired device does each through the Studio's own method
 * of the same purpose (`conversation.settle` and the rest), so a device has
 * one way to a chat's record, not two.
 */
/** The agents' tools on a chat's rest, visit clock and marks; a device has the Studio's methods. */
const CHAT_LIFECYCLE_TOOLS: ReadonlySet<string> = new Set([
  'conversation.settle',
  'conversation.visit',
  'conversation.mark_unread',
  'conversation.snooze',
  'conversation.highlight',
  'conversation.auto_settle',
])

/**
 * The tools that act for the calling agent's own chat: they record, show,
 * compact or start something as that chat's, and a paired device has no chat
 * to do it for, even the owner's own device.
 */
function needsCallingAgent(toolName: string): boolean {
  return (
    toolName.startsWith('pull_request.') ||
    toolName.startsWith('local_server.') ||
    toolName.startsWith('file.') ||
    toolName.startsWith('plugin.') ||
    toolName.startsWith('worktree.') ||
    toolName.startsWith('subagent.') ||
    toolName.startsWith('secret.') ||
    toolName === 'conversation.compact'
  )
}

/**
 * The owner's own device (`ownersDevice`, a pairing with `machine:operate`)
 * is refused only the `tailnet.*` family, which hands out access, and the
 * tools that need a calling agent. Every other reason below is about a
 * device being a guest of this machine, which the owner's own device is not.
 */
export function localOnlyGatewayToolReason(toolName: string, ownersDevice = false): string | null {
  if (toolName.startsWith('tailnet.')) {
    return copy.main.automation.tailnet.tailnetScopes.configuresWhoMayDriveThis(toolName)
  }
  if (ownersDevice && !needsCallingAgent(toolName)) return null
  if (TERMINAL_LAUNCH_TOOLS.has(toolName)) {
    return copy.main.automation.tailnet.tailnetScopes.startsAnAgentInA(toolName)
  }
  if (toolName.startsWith('pull_request.')) {
    return copy.main.automation.tailnet.tailnetScopes.actsOnAPullRequest(toolName)
  }
  if (toolName.startsWith('local_server.')) {
    return copy.main.automation.tailnet.tailnetScopes.recordsALocalServerAs(toolName)
  }
  if (toolName.startsWith('extension.') && !EXTENSION_READ_TOOLS.has(toolName)) {
    return copy.main.automation.tailnet.tailnetScopes.makesAndExplainsAnExtension(toolName)
  }
  if (toolName.startsWith('plugin.')) {
    return copy.main.automation.tailnet.tailnetScopes.offersThePersonAtThis(toolName)
  }
  if (toolName.startsWith('file.')) {
    return copy.main.automation.tailnet.tailnetScopes.showsFilesInTheCalling(toolName)
  }
  if (toolName.startsWith('secret.')) {
    return copy.server.agentSecrets.localOnly(toolName)
  }
  if (toolName.startsWith('surface.')) {
    return copy.server.agentSurfaces.localOnly(toolName)
  }
  if (toolName === 'conversation.compact') {
    return copy.main.automation.tailnet.tailnetScopes.compactsTheCallingAgentsOwn(toolName)
  }
  if (toolName === 'worktree.cleanup') {
    return copy.main.automation.tailnet.tailnetScopes.cleansUpWorktreesForThe(toolName)
  }
  if (toolName.startsWith('worktree.')) {
    return copy.main.automation.tailnet.tailnetScopes.handsTheCallingAgentA(toolName)
  }
  if (CHAT_TO_CHAT_TOOLS.has(toolName)) {
    return copy.main.automation.tailnet.tailnetScopes.letsAnAgentOnThis(toolName)
  }
  // It names every SSH machine this desktop is connected to, and asks each one over ssh on every call.
  if (toolName === 'container.places') {
    return copy.main.automation.tailnet.tailnetScopes.listsThisComputersMachines(toolName)
  }
  // It names every machine this computer reaches and the chats on them, and a
  // guest device is not relayed through this computer to a third machine.
  if (toolName === 'machine.list') {
    return copy.main.automation.tailnet.tailnetScopes.listsTheMachinesThisComputer(toolName)
  }
  if (toolName.startsWith('browser.')) {
    return copy.main.automation.tailnet.tailnetScopes.drivesTheInAppBrowser(toolName)
  }
  if (toolName.startsWith('visual.')) {
    return copy.main.automation.tailnet.tailnetScopes.drawsAnAgentsVisualIn(toolName)
  }
  if (CHAT_LIFECYCLE_TOOLS.has(toolName)) {
    return copy.main.automation.tailnet.tailnetScopes.isAnAgentsWayTo(toolName)
  }
  if (toolName.startsWith('schedule.')) {
    return copy.main.automation.tailnet.tailnetScopes.isAnAgentsWayTo2(toolName)
  }
  if (toolName.startsWith('terminal.')) {
    return copy.main.automation.tailnet.tailnetScopes.readsTheTerminalsOnThis(toolName)
  }
  return null
}

/**
 * The scope a tool call requires.
 *
 * Family comes from the tool's dot-namespace (the gateway's naming rule,
 * Decision 8); read-vs-operate comes from the gateway's own mutation
 * classification, so the two lists cannot drift — a tool newly classified as a
 * mutation immediately needs the operate grant here too.
 *
 * `workspace` is the deliberate catch-all for the app-wide families
 * (`workspace.*`, `agent.*`, `cli.*`, `extension.list` and `.status`, `marketplace.*`,
 * `schedule.*`, `editor.*`, `review_*`) and for any tool this mapping has not
 * been taught. `editor.open` and `editor.open_diff` change what is on the
 * person's screen, so they are mutations and need `workspace:operate`.
 * Unknown does not mean unrestricted: an unmapped mutation still requires
 * `workspace:operate`, so a device without it is refused rather than served.
 * A tool that an extension registers is a mutation unless it declares that it
 * only reads (`mutates: false`, or `access: "read"` in its extension.json), so
 * a read-only device reaches only the extension tools that say they read.
 *
 * A local-only tool never reaches this function: it is refused first.
 */
export function requiredScopeForTool(toolName: string, isMutation: boolean): Exclude<TailnetScope, 'machine:operate'> {
  if (toolName.startsWith('conversation.')) return isMutation ? 'conversation:operate' : 'conversation:read'
  return isMutation ? 'workspace:operate' : 'workspace:read'
}
