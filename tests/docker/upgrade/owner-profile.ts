// A format-5 data folder shaped like a long-used desktop profile, for the
// true upgrade test in the Docker harness (tests/docker/upgrade/README.md).
//
// It is made as a format-5 build made it: the database has the migrations
// format 5 had (1 to 4) and no later ones, the chat records came in through
// the format-5 step's own import of `workspace-registry.json` (left beside it,
// as that step leaves it), and `format.json` says 5. So an older build takes
// it up through formats 6 to 8 as it would a real profile.
//
// The shapes are the ones format 9 has to get right: hundreds of chats, all
// with session ids, some settled; chats opened from a paired desktop, five of
// them records of one chat; a paired desktop whose route has no environment id
// yet; two windows, the second detached with its own bounds, each with an
// active chat that is not its first. Names, paths and ids are placeholders.
//
//   npx esbuild tests/docker/upgrade/owner-profile.ts --bundle --platform=node --format=cjs \
//     --packages=external --outfile=node_modules/.cache/sprintengine/owner-profile.cjs
//   node node_modules/.cache/sprintengine/owner-profile.cjs <empty folder> [<ids.json>]

import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATA_FORMAT_FILENAME } from '../../../src/server/environment/data-format'
import { prepareStudioDatabase, STUDIO_DATABASE_FILENAME } from '../../../src/server/db/database'
import { importChatRecords } from '../../../src/server/db/import-files'
import { STUDIO_MIGRATIONS } from '../../../src/server/db/migrations'
import { WORKSPACE_REGISTRY_FILE_NAME } from '../../../src/main/workspace-registry-store'

export const LOCAL_RECORDS = 407
export const SETTLED_RECORDS = 10
/** The paired desktop environments.json knows: its route has an id. */
export const KNOWN_PAIR = { connectionId: 'pair-mac-mini', machineName: 'mac-mini' }
export const KNOWN_PAIR_ENVIRONMENT = '5b1e2c3d-4f50-4a61-8b72-93a4b5c6d7e8'
/** The paired desktop that has not answered since environment ids existed: no id for its route. */
export const UNKNOWN_PAIR = { connectionId: 'pair-build-box', machineName: 'build-box' }
/** The chat on the known desktop that five attached records hold. */
export const SHARED_CHAT = 'remote-shared-chat'

/** A stable uuid-shaped id from a label and a number. */
function uuid(label: number, n: number): string {
  const hex = (value: number, width: number) => value.toString(16).padStart(width, '0').slice(-width)
  return `${hex(label, 8)}-${hex(n, 4)}-4${hex(n * 7, 3)}-8${hex(n * 13, 3)}-${hex(label * 31 + n, 12)}`
}

type Json = Record<string, unknown>

const tabset = (id: string, weight: number, selected: number, tabs: Json[]): Json => ({
  type: 'tabset',
  id,
  weight,
  selected,
  children: tabs,
})
const agentTab = (agentId: string, name: string): Json => ({
  type: 'tab',
  id: `tab-${agentId}`,
  name,
  component: 'agent',
  config: { agentId },
})
const terminalTab = (id: string): Json => ({
  type: 'tab',
  id: `tab-${id}`,
  name: 'Shell',
  component: 'terminal',
  config: { terminalId: id },
})
const meshTab = (connectionId: string, machineName: string, chatId: string, agentId: string): Json => ({
  type: 'tab',
  id: `mesh-${chatId}`,
  name: `${machineName}: ${chatId}`,
  component: 'mesh-conversation',
  config: {
    connectionId,
    machineName,
    remoteWorkspaceId: chatId,
    remoteAgentId: agentId,
    remoteSessionId: `conversation:${chatId}:${agentId}`,
  },
})
const layout = (id: string, ...tabsets: Json[]): Json => ({
  global: { tabSetEnableDrop: true, tabEnableClose: true },
  borders: [],
  layout: { type: 'row', id: `row-${id}`, children: tabsets },
})

const PROJECTS = ['/Users/dev/projects/site', '/Users/dev/projects/api', '/Users/dev/projects/notes', null]

/** A terminal agent that has run: its CLI's session id, and what resume reads. */
function terminalAgent(n: number): Json {
  const codex = n % 5 === 0
  const session = uuid(0xc0ffee, n)
  return {
    id: `agent-${n}`,
    name: codex ? 'Codex' : 'Claude',
    status: 'idle',
    execution: { mode: 'current_workspace', worktreeId: null, cwd: null },
    messages: [],
    streamBuffer: '',
    runtimeKind: 'terminal',
    cli: codex ? 'codex' : 'claude-code',
    cliSessionId: session,
    // Codex mints its own id; Claude's is the one Studio gave it.
    harnessSessionId: codex ? uuid(0xc0dec5, n) : session,
    cliUsesStableSessionId: !codex,
    cliStartRequested: true,
    cliRestartNonce: 0,
    cliHasLaunched: true,
    cliOnboardingPromptSent: true,
    cliResumeAvailable: true,
    cliPermissionPreset: codex ? 'auto' : 'manual',
  }
}

function conversationAgent(n: number): Json {
  return {
    id: `chat-agent-${n}`,
    name: 'Stand-in',
    status: 'idle',
    execution: { mode: 'current_workspace', worktreeId: null, cwd: null },
    messages: [],
    streamBuffer: '',
    runtimeKind: 'conversation',
    conversation: { providerId: 'opencode', modelId: 'stand-in' },
    cliHasLaunched: false,
    cliResumeAvailable: false,
  }
}

function localRecord(n: number, settledAt: number | null): Json {
  const id = `ws-${uuid(0x10ca1, n)}`
  const terminal = terminalAgent(n)
  const agents: Json = { [terminal.id as string]: terminal }
  let model: Json
  if (n % 7 === 0) {
    // Panes split: the terminal agent beside a conversation agent and a shell.
    const chat = conversationAgent(n)
    agents[chat.id as string] = chat
    model = layout(
      id,
      tabset(`ts-${n}-a`, 60, 0, [agentTab(terminal.id as string, terminal.name as string)]),
      tabset(`ts-${n}-b`, 40, 1, [agentTab(chat.id as string, 'Stand-in'), terminalTab(`pty-${n}`)]),
    )
  } else {
    model = layout(id, tabset(`ts-${n}`, 100, 0, [agentTab(terminal.id as string, terminal.name as string)]))
  }
  const created = 1_760_000_000_000 + n * 3_600_000
  return {
    id,
    name: `Chat ${n + 1}`,
    mode: 'standard',
    folderPath: PROJECTS[n % PROJECTS.length],
    templateId: 'solo',
    layoutModel: model,
    agents,
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    editorState: { openFiles: n % 6 === 0 ? ['README.md'] : [], activeFilePath: n % 6 === 0 ? 'README.md' : null },
    ...(n % 4 === 0 ? { fileExplorerState: { expandedPaths: ['src'], selectedPath: null } } : {}),
    ...(n % 9 === 0
      ? {
          paneState: {
            open: true,
            tabs: [
              { id: `browser-${n}`, kind: 'browser', url: 'http://localhost:5173' },
              { id: `diff-${n}`, kind: 'diff', diff: { focusPath: null, focusKind: null } },
            ],
          },
        }
      : {}),
    ...(n % 13 === 0 ? { moduleState: { 'notes-module': { pinned: true } } } : {}),
    // A few chats from before WSL chats were handed over: this computer's, as the pane read them.
    ...(n % 101 === 50 ? { hostId: 'wsl:Ubuntu' } : {}),
    ...(settledAt === null ? {} : { settledAt }),
    createdAt: created,
    lastVisitedAt: created + 60_000,
    revision: 3 + (n % 5),
    fieldEditedAt: {
      name: created + 1,
      layoutModel: created + 2,
      folderPath: 0,
      ...(settledAt === null ? {} : { settledAt }),
    },
  }
}

function attachedRecord(n: number, pair: typeof KNOWN_PAIR, chatId: string, agentId: string, extra?: Json): Json {
  const id = `ws-${uuid(0xa77ac, n)}`
  const tabs = [meshTab(pair.connectionId, pair.machineName, chatId, agentId), ...(extra ? [extra] : [])]
  const created = 1_765_000_000_000 + n * 3_600_000
  return {
    id,
    name: `${pair.machineName}: ${chatId}`,
    mode: 'standard',
    folderPath: null,
    templateId: 'solo',
    layoutModel: layout(id, tabset(`ts-a${n}`, 100, tabs.length - 1, tabs)),
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    remoteOrigin: {
      connectionId: pair.connectionId,
      machineName: pair.machineName,
      workspaceId: `remote-project-${n % 3}`,
      workspaceName: 'demo',
      workspaceRoot: null,
      sessionId: `conversation:${chatId}:${agentId}`,
    },
    createdAt: created,
    lastVisitedAt: created + 60_000,
    revision: 2,
    fieldEditedAt: { name: created + 1, layoutModel: created + 2, folderPath: 0 },
  }
}

export type OwnerProfile = {
  records: Json[]
  head: Json
  /** Record ids by kind, for the checks. */
  ids: { known: string[]; shared: string[]; waiting: string[]; settled: string[] }
}

export function ownerProfile(): OwnerProfile {
  const settledEvery = Math.floor(LOCAL_RECORDS / SETTLED_RECORDS)
  const locals = Array.from({ length: LOCAL_RECORDS }, (_, n) =>
    localRecord(n, n % settledEvery === 3 && n < settledEvery * SETTLED_RECORDS ? 1_769_000_000_000 + n : null),
  )
  const shared = Array.from({ length: 5 }, (_, i) =>
    // One chat, five records: each was opened again after the last was closed out of its window.
    attachedRecord(i, KNOWN_PAIR, SHARED_CHAT, 'ra-shared', i % 2 ? terminalTab(`shared-pty-${i}`) : undefined),
  )
  const known = Array.from({ length: 4 }, (_, i) =>
    attachedRecord(5 + i, KNOWN_PAIR, `remote-chat-${i + 1}`, `ra-${i + 1}`),
  )
  const waiting = Array.from({ length: 7 }, (_, i) =>
    attachedRecord(9 + i, UNKNOWN_PAIR, `box-chat-${i + 1}`, `rb-${i + 1}`),
  )
  const attached = [...shared, ...known, ...waiting]
  // Registry order is creation order: an attached record every 25 chats.
  const records: Json[] = []
  for (const [n, record] of locals.entries()) {
    records.push(record)
    if (n % 25 === 24 && attached.length) records.push(attached.shift()!)
  }
  records.push(...attached)

  const id = (record: Json) => record.id as string
  // The detached window: eight local chats, two records of the shared chat
  // (its active chat is the second), a known one and two that will wait.
  const detachedIds = [
    id(locals[12]),
    id(locals[40]),
    id(known[2]),
    id(shared[1]),
    id(locals[77]),
    id(waiting[5]),
    id(shared[3]),
    id(locals[150]),
    id(locals[151]),
    id(waiting[6]),
    id(locals[300]),
    id(locals[301]),
    id(locals[399]),
  ]
  const inDetached = new Set(detachedIds)
  const primaryIds = records.map(id).filter((each) => !inDetached.has(each))
  const primaryActive = primaryIds[36]
  const detachedWindowId = `window-${uuid(0xd37a, 1)}`
  const head: Json = {
    schemaVersion: 1,
    revision: 18_204,
    changedAt: 1_769_500_000_000,
    lastWrite: { actor: 'ui', at: '2026-01-27T08:00:00.000Z' },
    workspaceWindows: [
      {
        id: 'primary',
        kind: 'primary',
        workspaceIds: primaryIds,
        activeWorkspaceId: primaryActive,
        bounds: { x: 0, y: 25, width: 1440, height: 875 },
        isMaximized: false,
        displayId: null,
        createdAt: 1_760_000_000_000,
        lastFocusedAt: 1_769_400_000_000,
      },
      {
        id: detachedWindowId,
        kind: 'detached',
        workspaceIds: detachedIds,
        activeWorkspaceId: id(shared[3]),
        bounds: { x: 160, y: 90, width: 1180, height: 780 },
        isMaximized: false,
        displayId: null,
        createdAt: 1_768_000_000_000,
        // Focused last: the shared chat's view stays here.
        lastFocusedAt: 1_769_450_000_000,
      },
    ],
    primaryWorkspaceWindowId: 'primary',
    activeWorkspaceId: primaryActive,
    registryEmptyState: null,
    tombstones: [{ id: `ws-${uuid(0xdead, 1)}`, removedAt: 1_769_000_000_000, revision: 9 }],
  }
  return {
    records,
    head,
    ids: {
      known: known.map(id),
      shared: shared.map(id),
      waiting: waiting.map(id),
      settled: locals.filter((record) => typeof record.settledAt === 'number').map(id),
    },
  }
}

/** Write the format-5 folder into `dir` (empty or missing). */
export function writeOwnerProfile(dir: string): OwnerProfile {
  mkdirSync(dir, { recursive: true })
  if (readdirSync(dir).length) throw new Error(`${dir} is not empty`)
  const profile = ownerProfile()
  const { workspaceWindows, ...rest } = profile.head
  writeFileSync(
    join(dir, WORKSPACE_REGISTRY_FILE_NAME),
    `${JSON.stringify({ ...rest, workspaces: profile.records, workspaceWindows })}\n`,
  )
  // The paired desktop that answered since environment ids existed; the other has no entry.
  writeFileSync(
    join(dir, 'environments.json'),
    `${JSON.stringify({ version: 1, routes: { [`tailnet:${KNOWN_PAIR.connectionId}`]: KNOWN_PAIR_ENVIRONMENT }, environments: {} }, null, 2)}\n`,
  )
  // The database as format 5 left it: its migrations only, the registry imported by its step.
  const connection = prepareStudioDatabase(
    join(dir, STUDIO_DATABASE_FILENAME),
    STUDIO_MIGRATIONS.filter((migration) => migration.id <= 4),
  )
  try {
    const [imported] = importChatRecords(connection, dir)
    if (imported?.records !== profile.records.length)
      throw new Error(`imported ${imported?.records} of ${profile.records.length} records`)
    connection.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } finally {
    connection.close()
  }
  writeFileSync(join(dir, DATA_FORMAT_FILENAME), `${JSON.stringify({ format: 5, writtenBy: '0.3.0' })}\n`)
  return profile
}

if (require.main === module) {
  const [dir, idsFile] = process.argv.slice(2)
  if (!dir || existsSync(join(dir, DATA_FORMAT_FILENAME))) {
    console.error('usage: owner-profile.cjs <empty folder> [<ids.json>, the record ids by kind, for the checks]')
    process.exit(1)
  }
  const profile = writeOwnerProfile(dir)
  if (idsFile) writeFileSync(idsFile, `${JSON.stringify(profile.ids, null, 2)}\n`)
  console.log(
    `format 5 at ${dir}: ${profile.records.length} records (${LOCAL_RECORDS} local, ${profile.records.length - LOCAL_RECORDS} attached), ${profile.ids.settled.length} settled`,
  )
}
