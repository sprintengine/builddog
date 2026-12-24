/*
 * The app's one stack.
 *
 * The bottom tab bar is gone with the phone's sprint surface (matching the
 * desktop's own cut): Threads and Sprints were the two tabs, and a tab bar
 * with one destination is chrome that says nothing.
 * The chat list is the app (terminals left it 2026-09-29), and Settings,
 * Notices, New and the desktop screens are pushes from it.
 */

import { CommonActions, type NavigationState } from "@react-navigation/native";
import { Text } from "react-native";
import { createNativeStackNavigator, type NativeStackNavigationProp } from "@react-navigation/native-stack";

import { pairingMay } from "../api/pairingGrant";
import { useReducedMotion } from "../components/motion";
import { buildNotices, splitNotices, bellCount } from "../features/notices/noticesLogic";
import { useNotices } from "../features/notices/NoticesContext";
import { NoticesScreen } from "../features/notices/NoticesScreen";
import { AppearanceScreen } from "../features/settings/AppearanceScreen";
import { DesktopDetailScreen } from "../features/settings/DesktopDetailScreen";
import { DesktopsScreen } from "../features/settings/DesktopsScreen";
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
import { ChatLinkScreen } from "../features/conversations/ChatLinkScreen";
import { routesInPlaceOfTop } from "../features/conversations/conversationListLogic";
import { askOfChat } from "../features/conversations/chatRequests";
import type { PressedChat } from "../api/surfacePanels";
import { stepsBackTo } from "../features/conversations/subagentLogic";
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
import { openPullRequest } from "../features/conversations/ChatMarkViews";
import { NewChatScreen } from "../features/conversations/NewChatScreen";
import { routesAfterNewChat, routesAfterRefusedStart, routesAfterSchedule } from "../features/conversations/launchLogic";
import { openWebTarget, WebTargetsScreen } from "../features/web/WebTargetsScreen";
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
import { ChatGroupingRoute, PairingRoute, SettingsRoute } from "./routes";
import { SnapshotWatch, useSessionData } from "./SessionDataProvider";
import type { HomeStackParamList } from "./types";

const HomeStack = createNativeStackNavigator<HomeStackParamList>();

type ChatParams = { deviceId: string; workspaceId: string; agentId: string };
const sameChat = (params: Partial<ChatParams> | undefined, chat: ChatParams) =>
  params?.deviceId === chat.deviceId && params.workspaceId === chat.workspaceId && params.agentId === chat.agentId;

/**
 * Back to a chat's own screen, under the screens pushed over it (its
 * subagents, their lists): popped to, so its socket, draft and place are as
 * left. A chat not in the stack below is not opened afresh from here; Back
 * stands in.
 */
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

function backToChat(
  navigation: { getState: () => { routes: readonly { name: string; params?: object }[] }; pop: (count: number) => void; goBack: () => void },
  chat: ChatParams,
) {
  const steps = stepsBackToChat(navigation, chat);
  if (steps) navigation.pop(steps);
  else navigation.goBack();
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

/**
 * A chat in the top screen's place: a chat link's. Back from it is Back from
 * the screen it replaced.
 */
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

/** The screens that bring in a place that no list has, for Choose project and for New's project pill. */
function placeRoutes(navigation: NativeStackNavigationProp<HomeStackParamList>, scheduled: boolean): ProjectPlaceRoutes {
  const kept = scheduled ? { scheduled: true } : {};
  return {
    onOpenFolder: (desktop) => navigation.navigate("ChooseFolder", { ...desktop, path: "~", purpose: "start", ...kept }),
    onImportFromGit: (desktop) => navigation.navigate("GitImport", { ...desktop, ...kept }),
    onNewProject: (desktop) => navigation.navigate("NewProject", { ...desktop, ...kept }),
  };
}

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
    activeDeviceId,
    snapshot,
    isRefreshing,
    refreshSnapshot,
    isFleetRefreshing,
    refreshFleet,
    sharedPlaces,
    forgetPlace,
    selectSession,
    removeSession,
    renameSession,
  } = useSessionData();
  const { chats, openedAt } = useChats();
  const { lastProject, refresh: refreshLastProject } = useLastProject();
  const notices = useNotices();

  // The bell's dot counts what the notices screen would show, from the same
  // builder — a badge that could disagree with its own screen would be worse
  // than no badge.
  const desktops = useDesktopsAgents(sessions);
  const residents = desktops.flatMap(({ session: { deviceId }, agents }) =>
    (agents.residents?.residents ?? []).map((resident) => ({ deviceId, resident })),
  );
  const lanes = splitNotices(buildNotices({ chats, residents, openedAt, now: Date.now() }), notices.readIds);
  // A chat's pull request opens in the phone's viewer where its desktop's
  // grant covers the reads (they ride `workspace.mobile_command`, which the
  // desktop holds to `workspace:operate`); elsewhere in the browser, as before.
  // A desktop too old to serve them says so on the viewer, which offers the
  // browser from there.
  const viewsPullRequests = (deviceId: string) => {
    const paired = sessions.find((candidate) => candidate.deviceId === deviceId);
    // The desktop reads a pull request in full for a pairing that may operate it.
    return !!paired && pairingMay(paired, "workspace:operate");
  };

  /** The screens that a chat pushes over itself. It stays mounted beneath them and keeps the one socket they read from. */
  const chatPushes = (navigation: NativeStackNavigationProp<HomeStackParamList>, chat: ChatParams) => ({
    onOpenAgents: () => navigation.push("ConversationAgents", chat),
    onOpenAgent: (laneId: string, item?: string) => navigation.push("ConversationAgent", { ...chat, laneId, item }),
    onOpenWorkflow: (taskId: string) => navigation.push("ConversationWorkflow", { ...chat, taskId }),
    onOpenSubagent: ({ thread, parent }: Pick<HomeStackParamList["Conversation"], "thread" | "parent">) =>
      // not-copy: this is a route name that the navigator matches, and no person reads it.
      navigation.push("Conversation", { deviceId: chat.deviceId, thread, parent }),
    // A fork made here opens over the chat it came from, by its ids.
    onOpenChat: ({ workspaceId, agentId }: { workspaceId: string; agentId: string }) =>
      navigation.push("ConversationLink", { deviceId: chat.deviceId, workspaceId, agentId }),
    onOpenPlan: (requestId: string) => navigation.push("ConversationPlan", { ...chat, requestId }),
    onOpenChanges: (turnSeq: number) => navigation.push("ConversationChanges", { ...chat, turnSeq }),
    onOpenEditorShown: openEditorShown(navigation, chat),
    onOpenFile: (file: HomeStackParamList["ConversationEditorFiles"]["files"][number]) =>
      navigation.push("ConversationEditorFiles", { ...chat, files: [file], linked: true }),
    onOpenPullRequest: viewsPullRequests(chat.deviceId)
      ? (url: string) => navigation.push("PullRequest", { deviceId: chat.deviceId, url })
      : undefined,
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
      <HomeStack.Screen name="HomeOverview" listeners={{ focus: refreshLastProject }} options={{ headerShown: false }}>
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
            onOpenPullRequest={(deviceId) =>
              viewsPullRequests(deviceId) ? (url) => navigation.navigate("PullRequest", { deviceId, url }) : null
            }
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenScheduled={() => navigation.navigate("Scheduled")}
            onOpenSettings={() => navigation.navigate("SettingsHome")}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onPairAgain={() => navigation.navigate("Pairing")}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="StartingChat" options={{ headerShown: false }}>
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
        options={({ route }) => ({ headerShown: false, ...(route.params.replacesStarting ? { animation: "none" as const } : {}) })}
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
              onBack={() => navigation.goBack()}
              // not-copy: this is a route name that the navigator matches, and no person reads it.
              onPairAgain={() => navigation.navigate("Pairing")}
              parent={route.params.parent}
              onOpenParent={
                route.params.parent
                  ? () => backToChat(navigation, { ...chat, agentId: route.params.parent!.agentId })
                  : undefined
              }
              onOpenLinked={({ environmentId, chatId }) =>
                // not-copy: this is a route name that the navigator matches, and no person reads it.
                navigation.push("ChatLink", { environment: environmentId, workspaceId: chatId })
              }
              {...chatPushes(navigation, chat)}
              onOpenPanel={(panel) =>
                navigation.push("SurfacePanel", {
                  deviceId: chat.deviceId,
                  workspaceId: chat.workspaceId,
                  agentId: chat.agentId,
                  extensionId: panel.extensionId,
                  panelId: panel.panelId,
                  title: panel.title,
                })
              }
            />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationAgents" options={{ headerShown: false }}>
        {({ navigation, route }) => (
          <ConversationAgentsScreen
            conversation={route.params}
            onBack={() => navigation.goBack()}
            onOpenAgent={(laneId) => navigation.push("ConversationAgent", { ...route.params, laneId })}
            // A chat of its own, on a socket of its own, stacked over its parent.
            onOpenSubagent={({ thread, parent }) =>
              // not-copy: this is a route name that the navigator matches, and no person reads it.
              navigation.push("Conversation", { deviceId: route.params.deviceId, thread, parent })
            }
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationAgent" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="ConversationWorkflow" options={{ headerShown: false }}>
        {({ navigation, route }) => (
          <ConversationWorkflowScreen
            conversation={route.params}
            taskId={route.params.taskId}
            onBack={() => navigation.goBack()}
            onOpenAgent={(laneId) => navigation.push("ConversationAgent", { ...route.params, laneId })}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationPlan" options={{ headerShown: false }}>
        {({ navigation, route }) => (
          <ConversationPlanScreen conversation={route.params} requestId={route.params.requestId} onBack={() => navigation.goBack()} />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationChanges" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="ConversationEditorFiles" options={{ headerShown: false }}>
        {({ navigation, route }) => (
          <ConversationEditorFilesScreen
            conversation={route.params}
            files={route.params.files}
            linked={route.params.linked}
            onBack={() => navigation.goBack()}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ConversationFileDiff" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="PullRequest" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="PullRequestFile" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="ConversationLink" options={{ headerShown: false }}>
        {({ navigation, route }) => (
          <ConversationLinkScreen
            key={JSON.stringify([route.params.deviceId, route.params.workspaceId, route.params.agentId])}
            target={route.params}
            onBack={() => navigation.goBack()}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onPairAgain={() => navigation.navigate("Pairing")}
            onOpenAgents={() => navigation.push("ConversationAgents", route.params)}
            onOpenAgent={(laneId, item) => navigation.push("ConversationAgent", { ...route.params, laneId, item })}
            onOpenSubagent={({ thread, parent }) =>
              // not-copy: this is a route name that the navigator matches, and no person reads it.
              navigation.push("Conversation", { deviceId: route.params.deviceId, thread, parent })
            }
            onOpenPlan={(requestId) => navigation.push("ConversationPlan", { ...route.params, requestId })}
            onOpenChanges={(turnSeq) => navigation.push("ConversationChanges", { ...route.params, turnSeq })}
            onOpenEditorShown={openEditorShown(navigation, route.params)}
            onOpenFile={(file) => navigation.push("ConversationEditorFiles", { ...route.params, files: [file], linked: true })}
            onOpenChat={({ workspaceId, agentId }) =>
              navigation.push("ConversationLink", { deviceId: route.params.deviceId, workspaceId, agentId })
            }
            onOpenPanel={(panel) =>
              navigation.push("SurfacePanel", {
                deviceId: route.params.deviceId,
                workspaceId: route.params.workspaceId,
                agentId: route.params.agentId,
                extensionId: panel.extensionId,
                panelId: panel.panelId,
                title: panel.title,
              })
            }
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="ChatLink" options={{ headerShown: false }}>
        {({ navigation, route }) => (
          <ChatLinkScreen
            key={JSON.stringify([route.params.environment ?? null, route.params.workspaceId, route.params.agent ?? null])}
            link={{
              kind: "chat",
              environmentId: route.params.environment ?? null,
              chatId: route.params.workspaceId,
              agentId: route.params.agent ?? null,
            }}
            onBack={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate("HomeOverview"))}
            // The chat takes the link's place, so Back from it is Back from the link.
            onOpen={(target) => navigation.dispatch(inPlaceOfTop(target))}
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
            onCreated={(project) => {
              // New takes the form's place: Back from it is Back to the projects, not to a form for one made already.
              openNewChat(navigation, {
                ...newChatParams({
                  deviceId: route.params.deviceId,
                  desktopName: route.params.desktopName,
                  projectName: project.name,
                  start: { kind: "folder", folder: project.path, repository: true },
                }),
                ...(route.params.scheduled ? { scheduled: true } : {}),
              }, "replace");
            }}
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
            onCloned={(clone) => {
              // New takes the form's place, as after New project: Back from it is Back to the projects.
              openNewChat(navigation, {
                ...newChatParams({
                  deviceId: route.params.deviceId,
                  desktopName: route.params.desktopName,
                  projectName: clone.name,
                  start: { kind: "folder", folder: clone.path, repository: true },
                }),
                ...(route.params.scheduled ? { scheduled: true } : {}),
              }, "replace");
            }}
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
            onStarted={(deviceId, thread, opening) =>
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
              })
            }
            // Sent: the chat shows at once as starting, over New, which keeps the words until the desktop answers.
            onStarting={(starting) => navigation.push("StartingChat", starting)}
            onStartRefused={(commandId) =>
              navigation.dispatch((state: NavigationState) => {
                const routes = routesAfterRefusedStart(state.routes, commandId);
                return CommonActions.reset({ ...state, routes, index: routes.length - 1 });
              })
            }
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
      <HomeStack.Screen name="Residents" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="Resident" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="ResidentMaker" options={{ headerShown: false }}>
        {({ navigation, route }) => {
          const { resident, session: desktop } = residentAt(route.params);
          // Deleted elsewhere while it was being changed: the form must not make a second one.
          if (route.params.residentId && !resident)
            return <Gone onBack={() => navigation.goBack()} words={copy.phone.residents.chat.gone} />;
          // The home machine may be changed on another device while the maker is open.
          const place = route.params.residentId ? null : newResidentPlace(desktops, session?.deviceId ?? null);
          const makesOn = makerDesktop(place, desktop);
          const why = place && !makesOn ? noNewResidentLine(place) : null;
          if (why) return <Gone onBack={() => navigation.goBack()} words={why} />;
          return (
            <ResidentMakerScreen
              session={makesOn ?? undefined}
              editing={resident}
              onBack={() => navigation.goBack()}
              onDone={(made) => {
                // A new one opens in the maker's place, so Back from its chat is Back to the list.
                if (route.params.residentId) navigation.goBack();
                else if (makesOn) navigation.replace("Resident", { deviceId: makesOn.deviceId, residentId: made.id });
              }}
            />
          );
        }}
      </HomeStack.Screen>
      <HomeStack.Screen name="ResidentRoutines" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="ResidentRoutine" options={{ headerShown: false }}>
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
      <HomeStack.Screen name="ResidentBrowser" options={{ headerShown: false, gestureEnabled: false }}>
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
            desktopName={session?.desktopName ?? null}
            onBack={() => navigation.goBack()}
            onMarkAllRead={notices.markAllRead}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenChat={(target) =>
              "residentId" in target ? navigation.navigate("Resident", target) : navigation.navigate("Conversation", target)
            }
            residents={residents}
            onPruneRead={notices.prune}
            openedAt={openedAt}
            readIds={notices.readIds}
            chats={chats}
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
      <HomeStack.Screen name="SurfacePanel" options={{ headerShown: false }}>
        {({ navigation, route }) => (
          <SurfacePanelScreen
            {...route.params}
            onBack={() => navigation.goBack()}
            onOpenChat={(target) => openPressedChat(navigation, { ...target, deviceId: route.params.deviceId })}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Door" options={{ headerShown: false }}>
        {({ navigation, route }) => (
          <DoorScreen
            {...route.params}
            onBack={() => navigation.goBack()}
            // not-copy: this is a route name that the navigator matches, and no person reads it.
            onOpenDoor={(door) => navigation.push("Door", door)}
            // The door hands this only a press that went to a desktop's own server: a chat on one of the desktop's
            // machines is not among the desktop's chats, so a machine's door opens none.
            onOpenChat={(target) => openPressedChat(navigation, target)}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Scheduled" options={{ headerShown: false }}>
        {({ navigation }) => (
          <ScheduledAgentsScreen
            onBack={() => navigation.goBack()}
            onNew={() => navigation.navigate("ChooseProject", { scheduled: true })}
            sessions={sessions}
          />
        )}
      </HomeStack.Screen>
      <HomeStack.Screen name="Desktop">
        {({ navigation, route }) =>
          route.params.deviceId ? (
            <>
              {/* Its revoke button is offered when the snapshot's commands say so. */}
              <SnapshotWatch />
              <DesktopDetailScreen
                isActive={route.params.deviceId === activeDeviceId}
                onBack={() => navigation.goBack()}
                onForget={() => {
                  removeSession(route.params.deviceId);
                  navigation.goBack();
                }}
                onRename={(name) => renameSession(route.params.deviceId, name)}
                onSelect={() => selectSession(route.params.deviceId)}
                // not-copy: this is a route name that the navigator matches, and no person reads it.
                onStartPairing={() => navigation.navigate("Pairing")}
                session={sessions.find((candidate) => candidate.deviceId === route.params.deviceId) ?? null}
              />
            </>
          ) : (
            <DesktopsScreen
              activeDeviceId={activeDeviceId}
              isFleetRefreshing={isFleetRefreshing}
              onBack={() => navigation.goBack()}
              // not-copy: this is a route name that the navigator matches, and no person reads it.
              onOpenDesktop={(deviceId) => navigation.push("Desktop", { deviceId })}
              onRefreshFleet={refreshFleet}
              // not-copy: this is a route name that the navigator matches, and no person reads it.
              onStartPairing={() => navigation.navigate("Pairing")}
              sessions={sessions}
              sharedPlaces={sharedPlaces}
              onForgetPlace={forgetPlace}
            />
          )
        }
      </HomeStack.Screen>
      <HomeStack.Screen name="Web">
        {({ navigation }) => (
          <>
            <SnapshotWatch />
            <WebTargetsScreen
              isRefreshing={isRefreshing}
              onBack={() => navigation.goBack()}
              onOpen={(target) => void openWebTarget(target)}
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

