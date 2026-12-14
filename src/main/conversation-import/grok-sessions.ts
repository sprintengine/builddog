import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { globalAgentConfigDir, localAgentConfigContext } from '../../server/platform/agent-config-dirs'
import type { ConversationJsonValue } from '../../shared/conversation-runtime'
import { asRecord } from '../../shared/records'
import { acpToolKind } from '../providers/acp-conversation-provider'
import { ImportedTranscriptBuilder, recordTime, type ImportedConversation } from './imported-transcript'
import { readJsonLines, readJsonLinesWindow, stringField, type ScannedSession } from './session-files'

// Grok keeps each session in a folder of its own,
// `<home>/sessions/<folder it ran in, encoded>/<id>/`. Its `summary.json`
// names the folder, the session's summary and its times, and counts its
// messages. Its `updates.jsonl` is the session as the agent protocol (ACP)
// streams it, one `session/update` notification per line: the person's
// words, the model's words and thinking, and each tool call with its
// updates. Grok replays the same file when it resumes the session.

/** Where Grok keeps the sessions that a person had outside BuildDog, on this machine. */
export function grokSessionsDir(homeDir: string, env: NodeJS.ProcessEnv): string {
  return join(globalAgentConfigDir('grok', localAgentConfigContext(homeDir, env)), 'sessions')
}

/** The opening of a session's updates, which holds the person's first message. */
const HEAD_BYTES = 64 * 1024

/** Every session Grok saved that a person typed into, newest first. */
export async function scanGrokSessions(sessionsDir: string): Promise<ScannedSession[]> {
  let folders: string[]
  try {
    folders = await readdir(sessionsDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const sessions: ScannedSession[] = []
  for (const folder of folders) {
    let ids: string[]
    try {
      ids = await readdir(join(sessionsDir, folder))
    } catch {
      continue
    }
    for (const id of ids) {
      const scanned = await scanSession(join(sessionsDir, folder, id), id).catch(() => null)
      if (scanned) sessions.push(scanned)
    }
  }
  return sessions.sort((a, b) => b.updatedAt - a.updatedAt)
}

async function scanSession(dir: string, id: string): Promise<ScannedSession | null> {
  const summary = asRecord(JSON.parse(await readFile(join(dir, 'summary.json'), 'utf8')))
  // A session that BuildDog or a probe opened and nobody wrote in has no messages.
  if (!summary || summary.num_chat_messages === 0) return null
  const folderPath = stringField(asRecord(summary.info)?.cwd)
  if (!folderPath) return null
  const path = join(dir, 'updates.jsonl')
  const info = await stat(path)
  if (!info.isFile() || info.size === 0) return null
  const firstPrompt = firstPromptOf(await readJsonLinesWindow(path, 0, HEAD_BYTES))
  if (!firstPrompt) return null
  const updatedAt = recordTime(summary.updated_at) ?? info.mtimeMs
  return {
    source: 'grok',
    // Grok resumes a session by the name of its folder, and BuildDog copies it by that name.
    sessionId: id,
    path,
    folderPath,
    title: stringField(summary.title) ?? stringField(summary.session_summary)?.split('\n')[0]?.slice(0, 120) ?? null,
    firstPrompt,
    startedAt: recordTime(summary.created_at) ?? updatedAt,
    updatedAt,
    size: info.size,
  }
}

/** The update that a line of `updates.jsonl` carries, with when the agent sent it. */
function updateOf(record: Record<string, unknown>): { update: Record<string, unknown>; at: number | null } | null {
  const params = asRecord(record.params)
  const update = asRecord(params?.update)
  if (!update || typeof update.sessionUpdate !== 'string') return null
  return { update, at: recordTime(asRecord(params?._meta)?.agentTimestampMs) ?? recordTime(record.timestamp) }
}

/** The text of a chunk's content block, or null for a picture or anything else that is not words. */
function chunkText(update: Record<string, unknown>): string | null {
  const content = asRecord(update.content)
  return content?.type === 'text' && typeof content.text === 'string' ? content.text : null
}

function firstPromptOf(records: ReadonlyArray<Record<string, unknown>>): string | null {
  let text = ''
  for (const record of records) {
    const entry = updateOf(record)
    if (!entry) continue
    if (entry.update.sessionUpdate === 'user_message_chunk') text += chunkText(entry.update) ?? ''
    else if (text.trim()) break
  }
  return text.trim() || null
}

/** A session's whole history, in the chat's vocabulary. */
export async function readGrokSession(session: ScannedSession): Promise<ImportedConversation> {
  const builder = new ImportedTranscriptBuilder(session.updatedAt)
  // The person's message arrives in chunks, and is whole when something else follows it.
  let prompt: { text: string; at: number | null } | null = null
  const flushPrompt = () => {
    if (prompt) builder.userMessage(prompt.text, prompt.at)
    prompt = null
  }
  const started = new Set<string>()
  for await (const record of readJsonLines(session.path)) {
    const entry = updateOf(record)
    if (!entry) continue
    const { update, at } = entry
    if (update.sessionUpdate === 'user_message_chunk') {
      prompt ??= { text: '', at }
      prompt.text += chunkText(update) ?? ''
      continue
    }
    flushPrompt()
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        builder.assistantText(chunkText(update) ?? '', at)
        break
      case 'agent_thought_chunk':
        builder.reasoning(chunkText(update) ?? '', at)
        break
      case 'tool_call':
      case 'tool_call_update': {
        const callId = stringField(update.toolCallId)
        if (!callId) break
        if (!started.has(callId)) {
          started.add(callId)
          // not-copy: a tool's name, which the transcript's tool cards match on.
          const name = stringField(update.title) ?? stringField(update.kind) ?? 'Tool'
          builder.toolStarted(
            {
              toolUseId: callId,
              toolCallId: callId,
              tool: name,
              name,
              kind: acpToolKind(stringField(update.kind) as Parameters<typeof acpToolKind>[0]),
              input: (asRecord(update.rawInput) ?? {}) as ConversationJsonValue,
            },
            at,
          )
        }
        if (update.status === 'completed' || update.status === 'failed') {
          const failed = update.status === 'failed'
          builder.toolOutput(
            {
              toolUseId: callId,
              toolCallId: callId,
              output: toolText(update),
              status: failed ? 'error' : 'ok',
              isError: failed,
            },
            at,
          )
        }
        break
      }
      default:
        break
    }
  }
  flushPrompt()
  return builder.finish(session.title)
}

/** What a tool call returned, as words: its raw output when it is text, else the text of its content. */
function toolText(update: Record<string, unknown>): string {
  const raw = update.rawOutput
  if (typeof raw === 'string') return raw
  const rawText = asRecord(raw)?.output
  if (typeof rawText === 'string') return rawText
  const content = Array.isArray(update.content) ? update.content : []
  const text = content
    .map((entry) => {
      const inner = asRecord(asRecord(entry)?.content)
      return inner?.type === 'text' && typeof inner.text === 'string' ? inner.text : ''
    })
    .filter(Boolean)
    .join('\n')
  return text || (raw === undefined ? '' : JSON.stringify(raw))
}
