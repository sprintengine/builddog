import {
  knowledgeFilesRead,
  splitKnowledgeRuns,
  usesKnowledge,
  type KnowledgeRun,
  type RowTool,
} from "../../../../packages/conversation-timeline/src/public";
import {
  knowledgeSearchQuestion,
  knowledgeSearchSources,
  presentToolItem,
  type ConversationKnowledgeFile,
} from "../../../../packages/conversation-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

// The steps that used the chat's knowledge base, as the phone draws them: the
// desktop's rows (`toolRows/KnowledgeRows.tsx`) in the phone's shapes. A run
// of reads is one row that opens to the files; a search of the knowledge
// base's MCP server is its question and how many sources came back. Which
// steps they are is the mark the desktop that ran the chat put on them.

const words = copy.panels.agentChat.toolRows.knowledgeRow;

function wentWrong(tool: RowTool): boolean {
  if (tool.status === "running") return false;
  return Boolean(tool.exitCode) || presentToolItem(tool).tone === "error";
}

// A read that failed or was declined took nothing from the knowledge base:
// it stays a step of its own, which says what went wrong.
export function knowledgeReadMissed(tool: RowTool): boolean {
  return tool.status === "declined" || tool.status === "stopped" || wentWrong(tool);
}

/** A run of steps cut where the knowledge base was used; null when none of them used it. */
export function knowledgeStepRuns(tools: RowTool[]): KnowledgeRun<RowTool>[] | null {
  return usesKnowledge(tools) ? splitKnowledgeRuns(tools, knowledgeReadMissed) : null;
}

/** A run of reads as its row says it: how many files, the files, and whether one is still being read. */
export function knowledgeReadsHead(tools: RowTool[]): {
  label: string;
  files: ConversationKnowledgeFile[];
  live: boolean;
} {
  const files = knowledgeFilesRead(tools);
  const live = tools.some((tool) => tool.status === "running");
  return {
    label: live ? words.reading(files.length) : words.read(files.length),
    files,
    live,
  };
}

/** A search of the knowledge base as its row says it: what it asked, and the sources it returned once it has. */
export function knowledgeSearchHead(tool: RowTool): {
  label: string;
  sources: string[];
  live: boolean;
  failed: boolean;
} {
  const live = tool.status === "running";
  const question = knowledgeSearchQuestion(tool.input);
  const sources = live ? [] : knowledgeSearchSources(tool.output);
  return {
    label: live ? words.searching(question) : words.searched(question),
    sources,
    live,
    failed: wentWrong(tool),
  };
}

/** How many sources a search returned, in words. */
export function knowledgeSourceCount(count: number): string {
  return words.sources(count);
}
