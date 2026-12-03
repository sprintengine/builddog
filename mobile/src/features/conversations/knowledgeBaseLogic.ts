// The knowledge base's pages in the phone's "+" sheet, as the desktop's "+"
// menu slides them (owner ruling 2026-12-03): the kinds (Folder, GitHub
// repository, MCP server, and "Don't use a knowledge base" once one is set),
// then each kind's choices. Picking one sets it on the desktop, the project's
// setting there, and closes the sheet. Pure, so the regression suite reads the
// rows the sheet draws.
//
// A folder on the desktop has no picker on the phone: it is typed, as New
// takes a folder on another machine, or picked from the folders already in use.

import type {
  KnowledgeBaseChoice,
  KnowledgeBaseChoices,
  KnowledgeBaseRepository,
  KnowledgeBaseView,
} from "../../../../packages/studio-protocol/src/public";
import {
  knowledgeBaseLocation,
  parseGitHubRepository,
  shortenHome,
} from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

export type KnowledgeBasePage = "kinds" | "folder" | "repository" | "mcp";

export type KnowledgeBaseState = KnowledgeBaseView & { choices: KnowledgeBaseChoices };

export type KnowledgeRow =
  | { kind: "page"; key: string; label: string; sub?: string; to: KnowledgeBasePage; disabled?: boolean }
  | { kind: "pick"; key: string; label: string; selected: boolean; choice: KnowledgeBaseChoice | null }
  | { kind: "field"; key: string; label: string; for: "folder" | "repository" }
  | { kind: "label"; key: string; label: string }
  | { kind: "note"; key: string; label: string };

const words = copy.phone.knowledgeBase;

/** Where the knowledge base in force is, as the "+" row says it; null when none is set or it is not read yet. */
export function knowledgeLocation(state: KnowledgeBaseState | null): string | null {
  return state?.knowledgeBase ? knowledgeBaseLocation(state.knowledgeBase, state.home) : null;
}

/** A page's title, for the sheet's head. */
export function knowledgePageTitle(page: KnowledgeBasePage): string {
  return page === "kinds" ? words.knowledgeBase : words.kinds[page];
}

/**
 * The rows of one page. `refusal` is why the desktop answered nothing (a build
 * from before knowledge bases); `query` is what is typed in the page's field.
 */
export function knowledgeRows(input: {
  page: KnowledgeBasePage;
  state: KnowledgeBaseState | null;
  refusal?: string | null;
  repositories?: { list: readonly KnowledgeBaseRepository[] | null; note?: string | null } | null;
  query?: string;
}): KnowledgeRow[] {
  const { page, state } = input;
  const current = state?.knowledgeBase ?? null;
  const query = (input.query ?? "").trim().toLowerCase();
  if (page === "kinds") {
    const rows: KnowledgeRow[] = [];
    if (input.refusal) rows.push({ kind: "note", key: "refusal", label: input.refusal });
    else if (!state) rows.push({ kind: "note", key: "reading", label: words.reading });
    for (const kind of ["folder", "repository", "mcp"] as const)
      rows.push({
        kind: "page",
        key: kind,
        label: words.kinds[kind],
        ...(current?.kind === kind ? { sub: knowledgeBaseLocation(current, state?.home) } : {}),
        to: kind,
        ...(input.refusal ? { disabled: true } : {}),
      });
    if (current) rows.push({ kind: "pick", key: "none", label: words.dontUse, selected: false, choice: null });
    return rows;
  }
  if (page === "folder") {
    const folders = state?.choices.folders ?? [];
    const rows: KnowledgeRow[] = [];
    if (folders.length) rows.push({ kind: "label", key: "recent", label: words.recent });
    for (const path of folders)
      rows.push({
        kind: "pick",
        key: path,
        label: shortenHome(path, state?.home),
        selected: current?.kind === "folder" && current.path.toLowerCase() === path.toLowerCase(),
        choice: { kind: "folder", path },
      });
    rows.push({ kind: "field", key: "typed", label: words.folderOnDesktop, for: "folder" });
    return rows;
  }
  if (page === "repository") {
    const rows: KnowledgeRow[] = [{ kind: "field", key: "typed", label: words.repositoryPlaceholder, for: "repository" }];
    const list = input.repositories?.list ?? null;
    if (input.repositories?.note) rows.push({ kind: "note", key: "note", label: input.repositories.note });
    if (list === null) {
      if (!input.repositories?.note) rows.push({ kind: "note", key: "reading", label: words.readingRepositories });
      return rows;
    }
    const shown = query ? list.filter((entry) => entry.repository.toLowerCase().includes(query)) : list;
    if (shown.length) rows.push({ kind: "label", key: "yours", label: words.yourRepositories });
    for (const entry of shown.slice(0, 12))
      rows.push({
        kind: "pick",
        key: entry.repository,
        label: entry.repository,
        selected: current?.kind === "repository" && current.repository === entry.repository,
        choice: { kind: "repository", repository: entry.repository },
      });
    return rows;
  }
  const servers = state?.choices.mcpServers ?? [];
  if (!servers.length) return [{ kind: "note", key: "none", label: words.noServers }];
  return [
    { kind: "label", key: "installed", label: words.installed },
    ...servers.map(
      (server): KnowledgeRow => ({
        kind: "pick",
        key: server.id,
        label: server.name,
        selected: current?.kind === "mcp" && current.serverId === server.id,
        choice: { kind: "mcp", serverId: server.id },
      }),
    ),
  ];
}

/** What a page's field takes when it is submitted: a folder's path, or a repository typed as owner/name or a link. */
export function typedKnowledgeChoice(field: "folder" | "repository", text: string): KnowledgeBaseChoice | null {
  const value = text.trim();
  if (!value) return null;
  if (field === "folder") return { kind: "folder", path: value };
  const repository = parseGitHubRepository(value);
  return repository ? { kind: "repository", repository } : null;
}
