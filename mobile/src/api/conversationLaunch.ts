import { isConversationWirePermissionPreset } from "../../../packages/conversation-protocol/src/public";
import {
  STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY,
  STUDIO_CHAT_CONTAINERS_CAPABILITY,
  type StudioConversationCreate,
} from "../../../packages/studio-protocol/src/public";
import { StudioError } from "../../../packages/client-runtime/src/public";
import {
  type ConversationWirePermissionPreset as ConversationPermissionPreset,
  type ConversationListedThread as ConversationThread,
} from "../../../packages/conversation-protocol/src/public";
import { plainLineBreaks } from "../features/conversations/sendRules";
import { commandIdFor } from "./commandId";
import { desktopStudio, type DesktopStudioOptions } from "./desktopStudio";
import { copy } from "../../../src/shared/copy";
import { trimMessageText } from "../../../src/shared/conversation/messageText";

// Starting a chat on a paired desktop: `conversation.create` on the desktop's
// Studio protocol (desktopStudio.ts). The desktop starts a new chat in the
// chosen project's folder, starts its session and sends the prompt as its
// first message, and answers once the session is up, without waiting for the
// reply. The phone then subscribes to the conversation like any other.
//
// Everything that decides what is sent and what an answer means is pure and
// exported, so the regression suite reads the same rules the screen runs.

// A launch waits on a real CLI starting on the desktop; a paired desktop
// allows a minute for the same call.
export const CONVERSATION_CREATE_TIMEOUT_MS = 60_000;
/**
 * A chat in a fresh container may take far longer: the first one on the
 * desktop builds BuildDog's image there, then the container is made and the
 * project cloned. Just past the desktop's own wait for its shell, as the
 * desktop's window waits.
 */
export const CONTAINER_CREATE_TIMEOUT_MS = 51 * 60_000;

export interface CreateConversationInput {
  /** The project to start in; ignored with `noProject`, `folder` or `projectId`. */
  workspaceId: string;
  /**
   * Start the one chat of a project that the person made (`projects.list`), in
   * place of `workspaceId`. The project says where it runs, so it takes no
   * folder and no worktree. Refused as `conflict` where the project has its
   * chat already.
   */
  projectId?: string;
  /** Start the chat under no project, in a folder of its own on the desktop, in place of `workspaceId`. */
  noProject?: boolean;
  /**
   * Start the chat in this folder on the desktop, by its full path there, in
   * place of `workspaceId`: a folder that no project there names yet, as the
   * desktop's own New chat starts one in a folder it browsed. The chat is new
   * by what it is, so `newChat` is not sent with it.
   */
  folder?: string;
  /** The chat's first message. */
  prompt?: string;
  /** CLI plugin id from `cli.runtime.list`; omitted takes the desktop's last-selected CLI. */
  cli?: string;
  /** That CLI's model id; the CLI's own default when omitted. */
  cliModel?: string;
  /**
   * Omitted, the preset the desktop chose for that CLI. `manual` and `auto`
   * only to a desktop that declares `conversation-permission-modes`: an older
   * one reads either as `none`.
   */
  permissionPreset?: ConversationPermissionPreset;
  /**
   * Start the chat as a chat of its own in the workspace's folder, rather than
   * as one more agent inside that workspace. A workspace on the desktop is one
   * chat and its name is that chat's title, so a phone's New added to an
   * existing workspace wore the older chat's title and sat inside it. A
   * desktop from before the argument ignores it and does the latter.
   */
  newChat?: boolean;
  /**
   * With `newChat`, start the chat in a worktree of its own, cut as the
   * desktop's New chat cuts one: from its worktree pool, on the project's
   * branch, filed under the project. Only to a desktop that advertises
   * `new-chat-worktree`: an older one skips the argument and starts the chat
   * in the checkout. Refused as `worktree_unavailable` (a folder that is not
   * a repository, or one on an SSH machine), with nothing started.
   */
  worktree?: boolean;
  /**
   * The effort the chat runs at, one of the CLI's `reasoningLevels`. Only to a
   * desktop that advertises `new-chat-effort`; another level is refused as
   * `unsupported_effort`. Omitted, the CLI's own default.
   */
  effort?: string;
  /** Start it at its model's faster speed, which can cost more. Only for a model that the desktop lists with one. */
  fast?: boolean;
  /**
   * Start the chat in a fresh container of its own on the desktop's own
   * computer, with the project cloned into it from its remote. Only to a
   * desktop that advertises `chat-containers`: an older one would drop it and
   * start the chat on its own disk, so it is refused here first. It takes no
   * worktree.
   */
  container?: boolean;
}

/** What the desktop answers once the session is up. */
export interface LaunchedConversation {
  workspaceId: string;
  agentId: string;
  name: string;
  cli: string;
  providerId: string;
  modelId: string;
  sessionId: string;
  /** The server in the chat's own container, by its environment id, when one was asked for. */
  container?: { environmentId: string | null };
}

/**
 * `unsupported` means the desktop's Studio does not serve chat creation, so
 * nothing the phone can send will start a chat there.
 */
export type ConversationLaunchFailure = "unsupported" | "refused" | "unavailable" | "unpaired";

export type CreateConversationResult =
  | { ok: true; conversation: LaunchedConversation }
  | {
      ok: false;
      failure: ConversationLaunchFailure;
      title: string;
      message?: string;
      /** The desktop's refusal code, where it gave one New can act on (`worktree_unavailable`). */
      code?: string;
      /** The desktop did start the chat, and only did not say which one it is. */
      started?: boolean;
    };

/** What `conversation.create` is asked, without the command id the call adds. */
export type ConversationCreateArgs = StudioConversationCreate;

/**
 * The create's params: only what was actually chosen. An empty string would
 * be a choice of nothing, and the desktop reads a present field as a choice.
 */
export function buildConversationCreateArgs(input: CreateConversationInput): ConversationCreateArgs {
  const folder = input.folder?.trim() ?? "";
  const args: Record<string, unknown> = input.projectId
    ? { projectId: input.projectId }
    : input.noProject
    ? { noProject: true }
    : folder
      ? { folder }
      : { workspaceId: input.workspaceId.trim() };
  const prompt = input.prompt === undefined ? "" : trimMessageText(plainLineBreaks(input.prompt));
  if (prompt) args.prompt = prompt;
  if (input.cli?.trim()) args.cli = input.cli.trim();
  if (input.cliModel?.trim()) args.model = input.cliModel.trim();
  if (isConversationWirePermissionPreset(input.permissionPreset)) {
    args.permissionPreset = input.permissionPreset;
  }
  // A chat in a folder or under no project is new by what it is.
  if (input.newChat && !input.noProject && !folder && !input.projectId) args.newChat = true;
  // A worktree is where a new chat is born; the desktop refuses one asked
  // for a chat joining a workspace, so it is never sent without `newChat`
  // or a folder. "No folder" takes the workspace's place, and no worktree:
  // there is no checkout to cut one from.
  if ((input.newChat || folder) && input.worktree && !input.noProject && !input.container && !input.projectId) args.worktree = true;
  // The desktop's own computer is the one place the phone offers.
  if (input.container && !input.projectId) args.container = { place: { kind: "local" } };
  const effort = input.effort?.trim();
  if (effort) args.effort = effort;
  if (input.fast) args.fast = true;
  return args as ConversationCreateArgs;
}

/**
 * What the desktop's refusal means, in the words the screen shows.
 *
 * The desktop says each refusal in its own stable sentence, written for any
 * client; the codes a person can act on are said again here in their terms.
 * A code this phone does not know keeps the desktop's sentence.
 */
export function readConversationCreateFailure(error: unknown, machineName: string): CreateConversationResult {
  const machine = machineName.trim() || copy.phone.api.conversationLaunch.theDesktop;
  const code = error instanceof StudioError ? error.code : "";
  const detail = error instanceof Error ? error.message : "";
  switch (code) {
    case "unauthorized":
    case "revoked":
      return { ok: false, failure: "unpaired", title: copy.phone.api.conversationLaunch.thisPhoneIsNoLonger(machine), message: copy.phone.api.conversationLaunch.pairAgainFromSettings };
    case "peer_mismatch":
      return { ok: false, failure: "unpaired", title: detail };
    case "unknown_method":
      return chatLaunchUnsupported(machine);
    case "unavailable":
    case "disconnected":
    case "offline":
    case "":
      return { ok: false, failure: "unavailable", title: copy.phone.api.conversationLaunch.didNotAnswer(machine), message: detail || copy.phone.api.conversationLaunch.isTailscaleUpOnBoth };
    default:
      return refusal(code, detail, machine);
  }
}

/** What a desktop earns whose Studio does not serve chat creation. */
export function chatLaunchUnsupported(machine: string): CreateConversationResult {
  return {
    ok: false,
    failure: "unsupported",
    title: copy.phone.api.conversationLaunch.cannotStartChatAgentsYet(machine),
    message: copy.phone.api.conversationLaunch.updateStudioThereFirst,
  };
}

function refusal(code: string, detail: string, machine: string): CreateConversationResult {
  const refused = (title: string, message?: string, carried?: string): CreateConversationResult => ({
    ok: false,
    failure: "refused",
    title,
    message,
    ...(carried ? { code: carried } : {}),
  });
  switch (code) {
    case "scope_required":
      return refused(copy.phone.api.conversationLaunch.thisPhoneMayNotStart(machine), copy.phone.api.conversationLaunch.pairAgainWithChatControl);
    case "unknown_workspace":
      return refused(copy.phone.api.conversationLaunch.thatProjectIsNoLonger(machine), copy.phone.api.conversationLaunch.openItInBuildDogThere);
    case "workspace_folder_missing":
      return refused(copy.phone.api.conversationLaunch.thatProjectHasNoFolder(machine));
    case "no_cli_selected":
      return refused(copy.phone.api.conversationLaunch.hasNoCLIChosenYet(machine), copy.phone.api.conversationLaunch.pickOneUnderAgentAnd);
    case "cli_not_conversational":
      return refused(copy.phone.api.conversationLaunch.thatCLICannotRunAs(machine), copy.phone.api.conversationLaunch.pickAnotherUnderAgentAnd);
    // The desktop's reason says which ("…is not a git repository…", an SSH
    // machine's folder, git's own failure), and nothing was started: New
    // keeps the prompt and offers to start without one.
    case "worktree_unavailable":
      return refused(copy.phone.api.conversationLaunch.couldNotMakeAWorktree(machine), detail || undefined, code);
    case "unsupported_effort":
      return refused(copy.phone.api.conversationLaunch.doesNotOfferThatEffort(machine), detail || copy.phone.api.conversationLaunch.pickAnotherUnderAgentAnd, code);
    default:
      return refused(copy.phone.api.conversationLaunch.couldNotStartTheChat(machine), detail || undefined);
  }
}

/**
 * The thread to open when the list has not caught up with the launch yet.
 *
 * Only what the desktop said is filled in; the rest is what a chat that has just
 * started is. The conversation screen replaces all of it from its first
 * snapshot, so a guess here lasts one frame.
 */
export function threadFromLaunch(
  conversation: LaunchedConversation,
  options: { now: number; permissionPreset?: ConversationPermissionPreset },
): ConversationThread {
  return {
    workspaceId: conversation.workspaceId,
    agentId: conversation.agentId,
    ...(conversation.sessionId ? { sessionId: conversation.sessionId } : {}),
    title: conversation.name || copy.phone.api.conversationLaunch.chat,
    phase: "starting",
    updatedAt: options.now,
    createdAt: options.now,
    providerId: conversation.providerId,
    modelId: conversation.modelId,
    turnCount: 0,
    lastSeq: 0,
    ...(options.permissionPreset ? { permissionPreset: options.permissionPreset } : {}),
  };
}

/** The listed thread for a launch, which carries the catalog and capabilities the create answer does not. */
export function findLaunchedThread(
  threads: readonly ConversationThread[],
  conversation: Pick<LaunchedConversation, "workspaceId" | "agentId">,
): ConversationThread | null {
  return (
    threads.find((thread) => thread.workspaceId === conversation.workspaceId && thread.agentId === conversation.agentId) ??
    null
  );
}

/** A command id for one New: its retries carry the same id, so the desktop starts the chat once. */
export function newCommandId(): string {
  return commandIdFor("chat");
}

/**
 * Starts a chat on one paired desktop. Never throws: a desktop that did not
 * answer is a result the screen shows, like any refusal.
 */
export async function createConversation(
  target: { baseUrl: string; deviceToken: string; machineName: string },
  input: CreateConversationInput,
  options: DesktopStudioOptions & {
    timeoutMs?: number;
    commandId?: string;
    /**
     * Told every step that the chat's container has taken so far, in words,
     * as each starts, where the desktop says them (`chat-container-setup`).
     * A desktop before it never calls it.
     */
    onContainerSetup?: (steps: string[]) => void;
  } = {},
): Promise<CreateConversationResult> {
  const machine = target.machineName.trim() || copy.phone.api.conversationLaunch.theDesktop;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Set from inside the call below, so it is a holder rather than a variable that the compiler narrows.
  const setup: { stop: (() => void) | null } = { stop: null };
  const commandId = options.commandId ?? newCommandId();
  const tooLong = new Promise<"timeout">((resolve) => {
    timer = setTimeout(
      () => resolve("timeout"),
      options.timeoutMs ?? (input.container ? CONTAINER_CREATE_TIMEOUT_MS : CONVERSATION_CREATE_TIMEOUT_MS),
    );
  });
  try {
    const answer = await Promise.race([
      desktopStudio(target, options).then((client) => {
        // A desktop that makes no chat containers would start the chat on its own disk.
        if (input.container && !client.supports(STUDIO_CHAT_CONTAINERS_CAPABILITY))
          throw new StudioError(
            "chat_containers_unavailable",
            copy.phone.api.conversationLaunch.makesNoChatContainers(machine),
          );
        // Heard before the create is sent, so that its first step is not missed.
        const onSetup = input.container ? options.onContainerSetup : undefined;
        if (onSetup && client.supports(STUDIO_CHAT_CONTAINER_SETUP_CAPABILITY))
          setup.stop = client.subscribe("conversation.containerSetup", { commandId }, {
            onPayload: (setup) => onSetup(setup.steps),
          });
        return client.rpc["conversation.create"]({ ...buildConversationCreateArgs(input), commandId });
      }),
      tooLong,
    ]);
    // A minute is long past a healthy start, but the desktop may still have
    // started it: say where it would be rather than that it failed.
    if (answer === "timeout")
      return { ok: false, failure: "unavailable", title: copy.phone.api.conversationLaunch.tookTooLongToStart(machine), message: copy.phone.api.conversationLaunch.ifItStartedItIs };
    const conversation = answer.conversation;
    if (!conversation.workspaceId || !conversation.agentId) {
      return { ok: false, failure: "refused", started: true, title: copy.phone.api.conversationLaunch.didnTSayWhichChat(machine), message: copy.phone.api.conversationLaunch.findItUnderChats };
    }
    return {
      ok: true,
      conversation: {
        workspaceId: conversation.workspaceId,
        agentId: conversation.agentId,
        name: conversation.name ?? "",
        cli: conversation.cli ?? "",
        providerId: conversation.providerId ?? "",
        modelId: conversation.modelId ?? "",
        sessionId: conversation.sessionId ?? "",
        ...(input.container ? { container: { environmentId: conversation.container?.environmentId ?? null } } : {}),
      },
    };
  } catch (error) {
    return readConversationCreateFailure(error, machine);
  } finally {
    clearTimeout(timer);
    setup.stop?.();
  }
}
