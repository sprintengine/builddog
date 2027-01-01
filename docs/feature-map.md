# Feature map

Where each feature a person meets lives in the code: the main entry points
on the server side (the BuildDog core, in `src/server/` and `src/main/`), in
the window (`src/renderer/src/`), on the wire (`packages/studio-protocol`,
`packages/conversation-protocol`, and the capability a client asks for), and
the tests to start from. It points; it does not explain. Where a doc already
says how a feature works, the entry names it. A path here is the place to
start reading, not the whole of a feature.

When you add a feature, or move one, update its entry in the same change.
`node scripts/check-feature-map.mjs` checks that every path written here is
there.

How the pieces fit: every client (the desktop's own window, a paired desktop,
a browser tab, the phone) is a client of a BuildDog over the BuildDog protocol;
the window has IPC only for the desktop shell (`src/shared/ipc-inventory.ts`).
See `CONTRIBUTING.md` and `docs/compatibility.md` first.

## Chats and conversations

**Projects** (a name, a glyph and a color or a picture, and the folders its agents work in, with one chat behind it; made by a person):
kept by one machine's server, a `project.json` each in a folder of its own under `projects` in its data folder
(`src/server/projects/projects-store.ts`). `src/server/projects/projects.ts` holds the rules: the one chat, what the
project says it is doing, and `ofChat({ workspaceId, agentId })`, the look-up that a chat's runtime asks when it is
made ("is this a project's chat, and which project?"). The chat is an ordinary one, made by `conversation.create` with
`projectId` when the first message is sent. Its record names the project (`Workspace.projectId`), and the project's
file names the chat, which is what counts. The agents that it starts are the project's threads. Wire: `projects.*`
(`packages/studio-protocol/src/projects.ts`, `src/server/rpc/studio-projects.ts`, capability `projects`). What a
project says comes from the rule that draws a chat's row (`src/shared/conversation/activity.ts`), except that it counts
its threads alone and not its own agent, and its words are in `src/shared/project-state.ts`. The look (glyphs, the twelve hues, the one suggested by a name) is in
`packages/conversation-timeline/src/projectLook.ts`, for the window and the phone. A picture is drawn in place of the
glyph. A client makes it a small square PNG (`src/renderer/src/components/projects/projectPicture.ts`,
`mobile/src/features/projects/pickProjectPicture.ts`), the server checks its bytes and keeps them beside `project.json`,
the record names them, and each client reads them once by that name (`projects.picture`). The window offers the pictures
of the project's repositories, read from their machine (`src/renderer/src/components/projects/repositoryPictures.ts`,
`src/renderer/src/components/projects/ProjectPictures.tsx`), and any on this computer's disk. The phone offers its
photos. The tile is `src/renderer/src/components/projects/ProjectTile.tsx` and
`mobile/src/features/projects/ProjectTile.tsx`, where `ProjectMark` reads a project's own picture.
In the window: every machine's projects joined (`src/renderer/src/studio/projects.ts`,
`src/renderer/src/components/projects/projectsModel.ts`), the sidebar's section and a row's menu
(`src/renderer/src/components/projects/ProjectsSection.tsx`), the page that makes or changes one
(`src/renderer/src/components/projects/ProjectMaker.tsx`, `src/renderer/src/components/projects/ProjectRepository.tsx`),
and an empty project (`src/renderer/src/components/projects/ProjectStart.tsx`,
`src/renderer/src/components/projects/projectFirstMessage.ts`), both on the global surface
`src/renderer/src/components/projects/ProjectsPage.tsx`. Which project that page is on is
`src/renderer/src/components/projects/projectsPlace.ts`; Back and Forward keep each one as a place of its own
(`src/renderer/src/components/workspace/windowNavigationHistory.ts`) and pass over one that was deleted. The page saves
only what was changed on it (`changedProjectChoices` in `src/shared/project-state.ts`), so it undoes nothing that
another device saved meanwhile. A repository that is still being cloned or made has a row there (`RepositoryRow`), and
Create and Save wait for it. A project's chat keeps the project's name, is not settled, starred or snoozed, and does
not move to another machine (`ofProject` in `src/server/chat-transfer/chat-transfer-domain.ts`). The palette finds
projects by name
(`src/renderer/src/components/ui/CommandPalette.tsx`). The setting `sidebarShows` (projects, chats or both) is in the
sidebar's list menu (`src/renderer/src/components/workspace/sidebar/ChatListGroupingMenu.tsx`) and in Settings ▸
Sidebar. On the phone: `mobile/src/api/projects.ts`, read with the chats in
`mobile/src/features/conversations/ChatsContext.tsx`, and `mobile/src/features/projects/` (`ProjectsSection.tsx`,
`ProjectMakerScreen.tsx`, `ProjectStartScreen.tsx`).
A folder of code that a chat works in is called a folder where a person picks, opens, groups or names one, and a
repository where its worktrees are meant. The code still calls that one a project in places (`project-icon.ts`, `project-hue.ts`, `folderGroups.ts`, `NewProjectStep.tsx`), and it has
nothing to do with these. Tests: `src/server/projects/projects.test.ts`, `src/server/studio-server.projects.test.ts`,
`src/server/rpc/studio-projects.test.ts`, `packages/studio-protocol/test/projects.test.ts`,
`src/renderer/src/components/projects/projectsModel.test.ts`,
`src/renderer/src/components/projects/projectFirstMessage.test.ts`,
`src/renderer/src/components/projects/ProjectsSection.test.tsx`,
`src/renderer/src/components/projects/ProjectMaker.test.tsx`,
`src/renderer/src/components/projects/projectPicture.test.tsx`,
`src/renderer/src/components/projects/repositoryPictures.test.ts`,
`src/renderer/src/components/projects/ProjectsPage.test.tsx`,
`src/renderer/src/components/projects/projectsPlace.test.ts`, `src/shared/project-state.test.ts`, `mobile/src/api/projects.regression.test.js`,
`mobile/src/features/projects/phoneProjects.regression.test.js`,
`mobile/src/features/conversations/chatsContext.regression.test.js`.

**A project's agent and its threads** (the agent of a project's one chat, and the sub-agents that do its work). On the
server: what each is told, and the memory that goes back to the agent, in `src/server/projects/project-agent.ts`; its
notes in `src/server/projects/project-notes.ts`; `project.note`, `project.status` and `project.search` in
`src/server/projects/project-tools.ts`; its routines in `src/server/projects/project-routines.ts`, on the dog bots'
`src/server/residents/routine-book.ts`, and how one reaches the chat in `src/server/core/studio-project-routines.ts`; a
thread's first message, written and read, in `src/shared/project-thread.ts`;
the limit of eight and the queue in `src/main/automation/subagent-tools.ts`, `src/main/subagent-start.ts` and
`src/main/subagent-lifecycle.ts`; the heading that tells an agent's message from the person's in
`src/shared/agent-message-heading.ts`; what the person answered a thread, kept in the project's chat as `subagent_answered`,
in `src/main/subagent-answers.ts`. A thread that is a chat on another machine: the project's list of them in
`src/server/projects/elsewhere-record.ts` (kept in `project.json`), their life, on the same rules as any thread's, in
`src/server/projects/elsewhere-threads.ts`, the connections that they are followed on in
`src/server/projects/elsewhere-machines.ts`, the machine that an agent names in
`src/server/projects/elsewhere-machine-named.ts`, the clone that they work in there in
`src/server/projects/elsewhere-repository.ts`, and the one view of all of a chat's sub-agents, here and there, in
`src/server/projects/every-subagent.ts`. The groups and the one line of a thread, for the window and the phone, are in
`src/shared/conversation/projectThreads.ts`. In the window: the project's right side and
its Work tab, which has an entry of its own under this one, with its home page
`src/renderer/src/components/workspace/pane/panel/ProjectDetails.tsx` and
`src/renderer/src/components/workspace/pane/panel/ProjectRoutines.tsx`, a routine that came due
`src/renderer/src/components/panels/agentChat/projectRoutineRow.tsx`, the counts above the composer
`src/renderer/src/components/panels/agentChat/projectCounts.tsx`, a thread's task as the project gave it
`src/renderer/src/components/panels/agentChat/projectThreadTaskRow.tsx`, its changes
`src/renderer/src/components/panels/agentChat/openChanges.ts` (on a paired machine, read by
`src/renderer/src/components/panels/agentChat/farSubagentCheckout.ts`), its question
`src/renderer/src/components/panels/agentChat/subagentRequests.tsx` and the answer that stays
`src/renderer/src/components/panels/agentChat/subagentAnswerRow.tsx`. On the phone, in
`mobile/src/features/conversations/`: `ProjectSheet.tsx`, `OutputCard.tsx`, `projectOutputs.ts`, `ThreadQuestions.tsx`,
`ProjectTaskRow.tsx` and
`useProjectNow.ts`, and the routines in `mobile/src/features/projects/ProjectRoutines.tsx`. A thread on another machine than
the project's: its place on the row is `elsewhere` (`packages/conversation-protocol/src/serverFrames.ts`), and the chats
to leave out of the lists are `StudioProject.threadsElsewhere`. The window finds the machine and reads the thread there
with `src/renderer/src/components/panels/agentChat/threadPlaces.ts`, draws it with `ListedSubagentChat`
(`src/renderer/src/components/panels/AgentChatView.tsx`), and opens the project for whatever names one
(`projectThreadToOpen` in `src/renderer/src/components/projects/projectsModel.ts`). The phone does so in
`mobile/src/features/conversations/`: `threadPlaces.ts`, `usePhonePlaces.ts` and `ThreadElsewhereScreen.tsx`. A project
that waits for the person is on the phone's bell through `mobile/src/features/notices/noticesLogic.ts`. Doc: `docs/design/project-agents.md`. Tests: `src/server/studio-server.project-agent.test.ts` (end
to end, with the stand-in agent in `tests/docker/bin/opencode`), `src/server/projects/project-agent.test.ts`,
`src/server/projects/project-notes.test.ts`,
`src/server/studio-server.project-threads-elsewhere.test.ts` (two whole servers, paired, each of them started again),
`src/server/projects/elsewhere-threads.test.ts` (with the stand-in for a machine in
`src/server/projects/elsewhere-machine.test-helper.ts`), `src/server/projects/elsewhere-machines.test.ts`,
`src/server/projects/elsewhere-record.test.ts`, `src/server/projects/elsewhere-repository.test.ts`,
`src/server/projects/elsewhere-machine-named.test.ts`,
`src/main/subagent-answers.test.ts`,
`src/main/subagent-start.test.ts`,
`src/shared/agent-message-heading.test.ts`,
`src/shared/conversation/projectThreads.test.ts`,
`packages/conversation-timeline/test/subagentAnswer.test.ts`,
`src/renderer/src/components/workspace/pane/panel/ProjectDetails.test.tsx`,
`src/renderer/src/components/panels/agentChat/projectThreadTaskRow.test.tsx`,
`src/renderer/src/components/panels/agentChat/farSubagentCheckout.test.tsx`,
`src/server/projects/project-routines.test.ts`,
`src/renderer/src/components/panels/agentChat/threadElsewhere.test.tsx`,
`mobile/src/features/conversations/threadPlaces.regression.test.js`,
`src/server/core/studio-project-routines.test.ts`,
`src/renderer/src/components/panels/agentChat/projectRoutineRow.test.tsx`,
`mobile/src/features/projects/phoneProjects.regression.test.js`.

**A chat's right side and its Work tab** (the tabs beside a chat, one of which holds its sub-agents or its project's threads):
the side is `src/renderer/src/components/workspace/pane/chatSide.ts` (shown, hidden, or in the chat's place in a
narrow window) with `src/renderer/src/components/workspace/pane/useChatSideLayout.ts`, which follows the layout and
gives a project its Work tab once (`seedWorkTab` in `src/renderer/src/store/slices/workspacePaneSlice.ts`). The tab is
`src/renderer/src/components/workspace/pane/WorkTab.tsx`, a pane kind (`work` in
`src/renderer/src/components/workspace/pane/paneKinds.tsx`), and its home page is
`src/renderer/src/components/workspace/pane/panel/WorkHome.tsx`: a project's is `ProjectDetails.tsx` beside it, and an
ordinary chat's is `src/renderer/src/components/workspace/pane/panel/ChatDetails.tsx` (what the agent is, the way up to its
parent, its sub-agents, what they made, what changed, its branch, pull request, local servers and tokens). One agent's
row in either is `src/renderer/src/components/workspace/pane/panel/WorkAgentRow.tsx`, and the artifacts are
`src/renderer/src/components/workspace/pane/panel/ArtifactTiles.tsx` with `ArtifactTilePicture.tsx` and
`useFamilyArtifacts.ts` beside it. `pane.toggle`, the button at the band's far right and a press on the chat's pill hide
and show the side, and `panel.subagents.show` opens the Work tab. A sub-agent never gets a tab in the middle: what
opens an agent's tab asks first (`src/renderer/src/utils/agentTabReveal.ts`). The side used to be a card, and before that a tab of the layout: a
layout that was saved then opens without that tab (`layoutWithoutAgentCard` in `paneDock.ts`), and a template that was
saved with it is read without it (`parseStudioChatLayout`). An open thread is drawn by the chat that owns it
(`src/renderer/src/components/panels/agentChat/SubagentChatHost.tsx`) into the place that the tab lends it
(`src/renderer/src/components/panels/agentChat/workTabViews.ts`, which also moves the keyboard). The threads that were
left last stay drawn out of sight (`KEPT_THREADS` in
`src/renderer/src/components/panels/agentChat/subagentViewStack.ts`), so that one opened again is there at once, and a
view that is shown again takes in what came meanwhile before it is painted
(`src/renderer/src/components/panels/agentChat/useShownAgain.ts`). The button that hides
the side is `src/renderer/src/components/workspace/BandPanelToggle.tsx`. Doc: `docs/design/project-agents.md`, sections 7
and 8. Tests: `src/renderer/src/components/workspace/pane/chatSide.test.tsx`,
`src/renderer/src/components/workspace/pane/panel/WorkHome.test.tsx`,
`src/renderer/src/components/workspace/pane/panel/ChatDetails.test.tsx`,
`src/renderer/src/components/workspace/pane/panel/ChatPanelFamily.test.tsx`,
`src/renderer/src/utils/agentTabReveal.test.ts`,
`src/renderer/src/components/workspace/WorkspaceLayout.layoutSwap.test.tsx`,
`src/renderer/src/components/panels/agentChat/useShownAgain.test.tsx`,
`src/renderer/src/components/panels/agentChat/subagentBeside.test.tsx`,
`src/renderer/src/components/panels/agentChat/threadElsewhere.test.tsx`.

**Chat view** (the transcript of one chat): `src/renderer/src/components/panels/AgentChatView.tsx`,
the rows in `src/renderer/src/components/panels/agentChat/timelineRows.tsx` (a message's own words are drawn by
`src/renderer/src/components/panels/agentChat/userMessageBody.tsx`, a long message of the person's
folds by `src/shared/user-message-fold.ts`, on the phone in `mobile/src/features/conversations/SentWordsFold.tsx`), the height the list guesses for a row
that is not drawn yet by the classes in `src/renderer/src/components/panels/agentChat/transcriptRowSize.ts`
(`transcriptRowSize.test.ts`), the projection and
folds in `packages/conversation-timeline/src/` (`conversationProjection.ts`, `turnFolds.ts`). Runtime:
`src/main/conversation-runtime.ts`, providers in `src/main/providers/`. Transport (where the view's
calls go, for every machine): `src/renderer/src/components/panels/agentChat/conversationTransport.ts`
and `studioChat.ts`. Wire: `conversation.*`, `session.*` (`packages/studio-protocol/src/chat.ts`).
Doc: `docs/conversations.md`. Tests: `src/main/conversation-runtime.test.ts`,
`packages/conversation-timeline/test/`, `src/seams/studioRpcSeam.test.ts`.
A reply that the connection cut off part way wears the mark that a stopped turn has: Claude Code's `aborted`
assistant message becomes `cutOff` on `turn_completed` (`claude-agent-provider.ts`), which the projection keeps on
the turn and the phone's rows draw as a line under the reply (`conversationRows.ts`). Tests:
`packages/conversation-timeline/test/cutOffReply.test.ts`, `src/main/providers/claude-agent-provider-turn-end.test.ts`.
Everything that the agent thought and did between two pieces of its own words is one run, which rests as one closed
line and opens to its thoughts and steps in order. `packages/conversation-timeline/src/workRuns.ts` groups a turn into
runs and what stands in view beside them, for the desktop and the phone. The line says what the run did ("Edited a
file, ran a command"), or what the agent does now while it is at work in it, and a run that edited or wrote
files ends its words with a pill of the lines that those edits added and removed. The counts are read from each
step's own input by `packages/conversation-timeline/src/editLineCounts.ts`; an input that the server cut short
for the wire carries the counts that it made from the whole input (`toolStartedForWire` in
`src/server/conversation-stream-shaping.ts`). The desktop's row is `WorkRunRow` in `timelineRows.tsx`, with
`DiffStatPill` (`src/renderer/src/components/ui/DiffStatPill.tsx`), and the phone's is `WorkRunFold` in
`mobile/src/features/conversations/conversationParts.tsx`. Tests:
`packages/conversation-timeline/test/workRuns.test.ts`, `packages/conversation-timeline/test/editLineCounts.test.ts`,
`src/renderer/src/components/panels/agentChat/workTimelineGroups.test.tsx`,
`src/renderer/src/components/panels/agentChat/workRunRow.test.tsx`,
`src/server/conversation-stream-shaping.test.ts`,
`mobile/src/features/conversations/conversationLogic.regression.test.js`.

**Files, pictures and Markdown in a reply**: a file link and its menu in
`src/renderer/src/components/panels/agentChat/conversationLinks.tsx`, with the spelling of another machine's file in
`shellReach.ts`; a picture in `ConversationImage.tsx` and `useLocalImage.ts`, opened
larger by `pictureViewer.tsx`; a video or a sound in `ConversationMedia.tsx`; a step's screenshots and a running
command's output, which follows its newest line, in
`src/renderer/src/components/panels/agentChat/toolRows/ToolRow.tsx`. A web link is `WebLink.tsx` there and
`mobile/src/components/document/SiteMark.tsx` on the phone. The phone finds the web addresses in a
person's own message with `mobile/src/features/conversations/webLinks.ts`, and zooms a picture on Android in
`mobile/src/features/conversations/ZoomablePicture.tsx`. What a link or a picture names is read by
`src/shared/links/` on both screens. The phone's side is `mobile/src/features/conversations/replyFileLogic.ts` and
`ReplyFiles.tsx`, with `ReplyMedia.tsx` for a video or a sound; a file opens in `ConversationEditorFilesScreen.tsx`. Markdown is drawn by
`src/renderer/src/utils/markdown.tsx` and `mobile/src/components/document/MarkdownDocument.tsx`. The desktop keeps the
parsed trees of the messages it drew last (`src/renderer/src/utils/markdownTreeCache.ts`), so scrolling back to one does
not parse it again. The two share the marker of
an alert (`src/shared/conversation/markdownAlerts.ts`) and the few HTML tags that a reply may use
(`src/shared/conversation/replyTags.ts`, read into each parser by `src/renderer/src/utils/markdownReplyTags.ts` and
`mobile/src/components/document/rich/replyFolds.ts`).
Wire: `conversation.picture`, `files.stat`, `files.readText`, `files.readImage`. Doc: `docs/conversations.md`. Tests:
`src/renderer/src/components/panels/agentChat/conversationLinksElsewhere.test.tsx`,
`src/renderer/src/components/panels/agentChat/toolRows/ToolRow.test.tsx`,
`src/main/automation/tailnet/tailnet-studio-chat-host.test.ts`, `src/renderer/src/utils/markdownReplyTags.test.tsx`,
`mobile/src/features/conversations/replyFileLogic.regression.test.js`,
`mobile/src/components/document/markdownMarks.regression.test.js` and
`mobile/src/components/document/rich/replyFolds.regression.test.js`.

**Composer** (the box a message is typed in): `src/renderer/src/components/panels/agentChat/ComposerField.tsx`,
`composerControls.tsx`, `composerContextPicker.tsx` (what `@` and `#` find beside files: `composerReferences.ts` there,
`src/shared/chat-reference.ts`, and the phone's `mobile/src/features/conversations/referenceLogic.ts`; a quote and a
reference to a chat are chips in the draft, `composerChips.ts`); the slash commands in `src/main/conversation-commands/`.
The slash list offers every command that the agent reports, with none held back by name. Where the agent
lists its own model, effort or clear command, and always in a Claude chat, the message is sent to the agent as typed, the model and
effort controls follow what it set (`followAgentModelCommand` in `src/main/conversation-runtime.ts`,
`agentEffortCommand` in `composerAppCommands.ts`), and a cleared context draws a line in the chat.
The Fast switch in the model picker shows only for a model whose CLI says that it has a faster speed
(`src/shared/chat-model-traits.ts`). It is off until a person turns it on, since it can cost more. The chat's
record holds it (`conversationFast`), each turn reads it (`turnSpeed` in `src/main/conversation-runtime.ts`), and
a turn on a model without it clears it. A chat on Codex's own default model shows no switch.
The effort levels are the picked model's own as well (`modelEfforts`, `fitEffort` in the same file, `modelReasoning` in
`src/renderer/src/components/ui/cliRuntimeCatalog.ts`), and the phone's open chat changes them too.
Its draft, and how each conversation was left, are kept on this device by the chat's address
(`src/renderer/src/components/panels/agentChat/draftStore.ts`, `conversationViewState.ts`, keyed in
`chatMemoryKeys.ts`; what was filed before addresses is moved by `chatMemory.ts`).
In the box, typing a quote, a bracket or a markdown mark over selected words puts it around them
(`composerWrapSelection.ts`), Tab and Shift+Tab nest and lift a list item (`composerListIndent.ts`), and each line
runs in the direction of its own words (`composerLineDirection.ts`; a reply's blocks and table cells do so through
`src/renderer/src/utils/markdownDirection.ts`). A send pressed while a picture is read, or a file or a long paste is
added, waits for it, in New chat and in a chat (`src/renderer/src/components/panels/agentChat/useAttachmentHold.ts`,
`WaitingSendButton.tsx`), and one that cannot be added calls the send off.
Tests: `src/renderer/src/components/panels/agentChat/ComposerField.test.tsx`, `composerEditing.test.ts`, `draftStore.test.ts`,
`chatMemoryKeys.test.ts`, `src/renderer/src/utils/markdownDirection.test.tsx`,
`src/renderer/src/components/panels/agentChat/useAttachmentHold.test.tsx`.
**A picture or file on its way up from the phone** (it shows at once with how far it has got, and turns into Try again with
the reason when it fails): `mobile/src/features/conversations/addingUploads.ts`, drawn by `ComposerAttachments.tsx`; what the
phone's own settings refuse is `needsSettings.ts`, which offers Open Settings. Tests:
`mobile/src/features/conversations/addingUploads.regression.test.js`.
**A failed reply on the phone** (Try again, or Compact or Sign in where that is what fixes it):
`mobile/src/features/conversations/failedTurn.ts`. Tests: `mobile/src/features/conversations/failedTurn.regression.test.js`.
**What a permission asks for, on the phone** (a plain sentence first, the raw request behind Details):
`mobile/src/features/conversations/requestFacts.ts`, drawn by `RequestCard.tsx`. Tests:
`mobile/src/features/conversations/requestFacts.regression.test.js`.
**Queued messages** (what is sent while a chat works, each a turn of its own; send now, edit, remove, reorder): kept by the chat's
server in `src/main/scheduled-messages/scheduled-messages.ts`, acted on through `src/server/core/conversation-host.ts`
(`sendQueuedNow`, `moveQueued`, and `resumeQueued` after a person's Stop held the queue) and `studio-scheduled-messages.ts`; the desktop's rows are
`src/renderer/src/components/panels/agentChat/queuedTurnBubble.tsx`, with the queue of a window whose server cannot
hold one in `composerQueue.ts` (one that the server refuses goes back to it, or to storage when the chat was left
meanwhile, by `putBackInQueue` in `useComposerDraft.ts`); the phone's are `mobile/src/features/conversations/queuedSends.ts` (a photo that waited too long is
uploaded again from `mobile/src/features/conversations/uploadSources.ts`), and its side question is
`mobile/src/features/conversations/sideQuestion.ts`. Tests: `src/server/core/conversation-host.queue.test.ts`,
`src/main/scheduled-messages/scheduled-messages.test.ts`, `mobile/src/features/conversations/queuedSends.regression.test.js`.
**How big a picture in a message is drawn** (whole, in its own proportions, above the message's card; smaller while the
message is being written): `src/shared/thumbnail-size.ts` for the desktop and the phone, the frame in
`src/renderer/src/components/panels/agentChat/pictureSize.ts` (it reads the size from the picture's header, so that a row
does not grow as its picture arrives), drawn by `UserTimelineRow` in `timelineRows.tsx`, which also reads a picture sent by
its path from the chat's own machine, and on the phone by `mobile/src/features/conversations/SentPhotoSquares.tsx` and
`ComposerAttachments.tsx`. Tests: `src/shared/thumbnail-size.test.ts`,
`src/renderer/src/components/panels/agentChat/pictureSize.test.ts`,
`src/renderer/src/components/panels/agentChat/timelineRows.test.tsx`.
**Copying a sent picture** (a right-click on a picture in a message copies it; Copy message carries the message's
first picture with its words; a paste of pictures with words attaches the pictures and types the words):
`src/renderer/src/utils/clipboardImage.ts` and `copyToClipboardWithToast.ts`, written by main's
`src/main/ipc/clipboard-ipc.ts` (`clipboard:write-image`) and by the browser's clipboard in a browser tab; the
thumbnail's menu in `src/renderer/src/components/panels/ComposerAttachmentStrip.tsx`, a stored picture read back by
`src/renderer/src/components/panels/agentChat/storedAttachments.tsx`, the paste rule in
`src/renderer/src/utils/imageFileTransfer.ts`. Tests: `src/main/ipc/clipboard-ipc.test.ts`,
`src/renderer/src/components/panels/agentChat/timelineRows.test.tsx`, `src/renderer/src/utils/imageFileTransfer.test.ts`.

Its "+" menu, the same in New chat and in a chat: `src/renderer/src/components/workspace/agentComposer/ComposerPlusMenu.tsx`
(its rows in `ComposerOptionsMenu.tsx`), on the kit's sliding menu (`src/renderer/src/components/ui/SlidingMenu.tsx`,
`design-system/components/sliding-menu/`). Tests: `src/renderer/src/components/workspace/agentComposer/ComposerPlusMenu.test.tsx`,
`src/renderer/src/components/ui/SlidingMenu.test.tsx`.

**Pills above the composer** (a chat's live sub-agents, task list, pull request, running work and scheduled
messages, one card each; the tray's minimise): `src/renderer/src/components/panels/agentChat/chatPills.tsx` on
`src/renderer/src/components/ui/ChatPill.tsx` (spec `design-system/components/chat-pill/component.md`), the tray in
`src/renderer/src/components/panels/agentChat/composerTray.tsx`; which pill shows is
`packages/conversation-timeline/src/chatPills.ts`, which the phone reads too
(`mobile/src/features/conversations/chatPillsLogic.ts`, `ChatPills.tsx`). The running work of an ACP agent is what its
profile says runs on after a reply (`keepsRunning`, `src/main/providers/acp-conversation-provider.ts`). Turned on and off in Settings ▸ Chats
(`appearance.chatPills`, `appearance.composerTrayMinimised`). Tests:
`src/renderer/src/components/panels/agentChat/chatPills.test.tsx`, `composerTray.test.tsx`,
`packages/conversation-timeline/test/chatPills.test.ts`, `mobile/src/features/conversations/chatPills.regression.test.js`.

**The warning that a chat bills API usage** (shown when Claude Code reports that a session's key comes from an
API key rather than the subscription; its close button hides it for that chat, and "Don't show again" hides it on
this computer for that key source only, so a key that turns up from somewhere else still warns):
`src/renderer/src/components/panels/agentChat/apiBillingNotice.tsx`, its wording in
`packages/conversation-timeline/src/apiKeySource.ts`. Tests:
`src/renderer/src/components/panels/agentChat/apiBillingNotice.test.tsx`.

**The Skills button** (beside the composer's "+"; every skill a chat can use, used lately first, then grouped by
where each comes from, searchable; a click puts it in the box; the "+" menu's "Skills, plugins & MCPs" row opens the
same card in an open chat): `src/renderer/src/components/panels/agentChat/chatSkills.tsx` on the pills' card and
`ChatToolButton` (`src/renderer/src/components/ui/ChatPill.tsx`), wired in `AgentChatView.tsx`. When the composer's
row of controls is narrower than 560px (`COMPOSER_TOOL_SIZES`), the Skills and MCP buttons show only their glyphs, and
the tooltip still names them. The data comes
from the chat's `/` list (`useConversationCommands`) and the app's skill inventory. The ordering, grouping, search,
record of use and insertion are `packages/conversation-timeline/src/chatSkills.ts`, which the phone reads too
(`mobile/src/features/conversations/ChatSkillsSheet.tsx` and `ChatToolButtons.tsx`, through
`conversation.listCommands`). Tests:
`src/renderer/src/components/panels/agentChat/chatSkills.test.tsx`, `AgentChatView.paired.test.tsx`,
`packages/conversation-timeline/test/chatSkills.test.ts`, `mobile/src/features/conversations/chatSkills.regression.test.js`.

**The MCP button** (beside the composer's "+"; the MCP servers a chat's agent has, the connected ones counted, in
the warning tone while one failed or waits on a sign-in; its card lists each server's state in words and, for the one selected, its tools with read-only and destructive marked and the skills its plugin
brings, with Sign in or Try again where the chat's CLI can): `src/renderer/src/components/panels/agentChat/chatMcp.tsx` on
the pills' card, wired in `AgentChatView.tsx`. The servers come from `agentCapabilities.resolve` for a chat here and
`workspaces.extensions` for one on a paired machine, named by the chat so that machine reads where the chat runs (its
worktree when it has one, `src/server/workspaces/studio-workspace-reads.ts`), both answered from `src/main/mcp-server-status/registry.ts`,
which keeps each connected server's tools as the Claude and Codex runtimes report them
(`claude-agent-provider.ts`, `codex-conversation-provider.ts`). The ordering, search and the reading of a tool's
untrusted words are `packages/conversation-timeline/src/chatMcp.ts`, which the phone reads too
(`mobile/src/features/conversations/ChatMcpSheet.tsx`, `chatMcpLogic.ts`, `ChatToolButtons.tsx`). Tests:
`src/renderer/src/components/panels/agentChat/chatMcp.test.tsx`, `AgentChatView.paired.test.tsx`,
`src/main/mcp-server-status/registry.test.ts`, `packages/conversation-timeline/test/chatMcp.test.ts`,
`mobile/src/features/conversations/chatMcp.regression.test.js`.

**The person's own MCP servers in every chat** (each one that is switched on and added for every project reaches a chat of
any agent that takes MCP servers; one that the agent cannot connect to is left out, and the card says why): which servers
is `userWideChatMcpServers` in `src/main/conversation-launch-service.ts`, handed out by `src/main/conversation-runtime.ts`.
Claude and Codex chats take them with the extensions' servers. An ACP agent takes them as its session opens
(`addedServers` and `acpMcpServers` in `src/main/providers/acp-conversation-provider.ts`), is started once more without them
when it does not open a session with them, and reopens its session when they change. An agent that the person added takes
them too. Tests:
`src/main/providers/acp-added-mcp-servers.test.ts`, `src/main/user-wide-mcp-servers.test.ts`.

**Signing in to an MCP server of a chat on another machine** (the page opens in this device's browser, which ends on an
address that does not load here, and the person pastes that address back): the check and the request on the machine that
runs the chat are `src/main/mcp-sign-in-return.ts`, called from `mcpServerAction` in `src/main/conversation-runtime.ts`. The
box is `src/renderer/src/components/panels/agentChat/mcpSignIn.tsx` on the desktop and `ChatMcpSheet.tsx` on the phone.
Tests: `src/main/mcp-sign-in-return.test.ts`, `src/main/mcp-server-status/mcp-server-actions.test.ts`,
`src/server/core/conversation-host.mcp-server-actions.test.ts`.

**A question that the agent asks** (a card at the end of the conversation, with the message box still in use; words sent
skip it, and it stays in the transcript once it is answered): the card is `TranscriptQuestions` in
`src/renderer/src/components/panels/agentChat/pendingDock.tsx`, drawn in the transcript's foot by
`src/renderer/src/components/panels/AgentChatView.tsx` and `src/renderer/src/components/panels/agentChat/LaneChatView.tsx`;
the answered one is `src/renderer/src/components/panels/agentChat/answeredQuestion.tsx`, which reads the answer with
`packages/conversation-timeline/src/answeredQuestion.ts`, as the phone does
(`mobile/src/features/conversations/TranscriptRow.tsx`, `RequestCard.tsx`, `questionStepLogic.ts`). Words reach the agent through
`declines` on a send (`src/main/conversation-runtime.ts`). What is picked and typed so far outlives leaving the chat, in
`src/renderer/src/components/panels/agentChat/questionDrafts.ts`, and on the phone in
`mobile/src/features/conversations/requestDrafts.ts`. Tests:
`src/renderer/src/components/panels/agentChat/pendingDock.test.tsx`,
`src/renderer/src/components/panels/agentChat/pendingDock.question.test.tsx`,
`src/renderer/src/components/panels/agentChat/answeredQuestion.test.tsx`,
`packages/conversation-timeline/test/answeredQuestion.test.ts`, `src/main/conversation-runtime-steer.test.ts`,
`mobile/src/features/conversations/questionStep.regression.test.js`.

**An MCP server's own question** (a form that it asks the person to fill in, a yes or no, or a page to open, in the middle
of a tool call) on the chat's question card, in Claude Code and Codex chats: `src/main/providers/mcp-elicitation.ts`, which
reads a form as the ACP agents' forms are read (`src/main/providers/acp-questions.ts`) and cancels what the card cannot
show. Tests: `src/main/providers/mcp-elicitation.test.ts`.

**A project's instructions in a Claude chat** (its `CLAUDE.md` files, their `@path` imports and its rules, with the
project's settings left off, and a line in the chat when one was too large to include):
`src/main/providers/claude-project-instructions.ts`, called where `claude-agent-provider.ts` starts the child. Tests:
`src/main/providers/claude-agent-provider-project-instructions.test.ts`.

**Workflows** (a Claude Code workflow the chat's agent ran: a sand Workflow pill while it runs, and its board in
place of the chat, a stop on the window's history, with its phases, counts, time, tokens and Stop, then its agents
queued, running and done; a card opens a pop-out whose agents open as chats; the Agents pill lists every live
sub-agent, tagged with its workflow or with the agent that started it): what the SDK reports, read by
`src/main/providers/claude-workflows.ts` (the `workflow_progress` list on the workflow's task frames, and each
agent's transcript in the run's folder, as lanes under the Workflow call) and carried as `workflow_updated`. The
merge, the board's columns and the pill are `packages/conversation-timeline/src/workflows.ts`, which the phone
reads too. The desktop's board is `src/renderer/src/components/panels/agentChat/workflowBoard.tsx`, opened through
`subagentViewStack.ts` (`boardLocation` for the history); the phone's is
`mobile/src/features/conversations/ConversationWorkflowScreen.tsx`. Tests:
`src/main/providers/claude-workflows.test.ts`, `claude-agent-provider-workflows.test.ts`,
`packages/conversation-timeline/test/workflows.test.ts`, `src/renderer/src/components/panels/agentChat/workflowBoard.test.tsx`,
`src/renderer/src/components/workspace/windowNavigationBoard.test.ts`,
`mobile/src/features/conversations/chatPills.regression.test.js`.

**Codex chats** (its thinking, a message into a running turn, a question that it does not wait for, commands and
sub-agents that outlast their turn, stopping one of them, and Edit from here):
`src/main/providers/codex-conversation-provider.ts` over `codex-json-rpc.ts`, with each step's row read by
`codex-items.ts`. What the runtime does for every provider with a member of the same kind is in
`src/main/conversation-runtime.ts`: `answerOpenQuestion` sends the answer to a question marked `blocking: false`, and a
session that starts closes the commands that the one before it left open. `src/server/core/conversation-host.ts` starts
a chat's session again for an answer from a paired machine or the phone. How each part works is in
`docs/conversations.md` and `docs/design/conversation-stateful-provider-contract.md`. Tests:
`src/main/providers/codex-conversation-provider.test.ts`, `src/main/conversation-runtime-codex.test.ts` (the adapter
and the runtime together, on message shapes recorded from Codex), `src/server/core/conversation-host.test.ts`,
`packages/conversation-timeline/test/conversationProjection.test.ts`.

**Actions for a chat** (the "+" menu's This chat group: Compact, Hand off, Fork from…, Rewind to…, and the
Actions card behind "All actions for this chat…"): `src/renderer/src/components/panels/agentChat/chatActions.tsx`,
on the pills' card (`ChatPillCard`) and the "+" menu's `thisChat` section; each runs its older door's code
(`editFromHere.tsx`, `forkFromHere.tsx`, and the chat view's compact and hand-off). Under them the card lists the
commands the chat's agent CLI runs (the rows of its `/` list that are not skills), searchable, each put in the box
when picked. Which actions and which commands a chat has is
`packages/conversation-timeline/src/chatActions.ts`, which the phone reads too
(`mobile/src/features/conversations/chatActionsLogic.ts`, `ChatActionsSheet.tsx`, pages of its "+"). Tests:
`src/renderer/src/components/panels/agentChat/chatActions.test.tsx`, `AgentChatView.paired.test.tsx`,
`packages/conversation-timeline/test/chatActions.test.ts`, `mobile/src/features/conversations/chatActions.regression.test.js`.

**A chat whose saved session is gone** (a Claude chat whose session file was cleaned up goes on in a new session
that is pointed at the chat's messages, with one line where that happened): found by `ensureResumableTranscript`
(`src/main/providers/claude-transcript-integrity.ts`) as `claude-agent-provider.ts` starts the child, and handed off by
`handOffLostSession` in `src/main/conversation-runtime.ts`, as a `context_handed_off` marked `sessionLost`. Tests:
`src/main/conversation-runtime-handoff.test.ts`, `src/main/providers/claude-agent-provider-handoff.test.ts`,
`packages/conversation-timeline/test/handoff.test.ts`.

**A chat after a network change** (an agent at rest is started again before the next message when the Wi-Fi or VPN it
last answered over is gone, since its open connection would hang): `leaveLostNetwork` in
`src/main/conversation-runtime.ts`, reading `src/main/machine-route.ts`. Tests: `src/main/machine-route.test.ts`,
`src/main/conversation-runtime-lifecycle.test.ts`.

**A Claude chat with a slow MCP server** (one that did not answer is waited for once, then connects beside the chat for
the next 15 minutes): `src/main/providers/claude-slow-mcp-servers.ts`, used by `claude-agent-provider.ts`. Tests:
`src/main/providers/claude-agent-provider-mcp.test.ts`.

**A step Claude is still writing** (a long file or command shows as soon as Claude starts it):
`src/main/providers/claude-drafted-tools.ts`, which sends `tool_started` marked `drafting`; its words are in
`packages/conversation-protocol/src/presentation.ts`. Tests: `src/main/providers/claude-drafted-tools.test.ts`,
`packages/conversation-protocol/test/presentation.test.ts`.

**Moving a chat to another agent** (the chat's model picker lists the other agents, and one line shows where the chat
moved): `switchAgent` in `src/main/conversation-runtime.ts`, with what the new agent is told in
`src/main/conversation-handoff-recap.ts`; the checks and the permission in `src/server/core/conversation-host.ts` and
`conversation-agent-switch.ts`; the pickers in `AgentChatView.tsx` and, on the phone, `ConversationScreen.tsx`. Tests:
`src/main/conversation-runtime-switch.test.ts`, `src/server/core/conversation-host.agent-switch.test.ts`,
`AgentChatView.paired.test.tsx`.

**Continue on another machine** (a chat's menu moves the chat, its branch and its uncommitted work to another machine
that has the same repository): each machine's half is `src/server/chat-transfer/chat-transfer-domain.ts`, with the
code in `transfer-git.ts`, the files attached to its messages in `transfer-files.ts` and the file that travels in
`transfer-package.ts`; the transcript's half is `departChat` and
`receiveTranscript` in `src/main/conversation-runtime.ts`. The client carries it: `carryChat` and `keepChat` in
`packages/client-runtime/src/chats/chatTransfer.ts`, used by
`src/renderer/src/components/workspace/otherMachines/chatTransfers.ts` (`askToMoveChat` says what goes along first, and a
machine that cannot take the chat stays in the menu with why) and, on the phone,
`mobile/src/features/conversations/chatTransfer.ts`. What a chat that left says in the composer's place is
`src/renderer/src/components/panels/agentChat/ChatTransferBar.tsx` and
`mobile/src/features/conversations/ChatTransferBar.tsx`. Wire: `chatTransfer.*`
(`packages/studio-protocol/src/chat-transfer.ts`, capability `chat-transfer`) and the event `chat_transferred`. Tests:
`src/server/chat-transfer/chat-transfer-domain.test.ts`, `src/server/chat-transfer/transfer-git.test.ts`,
`packages/client-runtime/test/chatTransfer.test.ts`,
`src/renderer/src/components/workspace/otherMachines/chatTransfers.test.ts`,
`mobile/src/features/conversations/chatTransfer.regression.test.js`.

**What Claude scheduled in a chat** (a wakeup, a loop or a cron task, listed in the Running pill with when it runs;
the chat's process is kept for it and the chat reads as resting): read from Claude Code's Stop hook, with the limits
on how long a process is kept, in `src/main/providers/claude-schedules.ts`, followed in `claude-agent-provider.ts`
(`followSchedules`) and carried as a `scheduled` entry of `backgroundTasks`. Tests:
`src/main/providers/claude-agent-provider-schedules.test.ts`, `packages/conversation-timeline/test/backgroundTasks.test.ts`,
`src/main/conversation-runtime-lifecycle.test.ts`, `mobile/src/features/conversations/chatPills.regression.test.js`.

**A message steered in during a long command** (the shell command that a Claude chat's turn waits on goes to the
background, so that the message is read at once): `moveWaitedOnCommandsToBackground` in
`src/main/providers/claude-agent-provider.ts`, beside the same for a sub-agent. Tests:
`src/main/providers/claude-agent-provider-steer-command.test.ts`, `claude-agent-provider-spare-agents.test.ts`.

**The Knowledge pill** (shows while the chat's project has a knowledge base; its card names where it is):
`ChatPillsRow` in `src/renderer/src/components/panels/agentChat/chatPills.tsx`, read in `AgentChatView.tsx` through
`useKnowledgeBase` (`knowledgeBase.get` on the machine that runs the chat), which every reader in the window reads
again when one of them sets it. The phone draws it in `mobile/src/features/conversations/ChatPills.tsx` from
`usePhoneKnowledgeBase`. Tests: `src/renderer/src/components/panels/agentChat/chatPills.test.tsx`,
`KnowledgeBaseMenu.test.tsx`, `AgentChatView.paired.test.tsx`, `mobile/src/features/conversations/chatPills.regression.test.js`.

**New chat**: `src/renderer/src/components/workspace/agentComposer/NewAgentPanel.tsx`, its machine picker
over the one environment list (`src/renderer/src/hooks/useEnvironments.ts`), and the start on another
machine in `src/renderer/src/studio/environmentDiscovery.ts`. It opens whole in its first frame from what each machine
answered last time (its listed machines, projects, checkouts, CLIs, models and Worktree switches), kept for the window
and in its storage by `src/renderer/src/components/workspace/agentComposer/newChatMachineCache.ts`, and asks each
machine again in the background. The phone's New chat does the same for its desktop's CLIs, the place's folder, hue
and checkout, and the Worktree switch (`mobile/src/storage/newChatPlaces.ts` over
`mobile/src/features/conversations/newChatPlaceLogic.ts`; tests:
`mobile/src/features/conversations/newChatPlaceLogic.regression.test.js`); the launch in
`src/main/conversation-launch-service.ts`. Wire: `conversation.create` (capabilities `conversation-create`,
`new-chat-folder`, `new-chat-mode`) and `files.listFolders` (`new-chat-folder-browse`).
Its agent and model picker opens on the setups that the last chats started with: the CLI, the model and every setting,
applied in one click (`src/renderer/src/components/workspace/agentComposer/recentSetups.ts`, kept in this window's
storage). The same list puts the CLIs used last first. A setup is kept once its chat has really started: in
`AgentChatView.tsx` for a chat on this computer, and in `environmentNewChat.ts` and `environmentNewAgent.ts` for one on
another machine. Tests: `src/renderer/src/components/workspace/agentComposer/recentSetups.test.ts`,
`NewAgentPanel.test.tsx`, `src/renderer/src/components/ui/CliModelPicker.test.tsx`. The phone's own list is
`mobile/src/features/conversations/recentSetupLogic.ts`.
The message box of a chat that New chat just started takes the focus once it is drawn, with the words that were typed
since Enter (`src/renderer/src/components/panels/agentChat/startedChatKeyboard.ts`).
A chat started on another machine shows at once, before that machine answers, which it does only once it has cut the
worktree and started the CLI. On Enter, New chat closes, and the chat's row and a pane with the message as sent are
drawn under the create's command id (`src/renderer/src/components/workspace/manager/environmentNewChat.ts`,
`recordStartingEnvironmentChat` in `src/renderer/src/studio/pendingChatChanges.ts`, `StartingElsewhere` in
`src/renderer/src/components/panels/agentChat/pendingFirstMessage.tsx`). The answer puts the chat in the row's place and
its pane in the starting pane's. A refusal takes the row away and opens New chat again on the draft, or keeps the draft
in Drafts when the person has moved on. A fresh container keeps New chat open on its setup steps instead, and its chat
opens there only if New chat still shows the draft that it was sent from. The answer to a container or a schedule
forgets that draft alone, and only while it says what was sent (`sentNewChatDraft` in `newChatDraft.ts`). The setup is
the draft's (`containerSetups.ts`), so New chat opened again on it shows the steps and holds the send, and a container
that fails while the person is elsewhere says so as a toast. A container that cannot be made refuses the send until the
person picks another place by hand, which clears it from the draft (`pickPlaceOverContainer` in
`NewAgentPanel.tsx`). A machine that New chat remembers does not. The phone
shows the same chat as starting over New (`StartingChatScreen` in
`mobile/src/features/conversations/ConversationScreen.tsx`, `routesAfterRefusedStart` in
`mobile/src/features/conversations/launchLogic.ts`), for a chat with no pictures or files. A start or a schedule that
fails after the phone's New chat was closed is said in a notice, and the next New chat opens with its words
and its fresh container, or asks where to run it when none can be made
(`mobile/src/features/conversations/unsentChats.ts`). Tests:
`src/renderer/src/components/workspace/manager/environmentNewChat.test.ts`,
`src/renderer/src/components/panels/agentChat/pendingFirstMessage.test.ts`,
`mobile/src/features/conversations/launchLogic.regression.test.js`,
`mobile/src/features/conversations/newChatScreen.regression.test.js`.
A chat in a WSL distribution takes its folder from this computer's project list, so a folder opened for one is kept
there as a clone is: `browseNewChatProject` in `src/renderer/src/components/workspace/WorkspaceManager.tsx` as the
folder is picked, and `rememberProject` in `environmentNewChat.ts` once the chat has started (a fresh container's
project too). The list also takes the projects of the chats that those distributions list (`newChatProjectOptionsOf` in
`src/renderer/src/components/workspace/workspaceManagerHelpers.ts`), one per folder however it is spelled
(`projectFolderKey` in `src/shared/host-paths.ts`). The distribution that a folder on a Windows drive was last opened on
is kept with it (`projectHosts` in the app settings), and New chat stands on it when the folder is picked, also after a
restart (`defaultNewChatHostId` in `newChatMachines.ts`); opening the folder on this PC clears it. An SSH machine and a
paired desktop list their own projects. No list, the phone's included, offers the folder that Dog's settled chat is in
(`src/shared/dog-folder.ts`). New chat over a chat on any machine
opens on that machine and project (`newChatInheritedRemoteProject`, and `newChatInheritedWslProject` for a distribution,
which a folder on a Windows drive does not name). Tests:
`src/renderer/src/components/workspace/workspaceManagerHelpers.test.ts`.
Its project and machine chips are sliding menus: the project chip in
`src/renderer/src/components/workspace/agentComposer/ProjectSourceMenu.tsx` (Import from Git and New folder slide
to their own pages), the machine chip in `src/renderer/src/components/workspace/agentComposer/MachineScopePicker.tsx`,
where another machine slides to the folders on it, `MachineFolders` in
`src/renderer/src/components/workspace/agentComposer/RemoteProjectPicker.tsx`.
A clone goes on when its menu closes: a toast then says how far it is, with Cancel, and Try again when it fails
(`src/renderer/src/components/workspace/agentComposer/cloneToast.ts`, whose test is `cloneToast.test.ts` beside it).
Another machine's folders offer Import from Git and New folder too, in both menus, run by that machine's own server
with `github.clone`, `github.cloneProgress` and `github.newProject`
(`src/renderer/src/studio/projectSources.ts`,
`src/renderer/src/components/workspace/agentComposer/machineProjectSources.tsx`). Where the project goes is typed,
since no folder dialog here shows that disk, and it starts beside most of the machine's projects. The made folder is
then picked as a folder typed there. As on the phone, they are offered only to a connection that holds the owner's
grant there. Tests: `src/renderer/src/components/workspace/agentComposer/machineProjectSources.test.ts`.
On every machine, Import from Git lists the repositories that the machine's own `gh` sign-in reaches, under a field
that says only "Paste a repository URL" (owner ruling 2026-12-20). Typing narrows the list, and a row fills the field.
A machine that is signed out offers its own sign-in, by `providers.signInStart`, and a machine without `gh` lists
nothing (`versionControl.probeProviders`, `versionControl.listRepositories`;
`src/renderer/src/components/workspace/newWorkspace/githubRepositories.ts`). Tests:
`src/renderer/src/components/workspace/newWorkspace/githubRepositories.test.tsx`.
Its field walks that machine's folders as a path is typed in it
(`src/renderer/src/components/workspace/agentComposer/machineFolderBrowse.ts`), by the machine's own
`files.listFolders` (`src/server/rpc/studio-file-system.ts`, `listFoldersIn` in
`src/server/files/studio-file-system.ts`); a machine that lacks the capability takes a typed path and lists nothing.
For a chat on another machine or in a WSL distribution, its skills and MCP servers are that machine's own, read by
`workspaces.extensions` for a project or for a typed folder (`extensionsAt` in
`src/server/workspaces/studio-workspace-reads.ts`, `useRemoteExtensions` in
`src/renderer/src/components/workspace/agentComposer/SkillsAndMcpsPicker.tsx`), and a launch or a schedule there
sends their ids. Tests: `NewAgentPanel.test.tsx`, `src/server/core/studio-rpc-workspaces-list.test.ts`.
Pictures and files attached to a chat on another machine or in a WSL distribution go with its first message:
`createEnvironmentChat` starts the chat without its prompt, then sends the prompt with them under its session. The
files are read off this computer's disk and sent up with `uploads.*` (`session-file-uploads`), and that machine keeps
them. Tests: `src/renderer/src/studio/environmentDiscovery.test.ts`, `NewAgentPanel.test.tsx`.
A browser tab is given no path for a file: for a chat already on another machine it holds the file until the send
(`src/renderer/src/utils/heldTabFiles.ts`), and its New chat asks for the file once that chat has started. Tests:
`src/renderer/src/utils/heldTabFiles.test.ts`,
`src/renderer/src/components/panels/agentChat/AgentChatView.paired.test.tsx`.
The phone's New chat offers the same places, one desktop at a time: its open projects, Open a folder, Import from
Git, New folder and No folder, in the project pill's pop-out, whose top row leads to the other desktops
(`mobile/src/features/conversations/ProjectPopout.tsx`), or on a screen where there is no New chat to open on
(`mobile/src/features/conversations/ChooseProjectScreen.tsx`). A touch screen has no
field to type a path in, so Open a folder walks the desktop's folders a screen at a time from its home folder, by the
same `files.listFolders` (`mobile/src/features/conversations/ChooseFolderScreen.tsx`). Import from Git takes a pasted
URL, or lists the repositories that the desktop's `gh` reaches (`versionControl.probeProviders` and
`versionControl.listRepositories`), and where `gh` is signed out it signs it in on the desktop with
`providers.signIn*`, opening the page in the phone's browser. It clones with `github.clone` into the folder the desktop
puts new projects in, shows `github.cloneProgress`, and opens New on the clone
(`mobile/src/features/conversations/GitImportScreen.tsx`, `mobile/src/features/conversations/gitImportLogic.ts`, the
calls in `mobile/src/api/tailnetWorkspaces.ts`). New folder makes the folder with `github.newProject`, never
published, in the folder the desktop puts new projects in or one walked to
(`mobile/src/features/conversations/NewProjectScreen.tsx`). A folder goes to `conversation.create` as `folder`, and to
`schedules.create` as `workspaceRoot`. Open a folder, Import from Git and New folder are offered only to a pairing
that holds the owner's grant there (`folderChats`, `gitClones`, `repositoryLists`, `githubSignIn` and `newProjects` in
`mobile/src/api/chatOffers.ts`). Tests: `mobile/src/features/conversations/folderPickLogic.regression.test.js`,
`mobile/src/features/conversations/gitImport.regression.test.js`, `mobile/src/api/gitImport.regression.test.js`,
`mobile/src/api/chatOffers.regression.test.js`, `mobile/src/api/conversationLaunch.regression.test.js`,
`mobile/src/api/scheduledAgents.regression.test.js`.
Tests: `src/renderer/src/components/workspace/agentComposer/MachineFolders.test.tsx`,
`src/renderer/src/components/workspace/agentComposer/machineFolderBrowse.test.ts`,
`src/renderer/src/studio/environmentFolders.test.ts`, `src/server/rpc/studio-file-system.test.ts`.
Tests: `src/main/conversation-launch-service.test.ts`, `src/renderer/src/components/workspace/agentComposer/NewAgentPanel.test.tsx`,
`src/renderer/src/components/workspace/agentComposer/ProjectSourceMenu.test.tsx`.
Its box sits at the foot of the pane, where an open chat's composer sits, under the brand's hound and one line
(`src/renderer/src/components/workspace/agentComposer/NewChatGreeting.tsx`). While the box is empty, the suggested
tasks in `src/renderer/src/components/workspace/agentComposer/suggestionBank.ts` type themselves into it in grey, drawn
over the field and never in it, and Tab puts the one showing in the box as its whole prompt
(`src/renderer/src/components/workspace/agentComposer/typedSuggestion.ts`). The phone's New chat has the same page, with
no suggestions: the painting, the hound and the line
(`mobile/src/features/conversations/NewChatGreeting.tsx`), and the open chat's composer at the foot. The phone's +
opens it on the project last picked or started in there (`mobile/src/features/conversations/useLastProject.ts`). Tests:
`src/renderer/src/components/workspace/agentComposer/typedSuggestion.test.tsx`,
`src/renderer/src/components/workspace/agentComposer/suggestionBank.test.ts`.
Its Worktree switch opens where the project's New chat last left it, kept per project in the launch settings
of the machine that runs the chats (`projectNewChatWorktree`, `src/shared/new-chat-memory.ts`): the server's
side is `src/server/agent-setup/new-chat-memory.ts`, the window's is
`src/renderer/src/components/workspace/agentComposer/useNewChatWorktreeMemory.ts` over
`src/renderer/src/studio/newChatMemory.ts`, and the phone's is `mobile/src/features/conversations/NewChatScreen.tsx`
over `mobile/src/api/tailnetWorkspaces.ts`. Wire: `newChatMemory.get` and `.set` (capability `new-chat-memory`).
Tests: `src/shared/new-chat-memory.test.ts`, `src/server/agent-setup/new-chat-memory.test.ts`,
`src/server/rpc/studio-agent-setup.test.ts`, `mobile/src/features/conversations/launchLogic.regression.test.js`.
The phone's New chat opens on the CLI, model and effort that were last picked there for the desktop. The desktop
keeps its own last pick in settings that a phone cannot read, so the phone keeps one pick for each desktop in
`mobile/src/storage/modelPicks.ts`, cut to what the desktop still offers by `restoredModelPick` in
`mobile/src/features/conversations/modelPickerLogic.ts`. Tests:
`mobile/src/features/conversations/modelPickerLogic.regression.test.js`.

**Chat list and a chat's rest** (sidebar, settle, snooze, mark unread, star): `src/renderer/src/components/workspace/WorkspaceSidebar.tsx`,
`src/renderer/src/components/workspace/sidebar/`; the decisions in `src/main/automation/conversation-lifecycle.ts`
and the rest sweep in `src/main/automation/workspace-settlement-sweep.ts`, wired to the core in
`src/server/core/studio-settlement.ts`. The sweep runs on every server, and a server that a desktop owns hears which of
its chats the desktop's windows have in front from `src/server/core/shown-chats-push.ts`
(`workspaceSync.setShownChats`). Wire: `chat-lifecycle` (`packages/studio-protocol/src/chat-lifecycle.ts`). Tests:
`src/main/automation/conversation-lifecycle.test.ts`, `src/server/core/studio-settlement.test.ts`,
`src/server/core/shown-chats-push.test.ts`.

**When a snoozed chat comes back**: the wake times are in `src/renderer/src/utils/workspaceSnooze.ts` and the menu's
pages, with Custom's day and time, in `src/renderer/src/components/workspace/sidebar/snoozePages.tsx`. The phone's are
`mobile/src/features/conversations/snoozeLogic.ts` and `SnoozeTimePicker` in `mobile/src/features/scheduled/ScheduleSheet.tsx`.
Each wake time is also a command for the chat in front (`chat.snooze.…`, beside `chat.markUnread`), with no key until
the person sets one, and a row of the command palette (`src/renderer/src/components/palette/chatCommands.ts`, tested in
`src/renderer/src/components/palette/chatCommands.test.ts`).

**The phone's chat list at launch** (the chats that the last launch left, drawn until each desktop answers): drawn and
saved by `mobile/src/features/conversations/ChatsContext.tsx`, with what the file holds in
`mobile/src/features/conversations/savedChatListLogic.ts` and the file itself in `mobile/src/storage/savedChatList.ts`.
Tests: `mobile/src/features/conversations/chatsContext.regression.test.js`,
`mobile/src/storage/savedChatList.regression.test.js`.

**Undo a Settle or a Snooze** (the toast's Undo, and ⌘Z outside a text field): the groups, the toast and the conflict
rule are in `src/renderer/src/components/workspace/sidebar/chatUndo.ts`, which the sidebar's Settle and Snooze feed for
every chat (`WorkspaceSidebar.tsx`), and the command is `chat.undo` (`src/renderer/src/commands/commandRegistry.ts`). An
undo goes back through the chat's own server by the row's own calls, and a newer change asked of the chat
(`onChatAsked` in `src/renderer/src/studio/pendingChatChanges.ts`) cancels it. The phone's own Undo toast is in
`mobile/src/features/conversations/ChatsContext.tsx`. Tests:
`src/renderer/src/components/workspace/sidebar/chatUndo.test.ts`.

**Going from chat to chat with the keyboard** (the number keys and their hints, next and previous chat, the next
chat that needs you): the sidebar's
chats on every machine as one list, and which of them are passed over, in
`src/renderer/src/components/workspace/sidebar/railChats.ts`; the order they are drawn in, read from the sidebar's tree,
in `src/renderer/src/components/workspace/manager/numberedChats.ts`; the hints on the rows in
`src/renderer/src/components/workspace/sidebar/useChatJumpHints.ts`; which chats wait on the person, and in what order,
in `src/renderer/src/components/workspace/nextWaitingChat.ts`. The commands run in
`src/renderer/src/components/workspace/WorkspaceManager.tsx`, which the sidebar hands every other machine's chats to
(`onEnvironmentChatsChange`), because no record here stands for one. The move on to the next chat after a Settle or a
Snooze of the one in front reads the same list (`handOffFrom` in
`src/renderer/src/components/workspace/WorkspaceSidebar.tsx`), and so does the Home badge on the app rail
(`chatsWantingYou`, added up in `src/renderer/src/components/workspace/useRailBadges.ts`). Tests:
`src/renderer/src/components/workspace/useRailBadges.test.tsx`,
`src/renderer/src/components/workspace/manager/numberedChats.test.ts`,
`src/renderer/src/components/workspace/nextWaitingChat.test.ts`,
`src/renderer/src/components/workspace/WorkspaceSidebar.otherMachinesParity.test.tsx`.

**Several chats at once in the sidebar** (Shift-click and ⌘-click or Ctrl-click, then one menu): the selection in
`src/renderer/src/components/workspace/sidebar/sidebarBulkSelection.ts`, the menu in
`src/renderer/src/components/workspace/sidebar/BulkChatContextMenu.tsx`, and what each item does in
`src/renderer/src/components/workspace/WorkspaceSidebar.tsx` (`runBulkAction`), which asks each chat's own machine. The
menu says how many of the chats each item reaches. Tests:
`src/renderer/src/components/workspace/WorkspaceSidebar.bulkSelect.test.tsx`,
`src/renderer/src/components/workspace/WorkspaceSidebar.otherMachinesParity.test.tsx`.

**Chat titles** (the name that a chat is listed by): the list names a chat by its workspace's name, which is set from
the first message and then by a model when model-written titles are on, in the process that runs the chat
(`src/main/text-generation/chat-titler.ts`). Each of a chat's agents also has a thread title, folded from its
transcript in `src/main/conversation-index.ts`. An ACP agent that names its session with a `session_info_update`
sets that thread title as a generated one, which never replaces a name the person typed
(`src/main/providers/acp-conversation-provider.ts`). Regenerate title (the row menu, `chat.regenerateTitle`, and a
selection's menu) is `conversation.regenerateTitle`, asked of the machine the chat lives on, this computer's included:
`regenerate` in the same titler, reached through `src/server/chat-lifecycle/chat-lifecycle-domain.ts`. F2 renames the
open chat in its row, on any machine (`src/renderer/src/components/workspace/WorkspaceSidebar.tsx`). Tests:
`src/main/text-generation/chat-titler.test.ts`, `src/main/automation/tailnet/tailnet-studio-chat-title.test.ts`,
`src/renderer/src/components/workspace/WorkspaceSidebar.otherMachinesParity.test.tsx`,
`src/main/conversation-index.test.ts`, `src/main/providers/acp-conversation-provider.test.ts`.

**How the chat list is grouped and what its rows draw** (By folder, By status, By date, By connection, All
chats; the row builder, with its presets Condensed, Medium and Verbose): the settings in
`src/renderer/src/store/slices/settingsSlice.ts` (`chatListView`, `chatRowLayout`), set from
`src/renderer/src/components/workspace/sidebar/ChatListGroupingMenu.tsx` and Settings ▸ Sidebar
(`src/renderer/src/components/settings/ChatRowBuilder.tsx`), the page that holds the chat list's own settings. The layout's pieces, presets, validation, the migration
from the old row style and the lines each row draws are in `src/renderer/src/components/workspace/sidebar/chatRowLayout.ts`;
the rows draw them in `src/renderer/src/components/workspace/sidebar/WorkspaceRow.tsx` and
`src/renderer/src/components/workspace/sidebar/RemoteConversationRow.tsx` (so a chat on a paired machine gets the same row) with the shared pieces in
`src/renderer/src/components/workspace/sidebar/rowParts.tsx` (`ProjectLine`, `RowPieces`) and
`src/renderer/src/components/workspace/sidebar/rowSeat.tsx`. What a row of this computer says of a chat with no session
(after a restart, or a move to another agent) is in `src/renderer/src/components/workspace/sidebar/restingChats.ts`, with
`src/renderer/src/components/workspace/sidebar/restingChats.test.ts`. A chat whose agent asked a question and ended its
turn still waits for the answer then: `awaitsAnswer` in `src/main/conversation-runtime.ts` reads that off the
transcript for the list, and `src/renderer/src/components/workspace/otherMachines/useChatsAskingAtRest.ts` marks the
chat in the window. The By connection
folds are in `src/renderer/src/components/workspace/sidebar/connectionSections.ts`. The phone's own settings are in
`mobile/src/features/conversations/chatGrouping.ts`. Tests:
`src/renderer/src/components/workspace/sidebar/chatRowLayout.test.ts`,
`src/renderer/src/components/settings/ChatRowBuilder.test.tsx`,
`src/renderer/src/components/workspace/sidebar/connectionSections.test.ts`,
`src/renderer/src/components/workspace/WorkspaceSidebar.groupChats.test.tsx`.

**Auto compact and self-compaction**: `src/main/conversation-auto-compact.ts` wired in
`src/server/core/studio-auto-compact.ts`; a compaction that is due keeps a WSL or SSH server up
(`src/server/core/background-work.ts`); an agent's own `conversation.compact` in
`src/main/automation/conversation-self-compact.ts`. A project's chat always compacts by itself, by rules of its own
(`docs/design/project-agents.md`). The default for chats left unset is Settings ▸ Chats
(`src/renderer/src/components/settings/AutoCompactChatsSetting.tsx`); a chat's own switch is in its menu
(`src/renderer/src/components/workspace/sidebar/contextMenus.tsx`). Whether a chat compacts by itself, which turns
its prompt cache mark blue (`src/renderer/src/components/workspace/PromptCacheMark.tsx`) and its cache notice calm,
is `src/renderer/src/components/workspace/chatAutoCompact.ts`; the phone's notice reads the listed chat's
`autoCompact` (`mobile/src/features/conversations/promptCache.ts`). Tests: `src/main/conversation-auto-compact.test.ts`,
`src/main/automation/conversation-self-compact.test.ts`, `src/renderer/src/components/workspace/chatAutoCompact.test.ts`,
`src/renderer/src/components/workspace/PromptCacheMark.test.tsx`.

**Files shown in a chat** (`file.view`, the inline editor): tool and ledger in `src/server/file-views/`,
card in `src/renderer/src/components/panels/agentChat/fileView/FileViewCard.tsx`; the phone's read-only
card in `mobile/src/features/conversations/ShownStepCards.tsx`. Wire: `fileViews.*`
(capability `file-views`, `packages/studio-protocol/src/file-views.ts`). Doc: `docs/conversations.md`
("Files shown in the chat"). Tests: `src/server/file-views/file-views.test.ts`,
`src/renderer/src/components/panels/agentChat/fileView/FileViewCard.test.tsx`,
`mobile/src/features/conversations/shownSteps.regression.test.js`.

**Surfaces that a chat's agent draws** (`surface.show`, `surface.ask` and the rest): tools, the record
of each surface, the check, and what a press on a masked one means (`agent-surface-press.ts`) in `src/server/agent-surfaces/`; the card in
`src/renderer/src/components/panels/agentChat/agentSurface/AgentSurfaceCard.tsx`, drawn from
`src/renderer/src/components/panels/agentChat/transcriptCards.tsx`. Wire: `agentSurfaces.*` (capability
`agent-surfaces`, `packages/studio-protocol/src/agent-surfaces.ts`). Doc: `docs/design/extension-surfaces.md`
(section 16). Tests: `src/server/agent-surfaces/agent-surfaces.test.ts`,
`src/renderer/src/components/panels/agentChat/agentSurface/AgentSurfaceCard.test.tsx`.

**Secrets that a chat's agent asks for** (`secret.ask`, `secret.fetch`): the asks, where a value is kept and
for how long, and the tools in `src/server/agent-secrets/`; the request that carries a value in
`src/main/module-host/secret-request.ts`, shared with the extensions' secrets (`src/main/module-host/module-secrets.ts`);
the masking of a saved value in what a chat records in `src/server/agent-secrets/secret-mask.ts` and
`src/main/conversation-secret-stream.ts`. The card is
`src/renderer/src/components/panels/agentChat/secretAsk/SecretAskCard.tsx`, and the phone's is
`mobile/src/features/conversations/SecretAskCard.tsx`. Wire: `agentSecrets.*` (capability `agent-secrets`,
`packages/studio-protocol/src/agent-secrets.ts`). An extension's own box is the catalogue's SecretField
(`src/renderer/src/components/extensions/components/componentsSecret.tsx`), saved with `surfaces.saveSecret`.
A dog bot's keys for web APIs are kept by its desktop instead (`src/server/residents/key-tools.ts`), and
`forFilesOnly` in `agent-secret-tools.ts` leaves its own server the `file` kind.
While an ask waits, the chat's phase is `waiting_for_input`, as with an open question: `waitingSince` in
`agent-secrets.ts`, read by `src/main/conversation-runtime.ts` (`personAwaitedSince`) and wired in
`src/server/core/studio-core.ts`, which also gives such a chat its session again after a restart.
Tests: `src/server/agent-secrets/agent-secrets.test.ts`, `src/main/conversation-secret-stream.test.ts`,
`src/main/conversation-runtime-person-awaited.test.ts`, `src/server/core/studio-secret-waits.test.ts`,
`src/renderer/src/components/panels/agentChat/secretAsk/SecretAskCard.test.tsx`,
`src/renderer/src/components/extensions/components/componentsSecret.test.tsx`, and end to end in
`src/seams/studioRpcSeam.test.ts`.

**Sub-agents** (a chat's agents as chats of their own): `src/main/subagent-lifecycle.ts`,
`src/main/automation/subagent-tools.ts`; in the view `src/renderer/src/components/panels/agentChat/SubagentChatHost.tsx`
and `subagentStatus.tsx`; the list's rows in `chatSubagents.tsx`. One opens in its chat's Work tab, always through `openSubagentView` in
`src/renderer/src/components/panels/agentChat/subagentViewStack.ts` (tests: `subagentBeside.test.tsx` there). With `worktree: true` it works in a worktree of
its own, cut by `src/main/conversation-launch-service.ts` and brought back by
`src/main/worktree-pool/chat-folder-guard.ts`. A finished one is given another
task in its same CLI session with `subagent.resume`, and its row counts the rounds. One that a usage limit stopped is
resumed as a new round when the limit resets (`src/main/usage-limits/resume.ts`, wired in `src/server/core/studio-core.ts`),
and its row says until when it waits. One whose CLI is not signed in has that CLI's sign-in in the chat that started
it, under the row that says it failed (placed by `src/shared/subagent-sign-in-place.ts`, drawn by
`src/renderer/src/components/panels/agentChat/SubagentSignIn.tsx`; the phone's in
`mobile/src/features/conversations/ConversationScreen.tsx`), and the server that ran the sign-in gives it its task again
as a new round (`src/main/subagent-sign-in.ts`). Doc: `docs/conversations.md`
("Subagents as full chats"). Tests: `src/main/automation/subagent-tools.test.ts`,
`src/server/core/subagent-resume.test.ts` (a resume end to end, through the host and the runtime),
`src/main/subagent-sign-in.test.ts`, `src/renderer/src/components/panels/agentChat/SubagentSignIn.test.tsx`.

**Plugin offers in a chat** (`plugin.offer`): `src/main/automation/plugin-tools.ts`,
`src/renderer/src/components/panels/agentChat/pluginOffer/PluginOfferCard.tsx`; the phone's card, which
says to install it on the desktop, in `mobile/src/features/conversations/ShownStepCards.tsx`.
Tests: `src/main/automation/plugin-tools.test.ts`, `mobile/src/features/conversations/shownSteps.regression.test.js`.

**Command-line tool offers in a chat** (`plugin.offer_tool`): the tools an agent may offer, and the commands that
install and sign in each one, in `src/shared/cli-tools.ts`; the tool in `src/main/automation/cli-tool-offer.ts`; the
check of whether a tool is in (`commandLineTools.check`) in `src/server/git/cli-tool-check.ts`; the card, which runs
the install and the sign-in in a terminal on this computer, in
`src/renderer/src/components/panels/agentChat/pluginOffer/CliToolOfferCard.tsx`. The phone draws it as a plugin offer.
Tests: `src/main/automation/cli-tool-offer.test.ts`.

**Scheduled messages and usage-limit resumes**: `src/main/scheduled-messages/scheduled-messages.ts`,
`src/server/core/studio-scheduled-messages.ts`, `src/main/usage-limits/`; what extensions read of them in
`src/main/module-host/module-usage-limits.ts`. A reading older than five minutes is read again when a window's list of
limits opens or a paired device opens a chat (`src/main/usage-limits/refresh.ts`): the CLI is asked, and no message is
sent. A resume covers the chat, a sub-agent that the app runs, and the
sub-agents of an agent CLI that the limit stopped, which its parent's resume names. The same ledger sends on the
chats and sub-agents that a restart, an update or a crash cut short: written down as the server stops
(`recordRestart`, a leg of `src/server/desktop/desktop-server.ts` and of `studio-core.ts`'s own shutdown), and after
a crash read from the runtime's open turns (`recoverInterruptedTurns` in `src/main/conversation-runtime.ts`). For
the minute before one goes out, its chat's tray row says that the app restarted, with Cancel
(`src/renderer/src/components/panels/agentChat/usageLimitResume.tsx`). Tests: `src/main/usage-limits/resume.test.ts`.

**Schedule on the composer's "+"** (quick times, recent repeats, Custom…; a message sent later in a chat, a New chat
started later): `src/renderer/src/components/workspace/agentComposer/schedule/ScheduleMenu.tsx`, the times in
`src/renderer/src/components/workspace/agentComposer/schedule/sendTime.ts`; the phone's page in
`mobile/src/features/scheduled/schedulePage.ts` and `mobile/src/features/scheduled/SchedulePageView.tsx`.
Tests: `src/renderer/src/components/workspace/agentComposer/schedule/ScheduleMenu.test.tsx`,
`src/renderer/src/components/workspace/agentComposer/schedule/sendTime.test.ts`, `mobile/src/features/scheduled/schedule.regression.test.js`.

**Importing CLI sessions** (the conversations a person had outside BuildDog in Claude Code, Codex, OpenCode or
Grok, each copied into BuildDog's folder for its agent): `src/main/conversation-import/conversation-import-service.ts`,
with a reader for each agent beside it (`claude-code-sessions.ts`, `codex-sessions.ts`, `opencode-sessions.ts`,
`grok-sessions.ts`), and the record of the OpenCode and Grok sessions that BuildDog's own chats ran, which the import
leaves out (`chat-session-record.ts`). The picker, with its ranges and their counts and sizes, is
`src/renderer/src/components/onboarding/ConversationImportPicker.tsx`, its model `conversationImport.ts` beside it. It
is shown by first-run setup's chats step (`src/renderer/src/components/setup/steps/chats.tsx`), the first-run card
(`ConversationImportCard.tsx`) and Settings ▸ Agents (`src/renderer/src/components/settings/ConversationImportSettings.tsx`).
Setup's projects step reads the same scan (`src/renderer/src/components/setup/steps/importedChats.ts`). Wire:
`conversationImport.scan` and `.import` under `chat-stores` and `conversation-import-every-agent` in
`packages/studio-protocol/src/chat-stores.ts`. Doc: `docs/compatibility.md`.
Tests: `src/main/conversation-import/conversation-import-service.test.ts`,
`src/main/conversation-import/chat-session-record.test.ts`,
`src/renderer/src/components/onboarding/conversationImport.test.ts`,
`src/renderer/src/components/onboarding/ConversationImportPicker.test.tsx`,
`src/renderer/src/components/setup/steps/importedChats.test.ts`.

**Chat export**: `src/main/chat-export/`.

## Agents in terminals

**Terminal agents and terminals**: `src/server/terminals/studio-terminals.ts`, `src/main/agent-launch-service.ts`,
the view `src/renderer/src/components/panels/TerminalView.tsx`. Wire: `terminals.*` (owners only,
`packages/studio-protocol/src/terminals.ts`). Tests: `src/main/agent-launch-service.test.ts`.
A first message the CLI never read (`src/main/deferred-prompt-delivery.ts`, taken with
`terminal.takeUndeliveredPrompts`) is kept in its agent's pane with Copy message
(`src/renderer/src/components/panels/terminalAgent/ReturnedPromptRows.tsx`, `src/renderer/src/store/returnedPromptStore.ts`,
`src/renderer/src/utils/undeliveredPrompt.ts`). Tests: `src/renderer/src/components/panels/terminalAgent/ReturnedPromptRows.test.tsx`,
`src/renderer/src/utils/undeliveredPrompt.test.ts`.

**A chat's terminals, on the machine it runs on** (the pane's Terminal, a layout terminal tab, `terminal.new`):
the shell opens where the chat runs, in its folder or worktree there. A chat of this computer, a WSL distribution's
included (`wsl.exe` here), opens it through the window's own Studio. A paired desktop's chat opens it through that
desktop's own server, over this window's connection to it, in the chat's folder as that desktop spells it, which only
the owner's own device may (`terminal.*` is an owner's, and `machine:operate` makes a pairing the owner's there). An
SSH machine's chat opens it through that machine's own server, over the window's connection there, which is the
owner's. That server runs terminals with the terminal module that its install put beside it: the server tree carries
one build for each kind of machine in its `pty` folder (`writePtyTargets` in `scripts/build-server.mjs`; the macOS
builds from the npm package, the Linux ones compiled at release on Ubuntu 24.04 runners of each processor in
`.github/workflows/release.yml`), and `buildInstallArchive` in `src/main/environments/ssh/ssh-install.ts` sends the
machine's own as `node_modules/node-pty/`. A machine with no build, or a glibc older than 2.34, runs without terminals,
and its notes in Settings say why (`terminalsNote`). A WSL
distribution's own server never runs them, so a chat there that a paired desktop carries this window to opens none:
only the desktop that holds the distribution does. What each server says of itself when this window connects
(`src/renderer/src/studio/serverTerminals.ts`) decides whether the pane's "+" menu offers Terminal, and a chat without
one says where to open it. Tests: `src/renderer/src/components/panels/agentChat/paneTerminalsElsewhere.test.tsx`. Where a chat's terminals run is `paneReachOf` in
`src/renderer/src/components/panels/agentChat/paneChat.ts`; the client of one Studio's terminals, the window's or
another environment's (`terminalsOn`), is `src/renderer/src/studio/terminals.ts`; the pane is
`src/renderer/src/components/panels/PlainTerminalPanel.tsx` (what a Mac's Option and Command send with the arrows is
`src/renderer/src/utils/terminalLineEditKeys.ts`), and the folder there is `useChatFolderThere` in
`src/renderer/src/components/panels/agentChat/paneFolder.ts`. The chat's shells that are already running there,
opened from any window, that desktop's own included, are read off that server's list (`terminalSessionsStoreOn` in
`src/renderer/src/hooks/terminalSessionsStore.ts`, `useChatShells` in `paneChat.ts`). They are lines on the chat's
sidebar row (`shellLinesThere` in `src/renderer/src/components/workspace/terminalLines.ts`), and the terminal keys
(`terminal.focus` on Cmd+J, `terminal.newFromTerminal`, `terminal.stop`) focus, open and stop them as a local chat's.
A paired chat's layer that is not in front has its shells' output held on that server, as a local layer's is
(`pairedShellPaints` in `src/renderer/src/components/workspace/manager/terminalPaintVisibility.ts`). The same holds
for an SSH machine's chat, whose shells its own server lists, and for a chat on a machine that a paired desktop
carries this window to (`relay:`), over the carried connection. A CLI agent's
terminal there is not drawn here: it would need a record of the agent. The phone has no terminals. Tests:
`src/renderer/src/studio/terminals.test.ts`, `src/renderer/src/studio/terminals.paired.test.ts`,
`src/renderer/src/studio/terminals.reconnect.test.ts` (a pane whose connection drops is sent only what it missed),
`src/renderer/src/components/panels/agentChat/paneChat.test.ts`,
`src/renderer/src/components/panels/agentChat/paneChat.shells.test.tsx`,
`src/renderer/src/hooks/terminalSessionsStore.elsewhere.test.ts`,
`src/renderer/src/components/workspace/manager/terminalPaintVisibility.test.ts`,
`src/main/environments/ssh/ssh-install.test.ts`, and the SSH machines CI job's
`src/main/environments/ssh/ssh-environment.docker.test.ts`, which opens a shell on the test machine.

**Project knowledge base** (Settings ▸ Knowledge, "+" ▸ Knowledge base in New chat and in a chat, and
New chat's knowledge chip): a folder, a GitHub repository kept as a local copy, or an MCP server, per
project, on the machine that runs the chat. The setting is `projectKnowledgeRoots`; its kinds, the
one line a chat's agent is told and how a folder kept before the kinds is read are
`src/shared/knowledge-base.ts`. The server's side is `src/server/agent-setup/knowledge-bases.ts` (read,
set, the repository's copy and pull in `src/main/knowledge-repositories.ts`, and what each starting
chat is given), asked by `src/main/conversation-runtime.ts` (`knowledgeBaseFor`) and handed to the
providers as `knowledgeBase`: Claude's system-prompt append and an extra directory, Codex's developer
instructions, an ACP agent's first message and reads. One set, changed or removed while a chat is open
reaches that chat with its next message: the runtime compares `knowledgeBaseKeyFor` at each message
(`followKnowledgeBase`), puts the line ahead of the message, and hands the folder and MCP server to the
provider's `setKnowledgeBase`. The pages are
`src/renderer/src/components/workspace/agentComposer/KnowledgeBaseMenu.tsx` and `KnowledgeBaseChip.tsx`
over `src/renderer/src/studio/knowledgeBases.ts`. A folder on this computer is chosen in the window's own
folder dialog, and a folder on another machine (WSL, a paired machine) in
`src/renderer/src/web/FolderBrowserDialog.tsx`, which walks that machine's folders (`files.listFolders`). Settings is
`src/renderer/src/components/settings/ProjectKnowledgeList.tsx`; the phone's "+" pages are
`mobile/src/features/conversations/KnowledgeBaseSheet.tsx`. A terminal launch still names a folder kind
in the host-context document's knowledge section (`src/shared/project-knowledge.ts`,
`src/shared/host-context/document.ts`). In the conversation, the runtime marks each step that reads
inside the knowledge folder, or calls its MCP server, as it starts (`knowledge` on `tool_started`,
classified by `packages/conversation-protocol/src/knowledgeSteps.ts`); a run of reads is one row with
the knowledge glyph and a search is its question and sources, cut from the turn's folds by
`packages/conversation-timeline/src/knowledgeRuns.ts` and drawn by
`src/renderer/src/components/panels/agentChat/toolRows/KnowledgeRows.tsx` and the phone's
`mobile/src/features/conversations/KnowledgeStepRows.tsx`. Wire: `knowledgeBase.get`, `.set` and
`.repositories` (`knowledge-base`) and `knowledge.resolveRoot` (`agent-setup`), both in
`packages/studio-protocol/src/agent-setup.ts`. Tests: `src/shared/knowledge-base.test.ts`,
`packages/conversation-protocol/test/knowledge-steps.test.ts`,
`packages/conversation-timeline/test/knowledgeRuns.test.ts`,
`src/renderer/src/components/panels/agentChat/toolRows/KnowledgeRows.test.tsx`,
`mobile/src/features/conversations/knowledgeStepLogic.regression.test.js`,
`src/server/agent-setup/knowledge-bases.test.ts`, `src/main/conversation-runtime-knowledge.test.ts`,
`src/server/rpc/studio-agent-setup.test.ts`,
`src/renderer/src/components/workspace/agentComposer/KnowledgeBaseMenu.test.tsx`,
`src/renderer/src/components/panels/agentChat/AgentChatView.paired.test.tsx`.

## The MCP gateway (agents' tools)

**BuildDog's MCP server**: dispatch in `src/main/automation/mcp-dispatch.ts`, the socket in
`src/main/automation/mcp-socket-server.ts`, the core's tools composed in `src/server/core/studio-gateway.ts`,
mutation classes in
`src/main/automation/studio-gateway-tools.ts`, what a paired device may call in
`src/main/automation/tailnet/tailnet-scopes.ts`. The listed tools are recorded in
`src/main/automation/__fixtures__/gateway-tools-list.json`. Doc:
`docs/connecting-an-mcp-client.md`. Tests: `src/main/automation/tailnet/tailnet-device-mcp-reach.test.ts`.
A tool that waits (`subagent.*` and `conversation.wait` with a wait, `surface.ask`) starts with `beginGatewayWait` in
`src/server/tools/client-tool-gateway.ts`, which cuts the wait to what the agent's CLI holds a call open for and says when
the agent gave up. Codex's limit is set in `src/main/codex-mcp-overrides.ts`. Tests: `src/main/automation/mcp-dispatch.test.ts`.

**The short list of tools** (an agent that sends its model every tool it is given is listed a few of ours and
`tool_search`, which adds the tools it finds to that connection's own list, so each is then called, asked about, shown and
audited by its own name; OpenCode 1.x): `src/main/automation/short-tool-list.ts`, used by `mcp-dispatch.ts`. The profile's
`shortToolList` in `src/main/providers/acp-conversation-provider.ts` switches it on, and the stdio bridge declares it on
connect. Tests: `src/main/automation/short-tool-list.test.ts`.

**Agent-to-chat tools** (`conversation.send`, `.read`, `.wait`, `.interrupt`): `src/main/automation/conversation-chat-tools.ts`;
`conversation.create`, `.settle` and the rest in `src/main/automation/conversation-tools.ts`.
Both `conversation.send` and `conversation.create` take `images`, the paths of pictures on this machine, which
`src/main/automation/conversation-images.ts` reads. They reach the chat as a person's pictures do: the host's own
uploads for a chat here, and `uploads.*` on the machine that holds one elsewhere (`stageImages` in
`src/server/core/studio-gateway.ts`, `environmentImageUploads` in `src/server/core/environment-chat-calls.ts`). A chat
created on another machine starts without its prompt, which then follows as a send with the pictures.
Tests: `src/main/automation/conversation-chat-tools.test.ts`, `src/main/automation/conversation-tools.test.ts`.

**Other machines for agents** (`machine.list`): the other machines this computer reaches (paired desktops, SSH
machines, WSL distributions, chat containers), whether each answers, and the chats on each by address, in
`src/server/core/machine-tools.ts`. The machines come from the shell's environment registry
(`SHELL_METHODS.environmentList` in `src/server/desktop/server-methods.ts`, answered in `src/main/app-services.ts`).
A paired desktop is asked on the connection that the mesh already holds to it
(`src/server/core/paired-desktop-clients.ts`, over `askStudio` in
`src/main/automation/tailnet/tailnet-mesh-service.ts`). A guest device is refused it
(`src/main/automation/tailnet/tailnet-scopes.ts`). A server with no shell (a WSL distribution's, an SSH machine's or a
chat container's) lists no other machine and says where it runs instead, from what the desktop told it when it started
it (`src/server/core/server-place.ts`). Tests: `src/server/core/machine-tools.test.ts`.
The chat tools reach a chat on any of them by its address: `place` and the calls there in
`src/server/core/environment-chat-calls.ts`, `studioChatControl` in `src/server/core/studio-gateway.ts`. A paired
desktop's chat goes over the pairing, held there to the pairing's grant and to the caller's limit. Tests:
`src/server/core/environment-chat-calls.test.ts`, `src/server/core/studio-gateway-chat-tools.test.ts`.

## Worktrees

**Worktree pool** (`worktree.lease`, Settings ▸ Worktrees): `src/main/worktree-pool/worktree-pool-service.ts`
(lease `pool-lease.ts`, return `pool-return.ts`, give-back `pool-idle.ts`), wired in
`src/server/core/studio-worktree-pool.ts`; the agent worktree cleanup in `src/main/agent-worktree-cleanup.ts`,
scheduled by `src/main/agent-worktree-sweeps.ts` on the server, and asked for by an agent for the person through
`worktree.cleanup` (`src/main/worktree-pool/worktree-pool-tools.ts`), with its plan in
`src/shared/agent-worktree-cleanup-plan.ts`; Settings in
`src/renderer/src/components/settings/WorktreesSettingsTab.tsx`. Wire: `worktrees.*`
(`packages/studio-protocol/src/worktrees.ts`). Doc: `docs/design/worktree-pool.md`.
Tests: `src/main/worktree-pool/worktree-pool-service.test.ts`, `src/main/agent-worktree-cleanup.test.ts`,
`src/main/agent-worktree-sweeps.test.ts`.

## Other machines

**Paired machines and devices over the tailnet**: `src/main/automation/tailnet/` (gateway server, devices,
mesh), the window's side in `src/renderer/src/components/remote/` and
`src/renderer/src/components/settings/RemoteTailnetSettingsTab.tsx`, whose one list of who has access (devices, MCP
clients and apps) and its Add menu are `src/renderer/src/components/settings/AccessList.tsx`. What Remove access asks is
`src/renderer/src/components/remote/removeAccess.ts`, and what it then takes away is `createStudioTailnetDomain` in
`src/server/core/studio-rpc.ts`. A paired desktop's chats through
`src/renderer/src/components/panels/agentChat/pairedChat.ts`. What opens beside such a chat (its Files, Git, editor and
terminals, each asked of that desktop's own server) is `paneReachOf` in
`src/renderer/src/components/panels/agentChat/paneChat.ts`. What the window keeps of other machines while they are
away: each machine's last-known chat list in `src/renderer/src/studio/environmentChatsCache.ts`, and each chat's
last-known conversation, drawn read only while its machine is not connected, in
`src/renderer/src/studio/environmentChatSnapshots.ts` (tests beside each). Doc: `docs/conversations.md` ("Remote
connection over the tailnet"), `docs/compatibility.md`. Tests: `src/main/automation/tailnet/tailnet-device-reach.test.ts`,
`tests/cross-client/`.
The window's connection to each machine is `src/renderer/src/studio/environmentStudio.ts`: how soon a dead line is
replaced, and `wakeEnvironmentStudio`, by which a connection tries again at once when the window is seen again, the
computer wakes (`sendComputerWoke` in `src/main/ipc/window-ipc.ts`), the machine is found answering, or the person
presses Reconnect or Try again (`retryEnvironmentRoute` in `src/renderer/src/hooks/useEnvironments.ts`). Tests:
`src/renderer/src/studio/environmentStudio.stall.test.ts`. How long something has run is counted on the clock of the
machine that it runs on (`StudioClient.clockOffset`, measured by `server.ping`): `src/renderer/src/studio/serverClock.ts`
for a chat view and a sidebar row, and `mobile/src/features/conversations/desktopClock.ts` on the phone. Tests:
`src/renderer/src/studio/serverClock.test.tsx`.

**The places that the owner's machines share** (every SSH machine, WSL distribution, container made by hand and
paired machine that a desktop knows, learned by the owner's other devices): the wire in
`packages/studio-protocol/src/places.ts` (`places.list`, `places.changed`, capability `shared-places`); the merge in
`src/shared/shared-places.ts`; the server's list, its cache and its asking of the paired machines in
`src/server/places/shared-places-service.ts`, answered in `src/server/rpc/studio-shared-places.ts`; this desktop's
own places, read from the registry of places, in `src/main/environments/own-places.ts`. Introductions to a machine on
the tailnet that a device learned (`places.introduce`, `places.admit`): both halves in
`src/server/places/introductions.ts`, the background asking in `src/server/places/introduction-driver.ts`, the device
that is minted in `src/main/automation/tailnet/tailnet-service.ts` (`admitIntroduced`), and the pairing that is kept in
`src/main/automation/tailnet/tailnet-mesh-service.ts` (`adoptIntroduction`). A container made by hand on another desktop
becomes a `relay:` route through it, and so do its WSL distributions and SSH machines when this desktop is the owner's
own there (`learnedPlacesOf` in `src/shared/shared-places.ts`, `src/main/environments/desktop-environments.ts`). A learned
SSH machine can also be opened with this computer's own ssh, by `src/main/environments/ssh/learned-ssh.ts`, which no screen calls
yet. Doc: `docs/compatibility.md`.
Tests: `src/shared/shared-places.test.ts`, `src/server/places/shared-places-service.test.ts`,
`src/server/rpc/studio-shared-places.test.ts`, `src/main/environments/own-places.test.ts`,
`packages/studio-protocol/test/places.test.ts`, `src/server/places/introductions.test.ts`,
`src/server/places/introduction-driver.test.ts`, `src/main/environments/ssh/learned-ssh.test.ts`. End to end,
with three real servers paired over their tailnet listeners (the list, introductions, the editor across machines,
revokes, forgets, removed machines and the active client): `src/server/places/machine-hub-e2e.test.ts`.

**A machine's name, kind and colour** (how another machine is drawn and what it is called; the owner's desktops
keep them the same, and a phone shows the name that its desktop sends): the identity, the stored override and the one resolver
`machineNameOf` in `src/shared/machine-identity.ts`, kept in the launch settings as `machineMarks`
(`packages/studio-protocol/src/agent-settings.ts`); the window's hooks in
`src/renderer/src/hooks/useMachineIdentity.ts`; the name field in
`src/renderer/src/components/remote/MachineNameField.tsx`, drawn on a paired desktop's row in Settings ▸ Remote access
(`src/renderer/src/components/remote/MachineRow.tsx`), on this device's own row there, and in the popover that a machine's mark opens in Settings ▸ Machines
(`src/renderer/src/components/settings/MachineMarkPicker.tsx`); the label a phone is sent in
`src/main/automation/tailnet/tailnet-conversation-machine.ts`. The home machine keeps the
marks the same on the owner's desktops (`src/server/home-machine/items.ts`). The phone takes its
desktop's name in `withDesktopName` (`mobile/src/api/tailnetTransport.ts`) and sends a rename with `renameDesktop`
(`mobile/src/api/desktopReads.ts`). Doc: `docs/compatibility.md`. Tests:
`src/shared/machine-identity.test.ts`, `src/renderer/src/components/remote/MachineRow.test.tsx`,
`src/main/automation/tailnet/tailnet-conversation-machine.test.ts`.

**Where each agent runtime keeps its config folder**: `src/server/platform/agent-config-dirs.ts` answers it for
every runtime that BuildDog starts, both for the agents that BuildDog starts and for the person's own global folder,
from a home, an environment and a platform. The agents that BuildDog starts use BuildDog's own folder for each
runtime, in the agents folder of BuildDog's folder in the home: every launch sets the runtime's variable from `agentConfigLaunchEnv` (terminal
launches in `src/main/terminal-launch.ts`, the chat providers in `src/main/providers/`, sign-ins in
`src/server/machine/machine-sign-in.ts` and text generation). `scripts/lint-agent-config-dirs.mjs`, run by
`npm run lint`, refuses a path into one of those folders that is built anywhere else, and
`scripts/check-agent-config-dirs.mjs` (`npm run check:agent-config-dirs`) asks each installed CLI whether its variable
keeps it away from its global folder. Tests: `src/server/platform/agent-config-dirs.test.ts`.

**The home machine** (which one of the owner's desktops the others copy their settings from, and how each one stands
with it): the wire is `packages/studio-protocol/src/home-machine.ts`, under `home-machine`, answered in
`src/server/rpc/studio-home-machine.ts`. The server's side is `src/server/home-machine/`: `home-machine-service.ts` for
the choice, the sync and what waits, `compare.ts` for the rule, `items.ts` for what this machine has of each item,
`home-store.ts` for the choice and the bases in the data folder, and `replaced-items.ts` for the backup of what a sync
wrote over. The files of each runtime's setup are listed in `src/server/agent-sync/runtime-setups.ts`, and read and
written in `src/server/agent-sync/setup-files.ts`, which swaps home folders and leaves out BuildDog's own entries. Each
preference has a name of its own in `src/shared/person-preferences.ts`. The titles setting, the writing style and
Settled chats are the server's, and a window follows them with `src/renderer/src/utils/heldSettingSync.ts`. The window reads and sets it, for its own desktop and for a paired one over its connection
to it, through `src/renderer/src/studio/homeMachine.ts`. The card in Settings ▸ Machines and the lines on a paired
desktop's row are `src/renderer/src/components/settings/HomeMachineSection.tsx`. The toast for what a sync replaced, and
the one suggestion to choose a home machine, are `src/renderer/src/components/workspace/useHomeMachineToasts.ts`. The
words are `settings.homeMachineSection` and `workspace.useHomeMachineToasts` in `src/shared/copy/en.ts`. Doc:
`docs/design/home-machine.md`. Tests: `src/server/home-machine/home-machine.test.ts` (two and three desktops in one
process), `src/server/home-machine/compare.test.ts`, `src/server/rpc/studio-home-machine.test.ts`,
`src/shared/person-preferences.test.ts`, `src/renderer/src/utils/heldSettingSync.test.ts`, two real servers in
`tests/cross-client/home-machine.ts`, `src/renderer/src/components/settings/HomeMachineSection.test.tsx`,
`src/renderer/src/components/workspace/useHomeMachineToasts.test.tsx`.

**Which setup a machine's agents use** (BuildDog's own, the default, or the person's existing global setup, which
does not sync): the setting in `src/server/platform/agent-setup-mode.ts`, kept in the data folder and read by every
launch through the context that `agent-config-dirs.ts` takes; the service, which keeps a machine in global mode from sharing
its setup files, in `src/server/machine/agent-setup-mode-service.ts`; `agentSync.setup`, `agentSync.setSetup` and the push
`agentSync.setupChanged` under `agent-sync-setup` in `packages/studio-protocol/src/agent-sync.ts`. Each chat records
the setup that it started in on its agent record (`AgentState.agentSetup`, written in `src/server/core/studio-core.ts`).
Switching back to BuildDog's own setup takes BuildDog's entries out of the global folders (`removeFromGlobalFolders` in
`src/main/integrations/integration-boot.ts`). The choice in Settings ▸ Agents and on a paired desktop's row in
Settings ▸ Machines is `src/renderer/src/components/settings/AgentSetupChoice.tsx`, and on the phone
`mobile/src/features/settings/DesktopAgentSetup.tsx`. Tests: `src/server/machine/agent-setup-mode-service.test.ts`,
`src/server/platform/agent-config-dirs.test.ts`, `src/main/integrations/integration-boot.test.ts`.

**The person's settings on every machine a desktop owns** (auto compact, the branch prefix, the last CLI, the permission level that each CLI defaults to, dictation,
the models added to and hidden from each CLI, model-written titles and the writing style, Settled chats and the
usage-limit resume switch and which setup the agents read, carried to each WSL distribution, SSH machine and chat container; and a WSL distribution's
own CLI commands and launch environment, to that distribution alone): the list of what travels and what stays, which
the type check holds every launch setting to, in `src/shared/person-settings.ts`; the desktop's push, on connect and
on each change, and the usage-limit switch read back from a chat's "Always resume at reset", in
`src/server/core/person-settings-push.ts`, wired for WSL in `src/server/core/studio-core.ts` and for SSH machines and
containers in `src/server/desktop/desktop-server.ts`; the server's side in
`src/server/core/person-settings-receiver.ts`; `personSettings.apply` in
`packages/studio-protocol/src/agent-settings.ts`; a distribution's environment exported by `getTerminalEnv` in
`src/main/terminal-launch.ts`. Doc: `docs/launch-settings-ownership.md`. Tests: `src/shared/person-settings.test.ts`,
`src/server/core/person-settings-push.test.ts`, `src/server/core/person-settings-receiver.test.ts`, and with a
desktop's core and a server's core over real RPC, `src/server/core/person-settings-e2e.test.ts`.

**The one-time import of the person's existing agent setup** (each runtime's global folder copied into its
folder in BuildDog's own setup, without logins, history, sessions or caches, and an older chat's session copied the
first time that it resumes): `src/server/agent-setup-import/` (`setup-import.ts` for what is copied and the paths
pointed at BuildDog's folder, `session-copy.ts` for one session, which the conversation import can call, and its
shell lines for a WSL terminal chat, `agent-setup-import-service.ts` for when it runs and the record in the data
folder). The core runs it on an upgrade and makes every agent start wait for it (`src/server/core/studio-core.ts`,
`beforeSessionStart` in `src/main/conversation-runtime.ts`, `beforeAgentStart` in `src/main/terminal-runtime.ts`).
The first-run setup's wire is `agentSync.importOffer` and `agentSync.import` under `agent-setup-import` in
`packages/studio-protocol/src/agent-sync.ts`, answered in `src/server/rpc/studio-agent-sync.ts`. First-run setup's
setup step offers it (`src/renderer/src/components/setup/steps/agentSetup.tsx`), and so does Settings ▸ Agents when
the machine switches from the existing setup to BuildDog's own while it is still open
(`src/renderer/src/components/settings/AgentSetupImportRows.tsx`). Doc:
`docs/compatibility.md`. Tests: `src/server/agent-setup-import/setup-import.test.ts`,
`src/server/agent-setup-import/session-copy.test.ts`,
`src/server/agent-setup-import/agent-setup-import-service.test.ts`.

**The home machine on the phone** (under a paired desktop in Settings: which machine is home, choosing another, what
waits on that desktop and why, and keeping its own settings): the card in
`mobile/src/features/settings/DesktopHomeMachine.tsx`, its words in `mobile/src/features/settings/homeMachineLogic.ts`,
and its reads and changes over `homeMachine.*` in `mobile/src/api/desktopReads.ts`. Doc: `docs/design/home-machine.md`.
Tests: `mobile/src/features/settings/desktopHomeMachine.regression.test.js`,
`mobile/src/api/desktopReads.regression.test.js`.

**A container's agent setups** (a chat's own container takes the desktop's, whether a home machine is chosen or not):
the desktop reads them as the home machine shares them and sends them when it makes the container, each time that it
connects to it again, and each time that it reads a setup that changed (`src/main/environments/container/container-agent-setups.ts`, told by the server's
`agents.setups-changed` event). The container's server writes them into its agents' folders in the container's
own home, through `agentSync.receiveSetups` under `container-agent-setups`
(`src/server/agent-sync/container-setups.ts`). A desktop in global mode sends nothing. Tests:
`src/server/agent-sync/container-setups.test.ts`, `src/server/rpc/studio-agent-sync.test.ts`,
`packages/studio-protocol/test/agent-sync.test.ts` and
`src/main/environments/container/container-agent-setups.test.ts`.

**SSH machines**: `src/main/environments/ssh/` (`ssh-environments.ts`, `ssh-connect-script.ts`), Settings in
`src/renderer/src/components/settings/SshMachinesSection.tsx`. They are always on in the desktop app, and a browser
tab has none (`containersEnabled` on `window.api`). Doc: `docs/ssh-machines-checklist.md`.

**Containers** (a machine reached with `docker exec`, made for one chat): `src/main/environments/container/`.
Containers are always on, Windows included, and are kept with the SSH machines'
records (`src/main/environments/ssh/ssh-environments.ts`). The steps that a container's host takes sit behind one
interface, `DockerDriver` in `src/main/environments/container/docker-driver.ts`, whose shell implementation runs the
scripts in `src/main/environments/container/container-scripts.ts`. On Windows, Docker is found
(`src/main/environments/container/windows-docker.ts`) on Windows itself, which is driven with direct `docker.exe` calls
(`src/main/environments/container/windows-docker-driver.ts`), or in a WSL distribution, which is driven there
(`wslHostRunner` in `src/main/environments/container/docker-host.ts`). Tests:
`src/main/environments/container/container-records.test.ts`,
`src/main/environments/container/windows-docker.test.ts` and
`src/main/environments/container/windows-docker-driver.test.ts`, with a stand-in `docker.exe`
(`src/main/environments/container/__fixtures__/docker-exe.cjs`). Manual checks on a real PC:
`docs/windows-containers-checklist.md`.
Containers that a person made by hand before 2026-12-09 are still listed, with sign-ins, diagnostics and Delete
only, in `src/renderer/src/components/settings/ContainerMachinesSection.tsx`; nothing makes one by hand any more. In
New chat, "+" ▸ Container slides to where the chat runs
(`src/renderer/src/components/workspace/agentComposer/ContainerMenu.tsx`), and the cube takes the machine chip's
place once one is picked
(`src/renderer/src/components/workspace/agentComposer/ContainerChip.tsx`). Doc: `docs/design/container-chats.md`.
The chat containers on a host share their logins only, and each keeps its agents' settings and history in its own
home (`src/main/environments/container/container-logins.ts`). Test:
`src/main/environments/container/container-logins.docker.test.ts`.
Tests: `src/renderer/src/components/workspace/agentComposer/ContainerMenu.test.tsx`,
`src/renderer/src/components/workspace/agentComposer/NewAgentPanel.launch.test.tsx`,
`src/renderer/src/components/settings/ContainerMachinesSection.test.tsx`.
A chat's own container (made for it, stopped while it rests or when a managed policy turns containers off, started on
send, removed with it):
`src/main/environments/container/chat-containers.ts`, `src/main/environments/container/chat-container-rest.ts`,
`src/server/desktop/chat-container-requests.ts` and `src/renderer/src/studio/chatContainers.ts`. Tests:
`src/main/environments/container/chat-containers.test.ts`,
`src/main/environments/container/chat-container-rest.test.ts`,
`src/server/desktop/chat-container-requests.test.ts`, `src/renderer/src/studio/chatContainers.test.ts`,
`src/renderer/src/hooks/useDeleteSettledChats.container.test.tsx` and
`packages/studio-protocol/test/chat-containers.test.ts`.
The image is slim (`src/main/environments/container/container-image.ts`), and the agent CLIs are installed when a chat
needs one into each place's agent cache (`src/main/environments/container/container-agents.ts`, with
`installAgentScript` in `src/main/environments/container/container-scripts.ts` and `installAgent` in
`src/main/environments/container/container-machines.ts`); a second agent on another CLI in a running chat's container
is installed from its chat view's readiness check (`installAgentInChatContainer` in
`src/renderer/src/studio/chatContainers.ts`). Tests: `src/main/environments/container/container-agents.test.ts`,
`src/main/environments/container/container-image.test.ts`, `src/main/environments/container/container-records.test.ts`
and the agent cache in `src/main/environments/container/container-machines.docker.test.ts`.
Each release and each nightly publishes the image to the GitHub container registry under the tag that the app works
out for it (`PUBLISHED_IMAGE_REPOSITORY` in `src/main/environments/container/container-image.ts`), and a place pulls
it before it builds one (`pullImageScript` in `src/main/environments/container/container-scripts.ts`, `ensureImage` in
`src/main/environments/container/container-machines.ts`). The release workflow builds it with
`scripts/release/container-image.mjs` and scans it before the push, and CI scans one on every pull request, with
`scripts/release/check-image-layers.mjs` for BuildDog's own layers. Tests:
`src/main/environments/container/container-scripts.test.ts`, the published image in
`src/main/environments/container/container-machines.docker.test.ts`, and
`scripts/release/check-image-layers.test.mjs`.
While a chat's container is made, the chat shows each step as it starts: `ChatContainers.create` in
`src/main/environments/container/chat-containers.ts` collects them from `ContainerMachines.create`'s `onStep`, the
server keeps them by command id (`watchSetup` in `src/server/desktop/chat-container-requests.ts`) and pushes them as
`conversation.containerSetup` (capability `chat-container-setup`), New chat draws them
(`src/renderer/src/components/workspace/agentComposer/ContainerSetupLines.tsx`, fed by `createEnvironmentChat` in
`src/renderer/src/studio/environmentDiscovery.ts`), and the phone draws them in
`mobile/src/features/conversations/NewChatScreen.tsx` (fed by `mobile/src/api/conversationLaunch.ts`). Tests:
`src/main/environments/container/chat-containers.test.ts`, `src/server/desktop/chat-container-requests.test.ts` and
`packages/studio-protocol/test/chat-containers.test.ts`.
A chat's own container is given the desktop's installed, switched-on and approved extensions when it is made and
each time that it connects again, sent over the desktop's own connection to its server, and installed and approved
there: `src/main/environments/container/container-extensions.ts`. Tests:
`src/main/environments/container/container-extensions.test.ts` and the carry in
`src/main/environments/container/container-machines.docker.test.ts`.
Setting up a place (this computer or a connected SSH machine: whether it can make containers, and Start Colima,
Install Colima, Get Docker or the Linux install command): Settings ▸ Machines ▸ Containers,
`src/renderer/src/components/settings/ContainerPlacesSection.tsx` and
`src/renderer/src/components/settings/containerPlaces.ts` (its line, `placeLine`, in `src/shared/containers.ts`), with `installDocker` in
`src/main/environments/container/container-machines.ts`. The chat containers that no chat owns are listed there
too, each with Delete (`unownedChatContainers` in `src/shared/containers.ts`), and each place's repository cache
with its size and Clear cache (`repoCache` and `clearRepoCache` in
`src/main/environments/container/container-machines.ts`), and Sign in to GitHub for the place's containers
(`signInGitHub` and `gitHubSignedIn` there). Tests:
`src/renderer/src/components/settings/containerPlaces.test.ts`,
`src/renderer/src/components/settings/ContainerPlacesSection.test.tsx`, `src/shared/containers.test.ts`,
`src/main/environments/container/container-scripts.test.ts`,
`src/main/environments/container/container-machines.docker.test.ts` and
`src/main/environments/container/container-machines.test.ts`.
A chat's own container from a paired desktop (its chats listed by the desktop that made it, and a device's socket
carried there), and, for the owner's own devices, a container made by hand, a WSL distribution or an SSH machine of
that desktop's (owner ruling 2026-12-18): `src/server/desktop/container-chat-rows.ts`,
`src/server/desktop/container-relay.ts` (wired in `src/server/desktop/desktop-server.ts`, and opened by main for an SSH
machine in `src/main/environments/ssh/desktop-ssh.ts`), the
`relay` route in `src/main/automation/tailnet/tailnet-gateway-server.ts`, the grant that a device carries there (what it holds
on the desktop, `carriedDeviceGrant` in `src/main/automation/tailnet/tailnet-studio-endpoint.ts`), the path for carried devices in the window listener,
`src/server/rpc/studio-window-listener.ts`, and on the paired desktop `relayEnvironmentSource` in
`src/shared/environment-keys.ts` and the resting `relay:` sources in `src/renderer/src/studio/environmentChats.ts`
and `src/renderer/src/components/workspace/otherMachines/environmentChatsNow.ts`. Tests:
`src/server/desktop/container-chat-rows.test.ts`, `src/main/automation/tailnet/tailnet-container-relay.test.ts`,
`src/server/rpc/studio-window-listener.test.ts`, `src/server/rpc/studio-environment-access.test.ts`,
`src/main/studio-rpc/studio-rpc-service.test.ts`, `src/shared/place-states.test.ts`,
`src/main/environments/desktop-environments.test.ts` and `src/renderer/src/studio/environmentChats.test.ts`.
On the phone: the list reads the desktop's container chats and draws each with the container as where it runs
(`mobile/src/features/conversations/containerChats.ts`, read in `ChatsContext.tsx` through `containerChats` in
`mobile/src/api/desktopConversations.ts`). A chat opens on a second connection that names the container and is held
only while the chat is open and the app is in front (`holdCarriedStudio` in `mobile/src/api/desktopStudio.ts`,
held by `ConversationScreen.tsx`). New chat's "+" offers a fresh container on the desktop
(`mobile/src/features/conversations/composerOptions.ts`, `NewChatScreen.tsx`, `container` in
`mobile/src/api/conversationLaunch.ts`). Tests: `mobile/src/features/conversations/containerChats.regression.test.js`,
`mobile/src/api/containerStudio.regression.test.js`, `mobile/src/features/conversations/chatsContext.regression.test.js`,
`mobile/src/api/conversationLaunch.regression.test.js`, `mobile/src/features/conversations/composerOptions.regression.test.js`
and the phone's `list` row in `tests/cross-client/main.ts`.
For agents: `conversation.create` takes `container: { place }` (`src/main/automation/conversation-tools.ts`), sent
through the same request as New chat's (`containerChatStarter` in `src/server/core/studio-gateway.ts`), and
`container.places` lists where one can be made (`src/server/core/container-tools.ts`, answered by
`src/main/environments/container/container-places.ts`). The conversation tools start a resting container where a
call has to reach its chat, and `workspace.list` lists container chats (`src/server/core/studio-gateway.ts`,
`src/server/core/environment-chat-calls.ts`, `src/server/workspaces/workspace-tools.ts`). Tests:
`src/server/core/studio-gateway-chat-tools.test.ts`, `src/main/automation/conversation-tools.test.ts`,
`src/server/core/container-tools.test.ts` and `src/main/environments/container/container-places.test.ts`.

**WSL distributions**: `src/main/hosts/` (`wsl-host.ts`, `wsl-install.ts`), `src/server/wsl/`. The move of a WSL
distribution's or an SSH machine's folders from their names before the rename is `renamedFolderMoveLines` in
`src/main/hosts/remote-install.ts`. Tests: `src/main/hosts/remote-renamed-folders.test.ts`. Doc:
`docs/wsl-server-checklist.md`, `docs/conversations.md` ("Chats on a WSL machine").

**Banners, the badge and keep-awake for the chats on this desktop's machines** (a chat in one of its WSL
distributions, SSH machines or containers finishing, failing or waiting on the person raises the same banner, dock
badge, taskbar flash and keep-awake as a chat on the desktop): each server works out its chats' phases from their
whole events and serves them as `conversation.attention` (`src/server/rpc/studio-chat-attention.ts`, the topic in
`packages/studio-protocol/src/chat.ts`); the desktop's server follows it on its owner connection to each server
(`src/server/desktop/machine-chat-attention.ts`) and hands each move to the shell on the channel that its own chats
take, marked with the environment that holds the chat (`machineChat`), which a banner's click opens it by
(`src/main/agent-notifications.ts`, `src/main/agent-attention.ts`, `src/main/agent-keep-awake.ts`). The phases are
worked out in `src/main/conversation-attention.ts`, on the desktop as on each server: a turn that finishes over
background agents is announced once they are done, the computer stays awake until then, and a chat that still works
is said again every few minutes. Paired desktops
raise their own. Their "always allow" rules are listed and revoked in Settings ▸ Agents under each machine's name
(`src/renderer/src/components/settings/ConversationApprovalSettings.tsx`, `approvalRuleServers` in
`src/renderer/src/studio/environmentChatRecords.ts`). Tests: `src/main/conversation-attention.test.ts`, `src/server/rpc/studio-chat-attention.test.ts`,
`src/server/desktop/machine-chat-attention.test.ts`, `src/main/agent-notifications.test.ts`,
`src/main/agent-attention.test.ts`, `src/main/agent-keep-awake.test.ts`,
`src/renderer/src/components/settings/ConversationApprovalSettings.remote.test.tsx`, and the wsl row's approval in
`tests/cross-client/wsl.ts`.
The rules are kept and matched in `src/main/conversation-approval-rules.ts` with
`src/shared/conversation/approvalRules.ts`, and `src/main/workspace-links.ts` follows links before a rule answers.
Test: `src/main/conversation-approval-rules.test.ts`. What a permission mode answers is in
`src/shared/conversation/permissionModes.ts`, and `src/main/conversation-runtime.ts` follows links the same way before
Auto answers. Test: `src/main/conversation-runtime-permission-modes.test.ts`.

**The menu bar icon and its count** (macOS: the icon is there while the app runs, with the number of chats and
long-lived agents that are working beside it; Windows and Linux: the icon shows only while the app runs with no window
open, and the count is in its tooltip; the menu lists what is working, and each opens its chat): the lines, the tooltip
and the menu in `src/shared/background-mode.ts`, when the icon shows in `src/main/background-presence.ts`, Electron's
side in `src/main/background-tray-electron.ts`. The macOS icon is `resources/menuBarTemplate.png` and its `@2x`, made by
`scripts/generate-icons.js` from `resources/brand/menu-bar-hound.svg`. What is working is put together, each chat once, in
`src/main/working-chats.ts`: this desktop's own and its WSL distributions', SSH machines' and containers' from the agents
that `src/main/agent-keep-awake.ts` counts, with a window open or not, and paired desktops' from what each window's
sidebar lists (`src/renderer/src/components/workspace/otherMachines/workingChatsReport.ts`,
`src/main/ipc/working-chats-ipc.ts`), only while a window is open. Tests: `src/shared/background-mode.test.ts`,
`src/main/background-presence.test.ts`, `src/main/working-chats.test.ts`, `src/main/agent-keep-awake.test.ts`,
`src/renderer/src/components/workspace/otherMachines/workingChatsReport.test.ts`.

**Environments** (another BuildDog's chats shown here): `src/main/environments/environment-registry.ts`,
`src/server/environment/`. Tests: `tests/cross-client/`.

**The phone app**: its own package in `mobile/` (`mobile/README.md`), chats in
`mobile/src/features/conversations/`, the protocol client in `mobile/src/api/`. Gate: `npm run ci` inside `mobile/`.

**The phone's chats on a desktop's machines** (chats on a paired desktop's WSL distributions, SSH machines and
containers made by hand, listed, opened and rung on the phone as the desktop's own are): the machines of each owner's
pairing from the shared list of places (`chatMachinesOf` in `mobile/src/features/doors/machineDoors.ts`); the chat id
that names the machine, the session that a chat opens with, and the machine's glyph and name on each row in
`mobile/src/features/conversations/machineChats.ts` and `mobile/src/features/conversations/containerChats.ts`; each
machine read from its own server beside its desktop, with every call holding the carried connection
(`heldForEachCall` in `mobile/src/api/desktopStudio.ts`), in `mobile/src/features/conversations/ChatsContext.tsx`.
The desktop tells its paired devices that its list changed when one of those chats moves in a way that a row shows
(`machineChatMovesList` in `src/server/desktop/machine-chat-attention.ts`), so the phone reads them again at once.
Tests: `mobile/src/features/conversations/machineChats.regression.test.js`,
`src/server/desktop/machine-chat-attention.test.ts`,
`mobile/src/features/conversations/chatsContext.regression.test.js`, `mobile/src/api/containerStudio.regression.test.js`
and `mobile/src/features/doors/machineDoors.regression.test.js`.

**The phone's doors** (the paired desktops' extension doors, listed in Settings where Canvas used to be, each with
its rail glyph, and opened full screen in a WebView): the list in `mobile/src/features/doors/useDesktopDoors.ts` and
`mobile/src/features/settings/SettingsScreen.tsx`, the door in `mobile/src/features/doors/DoorScreen.tsx`, its
navigation list in `DoorNavList.tsx`, the page around the frame and its rules in `doorLogic.ts`, the bridge in
`doorHost.ts`, and the calls in `mobile/src/api/extensionDoors.ts`. The phone is one more client of the desktop's
extension frames: it asks for the door's document (`extension.frame`) and passes each host call (`extension.call`)
over its own connection, so the desktop checks the extension's approval and the pairing's grant. Doc:
`mobile/docs/doors.md`. Tests: `mobile/src/features/doors/doorLogic.regression.test.js`,
`mobile/src/features/doors/doorHost.regression.test.js`, `mobile/src/api/extensionDoors.regression.test.js`.

**Web client** (a browser tab on a BuildDog): served by `src/server/web/` (`web-front-door.ts`, `web-listener.ts`),
the browser build's shims in `src/renderer/src/web/`; embedded chats in `src/renderer/src/web/embed/`
(doc `docs/embedding-a-conversation.md`).

## The BuildDog server and protocol

**BuildDog core and server**: `src/server/core/studio-core.ts` (what a BuildDog holds), `src/server/core/studio-rpc.ts`
(what it serves), the router `src/server/rpc/studio-rpc-router.ts` and welcome `src/server/rpc/studio-rpc-server.ts`;
methods, scopes and capabilities in `packages/studio-protocol/src/` (`methods.ts`, `handshake.ts`, `scopes.ts`).
Doc: `docs/design/studio-server.md`, `docs/compatibility.md`. Tests: `src/seams/studioRpcSeam.test.ts`,
`src/server/studio-server.smoke.test.ts`, the cross-client gate (`scripts/cross-client-gate.mjs`).

**Files by path** (Files pane, editor, palette): `src/server/files/studio-file-system.ts`,
`src/server/rpc/studio-file-system.ts`, the window's client `src/renderer/src/studio/files.ts`.
Wire: `files.*` (`packages/studio-protocol/src/file-system.ts`). A folder on another machine is spelled by that
machine here (`ssh://<id>/…`, a WSL share, a paired desktop's `paired://<pairing>/…`, in
`src/shared/machine-paths.ts` and `src/shared/machine-spelling.ts`), and its files, git and change streams are asked
of that machine's own server over the connection its chats use (`src/renderer/src/studio/paneStudio.ts`,
`followMachinePush`). A save is conditional on the text the editor last read (`ifTextHash`, the hash in
`src/shared/text-hash.ts`), checked by the server that holds the file. Go to file and Search in files
(`src/renderer/src/components/ui/CommandPalette.tsx`) look in the folder of the chat in front, on that chat's machine
(`usePaneFolder` in `src/renderer/src/components/panels/agentChat/paneFolder.ts`). The server there searches text
(`src/main/filesystem-search.ts`) with the ripgrep that BuildDog carries, else the machine's own `rg`, else `git grep`:
the server tree that WSL, SSH machines and containers run carries no ripgrep (`src/main/ripgrep-binary.ts`). Tests:
`src/main/filesystem-search.test.ts`, `src/main/ripgrep-binary.test.ts`,
`src/renderer/src/components/ui/CommandPalette.machineChat.test.tsx`,
`src/renderer/src/studio/paneStudio.test.ts`, `src/renderer/src/studio/files.test.ts`,
`src/shared/machine-spelling.test.ts`, `src/server/rpc/studio-file-system.test.ts`.

**Search** (⌘K, what was said in chats, Settings, the model pickers and the phone's chat list): one matcher reads what a
person types, `src/shared/text-search.ts`: every word in any order, a phrase in double quotes, accents and apostrophes
folded, and the runs to mark. The chat list's Search button
(`src/renderer/src/components/workspace/sidebar/SearchChatsButton.tsx`) opens the palette on chats. The palette ranks with it in `src/renderer/src/components/commandPaletteSearch.ts`. What
was said is found by each machine's own server (`conversation.searchChats`: `src/main/automation/conversation-search.ts`
over `src/main/conversation-index.ts`, whose index holds messages folded by the same function, `src/server/db/chat-search.ts`), asked
of every connected machine by `src/renderer/src/components/palette/conversationHistoryProvider.ts` and drawn by
`src/shared/conversation-snippet.ts`. The phone's list asks the same of every desktop and machine it reaches
(`mobile/src/features/conversations/chatSaidSearch.ts`) and shows the line under the chats found that way. Tests:
`src/shared/text-search.test.ts`, `src/shared/conversation-snippet.test.ts`,
`mobile/src/features/conversations/chatSaidSearch.regression.test.js`,
`src/main/conversation-index.test.ts`, `src/renderer/src/components/commandPaletteSearch.test.ts`,
`src/renderer/src/components/palette/conversationHistoryProvider.test.ts`.

**Git and pull requests**: `src/server/git/studio-git.ts`, `src/server/pull-requests/`, the panel
`src/renderer/src/components/panels/GitPanel.tsx`, the window's client `src/renderer/src/studio/git.ts` (a checkout on
another machine is followed on its own server). What tells an open view to read a checkout again is
`src/main/git-repo-watch.ts`, held by `src/server/git/checkout-watch.ts`; a chat's turn that worked in its checkout is
said by `src/server/git/chat-checkout-activity.ts`. The Stop beside a push, fetch or pull under way (`git.stopAction`) ends
git through `src/server/git/remote-actions.ts`; what the Changes view's main button does next, and why it waits, is
`src/renderer/src/components/panels/git/gitMainStep.ts`, and the current branch's picker, which also makes one, is
`src/renderer/src/components/panels/git/BranchPicker.tsx`. A conflict is resolved in
`src/renderer/src/components/panels/GitConflictResolverPanel.tsx`; why one failed is put in plain words by `src/main/git-remote-failure.ts`
(tests: `src/main/git-remote-actions.test.ts`, `src/renderer/src/components/panels/GitPanel.remoteActions.test.tsx`). A branch switch or a pull first asks which chats are working in the
checkout (`git.workingChats`, `src/server/git/working-chats.ts`). A chat's Create PR
(`src/renderer/src/components/panels/agentChat/createPullRequest.tsx`) is asked of the server that holds the chat,
whichever machine that is (`src/renderer/src/components/panels/agentChat/pullRequestHost.ts`,
`src/server/pull-requests/pull-request-creation.ts`), and what fails on another machine is said with its name. Wire:
`pullRequests.createState` to `pullRequests.create` (capability `pull-request-create`). Tests:
`AgentChatView.paired.test.tsx`. Doc: `docs/design/agent-changes.md`.

**Performance diagnostics**: `src/renderer/src/components/diagnostics/DiagnosticsContent.tsx`, over the app
(`src/renderer/src/components/diagnostics/DiagnosticsOverlay.tsx`) or in a window of its own. Its first page says in
everyday words how things are (`src/renderer/src/components/diagnostics/DiagnosticsOverview.tsx`), and when something is
worth a look is decided in `src/renderer/src/utils/diagnostics/healthSummary.ts` (test:
`src/renderer/src/utils/diagnostics/healthSummary.test.ts`). The other tabs open the same way: Memory
(`src/renderer/src/components/diagnostics/DiagnosticsMemory.tsx`), Speed
(`src/renderer/src/components/diagnostics/DiagnosticsSpeed.tsx`), Chats
(`src/renderer/src/components/diagnostics/DiagnosticsChats.tsx`) and, for BuildDog's developers, Internals
(`src/renderer/src/components/diagnostics/DiagnosticsInternals.tsx`), with their first sentences in
`src/renderer/src/utils/diagnostics/tabSummaries.ts` (test: `src/renderer/src/utils/diagnostics/tabSummaries.test.ts`).

**The data folder's database** (`studio.sqlite` in each data folder): opening, the worker connections and the damaged-file and
folder errors in `src/server/db/database.ts`, chat history (logs and receipts) in
`src/server/db/chat-logs.ts`, the chat records (the workspace registry's rows) and the windows' views of chats (`chat_views`)
in `src/main/workspace-registry-store.ts`,
stores kept whole as one row (schedules, scheduled messages, usage-limit resumes) in `src/server/db/snapshot-storage.ts`,
the layout in `src/server/db/migrations.ts`, the space deleted chats took given back to the disk in
`src/server/db/free-space.ts`, the chat search index's entries and its filling after an update in `src/server/db/chat-search.ts`.
Doc: `docs/data-folder.md`. Tests: `src/server/db/database.test.ts`, `src/server/db/chat-search.test.ts`,
`src/server/db/chat-logs.test.ts`, `src/server/db/free-space.test.ts`.

**The data folder's format** (`format.json`): a folder an older build wrote is set aside whole, beside it under a dated
name, and the start goes on with an empty one; a newer build's folder is refused. The rule in
`src/server/environment/data-format.ts`, taken by a server in `src/server/core/take-data-dir.ts` and by the desktop's shell
before any of its services reads `userData` in `src/server/core/desktop-data-folder.ts` and
`src/main/data-folder-set-aside.ts`, and said in the diagnostics log. Doc: `docs/data-folder.md`. Tests:
`src/server/environment/data-format.test.ts`, `src/server/core/take-data-dir.test.ts`,
`src/main/data-folder-set-aside.test.ts`.

**The folders' names** (the home's `.builddog`, `userData` named `BuildDog` or `builddog`, a development profile's
`builddog-dev-<port>`): the names in `src/shared/data-folder-names.ts`, `userData` pointed at its folder by the entry before the
single-instance lock in `src/main/user-data-at-start.ts`, and the folder in a home in `src/main/studio-home.ts`.
Doc: `docs/data-folder.md`. Tests: `src/main/user-data-at-start.test.ts`, `src/main/studio-home.test.ts`.

## Panes beside the chat

**Windows and the chats they hold** (a window arranges chats by address: its views, layouts, pane tabs, active chat):
the view and its key in `src/shared/chat-views.ts`, the registry's views and the sync commands (`chat_view.open`,
`chat_view.close`, `chat_view.place`, `chat_view.forget`, `workspace.update_layout {chat}`) in
`src/main/workspace-registry-service.ts` and `src/shared/workspace-sync.ts`, the window's store in
`src/renderer/src/store/windowChatViews.ts` (a view no record stands for is a layer by its key, `layerIdOfChatView`) and
`src/renderer/src/store/slices/workspacesSlice.ts` (`openChatInWindow`, `closeChatAtAddress`), waiting views placed in
`src/renderer/src/store/chatViewPlacement.ts`. A removed machine's route is decided in the shell against every route
(`src/main/environments/environment-removals.ts`, fed by the mesh's `onConnectionRemoved` and the SSH machines'
`onRemoved`), recorded by `forgetChatViews` in `src/main/workspace-sync-service.ts` (kept in the snapshot's
`removedEnvironments`), and each window lets go of what it keeps of those Studios' chats (`forgetRemovedMachine` and
`reconcileRemovedEnvironments` in `src/renderer/src/studio/environmentOwnedData.ts`). Opening any machine's chat by its address:
`openEnvironmentChatAt` in `src/renderer/src/components/workspace/WorkspaceManager.tsx`; a view's tabs from the agents its
machine lists in `src/renderer/src/components/workspace/otherMachines/listedChatAgents.ts`, and the heal of a paired view's
own panes into agent tabs (`layoutHealedOwnChatTabs`) in `src/renderer/src/utils/modelRegistry.ts`. A chat's open tools are
saved with its layout (`updateLayout` in `src/renderer/src/store/slices/layoutSlice.ts`, and
`src/renderer/src/store/saveToolChanges.ts` for a change that moves no tab); a terminal tab that is read back is drawn by
`src/renderer/src/components/workspace/pane/PaneTerminal.tsx`. Doc:
`docs/data-folder.md`. Tests: `src/shared/chat-views.test.ts`,
`src/main/workspace-sync-service.test.ts`, `src/renderer/src/store/workspaceSyncClient.test.ts`,
`src/renderer/src/components/workspace/WorkspaceLayout.pairedView.test.tsx`.

**Editor pane** (and `editor.open`): `src/renderer/src/components/panels/EditorPanel.tsx`,
its right-click menu, which the editor window shares: `src/renderer/src/components/panels/editor/CodeEditorMenu.tsx`,
a Markdown file drawn a part at a time, there, in the editor window and in a Document tab:
`src/renderer/src/components/panels/editor/MarkdownPreview.tsx` and its test `src/renderer/src/components/panels/editor/MarkdownPreview.test.tsx`,
`src/main/automation/editor-tools.ts`. Saving an open file, for ⌘S and before a file with unsaved edits pops out:
`src/renderer/src/utils/editorFileSave.ts`. Tests: `src/renderer/src/components/panels/EditorPanel.diskSync.test.tsx`,
`src/main/automation/editor-tools.test.ts`.

**Unsaved files** (asked about before a window that holds some is closed or reloaded, and before a quit or a
restart to update): each window says which it holds, `src/renderer/src/utils/unsavedFiles.ts`; the desktop app's
main process asks, `src/main/unsaved-files.ts`, and names them in the quit question, `src/main/quit-confirmation.ts`.
A browser tab shows the browser's own question. Closing a tab, or the other tabs, asks about each file with unsaved
edits: `src/renderer/src/components/workspace/pane/closeFileTabs.ts`. Tests: `src/renderer/src/utils/unsavedFiles.test.ts`,
`src/renderer/src/components/workspace/WorkspaceLayout.middleClose.test.tsx`,
`src/main/unsaved-files.test.ts`, `src/main/quit-confirmation.test.ts`.

**Editor window** (a file beside its folder's tree, in a window of its own): `src/renderer/src/components/auxWindows/ExternalEditorWindow.tsx`,
its tree `src/renderer/src/components/auxWindows/EditorFileTree.tsx`, opened by
`src/renderer/src/utils/openFileSurface.ts`. **Open file…** (any one file on this computer, in a workspace or not; the
window's button and ⌘O, and the palette's `file.open`): `src/renderer/src/utils/openAnyFile.ts`, the dialog
`fs:dialog:open-file` in `src/main/ipc/menu-dialog-ipc.ts`. Tests:
`src/renderer/src/components/auxWindows/ExternalEditorWindow.diskSync.test.tsx`,
`src/renderer/src/components/auxWindows/EditorFileTree.test.tsx`, `src/renderer/src/utils/openAnyFile.test.ts`.

**Diff viewer** (a diff in the Diff tab, or in a window of its own): `src/renderer/src/components/auxWindows/DiffViewer.tsx`,
which shows what a diff source holds (`src/renderer/src/components/auxWindows/diffSource.ts`) and draws only the
controls that the source offers. One file's diff is read and drawn by `src/renderer/src/components/auxWindows/DiffBody.tsx`,
and the files column is `src/renderer/src/components/auxWindows/FilesColumn.tsx`, which the editor window shares. Side by side is `src/renderer/src/components/auxWindows/RibbonDiffEditor.tsx`. A
checkout here is read through git (`src/renderer/src/components/auxWindows/gitDiffSource.ts`), and a chat's checkout on
a paired machine is read from that machine (`src/renderer/src/components/auxWindows/pairedDiffSource.ts`). One edit of
an agent's tool call, opened from the edit's preview in the chat, is read once
(`src/renderer/src/components/auxWindows/staticDiffSource.ts`) and opens in the diff window
(`src/renderer/src/components/auxWindows/SourceDiffWindows.tsx`, `src/renderer/src/components/auxWindows/editDiffSource.ts`). Tests:
`src/renderer/src/components/auxWindows/DiffSourceViewer.test.tsx`,
`src/renderer/src/components/auxWindows/SourceDiffWindows.test.tsx`,
`src/renderer/src/components/auxWindows/RibbonDiffEditor.test.tsx`.

**Workspace pane** (Files, Git, a browser, a terminal, a diff, a document, the Library and an extension's panel):
every tool is a tab of the chat's layout, so it can be dragged and docked anywhere in it. The store keeps
one record for each tool, and that record holds what the tool shows (`paneState.tabs` in
`src/renderer/src/store/slices/workspacePaneSlice.ts`). In the layout, a tool's tab is an empty slot (`PaneTabSlot` in
`src/renderer/src/components/workspace/pane/PaneLayoutTabs.tsx`, with the slots registered in `src/renderer/src/components/workspace/pane/paneSlots.ts`).
The tool itself is drawn as a layer over its slot by `src/renderer/src/components/workspace/pane/WorkspacePane.tsx` and
`src/renderer/src/components/workspace/pane/WorkspacePaneBody.tsx`, so that moving a tab, or hiding it behind another, never
reloads a page or refits a terminal. A layer whose slot is hidden is parked offscreen.
`src/renderer/src/components/workspace/pane/WorkspacePaneColumn.tsx` holds the panes of every retained workspace over the
window. `src/renderer/src/components/workspace/pane/usePaneTabDocking.ts` keeps the layout in step with
the store, and it learns where the person docks each kind of tool (the `paneDocks` setting).
`src/renderer/src/components/workspace/pane/paneDock.ts` decides where a new tab goes (`dockTab`, `DEFAULT_PANE_DOCKS`), and
`src/renderer/src/components/workspace/pane/paneReveal.ts` brings a tab forward when the store asks for it. Every
strip has a "+" beside its tabs (`PaneStripAddMenu` in `PaneLayoutTabs.tsx`, drawn by
`renderTabSet` in `src/renderer/src/components/workspace/WorkspaceLayout.tsx`). It lists the tools that a chat can
open, and the one picked opens in that strip (`openPaneTabInStrip` in `usePaneTabDocking.ts`). A tool that is
only ever open once, such as Files, moves into that strip. On a strip of chats or terminals the menu starts with
New agent. Beside a chat on another machine it lists that machine's panels, and New agent offers that machine's agents and
models (`inChat` in `src/renderer/src/components/workspace/agentComposer/NewAgentPanel.tsx`). The agent is made in that chat
by that machine's own server (`src/renderer/src/components/workspace/manager/environmentNewAgent.ts`), with no record of it
here, and takes the place of the New agent tab. New agent is left out where this computer may only follow that machine's
chats, and a CLI in a terminal is offered only beside this computer's own chats.
The shortcut for a new tab (`pane.add`) opens the "+" of the strip that the chat is in.
Every tool tab paints the surface colour (`--bg-surface`), so a browser or the Library matches Files beside it rather
than the window's ground. Open files are placed
the same way, through `setEditorGroupPlacer` in `src/renderer/src/utils/modelRegistry.ts`. Tests:
`src/renderer/src/components/workspace/pane/paneDock.test.ts`, `src/renderer/src/components/workspace/pane/PaneLayoutTabs.test.tsx`,
`src/renderer/src/components/workspace/pane/WorkspacePaneBody.test.tsx` and `src/renderer/src/store/slices/workspacePaneSlice.test.ts`.

**A tab dragged out of its window** (an open file, a tool or a chat, let go over another window of the app or over the
desktop): the layout hears the drag's end (`handleTabDragEndCapture` in
`src/renderer/src/components/workspace/WorkspaceLayout.tsx`) and asks main which window is under the pointer
(`window:at-point`, decided in `src/main/ipc/window-at-point.ts`). What the tab does there is decided in
`src/renderer/src/components/workspace/tabDropTarget.ts`. A tool joins a pop-out of its chat through `joinPanePopOut`
in `src/renderer/src/components/workspace/pane/popout/panePopOutHost.ts`, and a chat moves through `layerMoveToWindow`
in `WorkspaceManager.tsx`. While the tab is over a window that would take it, that window draws an outline around
its edge (`src/renderer/src/components/workspace/TabDropOutline.tsx`, mounted at the root of a workspace window, the
editor window and a pane's pop-out). The tab names itself in a type of the drag, which the other window reads
(`src/renderer/src/components/workspace/tabDragSignal.ts`), and the window that lights up tells main
(`window:tab-drop-target`), so that `window:at-point` prefers it where windows overlap. Tests:
`src/renderer/src/components/workspace/tabDropTarget.test.ts`, `src/renderer/src/components/workspace/tabDragSignal.test.ts`,
`src/renderer/src/components/workspace/TabDropOutline.test.tsx`, `src/main/ipc/window-at-point.test.ts` and
`src/renderer/src/components/workspace/WorkspaceLayout.chatExport.test.tsx`.

**Layout templates** (a chat's layout saved so that a new chat, or an open one, can take it): View ▸ Layout ▸ Save
Layout as Template… in the app menu (`src/main/app-menu.ts`), and the `layout.template.save` command, ask for a name
and save the layout as a template. View ▸ Layout also lists the templates, and picking one applies
it to the chat in front (`applyLayoutTemplateToChat` in `layoutTemplateActions.ts`). The window in front tells the
menu its templates and whether a chat is in front (`app-menu:set-layout`, from `WorkspaceManager.tsx`), so the menu is
built again when they change and its items are off with no chat in front. The command palette has a row for each
template (`src/renderer/src/components/palette/layoutTemplateCommands.ts`). Applying a template to an open chat swaps
its whole layout: a tool of a kind that the template has is kept and moved to its place, so a terminal keeps its
shell; a tool that the template lacks is opened; any other tool is closed, a terminal with its shell, as closing its
tab does. A Document stays. A tool popped out into a window of its own stays out, unless the template has its kind,
when it comes back into its place. The Work tab stays as it is. Open files move to the strip that the
template marks as their place (`editor`). The templates that have Files put it beside the chat, and a template saved
from a chat marks the strip where its open files were. A template with no such place, such as Conversation only,
closes them, as closing their tabs does. Before that, each one with unsaved edits is saved, as popping a file out saves
it, and when one is not saved the layout stays as it was. The
new layout is built with `openChatLayoutOfTemplate` in `layoutTemplates.ts` and handed to the drawn layout through
`swapLayout` in `src/renderer/src/utils/modelRegistry.ts`; the layout builds its new model from the old one
(`Model.fromJson` with the previous model), so each tab that both have keeps its body. A template holds the strips, where they stand,
their sizes, the kinds of tool in each (Files, Git, the Library, a terminal and a browser),
which strip holds the chat, and which strip holds open files. It holds no open file, terminal session, page address or chat. The form, the
templates that ship with the app (Conversation only, Files on the left, Files and terminal, and Files, browser and
terminal) and the reading and writing of a layout are in
`src/renderer/src/components/workspace/pane/layoutTemplates.ts`. The store's side, which opens a fresh tool of each
kind through `openPaneTab` and writes the layout, is
`src/renderer/src/components/workspace/pane/layoutTemplateActions.ts`. The layout's form as it travels between
machines, and its reader, are `parseStudioChatLayout` in `packages/studio-protocol/src/chat-layout.ts`. Saved
templates are kept in the desktop's launch settings as `layoutTemplates`, by id (`src/shared/layout-templates.ts`), so
every window and the web client read the same ones, in order of their names (`normalizeLayoutTemplates` in
`src/renderer/src/store/slices/settingsSlice.ts`). The home machine keeps them the same on the
owner's desktops (`src/server/home-machine/items.ts`). Templates that a window kept in its
own settings before then move to the desktop once (`src/renderer/src/store/layoutTemplateMove.ts`). Which template a
device last picked, and the layout that a schedule keeps, stay that device's and that schedule's own. New
chat's door picks one from its "+" menu (`src/renderer/src/components/workspace/agentComposer/ComposerPlusMenu.tsx`),
where "+" ▸ Layout slides to a page of the templates
(`src/renderer/src/components/workspace/agentComposer/LayoutTemplatePicker.tsx`). New chat starts on the last pick
(`lastLayoutTemplateId`). While that is Conversation only, the context strip shows nothing. Once another template is
picked, a glyph on the strip names it on hover and opens the same list. A saved template's row offers Rename and
Delete on a right click, from either door. A chat of this computer's is laid out as it is made, in
`createSoloChatWorkspace` in `src/renderer/src/components/workspace/WorkspaceManager.tsx`. Any other chat that is
started on a template keeps the template's layout itself, as its record's `openLayout`: a chat that another machine,
a fresh container or a WSL distribution starts (`conversation.create`'s `openLayout`), and each run of a schedule. The
chat's machine lists that layout beside the chat on `workspaces.list` until the chat is settled
(`src/server/workspaces/studio-workspace-list.ts`). A window lays a chat out on it when it first makes the chat's view,
before the view is drawn (`startLayingOutNewChatViews` in `layoutTemplateActions.ts`, started from
`src/renderer/src/main.tsx`). The mark is the view's `layoutEditedAt` of 0, which the first layout clears, so it
applies once. A chat without `openLayout` is left as it is. A tool that the chat's machine cannot open here is left
out: a chat on a machine that a paired desktop carries this window to gets no Files, Git or terminal. A schedule keeps the template's id and layout as its
`layoutTemplate` (`packages/studio-protocol/src/schedules.ts`), and `src/main/scheduled-agents/runner.ts` passes the
layout to each run's chat. New chat offers the picker while it schedules too. In a schedule's editor the picker shows
and sets that schedule's own template, through `LayoutTemplateChoiceContext`, and leaves New chat's pick alone. The
phone draws no layouts.
Tests: `src/renderer/src/components/workspace/pane/layoutTemplates.test.ts`,
`src/renderer/src/store/slices/settingsSlice.test.ts`,
`src/renderer/src/components/workspace/agentComposer/ComposerPlusMenu.test.tsx`,
`src/renderer/src/components/workspace/agentComposer/NewAgentPanel.launch.test.tsx`,
`packages/studio-protocol/test/chat-layout.test.ts`,
`src/main/automation/tailnet/tailnet-studio-schedules.test.ts`,
`src/main/scheduled-agents/scheduled-agent-runs.test.ts`,
`src/renderer/src/components/workspace/WorkspaceLayout.layoutSwap.test.tsx`, `src/main/app-menu.test.ts` and
`src/renderer/src/components/palette/layoutTemplateCommands.test.ts`,
`src/shared/layout-templates.test.ts` and `src/renderer/src/store/layoutTemplateMove.test.ts`.

**Browser pane**: `src/main/browser/`, agents' tools in `src/main/automation/browser-tools.ts`.
Doc: `docs/design/browser-recording.md`.
A page that an agent opens is a tab in the side of its chat, and when it may come forward is decided in
`src/renderer/src/components/workspace/pane/browser/agentPage.ts` (tests: `agentPage.test.tsx` beside it, and
`src/renderer/src/store/slices/workspacePaneSlice.oldFloat.test.ts` for a layout saved when it floated).
Quoting a page into the chat beside it (selected words, or an element picked with the element picker): the guest's
preload `src/preload/browser-guest.ts`, which hands on the keys that start a comment (`src/shared/quote-key.ts`), the pane's `src/renderer/src/components/workspace/pane/browser/BrowserTab.tsx`
and `browserPick.ts`, handed to the composer by
`src/renderer/src/components/panels/agentChat/composerHandoff.ts` (`deliverPageQuoteToWorkspaceChat`); the quote is
the chat's own (`src/shared/chat-quotes.ts`, `page`). Doc: `docs/conversations.md` ("Quoting a web page"). Tests:
`src/renderer/src/components/workspace/pane/browser/BrowserTab.quote.test.tsx`, `browserPick.test.ts`,
`src/shared/chat-quotes.test.ts`.
A picture of the page (Save to workspace, Send to agent): kept with the project's other captures on the chat's own
machine, by `saveCapture.ts` beside the tab. Main writes it for a chat here (`captureScreenshot` in
`browser-manager.ts`), and another machine's server is handed it (`captureImage`, then `files.saveDroppedImage` with a
`folderPath`, `saveCapture` in `src/server/files/studio-file-system.ts`). Tests:
`src/renderer/src/components/workspace/pane/browser/BrowserTab.capture.test.tsx`,
`src/server/files/studio-file-system.test.ts`.

## Running on its own

**Processes agents started** (dev servers, headless browsers, anything left running): read from the machine's
processes by the identity agents pass down, in `src/server/processes/` (`agent-process-scan.ts` says what is a row,
`agent-process-reader.ts` reads `ps` and `lsof`, or the proc filesystem on Linux, `agent-process-domain.ts` lists and stops). Wire:
`processes.*` (`packages/studio-protocol/src/processes.ts`). Tests: `src/server/processes/agent-process-scan.test.ts`,
`src/server/processes/agent-process-domain.test.ts`, `src/server/rpc/studio-processes.test.ts`.
The window reads the list only while the account menu can show it
(`src/renderer/src/components/workspace/topbar/useProcesses.ts`, `useProcesses.test.tsx`).
Built-in browser tabs in the same list (`browserTabs.*`): listed and closed by `src/main/browser/browser-manager.ts`
(`listAllTabs`, `requestClose`), served through `src/server/processes/browser-tabs.ts`; tabs unused for a day are closed
by `src/main/browser/browser-tab-auto-close.ts`. Tests: `src/main/browser/browser-tab-auto-close.test.ts`,
`src/main/browser/browser-manager-tab-list.test.ts`.

**Dog bots** (the person's own long-lived agents, each with a face, a painting, one chat and routines, on a container
that they share; design in `docs/design/long-lived-agents.md`; `residents` in code): the contract in
`packages/studio-protocol/src/residents.ts` (who they are, on the desktop's server) and `resident-computer.ts` (their
chats and browser, on the server in the container), answered in `src/server/rpc/studio-residents.ts` and
`studio-resident-computer.ts`. The switch, the policy and their instructions: `src/shared/residents.ts`. Their faces:
`src/shared/resident-drawing.ts` on `resources/brand/mascot/dog-parts.json`. The server in their container (`BUILDDOG_RESIDENTS=1`): `src/server/residents/computer/residents-computer.ts` puts together their chats
(`resident-chats.ts`), the one Chrome (`chrome.ts`, `shared-browser.ts`), each one's tab with its pictures, control and
input (`resident-screens.ts`, `input.ts`), the `agent-browser` that they run (`agent-browser-command.ts`) and
`computer.ask_for_help` (`computer-tools.ts`). The container itself, in `src/main/environments/container/`: its image with
Chrome (`residents-image.ts`), how it is run and its volumes (`residents-container.ts`), and its life
(`residents-computer.ts`), wired in `src/main/environments/ssh/desktop-ssh.ts` and asked by the desktop's server through
`src/server/residents/shell-computer-port.ts`; `src/server/desktop/container-relay.ts` carries the owner's phone to it.
Tests: `src/shared/residents.test.ts`,
`packages/studio-protocol/test/residents.test.ts`, `src/server/studio-server.residents.test.ts`, the ones beside those
files, and with Docker `src/server/residents/computer/residents-computer.docker.test.ts` and
`src/main/environments/container/residents-computer.docker.test.ts`.
A new one is made on the home machine (`docs/decisions/0004-new-dog-bots-live-on-the-home-machine.md`): the window
works out where in `residentHomeOf` (`src/renderer/src/studio/residents.ts`), and the phone in `newResidentPlace`
(`mobile/src/features/residents/residentLines.ts`), whose `NewResidentScreen.tsx` makes the same check first.
What the desktop's server does is in `src/server/residents/`:
`residents-service.ts` (the commands, the switch, and running a routine), `residents-store.ts` (`residents.json`),
`residents-follow.ts` (how each one is doing, read from the container's server), `routine-book.ts` (running routines on
time, for a project's too), `routine-schedule.ts` (which schedules
are taken, and the timer), `routine-tools.ts` (the agents' `routine.*` tools) and `key-tools.ts` (the keys for web
APIs that they are given: `key.*`, sealed on the desktop, which makes the requests) and `chat-tools.ts` (the tools by
which they work with the person's other chats on every machine, their limits, and the person's yes to a chat with full
access; `docs/decisions/0005-dog-bots-work-with-other-chats.md`). It uses the container through
`computer-port.ts`, and `src/server/desktop/desktop-server.ts` wires it up. Tests:
`src/server/residents/residents-service.test.ts` and `src/server/residents/chat-tools.test.ts`.
The window's client of them is `src/renderer/src/studio/residents.ts` (every desktop's agents, their commands, and the
browser's page and pictures) and `computerInput.ts` (the person's mouse, keys and paste). The screens are in
`src/renderer/src/components/residents/`: `ResidentsRailButton.tsx`, `ResidentsPage.tsx` with `ResidentsList.tsx`,
`ComputerCheck.tsx` (whether one could run here, asked before the maker: `residents.computer.check`),
`ResidentMaker.tsx`, `ResidentView.tsx` (the chat on its painting), `ResidentPicture.tsx` and `ResidentBrowser.tsx`,
`ResidentRoutines.tsx`, `ResidentAsks.tsx` (the cards for a key and for a yes to write to a chat, and what was given, on the edit page), and `ResidentFigure.tsx` (the face, moved by the dog's clips through
`src/renderer/src/components/dog/useDogClip.ts`). The chat is drawn as a text-message thread: the person's
messages and the agent's words are bubbles, with none of its steps or its thinking, and while it works one line under
the last bubble says what it is doing in a dog's words (`src/renderer/src/components/panels/agentChat/residentThread.ts`,
drawn by `residentThreadRow.tsx` beside it; the lines are in `copy.panels.agentChat.residentThread`). Their
styles are `src/renderer/src/assets/residents.css`, and Settings' page is `src/renderer/src/components/settings/ResidentsSettingsTab.tsx`. Tests:
`src/renderer/src/components/residents/residents.test.tsx`,
`src/renderer/src/components/settings/ResidentsSettingsTab.test.tsx`, `src/renderer/src/studio/computerInput.test.ts`,
`src/renderer/src/components/panels/agentChat/residentThread.test.ts` and
`src/renderer/src/components/panels/agentChat/residentThreadRow.test.tsx`.
On the phone:
`mobile/src/api/residents.ts` (its client, and the shared feed of each desktop's agents) and
`mobile/src/features/residents/`: `AgentsButton.tsx` (in the chat list's top bar), `ResidentsScreen.tsx` (the list),
`ResidentMakerScreen.tsx`, `ResidentChatScreen.tsx` (around `mobile/src/features/conversations/ConversationScreen.tsx`),
`ResidentRoutinesScreen.tsx`, `ResidentRoutineScreen.tsx`, `ResidentAsks.tsx` and `ResidentBrowserScreen.tsx`, with `touch.ts` for what
fingers on the page's picture mean, `ResidentInChat.tsx` for the one who sits at the foot of the chat, and
`ResidentFigure.tsx` for the face, which moves through
`mobile/src/features/dog/clipMotion.tsx`. An agent that needs the person is on the bell through
`mobile/src/features/notices/noticesLogic.ts`. Tests: `mobile/src/api/residents.regression.test.js`,
`mobile/src/features/residents/touch.regression.test.js`, and beside it `residentLines.regression.test.js` and
`control.regression.test.js`.

**Scheduled agents**: `src/main/scheduled-agents/` (`scheduler.ts`, `service.ts`), `src/server/schedules/schedules-domain.ts`,
run by every server (`src/server/core/studio-scheduled-agents.ts`). One for another machine, a WSL distribution on this
computer included, is made on that machine's server from New chat (`src/renderer/src/studio/pairedSchedules.ts`).
The pictures and files a schedule keeps are sent up to the server that owns it with `uploads.*` and kept in its data
folder (`src/main/scheduled-agents/attachments.ts`); each run's first message carries them, and they go when the
schedule is deleted. Wire: `schedules.*`, whose `attachments` name the uploads (`src/server/rpc/studio-schedules.ts`),
sent only to a server that advertises `schedule-attachments`, because an older one would drop them. The phone's New
chat sends a schedule's pictures and files up first in the same way (`scheduleRun` in
`mobile/src/features/conversations/NewChatScreen.tsx`).
In the window: the sidebar's Scheduled section (`src/renderer/src/components/workspace/sidebar/ScheduledAgentRow.tsx`) and
the page of all of them, with each one's next run, last run and reason
(`src/renderer/src/components/workspace/scheduled/ScheduledAgentsPage.tsx`, `ScheduledAgentsPage.test.tsx`), which share
their acts in `scheduledAgentActs.ts` beside it (`scheduledAgentActs.test.ts`). On the phone, `mobile/src/features/scheduled/ScheduledAgentsScreen.tsx`.
Tests: `src/main/scheduled-agents/scheduled-agents.test.ts`, `src/main/scheduled-agents/schedule-attachments.test.ts`,
`src/server/core/studio-scheduled-agents.test.ts`, `mobile/src/api/scheduledAgents.regression.test.js`,
`mobile/src/features/conversations/composerOptions.regression.test.js`.

## Extending BuildDog

**Extensions** (installing, switching on, the door): `src/main/modules/`, `src/main/module-host/`,
`src/server/extensions/extensions-domain.ts`, the door
`src/renderer/src/components/workspace/globalSurface/extensions/ExtensionsGlobalSurface.tsx`; the SDK in
`packages/extension-sdk/` (CLI, templates, guide). Wire: `extension.*` (`packages/studio-protocol/src/modules.ts`,
capability `extension-host`). Doc: `docs/extension-authors/`, `docs/compatibility.md` ("The extension host API").

**Where extensions run** (every server hosts its own): the kernel and the workers on a server,
`src/server/extensions/server-modules.ts`, composed by `src/server/desktop/desktop-server.ts` and
`src/server/studio-server.ts` (a standalone, WSL or SSH server, which keeps them in its data directory's
`installed-extensions`). The app's own `extension.*` agent tools, which every such server offers its agents over its
own extensions and disk: `src/server/extensions/extension-agent-tools.ts` (`extension.open` only where the server has
a window). `extension.create`, `extension.dev.load`, `extension.install` and `extension.status` name the machine in
their answer, and on a chat container's server they say that the desktop's rail does not show its doors. Where the
server runs is read in `src/server/core/server-place.ts`. Tests: `src/server/extensions/extension-agent-tools.test.ts`.
Wire: the owner-only `extension.install`, `extension.approve`, `extension.uninstall`, and
`extension.installed`, which names the machine. An owner may also send an extension's folder over its connection as
an archive (`uploads.begin` with `purpose: 'extension'`, then `extension.install { uploadId }`, capability
`extension-upload`), which the server unpacks into a folder of its own and installs as a folder:
`src/main/modules/extension-archive.ts` and `installArchive` in `src/main/modules/module-lifecycle.ts`. A chat's own
container is given the desktop's extensions through those same methods
(`src/main/environments/container/container-extensions.ts`). Tests: `src/server/studio-server.extensions.test.ts`,
`src/main/modules/extension-archive.test.ts`, `src/server/rpc/studio-extension-upload.test.ts`, and
`src/main/environments/ssh/ssh-extensions.docker.test.ts` for an SSH machine in a container.

**Dictation** (turning a recording into text with the speech providers that extensions contribute): the
contract for providers in `packages/extension-sdk/src/speech.ts` (`contributes.speechProviders`, permission
`speech:provide`, guide `packages/extension-sdk/guide/speech-providers.md`, template
`packages/extension-sdk/templates/speech-provider/`); the service that picks the provider, writes the recording to a
temporary file, calls the worker and cleans and polishes the text in `src/server/speech/speech-service.ts`, with the
providers read from the installed extensions in `src/server/speech/extension-speech-source.ts`; the rule-based
cleanup, the WAV format and the settings in `src/shared/speech/` (`cleanup.ts`, `wav.ts`, `settings.ts`), the
settings stored in the launch settings (`speech`). Wire: `speech.status`, `speech.transcribe` and the push
`speech.changed` (`packages/studio-protocol/src/speech.ts`, capability `speech`), with the recording staged by
`uploads.begin` as `purpose: 'audio'`; the handlers in `src/server/rpc/studio-speech.ts`. Tests:
`src/server/speech/speech-service.test.ts`, `src/server/speech/extension-speech-source.test.ts` (a real worker, with
the provider in `tests/speech-provider.ts`), `src/server/rpc/studio-speech.test.ts`,
`src/shared/speech/cleanup.test.ts`, `packages/extension-sdk/test/speech.test.ts`. The desktop and web client: the
microphone in a chat's composer and in New chat's
(`src/renderer/src/components/workspace/agentComposer/NewAgentPanel.tsx`), from
`src/renderer/src/components/panels/agentChat/dictation/` (`DictationButton.tsx`
draws it, `useDictation.ts` ties a session to the composer, `dictationSession.ts` is the state machine of recording,
transcribing, retrying and sending while recording, `dictationText.ts` puts the text at the cursor, `dictationAudio.ts`
and `dictationWorklet.ts` turn the microphone into a 16 kHz WAV, `dictationRecorder.ts` opens the microphone,
`dictationPress.ts` tells a press of the shortcut from a hold, and `dictationReach.ts` decides which BuildDog
transcribes, for New chat the one where the chat will be created); the shortcut reaches the composer that
`src/renderer/src/components/panels/agentChat/mountedChatViews.ts` picks (`mountedChatViews.test.ts`); the speech calls on a chat's services in `src/renderer/src/components/panels/agentChat/studioChat.ts`
(`ChatServices.speech`); the flag `ChatCapabilities.dictation` in
`packages/client-runtime/src/capabilities/chatCapabilities.ts`; the command `chat.dictate` (default ⌘⇧D, Ctrl+Shift+D
elsewhere); Settings › Dictation in `src/renderer/src/components/settings/DictationSettingsTab.tsx`. The app's page
may use the microphone (`src/main/app-window-permissions.ts`, the macOS entitlement
`com.apple.security.device.audio-input` and `NSMicrophoneUsageDescription`, and `microphone=(self)` in the web
server's Permissions-Policy in `src/server/web/web-http.ts`). Tests: the files beside each module in that folder,
`src/main/app-window-permissions.test.ts`.

**Dictation on the phone through a desktop** (the phone records and the chat's paired desktop turns the recording
into text): the steps in `mobile/src/features/dictation/machineDictation.ts`, with its rules (where the voice goes,
the context, the upload pieces and the WAV file) in `machineDictationLogic.ts`, wired to the app in
`useMachineDictation.ts` and chosen against the phone's own recogniser in `useComposerDictation.ts`; the choice in
Settings in `DictationChoice.tsx`, kept in `mobile/src/storage/chatPrefs.ts`; the meter and the clock on the
microphone in `DictationButton.tsx`; the recorder in `voiceRecorder.ts` and the app's own native module
`mobile/modules/voice-recorder/` (iOS and Android). The desktop's side, what each desktop offers and the upload in
`mobile/src/api/desktopSpeech.ts`. Tests: `mobile/src/features/dictation/machineDictation.regression.test.js`,
`mobile/src/features/dictation/machineDictationLogic.regression.test.js`,
`mobile/src/api/desktopSpeech.regression.test.js`.

**The manifest** (`extension.json`: id, tier, permissions, `main`, `contributes`): the one validator
`packages/extension-sdk/src/extension-manifest.ts` (the field table, tiers in `manifest-schema.ts`), the
shipped `packages/extension-sdk/extension.schema.json`, the guide's `packages/extension-sdk/guide/manifest.md`;
BuildDog reads it through `src/shared/modules/third-party-manifest.ts`. Tests:
`packages/extension-sdk/test/extension-manifest.test.ts`.

**Approvals and the host gate** (what an extension may call, and who for): every call an extension makes
into BuildDog passes `src/main/module-host/extension-host-gate.ts`, against the table in
`packages/extension-sdk/src/services.ts` (permissions in `permissions.ts`) and the invoker in
`src/main/module-host/extension-invocation.ts`. Approvals: `src/main/modules/extension-approvals.ts` (an installed extension's bound to its files, a development folder's to
its folder and access), the review `src/renderer/src/components/settings/ApprovalReviewDialog.tsx`. Wire: `extension.approve`. Doc:
`docs/extension-authors/permissions.md`. Tests: `src/main/module-host/main-host.gate.test.ts`,
`src/main/modules/extension-approvals.test.ts`.

**Extension frames** (a panel with `"ui": "html"`, a door, a settings section or a custom editor, drawn in a sandboxed
frame in a desktop window, which draws its own machine's extensions, the html panels of a paired machine's chat
and the doors of its WSL and SSH servers,
in a browser tab, which loads it inside the web listener's wrapper document, and on the phone, which draws doors only,
in a WebView inside a wrapper of its own (`mobile/src/features/doors/`); `drawsExtensionFrames` in
`src/renderer/src/studio/extensions.ts` says which windows do): the
document in `src/server/extensions/frames/` (`frame-document.ts`, `frame-bootstrap.ts`, and the web listener's
`frame-route.ts` with its `frame-cache.ts`), the desktop shell's `src/main/extension-frames/extension-frame-shell.ts`, the window's bridge
`src/renderer/src/modules/extension-frame-host.ts` and mount
`src/renderer/src/components/extensions/ExtensionSurfaceMount.tsx`; a frame's host calls in
`src/main/module-host/extension-frame-calls.ts`; the entry contract in `packages/extension-sdk/src/frame.ts`.
Wire: `extension.frame`, `extension.call`, `extension.contributions` (capability `extension-frames`). Tests:
`src/server/extensions/frames/frame-document.test.ts`, `src/renderer/src/modules/extension-frame-host.test.ts`,
`src/main/module-host/extension-frame-calls.test.ts`.

**A door's list in the sidebar** (a door whose extension.json says `"sidebar": true` lists its own navigation where
the chats are listed while it is open, as Settings lists its pages): the door's page and its list, handed to
`GlobalSurfaceShell` as the door's rail, which the window lifts into the sidebar's column, in
`src/renderer/src/components/extensions/ExtensionDoorPage.tsx`, registered for such a door by
`src/renderer/src/modules/extension-contributions.tsx`; each door's last list, kept in the window and remembered in
its local storage across restarts, and the presses that wait for its frame, in `src/renderer/src/modules/door-nav.ts`;
with the chat list hidden, an open door that has a rail glyph draws no list beside its page (`SidebarHiddenContext` in
`src/renderer/src/components/workspace/globalSurface/contextRail.tsx`), and resting on a rail door's glyph shows its
list in the rail's pop-out on the sidebar card's ground (`DoorNavPeek` in `ExtensionDoorPage.tsx`, `RailDoorGlyph` in
`AppRail.tsx`, the pop-out in `sidebarHoverReveal.tsx`), and a row there opens the door on that row; the frame calls `nav.set` and
`nav.select`, carried out in `src/renderer/src/modules/extension-frame-host.ts`, and the frame's `studio.nav` and its
`nav.select`, `nav.create` and `nav.menu` events in `src/server/extensions/frames/frame-bootstrap.ts`; the list's
shape and checks in `packages/extension-sdk/src/door-nav.ts`. Tests:
`src/renderer/src/components/extensions/ExtensionDoorPage.test.tsx`, `src/renderer/src/modules/door-nav.test.ts`,
`src/renderer/src/modules/door-nav.storage.test.ts`, `src/server/extensions/frames/frame-door-nav.test.ts`, `packages/extension-sdk/test/door-nav.test.ts`.

**One door for each extension, merged from every machine** (decision record 0002: a client shows one door for each
extension, whichever servers that it reaches have it, and draws it from all of them; the door declares in its
extension.json which lists are joined and which values are added up, as `merge`): the merge layer that every client
draws a door through, in `packages/surface-reader/src/merge.ts`, over one session for each server, with what the reader
says of each drawn instance (`drawn`, `layout`) in `packages/surface-reader/src/reader.ts`; the `merge` field, its path
rule and its reader in `packages/extension-sdk/src/door-merge.ts` and `packages/extension-sdk/src/extension-manifest.ts`.
The desktop window follows every other server that it reaches (paired desktops, its WSL distributions and SSH
machines, and a paired desktop's, through `relay:` routes that say what the far server is, `carriedMachine`; chat
containers are left out) in `src/renderer/src/modules/machine-doors.tsx`, started by `startMachineDoorsInWindow` in
`src/renderer/src/modules/index.ts`, with the reading of a machine's contributions in `followMachineContributions`
(`src/renderer/src/components/extensions/surfaces/machinePanelRows.ts`); it keeps the servers of each door in
`src/renderer/src/modules/door-servers.ts`, which `src/renderer/src/components/extensions/surfaces/SurfaceDoorPane.tsx`
reads to draw the merged door. An extension that only other servers have stands on the rail once, its glyph read from
the first in `src/renderer/src/modules/extension-rail-icons.tsx`. A frame door cannot be merged, so each machine's frame
door is drawn through `MachineSurface` in `src/renderer/src/components/extensions/ExtensionSurfaceMount.tsx`. The phone
groups every server's doors in `mobile/src/features/doors/machineDoors.ts`, reaches each over the carried connection
(a target's `machine`) in `mobile/src/api/desktopStudio.ts`, and draws the merged door in
`mobile/src/features/doors/useMergedDoorSession.ts` (doc: `mobile/docs/doors.md`). Tests:
`packages/surface-reader/test/merge.test.ts`, `packages/extension-sdk/test/door-merge.test.ts`,
`src/renderer/src/modules/machine-doors.test.ts`, `mobile/src/features/doors/machineDoors.regression.test.js`,
`mobile/src/api/extensionDoors.regression.test.js`.

**One frame door across machines** (a frame door whose extension.json says `"sidebarFromWorker": true` and whose
worker sets the door's list with `studio.setDoorNav`, shown as one door whose list joins every machine's rows): the
field and its rules in `packages/extension-sdk/src/extension-manifest.ts`, the worker's call in
`src/main/module-host/main-host.ts` and `src/server/extensions/workers/worker-entry.ts`, the check that the door
asks for it in `src/server/extensions/server-modules.ts`, the last list of each door and the `extension.doorNav`
subscription in `src/server/rpc/studio-modules.ts` and `src/server/rpc/studio-rpc-connection.ts`; the joining, the
lead, the chosen row and where each press goes in `packages/surface-reader/src/frame-door.ts`, over the list joining
that it shares with the surface door in `packages/surface-reader/src/door-nav-join.ts`; the desktop window's door in
`src/renderer/src/modules/joined-frame-doors.ts` and `src/renderer/src/components/extensions/JoinedFrameDoor.tsx`,
registered by `src/renderer/src/modules/machine-doors.tsx` and `src/renderer/src/modules/extension-contributions.tsx`;
the phone's in `mobile/src/features/doors/DoorScreen.tsx`. Tests:
`packages/surface-reader/test/frame-door.test.ts`, `src/server/extensions/workers/worker-door-nav.test.ts`,
`src/renderer/src/modules/joined-frame-doors.test.ts`, `src/renderer/src/modules/machine-doors.test.ts`,
`mobile/src/features/doors/machineDoors.regression.test.js`.

**A surface door** (a door whose extension.json says `"ui": "surface"`, which the worker defines with `definePanel`
and BuildDog draws full window with its own controls, in no workspace): the desktop window's door in
`src/renderer/src/components/extensions/surfaces/SurfaceDoorPane.tsx`, chosen for it by
`src/renderer/src/components/extensions/ExtensionSurfaceMount.tsx`, which hands the list in its model to the window's
store of door lists in `src/renderer/src/modules/door-nav.ts` and takes the frame's place there; the list read from the
door's data, and a press on it sent as an action, in `packages/surface-reader/src/session.ts` and `reader.ts`, with the
reading and its checks in `packages/extension-sdk/src/door-nav.ts`; the phone's door, with its list first, in
`mobile/src/features/doors/DoorScreen.tsx`, drawn with `mobile/src/features/panels/SurfacePanelScreen.tsx`; the
worker's door declared as one of its surface panels in `src/server/extensions/extension-plan.ts`. Tests:
`packages/extension-sdk/test/surface-door.test.ts`,
`src/renderer/src/components/extensions/surfaces/SurfaceDoorPane.test.tsx`,
`mobile/src/features/doors/doorLogic.regression.test.js`.

**The window's controls for a surface panel** (the catalogue's components, drawn with the app's own controls from
the tree that the surface reader makes): `src/renderer/src/components/extensions/components/` (`ComponentsView.tsx`,
the edit protocol in `componentValue.ts`, the stationary rule for presses in `componentGestures.ts`, the menus and
card context menus in `componentsMenu.tsx`, the Dialog and Drawer in `componentsOverlays.tsx` (drawn in a layer that
`src/renderer/src/components/extensions/surfaces/SurfacePanelView.tsx` puts over the panel, with the contained
variants of `src/renderer/src/components/ui/Modal.tsx` and `src/renderer/src/components/ui/Drawer.tsx`), the
DateTimeInput in `componentsDateTime.tsx` (the schedule editor's date field and
`src/renderer/src/components/workspace/agentComposer/schedule/TimeField.tsx`), the AgentPicker in
`componentsAgentPicker.tsx` (the app's `src/renderer/src/components/ui/CliModelPicker.tsx`, listing the chat runtimes
that `useLaunchableCliOptions` gives the composer), the Chart, Stat, Sparkline and Steps in `componentsCharts.tsx`
(drawn in SVG in the chart colours, with the usage chart's scale from
`src/renderer/src/components/usage/usageDashboardModel.ts`), and a board's drag and keyboard moves in `componentsBoard.tsx`,
drawn with the shared `src/renderer/src/components/ui/BoardLane.tsx` and `src/renderer/src/components/ui/TaskCard.tsx`,
which the workflow board in `src/renderer/src/components/panels/agentChat/workflowBoard.tsx` draws with too). The
catalogue and its limits in `packages/extension-sdk/src/components/catalog.ts`, and the tree check in `tree.ts`.
Guide `packages/extension-sdk/guide/components.md`. The design system's Catalogue tab draws each component's example
(`packages/extension-sdk/src/components/examples.ts`) with these controls, through
`src/renderer/src/components/extensions/components/catalogueExamples.test.tsx`, into
`design-system/surfaces/catalogue.json`, which `design-system/scripts/build-catalog.mjs` builds into the catalog. Tests:
`packages/extension-sdk/test/components-tree.test.ts`,
`src/renderer/src/components/extensions/components/componentGestures.test.ts`,
`src/renderer/src/components/extensions/components/componentsBoard.test.tsx`,
`src/renderer/src/components/extensions/components/componentsMenu.test.tsx`,
`src/renderer/src/components/extensions/components/componentsOverlays.test.tsx`,
`src/renderer/src/components/extensions/components/componentsDateTime.test.tsx`,
`src/renderer/src/components/extensions/components/componentsAgentPicker.test.tsx`,
`src/renderer/src/components/extensions/components/componentsCharts.test.tsx`,
`packages/extension-sdk/test/surface-charts.test.ts`.
A `Board` drawn as a list is in `componentsBoard.tsx`, and a `Drawer` beside the panel's content in
`componentsOverlays.tsx`, with the room for it measured in
`src/renderer/src/components/extensions/surfaces/SurfacePanelView.tsx`.
The Timeline is in `componentsTimeline.tsx`, drawn with `src/renderer/src/components/ui/Timeline.tsx`. Where each item
goes, in the list and in the graph, and whether anything stands under its title, is worked out in
`src/shared/timeline-layout.ts`, which the phone reads too. Opening at the newest item and staying there (`follow`) is
`useKeepEnd` in `Timeline.tsx`, and `staysAtEnd` in `mobile/src/features/panels/timelineLogic.ts` on the phone. Tests:
`src/shared/timeline-layout.test.ts`, `src/renderer/src/components/ui/Timeline.test.tsx`,
`src/renderer/src/components/extensions/components/componentsTimeline.test.tsx`,
`packages/extension-sdk/test/surface-timeline.test.ts`.

**The phone's controls for a surface panel** (every component of the catalogue, drawn natively from the tree that
the shared reader makes): the list on a chat's page in `mobile/src/features/conversations/ChatPage.tsx`, read by
`mobile/src/features/panels/useSurfacePanels.ts` and `mobile/src/api/surfacePanels.ts`; the screen that holds a panel's
session in `mobile/src/features/panels/SurfacePanelScreen.tsx`; the registry of views in
`mobile/src/features/panels/surface/SurfaceView.tsx`, with the views beside it (`content.tsx`, `layout.tsx`,
`controls.tsx`, `overlays.tsx`, `board.tsx`, `data.tsx`, `timeline.tsx`, `pickers.tsx`) and the rules they follow in
`mobile/src/features/panels/panelLogic.ts`, `boardLogic.ts` and `timelineLogic.ts`. The session that every client shares is
`packages/surface-reader/src/session.ts`, and the tree half of the stationary rule is
`packages/surface-reader/src/stationary.ts`. Doc: section 11 of `docs/design/extension-surfaces.md`. Tests:
`mobile/src/api/surfacePanels.regression.test.js`, `mobile/src/features/panels/panelLogic.regression.test.js`,
`mobile/src/features/panels/boardLogic.regression.test.js`,
`mobile/src/features/panels/timelineLogic.regression.test.js`.

**Extension surfaces** (a panel as data: an A2UI 1.0 surface that the extension's worker owns, which every client
draws with its own controls; being built): the design contract
`docs/design/extension-surfaces.md`, which says what is built and what is not. The catalogue's data form in
`packages/extension-sdk/src/components/surface-catalog.ts` (the catalogue id, the client functions, and the A2UI
document it writes into `packages/extension-sdk/components.catalog.json`), the shapes in
`packages/extension-sdk/src/components/types.ts`, and `visible` in the tree check `tree.ts`. The reader that every
client runs, `packages/surface-reader/src/` (`reader.ts`, the one module that imports the A2UI package, @a2ui/web_core; the message
checks and limits in `messages.ts`; the catalogue's functions in `functions.ts`). The envelope between a worker and a viewer, with the revision and the action numbers, in
`packages/extension-sdk/src/surfaces/envelope.ts`; the reader's numbered edits and the local behaviour of the
interactive components (a board's move drawn ahead, overlays opened and closed in the viewer's own data) in
`reader.ts`. A fake worker that drives a reader with no server: `packages/surface-reader/test/fakeWorker.ts`.
Tests: `packages/extension-sdk/test/surface-catalog.test.ts`,
`packages/surface-reader/test/reader.test.ts`, `packages/surface-reader/test/edits.test.ts`,
`packages/surface-reader/test/local-behaviour.test.ts`,
`src/renderer/src/components/extensions/components/surfaceReaderView.test.tsx`.
The wire from the worker to every client: the `surfaces.*` protocol and its limits in
`packages/studio-protocol/src/surfaces.ts`; the worker's side in `src/server/extensions/workers/worker-entry.ts`,
`worker-protocol.ts` and `worker-manager.ts`; the viewers of every panel on a server in
`src/server/extensions/surfaces/surface-hub.ts`; who acts, built from the connection's grant, in
`src/server/rpc/extension-invokers.ts`; the client that every window and browser tab draws a panel through in
`src/renderer/src/components/extensions/surfaces/` (`surfacePanelSession.ts`, `SurfacePanelView.tsx`,
`SurfacePanelPane.tsx`, which also says which agent's chat was in front), and the panels that a pane's add-tab menu lists, from the machine that its chat belongs
to and only those switched on there, read again when that machine's extensions change, in `machinePanelRows.ts`. Tests: `packages/studio-protocol/test/surfaces.test.ts`,
`src/server/extensions/surfaces/surface-hub.test.ts`,
`src/renderer/src/components/extensions/surfaces/SurfacePanelView.test.tsx`,
`src/renderer/src/components/extensions/surfaces/machinePanelRows.test.ts`,
`src/renderer/src/components/extensions/surfaces/SurfacePanelPane.test.tsx`,
`src/renderer/src/components/workspace/pane/WorkspacePaneBody.remoteExtension.test.tsx`, the end-to-end test in
`src/server/studio-server.extensions.test.ts`, and, with a window, a paired desktop and the phone on one server at
once, the extensions leg of the cross-client gate (`tests/cross-client/extensions.ts`).

**Custom editors** (an extension's editor for files of a type, in the file's tab, with a document session): the
contribution in `packages/extension-sdk/src/extension-manifest.ts` and which editor takes a file in
`packages/extension-sdk/src/custom-editors.ts`; the frame's `studio.document` in
`packages/extension-sdk/src/editor-document-script.ts` (inlined by `src/server/extensions/frames/frame-bootstrap.ts`);
the window's choice of editor `src/renderer/src/modules/extension-editors.ts`, its document session
`src/renderer/src/modules/extension-editor-session.ts`, drawn by
`src/renderer/src/components/extensions/ExtensionEditorView.tsx` and
`src/renderer/src/components/extensions/EditorViewPicker.tsx` from
`src/renderer/src/components/panels/EditorPanel.tsx`; reads and saves through `files.*` in
`src/main/module-host/extension-files.ts`. Wire: `extension.frame` (`point: customEditors`), `extension.call`
(capability `extension-editors`). Sample: `packages/extension-sdk/examples/todo-editor/`; template
`packages/extension-sdk/templates/editor/`. Tests: `packages/extension-sdk/test/custom-editors.test.ts`,
`src/renderer/src/modules/extension-editor-session.test.ts`, `src/renderer/src/modules/extension-editors.test.ts`.

**Pull requests for extensions** (`getPullRequestService`, `pull-requests:read`): the registry `src/main/module-host/module-pull-requests.ts`, provided in
`src/main/modules/host-data-services.ts` from the server's record; an extension's hold, the pull requests that no chat
opened and the readings that move in `src/server/pull-requests/pull-request-record.ts` (`follow` and
`read`); the check counts in `src/main/github/pull-request-check-counts.ts`; the SDK side in
`packages/extension-sdk/src/pull-requests.ts`. Doc: `packages/extension-sdk/guide/api-main.md` ("Pull requests").
Tests: `src/server/pull-requests/pull-request-record.follow.test.ts`,
`src/main/module-host/module-pull-requests.test.ts`, `src/main/github/pull-request-check-counts.test.ts`,
`packages/extension-sdk/test/testing.test.ts`.

**A chat's steps for extensions** (what the agent did and why, live and from history: `getActivityService`'s `steps`,
`followSteps` and `stepDetail`, `conversation:read`): the service `src/main/module-host/module-activity.ts`, provided
in `src/main/modules/host-data-services.ts`; the grouping in `src/main/module-host/module-activity-steps.ts`, over the
timeline's own fold and its split of a turn (`packages/conversation-timeline/src/workParts.ts`, which the chat view
draws from too); the live frames and the cursor in `src/main/module-host/module-activity-follow.ts`, over the follow
that it shares with the conversation service (`src/main/module-host/chat-follows.ts`); the SDK side in
`packages/extension-sdk/src/activity.ts`. Doc: `packages/extension-sdk/guide/api-main.md` ("Usage, usage limits and
activity"). Tests: `src/main/module-host/module-activity-steps.test.ts`,
`src/main/module-host/module-activity-follow.test.ts`, `packages/extension-sdk/test/testing.test.ts`.

**A chat goes on when its own agents are done**: `src/server/core/background-agent-wakes.ts`. Claude Code does this by
itself. For Codex, whose adapter marks the result (`agentNotTold`), the chat is sent one message with what its agents
said, drawn as any agent notice is. It happens once for each message from a person, never after Stop, and never while
the chat waits for the person or holds queued messages. A command that finishes wakes nobody. Tests:
`src/server/core/background-agent-wakes.test.ts`.

**Usage limits for extensions** (`getUsageLimitsService`, `limits:read`, a chat summary's `usageLimit`):
`src/main/module-host/module-usage-limits.ts`, provided in `src/main/modules/host-data-services.ts` from
`src/main/usage-limits/store.ts`; the summary's notice in `src/main/module-host/module-conversation-service.ts`; the
SDK side in `packages/extension-sdk/src/activity.ts`. Doc: `packages/extension-sdk/guide/api-main.md` ("Usage,
usage limits and activity"), `packages/extension-sdk/guide/conversations.md` ("When a usage limit stops a
chat"). Tests: `src/main/module-host/module-usage-limits.test.ts`,
`src/main/module-host/module-conversation-service.test.ts`, `packages/extension-sdk/test/testing.test.ts`.

**Usage-limit providers** (an extension that says how much of a plan or budget the agents have used, when their CLI
cannot say; `contributes.usageLimitsProviders`, permission `limits:provide`): the contract in
`packages/extension-sdk/src/usage-limits-provider.ts`, guide `packages/extension-sdk/guide/usage-limits-providers.md`;
the timer that calls each provider's `read` and gives the store its reading in
`src/server/usage-limits/extension-usage-limits.ts`, wired in `src/server/extensions/server-modules.ts`; the reading
held beside what the CLIs report, and shown in its place, in `src/main/usage-limits/store.ts` (`noteProvided`). Tests:
`src/server/usage-limits/extension-usage-limits.test.ts` (through a real worker, with the fixture in
`tests/usage-limits-provider.ts`), `src/main/usage-limits/store.test.ts`,
`packages/extension-sdk/test/usage-limits-provider.test.ts`, `packages/extension-sdk/test/extension-manifest.test.ts`.

**Opening a chat from a surface** (the frame method `tabs.focus` with kind `chat`, which brings the workspace to the
front): `src/renderer/src/modules/workspace-tabs.ts`, wired in `src/renderer/src/modules/index.ts`. Doc:
`packages/extension-sdk/guide/conversations.md` ("Opening a chat for the person"). The press that it needs, and a
file's line and column, are checked in `src/renderer/src/modules/extension-frame-host.ts`. Tests:
`src/renderer/src/modules/live-runtime.test.ts`, `src/renderer/src/modules/workspace-tabs.test.ts`,
`src/renderer/src/modules/extension-frame-host.test.ts`.

**Comments on a mock-up, a diagram or a picture in a chat**: the button, the outline and the pins in
`src/renderer/src/components/panels/agentChat/visualComments.tsx`, the comments of an open viewer in
`visualCommentStore.ts` beside it; a double-click on a drawing or a picture starts one too;
what is at a point, in `src/renderer/src/lib/visual/visualPicker.ts` (a frame that the
app can read, and a visual inside an open document) and `src/shared/visual-pick.ts` (one it cannot, asked by message); a right-click in a page's frame, in
`src/renderer/src/lib/visual/visualRightClick.ts` and `src/shared/sealed-visual-document.ts`; the page that a visual with a script
runs in, `src/shared/sealed-visual-host.ts`, served by the shell and by `src/server/web/visual-host-route.ts`; an
element's description, shared with the browser pane, in `src/shared/element-describe.ts`; the quote is the chat's own
(`src/shared/chat-quotes.ts`, `visual`). The copy of a commented picture that goes with the message, with a ring at each
spot: which pictures and under which name in `src/shared/chat-quotes.ts` (`commentedPictures`), the rings in
`src/shared/picture-rings.ts`, made on the desktop in
`src/renderer/src/components/panels/agentChat/useRingedPictures.ts` and `imageAttachments.ts` beside it, and on the phone
in `mobile/src/features/conversations/markedPictures.ts`, `pictureAddresses.ts` beside it and
`mobile/src/components/document/pictureMarker.ts`, on the hidden page in
`mobile/src/components/document/PictureMarkerHost.tsx`. The phone: the pins and the comment's box in
`mobile/src/components/document/Commenting.tsx`, where a comment goes in
`mobile/src/features/conversations/commentBox.ts` and `commentLogic.ts` beside it,
`mobile/src/components/document/visualComments.ts`,
`mobile/src/components/document/rich/VisualBlock.tsx` and `mobile/src/features/conversations/ConversationImage.tsx`.
Doc: `docs/conversations.md` ("Commenting on a mock-up, a diagram or a picture"). Tests:
`src/renderer/src/components/panels/agentChat/visualComments.test.tsx`, `src/shared/visual-pick.test.ts`,
`src/shared/picture-rings.test.ts`, `src/renderer/src/components/panels/agentChat/useRingedPictures.test.tsx`,
`mobile/src/features/conversations/markedPictures.regression.test.js`,
`mobile/src/components/document/pictureMarker.regression.test.js`,
`src/renderer/src/lib/visual/visualPicker.test.ts`, `src/shared/sealed-visual-host.test.ts`,
`src/shared/sealed-visual-document.test.ts`,
`src/renderer/src/components/ui/SealedVisualFrame.test.tsx`, `src/renderer/src/components/ui/VisualFrame.test.tsx`,
`mobile/src/components/document/rich/visualFrame.regression.test.js`,
`mobile/src/features/conversations/comments.regression.test.js`,
`mobile/src/features/conversations/commentBox.regression.test.js`.

**Quoting selected words of a chat**: the box that opens under a selection, in
`src/renderer/src/components/panels/agentChat/quoteBox.tsx`, which keys start a comment, in `src/shared/quote-key.ts`;
what a selection quotes, in `src/renderer/src/components/panels/agentChat/quoteSelection.tsx`; the quotes of a draft and
their editor, in `src/renderer/src/components/panels/agentChat/useChatQuotes.tsx` and `chatQuotes.tsx` beside it. The diff's own
field is in `src/renderer/src/components/auxWindows/DiffChatToolbar.tsx`. Doc: `docs/conversations.md` ("Quotes"). Tests:
`src/renderer/src/components/panels/agentChat/quoteBox.test.tsx`,
`src/renderer/src/components/panels/agentChat/quoteSelection.test.tsx`, `src/shared/quote-key.test.ts`.

**Links to a chat, a sub-agent or an artifact** (the mark before the words, the preview while the pointer rests on one,
and what a press opens): the grammar, in `packages/studio-protocol/src/chat-link.ts`; the links that the tools answer
with, in `src/main/automation/subagent-tools.ts`, `src/main/automation/conversation-tools.ts`,
`src/main/automation/conversation-chat-tools.ts`, `src/server/core/machine-tools.ts` and
`src/server/workspaces/workspace-tools.ts`; what the agent is told, in `src/main/providers/visuals-guidance.ts`; what a
preview says of a chat, in `src/server/core/chat-glance.ts`; the window, in
`src/renderer/src/components/panels/agentChat/ChatLinkText.tsx`,
`src/renderer/src/components/panels/agentChat/LinkPreview.tsx` and
`src/renderer/src/components/panels/agentChat/chatGlances.ts`, with where a sub-agent opens in `openLinkedSubagent`
(`src/renderer/src/components/panels/agentChat/subagentViewStack.ts`); the phone, in
`mobile/src/features/conversations/ChatLinkText.tsx`, `mobile/src/features/conversations/linkedChats.ts`,
`mobile/src/features/conversations/chatGlance.ts` and `mobile/src/features/conversations/ChatLinkScreen.tsx`. Wire:
`conversation.glance`. Doc: `docs/conversations.md` ("Links to a chat, a sub-agent or an artifact"). Tests:
`packages/studio-protocol/test/chat-link.test.ts`, `src/server/core/chat-glance.test.ts`,
`src/renderer/src/components/panels/agentChat/LinkPreview.test.tsx`,
`mobile/src/features/conversations/chatGlance.regression.test.js`.

**Artifacts** (what an agent made and named: a card where it was saved, a link, a list in the Work tab, and a tab
in the side of the chat that owns it, with its versions and Comment): the tools and what is kept, in
`src/server/artifacts/artifact-tools.ts`, `src/server/artifacts/artifacts.ts` and, for forks and moved chats,
`src/server/artifacts/artifact-links.ts`; the wire, in
`packages/studio-protocol/src/artifacts.ts` and `packages/studio-protocol/src/chat-link.ts`; the window, in
`src/renderer/src/components/panels/agentChat/artifacts/` and the tab,
`src/renderer/src/components/workspace/pane/ArtifactTab.tsx`; what the agent is told, in
`src/main/providers/visuals-guidance.ts`. Doc: `docs/conversations.md` ("Artifacts"). Tests:
`src/server/artifacts/artifacts.test.ts`, `packages/studio-protocol/test/artifacts.test.ts`,
`src/renderer/src/components/panels/agentChat/artifacts/artifacts.test.tsx`,
`src/renderer/src/components/panels/agentChat/artifacts/chatArtifacts.test.tsx`,
`src/renderer/src/store/slices/workspacePaneSlice.artifact.test.ts`.

**Artifacts on the phone** (what an agent made and named, as a card, a link, a row on the chat's page and a full view
with its versions and Comment): the list and the reads, through the chat's own server, in `mobile/src/api/artifacts.ts`;
what is held of them, which version is drawn, a comment's name and the chat that owns one in
`mobile/src/features/conversations/chatArtifacts.ts`; the card, the link, the drawing and the full view in
`ArtifactCard.tsx`, `ArtifactLinkText.tsx`, `ArtifactBody.tsx` and `ArtifactScreen.tsx` beside it; the parts of a document
that a tap picks in `mobile/src/components/document/markdownParts.ts`; the comment's way to the owning chat in
`mobile/src/features/conversations/commentBox.ts`. Doc: `mobile/docs/conversations.md` ("What an
agent made and named"). Tests: `mobile/src/features/conversations/chatArtifacts.regression.test.js`,
`mobile/src/features/conversations/shownSteps.regression.test.js`,
`mobile/src/features/conversations/chatPlaceLogic.regression.test.js`,
`mobile/src/components/document/markdownParts.regression.test.js`,
`mobile/src/components/document/markdownRuns.regression.test.js`; its screens are the `artifact` ones in
`mobile/scripts/screens/screens/chat.mjs`.

**A place in a chat, and a quote, from an extension** (a surface's `openChat` with an `item` and `quoteInChat`; a
frame's `tabs.focus` with an `item` and `chat.quote`): the functions in `packages/surface-reader/src/functions.ts`; what a
press does once the chat is in front in `src/renderer/src/components/panels/agentChat/chatDelivery.ts`; where an id is in
the chat in `src/renderer/src/components/panels/agentChat/chatItems.ts`, and the jump, which is the chat search's own, in
`src/renderer/src/components/panels/agentChat/conversationSearchJump.ts`; the quote and its bound in
`src/shared/chat-quotes.ts` and `packages/extension-sdk/src/chat-quote.ts`. The phone:
`mobile/src/features/conversations/chatPlaceLogic.ts`, `chatRequests.ts`, `useChatRequest.ts` and `placeLight.tsx` beside
it. Doc: `packages/extension-sdk/guide/conversations.md` ("At a place in the chat"). Tests:
`src/renderer/src/components/panels/agentChat/chatItems.test.tsx`,
`src/renderer/src/components/panels/agentChat/chatQuotes.test.tsx`,
`src/renderer/src/components/extensions/surfaces/SurfacePanelPane.test.tsx`,
`src/renderer/src/modules/extension-frame-host.test.ts`,
`mobile/src/features/conversations/chatPlaceLogic.regression.test.js`,
`mobile/src/api/surfacePanels.regression.test.js`.

**Opening a link from a frame** (the frame method `links.open`, an `https:` or `http:` address in the person's
browser): the address and the press that it needs are checked in `src/renderer/src/modules/extension-frame-host.ts`,
and `src/renderer/src/components/extensions/ExtensionSurfaceMount.tsx` opens it through the extension opener
(`src/renderer/src/components/extensions/extensionOpener.ts`), which asks the person first. The phone checks the
address in `mobile/src/features/doors/doorHost.ts` and asks the person in
`mobile/src/features/panels/askToOpenLink.ts`. Doc: `packages/extension-sdk/guide/api-renderer.md`. Tests:
`src/renderer/src/modules/extension-frame-host.test.ts`, `mobile/src/features/doors/doorHost.regression.test.js`,
`packages/extension-sdk/test/testing.test.ts`.

**What extensions hand agents** (an extension's skills, agent context and MCP servers, `contributes.skills`,
`.agentContext` and `.mcpServers`; a
manifest that still declares `contributes.providers` is accepted and the field is not read): the points and their
shared rules in `packages/extension-sdk/src/extension-manifest.ts`
and `packages/extension-sdk/src/agent-contributions.ts`; checked at install in
`src/server/extensions/agent-contributions/install-checks.ts`; projected (skill copies, servers, restart-safe)
by `src/server/extensions/agent-contributions/projection.ts`, reconciled from `src/main/modules/module-lifecycle.ts`
after every install, approval, switch and uninstall and at every start; what a local server asks for in
`src/main/modules/extension-approvals.ts`. Reach: terminal launches in `src/main/integrations/launch-integration.ts`,
Claude Code and Codex chats in `src/main/providers/claude-agent-provider.ts` and
`src/main/providers/codex-conversation-provider.ts` (through `src/main/conversation-runtime.ts`). Agent context is
matched by `agentContextSections` in the projection and reaches terminal agents through the host-context document
(`src/shared/host-context/document.ts`, from `src/main/terminal-runtime.ts`) and chats through the knowledge base's
standing instructions in `src/main/conversation-runtime.ts`. Review:
`src/renderer/src/components/settings/ApprovalReviewDialog.tsx` and `ExtensionRow.tsx`, through
`src/renderer/src/components/settings/extensionContributions.ts`. Template `packages/extension-sdk/templates/agent-kit/`.
Tests: `src/server/extensions/agent-contributions/projection.test.ts`, `packages/extension-sdk/test/agent-contributions.test.ts`,
`src/main/integrations/launch-integration.test.ts`,
`src/main/modules/extension-approvals.test.ts`, `src/main/conversation-runtime-knowledge.test.ts`,
`src/shared/host-context/document.test.ts`.

**Extension workers** (an extension's `main`, in a process of its own): `src/server/extensions/workers/`
(`worker-manager.ts`, `worker-process.ts`, the fork's own `worker-entry.ts`, its environment in
`worker-env.ts`; its TypeScript loaded as written by `packages/extension-sdk/src/source-hooks.ts`). Tests: `src/server/extensions/workers/worker-lifecycle.test.ts`,
`src/server/extensions/workers/worker-invocations.test.ts`.

**Hidden pages for extensions** (`contributes.hiddenPages`: a page with a DOM that nobody sees, which a worker calls
with `studio.hiddenPage(id).call`): the contract, its limits and its error codes in
`packages/extension-sdk/src/hidden-pages.ts`, the manifest field in `packages/extension-sdk/src/extension-manifest.ts`,
and the test helper `mountHiddenPage` in `packages/extension-sdk/src/testing-hidden-pages.ts`. On the server: the
worker's call through `worker-entry.ts`, `worker-session.ts` and the kernel's `src/main/module-host/main-host.ts`, the
checks and the document's staging in `src/server/extensions/hidden-pages/hidden-pages.ts`, the page's document built
from the extension's verified files by `hidden-page-documents.ts` and `hidden-page-document.ts`, and the control
channel to the shell in `hidden-page-bridge.ts`, wired in `src/server/extensions/server-modules.ts` and
`src/server/desktop/desktop-server.ts` (a server with no shell has no pages). In the shell: the registry of pages in
`src/main/hidden-pages/hidden-pages-shell.ts`, each page's start, calls, crash and stop in `hidden-page-host.ts`, and
its sandboxed window, session and message port in `hidden-page-window.ts` with the preload
`src/preload/hidden-page.ts`, served from `src/main/server-supervisor/desktop-server-host.ts` and
`src/main/app-main.ts`. Guide `packages/extension-sdk/guide/api-main.md` ("Hidden pages"). Tests:
`src/main/hidden-pages/hidden-page-host.test.ts`, `src/server/extensions/hidden-pages/hidden-pages.test.ts`,
`src/server/extensions/hidden-pages/hidden-page-document.test.ts`,
`src/server/extensions/workers/worker-hidden-pages.test.ts` (a real worker, and a tool that answers with an image),
`packages/extension-sdk/test/testing.test.ts`, `packages/extension-sdk/test/extension-manifest.test.ts`.

**BuildDog's events for extensions** (a worker's `contributes.events` and `studio.events.on`, a surface's `studio.on`):
the events, their permissions and payloads in `packages/extension-sdk/src/events.ts` (the manifest field in
`packages/extension-sdk/src/extension-manifest.ts`); read off BuildDog's workspaces, terminals and agents by
`src/server/extensions/events/studio-events.ts` and carried by `src/server/extensions/events/extension-events.ts`
(wired in `src/server/core/studio-core.ts`, bound to the workers in `src/server/extensions/server-modules.ts` and
`src/main/app-main.ts`); delivered to a worker by `src/server/extensions/workers/worker-manager.ts` (`deliverEvent`)
and `worker-entry.ts`; to a surface through the frame method `events.subscribe`
(`src/main/module-host/extension-frame-calls.ts`), the window's `src/renderer/src/modules/extension-frame-host.ts`
and `src/renderer/src/components/extensions/ExtensionSurfaceMount.tsx`, and the connection's
`extension.studioEvents` (`src/server/rpc/studio-rpc-connection.ts`); the window's own typography in
`src/renderer/src/modules/extension-editor-typography.ts`. Wire: `extension.studioEvents`
(`packages/studio-protocol/src/modules.ts`); the dev loop fires one at a development folder's extension with
`extension.dev.studioEvent` (`src/main/automation/extension-dev-tools.ts`). Guide
`packages/extension-sdk/guide/events.md`. Tests:
`src/server/extensions/events/extension-events.test.ts`, `src/server/rpc/studio-modules.test.ts`,
`src/main/module-host/main-host.gate.test.ts`, `src/renderer/src/modules/extension-frame-host.test.ts`.

**Terminals for extensions** (`terminals:send`, `terminals:read`, a worker's `getTerminalService`): the SDK's
`packages/extension-sdk/src/terminals.ts`; the host's `src/main/module-host/extension-terminals.ts` (built over the
core's terminals in `src/server/core/studio-core.ts`, provided by `src/main/modules/agent-runtime-module.ts`), its
gate rows in `packages/extension-sdk/src/services.ts`; closed on uninstall and kill by
`src/main/modules/module-lifecycle.ts` (`removing`), let go on switch-off by the workers' `released`. Guide
`packages/extension-sdk/guide/events.md`. Tests: `src/main/module-host/extension-terminals.test.ts`,
`src/main/module-host/main-host.gate.test.ts`, `src/server/extensions/worker-revocation.test.ts`,
`src/server/rpc/studio-extension-browser.test.ts` (an owner's browser tab is refused them).

**The extension dev loop** (no build step; a development folder loaded where it is and again on every save; the
`builddog-extension` CLI): source as written in `packages/extension-sdk/src/source-modules.ts` (a surface's
types, JSX and relative imports, gathered by `src/main/modules/extension-surface-entries.ts` `readSurfaceModules`
into the frame document of `src/server/extensions/frames/frame-bootstrap.ts`) and
`packages/extension-sdk/src/source-hooks.ts` (a worker's types, installed by
`src/server/extensions/workers/worker-entry.ts`). Development folders in `src/main/modules/extension-dev-folders.ts`,
loaded after the installed extensions by `src/main/modules/user-module-registry.ts` and registered through
`src/main/modules/module-lifecycle.ts` (`devLoad`, `devUnload`, `devFolders`); a save heard by
`src/server/extensions/dev/dev-folder-watch.ts`, read once per change by
`src/server/extensions/extension-discovery.ts` (that folder alone on a save), and loaded live, as an install or an
approval is, by `src/server/extensions/extension-reload.ts`; what happened kept in `src/server/extensions/dev/dev-events.ts`. Their
approval: `devFolderApprovalFingerprint` in `src/main/modules/extension-approvals.ts` and
`classifyDevelopmentExtension` in `src/main/modules/module-signature.ts`; asked of the person by the window's
`src/renderer/src/components/settings/DevFolderApprovalHost.tsx` and shown by
`src/renderer/src/components/settings/ThirdPartyModuleList.tsx` and
`src/renderer/src/components/settings/ApprovalReviewDialog.tsx`, added from
`src/renderer/src/components/settings/addThirdPartyModuleFromFolder.ts`; surfaces redrawn on a `revision` by
`src/renderer/src/modules/extension-contributions.tsx`. The CLI: `packages/extension-sdk/src/cli.ts` (usage),
`cli-commands.ts`, `cli-authoring.ts` (`validate`, `inspect`, `test`, `check`, with `check-worker.ts`), `cli-dev.ts`
(`dev …`, `shot`), `cli-output.ts` (`--json`, error and exit codes) and `cli-studio.ts` (the gateway's local socket).
Installing, updating and opening a published extension from outside the window: the CLI's
`packages/extension-sdk/src/cli-install.ts` (`install`, `update`, `open`), sources read by
`packages/extension-sdk/src/install-source.ts`, the tools in `src/main/automation/extension-install-tools.ts`
(`extension.install`, `extension.update`, `extension.open`) over the catalogue's `installKey`, `installFrom` and
`updateNow` (`src/server/extensions/catalogue/extension-catalogue.ts`); a waiting install asked of the person by
`DevFolderApprovalHost.tsx` (`reviewAsked`); a panel or an editor shown in a window (`src/shared/extension-open.ts`)
by `src/main/extension-open-broker.ts` (one window at a time, never raised), over the control channel out of
process (`src/server/extensions/extension-open-bridge.ts`), and in the window by
`src/renderer/src/hooks/useExtensionOpenRequests.ts` (`src/renderer/src/modules/extension-open-plan.ts`). Tests:
`src/main/extension-open-broker.test.ts`, `src/server/extensions/extension-open-bridge.test.ts`,
`src/renderer/src/modules/extension-open-plan.test.ts`, `packages/extension-sdk/test/cli-install.test.ts`,
`packages/extension-sdk/test/install-source.test.ts`, `src/main/automation/extension-install-tools.test.ts`,
`src/server/extensions/catalogue/extension-catalogue.test.ts`.
A worker opening one of its own panels with an argument (`studio.openPanel`): the request, its 8 KiB bound and the
budget of opens for each extension in `packages/extension-sdk/src/panels.ts`, checked and stamped with the
extension's id in `src/main/module-host/main-host.ts`, and the extension and its panel checked by
`src/main/modules/extension-panel-open.ts` before the broker above asks the windows. A named workspace is shown in
the window that shows it, or else held as a tab behind in a window that holds it. The window keeps each tab's
argument in memory only (`src/renderer/src/modules/extension-panel-args.ts`), sends it in a frame's `hello` and
as an `open` event (`src/renderer/src/modules/extension-frame-host.ts`,
`src/server/extensions/frames/frame-bootstrap.ts`), and a surface panel's viewer has it in its view model. Tests:
`packages/extension-sdk/test/panels.test.ts`, `src/main/module-host/main-host.open-panel.test.ts`,
`src/main/modules/extension-panel-open.test.ts`, `src/renderer/src/modules/extension-panel-args.test.ts`,
`src/server/extensions/frames/frame-open-args.test.ts`.
Agents' tools, composed for every server by `src/server/extensions/extension-agent-tools.ts`:
`src/main/automation/extension-dev-tools.ts` (`extension.dev.*`, held to their caller by
`bindDevToolsToCaller`, bound in `src/server/core/studio-gateway.ts`),
`src/server/extensions/surfaces/surface-check-tools.ts` (`extension.dev.panel`, a surface panel drawn headlessly on
the server), `extension.list` and `extension.status` (`createExtensionReadTools` in
`src/main/automation/automation-tools.ts`), and the desktop shell's
`src/main/automation/extension-shot-tool.ts` (`visual.extension_shot`), drawn by
`src/main/extension-frames/extension-shot.ts`. Wire: `extension.devFolders`, `extension.devLoad`,
`extension.devUnload` (an owner's), a contribution's `revision`, an installed view's `development`
(`packages/studio-protocol/src/modules.ts`). Templates `packages/extension-sdk/templates/`; guide
`packages/extension-sdk/guide/dev-loop.md` and `packages/extension-sdk/guide/start.md`, which the descriptions
of `extension.create` and `extension.guide` (`src/main/automation/extension-tools.ts`) tell an agent to read first. Tests:
`packages/extension-sdk/test/source-modules.test.ts`, `packages/extension-sdk/test/cli-authoring.test.ts`,
`packages/extension-sdk/test/cli-dev.test.ts`, `src/server/extensions/extension-discovery.test.ts`,
`src/main/modules/extension-dev-folders.test.ts`, `src/server/extensions/extension-reload.test.ts`,
`src/main/automation/extension-dev-tools.test.ts`, `src/main/modules/extension-surface-entries.test.ts`,
`src/server/extensions/workers/worker-entry.test.ts`.

**The extension catalogue** (browsing, installing from a catalogue entry or a git URL, updates, the kill
list, install links): the format, its schema and the release entry in
`packages/extension-sdk/src/catalogue.ts` (`catalogue.schema.json`, guide `packages/extension-sdk/guide/catalogue.md`),
a commit's folder written out in `packages/extension-sdk/src/git-source.ts`, the CLI's
`packages/extension-sdk/src/release-entry.ts`. BuildDog's side in `src/server/extensions/catalogue/`:
`extension-catalogue.ts` (the checks, installs, updates and views, hung off the lifecycle in
`src/main/modules/module-lifecycle.ts`), `catalogue-checkout.ts`, `catalogue-fetch.ts` (the addresses BuildDog
reads, `EXTENSION_CATALOGUE_BASE`), `catalogue-files.ts` (what it keeps in the data folder), `kill-list.ts`
and `claude-plugin-extension.ts`; a killed version is held back in `src/main/modules/module-signature.ts`. The
page, one list of what is installed and what the catalogues offer, under a search whose filter keeps to what is
installed and shows or hides each catalogue (`shownListings` in
`src/renderer/src/components/settings/extensionCatalogueModel.ts`): the catalogues' rows and an extension's page in
`src/renderer/src/components/settings/ExtensionCatalogueBrowse.tsx` and the git URL dialog
`src/renderer/src/components/settings/GitInstallDialog.tsx`, from
`src/renderer/src/components/settings/ModulesSettingsTab.tsx`, over `windowCatalogueLifecycle` in
`src/renderer/src/studio/moduleLifecycle.ts` (a browser tab too); notices kept for a client that was away in
`src/server/rpc/studio-modules.ts`; install links in
`src/shared/extension-install-link.ts` and `src/main/extension-link-router.ts`. Wire: `extension.catalogues`,
`extension.catalogueEntry`, `extension.catalogueImage`, `extension.catalogueAdd`, `extension.catalogueRemove`,
`extension.installFrom`, `extension.update` (`packages/studio-protocol/src/modules.ts`). Tests:
`packages/extension-sdk/test/catalogue.test.ts`, `src/server/extensions/catalogue/extension-catalogue.test.ts`,
`src/shared/extension-install-link.test.ts`, `src/main/extension-link-router.test.ts`,
`src/renderer/src/components/settings/ModulesSettingsTab.test.tsx`, `src/renderer/src/studio/moduleLifecycle.test.ts`.

**Extension artwork** (the marks that extensions, MCP servers, plugins and skill sources wear, drawn without a window
reaching an outside host): the slot in `src/renderer/src/components/ui/ExtensionIcon.tsx`; MCP brand marks that ship
with the app in `src/renderer/src/components/ui/mcpBrandIcons.ts`, fetched after the first paint by
`mcpBrandIconsLoader.ts` there, and picked by `src/renderer/src/components/ui/mcpIconSlug.ts`;
a picture that a catalogue names at an https address (a plugin's logo, a source owner's GitHub avatar) read by the
window's own BuildDog in `src/server/extensions/catalogue/remote-artwork.ts` and asked for by
`src/renderer/src/studio/remoteArtwork.ts` (`useArtworkSrc`, a paired window and a browser tab too). Wire:
`extension.artwork` (`packages/studio-protocol/src/modules.ts`). Tests:
`src/server/extensions/catalogue/remote-artwork.test.ts`, `src/renderer/src/components/ui/ExtensionIcon.test.tsx`.

**Agent hooks** (an extension's worker checks, changes or refuses what agents and BuildDog are about to do): the
points in `packages/extension-sdk/src/hooks.ts`, the chain in `src/server/extensions/hooks/extension-hooks.ts`
(who each runs as in `hook-invokers.ts`), served by `src/server/extensions/workers/worker-manager.ts` (`runHook`);
wired at a Claude Code chat's tool calls (`src/main/providers/claude-agent-provider.ts`, through
`src/main/conversation-runtime.ts`), launches at one door per runtime (a chat's first session in
`src/main/conversation-runtime.ts`, a terminal's spawn in `src/server/extensions/hooks/launch-hooks.ts`), every
message nobody typed at the runtime's `sendTurn` (`hookAs`, set by each of BuildDog's own senders), terminal agents'
prompts and raw writes (`src/server/extensions/hooks/control-plane-hooks.ts`) and a tour's prompt
(`src/main/tours/tour-service.ts`), new workspaces (`src/main/conversation-launch-service.ts`, before a new chat's
worktree is cut, and `src/server/extensions/hooks/workspace-hooks.ts`) and editor saves
(`src/server/rpc/studio-file-system.ts`). Wire: `files.writeText` `save`. Sample:
`packages/extension-sdk/examples/tool-guard/`; template `packages/extension-sdk/templates/hook-guard/`; guide
`packages/extension-sdk/guide/hooks.md`. Tests: `src/server/extensions/hooks/extension-hooks.test.ts`,
`src/server/extensions/hooks/launch-hooks.test.ts`, `src/main/conversation-runtime-hooks.test.ts`,
`src/main/providers/claude-agent-provider-extension-hooks.test.ts` (and its opt-in `.live.test.ts` against the real
CLI).

**Content contributions** (syntaxes, themes, keybindings, status bar items, settings; no approval needed): checked
by `packages/extension-sdk/src/content-syntaxes.ts` and `packages/extension-sdk/src/content-themes.ts`, served by `src/main/modules/extension-content.ts` and
`src/main/modules/extension-declared-settings.ts`; drawn by `src/renderer/src/lib/highlight/contributedSyntaxes.ts`,
`src/renderer/src/modules/extension-contributions.tsx` (keybindings, status bar items) and
`src/renderer/src/components/extensions/ExtensionSettingsForm.tsx`. Wire: `extension.content`,
`extension.settings`, `extension.setSetting`. Samples: `packages/extension-sdk/examples/content-sample/`,
`packages/extension-sdk/examples/harbour-theme/`. Tests:
`packages/extension-sdk/test/content-contributions.test.ts`, `src/main/modules/extension-content.test.ts`.

**A command that takes over a BuildDog action** (`replaces` in `contributes.commands`): the field and its action list
in `packages/extension-sdk/src/extension-manifest.ts`; counted as access in `src/main/modules/extension-approvals.ts`;
which extension wins, and the loser's log line, in `src/main/modules/extension-replacement-log.ts`; run in the window,
with BuildDog's own after 2 s or a failure, by `src/renderer/src/modules/extension-replacements.ts`, from the command
paths of `src/renderer/src/components/workspace/WorkspaceManager.tsx`; shown in
`src/renderer/src/components/settings/ApprovalReviewDialog.tsx`. Tests:
`src/renderer/src/modules/extension-replacements.test.ts`, `src/main/modules/extension-replacement-log.test.ts`,
`src/main/modules/extension-approvals.test.ts`, `packages/extension-sdk/test/extension-manifest.test.ts`.

**Skills and plugins**: `src/main/skills/`, `src/server/agent-setup/`, `src/main/marketplace/` (Claude Code
plugins from the marketplace). Doc: `resources/marketplace/README.md`.
A plugin's MCP server is installed for every project, unless it runs out of the plugin's own files in one project
(`src/shared/mcp/server-from-scanned.ts`). A server that a person describes by hand is for every project too. A plugin's
panel has Connect, which installs its servers without its skills
(`src/renderer/src/components/workspace/globalSurface/extensions/plugins/PluginDetailPane.tsx`). Claude Code and Codex
chats get the servers for every project with the extensions' servers (`userWideChatMcpServers` in
`src/main/conversation-launch-service.ts`, `withUserMcpServers` in `src/main/conversation-runtime.ts`), so a Claude chat
that is already open adds one at its next turn and a Codex chat at its next start. Tests:
`src/main/user-wide-mcp-servers.test.ts`.

**Adding and changing an MCP server** (Extensions ▸ MCP servers: one form for a new server and for one that is there, with
variables and headers that can be secrets): `src/renderer/src/components/extensions/McpServerForm.tsx`, saved by
`mcpServers.save` in `src/server/mcp-servers/mcp-server-form.ts`. The settings keep the names of the secrets. Their values
are sealed in `mcp-server-values.json` (`mcp-server-values.ts` beside it), filled in for each chat as its agent starts, and
reach a terminal through its environment (`terminal-server-values.ts`). Codex chats get every server's values with the
thread (`codexMcpServerArgs`). Arguments are read and shown by `src/shared/mcp/argument-line.ts`. Tests:
`src/server/mcp-servers/mcp-server-form.test.ts`, `src/shared/mcp/argument-line.test.ts`, `ExtensionsPage.test.tsx`.

**Skill marks** (the mark beside every skill: its plugin's logo, else a glyph a word in its name picks, else
a shape its name hashes to): the picking and the drawings in `packages/conversation-timeline/src/skillGlyphs.ts`,
shared by every client; the desktop's `src/renderer/src/components/ui/SkillMark.tsx` and the phone's
`mobile/src/components/glyphs/SkillMark.tsx`; a skill's plugin logo, found on the skill's machine and carried
as `pluginArtwork` on installed skills and on a CLI's skill commands, in `src/shared/skill-plugin-artwork.ts` and
`src/server/core/studio-skill-artwork.ts`, checked and picked by `packages/conversation-protocol/src/skillArtwork.ts`.
Spec: `design-system/components/skill-mark/component.md`, assets `design-system/glyphs/` (`skill-<glyph>.svg`, `skill-shape-<shape>.svg`). Tests:
`packages/conversation-timeline/test/skillGlyphs.test.ts`, `src/renderer/src/components/ui/SkillMark.test.tsx`,
`mobile/src/components/glyphs/skillMark.regression.test.js`, `src/shared/skill-plugin-artwork.test.ts`,
`src/server/core/studio-skill-artwork.test.ts`, `packages/conversation-protocol/test/skill-artwork.test.ts`.

## The app around it

**Right-click and dragging files out** (what a right-click offers where nothing in the page draws its own menu, and
the Files tree's rows dragged out to Finder or a web page): the app windows' fallback menu (Copy, Copy Link, Copy Image,
the edit commands in a field, and spelling suggestions, shown only where one of them applies) is
`src/main/app-window-context-menu.ts`, sharing its sections with the browser pane's
`src/main/browser/guest-context-menu.ts`, and is put on each window by `src/main/window-factory.ts`. A message's own menu
leads with Open link and Copy link over a link (`src/renderer/src/components/panels/agentChat/messageCopyMenu.tsx`).
The Files tree's menu copies a row's path and its path from the root, and reveals a folder as well as a file
(`src/renderer/src/components/panels/FileExplorer.tsx`); the editor's menu copies the open file's path
(`src/renderer/src/components/panels/EditorPanel.tsx`); the composer's offers Select all
(`src/renderer/src/components/panels/agentChat/composerControls.tsx`). A row dragged from the tree goes out through the
system's own drag, which carries the files themselves (`src/main/file-drag.ts`, `fs:start-drag` in
`src/main/ipc/filesystem-shell-ipc.ts`), and a drop back in the window still reads as the tree's rows
(`src/renderer/src/utils/outgoingFileDrag.ts`). A browser tab keeps the page's own drag, and a phone has no files to drag
out. Tests: `src/main/app-window-context-menu.test.ts`, `src/main/browser/guest-context-menu.test.ts`,
`src/main/file-drag.test.ts`, `src/renderer/src/utils/outgoingFileDrag.test.ts`,
`src/renderer/src/components/panels/agentChat/timelineRows.test.tsx`,
`src/renderer/src/components/panels/FileExplorerSharedTree.test.tsx`.

**Dog, the app's pet** (Settings ▸ Appearance, off until turned on; the setting is `appearance.dog`, kept with the
window's other appearance settings): he waits on New chat in the hound's place
(`src/renderer/src/components/workspace/agentComposer/NewChatGreeting.tsx`), and in a chat he sits at the bottom left
of the transcript, after the last message, with the turn's status line to his right while a turn runs. He scrolls
with the transcript as the list's foot (`src/renderer/src/components/dog/ChatDog.tsx`, placed by `TranscriptDogRow` in
`src/renderer/src/components/panels/agentChat/transcriptEnds.tsx` and mounted by
`src/renderer/src/components/panels/AgentChatView.tsx`). What he does is read off the chat's transcript, so a chat on a
paired machine shows the same (`dogMoodOf` in `packages/conversation-timeline/src/dogMood.ts`): reading
is studying, writing a file is typing, searching is searching, other work is working, and between turns he waits, then
sleeps after three quiet minutes. Clicking him pets him. In a long-lived agent's chat the agent sits in his place, whatever the
setting. He is the brand mark's own blocks, and each clip moves them: the drawing and the moves are in
`resources/brand/mascot/dog.json` (read by `src/renderer/src/components/dog/dogDrawing.ts`, drawn by
`src/renderer/src/components/dog/DogFigure.tsx`), and he holds a clip's first pose when the person asks for less
motion. The phone does not have him, and draws only the face as a glyph (`mobile/src/features/dog/DogGlyph.tsx`).
Tests: `packages/conversation-timeline/test/dogMood.test.ts`,
`src/renderer/src/components/panels/agentChat/transcriptEnds.test.tsx`,
`src/renderer/src/components/workspace/agentComposer/NewAgentPanel.test.tsx`.

**The main window's size** (the size that it first opens at, its minimum, and the place and size that it reopens at
after a restart): `src/main/main-window-placement.ts`, which keeps the placement in a small file in the profile because
the window is created before the workspace's state is loaded. Tests: `src/main/main-window-placement.test.ts`.

**How Settings acts and answers** (every control that changes something, and every state that is read): a press is busy
until its answer, and a failure says why and puts the old value back (`src/renderer/src/components/actions/useAction.ts`);
what cannot be taken back asks first and runs inside the question
(`src/renderer/src/components/actions/confirmAction.tsx`, and `confirmRevoke.ts` beside it for access); a state that
could not be read keeps its row with Try again (`src/renderer/src/components/actions/useRead.ts`, `StateRows.tsx`).
Raw errors become plain words in `src/renderer/src/utils/plainError.ts`, said by
`src/renderer/src/utils/reportFailure.ts`, with the raw ones in the log. Dates and times are written by
`src/renderer/src/utils/clockFormat.ts`, on the clock that Appearance chooses (`scripts/lint-clock-format.mjs`). Search
over the pages is `src/renderer/src/components/settings/settingsSearch.ts`. Tests: beside each file, and
`src/renderer/src/components/settings/SettingsPage.test.tsx`.

**First-run setup** (once, on a new profile with no chats and no projects; Settings ▸ Advanced runs it again): a layer
over the main window, which main sets to a smaller size while it shows
(`src/main/first-run-setup-window.ts`, the `window:fit-first-run-setup` channel). The frame is
`src/renderer/src/components/setup/SetupSurface.tsx`, drawn by `src/renderer/src/components/setup/FirstRunSetupHost.tsx`
and opened and closed by `src/renderer/src/components/setup/firstRunSetup.ts`, which the boot in
`src/renderer/src/main.tsx` asks before the window is revealed. Each step is a file in
`src/renderer/src/components/setup/steps/`, put in order by `src/renderer/src/components/setup/steps/index.ts`. A step's
contract (its words, its body, Continue, Skip, whether it shows, sub-steps and the state that it keeps) is
`src/renderer/src/components/setup/setupStep.ts`, and the pieces that it is drawn with are
`src/renderer/src/components/setup/parts.tsx`, in the brand's colours from `src/renderer/src/assets/setup.css`. A step is a cream card on
a painting, and the paintings (the `setup-` files in `src/renderer/src/assets/paintings/`) go from sunset to day over the steps. Its words
are `copy.setup`, one block for each step. Whether it shows is `shouldShowFirstRunSetup` in
`src/renderer/src/store/onboardingState.ts`, over the `firstRunSetupDone` setting. When it ends, `WorkspaceManager`
opens one new chat with the sidebar hidden until that chat's first message. Its last step is a finale with no button,
which fades to the app by itself after a couple of seconds. Desktop only: setup is about this
computer, so a browser tab, the phone and a second window never show it. Tests:
`src/renderer/src/store/firstRunSetup.test.ts`, `src/renderer/src/components/setup/SetupSurface.test.tsx`. The setup step
(`src/renderer/src/components/setup/steps/agentSetup.tsx`) chooses which setup the agents read and imports what the
person ticks, and shows only while the one-time import is still to be answered. The sign-in step
(`src/renderer/src/components/setup/steps/signIn.tsx`) lists the installed agents that are not signed in, in the setup
that is chosen, and shows only when there is one. Both ask the window's own machine through
`src/renderer/src/studio/agentSetupImport.ts`. Tests: `src/renderer/src/components/setup/steps/agentSetup.test.tsx`,
`src/renderer/src/components/setup/steps/signIn.test.tsx`. The agents step's installs are the ones that Settings ▸ Agents
runs (**Agent CLIs**), held by the window, so that one keeps going after Continue. A step that fails says why in a
`SetupProblem` (`src/renderer/src/components/setup/parts.tsx`), with Try again where that can help. Tests:
`src/renderer/src/components/setup/steps/stepFailures.test.tsx`. The look and behaviour steps' helpers are `setupThemes.ts` and `setupBehave.ts` beside it. Tests:
`src/renderer/src/components/setup/setupAgents.test.ts`, `src/renderer/src/components/setup/setupThemesAndBehave.test.ts`.

Setup's other-computers step (`src/renderer/src/components/setup/steps/machines.tsx`, its rules in
`src/renderer/src/components/setup/steps/machinesModel.ts`) reuses Settings ▸ Remote access's tailnet service, pairing dialog
and machine names, and Settings ▸ Machines' SSH machines, whose connect installs the server. A row says Connected only when this computer holds a pairing for that machine and
the machine answers it. While a request from a row waits, the row shows the code to type over there, and a request that
ends without pairing says why on the row, since setup is drawn over the toasts. Tests:
`src/renderer/src/components/setup/steps/machinesModel.test.ts`.

The pack's phone, extensions and plugins sub-steps reuse the services that Settings and the Extensions door use: the
phone step mints the tailnet pairing code that Settings ▸ Remote access makes, the extensions step installs from the extension
catalogues that Settings ▸ Extensions lists, and the plugins step searches every plugin source and installs as the install dialog of an
agent's plugin offer does (`src/renderer/src/components/panels/agentChat/pluginOffer/installChosenPlugin.ts`). What they
list is `src/renderer/src/components/setup/packSetupModel.ts`, and the plugins shown before a search are the ordered list
in `src/renderer/src/components/setup/popularPlugins.ts`. Tests:
`src/renderer/src/components/setup/packSetupModel.test.ts`.

**Setup's clone step** (opened from the projects step): `src/renderer/src/components/setup/steps/clone.tsx`, with its
logic in `src/renderer/src/components/setup/cloneRepositories.ts`. A row for GitHub (`gh`), GitLab (`glab`) and Gitea,
Forgejo and Codeberg (`tea`) reads the Version control probe, installs the tool (`versionControl.install`,
`src/main/forge-cli-install.ts`: Homebrew where it is, else GitHub's checksummed release of `gh` in the app's own
tool folder) and signs in through the browser (`providers.signIn*`, the flows in
`src/server/machine/machine-sign-in.ts`, which the desktop's own server serves too). The checking, installing and
signing in are held by the window in `src/renderer/src/components/settings/useForgeTools.ts`, which Settings ▸ Git and
issues draws as well (`src/renderer/src/components/settings/ForgeToolRow.tsx`; test:
`src/renderer/src/components/settings/ForgeTools.test.tsx`). The repositories come a page at a
time from `versionControl.listRepositories` (`src/main/forge-repositories.ts`), and the ticked ones are cloned with
`github.clone` and handed to the projects step as `clonedProjects`. The window's calls are
`src/renderer/src/studio/forgeSetup.ts`. Tests: `src/renderer/src/components/setup/cloneRepositories.test.ts`,
`src/main/forge-cli-install.test.ts`, `src/main/forge-repositories.test.ts`,
`src/server/machine/machine-sign-in.test.ts`.

**Settings** (a page: its sections take the sidebar under Back to chats, and the section fills the main area; the sidebar
is always shown there, even when the person has hidden it, which `WorkspaceManager.tsx` decides):
`src/renderer/src/components/settings/SettingsPanel.tsx`, one section per file beside it, mounted as the
`settings` door by `src/renderer/src/components/settings/SettingsPage.tsx`. The section it shows is the store's
`settingsOverlay.initialTab` (`openSettingsOverlay`, `setSettingsSection` in
`src/renderer/src/store/slices/settingsSlice.ts`), which is the page's history view, read through
`src/renderer/src/components/settings/settingsSections.ts`. The search at the head of the sections shows what it found by
contrast: the sections that hold nothing found drop back, the page moves to the section of the best match, and
everything on it but the found settings is dimmed (no colour is added). A search that finds nothing says so in place of
the page, which stays mounted behind it. The list of settings, the
match and the layer that lights the rows are in `src/renderer/src/components/settings/settingsSearch.ts` (a new
row is found once it has a line there), and the field is
`src/renderer/src/components/settings/SettingsSearchField.tsx`. Settings ▸ Sidebar holds the chat list's own
settings: how it groups the chats, the row presets and builder (`ChatRowBuilder.tsx`), the Working section, showing
the sidebar at the edge and gray folder icons. The pages come in five groups that space alone separates: General,
Appearance, Sidebar, Chats and Shortcuts; Agents, Dog bots, Browser and Worktrees; Git and issues, Knowledge and
Extensions; Machines and Remote access; and Advanced. Chats ends with the settled chats
(`src/renderer/src/components/settings/SettledChatsSettingsTab.tsx`), Git and issues holds the commit message style
(`CommitStyleRows` in `TextGenerationSettingsSection.tsx`), the branch prefix
(`src/renderer/src/components/settings/BranchPrefixSetting.tsx`) and the ticket trackers, and Advanced holds
terminal memory, the server, each WSL distribution's server connection (`WslServerConnectionRows` in
`MachinesSettingsTab.tsx`) and the log. An old section's id (`settled-chats`, `github`, `trackers`, `log`) lands on
the page that it folded into, scrolled to its part (`resolveInitialSettingsTab` and `settingsPagePart` in
`settingsSections.ts`). Tests:
`src/renderer/src/components/settings/SettingsPage.test.tsx`,
`src/renderer/src/components/settings/settingsSections.test.ts`,
`src/renderer/src/components/settings/settingsSearch.test.ts`,
`src/renderer/src/components/workspace/windowNavigationHistory.test.tsx`.

**Open-source licences** (Settings ▸ General, the link under the app's version): the copyright and licence notice of
every package that the app ships, in `resources/third-party-notices.txt`. The file is generated by
`scripts/third-party-notices.mjs` (`npm run notices`) from the production packages in `package-lock.json` and from
the packages that the main, preload and renderer bundles hold, which each production build records
(`bundledPackagesPlugin` in `renderer.vite.config.ts`). `npm run notices:check`, run by `npm run verify:app`, fails
when the file is out of date or a package ships under a licence outside the allowed list in the script. The build
also records every font file that it ships and where it came from, and the file's fonts section gives each family's
licence and copyright notice from the script's `FONTS` list, with the licence texts from `scripts/notice-texts/`. A
shipped font that the list does not record fails the check.
electron-builder ships the file beside the app (`extraResources` in `package.json`), and the view
(`src/renderer/src/components/settings/OpenSourceLicences.tsx`) loads it as a chunk of its own when it opens.
Tests: `src/renderer/src/components/settings/OpenSourceLicences.test.tsx`.

**Colour themes** (Settings ▸ Appearance: BuildDog's fourteen themes, then the ones that the window's server serves from
extensions, and the theme for each side of System): Dark and Light are the base stylesheet in
`src/renderer/src/assets/index.css`, keyed on `data-mode`. The other twelve are files of colours in `src/shared/themes/`,
read by `src/shared/themes/built-in-themes.ts` and completed from their seven required colours by
`src/shared/themes/complete-theme.ts`. The names and the colour check are in
`packages/extension-sdk/src/content-themes.ts`. BuildDog Light and BuildDog Dark stand on one painting
that covers the window (`src/renderer/src/assets/paintings/`, drawn by the `--painting` rules in `index.css`): the app
rail and the chat list show a quiet copy of its left edge, and New chat shows the rest until the chat starts. An
extension's theme may set `sideLines` instead, which `.side-lines` draws as fine diagonal lines there. The window sets a theme's colours as variables on the root with
`src/renderer/src/hooks/useAppTheme.ts` and `src/renderer/src/utils/themePaint.ts`, and stores a copy that
`src/renderer/public/boot-theme.js` paints before the first frame. An extension's themes are fetched and checked by
`src/renderer/src/utils/servedThemes.ts`, listed by `src/renderer/src/components/settings/AppThemePicker.tsx` and
`src/renderer/src/components/settings/SystemThemeRows.tsx`. Tests: `src/shared/themes/built-in-themes.test.ts`,
`src/renderer/src/hooks/useAppTheme.test.tsx`, `src/renderer/src/utils/servedThemes.test.ts`,
`src/renderer/src/components/settings/AppThemePicker.test.tsx`.

**The phone's shared parts** (every screen waits, fails, asks and says it is done in one way): an empty list, a failed read
and a desktop out of reach are `mobile/src/components/StateBlock.tsx`; the question before something that cannot be undone is
`ConfirmSheet.tsx`, over `BottomSheet.tsx`, and before edits are left it is `LeaveQuestion.tsx`; a form's labels are
`FormField.tsx`; toasts wait their turn in `toastQueue.ts`, and what can be dragged away follows `dragAwayLogic.ts`; the few
taps that the phone gives are `haptics.ts`. Which of them the Scheduled screen shows is
`mobile/src/features/scheduled/scheduledView.ts`. Tests: `mobile/src/components/dragAway.regression.test.js`,
`mobile/src/features/scheduled/scheduledView.regression.test.js`.

**The phone's look** (Settings ▸ Appearance on the phone: System, Light, Dark, BuildDog Light and BuildDog Dark; System
is the BuildDog pair): the colours, steps and shadows are `mobile/src/theme/tokens.ts`, whose shared values
`mobile/src/theme/sharedTokens.regression.test.js` holds to the design system's tokens and the desktop's two BuildDog
theme files, with the intended differences listed there. What can be pressed is raised by `raisedControl`,
`floatingControl` and `raisedCard` in that file. In the BuildDog themes `mobile/src/components/Painting.tsx` draws the
painting: a quiet copy behind the chat list, the full one behind New chat and a chat that is starting, a third behind
welcome, pairing and a lost desktop, and one with the dog while the app opens (`mobile/src/components/OpeningScreen.tsx`).
The files are `mobile/src/assets/paintings/`, cropped from the desktop's. The welcome screen's logo is
`mobile/src/components/BuildDogLogo.tsx`, drawn from the brand kit's paths, which
`mobile/src/components/logoPaths.regression.test.js` holds to `resources/brand/kit/`. The app draws behind the system bars, so
`mobile/src/components/KeyboardRoom.tsx` makes the room for the keyboard on both platforms, and gives the inset at a
window's foot. It hears the keyboard's height from `mobile/src/components/keyboardHeight.ts`, which on Android 11 and
later is the app's own native module, `mobile/modules/keyboard-inset/`, because React Native does not report a height
that changes while the keyboard is open. Tests: `mobile/src/components/keyboardHeight.regression.test.js`,
`mobile/src/theme/tokens.regression.test.js`,
`mobile/src/theme/sharedTokens.regression.test.js`.

**Log and failure toasts** (Settings ▸ Advanced, its last part: the errors and warnings this window keeps, newest
first; the bell they used to live in is gone): the list is `src/renderer/src/store/notificationStore.ts`, filed by
`publishDiagnostic` (`src/renderer/src/utils/diagnostics.ts`), a module's `notify`
(`src/renderer/src/components/workspace/useModuleNotificationIngest.ts`) and an undelivered first message. The page
is `src/renderer/src/components/settings/LogSettingsTab.tsx`, its rows' actions from
`src/renderer/src/utils/notificationActions.ts`. A failure's toast, with Open chat or Open the log, is told from the same list by
`src/renderer/src/components/workspace/useFailureToasts.ts` and `failureToastFor` in
`src/renderer/src/utils/logEntries.ts`. Desktop only: the log is this window's own record, and the phone's bell is a
view over its chats. Tests: `src/renderer/src/utils/logEntries.test.ts`,
`src/renderer/src/components/settings/LogSettingsTab.test.tsx`,
`src/renderer/src/components/workspace/useFailureToasts.test.tsx`.

**Back and Forward** (a window's history: the mouse buttons, the title-bar arrows, the shortcuts, and on a Mac a
two-finger swipe, read from the trackpad by `src/renderer/src/utils/swipeNavigation.ts`): each entry names
the page, and the sidebar follows from the page (the chats beside everything but Settings), so a step restores both.
The stack in
`src/renderer/src/utils/workspaceNavigationHistory.ts`; the window's location, recorder, step and restore in
`src/renderer/src/components/workspace/windowNavigationHistory.ts`, wired in `WorkspaceManager.tsx`. Desktop only:
the phone moves between screens with its own back. Tests: `src/renderer/src/utils/workspaceNavigationHistory.test.ts`,
`src/renderer/src/components/workspace/windowNavigationHistory.test.tsx`.

**Agent CLIs** (Settings ▸ Agents: detecting, installing and updating each CLI): detection and installs in
`src/main/cli-runtime-install.ts`, an install in a WSL distribution, and how it is stopped there, in
`src/main/hosts/wsl-group-run.ts`, the update chosen by where a CLI's file lives in `src/main/cli-update-plan.ts`,
version checks in `src/main/cli-version-advisory.ts`, how a CLI is found on Windows in `src/main/command-on-path.ts`
and started from its package manager's launcher in `src/main/providers/cli-child-process.ts`, served by `src/main/cli-runtimes.ts`. The rows in
`src/renderer/src/components/settings/AgentClisSection.tsx` and `CliUpdatePanel.tsx`, the toast in
`src/renderer/src/components/workspace/manager/cliUpdateToast.ts`. An install is held by the window in
`src/renderer/src/components/settings/cliInstalls.ts` and drawn by `CliInstall.tsx` beside it (the button, the line,
what the installer says, why it failed, which installer to use), in Settings, on the first-run card and in first-run
setup. Why one failed is read from what it printed in `src/main/cli-install-problem.ts`. Signing in to an agent with no
terminal is `src/renderer/src/components/settings/agentSignIns.tsx`. The phone installs no agents. Wire: `cliRuntimes.*`, `cliVersions.*`
(`packages/studio-protocol/src/agent-settings.ts`). Tests: `src/main/cli-install-problem.test.ts`,
`src/main/cli-install-run.test.ts` (real installers that fail, hang or leave nothing behind),
`src/renderer/src/components/settings/cliInstalls.test.ts`,
`src/renderer/src/components/settings/CliInstall.test.tsx`, `src/main/cli-update-plan.test.ts`,
`src/main/cli-update-settle.test.ts`, `src/main/command-on-path.test.ts`,
`src/main/providers/cli-child-process.windows.test.ts`, `src/renderer/src/components/settings/CliUpdatePanel.test.tsx`.

**Agents that the person adds** (Settings ▸ Agents ▸ Agents you add: any program that speaks the Agent Client
Protocol): what such an agent is, and the rule that tells one from its id alone (`acp-<name>`, with the chat provider
`acp-<name>-agent`), in `packages/studio-protocol/src/custom-agents.ts`. The server keeps them in
`src/server/custom-agents/custom-agent-store.ts`, with their variables sealed, and `custom-agent-service.ts` starts one
before it saves it. `agent-registry.ts` reads and checks the public registry's list, and `agent-installer.ts` installs a
version of an agent from it. A chat on one runs on the shared provider with the profile in
`src/main/providers/custom-agent-profile.ts`. The list and its form are
`src/renderer/src/components/settings/CustomAgentsSection.tsx`, and the registry's search is `AgentRegistryList.tsx`
beside it. An agent wears its first letter, on the desktop
(`CliIcon.tsx`) and the phone (`mobile/src/components/glyphs/CliLogo.tsx`). Wire: `customAgents.*`, an owner's alone
(`packages/studio-protocol/src/agent-settings.ts`). A managed policy turns them off with `limits.agents.allowCustom`.
Tests: `src/server/custom-agents/custom-agent-service.test.ts`, `agent-registry.test.ts` and `agent-installer.test.ts`
beside it, `packages/studio-protocol/test/custom-agents.test.ts`,
`src/renderer/src/components/settings/CustomAgentsSection.test.tsx`.

**Model lists** (each CLI's models in every picker and in Settings ▸ Agents): the merge of what the CLI
reports, the model manifest and the person's own ids in `src/shared/cli-model-catalog.ts`; the manifest in
`src/shared/cli-model-manifest.json` (refreshed from the repository by
`src/main/model-discovery/model-manifest-client.ts`); discovery in `src/main/model-discovery/`; the Settings
list in `src/renderer/src/components/settings/CliModelList.tsx`. Wire: `cliModels.*`. Tests:
`src/shared/cli-model-catalog.test.ts`, `src/main/model-discovery/model-manifest-client.test.ts`.

**Failures with a fix** (a failed turn, a sub-agent that ended, a CLI update): the kinds on the wire in
`packages/conversation-protocol/src/failure.ts`, filled by the providers (`claudeTurnFailure`,
`codexTurnFailure`, `src/main/providers/agent-failure-error.ts`); what each means to a person in
`packages/conversation-timeline/src/agentFailure.ts`, drawn by the desktop's turn card (`TurnErrorBlock` in
`src/renderer/src/components/panels/agentChat/timelineRows.tsx`) and the phone's
(`mobile/src/features/conversations/conversationParts.tsx`). An ACP agent that reports, when asked for its
auth status, that it is signed out fails its chat's start with the same sign-in failure, before a session opens
(`src/main/providers/acp-conversation-provider.ts`). Tests:
`packages/conversation-timeline/test/agentFailure.test.ts`, `src/main/providers/agent-failure-kinds.test.ts`,
`src/main/providers/acp-conversation-provider.test.ts`.

**Chats over the Agent Client Protocol** (Cursor, OpenCode, Grok Build, Kimi Code, Antigravity and the agents that the
person adds): one provider,
`src/main/providers/acp-conversation-provider.ts`, with a row for each agent in its `ACP_PROFILES`, which holds
everything that differs between them. How an agent's own tool calls are read is
`src/main/providers/acp-tool-calls.ts`, its errors `acp-failures.ts`, and the model list kept for an agent that
cannot be asked for one `acp-model-memory.ts`. What OpenCode 1.x says beside the protocol (its subagents' permission
requests, its questions, its waits) comes through `opencode-side-channel.ts`. Its questions, and any agent's forms,
are read in `acp-questions.ts`, and what Grok Build says in shapes of its own (its tool calls and token counts) in
`grok-messages.ts`. The behaviour is written up in `docs/conversations.md`. Tests:
`src/main/providers/acp-conversation-provider.test.ts`, `acp-conversation-provider-gateway.test.ts`,
`opencode-side-channel.test.ts`, `grok-messages.test.ts`, `acp-questions.test.ts`.

**Signing in from the chat** (a chat whose agent is not signed in shows one button, "Sign in to Claude Code", in place
of the failure, on every client): the failure is the agent's own (Claude Code's `authentication_failed`, Codex's
account read that names no account, its `unauthorized` or a connection refused with 401, an ACP agent's
`auth_required` through `acpSignInRequired`, or Cursor's own sentence for it sent as a reply, read in
`src/main/providers/acp-failures.ts`). The button runs the agent's own sign-in
with no terminal on the server that runs the chat (`providers.signInStart` and the calls after it, in
`src/server/machine/machine-sign-in.ts`), in the config folder of the setup that the chat started in, and sends the
failed message again once it has finished. Which CLIs have such a sign-in, and what each is called:
`agentSignInName` in `packages/client-runtime/src/capabilities/chatCapabilities.ts`. The desktop's card is
`src/renderer/src/components/panels/agentChat/ChatSignIn.tsx`, wired through the chat's services (`studioChat.ts`) by
`src/renderer/src/components/panels/agentChat/useChatSignIn.ts`, for the chat and for each of its sub-agents. The phone's is `ChatSignIn` in `mobile/src/features/conversations/conversationParts.tsx`,
with `mobile/src/features/conversations/chatSignInLogic.ts`. A CLI with no such sign-in keeps the terminal or the
command in words (`cliSignIn.ts`). Tests: `src/server/machine/machine-sign-in.test.ts`,
`src/renderer/src/components/panels/agentChat/turnErrorBlock.test.tsx`,
`mobile/src/features/conversations/chatSignInLogic.regression.test.js`.

**Extensions page** (the rail's Extensions glyph: one page in the main area, beside the chats, with five filters, a
search, the installed extensions with Open, this machine's MCP servers with their switches and Sign in or Try again, and
Browse plugins and skills): `src/renderer/src/components/extensions/ExtensionsPage.tsx`, its filter and search rules in
`extensionsPageModel.ts`, the page's and the catalogue's ids in
`src/renderer/src/components/workspace/extensionsPage.ts`, the extension rows in `extensionDoorRows.ts`, their counts in
`useExtensionsBadges.ts`; what a chat lends the page about its MCP servers in
`src/renderer/src/components/panels/agentChat/chatMcpReach.ts`. The catalogue it browses is the `extensions` door
(`ExtensionsGlobalSurface.tsx`), which ends with its lists. Tests:
`src/renderer/src/components/extensions/ExtensionsPage.test.tsx`, `extensionsPageModel.test.ts`,
`src/renderer/src/components/workspace/windowNavigationHistory.test.tsx`.

**Usage** (a page in the main area, beside the chats): `src/main/usage/usage-service.ts`,
`src/renderer/src/components/usage/UsageDashboard.tsx`, mounted as the `usage` door by `WorkspaceManager.tsx`; the
account menu's Usage row, with the week's bars and today's cost, in
`src/renderer/src/components/workspace/AccountUsageRow.tsx`. Each agent's logs are read in
`src/main/usage/usage-scan.ts` (a first read of everything is shared between worker threads, a log that grew is
read from where the last read stopped, and a session whose log its agent has deleted stays counted from the cache), priced in `src/main/usage/usage-pricing.ts` from the price list that ships with the app (`src/main/usage/model-prices.json`, refreshed by `scripts/refresh-model-prices.mjs`) and
`src/main/usage/usage-report.ts` (the one-hour cache write, a premium speed and a long prompt each at the rate the
price list names), and counted with the paired machines' in `src/main/usage/usage-mesh.ts`. The page opens on what
was last counted and asks again once the logs are read (`src/renderer/src/components/usage/useUsageReport.ts`). Tests:
`src/main/usage/usage-scan.test.ts`, `src/main/usage/usage-pricing.test.ts`, `src/main/usage/usage-report.test.ts`,
`src/main/usage/usage-service.test.ts`, `src/main/usage/usage-mesh.test.ts`.

**App rail** (Home, Extensions, Dog bots, the extensions' doors that ask for it, and at its foot the update glyph,
Settings and the account): `src/renderer/src/components/workspace/AppRail.tsx`, mounted in `WorkspaceManager.tsx` with
`SidebarAccountBar.tsx` at its foot. A door that names a `railIcon` in its extension.json stands below them, in the
part of the rail that scrolls (`railDoorsOf`, ordered by the extension's name and then by the door's place); the
window registers it in `src/renderer/src/modules/extension-contributions.tsx` and draws the extension's SVG image,
in the rail's own ink when it has one colour and as an `<img>` otherwise, from a data URL that the Studio serves (`src/renderer/src/modules/extension-rail-icons.tsx`,
`extension.content` with kind `railIcon` in `src/main/modules/extension-content.ts`), so it shows in a paired window
and a browser tab too. The manifest field and its checks are in `packages/extension-sdk/src/extension-manifest.ts`
and `packages/extension-sdk/src/cli-authoring.ts`. With the chat list hidden, Home brings it out beside the rail in a
tall card that floats over the chat, and a door's glyph brings that door's list out in the same card (the hover and
keyboard pop-out in `src/renderer/src/components/workspace/sidebarHoverReveal.tsx` and `.sidebar-reveal` in
`src/renderer/src/assets/index.css`, which the window's left edge also calls); the update glyph in `AppUpdateRailButton.tsx` and `appUpdateRail.ts`. Restart
to update waits for the agents that are working, ten minutes at most, and a press while it waits is Update now
(`src/main/update-service.ts`, counted by `whatQuitStops` in `src/main/app-services.ts`). A check or a download
whose server goes quiet for a minute fails, and can be tried again (`src/main/update-request-timeout.ts`). The
account button's face (the app's logo; there is nothing to sign in to) in `src/renderer/src/components/brand/BrandMark.tsx`. The account menu is a sliding menu
(`AccountControl` in `SidebarAccountBar.tsx`): Usage opens its page, and Remote, Sessions and Processes slide to
their lists, built in `AccountSurfaces.tsx` from `src/renderer/src/components/workspace/topbar/RemotePopover.tsx`, `SessionsPopover.tsx` and
`ProcessesPopover.tsx`. Tests: `AppRail.test.tsx`, `AppRail.doors.test.tsx`, `SidebarAccountBar.railFoot.test.tsx`,
`SidebarAccountBar.accountMenu.test.tsx`, `AccountUsageRow.test.tsx`,
`src/renderer/src/modules/extension-rail-icons.test.tsx`, `src/main/modules/extension-rail-icon.test.ts`.

**Design system** (every visual change): `design-system/` (`design-system/USAGE.md`, one
`component.md` per component), the app's tokens in `src/renderer/src/assets/index.css`, primitives in
`src/renderer/src/components/ui/`. Lints: `scripts/lint-design-tokens.mjs` and the others `npm run lint` runs.
Pictures of every primitive in its variants and states, light and dark: `scripts/screens/components.mjs`, with what
each is shown as in `scripts/screens/components/specimens/`, the check that none is left out in
`scripts/check-components.mjs`, and the nightly comparison in `.github/workflows/nightly-screens.yml`. A run fails
when anything drawn in a picture passes the edge of its own component (`scripts/screens/components/escapes.mjs`).
How surfaces arrive and leave: `src/renderer/src/components/ui/motion.ts`, and `Disclosure.tsx` beside it for what
opens in place. Tests: `scripts/screens/component-coverage.test.mjs`, `scripts/screens/escapes.test.mjs`.

**Scroll bars** (every scrolling area in a window, the web client and the embed): a bar is drawn only while its area
scrolls, and under the pointer or while it is dragged. `src/renderer/src/utils/scrollbarReveal.ts` stamps
`data-scrollbar` on whatever scrolls, and the scroll bar rules in `src/renderer/src/assets/index.css` fade the thumb
in and out. The same rules hide the bars that the code editor and the terminal draw of their own, outside a scroll.
Tests: `src/renderer/src/utils/scrollbarReveal.test.ts`.

**Managed policy** (what an organisation's IT department deploys to switch features off, lock a setting, or point a
feed at an internal mirror): the schema, the checks and the questions that every enforcing place asks are in
`src/shared/policy/` (`policy-schema.ts`, `policy-validate.ts`, `policy-limits.ts`). The policy is read from the
machine's one source, which fails closed, by `src/server/policy/policy-source.ts`, and is kept for the process by
`src/server/policy/machine-policy.ts`. Main reads it in `src/main/app-lifecycle.ts` and the server in
`src/server/studio-server.ts` and `src/server/desktop/desktop-server.ts`, each before anything that it governs.
`src/server/installed-build.ts` says whether a server may read a development policy file. A
client learns it from the server's welcome (`policy` in `packages/studio-protocol/src/envelope.ts`), read by
`src/renderer/src/studio/managedPolicy.ts` and `src/renderer/src/studio/policyFeatures.ts`. The line under a locked
setting, with its link to the support page, is `src/renderer/src/components/settings/ManagedByLine.tsx`. Where each key is held:
updates in `src/main/update-service.ts`; the spellchecker in `src/main/spellcheck-policy.ts`; the browser in
`src/main/window-factory.ts` and `src/main/automation/browser-tools.ts`; containers in
`src/main/environments/container/container-policy.ts`; SSH machines in `src/main/environments/ssh/ssh-policy.ts`; agent launches, their environment and their permission cap
in `src/main/agent-policy.ts`, `src/main/opencode-cap.ts`, `src/main/codex-cap.ts` and `src/main/grok-cap.ts` (what holds OpenCode, Codex and Grok to it), `src/main/claude-pinned-settings.ts` (the pinned variables in Claude Code's settings), `src/main/conversation-sign-in.ts` (a sign-in in a terminal), `src/main/terminal-launch.ts`, `src/main/conversation-runtime.ts` and
`src/server/core/studio-cli-runtimes.ts`; installing and updating other programs in `src/server/policy/installs-policy.ts`, which `src/main/cli-runtime-install.ts`,
`src/main/forge-cli-install.ts`, `src/main/automation/cli-tool-offer.ts`, `src/server/custom-agents/custom-agent-service.ts`
and the containers ask, with what a window leaves out in `src/renderer/src/studio/installsPolicy.ts`; the hosted feeds in `src/server/policy/feed-policy.ts`; extensions in
`src/server/extensions/extension-policy.ts` and `src/server/extensions/extension-plan.ts` (the `policy_blocked`
reason), with what a window leaves out in `src/renderer/src/studio/extensionsPolicy.ts` and the words that both use in
`src/shared/policy/extension-refusal.ts`; the sources of skills and plugins in `src/server/policy/skill-sources-policy.ts`,
`src/shared/policy/skill-sources.ts`, `src/main/skills/refused-skills.ts` (what was installed before) and
`src/main/skills/moved-repository.ts`, with what a window leaves out in `src/renderer/src/studio/skillSourcesPolicy.ts`; remote control in `src/server/policy/remote-control-policy.ts` and
`src/main/automation/tailnet/tailnet-service.ts`; the home machine in `src/server/policy/home-machine-policy.ts`; work at a set time in
`src/server/policy/schedules-policy.ts`, which `src/server/core/studio-scheduled-agents.ts`,
`src/server/residents/routine-book.ts`, `src/server/projects/project-routines.ts`,
`src/server/residents/residents-service.ts` and `src/main/scheduled-messages/scheduled-messages.ts` ask, with what a window
leaves out in `src/renderer/src/studio/schedulesPolicy.ts` and what the phone does in `mobile/src/api/chatOffers.ts`; the CLI version check in `src/main/cli-version-advisory-service.ts`
and the window's switch in `src/renderer/src/components/settings/useCliVersionChecks.ts`. What a picker offers under the
policy of the machine that the agent will run on is `src/renderer/src/components/workspace/newWorkspace/policyCliOptions.ts`,
with that machine's policy from `src/renderer/src/studio/machineManagedPolicy.ts`. The server CLI's `policy check`,
`policy show` and `policy templates` are `src/server/policy/policy-commands.ts` and
`src/server/policy/policy-templates.ts`. Docs: `docs/managed-policy.md`, and `docs/network-and-data.md`, which lists every connection that the app makes and the key that stops it. Tests: `src/shared/policy/policy-validate.test.ts`,
`src/shared/policy/policy-limits.test.ts`, `src/server/policy/policy-source.test.ts`,
`src/server/policy/policy-templates.test.ts`, `src/server/policy/managed-policy-doc.test.ts`,
`src/server/extensions/extension-policy.test.ts`, `src/main/agent-policy.test.ts`,
`src/main/agent-policy-coverage.test.ts`, `src/main/terminal-launch-policy.test.ts`,
`src/renderer/src/components/workspace/newWorkspace/policyCliOptions.test.ts`,
`src/renderer/src/studio/managedPolicy.test.ts`.

**Words the app shows**: `src/shared/copy/en.ts` (`npm run report:copy`; `--check` in `npm run lint` holds each file to `scripts/report-copy-baseline.json`).
