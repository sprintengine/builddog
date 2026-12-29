import type { ConversationWirePullRequest } from "../../../../packages/conversation-protocol/src/public";
import type { ProjectNow } from "../../../../src/shared/conversation/projectThreads";

// What a project's sheet lists of the pull requests that its agent and its
// threads opened. No react-native import, so `node --test` can pin it.

/** A pull request of the project, and the thread that opened it; null for the project's own agent. */
export type PullRequestInProject = { pullRequest: ConversationWirePullRequest; thread: string | null };

const RANK: Readonly<Record<ConversationWirePullRequest["state"], number>> = { open: 0, merged: 1, closed: 1 };

/** Each one once, those still open first, and the newest first within that. */
export function projectPullRequests(
  now: Pick<ProjectNow, "threads">,
  own: readonly ConversationWirePullRequest[],
): PullRequestInProject[] {
  const byUrl = new Map<string, PullRequestInProject>();
  // A thread's own says whose it is, so it stands before the agent's row for the same one.
  for (const each of [
    ...now.threads.flatMap((thread) => (thread.pullRequests ?? []).map((pullRequest) => ({ pullRequest, thread: thread.title }))),
    ...own.map((pullRequest) => ({ pullRequest, thread: null })),
  ])
    if (!byUrl.has(each.pullRequest.url)) byUrl.set(each.pullRequest.url, each);
  return [...byUrl.values()].sort(
    ({ pullRequest: a }, { pullRequest: b }) => RANK[a.state] - RANK[b.state] || b.number - a.number,
  );
}

/** `owner/name` of a pull request, by its address; null for one whose address does not say. */
export function pullRequestRepository(url: string): string | null {
  const [, owner, name] = /^https?:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\//u.exec(url) ?? [];
  return owner && name ? `${owner}/${name}` : null;
}
