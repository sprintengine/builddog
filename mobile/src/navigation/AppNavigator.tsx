/*
 * The app's one stack.
 *
 * The bottom tab bar is gone with the phone's sprint surface (matching the
 * desktop's own cut): Threads and Sprints were the two tabs, and a tab bar
 * with one destination is chrome that says nothing.
 * The chat list is the app (terminals left it 2026-09-29), and Settings,
 * Notices, New and the desktop screens are pushes from it.
 */

import { useMemo } from "react";
import { CommonActions, type NavigationState } from "@react-navigation/native";
import { Text } from "react-native";
import { createNativeStackNavigator, type NativeStackNavigationProp } from "@react-navigation/native-stack";

import { useReducedMotion } from "../components/motion";
import { buildNotices, splitNotices, bellCount } from "../features/notices/noticesLogic";
import { useNotices } from "../features/notices/NoticesContext";
import { NoticesScreen } from "../features/notices/NoticesScreen";
import { AppearanceScreen } from "../features/settings/AppearanceScreen";
import { useChats } from "../features/conversations/ChatsContext";
import { ChooseFolderScreen } from "../features/conversations/ChooseFolderScreen";
import { ChooseProjectScreen } from "../features/conversations/ChooseProjectScreen";
import type { ProjectPlaceRoutes } from "../features/conversations/ProjectPlaceButtons";
import type { ProjectChoice } from "../features/conversations/useProjectChoices";
import { useLastProject } from "../features/conversations/useLastProject";
import { NewProjectScreen } from "../features/conversations/NewProjectScreen";
import { GitImportScreen } from "../features/conversations/GitImportScreen";
import { folderName } from "../features/conversations/folderPickLogic";
import { ConversationsScreen } from "../features/conversations/ConversationsScreen";
import { ConversationScreen, StartingChatScreen } from "../features/conversations/ConversationScreen";
import { ConversationLinkScreen } from "../features/conversations/ConversationLinkScreen";
import { ArtifactScreen } from "../features/conversations/ArtifactScreen";
import type { ArtifactOwner, ArtifactTarget } from "../features/conversations/chatArtifacts";
import type { OpenArtifact } from "../features/conversations/ArtifactCard";
import { ChatLinkScreen } from "../features/conversations/ChatLinkScreen";
import { routesInPlaceOfTop } from "../features/conversations/conversationListLogic";
import { askOfChat } from "../features/conversations/chatRequests";
import type { PressedChat } from "../api/surfacePanels";
import { stepsBackTo } from "../features/conversations/subagentLogic";
import { ThreadElsewhereScreen } from "../features/conversations/ThreadElsewhereScreen";
import type { SubagentTarget } from "../features/conversations/threadPlaces";
import { ConversationAgentsScreen } from "../features/conversations/ConversationAgentsScreen";
import { ConversationAgentScreen } from "../features/conversations/ConversationAgentScreen";
import { ConversationWorkflowScreen } from "../features/conversations/ConversationWorkflowScreen";
import { ConversationPlanScreen } from "../features/conversations/ConversationPlanScreen";
import { ConversationChangesScreen } from "../features/conversations/ConversationChangesScreen";
import { ConversationEditorFilesScreen } from "../features/conversations/ConversationEditorFilesScreen";
import { editorDiffFocus, editorShownFiles } from "../features/conversations/editorShown";
import type { StudioEditorShown } from "../../../packages/studio-protocol/src/public";
import { ConversationFileDiffScreen } from "../features/conversations/ConversationFileDiffScreen";
import { PullRequestFileScreen } from "../features/pullRequests/PullRequestFileScreen";
import { PullRequestScreen } from "../features/pullRequests/PullRequestScreen";
import { pullRequestDesktopOf } from "../features/pullRequests/pullRequestView";
import { openPullRequest } from "../features/conversations/ChatMarkViews";
import { NewChatScreen } from "../features/conversations/NewChatScreen";
import { routesAfterNewChat, routesAfterRefusedStart, routesAfterSchedule } from "../features/conversations/launchLogic";
import { WebTargetsScreen } from "../features/web/WebTargetsScreen";
import { ScheduledAgentsScreen } from "../features/scheduled/ScheduledAgentsScreen";
import { SurfacePanelScreen } from "../features/panels/SurfacePanelScreen";
import { DoorScreen } from "../features/doors/DoorScreen";
import { doorToOpenOf } from "../features/doors/machineDoors";
import { readWebTargets } from "../features/web/webTargetsLogic";
import { Screen } from "../components/Screen";
import { studioTargetOf } from "../api/desktopStudio";
import { chatSessionOf } from "../features/conversations/containerChats";
import { ResidentBrowserScreen } from "../features/residents/ResidentBrowserScreen";
import { ResidentChatScreen } from "../features/residents/ResidentChatScreen";
import type { PhoneProject } from "../features/projects/phoneProjects";
import { ProjectMakerScreen } from "../features/projects/ProjectMakerScreen";
import { ProjectStartScreen } from "../features/projects/ProjectStartScreen";
import { NewResidentScreen } from "../features/residents/NewResidentScreen";
import { ResidentMakerScreen } from "../features/residents/ResidentMakerScreen";
import { ResidentRoutineScreen } from "../features/residents/ResidentRoutineScreen";
import { ResidentRoutinesScreen } from "../features/residents/ResidentRoutinesScreen";
import { ResidentsScreen } from "../features/residents/ResidentsScreen";
import { makerDesktop, newResidentPlace, noNewResidentLine } from "../features/residents/residentLines";
import { useDesktopsAgents } from "../features/residents/useDesktopsAgents";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/tokens";
import { copy } from "../../../src/shared/copy";
import { stackScreenOptions } from "./navigationTheme";
import { ChatGroupingRoute, DesktopRoute, PairingRoute, SettingsRoute } from "./routes";
import { SnapshotWatch, useSessionData } from "./SessionDataProvider";
import type { HomeStackParamList } from "./types";

const HomeStack = createNativeStackNavigator<HomeStackParamList>();

type ChatParams = { deviceId: string; workspaceId: string; agentId: string };
const sameChat = (params: Partial<ChatParams> | undefined, chat: ChatParams) =>
  params?.deviceId === chat.deviceId && params.workspaceId === chat.workspaceId && params.agentId === chat.agentId;

/**
 * What the chat's editor shows, opened over the chat on the phone that sent
 * its latest message (`editorShown.ts`): its files in the file view, else its
 * diff, on the file it lands on.
 */
const openEditorShown =
  (navigation: NativeStackNavigationProp<HomeStackParamList>, chat: ChatParams) => (shown: StudioEditorShown) => {
    if (shown.files.length > 0) {
      navigation.push("ConversationEditorFiles", { ...chat, files: editorShownFiles(shown) });
      return;
    }
    if (!shown.diff) return;
    const focus = editorDiffFocus(shown);
    if (focus) navigation.push("ConversationFileDiff", { ...chat, turnSeq: 0, editorShown: shown.id, path: focus });
    else navigation.push("ConversationChanges", { ...chat, turnSeq: 0, editorShown: shown.id });
  };

/**
 * Back to a chat's own screen, under the screens pushed over it (its
 * subagents, their lists): popped to, so its socket, draft and place are as
 * left. A chat not in the stack below is not opened afresh from here; Back
 * stands in.
 */
function backToChat(
  navigation: { getState: () => { routes: readonly { name: string; params?: object }[] }; pop: (count: number) => void; goBack: () => void },
  chat: ChatParams,
) {
  const steps = stepsBackToChat(navigation, chat);
  if (steps) navigation.pop(steps);
  else navigation.goBack();
}

/**
 * Up from a sub-agent's chat. A project's thread on another machine can be
 * opened with no project beneath it, from a link or a notice, as a sub-agent
 * can from a press in a panel, and its parent then takes its place.
 */
function backToParent(
  navigation: NativeStackNavigationProp<HomeStackParamList>,
  parent: ChatParams,
  /** The parent may not be beneath the chat on screen. */
  maybeAbsent: boolean,
) {
  if (maybeAbsent && !stepsBackToChat(navigation, parent)) navigation.replace("ConversationLink", parent);
  else backToChat(navigation, parent);
}

/** How many screens lie over a chat's own screen, or null when it is not in the stack below. */
function stepsBackToChat(
  navigation: { getState: () => { routes: readonly { name: string; params?: object }[] } },
  chat: ChatParams,
): number | null {
  return stepsBackTo(navigation.getState().routes, (route) => {
    if (route.name === "Conversation") {
      const params = route.params as { deviceId?: string; thread?: { workspaceId: string; agentId: string } } | undefined;
      return sameChat(
        params?.thread ? { deviceId: params.deviceId, workspaceId: params.thread.workspaceId, agentId: params.thread.agentId } : undefined,
        chat,
      );
    }
    return route.name === "ConversationLink" && sameChat(route.params as ChatParams | undefined, chat);
  });
}

/**
 * The chat that a press in a panel or a door named. It opens over the panel,
 * so Back returns to it. A quote goes to the chat's own screen when that is
 * beneath, since that screen holds what the person was typing.
 */
function openPressedChat(
  navigation: NativeStackNavigationProp<HomeStackParamList>,
  { deviceId, workspaceId, agentId, item, quote }: PressedChat & { deviceId: string },
) {
  const chat = { deviceId, workspaceId, agentId };
  if (quote !== undefined) askOfChat(chat, { kind: "quote", text: quote });
  else if (item !== undefined) askOfChat(chat, { kind: "item", item });
  const steps = quote === undefined ? null : stepsBackToChat(navigation, chat);
  if (steps) navigation.pop(steps);
  else navigation.push("ConversationLink", chat);
}

/**
 * The chat that owns the artifact on screen. Its own screen, when it lies
 * beneath, holds what the person was typing, so it is gone back to; else it
 * opens over the artifact, and Back returns to it. An agent's chat that was
 * not found opens by its ids, on the screen that says what is wrong.
 */
function openArtifactOwner(
  navigation: NativeStackNavigationProp<HomeStackParamList>,
  { deviceId, workspaceId, agentId, over }: ArtifactTarget,
  owner: ArtifactOwner | null,
) {
  const chat = { deviceId, workspaceId, agentId };
  const steps = over ? 1 : stepsBackToChat(navigation, chat);
  if (steps) navigation.pop(steps);
  // not-copy: this is a route name that the navigator matches, and no person reads it.
  else if (owner) navigation.push("Conversation", { deviceId, thread: owner.thread, ...(owner.parent ? { parent: owner.parent } : {}) });
  else navigation.push("ConversationLink", chat);
}

/**
 * New on a place just chosen. Choosing from New's own project pill goes back
 * to that New, which keeps its words and moves to the place; otherwise New
 * opens, in the place of a form (`replace`) or over the screen.
 */
function openNewChat(
  navigation: NativeStackNavigationProp<HomeStackParamList>,
  params: HomeStackParamList["NewChat"],
  how: "navigate" | "replace" = "navigate",
) {
  if (navigation.getState().routes.some((route) => route.name === "NewChat")) navigation.popTo("NewChat", params);
  else if (how === "replace") navigation.replace("NewChat", params);
  else navigation.navigate("NewChat", params);
}

/** New's route for a place chosen on the project screen, a folder screen or the new project form. */
function newChatParams(choice: ProjectChoice): HomeStackParamList["NewChat"] {
  const place = { deviceId: choice.deviceId, desktopName: choice.desktopName, projectName: choice.projectName };
  if (choice.start.kind === "project")
    return {
      ...place,
      workspaceId: choice.start.workspaceId,
      ...(choice.start.folder ? { projectFolder: choice.start.folder } : {}),
    };
  if (choice.start.kind === "folder")
    return { ...place, workspaceId: "", folder: choice.start.folder, repository: choice.start.repository };
  return { ...place, workspaceId: "", noProject: true };
}

/** New on a project just made or cloned, in its form's place: Back is Back to the projects, not to a form for one made already. */
function openMadeProject(
  navigation: NativeStackNavigationProp<HomeStackParamList>,
  { deviceId, desktopName, scheduled }: { deviceId: string; desktopName: string; scheduled?: boolean },
  { name, path }: { name: string; path: string },
) {
  const start = { kind: "folder", folder: path, repository: true } as const;
  openNewChat(
    navigation,
    { ...newChatParams({ deviceId, desktopName, projectName: name, start }), ...(scheduled ? { scheduled } : {}) },
    "replace",
  );
}

/** The screens that bring in a place that no list has, for Choose folder and for New's project pill. */
function placeRoutes(navigation: NativeStackNavigationProp<HomeStackParamList>, scheduled: boolean): ProjectPlaceRoutes {
  const kept = scheduled ? { scheduled: true } : {};
  return {
    onOpenFolder: (desktop) => navigation.navigate("ChooseFolder", { ...desktop, path: "~", purpose: "start", ...kept }),
    onImportFromGit: (desktop) => navigation.navigate("GitImport", { ...desktop, ...kept }),
    onNewProject: (desktop) => navigation.navigate("NewProject", { ...desktop, ...kept }),
  };
}

/**
 * A chat in the top screen's place: a chat link's. Back from it is Back from
 * the screen it replaced.
 */
const inPlaceOfTop = (target: HomeStackParamList["Conversation"]) => (state: NavigationState) => {
  // not-copy: this is a route name that the navigator matches, and no person reads it.
  const routes = routesInPlaceOfTop(state.routes, { name: "Conversation", params: target }, { name: "HomeOverview" });
  return CommonActions.reset({ ...state, routes, index: routes.length - 1 });
};

/** What a screen says when the thing that it was opened for was deleted meanwhile. */
function Gone({ words, onBack }: { words: string; onBack: () => void }) {
  const { colors } = useTheme();
  return (
    <Screen onBack={onBack}>
      <Text style={[typography.body, { color: colors.textDefault }]}>{words}</Text>
    </Screen>
  );
}

export function AppNavigator() {
  const reducedMotion = useReducedMotion();
  const {
    session,
    sessions,
    snapshot,
    isRefreshing,
    refreshSnapshot,
  } = useSessionData();
  const { chats, failures, loaded, openedAt, projects, refresh: refreshChats, stale } = useChats();
  const { lastProject, refresh: refreshLastProject } = useLastProject();
  const notices = useNotices();

  // The bell's dot counts what the notices screen would show, from the same
  // builder — a badge that could disagree with its own screen would be worse
  // than no badge.
  const desktops = useDesktopsAgents(sessions);
  const machines = useMemo(() => new Map(sessions.map((each) => [each.deviceId, each.desktopName])), [sessions]);
  const residents = desktops.flatMap(({ session: { deviceId }, agents }) =>
    (agents.residents?.residents ?? []).map((resident) => ({ deviceId, resident })),
  );
  const lanes = splitNotices(buildNotices({ chats, residents, projects, openedAt, now: Date.now() }), notices.readIds);
  // A chat's pull request opens in the phone's viewer where its desktop's
  // grant covers the reads (they ride `workspace.mobile_command`, which the
  // desktop holds to `workspace:operate`); elsewhere in the browser, as before.
  // A desktop too old to serve them says so on the viewer, which offers the
  // browser from there.
  const pullRequestOpener = (deviceId: string, open: (params: HomeStackParamList["PullRequest"]) => void) => {
    const desktopId = pullRequestDesktopOf(sessions, deviceId);
    return desktopId === null ? null : (url: string) => open({ deviceId: desktopId, url });
  };

  /** A sub-agent's chat over the chat that started it, or the words on where it can be opened. */
  const openSubagent = (navigation: NativeStackNavigationProp<HomeStackParamList>, chat: ChatParams) => (target: SubagentTarget) => {
    if ("away" in target) navigation.push("ThreadElsewhere", { ...chat, threadId: target.away });
    // not-copy: this is a route name that the navigator matches, and no person reads it.
    else navigation.push("Conversation", target);
  };

  /** The screens that a chat pushes over itself. It stays mounted beneath them and keeps the one socket they read from. */
  const chatPushes = (navigation: NativeStackNavigationProp<HomeStackParamList>, chat: ChatParams) => ({
    onOpenAgents: () => navigation.push("ConversationAgents", chat),
    onOpenAgent: (laneId: string, item?: string) => navigation.push("ConversationAgent", { ...chat, laneId, item }),
    onOpenWorkflow: (taskId: string) => navigation.push("ConversationWorkflow", { ...chat, taskId }),
    onOpenSubagent: openSubagent(navigation, chat),
    // A fork made here opens over the chat it came from, by its ids.
    onOpenChat: ({ workspaceId, agentId }: { workspaceId: string; agentId: string }) =>
      navigation.push("ConversationLink", { deviceId: chat.deviceId, workspaceId, agentId }),
    onOpenPlan: (requestId: string) => navigation.push("ConversationPlan", { ...chat, requestId }),
    onOpenChanges: (turnSeq: number) => navigation.push("ConversationChanges", { ...chat, turnSeq }),
    onOpenEditorShown: openEditorShown(navigation, chat),
    onOpenFile: (file: HomeStackParamList["ConversationEditorFiles"]["files"][number]) =>
      navigation.push("ConversationEditorFiles", { ...chat, files: [file], linked: true }),
    onOpenArtifact: ((artifact) =>
      navigation.push(
        // not-copy: this is a route name that the navigator matches, and no person reads it.
        "Artifact",
        // Back leads to the chat that is under it, which owns it unless a subagent made it.
        { ...chat, ...artifact, over: artifact.agentId === undefined },
      )) satisfies OpenArtifact,
    // not-copy: this is a route name that the navigator matches, and no person reads it.
    onOpenPullRequest: pullRequestOpener(chat.deviceId, (params) => navigation.push("PullRequest", params)) ?? undefined,
  });
  /** The same for a chat on a screen of its own, which also opens linked chats and extensions' panels. */
  const chatScreenPushes = (navigation: NativeStackNavigationProp<HomeStackParamList>, chat: ChatParams) => ({
    ...chatPushes(navigation, chat),
    onBack: () => navigation.goBack(),
    // not-copy: this is a route name that the navigator matches, and no person reads it.
    onPairAgain: () => navigation.navigate("Pairing"),
    onOpenLinked: ({ environmentId, chatId }: { environmentId: string; chatId: string }) =>
      // not-copy: this is a route name that the navigator matches, and no person reads it.
      navigation.push("ChatLink", { environment: environmentId, workspaceId: chatId }),
    onOpenPanel: ({ extensionId, panelId, title }: { extensionId: string; panelId: string; title: string }) =>
      navigation.push("SurfacePanel", { ...chat, extensionId, panelId, title }),
  });
  const projectAt = (at: { deviceId?: string; projectId?: string } | undefined) =>
    projects.find((project) => project.id === at?.projectId && project.deviceId === at.deviceId);
  /** A project's chat, or the page that starts it. */
  const openProject = (navigation: NativeStackNavigationProp<HomeStackParamList>, project: PhoneProject) => {
    const { deviceId, id, chatId, agentId } = project;
    if (!chatId || !agentId) return navigation.navigate("ProjectStart", { deviceId, projectId: id });
    const row = chats.find(
      ({ deviceId: on, thread }) => on === deviceId && thread.workspaceId === chatId && thread.agentId === agentId,
    );
    // not-copy: this is a route name that the navigator matches, and no person reads it.
    if (row) navigation.navigate("Conversation", { deviceId, thread: row.thread });
    else navigation.navigate("ConversationLink", { deviceId, workspaceId: chatId, agentId });
  };
  /** What a chat's first message does to the stack, from New and from a project alike. */
  const startRoutes = (navigation: NativeStackNavigationProp<HomeStackParamList>) => ({
    onStarted: (deviceId: string, thread: HomeStackParamList["Conversation"]["thread"], opening?: HomeStackParamList["Conversation"]["opening"]) =>
      // One reset, not a replace: the picker under the composer leaves
      // too, so Back from the new chat lands on the list.
      navigation.dispatch((state: NavigationState) => {
        const replacesStarting = state.routes[state.routes.length - 1]?.name === "StartingChat";
        const routes = routesAfterNewChat(state.routes, {
          // not-copy: this is a route name that the navigator matches, and no person reads it.
          name: "Conversation",
          params: { deviceId, thread, ...(opening ? { opening } : {}), ...(replacesStarting ? { replacesStarting } : {}) },
        });
        return CommonActions.reset({ ...state, routes, index: routes.length - 1 });
      }),
    // Sent: the chat shows at once as starting, over New, which keeps the words until the desktop answers.
    onStarting: (starting: HomeStackParamList["StartingChat"]) => navigation.push("StartingChat", starting),
    onStartRefused: (commandId: string) =>
      navigation.dispatch((state: NavigationState) => {
        const routes = routesAfterRefusedStart(state.routes, commandId);
        return CommonActions.reset({ ...state, routes, index: routes.length - 1 });
      }),
  });
  const residentAt = ({ deviceId, residentId }: { deviceId: string; residentId?: string }) => {
    const snapshot = desktops.find((desktop) => desktop.session.deviceId === deviceId)?.agents.residents ?? null;
    return {
      snapshot,
      session: sessions.find((candidate) => candidate.deviceId === deviceId),
      resident: snapshot?.residents.find((candidate) => candidate.id === residentId),
    };
  };

  return (
    <HomeStack.Navigator screenOptions={stackScreenOptions(reducedMotion)}>
      <HomeStack.Screen name="HomeOverview" listeners={{ focus: refreshLastProject }}>
        {({ navigation }) => (
          <ConversationsScreen
            noticeCount={bellCount(lanes)}
            // Straight to New on the project last chosen; its project pill leads to the others.
            onNew={() =>
              lastProject ? navigation.navigate("NewChat", newChatParams(lastProject)) : navigation.navigate("ChooseProject")
            }
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpen={(target) => navigation.navigate("Conversation", target)}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenNotices={() => navigation.navigate("Notices")}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenAgents={() => navigation.navigate("Residents")}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenPullRequest={(deviceId) => pullRequestOpener(deviceId, (params) => navigation.navigate("PullRequest", params))}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenScheduled={() => navigation.navigate("Scheduled")}
            onOpenProject={(project) => openProject(navigation, project)}
            onEditProject={({ deviceId, id }) => navigation.navigate("ProjectMaker", { deviceId, projectId: id })}
            onNewProject={() => navigation.navigate("ProjectMaker")}
            onOpenSettings={() => navigation.navigate("SettingsHome")}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onPairAgain={() => navigation.navigate("Pairing")}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="StartingChat">
        {({ navigation, route }) => (
          <StartingChatScreen
            text={route.params.text}
            desktopName={route.params.desktopName}
            onBack={() => navigation.goBack()}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen
        name="Conversation"
        // A chat that takes its starting screen's place is that screen becoming the chat: it does not slide in.
        options={({ route }) => (route.params.replacesStarting ? { animation: "none" } : {})}
      >
        {({ navigation, route }) => {
          const chat = { deviceId: route.params.deviceId, workspaceId: route.params.thread.workspaceId, agentId: route.params.thread.agentId };
          return (
            <ConversationScreen
              key={JSON.stringify([chat.deviceId, chat.workspaceId, chat.agentId])}
              deviceId={route.params.deviceId}
              thread={route.params.thread}
              opening={route.params.opening}
              onOpeningTaken={() => navigation.setParams({ opening: undefined })}
              parent={route.params.parent}
              onOpenParent={
                route.params.parent
                  ? () => backToParent(navigation, { ...chat, ...route.params.parent!.at, agentId: route.params.parent!.agentId }, route.params.parent!.at !== undefined)
                  : undefined
              }
              {...chatScreenPushes(navigation, chat)}
            />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationAgents">
        {({ navigation, route }) => (
          <ConversationAgentsScreen
            conversation={route.params}
            onBack={() => navigation.goBack()}
            onOpenAgent={(laneId) => navigation.push("ConversationAgent", { ...route.params, laneId })}
            // A chat of its own, on a socket of its own, stacked over its parent.
            onOpenSubagent={openSubagent(navigation, route.params)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ThreadElsewhere">
        {({ navigation, route }) => (
          <ThreadElsewhereScreen
            project={route.params}
            threadId={route.params.threadId}
            onBack={() => navigation.goBack()}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpen={(target) => navigation.replace("Conversation", target)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationAgent">
        {({ navigation, route }) => (
          <ConversationAgentScreen
            conversation={route.params}
            laneId={route.params.laneId}
            item={route.params.item}
            onBack={() => navigation.goBack()}
            onChat={() => backToChat(navigation, route.params)}
            onOpenAgent={(laneId) => navigation.push("ConversationAgent", { ...route.params, laneId, item: undefined })}
            onOpenParentAgent={(laneId) => {
              const steps = stepsBackTo(
                navigation.getState().routes as readonly { name: string; params?: object }[],
                (candidate) =>
                  candidate.name === "ConversationAgent" &&
                  sameChat(candidate.params as ChatParams | undefined, route.params) &&
                  (candidate.params as { laneId?: string } | undefined)?.laneId === laneId,
              );
              if (steps) navigation.pop(steps);
              else navigation.push("ConversationAgent", { ...route.params, laneId, item: undefined });
            }}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationWorkflow">
        {({ navigation, route }) => (
          <ConversationWorkflowScreen
            conversation={route.params}
            taskId={route.params.taskId}
            onBack={() => navigation.goBack()}
            onOpenAgent={(laneId) => navigation.push("ConversationAgent", { ...route.params, laneId })}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationPlan">
        {({ navigation, route }) => (
          <ConversationPlanScreen conversation={route.params} requestId={route.params.requestId} onBack={() => navigation.goBack()} />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationChanges">
        {({ navigation, route }) => (
          <ConversationChangesScreen
            conversation={route.params}
            turnSeq={route.params.turnSeq}
            {...(route.params.editorShown === undefined ? {} : { editorShown: route.params.editorShown })}
            onBack={() => navigation.goBack()}
            onOpenFile={(path) => navigation.push("ConversationFileDiff", { ...route.params, path })}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationEditorFiles">
        {({ navigation, route }) => (
          <ConversationEditorFilesScreen
            conversation={route.params}
            files={route.params.files}
            linked={route.params.linked}
            onBack={() => navigation.goBack()}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationFileDiff">
        {({ navigation, route }) => (
          <ConversationFileDiffScreen
            conversation={route.params}
            turnSeq={route.params.turnSeq}
            {...(route.params.editorShown === undefined ? {} : { editorShown: route.params.editorShown })}
            path={route.params.path}
            onBack={() => navigation.goBack()}
            // In place, not pushed: stepping through ten files should not
            // leave ten screens for Back to walk through on the way to the list.
            onOpenFile={(path) => navigation.setParams({ path })}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Artifact">
        {({ navigation, route }) => (
          <ArtifactScreen
            key={JSON.stringify([route.params.deviceId, route.params.workspaceId, route.params.agentId, route.params.artifactId])}
            target={route.params}
            onClose={() => navigation.goBack()}
            onOpenOwner={(owner) => openArtifactOwner(navigation, route.params, owner)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="PullRequest">
        {({ navigation, route }) => (
          <PullRequestScreen
            onBack={() => navigation.goBack()}
            onOpenFile={(path) => navigation.push("PullRequestFile", { ...route.params, path })}
            onOpenInBrowser={() => openPullRequest({ url: route.params.url })}
            session={sessions.find((candidate) => candidate.deviceId === route.params.deviceId) ?? null}
            url={route.params.url}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="PullRequestFile">
        {({ navigation, route }) => (
          <PullRequestFileScreen
            key={route.params.path}
            onBack={() => navigation.goBack()}
            path={route.params.path}
            session={sessions.find((candidate) => candidate.deviceId === route.params.deviceId) ?? null}
            url={route.params.url}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationLink">
        {({ navigation, route }) => (
          <ConversationLinkScreen
            key={JSON.stringify([route.params.deviceId, route.params.workspaceId, route.params.agentId])}
            target={route.params}
            // It may be open with no parent beneath it, whose chat then takes its place.
            onOpenParent={(parent) => backToParent(navigation, { ...route.params, agentId: parent.agentId }, true)}
            {...chatScreenPushes(navigation, route.params)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ChatLink">
        {({ navigation, route }) => (
          <ChatLinkScreen
            key={JSON.stringify([route.params.environment ?? null, route.params.workspaceId, route.params.agent ?? null])}
            under={route.params.under}
            link={{
              kind: "chat",
              environmentId: route.params.environment ?? null,
              chatId: route.params.workspaceId,
              agentId: route.params.agent ?? null,
            }}
            onBack={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate("HomeOverview"))}
            // The chat takes the link's place, so Back from it is Back from the link.
            onOpen={(target) => navigation.dispatch(inPlaceOfTop(target))}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onPair={() => navigation.navigate("Pairing")}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ChooseProject">
        {({ navigation, route }) => (
          <ChooseProjectScreen
            scheduled={route.params?.scheduled === true}
            onBack={() => navigation.goBack()}
            onChoose={(choice) =>
              openNewChat(navigation, { ...newChatParams(choice), ...(route.params?.scheduled ? { scheduled: true } : {}) })
            }
            {...placeRoutes(navigation, route.params?.scheduled === true)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ChooseFolder">
        {({ navigation, route }) => (
          <ChooseFolderScreen
            deviceId={route.params.deviceId}
            onBack={() => navigation.goBack()}
            onChoose={(path) => {
              const { deviceId, desktopName, scheduled } = route.params;
              if (route.params.purpose === "work") {
                const { projectId } = route.params;
                navigation.popTo("ProjectMaker", { deviceId, folder: path, ...(projectId ? { projectId } : {}) });
                return;
              }
              if (route.params.purpose === "parent") {
                // Back to the form, with the folder it goes in; the folders walked to get here leave.
                navigation.popTo("NewProject", { deviceId, desktopName, parentDir: path, ...(scheduled ? { scheduled } : {}) });
                return;
              }
              openNewChat(navigation, {
                ...newChatParams({
                  deviceId,
                  desktopName,
                  projectName: folderName(path),
                  start: { kind: "folder", folder: path, repository: route.params.repository === true },
                }),
                ...(scheduled ? { scheduled } : {}),
              });
            }}
            onOpen={(folder) =>
              navigation.push("ChooseFolder", { ...route.params, path: folder.path, repository: folder.repository })
            }
            path={route.params.path}
            purpose={route.params.purpose}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ProjectMaker">
        {({ navigation, route }) => {
          const { deviceId, projectId, folder } = route.params ?? {};
          const editing = projectId ? projectAt(route.params) : undefined;
          // Deleted elsewhere while it was being changed: the form must not make a second one.
          if (projectId && !editing) return <Gone onBack={() => navigation.goBack()} words={copy.phone.projects.gone} />;
          return (
            <ProjectMakerScreen
              editing={editing}
              folder={folder && deviceId ? { deviceId, path: folder } : undefined}
              onBack={() => navigation.goBack()}
              onChooseFolder={(place) => {
                // The last walk is over, so that one to the same folder is told from it.
                navigation.setParams({ folder: undefined });
                navigation.navigate("ChooseFolder", {
                  deviceId: place.deviceId,
                  desktopName: place.machineName,
                  path: "~",
                  purpose: "work",
                  ...(projectId ? { projectId } : {}),
                });
              }}
              onDone={(project) =>
                // A new one opens in the maker's place, so Back from it is Back to the list.
                projectId
                  ? navigation.goBack()
                  : navigation.replace("ProjectStart", { deviceId: project.deviceId, projectId: project.id })
              }
            />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="ProjectStart">
        {({ navigation, route }) => {
          const project = projectAt(route.params);
          if (!project) return <Gone onBack={() => navigation.goBack()} words={copy.phone.projects.gone} />;
          const [folder] = project.repositories;
          return (
            <ProjectStartScreen
              folder={folder}
              onBack={() => navigation.goBack()}
              project={project}
              {...startRoutes(navigation)}
            />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="NewProject">
        {({ navigation, route }) => (
          <NewProjectScreen
            deviceId={route.params.deviceId}
            onBack={() => navigation.goBack()}
            onChooseParent={() =>
              // From the home folder: the walk only goes down, and a new
              // project's folder may be anywhere under it.
              navigation.navigate("ChooseFolder", {
                deviceId: route.params.deviceId,
                desktopName: route.params.desktopName,
                path: "~",
                purpose: "parent",
                // The schedule rides through the folder walk and back, since popTo replaces the form's params.
                ...(route.params.scheduled ? { scheduled: true } : {}),
              })
            }
            onCreated={(project) => openMadeProject(navigation, route.params, project)}
            {...(route.params.parentDir ? { parentDir: route.params.parentDir } : {})}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="GitImport">
        {({ navigation, route }) => (
          <GitImportScreen
            desktopName={route.params.desktopName}
            deviceId={route.params.deviceId}
            onBack={() => navigation.goBack()}
            onCloned={(clone) => openMadeProject(navigation, route.params, clone)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="NewChat">
        {({ navigation, route }) => (
          <NewChatScreen
            deviceId={route.params.deviceId}
            desktopName={route.params.desktopName}
            initialScheduled={route.params.scheduled === true}
            initialSheet={route.params.sheet === "model" ? "model" : undefined}
            choice={route.params}
            onCancel={() => navigation.goBack()}
            // Over New, which keeps its words and its schedule for the place that comes back.
            {...placeRoutes(navigation, false)}
            {...startRoutes(navigation)}
            onScheduled={() =>
              // New leaves, as it does for a chat, and the schedules are on top.
              navigation.dispatch((state: NavigationState) => {
                // not-copy: this is a route name that the navigator matches, and no person reads it.
                const routes = routesAfterSchedule(state.routes, { name: "Scheduled" as const });
                return CommonActions.reset({ ...state, routes, index: routes.length - 1 });
              })
            }
            projectName={route.params.projectName}
            start={
              route.params.noProject
                ? { kind: "none" }
                : route.params.folder
                  ? { kind: "folder", folder: route.params.folder, repository: route.params.repository === true }
                  : {
                      kind: "project",
                      workspaceId: route.params.workspaceId,
                      ...(route.params.projectFolder ? { folder: route.params.projectFolder } : {}),
                    }
            }
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Residents">
        {({ navigation }) => (
          <ResidentsScreen
            session={session}
            sessions={sessions}
            onBack={() => navigation.goBack()}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpen={(target) => navigation.navigate("Resident", target)}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onMake={(target) => navigation.navigate("ResidentMaker", target)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Resident">
        {({ navigation, route }) => {
          const { resident, snapshot } = residentAt(route.params);
          return (
            <ResidentChatScreen
              key={JSON.stringify([route.params.deviceId, route.params.residentId])}
              deviceId={route.params.deviceId}
              resident={resident}
              snapshot={snapshot}
              onBack={() => navigation.goBack()}
              onOpenRoutines={() => navigation.push("ResidentRoutines", route.params)}
              onOpenBrowser={(chatDeviceId, take) =>
                navigation.push("ResidentBrowser", { ...route.params, chatDeviceId, take })
              }
              chatRoutes={(deviceId, thread) =>
                chatPushes(navigation, { deviceId, workspaceId: thread.workspaceId, agentId: thread.agentId })
              }
            />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="ResidentMaker">
        {({ navigation, route }) => {
          const { resident, session: desktop } = residentAt(route.params);
          // Deleted elsewhere while it was being changed: the form must not make a second one.
          if (route.params.residentId && !resident)
            return <Gone onBack={() => navigation.goBack()} words={copy.phone.residents.chat.gone} />;
          // The home machine may be changed on another device while the maker is open.
          const place = route.params.residentId ? null : newResidentPlace(desktops, session?.deviceId ?? null);
          const makesOn = makerDesktop(place, desktop);
          const why = place && !makesOn ? noNewResidentLine(place, stale) : null;
          if (why) return <Gone onBack={() => navigation.goBack()} words={why} />;
          const back = () => navigation.goBack();
          if (route.params.residentId)
            return <ResidentMakerScreen editing={resident} onBack={back} onDone={back} session={makesOn ?? undefined} />;
          return (
            <NewResidentScreen
              onBack={back}
              onDone={(made) => {
                // A new one opens in the maker's place, so Back from its chat is Back to the list.
                if (makesOn) navigation.replace("Resident", { deviceId: makesOn.deviceId, residentId: made.id });
              }}
              session={makesOn ?? undefined}
            />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="ResidentRoutines">
        {({ navigation, route }) => {
          const { resident, session: desktop, snapshot } = residentAt(route.params);
          return (
            <ResidentRoutinesScreen
              session={desktop}
              resident={resident}
              routines={snapshot?.routines.filter((routine) => routine.residentId === route.params.residentId) ?? []}
              onBack={() => navigation.goBack()}
              onEdit={(routineId) =>
                navigation.push("ResidentRoutine", { ...route.params, ...(routineId ? { routineId } : {}) })
              }
            />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="ResidentRoutine">
        {({ navigation, route }) => {
          const { session: desktop, snapshot } = residentAt(route.params);
          const editing = snapshot?.routines.find((routine) => routine.id === route.params.routineId);
          if (route.params.routineId && !editing)
            return <Gone onBack={() => navigation.goBack()} words={copy.phone.residents.routines.gone} />;
          return (
            <ResidentRoutineScreen
              session={desktop}
              residentId={route.params.residentId}
              editing={editing}
              onBack={() => navigation.goBack()}
            />
          );
        }}
      </HomeStack.Screen>
      {/* A drag from the edge scrolls the page, so it does not also leave the screen. */}
      <HomeStack.Screen name="ResidentBrowser" options={{ gestureEnabled: false }}>
        {({ navigation, route }) => {
          const { resident } = residentAt(route.params);
          const session = chatSessionOf(sessions, route.params.chatDeviceId);
          return resident && session ? (
            <ResidentBrowserScreen
              target={studioTargetOf(session)}
              resident={resident}
              take={route.params.take}
              onBack={() => navigation.goBack()}
            />
          ) : (
            <Gone onBack={() => navigation.goBack()} words={copy.phone.residents.chat.gone} />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="Notices">
        {({ navigation }) => (
          <NoticesScreen
            machines={machines}
            onBack={() => navigation.goBack()}
            onMarkAllRead={notices.markAllRead}
            onOpenChat={(target) => {
              if ("projectId" in target) {
                const project = projectAt(target);
                if (project) openProject(navigation, project);
                // not-copy: this is a route name that the navigator matches, and no person reads it.
              } else if ("residentId" in target) navigation.navigate("Resident", target);
              // not-copy: this is a route name that the navigator matches, and no person reads it.
              else navigation.navigate("Conversation", target);
            }}
            projects={projects}
            residents={residents}
            openedAt={openedAt}
            readIds={notices.readIds}
            chats={chats}
            loaded={loaded}
            onRefresh={refreshChats}
            stale={stale}
            unanswered={failures}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="SettingsHome">
        {({ navigation }) => (
          <SettingsRoute
            onBack={() => navigation.goBack()}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenAppearance={() => navigation.navigate("Appearance")}
            onOpenChatGrouping={() => navigation.navigate("ChatGrouping")}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenDesktops={() => navigation.navigate("Desktop", { deviceId: "" })}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenWeb={() => navigation.navigate("Web")}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenScheduled={() => navigation.navigate("Scheduled")}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenDoor={(entry) => navigation.navigate("Door", doorToOpenOf(entry))}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="SurfacePanel">
        {({ navigation, route }) => (
          <SurfacePanelScreen
            {...route.params}
            onBack={() => navigation.goBack()}
            onOpenChat={(target) => openPressedChat(navigation, { ...target, deviceId: route.params.deviceId })}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Door">
        {({ navigation, route }) => (
          <DoorScreen
            {...route.params}
            onBack={() => navigation.goBack()}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenDoor={(door) => navigation.push("Door", door)}
            onOpenChat={(target) => openPressedChat(navigation, target)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Scheduled">
        {({ navigation }) => (
          <ScheduledAgentsScreen
            onBack={() => navigation.goBack()}
            onNew={() => navigation.navigate("ChooseProject", { scheduled: true })}
            sessions={sessions}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Desktop">
        {({ navigation, route }) => (
          <DesktopRoute
            deviceId={route.params.deviceId}
            onBack={() => navigation.goBack()}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenDesktop={(deviceId) => navigation.push("Desktop", { deviceId })}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onStartPairing={() => navigation.navigate("Pairing")}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Web">
        {({ navigation }) => (
          <>
            <SnapshotWatch />
            <WebTargetsScreen
              isRefreshing={isRefreshing}
              onBack={() => navigation.goBack()}
              onRefresh={refreshSnapshot}
              targets={readWebTargets(snapshot)}
            />
          </>
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Appearance">
        {({ navigation }) => <AppearanceScreen onBack={() => navigation.goBack()} />}
      </HomeStack.Screen>
      <HomeStack.Screen name="ChatGrouping">
        {({ navigation }) => <ChatGroupingRoute onBack={() => navigation.goBack()} />}
      </HomeStack.Screen>
      <HomeStack.Screen name="Pairing" component={PairingRoute} />
    </HomeStack.Navigator>
  );
}

