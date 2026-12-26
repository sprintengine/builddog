// The conversations that a person had with an agent outside the app, for the
// screen that imports them. They are there for that screen alone, because the
// app offers an import wherever it finds some. What every screen may see is
// made with the world (profile.mjs).

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const DAY_MS = 86_400_000

const SAVED_SESSIONS = [
  { id: '5d0c1c5e-0000-4000-8000-000000000001', daysAgo: 1, title: 'Give every token its source span' },
  { id: '5d0c1c5e-0000-4000-8000-000000000002', daysAgo: 6, title: 'Explain how the parser recovers from an error' },
]

function claudeSessions(world) {
  return join(world.env.CLAUDE_CONFIG_DIR, 'projects', 'parser-kit')
}

/** Two conversations that a person had with Claude Code in the project, outside the app. */
export function plantSavedSessions(world) {
  mkdirSync(claudeSessions(world), { recursive: true })
  for (const { id, daysAgo, title } of SAVED_SESSIONS) {
    // An hour inside the day, so that a slow run still reads the same age.
    const timestamp = new Date(Date.now() - daysAgo * DAY_MS - 3_600_000).toISOString()
    const record = { sessionId: id, cwd: world.project, timestamp, isSidechain: false }
    const lines = [
      { ...record, type: 'user', uuid: `${id}-1`, message: { role: 'user', content: title } },
      {
        ...record,
        type: 'assistant',
        uuid: `${id}-2`,
        message: { role: 'assistant', content: [{ type: 'text', text: 'Done. The tests pass.' }] },
      },
      { type: 'ai-title', sessionId: id, aiTitle: title },
    ]
    writeFileSync(
      join(claudeSessions(world), `${id}.jsonl`),
      `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`,
    )
  }
}

// What two days of work with Claude Code cost, by the model that did it. The app
// goes on counting a session whose file is gone, so these are older than the 30
// days that the Usage page opens on, which stays empty for its own screens.
const USAGE = [
  { id: '5d0c1c5e-0000-4000-8000-000000000011', daysAgo: 40, model: 'claude-opus-5-5', output: 42_000 },
  { id: '5d0c1c5e-0000-4000-8000-000000000012', daysAgo: 43, model: 'claude-sonnet-5-5', output: 96_000 },
]

// Usage counts only what was run in the app, whose agents keep their sessions
// in a folder of the app's own.
function countedSessions(world) {
  return join(world.home, '.builddog', 'agents', 'claude', 'projects', 'parser-kit')
}

/** Two sessions that say how many tokens they used, for the Usage page. */
export function plantUsage(world) {
  // Once in a walk: a file that is written again is counted again.
  if (existsSync(countedSessions(world))) return
  mkdirSync(countedSessions(world), { recursive: true })
  for (const { id, daysAgo, model, output } of USAGE) {
    const line = {
      type: 'assistant',
      uuid: `${id}-1`,
      requestId: `req-${id}`,
      sessionId: id,
      cwd: world.project,
      timestamp: new Date(Date.now() - daysAgo * DAY_MS).toISOString(),
      message: {
        id: `msg-${id}`,
        role: 'assistant',
        model,
        content: [{ type: 'text', text: 'Done.' }],
        usage: {
          input_tokens: output * 2,
          output_tokens: output,
          cache_read_input_tokens: output * 20,
          cache_creation_input_tokens: output * 3,
        },
      },
    }
    writeFileSync(join(countedSessions(world), `${id}.jsonl`), `${JSON.stringify(line)}\n`)
  }
}

export function removeSavedSessions(world) {
  rmSync(claudeSessions(world), { recursive: true, force: true })
}
