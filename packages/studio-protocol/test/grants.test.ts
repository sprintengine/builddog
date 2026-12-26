import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  STUDIO_METHODS,
  STUDIO_METHOD_ACCESS,
  STUDIO_TOPICS,
  STUDIO_TOPIC_ACCESS,
  studioGrantAllows,
  studioGrantAllowsTopic,
  type StudioMethod,
  type StudioTopic,
} from '../src/methods'
import type { StudioAccess } from '../src/permissions'
import { STUDIO_CHAT_TRANSFER_METHODS } from '../src/chat-transfer'
import { STUDIO_TERMINALS_METHODS, STUDIO_TERMINALS_TOPICS } from '../src/terminals'
import { STUDIO_SCOPES } from '../src/scopes'

// What each grant reaches, method by method: the table a client reads to
// decide whether to offer a control (`studioGrantAllows`), never `grant.owner`.
// An owner holds every scope; a paired client holds the scopes it was given
// and is refused only what is an owner's by declaration, each with its reason;
// a read-only client follows chats and nothing more; a revoked one holds nothing.

const OWNER = { owner: true, scopes: [...STUDIO_SCOPES] }
const PAIRED = { owner: false, scopes: [...STUDIO_SCOPES] }
const READ_ONLY = { owner: false, scopes: ['conversation:read'] }
const REVOKED = { owner: false, scopes: [] as string[] }

/**
 * What only an owner's connection may call, and why: what runs a program or
 * opens a terminal on this machine's screen, or records an agent's own work
 * (the local servers an agent linked here, which `localServers.run` and
 * `.stop` start and stop; a title or a commit message an agent CLI writes
 * outside any chat; the programs agents started here, which `processes.stop`
 * ends);
 * of the terminals, the words a person wrote for an agent and the
 * machine-wide idle policy; the launch settings, which name the programs
 * each CLI and MCP server runs here and hold the MCP servers' keys; and what
 * writes the programs and hooks the agent CLIs run (an MCP sync, an adopted
 * configuration); a plugin's install and
 * uninstall (its hooks and MCP servers) and a card's Go (modules, plugins and
 * MCP servers in one press); an extension's code fetched, reviewed, installed, updated or
 * removed, and a new extension project written on this disk. In git: what moves a branch, rewrites history or discards
 * work, what reaches a remote with this machine's credentials, removing or
 * unlocking agents' worktrees, and the GitHub account Studio holds. The
 * worktree pool and the agents' worktrees (`worktrees.*`, with its streams):
 * this machine's checkouts, which the pool hands out, resets and removes.
 * Who may reach this machine's agents (`access.ts`): the gateway's socket, the
 * HTTP endpoint's clients and tokens, and the apps paired with the owner socket.
 * Who reaches this machine over the tailnet (`tailnet.ts`): its devices, offers,
 * requests and shared dev servers, and the machines it is paired to drive.
 * The desktop's own windows' workspace registry (`workspaceSync.*` and its
 * neighbours): their arrangement and the records they mirror, which no other
 * client reads that way.
 * The browsers paired with the web listener (`web-devices.ts`): who may reach
 * this Studio from a browser.
 * What a web tab asks of the Studio that served it (`web-tab.ts`): this
 * machine's folders and the ports its agents listen on.
 * The machines this computer offers (`hosts.ts`): a refresh starts WSL here.
 * Sync of the agents' setups (`agent-sync.ts`): turning it on, and a whole
 * setup, which holds the keys of MCP servers and hooks that run commands.
 * Which setup the agents read (`agent-sync.ts`): choosing it changes which
 * files every agent on this machine reads.
 * The one-time import of the existing setup (`agent-sync.ts`): it reads the
 * person's own agent folders and copies them into BuildDog's setup.
 * The long-lived agents and their computer (`residents.ts`,
 * `resident-computer.ts`): they are signed in to the person's own accounts.
 * The person's settings that a desktop hands each server that it owns
 * (`personSettings.apply`): they name the commands that run there.
 * A method joins this list with its reason, in the change that makes it an
 * owner's; anything else reaches a paired client by its scope.
 */
const OWNER_ONLY: ReadonlyArray<StudioMethod | StudioTopic> = [
  'agentConfig.adopt',
  // A container's setup is written by the desktop that owns it.
  'agentSync.receiveSetups',
  // Which setup the agents read, and the import of the person's existing one, are the person's own.
  'agentSync.setSetup',
  'agentSync.import',
  'agentSync.importOffer',
  // The home machine's items hold the person's settings and their agents' setups, keys and hooks included.
  'homeMachine.changed',
  'homeMachine.choose',
  'homeMachine.list',
  'homeMachine.poke',
  'homeMachine.read',
  'homeMachine.replaced',
  'homeMachine.send',
  'homeMachine.setTakesPart',
  'homeMachine.state',
  'homeMachine.trade',
  // The places that the owner's machines share are the owner's own devices' only,
  // and only the owner's own device asks to be introduced to one.
  'places.admit',
  'places.changed',
  'places.introduce',
  'places.list',
  // A revoke or a forget is the owner's own word about the owner's own machines.
  'places.record',
  'places.revokes',
  // A chat that moves between the owner's machines carries a project's code and starts an agent.
  ...(Object.keys(STUDIO_CHAT_TRANSFER_METHODS) as StudioMethod[]),
  'commitMessage.cancel',
  'commitMessage.draft',
  // The long-lived agents are signed in to the person's own accounts.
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
  'environment.cliPathsChanged',
  'environment.detectClis',
  'environment.deviceTicket',
  'environment.git',
  'environment.home',
  'environment.launchFiles',
  'environment.launchTokens',
  'environment.pluginCopy',
  'environment.revokeWindow',
  'environment.run',
  'environment.terminalProcesses',
  'environment.windowTicket',
  'environment.work',
  'hosts.changed',
  'hosts.list',
  'knowledgeBase.repositories',
  'localServers.changed',
  'localServers.list',
  'localServers.remove',
  'localServers.run',
  'localServers.stop',
  'skillPlugins.install',
  'skillPlugins.uninstall',
  'textGeneration.chatTitle',
  'mcp.sync',
  // What extensions run here: installed, trusted, switched on or off;
  // reviewed, installed, updated or removed from the marketplace;
  // and a new extension project written on this disk.
  'extensionScaffold.create',
  'extensionScaffold.home',
  'extensionScaffold.target',
  'marketplace.install',
  'marketplace.uninstall',
  'marketplace.update',
  'marketplace.verify',
  'extension.install',
  'extension.reportRegistry',
  'extension.setEnabled',
  'extension.approve',
  'extension.uninstall',
  // Catalogues added here, and what is installed or updated from one or from a git URL.
  'extension.catalogueAdd',
  'extension.catalogueRemove',
  'extension.installFrom',
  'extension.update',
  // A development folder is a path on this disk, and what runs from it is the owner's to choose.
  'extension.devFolders',
  'extension.devLoad',
  'extension.devUnload',
  'conversationImport.import',
  'conversationImport.scan',
  'launchSettings.changed',
  // An agent that the person added names a program that this machine runs.
  'customAgents.list',
  'customAgents.save',
  'customAgents.remove',
  'customAgents.registry',
  'customAgents.install',
  // A server can be a program that this machine runs, and the form carries its keys.
  'mcpServers.save',
  'launchSettings.get',
  'launchSettings.update',
  // The layouts that the owner saved as templates, traded between the owner's own desktops.
  // The names that the owner gave their machines, traded between the owner's own desktops.
  // The person's settings, which the desktop that owns a server hands it, and which name the commands that run there.
  'personSettings.apply',
  'personSettings.changed',
  'personSettings.held',
  'providers.signIn',
  'providers.signInCancel',
  'providers.signInPaste',
  'providers.signInStart',
  'providers.signInWait',
  'pullRequests.link',
  'pullRequests.noteWork',
  'pullRequests.noteToolCall',
  'session.terminalHandoff',
  // Every terminal method and stream: a terminal is a shell on this machine.
  ...(Object.keys(STUDIO_TERMINALS_METHODS) as StudioMethod[]),
  ...(Object.keys(STUDIO_TERMINALS_TOPICS) as StudioTopic[]),
  'usage.report',
  // Git that moves a branch, rewrites history or discards work.
  'git.workingChats',
  'git.revertPaths',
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
  // Git that reaches a remote with this machine's credentials.
  'git.push',
  'git.fetch',
  'git.pullWithStash',
  'git.stopAction',
  // The worktrees agents run in.
  'git.pruneWorktrees',
  'git.unlockAgentWorktree',
  // The GitHub account Studio holds.
  'github.tokenStatus',
  'github.setToken',
  'github.clearToken',
  'github.listRepos',
  'github.listOwners',
  'github.clone',
  'github.cancelClone',
  'github.newProject',
  'github.cloneProgress',
  // A forge's own tool: installed here, and what its sign-in here can see.
  'versionControl.install',
  'versionControl.listRepositories',
  // The pool of worktrees Studio's agents run in, and the agents' worktrees.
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
  // Who may reach this machine's agents: the gateway, its HTTP tokens, the paired local apps.
  'gateway.status',
  'mcpHttp.status',
  'mcpHttp.create',
  'mcpHttp.revoke',
  'localApps.status',
  'localApps.offer',
  'localApps.cancelOffer',
  'localApps.revoke',
  'localApps.setReach',
  'localApps.changed',
  // Who reaches this machine over the tailnet, and the machines it drives.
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
  'tailnet.changed',
  'mesh.connections',
  'mesh.liveState',
  'mesh.pair',
  'mesh.requestPairing',
  'mesh.cancelPairing',
  'mesh.forget',
  'mesh.changed',
  // The desktop's own windows' workspace registry.
  'workspaceSync.snapshot',
  'workspaceSync.eventsAfter',
  'workspaceSync.dispatch',
  'workspaceSync.setSettledChatsSettings',
  'workspaceSync.setModuleRunStates',
  'workspaceSync.setShownChats',
  'workspaceBackup.read',
  'workspaceBackup.write',
  'projectlessChats.root',
  'processes.list',
  'processes.stop',
  'projectlessChats.createFolder',
  'workspaceSync.events',
  // The browsers paired with the web listener: who may reach this Studio from a browser.
  'webDevices.status',
  'webDevices.revoke',
  'webDevices.approve',
  'webDevices.decline',
  'webDevices.changed',
  // What a web tab asks of the Studio that served it: this machine's folders and its agents' ports.
  'webFolders.browse',
  'webPreviews.list',
  'webPreviews.open',
  'webPreviews.close',
  'webPreviews.changed',
]

const entries = (): Array<[StudioMethod | StudioTopic, StudioAccess, 'method' | 'topic']> => [
  ...(Object.keys(STUDIO_METHODS) as StudioMethod[]).map(
    (name) => [name, STUDIO_METHOD_ACCESS[name], 'method'] as [StudioMethod, StudioAccess, 'method'],
  ),
  ...(Object.keys(STUDIO_TOPICS) as StudioTopic[]).map(
    (name) => [name, STUDIO_TOPIC_ACCESS[name], 'topic'] as [StudioTopic, StudioAccess, 'topic'],
  ),
]
const allows = (grant: { owner: boolean; scopes: string[] }, name: string, kind: 'method' | 'topic') =>
  kind === 'method' ? studioGrantAllows(grant, name) : studioGrantAllowsTopic(grant, name)

test('only what runs a program or a terminal here, records an agent’s own work, or reads the agents’ own logs and session files, is an owner’s, each with its reason', () => {
  const held = entries()
    .filter(([, access]) => 'permissions' in access && access.owner !== undefined)
    .map(([name]) => name)
    .sort()
  assert.deepEqual(held, [...OWNER_ONLY].sort())
  for (const [name, access] of entries())
    if ('permissions' in access && access.owner !== undefined)
      assert.ok(typeof access.owner === 'string' && access.owner.length > 20, `${name} says why it is an owner's`)
})

test('an owner reaches every method and topic not held to Studio’s own windows', () => {
  for (const [name, access, kind] of entries())
    assert.equal(allows(OWNER, name, kind), 'permissions' in access, `${name} for an owner`)
})

test('a paired client holding every scope reaches all but the owner’s, by its scopes alone', () => {
  for (const [name, access, kind] of entries()) {
    const expected = 'permissions' in access && access.owner === undefined
    assert.equal(allows(PAIRED, name, kind), expected, `${name} for a paired client`)
  }
})

test('a read-only client follows chats and is refused every method that needs more', () => {
  for (const [name, access, kind] of entries()) {
    const expected =
      'permissions' in access &&
      access.owner === undefined &&
      access.permissions.every((permission) => permission === 'conversation:read')
    assert.equal(allows(READ_ONLY, name, kind), expected, `${name} for a read-only client`)
  }
  // The reads a follower needs are among them.
  for (const method of ['conversation.list', 'conversation.loadEarlier', 'conversation.turnDiff', 'session.list'])
    assert.equal(studioGrantAllows(READ_ONLY, method), true, method)
  assert.equal(studioGrantAllowsTopic(READ_ONLY, 'conversation.events'), true)
  for (const method of ['session.send', 'conversation.revert', 'providers.setSecret', 'files.write'])
    assert.equal(studioGrantAllows(READ_ONLY, method), false, method)
})

test('a revoked client reaches only what needs no grant at all', () => {
  for (const [name, access, kind] of entries()) {
    const expected = 'permissions' in access && access.owner === undefined && access.permissions.length === 0
    assert.equal(allows(REVOKED, name, kind), expected, `${name} for a revoked client`)
  }
  assert.equal(studioGrantAllows(REVOKED, 'server.ping'), true)
  assert.equal(studioGrantAllows(REVOKED, 'conversation.list'), false)
})

test('a provider’s key is Settings, written only under settings:write; an approval rule is revoked by whoever drives the chats', () => {
  for (const method of ['providers.setSecret', 'providers.clearSecret'] as const)
    assert.deepEqual(STUDIO_METHOD_ACCESS[method], { permissions: ['settings:write'] }, method)
  assert.equal(studioGrantAllows({ owner: false, scopes: ['conversation:operate'] }, 'providers.setSecret'), false)
  assert.equal(studioGrantAllows({ owner: false, scopes: ['settings:write'] }, 'providers.setSecret'), true)
  // Revoking only makes the chats ask again, so it needs no more than driving them.
  assert.deepEqual(STUDIO_METHOD_ACCESS['conversation.revokeApprovalRule'], { permissions: ['conversation:operate'] })
  assert.equal(
    studioGrantAllows({ owner: false, scopes: ['conversation:read'] }, 'conversation.revokeApprovalRule'),
    false,
  )
})

test('what only Studio’s own desktop windows may call is an owner’s too, and says why', () => {
  const windowOnly = [
    ...(Object.keys(STUDIO_METHODS) as StudioMethod[]).filter((name) => STUDIO_METHODS[name].window),
    ...(Object.keys(STUDIO_TOPICS) as StudioTopic[]).filter((name) => STUDIO_TOPICS[name].window),
  ]
  assert.deepEqual(windowOnly.sort(), [
    'localApps.cancelOffer',
    'localApps.changed',
    'localApps.offer',
    'localApps.revoke',
    'localApps.setReach',
    'localApps.status',
    'mcpHttp.create',
    'mesh.changed',
    'mesh.liveState',
    'mesh.pair',
    'mesh.requestPairing',
    'tailnet.approvePairRequest',
    'tailnet.offerPairing',
    'tailnet.peers',
    'tailnet.setEnabled',
    'tailnet.setHttps',
    'tailnet.share',
    'tailnet.updateDeviceScopes',
  ])
  for (const name of windowOnly) {
    const spec: { owner?: string; window?: string } =
      name in STUDIO_METHODS ? STUDIO_METHODS[name as StudioMethod] : STUDIO_TOPICS[name as StudioTopic]
    assert.ok((spec.window ?? '').length > 20, `${name} says why it is the windows'`)
    assert.ok(spec.owner, `${name} is an owner's`)
  }
})

test('what only the desktop’s own shell may call is an owner’s too, so every other refusal reads it', () => {
  const shellOnly = (Object.keys(STUDIO_METHODS) as StudioMethod[]).filter((name) => STUDIO_METHODS[name].shell)
  assert.deepEqual(shellOnly.sort(), [
    'environment.detectClis',
    'environment.deviceTicket',
    'environment.git',
    'environment.home',
    'environment.launchFiles',
    'environment.launchTokens',
    'environment.pluginCopy',
    'environment.revokeWindow',
    'environment.run',
    'environment.terminalProcesses',
    'environment.windowTicket',
    'environment.work',
  ])
  for (const name of shellOnly) {
    assert.ok((STUDIO_METHODS[name].shell ?? '').length > 20, `${name} says why it is the shell's`)
    assert.ok(STUDIO_METHODS[name].owner, `${name} is an owner's`)
  }
})
