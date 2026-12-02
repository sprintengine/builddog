#!/usr/bin/env node
// Probes for the chat locality guard (scripts/lint-chat-locality.mjs).
//
// `npm run lint` going green proves the guard found nothing; this proves it
// would find something. Each probe plants one line in a scratch tree laid out
// like this checkout, as the second line of its file, and checks what the
// guard says: a refusal must name that file, that line and the rule; a pass
// must exit 0.

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const guard = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'lint-chat-locality.mjs')
const R = 'src/renderer/src'

const CLEAN = {
  [`${R}/components/panels/Pane.tsx`]: 'export const pane = (chat: { environment: string }) => chat.environment\n',
  [`${R}/components/workspace/Row.tsx`]: 'export const row = (workspace: { name: string }) => workspace.name\n',
}

// [what it is, file, line it plants, the rule it must break, or null for a pass]
const PROBES = [
  ['a clean tree', null, null, null],
  [
    'a record standing for a paired chat',
    `${R}/components/workspace/sidebar/Rows.ts`,
    'export const isPaired = (w: { remoteOrigin?: unknown }) => Boolean(w.remoteOrigin)',
    'remote-origin',
  ],
  [
    'a record standing for a paired chat, in a chat panel',
    `${R}/components/panels/agentChat/Strip.ts`,
    'export const far = (w: { remoteOrigin?: unknown }) => w.remoteOrigin',
    'remote-origin',
  ],
  [
    'a record standing for a paired chat, in the store',
    `${R}/store/slices/rows.ts`,
    'export const far = (record: { remoteOrigin?: unknown }) => record.remoteOrigin',
    'remote-origin',
  ],
  [
    'a record standing for a paired chat, in studio/',
    `${R}/studio/rows.ts`,
    'export const far = (record: { remoteOrigin?: unknown }) => record.remoteOrigin',
    'remote-origin',
  ],
  [
    "a record's environment",
    `${R}/components/settings/Model.ts`,
    'export const onSsh = (workspace: { environment?: unknown }) => workspace.environment',
    'record-environment',
  ],
  [
    "a record's environment, picked",
    `${R}/utils/pick.ts`,
    "export type Far = Pick<Workspace, 'id' | 'environment'>",
    'record-environment',
  ],
  [
    "a record's environment, written",
    `${R}/components/panels/Make.tsx`,
    "export const copy = { id: 'c', environment: { kind: 'ssh', id: 'm1' } }",
    'record-environment',
  ],
  [
    "a record's environment, destructured",
    `${R}/hooks/useFar.ts`,
    'export const far = (record: { environment?: unknown }) => { const { environment } = record; return environment }',
    'record-environment',
  ],
  [
    "a record's environment, destructured from a find",
    `${R}/hooks/useFar.ts`,
    'export const far = (s: { workspaces: Array<{ environment?: unknown }> }) => { const { environment } = s.workspaces.find(Boolean)!; return environment }',
    'record-environment',
  ],
  [
    "a transport's environment, destructured: its address, not a record's",
    `${R}/components/panels/agentChat/Fork.ts`,
    'export const where = (transport: { environment: unknown }) => { const { environment } = transport; return environment }',
    null,
  ],
  [
    'a pairing read off a route outside studio/',
    `${R}/hooks/usePairing.ts`,
    'export const pairing = (route: string) => pairedConnectionOf(route)',
    'route-connection',
  ],
  [
    'a mesh connection id read off a route',
    `${R}/components/palette/Find.ts`,
    'export const mesh = (route: never) => meshConnectionIdOfEnvironmentRoute(route)',
    'route-connection',
  ],
  [
    'a route-kind test',
    `${R}/components/workspace/Pick.ts`,
    "export const far = (route: { kind: string }) => route.kind === 'tailnet'",
    'route-kind',
  ],
  [
    'a route-kind test on any name',
    `${R}/components/panels/Reach.ts`,
    "export const onBox = (where: { kind: string }) => where.kind === 'ssh'",
    'route-kind',
  ],
  [
    'a route-kind switch',
    `${R}/utils/reach.ts`,
    "export const reach = (kind: string) => { switch (kind) { case 'wsl': return 1 } return 0 }",
    'route-kind',
  ],
  [
    'a route-kind test in Settings › Machines, which lists machines by route',
    `${R}/components/settings/MachinesSettingsTab.tsx`,
    "export const isSsh = (route: { kind: string }) => route.kind === 'ssh'",
    null,
  ],
  [
    'a route-kind test in a test of Settings › Machines',
    `${R}/components/settings/MachinesSettingsTab.test.tsx`,
    "export const isSsh = (route: { kind: string }) => route.kind === 'ssh'",
    null,
  ],
  [
    'a route-kind test in a test of a file held to the rule',
    `${R}/components/settings/Agents.test.tsx`,
    "export const isSsh = (route: { kind: string }) => route.kind === 'ssh'",
    'route-kind',
  ],
  [
    "a record's hostId deciding where a chat lives",
    `${R}/components/workspace/sidebar/Group.ts`,
    "export const inWsl = (workspace: { hostId?: string }) => workspace.hostId?.startsWith('wsl:')",
    'host-id',
  ],
  [
    "a record's hostId read through workspaceHostIdOf",
    `${R}/components/workspace/sidebar/Group.ts`,
    'export const host = (record: never) => workspaceHostIdOf(record)',
    'host-id',
  ],
  [
    "a record's hostId read through wslRouteOfMachine",
    `${R}/hooks/useRoute.ts`,
    'export const route = (record: never) => wslRouteOfMachine(record)',
    'host-id',
  ],
  [
    "a record's hostId, destructured",
    `${R}/components/panels/Term.tsx`,
    'export const host = (record: { hostId?: string }) => { const { hostId } = record; return hostId }',
    'host-id',
  ],
  [
    "a launch's own hostId, destructured: not a record's",
    `${R}/components/panels/Term.tsx`,
    'export const host = (launch: { hostId?: string }) => { const { hostId } = launch; return hostId }',
    null,
  ],
  [
    "a record's hostId read for where its terminals run, saying so on its line",
    `${R}/components/workspace/conversationPeekRow.ts`,
    'export const host = (workspace: { hostId?: string }) => workspace.hostId // chat-locality-allow: its terminals',
    null,
  ],
  [
    'a reviewed exception, with its reason',
    `${R}/hooks/usePairing.ts`,
    'export const pairing = (route: string) => pairedConnectionOf(route) // chat-locality-allow: a probe',
    null,
  ],
  [
    "a transport's kind in a chat view",
    `${R}/components/panels/View.tsx`,
    'export const kind = (transport: { kind: string }) => transport.kind',
    'transport-kind',
  ],
]

let failed = 0
for (const [name, file, line, rule] of PROBES) {
  const root = mkdtempSync(join(tmpdir(), 'chat-locality-'))
  try {
    for (const [path, text] of Object.entries(CLEAN)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    if (file) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), `// planted\n${line}\n`)
    }
    const run = spawnSync(process.execPath, [guard, '--root', root], { encoding: 'utf8' })
    const said = run.stdout + run.stderr
    const named = `${file}:2: [${rule}]`
    const ok = rule === null ? run.status === 0 : run.status === 1 && said.includes(named)
    if (!ok) {
      failed += 1
      console.error(`chat-locality probe failed: ${name}: expected ${rule === null ? 'a pass' : named}`)
      console.error(said)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

if (failed > 0) process.exit(1)
console.log(`chat-locality-guard-probes: ok (${PROBES.length} probes)`)
