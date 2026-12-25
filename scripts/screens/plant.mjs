// The conversations that a person had with an agent outside the app, for the
// screen that imports them. They are there for that screen alone, because the
// app offers an import wherever it finds some. What every screen may see is
// made with the world (profile.mjs).

import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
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

export function removeSavedSessions(world) {
  rmSync(claudeSessions(world), { recursive: true, force: true })
}
