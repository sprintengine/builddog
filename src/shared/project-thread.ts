// The first message of a project's thread: what the thread is asked to do, by
// the project's agent, with what BuildDog adds to it. The thread's agent reads
// it as it stands. A client takes it apart again, to draw the person's own
// words as theirs and the task as the project's.

export type ProjectThreadTask = {
  /** The project's name when the thread was started. */
  project: string
  /** The person's own messages that led to the thread, oldest first. */
  asked: string[]
  /** The folder that the work is in. */
  repository: string | null
  /** What it builds on: links to threads and artifacts, as Markdown. */
  buildsOn: string[]
  /**
   * What the thread is told of its part, for one on another machine, whose
   * server knows nothing of the project. At home it is among the agent's
   * standing instructions. For its agent alone: no client draws it.
   */
  part?: string
  task: string
}

/** The most of the person's words that a thread is given, over all of their messages. */
export const PROJECT_THREAD_ASKED_MAX_CHARS = 8_000

const TAGS = ['person-said', 'message', 'repository', 'builds-on', 'your-part', 'task'] as const
type Tag = (typeof TAGS)[number]
const CLOSES = new RegExp(`</(${TAGS.join('|')})>`, 'gu')
const CLOSED = new RegExp(`<\\\\/(${TAGS.join('|')})>`, 'gu')

// Words that name one of these tags must not end the part that holds them.
const inert = (text: string): string => text.replace(CLOSES, '<\\/$1>')
const part = (tag: Tag, text: string): string => `<${tag}>\n${text}\n</${tag}>`
const words = (text: string): string => text.replace(CLOSED, '</$1>')

/** The person's messages, cut to what a thread is given: the newest are kept, and a long one is cut at its end. */
export function wordsForThread(messages: readonly string[]): string[] {
  const kept: string[] = []
  let left = PROJECT_THREAD_ASKED_MAX_CHARS
  for (const message of [...messages].reverse()) {
    const text = message.trim()
    if (!text) continue
    if (left <= 0) break
    kept.unshift(text.length > left ? `${text.slice(0, left).trimEnd()}…` : text)
    left -= text.length
  }
  return kept
}

export function writeProjectThreadTask(task: ProjectThreadTask): string {
  // not-copy-block: the first message of a thread, which its agent reads as its input. A client draws its parts.
  return [
    `[From the project: ${task.project.replace(/\s+/gu, ' ').trim()}]`,
    ...(task.asked.length > 0
      ? [part('person-said', task.asked.map((said) => part('message', inert(said))).join('\n'))]
      : []),
    ...(task.repository ? [part('repository', inert(task.repository))] : []),
    ...(task.buildsOn.length > 0
      ? [part('builds-on', task.buildsOn.map((each) => `- ${inert(each)}`).join('\n'))]
      : []),
    ...(task.part ? [part('your-part', inert(task.part))] : []),
    part('task', inert(task.task)),
  ].join('\n\n')
}

const SHAPE =
  /^\[From the project: ([^\n]+)\]\n\n(?:<person-said>\n([\s\S]*?)\n<\/person-said>\n\n)?(?:<repository>\n([^\n]*)\n<\/repository>\n\n)?(?:<builds-on>\n([\s\S]*?)\n<\/builds-on>\n\n)?(?:<your-part>\n[\s\S]*?\n<\/your-part>\n\n)?<task>\n([\s\S]*)\n<\/task>$/u

/** The parts of a thread's first message, or null for any other message. */
export function readProjectThreadTask(text: string): ProjectThreadTask | null {
  const match = SHAPE.exec(text.trim())
  if (!match) return null
  const [, project = '', said, repository, buildsOn, task = ''] = match
  return {
    project,
    asked: [...(said ?? '').matchAll(/<message>\n([\s\S]*?)\n<\/message>/gu)].map((each) => words(each[1]!)),
    repository: repository ? words(repository) : null,
    buildsOn: (buildsOn ?? '').split('\n').flatMap((line) => (line.startsWith('- ') ? [words(line.slice(2))] : [])),
    task: words(task),
  }
}

/**
 * A message as the words that a person sees of it: of a thread's first message,
 * the person's own words and the task. Any other message is itself. Search and
 * a chat's opening words use it, so that neither finds or shows what BuildDog
 * wrote around them for the agent.
 */
export function withoutProjectThreadTags(text: string): string {
  const task = readProjectThreadTask(text)
  return task ? [...task.asked, task.task].join('\n\n') : text
}
