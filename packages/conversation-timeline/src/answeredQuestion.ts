// What the person answered to a question, read back out of the one string that
// the answer went to the agent as: the picked options' labels in the order that
// they were picked, then any words of their own, joined with ", ". A label may
// hold a comma itself, so the string is matched against the labels rather than
// split.

import type { ConversationQuestion, ConversationQuestionOption } from './protocol.js'

export type AnsweredQuestion = {
  /** The options that were picked, in the question's own order. */
  picked: ConversationQuestionOption[]
  /** What the person wrote themselves; empty when they only picked. */
  words: string
}

const SEPARATOR = ', '
const RECOMMENDED = '(recommended)'

export function readAnsweredQuestion(
  question: Pick<ConversationQuestion, 'options' | 'multiSelect'>,
  answer: string,
): AnsweredQuestion {
  const whole = question.options.find((option) => option.label === answer)
  if (whole) return { picked: [whole], words: '' }
  if (!question.multiSelect) return { picked: [], words: answer }
  // The longest label first, so "Red, dark" is not read as "Red" and a word.
  const labels = [...question.options].sort((a, b) => b.label.length - a.label.length)
  const picked = new Set<ConversationQuestionOption>()
  let rest = answer
  while (rest) {
    const next = labels.find(
      (option) => !picked.has(option) && (rest === option.label || rest.startsWith(option.label + SEPARATOR)),
    )
    if (!next) break
    picked.add(next)
    rest = rest.slice(next.label.length + SEPARATOR.length)
  }
  return { picked: question.options.filter((option) => picked.has(option)), words: rest }
}

// The CLI convention marks a suggested answer with a "(Recommended)" suffix in
// the option label; render it as a quiet accent label instead of literal text.
// Answers are still submitted with the original label so the tool round-trips.
export function parseOptionLabel(label: string): { text: string; recommended: boolean } {
  // Without a regular expression: one that skips spaces on both sides slows down
  // with the square of a label made of spaces, and an agent writes the label.
  const whole = label.trimEnd()
  const text = whole.slice(0, -RECOMMENDED.length).trimEnd()
  return text && whole.slice(-RECOMMENDED.length).toLowerCase() === RECOMMENDED
    ? { text, recommended: true }
    : { text: label, recommended: false }
}
