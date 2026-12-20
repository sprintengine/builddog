import type {
  CloneProgress,
  RepositoryCloneInput,
  RepositoryCloneResult,
  VersionControlProviderProbe,
  VersionControlRepository,
} from "../../../../packages/studio-protocol/src/public";
import { validateCloneUrl } from "../../../../src/shared/git-clone-url";
import { copy } from "../../../../src/shared/copy";

// Import from Git on the phone, without the screen: where the desktop's `gh`
// stands, which of its repositories the typed text shows, what a tapped row
// or a typed URL asks the desktop to clone, how far the clone is, and how it
// ended. The screen (GitImportScreen.tsx) only draws what these say.

const words = copy.phone.conversations.gitImportScreen;

/** The most pages of repositories that a filter reads looking for a match: 1,000 repositories. */
export const MAX_REPOSITORY_PAGES = 10;

/**
 * `signed-in` lists the account's repositories. `signed-out` offers a sign-in
 * instead. `absent` is a desktop without `gh`, or one that could not say: it
 * lists nothing and says nothing, and a pasted URL still clones.
 */
export type GitHubAccount = "signed-in" | "signed-out" | "absent";

/** Where the desktop's `gh` stands, from its provider probes (`versionControl.probeProviders`). */
export function githubAccountOf(probes: readonly VersionControlProviderProbe[]): GitHubAccount {
  const gh = probes.find((probe) => probe.id === "gh" && !probe.machine);
  if (!gh || !gh.resolved) return "absent";
  return gh.auth ? "signed-in" : "signed-out";
}

/**
 * What a clone needs of where it comes from: git's URL, the repository's
 * name, which names the folder, and the branch that a pasted link names, or
 * null for the remote's default.
 */
export type CloneSource = { url: string; repoName: string; branch: string | null };

/**
 * What the typed text does. Blank is nothing. Text that parses as a
 * repository is a source to clone. Anything else carries the parser's reason,
 * which the screen says only once the person tries to clone it.
 */
export type TypedSource = { kind: "blank" } | { kind: "source"; source: CloneSource } | { kind: "invalid"; error: string };

export function typedSource(text: string): TypedSource {
  if (!text.trim()) return { kind: "blank" };
  const validated = validateCloneUrl(text);
  if (!validated.ok) return { kind: "invalid", error: validated.error };
  return { kind: "source", source: { url: validated.url, repoName: validated.repoName, branch: validated.branch } };
}

/** A listed repository as a clone source: its own clone URL and name, on the remote's default branch. */
export function repositorySource(repository: Pick<VersionControlRepository, "cloneUrl" | "name">): CloneSource {
  return { url: repository.cloneUrl, repoName: repository.name, branch: null };
}

/**
 * What the typed text matches in the list, and whether reading more pages
 * could find it. Rows are matched by `owner/name`, case-insensitively. A
 * GitHub address pasted whole is matched by its `owner/name`, so the row it
 * names shows. Text that is another host's address names nothing in a GitHub
 * list, so no page is read for it.
 */
export function repositoryFilter(text: string): { needle: string; mayPage: boolean } {
  const trimmed = text.trim();
  if (!trimmed) return { needle: "", mayPage: false };
  const validated = validateCloneUrl(trimmed);
  if (!validated.ok) return { needle: trimmed.toLowerCase(), mayPage: true };
  if (validated.provider !== "github") return { needle: trimmed.toLowerCase(), mayPage: false };
  return { needle: validated.path.toLowerCase(), mayPage: true };
}

/** The repositories that the typed text matches, in the order the desktop listed them. */
export function filterRepositories<R extends Pick<VersionControlRepository, "fullName">>(
  repositories: readonly R[],
  text: string,
): R[] {
  const { needle } = repositoryFilter(text);
  if (!needle) return [...repositories];
  return repositories.filter((repository) => repository.fullName.toLowerCase().includes(needle));
}

/**
 * Whether to read the next page: the text matches nothing in the pages read
 * so far, the desktop has more, and fewer than `MAX_REPOSITORY_PAGES` are read.
 */
export function shouldReadMore(input: { text: string; shown: number; more: boolean; pages: number }): boolean {
  return input.shown === 0 && input.more && input.pages < MAX_REPOSITORY_PAGES && repositoryFilter(input.text).mayPage;
}

const DEFAULT_FOLDER_NAME = "new-workspace";

/**
 * The folder a clone goes in, named after the repository as the desktop's
 * own New chat names it (`suggestedWorkspaceFolderName` in the renderer's
 * folderCreation.ts): lower case, with dashes for spaces and anything else.
 */
export function cloneFolderName(repoName: string): string {
  const slug = repoName
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9.-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  return slug || DEFAULT_FOLDER_NAME;
}

/**
 * What `github.clone` is asked: the source, into a folder named after it in
 * `parentDir`, on the branch that a pasted link names or else the remote's
 * default, as the desktop clones it, named `cloneId` for its progress.
 */
export function cloneRequest(source: CloneSource, parentDir: string, cloneId: string): RepositoryCloneInput {
  return { url: source.url, parentDir, folderName: cloneFolderName(source.repoName), branch: source.branch, cloneId };
}

/** A name for one clone, which its progress on `github.cloneProgress` carries. */
export function newCloneId(): string {
  return `phone-clone-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`}`;
}

/** How a clone ended, as the screen acts on it. */
export type CloneOutcome =
  | { kind: "cloned"; path: string }
  /** The folder is already a clone of this repository, at `path`: it is offered to open instead. */
  | { kind: "exists"; path: string; message: string }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

export function cloneOutcome(result: RepositoryCloneResult): CloneOutcome {
  if (result.ok) return { kind: "cloned", path: result.path };
  if (result.reason === "cancelled") return { kind: "cancelled" };
  if (result.reason === "exists" && result.existingPath)
    return { kind: "exists", path: result.existingPath, message: result.message };
  return { kind: "failed", message: result.message };
}

const STAGE_WORDS: Record<CloneProgress["stage"], string> = {
  connecting: words.connecting,
  counting: words.countingObjects,
  receiving: words.receivingObjects,
  resolving: words.resolvingDeltas,
  checkout: words.checkingOutFiles,
};

/**
 * A clone's stage and speed as one line, as the desktop says it:
 * `Receiving objects · 12.30 MiB | 5.00 MiB/s`. git's own percent for the
 * stage is left out, since the bar beside it shows the whole clone.
 */
export function describeCloneProgress(progress: Pick<CloneProgress, "stage" | "detail"> | null): string {
  if (!progress) return words.starting;
  return [STAGE_WORDS[progress.stage], progress.detail].filter(Boolean).join(" · ");
}

/**
 * Where each stage sits on the whole clone's bar, in percent, as the
 * desktop's bar has them. git counts each stage from 0 to 100 again, and
 * receiving objects is nearly all of the wait.
 */
const STAGE_SPAN: Record<CloneProgress["stage"], [number, number]> = {
  connecting: [0, 0],
  counting: [0, 3],
  receiving: [3, 88],
  resolving: [88, 97],
  checkout: [97, 100],
};

/** How far the whole clone is, 0 to 100, or null while there is nothing to measure yet. */
export function cloneProgressShare(progress: Pick<CloneProgress, "stage" | "percent"> | null): number | null {
  if (!progress || progress.stage === "connecting") return null;
  const [start, end] = STAGE_SPAN[progress.stage];
  return Math.round(start + ((end - start) * (progress.percent ?? 0)) / 100);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * When a repository last changed, as a short age: "just now", "5 minutes
 * ago", "2 hours ago", "yesterday", "3 weeks ago". Null when the desktop did
 * not say or said something that is not a date.
 */
export function repositoryAge(updatedAt: string | null, now: number): string | null {
  if (!updatedAt) return null;
  const at = Date.parse(updatedAt);
  if (!Number.isFinite(at)) return null;
  const age = words.changedAgo;
  // A date ahead of the phone's clock is the clocks disagreeing: it changed just now.
  const since = Math.max(0, now - at);
  if (since < MINUTE) return age.justNow;
  if (since < HOUR) return age.minutes(Math.floor(since / MINUTE));
  if (since < DAY) return age.hours(Math.floor(since / HOUR));
  const days = Math.floor(since / DAY);
  if (days === 1) return age.yesterday;
  if (days < 7) return age.days(days);
  if (days < 30) return age.weeks(Math.floor(days / 7));
  if (days < 365) return age.months(Math.max(1, Math.floor(days / 30)));
  return age.years(Math.floor(days / 365));
}
