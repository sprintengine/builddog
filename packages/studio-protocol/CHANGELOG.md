# Changelog

## Unreleased

### Changed (protocol version 3)

`STUDIO_PROTOCOL_VERSION` and `STUDIO_PROTOCOL_MIN_SUPPORTED` are 3, so a peer
on version 2 is refused with both versions named. Builds that speak version 2
differ in what they know: some drop `agentId` from `conversation.create`, and a
project then follows an agent that its thread's machine does not have. The
package of a chat that moves, and the answer to its arrival, also gained the
fields that are listed below.

### Changed (protocol version 2)

`STUDIO_PROTOCOL_VERSION` and `STUDIO_PROTOCOL_MIN_SUPPORTED` are 2, so a peer
on version 1 is refused with both versions named. What changed shape or meaning:

- `CliInstallMethodInfo.needs`, the tool that is missing, replaces
  `unavailableReason`, which was a sentence.
- `GitBranchSnapshot.ahead` also counts the commits of a branch that has no
  upstream, when they are on no remote. `GitBranchSnapshot.unpublished` and
  `StudioCreatePullRequestState.commits` are new and always there.
- `tailnet.forgetMachine` takes `deviceIds`, every device of the machine, in
  place of `deviceId`, and answers `revokedDeviceIds`. It and
  `tailnet.revokeDevice` take everything bound to that computer's Tailscale
  node (`TailnetDevice.boundNode`, new), and an MCP client alone.

New beside them: `cliRuntimes.cancelInstall` with `CliInstallResult.problem`
(`CLI_INSTALL_PROBLEMS`) and `.cancelled`, `git.workingChats`, `git.stopAction`
with the `actionId` that a push, fetch or pull may carry, `create` on
`git.switchBranch`, and `residents.computer.check`.

### Added (a project's picture)

- `StudioProject.picture` names the picture that a project has in place of its
  glyph, and `projects.picture` (`{ id, picture }`, `workspaces:read`) answers
  its bytes. The name is new with each picture, so a client keeps what it read.
- `projects.create` and `projects.update` take `picture`, a square PNG of at
  most 512 pixels a side and 512 KB. `null` on an update takes the picture away.
  Bytes that are anything else are refused `invalid_params`.

### Added (a moved chat keeps its agent's surfaces)

- The package that `chatTransfer.read` gives has the surfaces that the chat's
  agent drew, up to 16 MB, the newest first. The result of `chatTransfer.arrive`,
  and `arrived` in the result of `chatTransfer.check`, have `missingSurfaces`: the
  ids of the ones that did not fit. It is left out when there are none.

### Added (a moved chat keeps its pull requests)

- The package that `chatTransfer.read` gives has the pull requests that the chat
  opened, with the watches on them. The result of `chatTransfer.arrive`, and
  `arrived` in the result of `chatTransfer.check`, have `missingPullRequests`:
  the ones (`owner/name#12`) that another chat on that machine already has. It
  is left out when there are none.

### Added (a moved chat says which artifacts stayed behind)

- The result of `chatTransfer.arrive`, and `arrived` in the result of
  `chatTransfer.check`, have `missingArtifacts`: the titles of the artifacts that
  were too large to come along. It is left out when there are none. The package
  that `chatTransfer.read` gives carries the same list.

### Added (a project's threads on other machines)

- `StudioProject.threadsElsewhere` lists the project's threads that are chats on
  other machines, by address and agent, so that a client can leave them out of
  its lists of chats. Absent when there are none. The chat's id is empty while
  the chat is still being made: until then the thread is known by its agent.
- `conversation.create` takes `agentId` for a new chat: the id that its agent
  gets. A project's server lists a thread under it before the chat is made. An
  id that an agent there already has is refused. A chat made with one also keeps
  the `name` that it is given, and is not named after its first message, and no
  window of that machine opens it by itself.

### Added (what a chat's agent made, by name)

- The push topic `artifacts.list` (`{ key }`) sends what one chat's agent saved
  with `artifact.save`, at once and then on each change: each artifact's id,
  title, format and versions, with no content. `artifacts.read` (`{ key,
artifactId, version? }`) answers one version's content. Both need
  `conversation:read` and are offered as `artifacts`.
- `parseArtifactLink` and `artifactLinkFor` read and write
  `builddog://artifact/<environmentId>/<chatId>/<agentId>/<artifactId>`, which
  a client opens from a chat. A sub-agent's names the agents over it, its
  chat's own first, in `?under=`. `parseStudioLink` does not read it, so the OS
  hands none over.

### Added (what a link to a chat shows before it is opened)

- `conversation.glance` (`{ workspaceId, agentId? }`) answers a chat's title,
  who runs it, how it stands (`STUDIO_CHAT_GLANCE_STATES`), how far its task
  list is and when it last did something. It answers for a sub-agent's chat
  too, needs `conversation:read` and starts nothing.
- A chat link may name a sub-agent: `?agent=<id>&under=<id>[,<id>]`, `under`
  being the agents that it runs under, the chat's own first (`ChatLink.under`,
  and the third parameter of `chatLinkFor`).

### Added (projects)

- `projects.list`, `projects.create`, `projects.update` and `projects.delete`,
  with the push topic `projects.changed`, offered as `projects`. A project is a
  name, a glyph, a hue and folders on its server; `StudioProject.work` says how
  its chat and that chat's agents are doing. Deleting one deletes its chat, so
  it takes `conversation:operate`; the other changes take `workspaces:operate`.
- `conversation.create` takes `projectId` in place of `workspaceId`, `folder`
  and `noProject`: the chat is made in the project's first folder, or in one of
  its own when the project has none. A second one is refused `conflict`.
- `workspaces.list` names `projectId` on a project's chat.

### Added (a conflict's answer never overwrites a newer conflict)

- `git.resolveConflict` takes `replaces`, the file's text as the window last
  read or saved it. When the file holds something else, nothing is written and
  the answer's `failureStep` is `reload`, a new value beside `pull`.

### Added (whether an add created the skill source)

- `skillSources.add` and `skillSources.addLocal` answer `created`: whether the
  source was put in the list by this call, or was there and was read again.

### Added (looking for an agent CLI as an install does)

- `cliRuntimes.detect` takes `afterInstall`: it also looks in the folders that
  installers use, and runs the program to see that it starts. One that does not
  is answered `installed: false` with `doesNotStart: true`.

### Added (a chat whose background agents outlast its turn)

- `StudioChatAttention.backgroundWork`: the chat still has background agents,
  or a monitor that will wake it, at work. Its turn's end (`turnEnd`) is pushed
  once they are done. A chat that still works is pushed again every few minutes.

### Added (keep worktrees that have ignored files)

- `WorktreePoolSettings.keepIgnoredFiles`: a pool worktree with ignored files
  that may be someone's work is not removed, and goes to no other chat or agent.
  Off by default. `worktrees.setPoolSettings` takes it like the other settings.

### Removed (exports that nothing used)

- `environmentDescriptorOf`, `sameEnvironmentRoute`, `sameChatAddress`,
  `studioTakesCallerLimit`, `parseStudioLocalServerOwner` and
  `STUDIO_AGENT_SURFACE_ID_MAX`, and the types `StudioMethodErrorCode`,
  `MarketplacePluginVerifyInput`, `SharedPlaceKind` and ten names for one
  family's methods, such as `StudioTerminalsMethod` (`StudioMethod` names every
  method). The wire is unchanged.

### Added (a managed policy that switches the home machine off)

- `HomeMachineState.notAllowed`: the desktop's managed policy does not let it
  share settings, in words for the person. Every `homeMachine.*` method but
  `homeMachine.state` is then refused `unavailable`.
- `HomeMachineWaiting.message` also comes with `away` when it is the home
  machine whose policy does this.

### Added (who turned the usage-limit resume switch on)

- `UsageLimitResumeState.turnedOnHere`: `true` while the switch is on because a
  person turned it on at this Studio. It is left out otherwise, and for a switch
  that came with a desktop's `personSettings.apply`. A desktop turns its own
  switch on only for this. No existing member changes, so
  `STUDIO_PROTOCOL_VERSION` stays 1.

### Added (a moved chat keeps its attached files)

- The package that `chatTransfer.read` gives carries the files that the person
  attached to the chat's messages, up to 25 MB each and 100 MB in all. The
  result of `chatTransfer.arrive` names those that did not come along in
  `missingFiles`, and leaves it out when there are none.

### Added (a moved chat keeps its settings)

- The package that `chatTransfer.read` gives carries the chat's own Auto
  compact, Auto-settle, highlight and skills. Each is left out where the chat has
  none, and a Studio from before this takes the package without them.

### Added (an extension that the managed policy blocks)

- `ThirdPartyModuleView.policyBlocked`: the Studio's managed policy does not
  allow the extension. A desktop carries none of these into a chat's container.

### Added (a managed policy that stops connections to paired machines)

- `MeshMachineReachability.notAllowed` and `UsageReportMachine.notAllowed`: the
  managed policy turns off remote control, so the paired machine is not asked.
  `detail` has the policy's words.
- `HomeMachineWaiting.message` comes with `away` in the same case. Without a
  message, `away` still means that the home machine did not answer.

### Added (a caller's limit that holds everywhere)

- `STUDIO_STRICT_CALLER_LIMIT_CAPABILITY` (`strict-caller-limit`): a chat that is
  started or resumed under a `limit` below full access never falls back to its
  CLI's own configuration, and a message that is held for the turn's end is held
  to its `limit` again when it goes.
- `StudioCallerLimit.strictLimit` on the command methods: a chat on `none` is
  beyond the limit too (`ceiling_exceeded`). Send it only to a Studio that says
  the capability. An older one refuses the member or ignores it.
- `ResidentChatLeave.ownSettings`: the chat runs on its agent's own settings,
  which may give it full access.

### Added (the home machine of the person's settings)

- One of the owner's desktops is the home machine, whose copy of the person's
  settings counts. Every synced thing is an item with an id and a checksum. The
  methods are the owner's own, under the new capability `home-machine`.
- Between two desktops: `homeMachine.list`, `homeMachine.read` and
  `homeMachine.send` ask the home machine for what it has, for the content of
  the items named, and to take items that each name the checksum last known
  there. `homeMachine.trade` gives and answers the later choice of home
  machine. `homeMachine.poke` says that something changed, with no content.
- For Settings and the phone: `homeMachine.state`, `homeMachine.choose` and
  `homeMachine.setTakesPart`, with the topics `homeMachine.changed` (the state,
  whole) and `homeMachine.replaced` (what a sync wrote over, and the folder that
  holds the backup).

- `HomeMachineWaiting.reason` is `needs_update` when the home machine's BuildDog
  has no `home-machine`, and `away`, without a message, when it did not answer.

### Added (the settings that a Studio keeps for its windows)

- `personSettings.held` (`{}` → `{ textGeneration, settledChats }`, each null
  until the Studio is told) and the push `personSettings.changed`, the owner's,
  under the new capability `held-settings`. A window shows what the Studio
  holds, and sends its own copy only for one that is null.

### Removed (what the home machine replaces)

- Agent sync between paired machines: `agentSync.versions`, `agentSync.read`,
  `agentSync.readSetup`, `agentSync.state`, `agentSync.setSettings`,
  `agentSync.settle` and `agentSync.compare`, the topics `agentSync.changed` and
  `agentSync.taken`, their types, and the capabilities `agent-sync`,
  `agent-sync-setups`, `agent-sync-taken` and `agent-sync-settle`. The rest of
  `agentSync.*` stays: the choice of setup, the one-time import and the setups
  of a chat's container.
- `machineMarks.list`, `machineMarks.offer` and `machine-marks-sync`, and
  `layoutTemplates.list`, `layoutTemplates.offer` and `layout-templates-sync`.
  The marks and the templates stay in the launch settings.
- An older Studio finds none of these capabilities, so it skips this one.

### Removed (Dog, the orchestrator)

- `dog.chat`, `STUDIO_DOG_CAPABILITY` (`dog`), `STUDIO_DOG_MARK_CAPABILITY`
  (`dog-mark`), `StudioWorkspace.dog` and `AgentLaunchSettings.dog` with its
  `DogSettings`. A client that asked for the capabilities finds neither, and
  shows no button. A settings file that still holds `dog` loads without it.

### Added (a chat goes on on another machine)

- `chatTransfer.begin`, `.read`, `.finish` and `.cancel` let a chat go to
  another machine, and `chatTransfer.check`, `.receive` and `.arrive` take one
  there, under the new capability `chat-transfer`. All are the owner's. The
  client reads what the first machine packed and hands it to the second one.

### Added (a capture larger than one frame)

- `files.saveDroppedImage` takes `uploadId` in place of `dataBase64`, with a
  `folderPath`: a finished upload of `purpose: 'attachment'` (25 MB at most),
  spent as the capture is written. The new capability `capture-uploads` says
  that a BuildDog takes it (`STUDIO_CAPTURE_UPLOADS_CAPABILITY`). An older one
  refuses the call, so a client sends it only where the capability is listed.

### Changed (text search on a machine without ripgrep)

- `files.searchContent` answers `engine: 'git'` when the machine has no ripgrep
  and `git grep` searched the folder instead (`StudioContentSearchEngine`). The
  matches have the same members. A BuildDog from before this answered `ok:
false` there. No client reads `engine` to show the matches.

### Added (a capture kept with its project on the chat's machine)

- `files.saveDroppedImage` takes `folderPath` and `name`. With a folder, the
  picture is kept with the other browser captures of the project that the
  folder is in, named by `name` and the time, and a client that is not an owner
  names only a folder that it may change (`not_found` otherwise). A BuildDog
  that does not know them keeps the picture in its own picture folder, as
  before, and answers that path.

### Changed (the agent CLIs' catalogue is on every Studio)

- `cliPlugins.list`, `cliPlugins.availability` and `cliPlugins.launchPreview`
  are offered under `agent-runtimes` and no longer under `extensions`, so a
  Studio that holds no extensions answers them too. One from before that does
  not hold any refuses them with `unavailable`.

### Added (the faster speed of a model)

- `conversation.setFastMode` (`{ key, commandId, on }`) turns the faster speed of
  a chat's model on or off from its next turn, and a create takes `fast`. Both go
  with `conversation-fast-mode`. `PluginModelOption.fastMode` marks a model that
  has one. A server built before it is not sent either.

### Added (the effort levels of a model)

- `PluginModelOption.effortLevels` holds the effort levels that a model lists,
  cheapest first. Codex's `reasoningLevels` gain `persistent`. A create at a
  level that the CLI has and the model lacks runs at the nearest cheaper one.

### Added (adding and changing an MCP server, with secret values)

- `mcpServers.save` (`{ commandId, server }` → `{ ok: true, id }` or
  `{ ok: false, message }`), the owner's, under the new capability
  `mcp-server-form`, adds an MCP server to the launch settings or changes one,
  which keeps its id, whether it is on and where it is used. A variable or a
  header with `secret` is sealed where the server runs, and is never sent back.
- `McpServerConfig.savedEnvNames` and `savedHeaderNames` name the values that
  are kept so, and `McpServerConfig.argsLine` is the arguments as they were
  typed. A client that does not know them can write a server back without them:
  the names stay while the server runs the same thing.
- `PluginRegistryListEntry.terminalMcpSecrets` says how a terminal of a CLI
  takes a secret value of an MCP server, so that a client can say which
  terminals start a server without it.

### Added (agents that name their own models)

- `cliRuntimes.list` marks a row's `catalog` with `chatNamesModels: true` where
  the agent names its own models in a chat. The catalog's `models` are then its
  terminal's, and a chat that moves to the agent takes its default.

### Added (video and sound in a chat)

- `files.readImage` takes `purpose: "play"`, which reads a video or a sound of
  at most 20 MiB, and no picture, for a client to play. A larger one is refused
  `too_large`, and a Studio from before this refuses the purpose.

### Added (agents of the public ACP registry)

- `customAgents.registry` (`{}` → `{ agents, message? }`) and
  `customAgents.install` (`{ commandId, agentId, version }` → the answer of
  `customAgents.save`), the owner's, under the new capability `agent-registry`,
  list the agents of the public registry and install one, or bring an installed
  one to the version that the list has. `agents` is null where there is no list.
- `CustomAgent.source` can be `{ kind: 'registry', agentId, version, env? }`,
  and `CustomAgentListing.update` is the registry's version where it is another
  one than is installed.

### Added (a secret that an agent or an extension asks for)

- The push topic `agentSecrets.asks` (`{ key }`) sends every password, key or
  other secret that a chat's agent asked for (`StudioSecretAsk`), at once and
  on each change. `agentSecrets.save` (`{ key, name, values, commandId }`)
  answers one, and `agentSecrets.dismiss` (`{ key, name, commandId }`) declines
  it or forgets what was saved. They are offered as `agent-secrets`. No push or
  answer carries a value.
- `surfaces.saveSecret` (`{ viewer, secret: { name, sites, value },
commandId }`) saves what a person typed in the SecretField of an extension's
  panel into that extension's own secrets, under `surface-secrets` with
  `extensions:operate`.

### Added (agents that the person adds)

- `customAgents.list` (`{}` → `{ agents }`), `customAgents.save`
  (`{ commandId, agent }`) and `customAgents.remove` (`{ commandId, id }` →
  `{ removed }`), the owner's, under the new capability `custom-agents`, hold the
  programs that the person added to run as agents over the Agent Client
  Protocol. A save starts the program first and is answered `ok: false`, with
  `message` and maybe `output`, when it does not answer. The values of an
  agent's variables are taken and never sent: `CustomAgent.envNames` has their
  names.
- `isCustomAgentCli`, `customAgentProviderId`, `customAgentCli` and
  `customAgentNameFromId` tell such an agent from its id alone: `acp-<name>`,
  whose chat provider is `acp-<name>-agent`.
- `PluginSource` and a provider's `source` can be `custom`.

### Added (an MCP server's sign-in, finished from another device)

- `session.mcpServerAction` and `conversation.mcpServerAction` take
  `callbackUrl` with the action `sign-in`: the address that the browser ended
  on. The BuildDog that runs the chat requests it itself, once it has checked
  that it is the return of the sign-in it started. The answer to a `sign-in`
  carries `authUrl`, and `takesCallbackUrl` where it can be finished so.

### Added (words that decline a request)

- `session.send` and `conversation.send` take `declines` beside `steer`: the
  `requestId` of the permission or plan that the message declines. The
  capability `conversation-decline-sends`, in `welcome.conversation`, names a
  BuildDog that takes it.

### Added (one message of a chat's queue)

- `conversation.sendQueuedNow` (`key`, `commandId`, `queuedId`) and
  `conversation.moveQueued` (`key`, `commandId`, `queuedId`, `beforeId?`), under
  `conversation:operate` and `conversation-queued-sends`, send a held message
  ahead of the others and change the order that they go in.
- `conversation.resumeQueued` (`key`, `commandId`), under the same two, lets the
  messages that a person's Stop held back go on.

### Added (the pictures a step returned)

- `conversation.picture` takes `image` beside `toolUseId`: the place of one of
  the pictures that the step returned, in the `images` of its `tool_output`,
  from 0. The chat's record names the file, as it does for a step asked for
  without it.

### Added (saved layout templates kept the same on the owner's desktops)

- `AgentLaunchSettings.layoutTemplates` (optional) holds the chat layouts that
  the owner saved as templates, by id, each `{ name, layout }`
  (`LayoutTemplateSetting`). `AgentLaunchSettingsPatch.layoutTemplates` sets or
  deletes one by id, with `null` for a delete.
- `layoutTemplates.list` (`{}` → `{ entries }`) and `layoutTemplates.offer`
  (`{ commandId, entries }` → `{ taken }`), the owner's, under the new
  capability `layout-templates-sync`, trade them between the owner's desktops.
  An entry is `LayoutTemplateSyncEntry`, `{ id, template, at }`, with `template`
  null once it is deleted. The later change wins, and a delete keeps its time.

### Added (a save that is checked where the file is)

- `files.writeText` takes `ifTextHash`, the SHA-256 in hex of the file's text
  as the client last read it, encoded as UTF-8. The Studio that holds the file
  checks it just before writing. A file whose text is not that now, or that is
  gone, is left as it is, and the write is answered `conflict`. A client that
  sends no `ifTextHash` writes as before.

### Added (the rest sweep on the servers a desktop owns)

- `workspaceSync.setShownChats` (`{ commandId, desktop, workspaceIds }`, the
  owner's, under `workspace-sync`) tells a server that a desktop owns which of
  its chats the desktop's windows have in front. `desktop` is the sending
  desktop's Studio id. The list replaces the last one from the same desktop,
  and each desktop keeps a list of its own. The
  rest sweep runs on such a server once it has heard this list and the
  person's settings, and it never settles a chat in the list.

### Added (the person's settings on the servers a desktop owns)

- `personSettings.apply` (`{ commandId, settings: PersonSettings }`, the
  owner's, under `agent-settings` with `settings:write`) is how a desktop's
  server hands the person's settings to each server that it owns: each WSL
  distribution, each SSH machine and each chat container. The server takes
  them as its own. `PersonSettings` carries the launch settings that are the
  person's (the last CLI, the permission level that a spawn defaults to,
  overall and for each CLI, the branch prefix, auto compact and dictation),
  the models added to and hidden from each CLI, model-written titles and the
  writing style, the Settled chats settings, the usage-limit resume switch,
  which setup the agents read, and for a WSL distribution its own CLI commands
  and launch environment. A desktop's own server answers it `unavailable`.

### Added (every chat's phase, for the desktop that holds the server)

- `conversation.attention` (push, no params, under `conversation:read` and
  `session-controls`, as `conversation.events` is): every chat's phase as it
  moves (`StudioChatAttention`), worked out by the BuildDog from the chat's
  whole events, with the chat's title as its list shows it (null for a
  workspace that no list shows). The desktop that holds a WSL distribution,
  an SSH machine or a container follows it on its owner connection, so that
  a chat there raises the desktop's banners, its badge and its keep-awake.
  Nothing is replayed on subscribing.

### Changed (the person settles what agent sync cannot)

- `agentSync.settle` (`{ commandId, item, machineName, keep: 'mine' | 'theirs' }`
  to `AgentSyncState`, the owner's, under `agent-sync-settle`) answers a setup
  that waits on the person with one paired machine. `AgentSyncPeerState.waiting`
  says that it waits: `source` when two machines first meet with different
  setups, and `conflict` when both changed it apart. Until the person answers,
  each machine keeps its own. `AgentSyncVersion.shared` says that a version
  has been shared with another machine. A machine that joins, whose version
  was never shared, takes a shared one, and `AgentSyncTaken.kept` says that it
  kept its own copy first. Time no longer decides which setup wins.
- `agentSync.compare` (`{ item, machineName }` to `{ files }`, the owner's,
  under `agent-sync-settle`) gives each file of a setup that differs between
  this machine and a paired one, with both texts, for the person to compare
  before they answer.

### Added (extensions held back by a managed policy)

- `policy_blocked`, a new `ModuleResolutionErrorCode`. An installed extension
  carries it when the managed policy of the BuildDog's machine does not allow
  it: extensions are switched off, it is not on the allow list, it was not
  installed from the catalogue, or it is in development or runs a worker where
  the policy forbids that. Its message names the organisation behind the
  policy. A client that does not know the code should show the message as it
  shows any other reason that an extension did not load.

### Added (catalogue pictures read by the BuildDog)

- `extension.artwork` (`{ url }` → `{ ok: true, mime, base64 }` or
  `{ ok: false, message }`, under `extensions:read`): a picture that a
  catalogue names at an https address, such as a plugin's logo or the GitHub
  avatar of the account behind a skill source. The BuildDog reads it and keeps
  it, so that a client draws it from a `data:` URL and never reaches the
  picture's host itself. Only an https address on a public host name is read,
  and only an answer that is an image.

### Removed (the built-in Canvas)

- The `canvas.*` methods (`canvas.list`, `canvas.picture`, `canvas.read`,
  `canvas.files`, `canvas.stage`, `canvas.commit`, `canvas.takePen`), the
  `canvas.board` and `canvas.openRequests` streams, their types in
  `canvas.ts`, and the capability `canvas-boards`
  (`STUDIO_CANVAS_BOARDS_CAPABILITY`). Canvas is an extension now, and a
  BuildDog no longer has a canvas service to serve them from.
- `canvas` is no longer one of the shell's built-in toolsets
  (`STUDIO_BUILT_IN_TOOLSETS`), so the name is no longer reserved: the Canvas
  extension's tools use it.
- Files by root, which the canvas ran over: the capability `files-write`
  (`STUDIO_BOARD_FILES_CAPABILITY`), `files.roots`, `files.list`,
  `files.read`, `files.write`, `files.remove`, the `files.watch` stream, the
  `root` of `files.stat`, and their types in `files.ts`. `files.stat` takes an
  absolute path alone. `STUDIO_MAX_FILE_BYTES` moved to `chat.ts`, and
  `uploads.begin { purpose: 'file' }` now needs what
  `agentSync.receiveSetups` needs, the one method that spends such an upload.

### Added (dictation)

- Capability `speech`, with `speech.status` (`conversation:read`):
  `StudioSpeechStatus`, the speech providers that the BuildDog's extensions
  contribute, the one in use, and whether polishing is available and on. The
  push `speech.changed` carries the same status when it changes.
- `speech.transcribe` (`{ commandId, uploadId, language?, context? }` →
  `StudioSpeechTranscription`, under `conversation:operate`, a mutation):
  spends a recording that the client staged with `uploads.begin` as
  `purpose: 'audio'` (`STUDIO_SPEECH_AUDIO`: a WAV file of 16 kHz, mono,
  16-bit PCM, at most 32 MiB) and answers `{ text, raw, polished,
polishFailed?, provider }`.
- Error codes `speech_unavailable` and `speech_failed`.
- `AgentLaunchSettings.speech` (`SpeechSettings`): the chosen provider,
  whether to polish, the language and the dictionary, changed with
  `launchSettings.update { patch: { speech } }`.

### Added (command-line tool offers)

- `commandLineTools.check` (`{ toolId }` → `CliToolCheck`, under
  `providers:read`): whether one of the tools in `CLI_TOOL_IDS` (`gh`,
  `wrangler`, `adb`) is installed on the machine, and signed in. The card
  that an agent's `plugin.offer_tool` draws asks it.

### Added (files that sync took)

- Capability `agent-sync-taken`, with the push `agentSync.taken` (owner
  only): `AgentSyncTaken`, the paired machine's name and each file that a
  take from it changed here, as a full path and the name a person reads.

### Added (conversations from every agent)

- Capability `conversation-import-every-agent`. `ConversationImportSource`
  may also be `opencode` or `grok`, and `ConversationImportSession` carries
  `size`, the bytes that the session's history takes on disk. A BuildDog
  before it leaves `size` out.

### Added (agent setups in containers)

- Capability `container-agent-setups`, with `agentSync.receiveSetups`
  (`{ commandId, uploadId }` → `{ applied, failed }`, owner only): a chat's
  container writes the setups that its desktop staged as one upload of
  `ContainerAgentSetups` (`CONTAINER_AGENT_SETUPS_MEDIA_TYPE`).
  `readContainerAgentSetups` reads one with care.

### Added (agent setups sync)

- Capability `agent-sync-setups`, with `agentSync.readSetup` (`{ item }` →
  `AgentSyncSetup`, owner only): a runtime's whole setup, item
  `setup:<runtime>`, as files with base64 bytes, the executable flag, and the
  sending machine's home folder, and `links`, the paths that are symbolic
  links there. `readAgentSyncSetup` reads one with care.
- `AgentSyncState` carries `available` and, for each item, `folder`,
  `holds` and `peers`, which say what the setup holds and how it stands with
  each paired machine.

### Removed (agent sync settled by hand)

- `agentSync.compare` and `agentSync.apply`, and `autoApply` and `paths` in
  `agentSync.setSettings` and `AgentSyncState`. The newest version is always
  taken. A machine with `agent-sync` but not `agent-sync-setups` is still
  synced by its instructions file through `versions` and `read`.

### Added (what a chat's editor shows)

- Capability `editor-state`, with `editorState.read` (`{ key }` →
  `{ shown: StudioEditorShown | null }`, scope `conversation:read`). It answers
  the files or the diff that the chat's agent last opened with `editor.open` or
  `editor.open_diff`, with an `id` that is new for each opening. `front` is
  true only for the client that sent the chat's latest message.
- `editorState.diff` (`{ key, path? }` → `{ diff, patch? }`, scope
  `conversation:read`): the diff that the chat's editor shows, read from git
  on the chat's machine at the moment it is asked, in the shape that
  `conversation.turnDiff` answers.
- `StudioEditorDiff.elsewhere` is true when the diff is in a repository other
  than the agent's own checkout, such as another worktree or a submodule.
- `fileViews.read` and `fileViews.write` also answer for a file that the chat's
  editor shows, with the same conditional save.

### Added (the places that the owner's machines share)

- Capability `shared-places`, with `places.list` (`{}` → `SharedPlaces`) and
  the push `places.changed`, which carries the same answer whole. A machine
  answers with its own list of places (`SharedPlaceList`: the machine that
  added them, the time it last changed the list, and each place's
  environment id, kind, name, the time it was added, and how it is reached)
  and with the lists that it learned from the owner's other machines. Two
  copies of one machine's list are merged by keeping the newer one whole.
- A place is reached by a tailnet listener (`tailnet`), an SSH destination
  as the person's SSH configuration names it (`ssh`), or the machine that
  runs it (`via`, for a WSL distribution or a container). An entry holds no
  key, token or login.
- Records (`SharedPlaceRecord`) of a revoked device and a forgotten place
  travel in the same answer. Every record is kept, and for one id the
  newest wins.
- `places.list` and `places.changed` are an owner's: a client that is not
  the owner's own (a paired device without `machine:operate`) is refused
  them.
- `readSharedPlaces` reads an answer from another machine, leaving out what
  does not read. It refuses an SSH destination that starts with `-` or holds
  a space.
- `places.introduce` (`{ commandId, placeId }` → `PlaceIntroduction`) and
  `places.admit` (`{ commandId, deviceName, node }` → `PlaceAdmission`)
  introduce one of the owner's devices to a machine that another of the
  owner's machines is paired with. Both are an owner's, and the server holds
  them to a paired device that holds `machine:operate` and was paired
  directly. The device that is admitted holds `machine:operate` alone and is
  bound to the node of the device that was introduced.
  `readPlaceAdmission` and `readPlaceIntroduction` refuse an answer that
  would grant anything else.
- `TailnetDeviceOrigin` gains the kind `introduced` and the field
  `introducer`, and `MeshConnection.pairedVia` gains `introduction`.
- `places.record` (`{ commandId, kind, id, at? }` → `SharedPlaces`) writes a
  revoke or a forget and acts on it on that machine. A revoke names the
  tailnet node that the device is bound to. `places.revokes` (`{}` →
  `{ revokes: SharedPlaceRevoke[] }`) says which paired machines hold each
  revoke that was written on that machine. Both are an owner's.

### Changed (a client that drops is not waited for)

- A client that drops leaves at once: its offers go, and every call that it
  was running is answered `client_disconnected`. Nothing is sent again as a
  redelivery, so a BuildDog of this version never sets `redelivery` on a
  call. A client may still read it from an older BuildDog.
- `STUDIO_TOOL_LIMITS.reconnectGraceMs` is removed, because there is no grace
  any more. `StudioToolsetProvider.connected` stays, and is always true.
- `tools.focus` is still answered, and BuildDog no longer reads it. A tool
  that needs a real machine goes to the client that sent the chat its latest
  message when that is a desktop client of the owner's, and otherwise to the
  desktop client on the server's own machine. Any other toolset goes to the
  client that offered it most recently.

### Changed (an extension's frames are drawn in every desktop window and browser tab)

- `extension.frame` is answered for every connection that holds
  `extensions:read`: a browser tab and a desktop window paired with the
  machine are given the document, as the desktop's own window is. A BuildDog
  before it answers them `extension_unavailable`. So a panel with
  `ui: 'html'`, a door, a settings section and a custom editor are drawn in
  those clients too, and the phone still draws none of them.
- `extension.call` and the `extension.events` and `extension.studioEvents`
  pushes are unchanged. Each call from a frame is held to the extension's
  approval and to the grant of the connection that drew the frame, so a
  pairing that may not write files neither writes nor saves through one.
- A BuildDog with a web listener serves a frame's document at
  `/ext-frame/<hash>` and a wrapper document at `/ext-frame-host/<hash>`, to a
  paired browser whose session holds `extensions:read`, as `extension.frame`
  asks. It serves only documents that it built lately for some client
  (`ExtensionFrameDocument.hash`), and any such browser may load any of them
  by its hash. A browser tab loads the
  wrapper, whose policy lets its one frame hold that document and nothing
  else. A desktop window, local or paired, stages the document with its shell
  as before.

### Removed (the built-in Design)

- `designSystem.library`, `designSystem.arrivals`, `designSystem.register`,
  `designSystem.forget`, `designSystem.read`, `designSystem.seed`,
  `designSystem.lint`, `designSystem.attach` and `designSystem.detach`, with
  their types: the bundle view (`DesignSystemBundleView` and the views it
  holds), the manifest, the library entry, and the results of a read, a seed,
  a lint, an attach and a detach. Design is now an extension, which reads and
  writes design systems in its own worker, so BuildDog no longer serves them.
  The `agent-skills` capability stays for the methods that remain. A Studio
  answers the methods `unknown_method`, and an older client that asks loses
  only Design.

### Added (Dog's chat is marked in the list)

- `STUDIO_DOG_MARK_CAPABILITY` (`dog-mark`) and `StudioWorkspace.dog`. A
  BuildDog that says it marks Dog's own chat `dog: true` in `workspaces.list`.
  A client keeps a marked chat out of every list of chats and projects that a
  person sees, and opens it with `dog.chat`. The row's `folderPath` is where
  his CLI runs and is not a project. A BuildDog before it marks nothing, and
  lists his chat as any other.

### Added (an extension sent over the connection)

- `STUDIO_EXTENSION_UPLOAD_CAPABILITY` (`extension-upload`). A BuildDog that
  says it takes `purpose: 'extension'` on `uploads.begin`, an owner's alone,
  for a gzip-compressed tar of an extension's folder
  (`STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE`), and `extension.install` takes
  `{ uploadId, commandId }` in place of `{ path, commandId }`. It unpacks the
  archive into a fresh folder of its own and installs that folder as it
  installs any folder, with the same answer. An archive holds only files and
  folders inside the extension's folder, and at most what
  `STUDIO_EXTENSION_ARCHIVE_LIMITS` says: 32 MiB as sent, 64 MiB of files
  unpacked, and 5,000 files and folders. A BuildDog before it installs only
  from a path on its own disk.

### Removed (Dog's merge switch)

- `DogSettings.mergePullRequests`. Dog has no switch for merging pull
  requests, so the launch settings no longer carry one. No version moved: a
  reader takes a missing member as its default. A BuildDog from now on drops the member from a patch that an
  older window sends and from settings stored by an older build. An older
  BuildDog keeps the value that it stored until it is updated.

### Added (a chat in a fresh container of its own)

- `STUDIO_CHAT_CONTAINERS_CAPABILITY` (`chat-containers`). A BuildDog that
  says it takes `container: { place }` on `conversation.create`
  (`StudioNewChatOptions.container`, `StudioContainerPlace`,
  `parseStudioContainerPlace`). Its desktop makes the container, clones the
  project and starts the chat there. `StudioCreatedConversation.container`
  names the container's machine and its server's environment id. A create
  with `container` and a worktree member is refused.

### Added (a chat's container being set up, step by step)

- `STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY` (`chat-container-setup`) and the
  push topic `conversation.containerSetup` (`{ commandId }`, held as
  `conversation:create`). While a create that asked for a container is being
  made, each push is every step taken so far, in words, the newest last
  (`StudioContainerSetup`). A client subscribes with the `commandId` that it
  then sends with the create, and hears only its own creates. Additive: a
  BuildDog before it does not list the capability, and a client shows only
  that the chat is starting.

### Added (a chat's own container, from a paired device)

- `STUDIO_CONTAINER_CHAT_LIST_CAPABILITY` (`container-chat-list`) and
  `containerChats.list` (`{}` → `{ chats }`, `conversation:read`): the chat
  containers that a desktop made, each with its server's environment id, the
  place that it runs on, whether it is stopped, its chat's workspace and
  conversations, and when they were read (`StudioContainerChat`,
  `containerChatsOf`).
- `STUDIO_DEVICE_TICKETS_CAPABILITY` (`device-tickets`) and
  `environment.deviceTicket` (`{ deviceId, name, scopes, owner?, environmentId }`
  → `{ token, path }`, the shell's alone): a ticket for a paired device that
  the desktop carries to the server in a chat container, on the window
  listener's `/device` path. The device gets there the grant that it holds on
  the desktop. Its scopes are held to `STUDIO_CARRIED_DEVICE_SCOPES`, which
  is every scope but `access:manage`. It is the owner's own there only with
  `owner: true`, which the desktop sends for a device that is the owner's own
  on the desktop; without it, the device is not an owner. An `owner` that is
  not `true` or `false` is refused `invalid_params`, and an `environmentId`
  that is not the server's own is refused `not_found`.
- The `relay:<pairing>.<environmentId>` route kind again, now for a chat
  container that a paired desktop made.

### Added (a usage report that does not wait, by agent, and where the cost went)

- `usage.report` takes `quick: true`: the answer comes at once from the last
  read of the logs and the price list at hand, a read starts behind it when
  one is due, and the report's `scanning` says that its figures may move.
  `wait: true` answers after the read and the price fetch that are running or
  due. A window asks with `quick`, then with `wait` when the answer said
  `scanning`. Without `quick` the first report of a run waits for a read, as
  it always did, so an older client is served as before; an older Studio
  ignores both and answers after its read, without `scanning`.
- `usage.report` takes `agents`, a list of agent ids to count alone. Each
  machine's part is of those agents too.
- `UsageReport.totals.costByKind` and `.costBySpeed`: the cost by the kind of
  token it was spent on, and by the speed it was spent at. Both are optional,
  and a client shows nothing for a Studio that sends neither.

### Added (what a usage row's price depends on)

- `usage.rows` takes `tiers: true` (`UsageWireArgs`), and a row then may end
  with two more members after `speed`: `cacheWrite1h`, the part of its cache
  writes that went to the one-hour cache, and `over`, the prompt size in
  thousands of tokens that its requests ran past. The first is priced above
  the five-minute cache, and a price list charges a whole request more past
  the second. A row that carries either says `''` for a standard speed. A
  reader that does not ask is sent rows as they were, since an older reader
  skips a row whose eleventh member is not a speed; a Studio that does not
  know `tiers` ignores it and answers rows without the two members, which are
  then priced as before. `USAGE_WIRE_VERSION` stays 1.

### Removed (artifacts)

- The capability `artifacts` (`STUDIO_ARTIFACTS_CAPABILITY`), the methods
  `artifacts.settings`, `artifacts.setUp` and `artifacts.answerSetupQuestion`,
  the stream `artifacts.setupQuestions`, and the types of `artifacts.ts` and
  `artifacts-types.ts`. Studio no longer publishes its agents' pages, so there
  is nothing to set up. A Studio from now on leaves the capability out of its
  welcome, answers the methods `unknown_method` and a subscription to the
  stream `unknown_topic`, and the connection carries on. The agents' tools
  `artifacts.setup`, `.publish`, `.update`, `.list`, `.get`, `.search` and
  `.delete` are gone from the gateway, which answers a call to one as it
  answers any tool it does not have. `artifacts` stays among
  `STUDIO_RESERVED_TOOLSET_NAMES`, so that no app's tool takes a name that an
  old chat or a saved approval holds.

### Added (the folders inside a folder, for New chat)

- Capability `new-chat-folder-browse` and the method `files.listFolders`
  (`file-system.ts`). It answers the folders inside a folder on the Studio's
  machine, in name order and without files: each folder's `name`, and
  `repository: true` when it holds a `.git`. `~` and `~/…` name the home
  folder, and `path` answers the folder as a full path, which is how a client
  learns where `~` is. A link to a folder is listed as a folder. An answer
  carries at most `STUDIO_MAX_LISTED_FOLDERS` folders and says `truncated`
  when the folder holds more. New chat lists them under its folder field as a
  path is typed for another machine.
- It is under `conversation:create` and its path is held as
  `conversation.create`'s `folder` is: an owner names any folder, and any
  other client only a folder that the Studio knows it may change, so a client
  lists only where it could start a chat. A folder that is not there, or
  cannot be read, is `not_found`.

### Removed (model providers from extensions)

- `ExtensionContributionsView.providers` and
  `ExtensionProviderContributionView`. An extension no longer adds a model
  provider, so there is nothing to list in an install review. No version
  moved: a window and its BuildDog are one build here, and a reader treats a
  missing list as empty.
- Nothing else changed. `StudioProviderType` still names `model-provider` and
  `StudioProviderAdapterKind` is as it was, so an older BuildDog's list still
  parses, and `providers.setSecret`, `.clearSecret` and
  `.secretStatus` stay for the agent CLIs' own keys. A BuildDog from now on
  lists no provider of that kind.

### Added (the surfaces that a chat's agent draws)

- Capability `agent-surfaces`, the push `agentSurfaces.surface` and the method
  `agentSurfaces.act` (`agent-surfaces.ts`). A chat's agent draws a surface in
  its chat with BuildDog's MCP tools, and the surface is a record of the chat
  on the Studio that the chat lives on. A client follows one with
  `agentSurfaces.surface`, naming the chat's key and the id that the agent
  gave the surface (`isStudioAgentSurfaceId`). Each push is an envelope or a
  sentence, as `surfaces.panel` pushes them, or
  `{ type: 'state', state, ... }`, which says whether the surface takes
  presses: `open` (with its `mode`, `show` or `ask`, and the newest press that
  was sent), `answered` with the choice, or `closed`. `agentSurfaces.act` sends
  one press up for the viewer id of the newest envelope that the client
  applied. Following one is under `conversation:read`, and a press is under
  `conversation:operate`, as a send in the chat is.

### Changed (a panel is a surface or a desktop-only frame)

- `ExtensionPanelContributionView`'s `ui` is `html` or `surface`: the
  components panel kind is gone. A panel with `ui: 'html'` is drawn in a frame
  in the desktop's own window only.
- `ExtensionContributions` no longer has `development`, which only a
  components panel read.

### Added (an extension's surface panels on every client)

- Capability `surface-panels`, the push `surfaces.panel` and the methods
  `surfaces.act` and `surfaces.reopen` (`surfaces.ts`), all under
  `extensions:read`. A client follows one panel of one extension with
  `surfaces.panel`, naming the extension, the panel, the workspace whose pane
  draws it (or null) and the panel's `args`. Each push is either one envelope
  for a viewer id that the Studio made, `{ type: 'down', viewer, down }`, or
  one sentence that says why the panel cannot be drawn now,
  `{ type: 'unavailable', message }`. A new viewer id starts with the
  surface's snapshot, and a viewer id is never used twice. `surfaces.act`
  sends one action up for the viewer id of the newest envelope that the
  client applied, and an action for a viewer that has ended is dropped
  without an answer. `surfaces.reopen` hands the panel's view new `args`.
  What an action may do is the panel's to decide, by the invoker that the
  Studio builds from the connection's own grant for each action.
- `STUDIO_SURFACE_LIMITS`: an envelope down is at most 1 MiB of JSON, an
  action up at most 64 KiB, `args` at most 8 KiB and 32 levels deep, a
  connection follows at most 32 panels, a panel has at most 64 viewers, and
  a viewer that falls 32 envelopes or 2 MiB behind starts again from a fresh
  snapshot. `parseStudioSurfaceUp` and `parseStudioSurfaceDown` read the two
  envelopes.

### Added (the code a failed update exited with)

- `CliInstallResult.exitCode`: the code that an update's command exited with,
  when it ran and exited with a code other than 0. A client tells that case
  from the others by this field, not by the words of `error`. An older Studio
  leaves it out.

### Added (the owner's own device)

- Tailnet scope `machine:operate`, the seventh in `TAILNET_SCOPES`. A device
  that holds it is the owner's own: its Studio grant is an owner's with every
  scope but `access:manage`, and it is shown Studio's own view, unredacted.
  The standard pairing carries it and the read-only one does not; no default
  grants it. A device with a shell is trusted as the owner, and the pairing
  controls are simply not offered to it. An older Studio drops the name and
  serves the device on its other scopes.

### Added (who may let others in)

- Scope and permission `access:manage`, which `tailnet.*`, `mesh.*`,
  `webDevices.*`, `mcpHttp.*`, `localApps.*` and `gateway.status`, with their
  streams, now need in place of `settings:write`. They stay owner-only, and the
  ones marked `window` stay with the desktop's own windows. A grant can now be
  an owner's and still not manage access: an owner's paired device is such a
  grant.

### Changed (what a browser is offered)

- A browser's welcome offers `terminals` and `session-terminal-handoff`
  whenever its Studio serves them, and an owner's browser tab is answered the
  `terminal.*` methods and streams and `session.terminalHandoff` as the
  desktop's own window is. What a client may do is decided by its grant, never
  by what kind of client it is. A Studio that has no Resume in terminal of its
  own does not offer `session-terminal-handoff` to any client.
- `webFolders.browse` answers an owner's browser that paired over the
  tailnet as it answers one on the Studio's loopback. Previews stay with a
  browser on that loopback, where they open.
- `projectlessChats.root` and `.createFolder` answer every client that holds
  an owner's grant as they answer the desktop's window.
- An owner's grant names any folder, however its connection reached the
  Studio. A browser that paired over the tailnet and connects with a ticket is
  no longer held to the folders the Studio knows. A client that is not an
  owner still is.

### Changed (discovery)

- `parseStudioServerDiscovery` accepts the product `builddog` as well as
  `sprintengine-studio`, and keeps the one that it read
  (`STUDIO_SERVER_PRODUCTS`). `studioServerDiscovery` still writes
  `sprintengine-studio`, because a client older than this accepts only that
  value.

### Changed (the package's name)

- The package is published as `@builddog/studio-protocol`. Before BuildDog it was
  named `@sprintengine/studio-protocol`, a name it was never published under, so
  nothing outside this repository depended on it. Change the dependency in
  `package.json` and every import; nothing else changes. The other BuildDog
  packages that it depends on are named under `@builddog` too.

### Removed (the area skills)

- `areaSkills.get`, `areaSkills.setEnabled`, `areaSkills.dismiss` and the
  push `areaSkills.changed`, with `StudioAreaSkillId`, `StudioAreaSkillChoices`
  and `STUDIO_AGENT_SETUP_TOPICS`, which held only that push. BuildDog no
  longer ships the area skills they switched. The `agent-setup` capability
  stays for the methods that remain. A Studio answers the methods
  `unknown_method` and the push's subscription `unknown_topic`; an older
  client that asks loses only its list of switches.
- `environment.pluginCopy`'s `enabledSkills` is optional and read no
  further: the copy carries no skills. A desktop still sends an empty list,
  which an older distribution's BuildDog requires.

### Added (open a paired machine's local server from here)

- Capability `local-server-share` and the method `localServers.share`
  (`conversation:operate`), which publishes a server that one of the
  BuildDog's chats linked, and that listens on that machine's loopback only,
  on the tailnet through Tailscale Serve, and answers its https link and the
  loopback port it publishes (`localPort`). A port already shared is answered
  with its link and not shared again. It takes no command id, because a retry
  changes nothing more. It names
  the server by its chat and id, never by a port, and it is the one
  `localServers.*` method that a paired device reaches. `tailnet.share` is
  unchanged and stays with BuildDog's own desktop windows. A BuildDog from
  before it does not list the capability, and a client says that the server
  opens only on that machine.

### Added (agent instructions sync)

- Capability `agent-sync` and the `agentSync.*` methods: `agentSync.versions`
  and `agentSync.read` (`workspaces:read`), by which a paired machine reads
  the versions and the text of each agent runtime's global instructions file,
  and the owner's `agentSync.state`, `agentSync.setSettings`,
  `agentSync.compare` and `agentSync.apply`, with the push
  `agentSync.changed`. A version has an id of its own beside the file's
  SHA-256, with a bounded lineage of the versions before it, so a machine can
  tell an update from a conflict, and a file that goes back to an earlier
  text is still an update. Items are
  named `<kind>:<name>`, so later kinds fit the same methods. A BuildDog from
  before it does not list the capability and is not asked.

### Added (a skill wears its plugin's logo)

- `WorkspaceSkill.pluginArtwork`, as `SkillPluginArtwork`: the glyph or
  https picture of the plugin an installed skill came from, found on the
  Studio's machine in the scans of its skill sources. `conversation.listCommands`
  and the `conversation.commands` push carry the same artwork on each skill
  command. A Studio from before it sends neither, and a client draws the
  glyph the skill's name picks, so no capability is needed.

### Retired (the Design count's arrival dates)

- `designSystem.arrivals` answers `{ bundles: [] }` and reads nothing. Only
  the Extensions drawer's Design count asked for it, and the drawer is gone.
  The method and its types stay so that an older client still gets an answer.

### Added (a chat's own folder for what it can use)

- `workspaces.extensions` takes an optional `agentId`. With it, the Studio
  reads the skills and MCP servers where that chat runs: its worktree when it
  runs in one apart from the workspace's folder, else that folder. A Studio from before it
  drops the id and answers for the folder, so no capability is needed.

### Added (an MCP server's tools)

- `AgentMcpServer.tools`, as `AgentMcpTool[]` (a name, a description cut to
  one line, and `readOnly` or `destructive` where the server says so): the
  tools a connected server brought, as the chat's CLI last listed them. It is
  absent where the CLI lists none, which a reader tells apart from an empty
  list. `AgentMcpServer.plugin` names the plugin that brought the server,
  where the CLI says. Both reach `agentCapabilities.resolve` and
  `workspaces.extensions`.

### Added (what a project's New chat remembers)

- `STUDIO_NEW_CHAT_MEMORY_CAPABILITY` (`new-chat-memory`) and
  `newChatMemory.get` and `newChatMemory.set`: where the New chat of the
  project a folder belongs to last left its Worktree switch, on the Studio's
  machine. `NewChatMemory`.
- `AgentLaunchSettings.projectNewChatWorktree` and its patch: that position
  per project root, true or false, with `null` in a patch removing it.

### Added (a project's knowledge base)

- `STUDIO_KNOWLEDGE_BASE_CAPABILITY` (`knowledge-base`) and
  `knowledgeBase.get`, `knowledgeBase.set` and `knowledgeBase.repositories`:
  a project's knowledge base on the Studio's machine, with what it may be set
  to. `KnowledgeBaseSetting`, `KnowledgeBaseChoice`, `KnowledgeBaseView`,
  `KnowledgeBaseChoices`, `KnowledgeBaseRepository` and
  `parseGitHubRepository`.
- `AgentLaunchSettings.projectKnowledgeRoots` and its patch take a
  `ProjectKnowledgeValue`: a `KnowledgeBaseSetting`, or a string, the folder
  relative to the project as before.

### Added (a call held to its caller's limit)

- `STUDIO_CALLER_LIMIT_CAPABILITY` (`caller-limit`) and `StudioCallerLimit`:
  every command method and `conversation.create` take an optional `limit`, a
  permission preset beside `key` and `commandId` (never a member of the
  command). The Studio holds the call to the tighter of its connection's
  ceiling and the limit, and judges whether the chat runs looser as the
  command runs, so a preset raised after the client looked is refused
  (`ceiling_exceeded`). `StudioParsedCommand` carries the limit read. The
  client runtime refuses a call with a limit to a Studio that does not say
  `caller-limit` (`ceiling_exceeded`) and sends nothing: an older Studio
  would ignore it.

### Added

- `files.readImage` takes an optional `purpose: "attach"`, for a picture read
  to be attached to a message. It is held to a larger ceiling than a preview,
  because the client shrinks the picture before it is sent, and one over that
  ceiling is refused `too_large` in words that say how large it is. A Studio
  that predates it ignores it and reads under the preview's ceiling, as before.
- `providers.models` takes an optional `cwd`, the folder a chat runs in, and
  `probe`. A provider whose agent names its own models (an ACP agent)
  answers with the list the agent reported for that folder; with `probe` it
  asks the agent when it has not said, on a bare session of its own that
  starts no chat. A Studio that predates them answers as before.

### Removed (no hand-over)

- `environment.adopt` and its capability `environment-adopt`, with
  `STUDIO_ADOPTED_RECORD_KINDS`, `StudioAdoptedRecord`, `StudioAdoptedFile`,
  `StudioAdoptResult`, `MAX_ADOPTED_RECORDS`, `MAX_ADOPTED_FILES` and
  `MAX_ADOPTED_PART_BYTES`. No desktop hands its records over any more. A
  Studio leaves the capability out of its welcome and answers the method
  `unknown_method`; an older desktop that calls it keeps its records.
- `workspaceSync.snapshot`'s state no longer carries `convertedChats`, where
  each record format 10 let go of had gone: a folder from before format 11 is
  set aside, so no such record is left. An older window reads it as absent.
- `workspaceRegistry.needsHydration` and `workspaceRegistry.hydrate`: a
  window no longer offers the registry an older build kept in its own
  storage, so an empty registry stays empty. An older window that asks is
  answered `unknown_method` and offers nothing.
- `launchSettings.migrate`: a window no longer offers the launch settings
  its own storage kept from before the Studio held them, which could seed a
  fresh data folder with an older one's settings and MCP servers' keys. An
  older window that offers is answered `unknown_method` and shows the
  Studio's settings.
- `schedules.list` and `schedules.changed` no longer carry `held`: a desktop
  no longer hands its records to a machine, so nothing waits on a hand-over
  to read. An older client reads the field as absent.

### Changed (no chat record names another machine)

- `settledChats.planDelete`'s plans no longer carry `remoteMachine`: since
  data format 10 no record here stands for another machine's chat, so every
  plan is this machine's own chat. An older client reads the field as absent.
- A workspace record no longer carries `environment` or `remoteOrigin`. A
  record kept from before format 10 may still hold them in its stored body;
  every reader ignores them.
- A `workspace.created` an older window queued whose record names the SSH
  machine or WSL distribution its chat was a copy of (`environment`) is
  accepted without that field, as this computer's chat.

### Changed (a window holds chats by view; `workspace-sync` is now `workspace-sync-views`)

- The owner's workspace registry keeps how a window arranges each chat as a
  view at the chat's address (`<environmentId>:<chatId>`, or a waiting key
  for a machine whose id is not known yet). `workspaceSync.snapshot`'s state
  carries `chatViews` and `activeChat`; a window lists `chats` and its
  `activeChat`, where it listed `workspaceIds` and `activeWorkspaceId`.
  Records no longer carry `layoutModel`, `paneState`, `moduleState` or the
  window-only panel states. `workspace_window.set_active` and
  `workspace.move_to_window` name a `chat`, `workspace.update_layout` names a
  `chat`, and `workspace_window.closed` carries `movedChats`. A
  `workspace.created` command may still carry an arrangement (a create queued
  before this change): its event carries the record without it and the
  chat's `view`, or null for a copy no window asked for. New: `chat_view.place
{route, environmentId}` gives every view waiting on that route its address,
  and `chat_view.forget {route}` takes a forgotten machine's views out.
  `chat_view.open {chat, windowId, activate}` opens a chat in a window by its
  address (`chat` names `chatId`, `route` and `environmentId`, null while it
  waits): the registry makes its view, with an empty layout, when there is
  none, and its `chat_view.opened` event carries that `view`. It is refused
  for this Studio's own chat when its record is gone (`no_chat_record`;
  another machine's chat opens at its address with no record here) and for a
  window the registry does not know (`unknown_window`) unless `newWindow` says
  the open makes it. `chat_view.close {chat}` takes a view out of its window
  and the registry (`chat_view.closed`). A `workspace.created` whose record
  names another machine's chat (`remoteOrigin`) is refused
  (`remote_origin_retired`). `set_active`, `move_to_window`, `update_layout`
  and `close` reach a view the registry has re-keyed (a placed or merged waiting
  key, or a guessed address still waiting) only when exactly one such view is
  held by the command's window, else are refused (`unknown_chat_view`,
  `ambiguous_chat_view`); their events carry the registry's key.
  `chat_view.open` may carry `revealAgent {agentId, name}`, repeated on
  `chat_view.opened` for the window the chat opens in. `chat_view.placed` carries `becomes` (each changed key's address,
  and whether its view is the one kept) and the kept `views`. A
  `workspace.removed` event carries `droppedChats`, the views that went with
  the record.
- Not additive, so the capability is renamed: a BuildDog advertises
  `workspace-sync-views` and no longer `workspace-sync`. A desktop does not
  follow the registry of a BuildDog on the other side of the change (an SSH
  machine's server a desktop started is updated to the desktop's version
  before it is followed, as before); nothing else it serves is refused, and
  `STUDIO_PROTOCOL_VERSION` stays 1.

### Changed (where a client that is not an owner starts or writes, and where a schedule runs)

- A connection held to the folders Studio knows reads in Studio's own stores
  of sent pictures and plans, but starts nothing and writes nothing there:
  `conversation.create`'s `folder`, a `/` list asked of a folder's CLI
  (`conversation.commands`, `conversation.listCommands` with `refresh`), a
  side question, a schedule's run, `mcp.sync`, `agentConfig.adopt`, the
  backlog's writes, a workspace made by `workspaceSync.dispatch`, and where
  a skill, plugin or design system is written each name only a chat's folder
  or its project, and are refused as before for any other.
- `schedules.create` and `.update` by a workspace in a worktree run in the
  project it files under even where the workspace recorded none (a chat
  started in a pool slot by its folder): the project the worktree's
  container names, as the machine's own sidebar files it.

### Added (a removed machine names the Studios it took)

- `chat_view.forget` and its `chat_view.forgotten` event take
  `environmentIds` and `removalId`, set by the desktop alone (a window's
  forget takes views only; ids it sends are dropped). When a machine's route
  is removed, whoever asked for it, the desktop decides against every route
  it knows which Studios' last route that was, and names exactly those;
  every window lets go of what it keeps of their chats (drafts, pending
  sends, views' memory, last-known lists, snapshots), stamped with the
  event's `createdAt`. Such a forget is always an event, with no view of the
  route too. An id that is not an environment id is dropped, not the forget.
- `workspaceSync.snapshot`'s state carries `removedEnvironments`
  (`{ environmentId, removedAt }[]`), each removal kept for 30 days, so a
  window that was not open to hear one lets go of that Studio's chats as it
  starts or reconnects; a window applies each removal once. A removal
  delivered twice (`removalId`) is recorded once.
- An older window reads the new fields as absent and names the Studios by
  its own views and list, as before.

### Added (a new chat's mode)

- `conversation.create` takes `mode`: `plan` or `ask` (`default` is read as
  none), the mode every turn of the new chat runs in, its first included,
  held on the chat as a create on that machine's own window holds it. A
  chat whose agent cannot run it is refused `unsupported_mode`, a new error
  code, and never started. A Studio that takes it says `new-chat-mode`; the
  client runtime refuses a create with a mode to one that does not
  (`unsupported_mode`), since it would drop the member and start the chat
  writable.

### Added (New chat in a folder)

- `conversation.create` takes `folder` in place of `workspaceId`: a new chat in
  a folder on that machine that no workspace there names yet (New chat's
  browsed or typed folder on another machine). It takes `worktree` and
  `worktreeName` without `newChat`, never `inWorktree`; a folder that is not
  a whole path (`/…`, `C:\…`, `\\…`) is refused `invalid_params` and one that
  is is taken as one path (`a//b/./c/..` is `a/b`); a folder that is not
  there is refused `folder_missing`, and a connection held to the folders
  Studio knows is refused `not_found` for any but one it may change: a
  chat's folder or the project it files under, so a project open there only
  through worktree chats takes a new chat in its own folder, and never
  Studio's own stores of sent pictures and plans, which such a connection
  only reads. A Studio that takes it says `new-chat-folder`.

### Added (a web tab's own asks, and two terminal methods)

- Capability `web-tab`, offered by a Studio that runs the web listener:
  `webFolders.browse` (the folder browser that stands in for the native
  folder picker), `webPreviews.list`, `.open` (under `commandId`, naming the
  loopback `host` the tab was opened on) and `.close`, and the
  `webPreviews.changed` stream (this browser's open previews, whole, at
  subscribing and on every change). Each is an owner's, a web tab included,
  and a browser paired over the tailnet is shown no folder and no port. They
  replace the web tab's tunnelled `web:browse-folders` and `web:previews:*`
  channels; `/ws/ipc` is gone.
- `terminal.peek` (a session's peek card: a terminal agent's captured
  prompts, or a chat's first message and newest turn) and
  `terminal.refreshPullRequests` (a hover on a terminal agent's line), both
  an owner's, with the terminals' reason. They replace the window's
  `conversation-peek:read` and `pullRequest:refreshForSession` IPC.

### Removed

- The permission `preview:operate`: no method needs it (the previews are
  owner-only methods of `web-tab`).

### Added (components panels)

- An extension's contributions entry carries `development: true` when it is
  loaded from a development folder, so a window hands a components panel's
  keyed memory atoms to the run each save starts, and keeps the last tree on
  screen when a save fails to load.
- An extension's panel contribution carries `ui` (`html` or `components`).
  A components panel's frame runs hidden: its runtime speaks `ui.*` events
  over the frame's own envelope, and its host calls add `atoms.read`,
  `atoms.write`, `assets.image` (one of the extension's own image files),
  `secrets.has`, `secrets.set`, `secrets.delete` and `shell.openExternal`
  (carried out by the window, after a press on one of Studio's own controls
  that stood still, and admitted again just before it opens) to
  `extension.call`'s methods. Its timers ride the envelope too (`timer`,
  answered with `wake`, or dropped with `clear` when the frame clears one
  first): the frame is not drawn.
- `events.subscribe` takes `settings.changed`: the extension's own Settings
  values changed (`settings:own`, and whoever opened the surface must be able
  to read them). The window delivers it, from its Studio's settings stream.
- A components panel's `atoms.write` rides a lane of its own in the window
  (640 KiB a write, 60 writes every 10 seconds), apart from its renders and
  its other calls; the runtime splits a large change to fit, and holds one
  value to 512 KiB. A lane refusal for too many writes answers the frame
  with `retryAfterMs` beside `code` and `retryable`, and the runtime sends
  the write again after it. As its document unloads, the runtime sends what
  changed before the bootstrap's `leaving`, and a window that closed the
  panel still passes on those last writes (and `ui.retain`) for a moment,
  until `leaving`.

### Added (installing from outside the window)

- `ThirdPartyModuleView.reviewAsked`: an extension installed from outside the
  window (`sprintengine-extension install`, an agent's `extension.install`
  tool) waits for the person's approval, and the person's own window asks
  them at once.

### Added (a command that takes over a Studio action)

- An extension's command view carries `replaces`: the Studio action a worker
  command runs in place of, from its shortcut, the palette or a menu.
- An extension's contributions entry carries `installedAt`, so a window can
  tell which of two extensions replacing the same action came first.
- `ExtensionCommandContext.where` may be `replaces`, with `replaces` naming
  the action, when a command runs in place of Studio's own.
- **`extension.commandRuns`** (push, `extensions:read`): one of Studio's
  actions an extension's worker asked to run (`studio.runCommand`) for a call
  this connection made, `{ moduleId, action, call? }`. The window runs the
  built-in action, never a replacement of it. Only the connection whose call
  set the worker off hears it. A replacing call's params may carry
  `replacementCall`, a token of the window's: Studio takes it off before the
  extension sees the context, and `call` names it back on each run that call
  asks for, so the window runs the action once per call however calls
  overlap.

### Added (the extension catalogue)

- **`extension.catalogues`** `{ refresh? }`: the official, community and
  added catalogues as `StudioCatalogueView`s, each from its last copy, with
  why it could not be read now. One that has never been read says so in
  `error` and carries `unread: true`, so that a client can tell it from a
  failure without reading the words.
- **`extension.catalogueEntry`** `{ catalogue, id }`: one extension's page
  (`StudioCatalogueEntryView`). **`extension.catalogueImage`** `{ catalogue,
path, sha256 }`: one listing image's bytes, held to its digest.
- **`extension.catalogueAdd`** / **`extension.catalogueRemove`** `{ url,
commandId }` (an owner's): a catalogue by its git URL, or `community` for
  the community catalogue.
- **`extension.installFrom`** `{ from, commandId }` (an owner's): from a
  catalogue entry (`{ catalogue, id, version, commit, contentHash, source,
ownerId }`, the whole release the person was shown, refused when the
  catalogue lists anything else now) or a git URL (`{ git, ref?, path? }`); answers as
  `extension.install`, with `leftOut` for a Claude Code plugin, and a refusal
  names a plugin marketplace's `folders`.
- **`extension.update`** `{ moduleId, version?, commandId }` (an owner's): the
  newer release the catalogue an extension came from lists; `version` is the
  one the person was shown, refused when the catalogue lists another now.
- `ThirdPartyModuleView.origin`, `.killed` and `.update`; launch status `killed`.

### Added (development folders and the extension dev loop)

- **`extension.devFolders`** (an owner's): the development folders
  registered on the Studio, in the order they load (after every installed
  extension), each as a `StudioExtensionDevFolder`: its real `path`, the
  extension in it (`moduleId`, `name`, `approval`), `overrides` when it
  stands in for an installed extension with its key, `waiting` while that
  waits for the person's approval (the installed one runs until then), or
  the `error` that says why it holds none.
- **`extension.devLoad`** `{ path, commandId }` (an owner's): registers a
  folder on the Studio's machine as a development folder, loaded from where
  it is under `local.<id>` and read again on every save; registering one
  already registered reads it again. Answers `moduleId`, `path`, `added` and
  its `approval`, or `invalid_argument`, `extension_invalid` (with
  `issues`) or `unavailable`. It runs once the person approves it with
  `extension.approve`; every folder asks once. A folder waiting to replace an
  installed extension is approved under that key with its own fingerprint,
  which tells the two apart.
- **`extension.devUnload`** `{ path, commandId }` (an owner's): takes one
  out, with its approval; answers its `path` and `moduleId`, or `not_found`
  (with the folders `loaded`) or `unavailable`.
- `ThirdPartyModuleView.development` (`{ folder, overrides, waiting? }`)
  marks an extension loaded from a development folder; `folder` is its path
  for a connection that may name any path, its name otherwise. `extension.installed`
  lists a folder `waiting` to replace an installed extension beside it, under
  the same id.
- `ExtensionContributions.revision`: the content identity of an extension's
  files as served now. It moves with every save of a development folder and
  every update, and `extension.changed` follows, so a client draws the
  extension's open surfaces again.
- `extension.call` carries a frame's new `log.write` `{ level?, message }`:
  a line in the extension's log, at most 20 every 10 seconds per extension.
- All behind the existing `extension-host` capability: a window and its
  Studio are one build.

### Changed (skills, MCP servers and model providers from extensions)

- `ExtensionContributionsView` carries `skills`, `mcpServers` and
  `providers` (`ExtensionSkillContributionView`,
  `ExtensionMcpServerContributionView`, `ExtensionProviderContributionView`),
  so a client's install review lists each skill and server, a local server's
  command line and environment, and the origin a provider's key is sent to.
- `ThirdPartyModuleView.ignoredSkillKeys` names, by skill id, the
  frontmatter keys of a skill's SKILL.md that agents are not handed (anything
  but `name` and `description`), so the install review can list them as
  ignored.
- A provider's `source` (`StudioProviderListEntry`, and `PluginSource`) is
  `bundled` or `extension`; `user` is gone with the provider folder. An
  extension's provider's id is `<publisher>.<id>/<provider id>`, and
  `providers.setSecret`, `.clearSecret` and `.secretStatus` take it as it is.

### Removed (plugin bundles, inline MCP entries and the GitHub bundle install)

- **`marketplace.resolveGithub` and `marketplace.installGithub`**, with their
  shapes (`GithubExtensionOrigin`, `GithubExtensionPreview`,
  `GithubExtensionResolveResult`, `GithubExtensionInstallInput`, …) and the
  `github` arm of `MarketplaceInstallSource`, which is gone with it. Installing
  an extension from a GitHub repository returns later, with the catalogue.
- **The plugin bundle and the inline MCP entry**: a registry row no longer
  carries `mcp`, `MarketplaceProvidesKind` and `MarketplaceComponentKind` no
  longer name `mcp`, `MarketplacePluginVerifyResult` no longer carries
  `mcpServers` (`MarketplaceMcpServerDisclosure` is gone),
  `MarketplaceTrustPin` no longer carries `commitSha`, and an installed
  component no longer carries `serverIds` or `servers`. The install envelope
  and the install and uninstall results no longer carry `mcpSettings`, nor
  the envelope `mcpClients`. The marketplace installs Claude Code plugins'
  skills and lists the agent CLIs the app ships; skills, MCP servers and
  model providers now arrive as contributions in an extension's
  extension.json (`contributes.skills`, `.mcpServers`, `.providers`).

### Added (Studio's events for extension surfaces)

- **`extension.studioEvents`** (push, scope `extensions:read`, capability
  `extension-frames`), params `{ moduleId, event }`: one of Studio's events
  (`workspace.created`, `workspace.removed`, `workspace.changed`,
  `agent.status.changed`) for one extension's surfaces, as
  `StudioExtensionStudioEvent` (`{ event, payload }`). The Studio admits it as
  that extension, by its approval, and as the connection, by its grant, when it
  is followed, at every event and again as each is written; a refusal is
  `subFailed` with `not_permitted` or `approval_required`. Following
  `workspace.changed` sends each workspace as it is first, then each change.

### Added (agent hooks)

- `AgentLaunchRecord` carries `startedBy` (`AgentLaunchStarter`): who asked
  for the launch, kept on the agent's record so its extensions' hooks run as
  them.
- `ExtensionContributionsView` carries `hooks`: each point an extension's
  worker hooks (`agent.tool.before`, `editor.save.before`, …) and its
  `onError`, so a client's approval names them.
- **`files.writeText`** takes `save` for a save the person made in an
  editor (`{ workspaceId?, languageId? }`: the workspace it was opened in and
  its language), which runs the Studio's `editor.save.before` hooks before it
  writes, and answers `text` when a hook changed what was written. A hook's
  refusal is `refused_by_extension`, whose message names the extension and
  its reason. There is no capability for it: a client and its Studio are one
  build.

### Added (custom editors)

- New capability **`extension-editors`**, offered with `extension-host`: a
  client opens a file in an extension's custom editor only where its Studio
  offers it, and in its text editor elsewhere. **`extension.frame`** takes
  `point: 'customEditors'`.
- A frame's **`files.read`** (through `extension.call`) takes
  `encoding: 'base64'` and answers the file's `sha256`; **`files.write`** takes
  `encoding` and `expectedSha256`, and answers `conflict` when the file's
  bytes changed since. A client's custom editor reads and saves its file this
  way, as the extension and as that connection.
- `ExtensionContributionsView` carries `customEditors`.

### Added (content extensions)

- **`extension.content`** `{ moduleId, kind: 'syntax', id }` (`extensions:read`,
  under `extension-host`) answers one piece of what an extension adds as
  data the Studio read and checked: a syntax's TextMate grammar (only the keys
  a TextMate engine reads) and its language configuration. Refused
  `extension_unavailable` when the extension is not installed, switched off,
  may not run, or its file fails the checks.
- **`extension.settings`** `{ moduleId }` answers the values of the settings
  an extension declares, each the stored value while it fits the declaration,
  else its default; **`extension.setSetting`**
  `{ moduleId, key, value | null, commandId }` sets one, held to what
  extension.json declares of it. Both need **`settings:write`**, as Studio's
  own settings do: values may hold a server address or a token. The
  **`extension.settingsChanged`** topic (`extensions:read`) says whose values
  changed, from any writer, with no values.
- `ExtensionContributionsView` carries `syntaxes`, `keybindings`,
  `statusBarItems` and `settings`.

### Changed (extension surfaces run in frames)

- New capability **`extension-frames`**: a client draws an extension's panels,
  doors and settings sections only where its Studio offers it.
  **`extension.frame`** `{ moduleId, point, id, theme? }` answers the document
  one surface is drawn from (`{ hash, html }`: Studio's bootstrap, the theme's
  tokens and the extension's verified entry), and keeps it for the web
  listener's `/ext-frame/<hash>`. **`extension.call`**
  `{ moduleId, method, params?, commandId }` carries one host call a frame
  made, held to the extension's approval and to the connection's own grant,
  and answers `{ ok: true, result }` or `{ ok: false, code, message }`.
- **`extension.rendererEntries`** is **`extension.contributions`**: what the
  approved extensions add to a client (`ExtensionContributionsResult`, no
  code, no asset origin).
- Removed with nothing in their place: `extension.setAppState` (an
  extension's Settings values are kept by its Studio, written from its
  frame), `extensionBacklog.*` and `extensionUsage.query` (a frame's
  `backlog.*` and `usage.query` go through `extension.call`). The answer
  shapes they used stay (`StudioModuleBacklogAnswer`, `StudioModuleUsageAnswer`, …).

### Changed (approvals replace trust for extensions)

- **`extension.setTrust`** is gone. **`extension.approve`**
  `{ moduleId, fingerprint, commandId }` (an owner's, under
  `extension-host`) approves an installed extension as the person was shown
  it, and is refused when it changed since.
- **`extension.install`** answers `approval` (`StudioExtensionApproval`:
  `not-needed`, `unavailable`, `pending` with the `fingerprint` to approve and,
  for an update, its `growth`, or `approved`) instead of `trust`.
- **`ThirdPartyModuleView`** (`extension.installed`) carries `approval`,
  `signature` (`verified`, `signed`, `unsigned`, `invalid`) and `signer`
  instead of `trust`, `fingerprint` and `trustedVia`. Launch statuses are
  `runs_worker`, `runs_without_worker`, `awaiting_approval`,
  `blocked_invalid` and `launch_error`; the resolver's `untrusted` is
  `unapproved`.
- The module services' refusal code `permission_missing` is
  `not_permitted` or `approval_required`. `extensionBacklog.*` and
  `extensionUsage.query` are held to the connection's own grant as well as
  the extension's approval.

### Removed (the knowledge graph)

- **`memory.index`, `memory.readPreview` and `memoryActivity.*`** (with the
  `memoryActivity.events`, `.statusChanged` and `.synapsesChanged` streams)
  leave `agent-setup`, with their shapes (`MemoryGraph*`,
  `MemoryPreviewResult`, `MemoryActivity*`): the knowledge graph they drew and
  the hook that recorded which notes agents read are gone from Studio.
- **`memory.resolveRoot` is `knowledge.resolveRoot`**, its result
  `KnowledgeRootStatus` (`MemoryRootStatus` before; the missing folder's status
  is `missing-knowledge-root`) and its params `KnowledgeRootParams`. It is what
  stays: where a project's knowledge folder is, the folder a launch names to
  its agent.
- **`TerminalSpawnMetadata.memoryRootPath` and `.memoryRelativeRoot`**
  (`terminal.open`) are `knowledgeRootPath` and `knowledgeRelativeRoot`.
- Not additive, and not behind a capability: no client outside this
  repository called them.

### Added (files a chat's agent showed, saved from the chat)

- **`file-views`** (`STUDIO_FILE_VIEWS_CAPABILITY`, `file-views.ts`):
  `fileViews.read` (`conversation:read`) and `fileViews.write`
  (`conversation:operate`, a mutation under its `commandId`). Each names the
  chat by its key and a file by the absolute path the chat's agent showed it
  by (Studio's `file.view` tool); any other path is `not_found`. A read
  answers the text with its SHA-256, size and mtime; a write is conditional on
  that hash (`ifMatch`) and answers the hash now, or `{ ok: false, code:
'conflict', currentHash }` for a file changed on disk since, which it leaves
  alone. Files up to `STUDIO_FILE_VIEW_MAX_BYTES` (2 MB). A Studio that does
  not list the capability serves neither, and a client says to update it.
- `file` joins `STUDIO_RESERVED_TOOLSET_NAMES`: the family of Studio's own
  `file.view`, which no app's toolset may take.

### Changed (a CLI's models come only from the CLI)

- **`PluginRegistryListEntry.modelSelection`** (`cliPlugins.list`) is a
  `PluginModelSelection`, `{ allowCustomId }`. It no longer carries `options`,
  the model list a CLI's manifest declared: the manifests name no models. A
  picker's rows are what the CLI reported (`cliModels.*`) and the ids added in
  Settings, merged as before.

### Changed (a version refusal says which side is behind)

- **`bye unsupported_protocol_version`** names Studio's own window
  (`protocolVersion`, `minProtocolVersion`, optional), so a client judges which
  side to update from the numbers rather than the words. Its words are now the
  client's (`studioIncompatibility`: "Update this app" or "Update the
  Studio"); they were Studio's own ("Update this end"), which a client read as
  itself. `parseStudioServerFrame` keeps the two, both or neither.
- `studioIncompatibility`'s `server.version` is optional: without it (a bye,
  before the client has authenticated) the words name the protocol numbers
  alone.

### Added (where a mutation's receipts are kept, and which run of the server answered)

- **`welcome.bootId`** (and `server.info`'s): this run of the server, minted
  each time it starts. Optional: a server before it sends none, which a client
  reads as a boot it cannot recognise.
- **`receipts: 'durable'`** on a method's spec, allowed only on a mutation by
  its type: its receipts outlive the server. Marked on `conversation.create`,
  `conversation.send`, `.interrupt`, `.resolveApproval`, `.answerQuestion`,
  `.resolvePlan`, `.setPermissionPreset`, `.setModel`, `.scheduleSend`, and
  `session.send`, `.interrupt`, `.respond`, `.setPermission`, `.setModel`,
  `.stop`. `studioResendableAfterRestart(method)` reads it.

### Added (the machines a desktop's computer offers)

- **`hosts.list` and the `hosts.changed` stream** (`hosts.ts`, capability
  `execution-hosts`): this computer and, on Windows, its WSL distributions,
  with how each one's Studio server stands, for New chat's machine list and
  Settings ▸ Machines. An owner's; no device reaches either. The shapes
  (`ExecutionHostSummary`, `WslServerSummary`, `HostsListResult`) move into
  the package. They replace the window's private `hosts:list`, `hosts:home`
  and `hosts:changed` channels; a distribution's home is asked of its own
  Studio (`files.defaultWorkspaceParent`).

### Added (who reaches a Studio over the tailnet, and the machines it drives)

- **`tailnet.status`, `.liveState`, `.setEnabled`, `.setHttps`,
  `.offerPairing`, `.cancelPairing`, `.approvePairRequest`,
  `.denyPairRequest`, `.revokeDevice`, `.updateDeviceScopes`,
  `.forgetMachine`, `.resetMcpRegistrations`, `.peers`, `.shares`, `.share`,
  `.unshare`, `mesh.connections`, `.liveState`, `.pair`, `.requestPairing`,
  `.cancelPairing`, `.forget`, and the `tailnet.changed` and `mesh.changed`
  streams** (`tailnet.ts`, capability `tailnet`). Each is an owner's; the
  mutations carry a `commandId`. What lets someone in or answers a code is
  `window`. The shapes move into the package (`tailnet-types.ts`), with a new
  `current` event kind on each stream for the state as it stands on
  subscribing.

### Removed (permissions no method needs)

- **`access:read` and `access:write`** leave `STUDIO_PERMISSIONS`: who may
  reach a Studio (`gateway.*`, `mcpHttp.*`, `localApps.*`, `webDevices.*`) is
  an owner's by method, and the tunnel rows that named them are gone. A
  permission is never sent on the wire, so no peer reads the change.

### Changed (what starts a schedule is held to what the asker may reach)

- **`schedules.resume`, `.runNow` and `.resumeAll` start no schedule in a
  folder the asking connection may not name** (a paired device: one Studio
  does not know), refused `invalid_params` in words. **`schedules.resumeAll`
  is held to the grant's ceiling** as `schedules.resume` is: it is refused, and
  every schedule stays paused, when one it would start again runs on a preset
  above it. A schedule paused on its own does not hold it back.

### Added (the desktop's own windows' workspace registry)

- **`workspaceSync.snapshot`, `.eventsAfter`, `.dispatch`, `.lifecycle`,
  `.setSettledChatsSettings`, `.setModuleRunStates`,
  `workspaceRegistry.needsHydration`, `.hydrate`, `workspaceBackup.read`,
  `.write`, `projectlessChats.root`, `.createFolder`** and the
  **`workspaceSync.events`** stream (`workspace-sync.ts`, capability
  `workspace-sync`): the registry the desktop's windows mirror and change,
  with its hydration, backup and the folders of chats without a project. All
  of them are an owner's (`STUDIO_WORKSPACE_SYNC_OWNER`); the writes carry a
  `commandId`. The registry's records cross as records.

### Added (who may reach a Studio's agents from its machine)

- **`gateway.status`, `mcpHttp.status`, `.create`, `.revoke`, `localApps.status`,
  `.offer`, `.cancelOffer`, `.revoke`, `.setReach` and the `localApps.changed`
  stream** (`access.ts`, capability `access`). Each is an owner's; the
  mutations carry a `commandId`. The shapes move into the package
  (`access-types.ts`).
- **`window`** on a method or topic spec: served only to Studio's own desktop
  windows, with the reason, always beside `owner`. `mcpHttp.create` and all of
  `localApps.*` say it.

### Added (the browsers paired with a web listener)

- **`webDevices.status`, `.revoke`, `.approve`, `.decline` and the
  `webDevices.changed` stream** (`web-devices.ts`, capability `web-devices`):
  Settings ▸ Browsers in a web tab. Each is an owner's; the mutations carry a
  `commandId`. The shapes (`WebDevice`, `WebPairRequest`, `WebDevicesStatus`)
  move into the package. No method answers a pairing link.

### Changed (an unreadable extension folder is named, not placed)

- **`module.installed` tells a folder's place on disk only to a connection
  that may name any path** (an owner's own). Anyone else, a paired app
  holding `modules:read` included, is told each unreadable folder
  (`rejected[].path`) by its name, and an issue's words that named its
  place name the folder instead. The shape does not change. A launch error's
  words (`launch.message`) are held back for a path in any position: a stack
  frame, a `file:` URL, `C:/…` and a UNC share, not only a quoted one.

### Added (what the desktop that holds a machine's Studio asks of it)

- **`environment.windowTicket`** (`environment-access.ts`, capability
  `window-tickets`): a ticket for one connection of a window of the desktop
  that holds this Studio, `{ token, path }`. It is the first method held to
  the desktop's own shell connection: a method spec may now say `shell` (the
  reason), always with `owner`, and the server refuses it `owner_required` to
  any other connection, an owner's included.
- **`environment.revokeWindow`** (capability `window-tickets`, the shell's): a
  window document of the desktop has gone; its connections end and its
  unspent tickets are void.
- **`environment.adopt`** (capability `environment-adopt`, the shell's, under a
  `commandId`): records a desktop kept for the machine's chats
  (`STUDIO_ADOPTED_RECORD_KINDS`), each `{ kind, id, digest, body }`, at most
  `MAX_ADOPTED_RECORDS` per call; answered `{ held, conflicts }`. A held
  message's pictures and files go beside it in `files` (at most
  `MAX_ADOPTED_FILES`, each `{ uploadId, digest }`: an upload the same
  connection staged and the sha-256 of its bytes), named in the message's
  `carried` by digest; a pull request's body may carry the news its watch has
  not told yet (`untold`).
- **`providers.signInStart`, `.signInPaste`, `.signInWait`, `.signInCancel`**
  (capability `provider-sign-in-flow`): a CLI's own login on the Studio's
  machine with no terminal, each step under a `commandId`, an owner's.

### Added (a project's backlog by its folder)

- **`backlog.location`, `.setRoot`, `.ensureRecords`, `.ensureIds`, `.edit` and
  `.createEpic`** (`backlog.ts`, capability `backlog`): the desktop's own
  Backlog panel, naming a project by its folder (`workspaceRoot`). `.edit` is
  one item's change, by `edit.kind` (status, triage, highlight, addLink,
  removeLink, moduleMetadata, moveSource, removeRecord, epic, epicColor,
  dependencies, mockups). Each is an owner's (`STUDIO_BACKLOG_FOLDER_OWNER`);
  the writes carry a `commandId`. The shapes move into the package
  (`backlog-types.ts`).

### Changed (the window's module report is an owner's)

- **`module.reportRegistry` is an owner's only**, with its reason
  (`STUDIO_MODULES_REPORT_OWNER`): it is the report of the Studio's own
  window, the modules it resolved, which the agents' `module.*` tools read. A
  paired app holding `modules:operate` could replace it; it is now refused
  `owner_required`. A window on another machine never sent it.

### Added (the desktop's own schedules)

- **`schedules.markSeen`, `.pauseAll` and `.resumeAll`** (`schedules.ts`,
  capability `schedules`, `workspaces:operate`, each under a `commandId`): a
  failed run looked at, and every schedule paused (until a time, or until
  resumed) or resumed at once.
- **A schedule by folder.** `schedules.create` and `.update` take, in place of
  `workspaceId`, an owner's `workspaceRoot` with its `hostId` (`local` or
  `wsl:<distro>`); a non-owner naming a folder is refused `owner_required`.
  `skills` and `mcpServers` entries may be `{ id, name }` as well as an id
  (`StudioScheduleAttachment`).

### Added (Create PR on the chat's Studio)

- **`pullRequests.createState`, `.draft`, `.draftCancel`, `.push` and
  `.create`** (`pull-request-create.ts`, capability `pull-request-create`): a
  chat's Create PR in the chat's own checkout on its Studio, named by the
  chat, never a folder. Each is an owner's, with its reason (the forge, the
  drafting CLI, the push, the creation with this machine's credentials).
  `push` and `create` carry a `commandId` and are answered once per id; a
  created pull request is recorded as the chat's (`recorded`). The checkout
  shapes move into the package (`StudioCreatePullRequestState`,
  `StudioPullRequestCheckoutPin`, `StudioCreatePullRequestOutcome`, …).

### Changed (a fork answers where it is)

- **`conversation.fork` is the conversation host's fork**, as the tailnet
  lane's: the fork joins the chat's workspace as its twin under the name the
  Studio gives it, and the answer is `{ ok: true, address, name }`, its
  `ConversationAddress` and that name (`StudioForkResult`). It moves from the
  chat surface to the keyed methods (`followed.ts`, capability
  `conversations`, scope `conversation:create`); `title` is no longer read.
  The socket now serves `conversation-fork`. A refusal is a response error in
  the runtime's words for the Studio's own window and stable words for anyone
  else.

### Added (artifacts)

- **Where a desktop's Studio publishes its agents' pages is the protocol's**
  (`artifacts.ts`, capability `artifacts`): `artifacts.settings` (Settings ▸
  Artifacts, whether a Cloudflare token is held but never the token),
  `artifacts.setUp` (test or save a host, a mutation under its `commandId`),
  and the set-up question an agent's `artifacts.setup` puts to the person:
  the `artifacts.setupQuestions` stream (every open question, whole, at
  subscribing and on each change) and `artifacts.answerSetupQuestion`. Each is
  an owner's, with its reason (`STUDIO_ARTIFACTS_SETTING_OWNER`,
  `STUDIO_ARTIFACTS_SETUP_OWNER`, `STUDIO_ARTIFACTS_CONSENT_OWNER`). Their
  shapes are in `artifacts-types.ts`.

### Added (canvas boards)

- **A machine's Canvas boards for another device** (`canvas.ts`, capability
  `canvas-boards`): `canvas.list` and `canvas.picture`; the `canvas.board`
  stream, which holds a board open on the machine's canvas service and pushes
  notices only (`opened`, `scene` with its revision, `presence`); `canvas.read`
  and `canvas.files` for the scene and its pictures by id; `canvas.stage` and
  `canvas.commit` (under a `commandId`) to draw; `canvas.takePen`; and the
  `canvas.openRequests` stream for an agent's `canvas.open`. Looking needs
  `workspaces:read`, drawing `workspaces:operate`. Advertised only by a Studio
  given the machine's canvas service.

### Added (a chat's export)

- **`conversation.exportPage`** (capability `conversation-export`, scope
  `conversation:read`): a chat's whole export read where the chat is kept,
  `{ chat, events, attachments, nextOffset }` (`StudioChatExportPage`), paged
  under the client's `exportId` from `offset` 0. Advertised only where the
  chat surface reads exports.

### Removed (a chat's queue is its server's)

- **`scheduledMessages.hold`, `.get`, `.update` and `scheduledMessages.changed`**.
  A window hands a message queued mid-turn to its Studio as every client
  does: `conversation.send` with `queue`, followed on `conversation.queued`.
  It schedules, sends now and deletes one chat's messages with
  `conversation.scheduleSend`, `.sendScheduledNow` and `.cancelScheduled`,
  followed on `conversation.scheduled`; nothing reads or changes every chat's
  at once. `conversation.scheduleSend` carries `untilLimitReset` from the
  conversation contract.

### Added (extensions)

- **What a desktop's Studio is extended with is the protocol's**
  (`extensions.ts`, capability `extensions`): `marketplace.read` and
  `.updateStates`, `cliPlugins.list`, `.availability` and `.launchPreview`,
  `cardFeed.get` with the `cardFeed.changed` stream and `sourcesFeed.get`
  (`providers:read`); `studioPlugin.status` (`files:read`); and an owner's
  `marketplace.verify`, `.install`, `.update`, `.uninstall`, `.resolveGithub`,
  `.installGithub` (`STUDIO_MARKETPLACE_OWNER`) and `extensionScaffold.home`,
  `.target`, `.create` (`STUDIO_SCAFFOLD_OWNER`). The installs are mutations
  under their `commandId`. Their shapes are in `extensions-types.ts`.
- **The installed extensions are listed and loaded through the Studio**:
  `module.installed` and `module.rendererEntries` (`modules:read`),
  `module.setAppState` (`settings:write`), `module.reportRegistry`
  (`modules:operate`), and the `module.changed` stream.

### Added (the phone's reads)

- **Backlogs, shares and pull request reads are protocol methods.**
  `backlog.list` with the `backlog.changed` stream (`backlog:read`) and
  `backlog.update` (`backlog:operate`, a mutation under its `commandId`), behind
  `backlog`; `shares.list` (`workspaces:read`) behind `shares`;
  `pullRequests.detail` and `.diff` (`workspaces:operate`) behind
  `pull-request-reads`. New scopes `backlog:read` and `backlog:operate`
  (operate carries read) and `workspaces:operate`.

### Removed

- **The mobile-control wire** (`src/mobile-control.ts` and
  `src/mobile-control-commands.ts`): its snapshot, command envelope, version
  window and validators. Its backlog and pull request shapes live on as
  `StudioBacklog*` (`backlog.ts`) and `StudioPullRequestDetail` /
  `StudioPullRequestDiffPage` (`pull-request-reads.ts`).

### Added (modules)

- **What runs on a Studio is changed through it.** `module.list` (scope
  `modules:read`): every module the Studio holds, whether it is switched on
  and running there, why not, and the methods it declares. `module.setEnabled`,
  `module.install`, `module.setTrust` and `module.uninstall` are an owner's
  (`STUDIO_MODULES_OWNER`: they change what runs on the machine), each a
  mutation under its `commandId`, answering the server's own outcome as the
  result. An uninstall of a module a plugin put in place is refused with the
  plugin's id.
- **A module's host services are protocol methods** (`module-services.ts`,
  under the `modules` capability): `moduleBacklog.location` and
  `moduleUsage.query` (scope `modules:read`), and the Backlog writes
  `moduleBacklog.create`, `.updateStatus`, `.updateTriage`, `.addLink` and
  `.updateModuleMetadata` (scope `modules:operate`, each a mutation under its
  `commandId`). Each call names the calling module; one not running on the
  Studio is refused `module_unavailable`. The service's answer is the result,
  its own refusals (`permission_missing`, `not_found`, …) included.

### Changed (one send shape and one approval union)

- **`session.send` is the conversation contract's `ConversationSendRequest`**,
  addressed to the session, its pictures by their uploads. It now carries
  `composedAt` and `confirmedStale`, which it used to drop, and refuses `queue`
  in words: Studio runs the chat, and a message queued behind its turn waits
  in the view that wrote it. `session.respond`'s `decision` is
  `ConversationApprovalDecision`.
- **Removed** the hand-written copies `StudioMention`, `StudioAttachedFile`,
  `StudioSkillRef` and `StudioSendAttachment`: use the contract's
  `ConversationMentionRef`, `ConversationAttachedFile`, `ConversationSkillRef`
  and `ConversationSendUpload`.

### Changed (grants)

- **The terminals are an owner's only.** Every `terminal.*` method and stream
  declares `owner` (`STUDIO_TERMINALS_OWNER`) and no scope: the app's own
  windows and the owner's credential reach them, and no paired device, local
  app or browser does, an owner's tab included. The scopes and permissions
  `terminal:read` and `terminal:operate` are removed (a stored grant naming
  them has the names dropped), a topic's `scope` may now be `null` as a
  method's may, and `projectTerminalSession` takes no access argument: the
  read-only projection is gone with the read-only grant.
- **Explicit grants instead of owner-only.** Every method and topic reaches a
  client by the scope it names, except five that are an owner's by
  declaration: `session.terminalHandoff`, `providers.signIn`,
  `pullRequests.noteWork`, `pullRequests.noteToolCall` and `pullRequests.link`.
  A definition's `owner` is now the reason (a string), not `true`, and
  `StudioAccess.owner` carries it. New scope and permission `settings:write`
  for `providers.setSecret`, `providers.clearSecret` and
  `conversation.revokeApprovalRule`; a pairing holds it only when given it.
  `files.readImage` may be refused `not_found`. A Studio still refuses a
  client that is not an owner a conversation's folder, a CLI's `command`, and
  any path outside the folders it knows, by its params.
- **`conversation.list` leaves settled chats out**, in the sidebar's order
  (`conversation-lifecycle`, now in the welcome), as the tailnet lane's list
  does: every client reads the one list the desktop draws. A settled chat is
  still read, followed and woken by its key (`conversation.settle` with
  `settled: false`).
- **`conversation.resolveApproval` takes `decision: 'always'`**, a rule that
  outlives the conversation, as the lane takes it
  (`conversation-permanent-approvals`); a Studio holds it to the client's
  ceiling as it holds `conversation`. Its params type no longer leaves the
  decision out.

### Added

- **The files on a Studio's machine by path** (`file-system.ts`, capability
  `file-system`): `files.listDirectory`, `.readText`, `.exists`,
  `.checkWorkspaceFolder`, `.projectLogo`, `.projectIcon`, `.searchContent`,
  `.cancelContentSearch` and `.defaultWorkspaceParent` under `files:read`;
  `files.writeText`, `.saveDroppedImage`, `.createFile`, `.createDirectory`,
  `.rename`, `.copy`, `.move` and `.trash` under `files:write`, each once per
  command id; and the `files.watchPath` stream. None is an owner's alone. A
  client that is not an owner (or an owner's connection held to known
  folders) names a path only where it really is inside the folders the Studio
  knows, links followed and `..` taken, and writes only inside its
  workspaces' own folders, never renaming, moving or trashing one of them.
  `WorkspaceFolderCheckResult`, `ProjectLogo`, `ContentSearchResult` and
  `FileWatchEvent` move into the package.
- **Git on a Studio's machine** (`git.ts`, capability `git`): 61 methods and
  three streams.
  - `files:read`: `git.status`, `.branches`, `.commitGraph`, the file and hunk
    reads, `.changeSummary`, `.branchSteps`, `.stashList`, `.worktrees`,
    `.changelists`, `.createPatch` and the rest, with `git.checkoutChanged`
    and `git.changelistsChanged`.
  - `files:write`: staging (paths and hunks), `git.commit`,
    `.resolveConflict`, `.stashPush` and the changelist writes.
  - An owner's as well, each with its reason in the table: what moves a
    branch, rewrites history or discards work (`git.revertPaths`, `.reset*`,
    `.switchBranch`, `.rebase`, `.stashDrop`, ...), what reaches a remote
    (`git.push`, `.fetch`, `.pullWithStash`), the agents' worktrees
    (`git.pruneWorktrees`, `.unlockAgentWorktree`), and the GitHub account
    (`github.*`, with `github.cloneProgress`).
  - `versionControl.probeProviders` and `.probeHostGh` under `providers:read`.
  - A ref, branch, tag or commit may not start with `-`. The shapes move into
    the package (`git-types.ts`), with `VERSION_CONTROL_PROVIDER_IDS`.
- **The worktrees a Studio's agents run in** (`worktrees.ts`, capability
  `worktrees`): 14 methods and two streams.
  - An owner's, each with its reason in the table: the pool
    (`worktrees.poolSnapshot`, `.poolSettings`, `.setPoolSettings`,
    `.poolAction`), the installs (`worktrees.installs`, `.cancelInstall`),
    Settings ▸ Worktrees (`worktrees.inventory`, `.removeOther`), the agents'
    worktree steps (`worktrees.create`, `.restore`, `.remove`,
    `.cleanupAgents`), and `worktrees.poolChanged` and
    `worktrees.installChanged`. Removing a worktree gives the reason
    `git.pruneWorktrees` gives (`STUDIO_AGENT_WORKTREES_OWNER`).
  - `settledChats.planDelete` (`conversation:read`) and `settledChats.delete`
    (`conversation:operate`).
  - A branch or base ref may not start with `-`. The shapes move into the
    package (`worktree-types.ts`).
- **`files-mention` is served by every Studio's core.** `files.search`,
  `files.cancelSearch`, `files.stat` by path, `files.readImage` and
  `files.repoRoot` no longer need the chat surface, and the capability leaves
  `STUDIO_CHAT_CAPABILITIES`.
- **`environment.readiness`** (`readiness.ts`, capability
  `environment-readiness`, scope `providers:read`): what the Studio's machine
  has and lacks for its schedules and pull request watches (CLIs installed and
  signed in, `gh`, MCP servers, extensions) and what waits on it, in words. A
  fact the machine cannot tell is `null`.
- **`StudioPullRequestWatch.waiting`**: the words while a watch holds because
  its machine lacks `gh` or a `gh` sign-in.

- **What a follower of one chat reads and does beside its stream, by its
  key** (`followed.ts`), as the tailnet lane served it: the push topics
  `conversation.queued`, `conversation.scheduled`, `conversation.usageLimits`,
  `conversation.subagents` and `conversation.changes`, each carrying the
  lane's own frame of that kind (`ConversationQueuedFrame`, …), and the
  methods `conversation.askSideQuestion`, `conversation.cancelSideQuestion`,
  `conversation.contextBreakdown`, `conversation.searchFiles`,
  `conversation.listCommands`, `conversation.settle`, `conversation.visit`,
  `conversation.changesDiff` and `conversation.changedFile`
  (`STUDIO_FOLLOWED_METHODS`, `STUDIO_FOLLOWED_TOPICS`). Reads need
  `conversation:read`; a side question, a settle and a visit
  `conversation:operate`, and so does a command list's `refresh`.

- **The skills, design systems and cards a Studio's agents are given**
  (`src/agent-skills.ts`), under `agent-skills`: `skillSources.list`,
  `.checkUpdates`, `.add`, `.addLocal`, `.remove`, `.sync` with the
  `skillSources.updated` stream; `skills.scan`, `.readFile`, `.install`,
  `.uninstall`, `.search`, `.popularRepos`, `.ensureUserFolder`;
  `skillPlugins.scanLinked`, `.install`, `.uninstall`, `.listInstalled`;
  `workspaceSkills.list`; `installedSkills.list`, `.remove`;
  `agentCapabilities.resolve`; `agentSkills.attach`; `designSystem.library`,
  `.arrivals`, `.register`, `.forget`, `.read`, `.seed`, `.lint`, `.attach`,
  `.detach`; and `cards.run`. What can be installed and what a workspace's
  agents have is `providers:read`; reading a bundle `files:read`; the source
  list and the design library `settings:write`; installing or removing a skill
  `environment:maintain`; seeding, attaching and detaching a bundle
  `files:write`. A plugin's install and uninstall, a bundle's lint and a card's
  Go are an owner's, each with its reason. Every folder a client that is not
  an owner (or an owner's connection held to known folders) names is held to
  the folders the Studio knows, on the path it resolves to, and so is the
  folder an id stands for: a library entry's (`designSystem.attach`,
  `.forget`) and a local source's (every method naming a `sourceId`). One
  outside them is refused `not_found`. The design library, the source list and
  an update check (`skillSources.checkUpdates`, and each `skillSources.updated` push) show such a client only those. The skill, design system and card shapes
  move here from the desktop app.

- **What a Studio's agents are set up with** (`src/agent-setup.ts`), under
  `agent-setup`: `memory.resolveRoot`, `.index`, `.readPreview`;
  `memoryActivity.install`, `.uninstall`, `.startWatching`, `.status`,
  `.synapses`, `.isInstalled` with the `memoryActivity.events`,
  `.statusChanged` and `.synapsesChanged` streams; `mcp.sync`;
  `agentConfig.detect`, `.adopt`; `builtinSkills.list`, `.status`;
  `areaSkills.get`, `.setEnabled`, `.dismiss` and `areaSkills.changed`.
  Reading a project's knowledge and what a skill would install is
  `files:read`, about a `workspaceFolder` held to the folders the Studio knows
  for any client that is not an owner; what can run is `providers:read`;
  switching an area skill is `settings:write`. What writes the programs and
  hooks the agent CLIs run (`mcp.sync`, `agentConfig.adopt`, the activity
  hook's install and uninstall) is an owner's. The memory, MCP sync, adopted
  configuration and built-in skill shapes move here from the desktop app.

- **What a Studio keeps beside its chats** (`src/chat-stores.ts`, capability
  `chat-stores`). `usageLimits.get` and `usageLimits.changed`;
  `usageLimitResumes.get`, `.update`, `.setAuto` and
  `usageLimitResumes.changed`; `scheduledMessages.get`, `.update`, `.hold` and
  `scheduledMessages.changed`; `usage.report`; `conversationImport.scan` and
  `.import`. The report and the import are an owner's. The shapes
  (`UsageLimitsState`, `UsageLimitResumeState`, `ScheduledMessagesState`,
  `UsageReport`, `ConversationImportScanResult` and the rest) move here from
  the desktop app, which re-exports them under the same names.

- **Agent CLIs and launch settings on the protocol** (`src/agent-settings.ts`).
  `agent-runtimes`: `cliRuntimes.detect`, `.installMethods`, `.install`,
  `.update`, `.updateAll` with the `cliRuntimes.output` (per CLI and machine)
  and `cliRuntimes.updateAllProgress` streams, and `cliVersions.advisories`,
  `.setEnabled` with the `cliVersions.changed` stream. `agent-settings`:
  `cliModels.discover` and `cliModels.changed`, `launchSettings.get`,
  `.update`, `.migrate` and `launchSettings.changed` (an owner's: they name
  the programs the machine runs and hold MCP keys), `textGeneration.setSettings`,
  `textGeneration.chatTitle`, `commitMessage.draft` and `.cancel`. The shapes
  (`CliDetectResult`, `AgentLaunchSettings`, `CliModelDiscoveryResult`,
  `TextGenerationResult` and the rest) move here from the desktop app, which
  re-exports them under the same names. A CLI's `command` stays an owner's to
  name, now in a `runtime` member too; a commit message's checkout is held to
  the folders the Studio knows for any other client.

- **An incompatible client keeps a way to recover.** `update-session`: a
  client that lists it in its hello and authenticates with a token is sent an
  `incompatible` frame in place of the welcome when the two protocol windows
  do not meet, and the connection serves `update.status` and `update.start`
  only. `update.status` (any grant) says how the Studio is updated (`self`,
  `bootstrap` or `manual`) and where an update stands; `update.start` (scope
  `environment:maintain`, new) asks a desktop to update itself. New error
  codes `unsupported_protocol_version` and `update_unavailable`.
  `studioCompatibility` and `StudioCompatibility` name how a client stands with
  a Studio; `parseStudioUpdateStatus` reads a status forward-compatibly. The
  frame, the two methods and the hello are frozen: members are only added.

- **The mobile-control wire** (`src/mobile-control.ts`, with its command
  validator in `src/mobile-control-commands.ts`): the snapshot the phone reads
  and the commands it sends over the tailnet gateway, moved here from the
  desktop app so the desktop and the phone import one definition. Not part of
  the package entry: imported by path.

- **Modules speak on the protocol.** The `module.events` push topic carries
  what a Studio's modules emit (`StudioModuleEvent`: the stamped
  `sourceModuleId`, the module's `topic`, a JSON `payload`, `emittedAt`), all
  modules' or one's (`{ moduleId }`); `module.notifications` carries their bell
  rows (`StudioModuleNotification`), the rows the server keeps first, then each
  new one. Both need the new `modules:read` scope (permission `module:read`),
  which is not held to an owner's connection, and are offered under the
  `modules` capability. They replace the desktop's `modules:events`,
  `modules:notifications` and `modules:notifications:recent` IPC channels.

- **A module's declared methods.** `module.read` (scope `modules:read`) and
  `module.operate` (new scope `modules:operate`, permission `module:operate`,
  which carries `module:read`; a mutation with a `commandId`, audited, its
  first answer kept for a retry) call a method a module declared, by
  `{ moduleId, method, params? }`. The result is the module's own answer,
  `StudioModuleAnswer` (`{ ok: true, result }` or its `{ ok: false, code,
message }`); new error codes `module_unavailable` (the module does not run
  there) and `module_method_unknown` (no such method under that entry), and a
  module's own params validator answers `invalid_params`. Method names follow
  `isStudioModuleMethodName`. Both are offered under `modules`, and replace the
  desktop's `modules:bridge:invoke` IPC channel (host API 2 of the module SDK).
  A retry is carried out again only when the first call was refused before
  the module's handler took it; a handler that failed is answered as it
  failed, since it may already have sent to a chat. The handler is handed the
  id namespaced by the client, to pass on to a chat, whose receipt answers a
  retry after the server restarts.

### Changed (contract)

- **One table builds both ends.** `contract.ts` defines a method as a contract
  (params, result, and its own refusals beyond `StudioCommonErrorCode`) and a
  table entry (scope and validator). `STUDIO_METHODS` and `STUDIO_TOPICS` now
  carry each method's and topic's validator (`params`), so a method with no
  scope or validator does not compile. A server answers through
  `StudioHandlers`, which needs a handler per method answering that method's
  result; a client calls through `StudioRequest` or the per-method client
  `createStudioRpcClient` builds. Topics carry their payload types
  (`StudioTopicPayload`, `StudioPushTopic`).
- **Results are the protocol's own shapes.** `session.*` answer
  `ConversationSessionActionResult` / `ConversationStartSessionResult`;
  `conversation.toolDetail` a `ConversationToolDetail`; `conversation.turnDiff`
  a `ConversationCheckpointDiff`; `conversation.commands` a
  `ConversationCommandCatalog`; `providers.*` `StudioProviderListResult`,
  `StudioProviderModelsResult` and `StudioSecretStatusResult`;
  `files.search` a `StudioFileSearchResult`; `files.stat` a `StudioPathStat` or,
  by root, a `StudioFileStat`. These are the shapes Studio already sent.
- **`session.send` reads `mentions` at the edge** with
  `parseConversationMentions`, the rule the runtime applied below: a malformed
  mention, or more than 50, is now refused `invalid_params`, where it was
  answered `ok: true` with `{ ok: false, message }` inside the result, and a
  mention's unknown members are dropped before the command is fingerprinted.
- `parseStudioCommand` takes the params as an object (`parseStudioMethodParams`
  checks that first).
- A command method's params are the lane's command of that kind
  (`conversation.send` takes `skills`, `mentions`, `steer`, `composedAt`, …
  as the lane does).
- `STUDIO_ERROR_CODES` names the launch's refusals the server already sent
  (`unknown_workspace`, `workspace_folder_missing`, `no_cli_selected`,
  `cli_not_conversational`, `unknown_skill`, `conversation_start_failed`).

### Removed

- `parseStudioChatParams`, `parseStudioToolsParams`, `parseStudioFilesParams`,
  `parseStudioFilesWatchParams`, `parseStudioPullRequestsParams`,
  `parseStudioLocalServersParams` and the `isStudio…Method` guards: read params
  with `parseStudioMethodParams` / `parseStudioTopicParams`, and test a name
  with `isStudioMethod` / `isStudioTopic`.
- `StudioSessionSummary`, `StudioSessionOutcome`, `StudioOutcome`,
  `StudioRevertOutcome` and `StudioCheckpointFile`, replaced by the contract's
  own types named above.

### Added

- **The rest of the window's conversation IPC** (`chat.ts`, owners only for
  now): `session.list`, `session.stop`, `session.suspend`,
  `session.mcpServerAction`, `session.stopSubagent`, `session.messageSubagent`,
  `session.askSideQuestion`, `session.cancelSideQuestion` and
  `session.contextBreakdown`, and the `conversation.events` push topic
  (`session-controls`); `session.terminalHandoff`
  (`session-terminal-handoff`); `conversation.threads`, `conversation.search`
  and `conversation.cancelSearch` (`conversation-history`);
  `conversation.approvalRules` and `conversation.revokeApprovalRule`
  (`approval-rules`); `providers.signIn`, `providers.setSecret` and
  `providers.clearSecret` (`provider-settings`). Their result types are the
  conversation contract's (`ConversationListSessionsResult`,
  `ConversationContextBreakdownResult`, `ConversationThreadsResult`,
  `ConversationApprovalRulesResult`, `ConversationProviderSignInResult`, …).
- **What a grant reaches, from the table** (`methods.ts`):
  `STUDIO_METHOD_ACCESS` and `STUDIO_TOPIC_ACCESS` (each method's and topic's
  permissions, and whether it is an owner's only), and `studioGrantAllows` /
  `studioGrantAllowsTopic`, the server's grant check for a client deciding
  whether to offer a control, so no client reads `grant.owner`. A request can
  still be refused by a rule on its params (a folder only an owner may name, a
  file's bytes) or for a capability the Studio does not advertise.
- **Environments** (`environment.ts`): one way to name a Studio and a chat in
  it. `EnvironmentDescriptor` (a `welcome` under the client's name for the
  machine); `EnvironmentRoute` (`local`,
  `wsl:<distro>`, `ssh:<machine>`, `tailnet:<connection>`) with
  `formatEnvironmentRoute`, `parseEnvironmentRoute` and
  `orderEnvironmentRoutes` (this machine, WSL, tailnet, then SSH); and
  `ChatAddress` `{ environmentId, chatId }` with `formatChatAddress` and
  `parseChatAddress`. Types and helpers only: nothing on the wire changes.
- **Chat links** (`chat-link.ts`): the one `sprintengine://` grammar every
  client reads and writes. `parseStudioLink` reads the sign-in callback and
  `sprintengine://chat/<environmentId>/<chatId>[?agent=<agentId>]` as a
  `ChatLink` `{ environmentId, chatId, agentId }`, and a link from before links
  named an environment, `sprintengine://chat/<chatId>`, with `environmentId`
  null; `parseChatLink` takes chat links only; `chatLinkFor(address, agentId?)`
  writes the two-segment form, or null for an id a link cannot carry
  (`isLinkId`, the same alphabet as `isEnvironmentId`). `STUDIO_LINK_SCHEME`
  and `STUDIO_LINK_SCHEMES` name the scheme. No imports, so a client can build
  the file on its own.
- The socket does not advertise `conversation-changes`: its conversation topic
  carries no `changes` frames.
- **The person's words for one agent** (`conversation-agent-message`, in
  `welcome.conversation`, owners): `conversation.messageSubagent` passes them to
  one agent a chat spawned, through that chat's model.

- The socket does not advertise `conversation-subagents`: its conversation
  topic carries no `subagents` frames, and a window on it reads a chat's
  sub-agents from the records.
- **Permissions** (`permissions.ts`): `STUDIO_PERMISSIONS`, the closed set of
  what a remote caller may do; every method and topic needs the permission its
  `scope` names plus any `extraPermissions` it adds (`studioSpecPermissions`),
  so none can need less than its scope; `STUDIO_SCOPE_PERMISSIONS`, what each
  scope a grant holds carries; and `authorizeStudioMethod`,
  `authorizeStudioTopic` and `authorizeStudioAccess`, the one decision (deny
  by default: an unknown method, then an owner's, then the first permission
  missing). Nothing on the wire changes: a grant is still sent as scopes, and
  a refusal is still `owner_required` or `scope_required` naming the scope
  (or, for a permission a method adds, that permission:
  `studioRefusedGrantName`).
- `subagent` among `STUDIO_RESERVED_TOOLSET_NAMES`: `subagent.start`,
  `subagent.status` and `subagent.cancel`, with which a chat runs a sub-agent
  of its own, which a Studio serves.
- `visual` among `STUDIO_RESERVED_TOOLSET_NAMES`: `visual.preview`, which
  draws an agent's ```visual block as the chat will and answers with a
  picture, its height and its console, which a Studio's shell offers.
- `plugin` among `STUDIO_RESERVED_TOOLSET_NAMES`: `plugin.search`, which
  finds a plugin in the sources a Studio lists, and `plugin.offer`, which
  shows one in the calling agent's chat to install, which a Studio's shell
  offers.
- `extension` among `STUDIO_RESERVED_TOOLSET_NAMES`: `extension.create`,
  which makes a SprintEngine Studio extension project, and `extension.guide`,
  the guide to building one, which a Studio's shell offers.
- **A chat's effort, its MCP servers and its agent's restart**
  (`conversation-reasoning-effort`, `conversation-mcp-server-actions` and
  `conversation-restart-session`, in `welcome.conversation`, owners):
  `conversation.setReasoningEffort` sets the level the chat runs at from its
  next turn (`effort?`, none for the provider's default);
  `conversation.mcpServerAction` reconnects one of a live chat's MCP servers
  or switches it on or off (`serverId`, `action`: `reconnect`, `enable` or
  `disable`); `conversation.restartSession` ends the chat's agent process,
  keeping its place for the next message. Their params are read by the
  conversation lane's own validator, and they reach the same host. A Studio
  built before them does not advertise them and refuses the methods as
  unknown.
- **A usage limit's resume** (owners): `conversation.usageLimitResume`
  (`action`: `schedule`, `cancel`, `dismiss` or `retry`; `always` beside
  `schedule`) acts on the notice a usage limit left on a chat's turn, as the
  conversation lane's `usageLimitResume` does, read by its own validator and
  carried to the same host. The socket does not advertise
  `conversation-usage-limits`: its conversation topic carries no `usageLimits`
  frames. A Studio built before it refuses the method as unknown.

- **A message scheduled for a time** (owners): `conversation.scheduleSend`
  (`message`, `sendAt`) has the desktop keep a message and send it into the
  chat then, and `conversation.sendScheduledNow` and
  `conversation.cancelScheduled` (`scheduledId`) send one it keeps at once or
  delete it: the conversation lane's `scheduleSend`, `sendScheduledNow` and
  `cancelScheduled`, read by its own validator and carried to the same host.
  The socket does not advertise `conversation-scheduled-sends`: its
  conversation topic carries no `scheduled` frames, as it carries no `queued`
  ones. A Studio built before them refuses the methods as unknown.

- **One agent stopped by itself** (`conversation-stop-subagent`, in
  `welcome.conversation`, owners): `conversation.stopSubagent` stops one agent a
  conversation spawned, named by the call that spawned it (`toolUseId`), and
  leaves the conversation, its turn and its other agents running. Its params
  are read by the conversation lane's own validator, and it reaches the same
  host. A Studio built before it does not advertise it and refuses the method
  as unknown.

- **Handoff** (`conversation-handoff`, owners): `conversation.handoff` hands a
  chat off to a fresh session of its CLI instead of compacting it. The chat's
  messages, without its tool calls, are saved to a file on the machine its
  agent runs on, and the answer names that file (`{ ok: true, path }`); the
  next message sent to the chat points the new session at it. A Studio built
  before it does not advertise it and refuses the method as unknown, so a
  client offers Handoff only where it is listed.

- **The project's store as a file root** (`files-write`, owners): a
  `StudioFileRoot` may be `{ kind: 'store', workspaceId }`, the folder in the
  person's home where Studio keeps a project's browser captures, recordings
  and chat transcripts, which older builds kept in the project's
  `.sprintengine/`. `files.roots` answers `store: true` where it is served; a
  Studio built before it leaves the member out and refuses the kind, so a
  client asks for it only where it is listed. A read of the workspace root's
  `.sprintengine/…` that the folder no longer has is answered from the store,
  so a client that learned such a path from an older Studio still finds the
  file.

- **A steered send** (`conversation-steer-sends`, in `welcome.conversation`):
  `conversation.send` may say `steer: true`, read by the conversation lane's
  own validator, and the message goes into the turn the conversation is
  running where its provider takes one. A turn that cannot take it has the
  Studio hold the message for the turn's end, answered with a `notice`.

- **Pull request watches** (`pull-request-watch`, owners): `pullRequests.unwatch`
  stops a conversation's watch on one of its pull requests, and a listed
  `StudioPullRequest` may carry `watch` (`StudioPullRequestWatch`: when it
  began, what it waits on, whether it is approved and set to merge on its
  own, its base and how many checks failed) while the conversation's agent has
  the Studio watching it.

- **`conversation.cancelQueued`** (operate, an owner's only), the
  conversation lane's `cancelQueued` command as a method: it takes back a
  message the desktop holds for a chat's turn to end, by its `queuedId`. The
  socket does not advertise `conversation-queued-sends`, since its
  conversation topic carries no `queued` frames, so it names no held message
  to an app; the method is here so the socket carries every command kind the
  lane defines.
- **Client tools** (`client-tools`): `tools.offer`, `withdraw`, `focus`,
  `catalog`, `grants` and `grant`, the `tools.catalog` stream, the `call` /
  `cancel` server frames and `reply` / `progress` client frames, the
  `tools:offer` scope, `STUDIO_TOOL_LIMITS` and the validators
  (`parseStudioToolsetOffer`, `parseStudioToolResult`, …).
- **Files by root** (`files-write`, owners): `files.roots`, `list`, `read`,
  `write`, `remove`, `stat` with a `root`, the `files.watch` stream, the
  `files:write` scope, and `uploads.begin { purpose: 'file' }`.
- `hello.client.kind` and `hello.client.instanceId`; the `reserved_name`,
  `name_taken` and `not_offered` codes.
- `worktree` among `STUDIO_RESERVED_TOOLSET_NAMES`: the worktree pool's
  `worktree.lease` and `worktree.release`, which a Studio's shell offers.
- `artifacts` among `STUDIO_RESERVED_TOOLSET_NAMES`: `artifacts.publish`,
  `list`, `search`, `get`, `update` and `delete`, which publish an agent's
  HTML pages to the site set on Settings ▸ Artifacts, and which a Studio's
  shell offers.

- **The chat surface** (`chat.ts`): `session.*`, `uploads.*` (with
  `uploads.discard`), the
  conversation's `revert`, `rewind`, `fork`, `attachment`, `planDocument` and
  `commands` with its `conversation.commands` stream, `providers.*`, `files.*`
  and `workspaces.list`; their param validators (`parseStudioChatParams`) and
  limits; the scopes `providers:read`, `files:read` and `workspaces:read`; and
  the capabilities in `STUDIO_CHAT_CAPABILITIES`. Every chat method is an
  owner's only (`StudioMethodSpec.owner`, refused `owner_required`).
- **Folder keys.** A conversation key may carry `workspaceRoot`, an owner's
  only, behind `conversation-folders` (`key.ts`).
- **Files attached by path** (`session-files`): `session.send` takes `files`,
  a list of at most `STUDIO_MAX_FILES_PER_SEND` `{ path }` (`StudioAttachedFile`),
  and the `user_message` the send becomes carries them as `files`. Additive: a
  Studio without the capability drops the member unread, so a client sends it
  only where the capability is advertised.
- **Push streams.** `{ t: 'push', sub, payload }` for a stream with no cursor.
- **`server.ping`**, answered at once, for a client's liveness check.
- **Error ids.** A refusal's error and a `subFailed` frame may carry `errorId`.
- **`command_id_conflict`**, for a command id reused for a different command.

## 0.1.0

The first version: what Studio serves on its owner socket.

### Added

- **The envelope.** `hello` / `welcome` / `bye`, requests answered under their
  id (`res`), streams keyed by subscription (`sub`, `frame`, `subFailed`,
  `unsub`) and chunking for frames over `STUDIO_MAX_FRAME_BYTES`, with their
  validators for both ends (`parseStudioClientFrame`,
  `parseStudioServerFrame`) and a chunk assembler for clients.
- **The handshake.** `STUDIO_PROTOCOL_VERSION` (1) and its window,
  `checkStudioProtocolVersion`, and the Studio capabilities `conversations`,
  `conversation-create` and `local-pairing`. The conversation contract's
  `hello` answer is nested in the `welcome` unchanged.
- **Scopes and grants.** `conversation:read`, `conversation:operate` and
  `conversation:create`, and a grant's permission `ceiling`.
- **The method table.** `STUDIO_METHODS` and `STUDIO_TOPICS`, each naming its
  scope, for the `server` and `conversation` namespaces; params validated by
  `parseStudioMethodParams`, a command's through the conversation lane's own
  validator.
- **Discovery.** The `server.json` a running Studio writes beside its socket.
- **The conversation contract**, re-exported from
  `@sprintengine/conversation-protocol`, which this package depends on.
