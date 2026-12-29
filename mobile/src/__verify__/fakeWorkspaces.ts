import type { DesktopWorkspace, WorkspacesApi } from "../api/tailnetWorkspaces";
import { readCliRuntimes } from "../features/conversations/launchLogic";
import { workspaceProject } from "../features/projects/worktreeProjectLogic";
import { verifySettledAt } from "./fakeConversations";
import type { KnowledgeBaseSetting } from "../../../packages/studio-protocol/src/public";

/** Where each project's New chat last left its Worktree switch, by folder, as the phone last set it. */
const newChatWorktree = new Map<string, boolean>();
/** The fake desktop's one knowledge base, as the phone last set it. */
let knowledge: KnowledgeBaseSetting | null = { kind: "folder", path: "/Users/dev/notes/studio-knowledge" };

// A fake of the gateway's workspace and CLI reads for the screenshot harness,
// in the shapes `workspace.list` and `cli.runtime.list` return, so the chat
// list's project pills, step one of New and New's model picker draw exactly as
// they would against a real desktop. Never bundled into the app (see index.js
// / App.tsx).
//
// The CLIs are what a desktop answers with its model catalog,
// read through the app's own parse: Claude Code with a model at two context
// windows (Opus 5.5 and its 1M) and one marked New (Fable 5), Codex with
// effort levels, a runtime hosted on Claude Code, and one that cannot run as
// a chat, which New leaves off its rail.
//
// The Docs chat runs in one of the mobile project's pooled worktrees, as
// the desktop's New chat starts one by default: it lists under mobile
// with the worktree's mark, and New's projects fold its folder into the
// project. Another pooled worktree of multicode has a workspace and no chat.
const CLI_RUNTIMES = readCliRuntimes({
  clis: [
    {
      id: "claude-code",
      displayName: "Claude Code",
      agentSelectable: true,
      supportsModelSelection: true,
      models: [
        { id: "claude-opus-5-5", label: "Opus 5.5" },
        { id: "opus[1m]", label: "Opus (latest, 1M context)" },
      ],
      reasoningLevels: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
        { id: "xhigh", label: "Extra high" },
        { id: "max", label: "Max" },
      ],
      defaultReasoningLevel: "high",
      permissionPresets: ["manual", "auto", "bypass", "none"],
      catalog: {
        conversational: true,
        hostedVia: null,
        providerLabel: "Claude Code",
        allowCustomModelId: true,
        models: [
          { id: "claude-opus-5-5", label: "Opus 5.5", family: "claude-opus-5-5", familyDefault: true, contextLabel: "Standard", origin: "discovered" },
          { id: "claude-opus-5-5[1m]", label: "Opus 5.5 (1M context)", family: "claude-opus-5-5", familyDefault: false, contextLabel: "1M", origin: "discovered" },
          { id: "claude-sonnet-5-5", label: "Sonnet 5.5", family: "claude-sonnet-5-5", familyDefault: true, contextLabel: "Standard", origin: "discovered" },
          { id: "claude-fable-5", label: "Fable 5", family: "claude-fable-5", familyDefault: true, contextLabel: "Standard", isNew: true, origin: "discovered" },
          { id: "claude-haiku-4-5", label: "Haiku 4.5", family: "claude-haiku-4-5", familyDefault: true, contextLabel: "Standard", origin: "discovered" },
          { id: "opus[1m]", label: "Opus (latest, 1M context)", family: "opus", familyDefault: true, contextLabel: "1M", origin: "manifest" },
        ],
      },
    },
    {
      id: "codex",
      displayName: "Codex",
      agentSelectable: true,
      supportsModelSelection: true,
      models: [{ id: "gpt-5.5", label: "GPT-5.5" }],
      reasoningLevels: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
        { id: "xhigh", label: "Extra high" },
      ],
      defaultReasoningLevel: "medium",
      permissionPresets: ["none", "auto", "bypass"],
      catalog: {
        conversational: true,
        hostedVia: null,
        providerLabel: "Codex",
        allowCustomModelId: false,
        models: [
          { id: "gpt-5.5", label: "GPT-5.5", family: "gpt-5.5", familyDefault: true, contextLabel: "Standard", origin: "manifest" },
          { id: "gpt-5.5-codex", label: "GPT-5.5 Codex", family: "gpt-5.5-codex", familyDefault: true, contextLabel: "Standard", origin: "discovered" },
        ],
      },
    },
    {
      id: "kimi-claude",
      displayName: "Kimi K3",
      agentSelectable: true,
      supportsModelSelection: false,
      models: [],
      catalog: { conversational: true, hostedVia: "claude-code", providerLabel: "Kimi K3 · via Claude Code", allowCustomModelId: false, models: [] },
    },
    {
      id: "aider",
      displayName: "Aider",
      agentSelectable: true,
      supportsModelSelection: true,
      models: [{ id: "sonnet", label: "Sonnet" }],
      catalog: { conversational: false, hostedVia: null, providerLabel: "Aider", allowCustomModelId: true, models: [] },
    },
  ],
});

/** A listed workspace as `listWorkspaces` reads one: its project from its folder. */
function listed(entry: Omit<DesktopWorkspace, "projectName" | "projectFolder" | "worktree">): DesktopWorkspace {
  const project = workspaceProject({ folderPath: entry.folderPath });
  return {
    ...entry,
    projectName: project.projectName ?? entry.name,
    projectFolder: project.projectFolder,
    worktree: project.worktree,
    settledAt: verifySettledAt.get(entry.workspaceId) ?? null,
  };
}

/** The folders the harness's desktop holds, by full path. */
const VERIFY_FOLDERS: Record<string, { name: string; repository: boolean }[]> = {
  "/Users/dev": [
    { name: "code", repository: false },
    { name: "Documents", repository: false },
    { name: "notes", repository: false },
  ],
  "/Users/dev/code": [
    { name: "mobile", repository: true },
    { name: "multicode", repository: true },
    { name: "scratch", repository: false },
    { name: "website", repository: true },
  ],
  "/Users/dev/code/scratch": [],
  "/Users/dev/code/website": [],
  "/Users/dev/code/mobile": [],
  "/Users/dev/code/multicode": [],
  "/Users/dev/Documents": [{ name: "research", repository: false }],
  "/Users/dev/Documents/research": [],
  "/Users/dev/notes": [],
};

const POOLED_DOCS = "/Users/dev/code/.builddog-worktrees/mobile/pool-02";

export const fakeWorkspacesApi: WorkspacesApi = {
  async listCliRuntimes() {
    return { ok: true, data: CLI_RUNTIMES };
  },
  async listWorkspaces() {
    return {
      ok: true as const,
      // A settled workspace carries `settledAt`, which is what keeps its chat
      // off the phone's list even where the chat list still names it.
      data: [
        { workspaceId: "ws-mobile", name: "Mobile", folderPath: "/Users/dev/code/mobile", projectKey: "repo:github.com/acme/mobile", projectHue: 152 },
        { workspaceId: "ws-studio", name: "Studio", folderPath: "/Users/dev/code/multicode", projectKey: "repo:github.com/acme/multicode", projectHue: 262 },
        { workspaceId: "ws-docs", name: "Docs", folderPath: POOLED_DOCS, projectKey: "repo:github.com/acme/mobile", projectHue: 152 },
        { workspaceId: "ws-plan", name: "Pairing", folderPath: "/Users/dev/code/multicode", projectKey: "repo:github.com/acme/multicode", projectHue: 262 },
        { workspaceId: "ws-rich", name: "Diagrams", folderPath: "/Users/dev/code/multicode", projectKey: "repo:github.com/acme/multicode", projectHue: 262 },
        { workspaceId: "ws-rich-live", name: "Diagrams", folderPath: "/Users/dev/code/multicode", projectKey: "repo:github.com/acme/multicode", projectHue: 262 },
        { workspaceId: "ws-handbook", name: "Handbook", folderPath: "/Users/dev/code/multicode", projectKey: "repo:github.com/acme/multicode", projectHue: 205, projectId: "project-handbook" },
        { workspaceId: "ws-mockup", name: "Storefront", folderPath: "/Users/dev/code/multicode", projectKey: "repo:github.com/acme/multicode", projectHue: 262, projectId: "project-storefront" },
        { workspaceId: "ws-artifacts", name: "Redesign the checkout", folderPath: "/Users/dev/code/multicode", projectKey: "repo:github.com/acme/multicode", projectHue: 262 },
        { workspaceId: "ws-artifact-link", name: "Tidy the settings page", folderPath: "/Users/dev/code/multicode", projectKey: "repo:github.com/acme/multicode", projectHue: 262 },
        { workspaceId: "ws-settled", name: "Icons", folderPath: "/Users/dev/code/mobile", projectKey: "repo:github.com/acme/mobile", projectHue: 152 },
        {
          workspaceId: "ws-pool",
          name: "Chat",
          folderPath: "/Users/dev/code/.builddog-worktrees/multicode/pool-01",
          projectKey: "repo:github.com/acme/multicode",
          projectHue: 262,
        },
      ].map(listed),
    };
  },
  async readCheckout(workspace) {
    // A pooled worktree is on its chat's branch; the main checkout, which a
    // new worktree is cut from, is on main.
    if (workspace.folderPath === POOLED_DOCS) {
      return { ok: true as const, data: { branch: "agent/chat-7f3a", worktree: "pool-02", mainBranch: "main" } };
    }
    return { ok: true as const, data: { branch: "main", worktree: null, mainBranch: "main" } };
  },
  // Every project shares one knowledge base here, a folder in the home folder.
  async readKnowledgeBase(folder) {
    return {
      ok: true as const,
      data: {
        projectRoot: folder,
        knowledgeBase: knowledge,
        home: "/Users/dev",
        choices: {
          folders: ["/Users/dev/notes/studio-knowledge", "/Users/dev/Documents/research"],
          mcpServers: [{ id: "docs-search", name: "docs-search" }],
        },
      },
    };
  },
  async setKnowledgeBase(folder, choice) {
    knowledge =
      choice === null
        ? null
        : choice.kind === "folder"
          ? { kind: "folder", path: choice.path }
          : choice.kind === "repository"
            ? { kind: "repository", repository: choice.repository, path: `/Users/dev/.data/${choice.repository}` }
            : { kind: "mcp", serverId: choice.serverId, name: choice.serverId };
    return { ok: true as const, data: { projectRoot: folder, knowledgeBase: knowledge, home: "/Users/dev" } };
  },
  async readNewChatMemory(folder) {
    return { ok: true as const, data: { projectRoot: folder, worktree: newChatWorktree.get(folder) ?? true } };
  },
  // A small home folder to walk: the projects' code folder, and a few others.
  async listFolders(path) {
    const at = path === "~" ? "/Users/dev" : path.replace(/\/+$/u, "");
    const inside = VERIFY_FOLDERS[at];
    if (!inside) return { ok: false as const, message: "That folder cannot be read." };
    return { ok: true as const, data: { path: at, folders: inside, truncated: false } };
  },
  async readDefaultProjectParent() {
    return { ok: true as const, data: "/Users/dev/Documents" };
  },
  async createProject(parentDir, name) {
    const path = `${parentDir.replace(/\/+$/u, "")}/${name}`;
    VERIFY_FOLDERS[parentDir] = [...(VERIFY_FOLDERS[parentDir] ?? []), { name, repository: true }];
    VERIFY_FOLDERS[path] = [];
    return { ok: true as const, data: { path, warning: null } };
  },
  // Signed in, with a few of acme's repositories, most recently changed first;
  // EXPO_PUBLIC_VERIFY_GITHUB=signed-out or failed is a desktop where that is not so.
  async readGitHubAccount() {
    if (process.env.EXPO_PUBLIC_VERIFY_GITHUB === "signed-out") return { ok: true as const, data: "signed-out" as const };
    return { ok: true as const, data: "signed-in" as const };
  },
  async listRepositories() {
    if (process.env.EXPO_PUBLIC_VERIFY_GITHUB === "failed") return { ok: false as const, message: "GitHub didn’t answer the desktop." };
    const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const repository = (name: string, hours: number) => ({
      fullName: `acme/${name}`,
      name,
      description: null,
      updatedAt: ago(hours),
      cloneUrl: `https://github.com/acme/${name}.git`,
    });
    return {
      ok: true as const,
      data: {
        repositories: [repository("website", 2), repository("api", 30), repository("design-system", 24 * 9)],
        more: false,
      },
    };
  },
  async startGitHubSignIn() {
    return { ok: true as const, data: { id: "sign-in-1", url: "about:blank", code: "ABCD-1234" } };
  },
  async waitForSignIn() {
    if (process.env.EXPO_PUBLIC_VERIFY_GITHUB === "signed-out") return new Promise<never>(() => undefined);
    return { ok: true as const, data: null };
  },
  async cancelSignIn() {},
  async cloneRepository(input, onProgress) {
    onProgress({ cloneId: input.cloneId ?? "", stage: "receiving", percent: 60, detail: null });
    const path = `${input.parentDir.replace(/\/+$/u, "")}/${input.folderName}`;
    VERIFY_FOLDERS[input.parentDir] = [...(VERIFY_FOLDERS[input.parentDir] ?? []), { name: input.folderName, repository: true }];
    VERIFY_FOLDERS[path] = [];
    return { ok: true as const, data: { ok: true as const, path } };
  },
  async rememberNewChatWorktree(folder, worktree) {
    newChatWorktree.set(folder, worktree);
    return { ok: true as const, data: { projectRoot: folder, worktree } };
  },
  async readMcpServers() {
    return {
      ok: true as const,
      data: [
        {
          id: "plugin:github:github",
          status: "connected" as const,
          toolCount: 3,
          plugin: "github",
          tools: [
            { name: "get_pull_request", description: "Read a pull request, its checks and review state", readOnly: true },
            { name: "create_pull_request", description: "Open a pull request" },
            { name: "merge_pull_request", description: "Merge a pull request", destructive: true },
          ],
        },
        {
          id: "playwright",
          status: "connected" as const,
          toolCount: 2,
          tools: [
            { name: "browser_snapshot", description: "Read the page as an accessibility tree", readOnly: true },
            { name: "browser_click", description: "Click an element" },
          ],
        },
        { id: "figma", status: "needs-auth" as const },
        { id: "postgres", status: "failed" as const, error: "Connection refused on port 5432." },
      ],
    };
  },
  async listKnowledgeRepositories() {
    return { ok: true as const, data: { repositories: [{ repository: "acme/studio-knowledge" }, { repository: "acme/handbook" }] } };
  },
};
