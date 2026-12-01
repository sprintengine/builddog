#!/usr/bin/env node
// Probes for the chat locality guard (scripts/lint-chat-locality.mjs).
//
// `npm run lint` going green proves the guard found nothing; this proves it
// would find something. Each probe plants one violation in a scratch tree laid
// out like this checkout and fails if the guard stays quiet. A clean tree, and
// a record's `hostId` read in a file the guard allows for it, must pass.

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const guard = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'lint-chat-locality.mjs')

const CLEAN = {
  'src/renderer/src/components/panels/Pane.tsx':
    'export const pane = (chat: { environment: string }) => chat.environment\n',
  'src/renderer/src/components/workspace/Row.tsx':
    'export const row = (workspace: { name: string }) => workspace.name\n',
}

// [what it is, file, line it plants, whether the guard must refuse it]
const PROBES = [
  ['a clean tree', null, null, false],
  [
    'a record standing for a paired chat',
    'src/renderer/src/components/workspace/sidebar/Rows.ts',
    'export const isPaired = (w: { remoteOrigin?: unknown }) => Boolean(w.remoteOrigin)',
    true,
  ],
  [
    "a record's environment",
    'src/renderer/src/components/settings/Model.ts',
    "export const onSsh = (workspace: { environment?: { kind: string } }) => workspace.environment?.kind === 'ssh'",
    true,
  ],
  [
    'a pairing read off a route outside studio/',
    'src/renderer/src/hooks/usePairing.ts',
    'export const pairing = (route: string) => pairedConnectionOf(route)',
    true,
  ],
  [
    'a mesh connection id read off a route',
    'src/renderer/src/components/palette/Find.ts',
    'export const mesh = (route: never) => meshConnectionIdOfEnvironmentRoute(route)',
    true,
  ],
  [
    'a route-kind test',
    'src/renderer/src/components/workspace/Pick.ts',
    "export const far = (route: { kind: string }) => route.kind === 'tailnet'",
    true,
  ],
  [
    "a record's hostId deciding where a chat lives",
    'src/renderer/src/components/workspace/sidebar/Group.ts',
    "export const inWsl = (workspace: { hostId?: string }) => workspace.hostId?.startsWith('wsl:')",
    true,
  ],
  [
    "a record's hostId read for where its terminals run, saying so on its line",
    'src/renderer/src/components/workspace/conversationPeekRow.ts',
    'export const host = (workspace: { hostId?: string }) => workspace.hostId // chat-locality-allow: its terminals',
    false,
  ],
  [
    "a record's hostId read with no reason, in a file that reads it for its terminals elsewhere",
    'src/renderer/src/components/workspace/conversationPeekRow.ts',
    'export const host = (workspace: { hostId?: string }) => workspace.hostId',
    true,
  ],
  [
    'a reviewed exception, with its reason',
    'src/renderer/src/hooks/usePairing.ts',
    'export const pairing = (route: string) => pairedConnectionOf(route) // chat-locality-allow: a probe',
    false,
  ],
  [
    "a transport's kind in a chat view",
    'src/renderer/src/components/panels/View.tsx',
    'export const kind = (transport: { kind: string }) => transport.kind',
    true,
  ],
]

let failed = 0
for (const [name, file, line, refused] of PROBES) {
  const root = mkdtempSync(join(tmpdir(), 'chat-locality-'))
  try {
    for (const [path, text] of Object.entries(CLEAN)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    if (file) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), `${line}\n`)
    }
    const run = spawnSync(process.execPath, [guard, '--root', root], { encoding: 'utf8' })
    const saidNo = run.status === 1
    if (saidNo !== refused) {
      failed += 1
      console.error(`chat-locality probe failed: ${name}: expected ${refused ? 'a refusal' : 'a pass'}`)
      console.error(run.stdout + run.stderr)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

if (failed > 0) process.exit(1)
console.log(`chat-locality-guard-probes: ok (${PROBES.length} probes)`)
