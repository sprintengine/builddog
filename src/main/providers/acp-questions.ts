// The questions an ACP agent asks the person, whichever way it asks them: as a
// permission request, a form, or over a channel of its own. The chat's card
// answers each question with one string, keyed by the question's words, so
// what was picked is read back out of it here.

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
