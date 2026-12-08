// Every word the app shows, in one place, so it can be read and cut in one
// sitting and translated later (owner ruling 2026-11-15). A surface imports
// `copy` from `./index` instead of writing its own sentence. Text that varies
// is a function of what it needs, so a translation can reorder or inflect it.
//
// How the words are written:
//
// - A tooltip names the thing or says its state, in a few words: "Up to date",
//   not "SprintEngine Studio is up to date. Click to check again."
// - No "Click to", "Press to", "This will". The control is already a button.
// - No product name where the person is already inside the product.
// - A sentence only when a fragment would mislead. A paragraph never: a
//   tooltip that needs one is the wrong component.
// - `npm run report:copy` lists every entry by length, and every string still
//   written inline in a component, longest first.
//
// How the file is laid out: a section per source file, nested by its folders,
// with the file's path above it, so `copy.settings.settledChatsSettingsTab`
// holds what SettledChatsSettingsTab.tsx shows. The desktop's sections are
// named from src/renderer/src/components (or src/renderer/src for the rest);
// the phone's sit under `phone`, named from mobile/src/features. A key is the
// first words of its text, so a rewrite may leave the key behind; that is
// fine, the text is what counts. A file that already has a `copy` of its own
// imports the catalog as `appCopy`.
//
// Text that is only formatting (`${name} · ${count}`) stays in its file. So do
// prompts sent to an agent, log lines and anything code compares.

export const en = {
  appUpdate: {
    check: 'Check for updates',
    checking: 'Checking for updates…',
    checkFailed: 'Update check failed — retry',
    upToDate: 'Up to date',
    available: (version: string | null) => (version ? `Download update ${version}` : 'Download update'),
    downloadFailed: (version: string | null) =>
      version ? `${version} failed to download — retry` : 'Download failed — retry',
    downloading: (percent: number) => `Downloading update… ${percent}%`,
    ready: (version: string | null) => (version ? `Restart to update to ${version}` : 'Restart to update'),
    installing: 'Installing update…',
    confirmTitle: (version: string | null) => (version ? `Update to ${version}?` : 'Install the update?'),
    confirmBody: (requiresAdmin: boolean) =>
      requiresAdmin
        ? 'BuildDog restarts on the new version, interrupting working agents. Windows will ask for administrator permission.'
        : 'BuildDog restarts on the new version, interrupting working agents.',
    confirmLabel: 'Restart to update',
    checkFailedToast: 'Couldn’t check for updates',
    updateFailedToast: 'Update failed',
  },
  auxWindows: {
    // src/renderer/src/components/auxWindows/AuxWindowApp.tsx
    auxWindowApp: {
      loading: 'Loading…',
      unknownAuxiliaryWindow: 'Unknown auxiliary window.',
      missingPaneForThisWindow: 'Missing pane for this window.',
      missingRepositoryForDiffViewer: 'Missing repository for diff viewer.',
    },
    // src/renderer/src/components/auxWindows/BranchStepPicker.tsx
    branchStepPicker: {
      branchSteps: 'Branch steps',
    },
    // src/renderer/src/components/auxWindows/branchSteps.ts
    branchSteps: {
      uncommitted: 'Uncommitted',
      allChanges: 'All changes',
      allCommits: (length: unknown) => `All commits ${length}`,
      thisChatSharesItsCheckout: (branch: string | null | undefined) =>
        `This chat shares its checkout, so these are ${branch ?? 'the branch'}’s changes — a person or another chat may have made some of them.`,
      workingOnThereIsNo: (branch: unknown) =>
        `Working on ${branch}. There is no branch to measure, so this is what is uncommitted in the folder — not this chat’s work alone.`,
      noBranchToMeasureSo:
        'No branch to measure, so this is what is uncommitted in the folder — not this chat’s work alone.',
    },
    // src/renderer/src/components/auxWindows/AgentSyncDiffWindow.tsx
    agentSyncDiffWindow: {
      title: (fileName: string, machine: string) => `${fileName} from ${machine}`,
      conflictTitle: (fileName: string, machine: string) => `${fileName} changed here and on ${machine}`,
      reading: 'Reading both files…',
      sync: 'Sync',
      keepThisMachines: "Keep this machine's",
      useTheirs: (machine: string) => `Use ${machine}'s`,
      retry: 'Retry',
      noRequest: 'This window was opened without a file to compare.',
      diffLabel: (fileName: string, machine: string) => `${fileName} on this machine, beside the one from ${machine}`,
    },
    // src/renderer/src/components/auxWindows/CheckpointDiffWindow.tsx
    checkpointDiffWindow: {
      onlyPartOfThisEdit: 'Only part of this edit was saved.',
      theToolEditCouldNot: "Could not display this edit's diff.",
      invalidCheckpointDiffRequest: 'Invalid checkpoint diff request.',
      checkpointDiff: 'Checkpoint diff',
      loadingCheckpointDiff: 'Loading checkpoint diff',
      retry: 'Retry',
      turnChanges: 'Turn changes',
      recordedEditAndSurroundingContext: 'Recorded edit and surrounding context',
      beforeAfterTurn: 'Before / after turn',
    },
    // src/renderer/src/components/auxWindows/DiffChatToolbar.tsx
    diffChatToolbar: {
      selectedLines: 'Selected lines',
      askTheAgentAboutThese: 'Ask the agent about these lines',
      askTheAgentAboutThis: 'Ask the agent about this…',
      addToChat: 'Add to chat',
    },
    // src/renderer/src/components/auxWindows/DiffFileTree.tsx
    diffFileTree: {
      noChangedFiles: 'No changed files',
      stagedAndUnstagedChanges: (name: unknown) => `${name}: staged and unstaged changes`,
      collapseAll: 'Collapse all',
      collapseAllFolders: 'Collapse all folders',
      changedFilesInThisDiff: 'Changed files in this diff',
      changedFiles: 'Changed files',
      resizeChangedFiles: 'Resize changed files',
    },
    // src/renderer/src/components/auxWindows/DiffViewer.tsx
    diffViewer: {
      thisFileCannotBeRead: 'This file cannot be read from here.',
      showInTheApp: 'Show in the app',
      diffSettings: 'Diff settings',
      wordWrap: 'Word wrap',
      ignoreWhitespace: 'Ignore whitespace',
      notAGitRepository: 'Not a Git repository.',
      loadingChanges: 'Loading changes…',
      noChangedFiles: 'No changed files.',
      loadingDiff: 'Loading diff…',
      binaryFileDiffNotShown: 'Binary file — diff not shown.',
      fileIsTooLargeTo: 'File is too large to diff.',
      addSelectionToChat: 'Add selection to chat',
      allChanges: 'All changes',
      diff: 'Diff',
      hideChangedFiles: 'Hide changed files',
      showChangedFiles: 'Show changed files',
      shiftF7: 'Shift+F7',
      previousChange: (value: unknown) => `Previous change (${value})`,
      previousChange2: 'Previous change',
      nextChangeF7: 'Next change (F7)',
      nextChange: 'Next change',
      openInEditor: 'Open in editor',
      ctrlCtrl: 'Ctrl+↑ / Ctrl+↓',
      changedFilesInThisDiff: 'Changed files in this diff',
      showUnchangedRegions: 'Show unchanged regions',
      collapseUnchangedRegions: 'Collapse unchanged regions',
      diffView: 'Diff view',
      sideBySide: 'Side by side',
      unified: 'Unified',
      showOneChangelist: 'Show one changelist',
      thatChangelistIsGone: 'That changelist is gone',
      renamedFrom: (path: string) => `renamed from ${path}`,
      includeSChangesToIn: (name: unknown, relativePath: unknown) =>
        `Include ${name}\u2019s changes to ${relativePath} in the commit`,
      includeInTheCommit: (relativePath: unknown) => `Include ${relativePath} in the commit`,
      viewed: 'Viewed',
      showing: (shown: number, total: number) =>
        `Showing ${shown} of ${total} changed ${total === 1 ? 'file' : 'files'}`,
      showAll: 'Show all',
      loadingChangesU2026: 'Loading changes\\u2026',
      thisChangelist: 'this changelist',
      noChangesIn: (value: unknown) => `No changes in ${value}`,
      itsChangesWereCommittedMoved: 'Its changes were committed, moved or discarded.',
      showAllChanges: 'Show all changes',
      viewedOf: (viewed: unknown, total: unknown) => `${viewed} of ${total} viewed`,
      fileOf: (position: number, total: number, viewed: boolean) =>
        `File ${position} of ${total}${viewed ? ', viewed' : ''}`,
      commitFile: (fileName: string) => `Commit: ${fileName}`,
      added: 'Added',
      modified: 'Modified',
      deleted: 'Deleted',
      renamed: 'Renamed',
      conflicted: 'Conflicted',
      noChanges: 'No changes',
      thoseLinesAreTooLong: 'Those lines are too long to add to the chat. Select fewer.',
      noOpenChatToAdd: 'No open chat to add these lines to',
      noOpenWorkspaceToShow: 'No open workspace to show this in',
      couldNotChangeWhatIs: 'Could not change what is included.',
    },
    // src/renderer/src/components/auxWindows/diffViewerSource.ts
    diffViewerSource: {
      cannotBeReachedFromThis: (machineName: unknown) => `${machineName} cannot be reached from this window.`,
    },
    // src/renderer/src/components/auxWindows/EditorFileTree.tsx
    editorFileTree: {
      allFiles: 'All files',
      changedFiles: 'Changed files',
      noChangedFiles: 'No changed files',
      copyPath: 'Copy path',
      showFiles: 'Show files',
      show: 'Show',
      collapseAll: 'Collapse all',
      collapseAllFolders: 'Collapse all folders',
      actionsFor: (name: unknown) => `Actions for ${name}`,
      filesIn: (rootName: unknown) => `Files in ${rootName}`,
      files: 'Files',
      findingTheFolder: 'Finding the folder…',
    },
    // src/renderer/src/components/auxWindows/ExternalEditorWindow.tsx
    externalEditorWindow: {
      closeTheEditorWindow: 'Close the editor window?',
      hasUnsavedChangesClosingDiscards: (name: unknown) => `${name} has unsaved changes. Closing discards them.`,
      filesHaveUnsavedChangesClosing: (length: unknown) =>
        `${length} files have unsaved changes. Closing discards them.`,
      discardAndClose: 'Discard and close',
      hideFiles: 'Hide files',
      showFiles: 'Show files',
      anAgentIsUsingThis: (name: unknown) => `${name}: an agent is using this`,
      unsavedChanges: 'Unsaved changes',
      close: (name: unknown) => `Close ${name}`,
      dockCurrentFileBackInto: 'Dock current file back into the workspace',
      dockIntoWorkspace: 'Dock into workspace',
      files: 'Files',
      openFiles: 'Open files',
      openFile: 'Open file…',
      openFileShortcut: (shortcut: unknown) => `Open file… (${shortcut})`,
      outsideThisWorkspace: 'Outside this workspace',
      outsideThisFolder: 'Outside this folder',
      resizeFiles: 'Resize files',
      markdownPreviewDisabledForLarge: 'Markdown preview disabled for large files',
      editMarkdownSource: 'Edit Markdown source',
      previewMarkdown: 'Preview Markdown',
      noFileOpen: 'No file open.',
      loading: 'Loading…',
      loadingImage: 'Loading image…',
    },
    // src/renderer/src/components/auxWindows/HunkGutter.tsx
    hunkGutter: {
      ownedBy: (ownerLabel: unknown) => `Owned by ${ownerLabel}`,
    },
    // src/renderer/src/components/auxWindows/hunkGutterModel.ts
    hunkGutterModel: {
      exclude: 'Exclude',
      include: 'Include',
      ownedBy: (ownerLabel: unknown) => ` — owned by ${ownerLabel}`,
      theChangeAtLineOf: (value: unknown, hunkGutterLine: unknown, relativePath: unknown, value2: unknown) =>
        `${value} the change at line ${hunkGutterLine} of ${relativePath}${value2}`,
    },
    tours: {
      // src/renderer/src/components/auxWindows/tours/TourMenu.tsx
      tourMenu: {
        recentTours: 'Recent tours',
        tours: 'Tours',
        noToursYet: 'No tours yet',
        closed: ' · closed',
        justNow: 'just now',
        minutesAgo: (minutes: number) => `${minutes} min ago`,
        hoursAgo: (hours: number) => `${hours} h ago`,
        daysAgo: (days: number) => `${days} d ago`,
      },
      // src/renderer/src/components/auxWindows/tours/useTourMode.tsx
      useTourMode: {
        theQuestionWasNotSent: 'The question was not sent.',
        newTourReady: 'New tour ready →',
      },
      // src/renderer/src/components/auxWindows/tours/useTourSession.ts
      useTourSession: {
        couldNotReadTheTour: 'Could not read the tour.',
      },
    },
    // src/renderer/src/components/auxWindows/diffToolbarModel.ts
    diffToolbarModel: {
      newFile: 'New file',
      deleted: 'Deleted',
      currentVersion: 'Current version',
      stagedVersion: 'Staged version',
      noDifferences: 'No differences',
      differenceCount: (total: number) => (total === 1 ? '1 difference' : `${total} differences`),
      someIncluded: (differences: string, included: number) => `${differences}, ${included} included`,
      allIncluded: (differences: string) => `${differences}, all included`,
    },
    // src/renderer/src/components/auxWindows/useFileHunks.ts
    useFileHunks: {
      couldNotReadThisFiles: 'Could not read this file’s changes.',
      couldNotChangeWhatIs: 'Could not change what is included.',
    },
    // src/renderer/src/components/auxWindows/diffToChat.ts
    diffToChat: {
      beforeTheChange: (reference: unknown) => `\`${reference}\` (before the change)`,
    },
  },
  backlog: {
    // src/renderer/src/components/backlog/BacklogDependenciesSection.tsx
    backlogDependenciesSection: {
      dependencies: 'Dependencies',
      thisItemIsInA: 'This item is in a dependency cycle. Remove a prerequisite to break it.',
      prerequisites: 'Prerequisites',
      blocks: 'Blocks',
      noItemMatchesRemoveOr: (slug: unknown) => `No item matches “${slug}” — remove or create it`,
      noMatchingItem: (slug: unknown) => `${slug}: no matching item`,
      removePrerequisite: (title: unknown) => `Remove prerequisite ${title}`,
      removeUnknownPrerequisite: (slug: unknown) => `Remove unknown prerequisite ${slug}`,
      remove: 'Remove',
      setPrerequisites: 'Set prerequisites',
      dependsOn: 'Depends on…',
      searchPrerequisiteItems: 'Search prerequisite items',
      noOtherItems: 'No other items.',
      unknown: 'Unknown',
    },
    // src/renderer/src/components/backlog/BacklogFilterMenu.tsx
    backlogFilterMenu: {
      filterAndSortBacklog: 'Filter and sort backlog',
      filterAndSortFiltersActive: 'Filter and sort — filters active',
      filterAndSort: 'Filter and sort',
      view: 'View',
      sortBy: 'Sort by',
      group: 'Group',
    },
    // src/renderer/src/components/backlog/BacklogHandToAgentButton.tsx
    backlogHandToAgentButton: {
      handToAnAgent: (title: unknown) => `Hand ${title} to an agent`,
      handToAgent: 'Hand to agent',
      noAgentCLIIsInstalled: 'No agent CLI is installed.',
      reasoningEffort: 'Reasoning effort',
      openAgent: 'Open agent',
      couldNotLoadAgentPlugins: 'Could not load agent plugins.',
      loadingInstalledAgents: 'Loading installed agents…',
    },
    // src/renderer/src/components/backlog/BacklogItemContextMenu.tsx
    backlogItemContextMenu: {
      noRunningAgents: 'No running agents',
      unestimated: 'Unestimated',
      xS: (toLowerCase: unknown) => `XS · ${toLowerCase}`,
      xL: (toLowerCase: unknown) => `XL · ${toLowerCase}`,
      noPriority: 'No priority',
      noRiskSet: 'No risk set',
      backlogSelectionActionsItems: (selectionCount: unknown) => `Backlog selection actions: ${selectionCount} items`,
      noActionsForThisSelection: 'No actions for this selection',
      backlogItemActions: (title: unknown) => `Backlog item actions: ${title}`,
      sendToAgent: 'Send to agent',
      highlightColor: 'Highlight color',
      status: 'Status',
      setStatus: 'Set status',
      priority: 'Priority',
      setPriority: 'Set priority',
      size: 'Size',
      setSize: 'Set size',
      risk: 'Risk',
      setRisk: 'Set risk',
      moveToEpic: 'Move to epic',
      searchEpics: 'Search epics',
      searchEpicIDOrName: 'Search epic ID or name…',
      noEpicsYet: 'No epics yet.',
      newEpic: 'New epic…',
      removeFromEpic: 'Remove from epic',
      dependsOn: 'Depends on…',
      setPrerequisites: 'Set prerequisites',
      searchPrerequisiteItems: 'Search prerequisite items',
      noOtherItems: 'No other items.',
      clearPrerequisites: 'Clear prerequisites',
      openInEditor: 'Open in editor',
      revealInFiles: 'Reveal in Files',
      rename: 'Rename…',
      archiveEpic: 'Archive epic',
      archive: 'Archive',
      delete: 'Delete…',
      unstar: 'Unstar',
      star: 'Star',
    },
    // src/renderer/src/components/backlog/BacklogItemSearchPicker.tsx
    backlogItemSearchPicker: {
      clearItemSearch: 'Clear item search',
      noMatchingItems: 'No matching items.',
      moreMatch: (remaining: number) =>
        remaining === 1
          ? '1 more item matches. Type more to narrow the list.'
          : `${remaining} more items match. Type more to narrow the list.`,
    },
    // src/renderer/src/components/backlog/BacklogLinksSection.tsx
    backlogLinksSection: {
      links: 'Links',
      unlink: (label: unknown) => `Unlink ${label}`,
      couldntOpenTheLinkedTarget: (label: unknown) => `Couldn’t open ${label}. The linked target is unavailable.`,
    },
    // src/renderer/src/components/backlog/BacklogMockupsSection.tsx
    backlogMockupsSection: {
      mockups: 'Mockups',
      notFoundUpdateOrRemove: (path: unknown) => `${path} not found — update or remove it`,
      missingNoFileOnDisk: (path: unknown) => `${path}: missing, no file on disk`,
      missing: 'Missing',
      removeMissingMockup: (path: unknown) => `Remove missing mockup ${path}`,
      foundInThisItem: 'Found in this item',
      removeMockup: (path: unknown) => `Remove mockup ${path}`,
      openInBrowser: 'Open in browser',
      openInBrowser2: (path: unknown) => `Open ${path} in browser`,
      remove: 'Remove',
      attachAMockup: 'Attach a mockup',
      attachMockup: 'Attach mockup…',
      searchMockupsOrTypeA: 'Search mockups or type a path…',
      searchMockupFiles: 'Search mockup files',
      mockupFiles: 'Mockup files',
      attachPath: 'Attach path',
      noMockupFilesFoundUnder: 'No mockup files found under backlog/mockups.',
      noMatchingMockups: 'No matching mockups.',
    },
    // src/renderer/src/components/backlog/BacklogRow.tsx
    backlogRow: {
      epic: 'Epic',
      starred: 'Starred',
      ofComplete: (done: unknown, total: unknown) => `${done} of ${total} complete`,
      blockedByPrerequisites: 'Blocked by prerequisites',
      blocked: 'Blocked',
      ofRemainingBlockedByPrerequisites: (blocked: number, remaining: number) =>
        `${blocked} of ${remaining} remaining ${remaining === 1 ? 'item' : 'items'} blocked by prerequisites`,
      waitingOnPrerequisites: 'Waiting on prerequisites',
      waiting: 'Waiting',
      openEpic: (title: unknown) => `Open epic: ${title}`,
      openEpic2: (title: unknown) => `Open epic ${title}`,
      epic2: (title: unknown) => `Epic: ${title}`,
      size: (value: unknown) => `Size: ${value}`,
      sizeUnestimated: 'Size unestimated',
      size2: (value: unknown) => `Size ${value}`,
      noPrioritySet: 'No priority set',
      priority: (value: unknown) => `Priority: ${value}`,
      priority2: (value: unknown) => `Priority ${value}`,
      expand: (title: unknown) => `Expand ${title}`,
      collapse: (title: unknown) => `Collapse ${title}`,
      epicComplete: (done: number, total: number) => `${done}/${total} complete`,
      missingMockups: (count: number) => (count === 1 ? 'Missing mockup' : `${count} missing mockups`),
      blockedCount: (count: number) => `${count} blocked`,
      orderingNotMarkedDone:
        'Ordering not marked done — work started from this epic has to plan first. Set `dependenciesPlanned: true` on the epic once its children’s order is authored (no dependsOn edges at all is a valid answer: it means deliberately parallel).',
      idea: 'Idea',
      ready: 'Ready',
      inProgress: 'In progress',
      needsInput: 'Needs input',
      completed: 'Completed',
      archived: 'Archived',
      orderNotPlanned: 'Order not planned',
      missingMockupWasNotFound: (ref: unknown) =>
        `Missing mockup: ${ref} was not found on disk — fix the path or remove the reference`,
      missingMockupsWereNotFound: (count: unknown, refs: unknown) =>
        `${count} missing mockups: ${refs} were not found on disk — fix the paths or remove the references`,
    },
  },
  canvasWorker: {
    // src/renderer/src/canvasWorker/applyEdit.ts
    applyEdit: {
      cannotBeDeleted: (id: unknown) => `${id} is not on this board, so it cannot be deleted.`,
      cannotBeUpdated: (id: unknown) => `${id} is not on this board, so it cannot be updated.`,
      theLabelOnDidNotFit: (id: string, width: number, height: number, askedWidth: number, askedHeight: number) =>
        `The label on ${id} did not fit, so the shape grew to ${width}x${height} from ${askedWidth}x${askedHeight}. Shorten the text or ask for a bigger shape.`,
      wasAlreadyDeletedTheTombstone: (id: unknown) => `${id} was already deleted; the tombstone was left as it was.`,
      isDeletedTheUpdateTo: (id: unknown) => `${id} is deleted; the update to it was skipped.`,
      isAWhichThisFormat: (id: unknown, type: unknown) =>
        `${id} is a ${type}, which this format cannot re-describe; its geometry was left alone.`,
      aCreatedElementWasGiven: (id: unknown) =>
        `A created element was given an id already on the board (${id}); it was skipped.`,
      namesAsAChildWhich: (frame: unknown, child: unknown) =>
        `${frame} names ${child} as a child, which is not on this board; it was left out of the frame.`,
      theOfNamedWhichIs: (which: unknown, owner: unknown, ref: unknown) =>
        `The ${which} of ${owner} named ${ref}, which is not on this board; that end was left unfastened.`,
      theOfNamedWhichIs2: (which: unknown, owner: unknown, ref: unknown, type: unknown) =>
        `The ${which} of ${owner} named ${ref}, which is a ${type}; only a shape can hold an arrow.`,
      theEditorDidNotProduce: (id: unknown) =>
        `The editor did not produce an element for ${id}; it was left unchanged.`,
      wasBoundToWhichIs: (id: unknown, targetId: unknown) =>
        `${id} was bound to ${targetId}, which is not on the board; that end was unfastened.`,
    },
    // src/renderer/src/canvasWorker/handleRequest.ts
    handleRequest: {
      noneOfThoseElementsAre: 'None of those elements are on this board.',
    },
    // src/renderer/src/canvasWorker/layout.ts
    layout: {
      isNotOnThisBoard: (id: unknown) => `${id} is not on this board.`,
      aLayoutOperationNeedsAt: 'A layout operation needs at least one element to work on.',
      thoseElementsAreNotIn: 'Those elements are not in a group together.',
    },
    // src/renderer/src/canvasWorker/libraryBridge.ts
    libraryBridge: {
      aSceneMustBeAn: 'A scene must be an object or an array of elements.',
      aSceneMustCarryAn: 'A scene must carry an `elements` array.',
      thatSceneCouldNotBe: (reason: unknown) => `That scene could not be read: ${reason}`,
      thereIsNothingOnThis: 'There is nothing on this board to render.',
      theDiagramImporterCouldNot: (reason: unknown) => `The diagram importer could not be loaded: ${reason}`,
      thatDiagramDefinitionCouldNot: (reason: unknown) => `That diagram definition could not be parsed: ${reason}`,
    },
  },
  commands: {
    // src/renderer/src/commands/commandRegistry.ts
    commandRegistry: {
      openSettings: 'Open settings',
      checkForUpdates: 'Check for updates',
      openCommandPalette: 'Open command palette',
      searchEverywhere: 'Search everywhere',
      goToFile: 'Go to file',
      openFile: 'Open file…',
      searchInFiles: 'Search in files',
      newChat: 'New chat',
      newChatWithoutAProject: 'New chat without a project',
      startChatAndStayOn: 'Start chat and stay on New chat',
      sendAndStartANew: 'Send and start a new chat',
      stashPromptOrOpenStashed: 'Stash prompt, or open stashed prompts',
      goToNextChatThat: 'Go to next chat that needs you',
      settleChatOrBringIt: 'Settle chat, or bring it back',
      regenerateChatTitle: 'Regenerate chat title',
      newConversation: 'New conversation',
      newTerminalAgent: 'New terminal agent',
      toggleModelPicker: 'Toggle model picker',
      cycleReasoningEffort: 'Cycle reasoning effort',
      continueChatInTerminal: 'Continue chat in terminal',
      restartAgentSession: 'Restart agent session',
      jumpToPreviousTurn: 'Jump to previous turn',
      jumpToNextTurn: 'Jump to next turn',
      replayConversation: 'Replay conversation',
      copyChat: 'Copy chat',
      copyChatAsMarkdown: 'Copy chat as Markdown',
      exportChatAsPDF: 'Export chat as PDF…',
      exportChatAsWordDocument: 'Export chat as Word document…',
      exportChatAsMarkdown: 'Export chat as Markdown…',
      findInChat: 'Find in chat',
      quoteSelectionInReply: 'Quote selection in reply',
      askASideQuestion: 'Ask a side question',
      switchWorkspaceForward: 'Switch workspace forward',
      switchWorkspaceBack: 'Switch workspace back',
      goBackRecentWorkspace: 'Go back (recent workspace)',
      goForwardRecentWorkspace: 'Go forward (recent workspace)',
      switchToWorkspace: (workspaceNumber: unknown) => `Switch to workspace ${workspaceNumber}`,
      toggleSidebar: 'Toggle sidebar',
      nextTab: 'Next tab',
      previousTab: 'Previous tab',
      closeLayoutTab: 'Close layout tab',
      reopenClosedTab: 'Reopen closed tab',
      revealWorkspaceFolder: 'Reveal workspace folder',
      togglePanel: 'Toggle panel',
      openInThePane: 'Open in the pane…',
      toggleFileExplorer: 'Toggle file explorer',
      toggleCodeEditor: 'Toggle code editor',
      toggleGitPanel: 'Toggle Git panel',
      toggleBacklog: 'Toggle backlog',
      showSubagents: 'Show subagents',
      toggleCanvas: 'Toggle canvas',
      gitManageWorktrees: 'Git: Manage worktrees',
      gitRefreshStatus: 'Git: Refresh status',
      gitFetchRemotes: 'Git: Fetch remotes',
      gitCommitStagedChanges: 'Git: Commit staged changes',
      gitShowDiffForThe: 'Git: Show diff for the selected file',
      gitDiscardChangesInThe: 'Git: Discard changes in the selected files',
      gitMoveTheSelectedFiles: 'Git: Move the selected files to another changelist',
      openPlainTerminal: 'Open plain terminal',
      focusTerminal: 'Focus terminal',
      findInTerminal: 'Find in terminal',
      jumpToPreviousPrompt: 'Jump to previous prompt',
      jumpToNextPrompt: 'Jump to next prompt',
      stopActiveTerminal: 'Stop active terminal',
      showUsage: 'Show usage',
      showUsageLimits: 'Show usage limits',
      diagnosticsPerformancePanel: 'Diagnostics: Performance panel',
    },
    // src/renderer/src/commands/keybindings.ts
    keybindings: {
      alt: 'Alt',
      ctrl: 'Ctrl',
      shift: 'Shift',
      cmd: 'Cmd',
      left: 'Left',
      right: 'Right',
      up: 'Up',
      down: 'Down',
      backspace: 'Backspace',
      delete: 'Delete',
      enter: 'Enter',
      esc: 'Esc',
      space: 'Space',
      tab: 'Tab',
    },
  },
  diagnostics: {
    // src/renderer/src/components/diagnostics/DiagnosticsContent.tsx
    diagnosticsContent: {
      retainedReplay: 'Retained replay',
      warnings: 'Warnings',
      activity: 'Activity',
      lastOutput: 'Last output',
      workspace: 'Workspace',
      needsAttention: (label: unknown) => `${label} needs attention`,
      dashboard: 'Dashboard',
      memory: 'Memory',
      rendering: 'Rendering',
      terminals: 'Terminals',
      workspaces: 'Workspaces',
      subsystems: 'Subsystems',
      performanceDiagnostics: 'Performance Diagnostics',
      clearMemoryBaseline: 'Clear memory baseline',
      markCurrentMetricsAsBaseline: 'Mark current metrics as baseline',
      copyDiagnosticsReportToClipboard: 'Copy diagnostics report to clipboard',
      live: 'Live',
      runtimeVisible: 'Runtime-visible',
      hiddenVisible: 'Hidden+visible',
      largestReplay: 'Largest replay',
      diagnosticsSections: 'Diagnostics sections',
      estimatedMemoryUtilization: 'Estimated memory utilization',
      estimatedNonReclaimable: (usedBytes: unknown) => `${usedBytes} estimated non-reclaimable`,
      sampling: 'sampling…',
      reportedProcessMemory: 'Reported process memory',
      rendererMainChildren: (rendererRssBytes: unknown, mainRssBytes: unknown, childRssBytes: unknown) =>
        `renderer ${rendererRssBytes} · main ${mainRssBytes} · children ${childRssBytes}`,
      growthRSS: 'Growth (RSS)',
      overSSamples: (round: unknown, sampleCount: unknown) => `over ${round}s · ${sampleCount} samples`,
      peakThisSession: 'Peak this session',
      estimatedUtilization: (round: unknown) => `estimated utilization ${round}%`,
      justNow: 'just now',
      cPU: 'CPU',
      rendererMain: (rendererCpuPercent: unknown, mainCpuPercent: unknown) =>
        `renderer ${rendererCpuPercent}% · main ${mainCpuPercent}%`,
      openRenderingTabToSample: 'open Rendering tab to sample',
      mainThreadStalls: 'Main-thread stalls',
      openRenderingTabToObserve: 'open Rendering tab to observe',
      visibleHiddenVisible: (visibleTerminalCount: unknown, hiddenButVisibleCount: unknown) =>
        `${visibleTerminalCount} visible · ${hiddenButVisibleCount} hidden+visible`,
      seeTerminalsTab: 'see Terminals tab',
      collectingSamples: 'Collecting samples…',
      processes: 'Processes',
      kind: 'Kind',
      pID: 'PID',
      typeName: 'Type / name',
      cPU2: 'CPU %',
      reportedMemory: 'Reported memory',
      threads: 'Threads',
      fDs: 'FDs',
      processMetricsUnavailable: 'Process metrics unavailable.',
      memoryTrend: 'Memory trend',
      reportedProcessMemory2: <T>(total: T) => ['Reported process memory ', total] as const,
      rendererJSHeap: (bytes: string) => `renderer JS heap ${bytes}`,
      estimatedSystemUtilization: <T>(percent: T, used: string, total: string) =>
        ['Estimated system utilization ', percent, ` (${used} / ${total} estimated non-reclaimable)`] as const,
      estimatedAvailable: (bytes: string) => `estimated available ${bytes}`,
      rendererRSSOverRecentSamples: 'Renderer RSS over recent samples',
      gPURSSOverRecentSamples: 'GPU RSS over recent samples',
      rendererJSHeapOverRecent: 'Renderer JS heap over recent samples',
      growth: <T>(seconds: number, rate: T) => [`Growth (${seconds}s): RSS `, rate] as const,
      rSSIsGrowing: 'RSS is growing',
      peakThisSessionReportedMemory: (bytes: string) => `Peak this session: reported memory ${bytes}`,
      vsBaseline: (ago: string) => `vs baseline (${ago || 'just now'}):`,
      total: (change: string) => `Δ total ${change}`,
      renderer: (change: string) => `Δ renderer ${change}`,
      heap: (change: string) => `Δ heap ${change}`,
      longTasksMainThreadStalls: (seconds: number) => `Long tasks (main-thread stalls > 50ms, last ${seconds}s)`,
      longTasksRecorded: 'Long tasks recorded',
      count: <T>(count: T) => ['Count ', count] as const,
      blocking: (ms: unknown) => `Blocking ${ms} ms`,
      max: (ms: string) => `Max ${ms} ms`,
      renderingCadenceFramesLast: (seconds: number) => `Rendering cadence (frames, last ${seconds}s)`,
      frameRateBelow50: 'Frame rate below 50',
      fPS: <T>(fps: T) => ['FPS ', fps] as const,
      longFramesRecorded: 'Long frames recorded',
      longFrames: (count: unknown, percent: unknown) => `Long frames ${count} (${percent}%)`,
      frameDurationsMs: 'Frame durations (ms)',
      perfEvents: (count: unknown) => `Perf events (${count})`,
      scope: 'Scope',
      event: 'Event',
      count2: 'Count',
      p50Ms: 'p50 ms',
      p95Ms: 'p95 ms',
      maxMs: 'Max ms',
      lastMs: 'Last ms',
      noPerfEventsYet: 'No perf events yet.',
      terminals2: (count: unknown) => `Terminals (${count})`,
      sort: 'Sort',
      sortTerminalsBy: 'Sort terminals by',
      agentTerm: 'Agent / term',
      alive: 'Alive',
      vis: 'Vis',
      retained: 'Retained',
      limit: 'Limit',
      tier: 'Tier',
      runtimeVisibleButWorkspaceIs: 'Runtime-visible but workspace is hidden',
      noTerminalSessions: 'No terminal sessions.',
      reapedTerminals: (count: unknown) => `Reaped terminals (${count})`,
      reaped: 'Reaped',
      reason: 'Reason',
      idleUnseen: 'Idle / unseen',
      nothingReapedYetThisSession: 'No terminals cleaned up this session.',
      workspaces2: (count: unknown) => `Workspaces (${count})`,
      active: 'Active',
      idle: 'Idle',
      hiddenVis: 'Hidden+vis',
      liveFor: 'Live for',
      terminalsVisibleWhileTheWorkspace: 'Terminals visible while the workspace is hidden',
      noWorkspaceTerminals: 'No workspace terminals.',
      terminalSubsystem: 'Terminal subsystem',
      scrollback: <T>(instances: T, lines: string, bytes: string) =>
        ['Scrollback: ', instances, ` instances · ${lines} lines · ~${bytes} est.`] as const,
      writeTotal: (bytes: string) => `Write total ${bytes}/s`,
      hiddenTerminalsAreWriting: 'Hidden terminals are writing',
      iPCThroughput: (channels: number | null) =>
        channels === null ? 'IPC throughput ' : `IPC throughput (${channels} channels)`,
      channel: 'Channel',
      callsS: 'Calls/s',
      outS: 'Out/s',
      eventsS: 'Events/s',
      inS: 'In/s',
      totalCalls: 'Total calls',
      iPCAccountingNeedsDiagnosticsOn: 'IPC accounting needs diagnostics on (dev or SPRINTENGINE_DIAGNOSTICS=1).',
      recentReplayProfiles: (count: unknown) => `Recent replay profiles (${count})`,
      when: 'When',
      session: 'Session',
      payload: 'Payload',
      writes: 'Writes',
      totalMs: 'Total ms',
      maxWriteMs: 'Max write ms',
      liveBuffered: 'Live buffered',
      noReplayProfilesHereThey: 'No replay profiles here. They record in the window that owns the terminal.',
      rendererMemory: (bytes: string) => `renderer ${bytes}`,
      mainMemory: (bytes: string) => `main ${bytes}`,
      gpuMemory: (bytes: string) => `gpu ${bytes}`,
      childrenMemory: (bytes: string) => `children ${bytes}`,
      compressedMemory: (bytes: string) => `compressed ${bytes}`,
      swapMemory: (bytes: string) => `swap ${bytes}`,
      rendererTrend: 'renderer',
      gpuTrend: 'gpu',
      heapTrend: 'heap',
      heapPerMin: (rate: string) => `heap ${rate}`,
      samples: (count: unknown) => `${count} samples`,
      p95: (ms: string) => `p95 ${ms} ms`,
      worst: (ms: string) => `worst ${ms} ms`,
      frames: (count: unknown) => `${count} frames`,
      lastLongTask: (ago: string | null) => (ago === null ? 'none' : `last ${ago}`),
      yes: 'yes',
      no: 'no',
      hidden: 'hidden',
      hiddenWrites: (bytes: string) => `hidden ${bytes}/s`,
      visibleWrites: (bytes: string) => `visible ${bytes}/s`,
      now: 'now',
      clearBaseline: 'Clear baseline',
      markBaseline: 'Mark baseline',
      copied: 'Copied!',
      copy: 'Copy',
      replayOver: (size: string) => `Replay > ${size}`,
      main: 'Main',
      renderer2: 'Renderer',
      utility: 'Utility',
      agent: 'Agent',
      terminal: 'Terminal',
      helper: 'Helper',
      other: 'Other',
      hiddenWorkspaceRuntimeVisible: 'Hidden workspace, runtime-visible',
      live6hAndIdle: 'Live > 6h and idle',
      notSeen24h: 'Not seen > 24h',
      idleSuspend: 'idle suspend',
      idleDispose: 'idle dispose',
      staleDispose: 'stale dispose',
    },
    // src/renderer/src/components/diagnostics/DiagnosticsOverlay.tsx
    diagnosticsOverlay: {
      performanceDiagnostics: 'Performance diagnostics',
      openDiagnosticsInASeparate: 'Open diagnostics in a separate window',
      popOut: 'Pop out ⧉',
      closeDiagnostics: 'Close diagnostics',
      close: 'Close',
    },
  },
  environments: {
    // src/renderer/src/components/environments/NotOnMachineYet.tsx
    notOnMachineYet: {
      thisChatSFolderIs: (machine: unknown) => `This chat's folder is on ${machine} and can't be browsed from here.`,
      onCannotBeOpened: (what: unknown, machine: unknown) => `${what} on ${machine} can't be opened from here.`,
      folderNotReached: (machine: unknown) => `Can't reach this chat's folder on ${machine}`,
    },
    // src/renderer/src/components/environments/SshPromptDialog.tsx
    sshPromptDialog: {
      studioHasnTConnectedTo: (label: string) =>
        `BuildDog hasn't connected to ${label} before. Check this fingerprint with its owner before trusting it.`,
      host: 'Host',
      keyFingerprint: (keyType: string) => `${keyType} key fingerprint`,
      sshOr: (label: string) => `ssh or ${label} asks:`,
      touchYourSecurityKeyTo: (label: string) => `Touch your security key to sign in to ${label}.`,
      openInBrowser: 'Open in browser',
      answer: 'Answer',
      password: 'Password',
      code: 'Code',
      passphrase: 'Passphrase',
      cancel: 'Cancel',
      asks: (label: string) => `${label} asks:`,
      thisComputerSOpenSSHIs: (label: string) =>
        `This computer's OpenSSH is older than 8.4, so BuildDog can't tell if this comes from ssh here or from ${label}. Answer only if you expected it.`,
      openTheLinkInYour: 'Open the link in your browser here, sign in, and enter this code there:',
      trustAndConnect: 'Trust and connect',
      allow: 'Allow',
      continue: 'Continue',
      openTheLinkAndPasteTheCode:
        'Open the link in your browser here, sign in, and paste the code the page shows below.',
      openTheLinkAndSignIn:
        'Open the link in your browser here and sign in. This closes by itself when the machine is signed in.',
      sshOrAsksTitle: (label: string) => `ssh or ${label} asks`,
      newMachine: (label: string) => `New machine: ${label}`,
      thePassphraseForYourSSHKey: 'The passphrase for your SSH key',
      yourPasswordOn: (label: string) => `Your password on ${label}`,
      useYourSSHKey: 'Use your SSH key?',
      touchYourSecurityKey: 'Touch your security key',
      asksTitle: (label: string) => `${label} asks`,
      signInOn: (label: string) => `Sign in on ${label}`,
    },
  },
  extensions: {
    // src/renderer/src/components/extensions/buildExtensionPaletteProvider.ts
    buildExtensionPaletteProvider: {
      buildYourOwnExtension: 'Build your own extension',
    },
    // src/renderer/src/components/extensions/ExtensionEditorView.tsx
    extensionEditorView: {
      // The file view's words in a chat, for the same two moments.
      changedOnDisk: 'This file changed on disk since you opened it. Your edits are not saved.',
      goneOnDisk: 'This file is gone from disk. Your edits are not saved.',
      reload: 'Load the file from disk',
      keepMine: 'Save mine over it',
      couldNotSave: 'Could not save',
      couldNotOpen: (editor: unknown) => `${editor} could not open this file`,
      openInTextEditor: 'Open in the text editor',
      loading: 'Opening…',
      saving: 'Saving…',
      saved: 'Saved',
      unsaved: 'Not saved yet',
      readOnly: 'Read only',
      save: 'Save',
      by: (editor: unknown, extension: unknown) => `${editor}, from ${extension}`,
      frameTitle: (editor: unknown, file: unknown) => `${editor}: ${file}`,
      unsavedTitle: (file: unknown) => `Save the changes to ${file}?`,
      unsavedBody:
        'These changes are not saved yet, and leaving this editor would lose them. Save them first, or discard them.',
      discard: 'Discard',
      stay: 'Cancel',
      unsentTitle: 'Could not retrieve the latest edits',
      unsentBody:
        'The custom editor timed out. Previously synced edits are kept, but newer unsaved edits will be lost if you continue.',
      dropUnsent: 'Discard unsent changes and continue',
    },
    // src/renderer/src/components/extensions/EditorViewPicker.tsx
    editorViewPicker: {
      openWith: 'Open with…',
      openWithFor: (file: unknown) => `Open ${file} with`,
      textEditor: 'Text editor',
      fromExtension: (editor: unknown, extension: unknown) => `${editor} (${extension})`,
      current: 'Open now',
    },
    // src/renderer/src/components/extensions/ExtensionTrustReview.tsx
    extensionTrustReview: {
      unsignedPluginSkillsReviewBefore: 'Unsigned plugin skills — review before trusting',
      skillsAreInstructionsYourAgents:
        'Skills are instructions your agents follow. This plugin is unsigned; trusting it adds the skills below to this workspace.',
      unsignedExtensionReviewBeforeTrustin: 'Unsigned extension — review before trusting',
      unsignedSoItsPublisherAnd:
        'Unsigned, so its publisher and contents can’t be verified. It installs with the app’s access, not in a sandbox.',
      verifiedExtensionReviewWhatIt: 'Verified extension — review what it adds',
      signedByATrustedPublisher: 'Signed by a trusted publisher. It installs with the access below.',
      communityExtensionReviewItsAccess: 'Community extension — review its access',
      unverifiedPublisherItsCodeRuns: 'Unverified publisher. Its code runs with the app’s access, not in a sandbox.',
      signingKey: 'Signing key',
      accessItRequests: 'Access it requests',
      adds: (count: number) => `Adds ${count} skill${count === 1 ? '' : 's'} to the workspace`,
      publisherNotVerified: 'publisher not verified',
      more: (count: number) => `+${count} more`,
      verified: 'Verified',
      community: 'Community',
      unsigned: 'Unsigned',
    },
    // src/renderer/src/components/extensions/ExtensionsPage.tsx
    extensionsPage: {
      extensions: 'Extensions',
      all: 'All',
      plugins: 'Plugins',
      mcpServers: 'MCP servers',
      skills: 'Skills',
      searchExtensions: 'Search extensions, plugins, MCP servers and skills',
      searchPlaceholder: 'Search extensions, plugins, MCP servers and skills',
      browseCatalogue: 'Browse catalogue',
      browseCatalogueWithNews: (count: unknown) => `Browse catalogue, ${count} new`,
      showWhich: 'Show',
      noExtensions: 'No extensions are installed.',
      noPlugins: 'No plugins are installed in this project.',
      noProjectForPlugins: 'Open a chat in a project to see its plugins.',
      noMcpServers: 'No MCP servers yet.',
      noSkills: 'No skills are installed in this project.',
      nothingMatches: (query: unknown) => `Nothing matches “${query}”.`,
      showAll: (count: unknown) => `Show all ${count}`,
      buildOne: 'Build one',
      addAServer: 'Add a server',
      open: 'Open',
      openNamed: (name: unknown) => `Open ${name}`,
      skill: 'skill',
      skillsLower: 'skills',
      mcpServer: 'MCP server',
      mcpServersLower: 'MCP servers',
      signIn: 'Sign in',
      retry: 'Retry',
      turnOn: 'Turn on',
      working: 'Working',
      finishSigningIn: 'Finish signing in in your browser.',
      thatDidNotWork: 'That did not work.',
      useServer: (name: unknown) => `Use ${name}`,
    },
    components: {
      // src/renderer/src/components/extensions/components/componentsContent.tsx
      componentsContent: {
        yes: 'Yes',
        no: 'No',
        image: 'Image',
        isNotAvailableInThis: (name: unknown) => `${name} is not available in this copy of BuildDog.`,
        loading: 'Loading',
      },
      // src/renderer/src/components/extensions/components/componentsTable.tsx
      componentsTable: {
        yes: 'Yes',
        no: 'No',
        loadingMore: 'Loading more…',
        loading: 'Loading',
        nothingToShow: 'Nothing to show.',
      },
      // src/renderer/src/components/extensions/components/componentsTree.tsx
      componentsTree: {
        loading: 'Loading',
      },
      // src/renderer/src/components/extensions/components/componentsBoard.tsx
      componentsBoard: {
        moveHint: (mac: boolean) =>
          mac
            ? 'Option and an arrow key move this card: up and down in its lane, left and right to the next lane.'
            : 'Alt and an arrow key move this card: up and down in its lane, left and right to the next lane.',
        moved: (title: unknown, lane: unknown, position: number, total: number) =>
          `${title} moved to ${lane}, ${position} of ${total}`,
        isAt: (title: unknown, lane: unknown, position: number, total: number) =>
          `${title} is in ${lane}, ${position} of ${total}`,
        agent: (harness: unknown, model: unknown) => `${model} in ${harness}`,
        outsideBoard: 'A Lane is drawn outside its Board.',
      },
      // src/renderer/src/components/extensions/components/componentsAgentPicker.tsx
      componentsAgentPicker: {
        noneHere: 'No agent can run here',
      },
      // src/renderer/src/components/extensions/components/componentsDateTime.tsx
      componentsDateTime: {
        day: (label: unknown) => `${label}, day`,
        time: (label: unknown) => `${label}, time`,
        clear: (label: unknown) => `Clear ${label}`,
      },
      // src/renderer/src/components/extensions/components/ComponentsPanelHost.tsx
      componentsPanelHost: {
        hitAnError: (name: unknown) => `${name} hit an error`,
        couldNotLoad: 'This panel could not load',
        loadingThePanel: 'Loading the panel',
        dismiss: 'Dismiss',
        saveDidNotLoad: 'This save did not load; the last version that did is shown',
        panelStopped: 'This panel stopped; the last view it drew is shown',
        reloaded: 'Reloaded',
      },
      // src/renderer/src/components/extensions/components/ComponentsShotApp.tsx
      componentsShotApp: {
        couldNotLoad: 'This panel could not load',
      },
      // src/renderer/src/components/extensions/components/componentsPanelSession.ts
      componentsPanelSession: {
        thePanelDrewMoreThan:
          'The panel drew more than BuildDog draws at once (about 512 KiB); its last good view stays.',
        thePanelDrewTooOften: 'The panel drew too often; its last good view stays.',
      },
    },
    // src/renderer/src/components/extensions/ExtensionSettingsForm.tsx
    extensionSettingsForm: {
      couldNotRead: 'These settings could not be read',
      wasNotChanged: (title: unknown) => `${title} was not changed`,
      readOnly:
        'This connection isn’t allowed to read or change BuildDog’s settings, so each setting shows its default and can’t be changed here.',
      resetToDefault: (title: unknown) => `Reset ${title} to default`,
      resetToDefaultLabel: 'Reset to default',
    },
    // src/renderer/src/components/extensions/ExtensionSurfaceMount.tsx
    extensionSurfaceMount: {
      notAvailableHere: 'This extension is not available here',
      unavailableBody:
        'It is off, not approved yet, or not installed on the copy of BuildDog this window is connected to.',
      thisWindowCouldNotHold: 'This window could not hold the frame.',
      theExtensionCouldNotDraw: 'The extension could not draw this.',
      itTriedToLoadAnother: 'It tried to load another page in its place, so BuildDog closed it.',
    },
    // src/renderer/src/components/extensions/extensionOpener.ts
    extensionOpener: {
      wantsToOpen: (name: unknown, host: unknown) => `${name} wants to open ${host}`,
      open: 'Open',
      alwaysAllow: (host: unknown) => `Always allow ${host}`,
      cancel: 'Cancel',
    },
  },
  find: {
    // src/renderer/src/components/find/FindBar.tsx
    findBar: {
      find: 'Find',
      previousMatch: 'Previous match',
      nextMatch: 'Next match',
      closeFind: 'Close find',
    },
  },
  hooks: {
    // src/renderer/src/hooks/useDeleteSettledChats.tsx
    useDeleteSettledChats: {
      theChatWasNotDeleted: 'The chat was not deleted',
      theChatsWereNotDeleted: 'The chats were not deleted',
      thisChatIsNotHere: 'This chat is not here any more.',
      itRunsOnAndIs: (machineName: string) =>
        `It runs on ${machineName}, and is deleted there, for every device that follows it.`,
      chatsOnAnotherMachineAre: (machines: string) =>
        `Chats on another machine are deleted there, for every device that follows them: ${machines}.`,
      thisChat: 'this chat',
      nothingCouldBeDeleted: 'Nothing could be deleted.',
    },
    // src/renderer/src/hooks/useEnvironmentReach.ts
    useEnvironmentReach: {
      connecting: (called: unknown) =>
        `Connecting to ${called}… Messages you send will queue and send once it connects.`,
      offline: (called: unknown) =>
        `${called} can't be reached. Messages you send will queue and send once it reconnects.`,
      notConnected: (called: unknown) =>
        `${called} isn't connected. Messages you send will wait until you connect it in Settings → Machines.`,
      signedOut: (called: unknown) => `${called} rejected this device. Reconnect or re-pair it in Settings → Machines.`,
      forgotten: (called: unknown) => `${called} was removed from Settings → Machines, so this chat can't reconnect.`,
    },
    // src/renderer/src/hooks/useExtensionOpenRequests.ts
    useExtensionOpenRequests: {
      noRoomForAnotherTab:
        'The workspace this BuildDog window shows has no room for another tab: close one and try again.',
      couldNotOpen: (detail: unknown) => `This BuildDog window could not open it: ${detail}`,
    },
    // src/renderer/src/hooks/environments.double.ts
    environmentsDouble: {
      notAvailable: 'Not available.',
    },
    // src/renderer/src/hooks/useWorkspaceFolderStatus.ts
    useWorkspaceFolderStatus: {
      couldnTRestoreThisChat: 'Couldn’t restore this chat’s worktree.',
      failedToCheckWorkspaceFolder: 'Failed to check workspace folder.',
    },
    // src/renderer/src/hooks/useGitStatus.ts
    useGitStatus: {
      gitIntegrationIsUnavailable: 'Git integration is unavailable.',
    },
    // src/renderer/src/hooks/useTerminalSessions.ts
    useTerminalSessions: {
      idle: 'Idle',
      lastTyped: 'Last typed',
      lastActivity: 'Last activity',
      exited: 'Exited',
    },
  },
  htmlArtifact: {
    // src/renderer/src/components/htmlArtifact/HtmlArtifactFrame.tsx
    htmlArtifactFrame: {
      fit: 'Fit',
      preview: 'Preview',
      source: 'Source',
      viewMode: 'View mode',
      viewportWidth: 'Viewport width',
      zoomPercent: (round: unknown) => `Zoom ${round} percent`,
      reload: 'Reload',
      reloadPreview: 'Reload preview',
      copied: 'Copied',
      copyPath: 'Copy path',
      scriptsOn: 'Scripts on',
      allowInteractiveDemo: 'Allow interactive demo',
      preview2: (pageTitle: unknown) => `Preview · ${pageTitle}`,
      buildingThisPage: 'Building this page…',
      thisFileIsnTOn: 'This file isn’t on disk',
      itMayHaveBeenRemoved: 'It may have been removed or not written yet. Pick another file, or reload.',
      thisFileCanTBe: 'This file can’t be previewed',
      loadingPreview: 'Loading preview…',
      couldNotRead: (relativePath: unknown, message: unknown) => `Could not read ${relativePath}: ${message}`,
      opening: 'Opening…',
      openInBrowser: 'Open in browser',
      couldNotReadFile: (relativePath: unknown) => `Could not read ${relativePath}.`,
      couldNotOpenInYourBrowserDetail: (relativePath: string, detail: string) =>
        `Could not open ${relativePath} in your browser: ${detail}`,
      isMissingOnDiskReload: (relativePath: unknown) =>
        `${relativePath} is missing on disk. Reload the preview or regenerate the mockup before opening it.`,
      couldNotOpenInYour: (relativePath: unknown) =>
        `Could not open ${relativePath} in your browser. Check your default browser and try again.`,
    },
  },
  highlight: {
    // src/renderer/src/lib/highlight/contributedHighlight.ts
    contributedHighlight: {
      stopped: (name: unknown) => `${name}’s highlighting stopped`,
    },
    // src/renderer/src/lib/highlight/grammarTokenizer.ts
    grammarTokenizer: {
      grammarNotLoaded: 'The grammar is not loaded.',
    },
    // src/renderer/src/lib/highlight/grammarHost.ts
    grammarHost: {
      noTokens: 'The highlighter returned no tokens.',
      tookTooLong: (budgetMs: unknown) =>
        `Its grammar took longer than ${budgetMs} ms, so its highlighting is off until the window reloads.`,
      stoppedTheHighlighter:
        'Its grammar stopped the highlighter, so its highlighting is off until the window reloads.',
      couldNotBeUsed: (message: unknown) => `Its grammar could not be used: ${message}`,
    },
  },
  lib: {
    diagram: {
      // src/renderer/src/lib/diagram/mermaidDiagram.ts
      mermaidDiagram: {
        theDiagramRendererCouldNot: 'The diagram renderer could not be loaded',
        diagramsInAReplyDo: 'Diagrams in a reply do not load images or styles from elsewhere',
      },
    },
    visual: {
      // src/renderer/src/lib/visual/visualDocument.ts
      visualDocument: {
        theVisualRendererCouldNot: 'the visual renderer could not be loaded',
        visual: 'Visual',
      },
    },
  },
  main: {
    marketplace: {
      // src/main/marketplace/skill-content.ts
      skillContent: {
        digestListingIsEmpty: 'Digest listing is empty.',
        digestListingDoesNotReproduce: 'Digest listing does not reproduce the recorded contentDigest.',
        bundledContentHasFilesThe: (files: unknown) =>
          `Bundled content has files the digest listing does not: ${files}.`,
        bundledContentIsMissingListed: (files: unknown) => `Bundled content is missing listed files: ${files}.`,
        bundledFileDoesNotMatch: (path: unknown) => `Bundled file ${path} does not match its recorded digest.`,
      },
      // src/main/marketplace/studio-marketplace.ts
      studioMarketplace: {
        theMarketplaceCouldNotBe: 'The marketplace could not be read.',
        isNotInTheMarketplace: (id: unknown) => `${id} is not in the marketplace.`,
        anExtensionIdIsRequired: 'An extension id is required.',
        openThisWorkspaceInBuildDog: 'Open this workspace in BuildDog, then install again.',
      },
      // src/main/marketplace/plugin-download.ts
      pluginDownload: {
        skillHasAnUnusableBundled: (name: unknown) => `Skill “${name}” has an unusable bundled folder path.`,
        skillResolvesOutsideItsBundled: (name: unknown) =>
          `Skill “${name}” resolves outside its bundled payload directory.`,
        bundledContentForSkillFailed: (name: unknown, message: unknown) =>
          `Bundled content for skill “${name}” failed integrity verification: ${message} Reinstalling or updating BuildDog restores the packaged catalogue.`,
        thisClaudeCodePluginBundles:
          'This Claude Code plugin bundles no skills. BuildDog installs plugin skills only; its commands run inside Claude Code sessions.',
        theBundledSkillContentChanged:
          'The bundled skill content changed since it was verified (the app or its catalogue updated). Review and trust the plugin again.',
        notInstallableOfflineYet:
          'This plugin isn’t installable offline yet — its skill content isn’t bundled with this version of BuildDog. It may become installable after an app update refreshes the catalogue.',
      },
      // src/main/marketplace/plugin-lifecycle.ts
      pluginLifecycle: {
        theTrustApprovalIsFor: 'The trust approval is for a different extension.',
        isNotAClaudeCode: (name: unknown) => `${name} is not a Claude Code plugin, so there is nothing to install.`,
        claudeCodePluginRequiresTrust: 'Claude Code plugin requires trust approval before install.',
        grantTrustInTheMarketplace: 'Grant trust in the marketplace trust gate before installing this plugin.',
        workspaceRootIsRequiredTo: 'Workspace root is required to install Claude Code plugin skills.',
        aSkillFolderNamedAlready: (dir: unknown, harnessDir: unknown) =>
          `A skill folder named "${dir}" already exists in ${harnessDir}/skills and is not owned by this plugin. Remove or rename it, then install again.`,
        couldNotSnapshotPreviousMarketplace: (message: unknown) =>
          `Could not snapshot previous marketplace plugin install: ${message}`,
        partialCopyRolledBack: 'Partial copy rolled back.',
        couldNotCopyPluginSkill: (dir: unknown, error: unknown) => `Could not copy plugin skill "${dir}": ${error}`,
        installedFor: (harnesses: unknown) => `Installed for ${harnesses}.`,
        couldNotRemovePreviousMarketplace: (message: unknown) =>
          `Could not remove previous marketplace plugin components: ${message}`,
        couldNotWriteMarketplacePlugin: (error: unknown) =>
          `Could not write marketplace plugin install receipt: ${error}`,
        pluginIdIsRequired: 'Plugin id is required.',
        marketplacePluginIsNotInstalled: (pluginId: unknown) => `Marketplace plugin ${pluginId} is not installed.`,
        workspaceRootIsRequiredTo2: 'Workspace root is required to uninstall skill components.',
        thisExtensionChangedAfterYou:
          'This extension changed after you reviewed it, so nothing was installed. Review it again.',
        installedContentDoesNotMatch: 'Installed content does not match the reviewed content.',
        rollbackAfterFailedMarketplace: (installMessage: unknown, rollbackMessage: unknown) =>
          `${installMessage} Rollback after failed marketplace install also failed: ${rollbackMessage}`,
        restoreOfPreviousMarketplaceInstall: (installMessage: unknown, restoreMessage: unknown) =>
          `${installMessage} Restore of previous marketplace install also failed: ${restoreMessage}`,
        marketplacePluginRegistryEntryIs: 'Marketplace plugin registry entry is invalid.',
        marketplacePluginInstallReceiptStore: (error: unknown) =>
          `Marketplace plugin install receipt store is invalid: ${error}`,
        schemaVersionMustBeAndPlugins: (schemaVersion: unknown) =>
          `schemaVersion must be ${schemaVersion} and plugins must be an object.`,
        pluginsPluginIdIsNot: (pluginId: unknown) => `plugins.${pluginId}: plugin id is not safe.`,
        receiptMustBeAnObject: (path: unknown) => `${path}: receipt must be an object.`,
        idIdIsRequiredAnd: (path: unknown) => `${path}.id: id is required and must be a safe identifier.`,
        displayNameDisplayNameIsRequired: (path: unknown) => `${path}.displayName: displayName is required.`,
        versionVersionMustBeA: (path: unknown) => `${path}.version: version must be a non-negative integer.`,
        sourceUrlSourceUrlMustBeA: (path: unknown) => `${path}.sourceUrl: sourceUrl must be a string.`,
        classificationClassificationMustBe: (path: unknown) =>
          `${path}.classification: classification must be verified, community, or unsigned.`,
        installedAtInstalledAtIsRequired: (path: unknown) => `${path}.installedAt: installedAt is required.`,
        componentsComponentsMustBeAn: (path: unknown) => `${path}.components: components must be an array.`,
        componentMustBeAnObject: (path: unknown) => `${path}: component must be an object.`,
        kindUnsupportedComponentKind: (path: unknown) => `${path}.kind: unsupported component kind.`,
        idComponentIdMustBe: (path: unknown) => `${path}.id: component id must be safe.`,
        installedDirNameInstalledDirectory: (path: unknown) =>
          `${path}.installedDirName: installed directory name must be safe.`,
        mustBeAnArray: (path: unknown) => `${path}: must be an array.`,
        valueMustBeASafe: (path: unknown, index: unknown) => `${path}[${index}]: value must be a safe string.`,
      },
      // src/main/marketplace/plugin-verify.ts
      pluginVerify: {
        marketplacePluginRegistryEntryIs: 'Marketplace plugin registry entry is invalid.',
      },
      // src/main/marketplace/registry-client.ts
      registryClient: {
        marketplaceRegistryReturned304Not:
          'Marketplace registry returned 304 Not Modified, but no usable cache exists.',
        marketplaceRegistryReturnedInvalid: 'Marketplace registry returned invalid marketplace.json.',
        packagedMarketplaceRegistrySeedIs: 'Packaged marketplace registry seed is invalid.',
        showingPackagedMarketplaceRegistry: (failureMessage: unknown) =>
          `${failureMessage} Showing packaged marketplace registry seed.`,
        marketplaceRegistryURLMustUse: 'Marketplace registry URL must use HTTPS.',
        marketplaceRegistryURLIsInvalid: 'Marketplace registry URL is invalid.',
        registryIsOffline: (detail: string) => `Marketplace registry is offline. ${detail}`,
        registryFetchFailedWithHTTP: (status: number) => `Marketplace registry fetch failed with HTTP ${status}.`,
        registryResponseCouldNotBeRead: (detail: string) =>
          `Marketplace registry response could not be read. ${detail}`,
      },
    },
    mcpConfigReaders: {
      // src/main/mcp-config-readers/claude-code.ts
      claudeCode: {
        expectedAJSONObjectAt: 'Expected a JSON object at the root of the MCP config.',
      },
      // src/main/mcp-config-readers/codex.ts
      codex: {
        unterminatedTOMLValueForKey: (key: unknown) => `Unterminated TOML value for key "${key}".`,
        unbalancedTOMLValue: 'Unbalanced TOML value.',
        invalidTOMLArrayValue: 'Invalid TOML array value.',
        invalidTOMLInlineTableValue: 'Invalid TOML inline table value.',
      },
      // src/main/mcp-config-readers/opencode.ts
      opencode: {
        expectedAJSONObjectAt: 'Expected a JSON object at the root of the MCP config.',
      },
      // src/main/mcp-config-readers/reader.ts
      reader: {
        noMCPConfigFileHere: 'No MCP config file here.',
      },
      // src/main/mcp-config-readers/resolve-servers.ts
      resolveServers: {
        noMCPConfigReaderFor: (format: unknown, pluginId: unknown) =>
          `No MCP config reader for format "${format}", declared by plugin "${pluginId}".`,
      },
    },
    // src/main/mcp-config-service.ts
    mcpConfigService: {
      workspaceRootDoesNotExist: 'Workspace root does not exist.',
      pluginHasNoMCPConfig: (pluginId: unknown) =>
        `Plugin "${pluginId}" has no MCP config writer; BuildDog-launched agents require an mcpConfig block for the app-owned gateway.`,
      pluginDoesNotDeclareAn: (pluginId: unknown) =>
        `Plugin "${pluginId}" does not declare an mcpConfig block; skipping MCP sync for this CLI.`,
      pluginDoesNotSupportManaged: (pluginId: unknown) =>
        `Plugin "${pluginId}" does not support managed MCP servers; BuildDog-launched agents require MCP support via capabilities.mcpServers.`,
      pluginDoesNotDeclareMCP: (pluginId: unknown) =>
        `Plugin "${pluginId}" does not declare MCP server support; skipping MCP sync for this CLI.`,
      isMissingACommand: (name: unknown) => `${name} is missing a command.`,
      commandWasNotFound: (name: unknown, command: unknown) => `${name} command was not found: ${command}`,
      isMissingAURL: (name: unknown) => `${name} is missing a URL.`,
      expectsEnvironmentVariable: (name: unknown, envVar: unknown) => `${name} expects environment variable ${envVar}.`,
      mCPSyncWriterForFormat: (format: unknown, id: unknown) =>
        `MCP sync writer for format "${format}" is not implemented yet; BuildDog-launched agents require a workspace stdio MCP config writer for plugin "${id}".`,
      mCPSyncWriterForFormat2: (format: unknown, id: unknown) =>
        `MCP sync writer for format "${format}" is not implemented yet; declared in plugin "${id}".`,
      claudeUserScopedMCPSync: (name: unknown) =>
        `Claude user-scoped MCP sync is not implemented yet for ${name}; use workspace scope or claude mcp add.`,
      isNotValidJSONFix: (path: unknown) => `${path} is not valid JSON. Fix it before syncing Claude MCPs.`,
      doesNotContainTheManaged: (mcpJsonPath: unknown) =>
        `${mcpJsonPath} does not contain the managed BuildDog MCP entry that was just written; refusing to pre-approve the server id.`,
      couldNotVerifyBeforeApproving: (mcpJsonPath: unknown, detail: unknown) =>
        `Could not verify ${mcpJsonPath} before approving the BuildDog MCP server: ${detail}`,
      isNotValidJSONFix2: (settingsPath: unknown) =>
        `${settingsPath} is not valid JSON. Fix it before syncing the required BuildDog MCP server.`,
      openCodeMCPConfigSupportsLocal: (name: unknown) =>
        `OpenCode MCP config supports local (stdio) and remote (HTTP) servers only; SSE server ${name} cannot be synced. Use an HTTP endpoint instead.`,
      opencodeJsonIsNotValid: `opencode.json is not valid JSON. Fix it before syncing OpenCode MCPs.`,
      cannotSyncMCPConfigFor: (client: unknown, directory: unknown) =>
        `Cannot sync MCP config for ${client}: expected ${directory} to be a directory, but it is a file. Rename or remove that file, or disable MCP sync for this CLI.`,
      cannotSyncMCPConfigFor2: (client: unknown, path: unknown) =>
        `Cannot sync MCP config for ${client}: expected ${path} to be a config file, but it is a directory. Rename or remove that directory, or disable MCP sync for this CLI.`,
      cannotWriteMcpConfigFor: (client: string, path: string, detail: string | null) =>
        `Cannot write MCP config for ${client} at ${path}: ${detail ?? 'Unknown filesystem error.'}`,
      cannotSyncMcpConfigAt: (client: string, path: string, detail: string | null) =>
        `Cannot sync MCP config for ${client} at ${path}: ${detail ?? 'Unknown filesystem error.'}`,
    },
    mobile: {
      control: {
        // src/main/mobile/control/backlog.ts
        backlog: {
          backlogItemPathsMustBe: 'Backlog item paths must be relative markdown paths under backlog/.',
        },
        // src/main/mobile/control/pull-request.ts
        pullRequest: {
          thatIsNotAGitHub: 'That is not a GitHub pull request address.',
          gitHubsCommandLineToolGh: "GitHub's command line tool (gh) is not installed on this desktop.",
          gitHubsRateLimitIsSpent: "GitHub's rate limit is spent for now. Try again later.",
          gitHubDidNotAnswerIn: 'GitHub did not answer in time.',
          gitHubAnsweredWithSomethingThis: 'GitHub answered with something this desktop could not read.',
          thisDesktopCouldNotRead:
            'This desktop could not read the pull request from GitHub. Check that gh is signed in there.',
          thisPullRequestDoesNot: (path: unknown) => `This pull request does not change ${path}.`,
        },
        // src/main/mobile/control/workspace.ts
        workspace: {
          workspaceIsNotAvailableOn: 'Workspace is not available on this desktop.',
          workspacePathMustBeAbsolute: 'Workspace path must be absolute.',
          workspacePathIsOutsideThe: 'Workspace path is outside the allowed workspace roots.',
          workspacePathMustBeA: 'Workspace path must be a directory.',
          workspacePathIsNotAccessible: 'Workspace path is not accessible.',
        },
      },
    },
    modelDiscovery: {
      // src/main/model-discovery/agent-sdk-probe.ts
      agentSdkProbe: {
        modelsCannotBeListedUnder: (displayName: unknown) => `${displayName} models cannot be listed under WSL yet.`,
        wasFoundButItsPath: (displayName: unknown) => `${displayName} was found, but its path could not be resolved.`,
        didNotListItsModels: (displayName: unknown, seconds: unknown) =>
          `${displayName} did not list its models within ${seconds} s.`,
        answeredWithoutAModelList: (displayName: unknown) => `${displayName} answered without a model list.`,
        didNotListItsModels2: (displayName: unknown, detail: unknown) =>
          `${displayName} did not list its models: ${detail}`,
      },
      // src/main/model-discovery/service.ts
      service: {
        didNotListItsModels: (displayName: unknown, seconds: unknown) =>
          `${displayName} did not list its models within ${seconds} s.`,
        couldNotTellWhetherIs: (displayName: unknown) =>
          `Could not tell whether ${displayName} is installed, so its models were not checked.`,
        listedNoModels: (displayName: unknown) => `${displayName} listed no models.`,
      },
    },
    moduleHost: {
      // src/main/module-host/broker-http.ts
      brokerHttp: {
        theRequestToFailed: (label: unknown) => `The request to ${label} failed.`,
        answeredWithARedirectWhich: (label: unknown) =>
          `${label} answered with a redirect, which the host does not follow.`,
        readingTheAnswerFromFailed: (label: unknown) => `Reading the answer from ${label} failed.`,
        theRequestToTimedOut: (label: unknown, timeoutMs: unknown) =>
          `The request to ${label} timed out after ${timeoutMs}ms.`,
        theAnswerFromIsLarger: (label: unknown, limit: unknown) =>
          `The answer from ${label} is larger than ${limit}, so it was not read.`,
      },
      // src/main/module-host/extension-frame-calls.ts
      extensionFrameCalls: {
        isNotAHostMethod: (method: unknown) => `"${method}" is not a host method a frame may call.`,
        thisSurfaceOfExtensionWas: (moduleId: unknown) =>
          `This surface of extension "${moduleId}" was drawn before it changed; it is drawn again.`,
        eventNamesOneOfBuildDogs: (events: unknown) => `"event" names one of BuildDog's events: ${events}.`,
      },
      // src/main/module-host/extension-host-gate.ts
      extensionHostGate: {
        isNotAHostMethod: (method: unknown) => `"${method}" is not a host method an extension may call.`,
        extensionIsNotApprovedAs: (extensionId: unknown, method: unknown) =>
          `Extension "${extensionId}" is not approved as it is now, so BuildDog refused "${method}". Approve it in Settings → Extensions.`,
        extensionWasNotApprovedFor: (extensionId: unknown, extension: unknown, method: unknown) =>
          `Extension "${extensionId}" was not approved for "${extension}", which "${method}" needs.`,
        actsWithTheSignIn: (method: unknown, label: unknown) =>
          `"${method}" acts with the sign-in of the person at this machine, so only they can set it off; ${label} cannot.`,
        reachesThisMachinesTerminalsWhich: (method: unknown, label: unknown) =>
          `"${method}" reaches this machine's terminals, which no browser reaches, so ${label} cannot set it off.`,
        reachesThisMachinesTerminalsSo: (method: unknown, label: unknown) =>
          `"${method}" reaches this machine's terminals, so only the person at this machine can set it off; ${label} cannot.`,
        ofExtensionNeedsWhichDoes: (method: unknown, extensionId: unknown, needed: unknown, label: unknown) =>
          `"${method}" of extension "${extensionId}" needs "${needed}", which ${label} does not hold.`,
      },
      // src/main/module-host/load-modules.ts
      loadModules: {
        extensionDidNotFinishStarting: (id: unknown, seconds: unknown) =>
          `Extension "${id}" did not finish starting within ${seconds}s.`,
        extensionFailedToLoad: (id: unknown) => `Extension "${id}" failed to load`,
      },
      // src/main/module-host/main-host.ts
      mainHost: {
        extensionMethodAnsweredAResult: (moduleId: unknown, method: unknown, problem: unknown) =>
          `Extension "${moduleId}" method "${method}" answered a result that is not JSON: ${problem}`,
        extensionMethodAnsweredNeitherOk: (moduleId: unknown, method: unknown) =>
          `Extension "${moduleId}" method "${method}" answered neither { ok: true, result } nor { ok: false, code, message }.`,
        extensionDeclaresItsMethodsAs: (moduleId: unknown) =>
          `Extension "${moduleId}" declares its methods as an object of name to method.`,
        extensionMethodIsNotA: (moduleId: unknown, name: unknown) =>
          `Extension "${moduleId}" method "${name}" is not a method name: a lower-case letter, then letters, digits, dots and dashes, at most 100.`,
        extensionAlreadyDeclares: (moduleId: unknown, name: unknown) =>
          `Extension "${moduleId}" already declares "${name}".`,
        extensionMethodMustSayIts: (moduleId: unknown, name: unknown) =>
          `Extension "${moduleId}" method "${name}" must say its access: "read" or "operate".`,
        extensionMethodHasNoParams: (moduleId: unknown, name: unknown) =>
          `Extension "${moduleId}" method "${name}" has no params validator; every method reads its params.`,
        extensionMethodHasNoHandler: (moduleId: unknown, name: unknown) =>
          `Extension "${moduleId}" method "${name}" has no handler.`,
        extensionIsNotRunningOn: (moduleId: unknown) =>
          `Extension "${moduleId}" is not running on this BuildDog: it is not installed, is switched off, or did not load.`,
        extensionDeclaresNoMethod: (moduleId: unknown, method: unknown) =>
          `Extension "${moduleId}" declares no method "${method}".`,
        extensionRefusedTheParamsOf: (moduleId: unknown, method: unknown) =>
          `Extension "${moduleId}" refused the params of "${method}".`,
        extension: (sourceModuleId: unknown, message: unknown) => `Extension "${sourceModuleId}" ${message}`,
        extensionEmittedAPayloadThat: (sourceModuleId: unknown, topic: unknown, problem: unknown) =>
          `Extension "${sourceModuleId}" emitted a "${topic}" payload that cannot be sent to a client: ${problem}.`,
        sidecarWasRegisteredWithoutA: (id: unknown) =>
          `Sidecar "${id}" was registered without a lifecycle and cannot be started.`,
        sidecarFailedToStart: (id: unknown) => `Sidecar "${id}" failed to start`,
        serviceIsNotAvailableTo: (key: unknown) => `Service "${key}" is not available to third-party modules.`,
        extensionCannotChangeService: (moduleId: unknown, key: unknown) =>
          `Extension "${moduleId}" cannot change service "${key}".`,
        extensionCalledServiceAsModule: (moduleId: unknown, key: unknown, claimedModuleId: unknown) =>
          `Extension "${moduleId}" called service "${key}" as module "${claimedModuleId}": a module reaches it only as itself.`,
        extensionAssetPathMustBe: (moduleId: unknown, relativePath: unknown) =>
          `Extension "${moduleId}" asset path must be a module-relative file path, got "${relativePath}".`,
        extensionHasNoVerifiedFiles: (moduleId: unknown, relativePath: unknown) =>
          `Extension "${moduleId}" has no verified files on disk, so "${relativePath}" has no path.`,
        isNotAmongModuleS: (relativePath: unknown, moduleId: unknown) =>
          `"${relativePath}" is not among module "${moduleId}"'s verified files.`,
        extensionAssetResolvesOutsideThe: (moduleId: unknown, relativePath: unknown) =>
          `Extension "${moduleId}" asset "${relativePath}" resolves outside the module.`,
        extensionAssetChangedAfterIt: (moduleId: unknown, relativePath: unknown) =>
          `Extension "${moduleId}" asset "${relativePath}" changed after it was verified.`,
        moduleRegisteredHooksInBuildDogs: (moduleId: unknown) =>
          `Module "${moduleId}" registered hooks in BuildDog's own process: only an extension's worker serves hooks.`,
        moduleListenedForBuildDogsEvents: (moduleId: unknown) =>
          `Module "${moduleId}" listened for BuildDog's events in BuildDog's own process: only an extension's worker hears them.`,
        mCPToolFromExtensionIs: (name: unknown, moduleId: unknown) =>
          `MCP tool "${name}" from extension "${moduleId}" is not declared in its extension.json (contributes.mcpTools).`,
        extensionAskedForItsData: (moduleId: unknown) =>
          `Extension "${moduleId}" asked for its data directory, and no storage service is provided.`,
        workspaceGitInformationIsNot: 'Workspace git information is not available here.',
        theWorkspacesGitInformationCould: "The workspace's git information could not be read.",
        serviceIsAlreadyProvidedModule: (key: unknown, moduleId: unknown) =>
          `Service "${key}" is already provided; module "${moduleId}" tried to provide it again.`,
        extensionRequiresServiceWhichNo: (moduleId: unknown, key: unknown) =>
          `Extension "${moduleId}" requires service "${key}", which no enabled module provides.`,
        sidecarIsAlreadyRegisteredBy: (id: unknown, moduleId: unknown) =>
          `Sidecar "${id}" is already registered by module "${moduleId}".`,
        isNotOneOfBuildDogs: (action: unknown) => `"${action}" is not one of BuildDog's actions an extension may run.`,
        extensionAskedToRunFor: (moduleId: unknown, action: unknown) =>
          `Extension "${moduleId}" asked to run "${action}" for work no BuildDog window set off, so there is no window to run it in.`,
        extensionDeclaresMethodAs: (moduleId: string, method: string, access: string) =>
          `Extension "${moduleId}" declares "${method}" as ${access === 'operate' ? 'an operate' : 'a read'} method: call it with extension.${access}.`,
      },
      // src/main/module-host/module-backlog.ts
      moduleBacklog: {
        thisFileIsALink: 'This file is a link to a file outside the Backlog folder.',
      },
      // src/main/module-host/module-conversation-service.ts
      moduleConversationService: {
        aConversationRefNamesIts: 'A conversation ref names its workspaceId and agentId.',
        workspaceHasNoProjectFolder: (workspaceId: unknown) => `Workspace "${workspaceId}" has no project folder.`,
        thisConversationIsNoLonger: 'This conversation is no longer readable by this module.',
      },
      // src/main/module-host/module-github.ts
      moduleGithub: {
        aRouteIsAPrefixed: 'A route is a "/"-prefixed GitHub REST path such as "/repos/{owner}/{repo}".',
        aRouteMayHoldOnly: 'A route may hold only path characters and {placeholders}; put query parameters in params.',
        aRouteMayNotHold: 'A route may not hold empty, "." or ".." segments.',
        paramsMustBeAnObject: 'params must be an object.',
        theRoutesHasNoValue: (unfilled: unknown) => `The route's {${unfilled}} has no value in params.`,
        aRoutePlaceholderIsWritten: 'A route placeholder is written {name}.',
        aRouteParameterMayNot: 'A route parameter may not be "." or "..".',
        parameterMustBeAString: (name: unknown) => `Parameter "${name}" must be a string, number or boolean.`,
      },
      // src/main/module-host/module-secrets.ts
      moduleSecrets: {
        moduleIdIsNotA: (moduleId: unknown) => `Module id "${moduleId}" is not a valid id.`,
        secretNeedsAStringValue: (name: unknown) => `Secret "${name}" needs a string value.`,
        secretNeedsANonEmpty: (name: unknown, limit: unknown) =>
          `Secret "${name}" needs a non-empty value of at most ${limit} characters without line breaks or control characters.`,
        fetchWithSecretNeedsAnInitWith: 'fetchWithSecret needs an init with a placement.',
        methodIsNotOneFetchWithSecret: (method: unknown) => `Method "${method}" is not one fetchWithSecret sends.`,
        headersMustBeAnObject: 'headers must be an object.',
        isNotAValidHeader: (name: unknown) => `"${name}" is not a valid header name.`,
        headerNeedsAStringValue: (name: unknown) => `Header "${name}" needs a string value without line breaks.`,
        bodyMustBeAString: 'body must be a string.',
        aRequestCarriesNoBody: (method: unknown) => `A ${method} request carries no body.`,
        fetchWithSecretNeedsAPlacementHeader: 'fetchWithSecret needs a placement: { header } or { query }.',
        placementHeaderMustBeA: 'placement.header must be a valid header name.',
        placementSchemeMustBeBearer: 'placement.scheme must be "Bearer", "token", "Basic" or "".',
        placementQueryMustNameA: 'placement.query must name a query parameter.',
      },
      // src/main/module-host/module-storage.ts
      moduleStorage: {
        moduleIdIsNotUsable: (moduleId: unknown) => `Module id "${moduleId}" is not usable as a storage folder.`,
        workspaceRootMustBeAnAbsolute: 'workspaceRoot must be an absolute path (resolve it via the workspace context).',
        watchNeedsAListenerFunction: 'watch needs a listener function.',
        moduleIdIsNotUsable2: (moduleId: unknown) => `Module id "${moduleId}" is not usable as a data folder.`,
      },
    },
    modules: {
      // src/main/modules/agent-runtime-module.ts
      agentRuntimeModule: {
        terminalsAgentLaunchAndThe:
          'Terminals, agent launch, and the session runtime that every other capability builds on. Always on.',
        noOpenWorkspace: (workspaceId: unknown) => `No open workspace "${workspaceId}".`,
      },
      // src/main/modules/entry-containment.ts
      entryContainment: {
        mustResolveInsideTheModule: (field: unknown) => `${field} must resolve inside the module root.`,
        mustBeANonEmpty: (field: unknown) => `${field} must be a non-empty path.`,
        mustBeAnAbsolutePath: (field: unknown) => `${field} must be an absolute path for a module with no module root.`,
      },
      // src/main/modules/extension-approvals.ts
      extensionApprovals: {
        noBuildDogServerHereKeeps: 'No BuildDog server here keeps approvals for this data folder.',
        theApprovalCouldNotBe: 'The approval could not be saved.',
      },
      // src/main/modules/extension-content.ts
      extensionContent: {
        isNotAmongTheExtensions: (path: unknown) => `${path} is not among the extension’s verified files.`,
        isNotInsideTheExtension: (path: unknown) => `${path} is not inside the extension.`,
        isNotAFile: (path: unknown) => `${path} is not a file.`,
        isLargerThanKiB: (path: unknown, kib: unknown) => `${path} is larger than ${kib} KiB.`,
        changedAfterTheExtensionWas: (path: unknown) =>
          `${path} changed after the extension was verified, so it was not used.`,
        couldNotBeRead: (path: unknown) => `${path} could not be read.`,
        extensionMayNotRunAs: (key: unknown) => `Extension "${key}" may not run as it is now.`,
        extensionHasNoSyntax: (key: unknown, id: unknown) => `Extension "${key}" has no syntax "${id}".`,
        namesWhichIsMissingOr: (path: unknown) => `names ${path}, which is missing or too large.`,
        namesWhichIsMissingOr2: (configuration: unknown) => `names ${configuration}, which is missing or too large.`,
      },
      // src/main/modules/extension-dev-folders.ts
      extensionDevFolders: {
        isNotAnAbsolutePath: (path: unknown) =>
          `${path} is not an absolute path. Name the folder as an absolute path on the machine BuildDog runs on.`,
        isNotAFolder: (path: unknown) => `${path} is not a folder.`,
        isNotAFolderOn: (path: unknown) => `${path} is not a folder on the machine BuildDog runs on.`,
        isInsideWhichBuildDogKeeps: (path: unknown, inside: unknown) =>
          `${path} is inside ${inside}, which BuildDog keeps for itself. Develop the extension in a folder of your own.`,
      },
      // src/main/modules/extension-replacement-log.ts
      extensionReplacementLog: {
        doesNotRunInPlace: (command: unknown, action: unknown, key: unknown) =>
          `"${command}" does not run in place of BuildDog's "${action}": ${key}, installed first, replaces it. Yours runs only while that one does not.`,
        buildDogRanItsOwn: (action: unknown, method: unknown, why: unknown) =>
          `BuildDog ran its own "${action}": "${method}" ${why}.`,
      },
      // src/main/modules/extension-surface-entries.ts
      extensionSurfaceEntries: {
        itsSurfacesAreHeldBack: 'Its surfaces are held back until you approve the extension.',
        theSurfaceEntryIsMissing: (path: unknown) => `The surface entry ${path} is missing.`,
        theSurfaceEntryIsNot: (path: unknown) => `The surface entry ${path} is not among the verified files.`,
        extensionHasNo: (key: unknown, point: unknown, id: unknown) => `Extension "${key}" has no ${point} "${id}".`,
        extensionDrawsNothingNow: (key: unknown) => `Extension "${key}" draws nothing now.`,
      },
      // src/main/modules/module-lifecycle.ts
      moduleLifecycle: {
        extensionIsNotAvailableHere: (moduleId: unknown) =>
          `Extension "${moduleId}" is not available here: it is not installed, or switched off.`,
        extensionIsNotInstalled: (moduleId: unknown) => `Extension "${moduleId}" is not installed.`,
        extensionDeclaresNoSetting: (moduleId: unknown, key: unknown) =>
          `Extension "${moduleId}" declares no setting "${key}".`,
        extensionIsNotAvailableHere2: (moduleId: unknown) =>
          `Extension "${moduleId}" is not available here: it is not installed, not approved as it is now, or switched off.`,
        itHoldsNoExtensionBuildDog: 'It holds no extension BuildDog can read.',
        buildDogHoldsAtMostDevelopment: (limit: unknown) =>
          `BuildDog holds at most ${limit} development folders; remove one first.`,
        holdsNoExtensionBuildDogCan: (folder: unknown) => `${folder} holds no extension BuildDog can load.`,
        developmentFolderLoaded: (folder: unknown) => `Development folder ${folder} loaded.`,
        thatIsNotADevelopment: 'That is not a development folder registered here.',
        developmentFolderRemoved: (folder: unknown) => `Development folder ${folder} removed.`,
        removedButCouldNotForget: (folder: unknown, problems: unknown) =>
          `Removed ${folder}, but could not forget its approval (${problems}).`,
        removedButCouldNotForget2: (folder: unknown, unforgotten: unknown) =>
          `Removed ${folder}, but could not forget ${unforgotten}.`,
        thatIsNotAModule: 'That is not a module id.',
        theChoiceCouldNotBe: 'The choice could not be saved.',
        extensionDoesNotMatchThe: (moduleId: unknown) =>
          `Extension "${moduleId}" does not match the file digests extension.sig signs and cannot be approved.`,
        extensionHasAnInvalidSignature: (moduleId: unknown) =>
          `Extension "${moduleId}" has an invalid signature and cannot be approved.`,
        extensionHoldsFilesAnExtension: (moduleId: unknown) =>
          `Extension "${moduleId}" holds files an extension cannot ship, so approving it could not cover what runs. Install it again.`,
        extensionChangedSinceYouReviewed: (moduleId: unknown) =>
          `Extension "${moduleId}" changed since you reviewed it. Review what it asks for now, and approve that.`,
        extensionIsNotInstalledA: (moduleId: unknown) =>
          `Extension "${moduleId}" is not installed. A development folder is taken out with Remove, not uninstalled.`,
        removedButCouldNotForget3: (moduleId: unknown, message: unknown) =>
          `Removed "${moduleId}" but could not forget its approval: ${message}`,
        removedButCouldNotForget4: (moduleId: unknown, unforgotten: unknown) =>
          `Removed "${moduleId}" but could not forget ${unforgotten}.`,
        thatExtensionsFolderIsNot: 'That extension’s folder is not inside the extensions folder, so it was left alone.',
      },
      // src/main/modules/module-signature.ts
      moduleSignature: {
        couldNotBeRead: 'could not be read.',
      },
      // src/main/modules/scheduled-agents-switch.ts
      scheduledAgentsSwitch: {
        startAChatAgentWith: 'Start a chat agent with a prompt on a schedule.',
        startsEachScheduledAgentsChat: 'Starts each scheduled agent’s chat when its schedule comes round.',
      },
      // src/main/modules/third-party-module-view.ts
      thirdPartyModuleView: {
        itsFilesDoNotMatch: 'Its files do not match the digests extension.sig signs (tampered), so it will not run.',
        itsSignatureIsInvalidSo: 'Its signature is invalid, so it will not run.',
        itsFolderCannotBeRead:
          'Its folder cannot be read as a development folder (too many files, or unreadable), so there is nothing to approve.',
        itHoldsFilesAnExtension:
          'It holds files an extension cannot ship, so there is nothing to approve. Install it again.',
        itWaitsForYourApproval: 'It waits for your approval before it runs.',
        itHasNoWorkerNothing: 'It has no worker; nothing runs in the background.',
        itsWorkerRuns: 'Its worker runs.',
        itsWorkerStartsWhenSomething: 'Its worker starts when something uses it.',
        itsWorkerIsSwitchedOff: 'Its worker is switched off until you switch it on.',
      },
      // src/main/modules/user-module-registry.ts
      userModuleRegistry: {
        isNotAnInstallKey: (folderName: unknown) => `"${folderName}" is not an install key (<publisher>.<id>).`,
        isNotAKeyBuildDog: (folderName: unknown) =>
          `"${folderName}" is not a key BuildDog installs an extension from a folder under.`,
        mustMatchItsFolder: (id: unknown, folderName: unknown) => `"${id}" must match its folder "${folderName}".`,
        notFound: (filename: unknown) => `${filename} not found`,
        isAlreadyTheDevelopmentFolder: (key: unknown, first: unknown) =>
          `"${key}" is already the development folder ${first}; remove one of them.`,
        extensionJsonIsASymbolic: 'extension.json is a symbolic link; BuildDog reads regular files only.',
        isAnIdOnlyBuildDogs: (id: unknown) => `"${id}" is an id only BuildDog’s own catalogue installs.`,
        extensionJsonNotFound: 'extension.json not found',
        noExtensionJsonFoundIn: 'No extension.json found in the selected folder.',
        theExtensionsExtensionJsonIs: 'The extension’s extension.json is invalid.',
        aFileTheExtensionsExtension: 'A file the extension’s extension.json names is not one BuildDog can use.',
        extensionHasBeenChangedSince: (id: unknown) =>
          `Extension "${id}" has been changed since it was signed: its files do not match extension.sig.`,
        extensionHasAnInvalidSignature: (id: unknown) => `Extension "${id}" has an invalid signature.`,
        couldNotInstallExtension: (id: unknown, message: unknown) => `Could not install extension "${id}": ${message}`,
      },
    },
    // src/main/new-project.ts
    newProject: {
      noGitHubTokenIsConfigured: 'No GitHub token is configured.',
      gitHubRejectedTheSavedToken: 'GitHub rejected the saved token. Check it in Settings → Version control.',
      gitHubReturnedHTTP: (status: unknown) => `GitHub returned HTTP ${status}.`,
      gitHubReturnedAnUnexpectedResponse: 'GitHub returned an unexpected response shape.',
      couldNotReachGitHub: 'Could not reach GitHub.',
      gitHubWouldNotSayWho: (status: unknown) => `GitHub would not say who the token belongs to (HTTP ${status}).`,
      gitHubReturnedAnUnexpectedResponse2: 'GitHub returned an unexpected response.',
      gitHubDidNotCreate: (target: unknown, name: unknown, detail: unknown) =>
        `GitHub did not create ${target}/${name}: ${detail}`,
      gitHubReturnedAnUnexpectedResponse3: 'GitHub returned an unexpected response for the new repository.',
      chooseWhereToMakeThe: 'Choose where to make the project.',
      alreadyExistsInThatFolder: (name: unknown) => `${name} already exists in that folder. Choose another name.`,
      couldNotCreateTheProject: 'Could not create the project folder.',
    },
    // src/main/plugin-manifest-validate.ts
    pluginManifestValidate: {
      manifestMustBeAnObject: 'Manifest must be an object.',
      providerTypeMustBeOneOf: (types: unknown) => `providerType must be one of: ${types}.`,
      isOnlyValidOnCLI: (field: unknown) => `${field} is only valid on CLI manifests.`,
      adapterMustBeAnObject: 'adapter must be an object when present.',
      adapterKindMustBeOne: (kinds: unknown) => `adapter.kind must be one of: ${kinds}.`,
      adapterEntryMustBeA: 'adapter.entry must be a safe relative path inside the provider package.',
      adapterSha256MustBeA: 'adapter.sha256 must be a hex-encoded sha256 digest of the adapter entry.',
      adapterEntryIsOnlyValid: 'adapter.entry is only valid for trusted-executable adapters.',
      openaiCompatibleMustBeAnObject: 'openaiCompatible must be an object when present.',
      openaiCompatibleBaseUrlIsRequired: 'openaiCompatible.baseUrl is required.',
      openaiCompatibleBaseUrlMustUseHttp: 'openaiCompatible.baseUrl must use http or https.',
      openaiCompatibleBaseUrlMustBeA: 'openaiCompatible.baseUrl must be a valid URL.',
      openaiCompatibleChatCompletionsPath: 'openaiCompatible.chatCompletionsPath must be an absolute URL path.',
      openaiCompatibleModelsPathMustBeAn: 'openaiCompatible.modelsPath must be an absolute URL path.',
      signatureMustBeAnObject: 'signature must be an object when present.',
      signatureAlgorithmMustBeEd25519: 'signature.algorithm must be "ed25519".',
      signaturePublicKeyMustBeBase64: 'signature.publicKey must be base64.',
      signatureSignatureMustBeBase64: 'signature.signature must be base64.',
      modelsMustBeAnArray: 'models must be an array.',
      modelsMustContainAtLeast: 'models must contain at least one model.',
      providerModelMustBeAn: 'Provider model must be an object.',
      authMustBeAnObject: 'auth must be an object when present.',
      authTypeMustBeOne: (types: unknown) => `auth.type must be one of: ${types}.`,
      variablesMustBeAnObject: 'variables must be an object.',
      variableDeclarationMustBeAn: 'Variable declaration must be an object.',
      typeMustBeOneOf: (types: unknown) => `type must be one of: ${types}.`,
      labelMustBeAString: 'label must be a string.',
      enumVariablesRequireANon: 'enum variables require a non-empty options array.',
      enumOptionsMustBeStrings: 'enum options must be strings.',
      isRequiredAndMustBe: (path: unknown) => `${path} is required and must be a non-empty string.`,
      doesNotMatchTheRequired: (path: unknown, pattern: unknown) =>
        `${path} does not match the required pattern ${pattern}.`,
      isRequiredAndMustBe2: (key: unknown) => `${key} is required and must be a number.`,
    },
    scheduledAgents: {
      // src/main/scheduled-agents/service.ts
      service: {
        itIsWaiting: (waiting: string | undefined) => `It is waiting: ${waiting ?? 'this machine cannot run it yet'}.`,
        noScheduledAgent: (id: unknown) => `No scheduled agent "${id}".`,
        itsLastRunIsStill: 'Its last run is still working.',
        buildDogIsQuittingSoThe: 'BuildDog is quitting, so the run did not start.',
        thatScheduledAgentIsAlready: 'That scheduled agent is already starting a run.',
        pauseThemUntilATime: 'Pause them until a time, or until they are resumed.',
        thatTimeHasAlreadyPassed: 'That time has already passed.',
      },
      // src/main/scheduled-agents/runner.ts
      runner: {
        isNotAGitRepository: (folderPath: unknown) =>
          `${folderPath} is not a git repository, so the run's worktree could not be made.`,
        doesNotMakeAUsable: (base: unknown) => `"${base}" does not make a usable worktree name.`,
        theRunsWorktreeCouldNot: (message: unknown) => `The run's worktree could not be made: ${message}`,
      },
    },
    skills: {
      // src/main/skills/index.ts
      index: {
        runsHookCommands: (plugin: string, count: number) =>
          `${plugin} runs ${count} hook command${count === 1 ? '' : 's'} on your machine. Review them, then install.`,
        enterARepositoryOwnerName:
          'Enter a repository: owner/name on GitHub, or the https or ssh address of any git repository, like the one its Clone button gives.',
        isAlreadyOneOfYour: (repoName: unknown) => `${repoName} is already one of your sources.`,
        chooseAFolderToAdd: 'Choose a folder to add as a source.',
        doesNotExist: (path: unknown) => `${path} does not exist.`,
        thatIsAFileNot: 'That is a file, not a folder.',
        isAlreadyOneOfYour2: (path: unknown) => `${path} is already one of your sources.`,
        thisSourceIsPartOf: 'This source is part of BuildDog and cannot be removed.',
        thatSourceIsNotIn: 'That source is not in your list.',
        isNoLongerOnThis: (source: unknown) => `${source} is no longer on this machine.`,
        isNotAvailableInThis: (name: unknown) => `${name} is not available in this build.`,
        isNotARepositoryThat: (repo: unknown) => `${repo} is not a repository that can be read.`,
        isNotATextFile: (path: unknown) => `${path} is not a text file.`,
        openAProjectFolderTo: 'Open a project folder to install a skill into that project only.',
        thatWorkspaceFolderNoLonger: 'That workspace folder no longer exists.',
        isNotInstalled: (dirName: unknown) => `${dirName} is not installed.`,
        shipsWithBuildDogAndRefreshes: (name: unknown) => `${name} ships with BuildDog and refreshes with the app.`,
        isNotARepositoryThat2: (repo: unknown) => `${repo} is not a repository that can be re-read.`,
        thatPluginIsNotIn: 'That plugin is not in this source.',
        isHostedAtWhichThis: (name: unknown, url: unknown) =>
          `${name} is hosted at ${url}, which this app does not read from.`,
        openAWorkspaceToInstall:
          'Open a workspace to install a plugin — plugins install into a workspace, not the app.',
        declaresAnMCPServerThat: (name: unknown) =>
          `${name} declares an MCP server that runs from the plugin's own directory, which a marketplace-registry entry does not ship.`,
        isNotInARepository: (name: unknown) => `${name} is not in a repository this app can read its files from.`,
        thatPluginIsNotInstalled: 'That plugin is not installed in this workspace.',
        isNotInstalledFromThis: (mcpServerId: unknown) => `${mcpServerId} is not installed from this plugin.`,
        thatSkillIsNotIn: 'That skill is not in this source.',
        thatFileIsNotPart: 'That file is not part of this skill.',
        isNoLongerIn: (path: unknown, repo: unknown) => `${path} is no longer in ${repo}.`,
      },
      // src/main/skills/install-plugin.ts
      installPlugin: {
        hasNothingTheAgentClisCanUse: (plugin: string, detail: string) =>
          `${plugin} has nothing the agent CLIs on this machine can use. ${detail}`,
        itDeclaresNoSkills: 'It declares no skills.',
        itsPartsAreNotInstalled: (parts: string) =>
          `Its ${parts} are not installed: Claude Code loads those only from a plugin \`claude plugin install\` put in its own cache.`,
        itsPartsAreClaudeCodeFormat: (parts: string) =>
          `Its ${parts} are Claude Code-format and have no equivalent here.`,
        itsPartsHaveNoEquivalentHere: (parts: string) => `Its ${parts} have no equivalent here.`,
        commands: 'commands',
        agents: 'agents',
        hooks: 'hooks',
        lspServers: 'LSP servers',
        isNotASkillIn: (id: unknown, name: unknown) => `${id} is not a skill in ${name}.`,
        isNotAnMCPServer: (id: unknown, name: unknown) => `${id} is not an MCP server in ${name}.`,
        selectASkillOrMCP: (name: unknown) => `Select a skill or MCP server in ${name} to install.`,
        hasNotBeenReadWhole: (name: unknown, reason: unknown) =>
          `${name} has not been read whole, so it cannot be installed. ${reason}`,
        isBuiltInTheApp: (name: unknown) =>
          `${name} is built in: the app installs and updates it in every workspace it opens, so it cannot be installed from a catalogue.`,
        declaresAnMCPServerThat: (name: unknown, origin: unknown) =>
          `${name} declares an MCP server that runs from the plugin's own directory, and that directory's files could not be read from ${origin}.`,
        noSkillCouldBeCopied: 'No skill could be copied.',
        couldNotBeRead: (settingsPath: unknown, error: unknown) => `${settingsPath} could not be read: ${error}`,
        isNotAJSONObject: (settingsPath: unknown) => `${settingsPath} is not a JSON object, so it was left alone.`,
        isNotValidJSONSo: (settingsPath: unknown, error: unknown) =>
          `${settingsPath} is not valid JSON, so it was left alone: ${error}`,
        couldNotBeWritten: (settingsPath: unknown, error: unknown) => `${settingsPath} could not be written: ${error}`,
      },
      // src/main/skills/git-repo-reader.ts
      gitRepoReader: {
        isNotARepositoryAddress: (repo: unknown) => `"${repo}" is not a repository address this app can read.`,
        isNotAValidGit: (host: unknown) => `"${host}" is not a valid git host.`,
        gitTookTooLongAnd: 'git took too long and was stopped.',
        gitProducedMoreOutputThan: 'git produced more output than this reader accepts.',
        thisRepositorysFileListingIs: (maxBytes: unknown) =>
          `This repository's file listing is larger than ${maxBytes} bytes.`,
        tookTooLongAndWas: (what: unknown) => `${what} took too long and was stopped.`,
        theGitHostIsRefusing: (text: unknown) => `The git host is refusing requests for now. ${text}`,
        couldNotReachTheGit: (text: unknown) => `Could not reach the git host. ${text}`,
        failed: (what: unknown, text: unknown) => `${what} failed. ${text}`,
        isNotACommitSHA: (sha: unknown, repo: unknown) => `"${sha}" is not a commit SHA for ${repo}.`,
        doesNotSupportPartialClone: (repoHost: unknown, repo: unknown) =>
          `${repoHost} does not support partial clone, so reading ${repo} would download the whole repository.`,
        willNotServeAtA: (repoHost: unknown, repo: unknown) =>
          `${repoHost} will not serve ${repo} at a commit no branch or tag points at.`,
        doesNotSupportPartialClone2: (host: unknown, repo: unknown) =>
          `${host} does not support partial clone, so reading ${repo} would download the whole repository.`,
        doesNotContainTheCommit: (repo: unknown, sha: unknown) => `${repo} does not contain the commit ${sha}.`,
        listsMoreThanFilesWhich: (repo: unknown, maxEntries: unknown) =>
          `${repo} lists more than ${maxEntries} files, which is too large to scan.`,
        isNotAValidRef: (ref: unknown, repo: unknown) => `"${ref}" is not a valid ref for ${repo}.`,
        hasNoDefaultBranchTo: (repo: unknown) => `${repo} has no default branch to read.`,
        hasNoBranchOrTag: (repo: unknown, wanted: unknown) => `${repo} has no branch or tag named "${wanted}".`,
        isNotAPathIn: (path: unknown, repo: unknown) => `"${path}" is not a path in ${repo}.`,
        failedGitAnswered: (what: unknown, line: unknown) => `${what} failed. git answered "${line}".`,
        inIsANotA: (path: unknown, repo: unknown, type: unknown) => `"${path}" in ${repo} is a ${type}, not a file.`,
        aFileInThisRepository: (maxBytes: unknown) => `A file in this repository is larger than ${maxBytes} bytes.`,
      },
      // src/main/skills/github-tree.ts
      githubTree: {
        readingARepositoryOnNeeds: (host: unknown) =>
          `Reading a repository on ${host} needs git, which is not installed on this machine. Install git and try again.`,
        gitHubDidNotReturnA: (owner: unknown, repo: unknown) => `GitHub did not return a commit for ${owner}/${repo}.`,
        gitHubDidNotReportA: (owner: unknown, repo: unknown) =>
          `GitHub did not report a default branch for ${owner}/${repo}.`,
        isTooLargeForGitHub: (owner: unknown, repo: unknown) =>
          `${owner}/${repo} is too large for GitHub to list in one request, so it cannot be scanned completely.`,
        gitHubReturnedNoFileListing: (owner: unknown, repo: unknown) =>
          `GitHub returned no file listing for ${owner}/${repo}.`,
        listsMoreThanFilesWhich: (owner: unknown, repo: unknown, maxEntries: unknown) =>
          `${owner}/${repo} lists more than ${maxEntries} files, which is too large to scan.`,
        gitHubReturnedAResponseThat: 'GitHub returned a response that could not be read as JSON.',
        couldNotReachGitHub: (reason: unknown) => `Could not reach GitHub. ${reason}`,
        skillSourceURLIsInvalid: 'Skill source URL is invalid.',
        skillSourceURLMustUse: 'Skill source URL must use HTTPS.',
        skillSourceHostIsNot: (hostname: unknown) => `Skill source host "${hostname}" is not on the allowlist.`,
      },
      // src/main/skills/install.ts
      install: {
        skillDoesNotHaveA: (id: unknown) => `Skill "${id}" does not have a usable directory name.`,
        noAgentCLIOnThis: 'No agent CLI on this machine reads workspace skills.',
        skillListsNoFilesTo: (id: unknown) => `Skill "${id}" lists no files to install.`,
        skillContainsMoreThanFiles: (id: unknown, maxFiles: unknown) =>
          `Skill "${id}" contains more than ${maxFiles} files.`,
        skillResolvesOutsideTheWorkspace: (id: unknown) => `Skill "${id}" resolves outside the workspace.`,
        skillContainsAFilePath: (id: unknown, path: unknown) =>
          `Skill "${id}" contains a file path that escapes its own directory: ${path}`,
        skillWasNotInstalledIs: (id: unknown, path: unknown) =>
          `Skill "${id}" was not installed: ${path} is reached through a linked folder.`,
        wasInstalledFromAnotherSource: (path: unknown, id: unknown) =>
          `${path} was installed from another source, so "${id}" was not installed. Remove that folder first.`,
        skillIsLargerThanBytes: (id: unknown, maxTotalBytes: unknown) =>
          `Skill "${id}" is larger than ${maxTotalBytes} bytes.`,
        isReachedThroughALinked: (path: unknown) => `${path} is reached through a linked folder.`,
        containsNoFilesToInstall: (dirName: unknown) => `${dirName} contains no files to install.`,
        isNotASkillDirectory: (dirName: unknown) => `"${dirName}" is not a skill directory name.`,
      },
      // src/main/skills/local-source.ts
      localSource: {
        isALinkOutOf: (path: unknown, root: unknown) => `${path} is a link out of ${root}.`,
      },
      // src/main/skills/plugin-directory.ts
      pluginDirectory: {
        pluginDoesNotHaveA: (pluginId: unknown) => `Plugin "${pluginId}" does not have a usable directory name.`,
        pluginResolvesOutsideTheWorkspaces: (pluginId: unknown) =>
          `Plugin "${pluginId}" resolves outside the workspace's store.`,
        pluginListsNoFilesTo: (pluginId: unknown) => `Plugin "${pluginId}" lists no files to install.`,
        pluginContainsMoreThanFiles: (pluginId: unknown, maxFiles: unknown) =>
          `Plugin "${pluginId}" contains more than ${maxFiles} files.`,
        pluginContainsAFilePath: (pluginId: unknown, path: unknown) =>
          `Plugin "${pluginId}" contains a file path that escapes its own directory: ${path}`,
        alreadyHoldsFromAnotherSource: (destination: unknown, standingPluginId: unknown, pluginId: unknown) =>
          `${destination} already holds ${standingPluginId} from another source, so ${pluginId} was not installed. Remove that plugin first.`,
        alreadyExistsAndWasNot: (destination: unknown, pluginId: unknown) =>
          `${destination} already exists and was not written by BuildDog, so ${pluginId} was not installed.`,
        pluginIsLargerThanBytes: (pluginId: unknown, maxTotalBytes: unknown) =>
          `Plugin "${pluginId}" is larger than ${maxTotalBytes} bytes.`,
        isNotAPluginDirectory: (pluginId: unknown) => `"${pluginId}" is not a plugin directory name.`,
      },
      // src/main/skills/source-updates.ts
      sourceUpdates: {
        isNotARepositoryThat: (repo: unknown) => `${repo} is not a repository that can be checked.`,
      },
      // src/main/skills/studio-plugin.ts
      studioPlugin: {
        theBuildDogPluginIsMissing: (manifestPath: unknown) =>
          `The BuildDog plugin is missing from this build (${manifestPath}).`,
        theBuildDogPluginManifestNames: (name: unknown, pluginId: unknown) =>
          `The BuildDog plugin manifest names "${name}"; it must name "${pluginId}".`,
        theBuildDogPluginManifestDeclares: 'The BuildDog plugin manifest declares no version.',
        theBuildDogPluginCouldNot: (error: unknown) => `The BuildDog plugin could not be written: ${error}`,
        workspaceRootIsRequired: 'Workspace root is required.',
        thatWorkspaceFolderNoLonger: 'That workspace folder no longer exists.',
        theAgentStateReporterIs: 'The agent-state reporter is missing from this build.',
        theAgentStateReporterCould: (error: unknown) => `The agent-state reporter could not be copied: ${error}`,
        couldNotBeRead: (path: unknown, error: unknown) => `${path} could not be read: ${error}`,
        isNotAJSONObject: (path: unknown) => `${path} is not a JSON object, so it was left alone.`,
        isNotValidJSONSo: (path: unknown, error: unknown) =>
          `${path} is not valid JSON, so it was left alone: ${error}`,
        couldNotBeWritten: (path: unknown, error: unknown) => `${path} could not be written: ${error}`,
        theBuildDogPluginManifestIsNotValidJSON: (error: unknown) =>
          `The BuildDog plugin manifest is not valid JSON: ${error}`,
        theBuildDogPluginManifestIsNotAJSONObject: 'The BuildDog plugin manifest is not a JSON object.',
      },
    },
    // src/main/conversation-sign-in.ts
    conversationSignIn: {
      couldNotReachToSignIn: (hostId: string) =>
        `Couldn't reach ${hostId.replace(/^wsl:/u, 'WSL: ')} to sign in there.`,
      thisProviderHasNoSign: 'This provider has no sign-in to run.',
      cLIIsNotInstalledInstall: (name: unknown) =>
        `${name} CLI is not installed. Install it (or set a command override in Settings) to sign in.`,
    },
    designSystem: {
      // src/main/design-system/bundle-lint-run.ts
      bundleLintRun: {
        lintCouldNotRun: (exitCode: number | null | undefined, output: string) =>
          `The design-system lint could not run (exit ${exitCode ?? 'none'}): ${output || 'no output'}`,
        theBundleIsMissingIts:
          'The bundle is missing its lint script (scripts/lint.mjs); it is not a complete design-system bundle.',
      },
      // src/main/design-system/attach.ts
      attach: {
        notAFolder: (path: unknown) => `Not a folder: ${path}`,
        theFolderIsNotA: (manifest: unknown, reason: unknown) =>
          `The folder is not a design-system bundle (${manifest} is missing or invalid): ${reason}`,
        theBundleContainsASymlink: (escapingLink: unknown) =>
          `The bundle contains a symlink that points outside the bundle (${escapingLink}). Attach refuses bundles with escaping symlinks — nothing was copied.`,
        theTargetWorkspaceFolderDoes: (workspaceRoot: unknown) =>
          `The target workspace folder does not exist: ${workspaceRoot}`,
        alreadyExistsInThisProject: (folder: unknown) =>
          `${folder}/ already exists in this project. Attach never overwrites or merges — move it aside first if you want to replace it.`,
        couldNotStampAttachProvenance: (reason: unknown) => `Could not stamp attach provenance: ${reason}`,
        appearedInThisProjectWhile: (folder: unknown) =>
          `${folder}/ appeared in this project while attaching. Attach never overwrites or merges.`,
        couldNotCopyTheBundle: (reason: unknown) => `Could not copy the bundle into the project: ${reason}`,
        theAttachedCopyFailedRead: (reason: unknown) => `The attached copy failed read-back verification: ${reason}`,
        theWorkspaceFolderDoesNot: (workspaceRoot: unknown) => `The workspace folder does not exist: ${workspaceRoot}`,
        couldNotRemove: (folder: unknown, reason: unknown) => `Could not remove ${folder}/: ${reason}`,
      },
      // src/main/design-system/bundle-read.ts
      bundleRead: {
        theManifestIsALink: 'The manifest is a link out of the bundle.',
      },
      // src/main/design-system/bundle-scaffold.ts
      bundleScaffold: {
        noWorkspaceRootProvided: 'No workspace root provided.',
        designSystemTemplateMissingLooked: (file: unknown, templatesDir: unknown) =>
          `Design-system template missing: ${file} (looked in ${templatesDir})`,
        designSystemScriptTemplatesMissing: (scriptsDir: unknown) =>
          `Design-system script templates missing (looked in ${scriptsDir})`,
        couldNotScaffoldTheDesign: (reason: unknown) => `Could not scaffold the design-system bundle: ${reason}`,
        noFolderChosen: 'No folder chosen.',
        aDesignSystemNeedsA: 'A design system needs a name.',
        scaffoldFailed: 'scaffold failed',
        thatFolderIsNotA: (sourceDir: unknown) => `That folder is not a design system: ${sourceDir}`,
        couldNotCreateTheDesign: (reason: unknown) => `Could not create the design system: ${reason}`,
      },
      // src/main/design-system/library-registry.ts
      libraryRegistry: {
        thatFolderIsNoLonger: (path: unknown) => `That folder is no longer there: ${path}`,
        couldNotOpen: (path: unknown) => `Could not open ${path}`,
        thatFolderHasNoSo: (manifest: unknown) => `That folder has no ${manifest}, so it is not a design system.`,
        couldNotReadIn: (manifest: unknown, path: unknown) => `Could not read ${manifest} in ${path}`,
        noDesignSystemIsRegistered: (id: unknown) => `No design system is registered under ${id}.`,
        couldNotRead: (path: unknown) => `Could not read ${path}.`,
        noFolderProvided: 'No folder provided.',
        couldNotRead2: (folderPath: unknown) => `Could not read ${folderPath}.`,
      },
    },
    // src/main/plugin-registry.ts
    pluginRegistry: {
      couldNotReadPluginJson: (err: unknown) => `Could not read plugin.json: ${err}`,
      pluginIdDoesNotMatch: (id: unknown, entry: unknown) =>
        `Plugin id "${id}" does not match its containing directory "${entry}".`,
      pluginJsonIsNotValid: (err: unknown) => `plugin.json is not valid JSON: ${err}`,
    },
    // src/main/plugin-render.ts
    pluginRender: {
      noFlag: 'No flag',
    },
    environments: {
      container: {
        // src/main/environments/container/container-image.ts
        containerImage: {
          couldNotTellWhetherSetUp: (agents: string[]) =>
            `BuildDog could not tell whether ${agents.join(', ')} ${agents.length === 1 ? 'is' : 'are'} set up on this computer, so it cannot work out a container's image. Try again in a moment.`,
        },
        // src/main/environments/container/container-machines.ts
        containerMachines: {
          notMadeAgainOn: (label: string, where: string, said: string) =>
            `${label} was not made again on ${where}: ${said || 'Docker said nothing.'} Its repositories and logins are kept on their volumes; Rebuild again once Docker answers.`,
          gitCloneDidNotWork: (said: string) => `git clone did not work: ${said || 'it said nothing.'}`,
          giveTheContainerAName: 'Give the container a name.',
          isAlreadyOneOfYour: (label: unknown) =>
            `${label} is already one of your machines. Give the container another name.`,
          isNotARepositoryAddress: (address: unknown) =>
            `${address} is not a repository address. Use https://…, git@host:owner/repo, or owner/repo for GitHub.`,
          dockerOnDidNotAnswer: (where: unknown) =>
            `Docker on ${where} did not answer in time. The container may have been started; it is listed in Settings › Machines, where it can be deleted.`,
          theContainerDidNotStart: (where: unknown, said: unknown) =>
            `The container did not start on ${where}: ${said}`,
          thatContainerIsNoLonger: 'That container is no longer one of your machines.',
          onIsNotAContainer: (name: unknown, where: unknown) =>
            `${name} on ${where} is not a container BuildDog made, so it was left alone.`,
          theNewImageIsNot: (where: unknown, label: unknown) =>
            `The new image is not on ${where}, so ${label} was left as it is.`,
          rebuildAgainToRetry: (unprepared: unknown) => `${unprepared} Rebuild again to retry.`,
          isAlreadyThereInThe: (folder: unknown) => `${folder} is already there in the container.`,
          theCloneDidNotFinish: 'The clone did not finish in time.',
          buildDogCouldNotLookInside: (where: unknown, said: string) =>
            `BuildDog could not look inside the container on ${where}${said ? `: ${said}` : '.'}`,
        },
        // src/main/environments/container/container-scripts.ts
        containerScripts: {
          notADockerContextName: (context: unknown) => `Not a Docker context name: ${context}`,
          isNotAContainerBuildDog: (name: unknown) => `${name} is not a container BuildDog made, so it was left alone.`,
          dockerIsNotRunningOn: (where: unknown, name: unknown, after: unknown) =>
            `Docker is not running on ${where}, so ${name} is still there. ${after}`,
          didNotAnswerInTime: (where: unknown, name: unknown, after: unknown) =>
            `${where} did not answer in time, so ${name} is still there. ${after}`,
          couldNotBeRemovedOn: (name: unknown, where: unknown, said: string | undefined, after: unknown) =>
            `${name} could not be removed on ${where}${said ? `: ${said}` : '.'} ${after}`,
          deleteItAgainOnceDocker: 'Delete it again once Docker answers there, or forget only its record.',
        },
      },
      ssh: {
        // src/main/environments/ssh/relay-client.ts
        relayClient: {
          relayEndedBeforeReady: (output: string) => `The relay ended before it was ready. ${output}`,
          theRelaySaidItWas: 'The relay said it was ready in words this app does not read.',
          theRelayDidNotSay: 'The relay did not say it was ready in time.',
        },
        // src/main/environments/ssh/ssh-environments.ts
        sshEnvironments: {
          machineIsNotConnected: (label: string | undefined) => `${label ?? 'That SSH machine'} is not connected.`,
          hasContainersBuildDogMade: (label: string, containers: string[]) =>
            `${label} has ${containers.length === 1 ? 'a container' : `${containers.length} containers`} BuildDog made (${containers.join(', ')}). Delete ${containers.length === 1 ? 'it' : 'them'} first, or forget only ${containers.length === 1 ? 'its record' : 'their records'} if ${label} is gone.`,
          thatSSHMachineIsNo: 'That SSH machine is no longer saved in Settings › Machines.',
          itsMakingWasCutShort: 'Its making was cut short. Delete it, and make it again.',
          notConnected: 'Not connected',
          isAlreadyOneOfYour: (destination: unknown) => `${destination} is already one of your machines.`,
          thatSSHMachineIsNo2: 'That SSH machine is no longer saved.',
          theInstallDirectoryMustBe:
            'The install directory must be an absolute path of plain characters (no spaces or quotes).',
          isNotConnectedConnectIt: (label: unknown) => `${label} is not connected. Connect it in Settings › Machines.`,
          isNotConnected: (label: unknown) => `${label} is not connected.`,
          theBuildDogServerOnIs: (label: unknown) =>
            `The BuildDog server on ${label} is older than this app. Update it in Settings › Machines.`,
          didNotGiveThisWindow: (label: unknown, reason: unknown) =>
            `${label} did not give this window a ticket: ${reason}`,
          thisChatHasNoCLI: 'This chat has no CLI to sign in.',
          theBuildDogServerOnCannot: (label: unknown, over: unknown) =>
            `The BuildDog server on ${label} cannot sign a CLI in this way. ${over}`,
          theConnectionToWasLost: (label: unknown, reason: string) =>
            `The connection to ${label} was lost during sign-in${reason ? ` (${reason})` : ''}.`,
          signInToOn: (name: unknown, label: unknown) => `Sign in to ${name} on ${label}.`,
          signInCancelled: 'Sign-in cancelled.',
          noCodeWasPastedSo: 'No code was pasted, so sign-in stopped.',
          thatCodeCouldNotBe: 'That code could not be sent to the sign-in. Try signing in again.',
        },
        // src/main/environments/ssh/ssh-environment.ts
        sshEnvironment: {
          minutesAgo: (minutes: number) =>
            minutes <= 0 ? 'just now' : minutes === 1 ? '1 min ago' : `${minutes} min ago`,
          didNotFinishConnectingIn: (label: string, minutes: number, seconds: number) =>
            `${label} did not finish connecting in ${minutes >= 2 ? `${minutes} minutes` : minutes === 1 ? 'a minute' : `${seconds} seconds`}; see its diagnostics.`,
          disconnectedFrom: (label: string, lastReached: string | null, reason: string) =>
            `Disconnected from ${label}${lastReached ? ` — last reached ${lastReached}` : ''}. ${reason}`,
          notAnsweringKeepsTrying: (notAnswering: string) => `${notAnswering} BuildDog keeps trying.`,
          reconnectingTo: (label: string, lastReached: string | null) =>
            lastReached !== null
              ? `Reconnecting to ${label} — last reached ${lastReached}`
              : `Reconnecting to ${label}…`,
          couldNotReadSetupLoginPrinted: (label: string, printed: string) =>
            `BuildDog couldn't read ${label}'s setup${printed ? ` (its login printed: ${printed})` : ''}.`,
          theProbe: 'the probe',
          theInstall: 'the install',
          theStop: 'the stop',
          notConnected: 'Not connected',
          wasDisconnectedInSettingsMachines: (label: unknown) =>
            `${label} was disconnected in Settings › Machines. Connect it there to use it again.`,
          needsYouToSignIn: (label: unknown) => `${label} needs you to sign in.`,
          connectingTo: (label: unknown) => `Connecting to ${label}…`,
          thisAttemptWasGivenUp: 'This attempt was given up on.',
          stillNeedsAnInstallAfter: (label: unknown) =>
            `${label} still needs an install after two; see its diagnostics.`,
          updatingTheBuildDogServerOn: (label: unknown) => `Updating the BuildDog server on ${label}…`,
          updatingTheBuildDogServerOn2: (label: unknown, from: unknown, version: unknown) =>
            `Updating the BuildDog server on ${label} from ${from} to ${version}…`,
          startingTheBuildDogServerOn: (label: unknown) => `Starting the BuildDog server on ${label}…`,
          buildDogCouldntReadSSetup: (label: unknown) => `BuildDog couldn't read ${label}'s setup.`,
          checking: (label: unknown) => `Checking ${label}…`,
          installingBuildDogServerOnMB: (version: unknown, label: unknown, megabytes: unknown) =>
            `Installing BuildDog server ${version} on ${label} (${megabytes} MB)…`,
          updatingTheBuildDogServerOn3: (label: unknown) => `Updating the BuildDog server on ${label} failed.`,
          theBuildDogServerOnDid: (label: unknown) => `The BuildDog server on ${label} did not start.`,
          theBuildDogServerOnCould: (label: unknown, reason: unknown) =>
            `The BuildDog server on ${label} could not be reached (${reason}).`,
          noBuildDogServerIsRunning: (label: unknown) =>
            `No BuildDog server is running on ${label} after it was started; see its log there.`,
          theBuildDogServerOnDid2: (label: unknown) => `The BuildDog server on ${label} did not answer.`,
          connected: 'Connected',
          theBuildDogServerOnWas: (label: unknown) => `The BuildDog server on ${label} was stopped.`,
          stoppingTheBuildDogServerOn: (label: unknown) => `Stopping the BuildDog server on ${label}…`,
          theBuildDogServerForThis: (otherHost: unknown, label: unknown) =>
            `The BuildDog server for this home runs on ${otherHost}, not ${label}, so it can only be stopped there.`,
          theBuildDogServerOnWas2: (label: unknown) =>
            `The BuildDog server on ${label} was started outside this app, so this app leaves it running.`,
          theBuildDogServerOnIs: (label: unknown) => `The BuildDog server on ${label} is stopped.`,
        },
        // src/main/environments/ssh/ssh-session.ts
        sshSession: {
          theRemoteAskedForADecision: 'the remote asked for a decision',
          theSessionEndedBefore: (what: unknown) => `The session ended before ${what}.`,
          timedOutWaitingFor: (what: unknown) => `Timed out waiting for ${what}.`,
          theSessionEndedBeforeThe: 'The session ended before the relay started.',
          theRelayDidNotStart: 'The relay did not start in time.',
        },
        // src/main/environments/ssh/desktop-ssh.ts
        desktopSsh: {
          buildDogCouldNotTellWhich: (reason: unknown) =>
            `BuildDog could not tell which agents are set up on this computer (${reason}), so it cannot work out a container's image. Try again in a moment.`,
          buildDogServerIsRestarting: 'BuildDog server is restarting.',
        },
        // src/main/environments/ssh/pane-forward.ts
        paneForward: {
          thePaneForwardDidNot: 'The pane forward did not bind loopback.',
          browserTrafficForIsTurned: (label: unknown) => `Browser traffic for ${label} is turned off.`,
          isReconnectingThisTabsNetwork: (label: unknown) =>
            `${label} is reconnecting. This tab's network goes through it.`,
          theConnectionTimedOut: 'The connection timed out.',
        },
        // src/main/environments/ssh/pane-partitions.ts
        panePartitions: {
          isReconnectingThisTabsNetwork: (label: unknown) =>
            `${label} is reconnecting. This tab's network goes through it.`,
        },
        // src/main/environments/ssh/ssh-command.ts
        sshCommand: {
          typeAnSSHHostOr: 'Type an SSH host or an alias from your SSH config.',
          buildDogCouldntRunSshIs: (message: unknown) =>
            `BuildDog couldn't run ssh (${message}). Is OpenSSH installed?`,
          isntInYourSSHConfig: (display: unknown, said: string) =>
            `${display} isn't in your SSH config and isn't a host name${said ? ` (${said})` : ''}.`,
          isntAKnownHostYet: (label: unknown) => `${label} isn't a known host yet. Connect to check its fingerprint.`,
          sHostKeyWasNot: (label: unknown) => `${label}'s host key was not trusted, so BuildDog did not connect.`,
          needsYouToSignIn: (label: unknown) => `${label} needs you to sign in.`,
          turnedTheSignInDown: (label: unknown, methods: unknown) =>
            `${label} turned the sign-in down (it accepts: ${methods}). Check the user name and that your key or password is the right one.`,
          theJumpHostOnThe: (label: unknown, last: unknown) =>
            `The jump host on the way to ${label} did not let BuildDog through: ${last}`,
          sAddressCouldNotBe: (label: unknown) =>
            `${label}'s address could not be found. Check the host name, or your network or VPN.`,
          refusedTheConnectionIsSSH: (label: unknown) =>
            `${label} refused the connection. Is SSH running there, on that port?`,
          didNotAnswerInTime: (label: unknown) =>
            `${label} did not answer in time. It may be off, asleep, or behind a network you are not on.`,
          cantBeReachedFromThis: (label: unknown) => `${label} can't be reached from this network.`,
          sSSHConfigRunsA: (label: unknown) =>
            `${label}'s SSH config runs a command of its own (RemoteCommand) that BuildDog could not turn off.`,
          doesNotAllowForwardingTo: (label: unknown) =>
            `${label} does not allow forwarding to a socket (AllowStreamLocalForwarding).`,
          theConnectionToWasLost: (label: unknown) => `The connection to ${label} was lost.`,
          buildDogCouldNotReach: (label: unknown, said: string) =>
            `BuildDog could not reach ${label}${said ? `: ${said}` : '.'}`,
        },
        // src/main/environments/ssh/ssh-connect-script.ts
        sshConnectScript: {
          buildDogCouldntReadSSetup: (label: unknown) => `BuildDog couldn't read ${label}'s setup.`,
          cantRunHereRunsWindows: (label: unknown) =>
            `Can't run here: ${label} runs Windows. BuildDog servers run on Linux and macOS; on a Windows PC, use WSL.`,
          cantRunHereRunsAnd: (label: unknown, os: unknown) =>
            `Can't run here: ${label} runs ${os}, and BuildDog servers run on Linux and macOS.`,
          cantRunHereIsA: (label: unknown, machine: unknown) =>
            `Can't run here: ${label} is a ${machine} machine, and BuildDog runs on x64 and arm64.`,
          cantRunHereUsesMusl: (label: unknown) =>
            `Can't run here: ${label} uses musl (as Alpine does), and BuildDog's runtime needs glibc. Use a glibc distribution.`,
          cantRunHereHasGlibc: (label: unknown, major: unknown, minor: unknown, floor: unknown) =>
            `Can't run here: ${label} has glibc ${major}.${minor}, and BuildDog's runtime needs ${floor} or later.`,
          cantInstallOnIsNot: (label: unknown, folder: unknown) =>
            `Can't install on ${label}: ${folder} is not writable by you.`,
          cantRunProgramsFromOn: (installDir: unknown, label: unknown) =>
            `Can't run programs from ${installDir} on ${label} (it is mounted noexec). Choose a directory on another mount.`,
          cantRunProgramsFromYour: (label: unknown) =>
            `Can't run programs from your home on ${label} (it is mounted noexec). Choose an install directory on another mount in this machine's settings.`,
          aBuildDogServerIsAlready: (otherHost: unknown) =>
            `A BuildDog server is already running for this home on ${otherHost}. One server serves one home.`,
          runsABuildDogServerThat: (label: unknown) =>
            `${label} runs a BuildDog server that was started another way, and this app can only reach one a desktop started. Stop it on ${label} to let BuildDog start its own.`,
          runsBuildDogServerWhichNeeds: (label: unknown, version: unknown, appVersion: unknown) =>
            `${label} runs BuildDog server ${version}, which needs a newer BuildDog than this app (${appVersion}). Update this app to use it.`,
          runsABuildDogServerWhose: (label: unknown, version: unknown, appVersion: unknown) =>
            `${label} runs a BuildDog server whose version (${version}) this app (${appVersion}) cannot compare with its own, so BuildDog left it alone.`,
          runsBuildDogServerThisApp: (label: unknown, version: unknown, appVersion: unknown) =>
            `${label} runs BuildDog server ${version}; this app is ${appVersion}. Update this app to use it.`,
          runsBuildDogServerStartedOutside: (label: unknown, version: unknown, appVersion: unknown) =>
            `${label} runs BuildDog server ${version}, started outside this app, which this app (${appVersion}) cannot use. Update it to connect.`,
        },
        // src/main/environments/ssh/ssh-install.ts
        sshInstall: {
          theArchiveHasNo: (wanted: unknown) => `The archive has no ${wanted}.`,
        },
      },
      // src/main/environments/desktop-environments.ts
      desktopEnvironments: {
        alwaysAvailable: 'Always available',
      },
      // src/main/environments/environment-client.ts
      environmentClient: {
        thatMachineCannotBeReached: 'That machine cannot be reached from this computer.',
      },
      // src/main/environments/environment-route.ts
      environmentRoute: {
        thisMachinesRouteHasBeen: 'This machine’s route has been closed.',
      },
    },
    // src/main/projectless-chat-folders.ts
    projectlessChatFolders: {
      couldNotMakeAFolder: 'Could not make a folder for the chat.',
    },
    providers: {
      // src/main/providers/claude-agent-provider.ts
      claudeAgentProvider: {
        theAgentStoppedWhenIts: 'The agent stopped when its Claude Code process ended.',
        theConversationWasClosedBefore: 'The conversation was closed before Claude Code started.',
        conversationTurnIsNotActive: 'Conversation turn is not active.',
        theAgentHasAQuestion: 'The agent has a question.',
        theAgentProposedAPlan: 'The agent proposed a plan.',
        theUserDismissedTheQuestion: 'The user dismissed the question without answering.',
        theUserRejectedThisPlan: 'The user rejected this plan. Revise it and keep planning.',
        theUserDeniedThisTool: 'The user denied this tool use in BuildDog.',
        claudeCodeCouldNotBe: 'Claude Code could not be started.',
        conversationSessionIsNotRegistered: 'Conversation session is not registered with the Claude provider.',
        theAgentIsNotWorking: 'The agent is not working on that turn any more.',
        claudeCodeStoppedWhileThis:
          'Claude Code stopped while this was waiting for an answer. Send a message to carry on.',
        claudeCodeIsNotRunning: 'Claude Code is not running for this chat.',
        thisClaudeCodeCannotSign: 'This Claude Code cannot sign in to MCP servers from here. Run /mcp in its terminal.',
        claudeCodeRefusedThat: 'Claude Code refused that.',
        stopTheRunningTurnBefore: 'Stop the running turn before editing an earlier message.',
        claudeCodeDidNotRecord: 'Claude Code did not record where this conversation stood before that message.',
        stopTheRunningTurnBefore2: 'Stop the running turn before handing the chat off.',
        workThisChatStartedIs: 'Work this chat started is still running. Hand the chat off once it has finished.',
        claudeCodeDidNotRecord2:
          'Claude Code did not record where this conversation stood at that point, so it cannot be forked there.',
        conversationSessionIsInvalid: 'Conversation session is invalid.',
        claudeCodeGaveNoAnswer: 'Claude Code gave no answer to that.',
        claudeCodeStoppedBeforeIt: 'Claude Code stopped before it answered.',
        claudeCodeCouldNotRead: (message: unknown) => `Claude Code could not read its context window: ${message}`,
        claudeCodeDidNotReport: 'Claude Code did not report context usage in time.',
        claudeCodesReadingOfIts: 'Claude Code’s reading of its window was not one.',
        attachedSkillIsInvalid: (id: unknown) => `Attached skill ${id} is invalid.`,
        attachedSkillIsReachedThrough: (id: unknown) => `Attached skill ${id} is reached through a linked folder.`,
        claudeCodeCLIIsNot:
          'Claude Code CLI is not installed. Install it (or set a command override in Settings) to use Claude conversation agents.',
        claudeCodeCouldNotGo:
          'Claude Code could not go back to that earlier message because its session no longer has it, so this message was not answered. Send it again to continue from the latest point of the conversation; the agent will still remember the messages after the one you edited.',
      },
      // src/main/providers/cli-child-process.ts
      cliChildProcess: {
        cannotStartSafelyAnArgument: (command: unknown) =>
          `Cannot start ${command} safely: an argument contains a quote, percent sign or line break.`,
      },
      // src/main/providers/codex-config-failure.ts
      codexConfigFailure: {
        tOMLParseError: 'TOML parse error',
      },
      // src/main/providers/codex-conversation-provider.ts
      codexConversationProvider: {
        allowToContinue: (app: unknown) => `Allow ${app} to continue?`,
        applyTheProposedFileChanges: 'Apply the proposed file changes?',
        codexCouldNotListIts: 'Codex could not list its skills.',
        codexConversationWasClosed: 'Codex conversation was closed.',
        codexIsNotLoggedIn: 'Codex is not logged in. Run codex login in a terminal, then retry.',
        codexDidNotReturnA: 'Codex did not return a conversation identity.',
        codexConversationIsNotActive: 'Codex conversation is not active.',
        codexIsAlreadyRunningA: 'Codex is already running a turn.',
        thisCodexConnectionDoesNot: 'This Codex connection does not support plan mode.',
        thisCodexApprovalIsNo: 'This Codex approval is no longer pending.',
        codexIsNotRunningFor: 'Codex is not running for this chat.',
        codexSwitchesItsMCPServers: 'Codex switches its MCP servers on and off in its config.toml.',
        codexRefusedThat: 'Codex refused that.',
        codexCLIIsNotInstalled: 'Codex CLI is not installed. Install it or configure its command in Settings.',
        codexCannotBeGivenThe: (server: unknown, id: unknown) =>
          `Codex cannot be given the MCP server "${server}": its id "${id}" is not a Codex config key.`,
      },
      // src/main/providers/codex-json-rpc.ts
      codexJsonRpc: {
        codexConnectionIsClosed: 'Codex connection is closed.',
        codexCouldNotBeStarted: (command: unknown, message: unknown) =>
          `Codex could not be started from ${command}: ${message}`,
        codexRequestFailed: 'Codex request failed.',
        codexEventHandlingFailed: 'Codex event handling failed.',
        codexProtocolFrameExceedsThe: 'Codex protocol frame exceeds the size limit.',
        codexTimedOut: (method: unknown) => `Codex ${method} timed out.`,
        codexConnectionClosed: 'Codex connection closed.',
      },
      // src/main/providers/openai-compatible-provider.ts
      openaiCompatibleProvider: {
        openAICompatibleProviderConfigIs: 'OpenAI-compatible provider config is missing.',
        providerEndpointMustUseHttp: 'Provider endpoint must use http or https.',
        providerEndpointIsNotOn: (path: unknown, baseUrl: unknown) => `Provider endpoint ${path} is not on ${baseUrl}.`,
        conversationProviderIsNotInstalled: 'Conversation provider is not installed.',
        providerDoesNotExposeA: 'Provider does not expose a model catalog.',
        providerModelsEndpointURLIs: 'Provider models endpoint URL is invalid.',
        modelCatalogRequestFailed: (status: unknown) => `Model catalog request failed (${status}).`,
        providerReturnedAMalformedModel: 'Provider returned a malformed model catalog.',
        modelCatalogEndpointCouldNot: 'Model catalog endpoint could not be reached.',
      },
    },
    // src/main/pull-request-create.ts
    pullRequestCreate: {
      thisFolderIsNotA: 'This folder is not a checkout on a branch.',
      aNeedsATitle: (noun: unknown) => `A ${noun} needs a title.`,
      thisCheckoutHasNoBranch: (noun: unknown) => `This checkout has no branch and remote to open a ${noun} from.`,
      sOnThisForgeCannot: (noun: unknown) => `${noun}s on this forge cannot be opened from here yet.`,
      theGitHubCLIGhIs: 'The GitHub CLI (gh) is not installed. Install it and run `gh auth login`.',
      ghDidNotAnswerIn: 'gh did not answer in time.',
      ghExited: (code: unknown) => `gh exited ${code}.`,
    },
    // src/main/quit-confirmation-electron.ts
    quitConfirmationElectron: {
      quit: (productName: unknown) => `Quit ${productName}?`,
      dontAskAgain: "Don't ask again",
    },
    // src/main/quit-confirmation-store.ts
    quitConfirmationStore: {
      quitConfirmationSettingNotPersisted: 'Quit confirmation setting not persisted',
      theAskBeforeQuittingSetting:
        'The "Ask before quitting" setting could not be written to disk; it applies for this session but will not survive a restart.',
    },
    // src/main/ripgrep-binary.ts
    ripgrepBinary: {
      searchCantRunRipgrepIsnt: (platform: unknown, arch: unknown, error: unknown) =>
        `Search can't run: ripgrep isn't installed for ${platform}-${arch} (${error}).`,
      searchCantRunRipgrepIs: (path: unknown) => `Search can't run: ripgrep is missing from this install (${path}).`,
      searchCantRunRipgrepAt: (binaryPath: unknown, code: unknown) =>
        `Search can't run: ripgrep at ${binaryPath} could not be started (${code}).`,
    },
    scheduledMessages: {
      // src/main/scheduled-messages/scheduled-messages.ts
      scheduledMessages: {
        aQueuedMessageNeedsWords: 'A queued message needs words.',
        theChatIsNotOn: 'The chat is not on this machine any more.',
        aQueuedMessageHoldsAt: (maxLength: unknown) => `A queued message holds at most ${maxLength} characters.`,
        thisChatAlreadyHoldsAs: 'This chat already holds as many queued messages as it can.',
        aScheduledMessageNeedsWords: 'A scheduled message needs words.',
        aScheduledMessageHoldsAt: (maxLength: unknown) => `A scheduled message holds at most ${maxLength} characters.`,
        aScheduledMessageNeedsA: 'A scheduled message needs a time to go.',
        thisChatAlreadyHasAs: 'This chat already has as many scheduled messages as it can.',
      },
    },
    // src/main/secret-store.ts
    secretStore: {
      conversationProviderSecretIsNot: 'Conversation provider secret is not configured.',
      providerSecretValueIsRequired: 'Provider secret value is required.',
      couldNotStoreProviderSecret: 'Could not store provider secret.',
      providerIdIsInvalid: 'Provider id is invalid.',
      conversationProviderIsNotInstalled: 'Conversation provider is not installed.',
      conversationProviderDoesNotDeclare: 'Conversation provider does not declare a secret.',
    },
    serverSupervisor: {
      // src/main/server-supervisor/desktop-server-host.ts
      desktopServerHost: {
        buildDogServerIsNotRunning: 'BuildDog server is not running yet.',
        buildDogServerIsRestarting: 'BuildDog server is restarting.',
        noFolderToMoveTo: 'No folder to move to the Trash.',
        buildDogServerStoppedSoThis: (reason: unknown) =>
          `BuildDog server stopped, so this window cannot reach its chats. ${reason}`,
        buildDogServerIsNotRunning2: 'BuildDog server is not running yet, so this window cannot reach its chats yet.',
      },
      // src/main/server-supervisor/supervisor.ts
      supervisor: {
        theBuildDogServerExitedWith: (code: unknown) => `The BuildDog server exited with code ${code}.`,
        theBuildDogServerFailedTo: (failedBoots: unknown, lastFatal: string | null) =>
          `The BuildDog server failed to start ${failedBoots} times.${lastFatal ? ` ${lastFatal}` : ''}`,
        theBuildDogServerStoppedTimes: (crashesCount: unknown) =>
          `The BuildDog server stopped ${crashesCount} times in two minutes.`,
      },
    },
    // src/main/settled-chat-deletion.ts
    settledChatDeletion: {
      itIsGone: 'It is gone.',
      itsHistoryWasNotDeleted: (message: unknown) => `Its history was not deleted: ${message}`,
      itsHistoryFolderWasNot: (message: unknown) => `Its history folder was not deleted: ${message}`,
    },
    // src/main/settled-chat-worktrees.ts
    settledChatWorktrees: {
      itHasChangesSoThe: 'It has changes, so the pool holds it for you in Settings ▸ Worktrees.',
      anotherBuildDogIsUsingIts: 'Another BuildDog is using its pool.',
      somethingStillRunsInIt: 'Something still runs in it; the next cleanup returns it.',
    },
    // src/main/settled-chats-settings-store.ts
    settledChatsSettingsStore: {
      settledChatsSettingsNotSaved: 'Settled chats settings not saved',
      theSettledChatsSettingsCould:
        'The Settled chats settings could not be written to disk. They apply for this session but will not survive a restart.',
    },
    // src/main/cli-update-plan.ts
    cliUpdatePlan: {
      wasInstalledWithHomebrewBut: (name: unknown, product: unknown) =>
        `${name} was installed with Homebrew, but ${product} could not find the brew that installed it.`,
      cannotTellHowAtWas: (product: unknown, name: unknown, resolvedPath: unknown) =>
        `${product} cannot tell how ${name} at ${resolvedPath} was installed, so it does not update it.`,
      wasInstalledWithUpdateIt: (name: unknown, manager: unknown) =>
        `${name} was installed with ${manager}. Update it with ${manager}, the way it was installed.`,
    },
    // src/main/commit-message-draft.ts
    commitMessageDraft: {
      gitCouldNotReadThe: 'Git could not read the staged changes.',
      nothingIsStagedToCommit: 'Nothing is staged to commit.',
    },
    // src/main/companion-agent-service.ts
    companionAgentService: {
      companionAgentIsDisposed: 'Companion agent is disposed.',
      decisionMustBeOnceOr: '"decision" must be "once" or "deny".',
      noApprovalRequestIsWaiting: (requestId: unknown) =>
        `No approval request "${requestId}" is waiting on this companion.`,
      companionSessionCouldNotStart: (message: unknown) => `Companion session could not start: ${message}`,
      companionSessionIsNotSpawned: 'Companion session is not spawned.',
      toolsMustBeNoneAsk: '"tools" must be "none", "ask" or "auto".',
      companionChatMessageIsRequired: 'Companion chat message is required.',
      companionChatTurnFailed: (message: unknown) => `Companion chat turn failed: ${message}`,
      extensionCannotRunACompanion: (moduleId: unknown) =>
        `Extension "${moduleId}" cannot run a companion task with tools: 'auto' while it serves an agent's tool call that asks before acting.`,
      extensionMustBeApprovedFor: (moduleId: unknown) =>
        `Extension "${moduleId}" must be approved for "conversation:bypass" to run a companion task with tools: 'auto', which approves every tool call without asking.`,
      extensionMustBeApprovedFor2: (moduleId: unknown) =>
        `Extension "${moduleId}" must be approved for "conversation:own" to allow a tool call; without it a companion's approvals can only be denied.`,
    },
    // src/main/confined-file.ts
    confinedFile: {
      onlyFilesCanBeRead: 'Only files can be read or written here.',
      cannotCopyAFileOver: 'Cannot copy a file over itself.',
      alreadyExists: (destination: unknown) => `${destination} already exists.`,
    },
    // src/main/conversation-approval-rules.ts
    conversationApprovalRules: {
      thisRequestCanOnlyBe: 'This request can only be allowed once.',
      persistentConversationPermissionsAre: 'Persistent conversation permissions are unavailable.',
    },
    // src/main/conversation-attachment-store.ts
    conversationAttachmentStore: {
      thatAttachmentReferenceIsNot: 'That attachment reference is not valid.',
      thatAttachmentIsNotAvailable: 'That attachment is not available.',
      thatAttachmentIsNoLonger: 'That attachment is no longer on this machine.',
      thatAttachmentCouldNotBe: 'That attachment could not be read.',
    },
    // src/main/conversation-checkout-changes.ts
    conversationCheckoutChanges: {
      thatCommitIsNotOne: 'That commit is not one of this branch’s.',
      thatFileIsNotAmong: 'That file is not among these changes.',
    },
    // src/main/conversation-checkpoints.ts
    conversationCheckpoints: {
      checkpointsPausedCapturingInThis: 'Checkpoints paused: capturing in this repository keeps failing or is slow.',
      fileIsNotPartOf: 'File is not part of this turn.',
      binaryCheckpointFilesCannotBe: 'Binary checkpoint files cannot be displayed as text.',
      thereIsNoRevertTo: 'There is no revert to undo for this turn.',
      theFilesToRestoreChanged:
        'The files to restore changed since they were shown. Review the new list and confirm again.',
      cannotRemoveDirectoryDuringRevert: (path: unknown) => `Cannot remove directory ${path} during revert.`,
      turnSequenceIsInvalid: 'Turn sequence is invalid.',
      checkpointFileExceedsThe2: 'Checkpoint file exceeds the 2 MB text preview limit.',
      checkpointPathEscapesTheWork: 'Checkpoint path escapes the work tree.',
    },
    conversationCommands: {
      // src/main/conversation-commands/claude.ts
      claude: {
        claudeCodeCommandsCannotBe: 'Claude Code commands cannot be listed on a WSL machine yet.',
        claudeCodeDidNotList: (seconds: unknown) => `Claude Code did not list its commands within ${seconds} s.`,
      },
      // src/main/conversation-commands/codex.ts
      codex: {
        summariseTheConversationToFree: 'Summarise the conversation to free context',
        setAGoalCodexKeeps: 'Set a goal Codex keeps working toward',
        objectivePauseResumeClear: '[objective | pause | resume | clear]',
        aCodexGoalIsWords: 'A Codex goal is words only: send /goal without images.',
      },
      // src/main/conversation-commands/probe.ts
      probe: {
        theCommandListCouldNot: 'The command list could not be read.',
      },
    },
    // src/main/conversation-file-access.ts
    conversationFileAccess: {
      filePathIsOutsideThe: 'File path is outside the conversation workspace.',
      workspaceDirectoryChanged: 'Workspace directory changed.',
      symbolicLinksAreNotAvailable: 'Symbolic links are not available through conversation file access.',
      onlyExistingRegularFilesAre: 'Only existing regular files are available through conversation file access.',
      fileParentIsNotA: 'File parent is not a directory.',
      filePathChangedWhileOpening: 'File path changed while opening it. Retry after filesystem changes have stopped.',
      fileExceedsTheConversationRead: 'File exceeds the conversation read limit.',
      fileChangedWhileReadingIt: 'File changed while reading it. Retry after filesystem changes have stopped.',
    },
    conversationImport: {
      // src/main/conversation-import/conversation-import-service.ts
      conversationImportService: {
        noAccessTo: (folders: unknown) => `no access to ${folders}`,
        savedSessionsCouldNotBe: 'Saved sessions could not be read.',
        theSessionIsNoLonger: 'The session is no longer on disk.',
        sessionsCannotBeImported: (source: unknown) => `${source} sessions cannot be imported.`,
        theSessionCouldNotBe: 'The session could not be read.',
        theSessionHoldsNoMessages: 'The session holds no messages to import.',
        theConversationCouldNotBe: 'The conversation could not be imported.',
      },
    },
    // src/main/conversation-index.ts
    conversationIndex: {
      conversationIdentityIsRequired: 'Conversation identity is required.',
      workspaceIdentityIsRequired: 'Workspace identity is required.',
      newConversation: 'New conversation',
    },
    // src/main/conversation-launch-service.ts
    conversationLaunchService: {
      thisBuildDogCannotMakeWorktrees: 'This BuildDog cannot make worktrees for the chats it starts.',
      isNotAGitRepository: (projectFolder: unknown) =>
        `${projectFolder} is not a git repository, so a worktree cannot be created. Start the chat without one.`,
      doesNotReduceToA: (name: unknown) => `"${name}" does not reduce to a usable worktree name.`,
      theChatsWorktreeCouldNot: (message: unknown) => `The chat's worktree could not be made: ${message}`,
      thisBuildDogCannotStartA: 'This BuildDog cannot start a chat in an existing worktree.',
      isNotAGitRepository2: (projectFolder: unknown) =>
        `${projectFolder} is not a git repository, so it has no worktrees.`,
      theWorktreesOfCouldNot: (projectFolder: unknown) => `The worktrees of ${projectFolder} could not be read.`,
      isNotAWorktreeOf: (requestedPath: unknown, projectFolder: unknown) =>
        `${requestedPath} is not a worktree of ${projectFolder}. Pick one of the worktrees it lists.`,
      workspaceIsNotKnownTo: (workspaceId: unknown) => `Workspace "${workspaceId}" is not known to the running app.`,
      workspaceHasNoProjectFolder: (workspaceId: unknown) =>
        `Workspace "${workspaceId}" has no project folder, so there is nowhere to start the chat.`,
      thatFolderIsOnAn:
        'That folder is on an SSH machine: its chats start on that machine’s BuildDog, not on this computer.',
      noCLIWasRequestedAnd: 'No CLI was requested and no last-selected CLI is set.',
      cannotRunAsAChat: (cli: unknown) =>
        `"${cli}" cannot run as a chat agent here. Pick another CLI, or start it as a terminal agent.`,
      hasNoEffortLevelIts: (cli: unknown, requestedEffort: unknown, levels: unknown) =>
        `"${cli}" has no effort level "${requestedEffort}". Its levels are ${levels}.`,
      aWorktreeIsCutOnly: 'A worktree is cut only for a new chat: ask for "newChat" with it.',
      aChatStartsInAn: 'A chat starts in an existing worktree only as a new chat: ask for "newChat" with it.',
      askForANewWorktree: 'Ask for a new worktree or name an existing one, not both.',
      aChatCannotRunIn: (cli: unknown, turnMode: unknown) => `A ${cli} chat cannot run in ${turnMode} mode.`,
      noSkillIsAvailableTo: (skillId: unknown) => `No skill "${skillId}" is available to attach.`,
      theChatsFirstMessageCould: (reason: unknown) =>
        `The chat's first message could not be saved, so the chat was not made: ${reason}`,
      theChatCouldNotBe: (workspaceId: unknown) => `The chat could not be added to workspace "${workspaceId}".`,
      theConversationCouldNotStart: 'The conversation could not start.',
      thatChatsTerminalsRunIn: (host: string) =>
        `That chat's terminals run in ${host}, and a chat agent there runs on that distribution's own BuildDog server. Start the chat there from New chat, or start a terminal agent here.`,
    },
    // src/main/conversation-mentions.ts
    conversationMentions: {
      mentionReferencesAreInvalid: 'Mention references are invalid.',
      mentionPathsMustBeWorkspace: 'Mention paths must be workspace-relative.',
      mentionPathIsOutsideThe: 'Mention path is outside the workspace.',
      mentionPathsCannotTraverseSymbolic: 'Mention paths cannot traverse symbolic links.',
      theMentionedFileOrFolder: 'The mentioned file or folder is no longer available.',
      theMentionedPathIsNo: 'The mentioned path is no longer a file.',
      mentionExceedsThe64KB: (path: unknown) => `Mention ${path} exceeds the 64 KB per-file context limit.`,
      mentionedFilesExceedThe256: 'Mentioned files exceed the 256 KB total context limit.',
      mentionIsBinaryAndCannot: (path: unknown) => `Mention ${path} is binary and cannot be attached as text.`,
    },
    // src/main/conversation-persistence.ts
    conversationPersistence: {
      conversationStorageRootChanged: 'Conversation storage root changed.',
      conversationStorageParentIsNot: 'Conversation storage parent is not a real directory.',
      conversationStorageChangedDuring: 'Conversation storage changed during access.',
      conversationStorageFileChangedDuring: 'Conversation storage file changed during creation.',
      conversationMetadataExceedsThe: 'Conversation metadata exceeds the storage limit.',
      conversationStorageTargetIsNot: 'Conversation storage target is not a private regular file.',
      conversationStorageTargetChanged: 'Conversation storage target changed during write.',
      conversationTemporaryFileChanged: 'Conversation temporary file changed during write.',
      conversationStorageCannotBeA: 'Conversation storage cannot be a symbolic link.',
      conversationStorageIsNotA: 'Conversation storage is not a regular file or directory.',
    },
    // src/main/conversation-plan-store.ts
    conversationPlanStore: {
      thePlanIsEmpty: 'The plan is empty.',
      thePlanIsTooLarge: 'The plan is too large.',
      plansCannotBeKeptOn: 'Plans cannot be kept on this machine.',
      thePlanCouldNotBe: 'The plan could not be saved.',
    },
    // src/main/cli-runtimes.ts
    cliRuntimes: {
      alreadyBeingUpdatedOrInstalled: (updating: boolean) =>
        `It is already being ${updating ? 'updated' : 'installed'} on this machine. Try again once that has finished.`,
    },
    // src/main/conversation-session-api.ts
    conversationSessionApi: {
      conversationCouldNotSynchronize: 'Conversation could not synchronize.',
    },
    // src/main/conversation-skills.ts
    conversationSkills: {
      thisConversationProviderDoesNot: 'This conversation provider does not support attached skills.',
      attachedSkillIdentityIsInvalid: 'Attached skill identity is invalid.',
      couldNotAttach: (id: unknown, message: unknown) => `Could not attach ${id}: ${message}`,
      skillCouldNotBeInstalled: (id: unknown, cli: unknown) =>
        `Skill ${id} could not be installed where ${cli} reads skills.`,
      skillCouldNotBeInstalled2: (id: unknown) => `Skill ${id} could not be installed for this conversation.`,
      skillMustBeInstalledBefore: (id: unknown) =>
        `Skill ${id} must be installed before its instructions can be attached.`,
      skillIsNotAvailableIn: (id: unknown) => `Skill ${id} is not available in this workspace.`,
      skillIsReachedThroughA: (id: unknown) =>
        `Skill ${id} is reached through a link, so its instructions were not attached.`,
      skillSourceIsNotAn: (id: unknown) => `Skill ${id} source is not an installed workspace skill.`,
      skillExceedsThe24KB: (id: unknown) => `Skill ${id} exceeds the 24 KB instructions limit.`,
      skillExceedsThe64KB: (id: unknown) => `Skill ${id} exceeds the 64 KB total instructions budget.`,
    },
    // src/main/conversation-terminal-handoff.ts
    conversationTerminalHandoff: {
      thisChatHasNoCLI: 'This chat has no CLI session yet. Send it a message first.',
    },
    // src/main/conversation-tool-details.ts
    conversationToolDetails: {
      toolDetailIsUnavailable: 'Tool detail is unavailable.',
    },
    // src/main/data-folder-set-aside.ts
    dataFolderSetAside: {
      buildDogCannotStart: 'BuildDog cannot start',
      buildDogCannotStartOnIts: 'BuildDog cannot start on its data folder.',
      openLog: 'Open log',
      quit: 'Quit',
    },
    // src/main/desktop-identity.ts
    desktopIdentity: {
      identityDiscoveryIsMissing: (field: unknown) => `Identity discovery is missing "${field}".`,
      identityDiscoveryIsNotA: (field: unknown, value: unknown) =>
        `Identity discovery "${field}" is not a URL: ${value}`,
      identityDiscoveryMustBeHttps: (field: unknown, value: unknown) =>
        `Identity discovery "${field}" must be https: ${value}`,
      identityDiscoveryReturnedNoDocument: 'Identity discovery returned no document.',
      identityDiscoverySchemaIsNot: (schemaVersion: unknown) =>
        `Identity discovery schema ${schemaVersion} is not understood by this build.`,
      identityDiscoveryNamesAnUnknown: (provider: unknown) =>
        `Identity discovery names an unknown provider: ${provider}`,
      identityDiscoveryIsMissingClientIds: 'Identity discovery is missing "clientIds".',
      identityDiscoveryHasNoClerk: (clientName: unknown) =>
        `Identity discovery has no Clerk client id for "${clientName}".`,
      identityDiscoveryScopesDoNot: 'Identity discovery scopes do not include offline_access.',
      sPRINTENGINEIDENTITYPROVIDERMustBe: (provider: unknown) =>
        `SPRINTENGINE_IDENTITY_PROVIDER must be "multiauth" or "clerk", not "${provider}".`,
      sPRINTENGINEIDENTITYPROVIDERClerk: 'SPRINTENGINE_IDENTITY_PROVIDER=clerk needs SPRINTENGINE_CLERK_CLIENT_ID.',
      clerkTokenResponseWasNot: 'Clerk token response was not an object.',
      clerkTokenResponseHasNo: 'Clerk token response has no access_token.',
      clerkTokenResponseHasNo2: 'Clerk token response has no refresh_token; was offline_access granted?',
      clerkTokenResponseHasNo3: 'Clerk token response has no usable expires_in.',
      clerkTokenResponseHasAn: (tokenType: unknown) =>
        `Clerk token response has an unsupported token_type: ${tokenType}`,
      accountServiceTokenResponseWas: 'Account service token response was not an object.',
      accountServiceTokenResponseHas: 'Account service token response has no accessToken.',
      accountServiceTokenResponseHas2: 'Account service token response has no refreshToken.',
      accountServiceTokenResponseHas3: 'Account service token response has no usable expiresIn.',
    },
    editorReveal: {
      // src/main/editor-reveal/path-policy.ts
      pathPolicy: {
        giveTheAbsoluteLinuxPath: (input: unknown) =>
          `"${input}": give the absolute Linux path; the WSL home is not known here.`,
        isRelativeAndThisConnection: (input: unknown) =>
          `"${input}" is relative and this connection has no working directory.`,
        theWSLDistributionThisAgent: (input: unknown) =>
          `"${input}": the WSL distribution this agent runs in is not known.`,
        aPairedDeviceCannotShow:
          'A paired device cannot show a file with a second name elsewhere on this disk (a hard link).',
        credentialStoresAndAppData: 'Credential stores and app data are never shown.',
        noFileAtThatPath: 'No file at that path.',
        thatPathLeadsToA: 'That path leads to a credential store or app data, which are never shown.',
        thatPathIsAFolder: 'That path is a folder, not a file.',
        theFileIsLargerThan: 'The file is larger than the editor opens (5 MB).',
        aPairedDeviceCanOnly: 'A paired device can only show files inside the workspace.',
        theFileCouldNotBe: 'The file could not be read.',
        theFileIsBinaryThe: 'The file is binary; the editor shows text.',
      },
    },
    extensionFrames: {
      // src/main/extension-frames/components-shot-exchange.ts
      componentsShotExchange: {
        buildDogDidNotDrawThe: (error: unknown) => `BuildDog did not draw the scenario’s view: ${error}`,
      },
      // src/main/extension-frames/extension-shot.ts
      extensionShot: {
        thisDesktopIsNotConnected: 'This desktop is not connected to its BuildDog yet; try again in a moment.',
        isNotADevelopmentFolders: (moduleId: unknown) =>
          `${moduleId} is not a development folder's extension here. Shots are taken of development folders only; installed extensions are refused.`,
        theSurfacesDocumentIsToo: 'The surface’s document is too large to picture here (over 1.5 MiB).',
        theSurfaceDrewNothingTo: 'The surface drew nothing to capture.',
        hasNoComponentsPanelA: (moduleId: unknown, id: unknown) =>
          `${moduleId} has no components panel ${id}: a scenario is drawn for one only.`,
        theScenarioDrewNothingTo: 'The scenario drew nothing to capture.',
        theComponentsViewDidNot: 'The components view did not finish drawing.',
      },
    },
    // src/main/extension-scaffold.ts
    extensionScaffold: {
      alreadyHasFilesIn: (folder: string, folderChosen: boolean) =>
        `${folder} already has files in it. ${folderChosen ? 'Choose an empty folder.' : 'Choose another name.'}`,
      nothingToCreate: 'Nothing to create.',
      nameTheExtension: 'Name the extension.',
      chooseTheFolderTheExtension: 'Choose the folder the extension goes in.',
      theBriefIsLongerThan: (maxChars: unknown) => `The brief is longer than ${maxChars} characters.`,
      isNotAFolderAny: (parent: unknown) => `${parent} is not a folder any more. Choose another folder.`,
      anExtensionNamedIsAlready: (id: unknown) =>
        `An extension named ${id} is already installed on this computer. Choose another name.`,
      couldNotBeMade: (parent: unknown, reason: unknown) => `${parent} could not be made: ${reason}`,
    },
    // src/main/filesystem-search.ts
    filesystemSearch: {
      ripgrepExitedWithCode: (code: number | null) => `ripgrep exited with code ${code ?? 'unknown'}.`,
      searchRootIsNotA: 'Search root is not a directory.',
    },
    // src/main/forge-pull-request.ts
    forgePullRequest: {
      teaCouldNotListLogins: (detail: string) => `tea could not list its logins: ${detail}`,
      cliExited: (cli: string, code: number) => `${cli} exited ${code}.`,
      glabDidNotAnswerIn: 'glab did not answer in time.',
      glabIsNotSignedIn: (host: unknown) =>
        `glab is not signed in to ${host}: run \`glab auth login --hostname ${host}\` to open merge requests from here.`,
      teaDidNotAnswerIn: 'tea did not answer in time.',
      thisTeaXChangedIts: (major: unknown) =>
        `This tea (${major}.x) changed its commands, and BuildDog opens pull requests with tea 0.x so far.`,
      teaHasNoLoginFor: (host: unknown, origin: unknown) =>
        `tea has no login for ${host}: run \`tea login add --url ${origin}\` to open pull requests from here.`,
      buildDogHasNoCLITo: 'BuildDog has no CLI to drive for this forge.',
      theBranchIsPushedTo: (cli: unknown, noun: unknown) =>
        `The branch is pushed to a repository on another host, which ${cli} cannot open a ${noun} from.`,
      didNotAnswerInTime: (cli: unknown, noun: unknown) =>
        `${cli} did not answer in time, so the ${noun} may or may not be open.`,
      openedTheWithoutSayingIts: (cli: unknown, noun: unknown) =>
        `${cli} opened the ${noun} without saying its address.`,
      couldNotOpenThe: (cli: unknown, noun: unknown, detail: unknown) => `${cli} could not open the ${noun}: ${detail}`,
      installGlab: 'Install glab and run `glab auth login` to open merge requests from here.',
      installTea: 'Install tea and run `tea login add` to open pull requests from here.',
    },
    // src/main/git-branch-actions.ts
    gitBranchActions: {
      pullFailedChangesStashed: (message: string | null) =>
        `${message ?? 'Git pull failed.'}\n\nYour local changes were saved in the Git stash and were not reapplied because pull did not finish cleanly.`,
      stashReapplyDidNotFinish: (message: string | null) =>
        `${message ?? 'Git reapplied the stash with conflicts.'}\n\nPull completed, but reapplying your stashed changes did not finish cleanly. Resolve conflicts in the working tree; Git keeps the stash entry when pop conflicts.`,
      refNamesCannotStartWithDash: (kind: 'branch' | 'tag') =>
        `${kind === 'branch' ? 'Branch' : 'Tag'} names cannot start with a dash.`,
      cannotFindBranchOrCommit: (target: unknown) => `Cannot find branch or commit "${target}".`,
      enterACommitMessage: 'Enter a commit message.',
      cannotPushWhileHEADIs: 'Cannot push while HEAD is detached. Check out a branch first.',
      branchHasNoUpstreamSet: (currentBranch: unknown) =>
        `Branch "${currentBranch}" has no upstream. Set an upstream branch first, for example: git push --set-upstream origin ${currentBranch}`,
      chooseABranch: 'Choose a branch.',
      invalidCommitHash: 'Invalid commit hash.',
      enterAName: (kind: unknown) => `Enter a ${kind} name.`,
      chooseABranchOrCommit: 'Choose a branch or commit to merge.',
      mergeTargetsCannotStartWith: 'Merge targets cannot start with a dash.',
      stoppedOnConflictsInResolve: (operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert', files: number) =>
        `${{ merge: 'The merge', rebase: 'The rebase', 'cherry-pick': 'The cherry-pick', revert: 'The revert' }[operation]} stopped on conflicts in ${files === 1 ? '1 file' : `${files} files`}. Resolve them, then Continue, or Abort to go back.`,
      commitStashOrDiscardYour: 'Commit, stash, or discard your tracked changes before checking out a commit.',
      commitStashOrDiscardYour2: 'Commit, stash, or discard your tracked changes before creating a branch here.',
      cannotWhileHeadIsDetached: (operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'reset') =>
        `Cannot ${operation} while HEAD is detached. Check out a branch first.`,
      commitStashOrDiscardBefore: (operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert') =>
        `Commit, stash, or discard your tracked changes ${{ merge: 'before merging', rebase: 'before rebasing', 'cherry-pick': 'before cherry-picking', revert: 'before reverting a commit' }[operation]}.`,
      autoStashBeforePull: 'BuildDog auto-stash before pull',
      chooseADifferentBranchToMerge: 'Choose a different branch or commit to merge.',
      chooseADifferentBranchToRebaseOnto: 'Choose a different branch or commit to rebase onto.',
      cherryPickingAMergeCommit:
        'This is a merge commit; cherry-picking it needs a mainline parent (git cherry-pick -m). Use the Git terminal.',
      revertingAMergeCommit:
        'This is a merge commit; reverting it needs a mainline parent (git revert -m). Use the Git terminal.',
      chooseAResetMode: 'Choose a reset mode: soft, mixed, or hard.',
      cannotDeleteTheBranchYouAreOn: 'Cannot delete the branch you are on. Switch to another branch first.',
      noContinuableOperation: 'No continuable Git operation in progress.',
      noAbortableOperation: 'No abortable Git operation in progress.',
    },
    // src/main/git-stash.ts
    gitStash: {
      appliedWithConflicts: (message: string | null) =>
        `${message ?? 'Git applied the stash with conflicts.'}\n\nThe changes were applied with conflicts, and Git kept the stash entry. Resolve the conflicts, then drop the entry — popping it again would re-apply the same changes.`,
      noLocalChangesToStash: 'No local changes to stash.',
      chooseAStashEntry: 'Choose a stash entry.',
      theStashListChangedSince: 'The stash list changed since it was loaded. It has been refreshed; try again.',
    },
    // src/main/git.ts
    git: {
      anotherWorktreeIsAt: (worktreePath: string, branch: string | null) =>
        `Another worktree is at ${worktreePath} now, on ${branch ?? 'a detached HEAD'}, so this one cannot be recreated there.`,
      unableToReadWorktreeinclude: (includeFilePath: unknown) => `Unable to read .worktreeinclude: ${includeFilePath}`,
      noWorktreeincludeFileFound: 'No .worktreeinclude file found.',
      onlyRepositoryRelativeIncludePaths: 'Only repository-relative include paths are allowed.',
      globPatternsAreNotSupported: 'Glob patterns are not supported; list explicit files or directories.',
      includePathMustStayInside: 'Include path must stay inside the repository and target worktree.',
      includePathMustNotPass: 'Include path must not pass through a linked folder.',
      sourcePathDoesNotExist: 'Source path does not exist.',
      worktreeDestinationAlreadyExists: (destinationPath: unknown) =>
        `Worktree destination already exists: ${destinationPath}`,
      unableToCreateGitWorktree: 'Unable to create Git worktree.',
      gitCreatedTheWorktreeBut: (worktreePath: unknown) =>
        `Git created the worktree, but it was not reported by "git worktree list": ${worktreePath}`,
      isNotOneOfThe: (path: unknown) => `${path} is not one of the app's worktrees, so it is not recreated.`,
      theProjectThisWorktreeWas: (repoRoot: unknown) =>
        `The project this worktree was cut from is no longer a git repository: ${repoRoot}`,
      gitStillListsAWorktree: (worktreePath: unknown) =>
        `Git still lists a worktree at ${worktreePath} whose folder is gone. Prune worktrees from the Worktree manager, then open the chat again.`,
      somethingElseIsAtNow: (worktreePath: unknown) =>
        `Something else is at ${worktreePath} now, so the worktree cannot be recreated there.`,
      couldNotLookUpBranch: (branch: unknown) => `Could not look up branch "${branch}".`,
      branchNoLongerExistsSo: (branch: unknown) =>
        `Branch "${branch}" no longer exists, so the worktree cannot be recreated.`,
      branchIsCheckedOutAt: (branch: unknown, path: unknown) =>
        `Branch "${branch}" is checked out at ${path}, so it cannot be checked out here as well.`,
      unableToRecreateTheGit: 'Unable to recreate the Git worktree.',
      worktreeIsNotRegisteredFor: (worktreePath: unknown) =>
        `Worktree is not registered for this repository: ${worktreePath}`,
      worktreePathIsMissingRun: (worktreePath: unknown) =>
        `Worktree path is missing: ${worktreePath}. Run worktree prune to clean up stale Git metadata.`,
      unableToCheckWhetherThe: 'Unable to check whether the worktree is clean.',
      worktreeHasUncommittedChangesCommit: (worktreePath: unknown) =>
        `Worktree has uncommitted changes: ${worktreePath}. Commit, stash, discard changes, or retry with force.`,
      worktreeIsNotLocked: (worktreePath: unknown) => `Worktree is not locked: ${worktreePath}`,
      thisLockWasNotPlaced: 'This lock was not placed by BuildDog. Unlock it with git worktree unlock.',
      fileIsOutsideTheGit: 'File is outside the Git repository.',
      thisWorktreeIsBeingRemoved: 'this worktree is being removed',
    },
    hosts: {
      // src/main/hosts/wsl-process.ts
      wslProcess: {
        distributionNotInstalled: (output: string) =>
          `Couldn't set up WSL: this distribution is not installed. ${output}`,
        nodeDoesNotRun: (output: string, code: number | null) =>
          `Couldn't set up WSL: Node.js does not run in this distribution (${output || `exit ${code}`}). BuildDog needs glibc 2.28 or later there.`,
        serverDidNotStart: (output: string, code: number | null) =>
          `The BuildDog server in WSL did not start (${output || `exit ${code ?? 'unknown'}`}).`,
        couldntSetUpWSLWSL: 'Couldn\'t set up WSL: WSL is not installed on this PC. Install it with "wsl --install".',
      },
      // src/main/hosts/wsl-tree-install.ts
      wslTreeInstall: {
        unpackingFailed: (isNode: boolean, distro: string, detail: string, code: number | null) =>
          `Couldn't set up WSL: unpacking ${isNode ? 'Node.js' : 'the BuildDog server'} in ${distro} failed (${detail || `exit ${code}`}).`,
        installingFailed: (distro: string, reason: string, code: number | null) =>
          `Couldn't set up WSL: installing into ${distro} failed (${reason || `exit ${code}`}).`,
        unsupportedProcessor: (distro: string, arch: string) =>
          `Couldn't set up WSL: ${distro} runs on ${arch || 'an unknown processor'}, and BuildDog ships Node.js for x86_64 and arm64 only.`,
        couldntSetUpWSLCould: (dataDir: unknown, distro: unknown, output: unknown) =>
          `Couldn't set up WSL: could not prepare ~/${dataDir} in ${distro} (${output}).`,
        couldntSetUpWSLNode: (nodeVersion: unknown, distro: unknown, reason: unknown) =>
          `Couldn't set up WSL: Node.js ${nodeVersion} does not run in ${distro} (${reason}). It needs glibc 2.28 or later.`,
        couldntSetUpWSLThe: (distro: unknown, reason: unknown) =>
          `Couldn't set up WSL: the BuildDog server does not load in ${distro} (${reason}).`,
      },
      // src/main/hosts/remote-install.ts
      remoteInstall: {
        theInstallDirectoryMustBe: (installDir: unknown) =>
          `The install directory must be an absolute path of plain characters: ${installDir}`,
      },
      // src/main/hosts/wsl-host.ts
      wslHost: {
        thisDistributionIsNotInstalled: 'This distribution is not installed.',
        wSLReportsItAs: (state: unknown) => `WSL reports it as ${state}.`,
        thisProcessCannotReachThe: (distro: unknown) => `This process cannot reach the BuildDog server in ${distro}.`,
        wSLTerminalsStartWhereBuildDogs: (distro: unknown) =>
          `WSL terminals start where BuildDog's server runs; this process cannot start one in ${distro}.`,
        theBuildDogServerInCould: (distro: unknown) =>
          `The BuildDog server in ${distro} could not open the socket its terminal agents report to, so a terminal agent there would not show what it is doing.`,
        theBuildDogServerInCould2: (distro: unknown) =>
          `The BuildDog server in ${distro} could not make the private directory a terminal's startup script is written to, so nothing can be started there.`,
        theBuildDogServerInIs: (distro: unknown) => `The BuildDog server in ${distro} is not ready for a terminal.`,
        isNotInsideTheLaunch: (path: unknown, distro: unknown) =>
          `${path} is not inside the launch directory in ${distro}.`,
        cannotBeWatchedInside: (nativePath: unknown, distro: unknown) =>
          `${nativePath} cannot be watched inside ${distro}.`,
        theBuildDogServerInGave: (distro: unknown) => `The BuildDog server in ${distro} gave no answer.`,
        thisProcessCannotRunA: (distro: unknown) => `This process cannot run a program in ${distro}.`,
        thisProcessCannotRunGit: (distro: unknown) => `This process cannot run git in ${distro}.`,
        whatGitWasToRead: (distro: unknown) => `What git was to read is too large to send into ${distro}.`,
      },
      // src/main/hosts/wsl-install.ts
      wslInstall: {
        aNodeInstallNeedsIts: 'A Node install needs its package.',
        pathTooLongForTar: (name: unknown) => `Path too long for tar: ${name}`,
      },
      // src/main/hosts/wsl-node-runtime.ts
      wslNodeRuntime: {
        theDownloadTookTooLong: 'the download took too long',
        theDownloadStoppedReceivingData: 'the download stopped receiving data',
        couldntSetUpNoNetwork: (subject: unknown, error: unknown) =>
          `Couldn't set up ${subject}: no network to download Node.js (${error}). It is needed once, on first use.`,
        couldntSetUpDownloadingNode: (subject: unknown, status: unknown, statusText: unknown) =>
          `Couldn't set up ${subject}: downloading Node.js failed (${status} ${statusText}).`,
        couldntSetUpTheNode: (subject: unknown, error: unknown) =>
          `Couldn't set up ${subject}: the Node.js download was interrupted (${error}).`,
        downloadDidNotMatchChecksum: (subject: string, digest: string) =>
          `Couldn't set up ${subject}: the Node.js download did not match its checksum (got ${digest}…). Something between this computer and nodejs.org changed it.`,
      },
    },
    // src/main/filesystem-workspace.ts
    filesystemWorkspace: {
      timedOutCheckingWorkspaceFolder: (targetPath: unknown) => `Timed out checking workspace folder: ${targetPath}`,
      workspaceFolderIsReady: (targetPath: unknown) => `Workspace folder is ready: ${targetPath}`,
      workspaceFolderIsNotAccessible: (targetPath: unknown) => `Workspace folder is not accessible: ${targetPath}`,
      workspaceFolderDoesNotExist: (targetPath: unknown) => `Workspace folder does not exist: ${targetPath}`,
      workspaceFolderPathIsEmpty: 'Workspace folder path is empty.',
      workspaceFolderIsReady2: (trimmedPath: unknown) => `Workspace folder is ready: ${trimmedPath}`,
    },
    automation: {
      tailnet: {
        // src/main/automation/tailnet/tailnet-routes.ts
        tailnetRoutes: {
          transportVersionMismatch: (seen: number | null, supported: string) =>
            `${seen !== null ? `That machine speaks transport version ${seen}` : 'That machine did not state a transport version this build could read'}; this build speaks ${supported}. Update whichever of the two is older.`,
        },
        // src/main/automation/tailnet/tailnet-gateway-server.ts
        tailnetGatewayServer: {
          refusingToBindTheTailnet: (address: string) =>
            `Refusing to bind the tailnet gateway to ${address || '(empty)'}: only a Tailscale address (100.64.0.0/10 or fd7a:115c:a1e0::/48) or loopback is allowed.`,
          theRequestCouldNotBe: 'The request could not be completed.',
          theTailnetListenerIsNot: 'The tailnet listener is not running.',
          thisBuildDogDoesNotAnswer: 'This BuildDog does not answer to that host name here.',
          overHTTPSThisBuildDogServes:
            'Over HTTPS this BuildDog serves MCP sign-in and the MCP endpoint only. Paired apps use its tailnet address.',
          browserOriginatedRequestsAreNot: 'Browser-originated requests are not accepted on this transport.',
          thisMCPEndpointTakesOne: 'This MCP endpoint takes one JSON-RPC message per POST and opens no event stream.',
          noTailnetGatewayRouteFor: (method: unknown, path: unknown) =>
            `No tailnet gateway route for ${method} ${path}.`,
          thisDeviceMayNotUse: 'This device may not use that on this machine.',
          aTicketNamesADesktop: 'A ticket names a desktop window’s origin, or none.',
          needsAConnectionToAttach: (method: unknown, streamPath: unknown, ticketPath: unknown) =>
            `${method} needs a connection to attach to. Open a WebSocket at ${streamPath} with a ticket from ${ticketPath} and declare it there.`,
          overHTTPSTheMCPEndpoint:
            'Over HTTPS the MCP endpoint takes OAuth sign-ins only. A paired device uses this BuildDog’s tailnet address.',
          theAccessTokenHasExpired: 'The access token has expired. Refresh it, or sign in again.',
          anOAuthAccessTokenOpens: (path: unknown) =>
            `An OAuth access token opens the MCP endpoint (POST ${path}) only.`,
          thatAccessTokenWasIssued:
            'That access token was issued for an address this BuildDog no longer answers to. Sign in again.',
          requestBodyExceedsTheByte: (maxBytes: unknown) => `Request body exceeds the ${maxBytes}-byte limit.`,
          requestBodyIsNotValid: 'Request body is not valid JSON.',
          thisBuildDogIsNotServed: 'This BuildDog is not served over Tailscale Funnel. Reach it from your tailnet.',
          onlyAMachineOnThis: 'Only a machine on this tailnet is served here.',
        },
        // src/main/automation/tailnet/tailnet-conversation-images.ts
        tailnetConversationImages: {
          thatPictureIsNoLonger: 'That picture is no longer on this machine.',
          thatFileIsNotA: 'That file is not a PNG, JPEG, WebP or GIF picture.',
          thatPictureIsOverThe: (megabytes: unknown) => `That picture is over the ${megabytes}MB this machine serves.`,
        },
        // src/main/automation/tailnet/tailnet-devices.ts
        tailnetDevices: {
          noPairingIsBeingOffered: 'No pairing is being offered. Generate a pairing code in Settings first.',
          thatPairingCodeHasExpired: 'That pairing code has expired. Generate a new one in Settings.',
          thatPairingCodeIsNot: 'That pairing code is not valid.',
          aDeviceNameIsRequired: 'A device name is required so the pairing is identifiable in Settings.',
          noPairedDeviceWithId: (deviceId: unknown) => `No paired device with id ${deviceId}.`,
          aDeviceNameIsRequired2: 'A device name is required so the request is identifiable when it is answered.',
          aCollectHashIsRequired:
            'A collect hash is required, so the token can only be collected by the machine that asked.',
          thatRequestWasDeclinedWait: 'That request was declined. Wait a minute before asking again.',
          thereIsAlreadyAPairing: 'There is already a pairing request waiting to be answered on that machine.',
          thatPairingRequestIsNo: 'That pairing request is no longer waiting to be answered.',
          anMCPClientSigningIn:
            'An MCP client signing in is approved in the BuildDog window, not by a tool: an agent able to approve one could open the sign-in page, read its code and let itself in.',
          typeTheSixDigitCode: 'Type the six-digit code shown on the asking machine to allow it.',
          thatCodeDidNotMatch:
            'That code did not match. The request has been declined; ask again from the other machine.',
          thatCodeDidNotMatch2: 'That code did not match. One more try before the request is declined.',
          thatCodeDidNotMatch3: (attemptsLeft: unknown) => `That code did not match. ${attemptsLeft} tries left.`,
        },
        // src/main/automation/tailnet/tailnet-gateway-https.ts
        tailnetGatewayHttps: {
          tailscaleFunnelIsOnFor: (servePort: unknown) =>
            `Tailscale funnel is on for HTTPS port ${servePort} of this machine, which would put BuildDog on the internet. Turn funnel off there (tailscale funnel --https=${servePort} off) to use HTTPS.`,
          tailscaleAlreadyServesSomethingOn: (servePort: unknown) =>
            `Tailscale already serves something on HTTPS port ${servePort} of this machine, so BuildDog leaves it alone. Turn that off (tailscale serve --https=${servePort} off) to use HTTPS here.`,
        },
        // src/main/automation/tailnet/tailnet-oauth-http.ts
        tailnetOauthHttp: {
          approveInBuildDog: 'Approve in BuildDog',
        },
        // src/main/automation/tailnet/tailnet-oauth.ts
        tailnetOauth: {
          resourceDoesNotMatchThe: 'resource does not match the one signed in for.',
          redirectUrisMustListAt: 'redirect_uris must list at least one URI.',
          atMostRedirectURIsMay: (max: unknown) => `At most ${max} redirect URIs may be registered.`,
          everyRedirectURIMustBe:
            'Every redirect URI must be http on a loopback address (localhost, 127.0.0.1 or [::1]), with no fragment. BuildDog is on your tailnet only, so it signs in clients running on a machine there.',
        },
        // src/main/automation/tailnet/tailnet-peer-studio.ts
        tailnetPeerStudio: {
          didNotAnswer: (machineName: unknown) => `${machineName} did not answer.`,
          noLongerKnowsThisPairing: (machineName: unknown) => `${machineName} no longer knows this pairing.`,
          answered: (machineName: unknown, status: unknown) => `${machineName} answered ${status}.`,
          didNotAnswerInTime: (machineName: unknown) => `${machineName} did not answer in time.`,
        },
        // src/main/automation/tailnet/tailnet-peers.ts
        tailnetPeers: {
          tailscaleReportedAStatusThis: (error: unknown) =>
            `Tailscale reported a status this build could not read (${error}).`,
          tailscaleReportedAStatusThis2: 'Tailscale reported a status this build could not read.',
        },
        // src/main/automation/tailnet/tailnet-remote-client.ts
        tailnetRemoteClient: {
          theAnswerWasLargerThan: 'the answer was larger than this transport carries',
          noAnswerWithinS: (seconds: unknown) => `no answer within ${seconds}s`,
          couldNotReach: (endpoint: unknown, error: unknown) => `Could not reach ${endpoint}: ${error}.`,
          pairingWasRefusedHTTP: (status: unknown) => `Pairing was refused (HTTP ${status}).`,
          theRequestWasRefusedHTTP: (status: unknown) => `The request was refused (HTTP ${status}).`,
          theMachineAnsweredOddlyHTTP: (status: unknown) => `The machine answered oddly (HTTP ${status}).`,
          thatMachineAnsweredHTTP: (status: unknown) => `That machine answered HTTP ${status}.`,
        },
        // src/main/automation/tailnet/tailnet-service.ts
        tailnetService: {
          hTTPSCouldNotStart: (error: unknown) => `HTTPS could not start: ${error}`,
        },
        // src/main/automation/tailnet/tailnet-settings.ts
        tailnetSettings: {
          couldNotRead: (fileName: unknown, error: unknown) => `Could not read ${fileName}: ${error}`,
          isMalformedTailnetRemoteControl: (fileName: unknown) =>
            `${fileName} is malformed; tailnet remote control stays off.`,
          isNotValidJSONTailnet: (fileName: unknown, error: unknown) =>
            `${fileName} is not valid JSON (${error}); tailnet remote control stays off.`,
        },
        // src/main/automation/tailnet/tailnet-studio-endpoint.ts
        tailnetStudioEndpoint: {
          thisConnectionsTicketIsSpent: 'This connection’s ticket is spent or wrong. Reconnect.',
          thisDeviceIsNoLonger: 'This device is no longer paired with this machine. Pair it again.',
        },
      },
      // src/main/automation/mcp-dispatch.ts
      mcpDispatch: {
        wasNotRunItDoesNotTake: (tool: string, count: number, undeclared: string, declared: string) =>
          `${tool} was not run: it does not take the ${count === 1 ? 'argument' : 'arguments'} ${undeclared}. ${declared ? `It takes ${declared}.` : 'It takes no arguments.'}`,
        unknownTool: (name: unknown) => `Unknown tool "${name}".`,
        methodIsNotSupported: (method: unknown) => `Method "${method}" is not supported.`,
        thisConnectionAlreadyBelongsTo:
          'This connection already belongs to another agent and cannot take a second launch’s token.',
      },
      // src/main/automation/visual-tools.ts
      visualTools: {
        visualCaption: (title: string, width: number, height: number, clipped: boolean, errors: number) =>
          `${title}: ${width}x${height}${clipped ? ' (clipped)' : ''}, ${errors} console error(s).`,
      },
      // src/main/automation/conversation-pull-request-tools.ts
      conversationPullRequestTools: {
        workspaceIsNotKnownHere: (workspaceId: unknown) => `Workspace "${workspaceId}" is not known here.`,
        thatChatIsNotKnown: 'That chat is not known here.',
        thatChatHasNoFolder: 'That chat has no folder here.',
        textGenerationIsOffOn:
          'Text generation is off on this machine (Settings → Agents → Text generation), so write the title and description yourself.',
        thePullRequestIsOpen: (url: unknown, message: unknown) =>
          `The pull request is open (${url}), but it could not be recorded: ${message}`,
      },
      // src/main/automation/conversation-self-compact.ts
      conversationSelfCompact: {
        onlyAnAgentOfThis: 'Only an agent of this app compacts its own chat, and this call came from none.',
        yourConversationIsNotA:
          'Your conversation is not a chat here (an agent in a terminal, or a chat that has ended), so BuildDog cannot compact it. Run your CLI’s own compaction instead, if it has one.',
        thisChatRunsWhichHas: (cli: unknown) =>
          `This chat runs ${cli}, which has no compaction BuildDog can run. Only Claude Code and Codex chats compact.`,
        theCompactionCouldNotBe: 'The compaction could not be sent.',
      },
      // src/main/automation/conversation-tools.ts
      conversationTools: {
        thisProcessReachesNoOther: 'This process reaches no other machine.',
      },
      // src/main/automation/editor-tools.ts
      editorTools: {
        aLinkToAFile: 'A link to a file outside the workspace is not shown.',
        notAmongTheChangedFiles: 'Not among the changed files in this view.',
        focusIsNotAmongThe: '`focus` is not among the files shown; the view opened on the first one.',
      },
      // src/main/automation/extension-dev-tools.ts
      extensionDevTools: {
        theHookDidNotAnswer: (seconds: unknown) => `The hook did not answer within ${seconds}s.`,
      },
      // src/main/automation/launch-permission-cap.ts
      launchPermissionCap: {
        agentCLIHasNoPermission: (cli: unknown, named: unknown, modes: unknown) =>
          `Agent CLI "${cli}" has no "${named}" permission mode. Pass one of: ${modes}.`,
        theModeRunsAtThe: (named: unknown, level: unknown, preset: unknown) =>
          `The "${named}" mode runs at the "${level}" preset, not "${preset}": name one or the other.`,
      },
      // src/main/automation/mcp-http-server.ts
      mcpHttpServer: {
        theMCPEndpointIs: (path: unknown) => `The MCP endpoint is ${path}.`,
        aBearerTokenFromBuildDog: 'A bearer token from BuildDog Settings ▸ MCPs is required.',
        thisEndpointAnswersPOSTedJSON: 'This endpoint answers POSTed JSON-RPC and opens no stream.',
        sendApplicationJson: 'Send application/json.',
        initializeANewSession: 'Initialize a new session.',
        requestFailed: 'Request failed.',
        addressThisServerAs127: 'Address this server as 127.0.0.1.',
        onlyAPageOnThis: 'Only a page on this machine may call this server.',
        requestBodyExceedsTheByte: (maxBytes: unknown) => `Request body exceeds the ${maxBytes}-byte limit.`,
      },
      // src/main/automation/mcp-http-tokens.ts
      mcpHttpTokens: {
        nameTheClientTheToken: 'Name the client the token is for.',
        aNameIsAtMost: (max: unknown) => `A name is at most ${max} characters.`,
        atMostTokensRevokeOne: (max: unknown) => `At most ${max} tokens; revoke one first.`,
      },
      // src/main/automation/automation-service.ts
      automationService: {
        theHTTPEndpointDidNot: 'The HTTP endpoint did not start.',
      },
      // src/main/automation/automation-settings.ts
      automationSettings: {
        couldNotRead: (fileName: unknown, reason: unknown) => `Could not read ${fileName}: ${reason}`,
        isMalformedExpectedEnabledBoolean: (fileName: unknown) =>
          `${fileName} is malformed (expected {"enabled": boolean}); the BuildDog MCP remains on.`,
        isNotValidJSONThe: (fileName: unknown, reason: unknown) =>
          `${fileName} is not valid JSON (${reason}); the BuildDog MCP remains on.`,
      },
      // src/main/automation/automation-tools.ts
      automationTools: {
        theAppQuitBeforeThe: 'The app quit before the agent started.',
        theAgentCouldNotBe: 'The agent could not be started.',
        extensionHasAnInvalidSignature: (id: unknown) =>
          `Extension "${id}" has an invalid signature and will not load.`,
        extensionIsInstalledAndApproved: (id: unknown) =>
          `Extension "${id}" is installed and approved but registered nothing in the running app.`,
        extensionIsInstalledButWaits: (id: unknown) =>
          `Extension "${id}" is installed but waits for your approval (Settings → Extensions).`,
      },
      // src/main/automation/canvas-tools.ts
      canvasTools: {
        xElementS: (name: unknown, width: unknown, height: unknown, mimeType: unknown, captured: unknown) =>
          `${name}: ${width}x${height} ${mimeType}, ${captured} element(s).`,
      },
      // src/main/automation/conversation-lifecycle.ts
      conversationLifecycle: {
        thereIsNoChatOn: (workspaceId: unknown) => `There is no chat "${workspaceId}" on this machine.`,
        thisChatChangedSinceThat: 'This chat changed since that was decided. Look at it again.',
        anAgentInThisChat:
          'An agent in this chat is still working, or waiting on an answer. Settle it once it has finished.',
        thisChatIsNotOne: 'This chat is not one the rest sweep settles now.',
        noAgentInThisChat: 'No agent in this chat has finished anything yet, so there is nothing to mark unread.',
        aChatSleepsUntilA: 'A chat sleeps until a time that is still ahead.',
        thisChatIsSettledBring: 'This chat is settled. Bring it back before snoozing it.',
        anAgentInThisChat2: 'An agent in this chat is still working. Snooze it once it has finished.',
        aChatsNameIsBetween: (maxLength: unknown) => `A chat's name is between 1 and ${maxLength} characters.`,
        thisMachineCannotRenameIts: 'This machine cannot rename its chats from elsewhere.',
      },
      // src/main/automation/conversation-move.ts
      conversationMove: {
        thereIsNoChatOn: (workspaceId: unknown) => `There is no chat "${workspaceId}" on this machine.`,
        folderMustBeAnAbsolute: '"folder" must be an absolute path on this machine.',
        thatIsTheFolderEvery:
          'That is the folder every chat with no project is made in, not a project. Name the project’s own folder.',
        thereIsNoFolderAt: (folderPath: unknown) => `There is no folder at ${folderPath} on this machine.`,
        anAgentInThisChat: 'An agent in this chat is still working. Move it once it has finished.',
        theChatsHistoryCouldNot: (reason: unknown) =>
          `The chat's history could not be moved, so the chat stays where it was: ${reason}`,
        theNewProjectAlreadyHolds: 'the new project already holds a history for this chat',
      },
    },
    // src/main/git-clone.ts
    gitClone: {
      enterAValidFolderName: 'Enter a valid folder name for the clone.',
      isNotABranchName: (branch: unknown) => `"${branch}" is not a branch name git accepts.`,
      isAlreadyACloneOf: (folderName: unknown, path: unknown) => `${folderName} is already a clone of ${path}.`,
      alreadyExistsInThatFolder: (folderName: unknown) =>
        `${folderName} already exists in that folder. Choose another folder name.`,
      couldNotCreateTheParent: 'Could not create the parent folder.',
      gitIsNotInstalledOn: 'Git is not installed on this machine.',
      cloneCancelled: 'Clone cancelled.',
      stoppedSendingDataCheckYour: (host: unknown) =>
        `${host} stopped sending data. Check your connection, then try again.`,
      signInWithAToken: (host: string) =>
        `Add a token in Settings → Version control, or run \`gh auth login --hostname ${host}\`.`,
      signInWithCredentialManager: "Sign in with your Git credential manager, or use the repository's SSH URL.",
      hasNoBranchNamed: (where: string, branch: string | undefined) =>
        `${where} has no branch named ${branch ?? 'that branch'}. Clear the branch to clone the default one.`,
      refusedYourSshKey: (host: string, where: string) =>
        `${host} refused your SSH key. Load it with \`ssh-add\`, add it to your ${where} account, or use the https URL.`,
      isNotAKnownSshHost: (host: string) =>
        `${host} is not a known SSH host yet. Run \`ssh -T git@${host}\` once in a terminal to trust it, then try again.`,
      couldNotReachHost: (host: string) => `Could not reach ${host}. Check the address and your network or VPN.`,
      certificateIsNotTrusted: (host: string) =>
        `${host}'s certificate is not trusted on this machine (a self-signed or internal certificate). Add it to your system's trusted certificates, or use SSH.`,
      askedForASignIn: (where: string, path: string, signIn: string) =>
        `${where} asked for a sign-in for ${path}: it is private, or it does not exist. ${signIn}`,
      noRepositoryYourKeyCanRead: (where: string, path: string) =>
        `${where} has no repository at ${path} that your SSH key can read. Check the URL and that your key has access.`,
      noRepositoryOrPrivate: (where: string, path: string, signIn: string) =>
        `${where} has no repository at ${path} — or it is private and you are not signed in. ${signIn}`,
      didNotAnswer: (host: string) => `${host} did not answer. Check the address, the port and your network or VPN.`,
      gitCloneFailed: 'git clone failed.',
    },
    // src/main/git-hunks.ts
    gitHunks: {
      couldNotReadTheDiff: 'Could not read the diff.',
      thatFileIsNotIn: 'That file is not in this repository.',
      aBinaryFileCannotBe: 'A binary file cannot be included one change at a time — include the whole file.',
      onlyAnUnstagedChangeCan: 'Only an unstaged change can be included.',
      onlyAnIncludedChangeCan: 'Only an included change can be taken out.',
      thatChangeIsNoLongerThere: 'That change is no longer there — the file moved under the diff. It has been re-read.',
      thatChangeAppearsMoreThanOnce:
        'That change appears more than once in this file and could not be told apart. Include the whole file instead.',
    },
    // src/main/git-patch.ts
    gitPatch: {
      couldNotReadTheDiff: 'Could not read the diff.',
      nothingStagedInTheSelected: 'Nothing staged in the selected files.',
      noChangesInTheSelected: 'No changes in the selected files.',
    },
    // src/main/git-push-target.ts
    gitPushTarget: {
      gitIsSetToPush: (named: unknown, key: unknown) =>
        `Git is set to push this branch to “${named}” (${key}), which is not a remote name or address. Change the setting, then push again.`,
      gitIsSetToPush2: (named: unknown, key: unknown) =>
        `Git is set to push this branch to “${named}” (${key}), and this checkout has no remote of that name. Add the remote or change the setting, then push again.`,
    },
    // src/main/git-run.ts
    gitRun: {
      gitDidNotFinishWithin: (subcommand: unknown, seconds: unknown) =>
        `git ${subcommand} did not finish within ${seconds} s and was stopped.`,
      gitExitedWithCode: (code: unknown) => `git exited with code ${code}.`,
      gitWasStopped: 'git was stopped.',
      gitCommandFailed: 'Git command failed.',
    },
    // src/main/git-worktree-list.ts
    gitWorktreeList: {
      unableToListGitWorktrees: 'Unable to list Git worktrees.',
    },
    // src/main/git-worktree-validation.ts
    gitWorktreeValidation: {
      chooseAFolderInsideA: 'Choose a folder inside a Git repository before managing worktrees.',
      worktreeDestinationMustBeInside: 'Worktree destination must be inside the configured worktree container.',
      enterABranchNameFor: 'Enter a branch name for the worktree.',
      branchNamesCannotStartWith: 'Branch names cannot start with a dash.',
      branchNameIsNotValid: (trimmedBranch: unknown) => `Branch name "${trimmedBranch}" is not valid for Git.`,
      chooseABaseRefFor: 'Choose a base ref for the worktree.',
      baseRefsCannotStartWith: 'Base refs cannot start with a dash.',
      baseRefDoesNotResolve: (trimmedBaseRef: unknown) => `Base ref "${trimmedBaseRef}" does not resolve to a commit.`,
      gitWorktreeCommandFailed: 'Git worktree command failed.',
    },
    // src/main/github-repos.ts
    githubRepos: {
      noGitHubTokenIsConfigured: 'No GitHub token is configured.',
      gitHubRejectedTheSavedToken: 'GitHub rejected the saved token. Check it in Settings → Version control.',
      gitHubReturnedHTTP: (status: unknown) => `GitHub returned HTTP ${status}.`,
      gitHubReturnedAnUnexpectedResponse: 'GitHub returned an unexpected response shape.',
      couldNotReachGitHub: 'Could not reach GitHub.',
    },
    // src/main/github-token-store.ts
    githubTokenStore: {
      gitHubTokenIsRequired: 'GitHub token is required.',
    },
    hostedFeed: {
      // src/main/hosted-feed/card-feed-client.ts
      cardFeedClient: {
        gitHubAnswered304NotModified: 'GitHub answered 304 Not Modified, but there is no cached copy.',
        noCardFeedIsAvailable: 'No card feed is available.',
        theCardFeedURLMust: 'The card feed URL must use HTTPS.',
        theCardFeedURLIs: 'The card feed URL is invalid.',
        waitingBeforeTryingGitHubAgain: 'Waiting before trying GitHub again.',
        couldntReachGitHub: (detail: string) => `Couldn't reach GitHub. ${detail}`,
        gitHubAnsweredHTTP: (status: number) => `GitHub answered HTTP ${status}.`,
        theFeedCouldNotBeRead: (detail: string) => `The card feed could not be read. ${detail}`,
      },
      // src/main/hosted-feed/sources-feed-client.ts
      sourcesFeedClient: {
        gitHubAnswered304NotModified: 'GitHub answered 304 Not Modified, but there is no cached copy.',
        noSourcesFeedIsAvailable: 'No sources feed is available.',
        theSourcesFeedURLMust: 'The sources feed URL must use HTTPS.',
        theSourcesFeedURLIs: 'The sources feed URL is invalid.',
        waitingBeforeTryingGitHubAgain: 'Waiting before trying GitHub again.',
        couldntReachGitHub: (detail: string) => `Couldn't reach GitHub. ${detail}`,
        gitHubAnsweredHTTP: (status: number) => `GitHub answered HTTP ${status}.`,
        theFeedCouldNotBeRead: (detail: string) => `The sources feed could not be read. ${detail}`,
      },
    },
    // src/main/installed-skills-service.ts
    installedSkillsService: {
      thisCLIDoesNotDeclare: 'This CLI does not declare skill support.',
      chooseAnAgentCLIAnd: 'Choose an agent CLI and an absolute project folder.',
      refreshTheSkillInventoryBefore: 'Refresh the skill inventory before removing this installation.',
      thisInstallationChangedRefreshAnd: 'This installation changed. Refresh and review it again.',
      thisSkillIsManaged: 'This skill is managed.',
      couldNotReadTheWslHomeFolder:
        'Could not read the WSL home folder, so skills installed inside WSL are not listed.',
      sharedSkills: 'Shared skills',
      sharedWithClaudeCode: 'Shared with Claude Code',
      plugin: (name: string) => `Plugin: ${name}`,
      configuredSkillsFolder: 'Configured skills folder',
      builtIntoCodex: 'Built into Codex',
      managedByAdministrator: 'Managed by administrator',
      cannotReadPluginInstallations: (detail: string) => `Cannot read plugin installations: ${detail}`,
      managedByItsPluginOrAdministrator: 'Managed by its plugin or administrator.',
      linksToSharedStorage: 'This skills folder links to shared storage. Manage it at the source.',
    },
    integrations: {
      // src/main/integrations/launch-integration.ts
      launchIntegration: {
        buildDogForThisLaunch: 'BuildDog, for this launch.',
      },
      // src/main/integrations/launcher.ts
      launcher: {
        aLauncherPointerPathCannot: 'A launcher pointer path cannot contain a line break.',
      },
      // src/main/integrations/remove-integrations.ts
      removeIntegrations: {
        gitCouldNotListThe: 'git could not list the worktrees.',
        gitCouldNotUnlockThe: 'git could not unlock the worktree.',
        tailscaleCouldNotBeAsked: 'Tailscale could not be asked from here.',
        tailscaleDidNotAnswerSo: 'Tailscale did not answer, so the share was left as it is.',
        agentStateHooks: (cli: string | undefined) => `Agent-state hooks${cli ? ` (${cli})` : ''}`,
        statusLine: (cli: string | undefined) => `Status line${cli ? ` (${cli})` : ''}`,
        copiedHookScript: 'Copied hook script',
        mcpServerEntry: (cli: string | undefined) => `BuildDog MCP server entry${cli ? ` (${cli})` : ''}`,
        mcpServerApproval: 'BuildDog MCP server approval',
        pluginCopy: 'BuildDog plugin copy',
        pluginSetting: (name: string) => `BuildDog plugin setting (${name})`,
        marketplaceInPluginList: 'BuildDog marketplace in Claude Code’s plugin list',
        skill: (name: string) => `BuildDog skill ${name}`,
        worktreeGitExcludes: 'Worktree git excludes',
        gitExcludeLines: 'Git exclude lines',
        worktreeLock: 'Worktree lock',
        tailnetShareOf: (port: string) => `Tailnet share of localhost:${port}`,
        linkHandler: (scheme: string) => `${scheme}:// link handler`,
        launcher: 'BuildDog launcher',
        filesInTheDistribution: 'BuildDog’s files in the distribution',
        alreadyGone: 'Already gone.',
        notOursByPath: 'That path is not one BuildDog writes, so it was left alone.',
        repositoryHasItCommitted: 'The repository has it committed, so it was left for the project to remove.',
        repositoryHasThisEntryCommitted:
          'The repository has this entry committed, so it was left for the project to change.',
        fileIsNotValidJson: 'The file is not valid JSON, so it was left as it is.',
        fileIsNotAJsonObject: 'The file is not a JSON object, so it was left as it is.',
        notALauncherFolder: 'That is not a BuildDog launcher folder, so it was left alone.',
        otherFilesAreInTheFolder: 'Files that are not BuildDog’s are in the folder, so it was kept.',
        theRepositoryIsGone: 'The repository is gone.',
        theWorktreeIsGone: 'The worktree is gone.',
        alreadyUnlocked: 'Already unlocked.',
        theLockIsNotThisProfiles: 'The lock is not this profile’s.',
        thePortNowServesSomethingElse: 'The port now serves something else, so it was left alone.',
        noLongerBuildDogsCopy: 'It is no longer BuildDog’s copy.',
        anotherBuildDogsCopyNow: 'It is another BuildDog’s copy now, so it was left alone.',
        changedSinceCopied: 'It was changed since BuildDog copied it, so it was kept.',
        noLongerTheLinkHandler: 'It is no longer BuildDog’s link handler, so it was left alone.',
        couldNotBeReadOrNotOurs: 'The file could not be read or is not ours, so it was left as it is.',
        repositoryHasThisSettingCommitted:
          'The repository has this setting committed, so it was left for the project to change.',
        onlyTheAppCanUnregister: 'Only the app itself can unregister the link handler.',
        keptBecauseAnEntryAbove: 'Kept, because an entry above that runs it could not be removed.',
        keptBecauseAnEntryLeftInPlace: 'Kept, because an entry left in place still runs it.',
      },
      // src/main/integrations/worktree-exclude.ts
      worktreeExclude: {
        gitCouldNotResolveThe: 'git could not resolve the worktree’s git directories.',
        gitCouldNotTurnOn: 'git could not turn on per-worktree configuration.',
        gitCouldNotSetThe: 'git could not set the worktree’s excludes file.',
      },
    },
    chatExport: {
      // src/main/chat-export/chat-export-format.ts
      chatExportFormat: {
        failedSteps: (count: number) => `${count} failed`,
        project: 'Project',
        agent: 'Agent',
        date: 'Date',
      },
      // src/main/chat-export/chat-export-document.ts
      chatExportDocument: {
        chat: 'Chat',
        theTurnFailed: (reason: unknown) => `The turn failed: ${reason}`,
        theTurnFailed2: 'The turn failed',
        interrupted: 'Interrupted',
        dismissedWithoutAnswering: (question: unknown) => `${question} — dismissed without answering`,
      },
      // src/main/chat-export/chat-export-electron.ts
      chatExportElectron: {
        exportChat: 'Export chat',
        export: 'Export',
      },
      // src/main/chat-export/chat-export-pdf.ts
      chatExportPdf: {
        thePageForThePDF: 'The page for the PDF did not load.',
      },
      // src/main/chat-export/chat-export-service.ts
      chatExportService: {
        thisChatHasNoMessages: 'This chat has no messages to export yet.',
        theFileCouldNotBe: 'The file could not be written.',
      },
      // src/main/chat-export/chat-export-source.ts
      chatExportSource: {
        thisChatCouldNotBe: 'This chat could not be found.',
      },
    },
    ipc: {
      // src/main/ipc/browser-ipc.ts
      browserIpc: {
        theCaptureRequestWasIncomplete: 'The capture request was incomplete.',
        thisBrowserTabIsGone: 'This browser tab is gone.',
      },
      // src/main/ipc/canvas-export-dialog.ts
      canvasExportDialog: {
        exportBoardToFolder: 'Export board to folder',
        export: 'Export',
      },
      // src/main/ipc/chat-export-ipc.ts
      chatExportIpc: {
        thatIsNotAFormat: 'That is not a format a chat exports as.',
        thatChatsTranscriptCouldNot: "That chat's transcript could not be read.",
        theChatCouldNotBe: 'The chat could not be exported.',
      },
      // src/main/ipc/environments-ipc.ts
      environmentsIpc: {
        thisWindowHasNoOrigin: 'This window has no origin BuildDog can admit.',
        thatIsNotAMachine: 'That is not a machine this desktop knows.',
      },
      // src/main/ipc/external-url.ts
      externalUrl: {
        noLinkToOpen: 'No link to open.',
        notAValidLink: (url: unknown) => `Not a valid link: ${url}`,
        cannotOpenLinksFromThe: (protocol: unknown) => `Cannot open ${protocol} links from the terminal.`,
      },
      // src/main/ipc/folder-open-ipc.ts
      folderOpenIpc: {
        noFolderWasGivenTo: 'No folder was given to open.',
        isNotInstalled: (app: unknown) => `${app} is not installed.`,
        isOpenedThroughItsCommand: (app: unknown) =>
          `${app} is opened through its command-line shim here, which cannot be given a folder path containing & | < > ^ % ! or ". Open the folder from ${app} instead.`,
        thatSSHMachineIsNot: 'That SSH machine is not saved on this computer.',
        cannotOpenAFolderOn: (app: unknown) => `${app} cannot open a folder on an SSH machine.`,
        exitedWithCode: (command: unknown, code: unknown) => `${command} exited with code ${code}.`,
        theFileManager: 'the file manager',
      },
      // src/main/ipc/git-shell-ipc.ts
      gitShellIpc: {
        createPatch: 'Create patch',
        patch: 'Patch',
      },
      // src/main/ipc/menu-dialog-ipc.ts
      menuDialogIpc: {
        openFolder: 'Open Folder',
        chooseProjectIcon: 'Choose Project Icon',
        openFile: 'Open File',
        images: 'Images',
      },
      // src/main/ipc/ssh-environments-ipc.ts
      sshEnvironmentsIpc: {
        thatSSHMachineIsNot: 'That SSH machine is not one of yours.',
        typeAHost: 'Type a host.',
        whichChatToSignIn: 'Which chat to sign in was not said.',
        thatIsNotAMachine: 'That is not a machine Docker can run on.',
        giveTheContainerAName: 'Give the container a name.',
        typeTheRepositoryToClone: 'Type the repository to clone.',
      },
      // src/main/ipc/studio-window-ticket-ipc.ts
      studioWindowTicketIpc: {
        thisWindowHasNoOrigin: 'This window has no origin BuildDog can admit.',
        thisWindowChangedWhileIt: 'This window changed while it was connecting to BuildDog.',
      },
      // src/main/ipc/third-party-module-ipc.ts
      thirdPartyModuleIpc: {
        extensionIsNotInstalled: (id: unknown) => `Extension "${id}" is not installed.`,
      },
      // src/main/ipc/tours-ipc.ts
      toursIpc: {
        noSuchTour: 'No such tour.',
        nothingToAsk: 'Nothing to ask.',
      },
      // src/main/ipc/window-ipc.ts
      windowIpc: {
        couldNotOpenLink: 'Could not open link.',
      },
    },
    // src/main/keep-awake-store.ts
    keepAwakeStore: {
      keepAwakeSettingNotPersisted: 'Keep-awake setting not persisted',
      theKeepTheComputerAwake:
        'The "Keep the computer awake while agents work" setting could not be written to disk; it applies for this session but will not survive a restart.',
    },
    // src/main/knowledge-root.ts
    knowledgeRoot: {
      openAWorkspaceFolderBefore: 'Open a workspace folder before setting a knowledge folder.',
      knowledgePathMustBeA: 'Knowledge path must be a non-empty relative path.',
      configuredKnowledgePathIsNot: 'Configured knowledge path is not a folder.',
      configuredKnowledgeFolderIsMissing: 'Configured knowledge folder is missing.',
    },
    // src/main/launch-settings-store.ts
    launchSettingsStore: {
      agentLaunchSettingsNotPersisted: 'Agent launch settings not persisted',
      theLaunchSettingsCouldNot:
        'The launch settings could not be written to disk; in-memory values still apply until the app restarts.',
    },
    // src/main/conversation-runtime.ts
    conversationRuntime: {
      thatCommandIdWasAlready:
        'That command id was already used for a different command. Send this one under a new id.',
      conversationSessionIsInvalid: 'Conversation session is invalid.',
      conversationIdentityIsRequired: 'Conversation identity is required.',
      conversationLifecycleOperationIs: 'Conversation lifecycle operation is already in progress.',
      aChatCannotBeStarted: (provider: unknown, servers: unknown) =>
        `A ${provider} chat cannot be started with MCP servers of its own, so it cannot run with ${servers}. Choose a CLI whose chats can: Claude Code, Codex, or an ACP agent.`,
      workspaceFilesAreBeingReverted: 'Workspace files are being reverted.',
      theAgentStoppedWhenThe: 'The agent stopped when the conversation closed.',
      conversationCouldNotStart: 'Conversation could not start.',
      conversationIsBeingDeleted: 'Conversation is being deleted.',
      conversationIsGoingBackTo: 'Conversation is going back to an earlier message.',
      thisConversationIsMovingTo: 'This conversation is moving to a terminal, so the message was not sent.',
      thisConversationContinuesInA:
        'This conversation continues in a terminal, so BuildDog did not send it this message.',
      conversationSessionIsStopped: 'Conversation session is stopped.',
      attachedFilesMustBeAbsolute: 'Attached files must be absolute paths, at most 50.',
      conversationTurnMessageIsRequired: 'Conversation turn message is required.',
      conversationProviderIsUnavailable: 'Conversation provider is unavailable.',
      thisProviderDoesNotSupport: (mode: unknown) => `This provider does not support ${mode} mode.`,
      attachedSkillsCouldNotBe: 'Attached skills could not be loaded.',
      conversationIsNoLongerAvailable: 'Conversation is no longer available.',
      theMessageWasNotSent: 'The message was not sent: the conversation was stopped first.',
      theMessageWasNotSent2: 'The message was not sent: the conversation could not be saved to disk.',
      theAgentsStreamEndedBefore: "The agent's stream ended before the turn finished.",
      theMessageCouldNotBe: 'The message could not be delivered.',
      theConversationCouldNotBe: 'The conversation could not be saved to disk.',
      conversationApprovalRequestIsInvalid: 'Conversation approval request is invalid.',
      thisRequestHasAlreadyBeen: 'This request has already been answered.',
      thisRequestCanOnlyBe: 'This request can only be allowed once.',
      permissionRuleCouldNotBe: 'Permission rule could not be saved.',
      thisConversationProviderCannotChange:
        'This conversation provider cannot change tool permissions mid-conversation.',
      aSubagentCannotRunWith: 'A subagent cannot run with more permission than its parent.',
      conversationSessionIsNotRunning: 'Conversation session is not running.',
      thisChatCannotDoThat: 'This chat cannot do that to its MCP servers.',
      conversationModelIsInvalid: 'Conversation model is invalid.',
      thisConversationProviderCannotChange2: 'This conversation provider cannot change models mid-conversation.',
      conversationSessionHasNoActive: 'Conversation session has no active turn.',
      conversationInterrupted: 'Conversation interrupted.',
      thisChatCannotStopOne: 'This chat cannot stop one agent by itself.',
      thatAgentIsNotRunning: 'That agent is not running any more.',
      thisChatCannotPassA: 'This chat cannot pass a message to one agent.',
      thatAgentCannotBeReached: 'That agent cannot be reached any more.',
      thisChatCannotAnswerA: 'This chat cannot answer a side question.',
      thatSideQuestionIsAlready: 'That side question is already being answered.',
      sideQuestionCanceled: 'Side question canceled.',
      theSideQuestionWasNot: 'The side question was not answered.',
      thatSideQuestionIsNot: 'That side question is not being answered.',
      conversationSessionNotFound: 'Conversation session not found.',
      thisChatsAgentDoesNot: "This chat's agent does not report context usage.",
      theBreakdownCouldNotBe: 'The breakdown could not be read.',
      conversationStopped: 'Conversation stopped.',
      thisChatIsAlreadyMoving: 'This chat is already moving to a terminal.',
      thisChatHasNoCLI: 'This chat has no CLI session behind it for a terminal to resume.',
      theChatIsStillStarting: 'The chat is still starting. Try again in a moment.',
      theAgentHasNotOpened: 'The agent has not opened its CLI session yet. Try again in a moment.',
      thisChatHasNoCLI2: 'This chat has no CLI session yet. Send it a message first.',
      thisChatWasForkedFrom:
        'This chat was forked from another and has no CLI session of its own yet. Send it a message first, so a terminal resumes the fork and not the chat it came from.',
      thisChatWasTakenBack:
        'This chat was taken back to an earlier message. Send it a message first, so a terminal resumes it from where it now stands.',
      theAgentStoppedWhenThe2: 'The agent stopped when the conversation moved to a terminal.',
      workspaceRootIsRequired: 'Workspace root is required.',
      workspacePathIsUnavailable: 'Workspace path is unavailable.',
      conversationProviderIsNotInstalled: 'Conversation provider is not installed.',
      conversationProviderAdapterIsNot: 'Conversation provider adapter is not trusted for execution.',
      conversationProviderSecretIsNot: 'Conversation provider secret is not configured.',
      conversationProviderAdapterIs: 'Conversation provider adapter is unavailable.',
      conversationProviderSecretResolverIs: 'Conversation provider secret resolver is unavailable.',
      commandReceiptsAreUnavailable: 'Command receipts are unavailable.',
      conversationCommandFailed: 'Conversation command failed.',
      conversationAndToolIdentityAre: 'Conversation and tool identity are required.',
      conversationAndEventIdentityAre: 'Conversation and event identity are required.',
      thisChatHasNoSuch: 'This chat has no such event.',
      conversationTranscriptIsUnavailable: 'Conversation transcript is unavailable.',
      aConversationTitleIsRequired: 'A conversation title is required.',
      conversationWasNotFound: 'Conversation was not found.',
      stopTheActiveConversationTurn: 'Stop the active conversation turn before deleting it.',
      conversationTranscriptRequestIs: 'Conversation transcript request is invalid.',
      permissionRulesAreUnavailable: 'Permission rules are unavailable.',
      permissionRuleCouldNotBe2: 'Permission rule could not be revoked.',
      aWorkspaceLifecycleOperationIs: 'A workspace lifecycle operation is already in progress.',
      stopTheRunningTurnBefore: 'Stop the running turn before reverting files.',
      theMessageToEditIs: 'The message to edit is invalid.',
      stopTheRunningTurnBefore2: 'Stop the running turn before editing an earlier message.',
      thisAgentCannotGoBack: 'This agent cannot go back to an earlier message.',
      theConversationCouldNotGo: 'The conversation could not go back.',
      thisAgentCannotHandA: 'This agent cannot hand a chat off to a new session.',
      thisChatIsHandedOff: 'This chat is handed off already: your next message starts the new session.',
      chat: 'Chat',
      thisChatHasNoMessages: 'This chat has no messages to hand off yet.',
      theConversationCouldNotBe2: 'The conversation could not be handed off.',
      thatMessageIsNoLonger: 'That message is no longer in this conversation.',
      thereIsNoRecordOf:
        'There is no record of where the agent stood before this message, so the conversation cannot go back to it.',
      aForkNeedsAChat: 'A fork needs a chat of its own.',
      theMessageToForkFrom: 'The message to fork from is invalid.',
      stopTheRunningTurnBefore3: 'Stop the running turn before forking from an earlier message.',
      theChatToForkInto: 'The chat to fork into already has a conversation.',
      thisAgentCannotBeForked: 'This agent cannot be forked.',
      theForkCouldNotBe: 'The fork could not be saved to disk.',
      theConversationCouldNotBe3: 'The conversation could not be forked.',
      theSessionToImportIs: 'The session to import is required.',
      theChatToImportInto: 'The chat to import into is in use.',
      theChatToImportInto2: 'The chat to import into already has a conversation.',
      theImportedConversationCouldNot: 'The imported conversation could not be saved to disk.',
      theConversationCouldNotBe4: 'The conversation could not be imported.',
      conversationTurnIsAwaitingApproval: 'Conversation turn is awaiting approval.',
      conversationTurnIsAlreadyIn: 'Conversation turn is already in progress.',
      thisMessageWasWrittenA: 'This message was written a while ago and was not sent. Send it again to send it now.',
      theAppClosedWhileThis: 'The app closed while this turn was streaming.',
      onlyAReplyThatHas: 'Only a reply that has finished can be forked from.',
      thatReplyIsNoLonger: 'That reply is no longer in this conversation.',
      requestKindNames: {
        tool: 'a tool permission',
        question: 'a question',
        plan: 'a plan',
      } as Record<string, string>,
      thisRequestIsNot: (asked: string | undefined, answered: string | undefined) =>
        `This request is ${asked ?? 'another kind of request'}, not ${answered}.`,
    },
    // src/main/studio-mcp-sync.ts
    studioMcpSync: {
      alwaysOnLocalControlSurface: 'Always-on local control surface for BuildDog.',
    },
    studioRpc: {
      // src/main/studio-rpc/desktop-updates.ts
      desktopUpdates: {
        buildDogCouldNotCheckFor: 'BuildDog could not check for an update in time. Try again in a moment.',
        thisBuildDogIsUpTo: (version: unknown) => `This BuildDog is up to date: it runs ${version}.`,
        thisBuildDogsUpdateChannelOffers: (target: string | null, targetVersion: string) =>
          `This BuildDog's update channel offers ${target ?? 'no update'}, not ${targetVersion}.`,
      },
      // src/main/studio-rpc/studio-chat-backend.ts
      studioChatBackend: {
        isUnavailableHere: (what: unknown) => `${what} is unavailable here.`,
        changingModelsMidConversationIs: 'Changing models mid-conversation is unavailable.',
        checkpointsAreUnavailable: 'Checkpoints are unavailable.',
        editingAnEarlierMessageIs: 'Editing an earlier message is unavailable.',
        handingAChatOffIs: 'Handing a chat off is unavailable.',
        attachmentsAreUnavailable: 'Attachments are unavailable.',
        plansAreUnavailable: 'Plans are unavailable.',
        aCommandListIsAsked: 'A command list is asked for with a chat CLI and an absolute folder.',
        readingWhatFillsAChats: 'Reading what fills a chat’s context window is unavailable.',
      },
      // src/main/studio-rpc/studio-conversation-backend.ts
      studioConversationBackend: {
        noEligibleConversationOnThis: 'No eligible conversation on this machine has that id.',
        thatPictureIsNotIn: 'That picture is not in this conversation.',
        theChatsFolderCouldNot: (message: unknown) => `The chat's folder could not be made: ${message}`,
        thereIsNoFolderOn: (folder: unknown) => `There is no folder ${folder} on this machine.`,
      },
      // src/main/studio-rpc/studio-local-app-store.ts
      studioLocalAppStore: {
        nameTheAppSoIt: 'Name the app, so it can be told apart in Settings and in the audit.',
        giveTheAppAtLeast: 'Give the app at least one thing it may do.',
        chooseTheLoosestPermissionPreset: 'Choose the loosest permission preset its chats may run on.',
        tooManyPairingCodesAre: 'Too many pairing codes are waiting. Cancel one first.',
        appsArePairedAlreadyRevoke: (maxApps: unknown) => `${maxApps} apps are paired already. Revoke one first.`,
        thatPairingCodeIsNot: 'That pairing code is not valid. Mint a new one in BuildDog’s Settings.',
        thePairingCouldNotBe: (error: unknown) => `The pairing could not be saved: ${error}`,
      },
      // src/main/studio-rpc/studio-rpc-service.ts
      studioRpcService: {
        thisAppIsNotPaired:
          'This app is not paired with BuildDog, or its pairing was revoked. Pair it again in Settings.',
        thisBuildDogIsNotServing:
          'This BuildDog is not serving the local app socket, so it cannot pair or revoke apps.',
      },
    },
    // src/main/tailnet-notifications.ts
    tailnetNotifications: {
      wantsAccessToBuildDog: (deviceName: unknown) => `${deviceName} wants access to BuildDog`,
      anMCPClientIsSigning:
        'An MCP client is signing in. Open BuildDog and enter the code its sign-in page shows to allow it.',
      pairRequestFrom: (who: unknown) => `Pair request from ${who}`,
      openBuildDogToEnterIts: 'Open BuildDog to enter its code and allow it. It expires in five minutes.',
      pairedWith: (machine: unknown) => `Paired with ${machine}`,
      bothWaysItsWorkspacesAnd: 'Both ways. Its workspaces and chats are in the Mesh, and it can open this device.',
      itsWorkspacesAndChatsAre: 'Its workspaces and chats are in the Mesh.',
      declined: (machine: unknown) => `${machine} declined`,
      someoneThereSaidNoAsk: 'Someone there said no. Ask again when it suits.',
      didNotAnswerInTime: (machine: unknown) => `${machine} did not answer in time`,
      askAgainWhenSomeoneIs: 'Ask again when someone is at it.',
      pairingWithDidNotComplete: (machine: unknown) => `Pairing with ${machine} did not complete`,
      revokedThisDevice: (machineName: unknown) => `${machineName} revoked this device`,
      itsPairingWasTakenBack:
        'Its pairing was taken back over there. Pair again from Settings → Remote when you want it back.',
    },
    // src/main/terminal-launch.ts
    terminalLaunch: {
      terminalWorkingDirectoryDoesNot: (dirPath: unknown) => `Terminal working directory does not exist: ${dirPath}`,
    },
    // src/main/terminal-runtime.ts
    terminalRuntime: {
      aTerminalIsStartingIn: 'a terminal is starting in it',
      thisAgentTerminalDidNot: 'This agent terminal did not say which CLI to launch, so nothing was started.',
      cannotTakeThisTerminalsStartup: (label: unknown) => `${label} cannot take this terminal's startup script.`,
      couldntWriteThisTerminalsStartup: (label: unknown, error: unknown) =>
        `Couldn't write this terminal's startup script into ${label}: ${error}`,
      agentCLICannotBeResumed: (cli: unknown) =>
        `Agent CLI "${cli}" cannot report agent status (its plugin declares no lifecycle-hook support), so this session cannot be resumed as an agent. Its frozen view is kept.`,
      agentCLICannotBeSelected: (cli: unknown) =>
        `Agent CLI "${cli}" cannot report agent status (its plugin declares no lifecycle-hook support), so it is not selectable as an agent.`,
    },
    textGeneration: {
      // src/main/text-generation/text-generation-service.ts
      textGenerationService: {
        hasNoTextGenerationBackend: (cli: unknown) => `${cli} has no text generation backend.`,
        noModelWasChosenFor: 'No model was chosen for text generation.',
        wasStopped: (cli: unknown) => `${cli} was stopped.`,
        didNotAnswerInTime: (cli: unknown) => `${cli} did not answer in time.`,
        answeredWithAnError: (cli: unknown, reason: unknown) => `${cli} answered with an error: ${reason}`,
        returnedNoUsableAnswer: (cli: unknown) => `${cli} returned no usable answer.`,
        noPluginManifestFoundFor: (cli: unknown) => `No plugin manifest found for "${cli}".`,
        theAvailabilityProbeFailed: 'the availability probe failed',
        couldNotBeProbed: (cli: unknown, error: unknown) => `${cli} could not be probed: ${error}`,
        isNotInstalledOnThis: (cli: unknown) => `${cli} is not installed on this machine.`,
        couldNotBeStarted: (cli: unknown, spawnError: unknown) => `${cli} could not be started: ${spawnError}`,
        printedFarMoreThanAn: (cli: unknown) => `${cli} printed far more than an answer, and was stopped.`,
        exitedWith: (cli: unknown, code: unknown, reason: unknown) => `${cli} exited ${code}: ${reason}`,
        exited: (cli: unknown, code: unknown) => `${cli} exited ${code}.`,
      },
    },
    tours: {
      // src/main/tours/tour-git.ts
      tourGit: {
        gitDiffFailed: 'git diff failed.',
      },
      // src/main/tours/tour-service.ts
      tourService: {
        noTourInThisWorkspace: (tourId: unknown) => `No tour "${tourId}" in this workspace.`,
        thatTourWasClosed: 'That tour was closed.',
        noStepSteps: (stepId: unknown, steps: unknown) => `No step "${stepId}". Steps: ${steps}.`,
        nothingToAsk: 'Nothing to ask.',
        theAgentThatWroteThis: 'The agent that wrote this tour is no longer running.',
        agentsCannotBeLaunchedFrom: 'Agents cannot be launched from here.',
        thatStepIsNoLonger: 'That step is no longer in the tour.',
      },
    },
    // src/main/update-install-note.ts
    updateInstallNote: {
      buildDogIsStillOn: (failureReason: unknown, fromVersion: unknown) =>
        `${failureReason} BuildDog is still on ${fromVersion}.`,
      theInstallerDidNotFinish: (fromVersion: unknown) =>
        `The installer did not finish, so BuildDog is still on ${fromVersion}.`,
      theInstallerDidNotFinishNeedsAdministrator: (fromVersion: string, installDir: string | null) =>
        `The installer did not finish, so BuildDog is still on ${fromVersion}. Installing into ${installDir ?? 'this folder'} needs administrator permission.`,
    },
    // src/main/update-service.ts
    updateService: {
      anUpdateIsBeingInstalled: 'An update is being installed.',
      updateChecksAreOnlyAvailable: 'Update checks are only available in packaged builds.',
      buildDogIsAvailable: (version: unknown) => `BuildDog ${version} is available.`,
      noDownloadedUpdateIsReady: 'No downloaded update is ready to install.',
      restartingToInstallUpdate: 'Restarting to install update.',
    },
    usageLimits: {
      // src/main/usage-limits/sources.ts
      sources: {
        monthlyCreditLimit: 'Monthly credit limit',
      },
    },
    usage: {
      // src/main/usage/usage-mesh.ts
      usageMesh: {
        couldNotBeReadOn: 'Could not be read on that machine.',
        answeredWithUsageThisBuild: (machineName: unknown) =>
          `${machineName} answered with usage this build cannot read. Update BuildDog on both machines.`,
      },
      // src/main/usage/usage-service.ts
      usageService: {
        theAppIsShuttingDown: 'The app is shutting down.',
        theUsageScanWorkerStopped: (code: unknown) => `The usage scan worker stopped (exit code ${code}).`,
      },
    },
    visual: {
      // src/main/visual/visual-preview.ts
      visualPreview: {
        theVisualCouldNotBe: 'The visual could not be read.',
        thePreviewDidNotFinish: (seconds: unknown) => `The preview did not finish within ${seconds} seconds.`,
        thePreviewFailed: (error: unknown) => `The preview failed: ${error}`,
      },
    },
    // src/main/window-factory.ts
    windowFactory: {
      diagnostics: (productName: unknown) => `${productName} Diagnostics`,
    },
    // src/main/windows-update-install.ts
    windowsUpdateInstall: {
      cannotPassToTheInstaller: (installDir: unknown) => `Cannot pass "${installDir}" to the installer as its folder.`,
      windowsCouldNotStartThe: (detail: unknown) =>
        `Windows could not start the installer as an administrator: ${detail}`,
      windowsCouldNotStartTheExitCode: (exitCode: number | null) =>
        `Windows could not start the installer as an administrator (exit code ${exitCode ?? 'none'}).`,
    },
    // src/main/workspace-git-info.ts
    workspaceGitInfo: {
      theWorkspaceHasNoFolder: 'The workspace has no folder.',
      theWorkspacesFolderIsOn: "The workspace's folder is on another machine.",
      theWorkspacesFolderIsNot: "The workspace's folder is not in a git repository.",
      gitCouldNotReadTheWorkspace: (reason: string | null) =>
        `git could not read the workspace: ${reason ?? 'unknown error'}`,
    },
    // src/main/workspace-registry-service.ts
    workspaceRegistryService: {
      noViewWaitsOn: (route: unknown) => `No view waits on "${route}".`,
      noViewIsOfA: (route: unknown) => `No view is of a chat on "${route}".`,
      noWindowHolds: (chat: unknown) => `No window holds "${chat}".`,
      aNewerLayoutOfIs: (chat: unknown) =>
        `A newer layout of "${chat}" is already applied; this window is behind and converges on it.`,
      workspaceWasRemovedTheEdit: (workspaceId: unknown) =>
        `Workspace "${workspaceId}" was removed; the edit was not applied.`,
      workspaceIsNotInThe: (workspaceId: unknown) => `Workspace "${workspaceId}" is not in the registry.`,
      workspaceModeWasRetiredThe: (mode: unknown) =>
        `Workspace mode "${mode}" was retired; the workspace was not added to the registry.`,
    },
    // src/main/workspace-skills-service.ts
    workspaceSkillsService: {
      workspaceRootDoesNotExist: 'Workspace root does not exist.',
      noSkillsDirectoryHereYet: 'No skills directory here yet.',
    },
    // src/main/workspace-store.ts
    workspaceStore: {
      aWorkspaceStoreIsKept: (root: unknown) =>
        `A workspace store is kept for a folder on this computer, not for ${root}.`,
    },
    // src/main/workspace-sync-service.ts
    workspaceSyncService: {
      workspaceWasAcceptedButIs: (id: unknown) =>
        `Workspace "${id}" was accepted but is not readable from the registry.`,
    },
    worktreePool: {
      // src/main/worktree-pool/chat-folder-guard.ts
      chatFolderGuard: {
        noProjectIsRecordedFor: (folder: unknown) =>
          `No project is recorded for ${folder}, so its worktree cannot come back.`,
        thisChatsWorktreeCouldNot: (message: unknown) => `This chat’s worktree could not be brought back: ${message}`,
      },
      // src/main/worktree-pool/pool-eviction.ts
      poolEviction: {
        onlyAWorktreeThatIs: 'Only a worktree that is ready to reuse can be cleared.',
        somethingIsRunningOrStarting: 'Something is running or starting in that worktree.',
        gitCleanFailed: 'git clean failed.',
        clearedTheNextAgentIn: 'Cleared. The next agent in it runs the install from the start.',
      },
      // src/main/worktree-pool/pool-held-actions.ts
      poolHeldActions: {
        thatWorktreeIsNotHeld: 'That worktree is not held.',
        thatWorktreeIsBusy: 'That worktree is busy.',
        somethingIsRunningOrStarting: 'Something is running or starting in that worktree.',
        keptAsAnOrdinaryWorktree: 'Kept as an ordinary worktree. It is no longer part of the pool.',
        aIsInProgressFinish: (operation: unknown) =>
          `A ${operation} is in progress. Finish it in a terminal, or discard.`,
        couldNotCreateABranch: 'Could not create a branch.',
        gitAddFailed: 'git add failed.',
        gitCommitFailed: 'git commit failed.',
        gitStashFailed: 'git stash failed.',
        couldNotAbortThe: (operation: unknown) => `Could not abort the ${operation}.`,
        gitResetFailed: 'git reset failed.',
        gitCleanFailed: 'git clean failed.',
        doneButTheWorktreeIs: (reason: unknown) => `Done, but the worktree is still held (${reason}).`,
        returnedToThePool: 'Returned to the pool.',
      },
      // src/main/worktree-pool/pool-idle.ts
      poolIdle: {
        usedAgo: (span: unknown) => `used ${span} ago`,
        gitUsedItAgo: (span: unknown) => `git used it ${span} ago`,
      },
      // src/main/worktree-pool/pool-lease.ts
      poolLease: {
        theWorktreePoolIsShutting: 'The worktree pool is shutting down.',
        theWorktreePoolIsOff: 'The worktree pool is off.',
        doesNotReduceToA: (name: unknown) => `"${name}" does not reduce to a usable branch name.`,
        notAGitRepositoryWith: 'Not a git repository with a main checkout.',
        notAGitRepository: 'Not a git repository.',
        isNotAValidBranch: (branch: unknown) => `"${branch}" is not a valid branch name.`,
        branchAlreadyExistsChooseA: (branch: unknown) =>
          `Branch "${branch}" already exists. Choose a different worktree name.`,
        thisRepositoryHasNoDefault: 'This repository has no default branch to fork from.',
        couldNotCreateAPool: 'Could not create a pool worktree.',
        couldNotMoveANew: 'Could not move a new pool worktree.',
        couldNotCreate: (branch: unknown) => `Could not create ${branch}.`,
        noPoolWorktreePassedIts: 'No pool worktree passed its checks.',
        thePoolIsCatchingThis: 'the pool is catching this worktree up',
        theRepositoryHasNoDefault: 'The repository has no default branch to catch up to.',
        couldNotFastForwardTo: (ref: unknown) => `Could not fast-forward to ${ref}.`,
        couldNotReadTheWorktree: (path: unknown, message: unknown) =>
          `Could not read the worktree this chat used at ${path}: ${message}`,
        branchNoLongerExistsSo: (branch: unknown) =>
          `Branch "${branch}" no longer exists, so the worktree cannot be recreated.`,
        couldNotCheckTheWorktree:
          'Could not check the worktree this chat used for ignored files its branch would overwrite.',
        couldNotCheckOutAgain: (branch: unknown) => `Could not check out ${branch} again.`,
        anotherBuildDogIsUsingThisPool: 'Another BuildDog is using this repository’s pool.',
        anotherBuildDogIsUsingThisWorktreePool: 'Another BuildDog is using this repository’s worktree pool.',
        thePoolIsFull: (maxSlots: number, held: string, soonest: { slot: string; minutes: number } | null) =>
          `The pool already has ${maxSlots} worktrees, and none can be given back now. ${held}.${soonest ? ` ${soonest.slot} may come free in ${soonest.minutes} minute${soonest.minutes === 1 ? '' : 's'}, if nothing else holds it.` : ''} Commit and push what is done, close what you are not using, or raise the limit in Settings ▸ Worktrees.`,
        thePoolAlreadyHasWorktrees: (maxSlots: number) => `The pool already has ${maxSlots} worktrees.`,
        theWorktreeThisChatUsedIsOnAnotherBranch: (path: string, current: string | null, branch: string) =>
          `The worktree this chat used at ${path} is on ${current ?? 'a detached HEAD'} now, not ${branch}.`,
        theWorktreeThisChatUsedIsHeld:
          'The worktree this chat used is held in the worktree pool with changes in it. Commit, stash or discard them in the Worktree manager, then open the chat again.',
        theWorktreeThisChatUsedWasGivenAway: (path: string, branch: string | null) =>
          `The worktree this chat used at ${path} has since been given to another agent${branch !== null ? ` (${branch})` : ''}.`,
        theWorktreeThisChatUsedChanged:
          'The worktree this chat used changed while it was in the pool; it is held in the Worktree manager.',
        theWorktreeThisChatUsedHasIgnoredFiles: (paths: string) =>
          `The worktree this chat used has ignored files its branch would overwrite (${paths}). Clear its ignored files in Settings ▸ Worktrees, then open the chat again.`,
      },
      // src/main/worktree-pool/pool-recovery.ts
      poolRecovery: {
        theAppStoppedDuringAn: 'the app stopped during an action on this slot',
        foundInThePoolContainer: 'found in the pool container without a record',
      },
      // src/main/worktree-pool/pool-return.ts
      poolReturn: {
        nobodyOnRecordCanCome: 'nobody on record can come back to it',
        itChangedWhileItWas: 'it changed while it was checked',
        leasedRecentlyNotRecordedIn: 'leased recently; not recorded in use yet',
      },
      // src/main/worktree-pool/slot-git.ts
      slotGit: {
        gitStatusFailed: 'git status failed',
      },
      // src/main/worktree-pool/worktree-inventory.ts
      worktreeInventory: {
        gitCouldNotListIts: 'git could not list its worktrees.',
        itIsInTheWorktree: 'It is in the worktree pool; remove it as a pool worktree.',
        aTerminalOrAChat: 'A terminal or a chat is working in it. Close it first.',
        itsFolderIsGoneAlready: 'Its folder is gone already; prune it instead.',
        couldNotReadItsStatus: (message: unknown) => `Could not read its status: ${message}`,
        itHasUncommittedChangesCommit: 'It has uncommitted changes. Commit, stash or discard them first.',
        itHoldsCommitsNoBranch: 'It holds commits no branch has. Put them on a branch first.',
        itHasEditsGitStatus: (paths: unknown) => `It has edits git status does not show (${paths}), so it is kept.`,
        couldNotCheckItsIgnored: 'Could not check its ignored files, so it is kept.',
        itHoldsTheHistoryOf:
          'It holds the history of a chat that is not settled. Settle or delete the chat to let it go.',
        removingWorktreesIsNotAvailable: 'Removing worktrees is not available here.',
        gitDidNotRemoveIt: 'Git did not remove it.',
        itHasIgnoredFilesThat: (shown: string, more: number) =>
          `It has ignored files that may be someone’s work (${shown}${more > 0 ? ` and ${more} more` : ''}), so it is kept.`,
      },
      // src/main/worktree-pool/worktree-pool-service.ts
      worktreePoolService: {
        movedTo: (ref: unknown) => `Moved to ${ref}.`,
        leftAsItIsIt: 'Left as it is: it has been worked in.',
        noSuchLease: 'No such lease.',
        anotherBuildDogIsUsingThis: 'Another BuildDog is using this pool.',
        thisRepositoryHasNoWorktree: 'This repository has no worktree pool.',
        noSuchWorktreeInThe: 'No such worktree in the pool.',
        removed: 'Removed.',
        returnedToThePool: 'Returned to the pool.',
        heldItHasChangesA: 'Held: it has changes a person should look at.',
        somethingIsRunningOrStarting: 'Something is running or starting in it; the next sweep returns it.',
      },
    },
    // src/main/worktree-submodule-removal.ts
    worktreeSubmoduleRemoval: {
      couldNotInspectAStored: (dir: unknown) => `could not inspect a stored submodule at ${dir}`,
      tooManyStoredSubmoduleFolders: 'too many stored submodule folders to inspect',
      couldNotRead: (dir: unknown) => `could not read ${dir}`,
      aSubmoduleHasCommitsNo: (dir: unknown) => `a submodule has commits no remote-tracking branch holds (${dir})`,
      filesInSubmoduleFolderWhich: (sub: unknown) => `files in submodule folder ${sub}, which is not checked out`,
      changedPaths: (count: number) => `${count} changed path(s)`,
      submoduleChangedPaths: (sub: string, count: number) => `submodule ${sub}: ${count} changed path(s)`,
      submoduleDetail: (sub: string, detail: string) => `submodule ${sub}: ${detail}`,
    },
    artifacts: {
      // src/main/artifacts/artifacts-hosts.ts
      artifactsHosts: {
        rebuiltThisMachinesCopy: (siteUrl: string, artifacts: number) =>
          `Rebuilt this machine’s copy of the site from ${siteUrl} (${artifacts} artifact${artifacts === 1 ? '' : 's'}).`,
        tookArtifactsPublishedElsewhere: (count: number, siteUrl: string) =>
          `Took ${count} artifact${count === 1 ? '' : 's'} published elsewhere from ${siteUrl}.`,
        uploadedTheSite: (uploaded: number, files: number) =>
          `Uploaded the site: ${uploaded} new file${uploaded === 1 ? '' : 's'} of ${files}.`,
        githubPagesCouldNotBuild:
          'GitHub Pages could not build the site; its error is under the repository’s Actions (the “pages build and deployment” run).',
        githubPagesStillBuilding: (siteUrl: string) =>
          `GitHub Pages is still building the site for the first time; it will be at ${siteUrl} in a few minutes.`,
        behindCloudflareAccess: (siteUrl: string, settingsPage: string) =>
          `${siteUrl} is behind Cloudflare Access, so BuildDog cannot read it back to bring this machine’s copy of the site up to date, and something was published to it from elsewhere since this machine last did. Publish from the machine that did, or set a source repository under Advanced on ${settingsPage} so every machine shares one copy.`,
        couldNotReadSiteToBringCopyUp: (siteUrl: string, reason: string) =>
          `Could not read ${siteUrl} to bring this machine’s copy of the site up to date: ${reason}`,
        pages: 'Pages',
        turnedOnGitHubPagesFor: (repository: unknown) => `Turned on GitHub Pages for ${repository}, from main.`,
        gitHubPagesIsOnBut: (branch: unknown) =>
          `GitHub Pages is on but builds ${branch}; set it to deploy from main, / (root), in the repository’s Settings ▸ Pages.`,
        foundGitHubPagesOnServing: 'Found GitHub Pages on, serving main.',
        build: 'Build',
        gitHubPagesBuiltTheSite: 'GitHub Pages built the site.',
        site: 'Site',
        gitHubPages: (repository: unknown) => `GitHub Pages (${repository})`,
        copy: 'Copy',
        upload: 'Upload',
        aDryRunOfThe: (files: unknown, uploaded: unknown) =>
          `A dry run of the upload went through: ${files} files, ${uploaded} of them new. Nothing was deployed.`,
        cloudflarePages: (projectName: unknown) => `Cloudflare Pages (${projectName})`,
        nowhereToPublishYet: (settingsPage: string, setupTool: string) =>
          `Artifacts have nowhere to be published yet. The person chooses GitHub Pages or Cloudflare Pages on ${settingsPage}, or you can offer to set it up with ${setupTool} (a GitHub repository, or a Cloudflare API token, from the person); BuildDog asks the person to confirm before anything is changed.`,
        savedToButNotLive: (storeLabel: string, reason: string) => `Saved to ${storeLabel}, but not live: ${reason}`,
        savedButNotLiveOnCloudflare: (storeLabel: string | null, reason: string) =>
          `${storeLabel !== null ? `Saved to ${storeLabel}` : 'Saved on this machine'}, but not live on Cloudflare Pages yet: ${reason} The next publish or update uploads it again.`,
      },
      // src/main/artifacts/artifact-bundle.ts
      artifactBundle: {
        isOutsideTheFoldersThis: (path: unknown) =>
          `${path} is outside the folders this chat may publish from (its project, its worktree), so nothing was published.`,
        theFolderHoldsMoreThan: (files: unknown) => `The folder holds more than ${files} files; publish a smaller one.`,
        isNotAFileIn: (entry: unknown, folder: unknown) => `"${entry}" is not a file in ${folder}.`,
        theFolderHasPagesAnd: (count: unknown) =>
          `The folder has ${count} pages and no index.html; say which to open with "entry".`,
        theFolderHasNoHTML: 'The folder has no HTML page to publish.',
        isNotAnAbsolutePath: (path: unknown) => `"${path}" is not an absolute path.`,
        nothingIsAt: (target: unknown) => `Nothing is at ${target}.`,
        isNotAnHTMLPage: (target: unknown) => `${target} is not an HTML page (.html or .htm).`,
        isNotAStylesheetAn: (sheet: unknown) => `"${sheet}" is not a stylesheet (an absolute path to a .css file).`,
        thePageReachesMoreThan: (files: unknown) => `The page reaches more than ${files} files; publish a smaller one.`,
        isOverMB: (source: unknown, megabytes: unknown) => `${source} is over ${megabytes} MB.`,
        thePageAndWhatIt: (megabytes: unknown) => `The page and what it references come to over ${megabytes} MB.`,
      },
      // src/main/artifacts/artifacts-service.ts
      artifactsService: {
        thumbnailIsAnAbsolutePath: '"thumbnail" is an absolute path to a PNG, JPEG or WebP picture.',
        theThumbnailIsOver5: 'The thumbnail is over 5 MB.',
        theThumbnailIsOutsideThe:
          'The thumbnail is outside the folders this chat may publish from (its project, its worktree).',
        wouldBeWrittenOutsideThe: (path: unknown) => `${path} would be written outside the artifact.`,
        setUpTheArtifactsSite: 'Set up the artifacts site',
        isNotAnArtifactSlug: (slug: unknown) => `"${slug}" is not an artifact slug.`,
        publishV: (slug: unknown, version: unknown, title: unknown) => `Publish ${slug} v${version}: ${title}`,
        nothingWasPublished: 'Nothing was published.',
        refreshTheArtifactsSite: `Refresh the artifacts site`,
        update: (slug: unknown, changes: unknown) => `Update ${slug}: ${changes}`,
        nothingWasChanged: 'Nothing was changed.',
        remove: (slug: unknown, title: unknown) => `Remove ${slug}: ${title}`,
        thereIsNoArtifactArtifacts: (slug: unknown) => `There is no artifact "${slug}". artifacts.list names them.`,
      },
      // src/main/artifacts/artifacts-setup-consent.ts
      artifactsSetupConsent: {
        publishArtifactsWithGitHubPages: 'Publish artifacts with GitHub Pages?',
        setUpGitHubPages: 'Set up GitHub Pages',
        dontAllow: 'Don’t allow',
        publishArtifactsWithCloudflarePages: 'Publish artifacts with Cloudflare Pages?',
        setUpCloudflarePages: 'Set up Cloudflare Pages',
        repositoryOnHost: (repository: string, host: string | undefined) =>
          host ? `${repository} on ${host}` : repository,
        gitHubPagesDetail: (agentName: string | null, repository: string) =>
          [
            `${agentName ?? 'An agent'} asks to set this up.`,
            '',
            `Repository: ${repository}`,
            '',
            'BuildDog will push the gallery to its main branch, turn on GitHub Pages for it if it is off, and publish agents’ pages there from now on.',
            'A Pages site is public on the internet, even for a private repository, unless your organization limits it to members.',
            '',
            'You can change this on Settings ▸ Artifacts at any time.',
          ].join('\n'),
        cloudflarePagesDetail: (
          agentName: string | null,
          account: string | null,
          project: string,
          sourceRepository: string | null,
        ) =>
          [
            `${agentName ?? 'An agent'} asks to set this up.`,
            '',
            `Account: ${account ?? 'the one the token can see'}`,
            `Project: ${project} (made if there is none)`,
            ...(sourceRepository ? [`Source repository: ${sourceRepository}`] : []),
            '',
            'BuildDog will keep the API token the agent was given in this computer’s secure storage, upload the gallery to the project, and publish agents’ pages there from now on.',
            '',
            'You can change this on Settings ▸ Artifacts at any time.',
          ].join('\n'),
      },
      // src/main/artifacts/artifacts-setup.ts
      artifactsSetup: {
        setUpTheArtifactsSite: 'Set up the artifacts site',
        site: 'Site',
        gallery: 'Gallery',
        theGalleryIsOnMain: 'The gallery is on main.',
        aPIToken: 'API token',
        account: 'Account',
        theTokenCannotSeeThat: 'The token cannot see that account. Pick one it can.',
        theTokenCanSeeAccounts: (count: unknown) => `The token can see ${count} accounts. Pick the one to publish to.`,
        foundAccount: (name: unknown) => `Found account ${name}.`,
        project: 'Project',
        createdProject: (name: unknown) => `Created project ${name}.`,
        foundProject: (name: unknown) => `Found project ${name}.`,
        gitHubPagesServesARepository:
          'GitHub Pages serves a repository on github.com or a GitHub Enterprise Server; give its address.',
        gitHubPagesIsSetUpThroughCli: 'GitHub Pages is set up through the GitHub CLI, which this build cannot reach.',
        notACloudflareApiToken:
          'That does not look like a Cloudflare API token. Paste the token itself, as Cloudflare showed it.',
        pasteAnApiToken: 'Paste an API token with the Cloudflare Pages Edit permission.',
        tokenCanSeeNoAccount:
          'This token can see no Cloudflare account, so there is nowhere to publish. Make a token with Account › Cloudflare Pages › Edit on the account to use (Create a token, on this page).',
        pagesProjectNameRule: 'A Pages project name is lowercase letters, digits and hyphens, at most 58 characters.',
        projectDeploysFromItsOwnConnection: (name: string, sourceType: unknown, defaultName: boolean) =>
          `A Pages project named ${name} already exists and deploys from its own ${sourceType} connection, so it takes no upload from BuildDog. ${defaultName ? 'Give another project name under Advanced.' : 'Choose another project name under Advanced.'}`,
        projectHoldsASiteNotPublishedHere: (name: string, defaultName: boolean) =>
          `A Pages project named ${name} already holds a site BuildDog did not publish, which publishing would replace. ${defaultName ? 'Give another project name under Advanced.' : 'Choose another project name under Advanced.'}`,
        cloudflarePagesProject: (name: string) => `Cloudflare Pages project ${name}`,
        chooseGitHubOrCloudflarePages: 'Choose GitHub Pages or Cloudflare Pages.',
        settingUpArtifactsFailed: (reason: string) => `Setting up artifacts failed: ${reason}`,
        theSettingCouldNotBeSaved: (code: string | null) =>
          `The setting could not be saved (${code ?? 'an error'}). Try again.`,
      },
      // src/main/artifacts/artifacts-store.ts
      artifactsStore: {
        keptMovingWhileThisWas: (label: unknown, attempts: unknown) =>
          `${label} kept moving while this was published (${attempts} tries). Try again in a moment.`,
        repository: 'Repository',
        isReachableWithAMain: (label: unknown) => `${label} is reachable, with a main branch.`,
        isReachableItHasNo: (label: unknown) =>
          `${label} is reachable. It has no main branch yet: the first publish starts one, and its other branches are left alone.`,
        isReachableItIsEmpty: (label: unknown) =>
          `${label} is reachable; it is empty, and the first publish sets it up.`,
        push: 'Push',
        thisMachineMayPushTo: 'This machine may push to it (checked without pushing).',
        thisMachine: 'this machine',
        source: 'Source',
        keptOnThisMachineOnly: 'Kept on this machine only, with no history: add a repository to keep it elsewhere too.',
      },
      // src/main/artifacts/artifacts-tools.ts
      artifactsTools: {
        askThePersonWhichThen: (message: unknown) =>
          `${message} Ask the person which, then call again with its "accountId".`,
      },
      // src/main/artifacts/cloudflare-live-copy.ts
      cloudflareLiveCopy: {
        isNotASiteAddress: (siteUrl: unknown) => `${siteUrl} is not a site address.`,
        couldNotReach: (base: unknown, reason: unknown) => `Could not reach ${base} (${reason}).`,
        answeredHTTP: (base: unknown, file: unknown, status: unknown) => `${base}${file} answered HTTP ${status}.`,
        couldNotBeReadFrom: (path: unknown, base: unknown) => `${path} could not be read from ${base}.`,
      },
      // src/main/artifacts/cloudflare-pages-client.ts
      cloudflarePagesClient: {
        noCloudflareAPITokenIs: 'No Cloudflare API token is saved. Add one on Settings ▸ Artifacts.',
        couldNotReachCloudflareTo: (what: unknown, reason: string | undefined) =>
          `Could not reach Cloudflare to ${what} (${reason ?? 'the request failed'}).`,
        theAccountHasNoPages: (projectName: unknown) => `The account has no Pages project named "${projectName}".`,
        thereIsNothingToUpload: 'There is nothing to upload.',
        pagesTakesAtMostFiles: (max: unknown, count: unknown) =>
          `Pages takes at most ${max} files; the site has ${count}.`,
        isOverPagesLimitOf: (path: unknown) => `${path} is over Pages' limit of 25 MB a file.`,
        thePagesProjectDeploysFrom: (projectName: unknown, sourceType: unknown) =>
          `The Pages project "${projectName}" deploys from its own ${sourceType} connection, which takes no direct upload. Use a project created with Direct Upload.`,
        cloudflareDidNotHandOut: 'Cloudflare did not hand out an upload token.',
        couldNotReachCloudflare: (reason: string | undefined) =>
          `Could not reach Cloudflare (${reason ?? 'the request failed'}).`,
        theApiTokenIs: (status: unknown) => `The API token is ${String(status ?? 'not active')}.`,
      },
      // src/main/artifacts/github-pages.ts
      githubPages: {
        gitHubAnsweredAboutPagesWithout: 'GitHub answered about Pages without a site address.',
        gitHubDidNotTurnPages: 'GitHub did not turn Pages on. Try again in a moment.',
      },
    },
    // src/main/background-mode-store.ts
    backgroundModeStore: {
      backgroundModeSettingNotPersisted: 'Background mode setting not persisted',
      theBackgroundModeSettingCould:
        'The background-mode setting could not be written to disk; it applies for this session but will not survive a restart.',
    },
    // src/main/background-presence.ts
    backgroundPresence: {
      backgroundTrayStatusUnavailable: 'Background tray status unavailable',
      theTrayCouldNotRead: (error: unknown) => `The tray could not read what is running: ${error}`,
      backgroundTrayUnavailable: 'Background tray unavailable',
      buildDogIsRunningInThe:
        'BuildDog is running in the background but could not create a tray icon; reopen it from the app or the dock.',
      runningInTheBackground: 'Running in the background',
      theLastWindowClosedAgents:
        'The last window closed; agents, the automations engine and the BuildDog gateway keep running.',
    },
    // src/main/backlog-service.ts
    backlogService: {
      couldNotReadTheLegacy: (error: unknown) => `Could not read the legacy Backlog sidecar: ${error}`,
      couldNotMigrateBacklogItem: (relativePath: unknown, error: unknown) =>
        `Could not migrate Backlog item ${relativePath}: ${error}`,
      couldNotRemoveTheLegacy: (error: unknown) => `Could not remove the legacy Backlog sidecar: ${error}`,
      couldNotReadBacklogMetadata: (error: unknown) => `Could not read Backlog metadata: ${error}`,
      couldNotParseBacklogMetadata: (error: unknown) => `Could not parse Backlog metadata: ${error}`,
      aBacklogFolderMustBe: 'A backlog folder must be an absolute path.',
      thatBacklogFolderDoesNot: 'That backlog folder does not exist.',
      aBacklogFolderMustBe2: 'A backlog folder must be a folder.',
      aBacklogFolderCannotBe: 'A backlog folder cannot be the workspace itself, or a folder containing it.',
      backlogItemPathEscapedThe: 'Backlog item path escaped the backlog root.',
      backlogItem: (normalized: unknown, message: unknown) => `Backlog item ${normalized}: ${message}`,
      backlogItemDoesNotExist: (normalized: unknown) => `Backlog item ${normalized} does not exist in this workspace.`,
      enterATitleForThe: 'Enter a title for the new Backlog item.',
      unknownBacklogIntegrityRepair: 'Unknown Backlog integrity repair operation.',
      backlogItemDoesNotExist2: (relativePath: unknown) =>
        `Backlog item ${relativePath} does not exist in this workspace.`,
      backlogItemContainsNoEmbedded: (relativePath: unknown) =>
        `Backlog item ${relativePath} contains no embedded NUL bytes.`,
      backlogItemHasNoValid: (relativePath: unknown) =>
        `Backlog item ${relativePath} has no valid numeric id to reallocate.`,
      backlogIdIsNoLonger: (previousNumericId: unknown) => `Backlog id ${previousNumericId} is no longer duplicated.`,
      enterATitleForThe2: 'Enter a title for the new epic.',
      enterAValidBacklogItem: 'Enter a valid Backlog item status.',
      enterAValidBacklogItem2: 'Enter a valid Backlog item type.',
      enterAValidBacklogItem3: 'Enter a valid Backlog item difficulty.',
      enterAValidBacklogItem4: 'Enter a valid Backlog item criticality.',
      enterAValidBacklogItem5: 'Enter a valid Backlog item risk.',
      enterAValidEpicSlug: 'Enter a valid epic slug.',
      enterAValidEpicColour: 'Enter a valid epic colour.',
      enterAValidBacklogPrerequisite: 'Enter a valid Backlog prerequisite list.',
      enterValidBacklogPrerequisiteSlugs: 'Enter valid Backlog prerequisite slugs.',
      enterTrueOrFalseFor: 'Enter true or false for the epic ordering mark.',
      enterAValidBacklogMockup: 'Enter a valid Backlog mockup list.',
      enterValidBacklogMockupPaths: 'Enter valid Backlog mockup paths (workspace-relative, no “..”).',
      enterAValidBacklogHighlight: 'Enter a valid Backlog highlight star value.',
      enterAValidBacklogHighlight2: 'Enter a valid Backlog highlight color.',
      enterAValidBacklogItem6: 'Enter a valid Backlog item link.',
      backlogLinkTargetPathsMust: 'Backlog link target paths must stay project-relative.',
      chooseABacklogLinkTo: 'Choose a Backlog link to remove.',
      backlogModuleMetadataRequiresA: 'Backlog module metadata requires a module id.',
      couldNotReadBacklogItem: (detail: unknown) => `Could not read Backlog item: ${detail}`,
      couldNotWriteBacklogItem: (error: unknown) => `Could not write Backlog item: ${error}`,
      backlogWorkspaceRootMustBe: 'Backlog workspace root must be an absolute path.',
      backlogWorkspaceRootIsNot: (error: unknown) => `Backlog workspace root is not accessible: ${error}`,
      backlogWorkspaceRootMustBe2: 'Backlog workspace root must be an existing folder.',
      couldNotWriteBacklogMetadata: (error: unknown) => `Could not write Backlog metadata: ${error}`,
      backlogItemPathsMustBe: 'Backlog item paths must be relative paths under backlog/.',
    },
    browser: {
      // src/main/browser/browser-control.ts
      browserControl: {
        theActionWasAbandonedWhen: 'The action was abandoned when the page opened a dialog.',
      },
      // src/main/browser/browser-manager.ts
      browserManager: {
        thePageDidNotAnswer: 'The page did not answer the capture in time.',
        thisBrowserTabIsGone: 'This browser tab is gone.',
        theWorkspaceFolderIsNot: 'The workspace folder is not available.',
        thePageHadNothingTo: 'The page had nothing to capture.',
        theElementIsOutsideThe: 'The element is outside the visible page.',
        theCaptureFailed: 'The capture failed.',
        couldNotClearCookies: 'Could not clear cookies.',
        couldNotClearTheCache: 'Could not clear the cache.',
      },
      // src/main/browser/guest-context-menu.ts
      guestContextMenu: {
        noGuessesFound: 'No Guesses Found',
        copyImage: 'Copy Image',
        copyLink: 'Copy Link',
        copyEmailAddress: 'Copy Email Address',
      },
      // src/main/browser/guest-input.ts
      guestInput: {
        hasNoKeyCodeThe: (key: unknown) => `"${key}" has no key code the page's own input takes.`,
        isNotAKeyEvent: (type: unknown) => `"${type}" is not a key event type.`,
      },
      // src/main/browser/recording-encoder.ts
      recordingEncoder: {
        theRecordingWasStoppedAs: 'The recording was stopped as it began.',
        theWindowHostingTheTab: 'The window hosting the tab closed.',
      },
    },
    // src/main/builtin-skills.ts
    builtinSkills: {
      takeWorkSurveyOrTriage: 'Take, work, survey, or triage Backlog items with truthful lifecycle status.',
      skillDestinationMustStayInside: 'Skill destination must stay inside the workspace.',
      unknownBuiltInSkill: (skillId: unknown) => `Unknown built-in skill: ${skillId}`,
      workspaceRootIsRequired: 'Workspace root is required.',
      builtInSkillSourceIs: (id: unknown) => `Built-in skill source is missing: ${id}`,
      aLocalSkillExistsBut: 'A local skill exists but is not managed here.',
      theWorkspaceSkillHasLocal: 'The workspace skill has local changes. It will not be overwritten.',
      unknownSkill: (skillId: unknown) => `Unknown skill: ${skillId}`,
    },
    canvas: {
      // src/main/canvas/canvas-export.ts
      canvasExport: {
        thisFilesystemCannotWriteBinary: 'this filesystem cannot write binary files',
      },
      // src/main/canvas/canvas-node-fs.ts
      canvasNodeFs: {
        isALinkThatLeads: (at: unknown) => `${at} is a link that leads nowhere.`,
      },
      // src/main/canvas/canvas-service.ts
      canvasService: {
        thePersonEditedTheSame: 'The person edited the same elements while this ran. Read the board again and retry.',
        createdUpdatedDeleted: (created: unknown, updated: unknown, deleted: unknown) =>
          `created ${created}, updated ${updated}, deleted ${deleted}`,
        overElementS: (op: unknown, count: unknown) => `${op} over ${count} element(s)`,
        importOfElementS: (mode: unknown, importedCount: unknown) => `${mode} import of ${importedCount} element(s)`,
      },
      // src/main/canvas/canvas-worker-window.ts
      canvasWorkerWindow: {
        theCanvasWorkerWindowClosed: 'The canvas worker window closed before it was ready.',
        theCanvasWorkerDidNot: 'The canvas worker did not report ready.',
        theCanvasWorkerWindowIs: 'The canvas worker window is gone.',
      },
      // src/main/canvas/protocol-canvas-fs.ts
      protocolCanvasFs: {
        changedWhileItWasBeing: (path: unknown) => `${path} changed while it was being written.`,
        aBuildDogsFilesAreWritten: (from: unknown) =>
          `A BuildDog's files are written in place; ${from} cannot be renamed over the protocol.`,
        changedWhileItWasBeing2: (path: unknown) => `${path} changed while it was being removed.`,
      },
    },
    // src/main/capability-watcher.ts
    capabilityWatcher: {
      changesHereArePickedUp: (error: unknown) => `${error} Changes here are picked up when the window regains focus.`,
    },
    cards: {
      // src/main/cards/run-card.ts
      runCard: {
        didNotRun: 'Did not run.',
        isNotAnAgentCLI: (cli: unknown) => `${cli} is not an agent CLI this build knows.`,
        isAlreadyInstalled: (cli: unknown) => `${cli} is already installed.`,
        isNotInstalledInstallIt: (cli: unknown) =>
          `${cli} is not installed. Install it from Settings → Agents, then press Go again.`,
        isNotAServerThis: (id: unknown) =>
          `${id} is not a server this build can install. MCP servers arrive inside plugins now.`,
        wasAlreadyInstalledAndThis: (name: unknown) => `${name} was already installed, and this project now has it.`,
        isNotIn: (id: unknown, source: unknown) => `${id} is not in ${source}.`,
        isAlreadyInstalled2: (name: unknown) => `${name} is already installed.`,
        installed: (name: unknown) => `${name} installed.`,
        isAlreadyInstalled3: (id: unknown) => `${id} is already installed.`,
        runsHookCommandsSoIt: (name: unknown) =>
          `${name} runs hook commands, so it installs from Extensions → Plugins where you can read them first.`,
        thisCardHasNoPrompt: 'This card has no prompt to send.',
        thisCardsPromptBeginsWith:
          'This card’s prompt begins with a dash, which an agent CLI would read as an option, so it was not sent.',
        chatOpenedPromptSent: 'Chat opened, prompt sent.',
        chatOpened: 'Chat opened.',
        isNotAViewThis: (view: unknown) => `${view} is not a view this build knows.`,
        opened: (view: unknown) => `Opened ${view}.`,
        isNotARepositoryName: (repo: unknown) => `${repo} is not a repository name.`,
        thatCardAsksToClone: 'That card asks to clone into a folder name this app will not use.',
        thereIsNowhereToClone: 'There is nowhere to clone into yet — open a project first.',
        isAlreadyAFolderHere: (folderName: unknown, repo: unknown) =>
          `${folderName} is already a folder here and it is not ${repo}, so nothing was cloned or opened.`,
        isAlreadyHere: (folderName: unknown) => `${folderName} is already here.`,
        cloned: (repo: unknown) => `Cloned ${repo}.`,
      },
    },
    // src/main/claude-project-commands.ts
    claudeProjectCommands: {
      theSlashCommandsInThis: 'The slash commands in this project’s .claude/commands.',
    },
    // src/main/cli-runtime-install.ts
    cliRuntimeInstall: {
      theProbePrintedNoAnswer: 'The probe printed no answer for this CLI.',
      theCLICheckTimedOut: (seconds: unknown) => `The CLI check timed out after ${seconds} s.`,
      noPluginManifestFoundFor: (cli: unknown) => `No plugin manifest found for "${cli}".`,
      noAnswer: 'No answer.',
      noLoginShellAnsweredWith: 'No login shell answered with a PATH to look the binary up on.',
      noInstallMethodForOn: (methodId: unknown, cli: unknown, target: unknown) =>
        `No install method "${methodId}" for ${cli} on ${target}.`,
      cLINotFoundOnPATH: 'CLI not found on PATH after install.',
      cLINotFoundOnPATH2: 'CLI not found on PATH after update.',
      isNotInstalledHereSo: (displayName: unknown) =>
        `${displayName} is not installed here, so there is nothing to update.`,
      isStillAtAfterThe: (displayName: unknown, at: unknown, latest: unknown) =>
        `${displayName} is still at ${at} after the update, and ${latest} is out. Where it was installed from may not have the new version yet.`,
      isStillAtAfterThe2: (displayName: unknown, at: unknown) =>
        `${displayName} is still at ${at} after the update. It may already be the newest version there is.`,
      atWasInstalledWithWinGet: (displayName: unknown, resolvedPath: unknown) =>
        `${displayName} at ${resolvedPath} was installed with WinGet. Update it with WinGet, the way it was installed.`,
      atWasInstalledWithUpdate: (displayName: unknown, resolvedBefore: unknown, manager: unknown) =>
        `${displayName} at ${resolvedBefore} was installed with ${manager}. Update it with ${manager}, the way it was installed.`,
      noUpdatePathForOn: (cli: unknown, target: unknown) =>
        `No update path for ${cli} on ${target}: the manifest declares no update spec and no install methods.`,
    },
    // src/main/account-client.ts
    accountClient: {
      identityDiscoveryFailed: (reason: unknown) => `Identity discovery failed: ${reason}`,
      identityDiscoveryReturned: (status: unknown) => `Identity discovery returned ${status}.`,
      noDesktopRefreshTokenIs: (provider: unknown) => `No desktop refresh token is available for ${provider}.`,
      noDesktopSessionIsStored: 'No desktop session is stored.',
      theAccountServiceReturnedAn: 'The account service returned an unreadable account profile.',
      noDesktopAccessTokenIs: 'No desktop access token is available.',
      didNotAnswerWithinS: (host: unknown, seconds: unknown) => `${host} did not answer within ${seconds} s.`,
      theDesktopSessionChangedWhile: 'The desktop session changed while a token request was in flight.',
    },
    // src/main/agent-config-import.ts
    agentConfigImport: {
      workspaceRootDoesNotExist: 'Workspace root does not exist.',
      selectedMCPServerWasNot: (key: unknown) => `Selected MCP server was not found: ${key}`,
      selectedSkillWasNotFound: (key: unknown) => `Selected skill was not found: ${key}`,
      cannotAdoptCustomSkillThrough: (skillId: unknown) =>
        `Cannot adopt custom skill "${skillId}" through the built-in skill sync path.`,
      unknownError: 'Unknown error.',
      duplicateMcpServerInMultipleConfigs: (id: string) =>
        `Duplicate MCP server "${id}" was found in multiple agent configs; using the first config and merging clients.`,
      duplicateMcpServerInSource: (id: string, source: unknown) =>
        `Duplicate MCP server "${id}" was found in ${source}; using the first detected config.`,
      existsButIsNotAFile: (source: string) => `${source} exists but is not a file; skipping MCP import from it.`,
      couldNotBeReadAsMcpConfig: (source: string, kind: unknown, reason: string) =>
        `${source} could not be read as ${kind} MCP config: ${reason}`,
      existsButIsNotADirectory: (source: string) =>
        `${source} exists but is not a directory; skipping skill import from it.`,
      couldNotBeListed: (source: string, reason: string) => `${source} could not be listed: ${reason}`,
    },
    // src/main/agent-control-plane.ts
    agentControlPlane: {
      agentTargetIsEmptyName: 'Agent target is empty. Name a session id, agent, cwd:, or cli:.',
      noAgentSessionMatches: (target: unknown) => `No agent session matches ${target}.`,
      agentSessionsMatchNameOne: (count: unknown, target: unknown) =>
        `${count} agent sessions match ${target}. Name one by session id.`,
      agentSessionIsNoLonger: (sessionId: unknown) => `Agent session ${sessionId} is no longer running.`,
      agentSendNeedsTextTo: 'Agent send needs text to deliver.',
      aConversationSessionCannotPre: 'A conversation session cannot pre-fill text without sending it as a turn.',
      aConversationSessionHasNo: 'A conversation session has no deferred submit; send the message as a turn instead.',
      conversationInterruptFailed: 'Conversation interrupt failed.',
      aConversationSessionTakesMessages: 'A conversation session takes messages, not raw terminal writes.',
      aConversationSessionHasNo2: 'A conversation session has no terminal scrollback; read its transcript instead.',
      agentSessionHasNoRetained: (sessionId: unknown) => `Agent session ${sessionId} has no retained output.`,
      waitingOnOutputIsA: 'Waiting on output is a terminal-transport operation.',
      agentWaitNeedsAnIdle: 'Agent wait needs an idle window or a pattern.',
      agentSessionDisappearedWhileWaiting: (sessionId: unknown) =>
        `Agent session ${sessionId} disappeared while waiting.`,
      agentSessionStoppedBeforeThe: (sessionId: unknown) =>
        `Agent session ${sessionId} stopped before the wait was satisfied.`,
      agentSessionDidNotSatisfy: (sessionId: unknown, timeoutMs: unknown) =>
        `Agent session ${sessionId} did not satisfy the wait within ${timeoutMs}ms.`,
      agentSessionWasTypedInto: (sessionId: unknown) =>
        `Agent session ${sessionId} was typed into after its last turn ended; the automated send stood down.`,
      conversationTurnWasRejected: 'Conversation turn was rejected.',
      agentSessionDisappeared: (sessionId: unknown) => `Agent session ${sessionId} disappeared.`,
      agentSessionIsBeingTyped: (sessionId: unknown) =>
        `Agent session ${sessionId} is being typed into; the automated send stood down.`,
      agentSessionWasStillBusy: (sessionId: unknown, timeoutMs: unknown) =>
        `Agent session ${sessionId} was still busy after ${timeoutMs}ms.`,
      thisHostRunsNoConversation: 'This host runs no conversation transport.',
    },
    // src/main/agent-integration-home.ts
    agentIntegrationHome: {
      theSkillForTheOne: (skillId: unknown) => `The ${skillId} skill, for the one BuildDog launch that invokes it.`,
    },
    // src/main/agent-launch-render.ts
    agentLaunchRender: {
      needsAnAPIKeyBefore: (displayName: unknown) =>
        `${displayName} needs an API key before it can start. Add it in Settings → Agents.`,
    },
    // src/main/agent-launch-service.ts
    agentLaunchService: {
      workspaceDoesNotExistIn: (workspaceId: unknown) =>
        `Workspace "${workspaceId}" does not exist in the main-process registry.`,
      agentLaunchSupportsStandard: (workspaceId: unknown, mode: unknown) =>
        `Agent launch supports standard workspaces; "${workspaceId}" is a ${mode} workspace.`,
      noCLIWasRequestedAnd: 'No CLI was requested and no last-selected CLI is configured.',
      agentCLICannotReportAgent: (cli: unknown) =>
        `Agent CLI "${cli}" cannot report agent status (its plugin declares no lifecycle-hook support), so it is not selectable as an agent. Pick another CLI.`,
      agentCLIHasNoSetting: (cli: unknown, permissionPreset: unknown, presets: unknown) =>
        `Agent CLI "${cli}" has no setting for the "${permissionPreset}" permission preset in a terminal. Pass one of: ${presets}.`,
      agentCLICannotResumeA: (cli: unknown) => `Agent CLI "${cli}" cannot resume a session in a terminal.`,
      workspaceHasNoProjectFolder: (workspaceId: unknown) =>
        `Workspace "${workspaceId}" has no project folder, so there is nowhere to launch the agent.`,
      workspaceIsOnAnSSH: (workspaceId: unknown) =>
        `Workspace "${workspaceId}" is on an SSH machine, and agents in a terminal run on this computer. Start a chat there instead.`,
      agentCouldNotBeStarted: (agentId: unknown, workspaceId: unknown) =>
        `Agent "${agentId}" could not be started in workspace "${workspaceId}".`,
    },
    // src/main/agent-skill-installer.ts
    agentSkillInstaller: {
      nothingToAttachIsNot: (skillId: unknown) =>
        `Nothing to attach: ${skillId} is not a built-in skill and is not installed for this workspace or every project.`,
      workspaceRootDoesNotExist: 'Workspace root does not exist.',
      isNotAUsableSkill: (skillId: unknown) => `"${skillId}" is not a usable skill directory name.`,
    },
    // src/main/agent-worktree-cleanup.ts
    agentWorktreeCleanup: {
      notLockedByThisProfile: 'not locked by this profile; left to a manual cleanup',
      gitCouldNotForgetIt: 'git could not forget it',
      couldNotReadWhenGit: 'could not read when git last used it',
      gitUsedItWithinThe: 'git used it within the last hour',
      couldNotReadWhenIt: 'could not read when it was last used',
      usedWithinTheLastDay: 'used within the last day',
      gitStatusFailed: 'git status failed',
      couldNotCountCommits: 'could not count commits',
      gitWorktreeUnlockFailed: 'git worktree unlock failed',
      gitWorktreeRemoveFailed: 'git worktree remove failed',
      givenBackToTheWorktree: (detail: string | undefined) =>
        detail ? `given back to the worktree pool: ${detail}` : 'given back to the worktree pool',
      somethingStillRunsInIt: 'something still runs in it',
      worktreePoolSlot: (detail: string | undefined) =>
        detail ? `worktree pool slot: ${detail}` : 'worktree pool slot',
      itsFolderWasAlreadyGone: 'its folder was already gone; git no longer holds its branch',
    },
    // src/main/agent-worktree-keep-checks.ts
    agentWorktreeKeepChecks: {
      gitLsFilesFailed: 'git ls-files failed',
      gitStatusIgnoredFailed: 'git status --ignored failed',
    },
    // src/main/app-menu.ts
    appMenu: {
      file: 'File',
      settings: 'Settings',
      closeWindow: 'Close Window',
      quit: (productName: unknown) => `Quit ${productName}`,
      edit: 'Edit',
      view: 'View',
      toggleFileExplorer: 'Toggle File Explorer',
      toggleCodeEditor: 'Toggle Code Editor',
      toggleGitPanel: 'Toggle Git Panel',
      toggleWorkspacePane: 'Toggle Workspace Pane',
      performanceDiagnostics: 'Performance Diagnostics',
      actualSize: 'Actual Size',
      zoomIn: 'Zoom In',
      zoomOut: 'Zoom Out',
      window: 'Window',
      help: 'Help',
      checkForUpdates: 'Check For Updates',
      about: (productName: unknown) => `About ${productName}`,
    },
    // src/main/app-services.ts
    appServices: {
      chat: 'Chat',
      sSHMachinesAreNotTurned: 'SSH machines are not turned on in this app.',
      thisWindowReachesThatMachine: 'This window reaches that machine through this one.',
      theBuildDogServerDidNot: (reason: unknown) => `The BuildDog server did not start the chat: ${reason}`,
    },
    // src/main/attached-files.ts
    attachedFiles: {
      thatIsNotAFile: 'That is not a file attached here.',
      wasNotAttachedHere: (name: unknown) => `${name} was not attached here.`,
      isNotAFileThis: (name: unknown) => `${name} is not a file this computer still has.`,
      isLargerThan25MB: (name: unknown) => `${name} is larger than 25 MB, more than the other machine takes.`,
      couldNotBeRead: (name: unknown) => `${name} could not be read.`,
      thatIsNotAFile2: 'That is not a file this app can open.',
      wasNotAttachedHereSo: (name: unknown, fileManager: unknown) =>
        `${name} was not attached here, so it can only be shown in ${fileManager}.`,
      isNotAKindOf: (name: unknown, fileManager: unknown) =>
        `${name} is not a kind of file this app opens, so it is only shown in ${fileManager}.`,
      isNoLongerThere: (name: unknown) => `${name} is no longer there.`,
      isNotAFile: (name: unknown) => `${name} is not a file.`,
    },
    // src/main/attachment-image-file.ts
    attachmentImageFile: {
      buildDogsFolderForImagesIs: 'BuildDog’s folder for images is not this user’s own, so the image was not saved.',
      onlyPNGJPEGWebPAnd: 'Only PNG, JPEG, WebP, and GIF images can be attached.',
      thatImageCouldNotBe: 'That image could not be read.',
      thatImageIsTooLarge: 'That image is too large to attach.',
    },
    // src/main/auth-service.ts
    authService: {
      checkingAccount: 'Checking account.',
      couldNotBeReachedShowing: (service: unknown) => `${service} could not be reached. Showing your last sign-in.`,
      completeSignInInYour: 'Complete sign-in in your browser.',
      unsupportedSignInCallbackURL: 'Unsupported sign-in callback URL.',
      desktopSignInStateDid: 'Desktop sign-in state did not match.',
      signInWasRefused: (oauthError: unknown) => `Sign-in was refused: ${oauthError}`,
      desktopSignInCallbackCarried: 'Desktop sign-in callback carried no authorization code.',
      desktopSignInExpiredStart: 'Desktop sign-in expired. Start sign-in again.',
      accountServiceHealthReturned: (status: unknown) => `Account service health returned ${status}.`,
      couldNotStartTheSign: (url: unknown, reason: unknown) =>
        `Could not start the sign-in callback listener on ${url}: ${reason}`,
      couldNotOpenSignIn: (reason: string) => `Could not open sign-in: ${reason}`,
      couldNotSayWhichSignIn: (service: string, reason: string) =>
        `${service} could not say which sign-in to use. ${reason}`,
      isNotReachableAt: (service: string, url: string, reason: string) =>
        `${service} is not reachable at ${url}. ${reason}`,
      notFound: 'Not found.',
      signInCompleteTitle: 'SprintEngine sign-in complete',
      signInComplete: 'Sign-in is complete. You can return to BuildDog.',
      signInFailedTitle: 'SprintEngine sign-in failed',
      signInFailed: (reason: string) => `Sign-in failed: ${reason}`,
    },
  },
  modules: {
    // src/shared/modules/permissions.ts: a permission's short title, for one this file does not hold inline.
    permissions: {
      seesPullRequests: 'Sees pull requests',
      seesPullRequestsWhy: 'Any pull request you can see',
      seesLimits: 'Sees your plans’ limits',
      makesWorkspaces: 'Makes workspaces',
      readsAllYourChats: 'Reads all your chats',
      runsChatsWithYourAgents: 'Runs chats with your agents',
      letsAgentsActWithoutAsking: 'Lets agents act without asking',
      usesYourGitHubSignIn: 'Uses your GitHub sign-in',
      holdsYourAPIKeys: 'Holds your API keys',
      seesYourUsageAndCost: 'Sees your usage and cost',
      changesBacklogItems: 'Changes Backlog items',
      typesIntoYourTerminals: 'Types into your terminals',
      readsYourTerminals: 'Reads your terminals',
      changesYourProjectFiles: 'Changes your project files',
      seesWorkspacesAndGitState: 'Sees workspaces and git state',
      readsYourProjectFiles: 'Reads your project files',
      readsTheBacklog: 'Reads the Backlog',
      seesYourAgents: 'Sees your agents',
      savesItsOwnData: 'Saves its own data',
      readsItsOwnSettings: 'Reads its own settings',
      showsNotifications: 'Shows notifications',
      draftsMessagesForYouTo: 'Drafts messages for you to send',
      schedulesAgents: 'Schedules agents',
      sendsPromptsToYourModels: 'Sends prompts to your models',
      runsBackgroundAgents: 'Runs background agents',
      addsToolsForAgents: 'Adds tools for agents',
      unrecognized: (permission: unknown) => `Unrecognized: ${permission}`,
      makesWorkspacesWhy: 'Writes skills into your projects',
      readsAllYourChatsWhy: 'Every chat on this machine',
      runsChatsWithYourAgentsWhy: 'Starts, messages and stops chats',
      letsAgentsActWithoutAskingWhy: 'Edits and commands without approval',
      usesYourGitHubSignInWhy: 'Calls GitHub as you',
      holdsYourAPIKeysWhy: 'Sends them to sites it names',
      seesYourUsageAndCostWhy: 'Every agent session on this machine',
      changesBacklogItemsWhy: 'Creates and edits your items',
      typesIntoYourTerminalsWhy: 'Runs commands as you',
      readsYourTerminalsWhy: 'Sees what your commands print',
      changesYourProjectFilesWhy: 'Full access: project files run code',
      unrecognizedWhy: 'Not a permission this version knows',
      seeYourWorkspacesTheirFolders: 'See your workspaces, their folders, branches and remotes',
      makeWorkspacesAndPutBuildDogs: 'Make workspaces and put BuildDog’s skills in them',
      readEveryChatOnThis: 'Read every chat on this machine, including what you and the agents wrote (broad)',
      readBacklogItems: 'Read Backlog items',
      createBacklogItemsAndChange: 'Create Backlog items and change their status, triage, links and metadata',
      seeWhichAgentsAChat: 'See which agents a chat can run on',
      seeYourPlansLimitsAnd: 'See your plans’ limits and when they reset',
      seeTokenUsageAndCost: 'See token usage and cost of every agent session on this machine',
      seeTheStateTitleAnd:
        'See the state, title and checks of any GitHub pull request that your GitHub sign-in on this machine can see, including private repositories, and have BuildDog keep reading the ones it names',
      readTheFilesInYour: 'Read the files in your workspaces’ folders',
      changeAndCreateFilesIn:
        'Change and create files in your workspaces’ folders, which can run code as you (full access)',
      saveItsOwnData: 'Save its own data',
      readTheValuesOfIts: 'Read the values of its own Settings section',
      storeAPIKeysAndSend:
        'Store API keys and send them to the sites it names (the key is never shown back to the extension)',
      showNotificationsInTheLog: 'Show notifications in the log',
      startChatsOfItsOwn: 'Start chats of its own with your agents, send them messages, read them and stop them',
      letTheAgentsInIts: 'Let the agents in its chats edit files and run commands without asking you first',
      openAChatWithA: 'Open a chat with a message drafted for you to read and send',
      scheduleAgentsOfItsOwn: 'Schedule agents of its own that start a chat on a timer',
      sendPromptsToYourAI: 'Send prompts to your AI models in the background, without opening a chat',
      runItsOwnBackgroundAgents: 'Run its own background agents inside a workspace',
      useYourGitHubSignIn: 'Use your GitHub sign-in to call the GitHub API (the token is never shown to the extension)',
      addToolsThatAgentsIn: 'Add tools that agents in your workspaces can call',
      typeIntoYourTerminalsAnd:
        'Type into your terminals and run commands: open terminals in your workspaces, type into the ones it opened and the ones in a workspace you have open, and close the ones it opened',
      readWhatYourTerminalsShow: 'Read what your terminals show, which can include what commands print',
      yourAgentsWillRunIts:
        'Your agents will run its local MCP servers on this machine, with full access to your account: read each command, its arguments and its environment below. An update that changes them, or the files they run, asks again.',
      chatsCanUseItsModel:
        'Chats can use its model providers; a key you enter for one is sent only to the address shown below.',
      itsCodeRunsIsolatedBut:
        'Its code runs isolated, but it asks to change the files in your workspaces, and a project’s files can run code: approving it gives it full access to your account on this machine.',
      itOnlyCarriesContentAnd: 'It only carries content, and runs nothing.',
      itAddsCommandsMenuItems:
        'It adds commands, menu items and buttons to BuildDog that run BuildDog’s own actions. It runs no code of its own.',
      itsCodeRunsIsolatedAnd:
        'Its code runs isolated and can do only what you allow below: it has no network of its own, and everything else goes through BuildDog, which checks every call.',
      itsCodeRunsOnThis:
        'Its code runs on this machine with full access: your files, your programs, your network and your accounts. BuildDog checks the calls it makes into BuildDog against what you allow below; its own code is not limited.',
    },
    // src/renderer/src/modules/extension-frame-host.ts
    extensionFrameHost: {
      openingNeedsAPress: 'Opening a URL needs a press on one of BuildDog’s controls, in a components panel.',
      documentTooLarge: 'A document is at most 1 MiB of text or 768 KiB of bytes.',
      persistedWriteTooLarge: (kib: unknown) => `A persisted write is at most ${kib} KiB.`,
      messageTooLarge: 'A message from a frame is at most 64 KiB.',
      tooManyMessages: 'This frame sent too many messages; try again shortly.',
      onlyCustomEditor: 'Only a custom editor has a document.',
      shellOpenExternalOpensAnHttps:
        '"shell.openExternal" opens an https:, http: or mailto: URL of at most 2048 characters.',
      eventsSubscribeTakesAnEvent: '"events.subscribe" takes an event.',
      tabsFocusTakesAWorkspaceId: '"tabs.focus" takes a workspaceId, a kind (chat or file) and an id.',
      isNotCarriedOutIn: (method: unknown) => `"${method}" is not carried out in a window.`,
      theExtensionCouldNotDraw: 'The extension could not draw this.',
    },
    // src/renderer/src/modules/extension-editor-session.ts
    extensionEditorSession: {
      documentNotOpen: 'The document is not open yet.',
      readOnly: 'This document is read only.',
      editShape: (kind: unknown) => `An edit is { baseVersion, content } with ${kind} content.`,
      fileChanged: 'The file changed outside this editor. Edit the latest version.',
      changesNotSent:
        "The editor didn't send its latest changes in time, so nothing was saved. Your changes are still here.",
      anExtensionsEditorOpensAnd: (limit: string) =>
        `An extension’s editor opens and saves files of at most ${limit}, and this is larger. Open it in the text editor instead.`,
      theFileKeptChangingWhile: 'The file kept changing while it was read. Try again.',
    },
    // src/renderer/src/modules/extension-editor-controller.ts
    extensionEditorController: {
      notDrawn: 'The editor is not drawn yet.',
      notDrawnNothingSaved: 'The editor is not drawn, so nothing was saved.',
      changesNotSent: "The editor didn't send its latest changes in time, so it stays open. Try again in a moment.",
    },
    // src/renderer/src/modules/extension-contributions.tsx
    extensionContributions: {
      notAvailableHere: (title: unknown) => `${title} is not available here.`,
      didNotRun: (title: unknown) => `${title} did not run.`,
      theExtensionsContributionsCouldNot: 'The extension’s contributions could not be added.',
      theServedExtensionDoesNot: 'The served extension does not match its install key.',
    },
    // src/renderer/src/modules/agent-runtime-module.ts
    agentRuntimeModule: {
      openTheChat: 'Open the chat',
      open: 'Open',
      copyMessage: 'Copy message',
      plugins: 'Plugins',
      skills: 'Skills',
      terminalsAgentLaunchAndThe:
        'Terminals, agent launch, and the session runtime that every other capability builds on. Always on.',
      agentRuntime: 'Agent Runtime',
    },
    // src/renderer/src/modules/backlog-reader.ts
    backlogReader: {
      workspaceHasNoProjectFolder: (workspaceId: unknown) =>
        `Workspace "${workspaceId}" has no project folder, so it has no Backlog.`,
      couldnTReadTheBacklog: (workspaceId: string, cause: { relativePath: string; message: string } | undefined) =>
        cause
          ? `Couldn't read the Backlog for "${workspaceId}": ${cause.relativePath}: ${cause.message}`
          : `Couldn't read the Backlog for "${workspaceId}".`,
      couldnTFindWorkspace: (workspaceId: unknown, value: unknown) =>
        `Couldn't find workspace "${workspaceId}": ${value}`,
    },
    // src/renderer/src/modules/design-module.ts
    designModule: {
      design: 'Design',
      theDesignDoorSeeThe: 'The Design door: see the design systems you have, rendered, and point at new ones on disk.',
    },
    // src/renderer/src/modules/index.ts
    index: {
      noOpenWorkspace: (workspaceId: unknown) => `No open workspace "${workspaceId}".`,
      theWorkspaceHasNoFolder: 'The workspace has no folder.',
      workspaceGitInformationIsNot: 'Workspace git information is not available here.',
    },
    // src/renderer/src/modules/ModuleContributionBoundary.tsx
    moduleContributionBoundary: {
      hitAProblemAndStopped: (label: unknown) => `${label} hit a problem and stopped.`,
      from: (moduleId: unknown) => `From ${moduleId}`,
      tryAgain: 'Try again',
    },
    // src/renderer/src/modules/registry-snapshot.ts
    registrySnapshot: {
      moduleIsNotEnabledSettings: (id: unknown) => `Extension "${id}" is not turned on (Settings → Extensions).`,
    },
    // src/renderer/src/modules/renderer-host.ts
    rendererHost: {
      theBacklogModuleIsDisabled: 'Backlog is turned off.',
      workspaceGitInformationIsNot: 'Workspace git information is not available yet.',
      theWorkspaceSGitInformation: "The workspace's git information could not be read.",
      moduleDoesNotDeclareThe: (moduleId: unknown) =>
        `Extension "${moduleId}" was not approved for "conversation:own", so it cannot open a chat and send its prompt.`,
      moduleDeclaresNeitherChatDraft: (moduleId: unknown) =>
        `Extension "${moduleId}" was approved for neither "chat:draft" nor "conversation:own", so it cannot open a chat.`,
      thisWindowCannotOpenA: 'This window cannot open a chat yet.',
      onlyAnAbsoluteHttpS: 'Only an absolute http(s) URL can be opened.',
      thisWindowCannotOpenLinks: 'This window cannot open links yet.',
      couldNotOpenTheLink: 'Could not open the link.',
      thisWindowHasNoStudio: 'This window has no BuildDog connection for extension calls.',
      hasAViewWithAn: (kind: unknown, surfaceId: unknown) => `${kind} "${surfaceId}" has a view with an empty id.`,
      viewMustHaveANon: (kind: unknown, surfaceId: unknown, id: unknown) =>
        `${kind} view "${surfaceId}/${id}" must have a non-empty label.`,
      registersViewTwice: (kind: unknown, surfaceId: unknown, id: unknown) =>
        `${kind} "${surfaceId}" registers view "${id}" twice.`,
      isNotAvailableTheAgent: (surface: unknown) =>
        `${surface} is not available — the Agent Runtime module is disabled.`,
      isNotAvailableTheShell: (surface: unknown) =>
        `${surface} is not available — the shell has not wired the agent-runtime backend.`,
      noBacklogReaderIsRegistered: 'No Backlog reader is registered — the backlog module did not load.',
      backlogIsTurnedOff: 'Backlog is turned off.',
      rendererPanelIsAlreadyRegistered: (componentId: unknown) =>
        `Renderer panel "${componentId}" is already registered.`,
      workspaceTypeIdMustBe: 'Workspace type id must be a non-empty string.',
      workspaceTypeStandardIsShell: 'Workspace type "standard" is shell-owned and cannot be registered.',
      workspaceTypeIsAlreadyRegistered: (id: unknown) => `Workspace type "${id}" is already registered.`,
      backlogItemActionIsAlready: (id: unknown) => `Backlog item action "${id}" is already registered.`,
      fileActionIdMustBe: 'File action id must be a non-empty string.',
      fileActionIsAlreadyRegistered: (id: unknown) => `File action "${id}" is already registered.`,
      backlogLinkProviderMustBe: (providerModuleId: unknown, ownerModuleId: unknown) =>
        `Backlog link provider "${providerModuleId}" must be registered by its owning module "${ownerModuleId}".`,
      backlogLinkProviderMustOwn: (moduleId: unknown) =>
        `Backlog link provider "${moduleId}" must own at least one target kind.`,
      backlogLinkProviderDeclaresDuplicate: (moduleId: unknown) =>
        `Backlog link provider "${moduleId}" declares duplicate target kinds.`,
      backlogLinkTargetKindIs: (targetKind: unknown, moduleId: unknown) =>
        `Backlog link target kind "${targetKind}" is already owned by module "${moduleId}".`,
      extensionMayOnlyRegisterA: (moduleId: unknown, source: unknown) =>
        `Extension "${moduleId}" may only register a notification action provider for its own rows (source "${moduleId}"); got "${source}".`,
      notificationActionProviderForSource: (source: unknown, moduleId: unknown) =>
        `Notification action provider for source "${source}" is already registered by module "${moduleId}".`,
      moduleCommandIdMustBe: 'Module command id must be a non-empty string.',
      commandIsAlreadyRegisteredBy: (commandId: unknown) =>
        `Command "${commandId}" is already registered by the application command registry.`,
      moduleCommandIsAlreadyRegistered: (commandId: unknown) => `Module command "${commandId}" is already registered.`,
      moduleCommandMustHaveA: (commandId: unknown) => `Module command "${commandId}" must have a non-empty title.`,
      moduleCommandMustDeclareAt: (commandId: unknown) =>
        `Module command "${commandId}" must declare at least one scope.`,
      moduleCommandDeclaresScopeBut: (commandId: unknown, scope: unknown, moduleId: unknown) =>
        `Module command "${commandId}" declares scope "${scope}", but the shell only activates "panel:${moduleId}" for module "${moduleId}" — the command would never be offered.`,
      settingsSectionIdMustBe: 'Settings section id must be a non-empty string.',
      settingsSectionIsAlreadyRegistered: (id: unknown, moduleId: unknown) =>
        `Settings section "${id}" is already registered by module "${moduleId}".`,
      doorBadgeRowIdMust: 'Door badge row id must be a non-empty string.',
      doorBadgeForRowIs: (rowId: unknown, moduleId: unknown) =>
        `Door badge for row "${rowId}" is already registered by module "${moduleId}".`,
      topBarItemIdMust: 'Top bar item id must be a non-empty string.',
      topBarItemIsAlready: (id: unknown, moduleId: unknown) =>
        `Top bar item "${id}" is already registered by module "${moduleId}".`,
      globalSurfaceIdMustBe: 'Global surface id must be a non-empty string.',
      globalSurfaceIdIsReserved: (id: unknown) =>
        `Global surface id "${id}" is reserved for the app's own page by that name.`,
      globalSurfaceHasAnEmpty: (id: unknown) => `Global surface "${id}" has an empty label; omit it instead.`,
      globalSurfaceDeclaresAnUnknown: (id: unknown, railPlacement: unknown) =>
        `Global surface "${id}" declares an unknown railPlacement "${railPlacement}"; use "sidebar" or "inline".`,
      globalSurfaceIsAlreadyRegistered: (id: unknown, moduleId: unknown) =>
        `Global surface "${id}" is already registered by module "${moduleId}".`,
      modalSurfaceIdMustBe: 'Modal surface id must be a non-empty string.',
      modalSurfaceIdSettingsIs: 'Modal surface id "settings" is reserved for the app\'s own Settings.',
      modalSurfaceIdUsageIs: 'Modal surface id "usage" is reserved for the app\'s own usage dashboard.',
      modalSurfaceMustHaveA: (id: unknown) => `Modal surface "${id}" must have a non-empty label.`,
      modalSurfaceIsAlreadyRegistered: (id: unknown, moduleId: unknown) =>
        `Modal surface "${id}" is already registered by module "${moduleId}".`,
      modalSurfaceHasALauncher: (id: unknown) => `Modal surface "${id}" has a launcher with an empty label.`,
      modalSurfaceHasALauncher2: (id: unknown, letter: unknown) =>
        `Modal surface "${id}" has a launcher letter "${letter}"; it must be exactly one character.`,
      modalSurfaceHasALauncher3: (id: unknown) => `Modal surface "${id}" has a launcher without a Glyph component.`,
      extensionCannotProvideTheBacklog: (moduleId: unknown) =>
        `Extension "${moduleId}" cannot provide the Backlog reader; only the backlog module can.`,
      theBacklogReaderIsAlready: (moduleId: unknown) =>
        `The Backlog reader is already provided by module "${moduleId}".`,
      workspaceTypeIsNotRegistered: (typeId: unknown, moduleId: unknown) =>
        `Workspace type "${typeId}" is not registered by module "${moduleId}".`,
      extensionIsDisabled: (moduleId: unknown) => `Extension "${moduleId}" is disabled.`,
      workspaceOpeningIsNotAvailable: 'Workspace opening is not available yet.',
      toastRequiresAPayloadObject: 'toast(...) requires a payload object.',
      toastToneMustBeNeutral: 'toast(...) tone must be "neutral", "accent", "good", "warn" or "error".',
      toastRequiresANonEmpty: 'toast(...) requires a non-empty message.',
      toastDetailMustBeA: 'toast(...) detail must be a string when provided.',
      toastActionMustBeLabel: 'toast(...) action must be { label, run } with a non-empty label.',
      globalSurface: 'Global surface',
      workspaceFileWatch: 'Workspace file watch',
      tabFocus: 'Tab focus',
    },
    // src/renderer/src/modules/backlog-module.ts
    backlogModule: {
      localWorkIntakeItemsBacked: 'Local work-intake items backed by backlog files and sidecar metadata.',
      backlog: 'Backlog',
    },
    // src/renderer/src/modules/canvas-module.ts
    canvasModule: {
      aWhiteboardTabInThe:
        'A whiteboard tab in the workspace pane, backed by a board file in the project. Disabling hides the tab; the board files and the canvas tools stay.',
      canvas: 'Canvas',
    },
    // src/renderer/src/modules/dev-tools-module.ts
    devToolsModule: {
      fileExplorerAndCodeEditor:
        'File explorer and code editor. Disabling hides these panels; the filesystem backend stays available to agents and the search palette.',
      devTools: 'Dev Tools',
    },
    // src/renderer/src/modules/git-module.ts
    gitModule: {
      commitStageBranchAndView:
        'Commit, stage, branch, and view diffs. Disabling hides the panel; change indicators in the editor and explorer stay.',
      gitPanel: 'Git panel',
    },
    // src/renderer/src/modules/scheduled-agents-module.ts
    scheduledAgentsModule: {
      startAChatAgentWith: 'Start a chat agent with a prompt on a schedule.',
      scheduledAgents: 'Scheduled agents',
    },
    // src/renderer/src/modules/workspace-file-watch.ts
    workspaceFileWatch: {
      workspaceHasNoProjectFolder: (workspaceId: unknown) =>
        `Workspace "${workspaceId}" has no project folder to watch (unknown, folderless, or not resolvable yet).`,
      relativePathMustBeNonEmpty: 'relativePath must be a non-empty workspace-relative path.',
      relativePathMustBeWorkspaceRelative: (relativePath: string) =>
        `relativePath must be workspace-relative, got an absolute path: ${relativePath}`,
      relativePathMustStayInside: (relativePath: string) =>
        `relativePath must stay inside the workspace root: ${relativePath}`,
    },
    // src/renderer/src/modules/workspace-opener.ts
    workspaceOpener: {
      workspaceTypeIsUnavailableOr: (typeId: unknown) => `Workspace type "${typeId}" is unavailable or disabled.`,
      workspaceTypeRequiresSetupAnd: (typeId: unknown) =>
        `Workspace type "${typeId}" requires setup and cannot be opened without configuration.`,
    },
    // src/renderer/src/modules/extension-open-plan.ts
    extensionOpenPlan: {
      thisBuildDogWindowIsNot: 'This BuildDog window is not showing a workspace.',
      theCustomEditorOfIs: (editor: unknown, moduleId: unknown) =>
        `The custom editor "${editor}" of ${moduleId} is not loaded in this BuildDog window, or does not open this file.`,
      noCustomEditorOfIs: (moduleId: unknown) =>
        `No custom editor of ${moduleId} is loaded in this BuildDog window for this file.`,
      thePanelOfIsNot: (panel: unknown, moduleId: unknown) =>
        `The panel "${panel}" of ${moduleId} is not loaded in this BuildDog window.`,
      hasNoPanelLoadedIn: (moduleId: unknown) => `${moduleId} has no panel loaded in this BuildDog window.`,
    },
  },
  onboarding: {
    // src/renderer/src/components/onboarding/agentConfigAdoption.tsx
    agentConfigAdoption: {
      bringingOverYourExistingSetup: 'Bringing over your existing setup…',
      adoptionFailed: 'Adoption failed',
      couldnTBringOverYour: 'Couldn’t bring over your existing setup.',
      adoptedExistingSetup: 'Adopted existing setup',
      broughtOver: (mcpServers: number, skills: number) =>
        `Brought over ${mcpServers} MCP server${mcpServers === 1 ? '' : 's'} and ${skills} skill${skills === 1 ? '' : 's'}.`,
      nothingToBringOverFrom: 'Nothing to bring over from your existing setup.',
      couldntBringOverYourSetup:
        'Couldn’t bring over your setup — this workspace has no project folder. Add it later from Settings.',
    },
    // src/renderer/src/components/onboarding/conversationImport.ts
    conversationImport: {
      couldnTImport: (message: unknown) => `Couldn't import: ${message}`,
      thoseConversationsAreAlreadyChats: 'Those conversations are already chats here.',
      failed: (count: number) => `${count} conversation${count === 1 ? '' : 's'} failed. `,
      importedConversations: (count: number) => `Imported ${count} conversation${count === 1 ? '' : 's'}.`,
      couldNotImportConversations: (count: number) => `Couldn't import ${count} conversation${count === 1 ? '' : 's'}.`,
      fromSource: (count: number, source: string) => `${count} from ${source}`,
      andLast: (first: string, last: string) => `${first} and ${last}`,
    },
    // src/renderer/src/components/onboarding/ConversationImportCard.tsx
    conversationImportCard: {
      bringYourConversations: 'Bring your conversations',
      notNow: 'Not now',
      foundSessions: (count: number, sources: string) =>
        `${count === 1 ? 'Found 1 session' : `Found ${count} sessions`} you ran in the terminal (${sources}). Each becomes a chat with its history and continues the same session.`,
      importing: 'Importing…',
      importSessions: (count: number) => (count === 1 ? 'Import 1 session' : `Import ${count} sessions`),
    },
    // src/renderer/src/components/onboarding/ConversationImportPicker.tsx
    conversationImportPicker: {
      couldnTImport: (value: unknown) => `Couldn’t import: ${value}`,
      lookingForSavedSessions: 'Looking for saved sessions…',
      couldnTReadSavedSessions: 'Couldn’t read saved sessions: ',
      noClaudeCodeOrCodex: 'No Claude Code or Codex sessions to import.',
      foldersWithSavedSessions: 'Folders with saved sessions',
      hideSessions: 'Hide sessions',
      chooseSessions: 'Choose sessions',
      hide: 'Hide',
      choose: 'Choose',
      sessionsIn: (value: unknown, name: unknown) => `${value} sessions in ${name}`,
      sessionsIn2: (name: unknown) => `Sessions in ${name}`,
      thisWindowCantReachBuildDog: "This window can't reach BuildDog.",
      allImported: 'All imported',
      imported: 'Imported',
    },
    // src/renderer/src/components/onboarding/FirstRunCliCard.tsx
    firstRunCliCard: {
      setUpAnAgentCLI: 'Set up an agent CLI',
      noAgentCLIIsInstalled: 'No agent CLI is installed. Install one to start.',
      noAgentCLIsAreAvailable: 'No agent CLIs are available to install.',
      installing: 'Installing',
      notNow: 'Not now',
      install: 'Install',
    },
    // src/renderer/src/components/onboarding/useConversationImportScan.ts
    useConversationImportScan: {
      thisWindowReachesNoStudio: "This window can't reach BuildDog.",
    },
  },
  palette: {
    // src/renderer/src/components/palette/ConversationResultRow.tsx
    conversationResultRow: {
      pullRequest: (number: unknown) => `Pull request ${number}`,
      more: (count: unknown) => `+${count} more`,
    },
    // src/renderer/src/components/palette/InstalledSkillsPanel.tsx
    installedSkillsPanel: {
      couldNotReadInstalledSkills: 'Could not read installed skills.',
      installedSkills: 'Installed skills',
      backToInstalledSkills: 'Back to installed skills',
      moveToTrash: 'Move to Trash',
      cancel: 'Cancel',
      useInAgent: 'Use in agent',
      showFolder: 'Show folder',
      remove: 'Remove…',
      refresh: 'Refresh',
      browseSkills: 'Browse skills',
      installedSkillsByScope: 'Installed skills by scope',
      focusAnAgentToSee: 'Focus an agent to see its installed skills.',
      readingInstalledSkills: 'Reading installed skills ',
      readingInstalledSkills2: 'Reading installed skills',
      projectSkills: 'Project skills',
      globalSkills: 'Global skills',
      showMore: 'Show more',
      runningAgentsMayNeedARestart:
        'Agents that are already running may need a restart before they see a skill you add or remove.',
      linkedFolder: 'Linked folder',
      cliSkills: (cliName: unknown, wsl: boolean) => `${cliName} skills${wsl ? ' in WSL' : ''}`,
      countMore: (count: unknown) => `${count} more`,
      moveThisToTrash: (linked: boolean, scope: string) =>
        `${linked ? 'Move this link to Trash? The source folder stays in place.' : `Move this ${scope} installation to Trash?`}${scope === 'global' ? ' This affects every project using this installation.' : ''}`,
      theActionFailed: 'The action failed.',
      thisInstallationChangedRefreshAnd: 'This installation changed. Refresh and choose it again.',
      focusARunningAgentUsing: 'Focus a running agent using this CLI, then choose the skill again.',
      project: 'Project',
      global: 'Global',
      noAgentInFocus: 'No agent in focus',
      noMatchingSkills: 'No matching skills.',
      openAProjectToSee: 'Open a project to see its skills.',
      noSkillsInstalledHere: 'No skills installed here.',
    },
    // src/renderer/src/components/palette/scheduledAgentsCommands.ts
    scheduledAgentsCommands: {
      resumeScheduledAgents: 'Resume scheduled agents',
      pauseAllScheduledAgents: (labelStart: string, labelRest: string) =>
        `Pause all scheduled agents ${labelStart}${labelRest}`,
      pauseAllScheduledAgents2: 'Pause all scheduled agents',
      until: (hint: unknown) => `Until ${hint}.`,
      resumeSchedule: (title: string) => `Resume schedule: ${title}`,
      pauseSchedule: (title: string) => `Pause schedule: ${title}`,
    },
    // src/renderer/src/components/palette/conversationSnippet.ts
    conversationSnippet: {
      you: 'You',
      agent: 'Agent',
    },
    // src/renderer/src/components/palette/extensionsActions.ts
    extensionsActions: {
      thatPluginShipsNoSkill: 'That plugin ships no skill an agent can run.',
    },
    // src/renderer/src/components/palette/extensionsProvider.ts
    extensionsProvider: {
      notReadYetOpenIt: 'Not read yet — open it in the Extensions door to list its skills and plugins here.',
      notReadYet: 'Not read yet',
      marketplace: 'Marketplace',
      installed: 'Installed',
    },
  },
  panels: {
    // src/renderer/src/components/panels/terminalAgent/ReturnedPromptRows.tsx
    returnedPromptRows: {
      copyMessage: 'Copy message',
    },
    agentChat: {
      // src/renderer/src/components/panels/agentChat/agentNoticeRow.tsx
      agentNoticeRow: {
        itsStartWasCutTo: "Earlier text was truncated. Open the agent's chat to see the full reply.",
      },
      // src/renderer/src/components/panels/agentChat/chatPills.tsx
      chatPills: {
        rowLabel: 'What this chat has going on',
        hide: 'Hide agent activity',
        close: 'Close',
        showPills: 'See agent activity',
        openInPanel: 'Open in panel',
        agentsWord: (count: number) => (count === 1 ? 'agent' : 'agents'),
        agentsWorking: (count: number) => (count === 1 ? '1 sub-agent working' : `${count} sub-agents working`),
        // Said after a pill's name while its state needs the person, which its colour says too.
        agentsWaiting: (count: number) => `${count} waiting on you`,
        workflowAgentsFailed: (count: number) => (count === 1 ? '1 agent failed' : `${count} agents failed`),
        scheduledNotSent: (count: number) => (count === 1 ? '1 did not send' : `${count} did not send`),
        needsYou: (name: string, why: string) => `${name}, ${why}`,
        tasks: 'Tasks',
        tasksPill: (completed: number, total: number) => `Tasks, ${completed} of ${total} done`,
        ofDone: (completed: number, total: number) => `${completed} of ${total} done`,
        taskList: (completed: number, total: number) => `Task list, ${completed} of ${total} done`,
        now: (current: string) => `Now: ${current}`,
        allDone: 'Every task done',
        stepDone: 'Done',
        stepInProgress: 'In progress',
        stepPending: 'Pending',
        goal: 'Goal',
        goalPill: (status: string, objective: string) => `Goal, ${status.toLowerCase()}: ${objective}`,
        workingTowardTheGoal: 'Working toward the goal',
        pullRequests: 'Pull requests',
        pullRequestPill: (number: number, state: string, more: number) =>
          more > 0 ? `Pull request #${number}, ${state}, and ${more} more` : `Pull request #${number}, ${state}`,
        stopWatching: 'Stop watching',
        running: 'Running',
        runningPill: (servers: number, tasks: number) =>
          [
            servers > 0 ? (servers === 1 ? '1 server' : `${servers} servers`) : null,
            tasks > 0 ? (tasks === 1 ? '1 background task' : `${tasks} background tasks`) : null,
          ]
            .filter(Boolean)
            .join(' and ') + ' running',
        servers: 'Servers',
        serverMenu: (title: string) => `${title}: open, copy or stop`,
        backgroundWork: 'Shells and monitors',
        stopBackgroundWork: 'Stop the shells and monitors',
        wakesTheAgent: 'Wakes the agent',
        taskKind: { command: 'Command', monitor: 'Monitor', task: 'Background task' } as Record<
          'command' | 'monitor' | 'task',
          string
        >,
        stop: 'Stop',
        stopping: 'Stopping…',
        scheduled: 'Scheduled',
        scheduledMessages: 'Scheduled messages',
        scheduledPill: (count: number) => (count === 1 ? '1 scheduled message' : `${count} scheduled messages`),
        nextScheduled: (when: string, text: string) => `Next: ${when} · ${text}`,
        knowledge: 'Knowledge',
        knowledgeBase: 'Knowledge base',
        knowledgePill: (location: string) => `Knowledge base: ${location}`,
        startedBy: (name: string) => `started by ${name}`,
      },
      // src/renderer/src/components/panels/agentChat/workflowBoard.tsx (the phone reads these too)
      workflows: {
        workflow: 'Workflow',
        pill: (name: string, done: number, total: number, running: number) =>
          total > 0 ? `Workflow ${name}, ${done} of ${total} done` : `Workflow ${name}, ${running} running`,
        running: (count: number) => `${count} running`,
        row: (name: string) => `Workflow ${name}`,
        rowProgress: (done: number, total: number, running: number) =>
          total > 0 ? `${done} of ${total} done, ${running} running` : `${running} running`,
        counts: (done: number, total: number, running: number, queued: number) =>
          `${done} of ${total} done · ${running} running · ${queued} queued`,
        queued: 'Queued',
        runningColumn: 'Running',
        done: 'Done',
        stop: 'Stop workflow',
        stopping: 'Stopping…',
        stopFailed: (why: string) => `The workflow did not stop: ${why}`,
        ended: { completed: 'Finished', failed: 'Failed', stopped: 'Stopped' } as Record<
          'completed' | 'failed' | 'stopped',
          string
        >,
        state: {
          queued: 'queued',
          running: 'running',
          done: 'done',
          failed: 'failed',
          cancelled: 'cancelled',
          skipped: 'skipped',
        } as Record<'queued' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped', string>,
        agents: (count: number) => (count === 1 ? '1 agent' : `${count} agents`),
        noAgentList: 'Claude Code didn’t report this workflow’s agents.',
        transcriptsUnreadable: 'Its agents’ transcripts couldn’t be read.',
        notInChat: 'This workflow is not in the chat any more.',
        cantTakeMessages: 'A workflow’s agents can’t take messages',
        board: (name: string) => `Workflow ${name}`,
        card: (label: string, state: string) => `${label}, ${state}`,
      },
      // src/renderer/src/components/panels/agentChat/chatSkills.tsx (the phone reads these too)
      chatSkills: {
        skills: 'Skills',
        cardLabel: 'Skills this chat can use',
        pill: (count: number | null) =>
          count === null
            ? 'Skills'
            : count === 1
              ? 'Skills, 1 this chat can use'
              : `Skills, ${count} this chat can use`,
        pillTip: (recent: readonly string[]) =>
          recent.length ? `Recent: ${recent.join(', ')}` : 'Every skill this chat can use',
        search: (count: number) =>
          count > 0 ? `Search ${count} ${count === 1 ? 'skill' : 'skills'}` : 'Search skills',
        recent: 'Recent',
        yourSkills: 'Your skills',
        addSkills: 'Add skills',
        mcpServers: 'MCP servers',
        close: 'Close',
        reading: 'Reading the skills this chat can use…',
        couldNotRead: (error: string) => `Could not list the skills: ${error}`,
        none: 'This chat’s agent has no skills yet. Add skills to give it some.',
        noMatch: (query: string) => `No skill matches “${query}”.`,
      },
      // src/renderer/src/components/panels/agentChat/chatMcp.tsx (the phone reads these too)
      chatMcp: {
        mcp: 'MCP',
        /** The app's own server, by the name people know it by. */
        appServer: 'BuildDog MCP',
        cardLabel: 'MCP servers this chat can use',
        pill: (connected: number, total: number) =>
          connected === 0
            ? `MCP, ${total === 1 ? '1 server' : `${total} servers`}, none connected`
            : `MCP, ${connected === 1 ? '1 server' : `${connected} servers`} connected`,
        pillTip: (names: readonly string[]) => (names.length ? `Connected: ${names.join(', ')}` : 'None connected'),
        // Before any server's state is known (and always for an agent that never says): the servers by name.
        pillServers: (total: number) => `MCP, ${total === 1 ? '1 server' : `${total} servers`}`,
        // Said after the button's name or tooltip while a server failed or waits on a sign-in.
        withNeedsAction: (said: string, count: number) =>
          `${said}, ${count === 1 ? '1 needs attention' : `${count} need attention`}`,
        serversTip: (names: readonly string[]) => names.join(', '),
        search: 'Search servers and tools',
        addServer: 'Add a server',
        close: 'Close',
        state: {
          connected: 'Connected',
          pending: 'Connecting',
          'needs-auth': 'Needs sign-in',
          failed: 'Failed',
          disabled: 'Off',
        } as Record<'connected' | 'pending' | 'needs-auth' | 'failed' | 'disabled', string>,
        notReported: 'Not reported yet',
        tools: (count: number) => (count === 1 ? '1 tool' : `${count} tools`),
        fromPlugin: (plugin: string) => `from the ${plugin} plugin`,
        skillsFromPlugin: 'Skills from the same plugin',
        toolsHeading: 'Tools',
        readOnly: 'read-only',
        destructive: 'destructive',
        moreTools: (count: number) => `${count} more`,
        noTools: 'It offers no tools.',
        noMatchingTools: (query: string) => `None of its tools match “${query}”.`,
        toolsNotListed: 'This agent doesn’t list its tools.',
        signIn: 'Sign in',
        retry: 'Retry',
        finishSignIn: 'Finish signing in in your browser.',
        actionFailed: (message: string) => `That did not work: ${message}`,
        reading: 'Reading this chat’s MCP servers…',
        couldNotRead: (error: string) => `Could not list the MCP servers: ${error}`,
        none: 'This chat’s agent has no MCP servers.',
        noMatch: (query: string) => `No server or tool matches “${query}”.`,
      },
      // src/renderer/src/components/panels/agentChat/chatActions.tsx (the phone reads the names too)
      chatActions: {
        thisChat: 'This chat',
        name: {
          compact: 'Compact',
          handoff: 'Hand off to a new session',
          fork: 'Fork from…',
          rewind: 'Rewind to…',
          sideQuestion: 'Side question',
          terminal: 'Continue in a terminal',
        } as Record<'compact' | 'handoff' | 'fork' | 'rewind' | 'sideQuestion' | 'terminal', string>,
        description: {
          compact: 'Summarise the conversation so far to free up context.',
          handoff:
            'A fresh session carries on from a file of this conversation’s messages. Your history here stays, above a divider.',
          fork: 'A second chat that holds this one up to one of your messages, with that message ready to send again.',
          rewind:
            'Take the conversation back to before one of your messages, and put that message back in the box. Files stay as they are unless you restore them.',
          sideQuestion: 'Ask about the chat without adding to it or stopping the agent.',
          terminal: 'Carry on in the agent’s own terminal, from where the chat is.',
        } as Record<'compact' | 'handoff' | 'fork' | 'rewind' | 'sideQuestion' | 'terminal', string>,
        contextUsed: (percent: number) => `${percent}% of context used`,
        allActions: 'All actions for this chat…',
        afterThisTurn: 'After this turn',
        noMessagesYet: 'None of your messages to go back to yet',
        forkFromTitle: 'Fork from',
        rewindToTitle: 'Rewind to',
        actions: 'Actions',
        close: 'Close',
        noActions: 'Nothing to do to this chat from here.',
        rewindDialogTitle: 'Rewind to before this message?',
        rewindConfirm: 'Rewind',
      },
      // src/renderer/src/components/panels/agentChat/changedFilesCard.tsx
      changedFilesCard: {
        undoThisRevertAndReplace: 'Undo this revert and replace later changes?',
        undoThisRevert: 'Undo this revert?',
        revertToBeforeThisTurn: 'Revert to before this turn?',
        replaceLaterChanges: 'Replace later changes',
        undoRevert: 'Undo revert',
        revertFiles: 'Revert files',
        filesChangedSinceThisRevert:
          'Files changed since this revert. Undoing it overwrites those later changes in the files below.',
        theseFilesWillBeRestored: 'These files will be restored. Staged changes and the conversation are kept.',
        revertUndone: 'Revert undone',
        filesReverted: 'Files reverted',
        someNewFilesWereLeft: 'Some new files were left in place',
        gitIgnoredSoTheyMay: (join: unknown) => `Git-ignored, so they may predate this turn: ${join}`,
        couldnTRestoreFiles: (value: unknown) => `Couldn't restore files: ${value}`,
        stopTheRunningTurnBefore: 'Stop the running turn before restoring files',
        restoreTheRecoveryCheckpoint: 'Restore the recovery checkpoint',
        previewTheFilesThatWill: 'Preview the files that will be restored',
        openInDiffViewer: 'Open in diff viewer',
        openInDiffViewer2: (path: unknown) => `Open ${path} in diff viewer`,
        openFile: 'Open file',
        open: (path: unknown) => `Open ${path}`,
        addedRemoved: (path: unknown, status: unknown, addedLines: unknown, removedLines: unknown) =>
          `${path}, ${status}, ${addedLines} added, ${removedLines} removed`,
        addedRemoved2: (path: unknown, addedLines: unknown, removedLines: unknown) =>
          `${path}, ${addedLines} added, ${removedLines} removed`,
        fileNotFound: (path: unknown) => `File not found: ${path}`,
        couldnTOpenDiff: (value: unknown) => `Couldn't open diff: ${value}`,
        onlyBinaryFilesChangedNo: 'Only binary files changed; no diff to show',
        turnFileChanges: 'Turn file changes',
        changedAddedRemoved: (files: number, addedLines: unknown, removedLines: unknown, reverted: boolean) =>
          `${files} ${files === 1 ? 'file' : 'files'} changed, ${addedLines} added, ${removedLines} removed${reverted ? ', reverted' : ''}`,
        collapseAllFolders: 'Collapse all folders',
        expandAllFolders: 'Expand all folders',
        openThisTurnSChanges: "Open this turn's changes in the diff viewer",
        openDiff: 'Open diff',
        filesChangedByThisTurn: 'Files changed by this turn',
        loadingTurnChanges: 'Loading turn changes',
        retry: 'Retry',
        binaryFileChangedNoText: 'Binary file changed; no text preview is available.',
        filesChanged: <T>(files: number, diffStat: T, reverted: boolean) =>
          [`${files} ${files === 1 ? 'file' : 'files'} changed · `, diffStat, reverted ? ' · Reverted' : ''] as const,
        preparing: 'Preparing…',
        revertToBeforeThisTurn2: 'Revert to before this turn',
      },
      // src/renderer/src/components/panels/agentChat/chatActivity.ts
      chatActivity: {
        attachedPicture: 'Attached picture',
      },
      // src/renderer/src/components/panels/agentChat/chatExport.ts
      chatExport: {
        copyChat: 'Copy chat',
        copyChatAsMarkdown: 'Copy chat as Markdown',
        pDF: 'PDF…',
        wordDocument: 'Word document…',
        markdown: 'Markdown…',
        theChatCouldNotBe: 'The chat could not be exported.',
        couldNotCopyTheChat: 'Could not copy the chat',
        couldNotExportTheChat: 'Could not export the chat',
        chatCopied: 'Chat copied',
        chatExported: 'Chat exported',
        thisCopyOfBuildDogIs:
          'This copy of BuildDog is older than this window and cannot export a chat. Update it, then try again.',
        theChatDidNotFinish: 'The chat did not finish reading.',
        theChatCouldNotBe2: 'The chat could not be read.',
        noMessagesYet: 'No messages yet',
      },
      // src/renderer/src/components/panels/agentChat/chatQuotes.tsx
      chatQuotes: {
        quote: (n: unknown, label: unknown) => `Quote ${n}: ${label}`,
        editComment: 'Edit comment',
        editCommentOnQuote: (n: unknown) => `Edit comment on quote ${n}`,
        quote2: (n: unknown) => `Quote ${n}`,
        goToSource: 'Go to source',
        commentOnQuote: (n: unknown) => `Comment on quote ${n}`,
        addAnOptionalComment: 'Add an optional comment…',
        save: 'Save',
      },
      // src/renderer/src/components/panels/agentChat/chatStates.tsx
      chatStates: {
        theWorktreeCouldnTBe: 'The worktree couldn’t be made',
        nothingWasSentYourMessage: ' Nothing was sent; your message is still below.',
        retry: 'Retry',
        startInTheProject: 'Start in the project',
        useAnotherModel: 'Use another model',
        conversationProvidersAreUnavailable: 'Conversation providers are unavailable.',
        openAWorkspaceFolder: 'Open a workspace folder before starting a conversation agent.',
        preparingWorktree: 'Preparing worktree…',
        providerNotInstalled: 'This conversation provider is not installed. Reinstall it to use this agent.',
        modelNotOffered: 'The selected model is not offered by this provider. Pick another model in settings.',
        addAnApiKey: 'Add an API key for this provider in Settings → Providers before starting.',
        ready: 'Ready',
        checkingProvider: 'Checking provider…',
        thisConversationProviderIsnt: 'This conversation provider isn’t installed',
        thisModelIsntAvailable: 'This model isn’t available',
        addAnAPIKeyTo: 'Add an API key to start',
        openAWorkspaceFolderFirst: 'Open a workspace folder first',
        conversationIsUnavailable: 'Conversation is unavailable',
      },
      // src/renderer/src/components/panels/agentChat/chatSubagents.tsx
      chatSubagents: {
        waitingOnYou: 'Waiting on you',
        working: 'Working',
        // A sub-agent its parent resumed: one row, saying which task it is on.
        round: (round: number) => `Round ${round}`,
        failedAfter: (took: unknown) => `Failed after ${took}`,
        failed: 'Failed',
        stoppedAfter: (took: unknown) => `Stopped after ${took}`,
        stopped: 'Stopped',
        doneIn: (took: unknown) => `Done in ${took}`,
        done: 'Done',
        couldNotRecordTheAnswer: 'Could not record the answer.',
      },
      // src/renderer/src/components/panels/agentChat/ChatViewErrorBoundary.tsx
      chatViewErrorBoundary: {
        thisChatCouldnTLoad: "This chat couldn't load.",
        thisChatHitAProblem: 'This chat hit a problem and stopped.',
        reloadTheChatOrThe: 'Reload the chat, or the window if it keeps failing. Your conversation is kept.',
        reloadTheChatToTry: 'Reload the chat to try again. Your conversation is kept.',
        reloadChat: 'Reload chat',
        reloadWindow: 'Reload window',
      },
      // src/renderer/src/components/panels/agentChat/commandOutputRow.tsx
      commandOutputRow: {
        copyOutput: 'Copy output',
        commandOutput: 'Command output',
      },
      // src/renderer/src/components/panels/agentChat/composerContextPicker.tsx
      composerContextPicker: {
        mentionAWorkspaceFile: 'Mention a workspace file',
        remove: (name: unknown) => `Remove ${name}`,
        openSkill: 'Open skill',
        attachedContext: 'Attached context',
        remove2: (path: unknown) => `Remove ${path}`,
        searchingFiles: 'Searching files…',
        noMatchingWorkspaceFiles: 'No matching workspace files.',
        typeAFileOrFolder: 'Type a file or folder name.',
        availableToInstall: 'Available to install',
        installed: 'Installed',
      },
      // src/renderer/src/components/panels/agentChat/composerControls.tsx
      composerControls: {
        messageActions: 'Message actions',
        cut: 'Cut',
        copy: 'Copy',
        paste: 'Paste',
      },
      // src/renderer/src/components/panels/agentChat/ComposerDropOverlay.tsx
      composerDropOverlay: {
        dropToAttach: 'Drop to attach',
      },
      // src/renderer/src/components/panels/agentChat/ComposerFileChip.tsx
      composerFileChip: {
        couldNotShow: (attachedFileName: unknown) => `Could not show ${attachedFileName}`,
        couldNotOpen: (attachedFileName: unknown) => `Could not open ${attachedFileName}`,
        folder: 'Folder',
        open: (name: unknown) => `Open ${name}`,
        remove: (name: unknown) => `Remove ${name}`,
        open2: 'Open',
        remove2: 'Remove',
      },
      // src/renderer/src/components/panels/agentChat/composerQueue.ts
      composerQueue: {
        sending: 'Sending',
        queueMessage: 'Queue message',
        sendMessage: 'Send message',
      },
      // src/renderer/src/components/panels/agentChat/composerTray.tsx
      composerTray: {
        dismiss: 'Dismiss',
        activeNotices: 'Active warnings and errors',
        switchNotice: (current: number, total: number) => `Switch warning (${current} of ${total})`,
        minimise: 'Minimise to one line',
        show: 'Show',
        thingsNeedYou: (count: number) => `${count} things need you:`,
      },
      // src/renderer/src/components/panels/agentChat/ContextBreakdown.tsx
      contextBreakdown: {
        theBreakdownCouldNotBe: 'The breakdown could not be read.',
        whatFillsTheWindow: (barLabel: unknown) => `Context breakdown: ${barLabel}`,
        byCategory: 'By category',
        loadedOnlyWhenUsed: 'Loaded only when used: ',
        contextWindow: 'Context window',
        readAgain: 'Read again',
        used: (percent: unknown) => `${percent}% used`,
        showWhatFillsIt: (label: unknown) => `${label} — view context breakdown`,
        reportsHowFull: (agentName: unknown) =>
          `${agentName} reports how full the context window is, not what is in it.`,
        readingContext: 'Reading context usage…',
        usedOfTotal: (used: string, total: string) => `${used} of ${total}`,
        thisAgent: 'This agent',
        notLoaded: 'not loaded',
        mCPServers: 'MCP servers',
        skills: 'Skills',
        memoryFiles: 'Memory files',
        customAgents: 'Custom agents',
      },
      // src/renderer/src/components/panels/agentChat/ContextWindowNotice.tsx
      contextWindowNotice: {
        compact: 'Compact',
        notNow: 'Not now',
        contextFull: (percent: number, used: string, total: string) =>
          `Context ${percent}% full · ${used} of ${total} tokens`,
      },
      // src/renderer/src/components/panels/agentChat/ConversationCodeBlock.tsx
      conversationCodeBlock: {
        copiedTheCommandInstead: 'Copied the command instead',
        thisShellWouldRunA: 'This shell would run a multi-line paste line by line. Paste it yourself.',
        openTheWorkspaceToRun: 'Open the workspace to run this in a terminal',
        couldntStartATerminal: "Couldn't start a terminal",
      },
      // src/renderer/src/components/panels/agentChat/conversationDiagram.tsx
      conversationDiagram: {
        retry: 'Retry',
        shownAsSource: (problem: string) =>
          problem ? `Shown as source: ${problem}` : 'Shown as source: the diagram could not be drawn',
      },
      // src/renderer/src/components/panels/agentChat/ConversationImage.tsx
      conversationImage: {
        couldNotOpenThatImage: 'Could not open that image',
        open: (name: unknown) => `Open ${name}`,
        theImageCouldNotBe: 'The image could not be read',
        image: (alt: unknown) => `[Image: ${alt}]`,
        image2: '[Image]',
        loadingImage: 'Loading image…',
        image3: 'Image',
        notAnImageThisApp: 'not an image this app can show',
        theImageIsNotOn: 'the image is not on this machine',
        theImageIsNoLonger: 'the image is no longer available',
        theImageCouldNotBe2: 'the image could not be loaded',
      },
      // src/renderer/src/components/panels/agentChat/conversationLinks.tsx
      conversationLinks: {
        open: (token: unknown) => `Open ${token}`,
        noExternalEditorIsAvailable: 'No external editor is available',
      },
      // src/renderer/src/components/panels/agentChat/conversationReplayView.tsx
      conversationReplayView: {
        replayOf: (title: unknown) => `Replay of ${title}`,
        readingTheWholeConversation: 'Reading the whole conversation…',
        theConversationCouldNotBe: 'The conversation could not be read.',
        leaveReplay: 'Leave replay',
        leaveReplayEsc: 'Leave replay (Esc)',
        nothingToReplay: 'Nothing to replay',
        thisChatHasNoMessages: 'This chat has no messages yet.',
        messageOf: (promptIndex: unknown, promptCount: unknown) => `Message ${promptIndex} of ${promptCount}`,
        messagesInTheReplay: 'Messages in the replay',
        replaySpeed: 'Replay speed',
        donTStopAtMessages: 'Don’t stop at messages',
        pauseSpace: 'Pause (Space)',
        theReplayHasEnded: 'The replay has ended',
        playToTheNextMessage: 'Play to the next message (Space)',
        pauseReplay: 'Pause replay',
        playReplay: 'Play replay',
        conversationReplayed: (title: unknown) => `${title} conversation, replayed`,
        showEarlierMessages: 'Show earlier messages',
        endOfTheConversation: 'End of the conversation',
        fromTheStart: 'From the start',
        replay: (title: unknown) => `Replay · ${title}`,
      },
      // src/renderer/src/components/panels/agentChat/conversationVisual.tsx
      conversationVisual: {
        retry: 'Retry',
      },
      // src/renderer/src/components/panels/agentChat/createPullRequest.tsx
      createPullRequest: {
        dismissThisNote: 'Dismiss this note',
        dismissThisCreatePRFailure: 'Dismiss this Create PR failure',
        dismiss: 'Dismiss',
        createAFromThisBranch: (noun: unknown) => `Create a ${noun} from this branch`,
        createA: (noun: unknown) => `Create a ${noun}`,
        writingTitleAndDescriptionFrom: 'Writing title and description from commits…',
        title: 'Title',
        description: 'Description',
        cancel: 'Cancel',
        create: 'Create',
        createMR: 'Create MR',
        createPR: 'Create PR',
        pushingTheBranch: 'Pushing the branch…',
        openingThe: (noun: string) => `Opening the ${noun}…`,
        pageOpenedInstead: (place: string, reason: string) => `${place}’s page opened instead. ${reason}`,
        theDescriptionIsOnTheClipboard: 'The description is on the clipboard to paste into the page.',
        pageCouldNotBeOpenedSoOnTheClipboard: (place: string, described: boolean) =>
          `${place}’s page could not be opened, so the ${described ? 'title and description are' : 'title is'} on the clipboard.`,
        pageCouldNotBeOpened: (place: string) => `${place}’s page could not be opened.`,
        listOpenedToLookForIt: (reason: string, place: string, noun: string) =>
          `${reason} ${place}’s ${noun} list opened, to look for it there.`,
        lookForItInList: (reason: string, place: string, noun: string) =>
          `${reason} Look for it in ${place}’s ${noun} list.`,
        branchAlreadyHasACouldNotBeOpened: (noun: string) =>
          `This branch already has a ${noun}, and it could not be opened.`,
        uncommittedChangesWontBeIncluded: (count: number) =>
          count === 1
            ? '1 uncommitted change won’t be included: only the branch’s commits are pushed.'
            : `${count} uncommitted changes won’t be included: only the branch’s commits are pushed.`,
      },
      // src/renderer/src/components/panels/agentChat/diagramViewer.tsx
      diagramViewer: {
        openDiagram: 'Open diagram',
        diagram: 'Diagram',
        zoom: 'Zoom',
        zoomOut: 'Zoom out (-)',
        zoomOut2: 'Zoom out',
        fitToWindow0: 'Fit to window (0)',
        zoomFitToWindow: (diagramZoomLabel: unknown) => `Zoom ${diagramZoomLabel}, fit to window`,
        zoomIn: 'Zoom in (+)',
        zoomIn2: 'Zoom in',
      },
      // src/renderer/src/components/panels/agentChat/editFromHere.tsx
      editFromHere: {
        editFromHere: 'Edit from here?',
        editFromHere2: 'Edit from here',
        chatRewoundButFilesWeren: (restoreError: unknown) =>
          `Chat rewound, but files weren't restored: ${restoreError}`,
        couldnTEditFromHere: (value: unknown) => `Couldn't edit from here: ${value}`,
        stopTheRunningTurnTo: 'Stop the running turn to edit',
        goBackToBeforeThis: 'Go back to before this message and edit it',
        thisMessageAndEverythingAfter:
          'This message and everything after it are removed, and the agent forgets them. The message returns to the composer to edit.',
        n1File: '1 file',
        files: (length: unknown) => `${length} files`,
        alsoRestoreToBeforeThis: (value: unknown) => `Also restore ${value} to before this message`,
        preparing: 'Preparing…',
        thisConversationsFilesCannotBe: 'this conversation’s files cannot be restored from here.',
        theyChangedWhileTheDialog: 'they changed while the dialog was open.',
      },
      // src/renderer/src/components/panels/agentChat/followUpDispatch.ts
      followUpDispatch: {
        clickOrTo: (value: unknown, clickModifier: unknown, shortcutLabel: unknown, value2: unknown) =>
          `${value}; ${clickModifier}-click or ${shortcutLabel} to ${value2}`,
        clickToReleaseTo: (clickModifier: unknown, value: unknown, value2: unknown) =>
          `${clickModifier}-click to ${value}; release to ${value2}`,
        queueMessage: 'Queue message',
        steerMessage: 'Steer message',
        stopAndSend: 'Stop and send',
        queueItGoesWhenThis: 'Queue: it goes when this turn ends.',
        queueVerb: 'queue',
        steerVerb: 'steer',
        stopAndSendVerb: 'stop and send',
      },
      // src/renderer/src/components/panels/agentChat/forkFromHere.tsx
      forkFromHere: {
        forkWithThisMessageReady: 'Fork with this message ready to send',
        forkTheChatUpTo: 'Fork the chat up to this reply',
        couldnTFork: (value: unknown) => `Couldn't fork: ${value}`,
        stopTheRunningTurnTo: 'Stop the running turn to fork',
        forkedIntoBothShareThe: (name: unknown) => `Forked into ${name}. Both share the same files.`,
        forkedIntoOn: (name: unknown, machineName: unknown) => `Forked into ${name} on ${machineName}`,
        findItUnderInThe: (machineName: unknown) => `Find it under ${machineName} in the sidebar`,
        forkedIntoOnBothShare: (name: unknown, machineName: unknown) =>
          `Forked into ${name} on ${machineName}. Both share the same files.`,
        forking: 'Forking…',
        forkFromHere: 'Fork from here',
        thisChatCannotBeForked: 'This chat cannot be forked here.',
        forkedButCouldntFindIt: 'Forked, but couldn’t find it. Reload the window.',
        theOtherMachine: 'the other machine',
      },
      // src/renderer/src/components/panels/agentChat/LaneChatView.tsx
      laneChatView: {
        readingTheChat: 'Reading the chat…',
        couldnTReadThisChat: "Couldn't read this chat.",
        conversation: (name: unknown) => `${name} conversation`,
        theAnswerDidNotGo: 'Could not send your response. Try again.',
        itDidNotReachThe: 'Could not deliver your message to the agent.',
        sentViaTheMainChat: 'Sent to the main chat. The subagent will see it on its next step.',
        theMessageDidNotGo: 'Could not send your message. Try again.',
        message: (name: unknown) => `Message ${name}`,
        sendAMessageTo: (name: unknown) => `Send a message to ${name}`,
        send: 'Send',
        subagentChatGone: "This subagent's chat is no longer available.",
        subagentNotInChat: 'This subagent is no longer in its chat.',
        loadingEarlierTurns: 'Loading earlier turns…',
        loadEarlierTurnsToFind: 'Load earlier turns to find this subagent',
        mainChatCouldNotStart: 'Could not start the main chat.',
        subagent: 'Subagent',
        thisHarness: 'This harness',
      },
      // src/renderer/src/components/panels/agentChat/messageCopyMenu.tsx
      messageCopyMenu: {
        copyAsMarkdown: 'Copy as Markdown',
      },
      // src/renderer/src/components/panels/agentChat/pairedChat.ts
      pairedChat: {
        signInToOn: (serverId: unknown, machineName: unknown) => `Sign in to ${serverId} on ${machineName}.`,
      },
      // src/renderer/src/components/panels/agentChat/pendingDock.tsx
      pendingDock: {
        pendingRequests: 'Pending requests',
        previousRequest: 'Previous request',
        nextRequest: 'Next request',
        permissionRequest: 'Permission request',
        deny: 'Deny',
        allowOnce: 'Allow once',
        moreWaysToAllow: 'More ways to allow',
        rememberPermission: 'Remember permission',
        requestedBySubagent: 'Requested by subagent ',
        touchesAPathOutsideThis: 'Touches a path outside this workspace.',
        copyCommand: 'Copy command',
        planApproval: 'Plan approval',
        keepPlanning: 'Keep planning',
        approvePlan: 'Approve plan',
        copyPlan: 'Copy plan',
        questionFromTheAgent: 'Question from the agent',
        dismiss: 'Dismiss',
        recommended: 'Recommended',
        somethingElse: 'Something else',
        typeYourOwnAnswer: 'Type your own answer',
        yourAnswer: 'Your answer…',
        otherAnswerFor: (plainInlineText: unknown) => `Other answer for: ${plainInlineText}`,
        showLess: 'Show less',
        showFullPlan: 'Show full plan',
        answer: 'Answer',
        next: 'Next',
        runCommand: 'Run command',
        editFile: 'Edit file',
        writeFile: 'Write file',
        readFile: 'Read file',
        fetchURL: 'Fetch URL',
        webSearch: 'Web search',
        toolRequest: 'Tool request',
        permissionRequestShiftTabFrom: (action: unknown) =>
          `Permission request: ${action}. Shift+Tab from the message box to review it.`,
        remember: 'Remember',
        changePermissions: 'Change permissions',
        aPlanIsReadyFor: 'A plan is ready for review. Shift+Tab from the message box to review it.',
        theAgentAskedAQuestion: 'The agent asked a question. Shift+Tab from the message box to answer it.',
      },
      // src/renderer/src/components/panels/agentChat/pendingFirstMessage.tsx
      pendingFirstMessage: {
        worktreeOn: (branch: unknown) => `Worktree on ${branch}`,
        worktree: 'Worktree',
        dependencies: (command: unknown) => `Dependencies (${command})`,
        starting: (agentName: unknown) => `Starting ${agentName}`,
        thinking: 'Thinking…',
      },
      // src/renderer/src/components/panels/agentChat/planCard.tsx
      planCard: {
        couldnTOpenThePlan: 'Couldn’t open the plan',
        openPlan: 'Open plan',
        plan: 'Plan',
        copyPlan: 'Copy plan',
        proposedPlan: 'Proposed plan',
      },
      pluginOffer: {
        // src/renderer/src/components/panels/agentChat/pluginOffer/PluginInstallDialog.tsx
        pluginInstallDialog: {
          installed: (name: unknown) => `${name} installed`,
          install: (name: unknown) => `Install ${name}?`,
          from: (name: unknown) => `From ${name}`,
          couldNotBeRead: (name: unknown) => `${name} could not be read.`,
          reading: 'Reading ',
          connectsTo: 'Connects to',
          servers: 'Servers',
          skills: 'Skills',
          hasNoSkillsOrServers: ' has no skills or MCP servers to install here. Open it in Extensions.',
          itWasNotInstalled: 'Could not install this plugin.',
          cancel: 'Cancel',
          skill: 'Skill',
          skillsOf: (size: unknown, skillsCount: unknown) => `Skills · ${size} of ${skillsCount}`,
          selectNone: 'Select none',
          selectAll: 'Select all',
          showFewer: 'Show fewer',
          showAll: (skillsCount: unknown) => `Show all ${skillsCount}`,
          installing: 'Installing…',
          trustInstall: 'Trust & install',
        },
        // src/renderer/src/components/panels/agentChat/pluginOffer/PluginOfferCard.tsx
        pluginOfferCard: {
          noLongerIn: (name: unknown) => `No longer in ${name}`,
          couldNotSignInTo: (name: unknown) => `Could not sign in to ${name}`,
          install: (name: unknown) => `Install ${name}`,
          install2: 'Install',
          signInTo: (name: unknown) => `Sign in to ${name}`,
          signIn: 'Sign in',
          manage: (name: unknown) => `Manage ${name}`,
          manage2: 'Manage',
          fromSource: (source: string) => `From ${source}`,
          installedSignInToConnect: 'Installed · Sign in to connect',
          connected: 'Connected',
          installed: 'Installed',
        },
        // src/renderer/src/components/panels/agentChat/pluginOffer/pluginOfferModel.ts
        pluginOfferModel: {
          runsOnThisComputer: 'Runs on this computer',
          connectsOverTheInternet: 'Connects over the internet',
        },
      },
      // src/renderer/src/components/panels/agentChat/fileView/FileViewCard.tsx
      fileView: {
        files: 'Files shown in this chat',
        file: (path: unknown) => `File ${path}`,
        loading: 'Opening…',
        saving: 'Saving…',
        saved: 'Saved',
        unsaved: 'Not saved yet',
        readOnly: 'Read only',
        readOnlyHere: 'This view cannot change the chat, so the file is read only here.',
        cannotSaveHere: "Files shown in a chat can't be saved from this window.",
        changedOnDisk: 'This file changed on disk since you opened it. Your edits are not saved.',
        goneOnDisk: 'This file is gone from disk. Your edits are not saved.',
        reload: 'Load the file from disk',
        keepMine: 'Save mine over it',
        couldNotSave: 'Could not save',
        couldNotOpen: 'Could not open this file',
        tryAgain: 'Try again',
      },
      // src/renderer/src/components/panels/agentChat/promptCacheNotice.tsx
      promptCacheNotice: {
        handoff: 'Handoff',
        handOffToANew: 'Hand off to a new session',
        otherWaysToMakeThe: 'Other ways to make the next message smaller',
        compact: 'Compact',
        reReadsUncached: (recacheTokens: unknown) => `Re-reads ${recacheTokens} uncached`,
        wholeConversation: 'the whole conversation',
        tokensEstimate: (count: unknown) => `~${count} tokens`,
        handoffTooltip: (tokens: unknown) =>
          `Start a fresh session instead of re-sending ${tokens} uncached. The conversation's text (your messages and the agent's replies, without tool calls) is saved to a file the new session reads; if it's too long, the oldest messages are left out. Your history here stays, above a divider.`,
      },
      // src/renderer/src/components/panels/agentChat/promptStashPicker.tsx
      promptStashPicker: {
        anImageDidNotCome: 'Could not restore an attached image',
        someImagesDidNotCome: 'Could not restore some attached images',
        theyWereNoLongerOn: 'The original files are no longer on this device.',
        promptStashed: 'Prompt stashed',
        couldnTSaveOnThis: "Couldn't save on this device. Kept until the app closes.",
        inAnEmptyBoxBrings: (stashLabel: unknown) => `${stashLabel} in an empty box brings it back.`,
        undo: 'Undo',
        stashedPrompts: 'Stashed prompts',
        nothingStashed: 'No stashed prompts. Press ',
        withSomethingTypedSetsIt: ' while drafting to save a prompt here.',
        pressToDelete: (keys: string) => `Press ${keys} to delete the highlighted prompt.`,
        thisChatTakesNoImages: (detail: string | undefined) =>
          `${detail ? `${detail} · ` : ''}this chat takes no images`,
        images: (count: number) => (count === 1 ? '1 image' : `${count} images`),
        files: (count: number) => (count === 1 ? '1 file' : `${count} files`),
        emptyPrompt: 'Empty prompt',
        stashedAgo: (ago: string) => `stashed ${ago}`,
      },
      // src/renderer/src/components/panels/agentChat/pullRequestHost.ts
      pullRequestHost: {
        itWasNotRecorded: 'Could not link the pull request to this chat.',
        thisCopyOfBuildDogIs:
          'This copy of BuildDog is older than this window and cannot open a pull request. Update it.',
      },
      // src/renderer/src/components/panels/agentChat/queuedTurnBubble.tsx
      queuedTurnBubble: {
        queuedMessage: 'Queued message',
        edit: 'Edit',
        sendNow: 'Send now',
        stopAndSend: 'Stop and send',
        answerTheOpenRequestFirst: 'Answer the open request first — the agent is waiting on it.',
        theLastMessageIsStill: 'The last message is still being delivered.',
        theTurnIsStopping: 'The turn is stopping.',
        theTurnIsStillStarting: 'The turn is still starting.',
        giveThisToTheAgent: (shortcutLabel: unknown) => `Give this to the agent while it works (${shortcutLabel})`,
        stopTheReplyAndSend: (shortcutLabel: unknown) => `Stop the reply and send this instead (${shortcutLabel})`,
      },
      // src/renderer/src/components/panels/agentChat/quoteHighlights.tsx
      quoteHighlights: {
        quote: (n: unknown) => `Quote ${n}`,
        editComment: 'Edit comment',
        removeQuote: 'Remove quote',
      },
      // src/renderer/src/components/panels/agentChat/quoteSelection.tsx
      quoteSelection: {
        selectionTooLongToQuote: 'Selection too long to quote',
        limitIsCharactersThisIs: (toLocaleString: unknown, toLocaleString2: unknown) =>
          `Limit is ${toLocaleString} characters; this is ${toLocaleString2}.`,
        selection: 'Selection',
        quoteInReply: (shortcut: unknown) => `Quote in reply (${shortcut})`,
        quoteInReply2: 'Quote in reply',
        quote: 'Quote',
      },
      // src/renderer/src/components/panels/agentChat/listedChat.ts
      listedChat: {
        updateStudioOnToDrive: (machineName: unknown) => `Update BuildDog on ${machineName} to drive its chats.`,
        connectingTo: (machineName: unknown) => `Connecting to ${machineName}.`,
        isnTAnsweringShowingWhat: (machineName: unknown) =>
          `${machineName} isn't responding. Showing the last synced messages.`,
        viewOnlyThisPairingCan: (machineName: unknown) =>
          `View only: this pairing can't send messages to chats on ${machineName}.`,
        pairingReadOnlySubagent: (machineName: unknown) =>
          `This pairing lets you read this chat on ${machineName}, but not send messages.`,
        conversation: 'Conversation',
      },
      // src/renderer/src/components/panels/agentChat/requestedTurnRow.ts
      requestedTurnRow: {
        waitingFor: (waitingOn: unknown) => `Waiting for ${waitingOn}…`,
      },
      // src/renderer/src/components/panels/agentChat/resumeInTerminal.ts
      resumeInTerminal: {
        couldnTRestoreThisChat: 'Couldn’t restore this chat’s worktree.',
        theChatCouldNotBe: 'The chat could not be continued in a terminal.',
        couldNotContinueInA: 'Could not continue in a terminal',
      },
      // src/renderer/src/components/panels/agentChat/scheduledMessages.tsx
      scheduledMessages: {
        scheduledMessage: 'Scheduled message',
        takeItBackIntoThe: 'Move back to composer',
        edit: 'Edit',
        delete: 'Delete',
        sentBy: (toLocaleString: unknown, machineName: unknown) => `${toLocaleString}, sent by ${machineName}`,
        sending: 'Sending…',
        couldNotSend: (reason: unknown) => `Couldn't send: ${reason}.`,
        chatCouldNotAccept: "the chat couldn't accept the message",
        sendsWhenTurnEnds: 'Sends when this turn ends',
        sendsWhenLimitResets: (when: unknown) => `Sends when the limit resets, ${when}`,
        sendsAt: (when: unknown) => `Sends ${when}`,
        retry: 'Retry',
        sendNow: 'Send now',
      },
      // src/renderer/src/components/panels/agentChat/sideQuestion.tsx
      sideQuestion: {
        newChatFromTheLatest: 'New chat from the latest reply, with this question',
        sideQuestion: 'Side question',
        sideQuestionAbout: (chatName: unknown) => `Side question about ${chatName}`,
        closeSideQuestion: 'Close side question',
        answerTooLongToKeep: 'Response truncated; showing the beginning.',
        answering: 'Answering',
        answering2: 'Answering…',
        askAFollowUp: 'Ask a follow-up',
        askASideQuestion: 'Ask a side question',
        ask: 'Ask',
        sideQuestionsArenTAvailable: "Side questions aren't available here right now.",
        askAboutThisChat:
          'Ask about this chat. The agent answers from the conversation so far without stopping its work, and the question stays out of its conversation.',
        askAboutThisChatNotKept:
          'Ask about this chat. The agent answers from the conversation so far without stopping its work. The machine this chat runs on does not keep side questions, so they are gone once you close this.',
        sideQuestion2: (question: unknown) => `Side question: ${question}`,
        calledOffBeforeItWas: 'Called off before it was answered.',
        theSideQuestionWasNot: 'The side question was not answered.',
        forking: 'Forking…',
        continueInANewChat: 'Continue in a new chat',
        theChatCouldNotBe: 'The chat could not be forked.',
      },
      // src/renderer/src/components/panels/agentChat/slashCommandMenu.tsx
      slashCommandMenu: {
        couldnTList: (cliLabel: unknown, error: unknown) => `Couldn’t list ${cliLabel} commands: ${error}`,
        loadingCommands: 'Loading commands…',
        noCommandMatches: 'No command matches “/',
        sendsItAsTyped: '”. ⏎ sends it as typed.',
        reportedNoCommands: ' reported no commands',
        commands: 'Commands',
        forStudioSkills: 'Type $ to pick a BuildDog skill.',
        custom: 'Custom',
        skill: 'Skill',
      },
      // src/renderer/src/components/panels/agentChat/storedAttachments.tsx
      storedAttachments: {
        isNoLongerAvailable: (label: unknown) => `${label} is no longer available`,
        isOnTheOtherMachine: (label: unknown) => `${label} is on the other machine`,
        notAvailable: (label: unknown) => `${label}, not available`,
        attachedImage: 'Attached image',
      },
      // src/renderer/src/components/panels/agentChat/studioChat.ts
      studioChat: {
        thisStudioCanTOpen: "This copy of BuildDog can't open a terminal to resume in.",
        forkedButCouldnTFind: "Forked, but couldn't find it. Reload the window.",
        buildDogAnsweredThatStatIn: 'BuildDog answered that stat in another shape.',
        thisCopyOfBuildDogCannot:
          'This copy of BuildDog cannot take attached files. Remove them, or update it, and send again.',
        buildDogOnThatMachineCannot:
          'BuildDog on that machine cannot take files from this computer. Update it in Settings › Machines, or remove them, and send again.',
        thisCopyOfBuildDogIs:
          'This copy of BuildDog is older than this window and cannot fork a chat. Update it, then try again.',
        theCopyOfBuildDogThis:
          'The copy of BuildDog this chat runs on is older than this window and cannot open files shown in a chat. Update it to edit them here.',
        thisWindowLostItsConnection:
          'This window lost its connection to BuildDog. It reconnects by itself; try again in a moment.',
      },
      // src/renderer/src/components/panels/agentChat/SubagentChatHost.tsx
      subagentChatHost: {
        backUp: (steps: number) => `${steps === 1 ? 'One more step' : `${steps} more steps`} back up`,
        backUpToTheChat: 'Back up to the chat',
        thisSubagent: 'This subagent',
        itEndedWithAnError: (name: unknown) => `${name} ended with an error`,
        askParentToResume: (parent: unknown) => `Ask ${parent} to resume it, or start it again from there.`,
        resumeFromParent: 'Ask the chat that started it to resume it, or start it again from there.',
        openParent: (parent: unknown) => `Open ${parent}`,
        toReachThisSubagentSpeak: 'To message this subagent, use ',
        goBack: 'Go back',
        goTo: (parentName: unknown) => `Go to ${parentName}`,
        subagent: 'Subagent',
      },
      // src/renderer/src/components/panels/agentChat/subagentRequests.tsx
      subagentRequests: {
        isAsking: ' is asking',
        theAnswerDidNotGo: 'Could not send your response. Try again.',
      },
      // src/renderer/src/components/panels/agentChat/subagentResult.tsx
      subagentResult: {
        error: 'Error',
        report: 'Report',
        loadingTheFullReport: 'Loading the full report',
        retry: 'Retry',
        showFullReport: 'Show full report',
        couldNotLoadTheFull: 'Could not load the full report',
        low: 'Low',
        medium: 'Medium',
        high: 'High',
        extraHigh: 'Extra high',
        max: 'Max',
      },
      // src/renderer/src/components/panels/agentChat/subagentStartRow.tsx
      subagentStartRow: {
        openIt: (words: unknown) => `${words}. Open it`,
        hideItsReply: 'Hide its reply',
        showItsReply: 'Show its reply',
        startedASubagent: 'Started a subagent',
        readOnly: 'Read-only',
      },
      // src/renderer/src/components/panels/agentChat/subagentStatus.tsx
      subagentStatus: {
        now: 'Now: ',
        working: 'Working',
        ranInTheBackground: 'Ran in the background',
        declined: 'Declined',
        failed: (took: string | undefined) => (took ? `Failed after ${took}` : 'Failed'),
        stopped: (took: string | undefined) => (took ? `Stopped after ${took}` : 'Stopped'),
        done: (took: string | undefined) => (took ? `Done in ${took}` : 'Done'),
        aReadOnlyHelperThat: 'A read-only helper that searches the code and reports back.',
        aReadOnlyHelperThat2: 'A read-only helper that works out an approach before anything changes.',
        aHelperThatTakesOn:
          'A helper that takes on part of the task in parallel, with the same tools as the main agent.',
      },
      // src/renderer/src/components/panels/agentChat/TimelineMinimap.tsx
      timelineMinimap: {
        sideQuestion: 'Side question',
        conversationTurns: 'Conversation turns',
        previousTurn: 'Previous turn',
        nextTurn: 'Next turn',
      },
      // src/renderer/src/components/panels/agentChat/timelineRows.tsx
      timelineRows: {
        handoff: 'Handoff',
        copyMessage: 'Copy message',
        youSaid: 'You said',
        attachedContext: 'Attached context',
        skill: (skill: unknown) => `Skill: ${skill}`,
        attachedFile: (path: unknown) => `Attached file: ${path}`,
        folder: (path: unknown) => `Folder: ${path}`,
        attachedFiles: 'Attached files',
        copyReply: 'Copy reply',
        interrupted: 'Interrupted',
        failed2: (summary: unknown, failed: unknown) => `${summary}, ${failed} failed`,
        agents: 'Agents',
        openIt: (laneLabel: unknown, task: string) => `${laneLabel}: ${task || 'agent'}. Open it`,
        working: 'Working',
        openThisSubagent: 'Open this subagent',
        open: (subagentLaneLabel: unknown) => `Open ${subagentLaneLabel}`,
        turnFailed: 'Turn failed',
        messageIsKept: 'Your message is kept; retrying resumes the same conversation.',
        updateInSettings: 'Update',
        installInSettings: 'Install',
        openAgentSettings: 'Open Settings',
        compact: 'Compact',
        openTheFile: 'Open the file',
        openPrivacySettings: 'Open Privacy settings',
        signIn: 'Sign in',
        retry: 'Retry',
        copyErrorDetails: 'Copy error details',
        denied: 'Denied',
        dismissedWithoutAnswering: 'Dismissed without answering',
        cancelledWithTheTurn: 'Cancelled with the turn',
        hideWhatItIsDoing: 'Hide what it is doing',
        showWhatItIsDoing: 'Show what it is doing',
        seeSubagents: 'See subagents',
        stoppingThisAgent: 'Stopping this agent…',
        stopThisAgent: 'Stop this agent',
        stoppingThisAgent2: 'Stopping this agent',
        stepCount: (steps: number) => `${steps} ${steps === 1 ? 'step' : 'steps'}`,
        failedCount: (failed: unknown) => `${failed} failed`,
        showEarlierSteps: (count: number) => `Show ${count} earlier ${count === 1 ? 'step' : 'steps'}`,
        signInFailedRunCommand: <T>(command: T) =>
          ['Sign-in failed or expired. Run ', command, ' in a terminal, then retry. '] as const,
        signInFailedSignInTo: (assistantName: unknown) =>
          `Sign-in failed or expired. Sign in to ${assistantName} in a terminal, then retry.`,
        said: (productName: unknown) => `${productName} said`,
        youWroteToASubagent: (text: unknown) =>
          `You wrote to a subagent, and this chat was asked to pass it on: ${text}`,
        hideDetails: 'Hide details',
        showDetails: 'Show details',
        proposedAPlan: 'Proposed a plan',
        autoApproved: (rule: string | null | undefined) => `Auto-approved: ${rule ?? 'matching permission rule'}`,
        message: 'Message',
        reply: 'Reply',
        planApproved: 'Plan approved',
        approved: 'Approved',
        sentBackForMorePlanning: 'Sent back for more planning',
      },
      toolRows: {
        // src/renderer/src/components/panels/agentChat/toolRows/ToolRow.tsx
        toolRow: {
          copyOutput: 'Copy output',
          copyCommand: 'Copy command',
          codexDidNotReturnA: 'Codex did not return a picture to show.',
          task: 'Task',
          inProgress: ' (in progress)',
          thisImageIsOnAnother: 'This image is on another machine.',
          thisImageIsNoLonger: 'This image is no longer available to preview.',
          loadingImage: 'Loading image',
          open: (label: unknown) => `Open ${label}`,
          couldNotOpenThatImage: 'Could not open that image',
          outputTooLongShowingThe: 'Output too long; showing the beginning and end.',
          loadingToolOutput: 'Loading tool output',
          retry: 'Retry',
          showFullOutput: 'Show full output',
          exitCode: (code: unknown) => `exit ${code}`,
          stepClock: (started: boolean, when: string) => `${started ? 'Started' : 'Finished'} ${when}`,
          running: 'running',
          failed: 'failed',
          stepReturnedPictures: (count: number) =>
            `${count === 1 ? 'This step returned a picture' : `This step returned ${count} pictures`}, on the machine that ran it.`,
          toolRequestDeclined: 'Tool request declined',
          toolStopped: 'Tool stopped',
          theFileCouldNotBe: 'The file could not be read.',
          noResults: 'No results',
          from: (what: unknown) => `from ${what}`,
          toolDetailIsUnavailableFor: 'Tool detail is unavailable for this conversation',
          couldNotLoadToolOutput: 'Could not load tool output',
          refreshOutput: 'Refresh output',
          showFinalOutput: 'Show final output',
          generatedImage: 'Generated image',
        },
        // src/renderer/src/components/panels/agentChat/toolRows/KnowledgeRows.tsx, and the phone's
        // mobile/src/features/conversations/KnowledgeStepRows.tsx
        knowledgeRow: {
          read: (count: number) => `Read ${count} ${count === 1 ? 'file' : 'files'} from the knowledge base`,
          reading: (count: number) => `Reading ${count} ${count === 1 ? 'file' : 'files'} from the knowledge base`,
          searched: (question: string) =>
            question ? `Searched the knowledge base for “${question}”` : 'Searched the knowledge base',
          searching: (question: string) =>
            question ? `Searching the knowledge base for “${question}”` : 'Searching the knowledge base',
          sources: (count: number) => `${count} ${count === 1 ? 'source' : 'sources'}`,
          running: 'running',
        },
      },
      // src/renderer/src/components/panels/agentChat/turnMeta.tsx
      turnMeta: {
        openFile: 'Open file',
        new: 'New',
        newSinceYouLastLooked: 'New since you last looked',
        defaultModel: 'Default model',
        fromTokens: (before: string) => `from ${before} tokens`,
        tokensFromTo: (before: string, after: string) => `${before} → ${after} tokens`,
        automaticallyBeforeTheCacheExpired: 'automatically, before the cache expired',
        atTheAgentsRequest: 'at the agent’s request',
        automatically: 'automatically',
        onRequest: 'on request',
        contextCompacted: 'Context compacted',
        tokensLeftBehind: (count: string) => `${count} tokens left behind`,
        handedOffToANewSession: 'Handed off to a new session',
      },
      // src/renderer/src/components/panels/agentChat/usageLimitResume.tsx
      usageLimitResume: {
        retry: 'Retry',
        dismiss: 'Dismiss',
        cancel: 'Cancel',
        resumeAtReset: 'Resume at reset',
        alwaysResumeAtReset: 'Always resume at reset',
        sessionLimit: 'session limit',
        weeklyLimit: 'weekly limit',
        usageLimit: 'usage limit',
        limitUsedUp: (provider: unknown, limit: unknown) => `${provider}'s ${limit} is used up.`,
        resumesAt: (head: unknown, clock: unknown, resetIn: unknown) => `${head} Resumes at ${clock} (in ${resetIn}).`,
        resetsAt: (head: unknown, clock: unknown, resetIn: unknown) => `${head} It resets at ${clock} (in ${resetIn}).`,
        noResetTime: (head: unknown) => `${head} No reset time was provided.`,
        couldNotResume: (reason: unknown) => `Couldn't resume: ${reason}.`,
        chatCouldNotResume: "the chat couldn't accept the resume",
      },
      // src/renderer/src/components/panels/agentChat/studioConnectionNotice.tsx
      studioConnectionNotice: {
        reconnecting: 'Reconnecting to BuildDog…',
        lostConnection: 'Lost connection to BuildDog. It will reconnect the next time you use this chat.',
        couldNotReach: "Can't reach BuildDog. It will reconnect the next time you use this chat.",
      },
      // src/renderer/src/components/panels/agentChat/usageLimits.tsx
      usageLimits: {
        aheadOfPaceAtThis: 'Ahead of pace: at this rate it runs out first',
        noUsageLimitsYetThey: 'No usage limits yet. They appear after a Claude or Codex subscription turn.',
        usageLimits: 'Usage limits',
        reset: 'Reset',
        limitReached: 'Limit reached',
        percentUsed: (percent: number) => `${percent}% used`,
        closeToTheLimit: 'Close to the limit',
        withinTheLimit: 'Within the limit',
        resetsIn: (used: string, resetIn: string) => `${used} · resets in ${resetIn}`,
        asOfTime: (time: string) => `as of ${time}`,
        asOfDayAndTime: (day: string, time: string) => `as of ${day}, ${time}`,
        providerUsageLimits: (provider: string) => `${provider} usage limits`,
        everyAccountWideWindowHasReset: (limits: string) => `${limits}: every account-wide window has reset`,
        paceWords: { ahead: 'ahead of pace', on: 'on pace', under: 'under pace' },
      },
      // src/renderer/src/components/panels/agentChat/useChatQuotes.tsx
      useChatQuotes: {
        selectionTooLongToQuote: 'Selection too long to quote',
        selectAShorterPassage: 'Select a shorter passage.',
        noRoomLeftInThe: 'No room left in the message. Shorten it or select less.',
        replyNotFound: 'Reply not found',
        theQuotedReplyIsNo: 'The quoted reply is no longer in this chat.',
      },
      // src/renderer/src/components/panels/agentChat/useConversationCommands.ts
      useConversationCommands: {
        chooseTheModelEffortAnd: 'Choose the model, effort and permissions',
        stepToTheNextReasoning: 'Step to the next reasoning effort',
        continueThisConversationInA: 'Continue this conversation in a terminal',
        askASideQuestionOutside: 'Ask a side question outside the main chat',
      },
      // src/renderer/src/components/panels/agentChat/worktreeInstallRow.tsx
      worktreeInstallRow: {
        installingThisWorktreeSDependencies: 'Installing worktree dependencies (',
        theAgentStartsOnThem: '). Your message will send automatically when finished.',
      },
      // src/renderer/src/components/panels/agentChat/imageAttachments.ts
      imageAttachments: {
        couldNotRead: (name: string | undefined) => `Could not read ${name || 'the image'}.`,
        couldNotPrepare: (name: string | undefined) => `Could not prepare ${name || 'the image'} for sending.`,
        stillOverAfterResizing: (name: string | undefined, limit: string) =>
          `${name || 'That image'} is still over ${limit} after resizing.`,
        thatImageCouldNotBe: 'That image could not be decoded.',
        thisWindowCannotResizeImages: 'This window cannot resize images right now.',
        isNotAnImageClaudeCanRead: (fileName: string | undefined) =>
          `${fileName ? `${fileName} is not` : 'That file is not'} an image Claude can read. Attach a PNG, JPEG, WebP, or GIF.`,
        aMessageCanCarryAtMost: (max: number) => `A message can carry at most ${max} images.`,
      },
      // src/renderer/src/components/panels/agentChat/composerSkillReader.tsx
      composerSkillReader: {
        thisSkillContainsTooMany: 'This skill contains too many files to preview.',
        theRequestedFileIsNot: 'The requested file is not part of this skill.',
        theSourceFilesForThis: 'The source files for this skill are no longer available.',
        readingSkill: 'Reading skill…',
      },
      // src/renderer/src/components/panels/agentChat/userMessageFold.tsx
      userMessageFold: {
        showLess: 'Show less',
        showFullMessage: 'Show full message',
      },
      // src/renderer/src/components/panels/agentChat/chatPermissions.ts
      chatPermissions: {
        needsANewerVersionOfBuildDog: (machineName: string | undefined) =>
          `${machineName ?? 'That machine'} needs a newer version of BuildDog for this.`,
        thisAgentCannotRunWith: 'This agent cannot run with this preset.',
      },
      // src/renderer/src/components/panels/agentChat/liveElapsed.tsx
      liveElapsed: {
        yesterdayAt: (clock: string, midSentence: boolean) => `${midSentence ? 'yesterday' : 'Yesterday'} ${clock}`,
      },
      // src/renderer/src/components/panels/agentChat/reasoningBlock.tsx
      reasoningBlock: {
        reasoning: 'Reasoning',
        thinking: 'Thinking',
        thoughtFor: (duration: string) => `Thought for ${duration}`,
        thought: 'Thought',
      },
      // src/renderer/src/components/panels/agentChat/ChatActivityCard.tsx
      chatActivityCard: {
        changes: 'Changes',
        files: 'Files',
        browser: 'Browser',
        agentHere: 'Agent here',
        canvas: 'Canvas',
        drawing: 'Drawing',
        allDone: 'All done',
        library: 'Library',
        changesFiles: (count: number) => `Changes · ${count} ${count === 1 ? 'file' : 'files'}`,
        subagentsCount: (total: number) => `Subagents · ${total}`,
        working: (count: number) => `${count} working`,
        images: (count: number) => `${count} ${count === 1 ? 'image' : 'images'}`,
      },
      // src/renderer/src/components/panels/agentChat/ViewedAgentTab.tsx
      viewedAgentTab: {
        subagent: 'Subagent',
      },
      // src/renderer/src/components/panels/agentChat/chatFind.ts
      chatFind: {
        noResults: 'No results',
      },
      // src/renderer/src/components/panels/agentChat/cliSignIn.ts
      cliSignIn: {
        signIn: 'Sign in',
      },
      // src/renderer/src/components/panels/agentChat/composerAppCommands.ts
      composerAppCommands: {
        effortIsOneOf: (efforts: unknown) => `Effort is one of ${efforts}.`,
        aSideQuestionTakesWords: 'A side question takes words only. Remove the attachments to ask it.',
        isntSentThisChatWould: (name: unknown) =>
          `/${name} isn’t sent: this chat would keep showing messages the agent no longer has. Start a new chat for a fresh conversation.`,
        codexsCompactTakesNoInstructions: 'Codex’s /compact takes no instructions or images. Send /compact on its own.',
      },
      // src/renderer/src/components/panels/agentChat/contextBreakdownShape.ts
      contextBreakdownShape: {
        moreUnder1: (count: unknown) => `${count} more under 1%`,
      },
      // src/renderer/src/components/panels/agentChat/conversationSearchJump.ts
      conversationSearchJump: {
        couldNotLoadTheMatching: 'Could not load the matching turn. Try the search again.',
        theMatchingTurnIsNo: 'The matching turn is no longer available in this conversation.',
      },
      // src/renderer/src/components/panels/agentChat/conversationStripFacts.ts
      conversationStripFacts: {
        thisComputer: 'This computer',
      },
      // src/renderer/src/components/panels/agentChat/paneChat.ts
      paneChat: {
        remoteMachine: 'Remote machine',
      },
      // src/renderer/src/components/panels/agentChat/sessionRecovery.ts
      sessionRecovery: {
        thisRequestEndedWithThe:
          'This request ended with the session it belonged to (the server running the chat restarted). Send a message to carry on.',
      },
      // src/renderer/src/components/panels/agentChat/subagentDelivery.ts
      subagentDelivery: {
        thisPairingLetsYouRead: 'This pairing lets you read this chat but not send to it.',
        needsUpdatingBeforeAMessage: (machineName: unknown) =>
          `${machineName} needs updating before a message can reach a subagent from here.`,
        thisWindowCannotPassA: 'This window cannot pass a message to a subagent.',
        theMainChatIsAt: 'The main chat is at rest, and has not said whether it can pass a message on.',
        hasNoWayToPass: (harnessName: unknown) => `${harnessName} has no way to pass a message to a subagent.`,
        saysItCannotBeContinued: (harnessName: unknown) => `${harnessName} says it cannot be continued.`,
        itHasNotStartedYet: 'It has not started yet, so a message has nowhere to go.',
        gaveNoWayToReach: (harnessName: unknown) => `${harnessName} gave no way to reach this one.`,
        itWasDeclinedBeforeIt: 'It was declined before it ran.',
        itWasStoppedAndA: 'It was stopped, and a stopped agent cannot be continued.',
        itFailedAndNothingSays: 'It failed, and nothing says it can be continued.',
        howItEndedWasNever: 'How it ended was never recorded, so nothing says it can be continued.',
        theAgentCouldNotBe: 'The agent could not be reached.',
      },
      // src/renderer/src/components/panels/agentChat/subagentFamily.tsx
      subagentFamily: {
        working: 'Working',
        waitingOnYou: 'Waiting on you',
        done: 'Done',
        failed: 'Failed',
        stopped: 'Stopped',
        ranInTheBackground: 'Ran in the background',
        mainChat: 'Main chat',
        subagent: 'Subagent',
        parentAgent: 'Parent agent',
      },
      // src/renderer/src/components/panels/agentChat/useComposerDraft.ts
      useComposerDraft: {
        thisDraftCouldNotBe:
          'This draft could not be saved on this device. Keep this tab open or copy the text before closing it.',
      },
      // src/renderer/src/components/panels/agentChat/useConversationSession.ts
      useConversationSession: {
        assistantIsReplying: 'Assistant is replying.',
        assistantReplyComplete: 'Assistant reply complete.',
        assistantReplyStopped: 'Assistant reply stopped.',
        messageSent: 'Message sent.',
      },
    },
    // src/renderer/src/components/panels/AgentChatView.tsx
    agentChatView: {
      noLongerListsThisSubagent: (machineName: unknown) => `${machineName} no longer lists this subagent.`,
      signInDidNotOpen: (reason: unknown) => `The sign-in did not open. ${String(reason).trim()}`,
      systemSettingsDidNotOpen: 'System Settings did not open',
      thisAgentHasNoConversation: 'This agent has no conversation provider selected.',
      waitingForMachineToList: (machineName: unknown) => `Waiting for ${machineName} to list this chat…`,
      showingLastKnownConversation: (machineName: unknown, savedAt: unknown) =>
        `${machineName} is not connected. Showing the conversation as of ${savedAt}.`,
      connectingShowingLastKnown: (machineName: unknown, savedAt: unknown) =>
        `Connecting to ${machineName}. Showing the conversation as of ${savedAt}.`,
      turnedAwayShowingLastKnown: (machineName: unknown, savedAt: unknown) =>
        `${machineName} rejected this device. Showing the conversation as of ${savedAt}.`,
      reconnect: 'Reconnect',
      readOnlyUntilConnected: (machineName: unknown) => `Read only until ${machineName} is connected.`,
      providerCheckFailed: 'Provider check failed.',
      turnFailed: (label: unknown) => `${label} turn failed`,
      couldNotStart: (label: unknown) => `${label} could not start`,
      couldNotStartTheConversation: 'Could not start the conversation.',
      couldNotSendTheMessage: 'Could not send the message.',
      yourLastMessageMayNot: 'Your last message may not have been sent',
      itSBackInThe: (picturesNotKept: number) =>
        `It's back in the composer. Send it again.${picturesNotKept > 0 ? ` ${picturesNotKept === 1 ? 'Its picture was' : `${picturesNotKept} of its pictures were`} too big to keep; attach ${picturesNotKept === 1 ? 'it' : 'them'} again.` : ''}`,
      theMessageDidNotReach: 'Could not deliver your message to the agent. Try again.',
      queuedMessageKeptHere: (serverName: unknown) =>
        `${serverName} did not hold a queued message; it waits in this window`,
      theSideQuestionWasCalled: 'Side question canceled.',
      theChatCouldNotBe: 'The chat could not be started to answer it.',
      theChatSSessionEnded: 'The chat’s session ended. Ask again to start it.',
      thisChatCannotBeRestarted: 'This chat cannot be restarted from here',
      thisWindowMayReadThis: 'This window can read this chat but not send to it.',
      updateStudioOnToRestart: (label: unknown) => `Update BuildDog on ${label} to restart its chats.`,
      itsServerDoesnTSupport: "Its server doesn't support restarts.",
      theAgentIsStillWorking: 'The agent is still working',
      stopItFirstThenRestart: 'Stop it first, then restart the session.',
      theSessionWasNotRestarted: 'The session was not restarted',
      noAgentSessionToRestart: 'No agent session to restart',
      agentSessionRestarted: 'Agent session restarted',
      isnTRunningSendA: (assistantName: unknown) =>
        `${assistantName} isn't running. Send a message to view context usage.`,
      theCLI: 'The CLI',
      theChatWasNotHanded: 'The chat was not handed off',
      allowAndSwitchTo: (value: unknown) => `Allow and switch to ${value}`,
      itDidNotAnswer: "The remote machine didn't respond. Try again.",
      itDoesNotScheduleMessages: 'it does not schedule messages',
      itDidNotAnswer2: 'no response from remote machine',
      findInChat: 'Find in chat',
      conversation: (label: unknown) => `${label} conversation`,
      noMessagesYet: 'No messages yet',
      onItsWayToSends: (machineName: unknown) => `On its way to ${machineName}; sends after this turn`,
      takeItBackIntoThe: "Move back to composer (attachments won't be kept)",
      couldnTSendIt: (machineName: unknown) => `${machineName} couldn't send it`,
      sendsItAfterThisTurn: (machineName: unknown) => `${machineName} sends it after this turn`,
      partOfThisChatWas: "Part of this chat was too long to send, so it's cut short.",
      retry: 'Retry',
      message: (label: unknown) => `Message ${label}`,
      schedule: 'Schedule',
      stopping: 'Stopping',
      stopResponding: 'Stop responding',
      subagentGone: 'This subagent is no longer available.',
      couldNotRestoreAttachments: (left: unknown, machineName: unknown) =>
        `Couldn't restore ${left} from ${machineName}. Attach them again to send.`,
      theOtherMachine: 'the other machine',
      couldNotRemoveQueuedMessage: "Couldn't remove the queued message.",
      newReplies: (count: number) => `${count} new ${count === 1 ? 'reply' : 'replies'}`,
      thisChatCouldNotBe: 'This chat could not be read.',
      thisChatHasNoFolder: 'This chat has no folder to hand off from.',
      thisChatCannotBeForked: 'This chat cannot be forked here.',
      loadingEarlier: 'Loading earlier…',
      loadEarlier: 'Load earlier',
      jumpToLatest: 'Jump to latest',
      reading: 'Reading…',
      showInFull: 'Show in full',
      aScheduledMessageCarriesTextOrSendNow:
        'A scheduled message carries text only — remove the pictures and files first, or send it now.',
      couldNotSendOrDeleteTheScheduledMessage: (serverName: string, ask: 'send' | 'delete', reason: string) =>
        `${serverName} could not ${ask === 'send' ? 'send' : 'delete'} the scheduled message: ${reason}.`,
      couldntRestoreThisChatsWorktree: 'Couldn’t restore this chat’s worktree.',
      theMachine: 'the machine',
      couldNotChangeToolPermissions: 'Could not change tool permissions.',
      thatImageCouldNotBe: 'That image could not be attached.',
      couldNotRecordTheApproval: 'Could not record the approval.',
      couldNotInterruptTheTurn: 'Could not interrupt the turn.',
      couldNotStopTheAgent: 'Could not stop the agent.',
      theMessageCouldNotBe: 'The message could not be sent now.',
      theTerminalCouldNotStart: 'The terminal could not start.',
      couldNotChangeTheReasoning: 'Could not change the reasoning effort.',
      reasoningEffortAppliesFromThe: 'Reasoning effort applies from the next turn.',
      aTerminalCannotResumeThis: 'A terminal cannot resume this kind of chat yet.',
      theChatCouldNotBe2: 'The chat could not be continued in a terminal.',
      couldNotChangeTheModel: 'Could not change the model.',
      aSideQuestionAsksAbout: 'A side question asks about the chat so far. Send the chat a message first.',
      thisWindowCannotAskThe: 'This window cannot ask the agent what fills the window, only how full it is.',
      respondToThePlanAbove: 'Respond to the plan above to continue',
      respondToTheRequestAbove: 'Respond to the request above to continue',
      availableOnceTheChatsTurn: 'Available once the chat’s turn ends',
      thisSignsInInsideWSL: (assistantName: unknown, distribution: unknown) =>
        `This signs in ${assistantName} inside WSL (${distribution}).`,
      thisSignsInForWindows: (assistantName: unknown) => `This signs in ${assistantName} for Windows, not WSL.`,
      aScheduledMessageCarriesText: 'A scheduled message carries text only — remove the pictures and files first',
      thatTimeHasPassedPick: 'That time has passed — pick one ahead, or send it now.',
      couldNotScheduleTheMessage: (serverName: unknown, reason: unknown) =>
        `${serverName} could not schedule the message: ${reason}.`,
      couldNotDoThat: (serverName: unknown, reason: unknown) => `${serverName} could not do that: ${reason}.`,
      didNotAnswer: (serverName: unknown) => `${serverName} did not answer.`,
      modelIsSetOnceThe: '· model is set once the chat starts',
      couldNotCutToThe: 'Could not cut to the clipboard.',
      couldNotCopyToThe: 'Could not copy to the clipboard.',
    },
    // src/renderer/src/components/panels/AgentPanel.tsx
    agentPanel: {
      findASkillOrPlugin: 'Find a skill or plugin — Shift Shift',
      findASkillOrPlugin2: 'Find a skill or plugin for this agent',
      suspendAgentToFreeMemory: 'Suspend agent to free memory',
      unlockAllowAutoPause: 'Unlock — allow auto-pause',
      lockNeverAutoPause: 'Lock — never auto-pause',
      unlockTerminalAllowAutomaticPausing: 'Unlock terminal — allow automatic pausing',
      lockTerminalNeverPauseAutomatically: 'Lock terminal — never pause automatically',
      openBacklogItem: (title: unknown) => `Open Backlog item: ${title}`,
      agentCLI: 'Agent CLI "',
      isnTInstalled: '" isn\'t installed.',
      resumePausedAgentClickOr: 'Resume paused agent — click or type to resume',
      paused: 'Paused',
      clickOrTypeToResume: 'click or type to resume',
    },
    // src/renderer/src/components/panels/BacklogCreateDialog.tsx
    backlogCreateDialog: {
      newBacklogItem: 'New backlog item',
      title: 'Title',
      eGRealtimePresenceIndicators: 'e.g. Realtime presence indicators',
      description: 'Description',
      whatOutcomeDoesThisEnable: 'What outcome does this enable, or what is broken?',
      size: 'Size',
      itemSize: 'Item size',
      priority: 'Priority',
      itemPriority: 'Item priority',
      couldnTCreateTheItem: 'Couldn’t create the item: ',
      cancel: 'Cancel',
      creating: 'Creating…',
      createItem: 'Create item',
    },
    // src/renderer/src/components/panels/BacklogPanel.tsx
    backlogPanel: {
      active: 'Active',
      allItems: 'All items',
      epics: 'Epics',
      quickWins: 'Quick wins',
      strategicBets: 'Strategic bets',
      deferCandidates: 'Defer candidates',
      unestimated: 'Unestimated',
      completed: 'Completed',
      archived: 'Archived',
      best: 'Best',
      updatedAt: 'Updated at',
      createdAt: 'Created at',
      status: 'Status',
      priority: 'Priority',
      largestFirst: 'Largest first',
      smallestFirst: 'Smallest first',
      dependencyOrder: 'Dependency order',
      noEpicFirst: 'No epic first',
      none: 'None',
      byEpic: 'By epic',
      renameItem: 'Rename item',
      fileName: 'File name',
      rename: 'Rename',
      deleteItem: 'Delete item?',
      movesToTheTrash: (title: unknown) => `Moves “${title}” to the trash.`,
      delete: 'Delete',
      overrideLinkedStatus: 'Override linked status?',
      theLinkedExecution: 'the linked execution',
      linkedExecutions: (length: unknown) => `${length} linked executions`,
      settingUnlinksTheLinkedWork: (value: unknown, value2: unknown) =>
        `Setting “${value}” unlinks ${value2}. The linked work isn't deleted.`,
      unlinkAndSet: (value: unknown) => `Unlink and set ${value}`,
      unlink: (label: unknown) => `Unlink ${label}?`,
      removesTheLinkOnlyThe: "Removes the link only. The linked agent or target isn't deleted.",
      unlink2: 'Unlink',
      newEpic: 'New epic',
      epicTitle: 'Epic title',
      create: 'Create',
      refreshBacklog: 'Refresh backlog',
      backlogActions: 'Backlog actions',
      newItem: 'New item',
      newBacklogItem: 'New backlog item',
      change: 'Change',
      useDefault: 'Use default',
      backlog: 'Backlog',
      searchBacklogItems: 'Search backlog items',
      searchItems: 'Search items…',
      clearBacklogSearch: 'Clear backlog search',
      dismiss: 'Dismiss',
      loadingBacklog: 'Loading backlog…',
      backlogItems: 'Backlog items',
      noWorkspaceFolder: 'No workspace folder',
      openAProjectFolderTo: 'Open a project folder to use the backlog.',
      backlogFolderNotFound: 'Backlog folder not found',
      noBacklogFolder: 'No backlog folder',
      isnTThereRightNow: (root: unknown) => `${root} couldn't be found.`,
      createBacklogFolder: 'Create backlog folder',
      useTheDefault: 'Use the default',
      couldnTReadTheBacklog: 'Couldn’t read the backlog folder.',
      backlogIsEmpty: 'Backlog is empty',
      captureAnIdeaOrDrop: 'Capture an idea, or drop in a Markdown or HTML file.',
      captureFirstItem: 'Capture first item',
      selectAnItemToPreview: 'Select an item to preview.',
      backToList: 'Back to list',
      moreActions: 'More actions',
      openInEditor: 'Open in editor',
      revealInFiles: 'Reveal in Files',
      copyPath: 'Copy path',
      sendToAgent: 'Send to agent',
      setStatus: 'Set status',
      setPriority: 'Set priority',
      size: 'Size',
      setSize: 'Set size',
      risk: 'Risk',
      setRisk: 'Set risk',
      markCompleted: 'Mark completed',
      unstar: 'Unstar',
      star: 'Star',
      epicColor: 'Epic color',
      rename2: 'Rename…',
      archiveEpic: 'Archive epic',
      archive: 'Archive',
      delete2: 'Delete…',
      openEpic: (title: unknown) => `Open epic ${title}`,
      children: 'Children',
      epic: 'Epic',
      moveToEpic: 'Move to epic',
      searchEpics: 'Search epics',
      searchEpicIDOrName: 'Search epic ID or name…',
      noEpicsYet: 'No epics yet.',
      newEpic2: 'New epic…',
      removeFromEpic: 'Remove from epic',
      noDescriptionBeyondTheTitle: 'No description beyond the title yet.',
      itemsCouldNotBeRead: (count: number) =>
        `${count} ${count === 1 ? 'item' : 'items'} couldn’t be read and ${count === 1 ? 'is' : 'are'} not listed`,
      duplicateIds: (count: number) =>
        `${count === 1 ? 'A duplicate id' : 'Duplicate ids'} caused by concurrent edits — assign a new ID to one item:`,
      blockedOfRemaining: (blocked: unknown, remaining: unknown) => `${blocked} of ${remaining} remaining blocked`,
      backlogFolder: (root: unknown) => `Backlog folder: ${root}`,
      chooseADifferentFolder: 'Choose a different folder',
      chooseAFolder: 'Choose a folder…',
      unableToUpdateBacklogMetadata: 'Unable to update Backlog metadata.',
      scopeUnestimated: 'unestimated',
      scopeCompleted: 'completed',
      scopeArchived: 'archived',
      scopeFiltered: 'filtered',
      epicMissing: (slug: string) => `${slug} (missing)`,
      couldNotReadTheBacklogFolderAt: (relativePath: string, message: string) =>
        `Couldn’t read the backlog folder: ${relativePath}: ${message}`,
      quickWins2: 'quick wins',
      strategicBets2: 'strategic bets',
      deferCandidates2: 'defer candidates',
      unknownTime: 'Unknown time',
      noEpic: 'No epic',
      noBacklogFolderInThis: 'No backlog/ folder in this workspace yet.',
      couldntReadTheBacklogFolder: 'Couldn’t read the backlog folder.',
      backlogIsEmpty2: 'Backlog is empty.',
      noItemsMatchTheCurrent: 'No items match the current view and search.',
    },
    // src/renderer/src/components/panels/ComposerAttachmentStrip.tsx
    composerAttachmentStrip: {
      couldNotOpenThatImage: 'Could not open that image',
      open: (label: unknown) => `Open ${label}`,
      attachedImage: 'attached image',
      remove: (value: unknown) => `Remove ${value}`,
      reading: 'Reading ',
      attachedImage2: 'Attached image',
    },
    connectorsPanel: {
      // src/renderer/src/components/panels/ConnectorsPanel/ConnectorRow.tsx
      connectorRow: {
        showDetailsFor: (name: unknown) => `Show details for ${name}`,
        get: 'Get',
        added: 'Added',
        add: (name: unknown) => `Add ${name}`,
        add2: 'Add',
        newChat: 'New chat',
      },
      // src/renderer/src/components/panels/ConnectorsPanel/connectorsFacets.ts
      connectorsFacets: {
        more: 'More',
        infrastructure: 'Infrastructure',
        payments: 'Payments',
        productivity: 'Productivity',
        data: 'Data',
      },
      // src/renderer/src/components/panels/ConnectorsPanel/CustomMcpServerForm.tsx
      customMcpServerForm: {
        addACustomMCP: 'Add a custom MCP',
        serverId: 'Server id',
        displayName: 'Display name',
        transport: 'Transport',
        command: 'Command',
        uRL: 'URL',
        eGNpx: 'e.g. npx',
        argsSpaceSeparated: 'Args (space separated)',
        eGYVendorServer: 'e.g. -y @vendor/server',
        requiredEnvVarsCommaSeparated: 'Required env vars (comma separated)',
        aPIKEYANOTHERVAR: 'API_KEY, ANOTHER_VAR',
        cancel: 'Cancel',
        addServer: 'Add server',
        httpsExampleComMcp: 'https://example.com/mcp',
        terminalsThatAreAlreadyRunning:
          'Terminals that are already running keep their old MCP settings until you restart them.',
        openAWorkspaceFolderTo: 'Open a workspace folder to sync MCPs to terminal agents.',
        serverIdPlaceholder: 'server-id',
        customMCPNeedsAnId: 'Custom MCP needs an id and name.',
        stdioMCPNeedsACommand: 'Stdio MCP needs a command.',
        hTTPMCPNeedsAURL: 'HTTP MCP needs a URL.',
      },
      // src/renderer/src/components/panels/ConnectorsPanel/ExtensionUpdateBanner.tsx
      extensionUpdateBanner: {
        trustAndUpdate: 'Trust and update',
        cancel: 'Cancel',
      },
      // src/renderer/src/components/panels/ConnectorsPanel/extensionUpdates.ts
      extensionUpdates: {
        updateToV: (latestVersion: unknown) => `Update to v${latestVersion}`,
        updateAll: 'Update all',
        updateFromTo: (installedVersion: unknown, latestVersion: unknown) =>
          ` update · v${installedVersion} → v${latestVersion}`,
        updatesAvailableExtensions: (count: unknown) => `Updates available · ${count} extensions`,
        couldntCheckForUpdates: 'Couldn’t check for updates',
      },
      // src/renderer/src/components/panels/ConnectorsPanel/InstalledExtensionsInventory.tsx
      installedExtensionsInventory: {
        couldNotListInstalledModules: 'Could not list installed extensions.',
        updateTheAppAndRestart: "This window can't update extensions.",
        thisUpdateIsnTIn: "This update isn't in the marketplace right now.",
        checking: (name: unknown) => `Checking ${name}…`,
        updating: (name: unknown) => `Updating ${name}…`,
        theUpdateCouldNotBe: 'The update could not be completed.',
        updatedToV: (name: unknown, version: unknown) => `${name} updated to v${version}.`,
        loadingInstalledExtensions: 'Loading installed extensions…',
        updateTheAppAndRestart2: "Installed extensions can't be listed in this window.",
        nothingInstalledMatches: (value: unknown) => `Nothing installed matches “${value}”.`,
        nothingInstalledYet: 'Nothing installed yet.',
        mCPServersSkillsAndPlugins: 'When you add an MCP server, skill or plugin, it will be listed here.',
        continued: (label: unknown) => `${label} (continued)`,
        installedS: (value: unknown) => `Installed ${value}s`,
        newChat: 'New chat',
        remove: 'Remove',
        remove2: (name: unknown) => `Remove ${name}`,
        couldNotListInstalledModules2: 'Could not list installed modules.',
        couldNotListInstalledAgent: 'Could not list installed agent CLIs.',
        couldNotListInstalledSkills: 'Could not list installed skills.',
        couldNotCheckForUpdates: 'Could not check for updates.',
        couldNotVerifyThisUpdate: 'Could not verify this update.',
        active: 'Active',
        notActive: 'Not active',
      },
      // src/renderer/src/components/panels/ConnectorsPanel/useConnectorSources.ts
      useConnectorSources: {
        couldnTReachTheMarketplace: 'Couldn’t reach the marketplace registry.',
        couldNotReadTheMarketplace: 'Could not read the marketplace registry.',
      },
    },
    editor: {
      // src/renderer/src/components/panels/editor/EditorDiskNotice.tsx
      editorDiskNotice: {
        changedOnDisk: 'Changed on disk',
        reload: 'Reload',
        keepMine: 'Keep mine',
        deletedOnDisk: 'Deleted on disk',
        stillOpenHereSavingWrites: 'If you save, the file is written back to disk.',
        overwrite: (fileName: unknown) => `Overwrite ${fileName}?`,
        itChangedOnDiskSince: 'It changed on disk since it was opened. Saving replaces that version with yours.',
        overwrite2: 'Overwrite',
        notSaved: 'Not saved',
        dismiss: 'Dismiss',
      },
    },
    // src/renderer/src/components/panels/EditorPanel.tsx
    editorPanel: {
      openAFileFromThe: 'Open a file from the Files pane',
      couldnTLoadThisFile: "Couldn't load this file.",
      loadingFile: 'Loading file…',
      thisFileIsNoLonger: 'This file is no longer open.',
      markdownPreviewDisabledForLarge: 'Markdown preview disabled for large files',
      editMarkdownSource: 'Edit Markdown source',
      previewMarkdown: 'Preview Markdown',
      loadingImage: 'Loading image…',
      editorActionsFor: (name: unknown) => `Editor actions for ${name}`,
      cut: 'Cut',
      copy: 'Copy',
      paste: 'Paste',
      selectAll: 'Select all',
      closeOtherEditorTabs: 'Close other editor tabs',
      deletedLines: (count: number | undefined) => `${count ?? 1} deleted line${count === 1 ? '' : 's'}`,
      ctrl: 'Ctrl+',
      addedLines: 'Added lines',
      modifiedLines: 'Modified lines',
    },
    // src/renderer/src/components/panels/FileExplorer.tsx
    fileExplorer: {
      fileActionFailed: 'File action failed',
      newFile: 'New file',
      newFolder: 'New folder',
      fileName: 'File name',
      folderName: 'Folder name',
      create: 'Create',
      moveToTrash: 'Move to Trash?',
      movesToTheTrashYou: (count: number, only: { name: string; isDir: boolean } | null) =>
        `Moves ${only ? (only.isDir ? `folder "${only.name}" and its contents` : `file "${only.name}"`) : `${count} selected items`} to the Trash.`,
      moveToTrash2: 'Move to Trash',
      thisFolderCouldNotBe: 'This folder could not be read.',
      searching: 'Searching…',
      noMatchingFiles: 'No matching files',
      filesIn: (rootName: unknown) => `Files in ${rootName}`,
      noFiles: 'No files',
      thisFolderIsEmpty: 'This folder is empty',
      agentWorking: 'Agent working',
      wasDeleted: (name: unknown) => `${name} was deleted`,
      actionsFor: (name: unknown) => `Actions for ${name}`,
      fileTreeActions: 'File tree actions',
      open: 'Open',
      openInBrowser: 'Open in browser',
      revealInFileManager: 'Reveal in file manager',
      viewGitDiff: 'View Git diff',
      markDirectoryAs: 'Mark directory as',
      unmark: 'Unmark',
      copy: 'Copy',
      paste: 'Paste',
      rename: 'Rename',
      refresh: 'Refresh',
      loadingFiles: 'Loading files…',
      searchFiles: 'Search files',
      searchFiles2: 'Search files…',
      revealActiveFile: 'Reveal active file',
      noActiveFileToReveal: 'No active file to reveal',
      refreshFiles: 'Refresh files',
      savedFolderIsMissing: 'Saved folder is missing',
      retry: 'Retry',
      relink: 'Relink',
      noFolderOpen: 'No folder open',
      openFolder: 'Open folder',
      collapse: 'Collapse',
      expand: 'Expand',
      deleteSupportIsNotLoaded:
        'Delete support is not loaded yet. Restart the app so Electron reloads the preload script.',
      cannotMoveIntoItself: (name: unknown) => `Cannot move "${name}" into itself.`,
      couldNotMoveTheSelected: 'Could not move the selected file.',
      copyingFilesIntoTheExplorer: 'Copying files into the explorer is not supported in this build.',
      deleteItems: (contextSelectionCount: unknown) => `Delete ${contextSelectionCount} items`,
      deleteItemsRestartApp: 'Delete items (restart app)',
      delete: 'Delete',
      deleteRestartApp: 'Delete (restart app)',
    },
    git: {
      // src/renderer/src/components/panels/git/changeRowMenu.tsx
      changeRowMenu: {
        newChangelist: 'New changelist…',
        deleteChangelist: 'Delete changelist',
        deleteChangelist2: (value: unknown) => `Delete changelist “${value}”`,
        editChangelist: 'Edit changelist…',
        setActiveChangelist: 'Set active changelist',
        active: (name: unknown) => `${name} (active)`,
        commitSelectedFiles: (selectedCount: unknown) => `Commit ${selectedCount} selected files…`,
        commitFile: 'Commit file…',
        discardChanges: (PARTIAL_ROW_REASON: unknown) => `Discard changes — ${PARTIAL_ROW_REASON}`,
        discardChangesInSelectedFiles: (selectedCount: unknown) =>
          `Discard changes in ${selectedCount} selected files…`,
        discardChanges2: 'Discard changes…',
        showDiff: 'Show diff',
        openInEditor: 'Open in editor',
        copyPathsReferences: (selectedCount: unknown) => `Copy ${selectedCount} paths / references`,
        copyPathReference: 'Copy path / reference',
        absolutePaths: 'Absolute paths',
        absolutePath: 'Absolute path',
        pathsFromRepositoryRoot: 'Paths from repository root',
        pathFromRepositoryRoot: 'Path from repository root',
        fileNames: 'File names',
        fileName: 'File name',
        delete: (PARTIAL_ROW_REASON: unknown) => `Delete — ${PARTIAL_ROW_REASON}`,
        deleteSelectedFiles: (selectedCount: unknown) => `Delete ${selectedCount} selected files…`,
        delete2: 'Delete…',
        addSelectedFilesToGit: (selectedCount: unknown) => `Add ${selectedCount} selected files to git`,
        addToGit: 'Add to git',
        createPatchFromSelectedFiles: (selectedCount: unknown) => `Create patch from ${selectedCount} selected files…`,
        createPatchFromChanges: 'Create patch from changes…',
        copyAsPatch: 'Copy as patch',
        stashAllChanges: 'Stash all changes…',
        refresh: 'Refresh',
        commit: (title: unknown) => `Commit ${title}…`,
        showDiffFor: (title: unknown) => `Show diff for ${title}`,
        stageAllIn: (title: unknown) => `Stage all in ${title}`,
        unstageAllIn: (title: unknown) => `Unstage all in ${title}`,
        discardAllIn: (title: unknown) => `Discard all in ${title}…`,
        moveSelectedFilesToAnotherChangelist: (count: number) => `Move ${count} selected files to another changelist…`,
        moveToAnotherChangelist: 'Move to another changelist…',
        moveTheFileToAnotherChangelist: (count: number) =>
          `Move ${count === 1 ? 'the file' : 'these files'} to another changelist…`,
        trackedFilesOnly: 'tracked files only',
        useTheFilesOwnRow: 'use the file’s own row',
      },
      // src/renderer/src/components/panels/git/ChangelistDialog.tsx
      changelistDialog: {
        newChangelist: 'New changelist',
        editChangelist: 'Edit changelist',
        oneFileMoves: 'One file moves',
        filesMove: (fileCount: unknown) => `${fileCount} files move`,
        intoIt: (value: unknown) => `${value} into it.`,
        name: 'Name',
        featureName: 'Feature name',
        comment: 'Comment',
        whatThisSetOfChanges: 'What this set of changes is',
        makeThisTheActiveChangelist: 'Make this the active changelist',
        cancel: 'Cancel',
        create: 'Create',
        save: 'Save',
      },
      // src/renderer/src/components/panels/git/GitChangesList.tsx
      gitChangesList: {
        changedFiles: 'Changed files',
        stageEveryFileIn: (title: unknown) => `Stage every file in ${title}`,
        actionsFor: (title: unknown) => `Actions for ${title}`,
        moreChangesHiddenTheGroup: ' more changes hidden. The group’s checkbox still covers them all.',
        actionsForSChangesTo: (groupTitle: unknown, relativePath: unknown) =>
          `Actions for ${groupTitle}’s changes to ${relativePath}`,
        actionsFor2: (relativePath: unknown) => `Actions for ${relativePath}`,
        partialChangesOnly: (groupTitle: unknown) =>
          `, partial: ${groupTitle}’s changes only. Ticking stages just those hunks.`,
        partialChip: 'partial',
        active: 'active',
      },
      // src/renderer/src/components/panels/git/gitChangesModel.ts
      gitChangesModel: {
        conflicts: 'Conflicts',
        repositoryRoot: 'Repository root',
        changes: 'Changes',
        untrackedFiles: 'Untracked files',
      },
      // src/renderer/src/components/panels/git/GitChangesToolbar.tsx
      gitChangesToolbar: {
        changedFiles: 'Changed files',
        refreshTheWorkingTree: 'Refresh the working tree',
        discardChangesInTheSelected: 'Discard changes in the selected files',
        moveToAnotherChangelist: (reason: unknown) => `Move to another changelist — ${reason}`,
        moveToAnotherChangelist2: 'Move to another changelist',
        stashAllChanges: 'Stash all changes…',
        stashAllChanges2: 'Stash all changes',
        stopWritingTheCommitMessage: 'Stop writing the commit message',
        writeCommitMessage: (unavailableReason: unknown) => `Write commit message — ${unavailableReason}`,
        writeCommitMessageFromThe: 'Write commit message from the checked files',
        writeCommitMessage2: 'Write commit message',
        showDiff: 'Show diff',
        groupBy: (mode: unknown) => `Group by — ${mode}`,
        groupBy2: (mode: unknown) => `Group by ${mode}`,
        expandAllGroups: 'Expand all groups',
        collapseAllGroups: 'Collapse all groups',
        newChangelist: 'New changelist…',
        groupBy3: 'Group by',
        active: (name: unknown) => `${name} (active)`,
        changelist: 'Changelist',
        directory: 'Directory',
        none: 'None',
      },
      // src/renderer/src/components/panels/git/commitMessageDraft.ts
      commitMessageDraft: {
        writingACommitMessageFrom: 'Writing a commit message from the staged changes…',
        draftedACommitMessageEdit: 'Drafted a commit message. Edit it before you commit.',
        stoppedWritingTheCommitMessage: 'Stopped writing the commit message.',
        theCommitMessageCouldNot: (reason: unknown) => `The commit message could not be written: ${reason}`,
        availableInTheDesktopApp: 'available in the desktop app',
        noRepositoryHere: 'no repository here',
        notAvailableForACheckout: 'not available for a checkout on another machine',
        textGenerationIsOffIn: 'text generation is off in Settings → Agents',
        needsClaudeCodeOrCodex: 'needs Claude Code or Codex installed',
        checkTheFilesToCommit: 'check the files to commit first',
      },
      // src/renderer/src/components/panels/git/changelistHunks.ts
      changelistHunks: {
        hasNoPerHunkChanges: (relativePath: unknown, unsupported: unknown) =>
          `${relativePath} has no per-hunk changes (${unsupported}).`,
        couldNotChange: (relativePath: unknown) => `Could not change ${relativePath}.`,
      },
    },
    // src/renderer/src/components/panels/GitConflictResolverPanel.tsx
    gitConflictResolverPanel: {
      restartTheAppToEnable: 'Restart the app to enable the conflict resolver.',
      thisFileIsNotAvailable: 'This file is not available as a Git conflict.',
      conflictMarkersRemain: 'Conflict markers remain',
      theFileStillHasConflict: 'The file still has conflict markers. Mark it resolved anyway?',
      markResolved: 'Mark resolved',
      savedAndMarkedResolved: 'Saved and marked resolved.',
      unableToMarkResolved: 'Unable to mark resolved.',
      loadingConflict: 'Loading conflict',
      couldNotLoadTheConflict: 'Could not load the conflict',
      resolveConflict: 'Resolve conflict',
      conflicts: 'Conflicts',
      noConflictMarkersRemain: 'No conflict markers remain.',
      conflict: 'Conflict ',
      useBoth: 'Use both',
      saving: 'Saving…',
      saveMarkResolved: 'Save & mark resolved',
    },
    // src/renderer/src/components/panels/GitGraphView.tsx
    gitGraphView: {
      soft: 'Soft',
      keepChangesStaged: 'keep changes staged',
      mixed: 'Mixed',
      keepChangesUnstaged: 'keep changes unstaged',
      hard: 'Hard',
      discardChanges: 'discard changes',
      mergeCommitInto: (currentBranch: unknown) => `Merge commit into ${currentBranch}`,
      mergeInto: (label: unknown, currentBranch: unknown) => `Merge ${label} into ${currentBranch}`,
      rebaseOntoThisCommit: (currentBranch: unknown) => `Rebase ${currentBranch} onto this commit`,
      rebaseOnto: (currentBranch: unknown, label: unknown) => `Rebase ${currentBranch} onto ${label}`,
      cherryPickInto: (currentBranch: unknown) => `Cherry-pick into ${currentBranch}`,
      revertThisCommit: 'Revert this commit…',
      resetToHere: (currentBranch: unknown) => `Reset ${currentBranch} to here`,
      resetTo: (currentBranch: unknown, shortHash: unknown) => `Reset ${currentBranch} to ${shortHash}`,
      checkoutThisCommit: 'Checkout this commit',
      newBranchFromHere: 'New branch from here…',
      newTagFromHere: 'New tag from here…',
      copyHash: 'Copy hash',
      copySubject: 'Copy subject',
      openOnGitHub: 'Open on GitHub',
      rename: (branch: unknown) => `Rename ${branch}…`,
      delete: (branch: unknown) => `Delete ${branch}…`,
      commit: (shortHash: unknown, subject: unknown, value: unknown) => `Commit ${shortHash}: ${subject}${value}`,
      commitActions: (shortHash: unknown) => `Commit ${shortHash} actions`,
      loadingCommitGraph: 'Loading commit graph…',
      couldnTLoadTheCommit: "Couldn't load the commit graph.",
      tryAgain: 'Try again',
      noCommitsYet: 'No commits yet',
      returnTo: 'Return to ',
      detachedHEAD: 'Detached HEAD',
      notOnABranchNew: 'not on a branch. New commits here are easy to lose.',
      graph: 'Graph',
      totalShowing: ' total · showing ',
      loadOlderCommitsAcrossAll: 'Load older commits across all branches',
      loading: 'Loading…',
      loadMore: 'Load more',
    },
    // src/renderer/src/components/panels/GitPanel.tsx
    gitPanel: {
      missing: 'Missing',
      prunable: 'Prunable',
      locked: 'Locked',
      mainCheckout: (basename: unknown) => `Main checkout - ${basename}`,
      restartTheAppToEnable: 'Restart the app to enable the commit graph.',
      unableToLoadTheCommit: 'Unable to load the commit graph.',
      replaceYourCommitMessage: 'Replace your commit message?',
      yourAgentWritesANew: 'Your agent writes a new one from the checked files.',
      replaceMessage: 'Replace message',
      discardChangesInFiles: (length: unknown) => `Discard changes in ${length} files?`,
      discardChangesTo: (relativePath: unknown) => `Discard changes to ${relativePath}?`,
      throwsAwayEveryChangeTo: (count: number, path: string, scope: string) =>
        `Throws away every change to ${count > 1 ? `these ${count} files` : path} in ${scope}. This can’t be undone.`,
      skippedThisListOwnsOnly: (count: number) =>
        `${count === 1 ? '1 file is' : `${count} files are`} skipped because this changelist includes only part of ${count === 1 ? 'it' : 'them'}. Discard ${count === 1 ? 'it' : 'them'} from the file’s own row.`,
      scopePath: (path: string) => `Scope path: ${path}`,
      discardChanges: 'Discard changes',
      deleteTheChangelist: (name: unknown) => `Delete the changelist “${name}”?`,
      deleteChangelist: 'Delete changelist',
      deleteFiles: (length: unknown) => `Delete ${length} files?`,
      delete: (relativePath: unknown) => `Delete ${relativePath}?`,
      removes: (count: number, scope: string) =>
        `Removes ${count > 1 ? `these ${count} files` : 'the file'} from disk in ${scope}. This can’t be undone.`,
      delete2: 'Delete',
      branchAlreadyCheckedOut: 'Branch already checked out',
      branch: 'Branch ',
      isAlreadyCheckedOutAt: ' is already checked out at:',
      gitMayRefuseToSwitch: 'Git may refuse to switch to it here.',
      switchAnyway: 'Switch anyway',
      mergeInto: (currentBranch: unknown) => `Merge into ${currentBranch}?`,
      merges: <T>(subject: T, branch: T, scope: string) =>
        ['Merges ', subject, ' into ', branch, ` in ${scope}. Conflicts are left for you to resolve.`] as const,
      merge: 'Merge',
      rebaseOnto: (currentBranch: unknown, subjectLabel: unknown) => `Rebase ${currentBranch} onto ${subjectLabel}?`,
      replays: <T>(branch: T, onto: T, scope: string) =>
        [
          'Replays ',
          branch,
          ' onto ',
          onto,
          ` in ${scope}, rewriting its commit hashes. Conflicts pause it for you to resolve.`,
        ] as const,
      rebase: 'Rebase',
      cherryPickInto: (shortHash: unknown, currentBranch: unknown) => `Cherry-pick ${shortHash} into ${currentBranch}?`,
      applies: 'Applies “',
      onto: '” onto ',
      asANewCommitConflicts: ' as a new commit. Conflicts pause it for you to resolve.',
      cherryPick: 'Cherry-pick',
      revert: (shortHash: unknown) => `Revert ${shortHash}?`,
      thisCreatesANewCommit: 'This creates a new commit that undoes “',
      revertCommit: 'Revert commit',
      resetTo: (currentBranch: unknown, shortHash: unknown) => `Reset ${currentBranch} to ${shortHash}?`,
      thisMoves: 'This moves ',
      backTo: ' back to “',
      reset: ' reset).',
      hardReset: 'Hard reset',
      reset2: 'Reset',
      deleteBranch: (branchName: unknown) => `Delete branch ${branchName}?`,
      deleteBranch2: 'Delete branch',
      isNotFullyMerged: (branchName: unknown) => `${branchName} is not fully merged`,
      hasCommitsNotMergedAnywhere: ' has commits not merged anywhere else. Force-deleting makes them unreachable.',
      forceDelete: 'Force delete',
      rename: (branchName: unknown) => `Rename ${branchName}`,
      newBranchName: 'New branch name',
      rename2: 'Rename',
      abortThe: (label: unknown) => `Abort the ${label}?`,
      rollsTheWorkingTreeBack: (label: string) => `Rolls the working tree back to before the ${label}.`,
      abort: 'Abort',
      stashChanges: 'Stash changes',
      setsAsideAllLocalChanges: 'Sets aside all local changes, including untracked files.',
      messageOptional: 'Message (optional)',
      whatIsInThisStash: 'What is in this stash?',
      stash: 'Stash',
      drop: (ref: unknown) => `Drop ${ref}?`,
      deletesTheStash: 'Deletes the stash “',
      thisCanTBeUndone2: '”. This can’t be undone.',
      dropStash: 'Drop stash',
      checkout: (shortHash: unknown) => `Checkout ${shortHash}?`,
      detachesHEADAt: 'Detaches HEAD at ',
      commitsMadeHereAreEasy: '”. Commits made here are easy to lose without a branch.',
      checkoutCommit: 'Checkout commit',
      newBranchFrom: (shortHash: unknown) => `New branch from ${shortHash}`,
      branchName: 'Branch name',
      createSwitch: 'Create & switch',
      newTagAt: (shortHash: unknown) => `New tag at ${shortHash}`,
      tagName: 'Tag name',
      createTag: 'Create tag',
      openAFolderToUse: 'Open a folder to use Git controls.',
      thisFolderIsNotA: 'This folder is not a Git repository.',
      changes: 'Changes',
      changes1File: 'Changes · 1 file',
      changesFiles: (length: unknown) => `Changes \u00b7 ${length} files`,
      worktrees: 'Worktrees',
      worktrees1: 'Worktrees · 1',
      worktrees2: (worktreeCount: unknown) => `Worktrees \u00b7 ${worktreeCount}`,
      log: 'Log',
      log1Commit: 'Log · 1 commit',
      logCommits: (toLocaleString: unknown) => `Log \u00b7 ${toLocaleString} commits`,
      stashes: 'Stashes',
      stashes1: 'Stashes · 1',
      stashes2: (length: unknown) => `Stashes \u00b7 ${length}`,
      terminal: 'Terminal',
      gitPanelViews: 'Git panel views',
      from: (upstreamLabel: unknown) => ` from ${upstreamLabel}`,
      pullCommit: (behind: unknown, value: unknown, value2: unknown) => `Pull ${behind} commit${value}${value2}`,
      pullCommit2: (behind: unknown, value: unknown) => `Pull ${behind} commit${value}`,
      to: (upstreamLabel: unknown) => ` to ${upstreamLabel}`,
      pushCommit: (ahead: unknown, value: unknown, value2: unknown) => `Push ${ahead} commit${value}${value2}`,
      pushCommit2: (ahead: unknown, value: unknown) => `Push ${ahead} commit${value}`,
      fetchAndRefresh: (syncSummary: unknown) => `Fetch and refresh \u00b7 ${syncSummary}`,
      fetchAndRefresh2: 'Fetch and refresh',
      restoreThisWorktreeToWork: 'restore this worktree to work in it.',
      branch2: 'Branch',
      currentBranch: 'Current branch',
      worktree: 'Worktree',
      activeWorktree: 'Active worktree',
      reviewChangesAgainst: (baseRef: unknown) => `Review changes against ${baseRef}`,
      reviewChanges: 'Review changes',
      continue: 'Continue',
      inProgress: ' in progress',
      resolveConflictsThenContinueOr: 'resolve conflicts, then continue, or abort to roll back.',
      workingTreeClean: 'Working tree clean',
      loadingGitStatus: 'Loading Git status…',
      conflicts: 'Conflicts (',
      openConflicted: (relativePath: unknown) => `Open ${relativePath}, conflicted`,
      resolve: (relativePath: unknown) => `Resolve ${relativePath}`,
      resolve2: 'Resolve',
      noStashes: 'No stashes',
      reapplyAndDropIt: (ref: unknown) => `Reapply ${ref} and drop it`,
      pop: (ref: unknown) => `Pop ${ref}`,
      pop2: 'Pop',
      reapplyAndKeepIt: (ref: unknown) => `Reapply ${ref} and keep it`,
      apply: (ref: unknown) => `Apply ${ref}`,
      apply2: 'Apply',
      delete3: (ref: unknown) => `Delete ${ref}`,
      drop2: (ref: unknown) => `Drop ${ref}`,
      drop3: 'Drop',
      commitScope: 'Commit scope',
      commitMessage: 'Commit message',
      commitPush: 'Commit & Push…',
      commit: 'Commit',
      theFilesInItReturn: (count: number) =>
        `The ${count === 1 ? 'file' : `${count} files`} in it ${count === 1 ? 'returns' : 'return'} to Changes. Files and staging are untouched.`,
      copiedAPatchOf: (count: number) => `Copied a patch of ${count === 1 ? '1 file' : `${count} files`}.`,
      commitSubject: <T>(hash: T) => ['commit ', hash] as const,
      onBranch: (branch: string) => `on ${branch}`,
      usingTheCurrentBranchUpstream: 'using the current branch upstream',
      usingTheNearestStandardLocal: 'using the nearest standard local base branch',
      usingHEAD1BecauseNo: 'using HEAD~1 because no upstream or standard base branch is available',
      usingHEAD1: 'using HEAD~1',
      gitCommandFailed: 'Git command failed.',
      thatRowIsOneChangelists:
        'That row is one changelist’s changes to a file that lives in another list. Discard it from the file’s own row.',
      thoseRowsAreChangelistsChanges:
        'Those rows are changelists’ changes to files that live in other lists. Discard them from the files’ own rows.',
      theDefaultChangelistCannotBe: 'The default changelist cannot be deleted.',
      hasNothingToStage: (title: unknown) => `${title} has nothing to stage.`,
      copied: (text: unknown) => `Copied ${text}`,
      copiedPaths: (count: unknown) => `Copied ${count} paths.`,
      couldNotCopyToThe: 'Could not copy to the clipboard.',
      onlyUntrackedFilesCanBe: 'Only untracked files can be added to git.',
      couldNotBuildThePatch: 'Could not build the patch.',
      nothingToPutInA: 'Nothing to put in a patch.',
      couldNotWriteThePatch: 'Could not write the patch.',
      wrote: (path: unknown) => `Wrote ${path}`,
      branchSwitchCancelledIsChecked: (branchName: unknown, path: unknown) =>
        `Branch switch cancelled. ${branchName} is checked out at ${path}.`,
      checkOutABranchBefore: 'Check out a branch before merging.',
      cannotOpenReviewDiffBecause: (baseRef: unknown) =>
        `Cannot open review diff because the base ref needs manual shell escaping: ${baseRef}`,
      openedReviewDiff: (range: unknown, reason: unknown) => `Opened review diff: ${range} (${reason}).`,
      unableToOpenConflictResolver: 'Unable to open conflict resolver tab.',
      hasNoChangedFilesTo: (title: unknown) => `${title} has no changed files to show.`,
      stashedChanges: 'Stashed changes',
      restartToEnableFetch: 'Restart the app to enable Git fetch.',
      restartToEnablePull: 'Restart the app to enable Git pull.',
      restartToEnableMerge: 'Restart the app to enable Git merge.',
      restartToEnable: (label: unknown) => `Restart the app to enable ${label}.`,
      checkOutABranchBeforeRebasing: 'Check out a branch before rebasing.',
      checkOutABranchBeforeCherryPicking: 'Check out a branch before cherry-picking.',
      checkOutABranchBeforeResetting: 'Check out a branch before resetting.',
      stagedFilesAndHunks: (stage: boolean, files: number, hunks: number) =>
        `${stage ? 'Staged' : 'Unstaged'} ${[files > 0 ? (files === 1 ? '1 file' : `${files} files`) : '', hunks > 0 ? (hunks === 1 ? '1 hunk' : `${hunks} hunks`) : ''].filter(Boolean).join(' and ') || 'nothing'}.`,
      revert2: 'Revert',
      pushedBranch: 'Pushed branch.',
      pushed0Commits: 'Pushed 0 commits.',
      pushed1Commit: 'Pushed 1 commit.',
      pushedCommits: (pushedCommitCount: unknown) => `Pushed ${pushedCommitCount} commits.`,
      checkingBranch: 'Checking branch',
      noUpstream: 'No upstream',
      upToDate: 'Up to date',
      currentCheckout: 'Current checkout',
      stagingFiles: 'Staging files',
      stagedFiles: (pathsCount: unknown) => `Staged ${pathsCount} files.`,
      stagedFile: 'Staged file.',
      unstagingFiles: 'Unstaging files',
      unstagedFiles: (pathsCount: unknown) => `Unstaged ${pathsCount} files.`,
      unstagedFile: 'Unstaged file.',
      discardingChanges: 'Discarding changes',
      discardedChangesInFiles: (uniqueCount: unknown) => `Discarded changes in ${uniqueCount} files.`,
      discardedChanges: 'Discarded changes.',
      stagingChanges: 'Staging changes',
      unstagingChanges: 'Unstaging changes',
      thisChangelist: 'this changelist',
      movedTo: (files: unknown, changelistId: unknown) => `Moved ${files} to ${changelistId}.`,
      couldNotMoveTo: (files: unknown, changelistId: unknown) => `Could not move ${files} to ${changelistId}.`,
      created: (name: unknown) => `Created ${name}.`,
      couldNotCreate: (name: unknown) => `Could not create ${name}.`,
      renamedTo: (name: unknown) => `Renamed to ${name}.`,
      couldNotRenameTo: (name: unknown) => `Could not rename to ${name}.`,
      deleted: (name: unknown) => `Deleted ${name}.`,
      couldNotDelete: (name: unknown) => `Could not delete ${name}.`,
      newChangesNowLandIn: (changelistId: unknown) => `New changes now land in ${changelistId}.`,
      couldNotMakeTheActive: (changelistId: unknown) => `Could not make ${changelistId} the active changelist.`,
      deletingFiles: 'Deleting files',
      deletedFiles: (rowsCount: unknown) => `Deleted ${rowsCount} files.`,
      deletedFile: 'Deleted file.',
      committing: 'Committing',
      committedChanges: 'Committed changes.',
      pushing: 'Pushing',
      pushingBranch: 'Pushing branch…',
      fetching: 'Fetching',
      fetchedRemotes: 'Fetched remotes.',
      pulling: 'Pulling',
      pulledBranchAndReappliedLocal: 'Pulled branch and reapplied local changes.',
      switchingBranch: 'Switching branch',
      switchedTo: (branchName: unknown) => `Switched to ${branchName}.`,
      merging: 'Merging',
      mergedInto: (shortHash: unknown, currentBranch: unknown) => `Merged ${shortHash} into ${currentBranch}.`,
      mergedInto2: (label: unknown, currentBranch: unknown) => `Merged ${label} into ${currentBranch}.`,
      gitRebase: 'Git rebase',
      rebasing: 'Rebasing',
      rebasedOnto: (currentBranch: unknown, subjectLabel: unknown) => `Rebased ${currentBranch} onto ${subjectLabel}.`,
      gitCherryPick: 'Git cherry-pick',
      cherryPicking: 'Cherry-picking',
      cherryPickedInto: (shortHash: unknown, currentBranch: unknown) =>
        `Cherry-picked ${shortHash} into ${currentBranch}.`,
      gitRevert: 'Git revert',
      revertingCommit: 'Reverting commit',
      reverted: (shortHash: unknown) => `Reverted ${shortHash}.`,
      gitReset: 'Git reset',
      dropsLaterCommitsAndDiscards: 'Drops later commits and discards every uncommitted change. This can’t be undone.',
      commitsAfterItStayIn: 'Commits after it stay in the working tree as staged changes.',
      commitsAfterItStayIn2: 'Commits after it stay in the working tree as unstaged changes.',
      resettingBranch: 'Resetting branch',
      resetTo2: (currentBranch: unknown, shortHash: unknown, mode: unknown) =>
        `Reset ${currentBranch} to ${shortHash} (${mode}).`,
      gitBranchDeletion: 'Git branch deletion',
      deletingBranch: 'Deleting branch',
      deleted2: (branchName: unknown) => `Deleted ${branchName}.`,
      forceDeletingBranch: 'Force-deleting branch',
      gitBranchRenaming: 'Git branch renaming',
      renamingBranch: 'Renaming branch',
      renamedTo2: (branchName: unknown, newName: unknown) => `Renamed ${branchName} to ${newName}.`,
      gitContinue: 'Git continue',
      continuing: 'Continuing',
      continuedThe: (operation: unknown) => `Continued the ${operation}.`,
      gitAbort: 'Git abort',
      aborting: 'Aborting',
      abortedThe: (label: unknown) => `Aborted the ${label}.`,
      gitStash: 'Git stash',
      stashingChanges: 'Stashing changes',
      stashedChanges2: 'Stashed changes.',
      gitStashApply: 'Git stash apply',
      poppingStash: 'Popping stash',
      applyingStash: 'Applying stash',
      popped: (ref: unknown) => `Popped ${ref}.`,
      applied: (ref: unknown) => `Applied ${ref}.`,
      gitStashDrop: 'Git stash drop',
      droppingStash: 'Dropping stash',
      dropped: (ref: unknown) => `Dropped ${ref}.`,
      checkingOutCommit: 'Checking out commit',
      checkedOutDetachedHEAD: (shortHash: unknown) => `Checked out ${shortHash} (detached HEAD).`,
      creatingBranch: 'Creating branch',
      createdAndSwitchedTo: (branchName: unknown) => `Created and switched to ${branchName}.`,
      creatingTag: 'Creating tag',
      taggedAs: (shortHash: unknown, tagName: unknown) => `Tagged ${shortHash} as ${tagName}.`,
      copied2: (shortHash: unknown) => `Copied ${shortHash}.`,
      copiedCommitSubject: 'Copied commit subject.',
    },
    // src/renderer/src/components/panels/PlainTerminalPanel.tsx
    plainTerminalPanel: {
      terminalExited: 'Terminal exited',
      terminalExitedWithCode: (code: unknown) => `Terminal exited with code ${code}.`,
      terminalFailedToStart: 'Terminal failed to start',
      terminalWasNotStarted: 'Terminal was not started',
      failedToStartTerminal: 'Failed to start terminal.',
      couldNotDropTheCommit: 'Could not drop the commit into the terminal.',
      couldNotDropTheFile: 'Could not drop the file into the terminal.',
      savedWorkspaceFolderIsMissing:
        'Saved workspace folder is missing. Relink it from the Files pane before starting this terminal.',
      terminalExitedBanner: (code: unknown) => `[Terminal exited with code ${code}]`,
      worktreeMissingBanner: (folder: string | null | undefined) =>
        `[worktree missing — opened in main checkout: ${folder ?? 'the workspace folder'}]`,
      thisIsAPlainTerminal: 'This is a plain terminal. Drop a skill onto an agent instead.',
    },
    // src/renderer/src/components/panels/TerminalView.tsx
    terminalView: {
      unableToResolveWorkspaceKnowledge: 'Unable to resolve workspace knowledge.',
      wasNotStarted: (agentName: unknown) => `${agentName} was not started`,
      agentTerminalIsMissingIts: 'Agent terminal is missing its CLI selection.',
      exited: (agentName: unknown) => `${agentName} exited`,
      terminalExitedWithCode: (code: unknown) => `Terminal exited with code ${code}.`,
      failedToStart: (agentName: unknown) => `${agentName} failed to start`,
      failedToResumeTerminal: 'Failed to resume terminal.',
      failedToStartTerminal: 'Failed to start terminal.',
      couldNotDropTheSkill: 'Could not drop the skill into the terminal.',
      couldNotDropTheCommit: 'Could not drop the commit into the terminal.',
      couldNotDropTheFile: 'Could not drop the file into the terminal.',
      resumingAgent: 'Resuming agent',
      savedWorkspaceFolderIsMissing:
        'Saved workspace folder is missing. Relink it from the Files pane before starting this terminal.',
      terminalExitedBanner: (code: unknown) => `[Terminal exited with code ${code}]`,
      agentIsNotRunningBanner: '[agent is not running — click or type to start it]',
      worktreeMissingBanner: (folder: string | null | undefined) =>
        `[worktree missing — opened in main checkout: ${folder ?? 'the workspace folder'}]`,
      startThisAgentTerminalBefore: 'Start this agent terminal before dropping a commit into it.',
      startThisAgentTerminalBefore2: 'Start this agent terminal before dropping a skill into it.',
      startThisAgentTerminalBefore3: 'Start this agent terminal before dropping files into it.',
      openThisWorkspacesProjectFolder: 'Open this workspace’s project folder before dropping a skill into it.',
    },
  },
  phone: {
    // mobile/src/features/conversations/KnowledgeBaseSheet.tsx, knowledgeBaseLogic.ts and api/tailnetWorkspaces.ts
    knowledgeBase: {
      knowledgeBase: 'Knowledge base',
      kinds: { folder: 'Folder', repository: 'GitHub repository', mcp: 'MCP server' },
      dontUse: "Don't use a knowledge base",
      back: 'Back',
      recent: 'Recent',
      folderOnDesktop: 'A folder on the desktop',
      repositoryPlaceholder: 'owner/name or a GitHub link',
      yourRepositories: 'Your repositories',
      readingRepositories: 'Reading your repositories…',
      installed: 'Installed',
      noServers: 'No MCP servers are installed on the desktop.',
      reading: 'Reading the knowledge base…',
      desktopNeedsUpdate: "This desktop can't keep a knowledge base yet. Update BuildDog there.",
      couldNotSet: (message: string) => `Couldn't set the knowledge base. ${message}`,
    },
    api: {
      // mobile/src/api/chatLifecycle.ts
      chatLifecycle: {
        desktopCannotMove: "This desktop can't move chats yet. Update BuildDog there first.",
        theDesktopDidNotAnswer: 'The desktop did not answer in time.',
      },
      // mobile/src/api/conversationLaunch.ts
      conversationLaunch: {
        thisPhoneIsNoLonger: (machine: unknown) => `This phone is no longer paired with ${machine}.`,
        pairAgainFromSettings: 'Pair again from Settings.',
        didNotAnswer: (machine: unknown) => `${machine} did not answer.`,
        isTailscaleUpOnBoth: 'Is Tailscale up on both devices?',
        cannotStartChatAgentsYet: (machine: unknown) => `${machine} cannot start chat agents yet.`,
        updateStudioThereFirst: 'Update BuildDog there first.',
        chat: 'Chat',
        tookTooLongToStart: (machine: unknown) => `${machine} took too long to start the chat.`,
        ifItStartedItIs: 'If it started, it is under Chats.',
        didnTSayWhichChat: (machine: unknown) => `${machine} didn't say which chat it started.`,
        findItUnderChats: 'Find it under Chats.',
        theDesktop: 'The desktop',
        thisPhoneMayNotStart: (machine: unknown) => `This phone may not start chats on ${machine}.`,
        pairAgainWithChatControl: 'Pair again with chat control to start one here.',
        thatProjectIsNoLonger: (machine: unknown) => `That project is no longer open on ${machine}.`,
        openItInBuildDogThere: 'Open it in BuildDog there, then try again.',
        thatProjectHasNoFolder: (machine: unknown) =>
          `That project has no folder on ${machine}, so there is nowhere to start the chat.`,
        hasNoCLIChosenYet: (machine: unknown) => `${machine} has no CLI chosen yet.`,
        pickOneUnderAgentAnd: 'Pick one under Agent and model.',
        thatCLICannotRunAs: (machine: unknown) => `That CLI cannot run as a chat on ${machine}.`,
        pickAnotherUnderAgentAnd: 'Pick another under Agent and model.',
        couldNotMakeAWorktree: (machine: unknown) => `${machine} could not make a worktree for the chat.`,
        doesNotOfferThatEffort: (machine: unknown) => `${machine} does not offer that effort for this CLI.`,
        couldNotStartTheChat: (machine: unknown) => `${machine} could not start the chat.`,
      },
      // mobile/src/api/desktopConversations.ts
      desktopConversations: {
        theDesktopCouldNotAnswer: "Couldn't reach the desktop.",
        thisDesktopDoesNotTake: "This version of the app can't do that yet.",
        couldNotBeRead: (picture: boolean) => `The ${picture ? 'picture' : 'file'} could not be read.`,
        pictureIsOverTheSizeLimit: "The picture is over the desktop's size limit.",
        desktopRefusedTheUpload: (picture: boolean) =>
          `The desktop refused the ${picture ? 'picture' : 'file'} upload.`,
        theDesktopClosedTheConnection: 'The desktop closed the connection.',
        theDesktopEndedTheConversations: "The desktop ended the conversation's stream.",
        reconnectBeforeUsingThisAction: 'Reconnect before using this action.',
        reconnectBeforeRequesting: 'Reconnect before requesting conversation details.',
        thisPhoneIsNoLonger: 'This phone is no longer paired with the desktop.',
        thisDeviceNoLongerHas: 'This device no longer has access to this conversation.',
      },
      // mobile/src/api/pullRequests.ts
      pullRequests: {
        couldnTReadThisPull: "Couldn't read this pull request from the desktop.",
        couldnTReadThisFile: "Couldn't read this file from the desktop.",
      },
      // mobile/src/api/scheduledAgents.ts
      scheduledAgents: {
        scheduledAgent: 'Scheduled agent',
        theDesktopDidNotConfirm: 'The desktop did not confirm the schedule.',
        theDesktopDidNotAnswer: 'The desktop did not answer in time.',
        sun: 'Sun',
        mon: 'Mon',
        tue: 'Tue',
        wed: 'Wed',
        thu: 'Thu',
        fri: 'Fri',
        sat: 'Sat',
        jan: 'Jan',
        feb: 'Feb',
        mar: 'Mar',
        apr: 'Apr',
        may: 'May',
        jun: 'Jun',
        jul: 'Jul',
        aug: 'Aug',
        sep: 'Sep',
        oct: 'Oct',
        nov: 'Nov',
        dec: 'Dec',
        theRunDidNotStart: 'The run did not start.',
      },
      // mobile/src/api/tailnetControlClient.ts
      tailnetControlClient: {
        canTReachTheDesktop:
          "Can't reach the desktop. Check Tailscale on both devices and remote control on the desktop.",
        theDesktopRefusedThePairing: (gatewayError: unknown) => `The desktop refused the pairing: ${gatewayError}.`,
        codeRefusedCodesAreSingle: 'Code refused. Codes are single-use and expire — make a new one on the desktop.',
        theDesktopReturnedAnInvalid: 'The desktop returned an invalid pairing response.',
        theDesktopDidNotAnswer: "The desktop didn't respond.",
        theDesktopAnswered: (status: unknown) => `The desktop sent an unexpected response (HTTP ${status}).`,
        thisDeviceIsNoLonger: 'This device is no longer paired with the desktop.',
      },
      // mobile/src/api/canvasBoards.ts
      canvasBoards: {
        theDesktopDidNotAnswer: 'The desktop did not answer in time.',
      },
      // mobile/src/api/desktopReads.ts
      desktopReads: {
        theDesktopDidNotAnswer: 'The desktop did not answer in time.',
      },
      // mobile/src/api/desktopStudio.ts
      desktopStudio: {
        theDesktopDidNotAnswer: 'The desktop did not answer. Is Tailscale up on both devices?',
        thisPhoneIsNoLonger: 'This phone is no longer paired with the desktop.',
        theDesktopAnswered: (status: unknown) => `The desktop answered ${status}.`,
        updateBuildDogOnTheDesktop: 'Update BuildDog on the desktop to use this here.',
        theDesktopCouldNotAnswer: 'The desktop could not answer.',
      },
      // mobile/src/api/tailnetWorkspaces.ts
      tailnetWorkspaces: {
        theDesktopDidNotAnswer: 'The desktop did not answer in time.',
      },
      // mobile/src/api/tailnetTransport.ts
      tailnetTransport: {
        tailnetVersion: (version: number) => `tailnet v${version}`,
        tailnetVersionNotDeclared: 'tailnet, version not declared',
        theDesktopCouldNotConfirm:
          'The desktop could not confirm through Tailscale that this is the paired phone. It will try again; check that Tailscale is running on both devices.',
        theDesktopPairedThisPhone:
          'The desktop paired this phone as a different Tailscale device, so it no longer accepts it from this one. Pair again to continue.',
      },
    },
    backlog: {
      // mobile/src/features/backlog/BacklogFilterSheet.tsx
      backlogFilterSheet: {
        viewSortAndGroup: 'View, sort and group',
        view: 'View',
        sortBy: 'Sort by',
        group: 'Group',
      },
      // mobile/src/features/backlog/BacklogItemDetailScreen.tsx
      backlogItemDetailScreen: {
        backlog: 'Backlog',
        item: 'Item',
        notInTheLatestSync: 'Not in the latest sync. Pull to refresh.',
        epic: 'Epic',
        updated: 'Updated ',
        excerpt: 'Excerpt',
        noExcerptOpenItOn: 'No excerpt. Open it on the desktop.',
        triage: 'Triage',
        type: 'Type',
        difficulty: 'Difficulty',
        criticality: 'Criticality',
        updating: 'Updating…',
        markReady: 'Mark ready',
        moveBackToIdea: 'Move back to idea',
        backlogActionsArenTAvailable: 'Backlog actions aren’t available in this session.',
      },
      // mobile/src/features/backlog/backlogLogic.ts
      backlogLogic: {
        backlogUnavailable: 'Backlog unavailable',
        loadingBacklog: 'Loading backlog',
        fetchingBacklogItemsFromYour: 'Fetching backlog items from your desktop.',
        noBacklogForThisProject: 'No backlog for this project',
        theDesktopSentNoBacklog: (projectName: unknown) =>
          `The desktop sent no backlog for ${projectName}. Try another project in the header.`,
        noBacklogItems: 'No backlog items',
        hasNoneYetAddThem: (projectName: unknown) =>
          `${projectName} has none yet. Add them under backlog/ on the desktop, or switch project.`,
        addItemsUnderBacklogOn: "Add items under backlog/ on the desktop and they'll show here.",
        idea: 'Idea',
        ready: 'Ready',
        inProgress: 'In progress',
        needsInput: 'Needs input',
        completed: 'Completed',
        archived: 'Archived',
        active: 'Active',
        allItems: 'All items',
        epics: 'Epics',
        quickWins: 'Quick wins',
        strategicBets: 'Strategic bets',
        deferCandidates: 'Defer candidates',
        unestimated: 'Unestimated',
        best: 'Best',
        recentlyUpdated: 'Recently updated',
        recentlyCreated: 'Recently created',
        status: 'Status',
        priority: 'Priority',
        largestFirst: 'Largest first',
        smallestFirst: 'Smallest first',
        none: 'None',
        byEpic: 'By epic',
      },
      // mobile/src/features/backlog/BacklogRow.tsx
      backlogRow: {
        opensTheItem: 'Opens the item',
      },
      // mobile/src/features/backlog/BacklogScreen.tsx
      backlogScreen: {
        searchBacklog: 'Search backlog',
        searchTitleIdExcerpt: 'Search title, id, excerpt',
        filtersActive: 'Filters, active',
        filters: 'Filters',
        backlog: 'Backlog',
        opensTheEpic: 'Opens the epic',
        epic: (title: unknown, value: unknown) => `Epic ${title}${value}`,
        loadingBacklog: 'Loading backlog',
        noMatches: 'No matches',
        noItemsMatchClearThe: 'No items match. Clear the search or filters.',
        tryAgain: 'Try again',
        noEpic: 'No epic',
      },
    },
    canvas: {
      // mobile/src/features/canvas/CanvasBoardScreen.tsx
      canvasBoardScreen: {
        thisPhoneIsNoLonger: 'This phone is no longer paired with that desktop.',
        couldNotBeReached: (machine: unknown) => `${machine} could not be reached.`,
        back: 'Back',
        thisBoardCouldNotBe: 'This board could not be shown',
        opensThePictureFullScreen: 'Opens the picture full screen.',
        theBoard: (name: unknown) => `The board ${name}`,
        askingForThisBoard: (machine: unknown) => `Asking ${machine} for this board`,
        starting: 'Starting…',
        continueInANewChat: 'Continue in a new chat',
        refreshing: 'Refreshing…',
        tryAgain: 'Try again',
        refresh: 'Refresh',
        theDesktop: 'The desktop',
      },
      // mobile/src/features/canvas/canvasLogic.ts
      canvasLogic: {
        thisBoardSProjectIs: (machine: unknown) =>
          `This board's project is gone from ${machine}. Update BuildDog there, or continue from a chat on ${machine}.`,
        didNotAnswer: (machine: unknown) => `${machine} did not answer.`,
        deletedProject: 'Deleted project',
        isntSharingBoardsRightNow: (machine: unknown) =>
          `${machine} isn't sharing boards right now. Open BuildDog there and try again.`,
        thisPhoneMayNotRead: (machine: unknown) =>
          `This phone may not read ${machine}'s projects, so not its boards. Pair again with project access.`,
        sentNoPictureOfThis: (machine: unknown) => `${machine} sent no picture of this board.`,
        didNotListItsBoards: (machine: unknown) => `${machine} did not list its boards.`,
        couldNotDrawThisBoard: (machine: unknown) => `${machine} could not draw this board.`,
        empty: 'Empty',
        elements: (count: number) => `${count} ${count === 1 ? 'element' : 'elements'}`,
      },
      // mobile/src/features/canvas/CanvasesScreen.tsx
      canvasesScreen: {
        back: 'Back',
        canvases: 'Canvases',
        readingTheDesktopsBoards: "Reading the desktops' boards",
        noBoardsYetWhenAn: "No boards yet. When an agent draws on a desktop's Canvas, it shows here.",
        opensAPictureOfThe: 'Opens a picture of the board.',
        noBoardsOn: (desktop: string) => `No boards on ${desktop} yet.`,
        changed: (when: string) => `changed ${when}`,
        pairADesktopToSee: 'Pair a desktop to see its Canvas boards here.',
        noPairedDesktopLetsThis:
          'No paired desktop lets this phone read its projects, so none can show its boards. Pair again with project access.',
      },
    },
    components: {
      // mobile/src/components/BottomSheet.tsx
      bottomSheet: {
        close: (title: unknown) => `Close ${title}`,
      },
      // mobile/src/components/Chip.tsx
      chip: {
        saysTheFullName: 'Shows the full name.',
      },
      // mobile/src/components/CopyButton.tsx
      copyButton: {
        copied: 'Copied',
        copyingNeedsTheLatestBuild: 'Copying needs the latest build of the app.',
        couldNotCopyToThe: 'Could not copy to the clipboard.',
      },
      document: {
        // mobile/src/components/document/DocumentModeToggle.tsx
        documentModeToggle: {
          document: 'Document',
          hTMLPreview: 'HTML preview',
        },
        // mobile/src/components/document/DocumentView.tsx
        documentView: {
          thisDocumentIsEmpty: 'This document is empty.',
          source: (title: unknown) => `${title} source`,
          notOpenedDocumentsOnlyOpen: 'Not opened — documents only open web and email links.',
          notOpenedThePreviewSandbox: 'Not opened — the preview sandbox does not follow links.',
        },
        // mobile/src/components/document/MarkdownDocument.tsx
        markdownDocument: {
          quote: (n: unknown) => `Quote ${n}`,
          imageNotLoaded: 'Image not loaded — ',
        },
        rich: {
          // mobile/src/components/document/rich/ReplyBlocks.tsx
          replyBlocks: {
            diagram: 'Diagram',
            showTheDiagram: 'Show the diagram',
            source: 'Source',
            showTheDiagramSSource: "Show the diagram's source",
            diagram2: (value: unknown) => `Diagram: ${value}`,
          },
          // mobile/src/components/document/rich/VisualBlock.tsx
          visualBlock: {
            visual: 'Visual',
            showTheVisual: 'Show the visual',
            source: 'Source',
            showTheVisualSSource: "Show the visual's source",
            cancel: 'Cancel',
            openHost: (host: string) => `Open ${host}?`,
            open: 'Open',
          },
          // mobile/src/components/document/rich/richRenderer.ts
          richRenderer: {
            theDrawingTookTooLong: 'The drawing took too long',
            theRendererClosed: 'The renderer closed',
            theDrawingFailed: 'The drawing failed',
            theDrawingCouldNotBe: 'The drawing could not be read',
            theRendererStopped: 'The renderer stopped',
          },
          // mobile/src/components/document/rich/diagramSource.ts
          diagramSource: {
            diagramsInAReplyDo: 'Diagrams in a reply do not load images or styles from elsewhere',
            shownAsSourceTheDiagram: 'Shown as source: the diagram is empty',
            shownAsSourceTheDiagram2: 'Shown as source: the diagram is too long to draw on the phone',
            shownAsSourceTheDiagram3: 'Shown as source: the diagram could not be drawn',
            shownAsSourceTheFormula: 'Shown as source: the formula could not be typeset',
          },
          // mobile/src/components/document/rich/visualFrame.ts
          visualFrame: {
            theVisualDidNotDraw: 'the visual did not draw',
            visual: 'Visual',
          },
        },
        // mobile/src/components/document/SourceBlock.tsx
        sourceBlock: {
          copyCode: 'Copy code',
        },
      },
      // mobile/src/components/ExpandingSearch.tsx
      expandingSearch: {
        closeSearch: 'Close search',
      },
      glyphs: {
        // mobile/src/components/glyphs/AgentGlyph.tsx
        agentGlyph: {
          agentWorking: 'Agent working',
          // mobile/src/components/glyphs/agentGlyph/characters.tsx
          characters: {
            robot: 'Robot',
            bubble: 'Bubble',
            octopus: 'Octopus',
            owl: 'Owl',
            ghost: 'Ghost',
            pumpkin: 'Pumpkin',
            blackCat: 'Black cat',
            elf: 'Elf',
            santa: 'Santa',
          },
        },
        preview: {
          // mobile/src/components/glyphs/__preview__/GlyphSheet.tsx
          glyphSheet: {
            glyphPack: (theme: string) => `Glyph pack — ${theme}`,
            lifecycle: 'Lifecycle',
            shapeCarriesTheStateTone: 'Shape carries the state; tone only reinforces it.',
            inProgressLive: 'In progress · live',
            status: 'Status',
            aShapePerToneNever: 'A shape per tone, never a dot. Working is the working mark.',
            agentCharacters: 'Agent characters',
            everyDrawingInEveryState: 'Every drawing in every state; the season picks one per agent.',
            backlogType: 'Backlog type',
            epicRollsUpWorkThe: 'Epic rolls up work; the rest are leaves.',
            triage: 'Triage',
            unsetReadsAsACalm: 'Unset reads as a calm dash, never a warning.',
            chromeTabs: 'Chrome — tabs',
            mutedAtRestOneAccent: 'Muted at rest, one accent when active.',
            backlog: 'Backlog',
            settings: 'Settings',
            backlogActive: 'Backlog · active',
            settingsActive: 'Settings · active',
            chromeControls: 'Chrome — controls',
            chevronUp: 'Chevron up',
            chevronRight: 'Chevron right',
            chevronDown: 'Chevron down',
            chevronLeft: 'Chevron left',
            filter: 'Filter',
            gear: 'Gear',
            close: 'Close',
            expand: 'Expand',
            collapse: 'Collapse',
            search: 'Search',
            sizeRamp: 'Size ramp',
            xs14Sm16Md: 'xs 14 · sm 16 · md 18 · lg 22',
            skillMarks: 'Skill marks',
            aWordInTheName: 'A word in the name picks a glyph; a name no word matches is hashed to a quieter shape.',
            working: 'working',
            unset: 'unset',
          },
        },
        // mobile/src/components/glyphs/Triage.tsx
        triage: {
          size: (value: unknown) => `Size ${value}`,
          sizeUnestimated: 'Size unestimated',
          noPrioritySet: 'No priority set',
          extraSmall: 'Extra small',
          small: 'Small',
          medium: 'Medium',
          large: 'Large',
          extraLarge: 'Extra large',
          low: 'Low',
          normal: 'Normal',
          high: 'High',
          critical: 'Critical',
        },
        // mobile/src/components/glyphs/BacklogTypeGlyph.tsx
        backlogTypeGlyph: {
          epic: 'Epic',
          feature: 'Feature',
          bug: 'Bug',
          mockup: 'Mockup',
          spike: 'Spike',
        },
        // mobile/src/components/glyphs/lifecycleTone.ts
        lifecycleTone: {
          toDo: 'To do',
          idea: 'Idea',
          ready: 'Ready',
          inProgress: 'In progress',
          paused: 'Paused',
          inReview: 'In review',
          needsInput: 'Needs input',
          recorded: 'Recorded',
          done: 'Done',
          canceled: 'Canceled',
          approvedAutomatically: 'Approved automatically',
          completeNotMerged: 'Complete · not merged',
          merged: 'Merged',
          archived: 'Archived',
          failed: 'Failed',
        },
        // mobile/src/components/glyphs/machineMarks.ts
        machineMarks: {
          laptop: 'Laptop',
          desktop: 'Desktop',
          mini: 'Mini',
          tower: 'Tower',
          server: 'Server',
          cloudVM: 'Cloud VM',
          container: 'Container',
          board: 'Board',
        },
      },
      // mobile/src/components/ScreenHeader.tsx
      screenHeader: {
        goBack: 'Go back',
      },
      // mobile/src/components/SidePanel.tsx
      sidePanel: {
        close: (title: unknown) => `Close ${title}`,
      },
      // mobile/src/components/BuildDogMark.tsx
      sprintEngineMonogram: {
        sprintEngine: 'BuildDog',
      },
      // mobile/src/components/BuildDogWordmark.tsx
      sprintEngineWordmark: {
        sprintEngine: 'BuildDog',
      },
      // mobile/src/components/StaleSnapshotBanner.tsx
      staleSnapshotBanner: {
        showingTheLastUpdate: 'Showing the last update',
      },
      // mobile/src/components/Toast.tsx
      toast: {
        dismiss: 'Dismiss',
      },
      // mobile/src/components/formatTimestamp.ts
      formatTimestamp: {
        unavailable: 'Unavailable',
        unknown: 'Unknown',
        justNow: 'just now',
      },
    },
    conversations: {
      // mobile/src/features/conversations/AttachedFileCards.tsx
      attachedFileCards: {
        attachedFiles: 'Attached files',
        showItsPath: 'Show its path',
        longPressToShowWhere: 'Long press to show where it is on the desktop.',
        attachedFile: (name: unknown, label: unknown) => `Attached file ${name}, ${label}`,
      },
      // mobile/src/features/conversations/attachedFiles.ts
      attachedFiles: {
        file: 'File',
      },
      // mobile/src/features/conversations/ChatComposer.tsx
      chatComposer: {
        opensTheMessageFullScreen: 'Opens the message full screen to read and edit it.',
        expandTheMessage: 'Expand the message',
        remove: (name: unknown) => `Remove ${name}`,
        file: (name: unknown) => `File ${name}`,
        addingAPicture: 'Adding a picture',
        collapseTheMessage: 'Collapse the message',
      },
      // mobile/src/features/conversations/chatFiles.ts
      chatFiles: {
        chooseAFileSmallerThan: (megabytes: unknown) => `Choose a file smaller than ${megabytes}.`,
        thatFileIsEmpty: 'That file is empty.',
        images: 'Images',
        files: 'Files',
        attachments: 'Attachments',
      },
      // mobile/src/features/conversations/ChatLinkScreen.tsx
      chatLinkScreen: {
        openChat: 'Open chat',
        lookingForTheChatOn: 'Looking for the chat on your desktops',
        thisChatIsOnSeveral: 'This chat is on several desktops. Open it on:',
        on: (title: unknown, desktopName: unknown) => `${title} on ${desktopName}`,
        tryAgain: 'Try again',
        thatChatIsntOnA: "That chat isn't on a desktop you're paired with.",
        noPairedDesktopSharesIts:
          'No paired desktop shares its chats with this phone. Update BuildDog there, or pair again with chat access.',
        didntAnswerSoItMay: (desktops: string[]) => `${desktops.join(', ')} didn't answer, so it may be there.`,
        itMayHaveBeenSettled: 'It may have been settled, or it is on a desktop this phone has not paired with.',
      },
      // mobile/src/features/conversations/ChatPage.tsx
      chatPage: {
        changes: 'Changes',
        subagents: 'Subagents',
        browser: 'Browser',
        canvas: 'Canvas',
        library: 'Library',
        whatTheAgentTouchesShows:
          'When the agent changes files, starts subagents or opens a page or board, they will be listed here.',
        fromYou: 'From you',
        fromTheAgent: 'From the agent',
        thisDesktopDoesnTSend: "This desktop doesn't send pictures yet.",
        usage: 'Usage',
        aPageInTheDesktop: "A page in the desktop's browser",
        aBoardOnTheDesktop: 'A board on the desktop',
        theDesktopSBoards: "The desktop's boards",
        drawnOnADesktopBoard: 'To see this board, open Canvas on the desktop.',
        backToTheChat: 'Back to the chat',
        back: 'Back',
        working: (count: number) => `${count} working`,
        allDone: 'All done',
        agentHere: 'Agent here',
        drawing: 'Drawing',
      },
      // mobile/src/features/conversations/ChatsContext.tsx
      chatsContext: {
        settled: (title: unknown) => `Settled “${title}”.`,
        undo: 'Undo',
        couldnTBringBack: (title: unknown) => `Couldn't bring back “${title}”.`,
        theDesktopDidNotAnswer: "The desktop didn't respond.",
        couldnTSettle: (title: unknown) => `Couldn't settle “${title}”.`,
        snoozed: (title: unknown) => `Snoozed “${title}”.`,
        itWakes: (snoozeWakeWords: unknown) => `It wakes ${snoozeWakeWords}.`,
        couldnTWake: (title: unknown) => `Couldn't wake “${title}”.`,
        couldnTSnooze: (title: unknown) => `Couldn't snooze “${title}”.`,
        couldnTMarkUnread: (title: unknown) => `Couldn't mark “${title}” unread.`,
        couldnTMove: (title: unknown) => `Couldn't move “${title}”.`,
        movedTo: (title: unknown, project: unknown) => `Moved “${title}” to ${project}.`,
      },
      // mobile/src/features/conversations/ChooseProjectScreen.tsx
      chooseProjectScreen: {
        cancel: 'Cancel',
        chooseProject: 'Choose project',
        readingTheDesktopsProjects: "Reading the desktops' projects",
        noProjectsOpenOnA: 'No projects open on a paired desktop. Open one in BuildDog to see it here.',
        on: (projectName: unknown, name: unknown) => `${projectName} on ${name}`,
      },
      // mobile/src/features/conversations/composerOptions.ts
      composerOptions: {
        startAs: 'Start as',
        schedule: 'Schedule',
        chooseAnImageSmallerThan: (round: unknown) => `Choose an image smaller than ${round} MB.`,
        chooseAJPEGPNGGIF: 'Choose a JPEG, PNG, GIF, or WebP image.',
        mostOneMessageTakes: (max: number, files: boolean) =>
          `${max} ${files ? 'attachments' : 'pictures'} is the most one message takes.`,
        conversation: 'Conversation',
        terminalAgent: 'Terminal agent',
        terminal: 'Terminal',
        choosePhotos: 'Choose photos',
        takeAPhoto: 'Take a photo',
        chooseAFile: 'Choose a file',
        aScheduledRunStartsFrom: 'A scheduled run starts from words alone.',
        addingTheLastAttachment: 'Adding the last attachment…',
        addingTheLastPicture: 'Adding the last picture…',
        waitForTheLastAttachment: 'Wait for the last attachment.',
        eachRunStartsFromWords: 'Each run starts from words alone: remove the attachments to schedule it.',
        options: 'Options',
        attachOrSchedule: 'Attach or schedule',
        attachAPhotoOrFile: 'Attach a photo or file',
        attachAFile: 'Attach a file',
        attachAPhoto: 'Attach a photo',
      },
      // mobile/src/features/conversations/ComposerStrip.tsx
      composerStrip: {
        more: (join: unknown) => `More: ${join}`,
        more2: 'More',
      },
      // mobile/src/features/conversations/ChatPills.tsx
      chatPills: {
        rowLabel: 'What this chat has going on',
        hide: 'Hide agent activity',
        showPills: 'See agent activity',
        mcpNeedsAttention: (count: number) =>
          count === 1 ? '1 MCP server needs attention' : `${count} MCP servers need attention`,
        agentsWorking: (count: number) => (count === 1 ? '1 sub-agent working' : `${count} sub-agents working`),
        working: 'Working',
        waitingOnYou: 'Waiting on you',
        tasks: 'Tasks',
        tasksPill: (completed: number, total: number) => `Tasks, ${completed} of ${total} done`,
        goal: 'Goal',
        goalPill: (objective: string) => `Goal: ${objective}`,
        step: { completed: 'Done', in_progress: 'In progress', pending: 'Pending' } as Record<
          'completed' | 'in_progress' | 'pending',
          string
        >,
        pullRequestPill: (number: number, more: number) =>
          more > 0 ? `Pull request #${number} and ${more} more` : `Pull request #${number}`,
        running: 'Running',
        runningPill: (servers: number, tasks: number) =>
          [
            servers > 0 ? (servers === 1 ? '1 server' : `${servers} servers`) : null,
            tasks > 0 ? (tasks === 1 ? '1 background task' : `${tasks} background tasks`) : null,
          ]
            .filter(Boolean)
            .join(' and ') + ' running',
        taskKind: { command: 'Command', monitor: 'Monitor', task: 'Background task' } as Record<
          'command' | 'monitor' | 'task',
          string
        >,
        stop: 'Stop',
        scheduled: 'Scheduled',
        scheduledPill: (count: number) => (count === 1 ? '1 scheduled message' : `${count} scheduled messages`),
      },
      // mobile/src/features/conversations/ChatActionsSheet.tsx (the action names are the desktop's)
      chatActions: {
        disconnectedBeforeAnswering:
          'The desktop disconnected before answering. Check the chat before trying again: it may have been done.',
        refused: 'The desktop did not do that.',
        withPicturesTitle: 'Do this one on the desktop',
        withPicturesBody:
          'This message has pictures or files, and the phone would give back only its words. Fork or rewind it on the desktop.',
        // Before a clock time on Fork from… and Rewind to…, as the desktop's pages word it.
        yesterday: 'Yesterday',

        rewindTitle: 'Rewind to before this message?',
        rewindBody:
          'This message and everything after it leave the conversation, and the message comes back to the box. Files stay as they are.',
        rewind: 'Rewind',
        cancel: 'Cancel',
        forked: (name: string) => `Forked as ${name}`,
        back: 'Back',
      },
      // mobile/src/features/conversations/ComposerTray.tsx
      composerTray: {
        dismiss: 'Dismiss',
        activeNotices: 'Active warnings and errors',
        switchNotice: (current: number, total: number) => `Switch warning (${current} of ${total})`,
        minimise: 'Minimise to one line',
        show: 'Show',
        thingsNeedYou: (count: number, said: string | null) =>
          said
            ? count > 1
              ? `${count} things need you: ${said}`
              : said
            : `${count} ${count === 1 ? 'thing needs' : 'things need'} you`,
      },
      // mobile/src/features/conversations/ConversationAgentScreen.tsx
      conversationAgentScreen: {
        subagent: 'Subagent',
        back: 'Back',
        agentWorking: 'Agent working',
        now: 'Now ',
        steps: 'Steps',
        sentViaTheMainChat: 'The subagent reads this at its next step.',
        subagents: (count: number) => `Subagents · ${count}`,
        report: 'Report',
        toReachThisSubagentSpeak: 'To message this subagent, use the main chat.',
        goToTheMainChat: 'Go to the main chat',
        messageThisSubagent: 'Message this subagent',
        sendAMessage: 'Send a message',
        send: 'Send',
        soFar: <T>(elapsed: T) => [elapsed, ' so far'] as const,
        stepCount: <T>(count: T, steps: number) => [count, steps === 1 ? ' step' : ' steps'] as const,
        tokenCount: <T>(count: T) => [count, ' tokens'] as const,
        thisLinkCannotBeOpened: 'This link cannot be opened from a conversation.',
        thisSubagentIsInAn: 'This subagent is in an earlier part of the chat.',
        openTheChatToFollow: 'Open the chat to follow its subagents.',
        working: 'Working',
        agent: 'Agent',
        noStepsYetItIs: 'No steps yet; it is still getting started.',
        itTookNoStepsOf: 'It took no steps of its own.',
        itRanInTheBackground: 'It ran in the background, and its report was not recorded.',
        itCameBackWithNothing: 'It came back with nothing to report.',
      },
      // mobile/src/features/conversations/ConversationAgentsScreen.tsx
      conversationAgentsScreen: {
        subagents: 'Subagents',
        openTheChatToFollow: 'Open the chat to follow its subagents.',
        noSubagentsYet: 'No subagents yet',
        olderSubagentsAreInEarlier: 'Older subagents are in earlier turns. Load them in the chat.',
        updateTheDesktopToSee: 'Update the desktop to see subagents started with BuildDog.',
        working: 'Working',
        finished: 'Finished',
      },
      // mobile/src/features/conversations/ConversationChangesScreen.tsx
      conversationChangesScreen: {
        changedFiles: 'Changed files',
        loadingChanges: 'Loading changes',
        loadingChanges2: 'Loading changes…',
        tryAgain: 'Try again',
        fileCount: (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`,
        binary: 'binary',
        addedRemoved: (added: number, removed: number) => `${added} added, ${removed} removed`,
        statusWord: { added: 'added', modified: 'modified', deleted: 'deleted' },
        openTheChatToSee: 'Open the chat to see what this turn changed.',
        thisChatIsntConnectedTo:
          "This chat isn't connected to the desktop right now. Its changes load when it reconnects.",
        thisTurnDidntChangeAny: "This turn didn't change any files.",
        changesMadeByAgentsWorking:
          "Changes made by agents working in their own branch or worktree aren't included here.",
      },
      // mobile/src/features/conversations/ConversationFileDiffScreen.tsx
      conversationFileDiffScreen: {
        changedFiles: 'Changed files',
        loadingDiff: 'Loading diff',
        loadingDiff2: 'Loading diff…',
        tryAgain: 'Try again',
        previousFile: 'Previous file',
        nextFile: 'Next file',
        noLineChangesTheFile: 'No line changes: the file is empty or only its mode changed.',
        in: (context: unknown) => `, in ${context}`,
        changesFromLine: (value: unknown, value2: unknown) => `Changes from line ${value}${value2}`,
        line: (value: unknown, value2: unknown, value3: unknown) => `${value} line ${value2}: ${value3}`,
        position: (position: number, count: number) => `${position} of ${count}`,
        openTheChatToSee: 'Open the chat to see what this turn changed.',
        thisChatIsntConnectedTo:
          "This chat isn't connected to the desktop right now. The diff loads when it reconnects.",
        binaryFileCantBeShown: "Binary file, can't be shown as text.",
        added: 'Added',
        removed: 'Removed',
        unchanged: 'Unchanged',
      },
      // mobile/src/features/conversations/ConversationImage.tsx
      conversationImage: {
        opensThePictureFullScreen: 'Opens the picture full screen.',
        loadingImage: 'Loading image',
        closePicture: 'Close picture',
        thisImageIsNoLonger: 'This image is no longer on the desktop.',
        thisImageIsTooLarge: 'This image is too large to show.',
        thisImageCouldNotBe: 'This image could not be loaded.',
      },
      // mobile/src/features/conversations/conversationImageLogic.ts
      conversationImageLogic: {
        generatedImage: 'Generated image',
        image: 'Image',
      },
      // mobile/src/features/conversations/ConversationLinkScreen.tsx
      conversationLinkScreen: {
        conversation: 'Conversation',
        tryAgain: 'Try again',
        pairThisDesktopAgainTo: 'Pair this desktop again to open this link.',
        thisConversationIsNoLonger: 'This conversation is no longer available on the paired desktop.',
        desktopUnavailableConnectToYour: 'Desktop unavailable. Connect to your tailnet and try again.',
        openingConversation: 'Opening conversation…',
      },
      // mobile/src/features/conversations/conversationListLogic.ts
      conversationListLogic: {
        chat: 'Chat',
        workingInBackground: 'Working in background',
        thinking: 'Thinking',
        starting: 'Starting',
        needsApproval: 'Needs approval',
        askedAQuestion: 'Asked a question',
        failed: 'Failed',
        thisPhoneMayNotUse: (machine: string) =>
          `This phone may not use chats on ${machine || 'This desktop'}. Pair again with chat control.`,
        thisPhoneMayReadChats: (machine: string) =>
          `This phone may read chats on ${machine || 'This desktop'} but not start them. Pair again with chat control.`,
        default: 'Default',
        other: 'Other',
        sun: 'Sun',
        mon: 'Mon',
        tue: 'Tue',
        wed: 'Wed',
        thu: 'Thu',
        fri: 'Fri',
        sat: 'Sat',
        jan: 'Jan',
        feb: 'Feb',
        mar: 'Mar',
        apr: 'Apr',
        may: 'May',
        jun: 'Jun',
        jul: 'Jul',
        aug: 'Aug',
        sep: 'Sep',
        oct: 'Oct',
        nov: 'Nov',
        dec: 'Dec',
        today: 'Today',
        yesterday: 'Yesterday',
        previous7Days: 'Previous 7 days',
        previous30Days: 'Previous 30 days',
        older: 'Older',
      },
      // mobile/src/features/conversations/conversationLogic.ts
      conversationLogic: {
        default: (value: unknown) => `${value} default`,
        readFiles: (count: number) => `read ${count} ${count === 1 ? 'file' : 'files'}`,
        editedFiles: (count: number) => `edited ${count} ${count === 1 ? 'file' : 'files'}`,
        wroteFiles: (count: number) => `wrote ${count} ${count === 1 ? 'file' : 'files'}`,
        searches: (count: number) => `${count} ${count === 1 ? 'search' : 'searches'}`,
        listedFolders: (count: number) => `listed ${count} ${count === 1 ? 'folder' : 'folders'}`,
        ranCommands: (count: number) => `ran ${count} ${count === 1 ? 'command' : 'commands'}`,
        fetchedPages: (count: number) => `fetched ${count} ${count === 1 ? 'page' : 'pages'}`,
        toolCalls: (count: number) => `${count} ${count === 1 ? 'tool call' : 'tool calls'}`,
        agents: (count: number) => `${count} ${count === 1 ? 'agent' : 'agents'}`,
        updatedThePlan: 'updated the plan',
        fromTokens: (tokens: string) => `from ${tokens} tokens`,
        automatically: 'automatically',
        couldntAuthenticate: 'Couldn’t authenticate',
        rateLimited: 'Rate limited',
        serviceOverloaded: 'Service overloaded',
        serverError: 'Server error',
        billingProblem: 'Billing problem',
        couldntConnect: 'Couldn’t connect',
        requestFailed: (status: unknown) => `Request failed (${status})`,
        failed: 'Failed',
        declined: 'Declined',
        stopped: 'Stopped',
        noSteps: 'No steps',
        automaticallyBeforeTheCacheExpired: 'automatically, before the cache expired',
        atTheAgentsRequest: 'at the agent’s request',
        onRequest: 'on request',
        contextCompacted: 'Context compacted',
        tokensLeftBehind: (tokens: string) => `${tokens} tokens left behind`,
        handedOffToANew: 'Handed off to a new session',
        defaultModel: 'default model',
        noFlag: 'No flag',
        defaultModel2: 'Default model',
      },
      // mobile/src/features/conversations/conversationParts.tsx
      conversationParts: {
        thinking: 'Thinking',
        thinkingNow: 'Thinking…',
        reasoning: 'Reasoning',
        linkCannotBeOpened: 'This link cannot be opened from a conversation.',
        failed: (summary: unknown, failed: unknown) => `${summary}, ${failed} failed`,
        sideQuestion: (question: unknown) => `Side question: ${question}`,
        sideQuestion2: 'Side question',
        answerTooLongToKeep: 'Response truncated; showing the beginning.',
        itsReply: (title: unknown) => `${title}. Its reply`,
        itsStartWasCutTo: "Earlier text was truncated. Open the agent's chat to see the full reply.",
        failureDetails: 'Details',
        failureDetailsOf: (title: unknown) => `${title}. Details`,
        toolDetailUnavailable: 'Tool detail unavailable.',
        failedCount: (count: number) => `${count} failed`,
        openIt: 'Open it',
        readOnly: 'Read-only',
      },
      // mobile/src/features/conversations/ConversationPlanScreen.tsx
      conversationPlanScreen: {
        plan: 'Plan',
        thisLinkCannotBeOpened: 'This link cannot be opened from a conversation.',
        thisPlanIsInAn: 'This plan is in an earlier part of the chat.',
        openTheChatToRead: 'Open the chat to read its plan.',
        youApprovedThisPlan: 'You approved this plan.',
        youDeniedThisPlan: 'You denied this plan.',
        theTurnEndedBeforeThis: 'The turn ended before this plan was answered.',
      },
      // mobile/src/features/conversations/ConversationScreen.tsx
      conversationScreen: {
        commandOutput: 'Command output',
        chat: 'Chat',
        viewChangedFiles: 'View changed files',
        branch: 'Branch',
        pullRequest: 'Pull request',
        servers: 'Servers',
        server: 'Server',
        model: 'Model',
        permissions: 'Permissions',
        context: 'Context',
        usage: 'Usage',
        goBack: 'Go back',
        chatDetailsAndWhatIts: 'Chat details and what its agent touched',
        chatDetails: (chatTitle: unknown) => `${chatTitle}, chat details`,
        goesToTheChatThat: 'Goes to the chat that started this subagent.',
        subagentOf: (name: unknown) => `Subagent of ${name}`,
        subagentOf2: <T>(parent: T) => ['Subagent of ', parent] as const,
        loadEarlierMessages: 'Load earlier messages',
        partOfThisChatWas: "Part of this chat was too long to send, so it's cut short.",
        showInFull: 'Show in full',
        remove: 'Remove',
        sendNow: 'Send now',
        discard: 'Discard',
        working: 'Working',
        seeSubagents: 'See subagents',
        loading: 'Loading',
        loading2: 'Loading…',
        pairAgain: 'Pair again',
        tryAgain: 'Try again',
        previousRequest: 'Previous request',
        nextRequest: 'Next request',
        retry: 'Retry',
        edit: 'Edit',
        delete: 'Delete',
        scheduledMessage: (scheduledMessageStatus: unknown, messageInline: unknown) =>
          `Scheduled message. ${scheduledMessageStatus}: ${messageInline}`,
        compact: 'Compact',
        stop: 'Stop',
        finishingDictation: 'Finishing dictation',
        saving: 'Saving',
        schedule: 'Schedule',
        sendWhenOnline: 'Send when online',
        send: 'Send',
        message: 'Message',
        reply: 'Reply…',
        toReachThisSubagentSpeak: (parent: string) => `To message this subagent, use ${parent}.`,
        thisPairingMayFollowThe: 'This pairing lets you read this chat but not send to it.',
        theMainChat: 'the main chat',
        theParentAgent: 'the parent agent',
        goTo: (value: unknown) => `Go to ${value}`,
        readOnlyPairWithConversation:
          'This phone can only read this chat. To send or respond, pair again with conversation control.',
        access: 'Access',
        markUnread: 'Mark unread',
        settle: 'Settle',
        changedFiles: 'Changed files',
        copyMessage: 'Copy message',
        said: (STUDIO_NAME: unknown) => `${STUDIO_NAME} said`,
        said2: (STUDIO_NAME: unknown, text: unknown) => `${STUDIO_NAME} said: ${text}`,
        copyReply: 'Copy reply',
        opensTheFilesThisTurn: 'Opens the files this turn changed.',
        newSinceYouLastLooked: 'New since you last looked',
        new: 'New',
        stopsTheReplyTheQueued: 'Stops the reply; the queued message then sends',
        stopAndSend: 'Stop and send',
        takesItBackFromThe: 'Cancels this queued message without sending it.',
        takesItBackFromThe2: 'Moves this queued message back into the composer.',
        takesItBackIntoThe: 'Moves this message back into the composer.',
        scrollsToTheEndOf: 'Scrolls to the end of the chat.',
        pLAN: 'PLAN',
        openPlan: 'Open plan',
        reviewThePlan: 'Review the plan',
        willStartOnItOnce: (agent: string) => `${agent} will start on it once you approve.`,
        requestedByASubagent: 'Requested by a subagent',
        approvePlan: 'Approve plan',
        deny: 'Deny',
        answer: (label: unknown) => `Answer: ${label}`,
        yourAnswer: 'Your answer',
        back: 'Back',
        allowOnce: 'Allow once',
        allowForThisConversation: 'Allow for this conversation',
        bypassPermissions: 'Bypass permissions',
        allowThenBypassPermissionsFor: 'Allow, then bypass permissions for this chat',
        runsOn: 'Runs on',
        reachedThrough: 'Reached through',
        machine: 'Machine',
        address: 'Address',
        agent: 'Agent',
        runs: 'Runs',
        couldNotSendTheAction: 'Could not send the action.',
        thatTimeHasPassedPick: 'That time has passed. Pick one ahead.',
        couldNotQueueTheMessage: 'Could not queue the message.',
        desktopUnavailable: 'Desktop unavailable.',
        fileUploadFailed: 'File upload failed.',
        imageUploadFailed: 'Image upload failed.',
        sendAMessageToContinue: 'Send a message to continue this conversation.',
        loadingConversation: 'Loading conversation…',
        imageAttachment: 'Image attachment',
        notSent: (reason: unknown) => `Not sent: ${reason}`,
        thisDesktopRevokedThisPhone: 'This desktop revoked this phone. Pair again to continue.',
        thisPhoneNoLongerHas:
          'This phone no longer has access to this conversation. Pair again with conversation access to read it.',
        theDesktopCouldNotOpen: 'The desktop could not open this conversation.',
        thatReplyIsInAn: 'That reply is in an earlier part of the chat. Scroll up to load it, then try again.',
        thatReplyIsNoLonger: 'That reply is no longer in this chat.',
        proposedPlan: 'Proposed plan',
        yourInputIsNeeded: 'Your input is needed',
        permissionNeeded: 'Permission needed',
        theAgent: 'The agent',
        markUnreadSub: (desktop: string | null | undefined) =>
          `Shows its latest reply as new again, here and on ${desktop ?? 'the desktop'}.`,
        settleSub: (desktop: string | null | undefined) =>
          `Moves it to Settled on ${desktop ?? 'the desktop'}, and off the list.`,
        connecting: 'Connecting…',
        catchingUp: 'Catching up…',
        offline: 'Offline',
        unavailable: 'Unavailable',
        noAccess: 'No access',
        revoked: 'Revoked',
        subagent: 'Subagent',
        conversation: 'Conversation',
        switching: 'Switching…',
        setWhenTheChatStarted: 'Set when the chat started',
        thisLinkCannotBeOpened: 'This link cannot be opened from a conversation.',
        approved: 'Approved',
        denied: 'Denied',
        notAnswered: 'Not answered',
        defaultModel: 'Default model',
        pairedOverTailscale: (machine: unknown) => `${machine} · paired over Tailscale`,
      },
      // mobile/src/features/conversations/conversationListLogic.ts
      chatListStale: {
        thisDesktop: 'This desktop',
        signedOut: (desktop: unknown) => `${desktop} no longer accepts this phone.`,
        notAnswering: (desktop: unknown) => `${desktop} is offline.`,
        chatsFrom: (ago: unknown) => `Its chats here are from ${ago}.`,
        pairAgain: 'Pair again',
        didNotAnswer: "The desktop didn't respond in time.",
      },
      // mobile/src/features/conversations/ConversationsScreen.tsx
      conversationsScreen: {
        snoozed: 'Snoozed',
        earlier: 'Earlier',
        searchChatsByTitleProject: 'Search chats by title, project or machine',
        searchChats: 'Search chats',
        scheduledAgents: 'Scheduled agents',
        noticesOpen: (noticeCount: unknown) => `Notices, ${noticeCount} open`,
        notices: 'Notices',
        settings: 'Settings',
        unavailableCheckTheTailnetThen: (desktops: string[]) =>
          `${desktops.length === 1 ? `${desktops[0]} is` : `${desktops.join(', ')} are`} unavailable. Check the tailnet, then refresh.`,
        new: 'New',
        chat: 'Chat',
        markUnread: 'Mark unread',
        snooze: 'Snooze',
        wakeNow: 'Wake now',
        settle: 'Settle',
        snooze2: (title: unknown) => `Snooze “${title}”`,
        moveToProject: 'Move to project',
        moveTitle: (title: unknown) => `Move “${title}” to`,
        inAWorktree: 'In a worktree of its project, where it stays',
        readingProjects: 'Reading the desktop’s projects',
        noOtherProject: 'No other project is open on this desktop.',
        current: 'It is here now',
        openPullRequest: (text: unknown) => `Open pull request ${text}`,
        wake: 'Wake',
        snoozed2: (count: unknown, value: unknown) => `Snoozed, ${count} ${value}`,
        updateBuildDogOnTheDesktop:
          'Update BuildDog on the desktop and pair over your tailnet with conversation access to read chats here.',
        loadingChats: 'Loading chats…',
        noChatsMatch: (query: string) => `No chats match “${query}”.`,
        noChatsYetStartOne: 'No chats yet. Start one with New.',
        noChatsYetStartOne2: 'No chats yet. Start one in BuildDog on your desktop and it appears here.',
        inAWorktree2: 'in a worktree',
        waitingForYourAnswer: 'Waiting for your answer.',
        finishedWhileYouWereAway: 'Finished while you were away.',
        thisChatsLastTurnFailed: "This chat's last turn failed.",
        workingNow: 'Working now.',
        opensTheChat: 'Opens the chat.',
      },
      // mobile/src/features/conversations/followUp.ts
      followUp: {
        send: 'Send',
        queue: 'Queue',
        sendsWhenThisTurnEnds: 'Sends when this turn ends.',
        steer: 'Steer',
        goesIntoThisTurnNow: 'Goes into this turn now. Long-press to queue instead.',
        sendsWhenThisTurnEnds2: 'Sends when this turn ends. Long-press to steer now.',
      },
      // mobile/src/features/conversations/jumpToLatest.ts
      jumpToLatest: {
        jumpToLatest: 'Jump to latest',
        jumpToLatest2: (label: unknown) => `${label}, jump to latest`,
      },
      // mobile/src/features/conversations/launchLogic.ts
      launchLogic: {
        standard: 'Standard',
        manual: 'Manual',
        asksBeforeEveryEditAnd: 'Asks before every edit and command.',
        auto: 'Auto',
        editsGoThroughCommandsAnd: 'Edits go through; commands and the rest ask.',
        bypassPermissions: 'Bypass permissions',
        skipsEveryPromptTrustedRepos: 'Skips every prompt. Trusted repos only.',
        noFlag: 'No flag',
        noFlagTheCLIS: "No flag; the CLI's own settings decide.",
        bypass: 'Bypass',
      },
      // mobile/src/features/conversations/modelPickerLogic.ts
      modelPickerLogic: {
        standard: 'Standard',
        desktopDefault: 'Desktop default',
        auto: 'Auto',
        modelIsSetOnceThe: 'model is set once the chat starts',
        notListed: 'Not listed',
      },
      // mobile/src/features/conversations/ModelPickerSheet.tsx
      modelPickerSheet: {
        done: 'Done',
        provider: 'Provider',
        search: (title: unknown) => `Search ${title}`,
        searchModels: 'Search models…',
        contextWindow: 'Context window',
        contextWindow2: (label: unknown) => `${label} context window`,
        access: (label: unknown) => `Access, ${label}`,
        access2: 'Access',
        new: 'New',
        reasoning: 'Reasoning',
        default: 'Default',
        reasoningEffort: 'Reasoning effort',
        noModelsMatch: 'No models match.',
        noModelsHereYet: 'No models here yet.',
      },
      // mobile/src/features/conversations/NewChatScreen.tsx
      newChatScreen: {
        thatTimeHasPassedPick: 'That time has passed. Pick one ahead.',
        didNotScheduleIt: (desktopName: unknown) => `${desktopName} did not schedule it.`,
        theChatDidNotStart: 'The chat did not start.',
        theFileCouldNotBe: 'The file could not be added.',
        thePictureCouldNotBe: 'The picture could not be added.',
        isnTOpenOnOpen: (projectName: unknown, name: unknown) =>
          `${projectName} isn't open on ${name}. Open it there, or pick another machine.`,
        didnTAnswerIsTailscale: (name: unknown) => `${name} didn't answer. Is Tailscale up on both devices?`,
        runsOn: (desktopName: unknown) => `Runs on ${desktopName}`,
        chooseTheMachineItRuns: 'Choose the machine it runs on.',
        project: (projectName: unknown) => `Project ${projectName}`,
        worktree: 'Worktree',
        noWorktree: 'No worktree',
        runsInItsOwnWorktree: 'Runs in its own worktree. Turn off to use the project folder.',
        runInItsOwnWorktree: 'Run in its own worktree.',
        from: (fromBranch: unknown) => `From ${fromBranch}`,
        aNewWorktreeFrom: (fromBranch: unknown) => `A new worktree from ${fromBranch}`,
        branchWorktree: (branch: unknown, worktree: unknown) => `Branch ${branch} · worktree ${worktree}`,
        branch: (branch: unknown) => `Branch ${branch}`,
        branchInWorktree: (branch: unknown, worktree: unknown) => `Branch ${branch}, in worktree ${worktree}`,
        backToProjects: 'Back to projects',
        new: 'New',
        startWithoutAWorktree: 'Start without a worktree',
        finishingDictation: 'Finishing dictation',
        scheduling: 'Scheduling',
        startingTheChat: 'Starting the chat',
        schedule: 'Schedule',
        startChat: 'Start chat',
        describeATaskIn: (projectName: unknown) => `Describe a task in ${projectName}`,
        access: (label: unknown) => `Access, ${label}`,
        desktopDefault: 'Desktop default',
        desktopDefaultModel: 'The desktop uses the CLI and model it used last.',
        done: 'Done',
        agentAndModel: 'Agent and model',
        access2: 'Access',
        runOn: 'Run on',
        lookingFor: (project: string) => `Looking for ${project} there…`,
        scheduledOn: (desktop: string, schedule: string | undefined) =>
          `Scheduled on ${desktop} · ${schedule ?? 'on its schedule'}`,
        fromLabel: 'from',
        effort: (effort: unknown) => `${effort} effort`,
      },
      // mobile/src/features/conversations/ParentLink.tsx
      parentLink: {
        opensTheChatOrAgent: 'Opens the chat or agent that started it',
      },
      // mobile/src/features/conversations/photoLaunch.ts
      photoLaunch: {
        chatStartedOnButDidn: (machine: unknown, name: unknown, reason: unknown) =>
          `Chat started on ${machine}, but ${name} didn't upload: ${reason} Send again to retry in the same chat.`,
        theDesktop: 'The desktop',
        thePictureDidNotUpload: 'The picture did not upload.',
      },
      // mobile/src/features/conversations/promptCache.ts
      promptCache: {
        cacheExpiresIn: (minutes: unknown) => `Cache expires in ${minutes}`,
        thenTheNextMessageRe: (tokens: unknown) =>
          `Then the next message re-sends ${tokens} uncached. Compacting now is cheap.`,
        cacheExpiredAgo: (ago: unknown) => `Cache expired ${ago} ago`,
        cacheCold: 'Cache cold',
        theNextMessageReSends: (tokens: unknown) =>
          `The next message re-sends ${tokens} uncached, a compaction included. Compacting shrinks later messages.`,
        compactsByItselfLine: (minutes: unknown) => `Auto-compacts before prompt cache expires · expires in ${minutes}`,
        underAMinute: 'under a minute',
        theWholeConversation: 'the whole conversation',
      },
      // mobile/src/features/conversations/questionStepLogic.ts
      questionStepLogic: {
        submitAnswers: 'Submit answers',
        next: 'Next',
      },
      // mobile/src/features/conversations/QuoteViews.tsx
      quoteViews: {
        opensTheQuoteToEdit: 'Opens the quote to edit or remove it',
        quote: (n: unknown, quoteLabel: unknown) => `Quote ${n}: ${quoteLabel}`,
        quote2: (n: unknown) => `Quote ${n}`,
        quote3: 'Quote',
        commentOnQuote: (n: unknown) => `Comment on quote ${n}`,
        addACommentOptional: 'Add a comment (optional)',
        takeItOut: 'Take it out',
        goToSource: 'Go to source',
        done: 'Done',
        backToTheChat: 'Back to the chat',
        quoteFromThisReply: 'Quote from this reply',
        selectTheWordsToQuote: 'Select the words to quote.',
        theReply: 'The reply',
        quoteSelection: 'Quote selection',
        quoteTheWholeReply: 'Quote the whole reply',
        quoteWordsFromThisReply: 'Quote words from this reply in your next message',
      },
      // mobile/src/features/conversations/SentPhotoSquares.tsx
      sentPhotoSquares: {
        sentPictures: 'Sent pictures',
        sentPicture: 'Sent picture',
        loadingImage: 'Loading image',
        opensThePictureFullScreen: 'Opens the picture full screen.',
        showItsName: 'Show its name',
        onTheDesktop: (label: unknown) => `${label}, on the desktop`,
        isOnTheDesktop: (name: unknown) => `${name} is on the desktop.`,
      },
      // mobile/src/features/conversations/ShownStepCards.tsx
      shownStepCards: {
        filesShown: 'Files shown in this chat',
        file: (path: unknown) => `File ${path}`,
        readOnly: 'Read only',
        opening: 'Opening…',
        empty: 'Empty file',
        lines: (from: unknown, to: unknown, total: unknown) => `Lines ${from}–${to} of ${total}`,
        pointedAt: (from: number, to: number) => (from === to ? `Line ${from}` : `Lines ${from}–${to}`),
        showLess: 'Show less',
        gone: 'This file is no longer on the desktop.',
        tooLarge: 'This file is too large to show here.',
        couldNotOpen: 'Could not open this file.',
        tryAgain: 'Try again',
        theDesktop: 'the desktop',
        editOnDesktop: (desktop: unknown) => `To edit it, open this chat in BuildDog on ${desktop}.`,
        plugin: (name: unknown) => `Plugin ${name}`,
        from: (source: unknown) => `From ${source}`,
        installOnDesktop: (desktop: unknown) =>
          `Install it in BuildDog on ${desktop}. A plugin is installed on the computer the chat runs on, not from a phone.`,
      },
      // mobile/src/features/conversations/snoozeLogic.ts
      snoozeLogic: {
        in1Hour: 'In 1 hour',
        in3Hours: 'In 3 hours',
        thisEvening: 'This evening',
        tomorrow: 'Tomorrow',
        nextWeek: 'Next week',
        sun: 'Sun',
        mon: 'Mon',
        tue: 'Tue',
        wed: 'Wed',
        thu: 'Thu',
        fri: 'Fri',
        sat: 'Sat',
      },
      // mobile/src/features/conversations/subagentLogic.ts
      subagentLogic: {
        stopping: 'Stopping…',
        stopThisSubagent: 'Stop this subagent',
        ranInTheBackground: 'Ran in the background',
        declined: 'Declined',
        failedAfter: (took: string) => `Failed after ${took}`,
        failed: 'Failed',
        stoppedAfter: (took: string) => `Stopped after ${took}`,
        stopped: 'Stopped',
        doneIn: (took: string) => `Done in ${took}`,
        done: 'Done',
        now: (now: string) => `Now: ${now}`,
        waitingOnYou: 'Waiting on you',
        working: 'Working',
        workingFor: (elapsed: string) => `Working · ${elapsed}`,
        subagent: 'Subagent',
        mainChat: 'Main chat',
        parentAgent: 'Parent agent',
        startedASubagent: 'Started a subagent',
        readOnly: 'Read-only',
        agent: 'Agent',
        workingInBackground: 'Working in background',
        aReadOnlyHelperThat: 'A read-only helper that searches the code and reports back.',
        aReadOnlyHelperThat2: 'A read-only helper that works out an approach before anything changes.',
        aHelperThatTakesOn:
          'A helper that takes on part of the task in parallel, with the same tools as the main agent.',
        thisDesktopCannotPassA: 'This desktop cannot pass a message to a subagent from here.',
        theChatIsAtRest: 'The chat is at rest, and has not said whether it can pass a message on.',
        thisChatHasNoWay: 'This chat has no way to pass a message to a subagent.',
        itsHarnessSaysItCannot: 'Its harness says it cannot be continued.',
        itHasNotStartedYet: 'It has not started yet, so a message has nowhere to go.',
        itsHarnessGaveNoWay: 'Its harness gave no way to reach this one.',
        itWasDeclinedBeforeIt: 'It was declined before it ran.',
        itWasStoppedAndA: 'It was stopped, and a stopped agent cannot be continued.',
        itFailedAndNothingSays: 'It failed, and nothing says it can be continued.',
        howItEndedWasNever: 'How it ended was never recorded, so nothing says it can be continued.',
        typedAgent: (type: string) => `${type} agent`,
        subagentsWorking: (running: number) => `${running} ${running === 1 ? 'subagent' : 'subagents'} working`,
        subagentsWorkingInBackground: (running: number) =>
          `${running} ${running === 1 ? 'subagent' : 'subagents'} working in background`,
      },
      // mobile/src/features/conversations/ToolOutputPanel.tsx
      toolOutputPanel: {
        copyCommand: 'Copy command',
        copyOutput: 'Copy output',
        theFileIsEmpty: 'The file is empty.',
        theStepRecordedNoChange: 'The step recorded no change to show.',
        nothingCameBack: 'No output returned.',
        nothingToShow: 'Nothing to show.',
        command: 'command',
        earlierLines: (count: number) => `… ${count.toLocaleString('en-US')} earlier ${count === 1 ? 'line' : 'lines'}`,
        moreLines: (count: number) => `… ${count.toLocaleString('en-US')} more ${count === 1 ? 'line' : 'lines'}`,
        lineCount: (count: number) => `${count.toLocaleString('en-US')} ${count === 1 ? 'line' : 'lines'}`,
        running: 'Running…',
        exit: (exitCode: unknown) => `exit ${exitCode}`,
        failed: 'Failed',
        done: 'Done',
        donePrintedNothing: 'Done · printed nothing',
        theFileCouldNotBe: 'The file could not be read.',
        showLess: 'Show less',
        showAllLines: (count: number) => `Show all ${count} lines`,
        couldNotLoadTheFullOutput: (message: string) => `Couldn't load the full output: ${message}`,
        showingTheOutputAsIt: 'Showing the output as it arrives; the whole of it loads when the step finishes.',
        loadingTheFullOutput: 'Loading the full output…',
        theFullOutputLoadsWhen: 'The full output loads when the desktop is connected.',
        theDesktopKeptTheStart: 'The desktop kept the start and the end of this output; the middle was cut.',
        newFile: 'New file',
        wholeFileWritten: 'Whole file written',
      },
      // mobile/src/features/conversations/usePhoneConversation.ts
      usePhoneConversation: {
        theDesktopDisconnectedCheckThe: "The desktop disconnected. Check the queue once it's back.",
        theDesktopDisconnectedCheckScheduled: "The desktop disconnected. Check scheduled messages once it's back.",
        theChatSServerRestarted: "The chat's server restarted and its agents stopped.",
        theChatSServerRestarted2: 'The desktop server restarted before your change was saved. Try again.',
        conversationClosed: 'Conversation closed.',
        conversationIsNotConnectedYet: 'Conversation is not connected yet.',
        reconnectBeforeUsingThisAction: 'Reconnect before using this action.',
        conversationChangedBeforeTheAction: 'Conversation changed before the action completed.',
        pairThisDesktopToOpen: 'Pair this desktop to open its conversation.',
        conversationUnavailable: 'Conversation unavailable.',
        tooManyPendingMessagesReconnect: 'Too many pending messages. Reconnect before sending more.',
        conversationIsNotConnected: 'Conversation is not connected.',
        couldNotLoadOlderMessages: 'Could not load older messages.',
        couldNotReadItIn: 'Could not read it in full.',
        thisMessageIsTooLarge: 'This message is too large for the desktop.',
        theDesktopIsBusyTry: 'The desktop is busy. Try again in a moment.',
        thisPhoneCanReadThis: 'This phone can read this conversation but not send to it.',
        thatModelIsNotIn: "That model is not in this chat's list on the desktop.",
        thisDesktopDoesNotSupport: 'This desktop does not support that. Update BuildDog there.',
        theDesktopDisconnectedBefore:
          'The desktop disconnected before answering. If the agent is still working, stop it again.',
        theDesktopDidNotTake: 'The desktop did not take that.',
        theDesktopCouldNotPass: 'The desktop could not pass this on.',
        theDesktopCouldNotStop: 'The desktop could not stop this agent.',
        desktopRefusedThisAction: 'Desktop refused this action.',
        theDesktopRefusedTheModel: 'The desktop refused the model.',
        theDesktopDisconnectedBefore2: 'The desktop disconnected before confirming the model.',
        theDesktopRefusedThePermission: 'The desktop refused the permission change.',
        theDesktopDisconnectedBefore3: 'The desktop disconnected before confirming the permission change.',
        theDesktopCouldNotAnswer: 'The desktop could not answer that. Try again.',
      },
      // mobile/src/features/conversations/photoPicks.ts
      photoPicks: {
        imageUploadFailed: 'Image upload failed.',
        photosLeftOut: (refused: number, picked: number, reasons: string) =>
          `${refused === 1 ? `One of the ${picked} photos was` : `${refused} of the ${picked} photos were`} left out. ${reasons}`,
        noRoomFor: (over: number, room: number) =>
          `${over === 1 ? 'One photo was' : `${over} photos were`} left out: the message had room for ${room} more.`,
        noneOfThePhotosUploaded: (count: number, reasons: string) => `None of the ${count} photos uploaded: ${reasons}`,
        didNotUpload: (names: string, reasons: string) => `${names} did not upload: ${reasons}`,
      },
      // mobile/src/features/conversations/pickChatFile.ts
      pickChatFile: {
        couldNotBeOpened: 'The file could not be opened.',
        couldNotBeRead: 'The file could not be read.',
      },
      // mobile/src/features/conversations/pickChatImage.ts
      pickChatImage: {
        cameraAccessIsRequiredTo: 'Camera access is required to take a photo.',
        photoAccessIsRequiredTo: 'Photo access is required to attach an image.',
        thePictureCouldNotBe: 'The picture could not be added.',
      },
      // mobile/src/features/conversations/toolOutput.ts
      toolOutput: {
        moreLines: (count: number) => `${count} more lines`,
        theRequestToRunThis: 'The request to run this was declined.',
        stoppedBeforeItFinished: 'Stopped before it finished.',
        theChangeShowsInFull: 'The change shows in full once it is read from the desktop.',
        unchangedLines: (count: number) => `${count} unchanged ${count === 1 ? 'line' : 'lines'}`,
        noMatches: 'No matches',
        nothingListed: 'Nothing listed',
        lineMoreCharacters: (line: string, more: string) => `${line} … ${more} more characters`,
        showAllLines: (total: string) => `Show all ${total} lines`,
        showSomeLines: (shown: string, total: string) => `Show ${shown} of ${total} lines`,
      },
      // mobile/src/features/conversations/chatMarks.ts
      chatMarks: {
        pullRequestStrip: (merged: boolean, number: number) => `${merged ? 'Merged' : 'Open'} PR #${number}`,
        open: 'open',
        merged: 'merged',
        closedWithoutMerging: 'closed without merging',
        moreOnThisChat: (others: unknown) => `${others} more on this chat.`,
        opensItInTheBrowser: 'Opens it in the browser.',
      },
      // mobile/src/features/conversations/chatPanelLogic.ts
      chatPanelLogic: {
        running: (count: number) => `${count} running`,
        running2: 'Running',
        starting: 'Starting',
        stopped: 'Stopped',
        noneRunning: 'None running',
        limitReached: 'Limit reached',
        inUse: 'In use',
      },
      // mobile/src/features/conversations/ChatMarkViews.tsx
      chatMarkViews: {
        options: 'Options',
        attach: 'Attach',
      },
      // mobile/src/features/conversations/cacheSaveHealth.ts
      cacheSaveHealth: {
        thisChatCouldNotBe: 'This chat could not be saved on the phone. Opening it again loads it from the desktop.',
      },
      // mobile/src/features/conversations/chatGrouping.ts
      chatGrouping: {
        recent: 'Recent',
        project: 'Project',
        date: 'Date',
      },
      // mobile/src/features/conversations/queuedSends.ts
      queuedSends: {
        notSent: 'Not sent',
        waitingForTheAgentsTurn: "Waiting for the agent's turn to end",
        pendingDelivery: 'Pending delivery…',
        queuedOnTheDesktopSends: 'Queued on the desktop · sends when this turn ends',
        queuingOnTheDesktop: 'Queuing on the desktop…',
        queuedGoesToTheDesktop: 'Queued · goes to the desktop when connected',
        queuedOnThisPhoneSends: 'Queued on this phone · sends when this turn ends',
        queuedOnThisPhoneSends2: 'Queued on this phone · sends when connected',
        thatMessageIsAlreadyOn: "That message is already on its way into the chat, so it can't be taken back.",
        notSentWritten: (written: string) => `Not sent · written ${written}`,
        notSentBecause: (failure: string) => `Not sent: ${failure}`,
      },
      // mobile/src/features/conversations/quoteLogic.ts
      quoteLogic: {
        selectTheWordsToQuote: 'Select the words to quote first.',
        thatPassageIsTooLong: 'That passage is too long to quote. Select less of it.',
      },
      // mobile/src/features/conversations/sendRules.ts
      sendRules: {
        thisRequestEndedWithThe:
          'This request ended with the session it belonged to (the server running the chat restarted). Send a message to carry on.',
        aMessageSteeredIntoThe: 'A message steered into the turn carries its words alone.',
        thisMessageIsTooLarge: 'This message is too large to send to the desktop.',
        thisMessageIsCharacters: (length: string, limit: string) =>
          `This message is ${length} characters; the desktop accepts at most ${limit}.`,
      },
      // mobile/src/features/conversations/sentPhotos.ts
      sentPhotos: {
        image: 'Image',
        imageNumber: (number: number) => `Image ${number}`,
      },
    },
    dictation: {
      // mobile/src/features/dictation/DictationButton.tsx
      dictationButton: {
        stopsListeningAndKeepsWhat: 'Stops listening and keeps what was heard.',
        dictateInsteadOfTyping: 'Dictate instead of typing.',
        stopDictating: 'Stop dictating',
        dictate: 'Dictate',
      },
      // mobile/src/features/dictation/dictationLogic.ts
      dictationLogic: {
        startingTheMicrophone: 'Starting the microphone…',
        listening: (source: string | null) => `Listening${source ? ` ${source}` : ''}…`,
        onThisPhone: 'on this phone',
        byApple: 'by Apple',
        byGoogle: 'by Google',
        didntCatchThatTapThe: 'Didn’t catch that. Tap the mic and speak.',
        dictationIsOffOnThis: 'Dictation is off on this iPhone. Turn it on in Settings › General › Keyboard.',
        thisPhoneHasNoSpeech: 'This phone has no speech recogniser. Install or update the Google app to dictate.',
        dictationNeedsAConnectionOn: 'Dictation needs a connection on this phone. Try again when it has one.',
        theMicrophoneIsInUse: 'The microphone is in use by something else.',
        dictationIsStillFinishingTry: 'Dictation is still finishing. Try again in a moment.',
        dictationStoppedTryAgain: 'Dictation stopped. Try again.',
        allowTheMicrophoneAndSpeech: 'Allow the microphone and speech recognition for BuildDog in Settings to dictate.',
        allowTheMicrophone: 'Allow the microphone for BuildDog in Settings to dictate.',
      },
    },
    diff: {
      // mobile/src/features/diff/useTurnDiff.ts
      useTurnDiff: {
        theDesktopCouldNotRead: "The desktop could not read this turn's changes.",
        thisFileIsntAmongThis: "This file isn't among this turn's changes.",
      },
      // mobile/src/features/diff/unifiedDiff.ts
      unifiedDiff: {
        theDesktopCouldNotRead: "The desktop could not read this turn's changes.",
      },
    },
    fleet: {
      // mobile/src/features/fleet/DesktopRow.tsx
      desktopRow: {
        activeDesktop: ', active desktop',
        revokedByTheDesktopPair: 'Revoked by the desktop. Pair again to reconnect.',
        removeFromThisPhone: (desktopName: unknown) => `Remove ${desktopName} from this phone`,
        removeFromPhone: 'Remove from phone',
      },
      // mobile/src/features/fleet/fleetLogic.ts
      fleetLogic: {
        sessionExpired: 'Session expired',
        revokedThisDevice: 'Revoked this device',
        pairAgain: 'Pair again',
      },
    },
    navigation: {
      // mobile/src/navigation/SessionDataProvider.tsx
      sessionDataProvider: {
        theDesktopDidNotAnswer: "The desktop didn't respond.",
        backlogUpdate: 'Backlog update',
        backlogItemUpdatedOnDesktop: 'Backlog item updated on desktop.',
        reconnectToADesktopSession: 'Reconnect to a desktop session before submitting commands.',
        failed: (label: string) => `${label} failed.`,
        theDesktopDidNotAnswer2: 'The desktop did not answer.',
        desktopRejectedTheBacklogUpdate: 'Desktop rejected the backlog update.',
        thisDeviceIsntPairedFor: "This device isn't paired for that action. Re-pair it with your desktop to enable it.",
      },
    },
    notices: {
      // mobile/src/features/notices/noticesLogic.ts
      noticesLogic: {
        needsApproval: (title: unknown) => `${title} needs approval`,
        askedAQuestion: (title: unknown) => `${title} asked a question`,
        finished: (title: unknown) => `${title} finished`,
      },
      // mobile/src/features/notices/NoticesScreen.tsx
      noticesScreen: {
        backToChats: 'Back to chats',
        notices: 'Notices',
        needsYou: (length: unknown) => `Needs you ${length}`,
        canWait: (length: unknown) => `Can wait ${length}`,
        open: 'Open',
        markAllRead: 'Mark all read',
        opensTheChatThatIs: 'Opens the chat that is waiting.',
        opensIt: 'Opens it.',
        noDesktopPaired: 'No desktop paired',
        nothingIsWaitingOnYou: 'Nothing is waiting on you.',
        nothingNewSinceYouLast: 'Nothing new since you last looked.',
      },
    },
    pairing: {
      // mobile/src/features/pairing/pairingPayload.ts
      pairingPayload: {
        pasteThePairingLinkFrom: 'Paste the pairing link from BuildDog on your desktop.',
        thePairingLinkHasNo: 'The pairing link has no endpoint.',
        thePairingLinkHasNo2: 'The pairing link has no pairing code.',
        thePairingLinkSEndpoint: "The pairing link's endpoint isn't a valid host and port.",
        thatIsNotABuildDog:
          'That is not a BuildDog pairing link. Scan the square in BuildDog → Settings → Remote, or paste its sprintengine-tailnet:// link.',
      },
      // mobile/src/features/pairing/PairingScanner.tsx
      pairingScanner: {
        cameraAccess: 'Camera access',
        scansTheSquareInStudio: 'Camera access is used to scan the QR code in BuildDog → Settings → Remote.',
        allowCamera: 'Allow camera',
        openSettings: 'Open Settings',
        enterTheLinkInstead: 'Enter the link instead',
        pointAtTheSquareIn: 'Point at the QR code in BuildDog → Settings → Remote',
      },
      // mobile/src/features/pairing/PairingScreen.tsx
      pairingScreen: {
        pairThisPhone: 'Pair this phone',
        scanTheSquareInStudio:
          'Scan the QR code in BuildDog → Settings → Remote, or tap or paste a pairing link. Both devices need Tailscale.',
        pairingLink: 'Pairing link',
        sprintengineTailnetPair: 'sprintengine-tailnet://pair?…',
        scanStudioSCode: 'Scan the desktop’s code',
        pairing: 'Pairing…',
        pairPhone: 'Pair phone',
        cancel: 'Cancel',
        pairOverYourTailnet: 'Pair over your tailnet?',
        pairsDirectlyWithADesktop: "Pairs directly with a desktop on your tailnet. Confirm only if it's yours.",
        tailnetEndpoint: 'Tailnet endpoint',
        confirmDesktop: 'Confirm desktop',
        theDesktopRefusedTheTailnet: 'The desktop refused the tailnet pairing.',
      },
      // mobile/src/features/pairing/WelcomeScreen.tsx
      welcomeScreen: {
        sprintEngine: 'BuildDog',
        pairWithStudioOnA: 'Pair with BuildDog on a desktop in your tailnet.',
        pairWithADesktop: 'Pair with a desktop',
      },
    },
    projects: {
      // mobile/src/features/projects/ProjectControl.tsx
      projectControl: {
        on: (desktopName: unknown) => ` on ${desktopName}`,
        switchProjectCurrent: (projectName: unknown, value: unknown) =>
          `Switch project. Current: ${projectName}${value}`,
        opensTheProjectSwitcher: 'Opens the project switcher',
        desktop: (desktopName: unknown) => `, desktop: ${desktopName}`,
        project: (projectName: unknown, value: unknown) => `Project: ${projectName}${value}`,
        projects: 'Projects',
        noProjectsYetPullTo: 'No projects yet. Pull to refresh.',
        starred: 'Starred',
        allProjects: 'All projects',
        desktop2: 'Desktop',
        switchesTheWholeAppTo: 'Switches the whole app to this project',
        unstar: (name: unknown) => `Unstar ${name}`,
        star: (name: unknown) => `Star ${name}`,
        noProject: 'No project',
        notOnThePairedDesktop: 'Not on the paired desktop',
      },
      // mobile/src/features/projects/worktreeProjectLogic.ts
      worktreeProjectLogic: {
        noProject: 'No project',
      },
    },
    pullRequests: {
      // mobile/src/features/pullRequests/PullRequestFileScreen.tsx
      pullRequestFileScreen: {
        filesChanged: 'Files changed',
        loadingDiff: 'Loading diff',
        loadingDiff2: 'Loading diff…',
        tryAgain: 'Try again',
        loading: 'Loading…',
        showMore: 'Show more',
        linesRead: (read: number, total: number) => `${read} of ${total} lines`,
        thisDesktopIsNoLonger: 'This desktop is no longer paired with this phone.',
        theDesktopDidNotAnswer: 'The desktop did not answer.',
      },
      // mobile/src/features/pullRequests/PullRequestScreen.tsx
      pullRequestScreen: {
        thisDesktopIsNoLonger: 'This desktop is no longer paired with this phone.',
        theDesktop: 'the desktop',
        updateStudioOnToRead: (value: unknown) => `Update BuildDog on ${value} to read pull requests here.`,
        theDesktopDidNotAnswer: "The desktop didn't respond.",
        pullRequest: 'Pull request',
        back: 'Back',
        loadingPullRequest: 'Loading pull request',
        loadingPullRequest2: 'Loading pull request…',
        tryAgain: 'Try again',
        openOnGitHub: 'Open on GitHub',
        checks: 'Checks',
        checks2: (text: unknown) => `Checks: ${text}`,
        reviewsAndComments: 'Reviews and comments',
        filesChanged: 'Files changed',
        theDesktopCouldnTRead: "The desktop couldn't read this pull request's files.",
        thisPullRequestChangesNo: 'This pull request changes no files.',
        addedRemoved: (path: unknown, status: unknown, additions: unknown, deletions: unknown) =>
          `${path}, ${status}, ${additions} added, ${deletions} removed`,
        untitledPullRequest: 'Untitled pull request',
        byAuthor: (author: string) => `by ${author}`,
        openedAt: (when: string) => `opened ${when}`,
        hasConflictsWithItsBase: 'Has conflicts with its base',
        checkState: (name: string, failing: boolean, required: boolean) =>
          `${name}, ${failing ? 'failing' : 'running'}${required ? ', required' : ''}`,
        required: 'required',
        commented: 'commented',
        verdicts: { approved: 'approved', changesRequested: 'asked for changes', commented: 'reviewed' },
        fileCount: (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`,
        moreNotListed: (count: number) => `${count} more not listed. See every file on GitHub.`,
      },
      // mobile/src/features/pullRequests/pullRequestView.ts
      pullRequestView: {
        merged: 'Merged',
        closed: 'Closed',
        draft: 'Draft',
        open: 'Open',
        noChecks: 'No checks',
        allPassed: (total: number) => `All ${total} passed`,
        approved: 'Approved',
        changesRequested: 'Changes requested',
        reviewRequired: 'Review required',
        askingForChanges: (changesRequested: number) => `${changesRequested} asking for changes`,
        noReviewsYet: 'No reviews yet',
        noCommentsYet: 'No comments yet',
        n1CommentOrReview: '1 comment or review',
        commentsAndReviews: (total: number) => `${total} comments and reviews`,
        approvals: (approved: number) => `${approved} ${approved === 1 ? 'approval' : 'approvals'}`,
        commented: (commented: number) => `${commented} commented`,
      },
    },
    scheduled: {
      // mobile/src/features/scheduled/schedulePage.ts
      schedulePage: {
        sendThisMessageLater: 'Send this message later',
        startThisChatLater: 'Start this chat later',
        custom: 'Custom…',
        dontSchedule: "Don't schedule",
        back: 'Back',
      },
      // mobile/src/features/scheduled/schedulePick.ts
      schedulePick: {
        noSuchDateSoIt: "Invalid date — this schedule won't run",
        thatTimeHasPassed: 'That time has passed',
      },
      // mobile/src/features/scheduled/ScheduleSheet.tsx
      scheduleSheet: {
        once: 'Once',
        daily: 'Daily',
        weekly: 'Weekly',
        monthly: 'Monthly',
        cron: 'Cron',
        schedule: 'Schedule',
        done: 'Done',
        howOften: 'How often',
        on: 'On',
        daysOfTheWeek: 'Days of the week',
        onDay: 'On day',
        daysOfTheMonth: 'Days of the month',
        at: 'At',
        time: '+ Time',
        whatThisScheduleDoes: 'What this schedule does',
        next: 'Next ',
        theLastValidScheduleStays: 'The last valid schedule stays until this one is valid.',
        quickTimes: 'Quick times',
        theDayBefore: 'The day before',
        theDayAfter: 'The day after',
        whenItSends: 'When it sends',
        thatTimeHasPassedPick: 'That time has passed — pick one ahead.',
        sendAt: 'Send at',
        sends: (words: unknown) => `Sends ${words}`,
        donTScheduleSendAs: "Don't schedule, send as usual",
        scheduleNext: (words: unknown, value: unknown) => `Schedule: ${words}, next ${value}`,
        schedule2: (message: unknown) => `Schedule: ${message}`,
        stopScheduling: 'Stop scheduling',
        changeWhenItRuns: 'Change when it runs.',
        timeOfDay: 'Time of day',
        remove: (clock: unknown, meridiem: unknown) => `Remove ${clock} ${meridiem}`,
        cronSchedule: 'Cron schedule',
        yourTime: 'Your time · ',
        monday: 'Monday',
        tuesday: 'Tuesday',
        wednesday: 'Wednesday',
        thursday: 'Thursday',
        friday: 'Friday',
        saturday: 'Saturday',
        sunday: 'Sunday',
      },
      // mobile/src/features/scheduled/ScheduledAgentsScreen.tsx
      scheduledAgentsScreen: {
        backToSettings: 'Back to settings',
        scheduled: 'Scheduled',
        newScheduledAgent: 'New scheduled agent',
        readingTheDesktopsScheduledAgents: "Reading the desktops' scheduled agents",
        noScheduledAgentsYetEach: 'No scheduled agents yet.',
        runNowPauseResumeOr: 'Run now, pause, resume or close it.',
        in: (title: unknown, projectName: unknown, scheduleStatusLine: unknown) =>
          `${title}, in ${projectName}. ${scheduleStatusLine}.`,
        scheduledAgent: 'Scheduled agent',
        runNow: 'Run now',
        resumeSchedule: 'Resume schedule',
        pauseSchedule: 'Pause schedule',
        closeSchedule: 'Close schedule',
        closeScheduleKeepsChats: 'This stops the schedule for good. The chats it started are kept.',
        theDesktopDidNotAnswer: 'The desktop did not answer.',
        theDesktopRefusedIt: 'The desktop refused it.',
        startedItsChatIsIn: 'Started — its chat is in your list.',
        pausedARunAlreadyGoing: 'Paused. A run already going carries on.',
        resumedItRunsAtIts: 'Resumed. It runs at its next time.',
        closedItWillNotRun: 'Closed. It will not run again.',
        paused: 'Paused',
      },
      // mobile/src/features/scheduled/sendTime.ts
      sendTime: {
        in1Hour: 'In 1 hour',
        in3Hours: 'In 3 hours',
        in5Hours: 'In 5 hours',
        tomorrow9AM: 'Tomorrow 9 AM',
        in30Minutes: 'In 30 minutes',
        thisEvening: 'This evening',
        tomorrowMorning: 'Tomorrow morning',
        mondayMorning: 'Monday morning',
        sun: 'Sun',
        mon: 'Mon',
        tue: 'Tue',
        wed: 'Wed',
        thu: 'Thu',
        fri: 'Fri',
        sat: 'Sat',
        jan: 'Jan',
        feb: 'Feb',
        mar: 'Mar',
        apr: 'Apr',
        may: 'May',
        jun: 'Jun',
        jul: 'Jul',
        aug: 'Aug',
        sep: 'Sep',
        oct: 'Oct',
        nov: 'Nov',
        dec: 'Dec',
        today: 'Today',
        tomorrow: 'Tomorrow',
        inUnderAMinute: 'in under a minute',
      },
      // mobile/src/features/scheduled/scheduledMessages.ts
      scheduledMessages: {
        sending: 'Sending…',
        sendsWhenThisTurnEnds: 'Sends when this turn ends',
        couldntSend: (reason: string) => `Couldn't send: ${reason || 'the chat refused it'}.`,
        sends: (when: string) => `Sends ${when}`,
      },
    },
    session: {
      // mobile/src/features/session/SessionStatusScreen.tsx
      sessionStatusScreen: {
        desktopConnected: 'Desktop connected',
        continue: 'Continue',
        reconnectDesktop: 'Reconnect desktop',
        pairAgainToKeepDriving: 'Pair again to keep driving it from this phone.',
        pairAgain: 'Pair again',
        sessionExpiredPairAgainTo: 'Session expired. Pair again to refresh it.',
        pairDesktop: 'Pair desktop',
        theDesktopRevokedThisPhone: 'The desktop revoked this phone. Pair again.',
        switchDesktop: 'Switch desktop',
        connectionDetails: 'Connection details',
        removePairing: 'Remove pairing',
      },
    },
    settings: {
      // mobile/src/features/settings/AppearanceScreen.tsx
      appearanceScreen: {
        backToSettings: 'Back to settings',
        appearance: 'Appearance',
        useAppearance: (value: unknown) => `Use ${value} appearance`,
        agents: 'Agents',
        agentCharacters: 'Agent characters',
        couldnTSaveThisChoice: "Couldn't save this choice; it lasts until you close the app.",
      },
      // mobile/src/features/settings/ChatGroupingScreen.tsx
      chatGroupingScreen: {
        backToSettings: 'Back to settings',
        groupChats: 'Group chats',
        listChatsNewestFirst: 'List chats newest first',
        groupChatsByProject: 'Group chats by project',
        groupChatsByDate: 'Group chats by date',
      },
      // mobile/src/features/settings/DesktopBrowserTabs.tsx
      desktopBrowserTabs: {
        browserTabs: 'Browser tabs on this desktop',
        none: 'No browser tabs are open.',
        playingSound: 'Playing sound',
        onScreen: 'On screen',
        openFor: (duration: unknown) => `open ${duration}`,
        close: (name: unknown) => `Close ${name}`,
        couldNotClose: 'The desktop did not close that tab.',
      },
      // mobile/src/features/settings/DesktopDetailScreen.tsx
      desktopDetailScreen: {
        backToDesktops: 'Back to desktops',
        desktop: 'Desktop',
        thisDesktopIsNoLonger: 'This desktop is no longer paired with the phone.',
        tailnet: ' · tailnet',
        nameOnThisPhone: 'Name on this phone',
        onlyThisPhoneSeesThis: 'Only this phone sees this name.',
        desktopName: 'Desktop name',
        endpoint: 'Endpoint',
        thisPhone: 'This phone',
        lastSeen: 'Last seen',
        protocol: 'Protocol',
        transport: 'Transport',
        storage: 'Storage',
        useThisDesktop: 'Use this desktop',
        pairAnotherDesktop: 'Pair another desktop',
        forgetThisDesktop: 'Forget this desktop',
        removesThisDesktopFromThis:
          'This removes the desktop from this phone only. To end the pairing on the desktop too, revoke this phone there.',
        desktopState: 'desktop state',
        noScopes: 'no scopes',
        chats: 'chats',
        chatsReading: 'chats (reading)',
        backlog: 'backlog',
      },
      // mobile/src/features/settings/DesktopsScreen.tsx
      desktopsScreen: {
        backToSettings: 'Back to settings',
        pairedDesktops: 'Paired desktops',
        noDesktopsArePairedWith: 'No desktops are paired with this phone.',
        pairAnotherDesktop: 'Pair another desktop',
        pairADesktop: 'Pair a desktop',
      },
      // mobile/src/features/settings/SettingsScreen.tsx
      settingsScreen: {
        back: 'Back',
        settings: 'Settings',
        desktops: 'Desktops',
        endpointsThisPhoneSId: "Endpoints, this phone's id, and pairing.",
        pairedDesktops: 'Paired desktops',
        devServersADesktopPublishes: 'Dev servers a desktop publishes on your tailnet.',
        web: 'Web',
        agentsDesktopsRunOnA: 'Agents desktops run on a schedule',
        scheduledAgents: 'Scheduled agents',
        boardsAgentsDrewOnDesktop: 'Boards agents drew on desktop Canvases',
        canvases: 'Canvases',
        general: 'General',
        appearance: 'Appearance',
        newestFirstByProjectOr: 'Newest first, by project, or by date.',
        groupChats: (value: unknown) => `Group chats: ${value}`,
        groupChats2: 'Group chats',
        steerWhileAnAgentWorks: 'Steer while an agent works',
        steerOn:
          'A message you send while the agent works goes into its current turn. Long-press send to queue it instead.',
        steerOff:
          'A message you send while the agent works waits until the turn ends. Long-press send to steer it in now.',
        buildDog: (version: string, build: string | null) =>
          build ? `BuildDog ${version} (${build})` : `BuildDog ${version}`,
      },
    },
    updates: {
      // mobile/src/features/updates/apkUpdateLogic.ts
      apkUpdateLogic: {
        couldnTDownloadTheUpdate: "Couldn't download the update",
        thePhoneLooksOfflineTry: 'The phone looks offline. Try again once connected.',
        theDownloadStoppedEarlyTry: 'The download stopped early. Try again.',
        theUpdateDidnTMatch: "The update didn't match its checksum",
        theDownloadWasDamagedOr: 'The download was damaged or altered, so it was deleted. Try again.',
        theUpdateWasnTThe: "The update wasn't the build it said it was",
        deletedWithoutOpeningItTry: 'Deleted without opening it. Try again later.',
        theUpdateIsnTSigned: "The update isn't signed by BuildDog",
        itWasDeletedWithoutBeing: 'It was deleted without being opened.',
        notEnoughSpaceToInstall: 'Not enough space to install',
        freeSomeStorageOnThe: 'Free some storage on the phone, then try again.',
        thisPhoneAlreadyHasA: 'This phone already has a newer build',
        nothingWasInstalled: 'Nothing was installed.',
        androidDidnTInstallThe: "Android didn't install the update",
        tryAgainFromTheUpdate: 'Try again from the update button.',
        download: (name: unknown) => `Download ${name}`,
        downloadingTheUpdate: (percent: unknown) => `Downloading the update (${percent}%)`,
        checkingTheUpdate: 'Checking the update',
        install: (name: unknown) => `Install ${name}`,
        openingTheInstaller: 'Opening the installer',
        oneTimeReinstallNeeded: 'One-time reinstall needed',
        updateName: (version: string | null) => (version ? `update ${version}` : 'the update'),
      },
      // mobile/src/features/updates/useAppUpdate.tsx
      useAppUpdate: {
        reinstallOnceToGetUpdates: 'Reinstall once to get updates',
        notNow: 'Not now',
        openDownload: 'Open download',
        allowUpdates: 'Allow updates',
        openSettings: 'Open settings',
      },
    },
    web: {
      // mobile/src/features/web/webTargetsLogic.ts
      webTargetsLogic: {
        localhost: (localPort: unknown) => `localhost:${localPort}`,
      },
      // mobile/src/features/web/WebTargetsScreen.tsx
      webTargetsScreen: {
        backToSettings: 'Back to settings',
        web: 'Web',
        noWebPagesSharedYet:
          "No web pages shared yet. Share a dev server from a desktop's browser tab and it shows here.",
        openOnInYourBrowser: (label: unknown, shortMachineName: unknown) =>
          `Open ${label} on ${shortMachineName} in your browser`,
      },
    },
    storage: {
      // mobile/src/storage/conversationCacheModel.ts
      conversationCacheModel: {
        pendingMessagesExceedLocalStorage: 'Pending messages exceed local storage. Reconnect before sending more.',
        existingConversationCacheIs: 'Existing conversation cache is unreadable; its queued messages were preserved.',
        localMessageQueueIsFull: 'Local message queue is full. Reconnect before opening another queue.',
        conversationCacheRevisionLimit: 'Conversation cache revision limit reached.',
        conversationCacheExceedsLocalStorage: 'Conversation cache exceeds local storage.',
      },
      // mobile/src/storage/sessionStore.ts
      sessionStore: {
        themeNotPersisted: 'Secure storage is unavailable; the theme preference was not persisted.',
        agentCharactersNotPersisted: 'Secure storage is unavailable; the agent characters setting was not persisted.',
      },
    },
    theme: {
      // mobile/src/theme/ThemeProvider.tsx
      themeProvider: {
        system: 'System',
        light: 'Light',
        dark: 'Dark',
      },
    },
  },
  remote: {
    // src/renderer/src/components/remote/MachineRow.tsx
    machineRow: {
      live: 'Live',
      thisDevice: 'This device',
      revoke: 'Revoke',
      pair: 'Pair',
      scopesGrantedTo: (name: unknown) => `Scopes granted to ${name}`,
      grantedScopes: 'Granted scopes',
      notGranted: 'Not granted',
      grant: 'Grant',
      whatYouCanDoThere: 'What you can do there',
      scopes: (count: number) => (count === 1 ? '1 scope' : `${count} scopes`),
    },
    // src/renderer/src/components/remote/OutboundPairRequestCard.tsx
    outboundPairRequestCard: {
      couldNotStopWaiting: 'Could not stop waiting',
      waiting: 'Waiting',
      waitingFor: 'Waiting for ',
      pairingCodeTypeItThere: 'Pairing code: type it on that machine',
      code: (comparisonCode: unknown) => `Code ${comparisonCode}`,
      allowingItAlsoLets: 'Allowing it also lets ',
      driveThisDevice: ' drive this device.',
      didNotRespondInTime: (machineName: unknown) =>
        `${machineName} didn't respond in time. Try again when someone is at that machine.`,
      typeCodeOnMachine: (machineName: unknown) => `Type this code on ${machineName} to allow it.`,
      lapsed: 'Lapsed',
      stopping: 'Stopping…',
      stopWaiting: 'Stop waiting',
    },
    // src/renderer/src/components/remote/pairRouteModel.ts
    pairRouteModel: {
      asleep: 'Asleep',
      studioNotReachable: "BuildDog isn't reachable — turn on Remote on that machine",
    },
    // src/renderer/src/components/remote/PairDeviceModal.tsx
    pairDeviceModal: {
      aPhoneOrAnotherDevice: 'A phone or another device — make a link',
      pairADevice: 'Pair a device',
      pairWith: 'Pair with',
      cancel: 'Cancel',
      askToPair: 'Ask to pair',
      createLink: 'Create link',
    },
    // src/renderer/src/components/remote/pairRequestAnswer.ts
    pairRequestAnswer: {
      couldNotApproveThePair: 'Could not approve the pair request',
      couldNotDeclineThePair: 'Could not decline the pair request',
    },
    // src/renderer/src/components/remote/PairRequestCard.tsx
    pairRequestCard: {
      signInRequest: 'Sign-in request',
      pairRequest: 'Pair request',
      accessGoesTo: 'Access goes to',
      callsItself: 'Calls itself',
      onlyAllowASignIn: 'Only allow a sign-in you just started. It lasts 30 days.',
      enterTheCodeShownOn: 'Enter the code shown on ',
      codeShownOn: (codeSource: unknown) => `Code shown on ${codeSource}`,
      askerAddress: (asker: unknown, unverified: boolean, viaServe: boolean) =>
        `${asker}${unverified ? ' (unverified)' : ''}${viaServe ? ' (as Tailscale Serve reports it)' : ''}`,
      wantsAccessToThisCopy: 'wants access to this copy of BuildDog',
      asksToPair: 'asks to pair',
      signInPageOpenedOn: 'Sign-in page opened on',
      tailnetNode: 'Tailnet node',
      addressUnverified: 'Address (unverified)',
      anMCPClientOn: (asker: unknown, redirectHost: unknown) => `An MCP client on ${asker} (${redirectHost})`,
      whoeverRunsItGetsThe: (redirectHost: unknown) => `${redirectHost} — whoever runs it gets the access`,
      afterWrongCodesTheRequest: (attempts: unknown) => `After ${attempts} wrong codes, the request is declined.`,
      lapsed: 'Lapsed',
      declining: 'Declining…',
      decline: 'Decline',
      allowing: 'Allowing…',
      allow: 'Allow',
      theSignInPage: 'the sign-in page',
    },
    // src/renderer/src/components/remote/PairRequestToastAccept.tsx
    pairRequestToastAccept: {
      codeShownOn: (codeSource: unknown) => `Code shown on ${codeSource}`,
      declining: 'Declining…',
      decline: 'Decline',
      allowing: 'Allowing…',
      allow: 'Allow',
      typeTheCodeShownOn:
        'Type the code shown on its sign-in page. Allow gives it read-only access; to give it more, answer from Remote.',
      typeTheCodeItIs: 'Type the code it is showing.',
      theSignInPage: 'the sign-in page',
    },
    // src/renderer/src/components/remote/ScopePicker.tsx
    scopePicker: {
      readOnly: 'Read only',
      standard: 'Standard',
      permissions: 'Permissions',
      permissionPreset: 'Permission preset',
    },
    // src/renderer/src/components/remote/scopePickerModel.ts
    scopePickerModel: {
      viewWorkspaces: 'View workspaces',
      workspacesAgentsBranchesAndFiles: 'Workspaces, agents, branches and files.',
      operateWorkspaces: 'Operate workspaces',
      launchAgentsAndOpenWorkspaces: 'Launch agents and open workspaces.',
      viewBacklog: 'View backlog',
      itemsEpicsAndTriage: 'Items, epics and triage.',
      operateBacklog: 'Operate backlog',
      editAssignAndSetStatus: 'Edit, assign and set status.',
      viewConversations: 'View conversations',
      readChatTranscriptsToolDetails: 'Read chat transcripts, tool details and diffs.',
      operateConversations: 'Operate conversations',
      sendMessagesStopTurnsAnswer: 'Send messages, stop turns, answer approvals and questions.',
      itCanReadChatsHere: 'It can read chats here but not send to them.',
      itCantSeeChatsHere: "It can't see chats here.",
    },
  },
  settings: {
    // src/renderer/src/components/settings/addThirdPartyModuleFromFolder.ts
    addThirdPartyModuleFromFolder: {
      canTInstallExtensionsIn: "Can't install extensions in this build.",
      couldnTInstallTheExtension: "Couldn't install the extension.",
      cannotLoadDevelopmentFolders: 'This copy of BuildDog cannot load development folders.',
    },
    // src/renderer/src/components/settings/AgentBrowserSettings.tsx
    agentBrowserSettings: {
      builtInBrowser: 'Built-in browser',
      letAgentsUseTheBuilt: 'Let agents use the built-in browser',
      agentsCanOpenReadAnd: 'Agents that are already running pick up this change in their next session.',
      showThePageWhileAn: 'Show the page while an agent uses it',
      closeUnusedTabs: 'Close tabs left unused',
      closeUnusedTabsAfter: 'Close browser tabs left unused after',
      afterHours: (hours: number) =>
        hours % 24 === 0
          ? hours === 24
            ? 'After 1 day'
            : hours === 168
              ? 'After 1 week'
              : `After ${hours / 24} days`
          : `After ${hours} hours`,
      never: 'Never',
    },
    // src/renderer/src/components/settings/AgentClisSection.tsx
    agentClisSection: {
      machine: 'Machine',
      loadingAgentCLIs: 'Loading agent CLIs…',
      thePluginRegistryCouldNot: 'The plugin registry could not be loaded.',
      retry: 'Retry',
      noAgentPluginsAreInstalled: 'No agent plugins are installed.',
      refresh: 'Refresh',
      agentCLIs: 'Agent CLIs',
      agentCLIsOn: (label: unknown) => `Agent CLIs on ${label}`,
      install: 'Install',
      updateAvailable: (displayName: unknown, latestVersion: unknown) =>
        `${displayName} — update available: ${latestVersion}`,
      update: 'Update now',
      howToUpdate: 'How to update',
      updateAvailableChip: (latestVersion: unknown) => `Update available · ${latestVersion}`,
      commandOverride: 'Command override',
      commandOverrideOn: (displayName: unknown, label: unknown) => `${displayName} command override on ${label}`,
      commandOverride2: (displayName: unknown) => `${displayName} command override`,
      aPIKeyIsSaved: (displayName: unknown) => `${displayName} API key is saved`,
      aPIKey: ' API key',
      pasteAPIKey: 'Paste API key',
      setByAnEnvironmentVariable: 'Set by an environment variable. Change it there.',
      keptUntilTheAppQuits: 'BuildDog keeps this key only until you quit the app.',
      agentClisCouldNotBeChecked: (machineLabel: string | null, error: unknown) =>
        `Agent CLIs could not be checked${machineLabel === null ? '' : ` on ${machineLabel}`}: ${error}`,
      installedFromAFolder: 'installed from a folder',
      aPIKeySaved: 'API key saved.',
      aPIKeyRemoved: 'API key removed.',
      removing: 'Removing…',
      remove: 'Remove',
      saving: 'Saving…',
      save: 'Save',
    },
    // src/renderer/src/components/settings/CliUpdatePanel.tsx
    cliUpdatePanel: {
      updating: (displayName: unknown) => `Updating ${displayName}…`,
      progress: (displayName: unknown) => `${displayName} update progress`,
      starting: 'Starting…',
      updateOutput: (displayName: unknown) => `${displayName} update output`,
      retry: 'Retry',
      copyCommand: (displayName: unknown) => `Copy the command that updates ${displayName}`,
      runItYourselfTitle: (displayName: unknown) => `Update ${displayName} yourself`,
      stillOutOfDate: (displayName: unknown) => `${displayName} is still out of date`,
      didNotUpdate: (displayName: unknown) => `${displayName} did not update`,
      didNotFinish: 'The update did not finish.',
      commandStopped: 'The update command stopped with an error. Show details has what it printed.',
      alreadyUpToDate: (displayName: unknown, version: unknown) =>
        version ? `${displayName} is already up to date (${version}).` : `${displayName} is already up to date.`,
      cannotRunIt: (displayName: unknown, latest: unknown) =>
        `${latest} is out. BuildDog cannot update this copy of ${displayName}; run this yourself:`,
      orRunItYourself: 'Or run this yourself:',
    },
    // src/renderer/src/components/settings/AgentSyncSection.tsx
    agentSyncSection: {
      syncInstructions: "Keep each agent's instructions file the same on your paired machines",
      applyWithoutAsking: 'Take updates from your other machines without asking',
      runtimeNames: {
        'claude-code': 'Claude Code',
        codex: 'Codex',
        opencode: 'OpenCode',
        gemini: 'Gemini CLI',
        antigravity: 'Antigravity',
      } as Record<string, string>,
      files: 'Agent instructions files',
      update: (fileName: string, machine: string) => `${fileName} from ${machine}`,
      conflict: (fileName: string, machine: string) => `${fileName} changed here and on ${machine}`,
      updateWaiting: (fileName: string, machine: string) => `An update to ${fileName} is waiting from ${machine}`,
      sync: 'Sync',
      tooLarge: (path: string) => `${path} is larger than 1 MB, so it is not synced.`,
      notText: (path: string) => `${path} is not plain text, so it is not synced.`,
      fileFor: (runtime: string) => `The instructions file for ${runtime}`,
      couldNotChange: (why: string) => `The setting did not change. ${why}`,
      couldNotOpen: (why: string) => `The two files could not be shown. ${why}`,
    },
    // src/renderer/src/components/settings/AgentNotificationsSetting.tsx
    agentNotificationsSetting: {
      off: 'Off',
      banner: 'Banner',
      bannerAndSound: 'Banner and sound',
      notifyWhenAChatFinishes: 'Notify when a chat finishes or needs you',
    },
    // src/renderer/src/components/settings/AppThemePicker.tsx
    appThemePicker: {
      theme: 'Theme',
    },
    // src/renderer/src/components/settings/AppVersionRow.tsx
    appVersionRow: {
      sprintEngineStudio: 'BuildDog ',
      releaseNotes: 'Release notes',
      downloadSprintEngineStudio: (next: unknown) => `Download BuildDog ${next}`,
      downloadTheUpdate: 'Download the update',
      download: 'Download',
      retryCheck: 'Retry check',
      checkForUpdates: 'Check for updates',
      retryTheUpdateCheck: 'Retry the update check',
      downloadingSprintEngineStudio: (next: unknown) => `Downloading BuildDog ${next}`,
      downloadingTheUpdate: 'Downloading the update',
      restarting: 'Restarting…',
      restartToUpdate: 'Restart to update',
      statusLoading: 'loading',
      unpackagedBuild: 'unpackaged build',
      installingUpdate: (version: string | null | undefined) => (version ? `installing ${version}…` : 'installing…'),
      readyToInstall: (version: string | null | undefined) =>
        version ? `${version} ready to install` : 'ready to install',
      statusChecking: 'checking…',
      updateAvailable: (version: string | null | undefined) => (version ? `${version} available` : 'update available'),
      downloadingUpdate: (version: string | null | undefined, percent: number) =>
        version ? `downloading ${version} · ${percent}%` : `downloading · ${percent}%`,
      statusUpToDate: 'up to date',
      checkFailed: 'check failed',
      checkedAgo: (ago: string) => `checked ${ago || 'just now'}`,
      notCheckedYet: 'not checked yet',
      stable: 'Stable',
      nightly: 'Nightly',
      development: 'Development',
      unknown: 'Unknown',
    },
    // src/renderer/src/components/settings/ArtifactsSettingsTab.tsx
    artifactsSettingsTab: {
      off: 'Off',
      gitHubPages: 'GitHub Pages',
      cloudflarePages: 'Cloudflare Pages',
      artifacts: 'Artifacts',
      setUpArtifactsInThe: 'Set up artifacts in the desktop app on the publishing machine.',
      host: 'Host',
      whereArtifactsAreHosted: 'Where artifacts are hosted',
      saved: 'Saved.',
      theGalleryIsAt: 'The gallery is at',
      repository: 'Repository',
      theSiteIsPublicEven:
        'Anyone can open the site, even when the repository is private, unless GitHub Enterprise Cloud limits it. Private repositories need a paid plan.',
      aPIToken: 'API token',
      needsCloudflarePagesEditPermission: 'The token needs the Cloudflare Pages Edit permission.',
      keptForThisSession: 'Secure storage is unavailable, so BuildDog keeps the token for this session only.',
      createAToken: 'Create a token',
      pagesEditToken: 'Pages Edit token',
      cancel: 'Cancel',
      saved2: 'Saved',
      replace: 'Replace',
      account: 'Account',
      cloudflareAccount: 'Cloudflare account',
      chooseAnAccount: 'Choose an account',
      project: 'Project',
      sourceRepository: 'Source repository',
      gitGithubComAcmeArtifacts: 'git@github.com:acme/artifacts.git',
      studioKeepsTheSiteSource:
        'BuildDog keeps the site’s source and history in this repository. Without one, the source stays on this computer.',
      theSiteIsPublicTo:
        'The site is public. To require sign-in, add a self-hosted app in Zero Trust ▸ Access ▸ Applications for',
      pagesDev: '.pages.dev',
      andAnyCustomDomainThat: ' (and any custom domain) that allows your email.',
      whatTheSetUpFound: 'What the set-up found',
      steps: 'Steps',
      testing: 'Testing…',
      test: 'Test',
      settingUp: 'Setting up…',
      save: 'Save',
      httpsGithubComAcmeArtifacts: 'https://github.com/acme/artifacts',
      hideAdvanced: 'Hide advanced',
      advanced: 'Advanced',
      toDo: 'To do',
      failed: 'Failed',
      setUpTheGalleryIs: (siteUrl: unknown) => `Set up. The gallery is at ${siteUrl}.`,
      readyToPublishWithSomething: 'Ready to publish, with something left to do.',
      readyToPublishTheSetting: 'Ready to publish. The setting is not saved until you Save.',
      ok: 'OK',
    },
    // src/renderer/src/components/settings/AutomationServerSettings.tsx
    automationServerSettings: {
      automation: 'Automation',
      bridgeCommand: 'Bridge command',
      copyTheBridgeCommand: 'Copy the bridge command',
      alwaysOn: 'Always on',
      off: 'Off',
    },
    // src/renderer/src/components/settings/BrowseStorefront.tsx
    browseStorefront: {
      theInstallCouldNotBe: 'The install could not be completed.',
      updateAndRestartToInstall: 'Update and restart to install extensions.',
      couldNotVerifyThisExtension: 'Could not verify this extension.',
      provides: 'Provides',
      openAWorkspaceToInstall: 'Open a workspace to install this extension.',
      addsItsSkillsToThis: 'Its slash commands work only in Claude Code.',
      viewSource: 'View source',
      cancel: 'Cancel',
      skills: 'Skills · ',
      unsigned: 'Unsigned',
      verified: 'Verified',
      community: 'Community',
      showFewer: 'Show fewer',
      showMore: (hiddenCount: unknown) => `Show ${hiddenCount} more`,
    },
    // src/renderer/src/components/settings/BrowsersSettings.tsx
    browsersSettings: {
      removeThisBrowser: 'Remove this browser?',
      remove: (name: unknown) => `Remove ${name}?`,
      disconnectsThisBrowserNowPair: 'Disconnects this browser now. Pair it again to reconnect.',
      disconnectsItNowPairIt: 'Disconnects it now. Pair it again to reconnect.',
      remove2: 'Remove',
      browsers: 'Browsers',
      asksToPair: (name: unknown) => `${name} asks to pair`,
      theCodeShows: (name: unknown) => `The code ${name} shows`,
      letIn: 'Allow',
      decline: 'Decline',
      thisBrowser: (name: unknown) => `${name} (this browser)`,
      pairAnotherBrowser: 'Pair another browser',
      thatDidNotWork: 'That did not work.',
      overTheTailnet: 'Over the tailnet',
      onThisMachine: 'On this machine',
      typeTheSixDigitsItShows: 'type the six digits it shows',
      lastSeen: (when: string) => `last seen ${when}`,
      pairingEnds: (when: string) => `pairing ends ${when}`,
    },
    // src/renderer/src/components/settings/ChatAppearanceRows.tsx
    chatAppearanceRows: {
      chatTextContrast: 'Chat text contrast',
      resetTo: (DEFAULT_CHAT_CONTRAST: unknown) => `Reset to ${DEFAULT_CHAT_CONTRAST}%`,
      resetChatTextContrastTo: (DEFAULT_CHAT_CONTRAST: unknown) =>
        `Reset chat text contrast to ${DEFAULT_CHAT_CONTRAST}%`,
      chatWidth: 'Chat width',
      comfortable: 'Comfortable',
      wide: 'Wide',
      full: 'Full',
      clock: 'Clock',
      system: 'System',
      n12Hour: '12-hour',
      n24Hour: '24-hour',
      showReplies: 'Show replies',
      asTheyReWritten: 'As they’re written',
      aParagraphAtATime: 'A paragraph at a time',
    },
    // src/renderer/src/components/settings/CliInstallControl.tsx
    cliInstallControl: {
      detected: (displayName: unknown) => `${displayName} detected`,
      notFound: (displayName: unknown) => `${displayName} not found`,
      reCheck: 'Re-check',
      install: 'Install',
      loading: ' Loading…',
      noInstallerForThisPlatform: <T>(binary: T, hostDriven: boolean) =>
        [
          'No installer for this platform. Install ',
          binary,
          ` yourself, then set its path ${hostDriven ? 'in Settings → Agents.' : 'above.'}`,
        ] as const,
      installMethod: (displayName: unknown) => `${displayName} install method`,
      cancel: 'Cancel',
      willRun: 'Will run:',
      installing: 'Installing…',
      runInstall: 'Run install',
      starting: 'Starting…',
      noAutomaticInstallerFor: (displayName: string) =>
        `No automatic installer is available for ${displayName} on this platform.`,
      isUnavailableBecause: (method: string, reason: string) => `${method} is unavailable — ${reason}`,
      isUnavailableOnThisMachine: (method: string) => `${method} is unavailable on this machine.`,
      checkingFor: (binary: string) => `Checking for ${binary}…`,
      detecting: 'Detecting…',
      nameDetected: (displayName: string, versionSuffix: string) => `${displayName} detected${versionSuffix}`,
      unavailable: 'unavailable',
      detectedVersion: (versionSuffix: string) => `Detected${versionSuffix}`,
      notFoundAlone: 'Not found',
      installDidNotCompleteSee: 'Install did not complete. See the log above.',
    },
    // src/renderer/src/components/settings/CliModelList.tsx
    cliModelList: {
      modelsFor: (name: unknown) => `Models for ${name}`,
      models: 'Models',
      models2: (name: unknown) => `${name} models`,
      newChats: 'New chats',
      modelCount: (count: number) => (count === 1 ? '1 model' : `${count} models`),
      favouriteCount: (count: number) => (count === 1 ? '1 favourite' : `${count} favourites`),
      hiddenCount: (count: number) => `${count} hidden`,
      needUpdateCount: (count: number) => (count === 1 ? '1 needs an update' : `${count} need an update`),
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      filter: 'Filter',
      filterModels: (name: unknown) => `Filter ${name} models`,
      customModel: '+ Custom model',
      addAModelIdFor: (name: unknown) => `Add a model id for ${name}`,
      editModelId: (id: unknown) => `New id for ${id}`,
      typeAModelId: 'Type a model id',
      add: 'Add',
      save: 'Save',
      cancel: 'Cancel',
      favourites: 'Favourites',
      all: 'All',
      hiddenFromPicker: 'Hidden from picker',
      needsAnUpdate: (name: unknown) => `Needs a newer ${name}`,
      noModels: 'No models on the list.',
      noModelsYetAddOne: 'No models on the list yet. Add a custom model id to offer one.',
      noModelMatches: (filter: unknown) => `No model matches “${filter}”.`,
      star: (name: unknown) => `Add ${name} to favourites`,
      unstar: (name: unknown) => `Remove ${name} from favourites`,
      reasoning: 'Reasoning',
      custom: 'custom',
      edit: 'Edit',
      editModel: (id: unknown) => `Edit ${id}`,
      removeCustomModel: 'Remove this custom model',
      removeFromModels: (id: unknown, name: unknown) => `Remove ${id} from ${name} models`,
      showInPicker: (name: unknown) => `Show ${name} in the model picker`,
      needsVersion: (version: unknown) => `Needs v${String(version).replace(/^v/, '')}`,
      update: 'Update',
      updateFor: (name: unknown, id: unknown) => `Update ${name} to use ${id}`,
      newChatsUseDefault: (name: unknown) => `New ${name} chats will now use ${name}'s own default model.`,
    },
    // src/renderer/src/components/settings/ContainerMachinesSection.tsx
    containerMachinesSection: {
      runsOn: 'Runs on',
      whereTheContainerRuns: 'Where the container runs',
      addAnSSHMachineWith: 'Add an SSH machine with Docker first.',
      // Docker on the host in one word beside where it runs; the full sentence is its tooltip.
      dockerWord: {
        colima: 'Colima',
        docker: 'Docker',
        stopped: 'Stopped',
        'not-running': 'Not running',
        missing: 'No Docker',
        unreachable: "Can't reach",
      } as Record<'colima' | 'docker' | 'stopped' | 'not-running' | 'missing' | 'unreachable', string>,
      startingColima: 'Starting Colima',
      lookingForDocker: 'Looking for Docker',
      startColima: 'Start Colima',
      name: 'Name',
      clone: 'Clone',
      ownerRepoOrAddress: 'owner/repo or a git address',
      giveItAName: 'Give it a name first',
      makeContainer: 'Make container',
      makingTheContainer: 'Making the container',
      deletingItRemovesItsRepositories: 'Deleting it removes its repositories and everything else in it.',
      thisExistsOnlyInThe: 'These changes exist only in the container and will be deleted:',
      inItsRepositoriesInThe:
        'No unpushed commits, uncommitted changes or stashes found in its repositories (up to three folders deep in its home, outside hidden folders) or their worktrees. Deleting it removes everything else inside.',
      whatStaysIsOnThis:
        "What stays is on this machine's logins volume, which every container here shares: each agent's sign-in, history, sessions and settings, and git's and the GitHub CLI's configuration.",
      delete: (label: unknown) => `Delete ${label}?`,
      deleteContainer: 'Delete container',
      forgetOnlySRecord: (label: unknown) => `Forget only ${label}'s record?`,
      forgettingItsRecordLeavesWhatever: (reason: unknown) =>
        `${reason} Forgetting its record leaves whatever Docker has untouched, and BuildDog stops listing it.`,
      forgetItsRecord: 'Forget its record',
      rebuild: (label: unknown) => `Rebuild ${label}?`,
      studioCouldNotAskIts: 'BuildDog could not ask its server whether a chat is running in it.',
      noChatIsRunningIn: 'No chat is running in it.',
      itsRepositoriesWorktreesStudioS: (chats: unknown) =>
        `${chats} Repositories, worktrees, BuildDog's server, and logins are kept. Packages installed outside the home directory will be removed.`,
      rebuild2: 'Rebuild',
      dockerName: 'Docker name',
      image: 'Image',
      signIn: 'Sign in',
      gitHub: 'GitHub',
      studioServer: 'BuildDog server',
      cloneARepository: 'Clone a repository',
      diagnostics: 'Diagnostics',
      couldNotCheckForUnsavedWork: (message: unknown) => `Couldn't check this container for unsaved work: ${message}`,
      branchCommitsOnNoRemote: <T>(branch: T, repo: T, commits: number) =>
        [branch, ' in ', repo, `: ${commits} ${commits === 1 ? 'commit' : 'commits'} on no remote`] as const,
      filesChangedNotCommitted: <T>(worktree: T, files: number) =>
        [worktree, `: ${files} ${files === 1 ? 'file' : 'files'} changed and not committed`] as const,
      commitsOnDetachedHead: <T>(worktree: T, commits: number) =>
        [
          worktree,
          `: ${commits} ${commits === 1 ? 'commit' : 'commits'} on a detached HEAD, on no branch or remote`,
        ] as const,
      stashCount: <T>(repo: T, count: number) => [repo, `: ${count} ${count === 1 ? 'stash' : 'stashes'}`] as const,
      chatsRunningInItNow: (count: number) =>
        `${count} ${count === 1 ? 'chat is' : 'chats are'} running in it now, and stop with it.`,
      sandbox: 'sandbox',
      isMadeAgainOnThe: (label: unknown) =>
        `${label} is made again on the new image, with its repositories and logins.`,
      signedInToEveryContainer: (name: unknown, host: unknown) =>
        `Signed in to ${name}. Every container on ${host} has it.`,
      clonedInto: (folder: unknown) => `Cloned into ${folder}.`,
      rebuilding: 'Rebuilding…',
      cloning: 'Cloning…',
      lookingForUnpushedWork: 'Looking for unpushed work…',
      chatsCurrentlyRunning: (count: number) =>
        `${count === 1 ? '1 chat is' : `${count} chats are`} currently running and will stop during rebuild.`,
      thisMac: 'this Mac',
      thisPC: 'this PC',
      thisComputer: 'this computer',
      anSSHMachineNoLongerSaved: 'an SSH machine no longer saved',
    },
    // src/renderer/src/components/settings/ConversationApprovalSettings.tsx
    conversationApprovalSettings: {
      rememberedChatPermissions: 'Remembered chat permissions',
      retry: 'Retry',
      loadingChatPermissions: 'Loading chat permissions',
      revoke: (label: unknown) => `Revoke ${label}`,
      noRememberedPermissions: 'No remembered permissions.',
      on: 'On ',
      revokeOn: (label: unknown, machineName: unknown) => `Revoke ${label} on ${machineName}`,
      removing: 'Removing…',
      revoke2: 'Revoke',
    },
    // src/renderer/src/components/settings/ConversationImportSettings.tsx
    conversationImportSettings: {
      importConversations: 'Import conversations',
      chooseSessions: 'Choose sessions…',
      picksSessionsFromTheLast: 'Only sessions from the last 30 days are listed.',
      close: 'Close',
      cancel: 'Cancel',
      importing: 'Importing…',
      importSessions: (count: number) => (count === 1 ? 'Import 1 session' : `Import ${count} sessions`),
    },
    // src/renderer/src/components/settings/DesignSystemSettings.tsx
    designSystemSettings: {
      detachThisDesignSystem: 'Detach this design system?',
      deletesDesignSystemTheOnly:
        'Deletes design-system/, the only source of this bundle. Agents here stop following it.',
      deletesDesignSystemAndAny: 'Deletes design-system/ and any local edits. Agents here stop following it.',
      detach: 'Detach',
      replaceTheAttachedDesignSystem: 'Replace the attached design system?',
      deletesDesignSystemAndAny2: 'Deletes design-system/ and any local edits, then you pick a replacement.',
      removeAndChoose: 'Remove and choose',
      updateToV: (version: unknown) => `Update to v${version}?`,
      replacesDesignSystemWithThe: 'Replaces design-system/ with the library release. Local edits are lost.',
      update: 'Update',
      openAWorkspaceFirst: 'Open a workspace first.',
      dS: 'DS',
      replace: 'Replace',
      designSystemIsnTA: "design-system/ isn't a readable bundle",
      noDesignSystemAttached: 'No design system attached.',
      attach: 'Attach',
      cancel: 'Cancel',
      componentCount: (count: number) => `${count} ${count === 1 ? 'component' : 'components'}`,
      versionAvailable: <T>(version: T) => [version, ' available'] as const,
      detaching: 'Detaching…',
      updating: 'Updating…',
      attaching: 'Attaching…',
    },
    // src/renderer/src/components/settings/extensionContributions.ts
    extensionContributions: {
      skill: (id: unknown) => `Skill “${id}”`,
      ignoredKeys: (keys: unknown) => `Ignored in its SKILL.md, so agents are not handed it: ${keys}`,
      hostedMcpServer: (name: unknown) => `MCP server ${name}, hosted`,
      localMcpServer: (name: unknown) => `MCP server ${name}, run on this computer`,
      provider: (name: unknown) => `Model provider ${name}`,
      runs: (commandLine: unknown) => `Runs ${commandLine}`,
      withEnvironment: (variables: unknown) => `With ${variables}`,
      reaches: (url: unknown) => `Reaches ${url}`,
      keySentTo: (origin: unknown) => `Your key for it is sent to ${origin} only`,
      noKey: (origin: unknown) => `Calls ${origin}, with no key`,
      extensionPathMeans: (token: unknown) => `${token} is the extension’s own folder`,
      door: (label: unknown) => `${label} view`,
      door2: (value: unknown) => `${value} view`,
      workspace: (label: unknown) => `${label} workspace`,
      settings: (label: unknown) => `${label} settings`,
      panel: (title: unknown) => `${title} panel`,
      topBarControls: (count: number) => `${count} ${count === 1 ? 'top-bar control' : 'top-bar controls'}`,
      commands: (count: number) => `${count} ${count === 1 ? 'command' : 'commands'}`,
      backlogActions: (count: number) => `${count} ${count === 1 ? 'Backlog action' : 'Backlog actions'}`,
      fileActions: (count: number) => `${count} ${count === 1 ? 'file action' : 'file actions'}`,
      agentTools: (count: number) => `${count} ${count === 1 ? 'agent tool' : 'agent tools'}`,
    },
    // src/renderer/src/components/settings/ExtensionRow.tsx
    extensionRow: {
      adds: 'Adds',
      takesOver: 'Takes over',
      runsInPlaceOf: (command: unknown, builtIn: unknown) => `${command} runs in place of ${builtIn}`,
      letItTakeOver: 'Let it take over BuildDog’s actions',
      hooks: 'Hooks',
      hooksThisComputerOnly: 'Applies to chats on this computer only, not to chats in WSL or on SSH machines',
      forAgents: 'For your agents and chats',
      access: 'Access',
      needsCare: 'Needs care',
      also: 'Also',
      about: 'About',
      details: (name: unknown) => `${name} details`,
      moreFor: (name: unknown) => `More for ${name}`,
      more: 'More',
      review: (name: unknown) => `Review ${name}`,
      review2: 'Review',
      enable: (name: unknown) => `Enable ${name}`,
      canTBeApproved: 'Can’t be approved',
    },
    // src/renderer/src/components/settings/extensionsInstalled.ts
    extensionsInstalled: {
      listingNeedsANewerApp: (value: unknown) => `${value} listing needs a newer app. Update and restart.`,
      couldnTLoadModuleFolder: (count: unknown, value: unknown) => `Couldn't load ${count} extension folder${value}.`,
      mCPServer: 'MCP server',
      skill: 'Skill',
      module: 'Module',
      noLongerInSource: 'No longer in source',
      bundled: 'Bundled',
      user: 'User',
      custom: 'Custom',
      disabled: 'Disabled',
      updateAvailable: 'Update available',
    },
    // src/renderer/src/components/settings/extensionsModel.ts
    extensionsModel: {
      itsMainEntryFailedAt: 'Extension failed to start on the last launch.',
      itsWindowCodeCouldNot: "Could not load the extension's UI code.",
      blockedThisVersion: (reason: unknown, advisory: unknown) =>
        `BuildDog turned this off because it blocked this version. ${reason}${advisory}`,
      blockedVersionOf: (moduleId: unknown, reason: unknown) =>
        `BuildDog blocked this version of "${moduleId}": ${reason}`,
      restartToStartOne: (name: string) => `Restart BuildDog to start ${name}`,
      restartToStartMany: (count: number) => `Restart BuildDog to start ${count} extensions`,
      versionAsksFor: (version: string, growth: readonly string[] | undefined) =>
        `Version ${version} waits for your review: it asks for ${(growth ?? ['more access']).join(', ')}.`,
      running: 'Running',
      on: 'On',
      startsAfterRestart: 'Starts after restart',
      off: 'Off',
      waitingToStart: 'Waiting to start',
      couldntStart: 'Couldn’t start',
      switchedOffByBuildDog: 'Switched off by BuildDog',
      itsSignatureDoesntMatchIts: 'Its signature doesn’t match its files, so it can’t be approved.',
      developmentFolderWaitingToReplace: 'Development folder, waiting to replace the installed one',
      developmentFolderInPlaceOf: 'Development folder, in place of the installed one',
      developmentFolder: 'Development folder',
      localBuild: 'Local build',
      versionWaitsForYourReview: (version: unknown) =>
        `Version ${version} waits for your review: it moved to another repository or folder.`,
      updatesArePausedTheAccount: `Updates are paused: the account that owns it was renamed or changed hands. Uninstall it and install it again to trust the new owner.`,
      versionIsAvailable: (version: unknown) => `Version ${version} is available.`,
      notSignedAWorkingCopy: 'Not signed: a working copy',
      invalidSignature: 'Invalid signature',
      verified: 'Verified',
      signed: 'Signed',
      unsigned: 'Unsigned',
    },
    // src/renderer/src/components/settings/FollowUpBehaviorSetting.tsx
    followUpBehaviorSetting: {
      whenISendWhileAn: 'When I send while an agent is working',
      queue: 'Queue',
      steer: 'Steer',
      queueSendsYourMessage: (chord: string) =>
        `Queue sends your message when the agent's turn ends. Steer gives it to the agent while it works. ${chord} does the other for one message.`,
    },
    // src/renderer/src/components/settings/FontAppearanceRows.tsx
    fontAppearanceRows: {
      interfaceFont: 'Interface font',
      codeFont: 'Code font',
    },
    // src/renderer/src/components/settings/FontFamilyPicker.tsx
    fontFamilyPicker: {
      isnTInstalled: (family: unknown) => `“${family}” isn’t installed`,
      keptTheCurrentFontCheck: 'Kept the current font. Check the name or install it.',
      isnTMonospace: (family: unknown) => `“${family}” isn’t monospace`,
      codeAndTheTerminalNeed: 'Code and the terminal need a fixed-width font. Kept the current one.',
      default: ' (default)',
      default2: 'Default',
      search: (toLocaleLowerCase: unknown) => `Search ${toLocaleLowerCase}`,
      typeAFontSName: 'Type a font’s name…',
      searchFonts: 'Search fonts…',
      couldnTListFontsType: 'Couldn’t list fonts. Type an installed font’s name.',
      readingInstalledFonts: 'Reading installed fonts…',
      noFontsMatch: 'No fonts match.',
      useThisName: 'Use this name',
      monospace: 'Monospace',
    },
    // src/renderer/src/components/settings/installFlow.ts
    installFlow: {
      canTApproveThisExtension: 'Can’t approve this extension right now.',
      theInstallCouldNotBe: 'The install could not be completed.',
      install: 'Install',
      verifying: 'Verifying…',
      trustAndInstall: 'Trust and install',
      installing: 'Installing…',
      tryAgain: 'Try again',
      thisExtensionsSignatureIsInvalid: "This extension's signature is invalid, so it can't be installed.",
      thisExtensionIsUnsignedSo: "This extension is unsigned, so it can't be installed.",
      updatedToTheLatestVersion: 'Updated to the latest version.',
      installed: 'Installed.',
    },
    // src/renderer/src/components/settings/KeepAwakeSetting.tsx
    keepAwakeSetting: {
      keepTheComputerAwakeWhile: 'Keep the computer awake while agents work',
    },
    // src/renderer/src/components/settings/KeyboardShortcutsTab.tsx
    keyboardShortcutsTab: {
      resetAllShortcuts: 'Reset all shortcuts?',
      allShortcutsReturnToTheir: 'All shortcuts return to their defaults. This can’t be undone.',
      resetAll: 'Reset all',
      shortcuts: 'Shortcuts',
      searchShortcutsByCommandCategory: 'Search shortcuts by command, category, or key',
      search: 'Search',
      resetAllChanged: (customizedCount: unknown) => `Reset all (${customizedCount} changed)`,
      nothingToReset: 'Nothing to reset',
      resetAllKeyboardShortcutsTo: 'Reset all keyboard shortcuts to defaults',
      noCommandsMatch: 'No commands match “',
      resetTo: (defaultRendered: unknown) => `Reset to ${defaultRendered}`,
      resetToDefault: 'Reset to default',
      resetTheShortcutToDefault: (title: unknown) => `Reset the ${title} shortcut to default`,
      removeShortcut: 'Remove shortcut',
      removeTheShortcut: (title: unknown) => `Remove the ${title} shortcut`,
      recordingShortcutEscapeToCancel: (title: unknown) => `Recording ${title} shortcut. Escape to cancel`,
      changeTheShortcut: (title: unknown) => `Change the ${title} shortcut`,
      addAShortcutFor: (title: unknown) => `Add a shortcut for ${title}`,
      pressKeys: 'Press keys…',
      addShortcut: 'Add shortcut',
      or: 'or',
      recordingAShortcutForPress: (title: unknown) => `Recording a shortcut for ${title}. Press Escape to cancel.`,
      conflictsWith: (blocking: boolean, title: string, extra: number) =>
        `${blocking ? 'Conflicts with' : 'Also set in'} ${title}${extra > 0 ? ` and ${extra} more` : ''}`,
      settings: 'Settings',
      commandPalette: 'Command palette',
      workspace: 'Workspace',
      panels: 'Panels',
      git: 'Git',
      terminal: 'Terminal',
      diagnostics: 'Diagnostics',
    },
    // src/renderer/src/components/settings/LocalAppsSettings.tsx
    localAppsSettings: {
      readChats: 'Read chats',
      seeThisMachineSChats: 'See this machine’s chats as they run.',
      driveChats: 'Drive chats',
      sendMessagesAnswerApprovalsChange: 'Send messages, answer approvals, change model or preset, and stop.',
      startChats: 'Start chats',
      startNewChatsWithA: 'Start new chats with a prompt and skills.',
      giveAgentsToolsFromThis: 'Give agents tools from this app',
      offerToolsThatRunIn: 'Offer tools that run in the app. Each call follows the chat’s permissions.',
      updateStudio: 'Update BuildDog',
      installUpdatesAndRestartRunning: 'Install updates and restart. Running turns finish first.',
      changeSettings: 'Change settings',
      setOrRemoveAPIKeys: 'Set or remove API keys, and revoke auto-approve rules.',
      hearExtensions: 'Hear extensions',
      receiveExtensionsEventsAndNotificati:
        'Receive extensions’ events and notifications, and run their read-only actions.',
      useExtensions: 'Use extensions',
      runExtensionsActionsThatChange:
        'Run extensions’ actions that change things, within the permissions you gave each.',
      theChatsItStarts: 'The chats it starts',
      everyChatAndTerminalAgent: 'Every chat and terminal agent here',
      revoke: (name: unknown) => `Revoke ${name}?`,
      itSDisconnectedAtOnce: 'This app will be disconnected immediately. Pair it again to restore access.',
      revoke2: 'Revoke',
      localApps: 'Local apps',
      whatMayDo: (name: unknown) => `What ${name} may do`,
      itsToolsReach: 'Its tools reach',
      whichAgentsSToolsReach: (name: unknown) => `Which agents ${name}'s tools reach`,
      cancel: 'Cancel',
      noAppsArePaired: 'No apps are paired',
      pairingCodeFor: (name: unknown) => `Pairing code for ${name}`,
      copyThePairingCode: 'Copy the pairing code',
      pairAnApp: 'Pair an app',
      name: 'Name',
      whatTheAppMayDo: 'What the app may do',
      whichAgentsItsToolsReach: 'Which agents its tools reach',
      loosestPresetItsChatsMay: 'Maximum permission level for its chats',
      makePairingCode: 'Make pairing code',
      couldntMakeAPairingCode: 'Couldn’t make a pairing code.',
      hasNotOfferedAnyTools: 'Has not offered any tools yet.',
      ready: 'Ready',
      off: 'Off',
      releaseBot: 'release-bot',
      pairAndRevokeAppsFrom: (lastError: unknown) =>
        `${lastError} Pair and revoke apps from the copy of BuildDog that is serving it.`,
      offered: 'offered',
      reconnecting: 'reconnecting',
      notOfferedNow: 'not offered now',
      toolCount: (count: number) => (count === 1 ? '1 tool' : `${count} tools`),
      lastSeen: (when: string) => `Last seen ${when}`,
      connected: 'Connected',
      notConnectedYet: 'Not connected yet',
    },
    // src/renderer/src/components/settings/MachineGhRow.tsx
    machineGhRow: {
      gitHubCLIOn: (label: unknown) => `GitHub CLI on ${label}`,
      checkingMachine: (machine: string) => `Checking ${machine}…`,
      didNotSayWhetherInstalled: <T>(machine: string, gh: T) =>
        [machine, ' did not say whether ', gh, ' is installed.'] as const,
      notInstalledOn: <T>(gh: T, machine: string) => ['Not installed — no ', gh, ' on ', machine, '.'] as const,
      installItThereWithCommand: <T>(command: T) => ['Install it there with ', command, '.'] as const,
      installItThereAsUrlDescribes: <T>(url: T) => ['Install it there as ', url, ' describes.'] as const,
      notSignedInRun: <T>(login: T, machine: string, reuse: T | null) =>
        reuse === null
          ? (['Installed, not signed in. Run ', login, ' in a terminal on ', machine, '.'] as const)
          : ([
              'Installed, not signed in. Run ',
              login,
              ' in a terminal on ',
              machine,
              ", or reuse This PC's sign-in with ",
              reuse,
              ' inside WSL.',
            ] as const),
      installedAndSignedIn: 'Installed and signed in.',
      installed: 'Installed.',
    },
    // src/renderer/src/components/settings/MachineMarkPicker.tsx
    machineMarkPicker: {
      kindAndColourFor: (name: unknown) => `Kind and colour for ${name}`,
      changeTheMarkFor: (name: unknown) => `Change the mark for ${name}`,
      change: 'Change',
      kind: 'Kind',
      kindFor: (name: unknown) => `Kind for ${name}`,
      colour: 'Colour',
      colourFor: (name: unknown) => `Colour for ${name}`,
      useTheDefaults: 'Use the defaults',
      machineMarkWords: (kind: string, colour: string, overridden: boolean) =>
        `${kind}, ${colour}, ${overridden ? 'set by you' : 'picked for you'}`,
    },
    // src/renderer/src/components/settings/MachinesSettingsTab.tsx
    machinesSettingsTab: {
      loopbackElseTheBridge: 'Loopback, else the bridge',
      alwaysTheBridge: 'Always the bridge',
      machines: 'Machines',
      wSLDidNotAnswer: "WSL didn't respond. Check that WSL is running.",
      wSLDistributionsNotTurnedOn: 'WSL distributions not turned on',
      wslInstall: 'wsl --install',
      newContainer: 'New container',
      addAnSSHMachine: 'Add an SSH machine',
      pairedOverTheTailnetManage: 'This machine is paired over the tailnet.',
      remoteSettings: 'Remote settings',
      agentCLIsOnThisMachine: (label: unknown) => `Agent CLIs on this machine, ${label}`,
      agentCLIsOnThisMachine2: 'Agent CLIs on this machine',
      shell: 'Shell',
      shell2: (label: unknown) => `${label} shell`,
      bashLi: 'bash -li',
      environment: 'Environment',
      environment2: (label: unknown) => `${label} environment`,
      nAMEValue: 'NAME=value, one per line',
      studioServer: 'BuildDog server',
      serverConnection: (label: unknown) => `Server connection, ${label}`,
      noWslDistributionsInstallOneWith: <T>(command: T) =>
        ['No WSL distributions. Install one with ', command, '.'] as const,
      refreshing: 'Refreshing…',
      refresh: 'Refresh',
      runningReached: (stdio: boolean, reason: string | null | undefined) =>
        `Running, reached ${stdio ? 'through the stdio bridge' : 'over loopback'}.${stdio && reason ? ` (${reason})` : ''}`,
      starting: 'Starting…',
      notRunning: 'Not running.',
      startsWithTheFirstChat: 'Starts with the first chat here, and stops after ten minutes with nothing to do.',
    },
    // src/renderer/src/components/settings/McpHttpSettings.tsx
    mcpHttpSettings: {
      revoke: (clientName: unknown) => `Revoke ${clientName}?`,
      itsTokenStopsWorkingNow: 'Its token stops working now. Copy a new MCP URL to reconnect.',
      revoke2: 'Revoke',
      mCPOverHTTP: 'MCP over HTTP',
      copyMCPURL: 'Copy MCP URL',
      client: 'Client',
      cancel: 'Cancel',
      makeANewMCPURL: 'Make a new MCP URL in the desktop app, or on the server with',
      studioServerMcpTokenName: 'studio-server mcp-token --name <client>',
      theTokenCouldNotBe: 'The token could not be made.',
      on: 'On',
      off: 'Off',
      editor: 'editor',
      copiedTheURLAndA: (copied: unknown) =>
        `Copied the URL and a token for ${copied}. Paste it into that client's MCP settings; the token is not shown again.`,
    },
    // src/renderer/src/components/settings/modelDiscoveryLine.ts
    modelDiscoveryLine: {
      isNotInstalledOnThis: (name: unknown) => `${name} is not installed on this machine.`,
      hasNoWayToReport: (name: unknown) => `${name} has no way to report its models.`,
      didNotListItsModels: (name: unknown) => `${name} did not list its models.`,
      fromChecked: (from: string, when: string) => `From ${from}, checked ${when}`,
      from: (from: string) => `From ${from}`,
      askingForItsModels: (name: unknown) => `Asking ${name} for its models…`,
      hasNotReportedItsModels: (name: unknown) => `${name} has not reported its models.`,
      theListBelowStaysAs: 'The list below stays as it was. To use another model, type its id.',
      typeAModelIdBelow: 'Type a model id below to add one.',
    },
    // src/renderer/src/components/settings/ModuleSettingsSection.tsx
    moduleSettingsSection: {
      couldnTLoadOtherSettings: (label: unknown) => `${label} couldn't load. Other settings still work.`,
      from: (moduleId: unknown) => `From ${moduleId}`,
      tryAgain: 'Try again',
      loading: (label: unknown) => `Loading ${label}`,
    },
    // src/renderer/src/components/settings/ExtensionCatalogueBrowse.tsx
    extensionCatalogueBrowse: {
      listsNoExtensionsYet: 'This catalogue lists no extensions yet.',
      nothingMatches: 'Nothing here matches.',
      catalogue: 'Catalogue',
      official: 'Official',
      community: 'Community',
      refresh: 'Refresh',
      addCatalogue: 'Add catalogue',
      searchTheCatalogue: 'Search the catalogue',
      search: 'Search',
      categories: 'Categories',
      readFrom: (url: unknown) => `Read from ${url}.`,
      removeThisCatalogue: 'Remove this catalogue',
      removeTheCommunityCatalogue: 'Remove the community catalogue',
      readingTheCatalogue: 'Reading the catalogue…',
      backToAllExtensions: 'Back to all extensions',
      readingItsPage: 'Reading its page…',
      install: 'Install',
      updateTo: (version: unknown) => `Update to ${version}`,
      installed: 'Installed',
      blockedVersion: 'BuildDog blocked this version.',
      installedElsewhere: (from: unknown, catalogue: unknown) =>
        `It is installed from ${from}, and updates only from there. To install it from ${catalogue}, uninstall it first.`,
      alsoListedBy: (names: unknown) => `Also listed by ${names}.`,
      whatItAsksFor: 'What it asks for',
      permissionsToReview: 'Permissions to review',
      otherAccess: 'Other access',
      noPermissions: 'No permissions.',
      whatItAdds: 'What it adds',
      addsNothing: "It doesn't add anything.",
      source: 'Source',
      whatChanged: 'What changed',
      whatChangedIn: (version: unknown) => `What changed in ${version}`,
      releasesListed: (versions: unknown) => `Releases listed: ${versions}.`,
      installedFromElsewhere: 'Installed from elsewhere',
      couldNotBeReadNow: (name: unknown, error: unknown) =>
        `${name} could not be read now, so this is its last copy: ${error}`,
      couldNotBeRead: (name: unknown, error: unknown) => `${name} could not be read: ${error}`,
    },
    // src/renderer/src/components/settings/GitInstallDialog.tsx
    gitInstallDialog: {
      title: 'Install from a git URL',
      versionHint:
        'To install a particular version, add #<branch, tag or commit> to the URL. BuildDog marks an extension installed this way as unverified.',
      gitUrl: 'Git URL',
      folder: 'Folder',
      repositoryRoot: 'Leave empty for the repository root',
      pluginFolders: 'Plugin folders',
      cancel: 'Cancel',
      install: 'Install',
      httpsGithubComAcmeNotes: 'https://github.com/acme/notes.git',
    },
    // src/renderer/src/components/settings/DevFolderApprovalHost.tsx
    devFolderApprovalHost: {
      couldNotApprove: (name: unknown) => `Couldn’t approve ${name}. Review it in Settings > Extensions.`,
    },
    // src/renderer/src/components/settings/useExtensionCatalogues.ts
    useExtensionCatalogues: {
      onlyTheOwner: 'Only the owner of this copy of BuildDog adds catalogues.',
    },
    // src/renderer/src/components/settings/ModulesSettingsTab.tsx
    modulesSettingsTab: {
      install: 'Install',
      fromAFolder: 'From a folder',
      asADevelopmentFolder: 'As a development folder',
      fromAGitUrl: 'From a git URL',
      fromACatalogue: 'From a catalogue',
      browseMarketplace: 'Browse marketplace',
      comingSoon: 'Coming soon',
      alwaysOn: 'Always on',
      enable: (displayName: unknown) => `Enable ${displayName}`,
      copied: (id: unknown) => `Copied ${id}`,
      extensions: 'Extensions',
      searchExtensions: 'Search extensions',
      show: 'Show',
      all: 'All',
      needsReview: 'Needs review',
      toReview: (reviewCount: unknown) => `${reviewCount} to review`,
      on: 'On',
      off: 'Off',
      nothingMatches: 'Nothing matches “',
      installed: 'Installed',
      builtIn: 'Built in',
      update: (displayName: unknown) => `Update ${displayName}`,
      updateToV: (displayName: unknown, latestVersion: unknown) => `Update ${displayName} to v${latestVersion}?`,
      cancel: 'Cancel',
      trustAndUpdate: 'Trust and update',
      addTheCommunityCatalogue: 'Add the community catalogue?',
      addCatalogueUrl: (url: unknown) => `Add catalogue ${url}?`,
      catalogueReadsFromThenOn:
        'BuildDog reads the extensions it lists from then on and labels them with its name and owner. Nothing is installed until you press Install on an extension’s page.',
      addCatalogue: 'Add catalogue',
      couldNotAddCatalogue: 'Couldn’t add the catalogue',
      addACatalogue: 'Add a catalogue',
      gitUrl: 'Git URL',
      continue: 'Continue',
      removeTheCommunityCatalogue: 'Remove the community catalogue?',
      removeCatalogueUrl: (url: unknown) => `Remove catalogue ${url}?`,
      installedStays: 'What you installed from it stays, and no longer updates.',
      remove: 'Remove',
      browse: 'Browse',
      nothingHere: 'Nothing here.',
      notRunningYet: 'Not running yet.',
    },
    // src/renderer/src/components/settings/ProjectKnowledgeList.tsx
    projectKnowledgeList: {
      openAWorkspaceFirst: 'Open a workspace first.',
      knowledgeBase: 'Knowledge base',
      current: 'Current',
      notSet: 'Not set',
      kind: { folder: 'folder', repository: 'GitHub repository', mcp: 'MCP server' },
      change: 'Change',
      set: 'Set',
      remove: 'Remove',
      changeFor: (name: string) => `Change the knowledge base for ${name}`,
      setFor: (name: string) => `Set a knowledge base for ${name}`,
      removeFor: (name: string) => `Remove the knowledge base for ${name}`,
    },
    // src/renderer/src/components/settings/providerSettings.ts
    providerSettings: {
      restartTheAppToUse: 'Restart the app to use this tab.',
      conversationProvidersAreUnavailable: 'Conversation providers are unavailable.',
    },
    // src/renderer/src/components/settings/ProviderSettingsTab.tsx
    providerSettingsTab: {
      removeAPIKey: (displayName: unknown) => `Remove ${displayName} API key?`,
      removesTheKeyFromThis: 'Removes the key from this device. You can add it again later.',
      removeKey: 'Remove key',
      providers: 'Providers',
      checkingForChanges: 'Checking for changes',
      loadingProviders: 'Loading providers…',
      couldNotLoadTheConversation: 'Could not load the conversation providers.',
      retry: 'Retry',
      noProvidersInstalled: 'No providers installed.',
      conversationProviders: 'Conversation providers',
      aPIKeyIsSaved: (displayName: unknown) => `${displayName} API key is saved`,
      setFromTheEnvironment: 'Set from the environment.',
      keptForThisSessionOnly: 'BuildDog keeps this key only until you quit the app.',
      pasteAPIKey: 'Paste API key',
      apiKeyFor: (provider: string) => `${provider} API key`,
      enterAnAPIKeyBefore: 'Enter an API key before saving.',
      aPIKeySaved: 'API key saved.',
      aPIKeyRemoved: 'API key removed.',
      removing: 'Removing…',
      remove: 'Remove',
      saving: 'Saving…',
      save: 'Save',
      keyStatusUnavailable: 'Key status unavailable.',
      conversationProvidersAreUnavailable: 'Conversation providers are unavailable.',
      couldNotSaveTheAPI: 'Could not save the API key.',
      couldNotRemoveTheAPI: 'Could not remove the API key.',
      checkingTheKey: 'Checking the key…',
      noAPIKeyNeeded: 'No API key needed',
    },
    // src/renderer/src/components/settings/QuitConfirmationSetting.tsx
    quitConfirmationSetting: {
      askBeforeQuittingWhileAgents: 'Ask before quitting while agents are working',
    },
    // src/renderer/src/components/settings/RemoteMcpSection.tsx
    remoteMcpSection: {
      mCPClients: 'MCP clients',
      mCPURL: 'MCP URL',
      copyTheMCPURL: 'Copy the MCP URL',
      hTTPSWithTailscaleServe: 'HTTPS with Tailscale Serve',
      clientRegistrations: 'Client registrations',
      reset: 'Reset',
      whatMayDo: (name: unknown) => `What ${name} may do`,
      cancel: 'Cancel',
      save: 'Save',
      revoke: 'Revoke',
      on: (lastPeerNode: unknown) => `On ${lastPeerNode}`,
      notUsedYet: 'Not used yet',
      scopes: (count: number) => (count === 1 ? '1 scope' : `${count} scopes`),
    },
    // src/renderer/src/components/settings/RemoteTailnetSettingsTab.tsx
    remoteTailnetSettingsTab: {
      mCPRegistrationsResetClientsRegister: 'MCP registrations reset. Clients register again at next sign-in.',
      pairedWith: (machineName: unknown) => `Paired with ${machineName}.`,
      copied: (label: unknown) => `${label} copied.`,
      couldNotCopyThe: (toLowerCase: unknown) => `Could not copy the ${toLowerCase}.`,
      remote: 'Remote',
      remoteControlOverYourTailnet: 'Remote control over your tailnet',
      cancel: 'Cancel',
      pairADevice: 'Pair a device',
      moreWaysToPair: 'More ways to pair',
      pasteAPairingLink: 'Paste a pairing link',
      machines: 'Machines',
      sprintengineTailnetPair: 'sprintengine-tailnet://pair?…',
      pairingLink: 'Pairing link',
      pair: 'Pair',
      waitingToBeAnswered: 'Waiting to be answered',
      codesToTypeOnOther: 'Codes to type on other machines',
      pairingCode: 'Pairing code',
      copyThePairingLink: 'Copy the pairing link',
      theListenerIsNotRunning: "Remote control isn't running. Turn it on to continue.",
      askedForASixDigit: "Asked for a six-digit code? It's shown on the machine that asked, not here.",
      scopesInThisCode: 'Scopes in this code',
      copyLink: 'Copy link',
      noMachinesYet: 'No machines yet.',
      couldNotReadTailnetRemote: 'Could not read tailnet remote control.',
      thisMachine: 'This machine',
      thatDidNotWork: 'That did not work.',
      startingTheListener: 'Starting the listener.',
      stoppingTheListener: 'Stopping the listener.',
      askingToPair: (machineName: unknown) => `Asking ${machineName} to pair.`,
      creatingAPairingCode: 'Creating a pairing code.',
      cancellingThePairingCode: 'Cancelling the pairing code.',
      revoking: (name: unknown) => `Revoking ${name}.`,
      wideningWhatMayDo: (name: unknown) => `Widening what ${name} may do.`,
      turningOnHTTPS: 'Turning on HTTPS.',
      turningOffHTTPS: 'Turning off HTTPS.',
      resettingMCPClientRegistrations: 'Resetting MCP client registrations.',
      changingWhatMayDo: (name: unknown) => `Changing what ${name} may do.`,
      pairingWithThatMachine: 'Pairing with that machine.',
    },
    // src/renderer/src/components/settings/RestartBanner.tsx
    restartBanner: {
      later: 'Later',
      restartNow: 'Restart now',
    },
    // src/renderer/src/components/settings/LogSettingsTab.tsx
    logSettingsTab: {
      log: 'Log',
      copyAll: 'Copy all',
      copy: 'Copy',
      openLogFolder: 'Open log folder',
      clear: 'Clear',
      more: 'More',
      moreLogActions: 'More log actions',
      show: 'Show',
      allCount: (count: number) => `All ${count}`,
      errorsCount: (count: number) => `Errors ${count}`,
      warningsCount: (count: number) => `Warnings ${count}`,
      nothingHasGoneWrong: 'Nothing has gone wrong',
      noErrors: 'No errors',
      noWarnings: 'No warnings',
    },
    // src/renderer/src/components/settings/SettingsPanel.tsx
    settingsPanel: {
      general: 'General',
      log: 'Log',
      profile: 'Profile',
      appearance: 'Appearance',
      shortcuts: 'Shortcuts',
      settledChats: 'Settled chats',
      agents: 'Agents',
      providers: 'Providers',
      machines: 'Machines',
      worktrees: 'Worktrees',
      artifacts: 'Artifacts',
      versionControl: 'Version control',
      ticketTrackers: 'Ticket trackers',
      knowledge: 'Knowledge',
      designSystem: 'Design system',
      extensions: 'Extensions',
      remote: 'Remote',
      reCheckEveryCLIAnd: 'Re-check every CLI and its models now',
      reCheckingEveryCLI: 'Re-checking every CLI',
      reCheckEveryCLINow: 'Re-check every CLI now',
      checking: 'Checking…',
      available: 'Available',
      availabilityUnknownTheCheckDid: 'Availability unknown — the check did not complete',
      reCheckNow: 'Re-check now',
      versionControlCouldNotBe: 'Version control could not be checked.',
      fromTheModule: (moduleId: unknown) => `From the ${moduleId} extension`,
      settingsCategories: 'Settings categories',
      // The Settings page's way back, at the head of its sections in the sidebar.
      chats: 'Chats',
      interface: 'Interface',
      chatList: 'Chat list',
      byProject: 'By project',
      byStatus: 'By status',
      byDate: 'By date',
      allChats: 'All chats',
      workingSection: 'Move working chats to the top',
      showSidebarAtTheEdge: 'Show sidebar at the edge',
      openFilesIn: 'Open files in',
      editorWindow: 'Editor window',
      inTheApp: 'In the app',
      windowMaterial: 'Window material',
      glass: 'Glass',
      tinted: 'Tinted',
      solid: 'Solid',
      agentCharacters: 'Show working agents as characters in the Files tree',
      showSubscriptionUsageLimits: 'Show subscription usage limits',
      chatPills: 'Show agent activity above the message box',
      quietProjectIcons: 'Gray out project icons',
      fonts: 'Fonts',
      downloadUpdatesAutomatically: 'Download updates automatically',
      accessToken: 'Access token',
      fineGrainedGitHubToken: 'Fine-grained GitHub token',
      cancel: 'Cancel',
      save: 'Save',
      replace: 'Replace',
      clear: 'Clear',
      checkForCLIUpdates: 'Check for CLI updates',
      memory: 'Memory',
      done: 'Done',
      settings: 'Settings',
      closeSettings: 'Close settings',
      notSignedIn: 'Not signed in',
      signIn: 'Sign in',
      organization: 'Organization',
      refreshAccount: 'Refresh account',
      signOut: 'Sign out',
      authenticatedAs: <T>(login: T) => ['Authenticated as ', login] as const,
      notAuthenticatedRun: <T>(command: T) => ['Not authenticated — ', command] as const,
      notInstalledRun: <T>(command: T, thenAuthenticate: boolean) =>
        thenAuthenticate
          ? (['Not installed — ', command, ', then authenticate'] as const)
          : (['Not installed — ', command] as const),
      notInstalledNoBinaryOnPath: <T>(binary: T) => ['Not installed — no ', binary, ' on PATH'] as const,
      openingSignIn: 'Opening sign-in.',
      checkingAccount: 'Checking account.',
      pasteATokenBeforeSaving: 'Paste a token before saving.',
      savedBuildDogCanNowRead: 'Saved. BuildDog can now read private GitHub repositories.',
      couldNotSaveTheGitHub: 'Could not save the GitHub token.',
      savedTokenClearedGitHubImports:
        'Saved token cleared. GitHub imports are still using a token from the environment.',
      gitHubTokenCleared: 'GitHub token cleared.',
      couldNotClearTheGitHub: 'Could not clear the GitHub token.',
      yourAccount: 'Your account',
      checking2: 'Checking',
      saved: 'Saved',
      environment: 'Environment',
      notSet: 'Not set',
    },
    // src/renderer/src/components/settings/settingsRegistry.ts
    settingsRegistry: {
      keepRunningWhenTheLast: 'Keep running when the last window closes',
      pauseIdleTerminalsAfter: 'Pause idle terminals after',
      minutes: 'minutes',
      alwaysKeepRunning: 'Number of recent terminals that are never paused',
    },
    // src/renderer/src/components/settings/SettledChatsSettingsTab.tsx
    settledChatsSettingsTab: {
      settleAfterQuietDays: 'Settle after quiet days',
      appliesToChatsWithAutoSettle: 'This applies only to chats you turned Auto-settle on for, from the chat’s menu.',
      theChatWasNotBrought: 'The chat was not brought back',
      settledChats: 'Settled chats',
      settleWhenItsPullRequests: 'Settle when its pull requests merge',
      keepChatsWithAnOpen: 'Keep chats with an open pull request',
      noSettledChats: 'No settled chats.',
      settleAChatFromIts: (quietDays: unknown) =>
        `Settle a chat from its menu, or let Auto-settle do it after ${quietDays} without activity.`,
      allSelected: (length: unknown) => `All ${length} selected`,
      selectAll: 'Select all',
      clearSelection: 'Clear selection',
      deleteTheSelectedChatsAnd: 'Delete the selected chats and their history for good',
      deleteOne: 'Delete',
      select: (title: unknown) => `Select ${title}`,
      unSettle: (title: unknown) => `Un-settle ${title}`,
      unSettle2: 'Un-settle',
      open: (title: unknown) => `Open ${title}`,
      open2: 'Open',
      deleteChat: (title: unknown) => `Delete ${title}`,
      showMore: (count: number) => `Show ${count} more`,
      countSelected: (count: number) => `${count} selected`,
      deleteChats: (count: number) => (count === 1 ? 'Delete 1 chat' : `Delete ${count} chats`),
      projectSettledAgo: (project: string, ago: string) => `${project} · Settled ${ago}`,
      deletesThisChatAndIts: (machineName: unknown) =>
        `Deletes this chat and its history on ${machineName}, for every device that follows it. Its worktree there is removed or goes back to the pool unless it has uncommitted changes, and its branch is kept. You confirm first.`,
      deletesThisChatAndIts2:
        'Deletes this chat and its history for good. Its worktree is removed or goes back to the pool unless it has uncommitted changes, and its branch is kept. You confirm first.',
    },
    // src/renderer/src/components/settings/SshMachinesSection.tsx
    sshMachinesSection: {
      everythingThroughTheMachine: 'Everything, through the machine',
      onlyItsLocalhost: 'Only its localhost',
      nothingTabsUseThisComputer: 'Nothing (tabs use this computer)',
      disconnect: (label: unknown) => `Disconnect, ${label}`,
      disconnect2: 'Disconnect',
      retryTheUpdate: (label: unknown) => `Retry the update, ${label}`,
      retryUpdate: 'Retry update',
      updateTheStudioServer: (label: unknown) => `Update the BuildDog server, ${label}`,
      updateTheStudioServerOn: (label: unknown) => `Update the BuildDog server on ${label}?`,
      itWasStartedOutsideThis:
        'It was started outside this app and may serve other clients. Its chats get a minute to finish first.',
      updateIt: 'Update it',
      update: 'Update',
      reachedAs: 'Reached as',
      studioServer: 'BuildDog server',
      keepTheServerRunning: 'Keep the server running',
      browserTabsNetwork: "Browser tabs' network",
      browserTabTrafficThrough: (label: unknown) => `Browser tab traffic through ${label}`,
      downloadNodeJsOnThe: 'Download Node.js on the machine',
      installDirectory: 'Install directory',
      setThisOnlyWhenNoexec:
        'Set this only when the machine’s home folder is mounted noexec. BuildDog then installs its runtime and server here.',
      localShareSprintengineStudio: '~/.local/share/sprintengine-studio',
      stopTheStudioServerOn: (label: unknown) => `Stop the BuildDog server on ${label}?`,
      runningChatsGetAMinute: 'Running chats get a minute to finish.',
      stopIt: 'Stop it',
      diagnostics: 'Diagnostics',
      forget: (label: unknown) => `Forget ${label}?`,
      itsChatsStayOnThe: 'Its chats stay on the machine. Its server stops on its own when idle.',
      forget2: 'Forget',
      deleteTheContainersOnFirst: (label: unknown) => `Delete the containers on ${label} first?`,
      eachIsShownWithWhat: (message: unknown) =>
        `${message} Each is shown with what exists only in it before it is deleted.`,
      deleteThemThenForget: 'Delete them, then forget',
      forgetSContainerRecordsOnly: (label: unknown) => `Forget ${label}'s container records only?`,
      theContainersStayOnUntracked: (label: unknown) =>
        `The containers stay on ${label}, untracked. Only do this if ${label} is gone.`,
      forgetTheRecords: 'Forget the records',
      addSSHMachine: 'Add SSH machine',
      aliasOrUserHostPort: 'SSH alias or user@host:port',
      check: 'Check',
      fromYourSSHConfig: 'From your SSH config:',
      addressVia: (address: string, proxyJump: string | null) => (proxyJump ? `${address} via ${proxyJump}` : address),
      stopServerOnMachine: (machine: string) => `Stop server on ${machine}`,
      willConnectTo: <T>(address: T, proxyJump: T | null) =>
        proxyJump === null
          ? ([
              'BuildDog will connect to ',
              address,
              '. SSH will show its fingerprint to check on first connect.',
            ] as const)
          : ([
              'BuildDog will connect to ',
              address,
              ' through ',
              proxyJump,
              '. SSH will show its fingerprint to check on first connect.',
            ] as const),
      addDestination: (destination: string) => `Add ${destination}`,
    },
    // src/renderer/src/components/settings/StudioServerSettings.tsx
    studioServerSettings: {
      sSHMachinesPreview: 'SSH machines (preview)',
      restartNow: 'Restart now',
      studioServer: 'BuildDog server',
      openLog: 'Open log',
      restartServer: 'Restart server',
      retry: 'Retry',
      sSHMachinesAppearAfterA: 'SSH machines appear after a restart.',
      sSHMachinesGoAwayAfter: 'SSH machines go away after a restart.',
      starting: 'Starting',
      running: 'Running',
      reconnecting: 'Reconnecting',
      stopped: 'Stopped',
      stopping: 'Stopping',
    },
    // src/renderer/src/components/settings/SystemThemeRows.tsx
    systemThemeRows: {
      inLightMode: 'In light mode',
      themeInLightMode: 'Theme in light mode',
      inDarkMode: 'In dark mode',
      themeInDarkMode: 'Theme in dark mode',
    },
    // src/renderer/src/components/settings/tailnetPanelModel.ts
    tailnetPanelModel: {
      loading: 'Loading',
      readingTailnetRemoteControl: 'Checking Tailscale remote control…',
      tailscaleNotDetected: 'Tailscale not detected',
      tailscaleIsnTRunningSo: 'Tailscale isn’t running, so nothing is listening. Start Tailscale and sign in.',
      notOnATailscaleNetwork: 'Not on a Tailscale network. Install Tailscale and sign in to turn this on.',
      off: 'Off',
      unreachableFromYourTailnetTurn: 'Unreachable from your tailnet. Turn it on to pair a device.',
      notListening: 'Not listening',
      onButTheListenerDidn: 'Enabled, but the remote server failed to start.',
      listening: 'Listening',
      pairedDevicesReachStudioAt: (endpoint: unknown) => `Paired devices reach BuildDog at ${endpoint}.`,
      expiresInDays: (days: number) => `Expires in ${days} ${days === 1 ? 'day' : 'days'}`,
      expiresInHours: (hours: number) => `Expires in ${hours} ${hours === 1 ? 'hour' : 'hours'}`,
      unverifiedPeer: (address: string | null) => `${address || 'an unknown address'} · name unverified`,
      askingFrom: (from: string) => `Asking from ${from}`,
      publishedAt: (origin: string | null | undefined) => `Published at ${origin ?? 'this machine’s tailnet name'}.`,
      expired: 'Expired',
      expiresInMin: (minutes: unknown) => `Expires in ${minutes} min`,
      expiresInS: (seconds: unknown) => `Expires in ${seconds}s`,
      aCodeIsAlreadyActive: (expiry: unknown) =>
        `A code is already active — ${expiry}. Create a new one if you no longer have it.`,
      thisRequestLapsedBeforeIt: 'This request lapsed before it was answered.',
      turnOnRemoteControlTo: 'Turn on remote control to get the URL an MCP client connects to.',
      mostMCPClientsCanFinish: 'Most MCP clients can finish signing in only over HTTPS, so turn HTTPS on below.',
      askingTailscaleToPublishIt: 'Asking Tailscale to publish it…',
      tailscaleDidNotPublishIt: 'Tailscale did not publish it.',
      signInEnded: 'Sign-in ended',
      endsTomorrow: 'Ends tomorrow',
      endsInDays: (days: unknown) => `Ends in ${days} days`,
    },
    // src/renderer/src/components/settings/TextGenerationSettingsSection.tsx
    textGenerationSettingsSection: {
      matchTheRepository: 'Match the repository',
      conventionalCommits: 'Conventional Commits',
      myOwnInstructions: 'My own instructions',
      textGeneration: 'Text generation',
      nameChatsWithYourAgent: 'Name chats with your agent',
      textGenerationModel: 'Text generation model',
      noSupportedCLIInstalled: 'No supported CLI installed',
      commitAndPullRequestStyle: 'Commit and pull request style',
      yourStyleGuide: 'Your style guide',
      eGPastTenseSubject: 'E.g. past-tense subject, area first, a body only when needed',
    },
    // src/renderer/src/components/settings/ThirdPartyModuleList.tsx
    thirdPartyModuleList: {
      approved: 'Approved',
      contentOnly: 'Content only',
      needsApproval: 'Needs approval',
      cannotBeApproved: 'Can’t be approved',
      invalidSignature: 'Invalid signature',
      noSpecialAccess: 'No special access.',
      updateToV: 'Update to v',
      details: 'Details',
      turnOff: 'Turn off',
      turnOn: 'Turn on',
      reviewAndApprove: 'Review and approve',
      updateToV2: (latestVersion: unknown) => `Update to v${latestVersion}`,
      showFiles: 'Show files',
      copyId: 'Copy id',
      uninstall: 'Uninstall',
      notApproved: 'Not approved',
      noExtensionsInstalled: 'No extensions installed',
      removeDevelopmentFolder: 'Remove development folder',
      originAt: (url: unknown, path: unknown, commit: unknown) => `${url}${path}${commit ? ` at ${commit}` : ''}`,
      extensionFoldersCouldNotBeLoaded: (count: number, issues: string) =>
        count === 1
          ? `An extension folder couldn’t be loaded: ${issues}`
          : `${count} extension folders couldn’t be loaded: ${issues}`,
      reviewVersion: (version: unknown) => `Review version ${version}`,
      updateTo: (version: unknown) => `Update to ${version}`,
      signedBy: (verified: boolean, signer: string) => `${verified ? 'Verified, signed' : 'Signed'} by ${signer}`,
      signedWithKey: (verified: boolean, key: string) => `${verified ? 'Verified, signed' : 'Signed'}, key ${key}`,
      signed: (verified: boolean) => (verified ? 'Verified, signed' : 'Signed'),
      invalid: 'Invalid',
      unsigned: 'Unsigned',
      notNeededItOnlyCarries: 'Not needed: it only carries content',
      byYou: 'By you',
      notYet: 'Not yet',
      source: 'Source',
      from: 'From',
      folder: 'Folder',
      signature: 'Signature',
    },
    // src/renderer/src/components/settings/TicketTrackerSection.tsx
    ticketTrackerSection: {
      trackersArePlugins: 'Trackers are plugins.',
      jiraLinearGitHubAndGitLab: 'Jira, Linear, GitHub and GitLab install from the plugin catalogue.',
      browsePlugins: 'Browse plugins',
    },
    // src/renderer/src/components/settings/TicketTrackersTab.tsx
    ticketTrackersTab: {
      ticketTrackers: 'Ticket trackers',
    },
    // src/renderer/src/components/settings/ApprovalReviewDialog.tsx
    approvalReviewDialog: {
      approve: (displayName: unknown) => `Approve ${displayName}?`,
      approveAgain: (displayName: unknown) => `Approve ${displayName} again?`,
      newInThisVersion: 'New in this version',
      opensFiles: 'Opens your files in its own editor',
      editorOpens: (editor: unknown, files: unknown) => `${editor}: ${files}`,
      hooks: 'Hooks into what your agents and BuildDog do',
      hooksFailClosed: 'If it fails or is slow, it refuses rather than lets the action through',
      hooksThisComputerOnly: 'Applies to chats on this computer only, not to chats in WSL or on SSH machines',
      takesOver: 'Takes over',
      runsInPlaceOf: (command: unknown, builtIn: unknown) => `${command} runs in place of ${builtIn}`,
      takesOverFallsBack: 'If it fails or is slow, BuildDog runs its own',
      forAgents: 'For your agents and chats',
      needsCare: 'Needs care',
      also: 'Also',
      access: 'Access',
      cancel: 'Cancel',
      approveAndTurnOn: 'Approve and turn on',
      aDevelopmentFolder: (folder: unknown, waiting: unknown, overrides: unknown) =>
        `A development folder, ${folder}${waiting ? '. Approving it replaces the installed extension with its id, which runs until then' : overrides ? ', in place of the installed extension with its id' : ''}. BuildDog runs its code as it is on disk and again after every save, so you approve what it may do, not one version of its code. A save that asks for more asks you again.`,
    },
    // src/renderer/src/components/settings/UpdateChannelSettings.tsx
    updateChannelSettings: {
      updateChannel: 'Update channel',
      stable: 'Stable',
      nightly: 'Nightly',
      switchingBackToStable:
        "Switching back to Stable may install an older build. Changes made on that older build won't carry over when you update again.",
    },
    // src/renderer/src/components/settings/UpdateEverythingCard.tsx
    updateEverythingCard: {
      updateEverything: 'Update everything',
      nothingToUpdate: 'Nothing to update',
      updatesOn: (executionHostLabel: unknown) => `Updates on ${executionHostLabel}`,
      updating: 'Updating…',
      updatesSummary: (count: number, machines: number) =>
        `${count} ${count === 1 ? 'update' : 'updates'}${machines > 1 ? ` on ${machines} machines` : ''}. Paired machines update from their own Settings.`,
      waiting: 'Waiting',
      updated: 'Updated',
      stillTheSameVersion: 'Still the same version',
      didNotUpdate: 'Did not update',
      everyCLIIsUpTo: 'Every CLI is up to date.',
    },
    // src/renderer/src/components/settings/AutoCompactChatsSetting.tsx
    autoCompactChatsSetting: {
      autoCompactChatsByDefault: 'Auto compact chats by default',
      compactsAnIdleClaudeChat:
        'Compacts an idle Claude chat just before its prompt cache expires, so the next message doesn’t pay to re-read the whole conversation. A chat’s own menu can switch it for that chat.',
    },
    // src/renderer/src/components/settings/UsageLimitResumeSettings.tsx
    usageLimitResumeSettings: {
      resumeAfterUsageLimits: 'Resume after usage limits',
    },
    // src/renderer/src/components/settings/useThirdPartyExtensions.ts
    useThirdPartyExtensions: {
      uninstallingPluginsNeedsANewer: 'Uninstalling plugins needs a newer build.',
      uninstall: (name: unknown) => `Uninstall ${name}?`,
      uninstall2: 'Uninstall',
      couldNotUninstall: (name: unknown) => `Couldn’t uninstall ${name}.`,
      cannotInstallHere: 'This window cannot install on its copy of BuildDog.',
      couldntListInstalledExtensions: 'Couldn’t list installed extensions.',
      symbolicLinksWereLeftOut: (links: unknown) =>
        `Symbolic links were left out: ${links}. An extension ships regular files only.`,
      couldntInstallIt: 'Couldn’t install it.',
      couldntSwitchIt: 'Couldn’t switch it.',
      couldntApprove: (displayName: unknown) => `Couldn’t approve ${displayName}.`,
      couldntApproveIt: 'Couldn’t approve it.',
      isADevelopmentFolderRemove: (name: unknown) =>
        `${name} is a development folder. Remove it from a window on BuildDog’s own machine.`,
      couldntRemove: (name: unknown) => `Couldn’t remove ${name}.`,
      uninstallFailed: 'Uninstall failed.',
      couldntOpenItsFolder: 'Couldn’t open its folder.',
      itsFilesAreRemoved:
        'Its files are removed, with its settings, the data it stored outside your projects and the keys you gave it. Work it saved in your projects stays. Its worker, if it is running, stops now.',
      symbolicLinksWereLeftOut2: (links: unknown) => `Symbolic links were left out: ${links}.`,
      buildDogInstalledTheClaudeCode: (leftOut: unknown) =>
        `BuildDog installed the Claude Code plugin’s skills and MCP servers. Left out: ${leftOut}.`,
    },
    // src/renderer/src/components/settings/versionControlProviders.ts
    versionControlProviders: {
      git: 'Git',
      gitHub: 'GitHub',
      gitLab: 'GitLab',
      giteaAndForgejo: 'Gitea and Forgejo',
      authenticatedAs: (login: string) => `Authenticated as ${login}`,
      notAuthenticated: (command: string) => `Not authenticated — ${command}`,
      notInstalledRun: (command: string, thenAuthenticate: boolean) =>
        `Not installed — ${command}${thenAuthenticate ? ', then authenticate' : ''}`,
      versionControl: 'Version control',
      sourceControlProviders: 'Source control providers',
      checking: 'Checking…',
      available: 'Available',
      notInstalledNoOnPATH: (binary: unknown) => `Not installed — no ${binary} on PATH`,
      availabilityUnknownTheCheckDid: 'Availability unknown — the check did not complete',
    },
    // src/renderer/src/components/settings/WorktreesFreeSpaceDialog.tsx
    worktreesFreeSpaceDialog: {
      freeUpSpace: 'Free up space',
      whatToRemove: 'What to remove',
      removeExtraReadyWorktrees: (bytesOf: unknown) => `Remove extra ready worktrees · ${bytesOf}`,
      theMostRecentOnePer: (names: unknown) => `${names}. The most recent one per project stays.`,
      noProjectHasMoreThan: 'No project has more than one ready worktree.',
      removeMergedWorktrees: (bytesOf: unknown) => `Remove merged worktrees · ${bytesOf}`,
      cleanOutsideThePoolAlready: (names: unknown) =>
        `${names}. Clean, outside the pool, already on the default branch.`,
      noCleanMergedWorktreesOutside: 'No clean, merged worktrees outside the pool.',
      clearIgnoredFilesInThe: 'Clear ignored files in the ready worktrees kept',
      dependenciesAndBuildOutputThe: (names: unknown) =>
        `${names}: dependencies and build output. The next agent reinstalls.`,
      noReadyWorktreeIsKept: 'No ready worktree is kept.',
      notMergedNotOffered: (bytesOf: unknown) => `Not merged, not offered · ${bytesOf}`,
      haveUnmergedCommitsRemoveOne: (names: unknown) =>
        `${names} have unmerged commits. Remove one from its own row; its branch is kept.`,
      cancel: 'Cancel',
      freesAbout: (freed: string | null, nothingRemoved: boolean, clearsInstalls: boolean) =>
        `${freed ? `Frees about ${freed}` : nothingRemoved ? 'Nothing to remove' : ''}${clearsInstalls ? `${freed ? ', ' : 'Frees '}what installs took` : ''}`,
      free: (bytes: unknown) => `Free ${bytes}`,
    },
    // src/renderer/src/components/settings/worktreesSettingsModel.ts
    worktreesSettingsModel: {
      inUse: 'In use',
      holdingWork: 'Holding work',
      ready: 'Ready',
      busy: 'Busy',
      missing: 'Missing',
      merged: 'Merged',
      notMerged: 'Not merged',
      notInThePool: 'Not in the pool',
      lastUsed: (when: string) => `Last used ${when}`,
      atRef: (ref: string, sha: string | null | undefined) => `at ${ref}${sha ? ` ${sha.slice(0, 7)}` : ''}`,
      behind: (count: number) => `${count} behind`,
      uncommittedChanges: (count: number) => `It has ${count} uncommitted change${count === 1 ? '' : 's'}.`,
      beingMade: 'Being made',
      gettingReady: 'Getting ready',
      comingBack: 'Coming back',
      beingRemoved: 'Being removed',
      neverUsedYet: 'Never used yet',
      cameBackWithChanges: 'Came back with changes',
      anAgentThatLeasedIt: 'An agent that leased it itself',
      aChatNotOpenHere: 'A chat not open here',
      anotherCopyOfBuildDogManages: 'Another copy of BuildDog manages this pool.',
      itHoldsWorkCommitStash: 'It holds work. Commit, stash or discard it first.',
      itIsInUseIt: 'It is in use. It comes back to the pool when its chat is done.',
      itIsChangingRightNow: 'It is changing right now.',
      theFolderIsGoneGit: 'The folder is gone; git still lists it.',
      noChat: 'No chat',
      itIsLockedByAnother: 'It is locked by another BuildDog profile, or by hand.',
      theChatWorksInIt: (title: unknown) => `The chat “${title}” works in it.`,
      gitCouldNotReadIts: 'Git could not read its status.',
      settledChat: (title: unknown) => `Settled chat “${title}”`,
      everythingElse: 'Everything else',
    },
    // src/renderer/src/components/settings/WorktreesSettingsTab.tsx
    worktreesSettingsTab: {
      removedMissingWorktree: 'Removed the missing worktree from Git.',
      thatDidNotWork: "That didn't work.",
      none: 'None',
      noLimit: 'No limit',
      gB: (gb: unknown) => `${gb} GB`,
      inUse: 'In use',
      readyToReuse: 'Ready to reuse',
      holdingWork: 'Holding work',
      notInThePool: 'Not in the pool',
      stopReusingWorktrees: 'Stop reusing worktrees?',
      turnOffAndRemove: 'Turn off and remove',
      remove: (name: unknown) => `Remove ${name}?`,
      remove2: 'Remove',
      removeWorktree: (count: number) => `Remove ${count} worktree${count === 1 ? '' : 's'}?`,
      removed: (removedCount: number, failures: string) => `Removed ${removedCount}. ${failures}`,
      clearIgnoredFilesIn: (name: unknown) => `Clear ignored files in ${name}?`,
      deletesItsDependenciesAndBuild:
        'Deletes its dependencies and build output. The next agent here reinstalls from scratch.',
      clear: 'Clear',
      commitTheChangesIn: (name: unknown) => `Commit the changes in ${name}`,
      commitMessage: 'Commit message',
      commit: 'Commit',
      discardTheChangesIn: (name: unknown) => `Discard the changes in ${name}?`,
      deletesUncommittedChangesAndUntracke:
        "Deletes uncommitted changes and untracked files. Commits are kept. Can't be undone.",
      discard: 'Discard',
      gitPrunedMissingWorktreesBut: (name: unknown) => `Git pruned missing worktrees but couldn't confirm ${name}.`,
      gitKeptItIsLocked: (name: string, lockedReason: string | null | undefined) =>
        `Couldn't remove ${name} because it is locked${lockedReason ? ` (${lockedReason})` : ''}. Unlock it in the Worktree manager.`,
      gitStillLists: (name: unknown) => `Git still lists ${name}.`,
      gitForgotAndOtherMissing: (name: string, others: number) =>
        `Removed ${name} and ${others} other missing worktree${others === 1 ? '' : 's'} from Git.`,
      gitForgot: (name: unknown) => `Removed missing worktree ${name} from Git.`,
      worktrees: 'Worktrees',
      worktreesAreManagedFromThe: 'Worktrees are managed from the desktop app.',
      measureEveryWorktreeAgain: 'Measure every worktree again',
      measuringEveryWorktree: 'Measuring every worktree',
      freeUpSpace: 'Free up space…',
      couldNotReadTheWorktrees: 'Could not read the worktrees.',
      overview: 'Overview',
      onDisk: 'On disk',
      pool: 'Pool',
      reuseWorktreesForNewChats: 'Reuse worktrees for new chats',
      readyWorktreesToKeep: 'Ready worktrees to keep per project',
      mostWorktreesPerProject: 'Most worktrees per project',
      giveBackIdleWorktreesAfter: 'Return idle worktrees to pool after',
      diskLimit: 'Disk limit',
      gB2: (diskLimitGb: unknown) => `${diskLimitGb} GB`,
      location: 'Location',
      branches: 'Branches',
      show: 'Show',
      all: (all: unknown) => `All ${all}`,
      inUse2: (value: unknown) => `In use ${value}`,
      ready: (ready: unknown) => `Ready ${ready}`,
      holdingWork2: (held: unknown) => `Holding work ${held}`,
      notInThePool2: (other: unknown) => `Not in the pool ${other}`,
      filterWorktrees: 'Filter worktrees',
      filterByBranchChatOr: 'Filter by branch, chat or path',
      readingEveryWorktree: 'Reading every worktree…',
      noWorktreesYet: 'No worktrees yet.',
      nothingMatches: 'Nothing matches.',
      eachNewChatGetsIts: 'Each new chat gets its own worktree, listed here.',
      clearSelection: 'Clear selection',
      showFolder: 'Show folder',
      copyPath: 'Copy path',
      anotherCopyOfStudioManages: 'Another copy of BuildDog manages this pool',
      changeItsWorktreesFromThat: 'Change its worktrees from that copy',
      worktreesOf: (name: unknown) => `Worktrees of ${name}`,
      select: 'Select',
      worktree: 'Worktree',
      status: 'Status',
      lastUsed: 'Last used',
      size: 'Size',
      actions: 'Actions',
      notInThePoolOther: 'Not in the pool: other worktrees of this project',
      showInFinder: 'Show in Finder',
      clearIgnoredFiles: 'Clear ignored files…',
      remove4: 'Remove…',
      stashChangesAndReuse: 'Stash changes and reuse',
      keepItOutOfThe: 'Keep it out of the pool',
      discardChanges: 'Discard changes…',
      select2: (name: unknown) => `Select ${name}`,
      working: 'Working',
      cancelInstall: 'Cancel install',
      commit2: 'Commit…',
      openChat: 'Open chat',
      prune: 'Prune',
      moreFor: (name: unknown) => `More for ${name}`,
      installDependenciesWhenTheLockfile: 'Install dependencies when the lockfile changes',
      reinstallsBeforeAnAgentStarts:
        "This runs the project's install scripts as you, so turn it on only for code you trust.",
      installCommand: 'Install command',
      installCommandFor: (projectName: unknown) => `Install command for ${projectName}`,
      fromTheLockfile: 'From the lockfile',
      branchPrefix: 'Branch prefix',
      noPrefix: 'No prefix',
      returnsToThePoolWhen: (leasedAgo: string, byAgent: boolean) =>
        `${leasedAgo}${byAgent ? ', leased by an agent' : ''}. Returns to the pool when its chat is done, or once idle, clean and pushed.`,
      staysOnDiskUntilIts: (toUpperCase: unknown, slice: unknown) =>
        `${toUpperCase}${slice}. Stays on disk until its ignored files are cleared.`,
      stashAndReuse: 'Stash and reuse',
      removeFromThePool: 'Remove from the pool…',
      notMeasuredYet: 'Not measured yet.',
      couldNotReadThePoolsSettings: (message: string) => `Could not read the pool's settings: ${message}`,
      readyWorktreesRemovedNow: (count: number, freed: string | null) =>
        `The ${count} ready worktree${count === 1 ? ' is' : 's are'} removed now${freed ? `, freeing up to ${freed}` : ''}. Ones in use, holding changes or holding a chat's history stay.`,
      deletesTheFolderAndFrees: (freed: string | null) =>
        `Deletes the folder${freed ? ` and frees ${freed}` : ''}. It has no uncommitted changes.`,
      deletesTheirFoldersAndFrees: (freed: string | null) =>
        `Deletes their folders${freed ? ` and frees ${freed}` : ''}. None has uncommitted changes; branches are kept.`,
      removedName: (name: string) => `Removed ${name}.`,
      notRemoved: 'not removed',
      removedWorktrees: (count: number) => `Removed ${count} worktree${count === 1 ? '' : 's'}.`,
      cleared: 'Cleared.',
      committedBackInThePool: 'Committed; back in the pool.',
      stashedBackInThePool: 'Stashed; back in the pool.',
      discardedBackInThePool: 'Discarded; back in the pool.',
      keptAsAnOrdinaryWorktree: 'Kept as an ordinary worktree, outside the pool.',
      commitsEverythingInItOnBranch: (branch: string | null) =>
        `Commits everything in it on ${branch ?? 'its branch'}, then the worktree goes back to the pool.`,
      poolLimitGb: (gb: number) => `pool limit ${gb} GB`,
      noPoolLimit: 'no pool limit',
      countSelected: (count: number) => `${count} selected`,
      removeCountFreeSize: (count: number, size: string) => `Remove ${count} · free ${size}`,
      worktreeCount: (count: number) => `${count} worktree${count === 1 ? '' : 's'}`,
      newWorktreesAreNamedExample: <T>(example: T, hasPrefix: boolean) =>
        hasPrefix
          ? (['New worktrees are named ', example] as const)
          : (['New worktrees are named ', example, ', with no prefix'] as const),
      chatTitle: (title: string, settled: boolean) => (settled ? `${title} (settled)` : title),
      andMore: (count: number) => `\n… and ${count} more`,
      commitToBranch: (branch: string | null) => `Commit to ${branch ?? 'a branch'}…`,
      stoppedTheAgentStartsWithout: (command: unknown) => `Stopped ${command}. The agent starts without it.`,
      thatInstallHadAlreadyEnded: 'That install had already ended.',
      theBranchAndItsCommits: (branch: unknown, commits: unknown) =>
        `The branch ${branch} and its ${commits} commits not on the default branch are kept.`,
      theNextChatGetsA: 'The next chat gets a new worktree, with no dependencies installed.',
      theBranchIsKept: (branch: unknown) => `The branch ${branch} is kept.`,
      workLeftInAPooled: 'Work left in a pooled worktree',
      poolOverItsGBLimit: (diskLimitGb: unknown) => `Pool over its ${diskLimitGb} GB limit`,
      underThePoolLimit: (size: unknown) => `${size} under the pool limit`,
      projectSprintengineWorktreesProject: '<project>/../.sprintengine-worktrees/<project>/',
      noBranch: 'no branch',
      installingDependencies: (progress: unknown) => `installing dependencies · ${progress}`,
      theChatWasDoneWith:
        'The chat was done with changes that are not committed. Nothing is reused or removed until you decide what happens to them.',
      leasedWithWorktreeLease: 'leased with worktree.lease',
      settledChat: 'settled chat',
      chat: 'chat',
      since: (when: string) => `since ${when}`,
      keptForItsChatOn: (branch: string) => `kept for its chat on ${branch}`,
      keptBecause: (reason: string) => `kept: ${reason}`,
      lastOn: (branch: string) => `last on ${branch}`,
      path: 'Path',
      branch: 'Branch',
      at: 'At',
      forkedFrom: 'Forked from',
      chat2: 'Chat',
      leased: 'Leased',
      leasesServed: 'Leases served',
      lastBranch: 'Last branch',
      lastError: 'Last error',
      kept: 'Kept',
    },
    // src/renderer/src/components/settings/cliModelListEdit.ts
    cliModelListEdit: {
      typeAModelIdFirst: 'Type a model id first.',
      aModelIdHasNo: 'A model id has no spaces in it.',
      aModelIdCannotStart: 'A model id cannot start with a dash.',
      aModelIdIsAt: (max: unknown) => `A model id is at most ${max} characters.`,
      isAlreadyInSList: (id: unknown, displayName: unknown) => `${id} is already in ${displayName}'s list.`,
    },
    // src/renderer/src/components/settings/extensionCatalogueModel.ts
    extensionCatalogueModel: {
      needsBuildDog: (version: string | undefined) => `Needs BuildDog ${version ?? 'newer'}`,
      themes: 'Themes',
      icons: 'Icons',
      codeLanguages: 'Code languages',
      translations: 'Translations',
      editors: 'Editors',
      commandsPanels: 'Commands & panels',
      skillsMCP: 'Skills & MCP',
      modelProviders: 'Model providers',
      command: 'Command',
      menuItem: 'Menu item',
      topBarItem: 'Top bar item',
      panel: 'Panel',
      door: 'Door',
      settingsSection: 'Settings section',
      toolForAgents: 'Tool for agents',
      agentHook: 'Agent hook',
      syntaxHighlighting: 'Syntax highlighting',
      editor: 'Editor',
      keyboardShortcut: 'Keyboard shortcut',
      statusBarItem: 'Status bar item',
      setting: 'Setting',
      skill: 'Skill',
      mCPServer: 'MCP server',
      modelProvider: 'Model provider',
      contentOnlyNothingRuns: 'Content only: nothing runs.',
      declarativeItAddsWhatIts:
        'Declarative: it adds what its extension.json says, and runs no code of its own in BuildDog.',
      drawsItsOwnSurfacesIn: 'Draws its own surfaces in sandboxed frames.',
      runsCodeOnThisMachine:
        'Runs code on this machine, in a process of its own, with full access to your account here.',
      removedByBuildDogsKillList: 'Removed by BuildDog’s kill list',
    },
    // src/renderer/src/components/settings/storefrontView.ts
    storefrontView: {
      agentCLI: 'Agent CLI',
      skillPack: 'Skill pack',
    },
    // src/renderer/src/components/settings/ModuleControls.tsx
    moduleControls: {
      core: 'Core',
      devTools: 'Dev tools',
      versionControl: 'Version control',
      planningAutomation: 'Planning & automation',
      insights: 'Insights',
      connections: 'Connections',
      other: 'Other',
    },
    // src/renderer/src/components/settings/SettingsAtoms.tsx
    settingsAtoms: {
      none: 'None',
    },
    // src/renderer/src/components/settings/designSystemSettingsModel.ts
    designSystemSettingsModel: {
      fromYourLibrary: 'from your library',
      fromAnImportedFolder: 'from an imported folder',
      createdInThisProject: 'created in this project',
    },
  },
  shared: {
    // src/shared/app-theme.ts
    appTheme: {
      matchSystem: 'Match system',
      followsYourOSPreference: 'Follows your OS preference',
      dark: 'Dark',
      calmNeutralInkGreenAccent: 'Calm neutral ink, green accent',
      light: 'Light',
      coolNeutralWhiteGreenAccent: 'Cool-neutral white, green accent',
      paper: 'Paper',
      warmCreamAndSageGreen: 'Warm cream and sage, green accent',
      vellum: 'Vellum',
      warmVintageParchment: 'Warm vintage parchment',
      herbarium: 'Herbarium',
      sageGreenParchmentWarmCards: 'Sage-green parchment, warm cards',
      herbariumDark: 'Herbarium Dark',
      darkSlateSageGreenAccent: 'Dark slate, sage-green accent',
      slate: 'Slate',
      neutralEditorGrey: 'Neutral editor grey',
      sage: 'Sage',
      mutedGrayGreenTerracottaAccent: 'Muted gray-green, terracotta accent',
      lantern: 'Lantern',
      lateNightWarmAmber: 'Late-night warm amber',
      tokyoNight: 'Tokyo Night',
      mutedBlueNightCoding: 'Muted blue night coding',
      rosePine: 'Rose Pine',
      softMauveAndRose: 'Soft mauve and rose',
      nord: 'Nord',
      arcticBlueGreyFrostAccent: 'Arctic blue-grey, frost accent',
      dracula: 'Dracula',
      darkVioletNeonPinkAccent: 'Dark violet, neon pink accent',
      catppuccinMocha: 'Catppuccin Mocha',
      deepPastelNightMauveAccent: 'Deep pastel night, mauve accent',
      catppuccinLatte: 'Catppuccin Latte',
      softPastelDayMauveAccent: 'Soft pastel day, mauve accent',
    },
    // src/shared/artifacts.ts
    artifacts: {
      useTheRepositorysHttpsOr: 'Use the repository’s https or ssh address.',
      leaveTheSignInOut:
        'Leave the sign-in out of the address. BuildDog uses the credentials this machine already has for the host (gh, or git’s own).',
      enterTheRepositorysAddress:
        'Enter the repository’s address, such as https://github.com/acme/artifacts, git@github.com:acme/artifacts.git, or acme/artifacts on github.com.',
      settingsArtifacts: 'Settings ▸ Artifacts',
      buildDogArtifacts: 'BuildDog artifacts',
    },
    // src/shared/background-mode.ts
    backgroundMode: {
      buildDogIsRunningInThe: 'BuildDog is running in the background',
      openBuildDog: 'Open BuildDog',
      quitBuildDog: 'Quit BuildDog',
      noAgentSessionsRunning: 'No agent sessions running',
      agentSessionsRunning: (count: number) => `${count} agent session${count === 1 ? '' : 's'} running`,
      gatewayListening: 'BuildDog gateway listening',
      gatewayNotListening: 'BuildDog gateway not listening',
      runningInTheBackgroundTooltip: (sessions: string, gateway: string) =>
        `BuildDog — running in the background · ${sessions} · ${gateway}`,
    },
    backlog: {
      // src/shared/backlog/durable-links.ts
      durableLinks: {
        pullRequest: (repoLabel: string | undefined) => (repoLabel ? `Pull request (${repoLabel})` : 'Pull request'),
      },
      // src/shared/backlog/epics.ts
      epics: {
        noEpic: 'No epic',
        unknownEpic: 'Unknown epic',
      },
    },
    // src/shared/browser-devices.ts
    browserDevices: {
      iPhoneSE: 'iPhone SE',
      iPhoneXR: 'iPhone XR',
      iPhone12Pro: 'iPhone 12 Pro',
      iPhone14ProMax: 'iPhone 14 Pro Max',
      pixel7: 'Pixel 7',
      galaxyS8: 'Galaxy S8+',
      galaxyS20Ultra: 'Galaxy S20 Ultra',
      iPadMini: 'iPad Mini',
      iPadAir: 'iPad Air',
      iPadPro: 'iPad Pro',
      surfacePro7: 'Surface Pro 7',
      surfaceDuo: 'Surface Duo',
      galaxyZFold5: 'Galaxy Z Fold 5',
      asusZenbookFold: 'Asus Zenbook Fold',
      galaxyA5171: 'Galaxy A51/71',
      nestHub: 'Nest Hub',
      nestHubMax: 'Nest Hub Max',
    },
    canvas: {
      // src/shared/canvas/lint.ts
      lint: {
        idAppearsTimesEveryMerge: (id: unknown, count: unknown) =>
          `Id ${id} appears ${count} times. Every merge and every binding resolves it to one element, so the others are unreachable.`,
        textNamesContainerWhichIs: (id: unknown, containerId: unknown) =>
          `Text ${id} names container ${containerId}, which is not on the board. The label floats free.`,
        bindsToButDoesNot: (id: unknown, targetId: unknown) =>
          `${id} binds to ${targetId}, but ${targetId} does not list it in boundElements. Dragging ${targetId} will leave the arrow behind.`,
        labelNamesContainerButDoes: (id: unknown, containerId: unknown) =>
          `Label ${id} names container ${containerId}, but ${containerId} does not list it. The label will not move with the shape.`,
        listsLabelButThatText: (id: unknown, boundId: unknown) =>
          `${id} lists label ${boundId}, but that text names a different container.`,
        listsInBoundElementsButIs: (id: unknown, boundId: unknown) =>
          `${id} lists ${boundId} in boundElements, but ${boundId} is not bound to it at either end.`,
        theLabelOnNeedsAbout: (containerId: unknown, estimatedWidth: unknown, width: unknown) =>
          `The label on ${containerId} needs about ${estimatedWidth}px but the shape is ${width}px wide. Widen the shape or shorten the label.`,
        theLabelOnNeedsAbout2: (containerId: unknown, estimatedHeight: unknown, height: unknown) =>
          `The label on ${containerId} needs about ${estimatedHeight}px of height but the shape is ${height}px tall.`,
        andOverlapMoveOneAside: (id: unknown, otherId: unknown) =>
          `${id} and ${otherId} overlap. Move one aside or make the containment deliberate by putting one fully inside the other.`,
        andArePxApartBelow: (id: unknown, otherId: unknown, gap: unknown, crampedGap: unknown) =>
          `${id} and ${otherId} are ${gap}px apart; below ${crampedGap}px they read as one shape.`,
        arrowIsPxLongBelow: (id: unknown, length: unknown, shortArrow: unknown) =>
          `Arrow ${id} is ${length}px long; below ${shortArrow}px its head and tail are hard to tell apart. Move the shapes further apart.`,
        theOfArrowSitsInside: (end: 'start' | 'end', id: unknown, shapeId: unknown) =>
          `The ${end} of arrow ${id} sits inside ${shapeId} without being bound to it. Bind it, or stop the arrow at the edge.`,
        arrowsAndBothLandOn: (id: unknown, otherId: unknown, targetId: unknown) =>
          `Arrows ${id} and ${otherId} both land on ${targetId} at the same point from the same side. Spread their focus so the fan reads.`,
        isBoundAtItsTo: (type: unknown, id: unknown, which: 'startBinding' | 'endBinding', target: unknown) =>
          `${type} ${id} is bound at its ${which === 'startBinding' ? 'start' : 'end'} to ${target}, which is not on the board. The end will not follow anything.`,
        thisBoardIsLargeEnough:
          'This board is large enough that the overlap, arrow-tip and fan-in checks stopped early. Lint a region of it by drawing the section on its own board, or reduce the number of elements.',
      },
      // src/shared/canvas/commit-checks.ts
      commitChecks: {
        thisCallCarriedNoBoard: 'This call carried no board.',
        thisCallNamedNoWorkspace: 'This call named no workspace.',
        aBoardPathMustBe: 'A board path must be a string.',
        thatIsNotABoard: 'That is not a board store.',
        aCommitMustCarryAn: 'A commit must carry an array of elements.',
        aBoardMayHoldAt: (max: unknown, count: unknown) =>
          `A board may hold at most ${max} elements; this one has ${count}.`,
        everyElementMustBeAn: 'Every element must be an object.',
        everyElementMustCarryAn: 'Every element must carry an id.',
        everyElementMustCarryA: 'Every element must carry a type.',
        elementHasNoVersionTo: (id: unknown) => `Element ${id} has no version to merge on.`,
        elementHasNoVersionNonceTo: (id: unknown) => `Element ${id} has no versionNonce to merge on.`,
        thisSceneCouldNotBe: 'This scene could not be serialized.',
        theDrawingItselfIsOver: (size: unknown, max: unknown) =>
          `The drawing itself is ${size}, over the ${max} a board may hold. Split it across two boards.`,
        theEmbeddedFileCouldNot: (id: unknown) => `The embedded file ${id} could not be serialized.`,
        theEmbeddedFileIsOver: (id: unknown, size: unknown, max: unknown) =>
          `The embedded file ${id} is ${size}, over the ${max} one image may be. Remove it, or bring in a smaller copy.`,
        theImagesOnThisBoard: (total: unknown, max: unknown) =>
          `The images on this board come to ${total}, over the ${max} a board may hold. Remove some of them.`,
        thisBoardComesToWith: (total: unknown, max: unknown) =>
          `This board comes to ${total} with its images, over the ${max} one board may hold. Split it, or remove an embedded image.`,
      },
      // src/shared/canvas/describe.ts
      describe: {
        elements: 'Elements',
        connections: 'Connections',
        groups: 'Groups',
        frames: 'Frames',
        boardElementS: (count: number, breakdown: string) =>
          `Board: ${count} element(s)${breakdown ? ` (${breakdown})` : ''}.`,
        boundsX: (x: unknown, y: unknown, width: unknown, height: unknown) => `Bounds: (${x},${y}) ${width}x${height}.`,
        boundsEmptyBoard: 'Bounds: empty board.',
        labelledOf: (labelled: unknown, visibleCount: unknown) => `Labelled: ${labelled} of ${visibleCount}.`,
        truncatedAt: (maxChars: number, elements: number, lines: number) =>
          `... truncated at ${maxChars} characters: ${elements} more element(s) and ${lines} more line(s) omitted. Narrow the read with canvas.find.`,
      },
      // src/shared/canvas/diff.ts
      diff: {
        addedIdAt: (type: unknown, name: unknown, x: unknown, y: unknown) => `Added ${type} ${name} at (${x},${y})`,
        andMoreChangeSRe: (count: unknown) => `... and ${count} more change(s). Re-read the board.`,
        removed: (name: string) => `Removed ${name}`,
        movedAndResized: (name: string, at: string, size: string) => `Moved ${name} to ${at} and resized to ${size}`,
        moved: (name: string, at: string) => `Moved ${name} to ${at}`,
        resized: (name: string, size: string) => `Resized ${name} to ${size}`,
        relabelled: (subject: string, label: string | null | undefined) =>
          `Relabelled ${subject} -> ${label ? `"${label}"` : '(no label)'}`,
      },
      // src/shared/canvas/paths.ts
      paths: {
        aBoardIdIsCanvas: (input: unknown) => `A board id is canvas://ws_…/<board>, from canvas.list: ${input}`,
        aBoardPathMustBe: 'A board path must be a string.',
        aBoardPathMustNot: 'A board path must not be empty.',
        aBoardPathMustNot2: 'A board path must not contain a NUL byte.',
        aBoardPathMustBe2: (input: unknown) => `A board path must be project-relative, not a drive path: ${input}`,
        aBoardPathMustBe3: (input: unknown) => `A board path must be project-relative, not absolute: ${input}`,
        aBoardPathMustNot3: (input: unknown) => `A board path must not climb out of the project: ${input}`,
        aBoardPathMustNot4: (segment: unknown, input: unknown) =>
          `A board path must not lead through ${segment}: ${input}`,
        aBoardPathMustName: 'A board path must name a file.',
        aBoardMustBeA: (extension: unknown, input: unknown) => `A board must be a ${extension} file: ${input}`,
      },
      // src/shared/canvas/scene-file.ts
      sceneFile: {
        theBoardFileIsNot: (message: unknown) => `The board file is not valid JSON: ${message}`,
        theBoardFileMustContain: 'The board file must contain a JSON object.',
        theBoardFileDeclaresType: (declaredType: unknown) =>
          `The board file declares type ${declaredType}, not a scene.`,
      },
      // src/shared/canvas/skeleton.ts
      skeleton: {
        mustBeAnObject: (label: unknown) => `${label} must be an object.`,
        hasAnUnknownFieldKnown: (label: unknown, key: unknown, join: unknown) =>
          `${label} has an unknown field "${key}". Known fields: ${join}.`,
        mustNotSetItIs: (label: unknown, key: unknown) =>
          `${label} must not set "${key}" — it is fixed for the element's life.`,
        isRequiredAndMustBe: (label: unknown, axis: unknown) =>
          `${label}.${axis} is required and must be a finite number.`,
        mustBeAString: (where: unknown) => `${where} must be a string.`,
        mustBeAStringOr: (where: unknown) => `${where} must be a string or null.`,
        mustBeTrueOrFalse: (where: unknown) => `${where} must be true or false.`,
        mustBeAFiniteNumber: (where: unknown) => `${where} must be a finite number.`,
        mustBeOneOf: (where: unknown, join: unknown) => `${where} must be one of ${join}.`,
        mustBeAnArrayOf: (where: unknown) => `${where} must be an array of ids.`,
        mustContainIdsOnly: (where: unknown) => `${where} must contain ids only.`,
        mustBeAnArrayOf2: (where: unknown) => `${where} must be an array of [x, y] pairs.`,
        mustBeAPairOf: (where: unknown, i: unknown) => `${where}[${i}] must be a pair of finite numbers.`,
        anEditMustBeAn: 'An edit must be an object.',
        anEditHasAnUnknown: (key: unknown) =>
          `An edit has an unknown field "${key}". Known fields: delete, update, create.`,
        editDeleteMustBeAn: 'edit.delete must be an array of ids.',
        deleteMustBeAnId: (i: unknown) => `delete[${i}] must be an id string.`,
        deleteNamesWhichIsNot: (i: unknown, id: unknown) => `delete[${i}] names ${id}, which is not on this board.`,
        editUpdateMustBeAn: 'edit.update must be an array of { id, set } entries.',
        mustBeAnObjectWith: (label: unknown) => `${label} must be an object with id and set.`,
        hasAnUnknownFieldKnown2: (label: unknown, key: unknown) =>
          `${label} has an unknown field "${key}". Known fields: id, set.`,
        idMustBeAnId: (label: unknown) => `${label}.id must be an id string.`,
        idNamesWhichIsNot: (label: unknown, id: unknown) => `${label}.id names ${id}, which is not on this board.`,
        setIsRequired: (label: unknown) => `${label}.set is required.`,
        editCreateMustBeAn: 'edit.create must be an array of elements.',
        tempIdIsUsedTwiceIn: (label: unknown, tempId: unknown) =>
          `${label}.tempId "${tempId}" is used twice in this edit.`,
        namesWhichIsNeitherOn: (label: unknown, field: unknown, value: unknown) =>
          `${label}.${field} names ${value}, which is neither on this board nor a tempId in this edit.`,
        childrenNamesWhichIsNeither: (label: unknown, i: unknown, child: unknown) =>
          `${label}.children[${i}] names ${child}, which is neither on this board nor a tempId in this edit.`,
      },
    },
    // src/shared/cli-plugin-manifest.ts
    cliPluginManifest: {
      cLIPluginManifestMustBe: 'CLI plugin manifest must be a JSON object.',
      kindMustBeCliWhen: "kind must be 'cli' when present (provider manifests are validated separately).",
      isOnlyValidOnProvider: (field: unknown) => `${field} is only valid on provider manifests with kind "provider".`,
      versionMustBeAPositive: 'version must be a positive integer.',
      permissionPresetsMustBeAnObject: 'permissionPresets must be an object.',
      presetMustBeAnObject: 'Preset must be an object.',
      argsMustBeAnArray: 'args must be an array of strings.',
      envMustBeAnObject: 'env must be an object of strings.',
      mustBeAString: (key: unknown) => `${key} must be a string.`,
      aKeyIsTheLevel: (name: unknown, generic: unknown) => `A ${name} key is the ${generic} level; omit level.`,
      aModeIdIsA: 'A mode id is a letter, then up to 39 letters, digits, - or _.',
      aModeOfTheCLIs: "A mode of the CLI's own names the preset it sits at: manual, auto or bypass.",
      mustBeANonEmpty: (path: unknown) => `${path} must be a non-empty array of argv tokens.`,
      argvTokensMustBeStrings: 'argv tokens must be strings or directive objects.',
      argvDirectiveMustUseExactly: 'argv directive must use exactly one of: spread, spreadIf, valueIf.',
      valueIfMustBeAString: 'valueIf must be a string variable name.',
      valueMustBeAString: 'value must be a string template.',
      mustBeAStringVariable: (directive: unknown) => `${directive} must be a string variable name.`,
      launchMustBeAnObject: 'launch must be an object.',
      launchCwdMustBeA: 'launch.cwd must be a string when present.',
      launchEnvMustBeAn: 'launch.env must be an object of string values.',
      resumeMustBeAnObject: 'resume must be an object when present.',
      resumeSupportedMustBeA: 'resume.supported must be a boolean.',
      promptInjectionMustBeAnObject: 'promptInjection must be an object.',
      modeMustBeOneOf: (choices: unknown) => `mode must be one of: ${choices}.`,
      sendAfterReadyRequiresA: 'send-after-ready requires a readiness signal.',
      sendAfterReadyTypesThe: 'send-after-ready types the first message in, so its overflow must be input.',
      readinessMustBeAnObject: 'readiness must be an object when present.',
      readinessTypeMustBeOne: 'readiness.type must be one of: output-match, bracketed-paste.',
      readinessPatternMustBeA: 'readiness.pattern must be a non-empty string.',
      readinessPatternMustBeA2: 'readiness.pattern must be a valid regex.',
      readinessTimeoutMsMustBeA: 'readiness.timeoutMs must be a positive number.',
      overflowMustBeAnObject: 'overflow must be an object when present.',
      overflowModeMustBeOne: 'overflow.mode must be one of: input, file.',
      overflowArgsMustBeAn: 'overflow.args must be an array of strings.',
      overflowEnvIsOnlyValid: 'overflow.env is only valid for input.',
      overflowEnvMustMapNames: 'overflow.env must map names to strings.',
      aFileOverflowMustName: 'A file overflow must name {{promptFile}} in its args.',
      contextInjectionMustBeAnObject: 'contextInjection must be an object when present.',
      contextInjectionArgsMustBeAn: 'contextInjection.args must be an array of string templates.',
      contextInjectionEnvMustBeAn: 'contextInjection.env must be an object of string templates.',
      argvContextInjectionRequiresA: 'argv context injection requires a non-empty args array.',
      envContextInjectionRequiresA: 'env context injection requires a non-empty env object.',
      promptContextInjectionRendersNo:
        'prompt context injection renders no args and no env; remove them or declare argv/env.',
      mustBeAnObject: (path: unknown) => `${path} must be an object.`,
      outputSentinelCompletionRequiresA: 'output-sentinel completion requires a sentinel string.',
      mcpSignalCompletionRequiresA: 'mcp-signal completion requires a signalTool name.',
      idleAtPromptRequiresA: 'idle-at-prompt requires a positive idleMs.',
      idleAtPromptRequiresA2: 'idle-at-prompt requires a non-empty promptPattern.',
      mcpConfigMustBeAnObject: 'mcpConfig must be an object.',
      mcpConfigPathMustBeA: 'mcpConfig.path must be a non-empty string.',
      mcpConfigUserPathMustBeA: 'mcpConfig.userPath must be a non-empty string when present.',
      mcpConfigFormatMustBeOne: (choices: unknown) => `mcpConfig.format must be one of: ${choices}.`,
      agentStateSpecMustBeAnObject: 'agentStateSpec must be an object when present.',
      agentStateSpecRegistrationMustBeAn: 'agentStateSpec.registration must be an object.',
      registrationKindMustBeOne: (choices: unknown) => `registration.kind must be one of: ${choices}.`,
      registrationPathMustBeA:
        'registration.path must be a safe workspace-relative path (forward slashes, no traversal).',
      pluginFileRegistrationRequiresA: 'plugin-file registration requires a bundled reporter template name.',
      registrationTemplateIsOnlyValid: 'registration.template is only valid for plugin-file registrations.',
      registrationScopeMustBeOne: (choices: unknown) => `registration.scope must be one of: ${choices}.`,
      statusLineMustBeABoolean: 'statusLine must be a boolean when present.',
      statusLineIsNotSupportedFor: 'statusLine is not supported for a user-scoped registration.',
      statusLineIsOnlySupportedFor: 'statusLine is only supported for a settings-json registration.',
      agentStateSpecEventsMustBeA: 'agentStateSpec.events must be a non-empty array.',
      eventSpecMustBeAn: 'Event spec must be an object.',
      eventMustBeANon: 'event must be a non-empty string.',
      duplicateEvent: (event: unknown) => `duplicate event "${event}".`,
      phaseMustBeOneOf: (choices: unknown) => `phase must be one of: ${choices}.`,
      matcherMustBeAString: 'matcher must be a string when present.',
      mustBeABooleanWhen: (flag: unknown) => `${flag} must be a boolean when present.`,
      backgroundMustBeStartOr: "background must be 'start' or 'stop' when present.",
      fieldMustBeOneOf: (clause: unknown, choices: unknown) => `${clause}.field must be one of: ${choices}.`,
      oneOfMustBeANon: (clause: unknown) => `${clause}.oneOf must be a non-empty array of strings.`,
      capabilitiesMustBeAnObject: 'capabilities must be an object.',
      mustBeABoolean: (name: unknown) => `${name} must be a boolean.`,
      imageInputMustBeABoolean: 'imageInput must be a boolean when present.',
      chatHistoryFileMustBeAString: 'chatHistoryFile must be a string when present.',
      launchPluginsMustBeAnObject: 'launchPlugins must be an object when present.',
      launchPluginsArgsMustBeA: 'launchPlugins.args must be a non-empty array of string templates.',
      launchPluginsArgsMustReference:
        'launchPlugins.args must reference {{pluginDir}} — it is rendered once per directory.',
      launchSettingsMustBeAnObject: 'launchSettings must be an object when present.',
      launchSettingsArgsMustBeA: 'launchSettings.args must be a non-empty array of string templates.',
      launchSettingsArgsMustReference:
        'launchSettings.args must reference {{launchSettingsJson}} — it carries the merged settings document.',
      themeSelectionMustBeAnObject: 'themeSelection must be an object when present.',
      themeSelectionArgsMustBeA: 'themeSelection.args must be a non-empty array of string templates.',
      themeSelectionSchemesMustBeAn:
        'themeSelection.schemes must be an object mapping "light" and "dark" to theme names.',
      themeSelectionSchemesMustBeA: (scheme: unknown) =>
        `themeSelection.schemes.${scheme} must be a non-empty string when schemes is present.`,
      reasoningSelectionMustBeAnObject: 'reasoningSelection must be an object when present.',
      reasoningSelectionArgsMustBeA: 'reasoningSelection.args must be a non-empty array of string templates.',
      reasoningSelectionLevelsMustBeA: 'reasoningSelection.levels must be a non-empty array of level options.',
      reasoningLevelMustBeAn: 'Reasoning level must be an object.',
      reasoningSelectionDefaultMustBeA: 'reasoningSelection.default must be a non-empty string when present.',
      reasoningSelectionDefaultMustBeOne: 'reasoningSelection.default must be one of the declared level ids.',
      modelSelectionMustBeAnObject: 'modelSelection must be an object when present.',
      modelSelectionArgsMustBeA: 'modelSelection.args must be a non-empty array of string templates.',
      modelSelectionAllowCustomIdMustBeA: 'modelSelection.allowCustomId must be a boolean when present.',
      variablesMustBeAnObject: 'variables must be an object.',
      variableDeclarationMustBeAn: 'Variable declaration must be an object.',
      typeMustBeOneOf: (choices: unknown) => `type must be one of: ${choices}.`,
      labelMustBeAString: 'label must be a string.',
      enumVariablesRequireANon: 'enum variables require a non-empty options array.',
      enumOptionsMustBeStrings: 'enum options must be strings.',
      authMustBeAnObject: 'auth must be an object when present.',
      authTypeMustBeOne: (choices: unknown) => `auth.type must be one of: ${choices}.`,
      mustBeAnObjectWhen: (path: unknown) => `${path} must be an object when present.`,
      argsMustBeANon: (path: unknown) => `${path}.args must be a non-empty list of non-empty strings.`,
      skillIntegrationMustBeAnObject: 'skillIntegration must be an object when present.',
      skillIntegrationSupportMustBeOne: (choices: unknown) => `skillIntegration.support must be one of: ${choices}.`,
      nativeSkillIntegrationRequiresAt: 'native skillIntegration requires at least one install target.',
      installTargetsAreOnlyValidWhen: 'installTargets are only valid when skillIntegration.support is "native".',
      skillInstallTargetMustBe: 'Skill install target must be an object.',
      scopeMustBeOneOf: (choices: unknown) => `scope must be one of: ${choices}.`,
      formatMustBeOneOf: (choices: unknown) => `format must be one of: ${choices}.`,
      restartRequiredMustBeABoolean: 'restartRequired must be a boolean when present.',
      pathMustBeANon: 'path must be a non-empty string template.',
      pathMustIncludeSkillIdSo: 'path must include {{skillId}} so each skill has its own directory.',
      pathMustNotContainNUL: 'path must not contain NUL bytes.',
      workspaceSkillPathsMustBe: 'workspace skill paths must be relative or start with {{workspaceRoot}}/.',
      userSkillPathsMustStart: 'user skill paths must start with {{home}}/.',
      invocationMustBeAnObject: 'invocation must be an object when present.',
      mustBeANonEmpty2: (key: unknown) => `${key} must be a non-empty string.`,
      mustBeABooleanWhen2: (key: unknown) => `${key} must be a boolean when present.`,
      mentionPrefixMustBeASingle: 'mentionPrefix must be a single non-space character when present.',
      mentionTemplateMustBeANon: 'mentionTemplate must be a non-empty string.',
      mentionTemplateNeedsAMentionPrefix:
        'mentionTemplate needs a mentionPrefix — without one there is no trigger to insert it from.',
      unsupportedTemplateVariableAllowed: (name: unknown, allowed: unknown) =>
        `Unsupported template variable {{${name}}}. Allowed variables: ${allowed}.`,
      isRequiredAndMustBe: (path: unknown) => `${path} is required and must be a non-empty string.`,
      doesNotMatchTheRequired: (path: unknown, pattern: unknown) =>
        `${path} does not match the required pattern ${pattern}.`,
      invalidJson: (error: unknown) => `Invalid JSON: ${error instanceof Error ? error.message : 'parse error'}.`,
    },
    // src/shared/connector-launch.ts
    connectorLaunch: {
      isDisabled: (name: unknown) => `${name} is disabled`,
      isDisabledInMCPSettings: (name: unknown) =>
        `${name} is disabled in MCP settings. Enable it to launch a connector chat.`,
      connectorUnavailable: 'Connector unavailable',
      theMCPIsNotIn: (connectorId: unknown) =>
        `The ${connectorId} MCP is not in MCP settings. Install the plugin that carries it to launch a chat.`,
    },
    conversation: {
      // src/shared/conversation/approvalRules.ts
      approvalRules: {
        filesWithinExceptGit: (action: unknown, prefix: unknown) => `${action}: files within ${prefix} except .git`,
        withNoArguments: (program: unknown) => `"${program}" with no arguments`,
        onAnyFileInThis: (toolName: unknown) => `${toolName} on any file in this workspace except .git`,
        allowForThisConversation: (scope: unknown) => `Allow ${scope} for this conversation`,
        alwaysAllowInThisWorkspace: (scope: unknown) => `Always allow ${scope} in this workspace`,
      },
      // src/shared/conversation/editHunks.ts
      editHunks: {
        omittedUnchangedLines: '… omitted unchanged lines …',
      },
      // src/shared/conversation/macosPrivacyFolders.ts
      macosPrivacyFolders: {
        macOSMayBeBlockingAccess:
          'macOS may be blocking access to this folder. Allow it in System Settings › Privacy & Security › Files and Folders.',
      },
      // src/shared/conversation/permissionModes.ts
      permissionModes: {
        bypassPermissions: 'Bypass permissions',
        auto: 'Auto',
        manual: 'Manual',
        noFlag: 'No flag',
        bypassPermissionsMode: 'Bypass permissions mode',
        autoMode: 'Auto mode',
        modeNamed: (mode: string) => `${mode} mode`,
        wouldNotStartWith: (runtime: string, mode: string, reason: string) =>
          `${runtime} would not start with ${mode}, so this chat runs with no permission flag: ${runtime}'s own settings decide what it asks about. Pick a mode again from the chat box to retry it.${reason ? ` (${reason})` : ''}`,
      },
    },
    // src/shared/cron.ts
    cron: {
      typeAScheduleLike0: 'Type a schedule, like 0 9 * * 1-5.',
      isntAShorthandCronKnows: (expression: unknown) => `${expression} isn’t a shorthand cron knows.`,
      aScheduleHasFiveParts: (partsCount: unknown) =>
        `A schedule has five parts — minute hour day month weekday — and this has ${partsCount}.`,
      hasAnEmptyEntry: (field: unknown) => `${field} has an empty entry.`,
      hasTwoSteps: (field: unknown, item: unknown) => `${field} “${item}” has two steps.`,
      stepMustBeAWhole: (field: unknown, stepPart: unknown) =>
        `${field} step “/${stepPart}” must be a whole number above 0.`,
      isntARangeCronReads: (field: unknown, item: unknown) => `${field} “${item}” isn’t a range cron reads.`,
      rangeRunsBackwards: (field: unknown, fromRaw: unknown, toRaw: unknown) =>
        `${field} range ${fromRaw}-${toRaw} runs backwards.`,
      doesntExistUse: (field: unknown, raw: unknown, range: unknown) => `${field} ${raw} doesn’t exist — use ${range}.`,
      isntSomethingCronReadsUse: (field: unknown, raw: unknown, range: unknown) =>
        `${field} “${raw}” isn’t something cron reads — use ${range}.`,
      fieldLabels: {
        minute: 'Minute',
        hour: 'Hour',
        day: 'Day of the month',
        month: 'Month',
        weekday: 'Weekday',
      },
      fieldRangeHints: {
        minute: '0–59',
        hour: '0–23',
        day: '1–31',
        month: '1–12 or jan–dec',
        weekday: '0–6 or sun–sat',
      },
      weekdayNames: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      monthNames: [
        '',
        'January',
        'February',
        'March',
        'April',
        'May',
        'June',
        'July',
        'August',
        'September',
        'October',
        'November',
        'December',
      ],
      daysAtTimes: (days: string, times: string) => `${days} at ${times}`,
      inMonths: (months: string) => ` in ${months}`,
      theDays: (days: string) => `the ${days}`,
      everyDayIn: (inMonths: string) => `every day${inMonths}`,
      everyDayInLead: (inMonths: string) => `Every day${inMonths}`,
      everyDay: 'every day',
      daily: 'Daily',
      ofMonths: (months: string) => `of ${months}`,
      ofEveryMonth: 'of every month',
      onDays: (days: string, monthly: string) => `on ${days} ${monthly}`,
      onDaysLead: (days: string, monthly: string) => `On ${days} ${monthly}`,
      onDaysAndWeekdays: (days: string, monthly: string, weekdays: string) => `on ${days} ${monthly} and ${weekdays}`,
      onDaysAndWeekdaysLead: (days: string, monthly: string, weekdays: string) =>
        `On ${days} ${monthly} and ${weekdays}`,
      weekdays: 'weekdays',
      onWeekdays: 'on weekdays',
      weekends: 'weekends',
      onWeekends: 'on weekends',
      dailyInline: 'daily',
      everyNamedDay: (names: string) => `every ${names}`,
      everyMinute: 'Every minute',
      everyMinutes: (step: number) => `Every ${step} minutes`,
      atMinutePast: (minute: string) => ` at :${minute}`,
      everyHour: (atMinute: string) => `Every hour${atMinute}`,
      everyHours: (step: number, atMinute: string) => `Every ${step} hours${atMinute}`,
      everyMinuteInline: 'every minute',
      atMinutes: (count: number, minutes: string) => `at ${count === 1 ? 'minute' : 'minutes'} ${minutes}`,
      ofEveryHour: 'of every hour',
      pastHours: (hours: string) => `past ${hours}`,
      am: 'AM',
      pm: 'PM',
      ordinal: (value: number) => {
        const tens = value % 100
        if (tens >= 11 && tens <= 13) return `${value}th`
        const ones = value % 10
        return ones === 1 ? `${value}st` : ones === 2 ? `${value}nd` : ones === 3 ? `${value}rd` : `${value}th`
      },
      andList: (head: string, last: string) => `${head} and ${last}`,
    },
    tours: {
      // src/shared/tours/tour-anchor.ts
      tourAnchor: {
        step: (id: string) => `Step "${id}"`,
        wasRenamedTo: (label: string, path: string, renamedPath: string) =>
          `${label}: ${path} was renamed to ${renamedPath}; use path "${renamedPath}" with oldPath "${path}".`,
        isNotInThisToursChanges: (label: string, path: string, changedFiles: string) =>
          `${label}: ${path} is not in this tour's changes. Changed files: ${changedFiles}.`,
        noneListed: '(none)',
        andMore: (shown: string, more: number) => `${shown}, and ${more} more`,
        cannotPointIntoFile: (label: string, path: string, binary: boolean) =>
          `${label}: ${path} ${binary ? 'is binary' : 'is too large to show as text'}; only a file-level step (fileOnly: true) can point at it.`,
        linesPastItsEnd: (label: string, path: string, lineCount: number, side: string, start: number, end: number) =>
          `${label}: ${path} has ${lineCount} lines on the ${side} side, so ${start === end ? `line ${start}` : `lines ${start}–${end}`} is past its end. Prefer a match or hunk anchor over counted lines.`,
        hunkDoesNotExist: (label: string, path: string, hunkCount: number, hunk: number) =>
          `${label}: ${path} has ${hunkCount} ${hunkCount === 1 ? 'hunk' : 'hunks'}; hunk ${hunk} does not exist (hunks are numbered from 1).`,
        hunkHasNothingOnSide: (label: string, hunk: number, path: string, side: string, other: string) =>
          `${label}: hunk ${hunk} of ${path} only ${side === 'new' ? 'removes' : 'adds'} lines, so it has nothing on the ${side} side. Use side "${other}".`,
        wasDeletedSoItHas: (label: unknown, path: unknown) =>
          `${label}: ${path} was deleted, so it has no new side. Use side "old".`,
        isANewFileSo: (label: unknown, path: unknown) =>
          `${label}: ${path} is a new file, so it has no old side. Use side "new".`,
        linesMustBeStartEnd: (label: unknown, a: unknown, b: unknown) =>
          `${label}: lines must be [start, end] with 1 ≤ start ≤ end; got [${a}, ${b}].`,
        doesNotAppearOnThe: (label: unknown, match: unknown, side: unknown, path: unknown) =>
          `${label}: "${match}" does not appear on the ${side} side of ${path}.`,
        appearsTimesOnTheSide: (
          label: unknown,
          match: unknown,
          count: unknown,
          side: unknown,
          path: unknown,
          lines: unknown,
        ) =>
          `${label}: "${match}" appears ${count} times on the ${side} side of ${path} (lines ${lines}); make it unique, or use lines.`,
        lineCountFromLineRunsPast: (label: unknown, span: unknown, start: unknown, path: unknown, lineCount: unknown) =>
          `${label}: lineCount ${span} from line ${start} runs past the end of ${path} (${lineCount} lines).`,
      },
      // src/shared/tours/tour-ask.ts
      tourAsk: {
        wholeFile: (path: unknown, side: unknown) => `${path} (whole file, ${side})`,
      },
      // src/shared/tours/tour-input.ts
      tourInput: {
        changesRequiredKindChangelistKind:
          'changes: required — {kind: "changelist"}, {kind: "worktree"} or {kind: "range", base, head}.',
        changesARangeNeedsBoth: 'changes: a range needs both `base` and `head` (a commit, branch or tag each).',
        mustBeAnObject: (where: unknown) => `${where}: must be an object.`,
        step: (position: unknown, id: unknown) => `Step ${position} ("${id}")`,
        idIsRequiredAShort: (where: unknown) => `${where}: \`id\` is required (a short slug such as "retry-loop").`,
        idMayUseLettersDigits: (label: unknown) => `${label}: id may use letters, digits, ".", "_" and "-" (max 64).`,
        titleIsRequired: (label: unknown) => `${label}: \`title\` is required.`,
        bodyIsRequiredMarkdown: (label: unknown) => `${label}: \`body\` is required (markdown).`,
        pathIsRequiredRepositoryRelative: (label: unknown) => `${label}: \`path\` is required (repository-relative).`,
        pathMustBeRelativeTo: (label: unknown, path: unknown) =>
          `${label}: path "${path}" must be relative to the repository root.`,
        sideMustBeNewOr: (label: unknown) => `${label}: side must be "new" or "old".`,
        giveExactlyOneAnchorMatch: (label: unknown) =>
          `${label}: give exactly one anchor — match, hunk, lines or fileOnly: true.`,
        linesMustBeStartEnd: (label: unknown) => `${label}: lines must be [start, end], two positive integers.`,
        hunkMustBeAPositive: (label: unknown) =>
          `${label}: hunk must be a positive integer (1 is the file's first change).`,
        matchMustBeNonEmpty: (label: unknown) => `${label}: match must be non-empty text.`,
        lineCountMustBeAPositive: (label: unknown) => `${label}: lineCount must be a positive integer.`,
        lineCountOnlyGoesWithMatch: (label: unknown) => `${label}: lineCount only goes with match.`,
        fileOnlyMustBeTrue: (label: unknown) => `${label}: fileOnly must be true.`,
        stepsRequiredANonEmpty: 'steps: required — a non-empty array of steps.',
        stepIdIsUsedMore: (id: unknown) => `Step id "${id}" is used more than once; ids must be unique within a tour.`,
        tourIdRequired: 'tourId: required.',
        insertAfterMustBeAfterStepId: 'insertAfter: must be {after?: stepId | null, steps: [...]}.',
        removeMustBeAnArray: 'remove: must be an array of step ids.',
        nothingToUpdateGiveInsertAfter: 'Nothing to update: give insertAfter, replace, remove, title or overview.',
        giveExactlyOneAnchorThisStepHas: (label: string, anchors: readonly string[]) =>
          `${label}: give exactly one anchor; this step has ${anchors.join(' and ')}.`,
        changesKindMustBe: (kind: string | undefined) =>
          `changes.kind: must be "changelist", "worktree" or "range"; got ${kind}.`,
        titleIsOver: (label: string, max: number) => `${label}: title is over ${max} characters.`,
        bodyIsOver: (label: string, max: number) => `${label}: body is over ${max} characters.`,
        kindMustBeOneOf: (label: string, kinds: readonly string[]) =>
          `${label}: kind must be one of ${kinds.join(', ')}.`,
        stepsAtMost: (max: number) => `steps: at most ${max} per tour; split a longer walk into two tours.`,
        titleRequired: 'title: required.',
        titleAtMost: (max: number) => `title: at most ${max} characters.`,
        overviewAtMost: (max: number) => `overview: at most ${max} characters.`,
      },
    },
    // src/shared/hosted-card-feed.ts
    hostedCardFeed: {
      duplicateSlug: (index: number, slug: string) => `cards[${index}]: duplicate slug "${slug}".`,
      mayOnlyCloneWhatWePublish: (repo: string, owners: readonly string[]) =>
        `clone.repo may only clone a repository we publish, and "${repo}" is not under ${owners.map((owner) => `${owner}/`).join(' or ')}.`,
      cardFeedIsNotValid: (error: unknown) => `Card feed is not valid JSON. ${error}`,
      cardFeedMustBeA: 'Card feed must be a JSON object.',
      cardFeedSchemaVersionIsNot: (schemaVersion: unknown, supported: unknown) =>
        `Card feed schemaVersion ${schemaVersion} is not one this build reads (${supported}).`,
      cardFeedUpdatedAtMustBe: 'Card feed updatedAt must be an ISO date-time.',
      cardFeedCardsMustBe: 'Card feed cards must be an array.',
      rowMustBeAnObject: 'row must be an object.',
      slugMustBeANon: 'slug must be a non-empty string.',
      hasKindWhichIsNot: (slug: unknown, kind: unknown) =>
        `"${slug}" has kind ${kind}, which is not one this build knows.`,
      hasNoTitle: (slug: unknown) => `"${slug}" has no title.`,
      hasNoDek: (slug: unknown) => `"${slug}" has no dek.`,
      mustNameArtworkThisBuild: (slug: unknown) => `"${slug}" must name artwork this build ships, not a URL.`,
      hasNoPublishedAtDate: (slug: unknown) => `"${slug}" has no publishedAt date.`,
      hasNoGoList: (slug: unknown) => `"${slug}" has no go list.`,
      go: (slug: unknown, index: unknown, message: unknown) => `"${slug}" go[${index}]: ${message}`,
      wasDropped: (slug: unknown, refusal: unknown) => `"${slug}" was dropped: ${refusal}`,
      actionMustBeAnObject: 'action must be an object.',
      requireCliNeedsACli: 'require.cli needs a cli id.',
      installMcpNeedsAServer: 'install.mcp needs a server id.',
      needsASourceAndAn: (verb: unknown) => `${verb} needs a source and an id.`,
      openChatNeedsAPrompt: 'open.chat needs a prompt.',
      openChatPromptMustNot:
        'open.chat prompt must not begin with "-" — a leading dash is an option to a CLI, not a sentence.',
      openChatNeedsSendTrue: 'open.chat needs send: true or false.',
      openSurfaceViewIsNot: (view: unknown) => `open.surface view ${view} is not one this build knows.`,
      cloneRepoNeedsARepo: 'clone.repo needs a repo as owner/name.',
      cloneRepoFolderNameMustBe: 'clone.repo folderName must be a single folder name.',
      isNotAVerbThis: (verb: unknown) => `${verb} is not a verb this build implements.`,
      thisCardOpensMoreThan: 'This card opens more than one chat, so it was not run.',
      thisCardOpensItsChat: 'This card opens its chat before it has finished setting up, so it was not run.',
      thisCardClonesAProject: 'This card clones a project after it has already installed something, so it was not run.',
      thisCardOpensAChat: (missing: unknown) =>
        `This card opens a chat with ${missing}, which it never installs, so it was not run.`,
    },
    marketplace: {
      // src/shared/marketplace/manifest.ts
      manifest: {
        invalidJson: (error: unknown) => `Invalid JSON: ${error instanceof Error ? error.message : 'parse error'}.`,
        skillFilesWhenPresentMust: 'skill files, when present, must be a non-empty array.',
        eachSkillFileMustCarry:
          'each skill file must carry a safe relative path, a lowercase 64-hex sha256, and a non-negative integer size.',
        skillFilePathsMustBe: 'skill file paths must be unique.',
        skillsMustBeAnArray: 'skills must be an array.',
        eachSkillMustBeAn: 'each skill must be an object with a non-empty name and a string description.',
        skillPathWhenPresentMust: 'skill path, when present, must be a non-empty string.',
        skillPathMustBeA: 'skill path must be a safe relative path (no traversal, absolute, or backslash segments).',
        skillFilesAndContentDigestMust: 'skill files and contentDigest must be present together.',
        aSkillWithBundledContent: 'a skill with bundled content digests requires a path.',
        contentDigestMustBeALowercase: 'contentDigest must be a lowercase 64-hex sha256.',
        publisherMustBeAnObject: 'publisher must be an object.',
        publisherNameIsRequiredAnd: 'publisher.name is required and must be a non-empty string.',
        publisherVerifiedMustBeA: 'publisher.verified must be a boolean.',
        providesMustBeAnArray: 'provides must be an array.',
        providesMustContainAtLeast: 'provides must contain at least one component kind.',
        providesEntriesMustBeOne: (kinds: unknown) => `provides entries must be one of: ${kinds}.`,
        mustBeAnArrayOf: (field: unknown) => `${field} must be an array of strings.`,
        entriesMustBeNonEmpty: (field: unknown) => `${field} entries must be non-empty strings.`,
        cliMustBeAnObject: 'cli must be an object.',
        cliPluginIdMustBeA: 'cli.pluginId must be a lowercase plugin id (a–z, 0–9, hyphen), 1–63 chars.',
        marketplacePluginEntryMustBe: 'marketplace plugin entry must be an object.',
        isRequiredAndMustBe: (key: unknown) => `${key} is required and must be a non-empty string.`,
        categoryMustBeANon: 'category must be a non-empty string.',
        categoryOrCategoriesIsRequired: 'category or categories[] is required.',
        entryMustBeExactlyOne: 'entry must be exactly one of: Claude Code plugin (source), inline-CLI (cli).',
        entryMustDeclareAClaude: 'entry must declare a Claude Code plugin source or an inline cli block.',
        sourceIsRequiredAndMust: 'source is required and must be a non-empty string.',
        claudeCodePluginEntriesCannot: 'Claude Code plugin entries cannot provide cli: agent CLIs ship with the app.',
        inlineCLIEntriesMustSet: "inline-CLI entries must set provides to ['cli'].",
        marketplaceIndexMustBeA: 'Marketplace index must be a JSON object.',
        schemaVersionMustBe1: 'schemaVersion must be 1.',
        pluginsMustBeAnArray: 'plugins must be an array.',
      },
    },
    designSystem: {
      // src/shared/design-system/manifest.ts
      manifest: {
        designSystemJsonMustBe: (field: unknown) => `design-system.json: "${field}" must be an object of string values`,
        designSystemJsonIsNot: (message: unknown) => `design-system.json is not valid JSON: ${message}`,
        designSystemJsonTopLevel: 'design-system.json: top level must be an object',
        designSystemJsonSchemaVersionMust: 'design-system.json: "schemaVersion" must be a positive integer',
        designSystemJsonNameMust: 'design-system.json: "name" must be a non-empty kebab-case string',
        designSystemJsonVersionMust: 'design-system.json: "version" must be a semver string',
        designSystemJsonSummaryMust: 'design-system.json: "summary" must be a non-empty string',
        designSystemJsonModesMust: 'design-system.json: "modes" must be a string array including "light" and "dark"',
        designSystemJsonContentsMust: 'design-system.json: "contents" must be an object',
        designSystemJsonProvenanceMust: 'design-system.json: "provenance" must be an object',
        designSystemJsonContentsKeyMust: (key: unknown) =>
          `design-system.json: "contents.${key}" must be an array of strings`,
      },
    },
    // src/shared/editor-reveal.ts
    editorReveal: {
      rangeMustBeAnObject: '`range` must be an object with a 1-based `startLine`.',
      rangeStartLineMustBeA: '`range.startLine` must be a positive integer (1-based).',
      rangeMustBeAPositive: (key: unknown) => `\`range.${key}\` must be a positive integer (1-based).`,
      rangeEndLineIsBeforeRange: '`range.endLine` is before `range.startLine`.',
      eachLocationMustBeAn: 'Each location must be an object with a `path`.',
      eachLocationNeedsANon: 'Each location needs a non-empty `path`.',
      pathContainsANULByte: '`path` contains a NUL byte.',
      viewMustBeFileOr: '`view` must be "file" or "diff".',
      sideMustBeModifiedOr: '`side` must be "modified" or "original".',
    },
    // src/shared/environment-connections.ts
    environmentConnections: {
      paired: 'Paired',
      revokedThisDevice: 'Revoked this device',
      checking: 'Checking…',
      offline: 'Offline',
      signIn: 'Sign in',
      pairAgain: 'Pair again',
    },
    // src/shared/folder-open-targets.ts
    folderOpenTargets: {
      thisEditorCannotOpenA: 'This editor cannot open a folder on an SSH machine.',
      namesAPortOrSomething: (host: unknown) =>
        `"${host}" names a port or something else an editor's link cannot carry. Save the machine as a Host in your SSH config and open it by that name.`,
      theFolderOnTheSSH: 'The folder on the SSH machine has no absolute path.',
    },
    // src/shared/git-clone-url.ts
    gitCloneUrl: {
      enterARepositoryURL: 'Enter a repository URL.',
      removeThePasswordFromThe:
        'Remove the password from the URL — sign in with a saved token, a credential helper, or ssh.',
      theURLIsMissingA: 'The URL is missing a repository path.',
      enterACloneURLHttps: 'Enter a clone URL (https://… or git@host:owner/repo) or a GitHub owner/repo.',
      thatDoesNotLookLike: 'That does not look like a repository URL.',
    },
    // src/shared/hosted-sources-feed.ts
    hostedSourcesFeed: {
      theSourcesFeedIsNot: 'The sources feed is not valid JSON.',
      theSourcesFeedMustBe: 'The sources feed must be a JSON object.',
      theSourcesFeedDeclaresSchemaVersion: (schemaVersion: unknown) =>
        `The sources feed declares schemaVersion ${schemaVersion}; this build reads 1.`,
      theSourcesFeedNeedsAn: 'The sources feed needs an ISO `updatedAt`.',
      theSourcesFeedNeedsA: 'The sources feed needs a `sources` array.',
      sourcesIsNotAnObject: (index: unknown) => `sources[${index}] is not an object.`,
      sourcesHasNoId: (index: unknown) => `sources[${index}] has no id.`,
      sourcesRepeatsTheId: (index: unknown, id: unknown) => `sources[${index}] repeats the id "${id}".`,
      sourcesNeedsARepoAs: (index: unknown, id: unknown) => `sources[${index}] ("${id}") needs a repo as owner/name.`,
      sourcesRepeatsTheRepository: (index: unknown, repo: unknown) =>
        `sources[${index}] repeats the repository "${repo}".`,
      sourcesHasKindExpectedOne: (index: unknown, id: unknown, kind: unknown, kinds: unknown) =>
        `sources[${index}] ("${id}") has kind ${kind}; expected one of ${kinds}.`,
      sourcesHasNoDescription: (index: unknown, id: unknown) => `sources[${index}] ("${id}") has no description.`,
    },
    layouts: {
      // src/shared/layouts/templates.ts
      templates: {
        startOnTheNewChat: 'Start on the New chat surface and choose what to spawn.',
        singleAITerminalForFocused: 'Single AI terminal for focused work.',
        twoAITerminalsSideBy: 'Two AI terminals side by side.',
        editorAndOneAITerminal: 'Editor and one AI terminal.',
        editorFlowWithTwoStacked: 'Editor flow with two stacked AI terminals.',
        editorPlusFourVisibleAI: 'Editor plus four visible AI terminals.',
        nineTiledAITerminalsIn: 'Nine tiled AI terminals in a dense grid.',
        editor: 'Editor',
        newChat: 'New chat',
        solo: 'Solo',
        agent: 'Agent',
        duo: 'Duo',
        agent1: 'Agent 1',
        agent2: 'Agent 2',
        soloDev: 'Solo Dev',
        duoDev: 'Duo Dev',
        quadDev: 'Quad Dev',
        agent3: 'Agent 3',
        agent4: 'Agent 4',
        commandCenter: 'Command Center',
      },
    },
    // src/shared/machine-schedules.ts
    machineSchedules: {
      didNotAnswerInTime: (route: unknown) => `${route} did not answer in time.`,
    },
    mcp: {
      // src/shared/mcp/server-from-scanned.ts
      serverFromScanned: {
        declaredByThePlugin: (declaredBy: unknown) => `Declared by the ${declaredBy} plugin.`,
      },
    },
    modules: {
      // src/shared/modules/events.ts
      events: {
        emitRequiresANonEmpty: 'emit(...) requires a non-empty topic.',
        emitTopicMustBeAt: (max: unknown) => `emit(...) topic must be at most ${max} characters.`,
      },
      // src/shared/modules/notifications.ts
      notifications: {
        notifyRequiresAPayloadObject: 'notify(...) requires a payload object.',
        notifySeverityMustBeInfo: 'notify(...) severity must be "info", "warning", or "error".',
        notifyRequiresANonEmpty: 'notify(...) requires a non-empty title.',
        notifyBodyMustBeA: 'notify(...) body must be a string when provided.',
        notifyTargetMustBeSurfaceId: 'notify(...) target must be { surfaceId, viewId? } when provided.',
        notifyTargetSurfaceIdMustBe: 'notify(...) target.surfaceId must be a non-empty string.',
        notifyTargetViewIdMustBe: 'notify(...) target.viewId must be a non-empty string when provided.',
      },
      // src/shared/modules/resolve.ts
      resolve: {
        duplicateModuleIdIgnoringThe: (id: unknown) => `Duplicate module id "${id}"; ignoring the later definition.`,
        extensionConflictsWithEnabled: (id: unknown, conflict: unknown) =>
          `Extension "${id}" conflicts with enabled extension "${conflict}".`,
        dependencyCycleDetectedAmongEnabled: 'Dependency cycle detected among enabled modules.',
        requiresWhichIsNotInstalled: (id: unknown, dep: unknown) =>
          `Extension "${id}" requires "${dep}", which is not installed.`,
        requiresWhichIsNotEnabled: (id: unknown, dep: unknown) =>
          `Extension "${id}" requires "${dep}", which is not enabled.`,
        extensionHasAnInvalidSignature: (id: unknown) =>
          `Extension "${id}" has an invalid signature and will not load.`,
        extensionWaitsForYourApproval: (id: string) =>
          `Extension "${id}" waits for your approval; approve it in Settings → Extensions to enable.`,
      },
    },
    // src/shared/scheduled-agents.ts
    scheduledAgents: {
      aScheduledAgentMustBe: 'A scheduled agent must be an object.',
      isNotATimezoneThis: (timezone: unknown) => `"${timezone}" is not a timezone this computer knows.`,
      aOneTimeScheduleNeeds: 'A one-time schedule needs the time it runs at.',
      thatTimeHasAlreadyPassed: 'That time has already passed.',
      invalidDateThisScheduleWont: "Invalid date — this schedule won't run",
      aScheduledAgentRunsOn: 'A scheduled agent runs on this machine or one of its WSL distributions.',
      isNotAPermissionPreset: (permissionPreset: unknown) => `"${permissionPreset}" is not a permission preset.`,
      aScheduledAgentsNameIs: (max: unknown) => `A scheduled agent's name is text of at most ${max} characters.`,
      aScheduledAgentsTagIs: (max: unknown) => `A scheduled agent's tag is text of at most ${max} characters.`,
      needsAPrompt: 'A scheduled agent needs a prompt.',
      needsAProjectFolder: 'A scheduled agent needs a project folder to run in.',
      needsAnAgentCli: 'A scheduled agent needs an agent CLI to run.',
      scheduledAgent: 'Scheduled agent',
    },
    // src/shared/usage-limits.ts
    usageLimits: {
      session5h: 'Session (5h)',
      weekly: 'Weekly',
      weeklyOpus: 'Weekly · Opus',
      weeklySonnet: 'Weekly · Sonnet',
      weeklyModel: 'Weekly · Model',
      usage: 'Usage',
      underAMinute: 'under a minute',
    },
    // src/shared/skills.ts
    skills: {
      partlyReadFilesCouldNotBe: (count: number) =>
        `Partly read — ${count} ${count === 1 ? 'file' : 'files'} could not be read`,
      skillCount: (count: number) => `${count} ${count === 1 ? 'skill' : 'skills'}`,
      commandCount: (count: number) => `${count} ${count === 1 ? 'command' : 'commands'}`,
      agentCount: (count: number) => `${count} ${count === 1 ? 'agent' : 'agents'}`,
      mcpCount: (count: number) => `${count} MCP`,
      lspServerCount: (count: number) => `${count} ${count === 1 ? 'LSP server' : 'LSP servers'}`,
      hookCount: (count: number) => `${count} ${count === 1 ? 'hook' : 'hooks'}`,
      itsNameIsCharacters: (length: number, max: number) =>
        `Its name is ${length} characters; the Agent Skills specification allows ${max}.`,
      minutesAgo: (minutes: number) => `${minutes} minute${minutes === 1 ? '' : 's'} ago`,
      hoursAgo: (hours: number) => `${hours} hour${hours === 1 ? '' : 's'} ago`,
      daysAgo: (days: number) => `${days} day${days === 1 ? '' : 's'} ago`,
      addFromFolder: 'Add from folder…',
      installSkill: 'Install skill',
      claudeCodePluginMarketplace: 'Claude Code plugin marketplace',
      claudeCodePlugin: 'Claude Code plugin',
      mCPServer: 'MCP server',
      skills: 'Skills',
      skillsAndMCPServers: 'Skills and MCP servers',
      nothingInstallable: 'Nothing installable',
      partlyRead: 'Partly read',
      notScanned: 'Not scanned',
      couldNotBeRead: 'Could not be read',
      rateLimited: 'Rate limited',
      gitHubUnreachable: 'GitHub unreachable',
      notReadYet: 'Not read yet',
      couldNotBeReadSo: (unread: readonly string[]) =>
        `${unread.length === 1 ? unread[0] : `${unread.length} of its files`} could not be read, so this is not all of the plugin — its hooks and servers may be understated. Open it, or Sync the source, to read it again.`,
      thisSourceListsMorePlugins:
        'This source lists more plugins than one scan reads, and this one was past the limit. Its components are unknown, and opening it reads nothing — Sync the source when it has fewer.',
      itsComponentsCannotBeListed: (message: unknown) => `${message} Its components cannot be listed from here.`,
      gitHubRateLimitedTheScan:
        'GitHub rate-limited the scan before this plugin was read. Open it to read it now, or Sync once the limit resets.',
      gitHubCouldNotBeReached:
        'GitHub could not be reached while the scan was reading this plugin. Sync when the connection is back.',
      notReadYetItsComponents: 'Not read yet. Its components are unknown until its repository is read.',
      notReadByThisScan: 'Not read by this scan',
      readWhenOpened: 'Read when opened',
      notReadGitHubRateLimit: 'Not read — GitHub rate limit reached',
      notReadGitHubCouldNot: 'Not read — GitHub could not be reached',
      notReadYetReadWhen: 'Not read yet — read when opened',
      noComponentsDeclared: 'No components declared',
      repoRoot: '(repo root)',
      everythingElse: 'Everything else',
      itsNameUsesCharactersThe: (name: unknown) =>
        `Its name “${name}” uses characters the Agent Skills specification does not allow — lowercase letters, numbers and hyphens only.`,
      itsNameStartsOrEnds: (name: unknown) =>
        `Its name “${name}” starts or ends with a hyphen, which the Agent Skills specification does not allow.`,
      itsNameHasADoubled: (name: unknown) =>
        `Its name “${name}” has a doubled hyphen, which the Agent Skills specification does not allow.`,
      itsNameIsNotIts: (name: unknown, dirName: unknown) =>
        `Its name “${name}” is not its directory name “${dirName}”, which the Agent Skills specification requires.`,
      justNow: 'just now',
      checkedTheStudioChecksEach: (age: unknown) =>
        `Checked ${age}; the studio checks each source once an hour over git.`,
      checkedTheStudioChecksEach2: (age: unknown) => `Checked ${age}; the studio checks each source once an hour.`,
      checkedWithoutAGitHubToken: (age: unknown) =>
        `Checked ${age}; without a GitHub token the studio checks each source once a day.`,
      withoutAGitHubTokenBuildDog:
        'Without a GitHub token, BuildDog checks plugin sources for updates once a day instead of every hour.',
    },
    git: {
      // src/shared/git/pull-request-watch.ts
      pullRequestWatch: {
        watchWaiting: 'Watch waiting',
        approvedMergingWhenGreen: 'Approved · merging when green',
        approvedChecksRunning: 'Approved · checks running',
        watchingChecksRunning: 'Watching · checks running',
        checksFailed: (count: number) => `${count} checks failed`,
        checkFailed: 'Check failed',
        behind: (base: string | undefined) => `Behind ${base || 'its base'}`,
        conflictsWith: (base: string | undefined) => `Conflicts with ${base || 'its base'}`,
        changesRequested: 'Changes requested',
        waitingForReview: 'Waiting for review',
        approvedMerging: 'Approved · merging',
        merging: 'Merging',
        approvedReadyToMerge: 'Approved · ready to merge',
        readyToMerge: 'Ready to merge',
        watching: 'Watching',
        theAgentIsWoken: 'The agent is woken when it needs a look.',
        theWatchIsWaiting: (waiting: string) =>
          `The watch is waiting: ${waiting}. It reads the pull request again once it can.`,
        watchingWhileChecksRun: (wakes: string) => `BuildDog is watching it while its checks run. ${wakes}`,
        watchingCheckFailed: 'BuildDog is watching it: a check failed, and the agent was woken to fix it.',
        watchingBranchNeedsBase: (base: string | undefined) =>
          `BuildDog is watching it: its branch needs ${base || 'its base'} merged in, and the agent was woken to do it.`,
        watchingChangesRequested:
          'BuildDog is watching it: a reviewer asked for changes, and the agent was woken to make them.',
        watchingUntilReviewed: (wakes: string) => `BuildDog is watching it until someone reviews it. ${wakes}`,
        watchingAutoMerge: 'BuildDog is watching it: GitHub merges it on its own once it may.',
        watchingReadyToMerge: 'BuildDog is watching it: it is ready to merge, and the agent was woken to merge it.',
        watchingIt: (wakes: string) => `BuildDog is watching it. ${wakes}`,
      },
      // src/shared/git/pull-request.ts
      pullRequest: {
        opened: 'opened',
        merged: 'merged',
        closedWithoutMerging: 'closed without merging',
        openADraft: 'open, a draft',
        open: 'open',
        openItInTheBrowser: 'Open it in the browser',
        openItOnGitHub: 'Open it on GitHub',
      },
      // src/shared/git/changelists.ts
      changelists: {
        changes: 'Changes',
        changelist: 'Changelist',
      },
      // src/shared/git/pull-request-create.ts
      pullRequestCreate: {
        mergeRequest: 'merge request',
        pullRequest: 'pull request',
      },
    },
    // src/shared/machine-identity.ts
    machineIdentity: {
      laptop: 'Laptop',
      desktop: 'Desktop',
      mini: 'Mini',
      tower: 'Tower',
      server: 'Server',
      cloudVM: 'Cloud VM',
      container: 'Container',
      board: 'Board',
      blue: 'Blue',
      teal: 'Teal',
      cyan: 'Cyan',
      orange: 'Orange',
      yellow: 'Yellow',
      violet: 'Violet',
      red: 'Red',
      neutral: 'Neutral',
    },
    // src/shared/machine-spelling.ts
    machineSpelling: {
      isInWSLNotIn: (folder: unknown, share: unknown, distro: unknown) =>
        `${folder} is in WSL: ${share}, not in ${distro}.`,
      isANetworkShareWhich: (folder: unknown, distro: unknown) =>
        `${folder} is a network share, which WSL: ${distro} cannot open.`,
      wSLMountsNoWindowsDrives: (distro: unknown, folder: unknown) =>
        `WSL: ${distro} mounts no Windows drives (automount is off in its /etc/wsl.conf), so a chat in ${folder} cannot run there.`,
    },
    // src/shared/new-project-name.ts
    newProjectName: {
      nameTheProject: 'Name the project.',
      useLettersNumbersDotsDashes: 'Use letters, numbers, dots, dashes and underscores only.',
    },
    // src/shared/projectless-chats.ts
    projectlessChats: {
      noProject: 'No project',
    },
    // src/shared/studio-plugin.ts
    studioPlugin: {
      theBridgeToThisApp: 'The bridge to this app, and the hook that tells it what each agent is doing.',
      versionOpenAWorkspaceAnd: (bundledVersion: unknown) =>
        `Version ${bundledVersion}. Open a workspace and it is installed into it.`,
      thisWorkspaceHasTheApp: (installedVersion: unknown, bundledVersion: unknown) =>
        `This workspace has ${installedVersion}; the app ships ${bundledVersion}. Reopening it applies the newer one.`,
      versionInstalledInThisWorkspace: (bundledVersion: unknown) =>
        `Version ${bundledVersion}. Installed in this workspace.`,
      plugin: 'Plugin',
      builtIn: 'Built in',
      installed: 'Installed',
      updateAvailable: 'Update available',
    },
    // src/shared/tailnet-machines.ts
    tailnetMachines: {
      lastSeenJustNow: 'Last seen just now',
      now: 'now',
      lastSeenMinutesAgo: (count: number) => `Last seen ${count} minute${count === 1 ? '' : 's'} ago`,
      lastSeenHoursAgo: (count: number) => `Last seen ${count} hour${count === 1 ? '' : 's'} ago`,
      lastSeenDaysAgo: (count: number) => `Last seen ${count} day${count === 1 ? '' : 's'} ago`,
      lastSeenWeeksAgo: (count: number) => `Last seen ${count} week${count === 1 ? '' : 's'} ago`,
    },
    // src/shared/visual-document.ts
    visualDocument: {
      theVisualIsLargerThan: 'the visual is larger than 256 KB',
      theVisualHasNothingTo: 'the visual has nothing to draw',
    },
    // src/shared/worktree-branch.ts
    worktreeBranch: {
      isANameGitKeeps: (name: unknown) => `“${name}” is a name git keeps for itself, so it is left out of the prefix.`,
      aBranchUnderWouldHide: (name: unknown) =>
        `A branch under “${name}/” would hide the branches of a remote named ${name}, so a repository with one refuses worktrees with this prefix.`,
    },
    // src/shared/agent-launch.ts
    agentLaunch: {
      thePromptBeginsWithADash:
        'The prompt begins with a dash, which an agent CLI would read as an option, so it was not sent. Start it with a word instead.',
    },
    // src/shared/build-stamp.ts
    buildStamp: {
      mainAndWindowAreRunningDifferentBuilds: 'Main and window are running different builds.',
      skewDetail: (mainCommit: string, mainBuiltAt: string, windowCommit: string, windowBuiltAt: string) =>
        `Main process: ${mainCommit}, built ${mainBuiltAt}. Window: ${windowCommit}, built ${windowBuiltAt}. The working tree changed under the running app, so the window reloaded onto another commit and main did not. Restart BuildDog — anything crossing the two can disagree until you do.`,
    },
    // src/shared/cli-update-failure.ts
    cliUpdateFailure: {
      theInstaller: 'The installer',
    },
    // src/shared/browser.ts
    browser: {
      browser: 'Browser',
    },
    // src/shared/chat-quotes.ts
    chatQuotes: {
      fromAWebPage: 'From a web page:',
    },
    // src/shared/chat-reference.ts
    chatReference: {
      untitledChat: 'Untitled chat',
    },
    // src/shared/cli-model-families.ts
    cliModelFamilies: {
      standard: 'Standard',
    },
    // src/shared/conversation-harness.ts
    conversationHarness: {
      cursorEditsFilesWithoutAsking: 'Cursor edits files without asking, so it cannot ask before every change.',
      kimiCodeEditsFilesIn:
        'Kimi Code edits files in a git project without asking, so it cannot ask before every change.',
      buildDogCannotYetConfirmThat: 'BuildDog cannot yet confirm that Antigravity asks before every change in a chat.',
      buildDogCannotYetConfirmWhich:
        "BuildDog cannot yet confirm which of Antigravity's own modes matches Auto in a chat.",
    },
    // src/shared/execution-host.ts
    executionHost: {
      running: 'Running',
      stoppedStartsWhenAWorkspace: 'Stopped — starts when a workspace on it needs it',
      starting: 'Starting',
      unavailable: 'Unavailable',
      thisPCWindows: 'This PC (Windows)',
      thisMac: 'This Mac',
      thisComputer: 'This computer',
    },
    // src/shared/extension-install-link.ts
    extensionInstallLink: {
      thatExtensionLinkIsNot: 'That extension link is not one BuildDog can open.',
      thatExtensionLinkIsToo: 'That extension link is too long.',
      thatExtensionLinkDoesNot: 'That extension link does not name an extension as <publisher>.<id>.',
      thatExtensionLinkNamesA: 'That extension link names a catalogue that is not an HTTPS or SSH git URL.',
      isANameOnlyBuildDogs: (id: unknown) => `${id} is a name only BuildDog’s official catalogue lists.`,
    },
    // src/shared/extension-scaffold.ts
    extensionScaffold: {
      nameTheExtension: 'Name the extension.',
      useLowercaseLettersDigitsAnd: 'Use lowercase letters, digits and hyphens, starting with a letter or digit.',
      idsStartingStudioOrSprintengine: `Ids starting "studio-" or "sprintengine-" are BuildDog’s own; choose another name.`,
    },
    // src/shared/host-gh.ts
    hostGh: {
      neededToOpenPullRequests: 'Needed to open pull requests and show pull request marks for chats on this machine.',
    },
    // src/shared/usage-report.ts
    usageReport: {
      other: 'Other',
    },
  },
  store: {
    // src/renderer/src/store/generatedWorkspaceTitle.ts
    generatedWorkspaceTitle: {
      modelTitlesAreOffOr: 'Model titles are off, or no installed CLI can write them.',
      noMessageOfYoursTo: 'No message of yours to title this chat from.',
      theModelAnsweredWithNo: "The model didn't return a title.",
    },
    // src/renderer/src/store/slices/workspacesSlice.ts
    workspacesSlice: {
      wasNotChanged: (name: unknown) => `“${name}” was not changed`,
      terminal: 'Terminal',
    },
    // src/renderer/src/store/workspaceStore.ts
    workspaceStore: {
      wasNotSaved: (name: unknown) => `“${name}” was not saved`,
      firstMessage: (message: unknown, firstMessage: unknown) => `${message} First message: “${firstMessage}”`,
    },
    // src/renderer/src/store/workspaceSyncClient.ts
    workspaceSyncClient: {
      unknownError: 'unknown error',
      studioDidnTAnswer: (value: unknown) => `BuildDog didn't respond: ${value}.`,
      failedToReplayMissedWorkspace: 'Failed to replay missed workspace sync events after a sequence gap.',
      workspaceSyncReplayAfterSequence: (previousSequence: unknown, sequence: unknown) =>
        `Lost workspace sync between updates ${previousSequence} and ${sequence}.`,
      failedToReadTheWorkspace: 'Failed to read the workspace sync snapshot after replay recovery.',
      workspaceSyncAPIIsUnavailable: 'Workspace sync API is unavailable; skipped noncontiguous workspace sync event.',
      failedToReadTheWorkspace2: 'Failed to read the workspace sync snapshot after a reconnect.',
      workspaceSyncEventApplicationFailed: 'Workspace sync event application failed.',
      workspaceSyncAPIIsUnavailable2: 'Workspace sync API is unavailable; multi-window selection events are disabled.',
      failedToSubscribeToWorkspace: 'Failed to subscribe to workspace sync events.',
      failedToReadTheWorkspace3: 'Failed to read the workspace sync snapshot.',
      workspaceSyncAPIIsUnavailable3: (type: unknown) => `Workspace sync API is unavailable; ${type} stays local-only.`,
      workspaceSyncDispatchThrew: (value: unknown) => `Workspace sync dispatch threw: ${value}.`,
      workspaceSyncRejected: (type: unknown, reason: unknown, message: unknown) =>
        `Couldn't sync ${type} (${reason}): ${message}`,
      theChatWasRemoved: 'The chat was removed.',
      workspaceSyncAPIIsUnavailable4: (kind: unknown) =>
        `Workspace sync API is unavailable; a ${kind} stays local-only.`,
      thisWindowHasNoMain: 'Lost connection to BuildDog. Reload the window.',
      mainRefusedA: (kind: unknown, code: unknown, message: unknown) =>
        `BuildDog rejected ${kind} (${code}): ${message}`,
      aGotNoAnswer: (kind: unknown, value: unknown) => `No response for ${kind}: ${value}.`,
      couldnTReachStudioTry: "Couldn't reach BuildDog. Try again.",
    },
    // src/renderer/src/store/localChatRecord.ts
    localChatRecord: {
      thisWindowCantReachBuildDog: "This window can't reach BuildDog.",
      thisComputer: 'This computer',
    },
    slices: {
      // src/renderer/src/store/slices/cliAvailabilitySlice.ts
      cliAvailabilitySlice: {
        cLIAvailabilityAPIIsUnavailable: 'CLI availability API is unavailable.',
      },
      // src/renderer/src/store/slices/pluginsSlice.ts
      pluginsSlice: {
        pluginRegistryAPIIsUnavailable: 'Plugin registry API is unavailable.',
      },
    },
  },
  studio: {
    // src/renderer/src/studio/agentSettings.double.ts
    agentSettingsDouble: {
      noVersionChecksHere: 'No version checks here.',
      noTitlesHere: 'No titles here.',
      noDraftsHere: 'No drafts here.',
    },
    // src/renderer/src/studio/agentSetup.double.ts
    agentSetupDouble: {
      nothingSetUpHere: 'Nothing set up here.',
      noWorkspaceHere: 'No workspace here.',
      noSkillsHere: 'No skills here.',
    },
    // src/renderer/src/studio/agentSkills.double.ts
    agentSkillsDouble: {
      nothingHere: 'Nothing here.',
    },
    // src/renderer/src/studio/artifacts.ts
    artifacts: {
      thisStudioDoesNotPublish: 'This copy of BuildDog does not publish artifacts.',
    },
    // src/renderer/src/studio/chatStores.double.ts
    chatStoresDouble: {
      noUsageHere: 'No usage here.',
    },
    // src/renderer/src/studio/files.double.ts
    filesDouble: {
      nothingIsThere: 'Nothing is there.',
    },
    // src/renderer/src/studio/moduleMethods.ts
    moduleMethods: {
      thisStudioDoesNotServe: 'This copy of BuildDog does not serve extension methods.',
      thisWindowHasNoStudio: 'This window has no BuildDog connection.',
    },
    // src/renderer/src/studio/pairedCanvas.ts
    pairedCanvas: {
      thatMachineIsNotPaired: 'That machine is not paired here.',
      canTShareItsBoards: (machineName: unknown) =>
        `${machineName} can't share its boards here yet. Update BuildDog there.`,
      isnTOfferingItsBoards: (machineName: unknown) =>
        `${machineName} isn't offering its boards. Open BuildDog there and try again.`,
      nameTheWorkspaceWhoseBoards: 'Select a workspace to list its boards.',
      nameTheBoardToShow: 'Select a board to open.',
      thatMachine: 'That machine',
      thisPairingCanLookAt: (machineName: unknown) =>
        `This pairing can look at boards on ${machineName} but not change them. Pair again with workspace operate access to draw here.`,
      noLongerAcceptsThisPairing: (machineName: unknown) =>
        `${machineName} no longer accepts this pairing, so this board cannot be saved there. Pair again to keep drawing.`,
      didNotAnswer: (machineName: unknown) => `${machineName} did not answer.`,
      thisCallCarriedNoBoard: 'This call carried no board.',
      thisCallNamedNoPaired: 'This call named no paired machine.',
      thisCallNamedNoChat: 'This call named no chat on the paired machine.',
      isOutOfReachWhat: (machineName: unknown) =>
        `${machineName} is out of reach. What you draw is kept here and saved there when it answers again.`,
      didNotAnswerInTime: (machineName: unknown) => `${machineName} did not answer in time.`,
      didNotHandOverThe: (machineName: unknown) => `${machineName} did not hand over the board.`,
      thisPairingMayNoLonger: (machineName: unknown) => `This pairing may no longer look at boards on ${machineName}.`,
      thatMachineClosedThisBoard: 'That machine closed this board.',
      whatYouDrewCouldNot: 'What you drew could not be saved there.',
      theBoardWasClosed: 'The board was closed.',
      theAppIsShuttingDown: 'The app is shutting down.',
      thisBoardIsNotOpen: 'This board is not open from here.',
      theChangeWasNotSaved: 'The change was not saved.',
      thatMachineIsNotPaired2: 'That machine is not paired here any more.',
    },
    // src/renderer/src/studio/environmentChatRecords.ts
    pairedChats: {
      thisComputer: 'This computer',
      canTListItsChats: (machineName: unknown) =>
        `${machineName} can’t list its chats here yet. Update BuildDog there.`,
      nameTheRemoteChat: 'Select a remote chat.',
      canTStopWatchingPull: (machineName: unknown) =>
        `${machineName} can’t stop watching pull requests from here yet. Update BuildDog there.`,
      cannotShareItsServers: (machineName: unknown) =>
        `${machineName} can’t share its servers on the tailnet yet. Update BuildDog there to open them here.`,
      thatIsNotAChange: "This action isn't supported for this chat.",
      canTDeleteItsChats: (machineName: unknown) =>
        `${machineName} can’t delete its chats from here yet. Update BuildDog there.`,
      searchForToCharacters: (STUDIO_CHAT_SEARCH_MIN_CHARS: unknown, STUDIO_CHAT_SEARCH_MAX_CHARS: unknown) =>
        `Search for ${STUDIO_CHAT_SEARCH_MIN_CHARS} to ${STUDIO_CHAT_SEARCH_MAX_CHARS} characters.`,
      canTSearchItsChats: (machineName: unknown) =>
        `${machineName} can’t search its chats from here yet. Update BuildDog there.`,
      doesnTShareItsChat: (machineName: unknown) =>
        `${machineName} doesn’t share its chat permissions yet. Update BuildDog there.`,
      nameTheRule: 'Select a rule.',
      chat: 'Chat',
      canTSettleItsChats: (machineName: string) =>
        `${machineName} can’t settle its chats from here yet. Update BuildDog there.`,
      canTBringItsChatsBack: (machineName: string) =>
        `${machineName} can’t bring its chats back from here yet. Update BuildDog there.`,
      canTKeepItsChatsReadState: (machineName: string) =>
        `${machineName} can’t keep its chats’ read state for a chat read here from here yet. Update BuildDog there.`,
      canTWakeItsChats: (machineName: string) =>
        `${machineName} can’t wake its chats from here yet. Update BuildDog there.`,
      canTSnoozeItsChats: (machineName: string) =>
        `${machineName} can’t snooze its chats from here yet. Update BuildDog there.`,
      canTStarItsChats: (machineName: string) =>
        `${machineName} can’t star its chats from here yet. Update BuildDog there.`,
      canTHighlightItsChats: (machineName: string) =>
        `${machineName} can’t highlight its chats from here yet. Update BuildDog there.`,
      canTSwitchAutoSettle: (machineName: string) =>
        `${machineName} can’t switch Auto-settle on its chats from here yet. Update BuildDog there.`,
      canTMarkItsChatsUnread: (machineName: string) =>
        `${machineName} can’t mark its chats unread from here yet. Update BuildDog there.`,
      canTRenameItsChats: (machineName: string) =>
        `${machineName} can’t rename its chats from here yet. Update BuildDog there.`,
      canTSwitchAutoCompact: (machineName: string) =>
        `${machineName} can’t switch Auto compact on its chats from here yet. Update BuildDog there.`,
      canTMoveItsChats: (machineName: string) =>
        `${machineName} can’t move its chats to another project from here yet. Update BuildDog there.`,
    },
    // src/renderer/src/studio/environmentDiscovery.ts
    environmentDiscovery: {
      updateToStartInAFolder: (machineName: unknown) =>
        `${machineName} can't start a chat in a folder named from here yet. Update BuildDog there, or pick one of its projects.`,
      thisPairingMayNotRead: "This pairing may not read that machine's workspaces.",
      nameTheWorkspaceWhoseCheckout: 'Select a workspace to inspect.',
      nameTheWorkspaceWhoseSkills: 'Name the workspace whose skills to list.',
      canTTakeSkillsFrom: (machineName: unknown) =>
        `${machineName} doesn't support remote skills yet. Update BuildDog there, or remove the skills.`,
      nameTheRemoteWorkspaceTo: 'Select a remote workspace to start the chat in.',
      nameTheWorktreeToStart: 'Select a worktree to start the chat in.',
      canTStartChatAgents: (machineName: unknown) =>
        `${machineName} can't start chat agents from here yet. Update BuildDog there.`,
      itsFirstMessageDidNot: (first: unknown) => `Chat started, but the first message couldn't be sent: ${first}`,
      chat: 'Chat',
      theChatDidNotStart: 'The chat did not start a session to take it.',
    },
    // src/renderer/src/studio/knowledgeBases.ts
    knowledgeBases: {
      machineNeedsUpdate: (machineName: string) =>
        `${machineName} can't keep a knowledge base yet. Update BuildDog there.`,
    },
    // src/renderer/src/studio/pairedSchedules.ts
    pairedSchedules: {
      canTTakeSchedulesFrom: (machineName: unknown) =>
        `${machineName} doesn't support remote schedules yet. Update BuildDog there.`,
      didnTAnswerInTime: (machineName: unknown, done: unknown) =>
        `${machineName} didn't respond in time. The schedule may still be ${done}; retrying is safe.`,
      isnTConnectedNothingWas: (machineName: unknown, done: unknown) =>
        `${machineName} isn't connected; nothing was ${done}. Try again once it's back.`,
      nameTheScheduledAgent: 'Select a scheduled agent.',
      runPauseResumeOrDelete: 'Run, pause, resume or delete it.',
      aScheduleNeedsAProject: 'A schedule needs a project, a prompt, a time and a CLI.',
      thatMachineScheduledItBut: "That machine scheduled it, but this build can't read the reply.",
      aScheduleNeedsAPrompt: 'A schedule needs a prompt, a time and a CLI.',
      thatMachineSavedItBut: "That machine saved it, but this build can't read the reply.",
      theRunDidNotStart: 'The run did not start.',
    },
    // src/renderer/src/studio/environmentChats.ts
    environmentChats: {
      offline: 'Offline.',
      closed: 'Closed.',
      didNotAnswerInTime: (name: unknown) => `${name} did not answer in time.`,
      thisComputer: 'This computer',
    },
    // src/renderer/src/studio/terminals.double.ts
    terminalsDouble: {
      noTerminalsHere: 'No terminals here.',
    },
    // src/renderer/src/studio/access.ts
    access: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not say who may reach it.',
    },
    // src/renderer/src/studio/agentSettings.ts
    agentSettings: {
      thisCopyOfBuildDogDoes: (method: unknown) => `This copy of BuildDog does not serve ${method}.`,
    },
    // src/renderer/src/studio/environmentChatSnapshots.ts
    environmentChatSnapshots: {
      theChatSnapshotStoreDid: 'The chat snapshot store did not open.',
      theChatSnapshotStoreIs: 'The chat snapshot store is held open by another window.',
      theChatSnapshotStoreRefused: 'The chat snapshot store refused the change.',
    },
    // src/renderer/src/studio/environmentChatsCache.ts
    environmentChatsCache: {
      theChatListStoreDid: 'The chat list store did not open.',
      theChatListStoreIs: 'The chat list store is held open by another window.',
      theChatListStoreRefused: 'The chat list store refused the change.',
    },
    // src/renderer/src/studio/environmentStudio.ts
    environmentStudio: {
      isNotConnected: (name: unknown) => `${name} is not connected.`,
      didNotAnswerInTime: (name: unknown) => `${name} did not answer in time.`,
      buildDogWindow: 'BuildDog window',
      updateBuildDogOnToUse: (name: unknown) => `Update BuildDog on ${name} to use this here.`,
      couldNotAnswer: (name: unknown) => `${name} could not answer.`,
    },
    // src/renderer/src/studio/extensionCatalogue.ts
    extensionCatalogue: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not run extensions.',
    },
    // src/renderer/src/studio/extensions.ts
    extensions: {
      thisCopyOfBuildDogDoes: (method: unknown) => `This copy of BuildDog does not serve ${method}.`,
    },
    // src/renderer/src/studio/hosts.ts
    hosts: {
      thisCopyOfBuildDogDoes: "This copy of BuildDog does not list this computer's machines.",
    },
    // src/renderer/src/studio/paneStudio.ts
    paneStudio: {
      theBuildDogServerOnThat:
        'The BuildDog server on that SSH machine is older than this app. Update it in Settings › Machines.',
      theBuildDogServerInThat:
        'The BuildDog server in that WSL distribution is older than this app. Restart it in Settings › Machines.',
      thatNamesFilesOnTwo:
        'That names files on two machines, or a machine path BuildDog cannot read: BuildDog asks one machine at a time.',
      theSSHMachine: 'The SSH machine',
    },
    // src/renderer/src/studio/tailnet.ts
    tailnet: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not serve tailnet remote control.',
    },
    // src/renderer/src/studio/terminals.ts
    terminals: {
      thisWindowHasNoBuildDog: 'This window has no BuildDog connection.',
      thisCopyOfBuildDogDoes:
        'This copy of BuildDog does not run terminals on its machine: its terminal module did not load.',
    },
    // src/renderer/src/studio/webDevices.ts
    webDevices: {
      thisCopyOfBuildDogRuns: 'This copy of BuildDog runs no web listener.',
    },
    // src/renderer/src/studio/webTab.ts
    webTab: {
      thisCopyOfBuildDogRuns: 'This copy of BuildDog runs no web listener.',
    },
    // src/renderer/src/studio/agentSetup.ts
    agentSetup: {
      thisCopyOfBuildDogIs:
        'This copy of BuildDog is older than this app and does not serve its agents’ setup. Update it to use it here.',
    },
    // src/renderer/src/studio/agentSkills.ts
    agentSkills: {
      thisCopyOfBuildDogIs:
        'This copy of BuildDog is older than this app and does not serve skills, design systems or cards. Update it to use them here.',
    },
    // src/renderer/src/studio/backlog.ts
    backlog: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not serve its backlogs to this window.',
    },
    // src/renderer/src/studio/chatStores.ts
    chatStores: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not keep usage limits, usage reports or imports.',
    },
    // src/renderer/src/studio/files.ts
    files: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not serve the files on its machine to this window.',
    },
    // src/renderer/src/studio/git.ts
    git: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not serve git to this window.',
    },
    // src/renderer/src/studio/moduleLifecycle.ts
    moduleLifecycle: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not run extensions.',
    },
    // src/renderer/src/studio/moduleSwitches.ts
    moduleSwitches: {
      thisWindowHasNoBuildDog: 'This window has no BuildDog connection to switch modules on.',
    },
    // src/renderer/src/studio/schedules.ts
    schedules: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not serve its scheduled agents to this window.',
    },
    // src/renderer/src/studio/windowStudioClient.ts
    windowStudioClient: {
      buildDogWindow: 'BuildDog window',
    },
    // src/renderer/src/studio/workspaceSync.ts
    workspaceSync: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not serve its workspace registry to this window.',
    },
    // src/renderer/src/studio/worktrees.ts
    worktrees: {
      thisCopyOfBuildDogDoes: 'This copy of BuildDog does not serve its worktrees to this window.',
    },
  },
  // What the server and its agents' tools tell a caller held to a permission limit.
  server: {
    // src/server/local-servers/local-server-share.ts: why a chat's server was not published on the tailnet.
    localServerShare: {
      notLinked: 'That chat has no server with that id.',
      notLoopback: 'That server listens beyond this machine, so it opens without a share.',
      notShareable:
        'Only a plain http server on localhost, 127.0.0.1 or ::1 can be shared on the tailnet, and this one is not.',
      noLink: 'Tailscale published the server but did not say where.',
    },
    // src/server/pull-requests/pull-request-record.ts and src/main/module-host/module-pull-requests.ts:
    // why an extension's read or watch of a pull request was refused.
    pullRequests: {
      notAPullRequest: 'That is not a pull request URL this app can read.',
      notGitHub: 'BuildDog reads pull requests on GitHub only, so it cannot read one on another forge.',
      unreadable:
        'BuildDog could not read that pull request from GitHub on this machine. It may not exist, your GitHub sign-in may not reach it, gh may be missing or signed out, or GitHub may be out of reach.',
      urlRequired: 'Name the pull request by its web URL.',
      listenerRequired: 'A watch needs a listener.',
      tooManyHolds: (most: number) =>
        `This extension already watches ${most} pull requests, the most one extension may watch at once. Stop a watch before starting another.`,
      readBudgetSpent:
        'This extension has asked GitHub for many pull requests in the last few minutes. Try again later, or watch the pull request instead.',
      recordFull:
        'BuildDog is already following as many pull requests for extensions as it can. Stop a watch before reading another.',
      // src/server/pull-requests/pull-request-record.ts
      pullRequestRecord: {
        thatIsNotAPull: 'That is not a pull request or merge request URL this app can read.',
        aPullRequestIsRecorded: 'A pull request is recorded for a conversation.',
        thePullRequestRecordIs: 'The pull request record is closed.',
        anotherConversationOpenedThatPull:
          'Another conversation opened that pull request, and it stays on that conversation.',
        buildDogReadsPullRequestsOn:
          'BuildDog reads pull requests on GitHub only, so it cannot watch one on another forge.',
        pullRequestIsSoThere: (number: unknown, state: unknown) =>
          `Pull request #${number} is ${state}, so there is nothing to watch.`,
      },
      // src/server/pull-requests/pull-request-tools.ts
      pullRequestTools: {
        pullRequestIsTooLong: '"pullRequest" is too long.',
        pullRequestIsAPullRequest: '"pullRequest" is a pull request number or URL.',
        noPullRequestIsThis: (number: unknown) =>
          `No pull request #${number} is this chat's on record. Pass its URL, which records it too.`,
        thisChatHasNoOpen:
          'This chat has no open GitHub pull request on record. Open one (`gh pr create`), or pass its URL.',
        thisChatHasOpenPull: (count: unknown, numbers: unknown) =>
          `This chat has ${count} open pull requests (${numbers}); say which.`,
      },
    },
    // src/server/agent-sync/agent-sync-service.ts: why sync of an agent's instructions file did not go ahead.
    agentSync: {
      syncOff: 'Sync of agent instructions is off on this machine. Turn it on in Settings, under Agents.',
      unknownItem: 'BuildDog does not sync that file.',
      noFile: 'That file is not on this machine.',
      tooLarge: 'That file is larger than 1 MB, so BuildDog does not sync it.',
      notText: 'That file is not plain text, so BuildDog does not sync it.',
      conflictNeedsPerson:
        "This machine's file changed too, so BuildDog will not write over it without you. Open it in Settings to choose.",
      unknownMachine: 'That machine is not paired with this one any more.',
      notOffered: (machine: string) =>
        `${machine} no longer offers that version. It may have changed again; it will show here once BuildDog has asked.`,
      changedSince: "This machine's file changed after you looked at it. Open it again to see the change.",
      machineChanged: (machine: string) => `The file on ${machine} changed while it was being read. Try again.`,
      notAConflict: "This machine's file does not conflict with that version, so there is nothing to keep instead.",
      pathNotAbsolute: "Give the file's full path, or start it with ~ for your home folder.",
      machineNeedsUpdate: (machine: string) => `Update BuildDog on ${machine} to sync agent instructions with it.`,
      cannotRead: (machine: string, why: string) => `BuildDog could not read the file from ${machine}. ${why}`,
      cannotWrite: (why: string) => `BuildDog could not write the file. ${why}`,
      linkFolderMissing: (folder: string) =>
        `The file is a link into ${folder}, which is not there yet. Create that folder, or clone what belongs there, and sync again.`,
      notServed: (method: string) => `This BuildDog does not serve ${method}.`,
    },
    // src/main/automation/tailnet/tailnet-mesh-service.ts: asking a paired machine's BuildDog.
    tailnetMesh: {
      notPaired: 'That machine is not paired here.',
      thatIsNotAPairing: "That is not a pairing link. Copy the whole link from the other machine's Settings → Remote.",
      thisMachineHasNoName: 'This machine has no name to pair under. Name it and try again.',
      declinedTheRequest: (machineName: unknown) => `${machineName} declined the request.`,
      theRequestLapsedBeforeAnyone: 'The request lapsed before anyone answered it.',
      thatIsNotAMachine: 'That is not a machine address this can dial.',
      aRequestToIsAlready: (machineName: unknown) => `A request to ${machineName} is already waiting to be answered.`,
      thisMachineCannotBeDriven: 'This machine cannot be driven back: it has no listener to grant.',
      turnOnRemoteHereFirst:
        'Turn on Remote here first, or ask without letting that machine drive this one. A grant to a listener that is not running would point at nothing.',
      thatMachineIsNotPaired: 'That machine is not paired here.',
      thisPairingMayNotRead: (machineName: unknown) =>
        `This pairing may not read ${machineName}'s workspaces, and so not its usage.`,
      updateBuildDogOnToInclude: (machineName: unknown) => `Update BuildDog on ${machineName} to include its usage.`,
    },
    // src/main/environments/ssh/ssh-environment.ts, src/server/wsl/wsl-environment-manager.ts and
    // src/main/environments/container/container-machines.ts: a build without the server that
    // other machines run. How to fix it is a developer's, so it goes to the log.
    noServerInBuild: {
      ssh: "This build of BuildDog can't set up other machines.",
      wsl: "This build of BuildDog can't set up WSL.",
      container: "This build of BuildDog can't make containers.",
    },
    // src/main/conversation-runtime.ts and src/server/core/conversation-host.ts
    callerLimit: {
      chatRunsLooserThanLimit: (running: string, limit: string) =>
        `This conversation runs on "${running}", looser than the "${limit}" this command may drive it at. Lower its preset first.`,
    },
    // src/server/rpc/studio-rpc-router.ts
    studioRpcRouter: {
      chatRunsLooserThanApp: (ceiling: string) =>
        `This conversation runs looser than the "${ceiling}" this app is allowed. Lower its preset first, or pair the app again with a looser ceiling.`,
      extensionInvoker: (browser: boolean, owner: boolean, name: string) =>
        browser ? (owner ? 'your browser' : `the browser "${name}"`) : owner ? 'you' : `"${name}"`,
      thisChatHasNoCLI: 'This chat has no CLI to sign in.',
    },
    // src/main/providers/acp-conversation-provider.ts
    acpConversationProvider: {
      noConversationOpen: 'No conversation is open.',
      noModelSelection: 'This ACP agent does not expose model selection. Choose the default model.',
      // Follows the agent's own sign-in error, such as Antigravity's "Authentication required".
      antigravitySignIn: 'Run agy acp --login in a terminal to sign in to Antigravity with your Google account.',
      antigravityTooOld: (found: string, minimum: string) =>
        `Antigravity ${found} is older than ${minimum}, the first version that BuildDog's chats work with. Run agy update in a terminal, then send your message again.`,
      antigravityPresetRefused:
        "Antigravity chats can't run in Manual or Auto yet. Choose No flag, which runs agy in its own mode, or Bypass.",
      couldNotBeStartedFrom: (agent: string, command: string, reason: string | undefined) =>
        `${agent} could not be started from ${command}: ${reason ?? 'the process did not start.'}`,
      runAgentLoginInA: 'Run agent login in a terminal.',
      runOpencodeAuthLoginIn: 'Run opencode auth login in a terminal and configure a working model.',
      runGrokLoginInA: 'Run grok login in a terminal.',
      runKimiLoginInA: 'Run kimi login in a terminal.',
      symbolicLinksAreNotAvailable: 'Symbolic links are not available through conversation file access.',
      fileParentIsNotA: 'File parent is not a directory.',
      onlyRegularFilesAreAvailable: 'Only regular files are available through conversation file access.',
      cLIWasNotFoundInstall: (displayName: unknown) =>
        `${displayName} CLI was not found. Install it or configure its command in Settings.`,
      exitedBeforeAnswering: (displayName: unknown) => `${displayName} exited before answering.`,
      didNotAnswer: (displayName: unknown) => `${displayName} did not answer.`,
      theSessionModeThisPermission: (desired: unknown, displayName: unknown) =>
        `The ${desired} session mode this permission preset runs in is not supported by this ${displayName} build.`,
      thisModeIsUnavailableFrom: 'This mode is unavailable from the ACP agent.',
      conversationWasStoppedDuringStartup: 'Conversation was stopped during startup.',
      aCPProtocolFrameExceedsThe: 'ACP protocol frame exceeds the size limit.',
      noActiveConversationTurn: 'No active conversation turn.',
      fileExceedsTheConversationRead: 'File exceeds the conversation read limit.',
      binaryFilesAreNotSupported: 'Binary files are not supported.',
      thisConversationModeIsRead: 'This conversation mode is read-only.',
      fileExceedsTheConversationWrite: 'File exceeds the conversation write limit.',
      conversationFileCallbacksCanEdit:
        'Conversation file callbacks can edit existing files only. Use the native CLI file tool to create a file.',
      fileWriteWasNotApproved: 'File write was not approved.',
      aCPProtocolVersionIsIncompatible: 'ACP protocol version is incompatible.',
      aCPStartupTimedOut: 'ACP startup timed out.',
      aCPSessionIsUnavailable: 'ACP session is unavailable.',
      aCPTurnIsAlreadyActive: 'ACP turn is already active.',
      thisACPAgentDoesNot: 'This ACP agent does not support images.',
      didNotAcceptTheModel: (agent: unknown, modelId: unknown) =>
        `${agent} did not accept the model "${modelId}". Choose another model, then send your message again.`,
      doesNotConnectToMCP: (agentName: unknown, transport: unknown, server: unknown) =>
        `${agentName} does not connect to ${transport} MCP servers, so it cannot run with "${server}". Choose a CLI whose chats can, such as Claude Code or Codex.`,
    },
    // src/main/model-discovery/probes.ts: why a CLI's model list could not be read.
    modelProbes: {
      antigravityPrintedNoModels: 'Antigravity did not print a model list.',
      codexDidNotPrintIts: 'Codex did not print its model list as JSON.',
      codexPrintedJSONWithoutA: 'Codex printed JSON without a models list.',
      cursorDidNotPrintA: 'Cursor did not print a model list.',
      grokDidNotPrintA: 'Grok did not print a model list.',
      openCodePrintedNoModels: 'OpenCode printed no models.',
      didNotAnswerWithinS: (displayName: unknown, command: unknown, seconds: unknown) =>
        `${displayName} did not answer \`${command}\` within ${seconds} s.`,
      exitedWithCode: (command: unknown, code: unknown, detail: string | null | undefined) =>
        `\`${command}\` exited with code ${code}${detail ? `: ${detail}` : '.'}`,
    },
    // src/main/agent-state.ts: why an agent-state hook was not installed.
    agentStateInstall: {
      notAJsonObject: (path: string) => `${path} is not a JSON object, so the hook was not added.`,
      nameTaken: (path: string, name: string) =>
        `A hook named ${name} in ${path} runs commands that BuildDog did not write, so it was left as it is and BuildDog's hook was not added.`,
    },
    // src/main/filesystem-read.ts
    filesystemRead: {
      imageTooLargeToAttach: (size: string, limit: string) =>
        `it is ${size}, and an image can be attached only up to ${limit}.`,
      openingAFileOnScreen: 'Opening a file on screen is the desktop window’s, not the BuildDog server’s.',
      onlyFilesCanBeRead: 'Only files can be read.',
      fileIsTooLargeTo: (size: unknown, limit: unknown) =>
        `File is too large to open in BuildDog (${size}; limit ${limit}).`,
      fileAppearsToBeBinary: 'File appears to be binary and cannot be opened as text.',
      imagesOnAnotherComputerAre: 'Images on another computer are not previewed.',
      unsupportedImageFileType: 'Unsupported image file type.',
      imageIsTooLargeTo: (size: unknown, limit: unknown) =>
        `Image is too large to preview in BuildDog (${size}; limit ${limit}).`,
      onlyHTMLFilesCanBe: 'Only HTML files can be opened in the browser.',
      onlyFilesCanBeOpened: 'Only files can be opened in the browser.',
    },
    // src/main/conversation-ipc-inputs.ts
    conversationIpcInputs: {
      cwdMustBeAbsolute: 'cwd is the absolute folder a chat runs in.',
      providerIdIsRequired: 'providerId is required.',
      secretValueIsRequired: 'Secret value is required.',
      startSessionInputMustBe: 'Start session input must be an object.',
      workspaceRootIsRequired: 'workspaceRoot is required.',
      workspaceIdIsRequired: 'workspaceId is required.',
      agentIdIsRequired: 'agentId is required.',
      modelIdIsRequired: 'modelId is required.',
      cliRuntimesMustBeAnObject: 'cliRuntimes must be an object when present.',
      allowedToolsMustBeAnArray: 'allowedTools must be an array of tool names.',
      attachmentsMustBeAnArray: 'attachments must be an array when present.',
      aTurnCanCarryAt: (max: unknown) => `A turn can carry at most ${max} attachments.`,
      eachAttachmentMustBeAn: 'Each attachment must be an object.',
      attachmentIdIsRequired: 'Attachment id is required.',
      attachmentsMustBePNGJPEG: 'Attachments must be PNG, JPEG, WebP, or GIF images.',
      attachmentImageDataMustBe: 'Attachment image data must be base64-encoded.',
      attachmentNameMustBeA: 'Attachment name must be a string when present.',
      eachAttachedImageMustBe: 'Each attached image must be 5 MB or smaller.',
      attachmentByteLengthMustBeA: 'Attachment byteLength must be a number when present.',
      messageIsRequired: 'message is required.',
      localTurnIdMustBeAString: 'localTurnId must be a string when present.',
      invalidReasoningEffort: 'Invalid reasoning effort.',
      invalidConversationMode: 'Invalid conversation mode.',
      steerMustBeABoolean: 'steer must be a boolean when present.',
      composedAtMustBeWhenThe: 'composedAt must be when the message was written, in epoch ms.',
      confirmedStaleMustBeABoolean: 'confirmedStale must be a boolean when present.',
      mentionReferencesAreInvalid: 'Mention references are invalid.',
      attachedFilesMustBeAbsolute: 'Attached files must be absolute paths, at most 50.',
      skillsMustContainSkillIdentities: 'skills must contain skill identities and optional source paths.',
      sessionIdIsRequired: 'sessionId is required.',
      commandIdMustBeAUUID: 'commandId must be a UUID.',
      serverIdIsRequired: 'serverId is required.',
      actionMustBeReconnectEnable: 'action must be reconnect, enable, disable or sign-in.',
      toolUseIdIsRequired: 'toolUseId is required.',
      thatMessageIsTooLong: 'That message is too long.',
      requestIdIsRequired: 'requestId is required.',
      aSideQuestionNeedsA: 'A side question needs a question.',
      thatSideQuestionIsToo: 'That side question is too long.',
      historyIsInvalid: 'history is invalid.',
      approvedIsRequired: 'approved is required.',
      permissionDecisionIsInvalid: 'Permission decision is invalid.',
      answersMustMapQuestionText: 'answers must map question text to answer strings.',
    },
    // src/server/agent-setup/knowledge-bases.ts
    knowledgeBases: {
      folderMissing: (path: string) =>
        `The knowledge base at ${path} isn't on this machine, so this chat starts without it.`,
      pullFailed: (repository: string, reason: string) =>
        `Couldn't update the knowledge base ${repository}, so this chat reads the copy it already has. ${reason}`.trim(),
      copyFailed: (repository: string, reason: string) =>
        `Couldn't copy the knowledge base ${repository} to this machine, so this chat starts without it. ${reason}`.trim(),
      serverNotInstalled: (name: string) =>
        `The knowledge base's MCP server ${name} isn't installed on this machine, so this chat starts without it.`,
      serverNotTaken: (name: string, agent: string) =>
        `A ${agent} chat can't run MCP servers of its own, so it starts without the knowledge base ${name}.`,
      noSuchFolder: (path: string) => `There's no folder at ${path} on this machine.`,
      noSuchServer: "That MCP server isn't installed on this machine.",
      needsSettingsWrite:
        "A repository or an MCP server runs with this machine's own credentials, so this device needs to be allowed to change settings to pick one.",
      noGitHubCli: "The GitHub CLI isn't installed on this machine. Type owner/name or a GitHub link instead.",
      gitHubSignedOut: "The GitHub CLI on this machine isn't signed in. Type owner/name or a GitHub link instead.",
      gitHubUnreadable: "GitHub didn't list your repositories. Type owner/name or a GitHub link instead.",
    },
    // src/main/automation/conversation-chat-tools.ts
    conversationChatTools: {
      agentMayNotDriveLooserChat: (ceiling: string, detail: string) =>
        `This agent runs on the "${ceiling}" permission preset, and an agent may only message chats that run at its level or stricter. ${detail}`.trim(),
      agentIdMustBeAnAgent: '"agentId" must be an agent id when provided.',
      chatHasNoChatAgent: (workspaceId: unknown) => `Chat "${workspaceId}" has no chat agent.`,
      chatHasChatAgentsName: (workspaceId: unknown, count: unknown, agentList: unknown) =>
        `Chat "${workspaceId}" has ${count} chat agents (${agentList}); name one as "agentId".`,
      theChatHasNoFolder: 'The chat has no folder there.',
      chatHasNoChatAgentNamed: (workspaceId: unknown, agentId: unknown) =>
        `Chat "${workspaceId}" has no chat agent "${agentId}".`,
    },
    extensions: {
      // src/server/extensions/extension-open-bridge.ts
      extensionOpenBridge: {
        noWindowIsOpen: 'No BuildDog window is open on this machine: open BuildDog and try again.',
      },
      // src/server/extensions/extension-reload.ts
      extensionReload: {
        waitsForYourApproval: (growth: readonly string[]) =>
          growth.length > 0
            ? `It now asks for ${growth.join(', ')}, and waits for your approval.`
            : 'It waits for your approval.',
        reloaded: 'Reloaded.',
      },
      hooks: {
        // src/server/extensions/hooks/extension-hooks.ts
        extensionHooks: {
          workerDidNotStartWithin: (seconds: number) => `its worker did not start within ${seconds}s`,
          didNotAnswerWithin: (seconds: number) => `it did not answer within ${seconds}s`,
          hooksRanOutFirst: (seconds: number) => `the ${seconds}s this action waits on all its hooks ran out first`,
          answeredAfterItLeft: 'it answered after it left',
          answeredWhatAHookCannot: (problem: string) => `it answered something a hook cannot: ${problem}`,
          hookFailedAndItRefuses: (problem: string) => `its hook failed, and it refuses when it fails: ${problem}`,
          hookCouldNotBeRunAndItRefuses: (problem: string) =>
            `its hook could not be run, and it refuses when it fails: ${problem}`,
          extensionRefusedThis: (displayName: string, extensionId: string, reason: string) =>
            `The extension "${displayName}" (${extensionId}) refused this: ${reason}`,
        },
      },
      workers: {
        // src/server/extensions/workers/worker-manager.ts
        workerManager: {
          stoppedBeforeItCouldTakeTheCall: (moduleId: string) =>
            `Extension "${moduleId}"'s worker stopped before it could take the call.`,
          declaresAsAccessMethod: (moduleId: string, method: string, access: string) =>
            `Extension "${moduleId}" declares "${method}" as ${access === 'operate' ? 'an operate' : 'a read'} method: call it with extension.${access}.`,
          changedAndStartsAgain: (moduleId: string) =>
            `Extension "${moduleId}" changed, so its worker stopped to start again as it is now.`,
          switchedOffSoItsWorkerStopped: (moduleId: string) =>
            `Extension "${moduleId}" was switched off, so its worker stopped.`,
          noLongerInstalled: (id: string) => `Extension "${id}" is no longer installed, so its worker stopped.`,
          changedAndWaitsForApproval: (id: string) =>
            `Extension "${id}" changed and waits for your approval, so its worker stopped.`,
          changedSinceItsWorkerStarted: (id: string) =>
            `Extension "${id}" changed since its worker started, so the worker stopped; BuildDog loads it again as it is now.`,
          shuttingDownSoTheWorkerStopped: 'BuildDog is shutting down, so the worker stopped.',
          noLongerApproved: (id: string) =>
            `Extension "${id}" is no longer approved (or was uninstalled), so its worker stopped.`,
          waitingToStartInTheBackground: (capacity: number, background: boolean) =>
            `Waiting to start: ${capacity} extensions already run in the background, the most BuildDog runs at once (one that hooks BuildDog's actions is kept running there too). ${background ? '' : 'Until it starts, its hooks pass, or refuse where it says it refuses when it fails. '}It starts when one of them is switched off.`,
          waitingToStart: (capacity: number) =>
            `Waiting to start: ${capacity} extension workers are running, the most BuildDog runs at once. It starts when one of them stops.`,
          developmentFolderMoved: (id: string, folder: string, now: string | null) =>
            `Extension "${id}"'s development folder ${folder} ${now ? `now leads to ${now}` : 'is gone'}, so its worker was not started. Register the folder again; the person approves it again.`,
          filesChangedAfterApproval: (id: string, issues: string) =>
            `Extension "${id}"'s files changed after it was approved, so its worker was not started: ${issues}`,
          eventHandlerRanPast: (event: string, seconds: number) =>
            `Its handler of the event ${event} ran past ${seconds}s, so its worker was stopped; the next event starts it again.`,
          didNotRegisterTheTool: (moduleId: string, name: string) =>
            `Extension "${moduleId}"'s worker did not register the tool "${name}".`,
          answeredNotAToolResult: (moduleId: string, name: string) =>
            `Extension "${moduleId}"'s tool "${name}" answered something that is not a tool result.`,
          stoppedAfterItCrashed: (id: string, restarts: number, what: string) =>
            `Extension "${id}"'s worker stopped after it crashed ${restarts === 0 ? 'once' : `${restarts + 1} times`}; ${what}. Switch it off and on again to try once more.`,
          stoppedAfterItCrashedSeeLog: (id: string, restarts: number) =>
            `Extension "${id}"'s worker stopped after it crashed ${restarts === 0 ? 'once' : `${restarts + 1} times`}. Its log, in BuildDog's logs folder under extensions, says why. Switch it off and on again to try once more.`,
          restartingAfterACrash: (restarts: number, maxRestarts: number) =>
            `Restarting after a crash (${restarts} of ${maxRestarts}).`,
          itFailedToStart: (problem: string) => `it failed to start: ${problem}`,
          itExitedUnexpectedly: (signal: string | null, code: number | null) =>
            `it exited unexpectedly (${signal ?? `code ${code}`})`,
          buildDogStoppingIt: 'BuildDog, stopping it',
          stoppedBeforeItAnswered: (id: string) => `Extension "${id}"'s worker was stopped before it answered.`,
          theWorkerWasStoppedWhile: 'The worker was stopped while it waited to restart.',
          extensionDeclaresNoMethod: (moduleId: unknown, method: unknown) =>
            `Extension "${moduleId}" declares no method "${method}".`,
          extensionRefusedTheParamsOf: (moduleId: unknown, method: unknown) =>
            `Extension "${moduleId}" refused the params of "${method}".`,
          extensionWorkersAreShutDown: 'Extension workers are shut down.',
          extensionIsAlreadyLoaded: (extensionId: unknown) => `Extension "${extensionId}" is already loaded.`,
          mainNamesWhichIsNot: (main: unknown) => `main names ${main}, which is not in the development folder.`,
          mainIsNotAmongThe: 'main is not among the extension’s files that were verified.',
          extensionIsNotRunningOn: (moduleId: unknown) =>
            `Extension "${moduleId}" is not running on this BuildDog: it is not installed, is switched off, or did not load.`,
          itsWorkerIs: (state: unknown) => `Its worker is ${state}.`,
          theWorkerWasStopped: 'The worker was stopped.',
          digestsItWasApprovedWith: 'digests it was approved with',
          extensionDeclaresItsMethodsAs: (id: unknown) =>
            `Extension "${id}" declares its methods as an object of name to method.`,
          extensionMethodIsNotA: (id: unknown, name: unknown) =>
            `Extension "${id}" method "${name}" is not a method name: a lower-case letter, then letters, digits, dots and dashes, at most 100.`,
          extensionAlreadyDeclares: (id: unknown, name: unknown) => `Extension "${id}" already declares "${name}".`,
          extensionMethodMustSayIts: (id: unknown, name: unknown) =>
            `Extension "${id}" method "${name}" must say its access: "read" or "operate".`,
          registerMcpToolsTakesAListOf: 'registerMcpTools takes a list of tools.',
          registerHooksTakesThePointsIt: 'registerHooks takes the points it serves.',
          isNotAHookPoint: (point: unknown) => `"${point}" is not a hook point BuildDog has.`,
          hookFromExtensionIsNot: (point: unknown, id: unknown) =>
            `Hook "${point}" from extension "${id}" is not listed in its extension.json (contributes.hooks).`,
          stoppedWorking: (displayName: unknown) => `${displayName} stopped working`,
          theWorkerWasStoppedWhileItStarted: 'The worker was stopped while it started.',
          mcpToolIsNotDeclared: (name: unknown, id: unknown) =>
            `MCP tool "${name}" from extension "${id}" is not declared in its extension.json (contributes.mcpTools).`,
          mcpToolIsRegisteredTwice: (name: unknown, id: unknown) =>
            `MCP tool "${name}" is registered twice by extension "${id}".`,
          mcpToolHasNoInputSchema: (name: unknown, id: unknown) =>
            `MCP tool "${name}" from extension "${id}" has no inputSchema object.`,
          mcpToolTakesMore: (name: unknown, id: unknown, wider: unknown) =>
            `MCP tool "${name}" from extension "${id}" takes more than its extension.json says: ${wider}`,
          extensionsWorkerIsStopped: (moduleId: unknown) => `Extension "${moduleId}"'s worker is stopped.`,
          extensionsWorkerIsNotRunning: (extensionId: unknown) => `Extension "${extensionId}"'s worker is not running.`,
          extensionsWorkerRegisteredNoHook: (moduleId: unknown, point: unknown) =>
            `Extension "${moduleId}"'s worker registered no hook for "${point}".`,
        },
        // src/server/extensions/workers/worker-process.ts
        workerProcess: {
          stoppedBeforeItAnswered: (extensionId: string) =>
            `Extension "${extensionId}"'s worker was stopped before it answered.`,
          exitedBeforeItAnswered: (extensionId: string, signal: string | null, code: number | null) =>
            `Extension "${extensionId}"'s worker exited before it answered (${signal ?? `code ${code}`}).`,
          isNotRunning: (extensionId: string) => `Extension "${extensionId}"'s worker is not running.`,
          didNotAnswerWithin: (extensionId: string, seconds: number) =>
            `Extension "${extensionId}"'s worker did not answer within ${seconds}s.`,
          couldNotBeSentTheCall: (extensionId: string, problem: string) =>
            `Extension "${extensionId}"'s worker could not be sent the call: ${problem}`,
          didNotStartWithin: (extensionId: string, seconds: number) =>
            `Extension "${extensionId}"'s worker did not start within ${seconds}s.`,
          stoppedWhileItStarted: (extensionId: string) =>
            `Extension "${extensionId}"'s worker was stopped while it started.`,
          couldNotRun: (extensionId: string, problem: string) =>
            `Extension "${extensionId}"'s worker could not run: ${problem}`,
          exitedWhileItStarted: (extensionId: string, signal: string | null, code: number | null) =>
            `Extension "${extensionId}"'s worker exited while it started (${signal ?? `code ${code}`}).`,
          failedToStart: (extensionId: string, problem: string) =>
            `Extension "${extensionId}"'s worker failed to start: ${problem}`,
          answerCouldNotBeSent: (problem: string) => `BuildDog's answer could not be sent to the worker: ${problem}`,
          couldNotBeStarted: (extensionId: string, problem: string) =>
            `Extension "${extensionId}"'s worker could not be started: ${problem}`,
        },
        // src/server/extensions/workers/worker-session.ts
        workerSession: {
          alsoServingNow: (labels: readonly string[]) =>
            `${labels.join(' and ')} (whom the extension's worker is also serving now)`,
          itsOwnWork: 'its own work',
          itsOwnBackgroundWork: 'its own background work',
          calledOutsideAnyCall: (extensionId: string) =>
            `Extension "${extensionId}" called BuildDog outside any call BuildDog made to it, so BuildDog refused it. Only a background extension's own work may do that.`,
          calledForAnEndedCall: (extensionId: string) =>
            `Extension "${extensionId}" called BuildDog for a call that has already ended, so BuildDog refused it.`,
          namedACallBuildDogDidNotMake: (extensionId: string) =>
            `Extension "${extensionId}" named a call BuildDog did not make to it, so BuildDog refused it.`,
          workerWasStopped: (extensionId: string) => `Extension "${extensionId}"'s worker was stopped.`,
        },
        // src/server/extensions/workers/worker-slots.ts
        workerSlots: {
          extensionWorkersAreShutDown: 'Extension workers are shut down.',
          theWorkerWasStoppedWhile: 'The worker was stopped while it waited to start.',
        },
      },
      agentContributions: {
        // src/server/extensions/agent-contributions/install-checks.ts
        installChecks: {
          isTheIdOfOne: (id: unknown) =>
            `"${id}" is the id of one of BuildDog’s own providers or agents; choose another.`,
        },
        // src/server/extensions/agent-contributions/projection.ts
        projection: {
          skillsFromTheExtension: (name: unknown) => `Skills from the extension ${name}.`,
        },
      },
      catalogue: {
        // src/server/extensions/catalogue/catalogue-checkout.ts
        catalogueCheckout: {
          theGitURLMustUse: 'The git URL must use HTTPS or SSH, with no password or token in it.',
          thisMachinesGitCredentialsCannot: (url: unknown, why: unknown) =>
            `This machine's git credentials cannot read ${url}: ${why} Sign git in to that host (the credentials \`git\` uses here), or check that the repository exists.`,
          buildDogCouldNotFetchAt: (url: unknown, ref: unknown, why: unknown) =>
            `BuildDog could not fetch ${url} at ${ref}: ${why}`,
          itsExtensionJsonIsInvalid: (issues: unknown) => `Its extension.json is invalid: ${issues}`,
          itHoldsFilesAnExtension: (issues: unknown) => `It holds files an extension cannot ship: ${issues}`,
          buildDogCouldNotCheckThe: (message: unknown) => `BuildDog could not check the extension out: ${message}`,
          isAClaudeCodePluginMarketplace: (path: string | undefined, folders: string) =>
            `${path ? `${path} of that repository` : 'That repository'} is a Claude Code plugin marketplace. Name the folder of the plugin to install: ${folders}.`,
          thereIsNoManifestIn: (manifest: string, path: string | undefined, commit: string) =>
            `There is no ${manifest} in ${path ? `${path} of ` : ''}that repository at ${commit}. If the extension is in a folder of it, name the folder.`,
        },
        // src/server/extensions/catalogue/catalogue-fetch.ts
        catalogueFetch: {
          isNotAnHttpsAddress: (url: unknown) => `${url} is not an https:// address.`,
          tookTooLongToAnswer: (url: unknown) => `${url} took too long to answer.`,
          answeredHTTP: (url: unknown, status: unknown) => `${url} answered HTTP ${status}.`,
          isNotJSON: (url: unknown, reason: unknown) => `${url} is not JSON: ${reason}`,
          theRepositoryHoldsNoAt: (path: unknown) => `The repository holds no ${path} at its main branch.`,
          isLargerThanBuildDogReads: (path: unknown) => `${path} is larger than BuildDog reads.`,
          isNotJSON2: (fileName: unknown, reason: unknown) => `${fileName} is not JSON: ${reason}`,
        },
        // src/server/extensions/catalogue/claude-plugin-extension.ts
        claudePluginExtension: {
          theClaudeCodePluginsPlugin: 'The Claude Code plugin’s plugin.json has no name BuildDog can use as an id.',
          theClaudeCodePluginHolds:
            'The Claude Code plugin holds no skills or MCP servers, which is what BuildDog installs of one.',
          theClaudeCodePluginCannot: (issues: unknown) =>
            `The Claude Code plugin cannot be read as an extension: ${issues}`,
        },
        // src/server/extensions/catalogue/extension-catalogue.ts
        extensionCatalogue: {
          wasSwitchedOff: (name: unknown) => `${name} was switched off`,
          buildDogsKillListRemovedVersion: (version: unknown, reason: unknown, advisoryUrl: string | undefined) =>
            `BuildDog’s kill list removed version ${version}: ${reason}${advisoryUrl ? ` (${advisoryUrl})` : ''}`,
          theOfficialCatalogueNamesAn: 'The official catalogue names an unexpected owner, so it was refused.',
          itListsANameOnly: (id: unknown) =>
            `It lists ${id}, a name only BuildDog’s official catalogue may list, so it was refused.`,
          itListsFromARepository: (id: unknown) =>
            `It lists ${id} from a repository BuildDog cannot tell the owner of, so it was refused.`,
          itListsFromARepository2: (id: unknown, owner: unknown) =>
            `It lists ${id} from a repository owned by ${owner}, so it was refused.`,
          theCatalogueCouldNotBe: 'The catalogue could not be read.',
          buildDogCouldNotReadIts: (why: unknown) =>
            `BuildDog could not read its kill list, so nothing installs until it can: ${why}`,
          thatCatalogueHasNotBeen: 'That catalogue has not been added here.',
          usesANameOnlyBuildDogs: (key: unknown) => `${key} uses a name only BuildDog’s official catalogue installs.`,
          doesNotList: (catalogue: unknown, key: unknown) => `${catalogue} does not list ${key}.`,
          listsNoReleaseOfBuildDog: (catalogue: unknown, key: unknown) =>
            `${catalogue} lists no release of ${key} BuildDog can read.`,
          needsBuildDogOrNewer: (key: unknown, version: unknown, minimumStudio: unknown) =>
            `${key} ${version} needs BuildDog ${minimumStudio} or newer.`,
          buildDogsKillListRemoved: (key: unknown, version: unknown, reason: unknown) =>
            `BuildDog’s kill list removed ${key} ${version}: ${reason}`,
          wasRefused: (key: unknown, mismatch: unknown) => `${key} was refused: ${mismatch}`,
          isAlreadyInstalledUpdateIt: (key: unknown) =>
            `${key} is already installed. Update it (builddog-extension update ${key}), or remove it in BuildDog's Settings > Extensions first to install it again.`,
          thisMachinesGitCredentialsCannot: (url: unknown, why: unknown) =>
            `This machine's git credentials cannot read ${url}: ${why} Sign git in to that host (the credentials \`git\` uses here), or check that the repository exists.`,
          buildDogCouldNotReadThe: (url: unknown, why: unknown) =>
            `BuildDog could not read the branches and tags of ${url}: ${why}`,
          noBranchOrTagOf: (url: unknown, tree: unknown) =>
            `No branch or tag of ${url} starts "${tree}". Name the ref after # on the git URL (or with --ref) and link to the folder at it (…/tree/<ref>/<folder>).`,
          buildDogCannotTellWhoOwns: 'BuildDog cannot tell who owns that repository from its URL.',
          theGitURLMustUse: 'The git URL must use HTTPS or SSH, with no password or token in it.',
          isNotInstalled: (key: unknown) => `${key} is not installed.`,
          wasNotInstalledFromA: (key: unknown) =>
            `${key} was not installed from a catalogue; install it again to update it.`,
          listsNoNewerReleaseOf: (catalogue: unknown, key: unknown) => `${catalogue} lists no newer release of ${key}.`,
          nowListsNotLookAt: (catalogue: unknown, key: unknown, version: unknown, heldVersion: unknown) =>
            `${catalogue} now lists ${key} ${version}, not ${heldVersion}. Look at it again before you install it.`,
          changedSinceItWasHeld: (catalogue: unknown, key: unknown, version: unknown) =>
            `${catalogue} changed ${key} ${version} since it was held. Look at it again before you install it.`,
          waitsForYourReview: (name: unknown, version: unknown) => `${name} ${version} waits for your review`,
          reviewItInSettingsExtensions: (why: unknown) => `${why} Review it in Settings → Extensions.`,
          itIsADevelopmentFolder: 'It is a development folder.',
          buildDogsKillListSwitchedThis: 'BuildDog’s kill list switched this version off.',
          itWasNotInstalledFrom: 'It was not installed from a catalogue; install it again to update it.',
          itIsSwitchedOff: 'It is switched off.',
          itWaitsForApproval: 'It waits for approval.',
          itWaitsForThePersons: 'It waits for the person’s approval in BuildDog’s window; update it there.',
          itMovedToAnotherRepository: 'It moved to another repository or folder: review it in BuildDog’s window.',
          listedLessThanHoursAgo: (catalogue: unknown, version: unknown, hours: unknown, left: unknown) =>
            `${catalogue} listed ${version} less than ${hours} hours ago, so a takedown can land first: it installs in ${left}.`,
          itAsksForMoreThan: 'It asks for more than was approved: the person reviews it in BuildDog’s window.',
          updatedTo: (name: unknown, version: unknown) => `${name} updated to ${version}`,
          noCatalogueIsHereThe: (asked: unknown, catalogues: unknown) =>
            `No catalogue "${asked}" is here. The catalogues: ${catalogues}.`,
          moreThanOneCatalogueLists: (key: unknown, catalogues: unknown) =>
            `More than one catalogue lists ${key}: ${catalogues}. Choose one with --catalogue <catalogue>.`,
          wasRefused2: (catalogue: unknown, reason: unknown) => `${catalogue} was refused: ${reason}`,
          noCatalogueHereLists: (key: unknown) => `No catalogue here lists ${key}.`,
          dev: 'Dev',
          unverified: 'Unverified',
          local: 'Local',
          notReadYet: 'Not read yet.',
          thatIsNotAnImage: 'That is not an image a catalogue may name.',
          theCatalogueNamesNoSuch: 'The catalogue names no such image.',
          theImagesBytesAreNot: 'The image’s bytes are not the ones the catalogue lists.',
          buildDogCouldNotReadA: (url: unknown, reason: unknown) =>
            `BuildDog could not read a catalogue at ${url}: ${reason}`,
          theCommunityCatalogueWasRemoved: 'The community catalogue was removed already.',
          thatCatalogueWasNotAdded: 'That catalogue was not added here.',
          isNotABranchOrATag: (asked: string, url: string, looksLikeShortCommit: boolean) =>
            `"${asked}" is not a branch or a tag of ${url}${looksLikeShortCommit ? ' (a commit is named by its full 40-character id)' : ''}.`,
        },
        // src/server/extensions/catalogue/kill-list.ts
        killList: {
          theKillListWasRefused: (message: unknown) => `The kill list was refused: ${message}`,
          theKillListIsDated: 'The kill list is dated too far ahead, so it was refused.',
          theKillListIsOlder: 'The kill list is older than the one BuildDog has, so it was refused.',
        },
      },
      events: {
        // src/server/extensions/events/extension-events.ts
        extensionEvents: {
          extensionIsNotRunningOn: (moduleId: unknown) =>
            `Extension "${moduleId}" is not running on this BuildDog: its extensions have not loaded.`,
        },
      },
    },
    wsl: {
      // src/server/wsl/front-door-client.ts
      frontDoorClient: {
        didNotAnswerFromWindows: (port: number, failure: string | undefined) =>
          `127.0.0.1:${port} did not answer from Windows (${failure ?? 'no answer'}).`,
        theBridgeNeedsTheServer: 'The bridge needs the server socket as an absolute Linux path.',
        theStdioBridgeHasEnded: 'The stdio bridge has ended.',
      },
      // src/server/wsl/wsl-environment-manager.ts
      wslEnvironmentManager: {
        isAnotherBuild: (distro: string, version: string, builtAt: string | null | undefined, expected: string) =>
          `The BuildDog server in ${distro} is another build of version ${version} (built ${builtAt ?? 'at an unknown time'}, not ${expected}); another copy of the app installed it. This build's server is installed again.`,
        theBridgeIsChosenInSettings: 'the bridge is chosen in Settings',
        loopbackDidNotWork: (failure: string) => `loopback did not work (${failure})`,
        theBuildDogServerInThat: (distro: unknown) =>
          `The BuildDog server in ${distro} that stopped answering is still being stopped; try again in a moment.`,
        couldntSetUpWSLWSL:
          'Couldn\'t set up WSL: WSL is not installed on this PC, or it did not answer. Install it with "wsl --install".',
        couldntSetUpWSLIs: (distro: unknown) => `Couldn't set up WSL: ${distro} is not installed on this PC.`,
        itRunsFromNotThis: (appDir: unknown) => `it runs from ${appDir}, not this app version's server tree.`,
        theBuildDogServerInIs: (distro: unknown) => `The BuildDog server in ${distro} is not running.`,
        theBuildDogServerInOpened: (distro: unknown) => `The BuildDog server in ${distro} opened no front door.`,
        loopbackAnswered: 'loopback answered',
        theBuildDogServerInStopped: (distro: unknown) => `The BuildDog server in ${distro} stopped.`,
        theBuildDogServerInHas: (distro: unknown, reason: unknown) =>
          `The BuildDog server in ${distro} has no bridge socket, and ${reason}.`,
        theServerDidNotAnswer: 'the server did not answer a ping.',
        wSLWasShutDownSo: (distro: unknown) =>
          `WSL was shut down, so the BuildDog server in ${distro} stopped. It starts again with the next message.`,
        theBuildDogServerInStopped2: (distro: unknown, how: unknown) =>
          `The BuildDog server in ${distro} stopped unexpectedly (${how}). It starts again with the next message.`,
        theBuildDogServerInStopped3: (distro: unknown, seconds: unknown) =>
          `The BuildDog server in ${distro} stopped a moment ago; it is tried again in ${seconds} s.`,
        startingWSL: (distro: unknown) => `Starting WSL: ${distro}…`,
        theBuildDogServerInCould: (distro: unknown, reason: unknown) =>
          `The BuildDog server in ${distro} could not be reached: ${reason}`,
      },
      // src/server/wsl/wsl-server-starter.ts
      wslServerStarter: {
        didNotStartBefore: (
          distro: string,
          stage: 'booted' | 'ready',
          said: string,
          exitCode: number | null | undefined,
        ) =>
          `The BuildDog server in ${distro} did not start (${stage === 'booted' ? 'before it booted' : 'before it was ready'}): ${said || `exit ${exitCode ?? 'unknown'}`}.`,
        theServerReportedNoUsable: 'The server reported no usable home directory.',
        theBuildDogServerInDid: (distro: unknown, message: unknown) =>
          `The BuildDog server in ${distro} did not start: ${message}`,
        couldntSetUpWSLStill: (distro: unknown) => `Couldn't set up WSL: ${distro} still needs an install after two.`,
        theBuildDogServerInDid2: (distro: unknown, seconds: unknown) =>
          `The BuildDog server in ${distro} did not say it had started within ${seconds} s.`,
        theBuildDogServerInStarted: (distro: unknown, reason: unknown) =>
          `The BuildDog server in ${distro} started somewhere it cannot be given a data directory: ${reason}`,
        thePreviousBuildDogServerIn: (distro: unknown) =>
          `The previous BuildDog server in ${distro} was still running.`,
        theBuildDogServerInDid3: (distro: unknown) => `The BuildDog server in ${distro} did not start.`,
      },
      // src/server/wsl/wsl-machine-client.ts
      wslMachineClient: {
        serverGaveNoAnswerInTime: (distro: string) => `The BuildDog server in ${distro} gave no answer in time.`,
      },
      // src/server/wsl/front-door-listener.ts
      frontDoorListener: {
        anotherServerIsAlreadyListening: (socketPath: unknown) =>
          `Another server is already listening on ${socketPath}.`,
        isInTheWayAnd: (socketPath: unknown) => `${socketPath} is in the way and is not a socket.`,
      },
      // src/server/wsl/front-door-proof.ts
      frontDoorProof: {
        theConnectionFailed: (reason: unknown) => `The connection failed: ${reason}`,
        theOtherEndClosedThe: 'The other end closed the connection.',
        theHandshakeLineIsToo: 'The handshake line is too long.',
        theHandshakeLineIsNot: 'The handshake line is not JSON.',
        theHandshakeLineIsNot2: 'The handshake line is not an object.',
        theHandshakeDidNotFinish: (timeoutMs: unknown) => `The handshake did not finish within ${timeoutMs} ms.`,
        whateverAnsweredIsNotThe:
          'Whatever answered is not the BuildDog server this app started: it could not prove it holds the owner token.',
        theBuildDogServerDidNot: 'The BuildDog server did not admit the front door.',
      },
      // src/server/wsl/studio-door.ts
      studioDoor: {
        theBuildDogServerClosedThe: 'The BuildDog server closed the connection before it gave a ticket.',
        theBuildDogServerDidNot: 'The BuildDog server did not give a ticket.',
        theBuildDogServerGaveNo: 'The BuildDog server gave no ticket in time.',
      },
      // src/server/wsl/wsl-environment-access.ts
      wslEnvironmentAccess: {
        theBuildDogServerInIs: (machine: unknown) => `The BuildDog server in ${machine} is not running.`,
        theBuildDogServerInIs2: (machine: unknown) =>
          `The BuildDog server in ${machine} is older than this app. Restart the app to update it.`,
        didNotGiveThisWindow: (machine: unknown, reason: unknown) =>
          `${machine} did not give this window a ticket: ${reason}`,
      },
      // src/server/wsl/wsl-environment-clients.ts
      wslEnvironmentClients: {
        thatMachineCannotBeReached: 'That machine cannot be reached from this computer.',
        theBuildDogServerInIs: (machine: unknown) =>
          `The BuildDog server in ${machine} is older than this app. Restart it in Settings › Machines.`,
      },
      // src/server/wsl/wsl-tool-relay.ts
      wslToolRelay: {
        giveTheAbsoluteLinuxPath: (path: unknown, distro: unknown) =>
          `"${path}": give the absolute Linux path; the home directory in WSL: ${distro} is not known on Windows.`,
      },
    },
    rpc: {
      // src/server/rpc/studio-access.ts
      studioAccess: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-agent-settings.ts
      studioAgentSettings: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-artifacts.ts
      studioArtifacts: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-canvas.ts
      studioCanvas: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-chat-lifecycle.ts
      studioChatLifecycle: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-chat-stores.ts
      studioChatStores: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-extensions.ts
      studioExtensions: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
        thatFolderIsNotOne: 'That folder is not one BuildDog knows.',
      },
      // src/server/rpc/studio-file-system.ts
      studioFileSystem: {
        thisBuildDogDoesNotServe: 'This BuildDog does not serve files.watchPath.',
      },
      // src/server/rpc/studio-file-views.ts
      studioFileViews: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-files.ts
      studioFiles: {
        thatPathIsNotRelative: 'That path is not relative to its root.',
        thatPathIsAFolder: 'That path is a folder, not a board.',
        thatPathIsAFolder2: 'That path is a folder.',
        aFileReadHereMay: (megabytes: unknown) => `A file read here may be at most ${megabytes} MB.`,
        onlyABoardExcalidrawMay: 'Only a board (*.excalidraw) may be written.',
        aFileMayBeAt: (megabytes: unknown) => `A file may be at most ${megabytes} MB.`,
        onlyABoardExcalidrawMay2: 'Only a board (*.excalidraw) may be removed.',
      },
      // src/server/rpc/studio-frame-port.ts
      studioFramePort: {
        thisWindowsConnectionTicketIs: 'This window’s connection ticket is spent, expired or wrong. Reconnect.',
      },
      // src/server/rpc/studio-git.ts
      studioGit: {
        thisBuildDogDoesNotServe: 'This BuildDog does not serve git.checkoutChanged.',
      },
      // src/server/rpc/studio-modules.ts
      studioModules: {
        extensionIsNotRunningOn: (moduleId: unknown) =>
          `Extension "${moduleId}" is not running on this BuildDog: its extensions have not loaded.`,
      },
      // src/server/rpc/studio-phone-reads.ts
      studioPhoneReads: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-rpc-connection.ts
      studioRpcConnection: {
        theAnswerIsOverThe: (megabytes: unknown) =>
          `The answer is over the ${megabytes} MB a frame may carry. Ask for less.`,
        noMethod: (method: unknown) => `No method "${method}".`,
        tooManyRequestsAreIn: 'Too many requests are in flight on this connection.',
        tooManyRequestsFromThis: 'Too many requests from this device are waiting or running.',
        buildDogCouldNotCarryThat: 'BuildDog could not carry that out.',
      },
      // src/server/rpc/studio-rpc-listener.ts
      studioRpcListener: {
        isNotADirectoryBuildDog: (directory: unknown) => `${directory} is not a directory BuildDog can keep private.`,
        belongsToAnotherUserSo: (directory: unknown) =>
          `${directory} belongs to another user, so BuildDog will not listen there.`,
        buildDogIsServingConnectionsAlready: (maxConnections: unknown) =>
          `BuildDog is serving ${maxConnections} connections already.`,
        anotherBuildDogIsAlreadyServing: (socketPath: unknown) =>
          `Another BuildDog is already serving this data directory on ${socketPath}.`,
        isInTheWayAnd: (socketPath: unknown) =>
          `${socketPath} is in the way and is not a socket, so BuildDog left it alone.`,
      },
      // src/server/rpc/studio-schedules.ts
      studioSchedules: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
        runsInAFolderThis: (agent: unknown) =>
          `${agent} runs in a folder this connection cannot name, so it is started from the machine it runs on.`,
      },
      // src/server/rpc/studio-tailnet.ts
      studioTailnet: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
      // src/server/rpc/studio-uploads.ts
      studioUploads: {
        thatUploadIsNotHere: 'That upload is not here; it may have expired. Send the picture again.',
        tooManyPicturesAreWaiting: 'Too many pictures are waiting to be sent from this window.',
        thePicturesWaitingToBe: 'The pictures waiting to be sent are already as large as one send may carry.',
        thatPictureWasAlreadySent: 'That picture was already sent.',
        expectedTheBytesFromNot: (received: unknown, offset: unknown) =>
          `Expected the bytes from ${received}, not ${offset}.`,
        moreBytesThanTheUpload: 'More bytes than the upload said it would carry.',
        thatUploadIsAPicture: 'That upload is a picture, not a file.',
        thatUploadIsAFile: 'That upload is a file, not a picture.',
        aPictureInThisSend: 'A picture in this send was already sent with another message.',
        aPictureInThisSend2: 'A picture in this send has not finished uploading.',
      },
      // src/server/rpc/studio-web-devices.ts
      studioWebDevices: {
        thisBuildDogRunsNoWeb: (method: unknown) =>
          `This BuildDog runs no web listener, so it does not serve ${method}.`,
      },
      // src/server/rpc/studio-web-tab.ts
      studioWebTab: {
        thisBuildDogRunsNoWeb: (method: unknown) =>
          `This BuildDog runs no web listener, so it does not serve ${method}.`,
      },
      // src/server/rpc/studio-window-listener.ts
      studioWindowListener: {
        buildDogIsClosingSoThis: 'BuildDog is closing, so this window cannot connect to it now.',
      },
      // src/server/rpc/studio-workspace-sync.ts
      studioWorkspaceSync: {
        thisBuildDogDoesNotServe: (method: unknown) => `This BuildDog does not serve ${method}.`,
      },
    },
    // src/server/studio-server.ts
    studioServer: {
      theDataDirectoryCannotBe: (dataDir: unknown, reason: unknown) =>
        `The data directory ${dataDir} cannot be used: ${reason}`,
      theWebListenerDidNot: (reason: unknown) => `The web listener did not start: ${reason}`,
    },
    terminals: {
      // src/server/terminals/studio-terminals.ts
      studioTerminals: {
        thisTerminalIsShownIn: 'This terminal is shown in another window.',
      },
    },
    tools: {
      // src/server/tools/client-tool-registry.ts
      clientToolRegistry: {
        thisConnectionCannotOfferTools: 'This connection cannot offer tools.',
        thisConnectionDoesNotOffer: (toolset: unknown) => `This connection does not offer "${toolset}".`,
        noAppGivesAgentsTools: (toolset: unknown) => `No app gives agents "${toolset}" tools.`,
        buildDogCouldNotRecordThat: 'BuildDog could not record that.',
      },
    },
    web: {
      // src/server/web/embed-routes.ts
      embedRoutes: {
        thisEmbedWasRevokedOr: 'This embed was revoked or has expired.',
        notAllowed: 'Not allowed.',
        noEmbedByThatId: 'No embed by that id: it was revoked, or it expired.',
      },
      // src/server/web/embeds.ts
      embeds: {
        anEmbedNamesOneConversation: 'An embed names one conversation, by its workspace and agent.',
        anEmbedAllowsAtMost: (max: unknown) => `An embed allows at most ${max} origins.`,
        isNotAnOriginScheme: (origin: unknown) => `${origin} is not an origin (scheme, host and port).`,
        anEmbedLivesForA: 'An embed lives for a positive number of milliseconds.',
        onlyLiveEmbedsAreAvailable: 'Only live embeds are available in this version.',
        buildDogHoldsEmbedsAlready: (max: unknown) => `BuildDog holds ${max} embeds already.`,
      },
      // src/server/web/folder-browser.ts
      folderBrowser: {
        thatFolderIsOnAn: 'That folder is on an SSH machine. Choose its folders in the desktop app.',
        typeAFullPathStarting: 'Type a full path, starting from / (or ~ for your home folder).',
        isNotAFolder: (asked: unknown) => `${asked} is not a folder.`,
        doesNotExistOrBuildDog: (asked: unknown) => `${asked} does not exist, or BuildDog cannot open it.`,
        buildDogCannotList: (path: unknown) => `BuildDog cannot list ${path}.`,
      },
      // src/server/web/mcp-http-routes.ts
      mcpHttpRoutes: {
        notAllowed: 'Not allowed.',
        nameTheClientTheToken: 'Name the client the token is for.',
      },
      // src/server/web/preview-service.ts
      previewService: {
        aPreviewIsOfA: 'A preview is of a port number.',
        portIsBuildDogsOwn: (port: unknown) => `Port ${port} is BuildDog's own.`,
        portsBelowAreNotPreviewed: (port: unknown) => `Ports below ${port} are not previewed.`,
        noAgentOfThisBuildDog: (port: unknown) => `No agent of this BuildDog listens on port ${port}.`,
        thisBrowserHasPreviewsOpen: (max: unknown) => `This browser has ${max} previews open already. Close one first.`,
        thePreviewCouldNotStart: (reason: unknown) => `The preview could not start: ${reason}`,
      },
      // src/server/web/web-front-door.ts
      webFrontDoor: {
        thisEmbedWasRevokedOr: 'This embed was revoked or has expired.',
        thisBrowsersPairingWasRemoved: 'This browser’s pairing was removed or has expired. Pair it again.',
        terminalsAreNotAvailableIn: 'Terminals are not available in a browser.',
        foldersAreBrowsedFromA: 'Folders are browsed from a browser on the machine BuildDog runs on.',
        previewsOpenInABrowser: 'Previews open in a browser on the machine BuildDog runs on.',
      },
      // src/server/web/web-listener.ts
      webListener: {
        notAllowed: 'Not allowed.',
        thisBrowserIsNotPaired: 'This browser is not paired.',
        onlyAPairedOwnerBrowser: 'Only a paired owner browser can upload.',
      },
      // src/server/web/web-pair-requests.ts
      webPairRequests: {
        buildDogHasTooManyBrowsers: 'BuildDog has too many browsers waiting to pair. Try again in a few minutes.',
        thatRequestHasGoneIt: 'That request has gone: it was answered, or it expired.',
        threeWrongCodesTheRequest: 'Three wrong codes: the request was declined.',
        thatIsNotTheCode: 'That is not the code the browser shows.',
      },
      // src/server/web/web-sessions.ts
      webSessions: {
        buildDogHoldsPairedBrowsersAlready: (max: unknown) =>
          `BuildDog holds ${max} paired browsers already. Remove one first.`,
      },
      // src/server/web/web-uploads.ts
      webUploads: {
        thatFileIsOver50: 'That file is over 50 MB, too large to upload.',
        buildDogCouldNotMakeA: 'BuildDog could not make a place for the upload.',
        theUploadWasCutOff: 'The upload was cut off.',
        buildDogCouldNotSaveThe: 'BuildDog could not save the upload.',
      },
    },
    workspaces: {
      // src/server/workspaces/studio-workspace-reads.ts
      studioWorkspaceReads: {
        workspaceIsNotKnownTo: (workspaceId: unknown) => `Workspace "${workspaceId}" is not known to the running app.`,
        workspaceHasNoUsableFolder: (workspaceId: unknown) =>
          `Workspace "${workspaceId}" has no usable folder path in this app session; open it in the app first.`,
      },
    },
    worktrees: {
      // src/server/worktrees/studio-worktrees.ts
      studioWorktrees: {
        itsChatIsBringingIt: 'its chat is bringing it back',
      },
    },
    core: {
      // src/server/core/studio-gateway.ts
      studioGateway: {
        theAgent: 'the agent',
        theDevice: (name: string | null | undefined) => `the device "${name ?? 'unknown'}"`,
        gaveAgentsTools: (clientName: string, tools: number) =>
          `${clientName} gave agents ${tools === 1 ? 'a tool' : `${tools} tools`}`,
        agentsCanNowCallIts: (title: unknown) =>
          `Agents can now call its ${title} tools. See them, or revoke the app, in Settings → Local apps.`,
        noChatOn: (chatId: unknown, where: unknown) => `No chat "${chatId}" on ${where}.`,
        theSubAgentHasNo: 'The sub-agent has no folder on this machine any more.',
        theSubAgentDidNot: 'The sub-agent did not take the task.',
      },
      // src/server/core/conversation-host.ts
      conversationHost: {
        tooManyAttachments: 'Too many attachments.',
        fileUploadReferenceIsUnavailable: 'File upload reference is unavailable.',
        fileUploadChangedAfterReceipt: 'File upload changed after receipt.',
        imageUploadReferenceIsUnavailable: 'Image upload reference is unavailable.',
        imageUploadChangedAfterReceipt: 'Image upload changed after receipt.',
        theConversationCouldNotDo: 'The conversation could not do that.',
        theAgentIsStillWorking: 'The agent is still working. Stop it first, then restart the session.',
        theSessionWasNotRestarted: 'The session was not restarted.',
        subAgent: 'Sub-agent',
        noEligibleConversationOnThis: 'No eligible conversation on this machine has that id.',
        conversationIsUnavailable: 'Conversation is unavailable.',
        thisDesktopCannotAddA: 'This desktop cannot add a forked chat.',
        theNewChatNeedsAn: 'The new chat needs an id of its own.',
        theConversationCouldNotBe: 'The conversation could not be forked.',
        thisDesktopDoesNotSchedule: 'This desktop does not schedule messages from another device.',
        thisChatsModelCannotBe: "This chat's model cannot be changed from here.",
        doesNotOfferThatModel: (cliLabel: unknown) => `${cliLabel} does not offer that model.`,
        thisConversationProviderCannotChange: 'This conversation provider cannot change models mid-conversation.',
        thisDesktopKeepsNoReasoning: 'This desktop keeps no reasoning effort for its chats.',
        thisChatsAgentHasNo: "This chat's agent has no reasoning effort to set.",
        thisChatsAgentDoesNot: (effort: unknown) => `This chat's agent does not run at ${effort} effort.`,
        newConversation: 'New conversation',
        thisChatsAgentRunsNo: "This chat's agent runs no slash commands.",
        theCommandListCouldNot: 'The command list could not be read.',
        thatSideQuestionIsAlready: 'That side question is already being answered.',
        sideQuestionCanceled: 'Side question canceled.',
        thatSideQuestionIsNot: 'That side question is not being answered.',
        theAgentIsNotRunning: 'The agent is not running for this chat now. Send a message to view context usage.',
        thisDesktopDoesNotResume: 'This desktop does not resume chats from another device.',
        thisDesktopHoldsNoQueued: 'This desktop holds no queued messages.',
        thisMessageWasWrittenA: 'This message was written a while ago and was not sent. Send it again to send it now.',
        thisChatHasNoAgent: 'This chat has no agent running. Send it a message, then try again.',
        thePictureIsNoLonger: (name: unknown) => `The picture ${name} is no longer on this machine.`,
        aFileThisMessageCarried: 'A file this message carried is no longer on this machine as it was.',
        aConversationSendIsAlready: 'A conversation send is already in progress.',
        imageSendsAreBusyPlease: 'Image sends are busy. Please retry shortly.',
      },
      // src/server/core/environment-chat-calls.ts
      environmentChatCalls: {
        aChatOnAnotherMachine: (kind: unknown) => `A chat on another machine cannot ${kind} from here.`,
        thatMachineCannotBeReached: 'That machine cannot be reached from this computer.',
        thisComputerKnowsNoMachine: (environmentId: unknown) =>
          `This computer knows no machine whose environment id is "${environmentId}".`,
      },
      // src/server/core/studio-agent-skills.ts
      studioAgentSkills: {
        thisBuildDogCannotMoveTo: (path: unknown) =>
          `This BuildDog cannot move ${path} to the Trash on its machine; remove it by hand.`,
        thatCardAsksForSomething: (message: unknown) => `That card asks for something this build cannot do: ${message}`,
      },
      // src/server/core/studio-auto-compact.ts
      studioAutoCompact: {
        theChatHasNoFolder: 'The chat has no folder on this machine',
      },
      // src/server/core/studio-cli-runtimes.ts
      studioCliRuntimes: {
        viaClaudeCode: (displayName: unknown) => `${displayName} · via Claude Code`,
        noAgentCLIIsRegistered: (wanted: unknown) =>
          `No agent CLI "${wanted}" is registered in this app. Call cli.runtime.list with no arguments for the ids it holds.`,
      },
      // src/server/core/studio-core.ts
      studioCore: {
        buildDogCannotStartAServer: (distro: unknown) =>
          `BuildDog cannot start a server in ${distro} on this computer.`,
        thisChatCannotBeForked: 'This chat cannot be forked here.',
        thatChatIdIsTaken: 'That chat id is taken in this workspace.',
        theChatItWasForked: 'The chat it was forked from is gone.',
        theChatIsNoLonger: 'The chat is no longer there.',
        theChatDidNotTake: 'The chat did not take it.',
      },
      // src/server/core/studio-scheduled-agents.ts
      studioScheduledAgents: {
        theChatIsNoLonger: 'The chat is no longer there.',
        theChatDidNotTake: 'The chat did not take it.',
      },
      // src/server/core/studio-scheduled-messages.ts
      studioScheduledMessages: {
        theChatHasNoFolder: 'The chat has no folder on this machine',
        theMessageCouldNotBe: (reason: unknown) => `The message could not be kept here: ${reason}`,
        thatMessageIsNoLonger: 'That message is no longer queued: it was sent or taken back.',
        thatMessageIsAlreadyOn: 'That message is already on its way into the chat.',
        thatMessageIsNoLonger2: 'That message is no longer scheduled: it was sent or deleted.',
      },
      // src/server/core/studio-usage-limit-resumes.ts
      studioUsageLimitResumes: {
        theChatHasNoFolder: 'The chat has no folder on this machine',
      },
      // src/server/core/take-data-dir.ts
      takeDataDir: {
        theDataDirectoryCannotBe: (dataDir: unknown, error: unknown) =>
          `The data directory ${dataDir} cannot be used: ${error}`,
        holdsSecretsTheDesktopsKeychain: (dataDir: unknown) =>
          `${dataDir} holds secrets the desktop's keychain sealed; a server there must run with its secrets off.`,
      },
    },
    agentSettings: {
      // src/server/agent-settings/agent-settings-domain.ts
      agentSettingsDomain: {
        onlyACheckoutOnThis: 'Only a checkout on this computer can be read.',
        theDraftWasStopped: 'The draft was stopped.',
      },
    },
    artifacts: {
      // src/server/artifacts/artifacts-domain.ts
      artifactsDomain: {
        ghIsNotInstalled: 'gh is not installed',
        ghFailed: 'gh failed',
        askThePersonForA: 'Ask the person for a Cloudflare API token with the Cloudflare Pages Edit permission.',
        theTokenCanSeeNo:
          'The token can see no Cloudflare account; the person makes one with Cloudflare Pages Edit on an account.',
        theTokenCannotSeeThat: 'The token cannot see that account.',
        theTokenCanSeeAccounts: (count: number) => `The token can see ${count} accounts.`,
      },
    },
    backlog: {
      // src/server/backlog/backlog-domain.ts
      backlogDomain: {
        thatProjectIsNotOn: 'That project is not on this machine.',
      },
    },
    bootstrap: {
      // src/server/bootstrap/control-channel.ts
      controlChannel: {
        noBootstrapEnvelopeArrived: 'No bootstrap envelope arrived.',
      },
      // src/server/bootstrap/control-rpc.ts
      controlRpc: {
        wasNotAnsweredWithinMs: (method: unknown, timeoutMs: unknown) =>
          `${method} was not answered within ${timeoutMs} ms.`,
        couldNotBeSentThe: (method: unknown) => `${method} could not be sent: the control channel is closed.`,
      },
      // src/server/bootstrap/detached-start.ts
      detachedStart: {
        anotherStartOfTheBuildDog: 'Another start of the BuildDog server here has not finished.',
        theOldBuildDogServerPid: (pid: unknown) =>
          `The old BuildDog server (pid ${pid}) did not stop, so it was not replaced.`,
        itsTreeServerIsNo: (from: unknown) => `Its tree (server-${from}) is no longer on this machine.`,
        theBuildDogServerDidNot: (logTail: unknown) => `The BuildDog server did not start. ${logTail}`,
        theBuildDogServerDidNot2: (said: unknown) => `The BuildDog server did not become ready. ${said}`,
      },
      // src/server/bootstrap/envelope.ts
      envelope: {
        bootstrapEnvelope: (message: unknown) => `Bootstrap envelope: ${message}`,
      },
      // src/server/bootstrap/headless.ts
      headless: {
        neitherOfTheFrontDoors: 'Neither of the front door’s ways in could open, so Windows cannot reach this server.',
      },
    },
    canvas: {
      // src/server/canvas/canvas-domain.ts
      canvasDomain: {
        thisBuildDogDoesNotList: 'This BuildDog does not list its boards.',
        thisBuildDogDoesNotDraw: 'This BuildDog does not draw its boards.',
        theBoardWasDrawnWithout: 'The board was drawn without a picture.',
        thisChangeIsLargerThan:
          'This change is larger than a board may hold. Split the board, or remove an embedded image.',
        tooManyChangesAreBeing:
          'Too many changes are being sent at once. Wait for one to finish, then send this again.',
        notEveryPartOfThis: 'Not every part of this change arrived. Send it again.',
        theStagedChangeWasNot: 'The staged change was not one this BuildDog reads.',
      },
      // src/server/canvas/canvas-shell-bridge.ts
      canvasShellBridge: {
        theCanvasIsTheDesktop: (reason: unknown) => `The canvas is the desktop app's, which did not answer: ${reason}`,
        theCanvasHasNoTool: (name: unknown) => `The canvas has no ${name} tool.`,
      },
    },
    chatStores: {
      // src/server/chat-stores/chat-stores-domain.ts
      chatStoresDomain: {
        remoteControlIsNotRunning: 'Remote control is not running here.',
        thisMachine: 'This machine',
      },
    },
    db: {
      // src/server/db/database.ts
      database: {
        itCannotUseWriteAhead: (error: unknown) => `it cannot use write-ahead logging there (${error})`,
        itKeepsTheDatabaseIn: (mode: unknown) =>
          `it keeps the database in journal mode "${mode}" there, not write-ahead logging`,
        sQLiteCouldNotReadOr: (error: unknown) =>
          `SQLite could not read or write its files there, so it cannot use write-ahead logging (${error})`,
        buildDogCouldNotOpenIts: (path: unknown, error: unknown) =>
          `BuildDog could not open its database at ${path}: ${error}`,
        theDatabaseIsClosed: 'The database is closed.',
        theDatabaseWriterStoppedDuring: 'The database writer stopped during this transaction, so it was not committed.',
        theDatabaseConnectionStoppedBefore: 'The database connection stopped before the request was sent.',
        theDatabaseWorkerStoppedBefore: 'The database worker stopped before it was ready.',
        theDatabaseStoppedExit: (role: unknown, code: unknown) => `The database ${role} stopped (exit ${code}).`,
      },
      // src/server/db/migrations.ts
      migrations: {
        itHasMigration: (id: unknown, name: unknown) => `it has migration ${id} "${name}"`,
        itsMigrationIsWhichThis: (id: unknown, recordedName: unknown, knownName: unknown) =>
          `its migration ${id} is "${recordedName}", which this BuildDog calls "${knownName}"`,
        buildDogCouldNotBringIts: (path: unknown, id: unknown, name: unknown, error: unknown) =>
          `BuildDog could not bring its database at ${path} up to date (migration ${id} "${name}" failed and was rolled back): ${error}`,
      },
      // src/server/db/sqlite.ts
      sqlite: {
        thisNodeHasNoNode: (nodeVersion: unknown) =>
          `This Node (${nodeVersion}) has no node:sqlite; BuildDog needs Node 22.13 or later.`,
      },
    },
    desktop: {
      // src/server/desktop/desktop-server.ts
      desktopServer: {
        theSSHMachineDidNot: 'The SSH machine did not connect in time. Check it in Settings › Machines.',
        theUpdateCouldNotBe: (reason: unknown) => `The update could not be started: ${reason}`,
        theUpdateCouldNotBe2: 'The update could not be started.',
        thisComputerRunsNoWSL: 'This computer runs no WSL distributions.',
        buildDogCannotStartAServer: (distro: unknown) =>
          `BuildDog cannot start a server in ${distro} on this computer.`,
      },
      // src/server/desktop/gateway-backends.ts
      gatewayBackends: {
        doesNotReduceToA: (name: unknown) => `"${name}" does not reduce to a usable worktree name.`,
        gitWorktreeCreationFailed: 'Git worktree creation failed.',
      },
      // src/server/desktop/server-modules.ts
      serverModules: {
        extensionIsNotRunningOn: (moduleId: unknown) => `Extension "${moduleId}" is not running on this BuildDog.`,
      },
      // src/server/desktop/shell-environment-clients.ts
      shellEnvironmentClients: {
        theConnectionToDidNot: (label: unknown) => `The connection to ${label} did not arrive from the app.`,
        thatMachineCannotBeReached: 'That machine cannot be reached from this computer.',
        theBuildDogServerOnIs: (label: unknown) =>
          `The BuildDog server on ${label} is older than this app. Update it in Settings › Machines.`,
        thatSSHMachineIsNot: (reason: unknown) => `That SSH machine is not connected: ${reason}`,
      },
    },
    environment: {
      // src/server/environment/data-format.ts
      dataFormat: {
        holdsDataAnOlderBuildDog: (dataDir: unknown) =>
          `${dataDir} holds data an older BuildDog wrote, which is set aside when the app starts, and it was not. The diagnostics log says why. Quit BuildDog and start it again.`,
        holdsDataAnOlderBuildDog2: (dataDir: unknown, why: unknown) =>
          `${dataDir} holds data an older BuildDog wrote, and it cannot be set aside: ${why} Move its contents to a folder of your own by hand (leave run/ where it is), then start BuildDog again.`,
        couldNotBeReadSo: (formatFile: unknown, error: unknown) =>
          `${formatFile} could not be read (${error}), so BuildDog cannot tell which build wrote this data. Make it readable, then start again.`,
        couldNotBeReadSo2: (path: unknown, error: unknown) =>
          `${path} could not be read (${error}), so BuildDog cannot tell whether a move of this folder was cut short. Make it readable, then start again.`,
        dataWrittenByNewer: (writtenBy: string | null, format: number, version: string, readsFormat: number) =>
          `This data was written by BuildDog ${writtenBy ?? 'a newer version'} (data format ${format}); this BuildDog server (${version}) reads format ${readsFormat} or older. Update this server.`,
        doesNotSayWhereItsMove: (note: unknown, formatFile: unknown) =>
          `${note} does not say where its move was going, and ${formatFile} is not there: a move of this folder may have been cut short. Finish it by hand (or put the folder back as it was), remove that note, then start again.`,
      },
      // src/server/environment/environment-id.ts
      environmentId: {
        thisBuildDogAlreadyWentBy: (temporaryId: unknown, path: unknown) =>
          `This BuildDog already went by a temporary id (${temporaryId}) because ${path} could not be read, so its id is not known for good. Nothing was changed: start BuildDog again.`,
        couldNotBeReadOrKept: (path: string, why: string | null) =>
          `${path} could not be read or kept${why === null ? '' : ` (${why})`}, so this BuildDog's id is not known for good. Nothing was changed: make the file readable and start BuildDog again.`,
      },
    },
    fileViews: {
      // src/server/file-views/file-views.ts
      fileViews: {
        theFileIsGone: 'The file is gone.',
        notAFile: 'Not a file.',
        theFileIsKBA: (sizeKb: number, maxMb: number) =>
          `The file is ${sizeKb} KB; a view opens files up to ${maxMb} MB.`,
        theFileIsNotText: 'The file is not text.',
        aRelativePathNeedsThe: 'A relative path needs the chat’s folder, and this chat has none.',
        thereIsNoFileAt: (at: unknown) => `There is no file at ${at}.`,
        thisChatDidNotShow: 'This chat did not show that file. Ask its agent to show it again.',
        aViewSavesFilesUp: 'A view saves files up to 2 MB.',
        theFileCouldNotBe: (error: unknown) => `The file could not be saved: ${error}`,
      },
    },
    files: {
      // src/server/files/studio-file-system.ts
      studioFileSystem: {
        fileAndFolderNamesCannot: 'File and folder names cannot end with a period or space.',
        enterAValidFileOr: 'Enter a valid file or folder name.',
        fileAndFolderNamesCannot2: 'File and folder names cannot contain control characters or <>:"|?*.',
        thatFileOrFolderName: 'That file or folder name is reserved by Windows.',
        thatPictureIsTooLarge: 'That picture is too large to decode.',
        aFileOrFolderNamed: (name: unknown) => `A file or folder named "${name}" already exists.`,
        cannotCopyAFileOr: 'Cannot copy a file or folder into itself.',
        cannotMoveAFileOr: 'Cannot move a file or folder into itself.',
        thisBuildDogCannotReachA: 'This BuildDog cannot reach a Trash on its machine. Remove the file there by hand.',
        thatFolderIsNotThere: 'That folder is not there.',
      },
    },
    git: {
      // src/server/git/studio-git.ts
      studioGit: {
        thisBuildDogHoldsNoGitHub: 'This BuildDog holds no GitHub account.',
      },
    },
    localServers: {
      // src/server/local-servers/local-server-domain.ts
      localServerDomain: {
        thatConversationHasNoLocal: 'That conversation has no local server with that id.',
        theAgentDidNotSay: 'The agent did not say how to start this server, so it cannot be run again.',
        thisServerIsAlreadyRunning: 'This server is already running.',
        theFolderThisServerRuns: (cwd: unknown) => `The folder this server runs in is gone: ${cwd}`,
        thereIsNoFolderTo: 'There is no folder to run this server in.',
        urlIsAnHttpOr: '"url" is an http or https URL with a host.',
        buildDogDidNotStartThis:
          'BuildDog did not start this run of the server; the agent that started it can stop it.',
      },
    },
    machine: {
      // src/server/machine/machine-sign-in.ts
      machineSignIn: {
        hasNoSignInBuildDog: (cli: unknown) => `${cli} has no sign-in BuildDog can run without a terminal.`,
        isNotInstalledOnThis: (binary: unknown) => `${binary} is not installed on this machine.`,
        couldNotStart: (binary: unknown, message: unknown) => `${binary} could not start: ${message}`,
        didNotSignIn: (binary: unknown, tail: string) => `${binary} did not sign in${tail ? `: ${tail}` : '.'}`,
        printedNoSignInLink: (binary: unknown) => `${binary} printed no sign-in link.`,
        thatSignInHasAlready: 'That sign-in has already ended.',
      },
    },
    // src/server/main.ts
    main: {
      triageAgentTakesClaudeOr: 'triage --agent takes claude or codex.',
      unknownBootstrapCarrier: (bootstrap: unknown) => `Unknown bootstrap carrier: ${bootstrap}`,
      bootstrapTakesNoOtherOptions: '--bootstrap takes no other options: the envelope carries them.',
      goesWithStartDetach: (name: unknown) => `--${name} goes with start --detach.`,
      printGoesWithTriage: '--print goes with triage.',
      unknownCommand: (command: string) => `Unknown command: ${command}`,
      packagedNeedsResourcesDir: '--packaged needs --resources-dir.',
      mcpTokenNeedsNameWhat: 'mcp-token needs --name: what the client is called.',
      embedNeedsWorkspaceAndAgent: 'embed needs --workspace and --agent.',
      ttlHoursTakesAPositive: '--ttl-hours takes a positive number.',
      webPortTakesAPort: '--web-port takes a port number.',
      publicOriginTakesAnHttps: (value: unknown) => `--public-origin takes an https:// origin with no path: ${value}`,
      tailscaleServePortGoesWith: '--tailscale-serve-port goes with --tailscale-serve.',
      startRunsAServerDetached: 'start runs a server detached: give --detach.',
      goesWithServeWebNot: (name: unknown) => `--${name} goes with serve --web, not start --detach.`,
      startDetachNeedsAnAbsolute: 'start --detach needs an absolute --data-dir.',
      idleMsMustBeA: '--idle-ms must be a whole number of milliseconds.',
      startedByB64MustBe: '--started-by-b64 must be base64url.',
      channelIsLatestOrNightly: '--channel is latest or nightly.',
    },
  },
  studioServer: {
    // src/renderer/src/components/studioServer/studioServerToast.ts
    studioServerToast: {
      stopped: 'BuildDog server stopped',
      restarting: "Restarting it. Chats can't run until it's back.",
      didNotRestart: "It couldn't restart on its own. Chats can't run until it does.",
      retry: 'Retry',
      openLog: 'Open log',
    },
    // src/renderer/src/components/studioServer/studioServerWords.ts
    studioServerWords: {
      underAMinute: 'under a minute',
      minutes: (minutes: number) => `${minutes} min`,
      hoursAndMinutes: (hours: number, minutes: number) => `${hours} h ${minutes} min`,
    },
  },
  terminal: {
    // src/renderer/src/components/terminal/TerminalFindBar.tsx
    terminalFindBar: {
      findInTerminal: 'Find in terminal',
      resultOf: (index: number, count: number) => `${index} of ${count}`,
      noResults: 'No results',
    },
    // src/renderer/src/components/terminal/TerminalJumpToLatest.tsx
    terminalJumpToLatest: {
      jumpToLatest: 'Jump to latest',
    },
    // src/renderer/src/components/terminal/TerminalLinkMenu.tsx
    terminalLinkMenu: {
      open: (targetLabel: unknown) => `Open ${targetLabel}`,
      couldNotOpenThisLink: 'Could not open this link.',
    },
  },
  ui: {
    // src/renderer/src/components/ui/AccessSummary.tsx
    accessSummary: {
      needsCare: (subject: unknown, join: unknown) => `${subject} needs care: ${join}`,
    },
    // src/renderer/src/components/ui/AttachmentChip.tsx
    attachmentChip: {
      remove: (fullName: unknown) => `Remove ${fullName}`,
    },
    // src/renderer/src/components/ui/BoardLane.tsx
    boardLane: {
      lane: (label: unknown) => `${label} lane`,
    },
    // src/renderer/src/components/ui/StackedProgress.tsx
    stackedProgress: {
      done: (count: number) => `${count} done`,
      review: (count: number) => `${count} in review`,
      progress: (count: number) => `${count} in progress`,
      remaining: (count: number) => `${count} remaining`,
      nothing: 'Nothing yet',
    },
    // src/renderer/src/components/ui/CardScroller.tsx
    cardScroller: {
      scrollBack: 'Scroll back',
      scrollOn: 'Scroll on',
    },
    // src/renderer/src/components/ui/CliModelPicker.tsx
    cliModelPicker: {
      starred: 'Starred',
      provider: 'Provider',
      search: (ariaLabel: unknown) => `Search ${ariaLabel}`,
      searchModels: 'Search models…',
      contextWindow: 'Context window',
      reasoning: 'Reasoning',
      unstar: 'Unstar',
      star: 'Star',
      agentRuntime: (runtimeLabel: unknown) => `Agent runtime: ${runtimeLabel}`,
      options: (ariaLabel: unknown) => `${ariaLabel} options`,
      reasoningFor: (ariaLabel: unknown) => `Reasoning for ${ariaLabel}`,
      noModelsMatch: 'No models match.',
      noModelsHereYet: 'No models here yet.',
      viaClaudeCode: (label: string) => `${label} · via Claude Code`,
      onClaudeCode: (label: string) => `${label} · Claude Code`,
      notListed: 'Not listed',
      ctrl: 'Ctrl+',
    },
    // src/renderer/src/components/ui/CodeBlock.tsx
    codeBlock: {
      code: (languageName: unknown, filename: unknown) => `${languageName} code, ${filename}`,
      code2: (languageName: unknown) => `${languageName} code`,
      codeActions: 'Code actions',
      pasteIntoTerminal: 'Paste into terminal',
      wrapLines: 'Wrap lines',
      showSource: 'Show source',
      copyCode: 'Copy code',
      highlightingStoppedAt: (limit: number) => `Highlighting stopped at ${limit} lines`,
      showAllLines: (lineCount: unknown) => `Show all ${lineCount} lines`,
      showLess: 'Show less',
    },
    // src/renderer/src/components/ui/CommandPalette.tsx
    commandPalette: {
      commandPalette: 'CommandPalette',
      gitRefreshStatus: 'Git: Refresh status',
      gitFetchRemotes: 'Git: Fetch remotes',
      gitCommitStagedChanges: 'Git: Commit staged changes',
      gitShowDiffForThe: 'Git: Show diff for the selected file',
      gitDiscardChangesInThe: 'Git: Discard changes in the selected files',
      gitMoveTheSelectedFiles: 'Git: Move the selected files to another changelist',
      toggleFileExplorer: 'Toggle file explorer',
      fileExplorer: 'File Explorer',
      toggleCodeEditor: 'Toggle code editor',
      codeEditor: 'Code Editor',
      toggleGitPanel: 'Toggle Git panel',
      gitPanel: 'Git Panel',
      toggleBacklog: 'Toggle backlog',
      backlog: 'Backlog',
      showSubagents: 'Show subagents',
      subagents: 'Subagents',
      toggleCanvas: 'Toggle canvas',
      canvas: 'Canvas',
      showUsage: 'Show usage',
      showUsageLimits: 'Show usage limits',
      newChatIn: (folderDisplayName: unknown) => `New chat in ${folderDisplayName}`,
      newChat: 'New chat',
      goToFile: 'Go to file',
      openFile: 'Open file…',
      searchProjectContents: 'Search project contents',
      openSettings: 'Open settings',
      openRemoteConnections: 'Open remote connections',
      gitManageWorktrees: 'Git: Manage Worktrees',
      openTheGitPanel: 'Open the Git panel',
      newAgent: 'New agent…',
      startAnAgentWithAttached: (skillName: unknown) => `Start an agent with ${skillName} attached`,
      useIn: (skillName: unknown) => `Use ${skillName} in…`,
      actions: 'Actions',
      recentConversations: 'Recent conversations',
      commandPalette2: 'Command palette',
      searchIn: 'Search in',
      searchResults: 'Search results',
      working: 'Working',
      searching: 'Searching',
      groupLabels: {
        agents: 'Conversations',
        skills: 'Skills',
        extensions: 'Plugins',
        commands: 'Commands',
        actions: 'Actions',
        files: 'Files',
        content: 'Text in files',
      },
      scopeLabels: {
        all: 'All',
        skills: 'Skills',
        conversations: 'Conversations',
        files: 'Files',
        text: 'Text',
        actions: 'Actions',
      },
      scopePlaceholders: {
        all: 'Search chats, skills, plugins, files, text, actions…',
        skills: 'Filter installed skills…',
        conversations: 'Search chats by title, folder or what was said…',
        files: 'Search file names…',
        text: 'Search text in files…',
        actions: 'Search commands and actions…',
      },
      scopeInputLabels: {
        all: 'Search chats, skills, plugins, files, text in files, and actions',
        skills: 'Filter installed skills for this agent CLI',
        conversations: 'Search chats by title, folder or what was said in them',
        files: 'Search file names',
        text: 'Search text in files',
        actions: 'Search commands and actions',
      },
      noResults: 'No results',
      builtIn: 'Built in',
      installed: 'Installed',
    },
    // src/renderer/src/components/ui/ContextMenu.tsx
    contextMenu: {
      clearColor: 'Clear color',
      highlight: (label: unknown) => `Highlight ${label}`,
      automatic: 'Automatic',
      projectColor: (label: unknown) => `Project color ${label}`,
      noColor: 'No color',
    },
    // src/renderer/src/components/ui/CursorErrorPopover.tsx
    cursorErrorPopover: {
      failed: 'Failed',
      copyError: 'Copy error',
      dismiss: 'Dismiss',
    },
    // src/renderer/src/components/ui/DefaultChip.tsx
    defaultChip: {
      default: 'Default',
    },
    // src/renderer/src/components/ui/Drawer.tsx
    drawer: {
      close: (title: unknown) => `Close ${title}`,
    },
    // src/renderer/src/components/ui/FilePreviewPane.tsx
    filePreviewPane: {
      back: 'Back',
      openInEditorTab: 'Open in editor tab',
      openInEditor: 'Open in editor',
      closePreview: 'Close preview',
    },
    // src/renderer/src/components/ui/FileTree.tsx
    fileTree: {
      collapseFolder: 'Collapse folder',
      expandFolder: 'Expand folder',
      loadingFolder: 'Loading folder',
      in: (fileName: unknown, toLowerCase: unknown, directory: unknown) =>
        `${fileName}, ${toLowerCase}, in ${directory}`,
      anAgentIsInHere: (verb: string, count: number) =>
        `, an agent is ${verb} ${count} ${count === 1 ? 'file' : 'files'} in here`,
      anAgentIsOnThis: (verb: string) => `, an agent is ${verb} this`,
    },
    // src/renderer/src/components/ui/FilterMenu.tsx
    filterMenu: {
      filtersActive: (ariaLabel: unknown) => `${ariaLabel} — filters active`,
    },
    // src/renderer/src/components/ui/GroupHeader.tsx
    groupHeader: {
      collapse: 'Collapse',
      expand: 'Expand',
      selectEveryItemIn: (title: unknown) => `Select every item in ${title}`,
    },
    // src/renderer/src/components/ui/HtmlPreviewCard.tsx
    htmlPreviewCard: {
      canTRenderOpenThe: (title: unknown) => `${title} — can’t render; open the file`,
      loading: 'Loading…',
      demoWonTRenderOpen: 'Demo won’t render — open to see the file',
    },
    // src/renderer/src/components/ui/InlineDiff.tsx
    inlineDiff: {
      changesIn: (path: unknown) => `Changes in ${path}`,
      openInDiffViewer: 'Open in diff viewer',
      wroteTheWholeFilePrevious: 'Wrote the whole file; previous contents not recorded.',
      openFullDiff: 'Open full diff',
      previewTimedOutOpenThe: 'Preview timed out. Open the full diff to see this change.',
    },
    // src/renderer/src/components/ui/InlineNotice.tsx
    inlineNotice: {
      showDetails: 'Show details',
    },
    // src/renderer/src/components/ui/Modal.tsx
    modal: {
      modal: 'Modal',
      close: 'Close',
    },
    // src/renderer/src/components/ui/Pager.tsx
    pager: {
      previous: 'Previous',
      next: 'Next',
      previousPage: 'Previous page',
      page: (step: unknown) => `Page ${step}`,
      nextPage: 'Next page',
      previous2: (stepHint: unknown) => `Previous (${stepHint})`,
      next2: (stepHint: unknown) => `Next (${stepHint})`,
    },
    // src/renderer/src/components/ui/ProviderRow.tsx
    providerRow: {
      showDetailsFor: (name: unknown) => `Show details for ${name}`,
      details: (name: unknown) => `${name} details`,
      enabled: (name: unknown) => `${name} enabled`,
    },
    // src/renderer/src/components/ui/ReasoningSelector.tsx
    reasoningSelector: {
      reasoning: 'Reasoning',
      contextWindow: 'Context window',
      auto: 'Auto',
    },
    // src/renderer/src/components/ui/SafeMarkdown.tsx
    safeMarkdown: {
      copyLink: (url: unknown) => `Copy link: ${url}`,
      image: (alt: unknown) => `Image: ${alt}`,
      image2: 'Image',
    },
    // src/renderer/src/components/ui/SkillPickerPopover.tsx
    skillPickerPopover: {
      install: 'Install',
      loadingSkills: 'Loading skills…',
      unableToInstallTheSkill: 'Unable to install the skill.',
      useASkill: 'Use a skill',
      skills: 'Skills',
      searchSkills: 'Search skills…',
      searchSkills2: 'Search skills',
      manageSkills: 'Manage skills →',
      thisAgentDoesNotRead: 'This agent does not read workspace skills.',
      couldNotRead: (path: unknown, message: unknown) => `Could not read ${path} — ${message}`,
      unableToListWorkspaceSkills: 'Unable to list workspace skills.',
      noSkillsMatch: (query: unknown) => `No skills match “${query}”`,
      noSkillsYet: 'No skills yet',
      builtIn: 'Built-in',
      custom: 'Custom',
      plugin: 'Plugin',
      installed: 'Installed',
      availableToInstall: 'Available to install',
    },
    // src/renderer/src/components/ui/SlidingMenu.tsx
    slidingMenu: {
      back: 'Back',
    },
    // src/renderer/src/components/ui/StatusDot.tsx
    statusDot: {
      working: 'Working',
    },
    // src/renderer/src/components/ui/Tabs.tsx
    tabs: {
      waiting: (label: unknown, badgeCount: unknown) => `${label}: ${badgeCount} waiting`,
    },
    // src/renderer/src/components/ui/TerminalReplaySkeleton.tsx
    terminalReplaySkeleton: {
      restoringTerminalHistory: 'Restoring terminal history…',
    },
    // src/renderer/src/components/ui/Toast.tsx
    toast: {
      dismiss: 'Dismiss',
      copyError: 'Copy error',
      copied: 'Copied',
      details: 'Details',
    },
    // src/renderer/src/components/ui/TourCallout.tsx
    tourCallout: {
      stepOf: (value: unknown, count: unknown, title: unknown) => `Step ${value} of ${count}: ${title}`,
      previousStep: 'Previous step',
      nextStep: 'Next step',
      thisCodeChangedAfterThe: 'This code changed after the tour was written',
      thisFileIsNoLonger: 'This file is no longer in the diff',
      theAgentThatWroteThis: 'The agent that wrote this tour has exited.',
      askANewAgent: 'Ask a new agent',
      queuedSendsWhenTheAgent: 'Queued · sends when the agent is ready',
      cancel: 'Cancel',
      askAFollowUp: 'Ask a follow-up…',
      askAboutThis: 'Ask about this…',
      askAboutStep: (value: unknown) => `Ask about step ${value}`,
      ask: 'Ask',
      theAgentIsAnswering: 'The agent is answering',
      askedAgentIsAnswering: (agentName: string | null) =>
        `Asked — ${agentName ?? 'the agent'} is answering in its terminal.`,
      agentAnsweredInItsTerminal: (agentName: string | null) => `${agentName ?? 'The agent'} answered in its terminal.`,
      context: 'Context',
      caveat: 'Caveat',
    },
    // src/renderer/src/components/ui/TourStepList.tsx
    tourStepList: {
      tourSteps: 'Tour steps',
      fileNoLongerInThe: 'file no longer in the diff',
      codeHasChanged: 'code has changed',
      step: (index: number, title: string, state: string | null) =>
        `Step ${index}: ${title}${state ? ` (${state})` : ''}`,
      tourReady: (title: unknown) => `Tour ready: ${title}`,
      notNow: 'Not now',
      fileCaveat: (file: string) => `${file} · caveat`,
      tour: 'Tour',
      tourReady2: 'Tour ready',
      resumeAtStep: (step: unknown) => `Resume at step ${step}`,
      start: 'Start',
      visited: 'visited',
    },
    // src/renderer/src/components/ui/TourStrip.tsx
    tourStrip: {
      stepOf: (value: unknown, count: unknown) => `Step ${value} of ${count}`,
      tourSteps: 'Tour steps',
      agentPointsToStep: 'Agent points to step ',
      pauseTour: 'Pause tour',
      playTour: 'Play tour',
      followAgent: 'Follow agent',
      hideSteps: 'Hide steps',
      showSteps: 'Show steps',
      steps: 'Steps',
      leaveTheTour: 'Leave the tour',
    },
    // src/renderer/src/components/ui/UseSkillInAgentMenu.tsx
    useSkillInAgentMenu: {
      useInAnAgent: (skillName: unknown) => `Use ${skillName} in an agent`,
      findingRunningAgents: 'Finding running agents…',
      noRunningAgents: 'No running agents',
      newAgent: 'New agent…',
    },
    // src/renderer/src/components/ui/KbdChord.tsx
    kbdChord: {
      thenWord: 'then',
    },
    // src/renderer/src/components/ui/FileTypeGlyph.tsx
    fileTypeGlyph: {
      fileTypeLabels: {
        typescript: 'TypeScript',
        'typescript-test': 'TypeScript test',
        javascript: 'JavaScript',
        'javascript-test': 'JavaScript test',
        react: 'React component',
        'react-test': 'React component test',
        json: 'JSON',
        markdown: 'Markdown',
        yaml: 'YAML',
        html: 'HTML',
        css: 'Stylesheet',
        shell: 'Shell script',
        python: 'Python',
        'python-test': 'Python test',
        rust: 'Rust',
        'rust-test': 'Rust test',
        go: 'Go',
        'go-test': 'Go test',
        java: 'Java',
        image: 'Image',
        pdf: 'PDF',
        document: 'Document',
        spreadsheet: 'Spreadsheet',
        presentation: 'Presentation',
        archive: 'Archive',
        lock: 'Lockfile',
        config: 'Configuration',
        text: 'Text',
        generic: 'File',
      },
    },
    // src/renderer/src/components/ui/ConfirmDialog.tsx
    confirmDialog: {
      cancel: 'Cancel',
      continue: 'Continue',
    },
    // src/renderer/src/components/ui/CopyGlyphButton.tsx
    copyGlyphButton: {
      copied: 'Copied',
      shiftClickForMarkdown: 'Shift-click for Markdown',
    },
    // src/renderer/src/components/ui/cliProviderState.ts
    cliProviderState: {
      availabilityUnknownBecause: (reason: string) => `Availability unknown — ${reason}`,
      checking: 'Checking…',
      ready: 'Ready',
      notInstalledNoOnPATH: (binary: unknown) => `Not installed — no ${binary} on PATH`,
      availabilityUnknownTheCheckDid: 'Availability unknown — the check did not complete',
      availabilityUnknownTheCheckDid2: (binary: unknown) =>
        `Availability unknown — the ${binary} check did not complete`,
    },
    // src/renderer/src/components/ui/ContextRing.tsx
    contextRing: {
      tokens: (used: string, total: string) => `${used} / ${total} tokens`,
      contextUsed: (percentage: number, tokens: string | null) =>
        tokens ? `Context ${percentage}% used, ${tokens}` : `Context ${percentage}% used`,
    },
    // src/renderer/src/components/ui/codeBlockModel.ts
    codeBlockModel: {
      shell: 'Shell',
      plainText: 'Plain text',
      terminal: 'Terminal',
      diff: 'Diff',
      visual: 'Visual',
      math: 'Math',
    },
    agentGlyph: {
      // src/renderer/src/components/ui/agentGlyph/characters.tsx
      characters: {
        robot: 'Robot',
        bubble: 'Bubble',
        balloon: 'Balloon',
        bear: 'Bear',
        gent: 'Gent',
        mushroom: 'Mushroom',
        ghost: 'Ghost',
        pumpkin: 'Pumpkin',
        blackCat: 'Black cat',
        witch: 'Witch',
        skull: 'Skull',
        elf: 'Elf',
        santa: 'Santa',
        reindeer: 'Reindeer',
        present: 'Present',
      },
    },
  },
  usage: {
    // src/renderer/src/components/usage/UsageChart.tsx
    usageChart: {
      arrowKeysMoveBy: (title: unknown, value: unknown) => `${title}. Arrow keys move by ${value}.`,
      total: 'Total',
      noUsage: 'No usage',
    },
    // src/renderer/src/components/usage/UsageDashboard.tsx
    usageDashboard: {
      cost: 'Cost',
      tokens: 'Tokens',
      limits: 'Limits',
      usageView: 'Usage view',
      machine: 'Machine',
      allMachines: 'All machines',
      thisMachine: (label: unknown) => `${label} (this machine)`,
      period: 'Period',
      refreshUsage: 'Refresh usage',
      usage: 'Usage',
      usageCouldNotBeRead: 'Usage could not be read',
      tryAgain: 'Try again',
      readingYourAgentsSessionLogs: 'Loading usage…',
      noUsageInThisPeriod: 'No usage in this period',
      noAgentSessionsOnThis: 'No agent sessions on this machine yet',
      pickALongerPeriodTo: 'Pick a longer period to see earlier sessions.',
      usageAppearsOnceClaudeCode:
        'When Claude Code, Codex, OpenCode, Gemini or Grok runs on this machine, its usage will show here.',
      overview: 'Overview',
      byAgent: 'By agent',
      aPIEstimate: 'API estimate',
      machines: 'Machines',
      askingYourOtherMachines: 'Asking your other machines',
      usageByMachine: 'Usage by machine',
      share: 'Share',
      sessions: 'Sessions',
      cacheSavings: 'Cache savings',
      totals: 'Totals',
      breakdown: 'Breakdown',
      breakDownBy: 'Break down by',
      model: 'Model',
      usageByModel: 'Usage by model',
      unpriced: 'Unpriced',
      usageBy: (toLowerCase: unknown) => `Usage by ${toLowerCase}`,
      agents: 'Agents',
      tokens2: (usageAgentLabel: unknown, costUsd: unknown, tokens: unknown) =>
        `${usageAgentLabel}: ${costUsd} · ${tokens} tokens`,
      sessionCount: (count: number) => `${count.toLocaleString()} ${count === 1 ? 'session' : 'sessions'}`,
      shareOfCost: (share: string, tokens: string, partlyUnpriced: boolean) =>
        `${share} of cost · ${tokens} tokens${partlyUnpriced ? ' · partly unpriced' : ''}`,
      shareOfTokens: (share: string, cost: string) => `${share} of tokens · ${cost}`,
      agentCostAndTokens: (agent: string, cost: string, tokens: string) => `${agent}: ${cost}, ${tokens} tokens`,
      hourlyCost: 'Hourly cost',
      hourlyProcessedTokens: 'Hourly processed tokens',
      dailyCost: 'Daily cost',
      dailyProcessedTokens: 'Daily processed tokens',
      hour: 'Hour',
      day: 'Day',
    },
    // src/renderer/src/components/usage/usageDashboardModel.ts
    usageDashboardModel: {
      past24h: 'Past 24h',
      n7Days: '7 days',
      n30Days: '30 days',
      n90Days: '90 days',
      processedTokens: 'Processed tokens',
      cachedInput: 'Cached input',
      uncachedInput: 'Uncached input',
      cacheWrites: 'Cache writes',
      output: 'Output',
      offlineFiguresFrom: (at: string | null) => (at === null ? 'Offline' : `Offline, figures from ${at}`),
      thisMachine: 'This machine',
      readingItsLogs: 'Reading its logs…',
      upToDate: 'Up to date',
      logsRead: (scannedAt: unknown) => `Logs read ${scannedAt}`,
      asking: 'Asking…',
      askingFiguresFrom: (fetchedAt: unknown) => `Asking… (figures from ${fetchedAt})`,
      offlineNeverCountedHereYet: 'Offline, never counted here yet',
      updateBuildDogOnToInclude: (label: unknown) => `Update BuildDog on ${label} to include its usage`,
      thisPairingMayNotRead: 'This pairing may not read its usage',
      itsUsageCouldNotBe: 'Its usage could not be read',
    },
    // src/renderer/src/components/usage/UsageLimitsView.tsx
    usageLimitsView: {
      noUsageLimitsReportedYet: 'No usage limits reported yet',
      theyAppearAfterASubscription:
        'When a subscription chat finishes a turn, or a Claude terminal shows its status line, its limits will show here.',
      used: 'used',
      aheadOfPace: 'Ahead of pace',
      onPace: 'On pace',
      underPace: 'Under pace',
      reset: 'Reset',
      limitReached: 'Limit reached',
      resetsIn: (duration: string) => `Resets in ${duration}`,
      figureUsed: (figure: string) => `${figure} used`,
    },
    // src/renderer/src/components/usage/useUsageReport.ts
    useUsageReport: {
      usageIsNotAvailableIn: 'Usage is not available in this window.',
    },
  },
  utils: {
    // src/renderer/src/utils/agentBacklogLinks.ts
    agentBacklogLinks: {
      agentUnavailable: 'Agent unavailable',
      thisBacklogLinkDoesNot: 'This Backlog link does not point at a valid agent.',
      couldnTOpenThisItem: "Couldn't open this item's agent terminal. It may be closed.",
      agentLinkTargetIsMalformed: 'Agent link target is malformed.',
      thisAgentIsNoLonger: 'This agent is no longer open.',
    },
    // src/renderer/src/utils/altClickLinks.ts
    altClickLinks: {
      couldNotOpenTheLink: 'Could not open the link',
    },
    // src/renderer/src/utils/attachedFiles.ts
    attachedFiles: {
      file: 'File',
    },
    // src/renderer/src/utils/backlogAgentHandoff.ts
    backlogAgentHandoff: {
      couldNotLinkBacklogItem: 'Could not link Backlog item to agent',
      handedOffToButThe: (name: unknown) => `Handed off to ${name}, but the Backlog link wasn't saved.`,
    },
    // src/renderer/src/utils/chatWorktreeRestore.ts
    chatWorktreeRestore: {
      noProjectIsRecordedFor: (folderPath: unknown) => `No project is recorded for ${folderPath}.`,
      couldNotBringBackThis: 'Could not bring back this chat’s worktree',
    },
    // src/renderer/src/utils/copyToClipboardWithToast.ts
    copyToClipboardWithToast: {
      copied: 'Copied',
      couldNotCopyToClipboard: 'Could not copy to clipboard',
    },
    // src/renderer/src/utils/feedNotifications.ts
    feedNotifications: {
      newModelFor: (clis: unknown) => `New model for ${clis}`,
      newModelsFor: (clis: unknown) => `New models for ${clis}`,
      inThePicker: (list: unknown, value: unknown) => `${list} ${value} in the picker.`,
      aPluginSourceHasUpdates: 'A plugin source has updates',
      pluginSourcesHaveUpdates: (length: unknown) => `${length} plugin sources have updates`,
      changedSinceYourLastScan: (list: unknown, value: unknown) =>
        `${list} ${value} changed since your last scan. Press Sync in Plugins to update.`,
    },
    // src/renderer/src/utils/gitConflictMarkers.ts
    gitConflictMarkers: {
      pulledVersion: 'Pulled version',
      yourStashedChanges: 'Your stashed changes',
      mergeSides: {
        ours: 'Current branch',
        theirs: 'Incoming branch',
        useOurs: 'Use current',
        useTheirs: 'Use incoming',
      },
      rebaseSides: {
        ours: 'Rebasing onto',
        theirs: 'Your commit',
        useOurs: 'Use theirs',
        useTheirs: 'Use your commit',
      },
      cherryPickSides: {
        ours: 'Current branch',
        theirs: 'Picked commit',
        useOurs: 'Use current',
        useTheirs: 'Use picked',
      },
      revertSides: {
        ours: 'Current branch',
        theirs: 'The revert',
        useOurs: 'Use current',
        useTheirs: 'Use the revert',
      },
      stashSides: {
        ours: 'Pulled version',
        theirs: 'Your stashed changes',
        useOurs: 'Use pulled',
        useTheirs: 'Use stashed',
      },
    },
    // src/renderer/src/utils/gitStatusAppearance.ts
    gitStatusAppearance: {
      unknown: 'Unknown',
      missing: 'Missing',
      prunable: 'Prunable',
      locked: 'Locked',
      ready: 'Ready',
    },
    // src/renderer/src/utils/highlight.ts
    highlight: {
      red: 'Red',
      orange: 'Orange',
      amber: 'Amber',
      green: 'Green',
      blue: 'Blue',
      purple: 'Purple',
      pink: 'Pink',
    },
    // src/renderer/src/utils/imageFileTransfer.ts
    imageFileTransfer: {
      couldnTRead: (name: unknown) => `Couldn't read ${name}.`,
      couldnTAttach: (name: unknown, reason: unknown) => `Couldn't attach ${name}: ${reason}`,
      couldNotRead: (name: string) => `Could not read ${name || 'the image'}.`,
      hasNoPathOnDisk: (name: string | undefined) =>
        `${name ? name : 'That file'} has no path on disk, so it cannot be added to the message.`,
      couldnTAttachNoLongerExists: (name: string) => `Couldn't attach ${name}: the file no longer exists.`,
      couldnTAttachCouldNotBeRead: (name: string) => `Couldn't attach ${name}: it could not be read.`,
    },
    // src/renderer/src/utils/markdown.tsx
    markdown: {
      note: 'Note',
      tip: 'Tip',
      important: 'Important',
      warning: 'Warning',
      caution: 'Caution',
      copyTable: 'Copy table',
      copyTableAs: 'Copy table as',
      copyAs: 'Copy as',
      copyAsMarkdown: 'Copy as Markdown',
      copyAsCSV: 'Copy as CSV',
      copyForASpreadsheetTSV: 'Copy for a spreadsheet (TSV)',
      image: (alt: string) => (alt ? `Image: ${alt}` : 'Image'),
    },
    // src/renderer/src/utils/logEntries.ts
    logEntries: {
      error: 'Error',
      warning: 'Warning',
      info: 'Info',
      openTheLog: 'Open the log',
      copiedExtension: (name: string) => `Extension: ${name}`,
      copiedChat: (name: string) => `Chat: ${name}`,
      copiedAgent: (id: string) => `Agent: ${id}`,
      copiedSession: (id: string) => `Session: ${id}`,
      copiedLogFile: (path: string) => `Log: ${path}`,
      sourceAgents: 'Agents',
      sourceAccount: 'Account',
      sourceAgentClis: 'Agent CLIs',
      sourceFiles: 'Files',
      sourcePlugins: 'Plugins',
      sourceModels: 'Models',
      sourceExtension: 'Extension',
      sourceTerminal: 'Terminal',
      sourceUpdates: 'Updates',
      sourceChats: 'Chats',
    },
    // src/renderer/src/utils/notificationActions.ts
    notificationActions: {
      open: 'Open',
      openTheChat: 'Open the chat',
    },
    // src/renderer/src/utils/projectColor.ts
    projectColor: {
      red: 'Red',
      orange: 'Orange',
      yellow: 'Yellow',
      green: 'Green',
      cyan: 'Cyan',
      blue: 'Blue',
      violet: 'Violet',
      pink: 'Pink',
    },
    // src/renderer/src/utils/railBadges.ts
    railBadges: {
      n1ChatWantsYou: '1 chat wants you',
      chatsWantYou: (count: unknown) => `${count} chats want you`,
      n1NewInExtensions: '1 new in Extensions',
      newInExtensions: (count: unknown) => `${count} new in Extensions`,
      waitingOnYou: (count: number) => `${count} waiting on you`,
      newCount: (count: number) => `${count} new`,
    },
    // src/renderer/src/utils/scheduledAgentsPause.ts
    scheduledAgentsPause: {
      for1Hour: 'For 1 hour',
      untilTomorrowMorning: 'Until tomorrow morning',
      untilIResumeThem: 'Until I resume them',
      notPaused: 'Not paused',
      notResumed: 'Not resumed',
      schedulePaused: 'Schedule paused',
      scheduleResumed: 'Schedule resumed',
      nextRun: (whenWords: unknown) => `Next run ${whenWords}.`,
      runsAgainOnceScheduledAgents: 'Runs again once scheduled agents are unpaused.',
      scheduledAgentsResumed: 'Scheduled agents resumed',
      notResumed2: (join: unknown) => `Not resumed: ${join}`,
      scheduledAgentsPaused: 'Scheduled agents paused',
      scheduledAgentsPausedUntil: (when: string) => `Scheduled agents paused until ${when}`,
      hereAndOn: (machines: string) => `Here and on ${machines}.`,
      notPausedThere: (here: string, missed: string) =>
        `${here ? `${here} ` : ''}Not paused: ${missed} Its schedules keep running there.`,
      listedAnd: (first: string, last: string | undefined) => `${first} and ${last}`,
    },
    // src/renderer/src/utils/settingsUpdateBadges.ts
    settingsUpdateBadges: {
      agents: (cliDetail: unknown) => `Agents: ${cliDetail}`,
      agents2: (detail: unknown) => `Agents: ${detail}`,
      general: (detail: unknown) => `General: ${detail}`,
      cliUpdatesAvailable: (count: number) =>
        `${count} ${count === 1 ? 'CLI update available' : 'CLI updates available'}`,
      updateReadyToInstall: 'Update ready to install',
      updateAvailable: 'Update available',
      updatesAvailable: (count: number) => `${count} ${count === 1 ? 'update available' : 'updates available'}`,
    },
    // src/renderer/src/utils/settledChatDeletion.ts
    settledChatDeletion: {
      delete: (title: unknown) => `Delete “${title}”?`,
      delete2: 'Delete',
      deleteSettledChats: (length: unknown) => `Delete ${length} settled chats?`,
      deleteChats: (length: unknown) => `Delete ${length} chats`,
      wasNotDeleted: (titleOf: unknown) => `“${titleOf}” was not deleted`,
      chatsWereNotDeleted: (length: unknown) => `${length} chats were not deleted`,
      deleted: (titleOf: unknown) => `Deleted “${titleOf}”`,
      deletedChats: (length: unknown) => `Deleted ${length} chats`,
      andMore: (listed: string, more: number) => `${listed} and ${more} more`,
      itHasUncommittedChanges: (count: number) =>
        `it has ${count} ${count === 1 ? 'uncommitted change' : 'uncommitted changes'}`,
      anotherChatWorksInIt: 'another chat works in it',
      buildDogDidNotMakeIt: 'BuildDog did not make it',
      itIsOnAnotherMachine: 'it is on another machine',
      itsStatusCouldNotBeRead: 'its status could not be read',
      worktreeIsKept: (name: string, reason: string, changes: boolean, pooled: boolean) =>
        `Its worktree ${name} is kept: ${reason}.${
          changes
            ? pooled
              ? ' The pool holds it for you in Settings ▸ Worktrees, to commit or discard them.'
              : ' Commit or discard them, then remove it in Settings ▸ Worktrees.'
            : ''
        }`,
      worktreeIsRemoved: (name: string, pooled: boolean, branch: string | null, unpushedCommits: number | null) =>
        `Its worktree ${name} ${pooled ? 'goes back to the worktree pool' : 'is removed'}.${
          branch ? ` The branch ${branch} is kept.` : ''
        }${
          unpushedCommits && branch
            ? ` Its ${unpushedCommits} ${unpushedCommits === 1 ? 'commit' : 'commits'} that ${unpushedCommits === 1 ? "isn't" : "aren't"} pushed stay${unpushedCommits === 1 ? 's' : ''} on that branch.`
            : ''
        }`,
      otherChatsCanTBeDeleted: (count: number) =>
        `${count} ${count === 1 ? 'other chat' : 'other chats'} can't be deleted now and ${count === 1 ? 'is' : 'are'} left as ${count === 1 ? 'it is' : 'they are'}.`,
      itsHistoryIsDeletedForGood: "Its history is deleted for good. A deleted chat can't be brought back.",
      theirHistoryIsDeletedForGood: "Their history is deleted for good. Deleted chats can't be brought back.",
      worktreesAreRemoved: (count: number, unpushed: number) =>
        `${count} ${count === 1 ? 'worktree' : 'worktrees'} ${count === 1 ? 'is' : 'are'} removed or ${count === 1 ? 'goes' : 'go'} back to the pool, and ${count === 1 ? 'its branch is' : 'their branches are'} kept.${
          unpushed > 0
            ? ` ${unpushed} ${unpushed === 1 ? 'commit' : 'commits'} that ${unpushed === 1 ? "isn't" : "aren't"} pushed stay${unpushed === 1 ? 's' : ''} on ${count === 1 ? 'that branch' : 'those branches'}.`
            : ''
        }`,
      kept: (listed: string) => `Kept: ${listed}.`,
      wasKept: (name: string, detail: string | undefined) =>
        `${name} was kept${detail ? `: ${detail.replace(/\.$/, '')}` : ''}.`,
      otherChatsWereDeleted: (count: number) =>
        `${count} ${count === 1 ? 'other chat' : 'other chats'} ${count === 1 ? 'was' : 'were'} deleted.`,
    },
    // src/renderer/src/utils/skillInvocation.ts
    skillInvocation: {
      unableToInstallTheSkill: 'Unable to install the skill.',
    },
    // src/renderer/src/utils/terminalDrop.ts
    terminalDrop: {
      noCommitHashWasDropped: 'No commit hash was dropped.',
      terminalSessionIsNoLonger: 'Terminal session is no longer running.',
      noSkillWasDropped: 'No skill was dropped.',
      dropSkillsIntoATerminal: 'Drop skills into a terminal from the same workspace.',
      skillsGoToAnAgent: 'Skills go to an agent, not a plain terminal.',
      couldNotReadThisAgent: 'Could not read this agent’s skills.',
      thisAgentDoesNotRead: 'This agent does not read skills.',
      thatDropCarriedNoFile: 'No file was found in what you dropped.',
      dropFilesIntoATerminal: 'Drop files into a terminal from the same workspace.',
      noValidFilePathWas: 'No valid file path was available to drop.',
    },
    // src/renderer/src/utils/terminalLinkActions.ts
    terminalLinkActions: {
      openInBrowser: 'Open in browser',
      copyLink: 'Copy link',
      revealInFiles: 'Reveal in Files',
      copyPath: 'Copy path',
      openInEditor: 'Open in editor',
      openInPopOutWindow: 'Open in pop-out window',
      openInBacklog: 'Open in Backlog',
    },
    // src/renderer/src/utils/undeliveredPrompt.ts
    undeliveredPrompt: {
      didNotGetYourFirst: (who: unknown) => `${who} did not get your first message`,
      copyMessageGetsItBack: (reasonSentence: unknown) => `${reasonSentence} Copy message gets it back.`,
      yourMessageIsKeptInItsChat: 'Your message is kept in its chat, ready to copy.',
      yourMessageIsKeptInTheLog: 'Your message is kept in Settings ▸ Log, ready to copy.',
      exitedBeforeItWasReady: (cliName: unknown) => `${cliName} exited before it was ready; nothing was typed.`,
      didntShowItsMessageBox: (cliName: unknown) =>
        `${cliName} didn't show its message box in time; nothing was typed.`,
      theTerminalStoppedTakingInput: (cliName: unknown) =>
        `The terminal stopped taking input; nothing reached ${cliName}.`,
      theAgent: 'The agent',
    },
    // src/renderer/src/utils/useSkillInAgent.ts
    useSkillInAgent: {
      theAgentTerminalDidNot: 'Could not run this skill in the agent terminal.',
      installedFor: (names: unknown) => `Installed for ${names}`,
      thatCLI: 'That CLI',
      thoseCLIs: 'Those CLIs',
      isReadyMayNeedA: (skillName: unknown, value: unknown) => `${skillName} is ready. ${value} may need a restart.`,
      openAFolderInThis: 'Open a folder in this workspace before using a skill in an agent.',
      thisSkillIsMissingFrom: 'This skill is missing from the workspace inventory.',
      noRunningAgents: 'No running agents',
      thatAgentIsNoLonger: 'That agent is no longer running. Pick another.',
    },
    // src/renderer/src/utils/workspaceSnooze.ts
    workspaceSnooze: {
      in1Hour: 'In 1 hour',
      in3Hours: 'In 3 hours',
      thisEvening: 'This evening',
      tomorrow: 'Tomorrow',
      nextWeek: 'Next week',
    },
    // src/renderer/src/utils/backlogTriage.ts
    backlogTriage: {
      difficultyWords: {
        xs: 'Extra small',
        s: 'Small',
        m: 'Medium',
        l: 'Large',
        xl: 'Extra large',
      },
      criticalityLabels: {
        low: 'Low',
        normal: 'Normal',
        high: 'High',
        critical: 'Critical',
      },
      riskLabels: {
        low: 'Low',
        normal: 'Normal',
        high: 'High',
      },
      typeLabels: {
        epic: 'Epic',
        feature: 'Feature',
        bug: 'Bug',
        mockup: 'Mockup',
        spike: 'Spike',
      },
    },
    // src/renderer/src/utils/backlogLinks.ts
    backlogLinks: {
      statusWords: {
        pending: 'Not started',
        active: 'Active',
        completed: 'Completed',
        canceled: 'Canceled',
        failed: 'Failed',
        unknown: 'Unavailable',
      },
      noEnabledProviderFor: (kind: string) => `No enabled provider for ${kind}.`,
      couldNotPersistBacklogLinkStatus: 'Could not persist Backlog link status.',
    },
    // src/renderer/src/utils/folderRoles.ts
    folderRoles: {
      roleLabels: {
        sources: 'Sources root',
        'test-sources': 'Test sources root',
        resources: 'Resources root',
        'test-resources': 'Test resources root',
        generated: 'Generated sources root',
        excluded: 'Excluded',
      },
    },
    // src/renderer/src/utils/markdownClipboardHtml.tsx
    markdownClipboardHtml: {
      alertTitles: {
        note: 'Note',
        tip: 'Tip',
        important: 'Important',
        warning: 'Warning',
        caution: 'Caution',
      },
    },
    // src/renderer/src/utils/relativeTime.ts
    relativeTime: {
      minutes: (minutes: number) => `${minutes}m`,
      hours: (hours: number) => `${hours}h`,
      days: (days: number) => `${days}d`,
      months: (months: number) => `${months}mo`,
      years: (years: number) => `${years}y`,
      justNow: 'just now',
      ago: (short: string) => `${short} ago`,
    },
    // src/renderer/src/utils/xtermOutputQueue.ts
    xtermOutputQueue: {
      terminalOutputThrottled: '[Terminal output throttled to keep the UI responsive]',
    },
    // src/renderer/src/utils/newChatWorktree.ts
    newChatWorktree: {
      worktreeNeedsAProject: 'Worktree needs a project',
      chooseAProjectFolderBefore: 'Choose a project folder before starting a chat on a worktree.',
      worktreeNeedsAGitRepository: 'Worktree needs a git repository',
      thisProjectIsNotA: 'This project is not a git repository, so a worktree cannot be created.',
      worktreeNameInvalid: 'Worktree name invalid',
      doesNotReduceToA: (name: unknown) => `"${name}" does not reduce to a usable worktree name.`,
      worktreeFailed: 'Worktree failed',
      buildDogClosedBeforeThisChats: 'BuildDog closed before this chat’s worktree was made.',
    },
    // src/renderer/src/utils/recentlyClosedTabs.ts
    recentlyClosedTabs: {
      terminal: 'Terminal',
    },
    // src/renderer/src/utils/revealLabel.ts
    revealLabel: {
      revealInFinder: 'Reveal in Finder',
      showInExplorer: 'Show in Explorer',
      showInFileManager: 'Show in file manager',
    },
    // src/renderer/src/utils/terminalFileLinks.ts
    terminalFileLinks: {
      couldNotOpenTerminalFile: 'Could not open terminal file link.',
    },
    // src/renderer/src/utils/terminalOscLinks.ts
    terminalOscLinks: {
      couldNotOpenTerminalLink: 'Could not open terminal link.',
    },
  },
  web: {
    canvas: {
      // src/renderer/src/web/canvas/webCanvasToolset.ts
      webCanvasToolset: {
        canvas: 'Canvas',
      },
      // src/renderer/src/web/canvas/frameWorkerTransport.ts
      frameWorkerTransport: {
        theCanvasWorkerDidNot: 'The canvas worker did not report ready.',
        theCanvasWorkerDocumentDid: 'The canvas worker document did not load.',
        theCanvasWorkerFrameIs: 'The canvas worker frame is gone.',
      },
      // src/renderer/src/web/canvas/startWebCanvas.ts
      startWebCanvas: {
        buildDogWeb: 'BuildDog web',
      },
      // src/renderer/src/web/canvas/webCanvasPane.ts
      webCanvasPane: {
        theCanvasIsNotAvailable:
          'The canvas is not available in this browser tab: BuildDog did not start it for this session.',
        thisCallNamedNoWorkspace: 'This call named no workspace.',
        startingAChatFromA: 'Starting a chat from a board is not available in a browser tab yet. Use the desktop app.',
        exportingABoardToA: 'Exporting a board to a folder is not available in a browser tab yet.',
        aBrowserCannotShowA: 'A browser cannot show a file on the server in a file manager.',
      },
      // src/renderer/src/web/canvas/webCanvasTools.ts
      webCanvasTools: {
        aBrowserTabListsThe:
          'A browser tab lists the boards of the projects this server still has. Boards left by a removed project are listed in the desktop app.',
      },
    },
    // src/renderer/src/web/createWebApi.ts
    createWebApi: {
      thatLinkIsNotA: 'That link is not a web address.',
      aBrowserTabDoesNot: (protocol: unknown) => `A browser tab does not open ${protocol} links.`,
      theBrowserDidNotCopy: 'The browser did not copy the text.',
    },
    embed: {
      // src/renderer/src/web/embed/embedMain.tsx
      embedMain: {
        waitingForThisConversationS: 'Waiting for the conversation to connect…',
        openingTheConversation: 'Opening the conversation…',
        buildDogCouldNotBeReached: 'BuildDog could not be reached.',
      },
      // src/renderer/src/web/embed/EmbeddedConversation.tsx
      embeddedConversation: {
        thisViewIsReadOnly: 'This view is read-only.',
        thisConversationHasNoMessages: 'This conversation has no messages yet.',
        conversation: 'Conversation',
        agent: 'Agent',
      },
      // src/renderer/src/web/embed/embedClient.ts
      embedClient: {
        buildDogCouldNotBeReached: 'BuildDog could not be reached.',
        thisConversationIsNoLonger: 'This conversation is no longer shared.',
        embeddedConversation: 'Embedded conversation',
      },
    },
    // src/renderer/src/web/FolderBrowserDialog.tsx
    folderBrowserDialog: {
      chooseAFolder: 'Choose a folder',
      folderPath: 'Folder path',
      folders: 'Folders',
      gitRepository: 'Git repository',
      probablyNotAProject: 'Probably not a project',
      noFoldersHere: 'No folders here.',
      showingTheFirst1000: 'Showing the first 1,000 folders. Type a path to go further.',
      showHiddenFolders: 'Show hidden folders',
      cancel: 'Cancel',
      chooseThisFolder: 'Choose this folder',
    },
    // src/renderer/src/web/webBuildWatch.ts
    webBuildWatch: {
      studioWasUpdated: 'BuildDog was updated',
      later: 'Later',
      reload: 'Reload',
    },
    // src/renderer/src/web/webUploads.ts
    webUploads: {
      couldNotBeUploadedNoAnswer: (name: string) =>
        `${name || 'That file'} could not be uploaded: BuildDog did not answer.`,
      couldNotBeUploaded: (name: string) => `${name || 'That file'} could not be uploaded.`,
    },
    pair: {
      // src/renderer/src/web/pair/pairPage.ts
      pairPage: {
        waitingForBuildDogToLet: 'Waiting for BuildDog to let this browser in…',
        pairedOpeningBuildDog: 'Paired. Opening BuildDog…',
        buildDogDeclinedThisBrowser: 'BuildDog declined this browser.',
        theRequestExpiredAskAgain: 'The request expired. Ask again.',
        buildDogDidNotTakeThe: 'BuildDog did not take the request.',
        buildDogCouldNotBeReached: 'BuildDog could not be reached from this browser.',
        thisBrowserIsNotPaired: 'This browser is not paired with BuildDog yet.',
        pairingThisBrowser: 'Pairing this browser…',
        thisPairingLinkWasUsed: 'This pairing link was used or has expired.',
        buildDogCouldNotBeReached2: 'BuildDog could not be reached from this browser. Check that it is still running.',
      },
    },
    // src/renderer/src/web/unsupported.ts
    unsupported: {
      isNotAvailableInA: (channel: unknown) => `${channel} is not available in a browser.`,
    },
  },
  workspace: {
    // src/renderer/src/components/workspace/AccountSurfaces.tsx
    accountSurfaces: {
      n1PairRequest: '1 pair request',
      pairRequests: (requestCount: unknown) => `${requestCount} pair requests`,
      // The Sessions row's meta: what runs, and apart from it what failed.
      sessionsMeta: (running: number, failed: number) =>
        [running > 0 ? `${running} running` : null, failed > 0 ? `${failed} failed` : null].filter(Boolean).join(' · '),
      // The avatar badge's accessible name, counting the same rows.
      sessionsBadge: (running: number, failed: number) =>
        [
          running > 0 ? (running === 1 ? '1 session running' : `${running} sessions running`) : null,
          failed > 0 ? (failed === 1 ? '1 session failed' : `${failed} sessions failed`) : null,
        ]
          .filter(Boolean)
          .join(', '),
      leftBehind: (count: number) => `${count} left behind`,
      playingSound: (count: number) => (count === 1 ? '1 playing sound' : `${count} playing sound`),
    },
    agentComposer: {
      // src/renderer/src/components/workspace/agentComposer/agentSpawnShared.tsx
      agentSpawnShared: {
        manual: 'Manual',
        asksBeforeEditsCommandsWeb: 'Asks before edits, commands, web and MCP tools',
        auto: 'Auto',
        editsTheWorkspaceFreelyCommands: 'Edits the workspace freely; commands and web ask first',
        bypassPermissions: 'Bypass permissions',
        neverAsksUseOnlyIn: 'Never asks. Use only in repos you trust',
        noFlag: 'No flag',
        usesTheCLISConfigured: 'Uses the CLI’s configured permissions',
        asksBeforeEveryEditAnd: 'Asks before every edit and command.',
        editsGoThroughCommandsAnd: 'Edits go through; commands and the rest ask.',
        skipEveryPromptTrustedRepos: 'Skip every prompt. Trusted repos only.',
        theCLIsDefaultNoPermission: 'The CLI’s default — no permission flag is passed.',
        bypass: 'Bypass',
      },
      // src/renderer/src/components/workspace/agentComposer/ComposerOptionsMenu.tsx
      composerOptionsMenu: {
        conversation: 'Conversation',
        terminalAgent: 'Terminal agent',
        terminal: 'Terminal',
        startAs: 'Start as',
        attachFiles: 'Attach files',
        skillsPluginsMCPs: 'Skills, plugins & MCPs',
        sideQuestion: 'Side question',
        schedule: 'Schedule',
        aPlainShellTakesNo: 'A plain shell takes no attachments or options.',
      },
      // src/renderer/src/components/workspace/agentComposer/ComposerPlusMenu.tsx
      composerPlusMenu: {
        options: 'Options',
      },
      // src/renderer/src/components/workspace/agentComposer/KnowledgeBaseMenu.tsx and KnowledgeBaseChip.tsx
      knowledgeBaseMenu: {
        knowledgeBase: 'Knowledge base',
        kinds: { folder: 'Folder', repository: 'GitHub repository', mcp: 'MCP server' },
        dontUse: "Don't use a knowledge base",
        recent: 'Recent',
        chooseFolder: 'Choose a folder…',
        folderOn: (machine: string) => `A folder on ${machine}`,
        repositoryPlaceholder: 'owner/name or a GitHub link',
        yourRepositories: 'Your repositories',
        readingRepositories: 'Reading your repositories…',
        findServer: 'Find a server',
        installed: 'Installed',
        noServers: (machine: string) => `No MCP servers are installed on ${machine}.`,
        addServer: 'Add an MCP server…',
        couldNotSet: "Couldn't set the knowledge base",
        chipLabel: (location: string) => `Knowledge base: ${location}`,
        thisComputer: 'this computer',
      },
      // src/renderer/src/components/workspace/agentComposer/ContainerMenu.tsx and ContainerChip.tsx
      containerMenu: {
        container: 'Container',
        whereThisChatRuns: 'Where this chat runs',
        chipLabel: (label: string, where: string) => `Container: ${label}, on ${where}`,
        onWhere: (where: string) => `on ${where}`,
        newContainer: 'New container…',
        newContainerTitle: 'New container',
        cloneFailed: (label: string) => `${label} is made, but the clone did not work`,
      },
      // src/renderer/src/components/workspace/agentComposer/enginePicker.tsx
      enginePicker: {
        engine: (cliLabel: unknown) => `Engine: ${cliLabel}`,
        engine2: (label: unknown, warn: unknown) => `Engine: ${label} — ${warn}`,
        engine3: (label: unknown) => `Engine: ${label}`,
        agentRuntime: 'Agent runtime',
        reasoningEffort: 'Reasoning effort',
        modelAndPermissions: (shortcutLabel: unknown) => `Model and permissions (${shortcutLabel})`,
      },
      // src/renderer/src/components/workspace/agentComposer/extensionIdeas.ts
      extensionIdeas: {
        pRReviewBadge: 'PR review badge',
        aCountOfThePRs: 'A count of the PRs waiting on you, in the top bar.',
        toolsForMyIssueTracker: 'Tools for my issue tracker',
        guardForAgentCommands: 'A guard for agents’ commands',
        refuseRiskyCommandsBefore: 'Refuse risky commands before an agent runs them.',
        releaseNotesKit: 'Release notes kit',
        aSkillAndAServerForReleaseNotes: 'A skill and an MCP server every agent can use for release notes.',
        letAnyAgentSearchAnd: 'Let any agent search and update your tracker.',
        releaseDashboard: 'Release dashboard',
        openPRsAndCIStatus: 'Open PRs and CI status across projects.',
        breakItDown: 'Break it down',
        splitABacklogItemInto: 'Split a Backlog item into smaller ones.',
        projectScratchpad: 'Project scratchpad',
        perProjectNotesThatPersist: 'Per-project notes that persist.',
        featureFlagSwitches: 'Feature flag switches',
        turnThisProjectsFlagsOnAndOff: 'Turn this project’s flags on and off.',
        explainThisFile: 'Explain this file',
        aChatThatWalksThrough: 'A chat that walks through any file.',
        envFileForm: 'Env file editor',
        editEnvFilesAsAForm: 'Open .env files as names and values.',
        secondOpinionReviewer: 'Second-opinion reviewer',
        reviewsWhatAnotherChatChanged: 'Reviews what another chat changed.',
        commitConventions: 'Commit conventions',
        aSettingsSectionForYour: 'A Settings section for your commit-message rules.',
        copyBranchLink: 'Copy branch link',
        aPaletteCommandThatCopies: 'A palette command that copies the branch URL.',
        topBar: 'Top bar',
        mCPTools: 'MCP tools',
        pageInExtensions: 'Page in Extensions',
        backlogAction: 'Backlog action',
        panel: 'Panel',
        agentHooks: 'Agent hooks',
        editor: 'Editor',
        filesAction: 'Files action',
        chats: 'Chats',
        settings: 'Settings',
        command: 'Command',
        skillsAndMCP: 'Skills and MCP',
      },
      // src/renderer/src/components/workspace/agentComposer/ExtensionNameChip.tsx
      extensionNameChip: {
        namedAfterItsFolder: 'Named after its folder',
        extensionIdAndFolderName: 'Extension id and folder name',
        extensionName: 'Extension name',
        madeInChooseAnotherFolder: (folder: unknown) => `Made in ${folder} · Choose another folder`,
        inExtensions: 'in Extensions',
        newFolderChooseYourOwn: (value: unknown) => `New folder ${value} · Choose your own`,
        notChosen: 'not chosen',
        extensionFolder: (value: unknown) => `Extension folder: ${value}`,
        makeItInANew: 'Make it in a new folder instead',
        chooseAFolder: 'Choose a folder',
      },
      // src/renderer/src/components/workspace/agentComposer/MachineScopePicker.tsx
      machineScopePicker: {
        machine: 'Machine',
        machineThisChatRunsOn: 'Machine this chat runs on',
        thisDevice: 'This device',
        askingWhatItHolds: 'Asking what it holds…',
        hasTheProject: (projectName: string | null | undefined, folderPath: string | null | undefined) =>
          `Has ${projectName ?? 'the project'}${folderPath ? ` at ${folderPath}` : ''}`,
      },
      // src/renderer/src/components/workspace/agentComposer/newChatMachines.ts
      newChatMachines: {
        isOffline: (machine: unknown) => `${machine} is offline.`,
        refusedThisComputer: (machine: unknown) =>
          `${machine} refused this computer. Set it up again in Settings ▸ Machines.`,
        noCopyOn: (project: unknown, machine: unknown) => `No copy of ${project} on ${machine}.`,
        typeTheFullPath: (machine: unknown, example: unknown) =>
          `Type the folder's full path on ${machine}, such as ${example}.`,
        wSLCannotOpenAFolder: (distro: unknown, folderDistro: unknown) =>
          `WSL: ${distro} cannot open a folder inside ${folderDistro}.`,
      },
      // src/renderer/src/components/workspace/agentComposer/NewAgentPanel.tsx
      newAgentPanel: {
        onlyAConversationCanRunOnASchedule: 'Only a conversation can run on a schedule',
        thatMachineIsOffline: 'That machine is offline.',
        couldNotReadThisAgent: 'Could not read this agent’s launch command.',
        chooseAProject: 'Choose a project',
        schedulesOnRunInA: (machineName: unknown) => `Schedules on ${machineName} run in a project.`,
        notScheduled: 'Not scheduled',
        schedulesOnCanTTake: (machineName: unknown) =>
          `Schedules on ${machineName} can’t take attachments. Remove them.`,
        sayWhatItShouldDo: 'Say what it should do',
        eachRunStartsFromThis: 'Each run starts from this prompt.',
        pickATimeAhead: 'Pick a time ahead',
        thatTimeHasAlreadyPassed: 'That time has already passed.',
        notSaved: 'Not saved',
        aScheduledAgentStartsIts: 'A scheduled agent starts its chats in a project.',
        started: 'Started',
        didNotRun: 'Did not run',
        itsChatIsFirstUnder: 'Its chat is first under Recent runs, below.',
        schedulePaused: 'Schedule paused',
        scheduleResumed: 'Schedule resumed',
        notPaused: 'Not paused',
        notResumed: 'Not resumed',
        whichFolder: 'Which folder?',
        thatChatCannotTravelYet: "Attached files aren't supported on remote machines",
        removeTheAttachedFilesOr: 'Remove the attached files, or start this chat on this device.',
        chatNotStartedIn: (machineName: unknown) => `No chat started in ${machineName}`,
        aChatThereStartsOnItsServer:
          "Can't reach that distribution's BuildDog server from this window. Start it from the main window, or pick a terminal agent.",
        removeTheAttachedSkillsOr: 'Remove the attached skills, or start it on This PC.',
        aScheduleInWslRunsThere: (machineName: unknown) =>
          `Scheduled chats aren't supported in ${machineName} yet. Schedule on This PC, or start it now.`,
        runsInAFolderOf: (renderKeybinding: unknown) => `Runs in a folder of its own · ${renderKeybinding}`,
        runsInAFolderOf2: 'Runs in a folder of its own',
        orStartWithoutAProject: 'or start without a project',
        cancel: 'Cancel',
        whatShouldYourExtensionDo: 'What should your extension do?',
        noAgentCLIOnThis: 'No agent CLI on this machine can run as a chat.',
        noAgentCLIIsInstalled: 'No agent CLI is installed on this machine.',
        installOneThatCanRun: 'Install one that can run as a chat.',
        installOneToStartAn: 'Install one to start an agent here.',
        whatThisAgentShouldDo: 'What this agent should do',
        startAsAConversationInstead: (toLowerCase: unknown) => `Start as a conversation instead of ${toLowerCase}`,
        extension: 'Extension',
        startAPlainChatInstead: 'Start a plain chat instead',
        removeSkill: (name: unknown) => `Remove skill ${name}`,
        removeMCPServer: (name: unknown) => `Remove MCP server ${name}`,
        missedRunsWonTBe: 'Missed runs won’t be made up',
        stopsFutureRunsARunning: 'Stops future runs; a running one carries on',
        runNow: 'Run now',
        saveThePromptScheduleAnd: 'Save the prompt, schedule and settings',
        startsAChatOnce: (cliLabel: unknown, sendTimeWords: unknown) =>
          `Starts a ${cliLabel} chat once, ${sendTimeWords}`,
        startsAChatOnEach: (cliLabel: unknown) => `Starts a ${cliLabel} chat on each run`,
        openTerminal: 'Open terminal',
        startAgent: 'Start agent',
        extensionIdeas: 'Extension ideas',
        startFromAnIdea: 'Start from an idea',
        thingsToTry: 'Things to try',
        alreadyExistsOnThisMachine: (name: string) => `${name} already exists on this machine and will be used.`,
        project: 'Project',
        resume: 'Resume',
        pause: 'Pause',
        save: 'Save',
        schedule: 'Schedule',
        showFewer: 'Show fewer',
        showAll: (count: unknown) => `Show all ${count}`,
        onSlowFromRunOn: (drive: string, distro: string) =>
          `On ${drive}: — slow from ${distro}. Run on This PC for full speed.`,
        inSlowFromWindowsRun: (folderDistro: unknown) =>
          `In ${folderDistro} — slow from Windows. Run on WSL: ${folderDistro} for full speed.`,
        couldNotAttachThatImage: 'Could not attach that image.',
        nameTheFolderWithLetters: 'Name the folder with letters or digits: the extension takes its name from it.',
        alreadyHasFilesInIt: (folderName: unknown) =>
          `${folderName} already has files in it. Choose an empty folder, or make a new one in the dialog.`,
        theExtensionsFolderAlreadyHas: (extensionName: unknown) =>
          `The extensions folder already has a ${extensionName} folder. Choose another name.`,
        thatFolderIsNotThere: 'That folder is not there any more. Choose another.',
        couldNotBringThatPrompt: 'Could not bring that prompt back.',
        whatEachRunShouldDo: 'What each run should do…',
        describeTheExtension: 'Describe the extension…',
        describeTheTaskItRuns: 'Describe the task. It runs in a terminal you can take over.',
        describeTheTask: 'Describe the task…',
        startsItAndKeepsNew: (launchInBackgroundLabel: unknown) =>
          `${launchInBackgroundLabel} starts it and keeps New chat open for the next one`,
        opensAShellInThis: 'Opens a shell in this folder',
        startsAsAChat: (cliLabel: unknown) => `Starts ${cliLabel} as a chat`,
        readingThisAgentsLaunchCommand: 'Reading this agent’s launch command…',
        anExtensionNamedIsAlreadyInstalled: (extensionName: string, folderPicked: boolean) =>
          `An extension named ${extensionName} is already installed on this computer. ${
            folderPicked ? 'Choose a folder with another name.' : 'Choose another name.'
          }`,
        makesTheExtensionAndStarts: (extensionName: string, folderName: string | null, cliLabel: string) =>
          `Makes ${extensionName || 'the extension'} in ${folderName ?? 'a new folder in Extensions'} and starts ${cliLabel} there`,
      },
      // src/renderer/src/components/workspace/agentComposer/NewChatCards.tsx
      newChatCards: {
        try: 'Try',
      },
      // src/renderer/src/components/workspace/agentComposer/ProjectScopePicker.tsx
      projectScopePicker: {
        couldNotCloneTheRepository: 'Could not clone the repository.',
        cloned: (value: unknown) => `Cloned ${value}`,
        couldNotCreateTheProject: 'Could not create the project.',
        created: (label: unknown) => `Created ${label}`,
        createdAndPublishedIt: (label: unknown) => `Created ${label} and published it`,
      },
      // src/renderer/src/components/workspace/agentComposer/ProjectSourceMenu.tsx
      projectSourceMenu: {
        chooseWhereToCloneIt: 'Choose where to clone it with Change… first.',
        importFromGit: 'Import from Git',
        repository: 'Repository',
        repositoryURL: 'Repository URL',
        httpsOrOwnerRepo: 'https://… or owner/repo',
        notEncryptedCodeAndAny: 'Not encrypted: code and any sign-in are sent in the clear.',
        branch: 'Branch',
        defaultBranch: 'Default branch',
        cloneInto: 'Clone into',
        changeWhereItIsCloned: (parentDir: unknown) => `${parentDir} — change where it is cloned`,
        chooseWhereToCloneIt2: 'Choose where to clone it',
        changeWhereItIsCloned2: (parentDir: unknown) => `Change where it is cloned, now ${parentDir}`,
        openIt: 'Open it',
        cancel: 'Cancel',
        project: 'Project',
        findAProject: 'Find a project',
        searchProjects2: 'Search projects',
        noMatchingProjects: 'No matching projects.',
        noProjectsYet: 'No projects yet.',
        openAFolder: 'Open a folder…',
        newProject: 'New project',
        folderName: 'folder-name',
        cloning: 'Cloning…',
        clone: 'Clone',
        chooseAFolder: 'Choose a folder',
      },
      // src/renderer/src/components/workspace/agentComposer/RemoteProjectPicker.tsx
      remoteProjectPicker: {
        projectOn: (machineName: unknown) => `Project on ${machineName}`,
        searchProjects: 'Search projects…',
        searchProjectsOn: (machineName: unknown) => `Search projects on ${machineName}`,
        aFolderOn: (machineName: unknown) => `A folder on ${machineName}`,
        chooseAFolder: 'Choose a folder',
        chooseAProject: 'Choose a project',
        unavailable: 'Unavailable',
        loading: 'Loading…',
        noMatchingProjects: 'No matching projects.',
        noProjectsOpenThere: 'No projects open on that machine.',
        loadingProjects: 'Loading projects…',
      },
      schedule: {
        // src/renderer/src/components/workspace/agentComposer/schedule/SchedulePicker.tsx
        schedulePicker: {
          once: 'Once',
          daily: 'Daily',
          weekly: 'Weekly',
          monthly: 'Monthly',
          cron: 'Cron',
          noSuchDateSoIt: "Invalid date — this schedule won't run",
          thatTimeHasPassed: 'That time has passed',
          schedule: 'Schedule',
          changeScheduleNext: (words: unknown, value: unknown) => `Change schedule: ${words}, next ${value}`,
          changeTheSchedule: 'Change the schedule',
          next: (value: unknown) => `Next ${value}`,
          stopScheduling: 'Stop scheduling',
          theLastRunDidNot: 'The last run did not start: ',
          resume: 'Resume',
          howOften: 'How often',
          on: 'On',
          daysOfTheWeek: 'Days of the week',
          onDay: 'On day',
          daysOfTheMonth: 'Days of the month',
          at: 'At',
          time: '+ Time',
          whatThisScheduleDoes: 'What this schedule does',
          next2: 'Next ',
          keepingTheLastValidSchedule: 'Keeping the last valid schedule',
          yourTime: 'Your time · ',
          cronSchedule: 'Cron schedule',
          monday: 'Monday',
          tuesday: 'Tuesday',
          wednesday: 'Wednesday',
          thursday: 'Thursday',
          friday: 'Friday',
          saturday: 'Saturday',
          sunday: 'Sunday',
          itStartsNoRunAt: (pausedSince: string) =>
            `${pausedSince}: it starts no run at its times until you resume it. Run now still runs it.`,
          runNowStillRunsThis: (pauseWords: string) => `${pauseWords}. Run now still runs this one.`,
        },
        // src/renderer/src/components/workspace/agentComposer/schedule/ScheduleSlashPicker.tsx
        scheduleSlashPicker: {
          scheduleThisAgent: 'Schedule this agent',
          recent: 'Recent',
          sayWhenEveryWeekdayAt: 'Say when — “every weekday at 9”, “sundays 9pm”, “every 2 hours”, or cron.',
          sayWhenEveryWeekdayAt2: 'Say when — “every weekday at 9”, “daily at 9am and 1pm”, or cron.',
        },
        // src/renderer/src/components/workspace/agentComposer/schedule/ScheduledRuns.tsx
        scheduledRuns: {
          recentRuns: 'Recent runs',
          working: 'Working',
          waitingOnYou: 'Waiting on you',
        },
        // src/renderer/src/components/workspace/agentComposer/schedule/sendTime.ts
        sendTime: {
          in1Hour: 'In 1 hour',
          in3Hours: 'In 3 hours',
          in5Hours: 'In 5 hours',
          tomorrow9AM: 'Tomorrow 9 AM',
          in30Minutes: 'In 30 minutes',
          thisEvening: 'This evening',
          tomorrowMorning: 'Tomorrow morning',
          mondayMorning: 'Monday morning',
        },
        // src/renderer/src/components/workspace/agentComposer/schedule/ScheduleMenu.tsx
        scheduleMenu: {
          sendThisMessageLater: 'Send this message later',
          startThisChatLater: 'Start this chat later',
          whenMyLimitResets: 'When my limit resets',
          whenTheLimitResets: 'When the limit resets',
          recent: 'Recent',
          custom: 'Custom…',
          customTime: 'Custom time',
          dontSchedule: "Don't schedule",
          day: 'Day',
          time: 'Time',
          repeat: 'Repeat',
          once: 'Once',
          daily: 'Daily',
          weekdays: 'Weekdays',
          weekly: 'Weekly',
          schedule: 'Schedule',
          whenItRuns: 'When it runs',
          next: (value: unknown) => `Next ${value}`,
        },
        // src/renderer/src/components/workspace/agentComposer/schedule/SendTimeEditor.tsx
        sendTimeEditor: {
          quickTimes: 'Quick times',
          whenMyLimitResets: 'When my limit resets',
          on: 'On',
          day: 'Day',
          at: 'At',
          whenItSends: 'When it sends',
          thatTimeHasPassedPick: 'That time has passed — pick one ahead.',
          donTScheduleSendAs: "Don't schedule — send as usual",
          sendAt: 'Send at',
          sendsChangeTheTime: (spoken: unknown) => `Sends ${spoken}. Change the time`,
          yourTimeZone: (timezone: string) => `Your time · ${timezone}`,
          whenTheUsageLimitResets: 'When the usage limit resets',
          whenTheLimitResets: 'When the limit resets',
          whenTheLimitResets2: 'when the limit resets',
        },
        // src/renderer/src/components/workspace/agentComposer/schedule/TimeField.tsx
        timeField: {
          timeOfDay: 'Time of day',
          remove: (clock: unknown, meridiem: unknown) => `Remove ${clock} ${meridiem}`,
        },
        // src/renderer/src/components/workspace/agentComposer/schedule/scheduleEditor.ts
        scheduleEditor: {
          sun: 'Sun',
          mon: 'Mon',
          tue: 'Tue',
          wed: 'Wed',
          thu: 'Thu',
          fri: 'Fri',
          sat: 'Sat',
          jan: 'Jan',
          feb: 'Feb',
          mar: 'Mar',
          apr: 'Apr',
          may: 'May',
          jun: 'Jun',
          jul: 'Jul',
          aug: 'Aug',
          sep: 'Sep',
          oct: 'Oct',
          nov: 'Nov',
          dec: 'Dec',
          today: (clock: string) => `Today${clock}`,
          tomorrow: (clock: string) => `Tomorrow${clock}`,
        },
      },
      // src/renderer/src/components/workspace/agentComposer/SkillsAndMcpsPicker.tsx
      skillsAndMcpsPicker: {
        builtInBacklogAutomationsTerminals: 'Built-in: backlog, automations, terminals, browser',
        skills: 'Skills',
        mCPServers: 'MCP servers',
        browse: 'Browse',
        skillsAndMCPs: 'Skills and MCPs',
        show: 'Show',
        searchTheMarketplace: 'Search the marketplace…',
        searchMCPServers: 'Search MCP servers…',
        searchSkills: 'Search skills…',
        searchTheMarketplace2: 'Search the marketplace',
        searchMCPServers2: 'Search MCP servers',
        searchSkills2: 'Search skills',
        skillsAndMCPServers: 'Skills and MCP servers',
        loading: 'Loading…',
        manageExtensions: 'Manage extensions →',
        installing: 'Installing',
        adding: 'Adding',
        marketplace: 'Marketplace',
        installed: 'Installed',
        install: 'Install',
        thatDidNotWork: 'That did not work.',
        openAProjectFolderTo: 'Open a project folder to install skills.',
        openAProjectFolderTo2: 'Open a project folder to add MCP servers.',
        mCPSettingsAreUnavailable: 'MCP settings are unavailable.',
        mCPSyncIsTurnedOff: 'MCP sync is turned off in Settings; turn it on to add servers.',
        nothingWasWrittenToThe: 'Nothing was written to the workspace config for this CLI.',
        unableToAddTheMCP: 'Unable to add the MCP server.',
        skillsMCPs: 'Skills & MCPs',
        nothingMatches: (query: unknown) => `Nothing matches “${query}”`,
        noMCPServersYet: 'No MCP servers yet',
        noSkillsYet: 'No skills yet',
        tools: (count: number) => (count === 1 ? '1 tool' : `${count} tools`),
        couldntInstall: 'Couldn’t install',
        couldntAdd: 'Couldn’t add',
        couldNotListThatMachines: 'Could not list that machine’s skills.',
        theMarketplaceCouldNotBe: 'The marketplace could not be read.',
        theMarketplaceIsEmpty: 'The marketplace is empty',
        skillsInThisWorkspace: 'Skills in this workspace',
        availableToInstall: 'Available to install',
        connected: 'Connected',
        connecting: 'Connecting',
        needsSignIn: 'Needs sign-in',
        failedToConnect: 'Failed to connect',
        disabled: 'Disabled',
        signIn: 'Sign in',
        reconnect: 'Reconnect',
        enable: 'Enable',
        disable: 'Disable',
        thatMachine: 'That machine',
        finishSigningInInYourBrowser: 'Finish signing in in your browser.',
      },
      // src/renderer/src/components/workspace/agentComposer/spawnFooter.tsx
      spawnFooter: {
        permissions: 'Permissions',
      },
      // src/renderer/src/components/workspace/agentComposer/suggestionBank.ts
      suggestionBank: {
        reviewTheCodebase: 'Review the codebase',
        bugsDeadCodeAndDrift: 'Bugs, dead code, and drift between modules.',
        reviewTheLastWeekOf: 'Review the last week of commits',
        whatLandedWhatBrokeWhat: 'What landed, what broke, what is half-done.',
        auditTheUIAgainstThe: 'Audit the UI against the design system',
        driftInTokensSpacingAnd: 'Drift in tokens, spacing, and states.',
        checkTheCopyAgainstThe: 'Check the copy against the voice rules',
        oneSurfaceJudgedAgainstThe: 'One surface, judged against the voice guide.',
        findPerformanceProblems: 'Find performance problems',
        renderIPCAndStartupWith: 'Render, IPC, and startup, with the cost of each.',
        findWhatTheAppLoads: 'Find what the app loads and never uses',
        bundleWeightDeadImportsUnused: 'Bundle weight, dead imports, unused assets.',
        reviewTheAppForSecurity: 'Review the app for security holes',
        iPCFileAccessAndCredentials: 'IPC, file access, and credentials.',
        findTheUntestedPaths: 'Find the untested paths',
        whatTheTestsClaimTo: 'What the tests claim to cover vs. what runs.',
        huntFlakyTests: 'Hunt flaky tests',
        theOnesThatPassOn: 'The ones that pass on retry and hide a real race.',
        triageTheBacklog: 'Triage the backlog',
        mergeDuplicatesAndRankWhat: 'Merge duplicates and rank what comes next.',
        checkTheDocsAgainstThe: 'Check the docs against the code',
        whereTheWrittenRecordAnd: 'Where the written record and the repo disagree.',
        auditDependencies: 'Audit dependencies',
        outdatedUnusedOrDuplicatedPackages: 'Outdated, unused, or duplicated packages.',
        filesBacklogItems: 'Files backlog items',
        updatesBacklogItems: 'Updates backlog items',
      },
      // src/renderer/src/components/workspace/agentComposer/WorktreeChip.tsx
      worktreeChip: {
        runsInAWorktreeOf: 'Runs in a worktree of its own',
        runInAWorktreeOf: 'Run in a worktree of its own',
        runInAWorktree: 'Run in a worktree',
        worktreeNameLeaveEmptyTo: 'Worktree name (leave blank to auto-generate)',
        worktree: 'Worktree',
        noWorktree: 'No worktree',
        autoNamed: 'auto-named',
      },
      // src/renderer/src/components/workspace/agentComposer/composerPlaceholder.ts
      composerPlaceholder: {
        askAnythingForCommandsAnd: 'Ask anything. / for commands and skills',
      },
      // src/renderer/src/components/workspace/agentComposer/newChatDraft.ts
      newChatDraft: {
        draft: 'Draft',
        images: (count: number) => (count === 1 ? '1 image' : `${count} images`),
        files: (count: number) => (count === 1 ? '1 file' : `${count} files`),
      },
      // src/renderer/src/components/workspace/agentComposer/remoteProjects.ts
      remoteProjects: {
        aFolderThere: 'A folder there',
      },
    },
    // src/renderer/src/components/workspace/AgentRevealStrip.tsx
    agentRevealStrip: {
      wantsToShowYou: ' wants to show you',
      open: 'Open',
      dismiss: 'Dismiss',
      anAgent: 'An agent',
      filesOutsideThisWorkspace: (awaitingCount: unknown) => `${awaitingCount} files outside this workspace`,
    },
    // src/renderer/src/components/workspace/AgentTabIdentityPopover.tsx
    agentTabIdentityPopover: {
      conversation: (name: unknown) => `${name} — conversation`,
    },
    // src/renderer/src/components/workspace/AppRail.tsx
    appRail: {
      appRail: 'App rail',
      home: 'Home',
      extensions: 'Extensions',
      showSidebar: 'Show sidebar',
    },
    // src/renderer/src/components/workspace/BandActions.tsx
    bandActions: {
      view: 'View',
      panels: (label: string) => `${label} panels`,
      toggleWorkspacePanels: 'Toggle workspace panels',
    },
    // src/renderer/src/components/workspace/ChatAppToolsMenuItems.tsx
    chatAppToolsMenuItems: {
      toolsFrom: 'Tools from ',
    },
    // src/renderer/src/components/workspace/ChatExportMenuItems.tsx
    chatExportMenuItems: {
      exportChat: 'Export chat',
    },
    // src/renderer/src/components/workspace/cliInstallRoute.tsx
    cliInstallRoute: {
      installAnAgentCLI: 'Install an agent CLI',
    },
    // src/renderer/src/components/workspace/ConversationPeekCard.tsx
    conversationPeekCard: {
      agents: 'Agents',
      agentsInThisChat: 'Agents in this chat',
      openThisAgent: '. Open this agent',
      subAgentRunning: (count: number) => `${count} sub-agent${count === 1 ? '' : 's'} running`,
      subAgentRunning2: (count: number, canOpen: boolean) =>
        `${count} sub-agent${count === 1 ? '' : 's'} running${canOpen ? '. Open the agent that started them' : ''}`,
      pullRequests: 'Pull requests',
      pullRequestsFromThisChat: 'Pull requests from this chat',
      servers: 'Servers',
      localServersInThisChat: 'Local servers in this chat',
      localServer: (title: string, address: string, state: string, canOpen: boolean) =>
        `Local server ${title}, ${address}, ${state}${canOpen ? '. Open it' : ''}`,
      machine: 'Machine',
      branch: 'Branch',
      model: 'Model',
      context: 'Context',
      ofContextUsed: (percentage: unknown) => `${percentage}% of context used`,
      defaultModel: 'Default model',
    },
    // src/renderer/src/components/workspace/ConversationPeekPopover.tsx
    conversationPeekPopover: {
      conversation: (name: unknown) => `${name} — conversation`,
    },
    // src/renderer/src/components/workspace/conversationPeekRow.ts
    conversationPeekRow: {
      parked: 'Parked',
      working: 'Working',
      failed: 'Failed',
      exited: 'Exited',
      paused: 'Paused',
      idle: (idleFor: unknown) => `Idle · ${idleFor}`,
      idle2: 'Idle',
      waiting: 'Waiting',
      needsApproval: 'Needs approval',
      askedAQuestion: 'Asked a question',
    },
    // src/renderer/src/components/workspace/useExtensionsBadges.ts
    useExtensionsBadges: {
      plugins: 'Plugins',
      skills: 'Skills',
    },
    // src/renderer/src/components/workspace/extensionDoorRows.ts
    extensionDoorRows: {
      design: 'Design',
      designSummary: 'Design systems, rendered from disk',
      backlog: 'Backlog',
      backlogSummary: 'What is planned for this project',
    },
    globalSurface: {
      design: {
        // src/renderer/src/components/workspace/globalSurface/design/DesignCanvas.tsx
        designCanvas: {
          contents: (name: unknown) => `${name} contents`,
          someAssetsWereTooLarge: 'Some assets were too large to preview',
          thisSystemDeclaresNothingTo: 'This system declares nothing to show yet.',
          noPreviewInThisComponent: 'No preview in this component',
          showingOf: (value: unknown, to: unknown, total: unknown) => `Showing ${value}–${to} of ${total}`,
          in: (noun: unknown, systemName: unknown) => `${noun} in ${systemName}`,
          glyphs: (mode: unknown) => `Glyphs — ${mode}`,
          size: 'Size',
          weight: 'Weight',
          lineHeight: 'Line height',
          tracking: 'Tracking',
          space: 'Space',
          radius: 'Radius',
          shadow: 'Shadow',
          tokensCouldNotBeRead: (count: number) => `${count} token${count === 1 ? '' : 's'} could not be read`,
          referencesCouldNotBeLoaded: (count: number) =>
            `${count} reference${count === 1 ? '' : 's'} could not be loaded`,
          declaredButNotOnDiskList: (count: number, missing: string) => `${count} declared but not on disk: ${missing}`,
          colour: 'Colour',
          type: 'Type',
          spacing: 'Spacing',
          components: 'Components',
          patterns: 'Patterns',
          glyphs2: 'Glyphs',
        },
        // src/renderer/src/components/workspace/globalSurface/design/DesignGlobalSurface.tsx
        designGlobalSurface: {
          chooseAProject: 'Choose a project',
          projectThisDoorIsShowing: 'Selected project',
          design: 'Design',
          pointAtAFolder: 'Point at a folder',
          reveal: 'Reveal',
          thatFolderIsNotA: 'That folder is not a design system.',
          pointAtTheFolderThat: 'Point at the folder that holds design-system.json.',
          chooseAnotherFolder: 'Choose another folder',
          readingYourDesignSystems: 'Reading your design systems…',
          couldnTReadYourDesign: 'Couldn’t read your design system library.',
          noDesignSystemsYet: 'No design systems yet',
          cloneADesignSystemS: 'Clone a design system’s Git repo, then point at its folder to see it here.',
          selectADesignSystemTo: 'Select a design system to see it.',
          readItAgain: 'Read it again',
          rePoint: 'Change folder…',
          forget: 'Forget',
          reading: (path: unknown) => `Reading ${path}…`,
          reloading: 'Reloading…',
          reload: 'Reload',
          seededFrom: (name: unknown) => `Seeded from ${name}.`,
          aNewDesignSystem: 'A new design system.',
          couldNotCreateTheDesign: 'Could not create the design system.',
          emptySystem: 'Empty system',
          thatFolderIsNoLonger: 'That folder is no longer there.',
          thisDesignSystemsManifestCould: 'This design system’s manifest could not be read.',
          thisFolderCouldNotBe: 'This folder could not be opened.',
          aDesignSystemIsA: 'A design system is a folder holding design-system.json.',
          checkTheFoldersPermissionsOr: 'Check the folder’s permissions, or forget it.',
        },
        // src/renderer/src/components/workspace/globalSurface/design/DesignRail.tsx
        designRail: {
          new: (title: unknown, stateLine: unknown, newCount: unknown) => `${title} — ${stateLine} · ${newCount} new`,
          status: 'Status',
          designSystems: 'Design systems',
          newDesignSystem: 'New design system',
          searchDesignSystems: 'Search design systems…',
          searchYourDesignSystems: 'Search your design systems',
          filterDesignSystems: 'Filter design systems',
          new2: (newCount: unknown) => `${newCount} new`,
        },
        // src/renderer/src/components/workspace/globalSurface/design/designRailState.ts
        designRailState: {
          all: 'All',
          readable: 'Readable',
          needsAttention: 'Needs attention',
          inThisProject: 'In this project',
          library: 'Library',
          reading: 'Reading…',
          folderNotFound: (path: string) => `Folder not found · ${path}`,
          noDesignSystemJson: (path: string) => `No design-system.json · ${path}`,
          manifestCouldNotBeRead: (path: string) => `Manifest could not be read · ${path}`,
          folderCouldNotBeRead: (path: string) => `Folder could not be read · ${path}`,
        },
        // src/renderer/src/components/workspace/globalSurface/design/NewDesignSystemScreen.tsx
        newDesignSystemScreen: {
          chooseAnotherFolder: 'Choose another folder',
          startFrom: (name: unknown) => `Start from ${name}`,
          startFromAnEmptySystem: 'Start from an empty system',
          specimen: (name: unknown) => `${name} specimen`,
          creating: 'Creating…',
          emptySystem: 'Empty system',
        },
      },
      extensions: {
        catalogue: {
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/catalogueSearch.ts
          catalogueSearch: {
            installed: 'Installed',
            searchedAllSourcesFor: (sourceCount: number, query: string) =>
              `Searched all ${sourceCount} ${sourceCount === 1 ? 'source' : 'sources'} for “${query}”`,
            searchedSomeSourcesFor: (searched: number, sourceCount: number, query: string) =>
              `Searched ${searched} of ${sourceCount} sources for “${query}”`,
            notYetRead: (count: number, names: string) =>
              `${count} ${count === 1 ? 'source' : 'sources'} not yet read: ${names}. Open a source's tab to read it.`,
            stillBeingRead: (count: number, names: string) =>
              `${count} ${count === 1 ? 'source' : 'sources'} still being read: ${names}.`,
            couldNotBeRead: (count: number, names: string) =>
              `${count} ${count === 1 ? 'source' : 'sources'} could not be read: ${names}.`,
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/CatalogueSurface.tsx
          catalogueSurface: {
            extensionsToShow: 'Extensions to show',
            plugins: 'Plugins',
            skills: 'Skills',
            viewAllIn: (length: unknown, label: unknown) => `View all ${length} in ${label}`,
            viewAll: 'View all',
            searchAcrossAllSources: (toLowerCase: unknown) => `Search ${toLowerCase} across all sources`,
            searchInTheOpenTab: (toLowerCase: unknown) => `Search ${toLowerCase} in the open tab`,
            back: 'Back',
            backTo: (activeTabLabel: unknown) => `Back to ${activeTabLabel}`,
            sources: (title: unknown) => `${title} sources`,
            moreSources: 'More sources',
            more: 'More',
            available: (label: unknown, updateCount: unknown, value: unknown) =>
              `${label}: ${updateCount} ${value} available`,
            updateAvailable: (label: unknown) => `${label} — update available`,
            addSource: 'Add source',
            addSkillSourceFromGitHub: 'Add skill source from GitHub…',
            thisTab: 'this tab',
            acrossAllSources: (title: unknown) => `${title} across all sources`,
            labelInTab: (label: string, tab: string) => `${label} in ${tab}`,
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/catalogueTabs.ts
          catalogueTabs: {
            installed: 'Installed',
            loading: 'Loading…',
            noneHere: (noun: string) => `No ${noun}s here`,
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/installedGroups.ts
          installedGroups: {
            fromASourceThatIs: 'From a source that is no longer in your list',
            bundledWithTheApp: 'Bundled with the app',
            addedOnThisMachine: 'Added on this machine',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/RecommendedSources.tsx
          recommendedSources: {
            recommendedSources: 'Recommended sources',
            thatSourceWasNotAdded: 'That source was not added.',
            addAsASource: (repo: unknown) => `Add ${repo} as a source`,
            adding: 'Adding',
            add: 'Add',
            marketplace: 'Marketplace',
            skills: 'Skills',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/SourceTabActions.tsx
          sourceTabActions: {
            moreActionsFor: (value: unknown) => `More actions for ${value}`,
            moreActions: 'More actions',
            checkForUpdates: 'Check for updates',
            openOnGitHub: 'Open on GitHub',
            removeSource: 'Remove source',
            updateAvailable: 'An update is available. Sync to get it.',
            upToDate: 'This source is up to date.',
            syncing: 'Syncing…',
            syncUpdateAvailable: 'Sync — update available',
            sync: 'Sync',
            thisSourceIsNotOne: 'This source is not one the studio checks for updates.',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/sourceStatus.ts
          sourceStatus: {
            pluginsNotRead: (unread: unknown, total: unknown) => `${unread} of ${total} plugins couldn't be read`,
            pluginsReadSoFar: (read: unknown, total: unknown) => `${read} of ${total} plugins read so far`,
            bundledCopy: 'Showing the copy bundled with this app',
            bundledCopyWhy: "The repository couldn't be read, so this list may be out of date.",
            offline: (count: number) =>
              `${count} ${count === 1 ? "wasn't" : "weren't"} read because GitHub stopped responding.`,
            rateLimitedWait: (count: number) =>
              `${count} ${count === 1 ? "wasn't" : "weren't"} read because GitHub's rate limit ran out. Sync again once it resets.`,
            rateLimitedToken: (count: number) =>
              `${count} ${count === 1 ? "wasn't" : "weren't"} read because GitHub's rate limit ran out. A GitHub token raises the limit.`,
            rateLimitedGit: (count: number) =>
              `${count} ${count === 1 ? "wasn't" : "weren't"} read because GitHub's rate limit ran out. With git installed, the limit doesn't apply.`,
            leftForSync: (count: number) => `${count} ${count === 1 ? 'is' : 'are'} left for the next sync.`,
            leftForToken: (count: number) =>
              `${count} ${count === 1 ? 'is' : 'are'} left for later syncs. Without a GitHub token, each sync reads about 20 repositories.`,
            leftForGit: (count: number) =>
              `${count} ${count === 1 ? 'is' : 'are'} left for later syncs. With git installed, one sync reads them all.`,
            unreadable: (count: number) =>
              count === 1
                ? "1 can't be read from its repository. Open it to see why."
                : `${count} can't be read from their repositories. Open one to see why.`,
            partial: (count: number) =>
              count === 1
                ? "1 is missing some files, so it can't be installed yet. Trying again usually fixes this."
                : `${count} are missing some files, so they can't be installed yet. Trying again usually fixes this.`,
            openReadsOne: 'To read one plugin now, open it.',
            details: 'Details',
            tryAgain: 'Try again',
            addAGitHubToken: 'Add a GitHub token',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/cataloguePaging.ts
          cataloguePaging: {
            item: 'item',
            nothingMatches: (query: string) => `Nothing matches “${query}”`,
            noneHere: (noun: string) => `No ${noun}s here`,
            showingRange: (rangeStart: number, rangeEnd: number, total: number) =>
              `Showing ${rangeStart}–${rangeEnd} of ${total}`,
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/catalogue/catalogueLanding.ts
          catalogueLanding: {
            yourSourcesCouldNotBeRead: (itemId: string | null | undefined) =>
              `Your sources could not be read, so ${itemId ?? 'that source'} could not be opened.`,
            thatLinkNamedNothingToOpen: 'That link named nothing to open.',
            noSourceThatHasBeenReadLists: (noun: string, itemId: string) =>
              `No source that has been read lists a ${noun} called ${itemId}.`,
            theSourceItCameFromIsNotInYourList: (itemId: string) =>
              `The source ${itemId} came from is not in your list any more, so it could not be opened.`,
            thatSourceIsNotInYourList: 'That source is not in your list any more.',
            couldNotBeReadSoCouldNotBeOpened: (source: string, itemId: string) =>
              `${source} could not be read, so ${itemId} could not be opened.`,
            noLongerListsA: (source: string, noun: string, itemId: string) =>
              `${source} no longer lists a ${noun} called ${itemId}. It may have been renamed or removed.`,
          },
        },
        plugins: {
          // src/renderer/src/components/workspace/globalSurface/extensions/plugins/PluginDetailPane.tsx
          pluginDetailPane: {
            couldnTRead: (name: unknown) => `Couldn't read ${name}`,
            itsComponentsCanTBe: "Its components can't be listed",
            tryAgain: 'Try again',
            about: 'About',
            filter: (name: unknown) => `Filter ${name}`,
            filterSkillsAndServers: 'Filter skills and servers',
            skills: 'Skills',
            none: 'None',
            noSkillsMatch: 'No skills match.',
            mCPServers: 'MCP servers',
            noServersMatch: 'No servers match.',
            alsoShips: 'Also ships',
            listedNotFound: 'Listed, not found',
            commands: 'Commands',
            agents: 'Agents',
            lSPServers: 'LSP servers',
            hooks: 'Hooks',
            components: 'Components',
            whatInstallsWhere: 'What installs where',
            pluginFiles: 'Plugin files',
            aHookCommand: 'a hook command',
            hookCommands: (length: unknown) => `${length} hook commands`,
            declares: (value: unknown) => `Declares ${value}`,
            hooksRunOnYourMachine:
              'Installing here does not copy its hooks. Hooks run on your machine while the agent works, and nobody has signed or reviewed these.',
            openOnGitHub: 'Open on GitHub',
            remove: (name: unknown) => `Remove ${name}`,
            install: (name: unknown) => `Install ${name}`,
            remove2: (value: unknown) => `Remove ${value}`,
            install2: (value: unknown) => `Install ${value}`,
            installedFromThisSourceAt: (installedAt: string, sourceSha: string | null | undefined) =>
              `Installed from this source at ${installedAt}; the source now reads ${sourceSha || 'a newer commit'}.`,
            hostedWhereThisAppDoesNotRead: 'hosted where this app does not read',
            reading: (source: unknown) => `Reading ${source}…`,
            reading2: 'Reading…',
            removing: 'Removing…',
            removePlugin: 'Remove plugin',
            updating: 'Updating…',
            updateInstalled: 'Update installed',
            remove3: 'Remove',
            installing: 'Installing…',
            install3: 'Install',
            source: 'Source',
            buildDogMarketplace: 'BuildDog marketplace',
            pinnedTo: 'Pinned to',
            readAt: 'Read at',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/plugins/PluginsCatalogue.tsx
          pluginsCatalogue: {
            theMarketplaceIsUnavailable: 'The marketplace is unavailable.',
            builtIn: 'Built in',
            plugins: 'Plugins',
            mCPServers: 'MCP servers',
            updateAvailable: (name: unknown) => `${name} — update available`,
            detailsFor: (name: unknown) => `Details for ${name}`,
            details: 'Details',
            added: 'Added',
            open: (declaredBy: unknown) => `Open ${declaredBy}`,
            openPlugin: 'Open plugin',
            add: (name: unknown) => `Add ${name}`,
            add2: 'Add',
            dismiss: 'Dismiss',
            thatDidNotComplete: 'Action failed. Try again.',
            thatSourceWasNotAdded: 'That source was not added.',
            couldnTReadYourSources: "Couldn't read your sources",
            nothingChangedTryAgainOr: 'Nothing changed. Try again or add a source.',
            tryAgain: 'Try again',
            loadingSources: 'Loading sources…',
            readingTheMarketplace: 'Reading the marketplace…',
            itsPluginsAndMCPServers: "Its plugins and MCP servers can't be listed",
            reading: (catalogueTabLabel: unknown) => `Reading ${catalogueTabLabel}…`,
            couldnTRead: (catalogueTabLabel: unknown) => `Couldn't read ${catalogueTabLabel}`,
            itsPluginsCanTBe: "Its plugins can't be listed",
            searchAllSources: 'Search all sources',
            addAGitHubToken: 'Add a GitHub token',
            removed: (name: unknown) => `${name} removed.`,
            runsFromThePluginsOwnDirectory: (declaredBy: string) =>
              `Runs from the ${declaredBy || 'plugin'}'s own directory — open the plugin to install this server.`,
            refreshesOnReopen: 'Refreshes on reopen',
            alwaysInstalled: 'Always installed',
            couldntReadInstalledPluginsSo: (message: unknown) =>
              `Couldn't read installed plugins, so none are marked: ${message}`,
            removedPlugin: (pluginName: string, disabledPluginKey: string | null | undefined) =>
              `Removed ${pluginName}${disabledPluginKey ? ` and disabled ${disabledPluginKey}` : ''}.`,
            pluginsNeedAnAppRestart: 'Plugins need an app restart before they are available.',
            installed: 'Installed',
            updateAvailable2: 'Update available',
            mCPServer: 'MCP server',
            partOfAPlugin: 'Part of a plugin',
            toInstallAnMCPServerOpenAWorkspace: 'To install an MCP server, open a workspace first.',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/plugins/pluginsSurfaceModel.ts
          pluginsSurfaceModel: {
            openAWorkspaceToInstall:
              'Open a workspace to install a plugin — a plugin installs into a workspace, not into the app.',
            noAgentCLIOnThis: 'No agent CLI on this machine reads plugins or skills.',
            readThisPluginBeforeInstalling: 'Read this plugin before installing from it.',
            sharedAgentsDirectory: 'Shared agents directory',
            knownOnceThePluginHasBeenRead: 'Known once the plugin has been read.',
            skillsYouInstallAreCopiedInto: (harnessDir: string) =>
              `Skills you install are copied into ${harnessDir}/skills`,
            mcpServersYouAddAreWritten: 'MCP servers you add are written to MCP settings',
            itsComponentsAreNotInstalled: (components: string) =>
              `Its ${components} are not installed — Claude Code loads those only from a plugin \`claude plugin install\` put in its own cache.`,
            itsComponentsHaveNoEquivalentHere: (components: string) => `Its ${components} have no equivalent here.`,
            nothingIsCopied: 'Nothing is copied.',
            nothingToInstallItsComponentsAreClaudeCodeFormat: (components: string) =>
              `Nothing to install. Its ${components} are Claude Code-format and have no equivalent here.`,
            nothingToInstall: 'Nothing to install.',
            pluginsOwnFilesAreCopied: (pluginId: string, servers: string, serverCount: number) =>
              `The plugin's own files are copied into this project's folder under ~/.builddog/workspaces (claude-plugins/${pluginId}), not into the project, because ${servers} ${
                serverCount === 1 ? 'runs' : 'run'
              } from the plugin's directory. \${CLAUDE_PLUGIN_ROOT} is resolved to where they land; Remove deletes them again.`,
            commands: 'commands',
            agents: 'agents',
            hooks: 'hooks',
            lspServers: 'LSP servers',
            skillsCopiedFor: (count: number, harnesses: string) =>
              `${count} ${count === 1 ? 'skill' : 'skills'} copied for ${harnesses}`,
            mcpServersAdded: (count: number) => `${count} MCP ${count === 1 ? 'server' : 'servers'} added`,
            installedParts: (parts: string) => `Installed: ${parts}.`,
            installed: 'Installed.',
          },
        },
        skills: {
          // src/renderer/src/components/workspace/globalSurface/extensions/skills/AddSkillSourceModal.tsx
          addSkillSourceModal: {
            thatIsAlreadyTheTab: (name: unknown) => `That is already the ${name} tab.`,
            isBuiltInSoNothing: (repo: unknown) => `${repo} is built in, so nothing was added. Its list was refreshed.`,
            restartTheAppToUse: 'Restart the app to use skills.',
            addASourceFromA: 'Add a source from a git repository',
            ownerRepoOrAnyGit: 'owner/repo, or any git clone address',
            repository: 'Repository',
            thatRepositoryWasNotAdded: 'That repository was not added.',
            done: 'Done',
            cancel: 'Cancel',
            found: 'Found',
            plugins: 'Plugins',
            skills: 'Skills',
            mCPServers: 'MCP servers',
            pluginCount: (count: number, linked: number) =>
              linked > 0 ? `${count} · ${linked} of them link to other repositories, read when opened` : `${count}`,
            walking: (repo: unknown) => `Walking ${repo}…`,
            hideSearch: 'Hide search',
            dontHaveOneInMind: "Don't have one in mind? Search GitHub",
            removing: 'Removing…',
            removeSource: 'Remove source',
            adding: 'Adding…',
            add: 'Add',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/skills/SkillPage.tsx
          skillPage: {
            installed: 'Installed',
            thisProjectOnly: 'This project only',
            noDescription: 'No description',
            whatItMayRun: 'What it may run',
            allowedToolsAndExecutables: (hasAllowedTools: boolean, hasExecutables: boolean) =>
              `${hasAllowedTools ? "Declared by the skill's own allowed-tools." : 'This skill declares no allowed-tools.'} ${hasExecutables ? 'It ships executable files, which an agent may run once installed.' : 'It ships no executable files.'}`,
            removing: 'Removing…',
            remove: 'Remove',
            installing: 'Installing…',
            reinstall: 'Reinstall',
            less: 'Less',
            more: 'More',
            license: 'License',
            compatibility: 'Compatibility',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/skills/SkillReader.tsx
          skillReader: {
            thisSkillListsNoFiles: 'This skill lists no files.',
            filesInThisSkill: 'Files in this skill',
            entry: 'Entry',
            couldNotBeRead: (path: unknown) => `${path} could not be read.`,
            tryAgain: 'Try again',
            fileCount: (count: number) => `${count} file${count === 1 ? '' : 's'}`,
            reading: (path: unknown) => `Reading ${path}…`,
            carriesFrontmatterAndNoBody: (path: unknown) => `${path} carries frontmatter and no body.`,
            skillsNeedAnAppRestart: 'Skills need an app restart before they are available.',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/skills/SkillsCatalogue.tsx
          skillsCatalogue: {
            installed: 'Installed',
            waitForTheOtherInstall: 'Wait for the other install to finish',
            install: (name: unknown) => `Install ${name}`,
            install2: 'Install',
            dismiss: 'Dismiss',
            thatDidNotComplete: 'Action failed. Try again.',
            thatSourceWasNotAdded: 'That source was not added.',
            couldnTReadYourSkill: "Couldn't read your skill sources.",
            nothingChangedTryAgainOr: 'Nothing changed. Try again, or add a source.',
            tryAgain: 'Try again',
            loadingSkillSources: 'Loading skill sources…',
            reading: (catalogueTabLabel: unknown) => `Reading ${catalogueTabLabel}…`,
            couldnTRead: (catalogueTabLabel: unknown) => `Couldn't read ${catalogueTabLabel}.`,
            itsSkillsCanTBe: "Its skills can't be shown right now.",
            skills: 'Skills',
            searchAllSources: 'Search all sources',
            fileCount: (count: number) => `${count} file${count === 1 ? '' : 's'}`,
            installedInThisWorkspace: 'Installed in this workspace',
            installing: 'Installing…',
            skillsNeedAnAppRestart: 'Skills need an app restart before they are available.',
            runsScripts: 'Runs scripts',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/skills/SkillsDiscover.tsx
          skillsDiscover: {
            discoverSkills: 'Discover skills',
            whatToSearchOnGitHub: 'What to search on GitHub',
            mostStarred: 'Most starred',
            search: 'Search',
            searchInsideSkillFilesOn: 'Search inside skill files on GitHub',
            whatShouldTheSkillDo: 'What should the skill do?',
            readingGitHub: 'Reading GitHub…',
            gitHubCouldNotBeReached: 'GitHub could not be reached.',
            tryAgain: 'Try again',
            starsOnlyAddAGitHub:
              'This list is sorted by stars only. Add a GitHub token to include plugin repositories.',
            nothingWasReturnedForThis: 'No skills found.',
            pluginReposFirst: 'Plugin repositories, then stars',
            searchInsideSkillFilesE: 'Search inside skill files, e.g. “extract text from PDFs”',
            typeAtLeastCharacters: (minLength: unknown) => `Type at least ${minLength} characters.`,
            searchingGitHub: 'Searching GitHub…',
            thatSearchDidNotRun: 'That search did not run.',
            resultsFor: (query: unknown) => `Results for “${query}”`,
            nothingWasReturnedForThis2: 'No skills match your search.',
            scan: (repo: unknown) => `Scan ${repo}`,
            scan2: 'Scan',
            openOnGitHub: (repo: unknown) => `Open ${repo} on GitHub`,
            manifest: 'Manifest',
            openInOnGitHub: (path: unknown, repo: unknown) => `Open ${path} in ${repo} on GitHub`,
            needsAGitHubTokenMost: 'The Most starred list works without one.',
            addAGitHubToken: 'Add a GitHub token',
            addedAlreadyASource: (repo: string) => ['Added', ` — ${repo} is already one of your sources`] as const,
            starCount: (stars: string) => [stars, ' stars'] as const,
            skillsNeedAnAppRestart: 'Skills need an app restart before they are available.',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/skills/skillsSurfaceModel.ts
          skillsSurfaceModel: {
            skills: 'Skills',
            skillCount: (count: number) => `${count} ${count === 1 ? 'skill' : 'skills'}`,
            installedSkills: (skills: string) => `Installed ${skills}.`,
            didNotInstall: (skill: string, message: string) => `${skill} did not install: ${message}`,
            noneOfTheSkillsInstalled: (total: number, message: string) =>
              `None of the ${total} skills installed. ${message}`,
            installedSomeOf: (installed: number, total: number, skill: string, message: string) =>
              `Installed ${installed} of ${total}. ${skill} did not install: ${message}`,
            newSkills: (count: number) => `${count} new ${count === 1 ? 'skill' : 'skills'}`,
            removedUpstream: (count: number) => `${count} removed upstream`,
            noNewSkills: 'no new skills',
            installedSkillsUpdated: (count: number) => `${count} installed ${count === 1 ? 'skill' : 'skills'} updated`,
            mcpServersUpdated: (count: number) => `${count} MCP ${count === 1 ? 'server' : 'servers'} updated`,
            mcpServersNoLongerInThisSource: (count: number) =>
              `${count} MCP ${count === 1 ? 'server is' : 'servers are'} no longer in this source`,
            synced: (parts: string) => `Synced · ${parts}`,
            didNotUpdate: (skill: string, message: string) => `${skill} did not update: ${message}`,
            isNotOneOfThisSkillsFiles: (target: string) => `${target} is not one of this skill's files.`,
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/skills/discoverModel.ts
          discoverModel: {
            searchesLeftThisMinute: (remaining: number) =>
              `${remaining} search${remaining === 1 ? '' : 'es'} left this minute.`,
            noSearchesLeftInThis: 'No searches left in this minute.',
            noSKILLMdOnGitHub: (query: string) => `No SKILL.md on GitHub matches “${query}”.`,
            gitHubReturnedNoRepositoriesTagged: 'GitHub returned no repositories tagged as skill collections.',
          },
          // src/renderer/src/components/workspace/globalSurface/extensions/skills/useSkillSources.ts
          useSkillSources: {
            skillsNeedAnAppRestart: 'Skills need an app restart before they are available.',
          },
        },
        // src/renderer/src/components/workspace/globalSurface/extensions/UseSkillInAgentAction.tsx
        useSkillInAgentAction: {
          installAndUse: 'Install and use',
          useInAgent: 'Use in agent',
          theInstallDidNotFinish: 'The install did not finish, so there is nothing to use yet.',
          noWorkspaceIsOpenTo: 'No workspace is open to start an agent in.',
        },
        // src/renderer/src/components/workspace/globalSurface/extensions/ExtensionsGlobalSurface.tsx
        extensionsGlobalSurface: {
          addingAFolderNeedsA: 'Adding a folder needs a newer app build. Update and restart.',
        },
      },
      // src/renderer/src/components/workspace/globalSurface/GlobalSurfaceShell.tsx
      globalSurfaceShell: {
        close: 'Close',
        list: (ariaLabel: unknown) => `${ariaLabel} list`,
        back: 'Back',
      },
      // src/renderer/src/components/workspace/globalSurface/surfaceErrorBoundary.tsx
      surfaceErrorBoundary: {
        hitAProblemAndStopped: (surfaceLabel: unknown) => `${surfaceLabel} hit a problem and stopped.`,
        reloadSurface: 'Reload surface',
        close: 'Close',
      },
      // src/renderer/src/components/workspace/globalSurface/surfaceSubstrate.tsx
      surfaceSubstrate: {
        project: 'Project',
        filter: 'Filter',
        tryAgain: 'Try again',
      },
    },
    // src/renderer/src/components/workspace/LocalServerMarks.tsx
    localServerMarks: {
      localServer: (title: unknown, toLowerCase: unknown, value: unknown) =>
        `Local server ${title}, ${toLowerCase}${value}`,
      localServers: (length: unknown, state: unknown) => `${length} local servers, ${state}`,
      showLocalServers: (title: unknown) => `${title}. Show local servers`,
      localServersInThisChat: 'Local servers in this chat',
      running: (count: number) => `${count} running`,
      starting: (count: number) => `${count} starting`,
      allStopped: 'all stopped',
      servers: (count: number) => `${count} servers`,
      localServersTitle: (count: number, states: string) =>
        `${count === 1 ? 'Local server' : 'Local servers'}: ${states}`,
    },
    // src/renderer/src/components/workspace/LocalServersMenu.tsx
    localServersMenu: {
      open: 'Open',
      openInBrowser: 'Open in browser',
      copyLink: 'Copy link',
      copyTailnetLink: 'Copy tailnet link',
      shareOnTailnet: 'Share on tailnet',
      stopSharing: 'Stop sharing',
      noLongerSharedOnTheTailnet: (title: unknown) => `${title} is no longer shared on the tailnet`,
      couldNotStopSharing: 'Could not stop sharing this server',
      runAgain: 'Run again',
      stop: 'Stop',
      remove: 'Remove',
      couldNotCopyTheLink: 'Could not copy the link',
      couldNotOpenTheLink: 'Could not open the link',
      run: (title: unknown) => `Run ${title}?`,
      anAgentSuggestedThisCommand: 'An agent suggested this command. It runs as you, in this folder.',
      run2: 'Run',
      sharedOnYourTailnetLink: 'Shared on your tailnet — link copied',
      couldNotShareThisServer: 'Could not share this server',
      tailscaleDidNotSayWhere: "Tailscale didn't return a URL for this shared server.",
      studioCouldNotReachTailscale: "Tailscale isn't reachable on this machine.",
      couldNotAskBeforeRunning: "Couldn't show the confirmation dialog",
      runItAgainFromThe: 'Run this command from the BuildDog window.',
      updateBuildDogThereToOpen: (machineName: unknown) =>
        `It listens on ${machineName} only. Update BuildDog there to open it here.`,
      couldNotShareOnTheTailnet: (machineName: unknown, title: unknown) =>
        `${machineName} could not share ${title} on the tailnet`,
      nowSharesOnYourTailnet: (machineName: unknown, title: unknown) =>
        `${title} is now shared on your tailnet from ${machineName}`,
      howToStopSharingThere: (machineName: unknown) =>
        `Anyone on your tailnet can open it, and it stays shared after BuildDog quits. To stop sharing it, open this chat's local servers in BuildDog on ${machineName} and choose Stop sharing.`,
      inFolder: (cwd: string | null | undefined) => `in ${cwd ?? 'the conversation’s folder'}`,
      onMachine: (machine: string) => `On ${machine}`,
      everyTailnetPortBuildDogCan:
        'Every tailnet port BuildDog can publish on is taken. Stop sharing another server first.',
      hideOutput: 'Hide output',
      showOutput: 'Show output',
      running: 'Running',
      starting: 'Starting',
      stopped: 'Stopped',
      endedByASignal: 'Ended by a signal',
      theAgentDidntSayHow: "The agent didn't say how to start it, so BuildDog can't run it again.",
      itListensOnOnlySo: (machineName: unknown) => `It listens on ${machineName} only, so it opens there, not here.`,
      linkCopied: 'Link copied',
      tailnetLinkCopied: 'Tailnet link copied',
      didNotStart: (title: unknown) => `${title} did not start`,
      didNotStop: (title: unknown) => `${title} did not stop`,
      wasNotRemoved: (title: unknown) => `${title} was not removed`,
      exitedWithCode: (code: number) => `Exited with code ${code}`,
    },
    manager: {
      // src/renderer/src/components/workspace/manager/appUpdateToast.ts
      appUpdateToast: {
        later: 'Later',
        theUpdateDidNotDownload: 'The update did not download',
        restarting: 'Restarting…',
        restartToUpdate: 'Restart to update',
        updateDownloaded: 'Update downloaded',
        versionIsReadyRestartFrom: (updateVersion: unknown) =>
          `Version ${updateVersion} is ready. Restart from the update button on the rail.`,
        restartFromTheUpdateButton: 'Restart from the update button on the rail.',
        releaseNotes: 'Release notes',
        installingUpdate: 'Installing update',
        windowsAsksForAdminPermission: 'Windows asks for admin permission, then the app restarts.',
        studioWillRestartInA: 'Restarting in a moment…',
        updateNotInstalled: 'Update not installed',
        updatedTo: (app: string, version: string) => `Updated to ${app} ${version}`,
        updateToDidNotInstall: (version: string) => `Update to ${version} did not install`,
        wasUpdatedFrom: (app: string, fromVersion: string) => `${app} was updated from ${fromVersion}.`,
        isStillOn: (app: string, fromVersion: string) => `${app} is still on ${fromVersion}.`,
      },
      // src/renderer/src/components/workspace/manager/cliUpdateToast.ts
      cliUpdateToast: {
        settings: 'Settings',
        update: 'Update',
        updating: (name: unknown) => `Updating ${name}…`,
        updatedTo: (name: unknown, trim: unknown) => `${name} updated to ${trim}`,
        didNotUpdate: (name: unknown) => `${name} did not update`,
        alreadyUpToDate: (name: unknown) => `${name} is already up to date`,
        stillOutOfDate: (name: unknown) => `${name} is still out of date`,
        updateItYourself: (name: unknown) => `Update ${name} yourself`,
        settingsHasTheCommand: 'Settings › Agents has the command to run.',
        theVersionIsStill: (before: string | null) =>
          `The update finished but the version is still ${before ?? 'the same'}. Settings › Agents has the command to run by hand.`,
        theUpdateDidNotFinish: 'The update did not finish.',
      },
      // src/renderer/src/components/workspace/manager/worktreeInstallToast.ts
      worktreeInstallToast: {
        installingDependencies: 'Installing dependencies',
        theAgentStartsAfter: (where: unknown, value: unknown) => `${where}: ${value}. The agent starts after.`,
        dependenciesInstalled: 'Dependencies installed',
        dependencyInstallCancelled: 'Dependency install cancelled',
        theAgentStartedWithoutIt: (worktreeName: unknown) =>
          `Dependencies didn't install, so the agent started without them. The next chat in ${worktreeName} will retry.`,
        dependenciesDidNotInstall: 'Dependencies did not install',
        theAgentStartedAnywayThe: (what: unknown) => `${what} The agent started anyway; the next chat will retry.`,
        theAgentOnStartedWithout: (what: unknown, branch: unknown) =>
          `${what} The agent on ${branch} started without them.`,
        failed: (where: string, exitCode: number | null) =>
          `${where} failed${exitCode !== null ? ` (exit code ${exitCode})` : ''}.`,
        itsFirstInstall: 'its first install',
        theLockfileChanged: 'the lockfile changed',
        itsDependenciesWereGone: 'its dependencies were gone',
        wasStoppedAfter: (where: string, duration: string) => `${where} was stopped after ${duration}.`,
      },
      // src/renderer/src/components/workspace/manager/chatInNewWindow.ts
      chatInNewWindow: {
        theChatCouldNotBe: (message: string) => `${message} The chat could not be put back.`,
      },
      // src/renderer/src/components/workspace/manager/chatLinkOpener.ts
      chatLinkOpener: {
        thisComputer: 'this computer',
      },
      // src/renderer/src/components/workspace/manager/workspaceChatOpener.ts
      workspaceChatOpener: {
        nameMustBeATitle: (maxChars: number) => `"name" must be a title of at most ${maxChars} characters.`,
        dedupeKeyMustBeAString: (maxChars: number) => `"dedupeKey" must be a string of at most ${maxChars} characters.`,
        thereIsNoOpenWorkspace: (workspaceId: unknown) =>
          `There is no open workspace "${workspaceId}" to open a chat in.`,
        thatWorkspaceHasNoProject: 'That workspace has no project folder, so there is nowhere for a chat to work.',
        cannotRunAsAChat: (cli: unknown) =>
          `"${cli}" cannot run as a chat agent here. Ask for another CLI, or leave it out to use the person's own.`,
        noAgentCLIIsChosen: 'No agent CLI is chosen on this machine to run a chat on.',
        cannotRunAsAChat2: (cli: unknown) => `"${cli}" cannot run as a chat agent here.`,
      },
    },
    // src/renderer/src/components/workspace/ModuleAbsenceSurfaces.tsx
    moduleAbsenceSurfaces: {
      moduleNotInstalled: 'Extension not installed',
      isTurnedOff: (label: unknown) => `${label} is turned off`,
      isnTInstalled: (label: unknown) => `${label} isn’t installed`,
      thisWorkspaceNeedsTheModule: (label: unknown) =>
        `This workspace needs the ${label} extension. Your work is safe on disk; turn the extension back on to continue.`,
      thisWorkspaceNeedsTheModule2: (label: unknown) =>
        `This workspace needs the ${label} extension. Your work is safe on disk; install the extension to continue.`,
      doorModuleNotInstalled: 'Extension not installed',
      theModuleIsTurnedOff: (label: unknown) => `The ${label} extension is turned off.`,
      theModuleIsnTInstalled: (label: unknown) => `The ${label} extension isn’t installed.`,
      findItInPlugins: 'Find it in Plugins',
    },
    newWorkspace: {
      // src/renderer/src/components/workspace/newWorkspace/DesignSystemAttachStep.tsx
      designSystemAttachStep: {
        couldNotReadTheDesign: 'Could not read the design-system library.',
        designSystemToAttach: 'Design system to attach',
        none: 'None',
        readingYourLibrary: 'Reading your library…',
        theDesignSystemLibraryCould: (message: unknown) => `The design-system library could not be read: ${message}`,
        noDesignSystemsInYour: 'No design systems in your library yet. Browse to a bundle below.',
        browseToABundleFolder: 'Browse to a bundle folder…',
        chooseADifferentFolder: 'Choose a different folder…',
        releasesInTheLibraryCouldNotBeRead: (count: number) =>
          `${count} release${count === 1 ? '' : 's'} in the library could not be read and ${count === 1 ? 'is' : 'are'} not listed.`,
        thisFolderAlreadyHasADirectory: <T>(folder: T) =>
          ['This folder already has a ', folder, ' directory. Attaching leaves it as is.'] as const,
        agentsHereWillUseIts: 'Agents here will use its files. Only attach sources you trust.',
      },
      // src/renderer/src/components/workspace/newWorkspace/NewProjectStep.tsx
      newProjectStep: {
        confirmTheGitHubRepository: 'Confirm the GitHub repository',
        back: 'Back',
        name: 'Name',
        projectName: 'Project name',
        makeItIn: 'Make it in',
        changeWhereItIsMade: (parentDir: unknown) => `${parentDir} — change where it is made`,
        chooseWhereToMakeIt: 'Choose where to make it',
        changeWhereItIsMade2: (parentDir: unknown) => `Change where it is made, now ${parentDir}`,
        publishToGitHub: 'Publish to GitHub',
        retry: 'Retry',
        askingGitHubWhoYouAre: 'Asking GitHub who you are…',
        owner: 'Owner',
        yourAccountOrOneOf: (orgs: unknown) => `Your account, or one of: ${orgs}`,
        visibility: 'Visibility',
        repositoryVisibility: 'Repository visibility',
        private: 'Private',
        public: 'Public',
        createRepositoryOnGitHub: (isPrivate: boolean) =>
          `Create ${isPrivate ? 'a private' : 'a public'} repository on GitHub?`,
        repositoryGoesOnYourGitHubAccount: <T>(repository: T, isPublic: boolean) =>
          [
            repository,
            ` goes on your GitHub account${isPublic ? ', visible to everyone,' : ''} with the first commit pushed.`,
          ] as const,
        couldNotCreateTheProject: 'Could not create the project.',
        creating2: 'Creating…',
        createRepository: 'Create repository',
        myProject: 'my-project',
        addAGitHubTokenIn: 'Add a GitHub token in Settings → Version control to publish.',
        owner2: 'owner',
        createAndPublish: 'Create and publish…',
        createProject: 'Create project',
        creatingAndPublishingIt: (name: unknown) => `Creating ${name} and publishing it…`,
        creatingName: (name: unknown) => `Creating ${name}…`,
        chooseAFolder: 'Choose a folder',
      },
      // src/renderer/src/components/workspace/newWorkspace/githubClone.ts
      githubClone: {
        connecting: 'Connecting',
        countingObjects: 'Counting objects',
        receivingObjects: 'Receiving objects',
        resolvingDeltas: 'Resolving deltas',
        checkingOutFiles: 'Checking out files',
        starting: 'Starting…',
      },
    },
    pane: {
      browser: {
        // src/renderer/src/components/workspace/pane/browser/BrowserDeviceToolbar.tsx
        browserDeviceToolbar: {
          responsive: 'Responsive',
          device: 'Device',
          viewportWidth: 'Viewport width',
          viewportHeight: 'Viewport height',
          unlockAspectRatio: 'Unlock aspect ratio',
          lockAspectRatio: 'Lock aspect ratio',
          rotate: 'Rotate',
          rotateViewport: 'Rotate viewport',
          hideDeviceToolbar: 'Hide device toolbar',
        },
        // src/renderer/src/components/workspace/pane/browser/BrowserErrorPage.tsx
        browserErrorPage: {
          reload: 'Reload',
        },
        // src/renderer/src/components/workspace/pane/browser/browserErrors.ts
        browserErrors: {
          thePageStoppedResponding: 'The page stopped responding',
          thisSiteCanTBe: "This site can't be reached",
          refusedToConnect: (host: string) => `${host} refused to connect.`,
          resetTheConnection: (host: string) => `${host} reset the connection.`,
          closedTheConnection: (host: string) => `${host} closed the connection.`,
          tookTooLongToRespond: (host: string) => `${host} took too long to respond.`,
          couldNotBeFound: (host: string) => `${host} could not be found.`,
          isUnreachable: (host: string) => `${host} is unreachable.`,
          isUnreachableNoNetwork: (host: string) => `${host} is unreachable — no network.`,
          usesACertificateThisAppDoesNotTrust: (host: string) => `${host} uses a certificate this app does not trust.`,
          usesACertificateForAnotherHost: (host: string) => `${host} uses a certificate for another host.`,
          usesAnExpiredCertificate: (host: string) => `${host} uses an expired certificate.`,
          didNotSpeakHttps: (host: string) => `${host} did not speak HTTPS on that port.`,
          sentAnEmptyResponse: (host: string) => `${host} sent an empty response.`,
          redirectedTooManyTimes: (host: string) => `${host} redirected too many times.`,
          refusedToBeEmbedded: (host: string) => `${host} refused to be embedded.`,
          isNotAValidAddress: (host: string) => `${host} is not a valid address.`,
          theServer: 'The server',
          reloadToStartItAgain: 'Reload to start it again.',
          didNotLoad: (host: string) => `${host} did not load.`,
          thePageDidNotLoad: 'The page did not load.',
        },
        // src/renderer/src/components/workspace/pane/browser/BrowserRecordingIndicator.tsx
        browserRecordingIndicator: {
          anAgentIsRecordingThis: (elapsed: unknown) => `An agent is recording this tab: ${elapsed}`,
          recording: 'Recording ',
          stopRecordingItStopsBy: (limit: unknown) => `Stop recording (it stops by itself at ${limit})`,
          stopRecording: 'Stop recording',
        },
        // src/renderer/src/components/workspace/pane/browser/BrowserStartPage.tsx
        browserStartPage: {
          nothingToOpenYet: 'Nothing to open yet',
          enterAURLAboveOr: 'Enter a URL above, or start a dev server to see it here.',
          localServers: 'Local servers',
          onTailnet: 'On tailnet',
          copyTheTailnetLinkFor: (port: unknown) => `Copy the tailnet link for localhost:${port}`,
          tailnetLinkCopied: 'Tailnet link copied',
          stopSharingLocalhostOnThe: (port: unknown) => `Stop sharing localhost:${port} on the tailnet`,
          shareLocalhostOnTheTailnet: (port: unknown) => `Share localhost:${port} on the tailnet`,
          localhostIsOffTheTailnet: (port: unknown) => `localhost:${port} is off the tailnet`,
          couldNotStopSharing: 'Could not stop sharing',
          sharedOnYourTailnet: 'Shared on your tailnet',
          couldNotShareThisServer: 'Could not share this server',
          recent: 'Recent',
        },
        // src/renderer/src/components/workspace/pane/browser/BrowserTab.tsx
        browserTab: {
          theBrowserCouldNotStart: 'The browser could not start',
          theBrowserTabCouldNot: 'The browser tab could not start',
          inspectIsNotAvailableIn: 'Inspect is not available in this build',
          elementSentToTheAgent: 'Element sent to the agent',
          elementCopied: 'Element copied',
          noAgentIsFocused: 'No agent is focused',
          theFocusedAgentHasNo: 'The focused agent has no live session',
          screenshotCopied: 'Screenshot copied',
          screenshotFailed: 'Screenshot failed',
          openAProjectFolderTo: 'Open a project folder to save screenshots',
          screenshotSaved: 'Screenshot saved',
          screenshotSentToTheAgent: 'Screenshot sent to the agent',
          screenshotSavedPathCopied: 'Screenshot saved, path copied',
          anAgentIsDrivingThis: 'An agent is driving this page',
          stopInspecting: 'Stop picking',
          inspectElement: 'Pick an element to quote',
          elementPicker: 'Element picker',
          pickAnElementToCopy: 'Pick an element to copy',
          quoteCopied: 'Quote copied',
          thereIsNoChatHere: 'There is no chat here to quote it into.',
          theChatCouldNotTake: 'The chat could not take the quote, so you can paste it in.',
          screenshot: 'Screenshot',
          copyScreenshot: 'Copy screenshot',
          saveToWorkspace: 'Save to workspace',
          sendToAgent: 'Send to agent',
          cookiesWereNotCleared: 'Cookies were not cleared',
          cookiesCleared: 'Cookies cleared',
          theCacheWasNotCleared: 'The cache was not cleared',
          cacheCleared: 'Cache cleared',
          thisTab: 'this tab',
          webPageFor: (value: unknown) => `Web page for ${value}`,
        },
        // src/renderer/src/components/workspace/pane/browser/BrowserToolbar.tsx
        browserToolbar: {
          back: 'Back',
          forward: 'Forward',
          stop: 'Stop',
          stopLoading: 'Stop loading',
          reload: 'Reload',
          enterAURL: 'Enter a URL',
          address: 'Address',
          openInSystemBrowser: 'Open in system browser',
          loadingPage: 'Loading page',
        },
        // src/renderer/src/components/workspace/pane/browser/BrowserViewMenu.tsx
        browserViewMenu: {
          system: 'System',
          light: 'Light',
          dark: 'Dark',
          hardReload: 'Hard reload',
          focusDevTools: 'Focus DevTools',
          openDevTools: 'Open DevTools',
          openSeparateWindow: 'Open separate window',
          dockInPane: 'Dock in pane',
          floatOverWorkspace: 'Float over workspace',
          hideDeviceToolbar: 'Hide device toolbar',
          showDeviceToolbar: 'Show device toolbar',
          appearance: 'Appearance',
          zoomIn: 'Zoom in',
          zoomOut: 'Zoom out',
          resetZoom: (zoomPercent: unknown) => `Reset zoom · ${zoomPercent}%`,
          clearCookies: 'Clear cookies',
          clearCache: 'Clear cache',
          browserView: 'Browser view',
          more: 'More',
        },
        // src/renderer/src/components/workspace/pane/browser/PreviewTab.tsx
        previewTab: {
          devServer: 'Dev server',
          chooseADevServer: 'Choose a dev server',
          port: 'Port',
          open: 'Open',
          path: 'Path',
          reload: 'Reload',
          openInANewTab: 'Open in a new tab',
          refreshTheListOfDev: 'Refresh the list of dev servers',
          previewOfPort: (port: unknown) => `Preview of port ${port}`,
          preview: 'Preview',
          noAgentIsRunningA: 'No agent is running a dev server yet.',
          chooseADevServerTo: 'Choose a dev server to preview it here.',
          previewsCanTReachStudio:
            'Previews can’t reach BuildDog. Calls to localhost hit this browser’s machine, not the server; use relative URLs or the dev server’s proxy.',
          preview2: 'Preview ',
        },
        // src/renderer/src/components/workspace/pane/browser/useTailnetShares.ts
        useTailnetShares: {
          studioCouldNotReachTailscale: "Tailscale isn't reachable on this machine.",
        },
        // src/renderer/src/components/workspace/pane/browser/browserRecording.ts
        browserRecording: {
          thisBuildCannotEncodeWebM: 'This build cannot encode WebM video.',
          theCaptureGaveNoVideo: 'The capture gave no video.',
          theTabGaveNoPicture: 'The tab gave no picture to record.',
          aPieceOfTheVideoCouldNotBeRead: (reason: string) =>
            reason ? `A piece of the video could not be read: ${reason}` : 'A piece of the video could not be read.',
          theEncoderFailed: (reason: string | undefined) =>
            reason ? `The encoder failed: ${reason}` : 'The encoder failed.',
          theTabStoppedBeingCaptured: 'The tab stopped being captured.',
        },
      },
      canvas: {
        // src/renderer/src/components/workspace/pane/canvas/CanvasBoardPicker.tsx
        canvasBoardPicker: {
          thisProject: 'This project',
          allBoards: 'All boards',
          theListOfBoardsCould: 'The list of boards could not be read.',
          couldNotStartTheChat: 'Could not start the chat',
          whichBoardsToList: 'Which boards to list',
          theBoardsCouldNotBe: 'The boards could not be listed',
          tryAgain: 'Try again',
          newBoardName: 'New board name',
          create: 'Create',
          cancel: 'Cancel',
          open: 'Open',
          openHere: 'Open here',
          continueInANewChat: 'Continue in a new chat',
          newBoard: 'New board',
          boards: 'Boards',
          noBoardsOnThisMachine: 'No boards on this machine yet.',
          noBoardsYet: 'No boards yet.',
          boardsOnShowUpHere: (machineName: unknown) =>
            `When you or an agent on ${machineName} makes a board, it will be listed here.`,
          boardsDrawnByAgentsOn: (machineName: unknown) =>
            `When an agent on ${machineName} draws a board, it will be listed here.`,
          boardsLiveOutsideYourRepository: 'When you or an agent makes a board, it will be listed here.',
          boardsInThisProject: 'Boards in this project',
          boardsOn: (machineName: unknown) => `Boards on ${machineName}`,
          thisProjectAlreadyHasA: (collision: unknown) => `This project already has a board at ${collision}.`,
        },
        // src/renderer/src/components/workspace/pane/canvas/canvasBoardSource.ts
        canvasBoardSource: {
          couldNotBeReached: (machineName: unknown) => `${machineName} could not be reached.`,
          aBrowserTabShowsA:
            "A browser tab shows a paired machine's boards as pictures. Open the chat in the desktop app to edit them.",
          theChatStartedOnBut: (machineName: unknown) =>
            `The chat started on ${machineName}, but it did not open here.`,
          thisBoardHasNoId: 'This board has no id a chat could name it by.',
          theChatCouldNotBe: 'The chat could not be started.',
        },
        // src/renderer/src/components/workspace/pane/canvas/CanvasEditor.tsx
        canvasEditor: {
          switchBoard: 'Switch board…',
          revealFile: 'Reveal file',
          copyPath: 'Copy path',
          exportToFolder: 'Export to folder…',
          continueInANewChat: 'Continue in a new chat',
          anAgentIsDrawingOn: 'An agent is drawing on this board',
          agent: 'Agent',
        },
        // src/renderer/src/components/workspace/pane/canvas/canvasExport.ts
        canvasExport: {
          boardExported: 'Board exported',
          boardExportedWithImage: (value: unknown, value2: unknown) => `Board exported with ${value} image${value2}`,
          in: (join: unknown, directory: unknown) => `${join} in ${directory}`,
        },
        // src/renderer/src/components/workspace/pane/canvas/CanvasExportDialog.tsx
        canvasExportDialog: {
          export: (boardName: unknown) => `Export ${boardName}`,
          filesToExport: 'Files to export',
          boardFile: 'Board file',
          pNGImage: 'PNG image',
          sVGImage: 'SVG image',
          theBoardWasNotExported: 'The board was not exported',
          cancel: 'Cancel',
          exporting: 'Exporting…',
          chooseFolderAndExport: 'Choose folder and export',
        },
        // src/renderer/src/components/workspace/pane/canvas/CanvasFarBoard.tsx
        canvasFarBoard: {
          sentNoPictureOfThis: (machineName: unknown) => `No preview received from ${machineName} for this board.`,
          couldNotBeReached: (machineName: unknown) => `${machineName} could not be reached.`,
          couldNotStartAChat: (machineName: unknown) => `Could not start a chat on ${machineName}`,
          boards: 'Boards',
          refresh: 'Refresh',
          continueInANewChat: 'Continue in a new chat',
          askingForThisBoard: (machineName: unknown) => `Loading board from ${machineName}…`,
          thisBoardCouldNotBe: 'This board could not be shown',
          tryAgain: 'Try again',
          theBoard: (name: unknown) => `The board ${name}`,
          pictureToChangeItContinueIn: (reason: string | null, machineName: unknown) =>
            `${reason ?? `A picture of this board on ${machineName}.`} To change it, continue in a new chat there.`,
        },
        // src/renderer/src/components/workspace/pane/canvas/canvasPickerModel.ts
        canvasPickerModel: {
          noBoardsYet: 'No boards yet',
          showingOf: (rangeStart: unknown, rangeEnd: unknown, total: unknown) =>
            `Showing ${rangeStart}–${rangeEnd} of ${total}`,
          changedJustNow: 'changed just now',
          changedMinutesAgo: (minutes: number) => `changed ${minutes} minute${minutes === 1 ? '' : 's'} ago`,
          changedHoursAgo: (hours: number) => `changed ${hours} hour${hours === 1 ? '' : 's'} ago`,
          changedYesterday: 'changed yesterday',
          changedDaysAgo: (days: number) => `changed ${days} days ago`,
          changedOn: (date: string) => `changed on ${date}`,
          deletedProject: 'Deleted project',
          appStorage: 'app storage',
          alreadyOpenInAnotherTab: 'already open in another tab',
        },
        // src/renderer/src/components/workspace/pane/canvas/CanvasTab.tsx
        canvasTab: {
          thisBoardCouldNotBe: 'This board could not be opened.',
          boardPathCopied: 'Board path copied',
          couldNotStartTheChat: 'Could not start the chat',
          thisMachine: 'this machine',
          askingAboutItsBoards: (value: unknown) => `Asking ${value} about its boards`,
          theBoardsCouldNotBe: 'The boards could not be reached',
          tryAgain: 'Try again',
          thisBoardCouldNotBe2: 'This board could not be opened',
          openingTheBoard: 'Opening the board',
          loadingTheCanvas: 'Loading the canvas',
          theBoardCouldNotBe: 'The board could not be exported.',
          thisPairingCanLookAt: (machineName: unknown) =>
            `This pairing can look at boards on ${machineName} but not add or change them.`,
          thisPairingCanLookAt2: (machineName: unknown) =>
            `This pairing can look at boards on ${machineName} but not change them.`,
        },
      },
      document: {
        // src/renderer/src/components/workspace/pane/document/DocumentTab.tsx
        documentTab: {
          copyMarkdown: 'Copy markdown',
          loadingDocument: 'Loading document…',
          couldnTOpenThisDocument: "Couldn't open this document.",
        },
      },
      // src/renderer/src/components/workspace/pane/FloatingPlayer.tsx
      floatingPlayer: {
        open: 'Open',
        close: 'Close',
        closeTheFloatingBoard: 'Close the floating board',
        closeTheFloatingBrowser: 'Close the floating browser',
      },
      library: {
        // src/renderer/src/components/workspace/pane/library/LibraryTab.tsx
        libraryTab: {
          all: 'All',
          fromYou: 'From you',
          fromTheAgent: 'From the agent',
          library: 'Library',
          noChatInFocus: 'No chat in focus',
          openAChatToSee: 'Open a chat to see its pictures here.',
          readingTheChat: 'Reading the chat…',
          couldnTReadThisChat: "Couldn't read this chat.",
          noPicturesYet: 'No pictures yet',
          picturesYouAttachAndScreenshots:
            'When you attach a picture or the agent takes a screenshot, it will appear here.',
          whosePictures: 'Whose pictures',
          pictures: 'Pictures',
          noPicturesFromHereYet: 'No pictures from here yet.',
          jumpToItsMessage: (caption: string, canJump: boolean) =>
            `${caption}${canJump ? ', jump to its message' : ''}`,
          jumpToMessage: 'Jump to message',
          loadingPicture: 'Loading picture',
          onAnotherMachine: 'On another machine',
          noLongerAvailable: 'No longer available',
          you: 'You',
          browserScreenshot: 'Browser screenshot',
          canvas: 'Canvas',
          theAgent: 'The agent',
        },
      },
      // src/renderer/src/components/workspace/pane/paneKinds.tsx
      paneKinds: {
        browser: 'Browser',
        terminal: 'Terminal',
        files: 'Files',
        diff: 'Diff',
        git: 'Git',
        backlog: 'Backlog',
        canvas: 'Canvas',
        library: 'Library',
        document: 'Document',
        extension: 'Extension',
      },
      // src/renderer/src/components/workspace/pane/paneTabItem.tsx
      paneTabItem: {
        close: (label: unknown) => `Close ${label}`,
        shownInASeparateWindow: (label: unknown) => `${label}: shown in a separate window`,
        anAgentIsUsingThis: (label: unknown) => `${label}: an agent is using this`,
        aTourIsReady: (label: unknown) => `${label}: a tour is ready`,
      },
      panel: {
        // src/renderer/src/components/workspace/pane/panel/ChatPanel.tsx
        chatPanel: {
          thisChat: 'This chat',
          changes: 'Changes',
          changes2: (phrase: unknown) => `Changes, ${phrase}`,
          files: 'Files',
          terminal: 'Terminal',
          branch: 'Branch',
          branchInAWorktree: (branchName: unknown) => `Branch ${branchName}, in a worktree`,
          branch2: (branchName: unknown) => `Branch ${branchName}`,
          session: 'Session',
          project: 'Project',
          library: 'Library',
          canvases: 'Canvases',
        },
        // src/renderer/src/components/workspace/pane/panel/ChatPanelFactRows.tsx
        chatPanelFactRows: {
          pullRequest: 'Pull request',
          localServer: (title: unknown) => `Local server ${title}`,
          localServersFromThisConversation: 'Local servers from this conversation',
          server: 'Server',
          permissions: 'Permissions',
          tokens: 'Tokens',
        },
        // src/renderer/src/components/workspace/pane/panel/chatPanelLaneFacts.ts
        chatPanelLaneFacts: {
          setByItsParent: 'Set by its parent',
          subagent: 'Subagent',
        },
        // src/renderer/src/components/workspace/pane/panel/ChatPanelOpenNow.tsx
        chatPanelOpenNow: {
          close: 'Close',
          openNow: 'Open now',
          agentUsingIt: 'Agent using it',
        },
        // src/renderer/src/components/workspace/pane/panel/ChatPanelSubagents.tsx
        chatPanelSubagents: {
          readOnlyItCannotChange: 'Read-only: it cannot change anything',
          readOnly: 'Read-only',
          subagents: 'Subagents',
          theMainChat: (name: unknown) => `the main chat, ${name}`,
          backTo: (value: unknown) => `Back to ${value}`,
          loadingEarlierTurns: 'Loading earlier turns…',
          loadEarlierTurnsToSee: 'Load earlier turns to see older subagents',
          mainChat: 'Main chat',
        },
        // src/renderer/src/components/workspace/pane/panel/panelFactsFixture.tsx
        panelFactsFixture: {
          claudeCode: 'Claude Code',
          opus55: 'Opus 5.5',
        },
      },
      popout: {
        // src/renderer/src/components/workspace/pane/popout/panePopOutHost.ts
        panePopOutHost: {
          thePaneDidNotOpen: 'The pane did not open in a window',
          theWindowDidNotOpen: 'The window did not open.',
        },
        // src/renderer/src/components/workspace/pane/popout/PanePopOutWindow.tsx
        panePopOutWindow: {
          thisWorkspaceIsNoLonger: 'This workspace is no longer open.',
          pane: (workspaceName: unknown) => `${workspaceName} pane`,
          workspacePane: 'Workspace pane',
          paneTabs: 'Pane tabs',
          openInThisWindow: 'Open in this window',
          loading: 'Loading…',
          paneTabActions: 'Pane tab actions',
          close: 'Close',
          closeOthers: 'Close others',
          closeToTheRight: 'Close to the right',
          moveToMainWindow: 'Move to main window',
          windowTitle: (workspaceName: string) => (workspaceName ? `${workspaceName} — pane` : 'Workspace pane'),
        },
      },
      // src/renderer/src/components/workspace/pane/WorkspacePane.tsx
      workspacePane: {
        pane: (workspaceName: unknown) => `${workspaceName} pane`,
        workspacePane: 'Workspace pane',
        backToThePanel: 'Back to the panel',
        paneTabs: 'Pane tabs',
        popOutPane: 'Pop out pane',
        restorePane: 'Restore pane',
        maximisePane: 'Maximise pane',
        closePanel: 'Close panel',
        paneTabActions: 'Pane tab actions',
        close: 'Close',
        closeOthers: 'Close others',
        closeToTheRight: 'Close to the right',
        showWindow: 'Show window',
        bringBack: 'Bring back',
        popOut: 'Pop out',
      },
      // src/renderer/src/components/workspace/pane/WorkspacePaneBody.tsx
      workspacePaneBody: {
        panelUnavailable: 'Panel unavailable',
        itsFeatureMayBeOff:
          "This pane isn't available. Its extension may be disabled, or the tab needs to be reopened.",
        shownInASeparateWindow: 'Shown in a separate window',
        showWindow: 'Show window',
        bringBack: 'Bring back',
        loadingPane: 'Loading pane',
        theOtherMachine: 'the other machine',
      },
      // src/renderer/src/components/workspace/pane/WorkspacePaneColumn.tsx
      workspacePaneColumn: {
        workspacePane: 'Workspace pane',
      },
    },
    // src/renderer/src/components/workspace/promptCacheState.ts
    promptCacheState: {
      cacheWarmLeft: (span: unknown) => `Cache warm · ${span} left`,
      theNextMessageReadsFrom: (span: unknown) => `The next message reads from cache for ${span} more.`,
      cacheExpiresIn: (span: unknown) => `Cache expires in ${span}`,
      thenTheNextMessageRe: (tokens: unknown) =>
        `Then the next message re-sends ${tokens} uncached. Compacting now is cheap.`,
      cacheExpiredAgo: (ago: unknown) => `Cache expired ${ago} ago`,
      cacheCold: 'Cache cold',
      theNextMessageReSends: (tokens: unknown) =>
        `The next message re-sends ${tokens} uncached, a compaction included. Compacting shrinks later messages.`,
      compactsByItself: 'Auto-compacts before prompt cache expires',
      autoCompactIsOn: (span: unknown) => `Cache expires in ${span}. Auto compact is on for this chat.`,
      compactsByItselfLine: (span: unknown) => `Auto-compacts before prompt cache expires · expires in ${span}`,
      aboutTokens: (tokens: string) => `~${tokens} tokens`,
      theWholeConversation: 'the whole conversation',
      underAMinute: 'under a minute',
    },
    // src/renderer/src/components/workspace/PullRequestMark.tsx
    pullRequestMark: {
      open: 'Open',
      merged: 'Merged',
      closed: 'Closed',
      allPullRequestsInThis: (length: unknown) => `All pull requests in this chat, ${length}`,
      stopWatching: (number: unknown) => `Stop watching #${number}`,
      stopWatchingPullRequest: (number: unknown) => `Stop watching pull request ${number}`,
      allPullRequestsInThis2: (length: unknown) => `All pull requests in this chat, ${length}, and Stop watching`,
      pullRequestNumber: (number: string | number) => `Pull request ${number}`,
      pullRequestNumberIn: (number: number, repoName: string) => `Pull request ${number} in ${repoName}`,
      earlierCount: (earlier: number) => `+${earlier} earlier`,
      earlierPullRequests: (earlier: number) => `${earlier} earlier pull request${earlier === 1 ? '' : 's'}.`,
      opensInTheBrowserPane: (mac: boolean) =>
        `Opens in the browser pane; ${mac ? '⌘' : 'Ctrl'}-click opens your browser.`,
      pullRequestsOpen: (openCount: number) => `${openCount} pull request${openCount === 1 ? '' : 's'} open`,
      buildDogIsWatching: 'BuildDog is watching',
      openedPR: (number: string) => `Opened PR ${number}`,
      mergedPR: (number: string) => `Merged PR ${number}`,
      watchedPR: (number: string, watchWords: string) => `PR ${number} · ${watchWords}`,
      openDraftPR: (number: string) => `Open draft PR ${number}`,
      openPR: (number: string) => `Open PR ${number}`,
      opened: (number: string) => `Opened ${number}`,
      mergedNumber: (number: string) => `Merged ${number}`,
      draft: (number: string) => `Draft ${number}`,
    },
    otherMachines: {
      // src/renderer/src/components/workspace/otherMachines/remoteSessionsModel.ts
      remoteSessionsModel: {
        running: 'Running',
        needsApproval: 'Needs approval',
        failed: 'Failed',
        done: 'Done',
        conversation: 'Conversation',
      },
      // src/renderer/src/components/workspace/otherMachines/remoteListFreshness.ts
      remoteListFreshness: {
        signedOut: 'Signed out',
        notConnected: 'Not connected',
        isNotRunning: (machine: unknown) => `${machine} is stopped. Connect it to refresh its chat list.`,
        outOfDate: 'Out of date',
        notAnswering: 'Offline',
        pairAgain: 'pair again',
        pairAgainWith: (machine: unknown) => `Pair again with ${machine} in Settings`,
        refusedThisDevice: (machine: unknown) => `${machine} revoked this device's pairing.`,
        shareNoProtocol: (machine: unknown) =>
          `${machine} runs an incompatible version of BuildDog. Update the older one.`,
        isNotAnswering: (machine: unknown) => `${machine} is offline.`,
        readAt: (ago: unknown) => `Showing chats last synced ${ago}.`,
        readEarlier: 'Showing previously synced chats.',
      },
    },
    // src/renderer/src/components/workspace/RootErrorBoundary.tsx
    rootErrorBoundary: {
      thisWindowStoppedDrawing: 'This window stopped drawing',
      yourChatsAndAgentsAre: 'Your chats and agents are still running. Reload to pick up where you were.',
      reloadWindow: 'Reload window',
    },
    sidebar: {
      // src/renderer/src/components/workspace/sidebar/BulkChatContextMenu.tsx
      bulkChatContextMenu: {
        actionsFor: (chats: unknown) => `Actions for ${chats}`,
        unstar: 'Unstar',
        star: 'Star',
        markFinishedChatsUnreadOn: 'Mark finished chats unread on every device',
        markUnread: 'Mark unread',
        retitleEachChatFromIts: 'Retitle each chat from its messages',
        regenerateTitles: 'Regenerate titles',
        putAwayAndStopAgents: 'Move to Settled and stop idle agents (skips busy chats)',
        settle: 'Settle',
        snooze: 'Snooze',
        snooze2: (chats: unknown) => `Snooze ${chats}`,
        hideUntilASetTime: 'Hide until a set time; skips busy chats',
        snoozeUntil: (toLowerCase: unknown, whenLabel: unknown) => `Snooze until ${toLowerCase}, ${whenLabel}`,
      },
      // src/renderer/src/components/workspace/sidebar/ChatListGroupingMenu.tsx
      chatListGroupingMenu: {
        byProject: 'By project',
        byStatus: 'By status',
        byDate: 'By date',
        allChats: 'All chats',
        groupChats: 'Group chats',
      },
      // src/renderer/src/components/workspace/sidebar/contextMenus.tsx
      contextMenus: {
        unSettle: 'Un-settle',
        working: 'Working',
        settle: 'Settle',
        wakeNow: 'Wake now',
        snooze: 'Snooze',
        snoozeUntil: 'Snooze until',
        moveToProject: 'Move to project',
        findAProject: 'Find a project',
        noProjectMatches: 'No project matches',
        noOtherProject: 'No other project',
        inAWorktree: 'In a worktree',
        elsewhere: 'Not here',
        autoSettle: 'Auto-settle',
        claudeOnly: 'Claude only',
        autoCompact: 'Auto compact',
        byDefault: '(default)',
        highlightColor: 'Highlight color',
        workspaceActions: (name: unknown) => `Workspace actions: ${name}`,
        open: 'Open',
        markUnread: 'Mark unread',
        rename: 'Rename',
        regenerateTitle: 'Regenerate title',
        newChatInProject: 'New chat in project',
        revealFolder: 'Reveal folder',
        on: (machineName: unknown) => `On ${machineName}`,
        missing: 'Missing',
        copyLinkToChat: 'Copy link to chat',
        moveToMainWindow: 'Move to Main Window',
        moveToNewWindow: 'Move to New Window',
        stopWatching: 'Stop watching #',
        deleteChat: 'Delete chat…',
        chatActionsOn: (title: unknown, machineName: unknown) => `Chat actions: ${title} on ${machineName}`,
        folderActions: (displayName: unknown) => `Folder actions: ${displayName}`,
        projectIcon: 'Project icon…',
        projectColor: 'Project color',
        forgetFolder: 'Forget folder…',
        unstar: 'Unstar',
        star: 'Star',
        newChatWithoutAProject: 'New chat without a project',
        resumeThisSchedule: 'Resume this schedule',
        pauseThisSchedule: 'Pause this schedule',
      },
      // src/renderer/src/components/workspace/sidebar/DraftsSection.tsx
      draftsSection: {
        drafts: 'Drafts',
        draftIn: (title: unknown, name: unknown) => `Draft: ${title}, in ${name}`,
        deleteDraft: 'Delete draft',
        deleteDraft2: (title: unknown) => `Delete draft: ${title}`,
        noProject: 'No project',
      },
      // src/renderer/src/components/workspace/sidebar/ProjectIconDialog.tsx
      projectIconDialog: {
        detected: 'Detected',
        imageFile: 'Image file',
        monogram: 'Monogram',
        iconFor: (name: unknown) => `Icon for ${name}`,
        iconSource: 'Icon source',
        sVGPNGJPEGGIFWebP: 'Use an SVG, PNG, JPEG, GIF, WebP, ICO or ICNS file of up to 1 MB.',
        letters: 'Letters',
        monogramColor: 'Monogram color',
        noLogoFound: 'No logo was found in the project’s folder, so the folder icon is shown.',
        cancel: 'Cancel',
        save: 'Save',
        chooseAnother: 'Choose another…',
        chooseFile: 'Choose file…',
        thatFileCannotBeA:
          'That file cannot be a project icon: it is over 1 MB, not an image, or an SVG with scripts or outside references.',
      },
      // src/renderer/src/components/workspace/sidebar/restGesture.ts
      restGesture: {
        isStillWorking: (name: unknown) => `${name} is still working`,
        itCanBeSnoozedOnce: 'It can be snoozed once its agents finish.',
        wasNotSettled: (name: unknown) => `${name} was not settled`,
        wasNotSnoozed: (name: unknown) => `${name} was not snoozed`,
        anAgentInItIs: 'An agent in it is working. Settle it once it has finished.',
        itChangedJustNowLook: 'It changed just now. Look at it again.',
      },
      // src/renderer/src/components/workspace/sidebar/rowParts.tsx
      rowParts: {
        on: (short: unknown) => `On ${short}`,
        startedByASchedule: 'Started by a schedule',
        workingFor: 'Working for ',
        worktree: (cwd: unknown) => `Worktree · ${cwd}`,
        aWorktreeOfItsOwn: 'Dedicated Git worktree',
        on2: (branch: unknown) => `On ${branch}`,
        worktree2: ' (worktree)',
      },
      // src/renderer/src/components/workspace/sidebar/ScheduledAgentRow.tsx
      scheduledAgentRow: {
        paused: 'Paused',
        pausedWithEveryScheduledAgent: 'Paused (all scheduled agents are paused)',
        nextRun: (nextFull: unknown) => `Next run ${nextFull}`,
        runsNext: (when: unknown) => `Runs next ${when}`,
        closeStopsTheSchedule: 'Close — stops the schedule',
        closeScheduledAgent: (title: unknown) => `Close scheduled agent: ${title}`,
        scheduledAgentIn: (
          title: string,
          project: string,
          machine: string | null,
          schedule: string,
          status: string | null,
          allPaused: boolean,
        ) =>
          `Scheduled agent: ${title}, in ${project}${machine ? ` on ${machine}` : ''}. ${schedule}.${status ? ` ${status}.` : ''}${allPaused ? ' All scheduled agents paused.' : ''}`,
        scheduledAgentActions: (title: unknown) => `Scheduled agent actions: ${title}`,
        open: 'Open',
        runNow: 'Run now',
        closeSchedule: 'Close schedule',
        runInProgress: 'Run in progress',
        runWaitingOnYou: 'Run waiting on you',
        lastRunFailed: (failure: unknown) => `Last run failed — ${failure}`,
        waiting: (waiting: unknown) => `Waiting: ${waiting}`,
        resumeSchedule: 'Resume schedule',
        pauseSchedule: 'Pause schedule',
        weekdaysShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        monthsShort: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
        resumeItRunsAgainOnce: 'Resume — it runs again once scheduled agents are no longer all paused',
        resumeItRunsNextAt: 'Resume — it runs next at its next time; times missed while paused are not made up',
        pauseNoRunsAtIts: 'Pause — no runs at its times until resumed; a run already going carries on',
      },
      // src/renderer/src/components/workspace/sidebar/ScheduledPauseControls.tsx
      scheduledPauseControls: {
        resumeScheduledAgents: 'Resume scheduled agents',
        pauseAllScheduledAgents: 'Pause all scheduled agents',
        resume: 'Resume',
      },
      // src/renderer/src/components/workspace/sidebar/TerminalLineView.tsx
      terminalLineView: {
        on: (machineName: unknown) => `On ${machineName}`,
        remote: (machineName: unknown) => `Remote: ${machineName}`,
        directoryRemoved: (cwd: unknown) => `Directory removed — ${cwd}`,
        directoryRemoved2: 'Directory removed',
        removed: 'Removed',
        openThisAgentSDiff: (srText: unknown) => `Open this agent\u2019s diff. ${srText}`,
        needsYourInput: 'Needs your input',
        agentWorking: 'Agent working',
        agentFailed: 'Agent failed',
        remoteTerminal: 'Remote terminal',
        terminal: 'Terminal',
      },
      // src/renderer/src/components/workspace/sidebar/chatMenuTooltips.ts
      chatMenuTooltips: {
        yourFileManager: 'your file manager',
        openThisChat: 'Open this chat',
        followHere: (machineName: string) => `Follow here; it runs on ${machineName}`,
        markLatestReplyUnread: 'Mark latest reply unread on every device',
        renameThisChat: 'Rename this chat',
        renameOnThisComputerOnly: 'Rename on this computer only',
        nameItAgain: 'Name it again from the first message',
        newChatWithNoProject: 'New chat with no project',
        newChatInThisProjectOn: (machineName: string) => `New chat in this project on ${machineName}`,
        newChatInThisProject: 'New chat in this project',
        showFolderIn: (fileManager: string) => `Show folder in ${fileManager}`,
        folderIsOn: (machineName: string) => `Folder is on ${machineName}`,
        folderNoLongerExists: 'Folder no longer exists',
        copyALinkToThisChat: 'Copy a link to this chat',
        openInItsOwnWindow: 'Open in its own window',
        moveBackToTheMainWindow: 'Move back to the main window',
        star: (starred: boolean, syncsTo: string | null | undefined) =>
          `${starred ? 'Unstar' : 'Pin to the top; never auto-settles'}${syncsTo === undefined ? '' : syncsTo === null ? ' (this computer only)' : ` (syncs to ${syncsTo})`}`,
        stopWatchingPr: (pullRequest: number) => `Stop watching PR #${pullRequest}`,
        resumeTheSchedule: 'Resume the schedule',
        pauseTheSchedule: 'Pause the schedule; this chat carries on',
        waitsForTheAgentsToFinish: 'Waits for the agents to finish',
        putAwayAndStopItsAgents: 'Put away and stop its agents. A new message brings it back.',
        bringBackToTheList: 'Bring back to the list',
        hideUntilATimeYouPick: 'Hide until a time you pick; agents pause',
        until: (label: string, whenLabel: string) => `Until ${label.toLowerCase()}, ${whenLabel}`,
        bringBackToTheListNow: 'Bring back to the list now',
        fileUnderAnotherProjectOn: (machineName: string) =>
          `File under another project on ${machineName}; its agent works there from the next turn`,
        fileUnderAnotherProject: 'File under another project; its agent works there from the next turn',
        moveTo: (project: string) => `Move to ${project}`,
        itIsInThisProject: 'It is in this project',
        worksInAWorktree: 'Works in a worktree of its project, which stays where it is',
        runsOnAnSshMachine: 'Runs on an SSH machine or in WSL, where it stays',
        settleAfter: (days: number) =>
          `Settle after ${days === 1 ? 'a day' : `${days} days`} idle, or when its PRs merge`,
        compactWhileIdle: (byDefault: boolean) =>
          `Compact while idle, before the cache expires (100k+ tokens)${byDefault ? '. Follows the default in Settings until switched here' : ''}`,
        claudeChatsOnly: 'Claude chats only',
        highlight: (colorLabel: string | null, syncsTo: string | null | undefined) =>
          `${colorLabel === null ? 'Remove highlight' : `Highlight ${colorLabel.toLowerCase()}`}${syncsTo === undefined ? '' : syncsTo === null ? ' (this computer only)' : ` (syncs to ${syncsTo})`}`,
        deleteChatAndHistoryOn: (machineName: string) => `Delete chat and history on ${machineName} for good`,
        deleteChatAndHistory: 'Delete chat and history for good',
      },
      // src/renderer/src/components/workspace/sidebar/conversationLines.ts
      conversationLines: {
        runtimeChat: (runtime: string) => `${runtime} chat`,
        chat: 'Chat',
        needsApproval: 'Needs approval',
        askedAQuestion: 'Asked a question',
        failed: 'Failed',
        thinking: 'Thinking',
        starting: 'Starting',
        ready: 'Ready',
      },
      // src/renderer/src/components/workspace/sidebar/dateSections.ts
      dateSections: {
        today: 'Today',
        yesterday: 'Yesterday',
        previous7Days: 'Previous 7 days',
        previous30Days: 'Previous 30 days',
        older: 'Older',
      },
      // src/renderer/src/components/workspace/sidebar/folderGroups.ts
      folderGroups: {
        noFolder: 'No folder',
      },
      // src/renderer/src/components/workspace/sidebar/rowStyle.ts
      rowStyle: {
        workspaceNeedsInput: 'Workspace needs input',
        workspaceAgentsWorking: 'Workspace agents working',
        workspaceAgentFailed: 'Workspace agent failed',
        workspaceIdle: 'Workspace idle',
      },
      // src/renderer/src/components/workspace/sidebar/useRemoteScheduledAgents.ts
      useRemoteScheduledAgents: {
        itsChatIsStartingOn: (machineName: unknown) => `Its chat is starting on ${machineName}.`,
        itStartsNoRunsOn: (machineName: unknown) => `It starts no runs on ${machineName} until resumed.`,
        itRunsOnAtIts: (machineName: unknown) => `It runs on ${machineName} at its next time.`,
        itWillNotRunOn: (machineName: unknown) => `It will not run on ${machineName} again.`,
      },
    },
    // src/renderer/src/components/workspace/SidebarAccountBar.tsx
    sidebarAccountBar: {
      notSignedIn: 'Not signed in',
      tryAgain: 'Try again',
      remote: 'Remote',
      sessions: 'Sessions',
      processes: 'Processes',
      signOut: 'Sign out',
      signIn: 'Sign in',
      account: 'Account',
      settings: 'Settings',
      usage: 'Usage',
      /** The signed-out menu's header: the app and the version it runs. */
      appAndVersion: (version: string | null) => (version ? `BuildDog ${version}` : 'BuildDog'),
      /** The Usage row's figure: what today has cost so far. */
      spentToday: (amount: string) => `${amount} today`,
      yourAccount: 'Your account',
      accountName: (accountName: string) => `Account · ${accountName}`,
    },
    // src/renderer/src/components/workspace/SidebarChrome.tsx
    sidebarChrome: {
      search: 'Search',
      applicationMenu: 'Application menu',
      menu: 'Menu',
      keepSidebarOpen: 'Keep sidebar open',
      collapseSidebar: 'Collapse sidebar',
      back: 'Back',
      forward: 'Forward',
    },
    // src/renderer/src/components/workspace/TabPromptPeek.tsx
    tabPromptPeek: {
      lastMessageIn: (tabLabel: unknown) => `Last message in ${tabLabel}`,
    },
    // src/renderer/src/components/workspace/terminalLines.ts
    terminalLines: {
      idle: 'Idle',
      uncommittedHereSince: (pullRequest: number | null) =>
        `uncommitted here since ${pullRequest !== null ? `pull request #${pullRequest} was merged` : 'its pull request was merged'}`,
      changedOnBranch: (branch: string | null) =>
        `changed on ${branch ?? 'this branch'}; this terminal shares the checkout, so a person or another terminal may have made some of it`,
      agentsWorktree: (name: string, runtime: string | null) => `${name}’s worktree${runtime ? ` (${runtime})` : ''}`,
      noFilesChanged: 'No files changed',
      changedByThisTerminalWhich: 'changed by this terminal, which has a worktree of its own',
      uncommittedInThisFolderThis: 'uncommitted in this folder; this terminal has no branch of its own',
      detachedHEAD: 'Detached HEAD',
      agent: 'Agent',
      terminal: 'Terminal',
    },
    // src/renderer/src/components/workspace/ToastHost.tsx
    toastHost: {
      wantsAccess: (deviceName: unknown) => `${deviceName} wants access`,
      pairRequestFrom: (shortMachineName: unknown) => `Pair request from ${shortMachineName}`,
      answerItFromTheRemote: 'Open Remote in the top bar to respond.',
      remoteStoppedServing: 'Remote stopped serving',
      remoteIsServingAgain: 'Remote is serving again',
      machinePaired: (machineName: unknown) => `Paired with ${machineName}`,
      machineRemoved: (machineName: unknown) => `Removed ${machineName}`,
      declined: (machine: unknown) => `${machine} declined`,
      didNotAnswerInTime: (machine: unknown) => `Pairing request to ${machine} timed out`,
      pairingWithDidNotComplete: (machine: unknown) => `Pairing with ${machine} did not complete`,
      revokedThisDevice: (machineName: unknown) => `${machineName} revoked this device`,
      pairAgainFromTheMesh: 'Pair again in Settings → Remote to reconnect.',
    },
    topbar: {
      // src/renderer/src/components/workspace/topbar/RemotePopover.tsx
      remotePopover: {
        noMachinesConnected: 'No machines connected.',
        scanTheTailnetAndPair: 'Scan the tailnet and pair another machine',
        notConnectedToTailscaleNothing: 'Not connected to Tailscale — nothing to scan',
        addAMachine: 'Add a machine…',
        remoteSettings: 'Remote settings',
        couldNotRevoke: (deviceName: unknown) => `Could not revoke ${deviceName}`,
        connected: 'Connected',
        revokeMustPairAgain: (shortMachineName: unknown) => `Revoke ${shortMachineName} (must pair again)`,
        revoke: (deviceName: unknown) => `Revoke ${deviceName}`,
        couldNotCheck: (name: unknown) => `Could not check ${name}`,
        disconnected: (name: unknown) => `${name} disconnected`,
        revokeInThatMachineS: (deviceName: unknown) =>
          `Revoke “${deviceName}” in that machine's Remote settings to end this device's access.`,
        couldNotDisconnect: (name: unknown) => `Could not disconnect ${name}`,
        notConnectedToTailscale: 'Not connected to Tailscale',
        answering: 'Connected',
        revokedThere: 'Pairing revoked',
        notAnswering: 'Offline',
        checking: (name: unknown) => `Checking ${name}…`,
        checkWhetherIsAnswering: (name: unknown) => `Check connection to ${name}`,
        tookBackItsPairingAsk: (name: unknown) => `${name} revoked this pairing. Click to pair again.`,
        removeFromThisDevice: (name: unknown) => `Remove ${name} from this device`,
        pairAgain: 'Pair again',
        connectedFor: (elapsed: string) => `Connected for ${elapsed}`,
        lastSeen: (ago: string) => `Last seen ${ago}`,
      },
      // src/renderer/src/components/workspace/topbar/remoteGlyph.ts
      remoteGlyph: {
        pairRequestWaiting: 'Remote — a pairing request is waiting',
        notConnectedWithError: (error: unknown) => `Remote — not connected to Tailscale. ${error}`,
        notConnected: 'Remote — not connected to Tailscale',
        oneMachineConnected: '1 machine connected',
        machinesConnected: (count: unknown) => `${count} machines connected`,
        liveDegraded: (machines: unknown) => `Remote — live · ${machines} · a machine revoked this pairing`,
        live: (machines: unknown) => `Remote — live · ${machines}`,
      },
      // src/renderer/src/components/workspace/topbar/SessionsPopover.tsx
      sessionsPopover: {
        noSessions: 'No sessions',
        starredWorkspace: 'Starred workspace',
        stopAllSessionsIn: (length: unknown, label: unknown) => `Stop all ${length} sessions in ${label}`,
        stopAll: 'Stop all',
        open: 'Open',
        pauseToFreeMemoryReopen: 'Pause to free memory; reopen to resume',
        pause: (label: unknown) => `Pause ${label}`,
        dismiss: 'Dismiss',
        stop: 'Stop',
        needsInputWaiting: (waited: string) => `Needs input · waiting ${waited}`,
        needsInput: 'Needs input',
        working: 'Working',
        exitCode: (code: number) => `Exit ${code}`,
        idle: 'idle',
      },
      // src/renderer/src/components/workspace/topbar/ProcessesPopover.tsx
      processesPopover: {
        nothingRunning: 'No agent processes are running',
        nothingRunningBody: 'When an agent leaves a program or browser tab open, it will be listed here.',
        notOnWindows: 'BuildDog cannot list the programs its agents start on Windows yet.',
        couldNotRead: 'Could not read this machine’s programs',
        couldNotReadBody: 'BuildDog will try again in a moment.',
        browserTabs: 'Browser tabs',
        programs: 'Programs agents started',
        chatNoLongerOpen: 'Chat no longer open',
        leftBehind: 'Left behind',
        leftBehindHint: 'The chat that started it was settled or removed, and this kept running.',
        agentIdle: 'Agent idle',
        agentIdleHint: 'Its chat is open and the agent is idle.',
        onItsOwn: 'Running on its own',
        onItsOwnHint: 'This runs apart from its agent and keeps running after the chat ends.',
        withItsAgent: 'With its agent',
        withItsAgentHint: 'Stopping it may interrupt the agent’s work.',
        playingSound: 'Playing sound',
        inView: 'On screen',
        running: (age: unknown) => `running ${age}`,
        open: (age: unknown) => `open ${age}`,
        usedAgo: (duration: unknown) => `used ${duration} ago`,
        closes: (when: unknown) => `closes ${when}`,
        moreProcesses: (count: number) => (count === 1 ? '+1 process' : `+${count} processes`),
        minutes: (count: number) => (count === 1 ? '1 minute' : `${count} minutes`),
        hours: (count: number) => (count === 1 ? '1 hour' : `${count} hours`),
        days: (count: number) => (count === 1 ? '1 day' : `${count} days`),
        stop: 'Stop',
        stopNamed: (name: unknown) => `Stop ${name}`,
        stopAllLeftBehind: 'Stop all left behind',
        stopAllLeftBehindIn: (count: unknown, label: unknown) => `Stop all ${count} left behind in ${label}`,
        stopAll: 'Stop all',
        confirmStop: (count: number) =>
          count === 1 ? 'Stop 1 program left behind?' : `Stop ${count} programs left behind?`,
        confirmStopButton: (count: number) => `Stop ${count}`,
        cancel: 'Cancel',
        notAllowed: "Process controls aren't available here",
        notAllowedBody: 'Only the owner on the host machine can list or stop running processes.',
        close: 'Close',
        closeNamed: (name: unknown) => `Close ${name}`,
        couldNotStop: (count: number) =>
          count === 1 ? 'One program could not be stopped.' : `${count} programs could not be stopped.`,
        notStoppedChanged: 'This process already exited.',
        commandTooltip: (pid: unknown, command: unknown) => `Process ${pid}: ${command}`,
        inFolder: (cwd: unknown) => `In ${cwd}`,
      },
    },
    // src/renderer/src/components/workspace/useConversationPullRequests.ts
    useConversationPullRequests: {
      pullRequestOpenedButThis: (url: unknown) =>
        `Pull request opened (${url}), but this copy of BuildDog can't record it.`,
      pullRequestOpenedButCouldn: (url: unknown, value: unknown) =>
        `Pull request opened (${url}), but couldn't record it: ${value}`,
      thisStudioCannotStopThe: 'This copy of BuildDog cannot stop the watch.',
    },
    // src/renderer/src/components/workspace/useLocalServers.ts
    useLocalServers: {
      couldNotBeStarted: (reason: string) => `The server could not be started: ${reason}`,
      couldNotBeStopped: (reason: string) => `The server could not be stopped: ${reason}`,
      couldNotBeRemoved: (reason: string) => `The server could not be removed: ${reason}`,
      thisCopyCannotManageLocalServers: "this copy of BuildDog can't manage local servers.",
    },
    // src/renderer/src/components/workspace/WindowControls.tsx
    windowControls: {
      windowControls: 'Window controls',
      minimize: 'Minimize',
      minimizeWindow: 'Minimize window',
      restore: 'Restore',
      maximize: 'Maximize',
      restoreWindow: 'Restore window',
      maximizeWindow: 'Maximize window',
      close: 'Close',
      closeWindow: 'Close window',
    },
    // src/renderer/src/components/workspace/workspaceAsideColumn.tsx
    workspaceAsideColumn: {
      resizePanel: (label: unknown) => `Resize ${label} panel`,
    },
    // src/renderer/src/components/workspace/WorkspaceBand.tsx
    workspaceBand: {
      openSidebar: 'Open sidebar',
      search: 'Search',
      newChat: 'New chat',
    },
    // src/renderer/src/components/workspace/WorkspaceLayout.tsx
    workspaceLayout: {
      noAgentListedYet: (machineName: unknown) => `${machineName} lists no agent in this chat yet.`,
      panelUnavailable: 'Panel unavailable',
      itsFeatureMayBeOff: "This pane isn't available. Its extension may be disabled, or the tab needs to be reopened.",
      on: (name: unknown) => `On ${name}`,
      paused: 'Paused',
      working: 'Working',
      failed: 'Failed',
      needsApproval: 'Needs approval',
      askedAQuestion: 'Asked a question',
      loadingPanel: 'Loading panel…',
      anAgentIsUsingThis: ', an agent is using this',
      unsavedChanges: 'Unsaved changes',
      terminal: (label: unknown) => `${label} terminal`,
      chat: 'Chat',
      idle: 'Idle',
      chatAgent: 'Chat agent',
      newAgent: 'New agent',
      openModuleSettings: 'Open extension settings',
      tabActions: (getName: unknown) => `Tab actions: ${getName}`,
      rename: 'Rename',
      hideTab: 'Hide tab',
      hideAll: 'Hide all',
      closeOtherTabs: 'Close other tabs',
      replayConversation: 'Replay conversation',
      continueInTerminal: 'Continue in terminal',
      color: 'Color',
      runningInAGitWorktree: 'Running in a git worktree',
      worktreeRemovedNNewTerminalsOpen: (cwd: string) =>
        `Worktree removed — ${cwd}\nNew terminals open in the main checkout.`,
      aPairedMachine: 'a paired machine',
      directoryRemoved: (cwd: string) => `Directory removed — ${cwd}`,
      worktreeBranch: (branch: string) => `Worktree · ${branch}`,
    },
    // src/renderer/src/components/workspace/WorkspaceManager.tsx
    workspaceManager: {
      settings: 'Settings',
      usage: 'Usage',
      extensions: 'Extensions',
      newChatUnavailable: 'New chat unavailable',
      theSoloLayoutTemplateIs: "Couldn't create the chat because the default layout failed to load. Reload the window.",
      signInFailed: 'Sign-in failed',
      moveToNewWindowFailed: 'Move to new window failed',
      couldNotOpenExtensionLink: 'Couldn’t open that extension link',
      stoppedWithAnError: (name: unknown) => `${name} stopped with an error`,
      aChatYouStartedStopped: 'A chat you started stopped with an error',
      itIsInTheSidebar: 'Open it from the sidebar to see the error.',
      onlyAChatRunsOn: (label: unknown) => `Only a chat runs on ${label}`,
      terminalsOnlyRunOnThis: 'Terminals only run on this computer. Pick a chat engine instead.',
      couldNotStartWithoutA: 'Could not start without a project',
      couldNotCloneTheRepository: 'Could not clone the repository.',
      cloned: (newChatFolderLabel: unknown) => `Cloned ${newChatFolderLabel}`,
      selectedInNewChat: (path: unknown) => `${path} — selected in New chat.`,
      theProjectCouldNotBe: 'The project could not be created.',
      wasNotCreated: (id: unknown) => `${id} was not created`,
      theChatWasNotStarted: 'The chat was not started',
      itsFolderCouldNotBe: 'Its folder could not be made.',
      startedInTheBackground: 'Started in the background',
      open: 'Open',
      couldNotStartAChat: (machineName: unknown) => `Could not start a chat on ${machineName}`,
      chatNotStarted: 'Chat not started',
      aChatAgentInWslStartsThere: (machineName: unknown) =>
        `A chat agent in ${machineName} runs on that distribution’s own BuildDog server. Start it from New chat with ${machineName} picked, or start a terminal agent here.`,
      thatFolderIsOnAnSshMachine:
        'That folder is on an SSH machine. Connect it in Settings ▸ Machines, then pick it in New chat.',
      startedOnButNoPane: (machineName: unknown) => `Started on ${machineName}, but couldn't open the chat pane`,
      findItInTheSidebar: (title: unknown) => `Find "${title}" in the sidebar.`,
      chatStartedOn: (machineName: unknown) => `Chat started on ${machineName}`,
      in: (title: unknown, remoteWorkspaceName: unknown, value: unknown) =>
        `${title} in ${remoteWorkspaceName}${value}`,
      noOtherChatsAreWaiting: 'No other chats are waiting on you',
      noChatsAreWaitingOn: 'No chats are waiting on you',
      signInDidNotOpen: 'Sign-in did not open',
      stopTheSessionIn: (label: unknown) => `Stop the session in ${label}?`,
      stopAllSessionsIn: (length: unknown, label: unknown) => `Stop all ${length} sessions in ${label}?`,
      stopAll: 'Stop all',
      thatLinkMatchesChatsOn: 'That link matches chats on more than one machine',
      openTheChatFromThe: (join: unknown) => `Open the chat from the sidebar: ${join}.`,
      thatChatIsnTOn: "That chat isn't on this machine",
      itWasClosedHereOr: 'It was closed here, or started on another computer.',
      rail: (surfaceLabel: unknown) => `${surfaceLabel} rail`,
      loadingNewChat: 'Loading new chat',
      saved: 'Saved',
      scheduled: 'Scheduled',
      loadingSurface: 'Loading surface',
      noWorkspaceOpen: 'No workspace open',
      newChat: 'New chat',
      thisChat: 'this chat',
      worktreeNeedsAProject: 'Worktree needs a project',
      openAProjectFolderBefore: 'Open a project folder before spawning an agent on a worktree.',
      worktreeNeedsAGitRepository: 'Worktree needs a git repository',
      thisProjectIsNotA: 'This project is not a git repository, so an agent worktree cannot be created.',
      worktreeNameInvalid: 'Worktree name invalid',
      doesNotReduceToA: (name: unknown) => `"${name}" does not reduce to a usable worktree name.`,
      agentWorktreeFailed: 'Agent worktree failed',
      terminal: 'Terminal',
      editor: 'Editor',
      openingSignIn: 'Opening sign-in.',
      checkingAccount: 'Checking account.',
    },
    // src/renderer/src/components/workspace/workspaceManagerHelpers.ts
    workspaceManagerHelpers: {
      agent: 'Agent',
      gitTerminal: 'Git terminal',
      worktreeTerminal: 'Worktree terminal',
      terminal: 'Terminal',
      otherSessions: 'Other sessions',
    },
    // src/renderer/src/components/workspace/WorkspaceSidebar.tsx
    workspaceSidebar: {
      started: 'Started',
      itsChatIsInThe: 'Open the new chat from the sidebar.',
      didNotRun: 'Did not run',
      scheduledAgentClosed: 'Scheduled agent closed',
      notClosed: 'Not closed',
      itsMachineDoesNotTakeSettle: (machineName: unknown) => `${machineName} can't settle chats from here.`,
      wasNotSettled: (title: unknown) => `${title} was not settled`,
      notMarkedUnread: 'Not marked unread',
      wasNotSettled2: (name: unknown) => `${name} was not settled`,
      wasNotBroughtBack: (name: unknown) => `${name} was not brought back`,
      isStillWorking: (name: unknown) => `${name} is still working`,
      itCanBeSettledOnce: 'It can be settled once its agents finish.',
      wasNotRenamed: (name: unknown) => `${name} was not renamed`,
      thereSNothingInIt: 'Send a message first before generating a title.',
      wasNotRenamed2: (before: unknown) => `${before} was not renamed`,
      agentNotMoved: 'Agent not moved',
      alreadyHasThisAgentDrop: (name: unknown) => `${name} already has this agent. Drop it on New chat instead.`,
      chatsWereNotRenamed: (length: unknown) => `${length} chats were not renamed`,
      moreActions: 'More actions',
      chatActions: 'Chat actions',
      wakeNow: 'Wake now',
      wake: (title: unknown) => `Wake ${title}`,
      settleOnceItsAgentsFinish: 'Settle once its agents finish',
      settle: 'Settle',
      settle2: (title: unknown) => `Settle ${title}`,
      wakes: (relativeFromNow: unknown, toLocaleString: unknown) => `Wakes ${relativeFromNow} (${toLocaleString})`,
      idle: (idleSince: unknown, toLocaleString: unknown) => `Idle ${idleSince} (${toLocaleString})`,
      starred: 'Starred',
      rename: (title: unknown) => `Rename ${title}`,
      snoozed: ' (snoozed)',
      needsYourInput: ' (needs your input)',
      finishedWhileYouWereAway: ' (finished while you were away)',
      snoozed2: 'Snoozed',
      snoozedChatsIn: (displayName: unknown) => `Snoozed chats in ${displayName}`,
      scheduledAgents: 'Scheduled agents',
      scheduled: 'Scheduled',
      working: 'Working',
      chatsWorking: 'Chats working',
      chatsByStatus: 'Chats by status',
      chatsByDate: 'Chats by date',
      allChats: 'All chats',
      chatsFrom: (toLowerCase: unknown) => `Chats from ${toLowerCase}`,
      snoozedChats: 'Snoozed chats',
      remoteWorkspace: 'remote workspace',
      workspacesWithNoFolder: 'Workspaces with no folder',
      folderMissing: 'Folder missing',
      missing: 'Missing',
      folderActions: 'Folder actions',
      folderActions2: (displayName: unknown) => `Folder actions: ${displayName}`,
      workspaces: 'Workspaces',
      resizeSidebar: 'Resize sidebar',
      newChat: 'New chat',
      newScheduledAgentAllPaused: 'New scheduled agent (all paused)',
      newScheduledAgent: 'New scheduled agent',
      starredWorkspaces: 'Starred workspaces',
      forgetFolder: (folderDisplayName: unknown) => `Forget folder “${folderDisplayName}”?`,
      closesWorkspaceAndRemovesIt: (count: number) =>
        `Closes ${count} workspace${count === 1 ? '' : 's'} and removes it from recents. Files on disk are kept.`,
      cancel: 'Cancel',
      forgetFolder2: 'Forget folder',
      workspaceActions: 'Workspace actions',
      unSettle: 'Un-settle',
      unSettle2: (name: unknown) => `Un-settle ${name}`,
      wake2: (name: unknown) => `Wake ${name}`,
      settle3: (name: unknown) => `Settle ${name}`,
      watchingPullRequest: (number: unknown) => `Watching pull request #${number}`,
      justNow: 'just now',
      woke: (value: unknown) => `Woke ${value}`,
      woke2: 'Woke',
      agentsResident: ' (agents resident)',
      anAgentOpenedSomethingFor: ' (agent opened a file or preview)',
      settled: ' (settled)',
      worktreeFreedAfterMergeRestored: 'Worktree freed after merge · restored when you open the chat',
      agentWorking: 'Agent working',
      watchingPullRequest2: (watching: unknown) => `Watching pull request #${watching}`,
      wakesInWhen: (when: string) => `Wakes in ${when}`,
      idleAgo: (ago: string) => `Idle ${ago}`,
      onMachine: (machine: string, notOpenHere: boolean) => ` (on ${machine}${notOpenHere ? ', not open here)' : ''}`,
      moreTerminals: (count: number) => `+${count} more ${count === 1 ? 'terminal' : 'terminals'}`,
      dropToExtract: 'Drop to extract',
      thisChat: 'This chat',
      paused: 'Paused',
      resumed: 'Resumed',
      notPaused: 'Not paused',
      notResumed: 'Not resumed',
      noFolder: 'No folder',
      workspace: 'Workspace',
      wasNotWoken: (title: unknown) => `${title} was not woken`,
      wasNotSnoozed: (title: unknown) => `${title} was not snoozed`,
      wasNotStarred: (title: unknown) => `${title} was not starred`,
      wasNotUnstarred: (title: unknown) => `${title} was not unstarred`,
      wasNotDeleted: (title: unknown) => `${title} was not deleted`,
      wasNotMoved: (title: unknown) => `${title} was not moved`,
      highlightWasNotChanged: (title: unknown) => `${title}'s highlight was not changed`,
      pullRequestIsStillWatched: (title: unknown) => `${title}'s pull request is still watched`,
      autoSettleWasNotChangedFor: (title: unknown) => `Auto-settle was not changed for ${title}`,
      autoCompactWasNotChangedFor: (title: unknown) => `Auto compact was not changed for ${title}`,
      lastTyped: (label: string, ago: string | null) => `${label}${ago ? ` · last typed ${ago}` : ''}`,
    },
    // src/renderer/src/components/workspace/BandPanelToggle.tsx
    bandPanelToggle: {
      closePanel: 'Close panel',
      openPanel: 'Open panel',
    },
    // src/renderer/src/components/workspace/openInEditorTargets.ts
    openInEditorTargets: {
      fileManager: 'File manager',
    },
  },
  worktree: {
    // src/renderer/src/components/worktree/WorktreeManager.tsx
    worktreeManager: {
      missingOnDisk: 'Missing on disk',
      prunable: 'Prunable',
      locked: 'Locked',
      forceRemoveWorktree: 'Force remove worktree?',
      typeRemoveToConfirm: 'Type "remove" to confirm',
      forceRemove: 'Force remove',
      discardTheChanges: 'Discard the changes?',
      discardChanges: 'Discard changes',
      remove: (id: unknown) => `Remove ${id}?`,
      deletesTheFolderNothingUncommitted:
        "Deletes the folder; nothing uncommitted is lost. The next chat's worktree starts without dependencies.",
      remove2: 'Remove',
      releaseTheAgentLock: 'Release the agent lock?',
      releaseLock: 'Release lock',
      worktrees: 'Worktrees',
      worktreeListActions: 'Worktree list actions',
      refresh: 'Refresh',
      pruneStaleMetadata: 'Prune stale metadata',
      cleanUpMergedAgentWorktrees: 'Clean up merged agent worktrees',
      name: 'Name',
      branch: 'Branch',
      baseRef: 'Base ref',
      worktreeBaseRef: 'Worktree base ref',
      hEAD: 'HEAD',
      copyWorktreeincludeFiles: 'Copy .worktreeinclude files',
      cancel: 'Cancel',
      createWorktree: 'Create worktree',
      loadingWorktrees: 'Loading worktrees',
      loadingWorktrees2: 'Loading worktrees…',
      noWorktreesReportedByGit: 'No worktrees reported by Git.',
      removeFromTheWorktreePool: 'Remove from the worktree pool…',
      actionsForWorktree: (branchLabel: unknown) => `Actions for worktree ${branchLabel}`,
      revealInFileManager: 'Reveal in file manager',
      openTerminalHere: 'Open terminal here',
      openAsWorkspace: 'Open as workspace',
      releaseAgentLock: 'Release agent lock…',
      removeWorktree: 'Remove worktree',
      onlyTheDefaultCheckoutAdd:
        'This repository has only its default checkout. Add a worktree to run agents side by side.',
      worktreeHasUncommittedChanges: <T>(branch: T, word: T) =>
        ['Worktree ', branch, ' has uncommitted changes that will be lost. Type ', word, ' to confirm.'] as const,
      uncommittedChangesAreDeleted: <T>(branch: T) =>
        ['Uncommitted changes in ', branch, ' are deleted; commits stay. The worktree returns to the pool.'] as const,
      worktreeIsLockedByAnAgent: <T>(branch: T) =>
        [
          'Worktree ',
          branch,
          ' is locked by an agent in another BuildDog profile. Release it only if that profile no longer uses it.',
        ] as const,
      enterAWorktreeNameAnd: 'Enter a worktree name and branch.',
      revealedWorktreePath: 'Revealed worktree path.',
      openedTerminalInWorktree: 'Opened terminal in worktree.',
      removeCancelled: 'Remove cancelled.',
      done: 'Done.',
      removed: 'Removed.',
      newWorktree: '+ New worktree',
      featureLogin: 'feature-login',
      defaultCheckout: 'default checkout',
      missing: 'missing',
      prunable2: 'prunable',
      locked2: 'locked',
      uncommitted: (count: number) => `${count} uncommitted`,
      inTheWorktreePool: 'in the worktree pool, ready to reuse',
      uncommittedChanges: (changedPaths: number | null | undefined) =>
        `${changedPaths ?? 'some'} uncommitted change${changedPaths === 1 ? '' : 's'}`,
      needsALook: 'needs a look',
      heldInTheWorktreePool: (why: string) => `held in the worktree pool: ${why}`,
      worktreePoolState: (state: string) => `worktree pool: ${state}`,
      keptCommitsNotOn: (uniqueCommits: number | null | undefined, defaultRef: string | null) =>
        `kept: ${uniqueCommits ?? 'some'} commit${uniqueCommits === 1 ? '' : 's'} not on ${defaultRef ?? 'the default branch'}`,
      mergedWillBeCleanedUp: 'merged, will be cleaned up',
      unusedWillGoBack: 'unused, will go back to the worktree pool',
      keptInTheWorktreePool: (detail: string | null | undefined) =>
        `kept in the worktree pool: ${detail ?? 'it holds work'}`,
      keptNoDefaultBranch: 'kept: no default branch to compare with',
      keptIgnoredFiles: (detail: string | null | undefined) =>
        `kept: ignored files that may be work (${detail ?? 'unlisted'})`,
      keptEditsHidden: (detail: string | null | undefined) =>
        `kept: edits hidden from git status (${detail ?? 'unlisted'})`,
      keptUsedWithinTheLastHour: 'kept: used within the last hour',
      keptCouldNotBeChecked: 'kept: could not be checked',
      worktreeWorkspaceName: (branch: string) => `Worktree: ${branch}`,
      cleanupSummary: (removed: number, returned: number, branches: number, kept: number) =>
        `${removed === 0 ? 'No agent worktree was ready to remove' : `Removed ${removed} merged agent worktree${removed === 1 ? '' : 's'}`}` +
        (returned > 0 ? `; returned ${returned} to the worktree pool` : '') +
        (branches > 0 ? `; deleted ${branches} merged agent branch${branches === 1 ? '' : 'es'}` : '') +
        (kept > 0 ? `; kept ${kept} holding work that is not on the default branch.` : '.'),
      inUseByAnAgent: 'In use by an agent in another BuildDog profile',
      storedWorktreeIsNotListed: 'Stored worktree is not listed by Git.',
      creatingWorktree: 'Creating worktree',
      createdWorktree: 'Created worktree.',
      pruningStaleWorktrees: 'Pruning stale worktrees',
      prunedStaleWorktreeMetadata: 'Pruned stale worktree metadata.',
      revealingWorktree: 'Revealing worktree',
      openingTerminal: 'Opening terminal',
      typeRemoveExactlyToConfirm: 'Type "remove" exactly to confirm',
      removingWorktree: 'Removing worktree',
      removedWorktree: 'Removed worktree.',
      committingTheChanges: 'Committing the changes',
      stashingTheChanges: 'Stashing the changes',
      discardingTheChanges: 'Discarding the changes',
      keepingTheWorktree: 'Keeping the worktree',
      removingThePooledWorktree: 'Removing the pooled worktree',
      releasingAgentLock: 'Releasing agent lock',
      releasedTheAgentLock: 'Released the agent lock.',
      cleaningUpMergedAgentWorktrees: 'Cleaning up merged agent worktrees',
      commitChangesAndReturnTo: 'Commit changes and return to the pool',
      stashChangesAndReturnTo: 'Stash changes and return to the pool',
      discardChangesAndReturnTo: 'Discard changes and return to the pool…',
      keepAsAnOrdinaryWorktree: 'Keep as an ordinary worktree',
    },
  },
}

/** The shape every locale fills in. English is the source. */
export type Copy = typeof en
