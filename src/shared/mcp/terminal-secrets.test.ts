import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'

import { terminalMcpSecrets } from './terminal-secrets'

test('each bundled CLI that reads servers says how its terminals take a secret', () => {
  const plugins = join(process.cwd(), 'resources/plugins')
  const ways = Object.fromEntries(
    readdirSync(plugins).flatMap((id) => {
      const way = terminalMcpSecrets(JSON.parse(readFileSync(join(plugins, id, 'plugin.json'), 'utf8')))
      return way ? [[id, way]] : []
    }),
  )
  expect(ways).toEqual({
    'claude-code': 'reference',
    codex: 'named-variables',
    cursor: 'reference',
    grok: 'none',
    'kimi-claude': 'reference',
    opencode: 'reference',
    zai: 'reference',
  })
})
