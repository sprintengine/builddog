import type { ConversationKnowledgeFile, ConversationKnowledgeStep } from './protocol.js'

// How the steps that used a chat's knowledge base are drawn (owner ruling
// 2026-12-03): a run of reads one after another is one row, "Read 3 files from
// the knowledge base", that opens to the files; each call to the knowledge
// base's MCP server is a row of its own, its question and how many sources it
// returned. They stand between the runs of a turn's other work rather than
// inside them: using the knowledge base is what the row is there to show, and
// a fold's "Read 5 files" would hide it. Which steps they are is the mark the
// machine that ran the chat put on them (`knowledge` on `tool_started`).

type Marked = { knowledge?: ConversationKnowledgeStep }

/** A turn's steps cut where the knowledge base was used. */
export type KnowledgeRun<T> =
  { kind: 'reads'; tools: T[] } | { kind: 'search'; tools: [T] } | { kind: 'steps'; tools: T[] }

/** How one step stands beside the knowledge base; a read that `missed` took nothing from it. */
export function knowledgePlace(tool: Marked, missed: boolean): KnowledgeRun<unknown>['kind'] {
  if (tool.knowledge?.kind === 'search') return 'search'
  return tool.knowledge?.kind === 'read' && !missed ? 'reads' : 'steps'
}

/**
 * The steps in order, a run of knowledge reads as one, each knowledge search
 * on its own, the rest between them. A read that `missed` (it failed, or was
 * declined) read nothing from the knowledge base: it stays an ordinary step,
 * whose row says what went wrong and opens to it.
 */
export function splitKnowledgeRuns<T extends Marked>(
  tools: readonly T[],
  missed: (tool: T) => boolean = () => false,
): KnowledgeRun<T>[] {
  const runs: KnowledgeRun<T>[] = []
  for (const tool of tools) {
    const last = runs.at(-1)
    const kind = knowledgePlace(tool, missed(tool))
    if (kind === 'search') runs.push({ kind, tools: [tool] })
    else if (last?.kind === kind) last.tools.push(tool)
    else runs.push({ kind, tools: [tool] })
  }
  return runs
}

/** Whether any of the steps used the knowledge base: a view draws them as they always were when none did. */
export function usesKnowledge(tools: readonly Marked[]): boolean {
  return tools.some((tool) => tool.knowledge !== undefined)
}

/** The files a run of reads took from the knowledge base, in the order they were first read, once each. */
export function knowledgeFilesRead(tools: readonly Marked[]): ConversationKnowledgeFile[] {
  const files: ConversationKnowledgeFile[] = []
  for (const tool of tools)
    if (tool.knowledge?.kind === 'read')
      for (const file of tool.knowledge.files) if (!files.some((seen) => seen.path === file.path)) files.push(file)
  return files
}
