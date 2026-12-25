// A second way to talk to a running OpenCode 1.x agent, for the few things its
// ACP server leaves out. `opencode acp` runs OpenCode's whole HTTP server in
// the same process, on the port it is given, so one child answers both. Over
// ACP a subagent's permission request is dropped, and the subagent waits for
// ever; the question tool is switched off; and nothing says that a rate limit
// is being waited out. All three are on this server.
//
// The server listens on 127.0.0.1 alone, behind a password made for the one
// child. OpenCode hands its environment to the commands the agent runs, so a
// small plugin takes the password out of theirs: a command can neither print
// it into the chat nor answer the agent's own requests with it.
//
// 2.x starts a private server that it does not share, and says these things
// over ACP.

import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { ToolCallLocation, ToolKind } from '@agentclientprotocol/sdk/unstable'
import type { ConversationQuestion } from '../../shared/conversation-runtime'
import { studioPlatform } from '../../server/platform/platform'
import { pickedOptions } from './acp-questions'
import type { AcpToolCall } from './acp-tool-calls'

/** What an agent's side channel asks of the chat. A session is named by the agent's own id. */
export type AcpSideChannelHandlers = {
  /** Whether a call may run, or undefined when it is not the channel's to answer: the agent asked over ACP too. */
  permission(request: { sessionId: string; toolCall: AcpToolCall }): Promise<boolean | undefined>
  /** The answers, by the question's words, or null when the person skipped them. */
  questions(request: {
    sessionId: string
    toolCallId?: string
    questions: ConversationQuestion[]
  }): Promise<Record<string, string> | null>
  retrying(retry: { attempt: number; message: string; retryInMs: number }): void
}

export type AcpSideChannel = {
  deleteSession(sessionId: string): Promise<void>
  close(): void
}

/** A side channel's part in one launch: what to start the child with, and how to reach it once it has answered. */
export type AcpSideChannelLaunch = {
  args: string[]
  env: Record<string, string>
  connect(handlers: AcpSideChannelHandlers): Promise<AcpSideChannel>
}

const REQUEST_TIMEOUT_MS = 5_000
const RECONNECT_MS = 1_000
const USER = 'opencode'

// The events read, which are few among every streamed word.
const WANTED = /"type":"(?:permission\.asked|question\.asked|session\.status)"/u

// not-copy-block: this is a program that OpenCode loads, and nobody reads it.
const PLUGIN = `// Written by BuildDog. Keeps the password of this agent's own server out of the commands the agent runs.
export const BuildDogServerPassword = async () => ({
  'shell.env': async (_input, output) => {
    output.env.OPENCODE_SERVER_PASSWORD = ''
  },
})
`
// not-copy-block-end

async function writePlugin(folder: string): Promise<string> {
  const path = join(folder, 'opencode-chat-plugin.js')
  await mkdir(folder, { recursive: true })
  await writeFile(path, PLUGIN, 'utf8')
  return pathToFileURL(path).href
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error())))
    })
  })
}

const KINDS: Record<string, ToolKind> = {
  bash: 'execute',
  read: 'read',
  edit: 'edit',
  grep: 'search',
  glob: 'search',
  list: 'search',
  webfetch: 'fetch',
  websearch: 'fetch',
}

type PermissionAsked = {
  id: string
  sessionID: string
  permission: string
  metadata?: Record<string, unknown>
  tool?: { callID?: string }
}
type QuestionAsked = {
  id: string
  sessionID: string
  questions: Array<{
    question: string
    header?: string
    multiple?: boolean
    custom?: boolean
    options: Array<{ label: string; description?: string }>
  }>
  tool?: { callID?: string }
}

/** A permission request as OpenCode's server words it, read as the call that ACP would have sent for it. */
export function opencodeAskedCall(asked: PermissionAsked): AcpToolCall {
  const metadata = asked.metadata ?? {}
  const path = ['filepath', 'filePath', 'path'].map((key) => metadata[key]).find((value) => typeof value === 'string')
  const { diff, ...rest } = metadata
  return {
    toolCallId: asked.tool?.callID ?? asked.id,
    title: asked.permission,
    kind: KINDS[asked.permission] ?? 'other',
    rawInput: typeof diff === 'string' && typeof path === 'string' ? { path, patch: diff } : rest,
    ...(typeof path === 'string' ? { locations: [{ path } satisfies ToolCallLocation] } : {}),
  }
}

/** Prepares the channel for one child, or null when this machine cannot give it one. */
export async function openOpencodeSideChannel(
  pluginFolder: () => string = () => studioPlatform().paths.dataDir(),
): Promise<AcpSideChannelLaunch | null> {
  let port: number
  let plugin: string
  try {
    ;[port, plugin] = await Promise.all([freePort(), Promise.resolve().then(() => writePlugin(pluginFolder()))])
  } catch {
    return null
  }
  const password = randomBytes(24).toString('hex')
  // not-copy: this is an HTTP header.
  const authorization = `Basic ${Buffer.from(`${USER}:${password}`).toString('base64')}`
  return {
    args: ['--hostname', '127.0.0.1', '--port', String(port)],
    env: {
      OPENCODE_SERVER_USERNAME: USER,
      OPENCODE_SERVER_PASSWORD: password,
      OPENCODE_ENABLE_QUESTION_TOOL: '1',
      OPENCODE_CONFIG_CONTENT: JSON.stringify({ plugin: [plugin] }),
    },
    connect: (handlers) => connect(`http://127.0.0.1:${port}`, authorization, handlers),
  }
}

async function connect(base: string, authorization: string, handlers: AcpSideChannelHandlers): Promise<AcpSideChannel> {
  const closed = new AbortController()
  // Requests being answered, so one read again after a reconnect asks once.
  const answering = new Set<string>()
  const call = async (method: string, path: string, body?: unknown): Promise<Response> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { authorization, 'content-type': 'application/json' },
      signal: AbortSignal.any([closed.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) throw new Error()
    return response
  }
  const subscribe = async (): Promise<ReadableStream<Uint8Array>> => {
    // Only the answer is timed: the stream stays open as long as the child.
    const waiting = new AbortController()
    const timer = setTimeout(() => waiting.abort(), REQUEST_TIMEOUT_MS)
    try {
      const response = await fetch(`${base}/event`, {
        headers: { authorization },
        signal: AbortSignal.any([closed.signal, waiting.signal]),
      })
      if (!response.ok || !response.body || !response.headers.get('content-type')?.includes('text/event-stream'))
        throw new Error()
      return response.body
    } finally {
      clearTimeout(timer)
    }
  }
  const once = (id: string, answer: () => Promise<void>) => {
    if (answering.has(id)) return
    answering.add(id)
    // A reply that OpenCode no longer waits for (the turn was stopped) is refused, and nothing is owed.
    void answer()
      .catch(() => undefined)
      .finally(() => answering.delete(id))
  }
  const permissionAsked = (asked: PermissionAsked) =>
    once(asked.id, async () => {
      const allowed = await handlers.permission({ sessionId: asked.sessionID, toolCall: opencodeAskedCall(asked) })
      if (allowed === undefined) return
      await call('POST', `/permission/${encodeURIComponent(asked.id)}/reply`, { reply: allowed ? 'once' : 'reject' })
    })
  const questionAsked = (asked: QuestionAsked) =>
    once(asked.id, async () => {
      const questions = asked.questions.map((entry): ConversationQuestion => ({
        question: entry.question,
        ...(entry.header ? { header: entry.header } : {}),
        multiSelect: entry.multiple === true,
        allowFreeText: entry.custom !== false,
        options: entry.options.map(({ label, description }) => ({ label, ...(description ? { description } : {}) })),
      }))
      const answers = await handlers.questions({
        sessionId: asked.sessionID,
        ...(asked.tool?.callID ? { toolCallId: asked.tool.callID } : {}),
        questions,
      })
      const path = `/question/${encodeURIComponent(asked.id)}`
      if (!answers) return void (await call('POST', `${path}/reject`, {}))
      await call('POST', `${path}/reply`, {
        answers: questions.map((question) => {
          const { picks, typed } = pickedOptions(question, answers[question.question] ?? '')
          return [...picks, ...(typed ? [typed] : [])]
        }),
      })
    })
  const read = (raw: string) => {
    if (!WANTED.test(raw.slice(0, 200))) return
    const event = JSON.parse(raw.replace(/^data: ?/u, '')) as { type: string; properties: Record<string, unknown> }
    if (event.type === 'permission.asked') permissionAsked(event.properties as PermissionAsked)
    else if (event.type === 'question.asked') questionAsked(event.properties as QuestionAsked)
    else {
      const status = event.properties.status as { type?: string; attempt?: number; message?: string; next?: number }
      if (status?.type === 'retry')
        handlers.retrying({
          attempt: status.attempt ?? 1,
          message: status.message ?? '',
          retryInMs: Math.max(0, (status.next ?? 0) - Date.now()),
        })
    }
  }
  const follow = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    // An event that is still coming, as the chunks it came in. One that carries
    // a picture is many megabytes, so it is put together once, when it ends,
    // not searched again on every chunk.
    let held: string[] = []
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true })
      if (!text) continue
      const endsAcross = text.startsWith('\n') && held.at(-1)?.endsWith('\n')
      held.push(text)
      if (!endsAcross && !text.includes('\n\n')) continue
      const events = held.join('').split('\n\n')
      held = [events.pop() ?? '']
      for (const raw of events)
        try {
          read(raw)
        } catch {
          // One that is not an event this was written for changes nothing.
        }
    }
  }
  const first = await subscribe()
  void (async () => {
    let stream: ReadableStream<Uint8Array> | null = first
    while (!closed.signal.aborted) {
      if (stream) await follow(stream).catch(() => undefined)
      if (closed.signal.aborted) return
      await new Promise<void>((resolve) => setTimeout(resolve, RECONNECT_MS).unref?.())
      stream = await subscribe().catch(() => null)
      if (!stream) continue
      // What was asked while nobody listened is still waiting.
      const waiting = async <T>(path: string) => (await (await call('GET', path)).json()) as T[]
      await waiting<PermissionAsked>('/permission')
        .then((asked) => asked.forEach(permissionAsked))
        .catch(() => undefined)
      await waiting<QuestionAsked>('/question')
        .then((asked) => asked.forEach(questionAsked))
        .catch(() => undefined)
    }
  })()
  return {
    deleteSession: async (sessionId) => {
      await call('DELETE', `/session/${encodeURIComponent(sessionId)}`)
    },
    close: () => closed.abort(),
  }
}
