import type { PullRequestDetail, PullRequestDiffPage } from "../../api/pullRequests";
import { copy } from "../../../../src/shared/copy";
import type { MobileSession } from "../../api/types";
import { pairingMay } from "../../api/pairingGrant";
import { desktopIdOf } from "../conversations/containerChats";

// What the pull request viewer says, as words: the state, the checks, the
// reviews and comments. Kept free of React Native so the regression suite
// reads the same sentences the screen draws.

/**
 * The paired desktop that a chat's pull request is read through, or null where
 * it opens in the browser: the desktop reads one in full for a pairing that may
 * operate it. A chat in one of its containers, or on one of its WSL, SSH or
 * other machines, is read through the desktop too, since GitHub gives the same
 * answer there.
 */
export function pullRequestDesktopOf(sessions: readonly MobileSession[], deviceId: string): string | null {
  const desktopId = desktopIdOf(deviceId);
  const paired = sessions.find((session) => session.deviceId === desktopId);
  return paired && pairingMay(paired, "workspace:operate") ? desktopId : null;
}

export type PullRequestTone = "toneGood" | "toneError" | "toneWarn" | "toneMerged" | "textMuted";

/** "Open", "Draft", "Merged", "Closed", with the tone the chat's mark draws it in. */
export function pullRequestStateWords(detail: Pick<PullRequestDetail, "state" | "isDraft">): {
  text: string;
  tone: PullRequestTone;
} {
  if (detail.state === "merged") return { text: copy.phone.pullRequests.pullRequestView.merged, tone: "toneMerged" };
  if (detail.state === "closed") return { text: copy.phone.pullRequests.pullRequestView.closed, tone: "toneError" };
  return detail.isDraft
    ? { text: copy.phone.pullRequests.pullRequestView.draft, tone: "textMuted" }
    : { text: copy.phone.pullRequests.pullRequestView.open, tone: "toneGood" };
}

/** The checks in one line: "2 failing, 1 running, 12 passed", or "No checks". */
export function checksSummaryWords(checks: PullRequestDetail["checks"]): {
  text: string;
  tone: "good" | "warn" | "danger" | "neutral";
} {
  const total = checks.passed + checks.failed + checks.pending;
  if (total === 0) return { text: copy.phone.pullRequests.pullRequestView.noChecks, tone: "neutral" };
  const parts = [
    checks.failed ? `${checks.failed} failing` : null,
    checks.pending ? `${checks.pending} running` : null,
    checks.passed ? `${checks.passed} passed` : null,
  ].filter(Boolean);
  const tone = checks.failed ? "danger" : checks.pending ? "warn" : "good";
  return {
    text: checks.failed || checks.pending ? parts.join(", ") : copy.phone.pullRequests.pullRequestView.allPassed(total),
    tone,
  };
}

/** The review state in one line: GitHub's decision, then the counts behind it. */
export function reviewSummaryWords(detail: Pick<PullRequestDetail, "reviewDecision" | "reviews">): string {
  const decision =
    detail.reviewDecision === "approved"
      ? copy.phone.pullRequests.pullRequestView.approved
      : detail.reviewDecision === "changes-requested"
        ? copy.phone.pullRequests.pullRequestView.changesRequested
        : detail.reviewDecision === "review-required"
          ? copy.phone.pullRequests.pullRequestView.reviewRequired
          : null;
  const { approved, changesRequested, commented } = detail.reviews;
  const counts = [
    approved ? copy.phone.pullRequests.pullRequestView.approvals(approved) : null,
    changesRequested ? copy.phone.pullRequests.pullRequestView.askingForChanges(changesRequested) : null,
    commented ? copy.phone.pullRequests.pullRequestView.commented(commented) : null,
  ].filter(Boolean);
  if (!decision && !counts.length) return copy.phone.pullRequests.pullRequestView.noReviewsYet;
  return [decision, counts.join(", ")].filter(Boolean).join(" · ");
}

/** "3 comments and reviews", "1 comment or review", "No comments yet". */
export function remarksSummaryWords(remarks: PullRequestDetail["remarks"]): string {
  if (remarks.total === 0) return copy.phone.pullRequests.pullRequestView.noCommentsYet;
  return remarks.total === 1 ? copy.phone.pullRequests.pullRequestView.n1CommentOrReview : copy.phone.pullRequests.pullRequestView.commentsAndReviews(remarks.total);
}

/** The base and head as the header's subtitle: "main ← feature". */
export function branchWords(detail: Pick<PullRequestDetail, "baseRefName" | "headRefName">): string | null {
  if (!detail.baseRefName || !detail.headRefName) return null;
  return `${detail.baseRefName} ← ${detail.headRefName}`;
}

/** A changed file's change as the changes list's tile draws it: added, deleted, or modified (a rename too). */
export function fileChangeStatus(change: string | null): "added" | "modified" | "deleted" {
  return change === "added" ? "added" : change === "deleted" || change === "removed" ? "deleted" : "modified";
}

/** How many files the list does not show: GitHub's count beyond the ones the desktop sent. */
export function filesNotListed(files: NonNullable<PullRequestDetail["files"]>): number {
  return Math.max(0, files.total - files.items.length);
}

/** A file's diff as read so far: whether more is left, and how much of it has been read. */
export function diffProgress(pages: readonly PullRequestDiffPage[]): { more: boolean; read: number; total: number } {
  const last = pages[pages.length - 1];
  if (!last) return { more: false, read: 0, total: 0 };
  return { more: last.nextOffset !== null, read: last.nextOffset ?? last.totalLines, total: last.totalLines };
}
