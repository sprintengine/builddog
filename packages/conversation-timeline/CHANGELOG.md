# Changelog

## 0.1.0 (unreleased)

### Changed (thoughts and steps are one run)

- `workRuns.ts` groups what a turn thought and did between two pieces of its own
  words into one run, with what stands in view beside it (`turnWork`,
  `foldWork`, `placeOfWork`, `workingRunId`, `thinkingTime`).
- `deriveConversationRows` has no `reasoning` row any more. A `tools` row is a
  whole run: `items` holds its thinking and steps in order when it has any
  thinking, `tools` is empty when it has nothing else, and `live` marks the run
  that the agent is at work in.
- The working row no longer carries `latestThought` or names the running step,
  because the line of the run says it. `firstThoughtSentence` and
  `latestTurnThought` are removed.
- `runningStepWords` says what a running step does now.

### Added (what a sub-agent asked)

- A `subagentAnswer` entry and row: what a sub-agent of the chat asked, with
  what the person answered, from the `subagent_answered` event. It stands after
  the turn it was answered in, as a side question does.
- `parseOptionLabel` reads an option's label without the "(Recommended)" that
  marks a suggested answer.

### Added (how a project looks)

- `projectLookOf` gives a project's glyph and colour from its name,
  `PROJECT_GLYPHS` and `PROJECT_LOOK_HUES` are what a maker offers,
  `projectGlyphShapes` draws a glyph by its id, and `surprisingProjectLook`
  picks another look by chance.

### Changed (words that say more)

- `presentAgentFailure` says the provider's own first sentence for a failure of
  no known kind, where it reads as one, instead of "Something went wrong".
- `apiKeyBillingNotice` says what the key costs a person and how to stop using
  it.
- The line of a running step says what it does ("Reading parser.ts…") rather
  than the tool's name.

### Added (what a permission is for)

- A permission's entry has `toolKind` where its event says one, so a card can
  tell an MCP server's tool whose name does not.

### Added (a chat that moves to another machine)

- `ConversationProjection.transfer` says where a chat that left this machine is,
  and is null for one that is here. `HandoffEntry` and the handoff row carry
  `fromMachine`, the machine that a chat came from.

### Added (reading a chat's steps outside a view)

- `partitionWorkTimeline`: a turn's tool calls, split where the agent stopped to
  think or to write. The desktop's chat view and the server's step service both
  read it.
- `TranscriptToolEntry` has `changedFiles`: the files that a finished step said
  it changed, with their line counts where it gave them.
- `laneOf` reads a lane header as the agent that it stands for, and
  `isEarlierLaneTurn` tells the stand-in turn of a lane that started on an
  earlier page from a turn that the log has.

### Added (a chat that moved to another agent)

- `HandoffEntry` and the handoff row carry `movedTo`, the name of the agent that
  the chat moved to, or an empty string where the event names none. The context
  reading and the prompt cache of the agent before it are dropped there.

### Fixed (a chat that moved to another agent and straight back)

- `projectConversation` leaves out a handoff that a rewind covers, and brings
  back the context reading, the prompt cache, the goal, the key source and the
  agent types that the move had dropped.

### Fixed (a request that a steer left in an earlier turn)

- `deriveConversationRows` keeps it in `pending` while the work goes on in the
  turn that the steer opened, and `projectConversation` cancels it when that
  turn ends. It reads `cancelled` on an `approval_resolved`.

### Added (a secret that the agent asks for)

- `secretAskCall`: the name that a call of Studio's `secret.ask` asks the
  person for a secret under, or null for any other call. Such a call is a card
  for the person, so it is never folded with a run (`stepShownToUser`).

### Added (the pictures that a step returned)

- `RowTool` carries `images`, the pictures that a step returned beside its
  words, so that a client drawing rows can ask for each by its place.

### Added (a question that the agent does not wait for)

- An approval entry carries `blocking: false` for a question that the agent
  asked and works on without an answer to. It does not count toward
  `awaitingApproval`, and it stays open when its session ends.
- `deriveConversationRows` keeps such a question in `pending` once its turn has
  ended. Every other request is still cancelled with its turn.

### Added (runs that the agent scheduled)

- `readBackgroundTasks` knows the `scheduled` kind.
  It never counts as work that wakes the agent (`backgroundTasksWakeAgent`), so
  a chat that waits for its next run reads as resting.

### Added (a handoff that nobody asked for)

- `HandoffEntry` and the handoff row carry `sessionLost` where the old session
  was gone from the machine. The entry stands before the message that found it
  so.

### Added (what Dog is doing in a chat)

- `dogMoodOf`: which of the brand kit's clips Dog plays at the foot of a chat,
  read off its transcript. Reading is studying, writing a file is typing,
  searching is searching, other work is working, and between turns he waits.
  `DOG_SLEEP_AFTER_MS` is how long a quiet chat waits before he sleeps. The
  desktop and the phone both draw him by it.

### Added (the lines that a run of edits changed)

- `countEditLines`, `countChangedLines` and `countPatchLines`: the lines that a
  file change adds and removes, read from the input that its step was called
  with (an edit's text before and after, several edits, a whole file's new
  contents, a unified diff, or the Codex CLI's patch format).
- `stepLineCounts` and `stepsLineCounts`: one step's counts and a run's sum,
  for the steps that edited or wrote a file and did not fail. An input that was
  cut short for the wire reads the `addedLines` and `removedLines` that its
  event carried. `lineCountedStep` reads a transcript's step for them, and
  `RowTool` now carries `addedLines` and `removedLines` too.

### Changed (the package's name)

- The package is published as `@builddog/conversation-timeline`. Before BuildDog it was
  named `@sprintengine/conversation-timeline`, a name it was never published under, so
  nothing outside this repository depended on it. Change the dependency in
  `package.json` and every import; nothing else changes. The other BuildDog
  packages that it depends on are named under `@builddog` too.

### Added (command-line tool offers)

- `stepShownToUser` also holds Studio's `plugin.offer_tool` out of a turn's
  fold, as it does `plugin.offer`. `isCliToolOffer` recognises the call under
  any runtime's spelling.

### Added (the surfaces that an agent draws in its chat)

- `agentSurfaceCall`: whether a tool call is Studio's `surface.show` or
  `surface.ask`, under any runtime's spelling of it. `stepShownToUser` counts
  either as shown to the person, so the surface stands outside the runs of
  steps, as a file that the agent showed does.

### Added (what needs the person)

- `McpPill.needsAction`: the servers that failed or wait on a sign-in, which
  the MCP button beside the composer's "+" wears the warning tone for.
- `WorkflowPill.failed`: how many of the running workflow's agents failed,
  which the Workflow pill wears the error tone for.

### Added (workflows)

- `ConversationProjection.workflows`: the workflows the chat's agent started,
  each folded from its `workflow_updated` reports by `foldWorkflow`, so a
  state never moves back on the same attempt, a retry keeps its phase, and a
  workflow that ended (or whose process did, at `session_started`) has no
  agent still queued or running. `workflowBoard`, `workflowPhaseMarks`,
  `workflowSegments`, `workflowAgentLine`, `workflowPillOf`,
  and `withoutWorkflowTasks` lay it out
  as the board and the pills draw it. `CHAT_STATUS_PILLS` gains `workflow`,
  after `agents`.
- A Workflow call is no longer read as an agent lane because it has children:
  its children are its agents' lanes, and `deriveConversationRows` leaves them
  off the rows (they are opened from the board).

### Changed (contract)

- A turn reads in the order it happened, on every client: what the agent said
  between its steps is a `message` row where it said it, each run of steps a
  `tools` row, and its thinking a `reasoning` row where it thought it.
  `deriveConversationRows` no longer gathers a turn's work into one `fold`
  row, so the `fold` row, `FoldPart` and `turnFoldLabel` are gone, and
  `ConversationRowsOptions.formatDuration` with them. A finished turn's `meta`
  row counts its steps (`steps`) and those that went wrong (`failed`). From
  `turnFolds.ts`, `deriveTurnFold`, `TurnFold`, `turnFoldedProse`,
  `turnShownWork`, `ShownWork` and `proseShownToUser` are gone.
- `latestTurnThought`, and so the working row's `latestThought`, reads only
  the turn's thinking, never its words between steps, which are in view.

- `PromptCacheReading`, the mention and attached-file readers are
  `@sprintengine/conversation-protocol`'s, re-exported here unchanged. This
  package then needs the protocol release that adds them: raise its
  `@sprintengine/conversation-protocol` range when the two are published.

### Changed

- `deriveConversationRows` shows a working turn's thinking in the open: its
  newest stretch is its `reasoning` row marked `box` (the text alone in
  `texts`), where it happened, with the steps that follow it below. Once the
  turn settles it is a row like the others.

- `formatStepDuration` moves up to hours from an hour on ("6h 59m 50s"),
  where it read "419m 50s".

- `retryLabel` reads a 403 as "Access refused", where it read "Couldn’t
  authenticate", whatever category the provider filed it under.

### Added

- `chatPills.ts`: what the pills above a chat's composer say, read off what
  the chat already knows. `deriveTaskList` is the agent's latest task list,
  kept after the agent stops and after the next message until it writes a new
  one; `runningPillOf` the servers up and the background work still running;
  `pullRequestsForPill` the pull requests, open first; `liveAgentsForPill` and
  `chatPillsSaying` for the Agents pill and the hidden row's count.
- `chatSkills.ts`: what the Skills pill's card lists. `chatSkillsCard` gives
  the skills used lately on this machine (`recentChatSkills`, from a record
  kept with `rememberChatSkillUse` and read back with `readChatSkillUses`),
  then every skill that matches a search, grouped by where it comes from
  (`groupChatSkills`: the person's own, then each source and each plugin).
  `insertChatSkill` puts a skill in a draft at the caret: `/name ` at the
  message's start, "the name skill" later in it, or the CLI's own text.
- `chatMcp.ts`: what the MCP pill and its card read. `mcpPillOf` gives the
  servers in the card's order (`orderMcpServers`: connected first) and the
  connected ones, which the pill counts. `mcpToolsKnown` says whether a
  server's tools are listed, only counted, or not reported at all, and
  `mcpServersReportedBy(cli)` which chat CLIs report them. `readMcpTools` and
  `mcpPlainText` read a server's tools as untrusted text, one line each with a
  known length. `mcpServerName`, `mcpServerPlugin` and `mcpPluginSkills` name
  a server, its plugin and the skills that plugin brings, and
  `mcpServersMatching` searches servers and their tools.
- `skillGlyph(name)`: the mark a skill with no logo wears, read off its name
  alone so every client draws the same one. Fifty glyphs carry words, ordered
  specific to generic; a name none of them matches is hashed (`fnv1a`) to one
  of thirty-nine shapes that mean nothing. The drawings are
  `SKILL_WORD_GLYPHS` and `SKILL_SHAPE_GLYPHS`, on the 24 grid
  (`SKILL_GLYPH_VIEWBOX`, `SKILL_GLYPH_STROKE`).
- A compaction entry, and its row, say `askedByAgent` when its turn's message
  was Studio's `/compact` at the chat's agent's request (`origin.reason`
  `agent-compact`); the message is drawn by the divider alone, as an
  `auto-compact` one is.

- **`isFileView`** (`turnFolds.ts`): Studio's `file.view` under any runtime's
  spelling, as `isPluginOffer` reads a plugin offer. `stepShownToUser` holds
  it out of a turn's fold: the files an agent showed are for the person.

- **`deriveConversationRows`** (`conversationRows.ts`): a projected
  conversation as one flat list of rows for a narrow screen (messages,
  thinking, runs of steps, agent cards, each turn's footer and changed
  files), with the requests waiting, the agents, the turns'
  clocks and the changed turns beside them. `ConversationRowsOptions` holds
  what a client draws its own way (steps kept in view, steps it draws as
  cards, its reading of a sent picture and of Studio's notices). The phone draws it.
- `projectConversation(events, userTurns, options)`:
  `ConversationProjectionOptions.sessionEndSettlesWork` settles a session's
  work when it ends (turns stop streaming, steps and agents stop, requests are
  cancelled). Off by default; `createConversationProjectionState` takes the
  same options and keeps them for every refold.
- A user entry's `commandId`; an assistant entry's `reportedChanges` (the
  files its finished steps reported changing, `fileChanges`); an approval
  entry's `rememberable` and `rememberLabel`.

### Changed (reading the events)

- An event that names no turn (`content_delta`, `reasoning_delta`,
  `tool_started` outside a lane, `approval_requested`) joins the turn running
  when it came, where it was dropped or left on its own. A `user_message` that
  names none waits for the next turn to begin, which answers it.
- A `tool_started` sent again for a call updates the one call: a call that
  already finished stays finished, with its output, and what the new report
  leaves out (its input) is what the call had.
- A recorded picture without a `mediaType` is still listed (its type `''`);
  the bytes read back by `ref` carry their own.

- `SideQuestionEntry` (`kind: 'sideQuestion'`) and the timeline row of the same
  kind: a side question the chat was asked, read from its `side_question`
  event, with the answer it got. It sits after the turn it was asked during or
  after, never inside a turn.
- A lane carries `sent`, what the person wrote to its agent, and its agent state
  `canContinue`. A user entry carries `subagentMessage`. `laneTranscript` reads a
  lane as a conversation of its own for the timeline to draw, and
  `collectAgentLanes`, `directAgentLanes`, `childAgentLanes`, `placeAgentMessages`
  and `lanePrompt` are exported.

- `stepShownToUser` also holds Studio's `plugin.offer` out of a turn's fold,
  so the plugin card it draws stands under the turn as a generated picture
  does. `isPluginOffer` recognises the call under any runtime's spelling.

- The projection carries a `handoff` entry, and the timeline a `handoff` row,
  for a `context_handed_off` event: the chat was handed off to a fresh session
  pointed at a file of its messages (`path`), leaving `preTokens` of context
  behind. It sits after the turn it followed, as a compaction between turns
  does, and resets the prompt-cache reading and the context's size, as a
  compaction does.

- A compaction entry says `beforeCacheExpiry` when its turn's message was
  Studio's own `/compact` before the chat's prompt cache expired (`origin`
  reason `auto-compact`), and the timeline draws no row for that message: the
  compaction's divider says it.

- The projection carries `goal`: the goal the session's agent keeps working
  toward by itself (`objective`, `status`), as the latest `session_updated`
  that named one said it, null once one says `goal: null`, and emptied when a
  session starts. `readConversationGoal` is the reader, and
  `CONVERSATION_GOAL_STATUS_WORDS` says each status in a word or two
  ("Working", "Paused", "Met").

- The projection carries `backgroundTasks`: the shells, monitors and workflows
  the session's process still runs after its turn ended, as the latest
  `session_updated` listed them, emptied when a session starts.
  `readBackgroundTasks` is the reader, and `backgroundTasksWakeAgent` says whether
  any will wake the agent (a monitor with a deadline or a task does; a command
  does not).

- A tool entry carries `images`, the pictures its step returned, read from
  a `tool_output`'s `images` member (paths that are text, at most eight,
  `MAX_TOOL_IMAGES`) by `readImagePaths`. The full and the incremental
  projection read it alike; a step that returned none has no member.

- The working row carries `latestThought`, the first sentence of the running
  turn's newest thinking, and its `turnId`, so a view can say why the agent is
  doing what the line says while its steps are folded. Absent while the agent
  replies.
  `reasoningPreview`, `firstThoughtSentence` and `latestTurnThought` are the
  readers.

- A user entry carries `files`, the files the message attached by path, read
  from a `user_message`'s `files` member (`{ path }` each), and a local turn
  passes its own through. `parseConversationAttachedFiles` is the reader and
  `attachedFileName` names one; a view draws a message's file cards from this
  list, never from its text.

- A user entry carries the `origin` its `user_message` recorded, for a message
  the desktop sent the chat itself, so a view can draw it as Studio's rather
  than as the person's.

- `ConversationUsage` carries `contextWindow` and `contextUsed` from
  `usage_updated`, each kept until a report moves it (a compaction resets
  `contextUsed` to what the summary left). `nextConversationUsage` is the fold,
  shared by the full and the incremental projection.

- The projection, incremental projection and timeline Studio's chat view
  draws from, moved here unchanged so the app and other views share one
  implementation.
- `createConversationFollower`: follow one conversation over a Studio
  connection and read it as rows, with paging to earlier turns.
- `checkConversationTimelineProtocol`: the conversation protocol window the
  package reads, checked against a Studio's welcome.
- `turn_retrying` is read: the turn's entry carries the latest `retry`
  until the turn reports anything else, and the working row says why and
  which attempt (`retryLabel`), in place of "Thinking…".
