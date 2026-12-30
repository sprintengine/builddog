# Changelog

## Unreleased

### Changed (the package's name)

- The package is published as `@builddog/conversation-protocol`. Before BuildDog it was
  named `@sprintengine/conversation-protocol`, a name it was never published under, so
  nothing outside this repository depended on it. Change the dependency in
  `package.json` and every import; nothing else changes. The other BuildDog
  packages that it depends on are named under `@builddog` too.

### Fixed

- `summarizeToolGroup` counts a call to a server's tool and one to any other tool
  together, so a run says "Called 2 tools" and never "Called 1 tool and called 1
  tool". `countToolKinds` is the count that it reads.

### Added

- **A sub-agent whose chat is on another machine.** `elsewhere` on a sub-agent's
  row names the machine and the chat there (`ConversationSubagentPlace`). The
  rest of the row is what the project's server last heard. A reader built before
  it ignores the member, and would look for the chat on the parent's machine.
- **A sub-agent that is `queued`.** One more value of a sub-agent's `status`: its
  chat is a project's, as many as may run at once are running, and it starts by
  itself when its turn comes. Its chat has no session yet, or takes its next task
  only then.
- **`subagent_answered`.** An event in a chat that says what one of its
  sub-agents asked and what the person answered, so that the chat keeps the
  question it showed while it waited. A reader built before it skips the event.
- **What a sub-agent is at.** Four optional members of a sub-agent's row: `tasks`
  (how far down its own task list it is, and the step it is on), `waitingFor`
  (what it asks the person, in a line), `branch` (of a worktree cut for it) and
  `pullRequests`. A session's summary carries `tasks` and `waitingFor` too. A
  reader built before them ignores them.
- **`trimMessageText`.** A message without the blank lines around it, and with the
  indentation of its first line where more lines follow, so that pasted code keeps
  its shape. The desktop and the phone trim every message with it.
- **A chat that moves to another machine.** The event `chat_transferred` says that
  a chat is moving, has moved, or stayed after all, and `readConversationTransfer`
  reads it. A handoff carries `fromMachine` when the chat came from another
  machine, and a message's origin can be `chat-transfer`. A reader built before
  them ignores all three.
- **`drafting` on a `tool_started`.** The agent is still writing the call, a long
  file or command above all: nothing has run, and the input is absent or only
  names the file or the command. The same call is reported again without it once
  it is whole. A reader built before it shows a running step.
- **`withdraws` on a `content_delta`.** Text at the reply's end that the event
  takes back before it adds its own: a request died part way, and the next
  attempt writes the reply again. `replyTextAfter` reads both. A reader built
  before it ignores the member and shows the first part twice, as every reader
  did.
- **`agentNotTold` on a `tool_output`.** The name of an agent that finished in the
  background and whose provider does not tell the chat's own agent. The desktop
  sends the chat an `agent-notice` with the result. A reader built before it
  ignores the member.
- **The effort levels of a model.** A listed model carries `effortLevels`, the
  levels that it lists, cheapest first, and a thread's
  `capabilities.reasoningEfforts` are now the ones that its own model runs, so
  they can hold `max`, `ultra` and `persistent`. A level that the chat's model
  lacks runs at the nearest cheaper one that it has, and `reasoningEffort` names
  that one. A reader built before it ignores the member.
- **The faster speed of a model.** `conversation-fast-mode` lets a device turn it
  on for a chat. A listed model that has one carries `fastMode`, and
  `defaultModel` on a thread's `models` says the same of the CLI's own default. A
  thread that runs at it carries `fast`, and `setFastMode` with `on` changes it
  from the next turn. It can cost more, so it is off until a person turns it on.
  A reader built before it ignores the members, and a desktop built before it
  runs every chat at the standard speed.
- **A chat can move to another agent.** `setModel` takes `cli`, another agent of
  the desktop's `cliRuntimes.list`, with one of that agent's models, where the
  desktop advertises `conversation-agent-switch`. The transcript stays one chat,
  and the `context_handed_off` that records the move carries `from`, the agent
  that the chat left. A desktop built before it drops `cli` and reads the command
  as a change of model, so a client sends it only where it is advertised. A reader
  built before it draws the move as a handoff.

- **`terminalSignIn` on an `AgentFailure`.** It is `true` on a failed sign-in of
  an agent that the person added, when a terminal on its machine can be opened
  to sign in to it. A reader built before it ignores the member.

- **`sign-in` among the MCP server actions, and `callbackUrl`.** A desktop that
  can sign in to a chat's MCP server from a device lists `sign-in` in
  `capabilities.mcpServerActions`. The command answers `authUrl`, and
  `takesCallbackUrl` where the address that the device's browser ended on can
  be sent back as `callbackUrl` to finish it. A reader built before it drops
  `sign-in` from the list, and a desktop built before it never lists it.
- **A message can decline the request that the agent waits on.** A `send` with
  `steer` takes `declines`, the `requestId` of a permission or a plan. The
  desktop declines it and gives the agent the words: with the refusal where the
  agent takes a reason, else in the turn, else as the next message.
  `CONVERSATION_DECLINE_SENDS_CAPABILITY` (`conversation-decline-sends`) names a
  desktop that takes it. A desktop without it drops the member, so the request
  goes on waiting and the message is held: offer the send only with the
  capability.
- **`cancelled` on an `approval_resolved`.** It is `true` where the request's
  turn, or a turn that went on from it, ended with nobody having answered.
  `approved` is `false` beside it, which is what a reader built before it reads.
- **One queued message can be sent now or moved.** `sendQueuedNow` with a
  `queuedId` sends a message that the desktop holds ahead of the others: into
  the running turn where the provider takes one, else in place of it.
  `moveQueued` puts one before `beforeId`, or last without it. Both go with
  `conversation-queued-sends`. A desktop now sends each held message as a turn
  of its own, in the order of the `queued` frame, where it used to join them.
- **A person's Stop holds the queue.** `interrupt` leaves the messages that the
  desktop holds in place, each with `onHold` in the `queued` frame. `resumeQueued`
  lets them go on, and so does the person's next message, which goes first. A
  reader built before it ignores the member and has nothing to change.
- **`command` on a `ConversationQueuedMessage`**: the message opens with a slash
  command, so it is never sent into a running turn. A reader built before it
  ignores the member.
- **`untilTurnEnds` on a refused `ConversationSessionActionResult`**: a `busy`
  that lasts as long as the turn does, given to a slash command that was sent to
  go into the turn, and to any message sent into the turn of an agent that takes
  none. A reader built before it asks again, as for any `busy`.
- **`declines` beside `queue` on a `send`**: the words that declined a request,
  held ahead of the messages that already wait. A reader built before it holds
  them behind those.
- **`toolUseId` on a `ConversationBackgroundTask`.** It names the step whose row
  stays open until the work ends, for a provider whose background command is the
  step that started it. A reader built before it ignores the member.
- **`blocking` on an `approval_requested`.** It is `false` on a question that
  the agent does not wait for: the agent works on, and the question stays open
  after its turn has completed. It is answered as any question is, and the
  desktop passes the answer to the agent as a message. A reader built before it
  shows the question as one that the turn waits on.
- **`scheduled`, a kind of `ConversationBackgroundTask`**: a run that the agent
  set for later in its own process, with `nextRunAt` where the provider says
  when. A reader built before it leaves the entry out.
- **`sessionLost` on a `context_handed_off`**: nobody asked for the handoff. The
  provider session was gone from the machine when a message came for it, and
  `turnId` names that message's turn. A reader built before it draws the
  handoff it knows.
- **`onConversationBranch` on a listed chat's pull request.** It is present when
  the pull request is from the branch that the chat's checkout is on now. A
  chat keeps the pull requests that it opened on a branch it has since left,
  and only one from its current branch says that the branch's work is in
  review or has landed. A reader built before it ignores the member.
- **A failure kind for a model that cannot be used.** `model_unavailable` is a
  turn that failed because the model that the chat asked for does not exist or
  the account cannot use it. A reader built before it reads it as `unknown`.
- **A notice for a chat that a restart stopped.** `ConversationUsageLimitNotice`
  has an optional `reason`. `restart` is a chat that was working when its
  desktop last stopped or crashed, which the desktop sends on at `resumeAt`;
  such a notice has `provider: null` and names no limit. `provider` is
  therefore `string | null`, and `parseConversationUsageLimitNotice` reads a
  null provider only beside `reason: 'restart'`. A reader built before it
  drops such a notice, as it drops any that it cannot read.
- **`failure` on a `ConversationSubagent`**: the kind of failure that ended a
  sub-agent, as an `AgentFailure`, beside the words in `error`. `auth_expired`
  is one whose CLI is not signed in, which the desktop carries on with once a
  sign-in that names the sub-agent has finished. A reader built before it
  ignores the member.
- **`resumeAt` on a `ConversationSubagent`**: when the desktop resumes a
  sub-agent that a usage limit stopped, while that resume is scheduled. A
  reader built before it ignores the member.
- **A quote can come from a page in the browser pane.**
  `CONVERSATION_BROWSER_QUOTES_CAPABILITY` (`conversation-browser-quotes`)
  names a desktop that reads a quote's token carrying the web page it was taken
  from, and the element when one was picked, and sets them out for its agent.
  A client writes such a token only where the desktop lists this and
  `conversation-quote-tokens`. No frame changed; a reader built before it
  reads the token's passage and comment as before.
- **`pluginArtwork` on a skill's `ConversationWireSlashCommand`**: for a
  skill that ships inside a plugin, that plugin's glyph (`icon`) or https
  picture (`logo`), as a `ConversationSkillArtwork`, which the skill wears in
  every list. `parseConversationCommandsAnswer` keeps it only on a skill and
  only what passes the checks. A reader built before it ignores the member.
- **`skillArtwork`**: the checks a plugin's artwork passes on every client
  (`pluginIconGlyph`, `pluginLogoUrl`, `glyphGraphemeCount`,
  `MAX_PLUGIN_ICON_CODE_POINTS`, `MAX_PLUGIN_ICON_GRAPHEMES`),
  `readConversationSkillArtwork`, and `pickConversationSkillArtwork`, which
  says what a skill's mark draws: the glyph, else the picture, else nothing.
- **`workflow_updated`**: where a workflow the session's agent ran stands
  (payload: `ConversationWorkflow`, with `ConversationWorkflowAgent` and
  `ConversationWorkflowPhase`): its phases, its agents with their states
  (`queued`, `running`, `done`, `failed`, `cancelled`, `skipped`), each
  agent's lane id, latest step and result preview, as the runtime reported
  them. Each event carries the whole workflow. A reader built before it skips
  the event.
- **`knowledge` on `ConversationToolStartedPayload`**: the machine that runs
  a chat marks a step that used the chat's knowledge base, a read of files
  inside its folder (`{ kind: 'read', files }`, each file absolute and where
  it is in the knowledge base) or a call to its MCP server
  (`{ kind: 'search' }`). `classifyKnowledgeStep` makes the mark,
  `readKnowledgeStep` reads it back, and `knowledgeSearchQuestion` and
  `knowledgeSearchSources` read a search's question and the sources it
  returned. A reader built before it draws the step as any other.
- **`files` on a reading command's `CommandLabel`**: every file a `cat`,
  `sed -n`, `head` or the like reads, as written. **`commandReadFiles`**
  gives them only when reading is all the command does: no command after
  `&&`, `;` or a newline, no pipe into anything but another reader, and no
  output written anywhere but `/dev/null`.
- **`models` on `ConversationCapabilities`**: the models a chat's agent
  itself offers (an ACP agent's model option), by the id it switches to, as
  its session last reported them. Present, a picker lists these and nothing
  else. A session reports a new list as `session_updated` with
  `capabilities.models`. A reader built before it ignores the member and
  lists the CLI's catalog.
- **`agentCommands` on `ConversationCapabilities` and a listed thread's
  capabilities**: the chat's agent runs the commands it advertises as prompt
  text (an ACP agent), so its own `/model` is sent to it rather than answered
  by the client. A reader built before it keeps its own `/model`.
- **`parseConversationWireModelOptions`**: the row checks of
  `parseConversationWireModels`, for a model list read on its own.
- **`agent-compact`**, a `ConversationStudioMessageReason`: the `/compact`
  Studio sends once a chat's own agent asked for its chat to be compacted at
  the end of its turn. `isStudioCompactionReason` reads it and `auto-compact`
  alike. A reader built before it takes the message for Studio's with no
  reason, as for any reason it does not know.
- **`round` and `roundStartedAt` on a `ConversationSubagent`**: a sub-agent
  its parent gave another task in the same session (`subagent.resume`) says
  which round it is on (2 for the first resume) and when that round was sent;
  its `status` and `endedAt` are that round's. Both are absent for a sub-agent
  on its first task. A reader built before them drops them and draws the row
  as it did, timing the round from the task's start; a desktop built before
  them never resumes one.

## 0.3.0

The lane is gone: every client follows and drives a chat on the Studio
protocol, and this package keeps the contract that protocol carries. Nothing
outside this repository uses what is removed.

### Removed (the lane's own frames and capabilities)

- **Client frames other than `command`.** `ConversationClientFrame` is a
  command alone; `parseConversationClientFrame` no longer reads `subscribe`,
  `list`, `loadEarlier`, `getToolDetail`, `getEvent` or `getTurnDiff`, and
  `parseConversationClientMessage` no longer reads `hello`, `watchQueued`,
  `watchScheduled`, `watchUsageLimits`, `watchSubagents`, `watchChanges`,
  `getChangesDiff`, `getChangedFile`, `askSideQuestion`, `cancelSideQuestion`
  or `getContextBreakdown`. Their request types go with them
  (`ConversationHelloRequest`, `ConversationWatch*Request`,
  `ConversationChangesDiffRequest`, `ConversationChangedFileRequest`,
  `ConversationContextBreakdownRequest`), and `parseConversationChangesRequest`
  and `parseConversationClientCapabilities`. `parseConversationSideQuestionRequest`
  stays: the Studio protocol reads a side question's params with it.
- **`conversation-hello` and `conversation-image-downscale`**
  (`CONVERSATION_HELLO_CAPABILITY`, `CONVERSATION_IMAGE_DOWNSCALE_CAPABILITY`),
  which described the lane's own handshake and upload route, leave
  `CONVERSATION_CAPABILITIES`. `ConversationHelloAnswer` stays: it is a
  welcome's `conversation`.
- **The lane's frame decoder:** `decodeConversationServerFrame`,
  `ConversationUnknownFrame`, `ConversationDecodedFrame`,
  `CONVERSATION_MAX_JOINED_FRAME_BYTES` and `CONVERSATION_MAX_SNAPSHOT_PARTS`.
  `conversationUtf8Length` stays; `parseConversationServerFrame` reads a
  frame.
- `conciseConversationSendRequest`, which no transport uses.

### Removed (the lane's own readers)

Every client now follows and drives a chat on the Studio protocol, which
carries the answers below as its own method results; the readers a lane
client used for them go:

- `createConversationChunkAssembler` and `createConversationSnapshotAssembler`
  (a lane socket's chunked frames and split snapshots);
- `parseConversationSideQuestionAnswer`, `parseConversationContextBreakdownAnswer`,
  `parseConversationFileSearchAnswer`, `parseConversationChangesDiff` and
  `parseConversationChangedFileSides` (answers to the lane's requests);
- `conversationPeerSupports` and `checkConversationProtocolVersion` (the lane's
  `hello`; a Studio client reads the welcome).

### Added (a launch notice's news beside its words)

- **`ConversationMessageOrigin.notices`**: on an `agent-notice`, each agent's
  news as Studio composed it (`ConversationAgentNotice`: what became of it,
  its name, whether it is a sub-agent, the harness it runs on, its id, its
  reply as it wrote it, and why it failed), read by
  `readConversationAgentNotices` and by `readConversationMessageOrigin`. A view
  draws a row per agent from it in place of the words the chat's agent was
  handed. Optional and additive: a reader that does not know it draws the
  words, as before.

### Added (a step's kind and tone without its words)

- **`presentedToolKind`** and **`presentedToolTone`**: the kind and the tone
  `presentToolItem` gives a step, apart from its title, so a view that only
  counts what went wrong does not word every step. `presentToolItem` reads
  them from these.

### Added (a message scheduled for a limit's reset)

- **`scheduleSend.untilLimitReset`**: the provider whose usage limit the
  message waits on. `sendAt` is when the client read it would reset; the
  desktop asks the limit again when the time comes and moves the message to a
  later reset if one stands. A scheduled message says it back in its
  `scheduled` frame. Optional: an older desktop schedules it for `sendAt`.

### Added (one send shape and one approval union)

- **`ConversationSendRequest`** (`send.ts`): one message a person sends a
  chat, whichever way it travels — words, the bubble's id, mentions, files,
  skills (`ConversationSkillRef`), pictures, reasoning effort, mode, `steer`,
  `queue`, `composedAt` and `confirmedStale`. Its pictures' form is the
  transport's own (`Picture`: bytes in one machine, `ConversationSendUpload`
  between two). The Studio protocol's `session.send`, the desktop runtime's
  input and a paired desktop's mesh IPC derive from it.
- **`ConversationLaneSend`**: the request as the lane carries it, each part as
  a single table says (`as-is`, `uploaded` into `uploadIds`, skills `by-id`,
  flags `true` or absent, the mode unless default, and two parts the lane says
  its own way, `ConversationLaneNotCarried`). `ConversationCommand`'s `send`
  is `{ kind: 'send' } & ConversationLaneSend`, and the wire's first send its
  words and uploads; a part added to the request fails typecheck until the
  table places it. The wire is unchanged.
- **`ConversationApprovalDecision`**, `CONVERSATION_APPROVAL_DECISIONS` and
  `isConversationApprovalDecision`: every answer to a permission request.
  `ConversationRequestDecision` and `ConversationPermanentRequestDecision` are
  its two halves, and `ConversationCommand` has one `resolveApproval` taking
  the whole union (`always` still behind `conversation-permanent-approvals`).
  `ConversationWireMention` is `ConversationMentionRef`.

### Added (what the rest of a chat's operations answer)

- `ConversationListSessionsResult`, `ConversationMcpServerActionResult`,
  `ConversationSideQuestionResult`, `ConversationContextBreakdown` and its
  rows, `ConversationContextBreakdownResult`, `ConversationTerminalHandoffResult`,
  `ConversationProviderSignInResult`, `ConversationHistoryThread`,
  `ConversationThreadsResult`, `ConversationSearchHit`,
  `ConversationSearchResult`, `ConversationApprovalRule`,
  `ConversationApprovalRulesResult` and `ConversationApprovalRuleRevokeResult`
  (`sessions.ts`): the answers of the Studio protocol's session controls,
  history and settings methods, defined here once and re-exported by the desktop.

### Added (forward-compatible decoding)

- **`decodeConversationServerFrame`** reads one frame's JSON text the way a
  client of a newer desktop must: a frame of a type this build does not know
  decodes to `{ type: 'unknown', frameType }` (`ConversationUnknownFrame`)
  rather than null, so a client passes over it instead of treating it as
  broken; an event of an unknown type is an event, so its sequence still moves
  the cursor. With `createConversationChunkAssembler` and
  `createConversationSnapshotAssembler`, moved from the phone app, and
  `CONVERSATION_MAX_JOINED_FRAME_BYTES`, `CONVERSATION_MAX_SNAPSHOT_PARTS` and
  `conversationUtf8Length`.

### Changed (breaking for an exhaustive switch on phase)

- **A listed chat in a phase this build does not know is listed**, with the
  phase `unknown`, where it was dropped: a `sessions` frame now carries
  `ConversationListedThread[]`, whose `phase` may be `unknown`, so a consumer
  that switches on it exhaustively must handle it. `readableConversationPhase`
  reads it as idle.

### Changed (the phone's rules, adopted)

- A listed chat's `chatTitle` is trimmed; a `host` with a blank label is left
  out; a pull request's `url` must be a web page with no credentials before its
  host, and is kept trimmed; one whose title cannot be read is kept with an
  empty title.

### Added (session shapes)

- **A live session's shapes.** `ConversationSessionSummary`,
  `ConversationCapabilities`, `ConversationFileActivity`, `ConversationPhase`,
  `PromptCacheReading`, `ConversationSessionActionResult`,
  `ConversationStartSessionResult`, `ConversationToolDetail(Result)`,
  `ConversationCheckpointDiff`, `ConversationTurnDiffResult`,
  `ConversationRevertResult` and the rewind, fork, handoff, attachment and
  plan results (`sessions.ts`), with `CONVERSATION_SESSION_NOT_FOUND`: what
  Studio's session methods answer, defined once.
- `ConversationSlashCommand` and `ConversationCommandCatalog`
  (`composerReads.ts`): a `/` command list as Studio keeps it.
- `ConversationMentionRef`, `parseConversationMentions`,
  `ConversationAttachedFile`, `parseConversationAttachedFiles` and
  `attachedFileName` (`messageParts.ts`), moved from
  `@sprintengine/conversation-timeline`, which re-exports them.

### Changed

- **A command led by shell grammar is not named after it.** `labelCommand`
  read `if`, `for`, `[`, `{`, `(cd` or `!` as the program that ran ("Ran if",
  "Ran ["). Control keywords, `test` and `[ … ]` conditions, `true`, `false`,
  `:` and function definitions now label as "Ran command", and a subshell,
  group, negation or `eval` is labelled by the command it holds. A pinned
  file: the phone's copy changes with it.

### Added

- **A side question is kept in the chat.** `side_question` joins
  `CONVERSATION_EVENT_TYPES`, with its payload as
  `ConversationSideQuestionPayload` (`question`, `answer`, `requestId`,
  `truncated`), read by `readConversationSideQuestion`; an answer is kept up
  to `CONVERSATION_SIDE_QUESTION_MAX_ANSWER` characters. It sits between
  turns and is never part of the agent's conversation. A client that does not
  know it skips it, as it skips any event type it does not know.
  `CONVERSATION_SIDE_QUESTION_RECORDS_CAPABILITY`
  (`conversation-side-question-records`) names a desktop that keeps them. The
  pinned files are unchanged.
- **A chat's changes, where it is followed.** `CONVERSATION_CHANGES_CAPABILITY`
  (`conversation-changes`) names a desktop that answers
  `ConversationWatchChangesRequest` (`watchChanges`, and `stop: true` to end it)
  with `ConversationChangesFrame`s (`changes`), `ConversationChangesDiffRequest`
  (`getChangesDiff`) with a `ConversationChangesDiff`, and
  `ConversationChangedFileRequest` (`getChangedFile`) with
  `ConversationChangedFileSides`, read as the desktop's Diff tab reads the
  chat's checkout. A step is `ConversationChangesSelection`; a path is checked
  by `isConversationChangedPath`. An older desktop refuses each request under
  its id. The pinned files are unchanged.
- `CONVERSATION_AGENT_MESSAGE_CAPABILITY` (`conversation-agent-message`) names a
  desktop that takes the `messageSubagent` command (`toolUseId`, `message`):
  the person's words for one agent a chat spawned, delivered by that chat's
  model. `ConversationThread` says which chats can, as
  `capabilities.messageSubagent`. `ConversationStudioMessageReason` gains
  `agent-message`, a `user_message` may carry `subagentMessage`, read by
  `readConversationSubagentMessage`, and `subagent_status` may say
  `canContinue: false`.

- **A chat's sub-agents, where it is followed.**
  `CONVERSATION_SUBAGENTS_CAPABILITY` (`conversation-subagents`) names a desktop
  that answers `ConversationWatchSubagentsRequest` (`watchSubagents`) with
  `ConversationSubagentsFrame`s (`subagents`: the chat's `key` and its
  `ConversationSubagent`s, oldest first, at most
  `CONVERSATION_MAX_SUBAGENTS`, whole each time). A row is a chat a `subscribe`
  follows by its ids, and names what a listed chat names of itself beside how
  it stands (`CONVERSATION_SUBAGENT_STATUSES`). The `list` still leaves
  sub-agents out. `parseConversationServerFrame` drops a row it cannot read
  alone. A client asks; an older desktop refuses the request under its id. The
  pinned files are unchanged.
- **`subagent-task` among a Studio message's reasons.** The task a sub-agent
  was started with, which is Studio's message and not the person's. A reader
  that does not know the reason still reads it as Studio's.
- **A message held for a turn's end carries what a message sent now does.**
  `CONVERSATION_QUEUED_ATTACHMENTS_CAPABILITY`
  (`conversation-queued-attachments`) names a desktop that holds a `send`
  with `queue` beside `uploadIds` (pictures and files), `skills` and
  `mentions`, keeping the pictures and files on its own disk from the moment
  it holds the message and sending them with it when the turn ends; a steer
  the running turn cannot take is held with them rather than refused `busy`.
  `ConversationQueuedMessage` gains optional `images` and `files` (names),
  `skills` (ids) and `mentions`, which `parseConversationServerFrame` keeps
  when they read and drops alone when they do not.
  `parseConversationClientMessage` now reads `queue` beside the three; `mode`
  and `steer` beside `queue` are still refused. A client sends them beside
  `queue` only to a desktop that advertises the capability. The pinned files
  are unchanged.

- **A quote can cross the wire as its token.**
  `CONVERSATION_QUOTE_TOKENS_CAPABILITY` (`conversation-quote-tokens`) names a
  desktop that expands a quote's token in a message it is sent into what its
  agent reads. It leaves tokens in the `text` of a socket's `user_message`
  events and `queued` and `scheduled` messages only for a client that named the
  capability in `clientCapabilities`, a new optional member of
  `ConversationHelloRequest` that `parseConversationClientMessage` keeps and
  `parseConversationClientCapabilities` reads; every other client reads a quote
  as words, as before. The pinned files are unchanged.

- **A paired device can make an "always allow" rule.**
  `CONVERSATION_PERMANENT_APPROVALS_CAPABILITY`
  (`conversation-permanent-approvals`) names a desktop that takes
  `resolveApproval` with `decision: 'always'` from a device that may operate
  the chat, and saves the rule for the chat's workspace there, among its own.
  `ConversationCommand` gains the decision (`ConversationPermanentRequestDecision`),
  which `parseConversationClientMessage` reads; the first version still
  refuses it as `unsafe_remote_decision`, which is what a desktop without the
  capability answers. The pinned files are unchanged.

- **A listed chat's pull request says when the desktop watches it.**
  `watch` is an optional member of `ConversationWirePullRequest`
  (`ConversationWirePullRequestWatch`: `since`, `waitingOn`, and `approved`,
  `autoMerge`, `base` and `failedChecks` where they apply), present while the
  chat's agent has the desktop watching the pull request. Absent from a
  desktop built before it was listed. `parseConversationWirePullRequests`
  keeps a watch it can read and leaves out one it cannot, keeping the pull
  request. The pinned files are unchanged.

- **A listed chat says whether it compacts by itself.** `autoCompact` is an
  optional boolean member of `ConversationThread`: whether the desktop
  compacts the chat while it sits idle, just before its prompt cache expires,
  by the chat's own switch or the desktop's default. Absent from a desktop
  built before it was listed. `parseConversationServerFrame` keeps it when it
  is a boolean. The pinned files are unchanged.

- **A paired device can hand a chat off.** `CONVERSATION_HANDOFF_CAPABILITY`
  (`conversation-handoff`) names a desktop that takes the `handoff` command
  and hands the chat off to a fresh session as its own Handoff does: the
  chat's messages written to a file there, the provider session let go, and
  the next message pointing a new one at the file. A listed
  `ConversationThread` says which chats can, as `capabilities.handoff`.
  `parseConversationClientMessage` keeps a `handoff` that carries a command
  id; `parseConversationServerFrame` keeps `capabilities.handoff` when it is
  a boolean. A desktop without the capability refuses the kind as
  `unsupported_command`. The pinned files are unchanged.

- **A chat can go back to an earlier message, and a turn's files can be put
  back, from a paired device.** `CONVERSATION_REWIND_CAPABILITY`
  (`conversation-rewind`) names a desktop that takes the `rewind` command
  (`turnSeq`: the user message to go back before) as its Edit from here does;
  a listed `ConversationThread` says which chats can, as
  `capabilities.rewind`. `CONVERSATION_CHECKPOINT_REVERT_CAPABILITY`
  (`conversation-checkpoint-revert`) names one that takes `revert`
  (`turnSeq`, `undo`, `confirmed`, `files`) as its Revert does, previewing
  without `confirmed`. A command's result may now carry `data`
  (`ConversationCommandResultFrame`), which `parseConversationServerFrame`
  keeps when it is an object; a `revert`'s is a `ConversationRevertAnswer`,
  read with `parseConversationRevertAnswer`. `parseConversationClientMessage`
  keeps a `rewind` or `revert` in its documented shape and refuses any other
  as `invalid_frame`. A desktop without either capability refuses the kind
  as `unsupported_command`. The pinned files are unchanged.

- **A paired device can fork a chat, ask it a side question, and read what
  fills its window.** Three capabilities, each with a listed
  `ConversationThread` flag saying which chats can:
  `CONVERSATION_FORK_CAPABILITY` (`conversation-fork`, `capabilities.fork`)
  names a desktop that takes the `fork` command (`ConversationForkCommand`:
  `newAgentId` and `side: 'assistant'` with `turnId`, or `side: 'user'` with
  `turnSeq`); `CONVERSATION_SIDE_QUESTIONS_CAPABILITY`
  (`conversation-side-questions`, `capabilities.sideQuestion`) one that
  answers `askSideQuestion` and `cancelSideQuestion`; and
  `CONVERSATION_CONTEXT_BREAKDOWN_CAPABILITY`
  (`conversation-context-breakdown`, `capabilities.contextBreakdown`) one
  that answers `getContextBreakdown`. The frames, their answers and their
  readers (`parseConversationSideQuestionAnswer`,
  `parseConversationContextBreakdownAnswer`) live in a new file,
  `agentReads.ts`. `parseConversationClientMessage` keeps each well-formed
  frame and refuses a malformed one as `invalid_frame`;
  `parseConversationServerFrame` keeps each flag when it is a boolean. A
  desktop without a capability refuses `fork` as `unsupported_command` and the
  frames as `invalid_frame`. The pinned files are unchanged.

- **A client's composer reaches the chat's folder on the desktop.**
  `CONVERSATION_SEND_MENTIONS_CAPABILITY` (`conversation-send-mentions`): a
  `send` may name `mentions` (`ConversationWireMention`, at most
  `CONVERSATION_MAX_SEND_MENTIONS`), each by its path relative to the chat's
  folder, which the desktop resolves as its own composer's chips are.
  `parseConversationClientMessage` keeps them and refuses, as a bad frame, one
  that is absolute, names a drive, climbs out with `..`, or rides beside
  `queue`; `parseConversationWireMentions` reads a list alone.
  `CONVERSATION_FILE_SEARCH_CAPABILITY` (`conversation-file-search`) and
  `CONVERSATION_COMMANDS_CAPABILITY` (`conversation-commands`) name GETs
  beside the socket, whose answers `parseConversationFileSearchAnswer` and
  `parseConversationCommandsAnswer` read (composerReads.ts): the matches in
  the chat's folder by relative path, and the chat CLI's slash commands
  without Studio's. All additive; the pinned files are unchanged.
- **A chat's agent can be restarted.** `CONVERSATION_RESTART_SESSION_CAPABILITY`
  (`conversation-restart-session`) names a desktop that takes the
  `restartSession` command and ends the chat's agent process as its own
  Restart agent session does, keeping the session's place for the next
  message. Refused while the agent works; a chat with none running is
  answered with a `notice`. `parseConversationClientMessage` keeps it under
  its command id and drops anything beside the kind. A desktop without the
  capability refuses the kind as `unsupported_command`. The pinned files are
  unchanged.

- **A live chat's MCP servers can be reconnected and switched.**
  `CONVERSATION_MCP_SERVER_ACTIONS_CAPABILITY`
  (`conversation-mcp-server-actions`) names a desktop that takes the
  `mcpServerAction` command (`serverId`, and an `action` of
  `ConversationWireMcpServerAction`: `reconnect`, `enable` or `disable`,
  listed as `CONVERSATION_MCP_SERVER_ACTIONS`) and lists the actions each
  chat's provider takes as `capabilities.mcpServerActions`. A sign-in is not
  one: the CLI waits for its callback on the desktop.
  `parseConversationClientMessage` refuses an action it does not name, a
  sign-in included, or one naming no server, as `invalid_frame`;
  `parseConversationServerFrame` keeps the actions it can read. A desktop
  without the capability refuses the kind as `unsupported_command`. The
  pinned files are unchanged.

- **A chat's reasoning effort can be read and set.**
  `CONVERSATION_REASONING_EFFORT_CAPABILITY` (`conversation-reasoning-effort`)
  names a desktop that lists each chat's provider levels as
  `capabilities.reasoningEfforts` and the one the chat runs at as
  `reasoningEffort`, and takes `setReasoningEffort` (`effort`, absent for the
  provider's default), kept on the chat for its next turns.
  `isConversationReasoningEffortId` says whether a value can be a level.
  `parseConversationClientMessage` refuses a level that cannot be one as
  `invalid_frame`; `parseConversationServerFrame` keeps the levels it can read
  and a `reasoningEffort` that is one. A desktop without the capability
  refuses the kind as `unsupported_command`. The pinned files are unchanged.

- **A message can say the mode its turn runs in.**
  `CONVERSATION_SEND_MODE_CAPABILITY` (`conversation-send-mode`) names a
  desktop whose `send` takes `mode` (`ConversationSendMode`: `plan` or `ask`)
  and runs the turn in it, as its own chat sends one. `CONVERSATION_SEND_MODES`
  lists them with `default`. `parseConversationClientMessage` keeps a named
  mode beside whatever else the send says, reads `default` as none, and
  refuses one it does not name, or one beside `queue`, as `invalid_frame`. A
  desktop without the capability drops the member. The pinned files are
  unchanged.

- **A listed chat names its agents' local servers.** `localServers` is an
  optional member of `ConversationThread` (`ConversationWireLocalServer`:
  `id`, `url`, `title`, `port`, `state`), at most
  `CONVERSATION_MAX_LOCAL_SERVERS`, absent for a chat with none and from a
  desktop built before it was listed. `parseConversationWireLocalServers`
  reads it, dropping a server it cannot read (one whose address is not
  http(s), whose port is not one), and the row keeps the rest. No
  capability. The pinned files are unchanged.

- **A desktop says what it knows of its agents' usage limits.**
  `CONVERSATION_USAGE_LIMITS_CAPABILITY` (`conversation-usage-limits`) names a
  desktop that answers `ConversationWatchUsageLimitsRequest`
  (`watchUsageLimits`) with `ConversationUsageLimitsFrame`s (`usageLimits`: the
  followed chat's `ConversationUsageLimitNotice` or null, `autoResume`, and
  each plan's `ConversationUsageLimitSnapshot`, at most
  `CONVERSATION_MAX_USAGE_LIMIT_PLANS` of
  `CONVERSATION_MAX_USAGE_LIMIT_WINDOWS` windows each), now and on every
  change, and takes `usageLimitResume` (`action`, one of
  `CONVERSATION_USAGE_LIMIT_RESUME_ACTIONS`, and `always` beside `schedule`).
  `parseConversationUsageLimitNotice` and
  `parseConversationUsageLimitSnapshots` read the frame's members;
  `parseConversationClientMessage` refuses a malformed resume as
  `invalid_frame`. A desktop without the capability refuses the kind as
  `unsupported_command`. The pinned files are unchanged.

- **A message can be scheduled into a chat for a time.**
  `CONVERSATION_SCHEDULED_SENDS_CAPABILITY` (`conversation-scheduled-sends`)
  names a desktop that takes `scheduleSend` (`message`, `sendAt`), keeps the
  message and sends it then, and takes `sendScheduledNow` and
  `cancelScheduled` (`scheduledId`) to send one at once or delete it.
  `ConversationWatchScheduledRequest` (`watchScheduled`) has it send
  `ConversationScheduledFrame`s (`scheduled`: the chat's `key` and its
  `ConversationScheduledMessage`s, at most
  `CONVERSATION_MAX_SCHEDULED_MESSAGES`) now and on every change.
  `parseConversationClientMessage` keeps each and refuses a malformed one as
  `invalid_frame`; `parseConversationServerFrame` reads the frame, skipping a
  message it cannot read. A desktop without the capability refuses the kinds
  as `unsupported_command`. The pinned files are unchanged.

- **One agent a chat spawned can be stopped by itself.**
  `CONVERSATION_STOP_SUBAGENT_CAPABILITY` (`conversation-stop-subagent`)
  names a desktop that takes the `stopSubagent` command (`toolUseId`: the
  call that spawned the agent, its lane's id) and stops that agent alone,
  leaving the chat, its turn and its other agents running. A listed
  `ConversationThread` says which chats can, as `capabilities.stopSubagent`.
  `parseConversationClientMessage` keeps a `stopSubagent` that names an agent
  and refuses one that does not as `invalid_frame`;
  `parseConversationServerFrame` keeps `capabilities.stopSubagent` when it is
  a boolean. A desktop without the capability refuses the kind as
  `unsupported_command`. The pinned files are unchanged.

- **A chat can be handed off to a fresh session.** `context_handed_off` joins
  `CONVERSATION_EVENT_TYPES`, with its payload as
  `ConversationHandoffPayload` (`path`, `preTokens`, `seedOwed`,
  `providerSessionId: null`): the chat's messages, without its tool calls,
  were saved to a file on the machine the agent runs on, the provider session
  was let go, and the person's next message points the new one at the file.
  It sits between turns. A client that does not know it skips it, as it skips
  any event type it does not know, and draws the conversation without the
  divider. Not a pinned file.
- **Studio compacts an idle chat before its cache expires.**
  `ConversationStudioMessageReason` gains `auto-compact`: a `/compact` the
  desktop sent a chat by itself, while it sat idle with its prompt cache about
  to go cold. `readConversationMessageOrigin` keeps it; an older reader still
  reads the message as Studio's, without a reason. Not a pinned file.
- **A listed chat says how a person marked it.** `highlight` and
  `autoSettle` are optional members of `ConversationThread`. `highlight`
  (`ConversationWireHighlight`, `{ starred, color? }`) is the star and the
  highlight colour a person put on the chat from its row menu, on any device;
  `CONVERSATION_HIGHLIGHT_COLORS` names the colours, and
  `isConversationHighlightColor` and `parseConversationWireHighlight` read
  them. `autoSettle: true` says Auto-settle is on for the chat. Both are
  absent for a chat with neither, and from a desktop built before they were
  listed. `parseConversationServerFrame` keeps `highlight` when its star is a
  boolean or its colour one it knows, and `autoSettle` only when it is `true`.
  The pinned files are unchanged.

- **A send says when it was written.** `composedAt` (epoch ms) and
  `confirmedStale` are optional members of a `send` command, beside any other.
  `isStaleConversationSend` says whether a desktop refuses one at a time: it
  was written more than `CONVERSATION_STALE_SEND_MS` (30 minutes) ago and the
  person has not confirmed it. Such a send is refused with the new `stale`
  code, which joined `ConversationWireErrorCode`. `parseConversationClientMessage`
  keeps both members and refuses a malformed one; the first version's
  `parseConversationClientFrame` drops them, as a desktop from before them
  does. A pinned file: the phone's copy changes with it.
- **A listed chat says when its work began, how it began, and whether it
  sleeps.** `workingSince`, `scheduledAgentId` and `snoozedUntil` are optional
  members of `ConversationThread`. `workingSince` is when the chat's current
  stretch of work began: the person's message that began it, held through the
  turns the chat opens by itself while its `backgroundWork` goes on, where
  `turnStartedAt` restarts with each. The desktop's own sidebar counts
  "working for" from it, and lists it whenever it counts the chat as working.
  `scheduledAgentId` names the schedule whose run started the chat, which the
  desktop marks with the schedule's clock. `snoozedUntil` is when a chat the
  person snoozed wakes, listed only while that is ahead. All three are absent
  from a desktop built before they were listed. `parseConversationServerFrame`
  keeps `workingSince` and `snoozedUntil` when each is a clock and
  `scheduledAgentId` when it is an id, and leaves out anything else. The
  pinned files are unchanged.
- **A listed chat says what its checkout carries, and whether it is a
  worktree.** `changes` is an optional member of `ConversationThread`,
  `ConversationWireChanges` (`{ added, updated, removed, scope?, uncommitted? }`):
  the files the chat's branch added, updated and removed, as the desktop's own
  sidebar line and composer strip count them, whose changes they are
  (`ConversationWireChangeScope`: `worktree`, `branch` or `folder`), and the
  uncommitted ones alone.
  Listed only for a chat with a live session. `worktree: true` says the chat
  works in a git worktree of its project. Both are absent from a desktop built
  before they were listed. `parseConversationServerFrame` keeps `changes` when
  every count is whole and not negative (`parseConversationWireChanges`), and
  `worktree` only when it is `true`. The pinned files are unchanged.

- **A listed chat says what it still has working after its turn.**
  `backgroundWork` is an optional member of `ConversationThread`,
  `ConversationBackgroundWork` (`{ agents, monitors }`): the background agents
  the chat launched that are still running, and the background tasks that will
  wake its agent (a monitor with a deadline, or a task it is told about when it
  ends). The desktop's own sidebar counts such a chat as working; its `phase`
  stays the turn's, so a client that holds sends while a turn runs does not
  hold them for background work. Absent when nothing works in the background,
  and from a desktop built before it was listed.
  `parseConversationServerFrame` keeps it when both counts are whole and one
  is above zero, and leaves it out otherwise (`parseConversationBackgroundWork`).
  The pinned files are unchanged.

- **A session can have a goal.** `ConversationGoal` (`objective`, `status`)
  is a goal the agent keeps working toward by itself, and
  `ConversationGoalStatus` says where it stands. A `session_updated` event
  carries it as `goal` when it changes, and `goal: null` once there is none.
  The turns the agent starts toward it come as `turn_started` with no
  `user_message` before them, as a turn an agent carries on with by itself
  always has. No frame changed; the pinned files are unchanged.
- **A listed chat says where the desktop's sidebar orders it, and when its
  turn began.** `recencyAt` and `turnStartedAt` are optional members of
  `ConversationThread`. `recencyAt` is the moment the desktop's own sidebar
  sorts the chat by: `lastUserMessageAt` when a person has written to it, else
  when the chat was made or last typed into there, which `lastUserMessageAt`
  alone could not say. `turnStartedAt` is when the running turn began. Both are
  absent from a desktop built before they were listed;
  `parseConversationServerFrame` keeps each when it is a clock and leaves out
  anything else. The pinned files are unchanged.

- **A message can carry files, not only pictures.**
  `CONVERSATION_MESSAGE_FILES_CAPABILITY` (`conversation-message-files`) names
  a desktop whose upload route takes `kind=file`: a file of any type, which a
  `send` names in `uploadIds` as it names a picture and which the message then
  carries by its path on that desktop (`files` on the `user_message`). No
  frame changed; a client without it offers pictures only. The pinned files
  are unchanged.
- **An uploaded picture is sized for the model by the desktop.**
  `CONVERSATION_IMAGE_DOWNSCALE_CAPABILITY` (`conversation-image-downscale`)
  names a desktop that shrinks a picture uploaded for a chat on receipt, to the
  1568px long edge its own composer sends, so its upload route takes up to
  20 MB where it took 5 MB; what it keeps is still at most 5 MB. No frame
  changed; a client without it keeps its upload under 5 MB itself. The pinned
  files are unchanged.

- **The pictures a person sent with a message can be fetched.**
  `CONVERSATION_MESSAGE_IMAGES_CAPABILITY` (`conversation-message-images`)
  names a desktop whose `GET /tailnet/v1/conversation-image` takes
  `attachment`, the `ref` of an entry in a `user_message`'s `attachments`, in
  place of `toolUseId`, and serves that picture when the chat kept it. No
  frame changed; a client without it names the picture as before. The pinned
  files are unchanged.
- **A message may steer the turn that is running.**
  `CONVERSATION_STEER_SENDS_CAPABILITY` (`conversation-steer-sends`) names a
  desktop that takes `steer: true` on `send`: the message goes into the turn
  the chat is running rather than waiting for it to end, where its provider
  takes one, and the send is answered when that turn ends. A listed
  `ConversationThread` says which chats can, as `capabilities.steer`. With no
  turn running the send is an ordinary one; a turn that cannot take it has the
  desktop hold the message as a queued one, answered at once with a `notice`,
  or, for a message with `uploadIds` or `skills` that a held one cannot carry,
  refused `busy`. Never beside `queue`. `parseConversationClientMessage` keeps
  `steer` when it is `true` and refuses the frame otherwise;
  `parseConversationServerFrame` keeps `capabilities.steer` when it is a
  boolean. A desktop without the capability drops the member. The pinned files
  are unchanged.

- **A wake about a watched pull request is Studio's.** `pull-request-watch`
  joins `ConversationStudioMessageReason`: the desktop sent the chat news
  about a pull request its agent asked it to watch (a check failed, a review,
  a merge). `readConversationMessageOrigin` keeps it; a reader from before it
  reads the message as Studio's with no reason, as it reads any reason it does
  not know. The pinned files are unchanged.

- **Background work has a type.** `ConversationBackgroundTask` (`taskId`,
  `kind`, optional `description` and `persistent`) is one shell, monitor or
  other task a session's process runs after its turn ended, and
  `ConversationBackgroundTaskKind` is `command`, `monitor` or `task`. A
  `session_updated` event carries them as `backgroundTasks`, the whole list
  each time it changes; an empty list says nothing runs any more.

- **A step names the pictures it returned.** `images` is an optional member
  of `ConversationToolOutputPayload`: the files a step's pictures (a browser
  screenshot, say) were written to on the desktop that ran it, in the order
  the tool returned them, at most eight. The bytes are not in `output` and
  never cross the wire. Absent for a step that returned none, and on every
  step a desktop from before this member reports. The paths name files on
  that desktop, so a client on another device can say a step has pictures
  but cannot open them. The pinned files are unchanged.

- **A message may bring skills.** `CONVERSATION_SEND_SKILLS_CAPABILITY`
  (`conversation-send-skills`) names a desktop that takes `skills` on `send`:
  ids of its skills the chat runs with that message, at most
  `CONVERSATION_MAX_SEND_SKILLS`, as its own composer's skill chips do. Never
  beside `queue`. `parseConversationClientMessage` keeps the list when every
  member is a skill id and refuses the frame otherwise. A desktop without the
  capability drops the member.

- **A listed chat names its branch.** `branch` is an optional member of
  `ConversationThread`: the branch the chat's folder is checked out on, as its
  HEAD names it, which the desktop's own sidebar shows on the chat's line.
  Absent for a folder that is not a repository, on a detached HEAD, and from a
  desktop built before it was listed. `parseConversationServerFrame` keeps it
  when it is one line with no spaces, at most 255 characters, and leaves out
  anything else. The pinned files are unchanged.

- **A queued message is held by the desktop the chat runs on.**
  `CONVERSATION_QUEUED_SENDS_CAPABILITY` (`conversation-queued-sends`) names a
  desktop that holds a message queued while a chat is mid-turn and sends it
  when the turn ends, so the device that typed it may sleep or close
  meanwhile. `send` takes `queue: true` (its words alone: never beside
  `uploadIds`), answered once the message is held; the `cancelQueued` command
  (`queuedId`) takes one back; the `watchQueued` request
  (`ConversationWatchQueuedRequest`) has the desktop send `queued` frames
  (`ConversationQueuedFrame`, each message a `ConversationQueuedMessage` of
  `id`, `text`, `createdAt` and an optional `failure`, at most
  `CONVERSATION_MAX_QUEUED_MESSAGES`) for the chat followed, now and on every
  change. `parseConversationClientMessage` reads all three and
  `parseConversationServerFrame` reads the frame, leaving out a message it
  cannot read. A desktop without the capability drops `queue`, so a send made
  mid-turn is refused `busy` as before, and answers the command and the
  request under their ids; it never sends a `queued` frame to a client that
  did not ask. The pinned files are unchanged.

- **A listed chat previews its agent's last reply.** `lastAssistantText` is
  an optional member of `ConversationThread`: the opening of the reply as
  written, at most `CONVERSATION_MAX_REPLY_PREVIEW` (240) characters, the line
  the desktop's own sidebar shows under the chat's title. Absent for a chat
  whose agent has not answered since the person last wrote.
  `parseConversationServerFrame` keeps it when it is text with words in it,
  cuts one past the cap, and leaves out anything else. The pinned files are
  unchanged.

- **A listed chat says when it was last marked unread.** `visitRewoundAt` is
  an optional member of `ConversationThread`, beside `lastVisitedAt`, kept by
  `parseConversationServerFrame` when it is a time and left out otherwise. A
  client keeping visit readings of its own takes the listed `lastVisitedAt`
  over any it took before this stamp. The pinned files are unchanged.

- **A message the desktop sent a chat itself says so.** `origin` is an
  optional member of the `user_message` payload,
  `ConversationMessageOrigin` (`{ kind: 'studio', reason? }`, the reason
  `agent-notice` or `usage-resume`), read by `readConversationMessageOrigin`.
  A message without one is the person's, so every transcript written before
  reads as it did, and a reader that does not know the member shows the
  message as the person's. The pinned files are unchanged.

- **A listed chat says where it stands in the desktop's own list.**
  `chatTitle` (the chat's title as the desktop's sidebar shows it),
  `lastUserMessageAt`, `lastTurnEndedAt` and `lastVisitedAt` are optional
  members of `ConversationThread`, kept by `parseConversationServerFrame` when
  readable and left out otherwise. `CONVERSATION_LIFECYCLE_CAPABILITY`
  (`conversation-lifecycle`) names a desktop that sends them, leaves settled
  chats out of the list, orders it as its sidebar does, and serves the
  `conversation.settle` and `conversation.visit` tools. The pinned files are
  unchanged.

- **`usage_updated` says how full the context window is.** `contextWindow`
  (the model's window, in tokens) and `contextUsed` (the tokens in it now:
  the latest request's size, not a sum) are reported by Claude Code and Codex
  chats as well as ACP agents, which already sent them. Both are optional
  payload members, so a reader that does not know them skips them, and the
  wire validator passes them through. The pinned files are unchanged.

- **A listed chat names its machine and its pull requests.** `host`
  (`ConversationWireHost`: `id`, `kind`, `label`, `color`) and `pullRequests`
  (`ConversationWirePullRequest`: `number`, `state`, `url`, `title`, at most
  `CONVERSATION_MAX_PULL_REQUESTS`) are optional members of
  `ConversationThread`, kept by `parseConversationServerFrame` and validated
  on their own by `parseConversationWireHost` and
  `parseConversationWirePullRequests`. An unreadable one is left out and the
  row kept. The pinned files are unchanged.

- **`turn_retrying`**, an event for a model call the provider will try
  again, with `ConversationTurnRetryingPayload` (`attempt`, `maxAttempts`,
  `retryInMs`, and the failure's `error` category and HTTP `status`). Until
  now a turn that kept failing and retrying showed nothing until the provider
  gave up. A client that does not know the type skips it.
- **The tool presentation is public.** `presentToolItem`, `toolActionVerb`
  and `summarizeToolGroup` (with `PresentableTool` and `ToolPresentation`)
  are exported from the entry, for views that word a tool step as Studio
  does. The pinned files are unchanged.

## 0.2.0

The package becomes the one conversation contract: what the tailnet lane, the
module SDK and the desktop's own chat view all speak.

### Added

- **The package entry is `public.ts`.** It publishes the first version's
  frames and helpers (`index.ts`, unchanged byte for byte, because the phone
  app carries those files under a shared pin), the client-side server-frame
  validator (`parseConversationServerFrame`, `parseConversationWireEvent`),
  which the entry did not export before, and everything below.
- **The event layer.** `ConversationEvent`, `ConversationEventType` with its
  value list `CONVERSATION_EVENT_TYPES` and `isConversationEventType`,
  `ConversationSessionStatus`, the payload types (`tool_started`,
  `tool_output`, `subagent_status`, `subagent_message`, `approval_requested`,
  `approval_resolved`), `ConversationQuestion`, `ConversationPage`, the stream
  frames a follower receives (`ConversationStreamFrame`) and the resume
  cursor (`ConversationCursor`). These were the desktop's own declarations;
  the desktop now imports them from here.
- **The command vocabulary.** `ConversationCommand` extends the wire's
  commands with `resolvePlan` (`approve` or `reject`, behind
  `conversation-plans`) and a `permissionMode` on `setPermissionPreset`
  (behind `conversation-cli-permission-modes`); `ConversationRequestDecision`
  names the three answers a client may give a tool request and never a
  permanent rule. `parseConversationClientMessage` and
  `explainRejectedConversationMessage` read the full contract and read every
  first-version frame exactly as `parseConversationClientFrame` does.
- **Create requests.** `ConversationCreateRequest`, with `allowedTools`, and
  its validator `parseConversationCreateRequest`.
- **The handshake.** `CONVERSATION_PROTOCOL_VERSION` (1) and
  `CONVERSATION_PROTOCOL_MIN_SUPPORTED`, the `hello` request and its answer
  (`parseConversationHelloAnswer`), `checkConversationProtocolVersion`, and
  `CONVERSATION_CAPABILITIES`, every capability name the lane has shipped.
- **Listed modes.** `ConversationThread` is a listed thread with its
  `permissionMode` and `capabilities.permissionModes`, which
  `parseConversationServerFrame` now keeps.
- **Publishable.** `publishConfig`, `repository` and this changelog. Publishing
  is a separate release step.

## 0.1.0

The direct conversation lane on the tailnet gateway: frames, the client-frame
validator, tool classification and presentation.
