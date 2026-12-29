import { launchingAgentOf } from '../../main/agent-launch-notices'
import { copy } from '../../shared/copy'
import {
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
} from '../../shared/modules/mcp-tools'
import type { ConversationSearchHit } from '../../shared/conversation-index'
import type { ProjectAgent } from './project-agent'
import { isProjectNoteKind, PROJECT_NOTE_KINDS, PROJECT_NOTE_MAX_CHARS } from './project-notes'
import type { Projects } from './projects'

// `project.note`, `project.status` and `project.search`: what the agent of a
// project keeps outside its chat, and how it finds what the chat no longer
// holds. They answer the project's own agent and nobody else, a thread
// included: two writers would each tidy away what the other needs.

const SEARCH_HITS_MAX = 30

export type ProjectToolsDeps = {
  projects: Pick<Projects, 'ofChat' | 'note'>
  agent: Pick<ProjectAgent, 'status'>
  /** What was said in the project's chat and its threads that holds these words. */
  search(workspaceId: string, query: string): Promise<{ hits: ConversationSearchHit[]; titles: Record<string, string> }>
}

export function createProjectTools(deps: ProjectToolsDeps): McpToolRegistration[] {
  const words = copy.server.projects
  const callerOf = (context: McpConnectionContext | undefined) => {
    const chat = launchingAgentOf(context)
    const project = chat ? deps.projects.ofChat(chat) : null
    return chat && project ? { chat, project } : null
  }
  const refused = () => toolError('not_a_project_agent', words.onlyItsAgent)
  return [
    {
      name: 'project.note',
      description:
        'Write one line in the notes that you keep for your project, or change or take one away. You are given the ' +
        'notes again when your chat was shortened or starts again. Note what you will need then: a decision and why, ' +
        'what the person prefers, a pitfall. Not what a thread is doing, which BuildDog keeps for you. Never a ' +
        'password or a key.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...PROJECT_NOTE_KINDS] },
          text: { type: 'string', maxLength: PROJECT_NOTE_MAX_CHARS, description: 'The note, in one sentence.' },
          replaces: {
            type: 'string',
            description: 'The note that this one takes the place of, whole. Without `text`, it is taken away.',
          },
        },
        required: ['kind'],
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context) => {
        const caller = callerOf(context)
        if (!caller) return refused()
        if (!isProjectNoteKind(args.kind))
          return toolError('invalid_arguments', words.badKind(PROJECT_NOTE_KINDS.join(', ')))
        const { text, replaces } = args
        if (
          (text !== undefined && typeof text !== 'string') ||
          (replaces !== undefined && typeof replaces !== 'string')
        )
          return toolError('invalid_arguments', words.badText)
        const done = await deps.projects.note(caller.project.id, {
          kind: args.kind,
          ...(text === undefined ? {} : { text }),
          ...(replaces === undefined ? {} : { replaces }),
        })
        return done.ok
          ? toolSuccess({ ok: true, said: words.noted, notes: done.notes })
          : toolError('invalid_arguments', done.message)
      },
    },
    {
      name: 'project.status',
      description:
        'Your project as BuildDog has it on record: its repositories, your notes, every thread with its state, branch, ' +
        'pull requests and artifacts, and your own artifacts, each with its link.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      mutates: false,
      handler: async (_args, context) => {
        const caller = callerOf(context)
        if (!caller) return refused()
        return toolSuccess({ ok: true, ...(await deps.agent.status(caller.project, caller.chat)) })
      },
    },
    {
      name: 'project.search',
      description:
        'Find what was said in your project, in this chat from its first day and in its threads, by the words in it. ' +
        'Each match says who said it, in which chat, and the words around it. conversation.read reads a chat whole.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', minLength: 2, maxLength: 200 } },
        required: ['query'],
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context) => {
        const caller = callerOf(context)
        if (!caller) return refused()
        if (typeof args.query !== 'string' || args.query.trim().length < 2 || args.query.length > 200)
          return toolError('invalid_arguments', words.badQuery)
        const { hits, titles } = await deps.search(caller.chat.workspaceId, args.query.trim())
        return toolSuccess({
          ok: true,
          matches: hits.slice(0, SEARCH_HITS_MAX).map((hit) => ({
            // not-copy: an agent reads this.
            in: hit.agentId === caller.chat.agentId ? 'this chat' : (titles[hit.agentId] ?? hit.agentId),
            agentId: hit.agentId,
            ...(hit.from ? { from: hit.from } : {}),
            text: hit.snippet,
          })),
          more: Math.max(0, hits.length - SEARCH_HITS_MAX),
        })
      },
    },
  ]
}
