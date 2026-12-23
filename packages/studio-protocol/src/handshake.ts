// What a client and a Studio say about themselves before anything else.
//
// The rule is the conversation contract's, one level up: features are asked
// about by capability, and the version integer exists only to refuse a peer
// outright when a change could not be additive, naming both numbers when it
// does. The conversation contract's own version and capabilities travel inside
// the welcome unchanged (`welcome.conversation`).

/** The envelope, handshake and method table this package describes. */
export const STUDIO_PROTOCOL_VERSION = 1
/** The oldest version a Studio built from this package still serves. */
export const STUDIO_PROTOCOL_MIN_SUPPORTED = 1

/** Follow, list and drive conversations: the `conversation.*` reads, commands and the session stream. */
export const STUDIO_CONVERSATIONS_CAPABILITY = 'conversations' as const
/** Start a conversation with `conversation.create`. */
export const STUDIO_CONVERSATION_CREATE_CAPABILITY = 'conversation-create' as const
/** A `hello` may carry a one-time pairing code instead of a token, and is answered with the token. */
export const STUDIO_LOCAL_PAIRING_CAPABILITY = 'local-pairing' as const
/**
 * A conversation may be addressed by its folder as well as its workspace
 * (`key.workspaceRoot`): a chat started in a run worktree is kept in that
 * worktree, not in its workspace's folder. Only an owner names a folder.
 */
export const STUDIO_CONVERSATION_FOLDERS_CAPABILITY = 'conversation-folders' as const
/** Drive a chat's live session by its id, as Studio's own chat view does: `session.*` and `uploads.*`. */
export const STUDIO_SESSIONS_CAPABILITY = 'conversation-sessions' as const
/** Read a sent picture back (`conversation.attachment`) and open a proposed plan as a file (`conversation.planDocument`). */
export const STUDIO_CONVERSATION_FILES_CAPABILITY = 'conversation-files' as const
/** Revert a turn's files from its checkpoint, or take a chat back to an earlier message. */
export const STUDIO_CHECKPOINTS_CAPABILITY = 'conversation-checkpoints' as const
/** The `/` command list a chat's CLI reports for a folder: `conversation.commands` and its stream. */
export const STUDIO_COMMANDS_CAPABILITY = 'conversation-commands' as const
/** The conversation providers, their models and whether each has its key: `providers.*`. */
export const STUDIO_PROVIDERS_CAPABILITY = 'providers' as const
/** File search for @-mentions, and the file facts a chat's links and pictures need: `files.*`. */
export const STUDIO_FILES_CAPABILITY = 'files-mention' as const
/**
 * What a client reads before it starts a chat: the workspaces this Studio
 * holds, the CLIs a chat may run, a folder's checkout and a project's skills
 * (`workspaces.list`, `cliRuntimes.list`, `workspaces.checkout`,
 * `workspaces.extensions`).
 */
export const STUDIO_WORKSPACES_CAPABILITY = 'workspaces' as const
/**
 * `workspaces.list` rows carry what a chat's row draws beyond its name and
 * folder (`StudioWorkspace`'s chat-row members): its clocks, the row menu's
 * marks, how it began and the worktree it works in. A client lists a machine's
 * chats from these rows alone, a chat with no session there included.
 */
export const STUDIO_CHAT_ROWS_CAPABILITY = 'chat-rows' as const
/**
 * A client may offer toolsets for Studio's agents (`tools.*`), and is sent a
 * `call` when an agent uses one. A client sends `reply` and `progress` frames
 * only to a Studio that advertises this.
 */
export const STUDIO_CLIENT_TOOLS_CAPABILITY = 'client-tools' as const
/**
 * The pull requests a Studio's conversations opened: `pullRequests.list`,
 * `refresh` and `noteWork`, and the `pullRequests.changed` stream. `noteWork`
 * is an owner's; the rest are reached by `workspaces:read`.
 */
export const STUDIO_PULL_REQUESTS_CAPABILITY = 'pull-requests' as const
/**
 * `pullRequests.noteToolCall`: a client forwards a tool call one of its own
 * agents made, and the Studio decides whether it opened a pull request. An
 * owner's, beside `pull-requests`.
 */
export const STUDIO_PULL_REQUEST_TOOL_CALLS_CAPABILITY = 'pull-request-tool-calls' as const
/**
 * `pullRequests.link`: an owner records a pull request it opened for one of
 * the Studio's conversations (the desktop's "Create PR" button). An owner's.
 */
export const STUDIO_PULL_REQUEST_LINK_CAPABILITY = 'pull-request-link' as const
/**
 * `pullRequests.unwatch`: an owner stops a conversation's agent watching one
 * of its pull requests. A Studio that advertises it may also send `watch` on a
 * listed pull request, which says what a watched one waits on. Reached by
 * `conversation:operate`.
 */
export const STUDIO_PULL_REQUEST_WATCH_CAPABILITY = 'pull-request-watch' as const
/**
 * The local servers a Studio's conversations started: `localServers.list`,
 * `run`, `stop` and `remove`, and the `localServers.changed` stream, reached
 * by scope.
 */
export const STUDIO_LOCAL_SERVERS_CAPABILITY = 'local-servers' as const

/**
 * `session.send` takes `files`, the files a message attaches by path, and the
 * `user_message` it becomes carries them. A Studio without it drops the member
 * unread, so a client sends it only where this is advertised.
 */
export const STUDIO_SESSION_FILES_CAPABILITY = 'session-files' as const

/**
 * `session.send` takes `fileUploadIds`: files from the client's own disk, sent
 * up first (`uploads.*`, `purpose: 'attachment'`), kept on the machine that
 * runs the chat and attached by their path there. A client whose files are not
 * on that machine's disk (a desktop driving an SSH machine's chat) sends them
 * so, and only where this is advertised.
 */
export const STUDIO_SESSION_FILE_UPLOADS_CAPABILITY = 'session-file-uploads' as const

/**
 * `conversation.handoff`: hand a chat off to a fresh session of its CLI,
 * pointed at a file of the chat's messages, instead of compacting it.
 * Reached by `conversation:operate`.
 */
export const STUDIO_HANDOFF_CAPABILITY = 'conversation-handoff' as const

/**
 * The rest of what a chat view does to a live session by its id: stop it,
 * suspend it (its process ends, the session keeps its place), act on one of
 * its MCP servers, stop or message an agent it spawned, ask it a side
 * question, read what fills its context window, list sessions, and follow
 * every chat's lifecycle (`conversation.events`).
 */
export const STUDIO_SESSION_CONTROLS_CAPABILITY = 'session-controls' as const

/** `session.terminalHandoff`: a chat carried on by a terminal agent on the Studio's machine. */
export const STUDIO_TERMINAL_HANDOFF_CAPABILITY = 'session-terminal-handoff' as const

/**
 * The terminals on the Studio's machine (`terminals.ts`): `terminal.*` and the
 * `terminal.output`, `terminal.sessions` and `terminal.promptUndelivered`
 * streams. Advertised only where the server holds a terminal runtime.
 */
export const STUDIO_TERMINALS_CAPABILITY = 'terminals' as const

/**
 * `conversation.exportPage`: a chat's whole transcript, with the pictures its
 * messages attached and what its record says of it, in pages, for a client
 * to write out as a file or put on its clipboard. Advertised only where the
 * chat surface reads exports.
 */
export const STUDIO_CHAT_EXPORT_CAPABILITY = 'conversation-export' as const

/** `conversation.threads` and `conversation.search`: a workspace's history and a search of it. */
export const STUDIO_HISTORY_CAPABILITY = 'conversation-history' as const

/** `conversation.approvalRules` and `conversation.revokeApprovalRule`: the rules that answer by themselves. */
export const STUDIO_APPROVAL_RULES_CAPABILITY = 'approval-rules' as const

/** `providers.signIn`, `providers.setSecret` and `providers.clearSecret`: a provider's sign-in and key. */
export const STUDIO_PROVIDER_SETTINGS_CAPABILITY = 'provider-settings' as const

/**
 * `update.status` and `update.start` (`update.ts`), served to every client;
 * and, to a client that lists this in its hello's `client.capabilities`, a
 * connection kept open for them when the two ends' protocol windows do not
 * meet, opened with an `incompatible` frame instead of a `welcome`.
 */
export const STUDIO_UPDATE_SESSION_CAPABILITY = 'update-session' as const

/**
 * This Studio's extensions speak to clients: the `extension.*` methods and the
 * `extension.events`, `extension.notifications` and `extension.changed`
 * streams. Offered where the Studio runs an extension kernel.
 */
export const STUDIO_EXTENSION_HOST_CAPABILITY = 'extension-host' as const

/**
 * This Studio draws its extensions' surfaces in frames: `extension.frame`
 * builds the document a panel, door or settings section is drawn from, and
 * `extension.call` carries a frame's host calls, each checked as the
 * extension and as the connection that drew the frame. A client draws an
 * extension's surfaces only where its Studio offers this. Offered with
 * `extension-host`.
 */
export const STUDIO_EXTENSION_FRAMES_CAPABILITY = 'extension-frames' as const

/**
 * This Studio opens files in its extensions' custom editors: `extension.frame`
 * builds a custom editor's frame (`point: customEditors`), and a frame's
 * `files.read` / `files.write` carry bytes, the file's sha256 and a write
 * conditional on it. A client opens a file in an extension's editor only
 * where its Studio offers this, and in its text editor elsewhere. Offered
 * with `extension-host`.
 */
export const STUDIO_EXTENSION_EDITORS_CAPABILITY = 'extension-editors' as const

/**
 * This Studio installs an extension whose files its owner sends over the
 * connection: `uploads.begin` takes `purpose: 'extension'` (an owner's) for a
 * gzip-compressed tar of the extension's folder, and `extension.install`
 * takes the finished upload's `uploadId` in place of a `path`. The Studio
 * unpacks it into a fresh folder of its own and installs that folder as it
 * installs any folder. Offered where the Studio runs an extension kernel and
 * stages uploads. A Studio before it installs only from a path on its own disk.
 */
export const STUDIO_EXTENSION_UPLOAD_CAPABILITY = 'extension-upload' as const

/**
 * This Studio serves its extensions' surface panels to every client
 * (`surfaces.ts`): the `surfaces.panel` stream and `surfaces.act` and
 * `surfaces.reopen`. A surface panel is data that the extension's worker owns,
 * which a client draws with its own controls. Offered where the Studio runs
 * extensions in workers.
 */
export const STUDIO_SURFACE_PANELS_CAPABILITY = 'surface-panels' as const

/**
 * This Studio takes what a person types in a surface panel's SecretField
 * (`surfaces.saveSecret`), which it saves into the extension's own secrets. A
 * client of a Studio without it draws no box there, and says that BuildDog on
 * that machine must be updated.
 */
export const STUDIO_SURFACE_SECRETS_CAPABILITY = 'surface-secrets' as const

/**
 * This Studio keeps the surfaces that its chats' agents draw in their chats
 * (`agent-surfaces.ts`): the `agentSurfaces.surface` stream and
 * `agentSurfaces.act`. A surface is data that the chat's record holds, which
 * a client draws with its own controls. Offered by a Studio whose core keeps
 * them.
 */
export const STUDIO_AGENT_SURFACES_CAPABILITY = 'agent-surfaces' as const

/**
 * This Studio keeps what its chats' agents ask the person for in secret
 * (`agent-secrets.ts`): the `agentSecrets.asks` stream, `agentSecrets.save`
 * and `agentSecrets.dismiss`. A client of a Studio without it draws no card,
 * so nobody types a password into a form that cannot be sent.
 */
export const STUDIO_AGENT_SECRETS_CAPABILITY = 'agent-secrets' as const

/**
 * The agent CLIs on the Studio's machine: `cliRuntimes.*` (detect, install,
 * update) and `cliVersions.*` (whether each is behind its published version),
 * with their streams, and the catalogue that a window's pickers list
 * (`cliPlugins.*`, which a Studio before 2026-12-23 served only with
 * `extensions`). Offered where the Studio holds the CLIs' detection.
 */
export const STUDIO_AGENT_RUNTIMES_CAPABILITY = 'agent-runtimes' as const

/**
 * What every launch reads and what a CLI writes for Studio: `launchSettings.*`,
 * `cliModels.*`, `textGeneration.*` and `commitMessage.*`, with their streams.
 */
export const STUDIO_AGENT_SETTINGS_CAPABILITY = 'agent-settings' as const

/**
 * What a Studio's agents are set up with beyond their CLIs:
 * `knowledge.resolveRoot`, `mcp.sync`, `agentConfig.*` and `builtinSkills.*`.
 * Offered where the Studio holds those services.
 */
export const STUDIO_AGENT_SETUP_CAPABILITY = 'agent-setup' as const

/**
 * `environment.readiness` (`readiness.ts`): what this Studio's machine has and
 * lacks for its schedules and pull request watches, and what waits on it.
 */
export const STUDIO_ENVIRONMENT_READINESS_CAPABILITY = 'environment-readiness' as const

/**
 * `environment.windowTicket` (`environment-access.ts`): a ticket for one
 * connection of a window of the desktop that holds this Studio, asked for by
 * that desktop's shell alone. Served by a Studio a desktop reaches over its
 * front door (a WSL distribution's, an SSH machine's).
 */
export const STUDIO_WINDOW_TICKETS_CAPABILITY = 'window-tickets' as const

/**
 * `environment.deviceTicket` (`environment-access.ts`): a ticket for one
 * connection of a paired device that the desktop holding this Studio carries
 * here, asked for by that desktop's shell alone. Served by the Studio in a
 * container, a WSL distribution or an SSH machine that a desktop holds.
 */
export const STUDIO_DEVICE_TICKETS_CAPABILITY = 'device-tickets' as const

/**
 * `environment.work` (`environment-access.ts`): whether a chat works here and
 * what this Studio does on its own, asked by the desktop that holds it before
 * it stops the server for being idle and for its quit question.
 */
export const STUDIO_ENVIRONMENT_WORK_CAPABILITY = 'environment-work' as const

/**
 * `environment.launchTokens` (`environment-access.ts`): the launch tokens of
 * the desktop's WSL terminal agents, by digest, so this Studio's gateway
 * knows each agent that reaches it by the token its launch holds.
 */
export const STUDIO_ENVIRONMENT_LAUNCH_TOKENS_CAPABILITY = 'environment-launch-tokens' as const

/**
 * `environment.launchFiles`, `environment.terminalProcesses` and
 * `environment.pluginCopy` (`environment-access.ts`): a WSL terminal's startup
 * files written inside the distribution, the processes its sessions leave,
 * read and ended there, and the app's plugin copy its agent loads, built
 * there, for the desktop whose `wsl.exe` ptys they are.
 */
export const STUDIO_ENVIRONMENT_TERMINAL_HOST_CAPABILITY = 'environment-terminal-host' as const

/**
 * `environment.git` and `environment.home` (`environment-access.ts`): the
 * desktop's own uses of a WSL distribution it holds, asked of that
 * distribution's Studio: git on a folder there (a WSL terminal workspace's
 * worktrees, checkpoints and Git pane), and the home and config-home
 * variables its login shell sets.
 */
export const STUDIO_ENVIRONMENT_MACHINE_CAPABILITY = 'environment-machine' as const

/**
 * `providers.signInStart`, `.signInPaste`, `.signInWait` and `.signInCancel`
 * (`environment-access.ts`): a CLI's own login on this Studio's machine, with
 * no terminal (decision R34). Served where the machine has no terminal of the
 * person's beside it (a WSL distribution's, an SSH machine's Studio), and by
 * the desktop's own Studio for first-run setup, which covers its terminals.
 */
export const STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY = 'provider-sign-in-flow' as const

/**
 * What a Studio keeps beside its chats, for every chat at once:
 * `usageLimits.*`, `usageLimitResumes.*`, `usage.report`, `usage.rows`
 * and `conversationImport.*`, with their streams.
 */
export const STUDIO_CHAT_STORES_CAPABILITY = 'chat-stores' as const

/** The web pages a Studio's machine publishes on the tailnet (`shares.list`). */
export const STUDIO_SHARES_CAPABILITY = 'shares' as const

/**
 * One pull request read in full, by its URL: its checks, reviews and files
 * (`pullRequests.detail`), and a page of one file's diff (`pullRequests.diff`).
 */
export const STUDIO_PULL_REQUEST_READS_CAPABILITY = 'pull-request-reads' as const

/**
 * A chat's "Create PR" on the Studio that holds the chat
 * (`pull-request-create.ts`): `pullRequests.createState`, `.draft`,
 * `.draftCancel`, `.push` and `.create`, each an owner's.
 */
export const STUDIO_PULL_REQUEST_CREATE_CAPABILITY = 'pull-request-create' as const

/**
 * The skills a Studio's agents are given: `skillSources.*`,
 * `skills.*`, `skillPlugins.*`, `workspaceSkills.list`, `installedSkills.*`,
 * `agentCapabilities.resolve`, and `agentSkills.attach`, with
 * `skillSources.updated`.
 */
export const STUDIO_AGENT_SKILLS_CAPABILITY = 'agent-skills' as const

/**
 * A Studio's scheduled agents (`schedules.ts`): `schedules.*` and the
 * `schedules.changed` stream. Offered where the Studio runs schedules.
 */
export const STUDIO_SCHEDULES_CAPABILITY = 'schedules' as const

/**
 * `schedules.create` and `schedules.update` take `attachments`: pictures and
 * files sent up first (`uploads.*`), which the Studio keeps with the schedule
 * and sends with each run. A Studio without it would drop them without a
 * word, so a client sends them only where this is advertised.
 */
export const STUDIO_SCHEDULE_ATTACHMENTS_CAPABILITY = 'schedule-attachments' as const

/**
 * The files on the Studio's machine by absolute path (`file-system.ts`):
 * `files.listDirectory`, `.readText`, `.writeText`, `.rename`, `.trash` and
 * the rest, with the `files.watchPath` stream. Every Studio's core serves it.
 */
export const STUDIO_FILE_SYSTEM_CAPABILITY = 'file-system' as const

/**
 * `files.saveDroppedImage` takes `uploadId`: a capture too large for one frame,
 * sent up first (`uploads.*`, `purpose: 'attachment'`). A Studio without it
 * refuses such a call, so a client sends one only where this is advertised.
 */
export const STUDIO_CAPTURE_UPLOADS_CAPABILITY = 'capture-uploads' as const

/**
 * Git on the Studio's machine (`git.ts`): `git.*`, `github.*` and
 * `versionControl.*`, with the checkout, changelist and clone streams. Every
 * Studio's core serves it.
 */
export const STUDIO_GIT_CAPABILITY = 'git' as const

/**
 * The worktrees Studio's agents run in (`worktrees.ts`): the worktree pool,
 * its dependency installs, Settings ▸ Worktrees' inventory and the agents'
 * worktree steps (`worktrees.*`, with the `worktrees.poolChanged` and
 * `worktrees.installChanged` streams), and deleting settled chats, whose
 * worktrees go back to that pool (`settledChats.*`). Every Studio's core
 * serves it.
 */
export const STUDIO_WORKTREES_CAPABILITY = 'worktrees' as const

/**
 * The desktop's own windows' workspace registry (`workspace-sync.ts`): the
 * mirror each window keeps of the workspaces and windows main records, its
 * changes, the one-time hydration from a window's own copy, the window's
 * backup of it, and the folders a chat without a project runs in. Owner-only:
 * a desktop's Studio serves it to its own windows.
 *
 * Renamed from `workspace-sync` when windows came to hold chats by view
 * (records lost their layout, a create's event its view): the shapes are not
 * additive, so a BuildDog on either side of the change does not follow the
 * other's registry, and nothing else it serves is refused.
 */
export const STUDIO_WORKSPACE_SYNC_CAPABILITY = 'workspace-sync-views' as const

/**
 * A chat's record beyond its rest and visit clock (`chat-lifecycle.ts`):
 * `conversation.markUnread`, `.snooze`, `.highlight`, `.setAutoSettle`,
 * `.setAutoCompact`, `.rename`, `.deletePlan`, `.delete` and
 * `.searchChats`. Offered where the Studio keeps its chats' records.
 */
export const STUDIO_CHAT_LIFECYCLE_CAPABILITY = 'chat-lifecycle' as const

/**
 * What a Studio is extended with beyond its modules (`extensions.ts`): the
 * marketplace and installing from it or from GitHub (`marketplace.*`),
 * Studio's own plugin in a workspace (`studioPlugin.status`), building an extension
 * (`extensionScaffold.*`), and the hosted sources feed
 * (`sourcesFeed.get`). Offered where the Studio holds them.
 */
export const STUDIO_EXTENSIONS_CAPABILITY = 'extensions' as const

/**
 * Who may reach this Studio's agents from this machine (`access.ts`): the
 * agents' gateway as it stands (`gateway.status`), the tokens its loopback
 * HTTP endpoint admits (`mcpHttp.*`), and the apps paired with its owner
 * socket (`localApps.*`, with the `localApps.changed` stream). Offered where
 * the Studio runs them, which every Studio does.
 */
export const STUDIO_ACCESS_CAPABILITY = 'access' as const

/**
 * The browsers paired with this Studio's web listener (`web-devices.ts`):
 * the list and its stream, removing one, and answering one that asks by
 * approval. Offered by a Studio that runs the web listener.
 */
export const STUDIO_WEB_DEVICES_CAPABILITY = 'web-devices' as const

/**
 * What a web tab asks of the Studio that served it (`web-tab.ts`): the folder
 * browser and previews of an agent's dev server. Offered by a Studio that runs
 * the web listener.
 */
export const STUDIO_WEB_TAB_CAPABILITY = 'web-tab' as const

/**
 * Who reaches this machine over the tailnet, and the machines it reaches
 * (`tailnet.ts`): its listener's devices, offers, requests and shared dev
 * servers (`tailnet.*`, with the `tailnet.changed` stream), and pairing with
 * another machine (`mesh.*`, with `mesh.changed`). Offered where the Studio
 * runs the gateway, which every Studio does.
 */
export const STUDIO_TAILNET_CAPABILITY = 'tailnet' as const

/**
 * The machines a desktop's own computer offers (`hosts.ts`): itself and its
 * WSL distributions, with how each one's Studio server stands
 * (`hosts.list`, with the `hosts.changed` stream). An owner's. Offered by a
 * desktop's Studio; a machine's own Studio (WSL, SSH) offers none.
 */
export const STUDIO_EXECUTION_HOSTS_CAPABILITY = 'execution-hosts' as const

/**
 * Files a chat's agent showed the person, read and saved from the chat
 * (`file-views.ts`): `fileViews.read` and `fileViews.write`, for the paths the
 * chat's own agent showed. Offered by a Studio whose core keeps the views.
 */
export const STUDIO_FILE_VIEWS_CAPABILITY = 'file-views' as const

/**
 * What a chat's editor shows (`file-views.ts`): `editorState.read`, the files
 * or the diff that the chat's agent last opened with `editor.open` or
 * `editor.open_diff`, and `fileViews.read` and `fileViews.write` for those
 * files. Offered beside `file-views`. A Studio before it opens them on the
 * desktop that runs it, by asking that desktop's windows.
 */
export const STUDIO_EDITOR_STATE_CAPABILITY = 'editor-state' as const

/**
 * The programs this machine's agents started that are still running, and
 * stopping one (`processes.list`, `processes.stop`): an owner's. Offered by a
 * Studio that can read its machine's processes and their environment (macOS
 * and Linux); a Studio on Windows offers it and answers the list as
 * unavailable there, in words a client shows.
 */
export const STUDIO_PROCESSES_CAPABILITY = 'processes' as const

/**
 * The pages open in a desktop's built-in browser, across its chats, and
 * closing one (`browserTabs.list`, `browserTabs.close`), by scope. Offered by
 * a desktop whose shell has the browser pane.
 */
export const STUDIO_BROWSER_TABS_CAPABILITY = 'browser-tabs' as const

/**
 * `conversation.create` takes `folder` in place of `workspaceId`: a new chat
 * in a folder on that machine no workspace there names yet, as New chat starts
 * one in a folder it browsed or typed. A client that is not an owner names only
 * a folder that Studio knows. Served with `conversation-create`.
 */
export const STUDIO_NEW_CHAT_FOLDER_CAPABILITY = 'new-chat-folder' as const

/**
 * `files.listFolders`: the folders inside a folder on that machine, each
 * marked when it is a git repository, with `~` read as the home folder. New
 * chat walks the machine's disk with it to find the folder a chat starts in.
 * It is held as a create in that folder is (`conversation:create`): an owner
 * names any folder, and any other client only one that Studio knows it may
 * change. Served with `file-system`.
 */
export const STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY = 'new-chat-folder-browse' as const

/**
 * `conversation.create` takes `container` (`{ place }`): the chat runs in a
 * fresh container of its own, made for it on this machine's Docker or on one
 * of its SSH machines, and its project is cloned into it from the project's
 * remote. The answer's `conversation.container` names the container's
 * machine and its server's environment id, since the chat lives there.
 * Offered by a desktop whose containers are on. A Studio before it would
 * drop the member and start the chat on its own disk, so a client asks only
 * one that lists it.
 */
export const STUDIO_CHAT_CONTAINERS_CAPABILITY = 'chat-containers' as const

/**
 * `conversation.containerSetup`: while a create that asked for a container is
 * being made, the steps that its making has taken so far, in words (getting
 * the image, installing the agent, starting the container, cloning the
 * project, starting the chat), so that the asking client can show them in the
 * chat as they happen. A client subscribes with the `commandId` that it then
 * sends with the create. Offered with `chat-containers`. A Studio before it
 * does not list it, and a client shows only that the chat is starting.
 */
export const STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY = 'chat-container-setup' as const

/**
 * `containerChats.list` (`environment-access.ts`): the chats of the chat
 * containers that this desktop made, each with the environment id of the
 * server in its container, read from the last time that container ran. A
 * paired device opens one at `/tailnet/v1/environments/<environmentId>/studio`
 * on this desktop's tailnet listener, which carries its socket to that
 * server. Offered by a desktop whose containers are on. A Studio before it
 * lists none, and a device shows none of its container chats.
 */
export const STUDIO_CONTAINER_CHAT_LIST_CAPABILITY = 'container-chat-list' as const

/**
 * Dog, the app's orchestrator (`dog.ts`): `dog.chat` finds the Studio's own
 * chat for Dog, or starts it the first time, so every window of the owner's
 * opens the same chat. An owner's. A Studio before it offers no Dog, and a
 * window shows no button for him there.
 */
export const STUDIO_DOG_CAPABILITY = 'dog' as const

/**
 * The person's long-lived agents (`residents.ts`): who they are, what they are
 * doing and the routines that wake them. An owner's. Offered by a desktop's
 * server, and by none that runs inside a container or on another machine.
 */
export const STUDIO_RESIDENTS_CAPABILITY = 'residents' as const

/**
 * The computer that the long-lived agents share (`resident-computer.ts`): their
 * chats, and the browser that a client watches and takes control of. Offered
 * only by the server in their container.
 */
export const STUDIO_RESIDENT_COMPUTER_CAPABILITY = 'resident-computer' as const

/**
 * `workspaces.list` marks Dog's own chat (`StudioWorkspace.dog`), so that a
 * client knows him by the mark and keeps his chat out of its lists of chats
 * and projects. A Studio before it marks nothing: a client there knows his
 * chat's thread by the folder it runs in, as it did, and lists it as the
 * ordinary chat that the Studio says it is.
 */
export const STUDIO_DOG_MARK_CAPABILITY = 'dog-mark' as const

/**
 * `conversation.create` takes `mode` (`plan` or `ask`): the mode every turn of
 * the new chat runs in, its first included, kept on the chat, as a create on
 * that machine's own window or gateway applies it. A Studio before it reads
 * the create without the member and would start the chat writable, so a
 * client sends a mode only to a Studio that says this, and refuses it
 * (`unsupported_mode`) otherwise. Served with `conversation-create`.
 */
export const STUDIO_NEW_CHAT_MODE_CAPABILITY = 'new-chat-mode' as const

/**
 * `conversation.settle` and `conversation.snooze` take `seen`: the chat's rest,
 * sleep and activity clock as the asking row drew them (`StudioChatSeen`, which
 * `workspaces.list` rows and `conversation.list` threads carry as `activityAt`
 * beside their `settledAt` and `snoozedUntil`). The Studio refuses the change
 * `conflict` when the chat has moved on since: someone else settled, woke or
 * snoozed it, or something happened in it the person did not see. A settle may
 * also carry `lastInputAt`, the person's last keystroke in the chat's
 * terminals as the asking window knows it. Served with `chat-lifecycle`; a
 * Studio before it does not list it, and a client sends neither to it, so the
 * change is decided on the chat as it stands there.
 */
export const STUDIO_CHAT_REST_SEEN_CAPABILITY = 'chat-rest-seen' as const

/**
 * A command method that drives a chat (`conversation.send` and the rest
 * `STUDIO_COMMAND_METHODS` names) and `conversation.create` take `limit`: the
 * loosest permission preset the caller may drive a chat at, such as the
 * preset of the agent another machine calls for. The Studio holds the call to
 * the narrower of that and the connection's own ceiling, and checks it again
 * as the command runs, so a preset raised in between is refused. A Studio
 * before it reads the call without the member and would carry it out under
 * the connection's ceiling alone, so a client sends `limit` only to a Studio
 * that says this, and refuses the call (`ceiling_exceeded`) otherwise.
 */
export const STUDIO_CALLER_LIMIT_CAPABILITY = 'caller-limit' as const

/**
 * `conversation.move` (`chat-lifecycle.ts`): move a chat to another folder on
 * the Studio's machine, and so to the project that folder is in, as a chat's
 * agent does with `conversation.change_project`. The row menu's Move to
 * project. Offered beside `chat-lifecycle` where the Studio can move its
 * chats; a client does not offer the row to a Studio that does not say it.
 */
export const STUDIO_CHAT_MOVE_CAPABILITY = 'chat-move' as const

/**
 * `conversation.regenerateTitle` (`chat-lifecycle.ts`): a model on the
 * Studio's machine names the chat again from its first message. The row
 * menu's Regenerate title. Offered beside `chat-lifecycle` where the Studio
 * can write titles; a client does not offer the row to one that does not say
 * it.
 */
export const STUDIO_CHAT_REGENERATE_TITLE_CAPABILITY = 'chat-regenerate-title' as const

/**
 * A project's knowledge base on this Studio's machine (`knowledgeBase.*`):
 * read it with the choices to set it from (folders already used, the MCP
 * servers installed there, the GitHub repositories its account reaches), and
 * set or remove it. It is the same setting the launch settings keep in
 * `projectKnowledgeRoots`, so every chat that starts there in the project is
 * told where it is. A Studio before it does not list it, and a client offers
 * no knowledge base for a chat there, saying why.
 */
export const STUDIO_KNOWLEDGE_BASE_CAPABILITY = 'knowledge-base' as const

/**
 * What a project's New chat remembers on this Studio's machine
 * (`newChatMemory.*`): where its Worktree switch was last left, read when a
 * new chat there opens and written when the person turns the switch. Kept in
 * the launch settings (`projectNewChatWorktree`), so every client opens a new
 * chat in the project with the switch in the same place. A Studio before it
 * does not list it, and a client opens the switch on there, as every new chat
 * did before, and keeps no memory of it.
 */
export const STUDIO_NEW_CHAT_MEMORY_CAPABILITY = 'new-chat-memory' as const

/**
 * Keeping what the agents on a person's machines are set up with the same on
 * each of them (`agentSync.*`). It began with each runtime's instructions file
 * (`CLAUDE.md`, `AGENTS.md`) as one item; an item names its kind, and a reader
 * skips a kind it does not know. A paired machine reads another's versions and
 * instructions files on `workspaces:read`; only an owner turns it on, and every
 * machine writes only its own files. Offered by a desktop's BuildDog. A
 * BuildDog before it does not list it, and a machine that does skips it when
 * it asks its paired machines what they have.
 */
export const STUDIO_AGENT_SYNC_CAPABILITY = 'agent-sync' as const

/**
 * Agent sync carries each runtime's whole setup as one item (`setup:<runtime>`,
 * 2026-12-13): its version is taken over the files in the runtime's BuildDog
 * folder, and `agentSync.readSetup` reads all of them in one step, each in
 * base64, so a skill's files need not be text. Only an owner's connection
 * reads a setup, since it holds the keys of MCP servers and hooks that run
 * commands. Offered beside `agent-sync`. A machine syncs setups only with a
 * machine that says it, and with one that does not it keeps the single
 * instructions files (`instructions:<runtime>`) as before, with that machine
 * alone.
 */
export const STUDIO_AGENT_SYNC_SETUPS_CAPABILITY = 'agent-sync-setups' as const

/**
 * The push `agentSync.taken` (2026-12-14): each time that sync takes a newer
 * setup or instructions file from a paired machine and that changes files
 * here, it names the machine and the files, so that this machine's window can
 * say so and open them. The owner's, as the rest of sync's state is. Offered
 * beside `agent-sync`. A BuildDog before it does not list it, and a window
 * says nothing when a take changes files there.
 */
export const STUDIO_AGENT_SYNC_TAKEN_CAPABILITY = 'agent-sync-taken' as const

/**
 * The person settles a setup that sync will not settle alone
 * (`agentSync.settle`, `agentSync.compare` and `AgentSyncPeerState.waiting`,
 * 2026-12-19): two
 * machines that first meet with different setups, or a setup that both
 * changed apart. Each machine keeps its own until the person keeps one side,
 * and the side that loses is kept in `agent-sync-replaced`. Offered beside
 * `agent-sync`. A BuildDog before it does not list it, settles such a setup
 * by time as it did, and keeps what it loses in the same way; a window shows
 * no choice for it.
 */
export const STUDIO_AGENT_SYNC_SETTLE_CAPABILITY = 'agent-sync-settle' as const

/**
 * Which setup the agents that a machine's BuildDog starts read
 * (`agentSync.setup`, `agentSync.setSetup` and the push
 * `agentSync.setupChanged`): BuildDog's own folder for each runtime, or the
 * person's global folders, which their terminal uses too. It is a setting of
 * the machine, so a window or a phone can read and change a paired machine's
 * choice. Anyone who reads the workspaces there reads it, and only the owner's
 * connections change it. A machine in global mode is not part of sync.
 * Offered by a desktop's BuildDog. A BuildDog before it does not list it, and
 * a client shows that machine as using BuildDog's own setup, which is all
 * that it can use.
 */
export const STUDIO_AGENT_SYNC_SETUP_CAPABILITY = 'agent-sync-setup' as const

/**
 * The one-time import of the person's existing agent setup into BuildDog's
 * own folders, for the first-run setup of a new install
 * (`agentSync.importOffer`, `agentSync.import`). The offer lists what each
 * runtime's global folder holds, and the import copies the runtimes that the
 * person picked, once: after the first answer, which may pick none, there is
 * no import again. An upgrade imports by itself, with no screen, and answers
 * the offer as done. Both are the owner's. A BuildDog before it does not list
 * it, and has no import to offer.
 */
export const STUDIO_AGENT_SETUP_IMPORT_CAPABILITY = 'agent-setup-import' as const

/**
 * `conversationImport.scan` lists the saved sessions of every agent whose
 * sessions this BuildDog can read and resume (Claude Code, Codex, OpenCode
 * and Grok), each with its size on disk (`size`), and an import copies each
 * session into BuildDog's own folder for its agent before the chat is made. A
 * BuildDog before it lists only Claude Code and Codex, with no sizes.
 */
export const STUDIO_CONVERSATION_IMPORT_EVERY_AGENT_CAPABILITY = 'conversation-import-every-agent' as const

/**
 * A chat's container takes the agents' setup of the desktop that started it
 * (`agentSync.receiveSetups`, 2026-12-14). The desktop stages each runtime's
 * setup as one JSON upload (`uploads.begin` with `purpose: 'file'`), and the
 * container's server writes it into the folders that its agents read, which
 * are in its own home, or in an older container in the volume of sign-ins that
 * it shares with the others on its Docker host. Logins stay as they are. Only the owner's connection
 * sends it, and only a server in a container that BuildDog made offers it. A
 * server before it does not list it, and its container keeps the setup that
 * it already holds.
 */
export const STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY = 'container-agent-setups' as const

/**
 * `localServers.share`: publish a server that one of the BuildDog's chats
 * linked, and that listens on that machine's loopback only, on the tailnet
 * through Tailscale Serve, and answer its https link. Named by the chat and
 * the server's id, never by a port, so it reaches only what a chat linked; a
 * port already shared is answered with its link and not shared again.
 * Reached by `conversation:operate`, a paired device's included: a
 * connection that drives the chat could already ask its agent to publish
 * the server. Offered by a
 * BuildDog that has both its local servers and its tailnet shares. A
 * BuildDog before it does not list it, and a client says the server opens
 * only on that machine.
 */
export const STUDIO_LOCAL_SERVER_SHARE_CAPABILITY = 'local-server-share' as const

/**
 * The places that the owner's machines share (`places.list`, the
 * `places.changed` push): every SSH machine, WSL distribution, container and
 * paired machine that a machine knows, by its environment id, with how it is
 * reached and the machine that added it, and the lists that it learned from
 * the owner's other machines. Only the owner's own connection is answered
 * with them; any other client is answered with an empty list. Offered by a
 * desktop's BuildDog. A BuildDog before it does not list it, and a machine
 * that does skips it when it asks its paired machines what they know.
 */
export const STUDIO_SHARED_PLACES_CAPABILITY = 'shared-places' as const

/**
 * The name, kind and colour that the owner gave each machine, kept the same
 * on all of the owner's desktops (`machineMarks.list`, `machineMarks.offer`,
 * 2026-12-14). Each desktop keeps the time of the last change to each
 * machine's mark, and the later change wins. A desktop names itself by its
 * short host name on the wire (`tailnet:<name>`), and reads that id as
 * itself. Only the owner's own connections are answered. Offered by a
 * desktop's BuildDog. A BuildDog before it does not list it, and a desktop
 * that does skips it when it asks its paired machines.
 */
export const STUDIO_MACHINE_MARKS_SYNC_CAPABILITY = 'machine-marks-sync' as const

/**
 * The chat layouts that the owner saved as templates, kept the same on all of
 * the owner's desktops (`layoutTemplates.list`, `layoutTemplates.offer`,
 * 2026-12-21). Each desktop keeps the time of the last change to each
 * template, a delete included, and the later change wins. Only the owner's
 * own connections are answered. Offered by a desktop's BuildDog. A BuildDog
 * before it does not list it, and a desktop that does skips it when it asks
 * its paired machines.
 */
export const STUDIO_LAYOUT_TEMPLATES_SYNC_CAPABILITY = 'layout-templates-sync' as const

/**
 * The agents that the person added themselves on this machine
 * (`customAgents.list`, `customAgents.save`, `customAgents.remove`,
 * 2026-12-22). Only an owner's connection is answered. A client needs it to
 * edit them, not to run them: `cliRuntimes.list` and `providers.list` name
 * them as they name any other agent.
 */
export const STUDIO_CUSTOM_AGENTS_CAPABILITY = 'custom-agents' as const

/**
 * Agents of the public ACP registry can be installed on this machine
 * (`customAgents.registry`, `customAgents.install`, 2026-12-23). Only an
 * owner's connection is answered. A client that does not find it offers the
 * form for a command alone.
 */
export const STUDIO_AGENT_REGISTRY_CAPABILITY = 'agent-registry' as const

/**
 * The person's MCP servers can be added and changed here with values that are
 * kept sealed (`mcpServers.save`, 2026-12-23). Only an owner's connection is
 * answered. A client that does not find it offers no form.
 */
export const STUDIO_MCP_SERVER_FORM_CAPABILITY = 'mcp-server-form' as const

/**
 * This Studio turns a recording into text with a speech provider that one of
 * its extensions contributes (`speech.ts`): `speech.status`, the
 * `speech.changed` push and `speech.transcribe`, and `uploads.begin` takes
 * `purpose: 'audio'` for the recording, a WAV file of 16 kHz, mono, 16-bit
 * PCM. Offered where the Studio runs an extension kernel and stages uploads,
 * whether or not a provider is installed: `speech.status` says which there
 * are. A Studio before it has no dictation, and a client shows no microphone
 * for it.
 */
export const STUDIO_SPEECH_CAPABILITY = 'speech' as const

/**
 * Every Studio capability this version of the package knows, in the order
 * they shipped. A Studio advertises the ones it serves; a client reads a name
 * it does not know as a feature it does not use.
 */
export const STUDIO_CAPABILITIES = [
  STUDIO_CONVERSATIONS_CAPABILITY,
  STUDIO_CONVERSATION_CREATE_CAPABILITY,
  STUDIO_LOCAL_PAIRING_CAPABILITY,
  STUDIO_CONVERSATION_FOLDERS_CAPABILITY,
  STUDIO_SESSIONS_CAPABILITY,
  STUDIO_CONVERSATION_FILES_CAPABILITY,
  STUDIO_CHECKPOINTS_CAPABILITY,
  STUDIO_COMMANDS_CAPABILITY,
  STUDIO_PROVIDERS_CAPABILITY,
  STUDIO_FILES_CAPABILITY,
  STUDIO_WORKSPACES_CAPABILITY,
  STUDIO_CLIENT_TOOLS_CAPABILITY,
  STUDIO_PULL_REQUESTS_CAPABILITY,
  STUDIO_PULL_REQUEST_TOOL_CALLS_CAPABILITY,
  STUDIO_PULL_REQUEST_LINK_CAPABILITY,
  STUDIO_LOCAL_SERVERS_CAPABILITY,
  STUDIO_SESSION_FILES_CAPABILITY,
  STUDIO_SESSION_FILE_UPLOADS_CAPABILITY,
  STUDIO_PULL_REQUEST_WATCH_CAPABILITY,
  STUDIO_HANDOFF_CAPABILITY,
  STUDIO_SESSION_CONTROLS_CAPABILITY,
  STUDIO_TERMINAL_HANDOFF_CAPABILITY,
  STUDIO_HISTORY_CAPABILITY,
  STUDIO_APPROVAL_RULES_CAPABILITY,
  STUDIO_PROVIDER_SETTINGS_CAPABILITY,
  STUDIO_UPDATE_SESSION_CAPABILITY,
  STUDIO_EXTENSION_HOST_CAPABILITY,
  STUDIO_TERMINALS_CAPABILITY,
  STUDIO_AGENT_RUNTIMES_CAPABILITY,
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_AGENT_SETUP_CAPABILITY,
  STUDIO_ENVIRONMENT_READINESS_CAPABILITY,
  STUDIO_WINDOW_TICKETS_CAPABILITY,
  STUDIO_DEVICE_TICKETS_CAPABILITY,
  STUDIO_ENVIRONMENT_WORK_CAPABILITY,
  STUDIO_ENVIRONMENT_LAUNCH_TOKENS_CAPABILITY,
  STUDIO_ENVIRONMENT_TERMINAL_HOST_CAPABILITY,
  STUDIO_ENVIRONMENT_MACHINE_CAPABILITY,
  STUDIO_PROVIDER_SIGN_IN_FLOW_CAPABILITY,
  STUDIO_CHAT_STORES_CAPABILITY,
  STUDIO_AGENT_SKILLS_CAPABILITY,
  STUDIO_SCHEDULES_CAPABILITY,
  STUDIO_SCHEDULE_ATTACHMENTS_CAPABILITY,
  STUDIO_FILE_SYSTEM_CAPABILITY,
  STUDIO_SHARES_CAPABILITY,
  STUDIO_PULL_REQUEST_READS_CAPABILITY,
  STUDIO_PULL_REQUEST_CREATE_CAPABILITY,
  STUDIO_GIT_CAPABILITY,
  STUDIO_WORKTREES_CAPABILITY,
  STUDIO_CHAT_LIFECYCLE_CAPABILITY,
  STUDIO_CHAT_ROWS_CAPABILITY,
  STUDIO_CHAT_EXPORT_CAPABILITY,
  STUDIO_EXTENSIONS_CAPABILITY,
  STUDIO_ACCESS_CAPABILITY,
  STUDIO_WORKSPACE_SYNC_CAPABILITY,
  STUDIO_WEB_DEVICES_CAPABILITY,
  STUDIO_TAILNET_CAPABILITY,
  STUDIO_EXECUTION_HOSTS_CAPABILITY,
  STUDIO_EXTENSION_FRAMES_CAPABILITY,
  STUDIO_FILE_VIEWS_CAPABILITY,
  STUDIO_EXTENSION_EDITORS_CAPABILITY,
  STUDIO_SURFACE_PANELS_CAPABILITY,
  STUDIO_SURFACE_SECRETS_CAPABILITY,
  STUDIO_AGENT_SURFACES_CAPABILITY,
  STUDIO_AGENT_SECRETS_CAPABILITY,
  STUDIO_PROCESSES_CAPABILITY,
  STUDIO_BROWSER_TABS_CAPABILITY,
  STUDIO_NEW_CHAT_FOLDER_CAPABILITY,
  STUDIO_WEB_TAB_CAPABILITY,
  STUDIO_NEW_CHAT_MODE_CAPABILITY,
  STUDIO_CHAT_REST_SEEN_CAPABILITY,
  STUDIO_CALLER_LIMIT_CAPABILITY,
  STUDIO_CHAT_MOVE_CAPABILITY,
  STUDIO_CHAT_REGENERATE_TITLE_CAPABILITY,
  STUDIO_KNOWLEDGE_BASE_CAPABILITY,
  STUDIO_NEW_CHAT_MEMORY_CAPABILITY,
  STUDIO_AGENT_SYNC_CAPABILITY,
  STUDIO_LOCAL_SERVER_SHARE_CAPABILITY,
  STUDIO_NEW_CHAT_FOLDER_BROWSE_CAPABILITY,
  STUDIO_CHAT_CONTAINERS_CAPABILITY,
  STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY,
  STUDIO_CONTAINER_CHAT_LIST_CAPABILITY,
  STUDIO_DOG_CAPABILITY,
  STUDIO_EXTENSION_UPLOAD_CAPABILITY,
  STUDIO_DOG_MARK_CAPABILITY,
  STUDIO_SHARED_PLACES_CAPABILITY,
  STUDIO_EDITOR_STATE_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
  STUDIO_AGENT_SYNC_SETUPS_CAPABILITY,
  STUDIO_AGENT_SETUP_IMPORT_CAPABILITY,
  STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY,
  STUDIO_CONVERSATION_IMPORT_EVERY_AGENT_CAPABILITY,
  STUDIO_MACHINE_MARKS_SYNC_CAPABILITY,
  STUDIO_AGENT_SYNC_TAKEN_CAPABILITY,
  STUDIO_SPEECH_CAPABILITY,
  STUDIO_AGENT_SYNC_SETTLE_CAPABILITY,
  STUDIO_LAYOUT_TEMPLATES_SYNC_CAPABILITY,
  STUDIO_CUSTOM_AGENTS_CAPABILITY,
  STUDIO_AGENT_REGISTRY_CAPABILITY,
  STUDIO_MCP_SERVER_FORM_CAPABILITY,
  STUDIO_RESIDENTS_CAPABILITY,
  STUDIO_RESIDENT_COMPUTER_CAPABILITY,
  STUDIO_CAPTURE_UPLOADS_CAPABILITY,
] as const

/**
 * The capabilities a Studio serves only with the chat surface beside the
 * conversation contract, in `STUDIO_CAPABILITIES` order. A Studio that has no chat
 * surface (a test double, a future headless build without one) leaves them out.
 */
export const STUDIO_CHAT_CAPABILITIES = [
  STUDIO_CONVERSATION_FOLDERS_CAPABILITY,
  STUDIO_SESSIONS_CAPABILITY,
  STUDIO_CONVERSATION_FILES_CAPABILITY,
  STUDIO_CHECKPOINTS_CAPABILITY,
  STUDIO_COMMANDS_CAPABILITY,
  STUDIO_PROVIDERS_CAPABILITY,
  STUDIO_SESSION_FILES_CAPABILITY,
  STUDIO_SESSION_FILE_UPLOADS_CAPABILITY,
  STUDIO_HANDOFF_CAPABILITY,
  STUDIO_SESSION_CONTROLS_CAPABILITY,
  STUDIO_TERMINAL_HANDOFF_CAPABILITY,
  STUDIO_HISTORY_CAPABILITY,
  STUDIO_APPROVAL_RULES_CAPABILITY,
  STUDIO_PROVIDER_SETTINGS_CAPABILITY,
  STUDIO_CHAT_EXPORT_CAPABILITY,
] as const

export type StudioCapability = (typeof STUDIO_CAPABILITIES)[number]

/** Whether a peer serves a capability. A peer that listed none serves none. */
export function studioPeerSupports(
  capabilities: readonly string[] | null | undefined,
  capability: StudioCapability,
): boolean {
  return Array.isArray(capabilities) && capabilities.includes(capability)
}

/**
 * How a client stands with a Studio, from the client's side:
 *
 *   - `compatible`: each serves the other's version.
 *   - `client-outdated`: the Studio needs a newer protocol than the client
 *     speaks. The client is updated.
 *   - `server-outdated`: the Studio speaks only versions older than the
 *     client still serves. The Studio is updated.
 *   - `unknown`: the client has not heard the Studio's versions.
 */
export type StudioCompatibility = 'compatible' | 'client-outdated' | 'server-outdated' | 'unknown'

/** The protocol versions one end speaks: the newest, and the oldest it still serves. */
export type StudioProtocolWindow = { protocolVersion: number; minProtocolVersion: number }

/** This build's window. */
export const STUDIO_PROTOCOL_WINDOW: StudioProtocolWindow = Object.freeze({
  protocolVersion: STUDIO_PROTOCOL_VERSION,
  minProtocolVersion: STUDIO_PROTOCOL_MIN_SUPPORTED,
})

/**
 * How `client` stands with `server`, by their windows; `unknown` for a
 * server that has not said. Each must serve the other's newest version or
 * something above its oldest: the one rule `checkStudioProtocolVersion`
 * applies at the handshake.
 */
export function studioCompatibility(
  server: StudioProtocolWindow | null | undefined,
  client: StudioProtocolWindow = STUDIO_PROTOCOL_WINDOW,
): StudioCompatibility {
  if (!server) return 'unknown'
  if (server.protocolVersion < client.minProtocolVersion) return 'server-outdated'
  if (server.minProtocolVersion > client.protocolVersion) return 'client-outdated'
  return 'compatible'
}

/**
 * Whether two ends can talk: each must serve the other's version. Both then
 * speak the lower of the two current versions. The refusal names both numbers
 * and which side to update.
 */
export function checkStudioProtocolVersion(
  peerVersion: number,
  peerMinVersion: number = peerVersion,
): { ok: true; version: number } | { ok: false; message: string } {
  // The peer as the server, this end as the client: `server-outdated` is the peer behind.
  switch (studioCompatibility({ protocolVersion: peerVersion, minProtocolVersion: peerMinVersion })) {
    case 'server-outdated':
      return {
        ok: false,
        message: `The other end speaks BuildDog protocol ${peerVersion}, and this one needs ${STUDIO_PROTOCOL_MIN_SUPPORTED} or newer. Update the other end.`,
      }
    case 'client-outdated':
      return {
        ok: false,
        message: `The other end needs BuildDog protocol ${peerMinVersion} or newer, and this one speaks ${STUDIO_PROTOCOL_VERSION}. Update this end.`,
      }
    default:
      return { ok: true, version: Math.min(peerVersion, STUDIO_PROTOCOL_VERSION) }
  }
}
