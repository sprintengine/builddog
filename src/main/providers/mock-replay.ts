import type { ConversationEvent } from '../../shared/conversation-runtime'
import { inferConversationToolKind } from '../../shared/conversation/toolKind'

// Recorded turns for the mock provider to play at their own pace, so that
// streaming, chat switching and the wire can be measured with the same
// workload on every run and without a paid model. A recording is a list of
// events with the delay before each one. The recordings are built here from a
// fixed seed rather than checked in as large files: the same seed always gives
// the same events, the same text and the same delays.
//
// A turn plays one with `/replay <name>`, and an optional number after the
// name scales every delay: 1 (the default) is the recorded pace, 0.5 is twice
// as fast, and 0 plays the whole turn at once. The speed rides in the message
// rather than in an environment variable because a message reaches the mock
// provider the same way from every client and every machine (the window, a
// paired desktop, the phone, the cross-client gate), and it can change from
// one turn to the next. A variable would have to be set on whichever process
// hosts the runtime, which a benchmark that drives a built server cannot
// change without starting it again.

export type MockReplayStep = {
  /** How long to wait after the step before it, at the recorded pace. */
  delayMs: number
  type: ConversationEvent['type']
  /**
   * The event's payload without its turn. A `toolUseId` here is the step's
   * own, and the player prefixes it with the turn's id so that two plays in
   * one chat never share one.
   */
  payload?: Record<string, unknown>
}

export type MockReplayRequest = { name: string; speed: number }

const REPLAY_COMMAND = /^\/replay\s+(\S+)(?:\s+(\S+))?\s*$/

/** The recording and speed that a `/replay` message asks for, or null for any other message. */
export function parseMockReplay(message: string): MockReplayRequest | null {
  const match = REPLAY_COMMAND.exec(message.trim())
  if (!match) return null
  const speed = match[2] === undefined ? 1 : Number(match[2])
  return { name: match[1]!, speed: Number.isFinite(speed) && speed >= 0 ? speed : 1 }
}

const RECORDINGS: Record<string, () => MockReplayStep[]> = {
  'long-stream': longStream,
  'heavy-turn': heavyTurn,
}

export const MOCK_REPLAY_NAMES = Object.keys(RECORDINGS)

const built = new Map<string, MockReplayStep[]>()

/** A recording by its name, built the first time that it is asked for. */
export function mockReplayRecording(name: string): MockReplayStep[] | undefined {
  const build = Object.hasOwn(RECORDINGS, name) ? RECORDINGS[name] : undefined
  if (!build) return undefined
  let steps = built.get(name)
  if (!steps) built.set(name, (steps = build()))
  return steps
}

/**
 * Plays the steps as events, each one once its delay has passed. The delays
 * are kept against the start of the play rather than after each event, so a
 * consumer that is slow to take an event does not stretch the recording: the
 * events that are due by then come at once, as they would from a real agent.
 * An abort ends the play at once, even in the middle of a wait.
 */
export async function* playMockReplay(
  steps: readonly MockReplayStep[],
  options: {
    speed: number
    turnId: string
    signal?: AbortSignal
    toEvent: (step: MockReplayStep) => ConversationEvent
  },
): AsyncGenerator<ConversationEvent> {
  const start = performance.now()
  let due = 0
  for (const step of steps) {
    due += step.delayMs * options.speed
    const wait = start + due - performance.now()
    if (wait > 0) await sleep(wait, options.signal)
    if (options.signal?.aborted) return
    const payload: Record<string, unknown> = { turnId: options.turnId, ...step.payload }
    if (typeof payload.toolUseId === 'string') {
      payload.toolUseId = `${options.turnId}_${payload.toolUseId}`
      payload.toolCallId = payload.toolUseId
    }
    yield options.toEvent({ ...step, payload })
  }
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve()
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

// The generators below. Everything they write is invented: the words, the
// files, the commands and their output.

type Random = { next(): number; int(min: number, max: number): number; pick<T>(items: readonly T[]): T }

function seeded(seed: number): Random {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (items) => items[Math.floor(next() * items.length)]!,
  }
}

// not-copy-block: invented words that the recordings are written from, which only a benchmark plays.
const WORDS = [
  ...'lantern ledger orbit harbor signal quarry meadow copper thread vessel window margin pocket river basket engine garden summit canvas anchor beacon cradle drift ember fern glacier hollow island juniper kettle lattice mosaic needle paddle quill ribbon saddle timber velvet willow'.split(
    ' ',
  ),
  ...'the a every each its our keeps turns holds reads writes moves checks counts sorts folds joins splits quietly early twice later again slowly with from into over under beside and but so when until because which that small bright steady narrow patient warm'.split(
    ' ',
  ),
]
const LANGUAGES = ['ts', 'python', 'rust', 'sql', 'bash', 'json', 'go'] as const
const FOLDERS = ['ledger', 'orbit', 'harbor', 'signal', 'quarry', 'meadow', 'lattice', 'beacon']

function sentence(random: Random, min = 7, max = 18): string {
  const words = Array.from({ length: random.int(min, max) }, () => random.pick(WORDS))
  const text = words.join(' ')
  return `${text[0]!.toUpperCase()}${text.slice(1)}.`
}

function paragraph(random: Random, sentences = random.int(3, 6)): string {
  return Array.from({ length: sentences }, () => sentence(random)).join(' ')
}

function identifier(random: Random): string {
  const head = random.pick(WORDS.slice(0, 40))
  const tail = random.pick(WORDS.slice(0, 40))
  return `${head}${tail[0]!.toUpperCase()}${tail.slice(1)}`
}

function filePath(random: Random, extension = 'ts'): string {
  return `src/${random.pick(FOLDERS)}/${random.pick(WORDS.slice(0, 40))}.${extension}`
}

// not-copy-block: invented code for the recordings, which only a benchmark plays.
function codeBlock(random: Random, language: (typeof LANGUAGES)[number]): string {
  const name = identifier(random)
  const n = random.int(2, 97)
  const bodies: Record<(typeof LANGUAGES)[number], () => string> = {
    ts: () =>
      `export function ${name}(values: number[]): number {\n  let total = 0\n  for (const value of values) total += value * ${n}\n  return total % ${n + 7}\n}`,
    python: () =>
      `def ${name}(values):\n    total = 0\n    for value in values:\n        total += value * ${n}\n    return total % ${n + 7}`,
    rust: () =>
      `pub fn ${name}(values: &[u32]) -> u32 {\n    values.iter().map(|value| value * ${n}).sum::<u32>() % ${n + 7}\n}`,
    sql: () =>
      `SELECT ${random.pick(WORDS.slice(0, 40))}_id, COUNT(*) AS total\nFROM ${random.pick(FOLDERS)}_rows\nWHERE weight > ${n}\nGROUP BY 1\nORDER BY total DESC;`,
    bash: () =>
      `for name in ${random.pick(FOLDERS)} ${random.pick(FOLDERS)}; do\n  echo "checking $name"\n  sleep 0.${n}\ndone`,
    json: () =>
      `{\n  "${random.pick(WORDS.slice(0, 40))}": ${n},\n  "${random.pick(WORDS.slice(0, 40))}": [${n}, ${n + 1}, ${n + 2}],\n  "steady": true\n}`,
    go: () =>
      `func ${name}(values []int) int {\n\ttotal := 0\n\tfor _, value := range values {\n\t\ttotal += value * ${n}\n\t}\n\treturn total % ${n + 7}\n}`,
  }
  const parts = Array.from({ length: random.int(2, 4) }, () => bodies[language]())
  return `\`\`\`${language}\n${parts.join('\n\n')}\n\`\`\``
}

// not-copy-block: invented markdown for the recordings, which only a benchmark plays.
function markdown(random: Random, targetBytes: number): string {
  const parts = [
    `# Notes on the ${random.pick(WORDS.slice(0, 40))} ${random.pick(WORDS.slice(0, 40))}`,
    paragraph(random),
  ]
  let section = 0
  const size = (): number => parts.reduce((sum, part) => sum + part.length + 2, 0)
  while (size() < targetBytes * 0.88) {
    section++
    parts.push(`## ${sentence(random, 2, 5).slice(0, -1)}`, paragraph(random), paragraph(random))
    if (section % 2 === 0) parts.push(`### ${sentence(random, 2, 4).slice(0, -1)}`, paragraph(random, 2))
    parts.push(codeBlock(random, LANGUAGES[section % LANGUAGES.length]!))
    if (section % 3 === 0) {
      const rows = Array.from(
        { length: random.int(4, 9) },
        () => `| \`${identifier(random)}\` | ${random.int(1, 999)} | ${sentence(random, 3, 7)} |`,
      )
      parts.push(['| Name | Count | Note |', '| --- | ---: | --- |', ...rows].join('\n'))
    }
    if (section % 4 === 0)
      parts.push(Array.from({ length: random.int(4, 8) }, () => `- ${sentence(random, 4, 10)}`).join('\n'))
  }
  parts.push(`## ${sentence(random, 2, 4).slice(0, -1)}`)
  const list: string[] = []
  while (size() + list.join('\n').length < targetBytes) list.push(`${list.length + 1}. ${sentence(random, 6, 14)}`)
  parts.push(list.join('\n'))
  return parts.join('\n\n')
}

/** Cuts text into pieces of between `min` and `max` characters, as a stream delivers it. */
function chunks(random: Random, text: string, min: number, max: number): string[] {
  const out: string[] = []
  for (let at = 0; at < text.length;) {
    const length = random.int(min, max)
    out.push(text.slice(at, at + length))
    at += length
  }
  return out
}

/** Scales the delays after the first step so that the whole recording lasts `totalMs`. */
function paced(steps: MockReplayStep[], totalMs: number): MockReplayStep[] {
  const raw = steps.reduce((sum, step) => sum + step.delayMs, 0)
  const scale = raw > 0 ? totalMs / raw : 0
  return steps.map((step) => ({ ...step, delayMs: Math.round(step.delayMs * scale) }))
}

function longStream(): MockReplayStep[] {
  const random = seeded(0x5eed01)
  const text = markdown(random, 50_000)
  const deltas = chunks(random, text, 80, 260)
  return paced(
    [
      { delayMs: 0, type: 'turn_started' },
      ...deltas.map((piece, index) => ({
        // The first words take a while, as a model's do; the rest come steadily.
        delayMs: index === 0 ? 900 : random.int(30, 100),
        type: 'content_delta' as const,
        payload: { text: piece },
      })),
      {
        delayMs: 60,
        type: 'usage_updated',
        payload: { inputTokens: 1_200, outputTokens: Math.round(text.length / 4) },
      },
      { delayMs: 10, type: 'turn_completed', payload: { text } },
    ],
    20_000,
  )
}

type ToolPlan = { name: string; output: number; slow?: boolean }

// The twenty steps of the heavy turn, in order, with the size of each one's
// output in bytes: from a short note after an edit to a build log of about
// 100 KB.
// not-copy-block: the names of the CLI's tools, which the chat's rows compare.
const HEAVY_TOOLS: ToolPlan[] = [
  { name: 'Glob', output: 400 },
  { name: 'Read', output: 6_000 },
  { name: 'Grep', output: 3_500 },
  { name: 'Read', output: 18_000 },
  { name: 'Bash', output: 30_000, slow: true },
  { name: 'Read', output: 9_000 },
  { name: 'Edit', output: 300 },
  { name: 'Grep', output: 1_200 },
  { name: 'WebFetch', output: 8_000 },
  { name: 'Read', output: 2_500 },
  { name: 'Edit', output: 300 },
  { name: 'Write', output: 300 },
  { name: 'Bash', output: 100_000, slow: true },
  { name: 'Read', output: 12_000 },
  { name: 'Edit', output: 300 },
  { name: 'mcp__notes__search', output: 4_000 },
  { name: 'Glob', output: 700 },
  { name: 'Edit', output: 300 },
  { name: 'Bash', output: 8_000, slow: true },
  { name: 'Write', output: 300 },
]

function codeLines(random: Random, count: number): string[] {
  return Array.from({ length: count }, (_, index) => {
    const name = identifier(random)
    return index % 6 === 0
      ? `export function ${name}(${random.pick(WORDS.slice(0, 40))}: number): number {`
      : `  const ${name} = ${random.pick(WORDS.slice(0, 40))}(${random.int(0, 999)}) // ${sentence(random, 3, 6)}`
  })
}

function filled(target: number, line: (index: number) => string): string {
  const lines: string[] = []
  let length = 0
  while (length < target) {
    const next = line(lines.length)
    lines.push(next)
    length += next.length + 1
  }
  return lines.join('\n')
}

// not-copy-block: invented tool calls and their output for the recordings, which only a benchmark plays.
function toolStep(
  random: Random,
  plan: ToolPlan,
): { input: Record<string, unknown>; extra: Record<string, unknown>; output: string } {
  const path = filePath(random)
  switch (plan.name) {
    case 'Glob':
      return {
        input: { pattern: `src/${random.pick(FOLDERS)}/**/*.ts` },
        extra: {},
        output: filled(plan.output, () => filePath(random)),
      }
    case 'Read':
      return {
        input: { file_path: path, path },
        extra: {},
        output: filled(plan.output, (index) => `${String(index + 1).padStart(5)}\t${codeLines(random, 1)[0]}`),
      }
    case 'Grep':
      return {
        input: { pattern: identifier(random), path: 'src' },
        extra: {},
        output: filled(
          plan.output,
          () => `${filePath(random)}:${random.int(1, 400)}: ${codeLines(random, 1)[0]!.trim()}`,
        ),
      }
    case 'Bash': {
      const command = plan.output > 50_000 ? 'npm run build' : 'npm test'
      return {
        input: { command, description: sentence(random, 3, 6) },
        extra: {},
        output: filled(plan.output, (index) =>
          plan.output > 50_000
            ? `[${String(index).padStart(5, '0')}] compiled ${filePath(random)} in ${random.int(2, 900)}ms`
            : `ok ${index + 1} - ${sentence(random, 4, 9)} (${random.int(1, 80)}ms)`,
        ),
      }
    }
    case 'Edit': {
      const oldText = codeLines(random, random.int(3, 8)).join('\n')
      const newText = codeLines(random, random.int(4, 12)).join('\n')
      return {
        input: { file_path: path, path, old_string: oldText, new_string: newText, oldText, newText },
        extra: { addedLines: newText.split('\n').length, removedLines: oldText.split('\n').length },
        output: filled(plan.output, (line) => (line === 0 ? `The file ${path} has been updated.` : sentence(random))),
      }
    }
    case 'Write': {
      const content = codeLines(random, random.int(40, 120)).join('\n')
      return {
        input: { file_path: path, path, content },
        extra: { addedLines: content.split('\n').length },
        output: filled(plan.output, (line) =>
          line === 0 ? `File created successfully at: ${path}` : sentence(random),
        ),
      }
    }
    case 'WebFetch':
      return {
        input: { url: `https://docs.example.com/${random.pick(FOLDERS)}`, prompt: sentence(random) },
        extra: {},
        output: markdown(random, plan.output),
      }
    default:
      return {
        input: { query: sentence(random, 2, 4) },
        extra: {},
        output: filled(plan.output, () => `- ${sentence(random, 6, 14)}`),
      }
  }
}

function reasoning(random: Random, bytes: number, delay: () => number): MockReplayStep[] {
  return chunks(random, Array.from({ length: Math.ceil(bytes / 90) }, () => sentence(random)).join(' '), 30, 110)
    .slice(0, Math.ceil(bytes / 70))
    .map((piece) => ({ delayMs: delay(), type: 'reasoning_delta' as const, payload: { text: piece } }))
}

function heavyTurn(): MockReplayStep[] {
  const random = seeded(0x5eed02)
  const steps: MockReplayStep[] = [{ delayMs: 0, type: 'turn_started' }]
  steps.push(...reasoning(random, 3_000, () => random.int(40, 90)))
  steps[1]!.delayMs = 1_200
  for (const piece of chunks(random, `${paragraph(random, 2)}\n\n`, 40, 90))
    steps.push({ delayMs: random.int(30, 80), type: 'content_delta', payload: { text: piece } })
  HEAVY_TOOLS.forEach((plan, index) => {
    if (index > 0 && index % 4 === 0) {
      steps.push(...reasoning(random, 500, () => random.int(40, 90)))
      for (const piece of chunks(random, `${sentence(random)}\n\n`, 40, 90))
        steps.push({ delayMs: random.int(30, 80), type: 'content_delta', payload: { text: piece } })
    }
    const toolUseId = `tool_${index}`
    const step = toolStep(random, plan)
    steps.push({
      delayMs: random.int(150, 600),
      type: 'tool_started',
      payload: {
        toolUseId,
        name: plan.name,
        tool: plan.name,
        kind: inferConversationToolKind(plan.name),
        input: step.input,
        ...step.extra,
      },
    })
    steps.push({
      delayMs: plan.slow ? random.int(1_500, 4_000) : random.int(80, 700),
      type: 'tool_output',
      payload: { toolUseId, output: step.output, isError: false, status: 'ok', ...(plan.slow ? { exitCode: 0 } : {}) },
    })
  })
  const answer = markdown(random, 6_000)
  for (const piece of chunks(random, answer, 80, 160))
    steps.push({ delayMs: random.int(30, 90), type: 'content_delta', payload: { text: piece } })
  steps.push(
    { delayMs: 60, type: 'usage_updated', payload: { inputTokens: 48_000, outputTokens: 5_200 } },
    { delayMs: 10, type: 'turn_completed', payload: { text: answer } },
  )
  return paced(steps, 30_000)
}
