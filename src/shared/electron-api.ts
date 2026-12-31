import type { ClientCapability } from './client-capabilities'
import type { AttachedFileBytes, AttachedFilePreview } from './attached-files'
import type { AppMenuBarId } from './app-menu-bar'
import type { WorkingChat } from './background-mode'
import type { ChatLink } from './deep-link'
import type { ExtensionInstallLink } from './extension-install-link'
import type { AgentNotificationMode } from './agent-notifications'
import type {
  SshEnvironmentResult,
  SshEnvironmentSettings,
  SshEnvironmentSummary,
  SshPromptRequest,
  SshResolveResult,
} from './ssh-environments'
import type { EnvironmentEntry, EnvironmentTicketResult } from './environments'
import type { ContainerHost, ContainerUnpushed, DockerStatus, RepoCache } from './containers'
import type { ChatExportInput, ChatExportResult } from './chat-export'
import type { StudioServerInfo, StudioServerStatus } from './studio-server-status'
import type { EditorRevealAck, EditorRevealRequest, EditorStateQuery, EditorStateReply } from './editor-reveal'
import type { ExtensionOpenAck, ExtensionOpenWindowRequest } from './extension-open-ipc'
import type {
  LiveTour,
  TourAsk,
  TourChangedEvent,
  TourGotoAnswer,
  TourGotoRequest,
  TourPlayback,
  TourResult,
  TourRevealRequest,
  TourSummary,
} from './tours/tour-types'

export type { HostedSource } from './hosted-sources-feed'

// The build-identity shape a window reports; re-exported because it is part of
// this IPC contract like the rest of the surface below.
import type { BuildStamp } from './build-stamp'
export type { BuildStamp } from './build-stamp'
import type {
  BrowserCaptureInput,
  BrowserClearResult,
  BrowserConfig,
  BrowserHostKey,
  BrowserPointerEvent,
  BrowserRecordingEnded,
  BrowserRecordingStart,
  BrowserRecordingStarted,
  BrowserRegisterInput,
  BrowserRegisterResult,
  BrowserCapturedImage,
  BrowserScreenshotResult,
  BrowserTabState,
  LocalServer,
} from './browser'
import type { BrowserColorScheme, BrowserViewport } from './browser-devices'
import type { FolderOpenRequest, FolderOpenResult, FolderOpenTargetAvailability } from './folder-open-targets'
// Re-exported because these shapes are the open-in-editor IPC contract itself:
// the renderer reads them off this module like the rest of the API surface.
export type { FolderOpenRequest, FolderOpenResult, FolderOpenTargetAvailability } from './folder-open-targets'
// Re-exported because the harness identity is part of this IPC contract: it
// rides BuiltinSkill, WorkspaceSkill and every install/uninstall result.
export type { SkillHarness } from './skills'
// The capability query's shapes live with the other skill shapes; these are its
// IPC envelopes, same split as the skill-source calls below.
export type { AgentCapabilitiesResult } from './skills'
import type { StudioWindowTicket } from './studio-connection'
import type { ThirdPartyModuleRevealResult } from './modules/manifest'
import type {
  AppMenuAcceleratorUpdate,
  AppMenuAcceleratorUpdateResult,
  AppMenuLayoutState,
  ColorScheme,
  WindowMaterial,
} from './ipc/app'
import type { DiagnosticLogEntry, DiagnosticLogInput } from './ipc/diagnostics'
import type { GitPatchSaveResult } from './ipc/git'
import type { IpcStatsSnapshot, ProcessMetricsSnapshot } from './ipc/terminal'
import type {
  AppUpdateChannelSetting,
  AppUpdateCheckResult,
  AppUpdateState,
  AppUpdateTrack,
  AuxWindowRetargetPayload,
  CreateWorkspaceWindowInput,
  CreateWorkspaceWindowResult,
  DiffToChatInput,
  DiffToChatPayload,
  DiffToChatResult,
  DockDiffToWorkspaceInput,
  DockDiffToWorkspacePayload,
  DockDiffToWorkspaceResult,
  DockFileToWorkspaceInput,
  ScreenPoint,
  WindowAtPoint,
  OpenAuxWindowInput,
  OpenAuxWindowResult,
  OpenExternalResult,
  WindowPlacement,
  WindowState,
} from './ipc/window'
import type {
  PanePopOutAction,
  PanePopOutActionEvent,
  PanePopOutClosedEvent,
  PanePopOutOpenInput,
  PanePopOutOpenResult,
  PanePopOutSnapshot,
  PanePopOutState,
  PanePopOutStatePush,
} from './ipc/pane-popout'

// The contract, one module per domain. Everything a caller imports from this
// file is declared in one of them; this file adds the ElectronApi shape.
export type * from './ipc/filesystem'
export type * from './ipc/knowledge'
export type * from './ipc/studio-plugin'
export type * from './ipc/agent-cli'
export type * from './ipc/marketplace'
export type * from './ipc/cli-version'
export type * from './ipc/hosted-feeds'
export type * from './ipc/marketplace-registry'
export type * from './ipc/conversations'
export type * from './ipc/agent-runtime'
export type * from './ipc/mcp'
export type * from './ipc/agent-config'
export type * from './ipc/conversation-import'
export type * from './ipc/skills'
export type * from './ipc/terminal'
export type * from './ipc/git'
export type * from './ipc/worktree-pool'
export type * from './ipc/settled-chats'
export type * from './ipc/diagnostics'
export type * from './ipc/window'
export type * from './ipc/pane-popout'
export type * from './ipc/workspace-backup'
export type * from './ipc/app'

/** `restarting: false` when the person answered Cancel to the quit question. */
export type AppRestartResult = { restarting: boolean }

export type ElectronApi = {
  /**
   * The OS of the machine the person is at: the client. It decides the
   * Primary modifier, the keyboard's labels and the window chrome. In a
   * desktop window it is the preload's `process.platform`; in a browser tab,
   * the browser's own (phase 9 spec, 3.3).
   */
  platform: string
  /**
   * The OS of the machine the Studio server runs on. It decides path syntax,
   * the "Reveal in Finder/Explorer" wording and CLI hints. The same as
   * `platform` for a desktop window on its own server.
   */
  hostPlatform: string
  /** What this shell can do (src/shared/client-capabilities.ts); ask `clientSupports`, not `typeof`. */
  clientCapabilities: readonly ClientCapability[]
  /**
   * Whether this window reaches the desktop's SSH machines and the containers
   * that it makes for its chats (docs/design/container-chats.md): always in
   * the desktop app, and never in a browser tab, since main holds them.
   */
  containersEnabled?: boolean
  isDevelopment: boolean
  isDiagnosticsEnabled: boolean
  windowMinimize: () => Promise<void>
  windowToggleMaximize: () => Promise<WindowState | null>
  windowClose: () => Promise<void>
  getWindowState: () => Promise<WindowState | null>
  getWindowPlacement: () => Promise<WindowPlacement | null>
  /**
   * This window's zoom (View ▸ Zoom), read in process with no IPC. The browser
   * tab's device frame divides by it, so a zoomed window lays a page out at
   * the device's own size. 1 where there is no window to zoom.
   */
  getWindowZoomFactor: () => number
  /**
   * Fit this window to first-run setup (`true`), or give it back the size and
   * place that it had before setup (`false`). Main remembers the earlier size.
   */
  windowFitFirstRunSetup: (setup: boolean) => Promise<void>
  createWorkspaceWindow: (input: CreateWorkspaceWindowInput) => Promise<CreateWorkspaceWindowResult>
  openAuxWindow: (input: OpenAuxWindowInput) => Promise<OpenAuxWindowResult>
  onAuxWindowRetarget: (cb: (payload: AuxWindowRetargetPayload) => void) => () => void
  /** The app's window at a point on the screen, frontmost first; null when none of them is there. */
  windowAtPoint: (point: ScreenPoint) => Promise<WindowAtPoint | null>
  /**
   * This window shows that a tab dragged out of another window would land here
   * (`true`), or no longer shows it (`false`). Main then prefers this window
   * in `windowAtPoint` while it still contains the point.
   */
  reportTabDropTarget: (active: boolean) => void
  dockFileToWorkspace: (input: DockFileToWorkspaceInput) => Promise<void>
  onDockFileToWorkspace: (cb: (input: DockFileToWorkspaceInput) => void) => () => void
  /** Studio itself deleted these paths (a file or a folder): every other window closes what it has open under them. */
  announcePathsRemoved: (paths: string[]) => Promise<void>
  onPathsRemoved: (cb: (paths: string[]) => void) => () => void
  dockDiffToWorkspace: (input: DockDiffToWorkspaceInput) => Promise<DockDiffToWorkspaceResult>
  onDockDiffToWorkspace: (cb: (input: DockDiffToWorkspacePayload) => void) => () => void
  /** The receiving window's half of the hand-off: "I opened the tab." */
  ackDockDiffToWorkspace: (requestId: string) => void
  /** The diff window's "Add to chat": a quote for the composer of the workspace's chat. */
  sendDiffToChat: (input: DiffToChatInput) => Promise<DiffToChatResult>
  onDiffToChat: (cb: (input: DiffToChatPayload) => void) => () => void
  /** The receiving window's half: "it is in the chat's composer", or with `noRoom`, "the chat has no room for it". */
  ackDiffToChat: (requestId: string, noRoom?: true) => void
  confirmWindowClose: () => Promise<void>
  openExternal: (url: string) => Promise<OpenExternalResult>
  onWindowStateChanged: (cb: (state: WindowState) => void) => () => void
  /** Main's word on whether this window is minimized, hidden or behind a locked screen. */
  onWindowHiddenChanged: (cb: (hidden: boolean) => void) => () => void
  /** The computer woke from sleep: every connection may have died meanwhile. */
  onComputerWoke: (cb: () => void) => () => void
  onWindowPlacementChanged: (cb: (placement: WindowPlacement) => void) => () => void
  onWindowCloseRequested: (cb: () => void) => () => void
  /**
   * A `builddog://chat/…` link for this window to open. Subscribing tells
   * main the window is listening, so call it once the registry has loaded: a
   * link that launched the app waits in main until then (chat-link-router.ts).
   */
  onChatLinkOpen: (cb: (link: ChatLink) => void) => () => void
  /**
   * An install link (`builddog://extensions/…`) for this window: it opens
   * the extension's page in Settings → Extensions, never an install.
   * Subscribing tells main the window is listening.
   */
  onExtensionLinkOpen?: (cb: (link: ExtensionInstallLink) => void) => () => void
  // The pane, or one tab, in a window of its own (ipc/pane-popout.ts). The
  // first six are the owner window's half, the last three the pop-out's.
  panePopOutOpen: (input: PanePopOutOpenInput) => Promise<PanePopOutOpenResult>
  /** Fire-and-forget: the owner's latest word on what the window shows. */
  panePopOutPush: (popOutId: string, state: PanePopOutState) => void
  panePopOutFocus: (popOutId: string) => Promise<void>
  panePopOutClose: (popOutId: string) => Promise<void>
  onPanePopOutAction: (cb: (event: PanePopOutActionEvent) => void) => () => void
  onPanePopOutClosed: (cb: (event: PanePopOutClosedEvent) => void) => () => void
  panePopOutGetState: (popOutId: string) => Promise<PanePopOutSnapshot | null>
  onPanePopOutState: (cb: (push: PanePopOutStatePush) => void) => () => void
  /** Fire-and-forget: what the person did in the pop-out, for the owner to apply. */
  panePopOutAct: (popOutId: string, action: PanePopOutAction) => void
  // The embedded browser (browser-pane epic, src/shared/browser.ts). The
  // renderer mounts the `<webview>` and registers its WebContents id; main
  // drives it and pushes `onBrowserState` for every registered tab.
  /** The partition for a tab beside a chat, by its address's route: an SSH machine's, behind its forward, or this computer's (phase 8). */
  browserConfig: (input?: { route?: string }) => Promise<BrowserConfig>
  browserRegister: (input: BrowserRegisterInput) => Promise<BrowserRegisterResult>
  browserUnregister: (tabId: string) => Promise<void>
  browserNavigate: (tabId: string, url: string) => Promise<boolean>
  browserBack: (tabId: string) => Promise<boolean>
  browserForward: (tabId: string) => Promise<boolean>
  browserReload: (tabId: string, ignoreCache?: boolean) => Promise<boolean>
  browserStop: (tabId: string) => Promise<boolean>
  browserOpenExternal: (tabId: string) => Promise<{ ok: true } | { ok: false; message: string }>
  browserZoomStep: (tabId: string, direction: 1 | -1 | 0) => Promise<boolean>
  browserSetColorScheme: (tabId: string, scheme: BrowserColorScheme) => Promise<boolean>
  browserOpenDevTools: (tabId: string) => Promise<boolean>
  browserOpenWindow: (tabId: string) => Promise<boolean>
  browserClearCookies: () => Promise<BrowserClearResult>
  browserClearCache: () => Promise<BrowserClearResult>
  browserCapture: (input: BrowserCaptureInput) => Promise<BrowserScreenshotResult>
  /** The picture itself, for a chat on another machine, whose server saves it. */
  browserCaptureImage: (input: BrowserCaptureInput) => Promise<BrowserCapturedImage>
  browserCopyScreenshot: (tabId: string) => Promise<BrowserClearResult>
  browserLocalServers: (workspaceId: string) => Promise<LocalServer[]>
  /** Tell main which tab the person is looking at in a workspace's pane (agent tools target it). */
  browserNoteActive: (workspaceId: string, tabId: string | null) => Promise<void>
  /** Close this browser tab as its close button does (the Processes list, or a tab gone unused). */
  onBrowserCloseRequest?: (cb: (payload: { workspaceId: string; tabId: string }) => void) => () => void
  /** An agent asked for a URL in this workspace's pane (browser.open); the renderer opens or navigates a tab. */
  onBrowserOpenRequest: (
    cb: (payload: { workspaceId: string; url: string | null; tabId: string | null }) => void,
  ) => () => void
  /** The agent's pointer is about to act at a point in a tab's viewport (the cursor overlay). */
  onBrowserPointer: (cb: (event: BrowserPointerEvent) => void) => () => void
  /** An agent asked for a device viewport on a tab (browser.resize); the renderer owns viewport state. */
  onBrowserViewportRequest: (cb: (payload: { tabId: string; viewport: BrowserViewport }) => void) => () => void
  onBrowserState: (cb: (state: BrowserTabState) => void) => () => void
  onBrowserFocusUrl: (cb: (payload: { tabId: string }) => void) => () => void
  onBrowserHostKey: (cb: (payload: { tabId: string; key: BrowserHostKey }) => void) => () => void
  /** The person's Stop on a recording an agent started on this tab. */
  browserStopRecording: (tabId: string) => Promise<boolean>
  /**
   * Main asks this window to record one of its tabs (`browser.record_start`):
   * the window captures the guest, encodes it and answers with the three sends below.
   */
  onBrowserRecordingStart: (cb: (start: BrowserRecordingStart) => void) => () => void
  onBrowserRecordingStop: (cb: (payload: { recordingId: string }) => void) => () => void
  browserRecordingStarted: (payload: BrowserRecordingStarted) => void
  /** One chunk of a recording's WebM, in order. */
  browserRecordingChunk: (recordingId: string, bytes: Uint8Array) => void
  /** After the last chunk. */
  browserRecordingEnded: (payload: BrowserRecordingEnded) => void
  // Diff tours (src/main/tours). The Diff viewer reads and plays them; the
  // workspace window docks a tour's Diff tab when an agent writes one.
  tourList: (workspaceId: string) => Promise<TourSummary[]>
  tourRead: (workspaceId: string, tourId: string) => Promise<TourResult<LiveTour>>
  tourReportPlayback: (workspaceId: string, tourId: string, playback: TourPlayback) => Promise<void>
  tourAsk: (
    workspaceId: string,
    tourId: string,
    stepId: string,
    question: string,
  ) => Promise<TourResult<TourAsk> & { authorGone?: boolean }>
  tourCancelAsk: (workspaceId: string, tourId: string, askId: string) => Promise<void>
  tourAskNewAgent: (
    workspaceId: string,
    tourId: string,
    stepId: string,
    question: string,
  ) => Promise<TourResult<{ agentId: string }>>
  /** This window docked the tour's tab: `tour.create` answers `revealed: true`. */
  tourAcknowledgeReveal: (requestId: string) => void
  tourAnswerGoto: (answer: TourGotoAnswer) => void
  onTourChanged: (cb: (event: TourChangedEvent) => void) => () => void
  onTourRevealRequest: (cb: (request: TourRevealRequest) => void) => () => void
  onTourGotoRequest: (cb: (request: TourGotoRequest) => void) => () => void
  // The editor reveal (editor.* tools): main asks every workspace window to
  // open a file or diff an agent means; the window showing that workspace
  // does, and says how. `editorRevealClaim` takes the reveal that waited for a
  // workspace no window was showing.
  onEditorRevealRequest: (cb: (request: EditorRevealRequest) => void) => () => void
  ackEditorReveal: (ack: EditorRevealAck) => void
  onEditorRevealPending: (cb: (payload: { workspaceIds: string[] }) => void) => () => void
  editorRevealClaim: (workspaceId: string) => Promise<EditorRevealRequest | null>
  editorRevealListPending: () => Promise<string[]>
  onEditorStateQuery: (cb: (query: EditorStateQuery) => void) => () => void
  replyEditorState: (reply: EditorStateReply) => void
  // `extension.open`: main asks the workspace windows one at a time to show an
  // extension's panel or open a file in its custom editor; the window answers
  // with what it did, in its active workspace.
  onExtensionOpenRequest: (cb: (request: ExtensionOpenWindowRequest) => void) => () => void
  ackExtensionOpen: (ack: ExtensionOpenAck) => void
  // Splash boot handshake. `notifyBootComplete` is sent once by the primary
  // workspace window when its first frame is on screen, and is what closes the
  // splash and reveals the main window (main also holds a hard timeout, so a
  // renderer that never gets there cannot strand a hidden main window). The
  // plate's own progress subscription is not here: the plate loads a preload of
  // its own (`src/preload/splash.ts`).
  notifyBootComplete: () => void
  // Boot measurement, off unless asked for. The flag is resolved in
  // preload from the same environment main reads, so the renderer never reports
  // marks into a main process that is not collecting them. A mark is an epoch
  // millisecond because the two processes have different `performance.now()`
  // origins — see src/shared/startup-timeline.ts.
  startupTimelineEnabled: boolean
  reportStartupMark: (id: string, atEpochMs: number) => void
  // Build identity. Every window reports the commit its bundle was
  // built from; main compares it against its own and says so once when the two
  // halves have diverged — see src/shared/build-stamp.ts.
  reportBuildStamp: (stamp: BuildStamp) => void
  /**
   * Where this window's next connection to its Studio goes, and the ticket
   * its socket and hello present: good once, within thirty seconds. Asked
   * again before every connection, reconnects included.
   */
  studioWindowTicket: () => Promise<StudioWindowTicket>
  /**
   * Main asks the chrome to open the Remote popover — the click on an OS
   * notification about a pair request or a machine's answer lands here.
   */
  onRemoteOpenRequested: (cb: () => void) => () => void
  getPathForFile: (file: unknown) => string
  /**
   * A dropped, picked or pasted file's path, as `getPathForFile` reads it, and
   * that file remembered as attached: the paths `openAttachedFile` will open.
   * '' for a file with no path on disk.
   */
  attachFile: (file: unknown) => string
  /** A long paste written to a file of its own and attached; answers its path. A browser uploads one instead. */
  attachPastedText?: (text: string) => Promise<string>
  /** What an attached path is now, the system's thumbnail of it, and whether a click may open it. */
  previewAttachedFile: (path: string) => Promise<AttachedFilePreview>
  /** An attached file's bytes, for a chat on another machine to take with a message (registered paths only). */
  readAttachedFile: (path: string) => Promise<AttachedFileBytes>
  /**
   * Open an attached file in its default app. Refuses, with the reason, a path
   * that was not attached and a file that would run as a program when opened.
   */
  openAttachedFile: (path: string) => Promise<void>
  /** Send dropped files that have no path to the server; answers a path there for each (`file-uploads`). */
  uploadFiles: (files: File[]) => Promise<string[]>
  logDiagnostic: (input: DiagnosticLogInput) => Promise<DiagnosticLogEntry>
  openDiagnosticsLogsFolder: () => Promise<{ opened: true; path: string }>
  updateGetState: () => Promise<AppUpdateState>
  updateCheck: () => Promise<AppUpdateCheckResult>
  updateDownload: () => Promise<AppUpdateCheckResult>
  updateQuitAndInstall: () => Promise<AppUpdateCheckResult>
  /**
   * Relaunch the app, asked about like a quit when agents are working. Absent
   * where there is no app to relaunch (a browser tab).
   */
  restartApp?: () => Promise<AppRestartResult>
  updateOpenReleaseNotes: () => Promise<{ opened: true; url: string }>
  /** The Studio server: its phase in words, the Advanced toggle, and the actions on it. */
  studioServerStatus: () => Promise<StudioServerStatus>
  studioServerInfo: () => Promise<StudioServerInfo | null>
  studioServerRetry: () => Promise<void>
  studioServerRestart: () => Promise<void>
  studioServerOpenLog: () => Promise<boolean>
  onStudioServerStatus: (cb: (status: StudioServerStatus) => void) => () => void
  /** The release channel the updater follows, and whether the person chose it. */
  updateGetChannel: () => Promise<AppUpdateChannelSetting>
  /** Save a channel choice, re-point the updater at it and check that channel. */
  updateSetChannel: (channel: AppUpdateTrack) => Promise<AppUpdateCheckResult>
  /** Download updates as soon as they are found, or wait to be asked (the default). */
  updateSetAutoDownload: (enabled: boolean) => Promise<AppUpdateState>
  /** The last update's result has been shown; stop reporting it. */
  updateDismissInstallOutcome: () => Promise<AppUpdateState>
  onUpdateStateChanged: (cb: (state: AppUpdateState) => void) => () => void
  /**
   * Every machine this desktop knows, this one first, with how each stands:
   * the one list every surface draws machines from.
   */
  environmentsList: () => Promise<EnvironmentEntry[]>
  /** Ask the owner of a route (`formatEnvironmentRoute`) to try it again now. */
  environmentsRetry: (route: string) => Promise<void>
  /**
   * A ticket for one connection from this window to that route's Studio
   * (`formatEnvironmentRoute`): good once, for thirty seconds. Spend it on the
   * connection it was asked for and keep nothing; ask again for the next.
   */
  environmentsTicket: (route: string) => Promise<EnvironmentTicketResult>
  /** The machine list reads differently now; ask again. Returns the unsubscribe. */
  onEnvironmentsChanged: (cb: () => void) => () => void
  /** SSH machines (phase 8): saved, with their state in words. */
  sshEnvironmentsList: () => Promise<SshEnvironmentSummary[]>
  /** What `ssh -G` makes of a destination, shown before it is saved. */
  sshEnvironmentResolve: (destination: string) => Promise<SshResolveResult>
  /** The plain `Host` names in the person's SSH config. */
  sshEnvironmentSuggestions: () => Promise<string[]>
  sshEnvironmentAdd: (input: { destination: string; label?: string }) => Promise<SshEnvironmentResult & { id?: string }>
  sshEnvironmentUpdate: (
    id: string,
    patch: Partial<SshEnvironmentSettings> & { label?: string },
  ) => Promise<SshEnvironmentResult>
  /** Connect now, as the person asked: ssh's questions may be shown. */
  sshEnvironmentConnect: (id: string) => Promise<SshEnvironmentResult>
  sshEnvironmentDisconnect: (id: string) => Promise<SshEnvironmentResult>
  sshEnvironmentStopServer: (id: string) => Promise<SshEnvironmentResult>
  sshEnvironmentUpgradeServer: (id: string) => Promise<SshEnvironmentResult>
  sshEnvironmentForget: (
    id: string,
    options?: {
      stopServer?: boolean
      clearBrowsingData?: boolean
      /** Containers Studio made on the machine: refused by default (each is deleted first), or only their records dropped. */
      containers?: 'refuse' | 'forget-records'
      /** A container: forget only its record, touching nothing in Docker (Docker or its machine gone). */
      recordOnly?: boolean
    },
  ) => Promise<SshEnvironmentResult & { containers?: string[] }>
  /**
   * Open an SSH machine that the shared list of places names, with this
   * computer's own SSH, as the person asked. The reason is in words for the
   * set-up screen. Nothing else is tried.
   */
  sshEnvironmentOpenLearned: (place: {
    id: string
    name: string
    ssh: string
  }) => Promise<{ ok: true } | { ok: false; reason: string }>
  sshEnvironmentDiagnostics: (id: string) => Promise<{ ok: true; text: string } | { ok: false; message: string }>
  /** Sign a chat's CLI in on an SSH machine, with no terminal (decision R34). */
  sshSignIn: (id: string, providerId: string) => Promise<SshEnvironmentResult>
  /** Docker on this computer or an SSH machine, in words (docs/design/container-chats.md). */
  containerDockerStatus: (host: ContainerHost) => Promise<DockerStatus>
  /** Start Colima where it is installed and stopped. */
  containerStartDocker: (host: ContainerHost) => Promise<DockerStatus>
  /** Install Colima and Docker's command with Homebrew on this computer, when it is a Mac with Homebrew and no Docker. */
  containerInstallDocker: (host: ContainerHost) => Promise<DockerStatus>
  /** How much a host's repository cache holds; null when it has none or could not be read. */
  containerRepoCache: (host: ContainerHost) => Promise<RepoCache | null>
  /** Clear a host's repository cache, waiting for any clone that is using it. */
  containerClearRepoCache: (host: ContainerHost) => Promise<SshEnvironmentResult>
  /** Whether GitHub is signed in on a host's logins volume; null when that could not be read. */
  containerGitHubSignedIn: (host: ContainerHost) => Promise<boolean | null>
  /** Sign GitHub in at a host, for every container there, in a container made for it and deleted again. */
  containerSignInGitHub: (host: ContainerHost) => Promise<SshEnvironmentResult>
  /** What deleting a container would lose: its branches with commits no remote has. */
  containerUnpushed: (id: string) => Promise<ContainerUnpushed>
  /** Start a chat's container again because its chat is used; answered once its server answers. */
  containerStart: (id: string) => Promise<SshEnvironmentResult>
  /** Say that a chat's container's chat is open in this window, so its container is not stopped as unused. */
  containerInUse: (id: string) => Promise<void>
  /** Give a chat's container an agent on another CLI: installed in its place's agent cache when it lacks it. */
  containerInstallAgent: (id: string, cli: string) => Promise<SshEnvironmentResult>
  onSshEnvironmentsChanged: (cb: () => void) => () => void
  /** ssh asks something; answer with `sshPromptAnswer`. */
  onSshPrompt: (cb: (request: SshPromptRequest) => void) => () => void
  /** A prompt is over without this window's answer (timed out, answered elsewhere, ssh gave up). */
  onSshPromptClosed: (cb: (id: string) => void) => () => void
  sshPromptAnswer: (id: string, answer: string | null) => void
  /**
   * Open one conversation image attachment in the operating system's own image
   * viewer. The attachment exists only as base64 in the renderer, so the bytes
   * are written to the app's temp images folder first; `name` is a suggestion
   * for what that file is called, never a path.
   */
  openImageAttachment: (input: { mediaType: string; dataBase64: string; name?: string }) => Promise<void>
  showItemInFolder: (targetPath: string) => Promise<void>
  /**
   * Starts the operating system's drag of files on this computer's disk, so a
   * drop on Finder, the desktop or a web page receives the files themselves.
   * Call it from a `dragstart` whose page drag was cancelled. It settles once
   * the drag is over, with whether one was started. Absent where the window is
   * a browser tab, which has no files of this computer to hand on.
   */
  startFileDrag?: (paths: string[]) => Promise<boolean>
  openHtmlFileInBrowser: (targetPath: string) => Promise<void>
  listFolderOpenTargets: () => Promise<FolderOpenTargetAvailability[]>
  openFolderInTarget: (request: FolderOpenRequest) => Promise<FolderOpenResult>
  openDir: (options?: { defaultPath?: string }) => Promise<string | null>
  /** The file dialog for a project's icon, filtered to images. */
  openProjectIconFile: (options?: { defaultPath?: string }) => Promise<string | null>
  /** This computer's open dialog for any one file; null when it was cancelled. */
  openFileDialog?: (options?: { defaultPath?: string }) => Promise<string | null>
  /** Opens a top-level menu of the application menu, found by its id. */
  showMenubarMenu: (menuId: AppMenuBarId, position?: { x?: number; y?: number }) => Promise<boolean>
  clipboardReadText: () => Promise<string>
  clipboardWriteText: (text: string) => Promise<void>
  /**
   * Plain text and HTML in one write, so a paste into a rich editor keeps the
   * formatting and a paste into a terminal gets the text. Absent where the
   * host has no rich clipboard of its own.
   */
  clipboardWriteRich?: (payload: { text: string; html: string }) => Promise<void>
  /**
   * A picture as a PNG, with the words that go with it when a message is
   * copied whole. Absent where the host has no clipboard of its own, and the
   * browser's is used.
   */
  clipboardWriteImage?: (payload: { pngBase64: string; text?: string; html?: string }) => Promise<void>
  /**
   * Export chat: a chat tab's whole conversation saved as a PDF, Word or
   * Markdown file where the save dialog says, or copied to the clipboard.
   * The window hands over the chat as its Studio read it
   * (`conversation.exportPage`); main reads nothing, and asks where to save.
   */
  saveChatExport: (input: ChatExportInput) => Promise<ChatExportResult>
  /** The same text, through the OS save dialog. */
  saveGitPatch: (repoRoot: string, patch: string, defaultFileName?: string) => Promise<GitPatchSaveResult>
  /** Open an installed third-party module's folder. Absent where there is no file manager to open it in. */
  revealThirdPartyModule?: (id: string) => Promise<ThirdPartyModuleRevealResult>
  /**
   * Hand the shell an extension frame's document (`extension.frame`), which
   * it serves at `studio-ext://frame/<hash>` once its bytes hash to `hash`.
   * Absent in a browser tab, which loads the document from its Studio's own
   * path instead.
   */
  stageExtensionFrame?: (hash: string, html: string) => Promise<boolean>
  diagnosticsGetProcessMetrics: () => Promise<ProcessMetricsSnapshot>
  // Synchronous: returns the preload's accumulated IPC counters (empty channels
  // when diagnostics is disabled, since instrumentation is skipped entirely).
  diagnosticsGetIpcStats: () => IpcStatsSnapshot
  diagnosticsOpenWindow: () => Promise<void>
  onAppMenuCommand: (cb: (command: string) => void) => () => void
  updateAppMenuAccelerators: (updates: AppMenuAcceleratorUpdate[]) => Promise<AppMenuAcceleratorUpdateResult>
  /** The app menu's View ▸ Layout, as this window has it. */
  setAppMenuLayout: (state: AppMenuLayoutState) => Promise<void>
  /** What is working on the other machines that this window follows, for the count in the menu bar. */
  setWorkingChats: (chats: readonly WorkingChat[]) => Promise<void>
  setColorScheme: (scheme: ColorScheme) => Promise<void>
  // `canvasColor` is the theme's opaque window ground (`#rrggbb`), sent with an
  // opaque material so main can paint new windows in it; omitted under glass.
  setWindowMaterial: (material: WindowMaterial, canvasColor?: string) => Promise<void>
  // Renderer → main mirror of `appSettings.keepRunningInBackground`.
  // Main reads it inside `window-all-closed`, when no renderer is left to ask.
  setBackgroundMode: (enabled: boolean) => Promise<void>
  // The files this window holds unsaved edits of, for the questions main asks
  // before a quit, a close or a reload loses them. A browser tab asks its own.
  setUnsavedFiles?: (names: string[]) => void
  // "Ask before quitting while agents are working", which main owns: the quit
  // dialog's "Don't ask again" turns it off with no renderer involved. Both
  // answer with the value main now holds; null from a client with no quit of
  // its own to ask about (a browser tab).
  getQuitConfirmation: () => Promise<boolean | null>
  setQuitConfirmation: (enabled: boolean) => Promise<boolean | null>
  /** Whether agents are given the built-in browser's tools (Settings → Browser); null where main has none. */
  getAgentBrowserTools: () => Promise<boolean | null>
  setAgentBrowserTools: (enabled: boolean) => Promise<boolean | null>
  /** Hours a built-in browser tab may go unused before it is closed, null for never (Settings → Browser); absent where main has none. */
  getBrowserTabAutoClose?: () => Promise<number | null>
  setBrowserTabAutoClose?: (hours: number | null) => Promise<number | null>
  /** Banners for a chat that finished or waits on the person (Settings → General); null where main has none. */
  getAgentNotifications: () => Promise<AgentNotificationMode | null>
  setAgentNotifications: (mode: AgentNotificationMode) => Promise<AgentNotificationMode | null>
  /** Shows one banner now; `shown` is false when the system drew none that main heard of. */
  testAgentNotification: () => Promise<{ shown: boolean }>
  /** Whether a finished turn raises a banner too, or only a chat that waits on the person or failed; null where main has none. */
  getFinishedTurnNotifications: () => Promise<boolean | null>
  setFinishedTurnNotifications: (enabled: boolean) => Promise<boolean | null>
  // "Keep the computer awake while agents work", which main owns: it takes and
  // releases the power-save blocker as agents start and stop. Null from a
  // client whose machine is not this one to keep awake (a browser tab).
  getKeepAwake: () => Promise<boolean | null>
  setKeepAwake: (enabled: boolean) => Promise<boolean | null>
}
