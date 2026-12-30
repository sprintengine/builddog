import { removeTestFolder, testDatabaseAt } from '../../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import {
  STUDIO_METHODS,
  STUDIO_TOPICS,
  studioGrantAllows,
  studioGrantAllowsTopic,
} from '../../../../packages/studio-protocol/src/methods'
import type { StudioGrant } from '../../../../packages/studio-protocol/src/public'
import { TAILNET_SCOPES, type TailnetScope } from '../../../shared/tailnet'
import { createTailnetDeviceStore } from './tailnet-devices'
import { createTailnetDeviceAuthenticator, tailnetDeviceGrant } from './tailnet-studio-endpoint'

// Everything a paired device (the phone, another desktop's window) reaches on
// `/tailnet/v1/studio`, method by method and topic by topic, read from the
// contract's own declarations through the device's real grant. The plan's
// API-family table is what a device is given; this
// is that table as built. Every method and topic the contract defines is
// either in it or refused below with a reason, so a new one fails here until
// someone decides whether a device reaches it, and a widening is a change to
// this file someone reviews.
//
// Each row names the device scopes that reach it on their own. A device
// holding several reaches what any of them does.
//
// The tables are for the family scopes. A device that holds `machine:operate`
// is the owner's own: it reaches every method and topic but the ones that
// decide who else reaches this machine (`OWNERS_DEVICE_REFUSED`), whatever
// else it holds, and the router's window and shell gates still apply to it.

const ANY = TAILNET_SCOPES
/** The scopes that name a family: every one but `machine:operate`. */
const FAMILY_SCOPES = TAILNET_SCOPES.filter((scope) => scope !== 'machine:operate')
const CHAT_READ = ['conversation:read', 'conversation:operate'] as const
const CHAT_OPERATE = ['conversation:operate'] as const
const WORKSPACE = ['workspace:read', 'workspace:operate'] as const
const WORKSPACE_OPERATE = ['workspace:operate'] as const

const DEVICE_METHODS: Readonly<Record<string, readonly TailnetScope[]>> = {
  // The connection itself, and whether this Studio needs updating: any authenticated grant.
  'server.info': ANY,
  'server.ping': ANY,
  'update.status': ANY,

  // Chat list, following a chat, its changes, side reads, search, approval rules.
  'conversation.list': CHAT_READ,
  // The chats of the chat containers that this desktop made, kept from the last time each ran.
  'containerChats.list': CHAT_READ,
  'conversation.loadEarlier': CHAT_READ,
  'conversation.toolDetail': CHAT_READ,
  'conversation.event': CHAT_READ,
  'conversation.turnDiff': CHAT_READ,
  'conversation.conversationDiff': CHAT_READ,
  // A step's picture or one the person sent, by the chat's record: what the
  // lane's picture route served the phone.
  'conversation.picture': CHAT_READ,
  'conversation.cancelSideQuestion': CHAT_READ,
  'conversation.contextBreakdown': CHAT_READ,
  'conversation.searchFiles': CHAT_READ,
  'conversation.listCommands': CHAT_READ,
  'conversation.commands': CHAT_READ,
  'conversation.changesDiff': CHAT_READ,
  // What a link to a chat shows before it is opened: less than following the chat says.
  'conversation.glance': CHAT_READ,
  'conversation.changedFile': CHAT_READ,
  'conversation.attachment': CHAT_READ,
  // A file the chat's agent showed, read and saved through that chat: the
  // device can drive the chat, which could ask its agent to change the file.
  'fileViews.read': CHAT_READ,
  'fileViews.write': CHAT_OPERATE,
  // What the chat's editor shows, and the diff that it shows, read as the
  // chat's shown files are.
  'editorState.read': CHAT_READ,
  'editorState.diff': CHAT_READ,
  // Dictation: a device that follows chats sees whether it can dictate, and
  // one that drives them turns a recording into text, as a send does.
  'speech.status': CHAT_READ,
  'speech.transcribe': CHAT_OPERATE,
  'conversation.planDocument': CHAT_READ,
  'conversation.threads': CHAT_READ,
  'conversation.search': CHAT_READ,
  'conversation.cancelSearch': CHAT_READ,
  'conversation.approvalRules': CHAT_READ,
  // A chat's record beyond its rest: a delete's plan and a search of every chat.
  'conversation.deletePlan': CHAT_READ,
  'conversation.searchChats': CHAT_READ,
  // A chat's whole export, read as following it is.
  'conversation.exportPage': CHAT_READ,
  'session.list': CHAT_READ,
  'session.cancelSideQuestion': CHAT_READ,
  'session.contextBreakdown': CHAT_READ,

  // Driving a chat: commands, history edits, lifecycle marks, uploads.
  'conversation.send': CHAT_OPERATE,
  'conversation.interrupt': CHAT_OPERATE,
  'conversation.resolveApproval': CHAT_OPERATE,
  'conversation.answerQuestion': CHAT_OPERATE,
  'conversation.resolvePlan': CHAT_OPERATE,
  'conversation.setPermissionPreset': CHAT_OPERATE,
  'conversation.setModel': CHAT_OPERATE,
  'conversation.cancelQueued': CHAT_OPERATE,
  'conversation.sendQueuedNow': CHAT_OPERATE,
  'conversation.moveQueued': CHAT_OPERATE,
  'conversation.resumeQueued': CHAT_OPERATE,
  'conversation.stopSubagent': CHAT_OPERATE,
  'conversation.messageSubagent': CHAT_OPERATE,
  'conversation.setReasoningEffort': CHAT_OPERATE,
  'conversation.setFastMode': CHAT_OPERATE,
  'conversation.mcpServerAction': CHAT_OPERATE,
  'conversation.restartSession': CHAT_OPERATE,
  'conversation.scheduleSend': CHAT_OPERATE,
  'conversation.sendScheduledNow': CHAT_OPERATE,
  'conversation.cancelScheduled': CHAT_OPERATE,
  'conversation.usageLimitResume': CHAT_OPERATE,
  'conversation.stop': CHAT_OPERATE,
  'conversation.askSideQuestion': CHAT_OPERATE,
  'conversation.settle': CHAT_OPERATE,
  'conversation.visit': CHAT_OPERATE,
  'conversation.markUnread': CHAT_OPERATE,
  'conversation.snooze': CHAT_OPERATE,
  'conversation.highlight': CHAT_OPERATE,
  'conversation.setAutoSettle': CHAT_OPERATE,
  'conversation.setAutoCompact': CHAT_OPERATE,
  'conversation.rename': CHAT_OPERATE,
  'conversation.regenerateTitle': CHAT_OPERATE,
  // Moving a chat to another of this machine's projects: the domain keeps a
  // device's folder inside them, as the agent tool does.
  'conversation.move': CHAT_OPERATE,
  'conversation.delete': CHAT_OPERATE,
  // Revoking an always-allow rule only makes the chats ask again.
  'conversation.revokeApprovalRule': CHAT_OPERATE,
  'conversation.revert': CHAT_OPERATE,
  'conversation.rewind': CHAT_OPERATE,
  'conversation.handoff': CHAT_OPERATE,
  // Delete on a settled chat here: what it would do is a chat read, the
  // delete drives the chat, as the gateway's `conversation.delete_plan` and
  // `conversation.delete` are on a paired desktop's lane.
  'settledChats.planDelete': CHAT_READ,
  'settledChats.delete': CHAT_OPERATE,
  'session.start': CHAT_OPERATE,
  'session.send': CHAT_OPERATE,
  'session.interrupt': CHAT_OPERATE,
  'session.respond': CHAT_OPERATE,
  'session.setPermission': CHAT_OPERATE,
  'session.setModel': CHAT_OPERATE,
  'session.stop': CHAT_OPERATE,
  'session.suspend': CHAT_OPERATE,
  'session.mcpServerAction': CHAT_OPERATE,
  'session.stopSubagent': CHAT_OPERATE,
  'session.messageSubagent': CHAT_OPERATE,
  'session.askSideQuestion': CHAT_OPERATE,
  'uploads.begin': CHAT_OPERATE,
  'uploads.append': CHAT_OPERATE,
  'uploads.discard': CHAT_OPERATE,
  // Starting a chat, or a fork of one: `conversation:operate` carries `conversation:create`.
  'conversation.create': CHAT_OPERATE,
  'conversation.fork': CHAT_OPERATE,
  // The folders inside a folder, for New chat's field: reached with starting
  // a chat, and held by its path to where this device could start one (a
  // folder Studio knows it may change). The files' own scope is not asked,
  // and a device that only reads files does not reach it.
  'files.listFolders': CHAT_OPERATE,
  // Stopping an agent's watch on a pull request it opened.
  'pullRequests.unwatch': CHAT_OPERATE,
  // Publishing a server the chat linked, one that listens on this machine's
  // loopback only, on the tailnet so that the person can open it from the
  // paired machine they view the chat on. Named by the chat and the server's
  // id, never by a port; a device that drives the chat could already ask its
  // agent to publish the server. Every other port stays `tailnet.share`'s,
  // which no device reaches.
  'localServers.share': CHAT_OPERATE,
  // A chat's Create PR, in its own checkout there: what a paired desktop's
  // window offers on the chats it follows (the lane's tools did the same).
  // Whether the button shows is a read; drafting, pushing and opening drive
  // the chat. Never a path on that disk (`gitRoot` is left out).
  'pullRequests.createState': CHAT_READ,
  'pullRequests.draft': CHAT_OPERATE,
  'pullRequests.draftCancel': CHAT_OPERATE,
  'pullRequests.push': CHAT_OPERATE,
  'pullRequests.create': CHAT_OPERATE,

  // Every chat's limit resumes at once: the per-chat watches and commands
  // above, read and changed for all chats.
  'usageLimitResumes.get': CHAT_READ,
  'usageLimitResumes.update': CHAT_OPERATE,

  // Discovery, and the pull requests a workspace's chats opened.
  'workspaces.list': WORKSPACE,
  'workspaces.checkout': WORKSPACE,
  'workspaces.extensions': WORKSPACE,
  'cliRuntimes.list': WORKSPACE,
  'pullRequests.list': WORKSPACE,
  'pullRequests.refresh': WORKSPACE,

  // The machine's scheduled agents: listed on a workspace read, driven on
  // `workspace:operate`; and its own usage rows, for another desktop's dashboard.
  'schedules.list': WORKSPACE,
  'schedules.create': WORKSPACE_OPERATE,
  'schedules.update': WORKSPACE_OPERATE,
  'schedules.pause': WORKSPACE_OPERATE,
  'schedules.resume': WORKSPACE_OPERATE,
  'schedules.runNow': WORKSPACE_OPERATE,
  'schedules.delete': WORKSPACE_OPERATE,
  // A failed run looked at, and every schedule paused or resumed at once: no
  // more than pausing, resuming or closing one, which the same scope reaches.
  // The desktop's own Scheduled section sends them; a paired client may too.
  'schedules.markSeen': WORKSPACE_OPERATE,
  'schedules.pauseAll': WORKSPACE_OPERATE,
  'schedules.resumeAll': WORKSPACE_OPERATE,
  // The person's projects here, which hold their folders as schedules do. A
  // device that is not the owner's names only folders this machine has open.
  // Deleting one deletes its chat, so it takes the same scope as that.
  'projects.list': WORKSPACE,
  'projects.create': WORKSPACE_OPERATE,
  'projects.update': WORKSPACE_OPERATE,
  'projects.picture': WORKSPACE,
  'projects.delete': CHAT_OPERATE,
  'projects.routine.pause': CHAT_OPERATE,
  'projects.routine.delete': CHAT_OPERATE,
  'usage.rows': WORKSPACE,
  // A project's knowledge base there, kept beside its workspaces as its
  // schedules are: read with them, set where the device may operate them.
  'knowledgeBase.get': WORKSPACE,
  'knowledgeBase.set': WORKSPACE_OPERATE,
  // Where a project's New chat leaves its Worktree switch, read and turned as
  // the device opens and starts a new chat there.
  'newChatMemory.get': WORKSPACE,
  'newChatMemory.set': WORKSPACE_OPERATE,
  // The phone's Web: the machine's shares on a workspace read, and a pull
  // request read in full where the old command lane allowed it (operate).
  'shares.list': WORKSPACE,
  'pullRequests.detail': WORKSPACE_OPERATE,
  'pullRequests.diff': WORKSPACE_OPERATE,

  // The desktop's built-in browser tabs: listed on a workspace read, closed
  // on `workspace:operate`, as a person closes one in the pane.
  'browserTabs.list': WORKSPACE,
  'browserTabs.close': WORKSPACE_OPERATE,

  // Which setup the agents there read, which a paired machine's row and the phone show.
  'agentSync.setup': WORKSPACE,

  // The extensions beside the chats: seen where the chats are seen, and
  // changed where the chats are driven. A surface panel judges each action by
  // the device's permissions, and a host call is held to the extension's
  // approved permissions and the device's own. What runs is changed by the
  // owner alone, and an extension's settings need settings:write.
  'extension.read': CHAT_READ,
  'extension.operate': CHAT_OPERATE,
  'extension.list': CHAT_READ,
  'extension.installed': CHAT_READ,
  'extension.catalogues': CHAT_READ,
  'extension.catalogueEntry': CHAT_READ,
  'extension.catalogueImage': CHAT_READ,
  'extension.artwork': CHAT_READ,
  'extension.contributions': CHAT_READ,
  'extension.frame': CHAT_READ,
  'extension.call': CHAT_READ,
  'extension.content': CHAT_READ,
  'surfaces.act': CHAT_READ,
  'surfaces.reopen': CHAT_READ,
  // What a person types in an extension's box for a key, kept there. Nothing reads one back.
  'surfaces.saveSecret': CHAT_OPERATE,
  'agentSurfaces.act': CHAT_OPERATE,
  // A person's answer to an agent that asks for a secret, as a message to it is.
  'agentSecrets.save': CHAT_OPERATE,
  'agentSecrets.dismiss': CHAT_OPERATE,
  'artifacts.read': CHAT_READ,
}

const DEVICE_TOPICS: Readonly<Record<string, readonly TailnetScope[]>> = {
  'conversation.session': CHAT_READ,
  'conversation.queued': CHAT_READ,
  'conversation.scheduled': CHAT_READ,
  'conversation.usageLimits': CHAT_READ,
  'conversation.subagents': CHAT_READ,
  'conversation.changes': CHAT_READ,
  'conversation.commands': CHAT_READ,
  'conversation.events': CHAT_READ,
  // Every chat's phase as it moves: what the lifecycle stream says, worked out.
  'conversation.attention': CHAT_READ,
  // The chat or workspace list may read differently: what the lane's `/events`
  // told a paired desktop, and the chat list is a chat read.
  'conversations.changed': CHAT_READ,
  // The steps of a chat's container being made, for the device that asked for it: held as its create is.
  'conversation.containerSetup': CHAT_OPERATE,
  'usageLimitResumes.changed': CHAT_READ,
  'pullRequests.changed': WORKSPACE,
  'schedules.changed': WORKSPACE,
  'projects.changed': WORKSPACE,
  'extension.events': CHAT_READ,
  'extension.studioEvents': CHAT_READ,
  'extension.notifications': CHAT_READ,
  'extension.changed': CHAT_READ,
  // The list that a frame door's worker set, which the phone's door joins from each server.
  'extension.doorNav': CHAT_READ,
  'extension.settingsChanged': CHAT_READ,
  'extension.commandRuns': CHAT_READ,
  'surfaces.panel': CHAT_READ,
  'agentSurfaces.surface': CHAT_READ,
  'agentSecrets.asks': CHAT_READ,
  'artifacts.list': CHAT_READ,
  'speech.changed': CHAT_READ,
  'agentSync.setupChanged': WORKSPACE,
}

/**
 * What no device reaches on its family scopes, and why. Each of these was
 * reachable before; listed so the reason is next to the row it removed. A
 * device that is the owner's own reaches them.
 */
const REFUSED_TO_DEVICES: Readonly<Record<string, string>> = {
  'localServers.list': 'an agent’s servers on this machine, the commands that start them and their output',
  'localServers.run': 'starts a program on this machine',
  'localServers.stop': 'stops a program on this machine',
  'localServers.remove': 'drops what an agent recorded',
  'localServers.changed': 'the list’s change push',
  'processes.list': 'the programs agents started on this machine and the command lines they were started with',
  'processes.stop': 'ends programs on this machine',
  'tools.grant': 'changes which apps’ tools an agent may call: settings:write, which no device holds',
  'tools.grants': 'client tools, for an app that offers them (tools:offer)',
  'tools.catalog': 'client tools, for an app that offers them (tools:offer); the topic too',
  'customAgents.list': 'names the programs that the person added, for Settings on this machine',
  'customAgents.save': 'names a program that this machine then runs',
  'customAgents.remove': 'takes away a program that this machine runs',
  'mcpServers.save': 'names a program that this machine then runs, with its keys',
  'customAgents.registry': 'lists what the owner can install, for Settings on this machine',
  'customAgents.install': 'installs a program that this machine then runs',
  'textGeneration.chatTitle': 'runs an agent CLI here outside any chat, for the window’s own boxes',
  'commitMessage.draft': 'the same, over a checkout on this disk',
  'commitMessage.cancel': 'the same',
  'agentSync.receiveSetups':
    'writes the setup that every agent in a container reads: the desktop that owns the container sends it',
  'homeMachine.state': 'which machine is home and how sync stands here: the person’s own Settings and phone',
  'homeMachine.choose': 'chooses whose settings count on every desktop: only the owner decides that',
  'homeMachine.setTakesPart': 'whether this desktop shares its settings: only the owner decides that',
  'homeMachine.trade': 'another of the owner’s desktops tells which machine is home',
  'homeMachine.poke': 'the home machine tells another of the owner’s desktops to sync',
  'homeMachine.list': 'what the person’s settings and setups hold, for the owner’s other desktops only',
  'homeMachine.read': 'the setups with the keys of MCP servers: the owner’s own desktops only',
  'homeMachine.send': 'writes hooks that run commands here: the owner’s own desktops only',
  'homeMachine.changed': 'the push of the same state, for the owner’s own devices only',
  'homeMachine.replaced': 'what a sync wrote over here, for this machine’s own window to open',
  'places.list': 'every place that the owner’s machines know, for the owner’s own devices only',
  'places.changed': 'every place that the owner’s machines know, pushed to the owner’s own devices only',
  'places.introduce': 'lets one of the owner’s own devices into another machine: the owner’s own device asks',
  'places.admit': 'mints a device here for one that another machine introduces: that machine’s own device asks',
  'places.record': 'revokes the owner’s devices or forgets the owner’s places on every machine: the owner’s own only',
  'places.revokes': 'where the owner’s revokes have reached, for the owner’s own devices only',
}

/**
 * Everything else a device does not reach on its family scopes, family by
 * family, with the reason. A device that is the owner's own reaches all of
 * these but the ones that decide who reaches this machine.
 * With the tables above this is a decision for every method and topic the
 * contract defines: a new one that is in none of them fails, whether a device
 * reaches it or not, so whoever adds it says whether a device may.
 */
const NOT_FOR_DEVICES: Readonly<Record<string, string>> = Object.fromEntries(
  (
    [
      [
        'a window’s ticket, the shell’s alone: it admits a window of Studio’s own, shown what an owner is shown',
        ['environment.windowTicket', 'environment.revokeWindow'],
      ],
      [
        'a carried device’s ticket, the shell’s alone: the desktop that made the container vouches for its own paired device',
        ['environment.deviceTicket'],
      ],
      [
        'what stopping the Studio would end, the shell’s alone: the desktop that holds it asks before stopping it',
        ['environment.work'],
      ],
      [
        'the launch tokens of the desktop’s WSL terminal agents, the shell’s alone: they prove an agent to the gateway there',
        ['environment.launchTokens'],
      ],
      [
        'what the desktop’s WSL terminals need inside the distribution, the shell’s alone: their startup files, the processes they leave and their agents’ plugin copy',
        ['environment.launchFiles', 'environment.terminalProcesses', 'environment.pluginCopy'],
      ],
      [
        'git, the home, CLI detection and runs on a WSL distribution for the desktop that holds it, the shell’s alone',
        ['environment.git', 'environment.home', 'environment.detectClis', 'environment.run'],
      ],
      [
        'a WSL distribution saying its PATH changed, for the desktop that holds it: an owner’s',
        ['environment.cliPathsChanged'],
      ],
      [
        'a CLI’s login on the machine, an owner’s: it runs the login there and keeps its credential',
        ['providers.signInStart', 'providers.signInPaste', 'providers.signInWait', 'providers.signInCancel'],
      ],
      [
        'terminals: an owner’s by declaration, never a device’s (owner ruling)',
        [
          'terminal.list',
          'terminal.status',
          'terminal.open',
          'terminal.resume',
          'terminal.write',
          'terminal.ack',
          'terminal.resize',
          'terminal.setVisible',
          'terminal.suspend',
          'terminal.close',
          'terminal.setReapExempt',
          'terminal.takeUndeliveredPrompts',
          'terminal.configure',
          'terminal.peek',
          'terminal.refreshPullRequests',
          'terminal.output',
          'terminal.sessions',
          'terminal.promptUndelivered',
          'session.terminalHandoff',
        ],
      ],
      [
        'files on this disk (files:read, files:write), which no device holds',
        [
          'files.search',
          'files.cancelSearch',
          'files.stat',
          'files.readImage',
          'files.repoRoot',
          'files.listDirectory',
          'files.readText',
          'files.exists',
          'files.checkWorkspaceFolder',
          'files.projectLogo',
          'files.projectIcon',
          'files.searchContent',
          'files.cancelContentSearch',
          'files.defaultWorkspaceParent',
          'files.writeText',
          'files.saveDroppedImage',
          'files.createFile',
          'files.createDirectory',
          'files.rename',
          'files.copy',
          'files.move',
          'files.trash',
          'files.watchPath',
        ],
      ],
      [
        'providers, their keys and sign-in, and the CLIs installed here (providers:read, settings:write, environment:maintain)',
        [
          'providers.list',
          'providers.models',
          'providers.secretStatus',
          'providers.signIn',
          'providers.setSecret',
          'providers.clearSecret',
          'cliRuntimes.detect',
          'cliRuntimes.installMethods',
          'cliRuntimes.install',
          'cliRuntimes.cancelInstall',
          'cliRuntimes.update',
          'cliRuntimes.updateAll',
          'cliRuntimes.output',
          'cliRuntimes.updateAllProgress',
          'cliVersions.advisories',
          'cliVersions.setEnabled',
          'cliVersions.changed',
          'cliModels.discover',
          'cliModels.changed',
          'environment.readiness',
          'usageLimits.get',
          'usageLimits.changed',
          'usage.report',
        ],
      ],
      [
        'this Studio’s settings, launch settings and agent setup (settings:write, or an owner’s)',
        [
          'launchSettings.get',
          'launchSettings.update',
          'launchSettings.changed',
          'personSettings.apply',
          'personSettings.held',
          'personSettings.changed',
          'textGeneration.setSettings',
          'usageLimitResumes.setAuto',
          'mcp.sync',
          'agentConfig.detect',
          'agentConfig.adopt',
          'builtinSkills.list',
          'builtinSkills.status',
          'agentSync.setSetup',
          'agentSync.importOffer',
          'agentSync.import',
        ],
      ],
      ['a project’s knowledge folder (files:read)', ['knowledge.resolveRoot']],
      [
        'client tools, offered by an app that gives agents its tools (tools:offer)',
        ['tools.offer', 'tools.withdraw', 'tools.focus'],
      ],
      [
        'the settings that extensions declare (settings:write, which no device holds)',
        ['extension.settings', 'extension.setSetting'],
      ],
      [
        'what could be installed and what can run: the marketplace, its update states, the hosted feeds and the CLI catalogue (providers:read), which no device holds; Studio’s plugin in a workspace (files:read)',
        [
          'marketplace.read',
          'marketplace.updateStates',
          'cliPlugins.list',
          'cliPlugins.availability',
          'cliPlugins.launchPreview',
          'studioPlugin.status',
          'sourcesFeed.get',
        ],
      ],
      [
        'fetching an extension’s code, approving it, installing, updating or removing it, and making an extension project on this disk: an owner’s',
        [
          'marketplace.verify',
          'marketplace.install',
          'marketplace.update',
          'marketplace.uninstall',
          'extensionScaffold.home',
          'extensionScaffold.target',
          'extensionScaffold.create',
        ],
      ],
      [
        'who reaches this machine’s agents from this machine: the gateway’s socket and bridge script, and the clients of its loopback HTTP endpoint: an owner’s, never a device’s (a device that could list or revoke them could widen or end what it did not grant)',
        ['gateway.status', 'mcpHttp.status', 'mcpHttp.revoke'],
      ],
      [
        'minting a token to the agents’ HTTP endpoint, and pairing, revoking or widening an app on the owner socket: Studio’s own desktop windows’ only, not even an owner’s web tab (one grant must not manufacture the next, and a stolen session must not mint a way in that outlives it)',
        [
          'mcpHttp.create',
          'localApps.status',
          'localApps.offer',
          'localApps.cancelOffer',
          'localApps.revoke',
          'localApps.setReach',
          'localApps.changed',
        ],
      ],
      [
        'the machines this computer offers (itself, its WSL distributions) and how each one’s Studio server stands: an owner’s (a refresh starts WSL here); no device reaches a distribution or its chats, which are reached from this desktop only',
        ['hosts.list', 'hosts.changed'],
      ],
      [
        'the browsers paired with the web listener: listing, removing and letting one in, an owner’s (an owner’s web tab administers them); a device that could let a browser in would manufacture the next grant',
        ['webDevices.status', 'webDevices.revoke', 'webDevices.approve', 'webDevices.decline', 'webDevices.changed'],
      ],
      [
        'what a web tab asks of the Studio that served it: this machine’s folders and previews of its agents’ ports, an owner’s (a browser on the loopback only); a device that browsed them would see the machine beyond the chats it was given',
        ['webFolders.browse', 'webPreviews.list', 'webPreviews.open', 'webPreviews.close', 'webPreviews.changed'],
      ],
      [
        'who reaches this machine over the tailnet, read or narrowed: the listener’s status and live connections, withdrawing its offer, declining a request, revoking a device or a machine, forgetting MCP client registrations, the dev servers shared and taking one down, the machines this one drives and forgetting one: an owner’s, never a device’s (a device that could revoke or decline could end what it did not grant, and the gateway’s `tailnet.*` tools are the local socket’s alone)',
        [
          'tailnet.status',
          'tailnet.liveState',
          'tailnet.changed',
          'tailnet.cancelPairing',
          'tailnet.denyPairRequest',
          'tailnet.revokeDevice',
          'tailnet.forgetMachine',
          'tailnet.resetMcpRegistrations',
          'tailnet.shares',
          'tailnet.unshare',
          'mesh.connections',
          'mesh.cancelPairing',
          'mesh.forget',
        ],
      ],
      [
        'letting someone reach this machine over the tailnet, or pairing it with another: turning the listener or HTTPS on, offering or approving a pairing, widening a device, sharing a dev server, finding machines to pair with, and every step of pairing with another machine: Studio’s own desktop windows’ only, not even an owner’s web tab (one grant must not manufacture the next, and revoking the device it came in on must take everything it led to)',
        [
          'tailnet.setEnabled',
          'tailnet.setHttps',
          'tailnet.offerPairing',
          'tailnet.approvePairRequest',
          'tailnet.updateDeviceScopes',
          'tailnet.peers',
          'tailnet.share',
          'mesh.liveState',
          'mesh.pair',
          'mesh.requestPairing',
          'mesh.changed',
        ],
      ],
      [
        'what extensions run here, installed, trusted or switched, and the window’s own report of what it resolved: an owner’s',
        [
          'extension.setEnabled',
          'extension.install',
          'extension.approve',
          'extension.uninstall',
          'extension.reportRegistry',
          // Catalogues added here, and what is installed or updated from one or from a git URL.
          'extension.catalogueAdd',
          'extension.catalogueRemove',
          'extension.installFrom',
          'extension.update',
          // Development folders are paths on this machine.
          'extension.devFolders',
          'extension.devLoad',
          'extension.devUnload',
        ],
      ],
      [
        'what Studio’s own agents report, and importing chats from disk: an owner’s',
        [
          'pullRequests.noteWork',
          'pullRequests.noteToolCall',
          'pullRequests.link',
          'conversationImport.scan',
          'conversationImport.import',
        ],
      ],
      [
        'git on this machine: its repositories (files:read, files:write), what moves branches or reaches a remote, and the GitHub account (an owner’s), and its CLIs (providers:read), which no device holds',
        [
          'git.status',
          'git.checkIgnored',
          'git.changeSummary',
          'git.branchSteps',
          'git.branchStepDiff',
          'git.fileAtRev',
          'git.fileBase',
          'git.fileAtStage',
          'git.branches',
          'git.repositoryIdentity',
          'git.moduleWorkspaceInfo',
          'git.commitGraph',
          'git.conflictFile',
          'git.fileHunks',
          'git.stashList',
          'git.worktrees',
          'git.changelists',
          'git.createPatch',
          'git.stage',
          'git.unstage',
          'git.stageHunk',
          'git.unstageHunk',
          'git.commit',
          'git.resolveConflict',
          'git.stashPush',
          'git.setActiveChangelist',
          'git.createChangelist',
          'git.renameChangelist',
          'git.deleteChangelist',
          'git.moveChangelistPaths',
          'git.workingChats',
          'git.revertPaths',
          'git.push',
          'git.fetch',
          'git.pullWithStash',
          'git.stopAction',
          'git.switchBranch',
          'git.mergeRef',
          'git.rebase',
          'git.cherryPick',
          'git.revertCommit',
          'git.resetToCommit',
          'git.deleteBranch',
          'git.renameBranch',
          'git.continueOperation',
          'git.abortOperation',
          'git.stashApply',
          'git.stashDrop',
          'git.checkoutCommit',
          'git.checkoutCommitAsBranch',
          'git.tagCommit',
          'git.pruneWorktrees',
          'git.unlockAgentWorktree',
          'github.tokenStatus',
          'github.setToken',
          'github.clearToken',
          'github.listRepos',
          'github.listOwners',
          'github.clone',
          'github.cancelClone',
          'github.newProject',
          'versionControl.probeProviders',
          'versionControl.probeHostGh',
          'commandLineTools.check',
          'versionControl.install',
          'versionControl.listRepositories',
          'git.checkoutChanged',
          'git.changelistsChanged',
          'github.cloneProgress',
        ],
      ],
      [
        "the repositories this machine's GitHub account reaches, as a knowledge base is picked: an owner's",
        ['knowledgeBase.repositories'],
      ],
      [
        'the pool of worktrees the agents here run in, and the agents’ worktrees: an owner’s',
        [
          'worktrees.poolSnapshot',
          'worktrees.poolSettings',
          'worktrees.setPoolSettings',
          'worktrees.inventory',
          'worktrees.poolAction',
          'worktrees.removeOther',
          'worktrees.installs',
          'worktrees.cancelInstall',
          'worktrees.create',
          'worktrees.restore',
          'worktrees.remove',
          'worktrees.cleanupAgents',
          'worktrees.poolChanged',
          'worktrees.installChanged',
        ],
      ],
      [
        'the desktop’s own windows’ workspace registry, its backup and the folders of chats without a project: an owner’s; a device reads workspaces.list and changes a chat by the conversation lifecycle methods',
        [
          'workspaceSync.snapshot',
          'workspaceSync.eventsAfter',
          'workspaceSync.dispatch',
          'workspaceSync.setSettledChatsSettings',
          'workspaceSync.setModuleRunStates',
          'workspaceSync.setShownChats',
          'workspaceBackup.read',
          'workspaceBackup.write',
          'projectlessChats.root',
          'projectlessChats.createFolder',
          'workspaceSync.events',
        ],
      ],
      [
        "a chat that goes on on another machine: it carries a project's code and starts an agent with it, so only the owner's own devices do",
        [
          'chatTransfer.begin',
          'chatTransfer.read',
          'chatTransfer.finish',
          'chatTransfer.cancel',
          'chatTransfer.check',
          'chatTransfer.receive',
          'chatTransfer.arrive',
        ],
      ],
      [
        "the long-lived agents and their computer, which are signed in to the person's own accounts: an owner's",
        [
          'residents.changed',
          'residents.list',
          'residents.create',
          'residents.update',
          'residents.delete',
          'residents.open',
          'residents.seen',
          'residents.routine.save',
          'residents.routine.pause',
          'residents.routine.run',
          'residents.routine.delete',
          'residents.key.save',
          'residents.key.forget',
          'residents.chat.allow',
          'residents.chat.forbid',
          'residents.computer.check',
          'residents.computer.delete',
          'resident.chat',
          'resident.forget',
          'computer.state',
          'computer.take',
          'computer.handBack',
          'computer.input',
          'computer.navigate',
          'computer.frameSeen',
          'computer.close',
          'computer.changed',
          'computer.frames',
        ],
      ],
      ['updating this Studio (environment:maintain)', ['update.start']],
      [
        'skills, plugins and cards: what the agents here are given, set up from the desktop (providers:read, settings:write, environment:maintain, or an owner’s)',
        [
          'skillSources.list',
          'skillSources.checkUpdates',
          'skillSources.add',
          'skillSources.addLocal',
          'skillSources.remove',
          'skillSources.sync',
          'skillSources.updated',
          'skills.scan',
          'skills.readFile',
          'skills.install',
          'skills.uninstall',
          'skills.search',
          'skills.popularRepos',
          'skills.ensureUserFolder',
          'skillPlugins.scanLinked',
          'skillPlugins.install',
          'skillPlugins.uninstall',
          'skillPlugins.listInstalled',
          'workspaceSkills.list',
          'installedSkills.list',
          'installedSkills.remove',
          'agentCapabilities.resolve',
          'agentSkills.attach',
        ],
      ],
    ] as const
  ).flatMap(([reason, names]) => names.map((name) => [name, reason])),
)

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await removeTestFolder(dir)
})

function deviceStore() {
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-device-reach-'))
  dirs.push(dir)
  return createTailnetDeviceStore({ database: testDatabaseAt(dir) })
}

/** The grant a device paired with `scopes` holds on the Studio socket, as the endpoint builds it. */
function grantOf(scopes: readonly TailnetScope[]): StudioGrant {
  const store = deviceStore()
  const { device } = store.mintDevice({
    name: 'android-phone',
    scopes: [...scopes],
    origin: { kind: 'code', by: null },
  })
  return tailnetDeviceGrant(device)
}

type Reach = { methods: string[]; topics: string[] }

function reachOf(grant: StudioGrant | null): Reach {
  if (!grant) return { methods: [], topics: [] }
  return {
    methods: Object.keys(STUDIO_METHODS)
      .filter((method) => studioGrantAllows(grant, method))
      .sort(),
    topics: Object.keys(STUDIO_TOPICS)
      .filter((topic) => studioGrantAllowsTopic(grant, topic))
      .sort(),
  }
}

/**
 * What the owner's own device never reaches: deciding who else reaches this
 * machine (`access:manage`). Pairing, approving and revoking stay with the
 * desktop's own windows and the owner's credential.
 */
const OWNERS_DEVICE_REFUSED = {
  methods: [
    'gateway.status',
    'mcpHttp.status',
    'mcpHttp.create',
    'mcpHttp.revoke',
    'localApps.status',
    'localApps.offer',
    'localApps.cancelOffer',
    'localApps.revoke',
    'localApps.setReach',
    'webDevices.status',
    'webDevices.revoke',
    'webDevices.approve',
    'webDevices.decline',
    'tailnet.status',
    'tailnet.liveState',
    'tailnet.setEnabled',
    'tailnet.setHttps',
    'tailnet.offerPairing',
    'tailnet.cancelPairing',
    'tailnet.approvePairRequest',
    'tailnet.denyPairRequest',
    'tailnet.revokeDevice',
    'tailnet.updateDeviceScopes',
    'tailnet.forgetMachine',
    'tailnet.resetMcpRegistrations',
    'tailnet.peers',
    'tailnet.shares',
    'tailnet.share',
    'tailnet.unshare',
    'mesh.connections',
    'mesh.liveState',
    'mesh.pair',
    'mesh.requestPairing',
    'mesh.cancelPairing',
    'mesh.forget',
  ].sort(),
  topics: ['localApps.changed', 'webDevices.changed', 'tailnet.changed', 'mesh.changed'].sort(),
}

/** What the table says a device holding `scopes` reaches. */
function expectedReach(scopes: readonly TailnetScope[]): Reach {
  if (scopes.includes('machine:operate'))
    return {
      methods: Object.keys(STUDIO_METHODS)
        .filter((method) => !OWNERS_DEVICE_REFUSED.methods.includes(method))
        .sort(),
      topics: Object.keys(STUDIO_TOPICS)
        .filter((topic) => !OWNERS_DEVICE_REFUSED.topics.includes(topic))
        .sort(),
    }
  const reached = (table: Readonly<Record<string, readonly TailnetScope[]>>) =>
    Object.entries(table)
      .filter(([, by]) => by.some((scope) => scopes.includes(scope)))
      .map(([name]) => name)
      .sort()
  return { methods: reached(DEVICE_METHODS), topics: reached(DEVICE_TOPICS) }
}

test('the table names only methods and topics the contract defines', () => {
  for (const method of Object.keys(DEVICE_METHODS)) assert.ok(Object.hasOwn(STUDIO_METHODS, method), method)
  for (const topic of Object.keys(DEVICE_TOPICS)) assert.ok(Object.hasOwn(STUDIO_TOPICS, topic), topic)
  for (const name of [...Object.keys(REFUSED_TO_DEVICES), ...Object.keys(NOT_FOR_DEVICES)])
    assert.ok(Object.hasOwn(STUDIO_METHODS, name) || Object.hasOwn(STUDIO_TOPICS, name), name)
})

test('every method and topic has a device decision, and only one', () => {
  const refused = (name: string) => Object.hasOwn(REFUSED_TO_DEVICES, name) || Object.hasOwn(NOT_FOR_DEVICES, name)
  for (const name of Object.keys(REFUSED_TO_DEVICES)) assert.ok(!Object.hasOwn(NOT_FOR_DEVICES, name), name)
  const undecided = [
    ...Object.keys(STUDIO_METHODS).filter((method) => Object.hasOwn(DEVICE_METHODS, method) === refused(method)),
    ...Object.keys(STUDIO_TOPICS).filter((topic) => Object.hasOwn(DEVICE_TOPICS, topic) === refused(topic)),
  ]
  assert.deepEqual(undecided, [], 'each is either in a device table or refused, with its reason')
})

test('each device scope on its own reaches exactly its rows of the table', () => {
  for (const scope of FAMILY_SCOPES)
    assert.deepEqual(reachOf(grantOf([scope])), expectedReach([scope]), `a device paired with ${scope} alone`)
})

test('a device paired with every family reaches the whole table and nothing beyond it', () => {
  const reach = reachOf(grantOf(FAMILY_SCOPES))
  assert.deepEqual(reach, {
    methods: Object.keys(DEVICE_METHODS).sort(),
    topics: Object.keys(DEVICE_TOPICS).sort(),
  })
  for (const name of Object.keys(REFUSED_TO_DEVICES))
    assert.ok(!reach.methods.includes(name) && !reach.topics.includes(name), `${name}: ${REFUSED_TO_DEVICES[name]}`)
  // No terminal on the family scopes.
  assert.ok(!reach.methods.some((method) => method.startsWith('terminal.')))
  assert.ok(!reach.topics.some((topic) => topic.startsWith('terminal.')))
})

test('a device paired the standard way is the owner’s own: it reaches everything but deciding who reaches this machine', () => {
  for (const scopes of [TAILNET_SCOPES, ['machine:operate'] as const]) {
    const grant = grantOf(scopes)
    assert.equal(grant.owner, true)
    assert.ok(!grant.scopes.includes('access:manage'))
    const reach = reachOf(grant)
    assert.deepEqual(reach, expectedReach(scopes))
    for (const name of [...OWNERS_DEVICE_REFUSED.methods, ...OWNERS_DEVICE_REFUSED.topics])
      assert.ok(!reach.methods.includes(name) && !reach.topics.includes(name), name)
    for (const method of [
      'terminal.open',
      'terminal.write',
      'files.listDirectory',
      'homeMachine.read',
      'processes.list',
      'worktrees.create',
    ])
      assert.ok(reach.methods.includes(method), method)
    assert.ok(reach.topics.includes('terminal.sessions'))
  }
})

test('a device paired without machine:operate is never an owner, whatever families it holds', () => {
  assert.equal(grantOf(FAMILY_SCOPES).owner, false)
  assert.equal(grantOf([]).owner, false)
})

test('a read-only device follows chats and reads workspaces, and drives, starts or changes nothing', () => {
  const readOnly: TailnetScope[] = ['workspace:read', 'conversation:read']
  const reach = reachOf(grantOf(readOnly))
  assert.deepEqual(reach, expectedReach(readOnly))
  for (const method of [
    'conversation.send',
    'conversation.create',
    'pullRequests.unwatch',
    'uploads.begin',
    'schedules.create',
    'schedules.runNow',
    'pullRequests.detail',
    'speech.transcribe',
  ])
    assert.ok(!reach.methods.includes(method), method)
  assert.ok(reach.methods.includes('conversation.list'))
  assert.ok(reach.methods.includes('workspaces.list'))
})

test('a device paired with nothing reaches only the connection and the update status', () => {
  assert.deepEqual(reachOf(grantOf([])), {
    methods: ['server.info', 'server.ping', 'update.status'],
    topics: [],
  })
})

test('a revoked device holds no grant at all, and so reaches nothing', () => {
  const store = deviceStore()
  const { device } = store.mintDevice({
    name: 'android-phone',
    scopes: [...TAILNET_SCOPES],
    origin: { kind: 'code', by: null },
  })
  const auth = createTailnetDeviceAuthenticator({ devices: store, deviceId: device.id, ticket: 'ticket-0123456789' })
  const hello = auth.authenticate({ token: 'ticket-0123456789' }, { name: 'phone' })
  assert.ok(hello.ok)
  const clientId = hello.grant.clientId
  assert.deepEqual(reachOf(auth.grantFor(clientId)), expectedReach(TAILNET_SCOPES))
  store.revokeDevice(device.id)
  assert.equal(auth.grantFor(clientId), null)
  assert.deepEqual(reachOf(auth.grantFor(clientId)), { methods: [], topics: [] })
})
