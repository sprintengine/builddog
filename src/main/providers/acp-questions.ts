// The questions an ACP agent asks the person, whichever way it asks them: as a
// permission request, a form, or over a channel of its own. The chat's card
// answers each question with one string, keyed by the question's words, so
// what was picked is read back out of it here.

import type {
  CreateElicitationRequest,
  CreateElicitationResponse,
  ElicitationContentValue,
} from '@agentclientprotocol/sdk/unstable'
import { copy } from '../../shared/copy'
import type { ConversationQuestion } from '../../shared/conversation-runtime'

/**
 * The options that an answer names, and what the person typed beside them. The
 * card joins several picks with a comma, and an option's own words may hold one.
 */
export function pickedOptions(question: ConversationQuestion, answer: string): { picks: string[]; typed: string } {
  if (!question.multiSelect)
    return question.options.some((option) => option.label === answer)
      ? { picks: [answer], typed: '' }
      : { picks: [], typed: answer.trim() }
  const labels = question.options.map((option) => option.label).sort((a, b) => b.length - a.length)
  const picks: string[] = []
  let rest = answer
  for (;;) {
    const label = labels.find((entry) => rest === entry || rest.startsWith(`${entry}, `))
    if (label === undefined || picks.includes(label)) break
    picks.push(label)
    rest = rest.slice(label.length).replace(/^, /u, '')
  }
  return { picks, typed: rest.trim() }
}

/** The names given, each made its own: answers are told apart by the words alone. */
export function distinctNames(names: readonly string[]): string[] {
  const seen = new Set<string>()
  return names.map((name) => {
    let own = name
    for (let copyOf = 2; seen.has(own); copyOf++) own = `${name} (${copyOf})`
    seen.add(own)
    return own
  })
}

type FormContent = Record<string, ElicitationContentValue>
/** One field of a form as the card asks it, and how its answer reads: into the form, or as what is wrong with it. */
type FormField = {
  question: ConversationQuestion
  read: (answer: string) => { content: FormContent } | { problem: string }
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
const words = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

// The text field that takes a typed answer to the choice before it, by the
// name that Antigravity, OpenCode 2.x and others give it beside the choice's own.
const TYPED_SUFFIXES = ['_other', '__other', '_custom']
const NUMBERED_KEY = /^q\d+(?:_|$)/u

type Choice = { value: string; option: ConversationQuestion['options'][number] }

/** The answers a field offers, or undefined for one that offers none that can be shown. */
function choicesOf(listed: unknown): Choice[] | undefined {
  if (!Array.isArray(listed) || listed.length === 0) return undefined
  const rows = listed.map((entry) => {
    const titled = record(entry)
    const value = titled ? titled.const : entry
    return typeof value === 'string'
      ? { value, label: words(titled?.title) || words(value), description: words(titled?.description) }
      : null
  })
  if (rows.some((row) => !row?.label)) return undefined
  const labels = distinctNames(rows.map((row) => row!.label))
  return rows.map((row, index) => ({
    value: row!.value,
    option: { label: labels[index]!, ...(row!.description ? { description: row!.description } : {}) },
  }))
}

/**
 * How a form's fields read as questions. Agents put the question itself in
 * different places. Kimi Code puts every question in the form's message, a line
 * for each, under a title that is only a heading. Antigravity puts it in the
 * title, under a message that counts the questions.
 */
function fieldWords(message: string, fields: ReadonlyArray<{ id: string; title: string; description: string }>) {
  const lines = message.split('\n').map((line) => line.trim())
  const lineEach = lines.length === fields.length && lines.every(Boolean)
  const asked = fields.map(({ id, title, description }, index) => {
    const inMessage = lineEach && !title.endsWith('?')
    const question = inMessage ? lines[index]! : title || id
    return {
      question: description && description !== question ? `${question}\n\n${description}` : question,
      header: inMessage ? title : lines.length === 1 && !title.endsWith('?') ? message.trim() : '',
    }
  })
  const own = distinctNames(asked.map(({ question }) => question))
  return asked.map(({ header }, index) => ({ question: own[index]!, ...(header ? { header } : {}) }))
}

/** A form's fields as questions, or null when one of them cannot be asked on the chat's card. */
export function acpFormFields(request: CreateElicitationRequest): FormField[] | null {
  if (request.mode !== 'form') return null
  const said = copy.server.acpQuestions
  const schema = record(request.requestedSchema)
  const required = new Set(Array.isArray(schema?.required) ? schema.required : [])
  const properties = new Map(Object.entries(record(schema?.properties) ?? {}).map(([id, field]) => [id, record(field)]))
  const typedFor = (id: string) =>
    TYPED_SUFFIXES.map((suffix) => `${id}${suffix}`).find((key) => {
      const field = properties.get(key)
      return field?.type === 'string' && !field.enum && !field.oneOf && !required.has(key)
    })
  const offered = (field: Record<string, unknown>) =>
    field.type === 'array'
      ? (record(field.items)?.anyOf ?? record(field.items)?.enum)
      : field.type === 'string'
        ? (field.oneOf ?? field.enum)
        : undefined
  const typedKeys = new Set(
    Array.from(properties).flatMap(([id, field]) => (field && offered(field) ? (typedFor(id) ?? []) : [])),
  )
  const ids = Array.from(properties.keys()).filter((id) => !typedKeys.has(id))
  // Antigravity's come sorted as words, with q10 before q2.
  if (ids.every((id) => NUMBERED_KEY.test(id))) ids.sort((a, b) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10))
  if (!ids.length) return null
  const asked = fieldWords(
    request.message,
    ids.map((id) => ({
      id,
      title: words(properties.get(id)?.title),
      description: words(properties.get(id)?.description),
    })),
  )
  const fields = ids.map((id, index): FormField | null => {
    const field = properties.get(id)
    if (!field) return null
    // Every question on the card wants an answer, so one that may be left out
    // offers that as an answer.
    const skip = required.has(id) || typedFor(id) ? undefined : field.type === 'array' ? said.noneOfThese : said.skip
    const skippable = skip ? [{ label: skip }] : []
    const base = { ...asked[index]!, multiSelect: false, allowFreeText: false }
    switch (field.type) {
      case 'boolean':
        return {
          question: { ...base, options: [{ label: said.yes }, { label: said.no }, ...skippable] },
          read: (answer) => ({ content: answer === skip ? {} : { [id]: answer === said.yes } }),
        }
      case 'number':
      case 'integer':
        return {
          question: { ...base, allowFreeText: true, options: skippable },
          read: (answer) => {
            if (answer === skip) return { content: {} }
            const value = answer.trim() ? Number(answer) : NaN
            if (field.type === 'integer' && !Number.isSafeInteger(value)) return { problem: said.needsWholeNumber }
            return Number.isFinite(value) ? { content: { [id]: value } } : { problem: said.needsNumber }
          },
        }
      case 'string':
      case 'array': {
        const list = offered(field) ?? undefined
        if (list === undefined && field.type === 'string')
          return {
            question: { ...base, allowFreeText: true, options: skippable },
            read: (answer) => ({ content: answer === skip ? {} : { [id]: answer } }),
          }
        const choices = choicesOf(list)
        if (!choices) return null
        const typedKey = typedFor(id)
        const question: ConversationQuestion = {
          ...base,
          multiSelect: field.type === 'array',
          allowFreeText: typedKey !== undefined,
          options: [...choices.map((choice) => choice.option), ...skippable],
        }
        const least = typeof field.minItems === 'number' ? field.minItems : 0
        const most = typeof field.maxItems === 'number' ? field.maxItems : Infinity
        return {
          question,
          read: (answer) => {
            const { picks, typed } = pickedOptions(question, answer)
            const values = choices.filter(({ option }) => picks.includes(option.label)).map(({ value }) => value)
            const own: FormContent = typed && typedKey ? { [typedKey]: typed } : {}
            if (field.type === 'string')
              return values.length || typedKey || picks.length
                ? { content: values.length ? { [id]: values[0]! } : own }
                : { problem: said.needsChoice }
            if (!values.length && (typed ? typedKey : picks.length)) return { content: own }
            if (values.length < least || !values.length) return { problem: said.needsAtLeast(Math.max(least, 1)) }
            if (values.length > most) return { problem: said.needsAtMost(most) }
            return { content: { [id]: values, ...own } }
          },
        }
      }
      default:
        return null
    }
  })
  return fields.every((field) => field !== null) ? fields : null
}

/**
 * Asks a form with `ask`, and asks again, saying why, for each answer that its
 * field cannot take. A form that cannot be asked is declined, which tells the
 * agent to go on without it, and one that the person dismissed is cancelled.
 */
export async function answerAcpForm(
  request: CreateElicitationRequest,
  ask: (questions: ConversationQuestion[]) => Promise<Record<string, string> | null>,
): Promise<CreateElicitationResponse> {
  let left = acpFormFields(request)
  if (!left) return { action: 'decline' }
  const content: FormContent = {}
  const wanted = new Map(left.map((field) => [field, field.question.question]))
  while (left.length) {
    const answers = await ask(left.map((field) => field.question))
    if (!answers) return { action: 'cancel' }
    left = left.flatMap((field) => {
      const answer = field.read(answers[field.question.question] ?? '')
      if ('content' in answer) {
        Object.assign(content, answer.content)
        return []
      }
      const plain = wanted.get(field)!
      const again = { ...field, question: { ...field.question, question: `${plain}\n\n${answer.problem}` } }
      wanted.set(again, plain)
      return [again]
    })
  }
  return { action: 'accept', content }
}
