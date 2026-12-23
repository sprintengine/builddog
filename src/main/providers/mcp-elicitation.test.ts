import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { ConversationQuestion } from '../../shared/conversation-runtime'
import { answerMcpElicitation, type McpElicitation } from './mcp-elicitation'

// Asks with the answers in turn, and says what the card showed.
async function asked(request: Partial<McpElicitation>, ...answers: Array<Record<string, string> | null>) {
  const shown: ConversationQuestion[][] = []
  const answer = await answerMcpElicitation({ serverName: 'acme', message: '', ...request }, async (questions) => {
    shown.push(questions)
    return answers.shift() ?? null
  })
  return { answer, shown }
}

test('a form’s fields are questions, and what was picked goes back as the values it stands for', async () => {
  const requestedSchema = {
    type: 'object',
    properties: {
      region: { type: 'string', title: 'Region', enum: ['eu-1', 'us-1'], enumNames: ['Europe', 'America'] },
      dryRun: { type: 'boolean', title: 'Dry run?' },
    },
    required: ['region', 'dryRun'],
  }
  const { answer, shown } = await asked(
    { message: 'Deploy settings', requestedSchema },
    { Region: 'Europe', 'Dry run?': 'No' },
  )
  assert.deepEqual(answer, { action: 'accept', content: { region: 'eu-1', dryRun: false } })
  assert.equal(shown[0]?.[0]?.header, 'acme · Deploy settings')
})

test('a form that asks for nothing is a yes or a no', async () => {
  const request = { message: 'Delete the branch?', mode: 'form', requestedSchema: { type: 'object', properties: {} } }
  assert.deepEqual((await asked(request, { 'Delete the branch?': 'Yes' })).answer, { action: 'accept' })
  assert.deepEqual((await asked(request, { 'Delete the branch?': 'No' })).answer, { action: 'decline' })
  assert.deepEqual((await asked(request, null)).answer, { action: 'cancel' })
})

test('what the card cannot show is cancelled, and never declined for the person', async () => {
  for (const request of [
    { message: 'Where?', requestedSchema: { properties: { at: { type: 'object' } } } },
    { message: 'Open this', mode: 'url', url: 'file:///etc/passwd' },
    { message: 'Something new', mode: 'later' },
  ]) {
    const { answer, shown } = await asked(request)
    assert.deepEqual(answer, { action: 'cancel' })
    assert.deepEqual(shown, [])
  }
})
