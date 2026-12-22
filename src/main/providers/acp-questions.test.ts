import { expect, test } from 'vitest'
import type { CreateElicitationRequest } from '@agentclientprotocol/sdk/unstable'
import type { ConversationQuestion } from '../../shared/conversation-runtime'
import { answerAcpForm } from './acp-questions'

const form = (message: string, properties: Record<string, unknown>, required?: string[]) =>
  ({
    sessionId: 'session-1',
    mode: 'form',
    message,
    requestedSchema: { type: 'object', properties, ...(required ? { required } : {}) },
  }) as CreateElicitationRequest

/** Answers each round of questions in turn, and says what was asked in each. */
async function answered(request: CreateElicitationRequest, ...rounds: Array<string[] | null>) {
  const asked: ConversationQuestion[][] = []
  const response = await answerAcpForm(request, async (questions) => {
    asked.push(questions)
    const answers = rounds[asked.length - 1]
    return answers ? Object.fromEntries(questions.map(({ question }, index) => [question, answers[index]!])) : null
  })
  return { asked, response }
}

const titled = (...labels: string[]) => labels.map((label, index) => ({ const: String(index + 1), title: label }))

test("Kimi Code's questions come from its form's message, each under its heading", async () => {
  // What `questionRequestToElicitationParams` builds in the kimi 2.1.1 that is installed.
  const { asked, response } = await answered(
    form(
      'Which database?\nWhich checks should run?',
      {
        q0: {
          type: 'string',
          title: 'Database',
          oneOf: [{ const: 'Postgres', title: 'Postgres', description: 'SQL' }],
        },
        q1: {
          type: 'array',
          title: 'Checks',
          description: 'They run on each push.',
          minItems: 1,
          items: {
            anyOf: [
              { const: 'Lint, format', title: 'Lint, format' },
              { const: 'Tests', title: 'Tests' },
            ],
          },
        },
      },
      ['q0', 'q1'],
    ),
    ['Postgres', 'Lint, format, Tests'],
  )
  expect(asked).toEqual([
    [
      {
        question: 'Which database?',
        header: 'Database',
        multiSelect: false,
        allowFreeText: false,
        options: [{ label: 'Postgres', description: 'SQL' }],
      },
      {
        question: 'Which checks should run?\n\nThey run on each push.',
        header: 'Checks',
        multiSelect: true,
        allowFreeText: false,
        options: [{ label: 'Lint, format' }, { label: 'Tests' }],
      },
    ],
  ])
  expect(response).toEqual({ action: 'accept', content: { q0: 'Postgres', q1: ['Lint, format', 'Tests'] } })
})

test("Antigravity's questions are asked in their own order, each with its typed answer beside its choices", async () => {
  // The shape and the order that `agy acp` was recorded sending.
  const other = { type: 'string', title: 'Other', description: 'Optional free-form answer' }
  const { asked, response } = await answered(
    form('The agent has 3 questions.', {
      q1: { type: 'string', title: 'Which deploy target should we use?', oneOf: titled('staging', 'production') },
      q1_other: other,
      q10: { type: 'string', title: 'Ship it?', oneOf: titled('Yes') },
      q10_other: other,
      q2: { type: 'array', title: 'Which stages should run?', items: { anyOf: titled('Types', 'Units', 'Fuzzing') } },
      q2_other: other,
    }),
    ['Use canary', 'Types, Fuzzing, the slow ones', 'Yes'],
  )
  expect(asked[0]?.map(({ question, allowFreeText }) => [question, allowFreeText])).toEqual([
    ['Which deploy target should we use?', true],
    ['Which stages should run?', true],
    ['Ship it?', true],
  ])
  expect(response).toEqual({
    action: 'accept',
    content: { q1_other: 'Use canary', q2: ['1', '3'], q2_other: 'the slow ones', q10: '1' },
  })
})

test('a field that may be left out offers that, and an answer that a field cannot take is asked for again', async () => {
  // The fields that OpenCode 2.0.32 sends (`properties` in its packages/acp/src/elicitation.ts).
  const properties = {
    provider: { type: 'string', title: 'Provider', oneOf: titled('Fast', 'Thorough') },
    provider_custom: { type: 'string', title: 'Provider (other)', description: 'Type your own answer' },
    results: { type: 'integer', title: 'Results', minimum: 1 },
    cache: { type: 'boolean', title: 'Keep the results' },
    note: { type: 'string', title: 'Note' },
    areas: { type: 'array', title: 'Areas', items: { anyOf: titled('Docs', 'Code') } },
  }
  const { asked, response } = await answered(
    form('Set up web search', properties, ['results', 'cache']),
    ['Thorough', 'a few', 'No', 'Skip this question', 'None of these'],
    ['5'],
  )
  expect(asked[0]?.map(({ question, header }) => [question, header])).toEqual([
    ['Provider', 'Set up web search'],
    ['Results', 'Set up web search'],
    ['Keep the results', 'Set up web search'],
    ['Note', 'Set up web search'],
    ['Areas', 'Set up web search'],
  ])
  expect(asked[0]?.[1]).toMatchObject({ options: [], allowFreeText: true })
  expect(asked[1]?.map(({ question }) => question)).toEqual(['Results\n\nEnter a whole number.'])
  expect(response).toEqual({ action: 'accept', content: { provider: '2', results: 5, cache: false } })
})

test('a form is cancelled when it is dismissed, and declined when a field of it cannot be asked', async () => {
  // Recorded from an agent that has one question to a form.
  const one = {
    schema_vs_ui_flexibility: {
      type: 'string',
      title: 'Fixture',
      description: 'Should this fixture prefer strict schemas or UI flexibility?',
      enum: ['Strict schemas (Recommended)', 'UI flexibility'],
    },
  }
  const asked = await answered(form('Choose the fixture preference.', one, ['schema_vs_ui_flexibility']), null)
  expect(asked.response).toEqual({ action: 'cancel' })
  expect(asked.asked[0]?.[0]).toMatchObject({
    header: 'Fixture',
    question: 'Choose the fixture preference.\n\nShould this fixture prefer strict schemas or UI flexibility?',
    options: [{ label: 'Strict schemas (Recommended)' }, { label: 'UI flexibility' }],
  })
  const nested = await answered(form('Where?', { ...one, place: { type: 'object', properties: {} } }))
  expect(nested).toEqual({ asked: [], response: { action: 'decline' } })
})
