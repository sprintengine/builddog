import type { DoorToOpen } from "../features/doors/machineDoors";

// The gate carries Settings' whole stack too: a phone whose only desktop went
// offline still needs the desktop screen's diagnostics and its Remove button,
// which is the one place that gets it un-stuck.
export type GateStackParamList = {
  Welcome: undefined;
  SessionStatus: undefined;
  Settings: undefined;
  Desktop: { deviceId: string };
  Appearance: undefined;
  ChatGrouping: undefined;
  Pairing: undefined;
};

/** One of a paired desktop's long-lived agents. */
export type ResidentParams = { deviceId: string; residentId: string };

// The app's one stack. `HomeOverview` rather than `Home` is a leftover of the
// tab era's rule that a route may not repeat its tab's name, kept because the
// route name is what a stored back stack is keyed by.
//
// Home is the chat list. Settings and Notices live in THIS stack, behind
// circular buttons in its top bar.
export type HomeStackParamList = {
  HomeOverview: undefined;
  /**
   * The projects each desktop has open, where there is no New to show them in:
   * no project is remembered yet, or New is opened from the Scheduled list
   * (`scheduled`), as a scheduled agent.
   */
  ChooseProject: { scheduled?: boolean } | undefined;
  /**
   * One folder on a desktop and the folders in it, walked from New's project
   * screen: to start a chat in one (`start`), or to choose where a new
   * project goes (`parent`). `repository` says whether the folder is one.
   * From the project maker it is to work in one (`work`), and `projectId` is
   * the project that is being changed.
   */
  ChooseFolder: {
    deviceId: string;
    desktopName: string;
    path: string;
    purpose: "start" | "parent" | "work";
    projectId?: string;
    repository?: boolean;
    scheduled?: boolean;
  };
  /** A new project on a desktop, made before New opens on it. `parentDir` is the folder chosen for it. */
  NewProject: { deviceId: string; desktopName: string; parentDir?: string; scheduled?: boolean };
  /** A repository cloned onto a desktop, before New opens on the clone. */
  GitImport: { deviceId: string; desktopName: string; scheduled?: boolean };
  /**
   * Step two: the first message of a chat on the chosen project. A chat in a
   * folder no project names has `folder` (and an empty `workspaceId`), and
   * one under no project has `noProject`.
   */
  NewChat: {
    deviceId: string;
    workspaceId: string;
    folder?: string;
    /** A project's own folder, where its workspace is a worktree chat's (`NewChatStart`). */
    projectFolder?: string;
    /** The folder is a git repository, so Worktree may be offered there. */
    repository?: boolean;
    noProject?: boolean;
    projectName: string;
    desktopName: string;
    /** Opens with the model picker open: a deep link's, so the picker can be reached in one step. */
    sheet?: "model";
    /** Opens as a scheduled agent: New from the Scheduled list. */
    scheduled?: boolean;
  };
  /**
   * Makes a project, or changes the one that is named. `folder` is one that the
   * walk of a machine's folders came back with, on that machine.
   */
  ProjectMaker: { projectId?: string; deviceId?: string; folder?: string } | undefined;
  /** A project before its first message, which starts its one chat. */
  ProjectStart: { deviceId: string; projectId: string };
  /**
   * A chat New has sent to a desktop that has not answered yet, by the
   * create's command id. The chat's own screen takes its place on the answer.
   */
  StartingChat: { deviceId: string; commandId: string; desktopName: string; text: string };
  Conversation: {
    deviceId: string;
    thread: import("../../../packages/conversation-protocol/src/public").ConversationListedThread;
    /** New's first message, when it carries pictures: its words, and the pictures New uploaded to the chat. */
    opening?: import("../features/conversations/photoLaunch").ChatOpening;
    /** It takes the place of its starting screen, so it comes in with no slide. */
    replacesStarting?: boolean;
    /**
     * The chat this one was started from, when it is a subagent: the list leaves
     * it out, and its screen links back up to this.
     */
    parent?: import("../features/conversations/subagentLogic").SubagentChatParent;
  };
  ConversationLink: import("../features/conversations/conversationLogic").ConversationLink;
  /**
   * A chat link (`builddog://chat/<environmentId>/<workspaceId>?agent=<agentId>`):
   * the chat on the paired desktop that is that environment, or, for an old
   * link that names none, on whichever paired desktops list it. `agent` keeps
   * the link's own name for it.
   */
  /** `under` is the agents that a sub-agent runs under, the chat's own first, joined with commas as the link has them. */
  ChatLink: { workspaceId: string; environment?: string; agent?: string; under?: string };
  /**
   * A project's thread on a machine that this phone doesn't reach: where it
   * can be opened. The ids are the project's chat's, which lists it.
   */
  ThreadElsewhere: { deviceId: string; workspaceId: string; agentId: string; threadId: string };
  /** The agents a chat sent off to work. Reads the open chat's live state; it holds no socket of its own. */
  ConversationAgents: { deviceId: string; workspaceId: string; agentId: string };
  /** One agent's own thread, by the id of the call that spawned it. */
  /** `item` is a step of the agent to go to. */
  ConversationAgent: { deviceId: string; workspaceId: string; agentId: string; laneId: string; item?: string };
  ConversationWorkflow: { deviceId: string; workspaceId: string; agentId: string; taskId: string };
  /** A plan the chat's agent proposed, as a page, by its request id. */
  ConversationPlan: { deviceId: string; workspaceId: string; agentId: string; requestId: string };
  /**
   * The files one checkpointed turn changed, by the turn's sequence number; or,
   * with `editorShown`, the files of the diff that the chat's editor shows.
   */
  ConversationChanges: { deviceId: string; workspaceId: string; agentId: string; turnSeq: number; editorShown?: string };
  /** One of those files as a diff; Previous and Next swap `path` in place. */
  ConversationFileDiff: {
    deviceId: string;
    workspaceId: string;
    agentId: string;
    turnSeq: number;
    editorShown?: string;
    path: string;
  };
  /** The files that the chat's editor shows, read from the desktop, as the file view in a chat draws them. */
  ConversationEditorFiles: {
    deviceId: string;
    workspaceId: string;
    agentId: string;
    files: import("../features/conversations/shownSteps").FileViewFile[];
    /** The file that a reply linked to, read by its path rather than as one that the chat showed. */
    linked?: boolean;
  };
  /**
   * Something that a chat's agent made and named, full screen: from its card,
   * its chat's page, or a link to it in any chat. The ids are those of the chat
   * that owns it, which may be on another machine than the chat beneath.
   */
  Artifact: import("../features/conversations/chatArtifacts").ArtifactTarget;
  /** A chat's pull request, read through the desktop that lists it. */
  PullRequest: { deviceId: string; url: string };
  /** One of its changed files as a diff, read a page at a time. */
  PullRequestFile: { deviceId: string; url: string; path: string };
  /** The person's long-lived agents on every paired desktop (features/residents). */
  Residents: undefined;
  /** One agent's chat, by its desktop and its id there. */
  Resident: ResidentParams;
  /** The maker: for a new agent on a desktop, or to change the one that is named. */
  ResidentMaker: { deviceId: string; residentId?: string };
  ResidentRoutines: ResidentParams;
  /** A routine's form: for a new one, or for the one that is named. */
  ResidentRoutine: ResidentParams & { routineId?: string };
  /**
   * An agent's browser, full screen. `chatDeviceId` is the id that its
   * container's server is reached under, and `take` takes control as it opens.
   */
  ResidentBrowser: ResidentParams & { chatDeviceId: string; take: boolean };
  Notices: undefined;
  SettingsHome: undefined;
  /** One paired desktop: its endpoint, this phone's id, and the revoke controls. */
  Desktop: { deviceId: string };
  /** Dev servers the paired desktops publish on the tailnet. */
  Web: undefined;
  /**
   * The scheduled agents on every paired desktop, with Run now, Pause, Resume
   * and Close. A new one is New chat with its "+"'s Schedule on.
   */
  Scheduled: undefined;
  /**
   * One surface panel of an extension on a paired desktop, opened from a
   * chat's page: its data is kept for the chat's workspace there.
   */
  SurfacePanel: { deviceId: string; workspaceId: string; agentId: string; extensionId: string; panelId: string; title: string };
  /**
   * One door of an extension, full screen, opened from Settings or by another
   * door. A surface door of the owner's own machines names only its extension
   * and door, and is merged from every server that has it. A frame door, and a
   * door of someone else's desktop, names its server as well: `deviceId`, and
   * `machine` for the desktop's WSL distribution or SSH machine whose server
   * hosts it. `title` is shown until the door is found.
   */
  Door: DoorToOpen;
  Appearance: undefined;
  ChatGrouping: undefined;
  Pairing: undefined;
};

