import type { ApiResult } from "./types";
import { desktopStudio, studioFailure, type DesktopStudioOptions } from "./desktopStudio";
import { presentStudioFailure, type StudioClient } from "../../../packages/client-runtime/src/public";
import {
  STUDIO_KNOWLEDGE_BASE_CAPABILITY,
  STUDIO_NEW_CHAT_MEMORY_CAPABILITY,
  type KnowledgeBaseChoice,
  type KnowledgeBaseChoices,
  type KnowledgeBaseRepository,
  type KnowledgeBaseView,
  type NewChatMemory,
  type CloneProgress,
  type RepositoryCloneInput,
  type RepositoryCloneResult,
  type VersionControlRepository,
} from "../../../packages/studio-protocol/src/public";
import { copy } from "../../../src/shared/copy";
import { readCliRuntimes, type CliRuntime } from "../features/conversations/launchLogic";
import { readPhoneMcpServers } from "../features/conversations/chatMcpLogic";
import type { ChatMcpServer } from "../../../packages/conversation-timeline/src/public";
import { isProjectHue } from "../theme/projectHue";
import { comparablePath, lastPathSegment, workspaceProject } from "../features/projects/worktreeProjectLogic";
import { githubAccountOf, type GitHubAccount } from "../features/conversations/gitImportLogic";

// The phone's reads of what a desktop holds, before and beside a chat: the
// projects it has open (`workspaces.list`: the chat's project pill, and step
// one of New), the CLIs and models New may offer (`cliRuntimes.list`), and a
// project's checkout (`workspaces.checkout`). Asked over the desktop's Studio
// protocol (desktopStudio.ts), which answers them from the same services its
// gateway tools do.

const READ_TIMEOUT_MS = 10_000;
/** How long a clone on the desktop may take before the phone stops waiting for it, as the desktop's window waits. */
const CLONE_TIMEOUT_MS = 30 * 60_000;
/** How long a sign-in may wait for the person to finish it in the browser: the login's own limit. */
const SIGN_IN_TIMEOUT_MS = 15 * 60_000;

/** One project the desktop has open, as `workspace.list` reports it. */
export interface DesktopWorkspace {
  workspaceId: string;
  /** The desktop's display name for the workspace ("Chat", "acme-app"). */
  name: string;
  /**
   * The last segment of the project's folder, which is what a person calls
   * the project: for a chat in one of the project's worktrees, the project's
   * name ("multicode"), not the worktree's ("pool-02").
   */
  projectName: string;
  folderPath: string | null;
  /** The project's own folder: the folder itself, or the checkout its worktree was cut from. */
  projectFolder?: string | null;
  /** The worktree's name when the folder is one of the project's worktrees; null or absent otherwise. */
  worktree?: string | null;
  /**
   * A chat started without a project, in a folder of its own under the
   * desktop's "No project" root: it lists as "No project", in no colour, as
   * the desktop's sidebar files it. Absent or false otherwise.
   */
  projectless?: boolean;
  /**
   * What makes two workspaces one project: the repository's canonical key when
   * the desktop knows one (every clone and worktree of a repo shares it), else
   * the project's folder. Null for a workspace with no folder, which is not a
   * project.
   */
  projectKey: string | null;
  /**
   * The project's hue when the desktop sends one on this list. Read, never
   * derived: the desktop owns the hash (see theme/projectHue.ts).
   */
  projectHue: number | null;
  /**
   * How much the desktop has used this folder's project for new chats, its
   * own and this phone's (`projectFrecency` on the list): New lists the
   * projects by it. Absent for a folder with no project.
   */
  projectFrecency?: number;
  /** The desktop's latest new chat in the folder, epoch ms; null for never. */
  projectLastUsedAt?: number | null;
  /**
   * When the chat was settled on the desktop, where the desktop advertises
   * `conversation-lifecycle`; null or absent when it is not. Such a desktop
   * leaves settled chats off its chat list already; the phone drops them as
   * well, so a list read a moment apart from this one cannot bring one back.
   */
  settledAt?: number | null;
  /**
   * The chat is Dog's own, as the desktop marks it (`dog-mark`). He is not one
   * of the conversations and has no project, so the chat list and New's
   * projects both leave the row out. Absent from every other chat.
   */
  dog?: true;
  /** A long-lived agent's own chat, which is in no list of chats or projects either. */
  resident?: true;
}

/**
 * Where a workspace's folder stands in git, as New's context strip says it:
 * the branch it is on, and the worktree's name when the folder is one rather
 * than the repository's main checkout. Read-only: the phone does not make or
 * switch either.
 */
export interface WorkspaceCheckout {
  branch: string | null;
  worktree: string | null;
  /**
   * The branch the repository's main checkout is on: what New's worktree is
   * cut from ("from main"), whichever of the repository's folders the
   * project was asked about through. Null where the answer lists no main
   * worktree.
   */
  mainBranch: string | null;
}

/** What a screen needs from the gateway; the harness supplies a fake of the same shape. */
export interface WorkspacesApi {
  /** The CLIs this desktop holds and the models each declares — never a guessed id. */
  listCliRuntimes(): Promise<ApiResult<CliRuntime[]>>;
  /** The projects this desktop has open: the chat's project pill, and step one of New. */
  listWorkspaces(): Promise<ApiResult<DesktopWorkspace[]>>;
  /**
   * The workspace's checkout, from `workspace.checkout` (`workspace:read`).
   * Null data for a folder that is not a git repository.
   */
  readCheckout(workspace: { workspaceId: string; folderPath: string | null }): Promise<ApiResult<WorkspaceCheckout | null>>;
  /**
   * The knowledge base of the project a folder belongs to, on the desktop, with
   * what it may be set to (`knowledgeBase.get`, `workspaces:read`). Refused in
   * words by a desktop that does not keep knowledge bases.
   */
  readKnowledgeBase(folder: string): Promise<ApiResult<KnowledgeBaseView & { choices: KnowledgeBaseChoices }>>;
  /** Set it, or remove it with null (`knowledgeBase.set`, `workspaces:operate`). */
  setKnowledgeBase(folder: string, choice: KnowledgeBaseChoice | null): Promise<ApiResult<KnowledgeBaseView>>;
  /** The GitHub repositories the desktop's account reaches (`knowledgeBase.repositories`). */
  listKnowledgeRepositories(): Promise<ApiResult<{ repositories: KnowledgeBaseRepository[]; note?: string }>>;
  /**
   * Where the New chat of the project a folder belongs to last left its
   * Worktree switch, on the desktop (`newChatMemory.get`, `workspaces:read`).
   * Refused by a desktop that does not keep the memory, which New reads as on.
   */
  readNewChatMemory(folder: string): Promise<ApiResult<NewChatMemory>>;
  /** Remember where that project's New chat leaves the switch (`newChatMemory.set`, `workspaces:operate`). */
  rememberNewChatWorktree(folder: string, worktree: boolean): Promise<ApiResult<NewChatMemory>>;
  /**
   * The MCP servers a chat's CLI has in one of the desktop's projects, with
   * how each last connected and its tools, for the MCP pill
   * (`workspaces.extensions`, `workspaces:read`). The chat's id has the
   * desktop read them where that chat runs, its worktree when it has one.
   */
  readMcpServers(workspaceId: string, cli: string, agentId: string): Promise<ApiResult<ChatMcpServer[]>>;
  /**
   * The folders inside a folder on the desktop, each marked when it is a git
   * repository, for New's folder picker (`files.listFolders`). `~` is the
   * desktop's home folder, and the answer's `path` says where that is.
   */
  listFolders(path: string): Promise<ApiResult<DesktopFolders>>;
  /** Where a new project's folder goes by default on the desktop: Documents, else home (`files.defaultWorkspaceParent`). */
  readDefaultProjectParent(): Promise<ApiResult<string | null>>;
  /**
   * Make a new project on the desktop (`github.newProject`): a folder named
   * `name` inside `parentDir`, with a git repository and a first commit in
   * it. It is not published anywhere. Refused in the desktop's words when the
   * name is taken or cannot be a folder's.
   */
  createProject(parentDir: string, name: string): Promise<ApiResult<{ path: string; warning: string | null }>>;
  /**
   * Where the desktop's GitHub tool (`gh`) stands, from its provider probes
   * (`versionControl.probeProviders`): signed in, signed out, or not there.
   */
  readGitHubAccount(): Promise<ApiResult<GitHubAccount>>;
  /**
   * One page, from 1, of the repositories that the desktop's `gh` sign-in
   * reaches, most recently changed first (`versionControl.listRepositories`).
   */
  listRepositories(page: number): Promise<ApiResult<{ repositories: VersionControlRepository[]; more: boolean }>>;
  /**
   * Start `gh`'s sign-in on the desktop (`providers.signInStart`): the page
   * to open, and the code to type there when it shows one.
   */
  startGitHubSignIn(): Promise<ApiResult<{ id: string; url: string; code: string | null }>>;
  /** Answered when that sign-in ends, however long the person takes (`providers.signInWait`). */
  waitForSignIn(id: string): Promise<ApiResult<null>>;
  /** Stop a sign-in that is still waiting (`providers.signInCancel`). */
  cancelSignIn(id: string): Promise<void>;
  /**
   * Clone a repository on the desktop (`github.clone`), hearing how it goes
   * from `github.cloneProgress` for this clone's id until it ends. The
   * desktop's refusal, such as a folder that is taken, is its answer, not a
   * failure of the call.
   */
  cloneRepository(
    input: RepositoryCloneInput,
    onProgress: (progress: CloneProgress) => void,
  ): Promise<ApiResult<RepositoryCloneResult>>;
}

/** One folder inside another on the desktop. */
export interface DesktopFolder {
  name: string;
  /** The folder is a git repository. */
  repository: boolean;
}

/** A folder on the desktop, by its full path there, and the folders in it. */
export interface DesktopFolders {
  path: string;
  folders: DesktopFolder[];
  /** The folder holds more folders than the answer carries. */
  truncated: boolean;
}

/**
 * `workspace.checkout`'s answer as the strip needs it, or null for a folder
 * that is not a repository. The folder is a worktree when the repository lists
 * it as one of its worktrees and not as the main one; its name is the
 * folder's own. Every field is read fail-soft: a branch that is not a string
 * is no branch.
 */
export function readWorkspaceCheckout(data: unknown, folderPath: string | null): WorkspaceCheckout | null {
  if (!isRecord(data) || data.git !== true) return null;
  const branch = typeof data.branch === "string" && data.branch.trim() ? data.branch.trim() : null;
  const folder = folderPath ? comparablePath(folderPath) : null;
  const worktrees = Array.isArray(data.worktrees) ? data.worktrees : [];
  const own = folder
    ? worktrees.find(
        (entry) => isRecord(entry) && typeof entry.path === "string" && comparablePath(entry.path) === folder,
      )
    : undefined;
  const worktree = own && isRecord(own) && own.isMain !== true ? lastPathSegment(String(own.path)) : null;
  const main = worktrees.find((entry) => isRecord(entry) && entry.isMain === true);
  const mainBranch =
    isRecord(main) && typeof main.branch === "string" && main.branch.trim()
      ? main.branch.trim()
      : worktree === null
        ? branch
        : null;
  return { branch, worktree, mainBranch };
}

/**
 * One read over the desktop's Studio, answered or failed in the phone's words.
 * A read that has not answered in `READ_TIMEOUT_MS` fails as unavailable; the
 * connection itself stays, to answer the next.
 */
async function ask<T>(
  options: { baseUrl: string; deviceToken: string },
  read: (client: StudioClient) => Promise<T>,
  studio: DesktopStudioOptions,
  timeoutMs: number = READ_TIMEOUT_MS,
): Promise<ApiResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await Promise.race([
      desktopStudio(options, studio).then(read),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(copy.phone.api.tailnetWorkspaces.theDesktopDidNotAnswer)), timeoutMs);
      }),
    ]);
    return { ok: true, data: answer };
  } catch (error) {
    const failed = studioFailure(error);
    return { ok: false, errorCode: failed.errorCode, message: failed.message };
  } finally {
    clearTimeout(timer);
  }
}

/** The desktop's projects, from `workspaces.list`'s rows: what the picker and the chat's pill show. */
export function readDesktopWorkspaces(rows: readonly unknown[]): DesktopWorkspace[] {
  const workspaces: DesktopWorkspace[] = [];
  for (const entry of rows) {
    if (!isRecord(entry)) continue;
    const workspaceId = typeof entry.id === "string" ? entry.id : null;
    if (!workspaceId) continue;
    const folderPath = typeof entry.folderPath === "string" && entry.folderPath ? entry.folderPath : null;
    const name = typeof entry.name === "string" && entry.name ? entry.name : workspaceId;
    // The picker lists the PROJECT, not the desktop's window name: those are
    // two vocabularies ("Chat" vs "mobile") and the person picking
    // a project is thinking of the folder. The window name is the fallback
    // when a workspace has no folder at all.
    const repository = isRecord(entry.repository) ? entry.repository : null;
    const canonicalKey =
      typeof repository?.canonicalKey === "string" && repository.canonicalKey.trim()
        ? repository.canonicalKey.trim().toLowerCase()
        : null;
    // A worktree's folder files under the project it was cut from, which the
    // desktop records when it cuts the worktree and sends as the row's
    // `worktree.projectFolder` (`StudioWorkspace.worktree`). Without it the
    // phone can only guess from the folder's path, and a worktree under a
    // container named anything but `.builddog-worktrees` (one cut before the
    // container was renamed) became a project of its own.
    const recorded =
      isRecord(entry.worktree) && typeof entry.worktree.projectFolder === "string" ? entry.worktree.projectFolder : null;
    const project = workspaceProject({ folderPath, recordedRoot: recorded });
    // "No project" is one group per desktop, and not a project: no hue.
    const projectKey = project.projectless
      ? PROJECTLESS_PROJECT_KEY
      : canonicalKey
        ? `repo:${canonicalKey}`
        : project.projectFolder
          ? `folder:${comparablePath(project.projectFolder)}`
          : null;
    const projectHue = !project.projectless && isProjectHue(entry.projectHue) ? entry.projectHue : null;
    const lastUsedAt = typeof entry.projectLastUsedAt === "string" ? Date.parse(entry.projectLastUsedAt) : NaN;
    const settledAt = readSettledAt(entry.settledAt);
    workspaces.push({
      workspaceId,
      name,
      projectName: project.projectName ?? name,
      folderPath,
      projectFolder: project.projectFolder,
      worktree: project.worktree,
      ...(project.projectless ? { projectless: true } : {}),
      projectKey,
      projectHue,
      ...(typeof entry.projectFrecency === "number" && Number.isFinite(entry.projectFrecency) && entry.projectFrecency >= 0
        ? { projectFrecency: entry.projectFrecency, projectLastUsedAt: Number.isFinite(lastUsedAt) ? lastUsedAt : null }
        : {}),
      ...(settledAt !== null ? { settledAt } : {}),
      ...(entry.dog === true ? { dog: true as const } : {}),
      ...(entry.resident === true ? { resident: true as const } : {}),
    });
  }
  return oneHuePerProject(workspaces);
}

export function createTailnetWorkspacesApi(
  options: { baseUrl: string; deviceToken: string },
  studio: DesktopStudioOptions = {},
): WorkspacesApi {
  return {
    listCliRuntimes: () =>
      ask(options, async (client) => readCliRuntimes(await client.rpc["cliRuntimes.list"]({})), studio),
    listWorkspaces: () =>
      ask(options, async (client) => readDesktopWorkspaces((await client.rpc["workspaces.list"]({})).workspaces), studio),
    readCheckout: (workspace) =>
      ask(
        options,
        async (client) =>
          readWorkspaceCheckout(
            await client.rpc["workspaces.checkout"]({ workspaceId: workspace.workspaceId }),
            workspace.folderPath,
          ),
        studio,
      ),
    readKnowledgeBase: (folder) =>
      ask(options, async (client) => knowledgeBaseClient(client).request("knowledgeBase.get", { folder }), studio),
    setKnowledgeBase: (folder, choice) =>
      ask(
        options,
        async (client) =>
          knowledgeBaseClient(client).request("knowledgeBase.set", { commandId: commandId(), folder, choice }),
        studio,
      ),
    listKnowledgeRepositories: () =>
      ask(options, async (client) => knowledgeBaseClient(client).request("knowledgeBase.repositories", {}), studio),
    readNewChatMemory: (folder) =>
      ask(options, async (client) => newChatMemoryClient(client).request("newChatMemory.get", { folder }), studio),
    readMcpServers: (workspaceId, cli, agentId) =>
      ask(
        options,
        async (client) =>
          readPhoneMcpServers(await client.rpc["workspaces.extensions"]({ workspaceId, cli, ...(agentId ? { agentId } : {}) })),
        studio,
      ),
    listFolders: (path) =>
      ask(
        options,
        async (client) => {
          const answer = await client.rpc["files.listFolders"]({ path });
          return {
            path: answer.path,
            folders: answer.folders.map((folder) => ({ name: folder.name, repository: folder.repository === true })),
            truncated: answer.truncated === true,
          };
        },
        studio,
      ),
    readDefaultProjectParent: () =>
      ask(options, async (client) => (await client.rpc["files.defaultWorkspaceParent"]({})).path, studio),
    createProject: (parentDir, name) =>
      ask(
        options,
        async (client) => {
          const made = await client.rpc["github.newProject"]({ commandId: commandId(), input: { parentDir, name } });
          // The desktop's refusal is its own sentence, said where the name is typed.
          if (!made.ok) throw new Error(made.message);
          return { path: made.path, warning: made.warning };
        },
        studio,
      ),
    readGitHubAccount: () =>
      ask(
        options,
        async (client) => githubAccountOf((await client.rpc["versionControl.probeProviders"]({})).providers),
        studio,
      ),
    listRepositories: (page) =>
      ask(
        options,
        async (client) => {
          const answer = await client.rpc["versionControl.listRepositories"]({ providerId: "gh", page });
          if (!answer.ok) throw new Error(answer.message);
          return { repositories: answer.repositories, more: answer.more };
        },
        studio,
      ),
    startGitHubSignIn: () =>
      ask(
        options,
        async (client) => {
          const started = await client.rpc["providers.signInStart"]({ commandId: commandId(), providerId: "github" });
          if (!started.ok) throw new Error(started.message);
          return { id: started.id, url: started.url, code: started.code };
        },
        studio,
      ),
    waitForSignIn: (id) =>
      ask(
        options,
        async (client) => {
          const asked = commandId();
          const wait = () => client.rpc["providers.signInWait"]({ commandId: asked, id });
          // The browser that the sign-in opened sends this app to the background,
          // which can drop its connection: the same wait is asked once more.
          const done = await wait().catch(async (error: unknown) => {
            if (presentStudioFailure(error).kind !== "connection") throw error;
            return (await desktopStudio(options, studio)).rpc["providers.signInWait"]({ commandId: asked, id });
          });
          if (!done.ok) throw new Error(done.message);
          return null;
        },
        studio,
        SIGN_IN_TIMEOUT_MS,
      ),
    cancelSignIn: async (id) => {
      await ask(options, (client) => client.rpc["providers.signInCancel"]({ commandId: commandId(), id }), studio);
    },
    cloneRepository: async (input, onProgress) => {
      let stop: (() => void) | null = null;
      try {
        return await ask(
          options,
          (client) => {
            // Heard before the clone is asked for, so that its first step is not missed.
            stop = client.subscribe("github.cloneProgress", {}, {
              onPayload: (progress) => {
                if (progress.cloneId === input.cloneId) onProgress(progress);
              },
            });
            return client.rpc["github.clone"]({ commandId: commandId(), input });
          },
          studio,
          CLONE_TIMEOUT_MS,
        );
      } finally {
        (stop as (() => void) | null)?.();
      }
    },
    rememberNewChatWorktree: (folder, worktree) =>
      ask(
        options,
        async (client) =>
          newChatMemoryClient(client).request("newChatMemory.set", { commandId: commandId(), folder, worktree }),
        studio,
      ),
  };
}

/**
 * The client, where its desktop keeps New chat memory. A desktop that does not
 * keep it is refused with no words: nothing is shown, and New opens the switch on.
 */
function newChatMemoryClient(client: StudioClient): StudioClient {
  if (!client.supports(STUDIO_NEW_CHAT_MEMORY_CAPABILITY)) throw new Error("new_chat_memory_unsupported");
  return client;
}

/** The client, where its desktop keeps knowledge bases; refused in words where it does not keep them. */
function knowledgeBaseClient(client: StudioClient): StudioClient {
  if (!client.supports(STUDIO_KNOWLEDGE_BASE_CAPABILITY)) throw new Error(copy.phone.knowledgeBase.desktopNeedsUpdate);
  return client;
}

function commandId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `phone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** The project key every "No project" chat of a desktop shares. */
export const PROJECTLESS_PROJECT_KEY = "noproject:";

/**
 * Every workspace of one project in one colour.
 *
 * The desktop hashes each workspace's hue from its repository, else from its
 * own folder. For a project with no remote, that makes each pooled worktree
 * (`demo-app-04`, `demo-app-07`) a colour of its own while the phone files
 * them all under `demo-app`: one header, rows in three hues. The project's own
 * checkout is the colour the desktop's sidebar paints the project, so its hue
 * wins where it is listed; else the first worktree's, in list order, so a
 * re-read does not move it. The hue is never derived here (theme/projectHue.ts).
 */
export function oneHuePerProject<W extends Pick<DesktopWorkspace, "projectKey" | "projectHue" | "worktree">>(
  workspaces: readonly W[],
): W[] {
  const hues = new Map<string, { hue: number; checkout: boolean }>();
  for (const workspace of workspaces) {
    if (!workspace.projectKey || workspace.projectHue === null) continue;
    const checkout = !workspace.worktree;
    const held = hues.get(workspace.projectKey);
    if (held && (held.checkout || !checkout)) continue;
    hues.set(workspace.projectKey, { hue: workspace.projectHue, checkout });
  }
  return workspaces.map((workspace) => {
    const hue = workspace.projectKey ? hues.get(workspace.projectKey)?.hue : undefined;
    return hue === undefined || hue === workspace.projectHue ? workspace : { ...workspace, projectHue: hue };
  });
}

/**
 * A workspace's `settledAt`: an instant in whole, non-negative milliseconds,
 * or null for anything else, which reads as not settled. A desktop that sent
 * one in a shape this build does not know still leaves the chat off its own
 * list, so reading it as unsettled here hides nothing it should show.
 */
export function readSettledAt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

