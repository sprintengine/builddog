// The package's entry: the Studio protocol, and the conversation contract it
// carries.
//
// Everything `@builddog/conversation-protocol` exports is re-exported
// here, so a client depends on this one package. The conversation package is
// the contract alone, with no transport of its own, and this one adds the
// connection around it.
export * from './conversation.js'
export * from './scopes.js'
export * from './handshake.js'
export * from './envelope.js'
// How a method and a topic are defined, once, building both ends.
export * from './contract.js'
export * from './methods.js'
export * from './chat.js'
export * from './followed.js'
export * from './providers.js'
export * from './discovery.js'
export * from './tools.js'
export * from './pull-requests.js'
export * from './local-servers.js'
export * from './processes.js'
// The machines a desktop's computer offers: itself and its WSL distributions.
export * from './hosts.js'
export * from './workspaces.js'
// The layout a chat opens with, as a template keeps it.
export * from './chat-layout.js'
// The terminals on a Studio's machine, and the agent vocabulary their sessions are described in.
export * from './agents.js'
export * from './terminals.js'
// How a Studio runs its agents' CLIs, and the settings every launch reads.
export * from './agent-settings.js'
export * from './custom-agents.js'
export * from './mcp-servers.js'
// What a Studio's agents are set up with beyond their CLIs.
export * from './agent-setup.js'
// Keeping each machine's agent setup the same as its paired machines'.
export * from './agent-sync.js'
// The home machine, whose copy of the person's settings counts.
export * from './home-machine.js'
// The places that the owner's machines share with each other.
export * from './places.js'
// Dictation: a recording turned into text by an extension's speech provider.
export * from './speech.js'
export * from './chat-stores.js'
// The pages the machine shares, and a pull request read in full.
export * from './shares.js'
export * from './pull-request-reads.js'
export * from './pull-request-create.js'
// The skills and cards they are given.
export * from './agent-skills.js'
// A Studio's scheduled agents.
export * from './schedules.js'
// The files on its machine, by path.
export * from './file-system.js'
export * from './git.js'
// The worktrees Studio's agents run in, and deleting settled chats.
export * from './worktrees.js'
// The desktop's own windows' workspace registry.
export * from './workspace-sync.js'
export * from './chat-lifecycle.js'
export * from './chat-transfer.js'
export * from './file-views.js'
export * from './residents.js'
export * from './resident-computer.js'
// Keeping a Studio up to date, and reaching one whose protocol does not meet the client's.
export * from './update.js'
export * from './modules.js'
export * from './module-service-types.js'
export * from './extensions.js'
export * from './extensions-types.js'
// An extension's surface panels, which every client draws with its own controls.
export * from './surfaces.js'
// The surfaces that a chat's agent draws in its chat, kept as records of the chat.
export * from './agent-surfaces.js'
export * from './agent-secrets.js'
export * from './artifacts.js'
// The projects that a person makes, each kept by one server.
export * from './projects.js'
export * from './access.js'
export * from './access-types.js'
export * from './web-devices.js'
export * from './web-tab.js'
export * from './tailnet.js'
export * from './tailnet-types.js'
// What a Studio's machine has and lacks for the work it runs on its own.
export * from './readiness.js'
export * from './environment-access.js'
export * from './permissions.js'
export * from './environment.js'
// `builddog://` links: the one grammar every client reads and writes.
export * from './chat-link.js'
export * from './git-types.js'
export * from './worktree-types.js'
