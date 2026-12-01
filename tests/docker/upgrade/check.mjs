#!/usr/bin/env node
// Checks for the true upgrade test (tests/docker/upgrade/README.md), on the
// files `inspect.mjs` writes.
//
//   node tests/docker/upgrade/check.mjs views <before.json> <after.json>
//     format 9 on real data: the copy from before the first step kept, a view per chat at the address
//     its pane read (waiting for a route with no id, one view for records of
//     one chat), the windows as they were, layouts and session ids kept, the
//     records without their arrangement.
//   node tests/docker/upgrade/check.mjs same <a.json> <b.json>
//     the database's records, registry and views are the same in both
//     (a second start changed nothing; a rollback put everything back).
//
// Exits 1 when a check fails; each check prints a line.

import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const ARRANGEMENT = [
  'layoutModel',
  'paneState',
  'moduleState',
  'editorState',
  'fileExplorerState',
  'backlogState',
  'gitPanelState',
]
/**
 * What the running app rewrites on its own (focus, placement, a window's open
 * chat counted as visited, its agent's config stamp): not a format step's.
 */
const VOLATILE = new Set([
  'revision',
  'changedAt',
  'lastWrite',
  'lastFocusedAt',
  'bounds',
  'displayId',
  'isMaximized',
  'lastVisitedAt',
  'configEditedAt',
])

let failed = 0
function check(name, ok, detail = '') {
  if (!ok) failed += 1
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${detail ? `: ${detail}` : ''}`)
}

/** Paths where two values differ, up to `limit`, skipping `skip` keys anywhere. */
function differences(left, right, skip = new Set(), path = '', out = [], limit = 20) {
  if (out.length >= limit || isDeepStrictEqual(left, right)) return out
  const objects = (value) => typeof value === 'object' && value !== null
  if (!objects(left) || !objects(right) || Array.isArray(left) !== Array.isArray(right)) {
    out.push(path || '(root)')
    return out
  }
  for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
    if (skip.has(key)) continue
    differences(left[key], right[key], skip, `${path}/${key}`, out, limit)
  }
  return out
}

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const without = (body, keys) => Object.fromEntries(Object.entries(body).filter(([key]) => !keys.includes(key)))
const sessions = (body) =>
  Object.values(body.agents ?? {}).map((agent) => [
    agent.id,
    agent.cliSessionId ?? null,
    agent.harnessSessionId ?? null,
  ])

/** The chat a paired record shows: its session id's chat, else the chat it was opened from (`remoteOriginChatWorkspaceId`). */
function remoteChatId(origin) {
  const match = /^conversation:([^:]+):[^:]+$/u.exec(origin.sessionId ?? '')
  return match ? match[1] : origin.workspaceId
}

function views(beforeFile, afterFile) {
  const before = read(beforeFile)
  const after = read(afterFile)
  const copy = after.copy
  check('format.json says 9', after.files.format?.format === 9, JSON.stringify(after.files.format))
  // The one copy kept is the one from before the upgrade's first step: the
  // database as the older build left it, which that build reads.
  const first = `studio-before-format-${(before.files.format?.format ?? 0) + 1}.sqlite`
  check(
    `only the copy from before the first step (${first}) is kept`,
    copy?.name === first && after.files.copies.length === 1 && copy.chats.length > 0,
    after.files.copies.join(', '),
  )
  const migrationsOf = (db) => (db?.migrations ?? []).map((row) => `${row.id} ${row.name}`)
  check(
    "the copy has the older build's migrations and no other",
    isDeepStrictEqual(migrationsOf(copy), migrationsOf(before.db)),
    migrationsOf(copy).join(', '),
  )
  check(
    'migration 9 ran',
    after.db.migrations.at(-1)?.name === 'chat-views',
    JSON.stringify(after.db.migrations.at(-1)),
  )
  check('the copy holds the records as the older build left them', copy.chats.length === before.db.chats.length)
  check(
    'own environment id unchanged',
    before.files.ownEnvironmentId === after.files.ownEnvironmentId,
    after.files.ownEnvironmentId,
  )

  // The address each record's pane read, from the copy (the data the step converted).
  const own = after.files.ownEnvironmentId
  const routes = after.files.environments?.routes ?? {}
  const keyOf = new Map()
  for (const { id, body } of copy.chats) {
    if (body.remoteOrigin) {
      const route = `tailnet:${body.remoteOrigin.connectionId}`
      const chatId = remoteChatId(body.remoteOrigin)
      keyOf.set(id, routes[route] ? `${routes[route]}:${chatId}` : `waiting:${route}|${chatId}`)
    } else keyOf.set(id, `${own}:${id}`)
  }
  const recordsOf = new Map()
  for (const [id, key] of keyOf) recordsOf.set(key, [...(recordsOf.get(key) ?? []), id])

  const viewByKey = new Map(after.db.views.map((view) => [view.id, view.body]))
  check(
    'a view per address',
    isDeepStrictEqual([...viewByKey.keys()].sort(), [...recordsOf.keys()].sort()),
    `${viewByKey.size} views, ${recordsOf.size} addresses, ${copy.chats.length} records`,
  )
  const waiting = after.db.views.filter((view) => view.id.startsWith('waiting:'))
  check(
    'the unknown route waits',
    waiting.length === 7 &&
      waiting.every((view) => view.body.environmentId === null && view.body.route === 'tailnet:pair-build-box'),
    `${waiting.length} waiting views`,
  )
  const shared = [...recordsOf].filter(([, ids]) => ids.length > 1)
  check(
    'records of one chat are one view',
    shared.length === 1 && shared[0][1].length === 5 && viewByKey.has(shared[0][0]),
    shared.map(([key, ids]) => `${key} <- ${ids.length} records`).join('; '),
  )

  // Which record of several supplies the view (design 2.5): latest-focused window, then its active chat,
  // then the earlier place in the window, then the earlier record.
  const windows = copy.head.workspaceWindows
  const recordPosition = new Map(copy.chats.map((row) => [row.id, row.position]))
  const rank = (id) => {
    const window = windows.find((each) => each.workspaceIds.includes(id))
    return [
      -(window?.lastFocusedAt ?? -Infinity),
      window?.activeWorkspaceId === id ? 0 : 1,
      window ? window.workspaceIds.indexOf(id) : Infinity,
      recordPosition.get(id),
    ]
  }
  const compare = (a, b) => {
    const [left, right] = [rank(a), rank(b)]
    for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return left[i] - right[i]
    return 0
  }
  const kept = new Map([...recordsOf].map(([key, ids]) => [key, [...ids].sort(compare)[0]]))
  check(
    'the merged view is made from the record the rule picks',
    [...kept].every(([key, id]) => (viewByKey.get(key)?.fromRecord ?? id) === id),
    shared.map(([key]) => `${viewByKey.get(key)?.fromRecord} (rule: ${kept.get(key)})`).join('; '),
  )

  // Each view carries its record's arrangement, unchanged, and the older build's own layout.
  const copyBody = new Map(copy.chats.map((row) => [row.id, row.body]))
  const beforeLayout = new Map(before.snapshot.state.workspaces.map((record) => [record.id, record.layoutModel]))
  const badViews = []
  const notAsBefore = []
  for (const [key, view] of viewByKey) {
    const id = view.fromRecord
    const body = copyBody.get(id)
    const ok =
      body &&
      isDeepStrictEqual(view.layoutModel, body.layoutModel) &&
      isDeepStrictEqual(view.paneState, body.paneState) &&
      isDeepStrictEqual(view.moduleState, body.moduleState) &&
      view.layoutEditedAt === (body.fieldEditedAt?.layoutModel ?? 0) &&
      view.chatId === (body.remoteOrigin ? remoteChatId(body.remoteOrigin) : id)
    if (!ok) badViews.push(key)
    if (!isDeepStrictEqual(view.layoutModel, beforeLayout.get(id))) notAsBefore.push(id)
  }
  check(
    'each view carries its record layout, panes and modules',
    badViews.length === 0,
    badViews.slice(0, 5).join(', '),
  )
  check(
    "view layouts equal the older build's snapshot layouts",
    notAsBefore.length === 0,
    `${viewByKey.size - notAsBefore.length} equal${notAsBefore.length ? `; differ: ${notAsBefore.slice(0, 5).join(', ')}` : ''}`,
  )

  // Records: the arrangement is gone, everything else kept, session ids above all.
  const stillArranged = after.db.chats.filter(
    (row) => ARRANGEMENT.some((key) => key in row.body) || 'layoutModel' in (row.body.fieldEditedAt ?? {}),
  )
  check('records lost their arrangement fields', stillArranged.length === 0, `${stillArranged.length} still carry one`)
  const lostSessions = after.db.chats.filter(
    (row) =>
      !isDeepStrictEqual(sessions(row.body), sessions(copyBody.get(row.id) ?? {})) ||
      !isDeepStrictEqual(row.body.remoteOrigin, copyBody.get(row.id)?.remoteOrigin),
  )
  const withSession = after.db.chats.filter(
    (row) => sessions(row.body).some(([, cli]) => cli) || row.body.remoteOrigin?.sessionId,
  ).length
  check(
    'every record keeps its session ids and origin',
    lostSessions.length === 0 && after.db.chats.length === copy.chats.length,
    `${withSession} of ${after.db.chats.length} records carry a session id; ${lostSessions.length} changed`,
  )
  const changed = after.db.chats
    .map((row) => {
      const was = copyBody.get(row.id)
      const keys = differences(
        without(row.body, ['fieldEditedAt']),
        without(was ?? {}, [...ARRANGEMENT, 'fieldEditedAt']),
      )
      return keys.length ? `${row.body.name}: ${keys.join(' ')}` : null
    })
    .filter(Boolean)
  check(
    'records keep every other field (the running app may touch a visited chat)',
    changed.length <= 3,
    changed.length ? changed.slice(0, 5).join('; ') : 'all equal',
  )

  // Windows: each lists its chats' views in order, the duplicates' other entries dropped.
  const held = new Set()
  const expected = windows.map((window) => {
    const chats = []
    for (const id of window.workspaceIds) {
      const key = keyOf.get(id)
      if (!key || kept.get(key) !== id || held.has(key)) continue
      held.add(key)
      chats.push(key)
    }
    const active = keyOf.get(window.activeWorkspaceId)
    return { id: window.id, chats, activeChat: chats.includes(active) ? active : (chats[0] ?? null) }
  })
  const actual = (list) => list.map((window) => ({ id: window.id, chats: window.chats, activeChat: window.activeChat }))
  check(
    'windows hold the same chats, in order, with the same active chat (rule 2.5 for duplicates)',
    isDeepStrictEqual(actual(after.db.head.workspaceWindows), expected),
    expected
      .map(
        (window) =>
          `${window.id.slice(0, 14)}: ${window.chats.length} chats, active #${window.chats.indexOf(window.activeChat)}`,
      )
      .join('; '),
  )
  check(
    'the windows read the same from the registry snapshot',
    isDeepStrictEqual(actual(after.snapshot.state.workspaceWindows), expected) &&
      after.snapshot.state.chatViews.length === viewByKey.size,
  )
  const placement = (list) =>
    list.map((window) => [window.id, window.kind, JSON.stringify(window.bounds), window.isMaximized])
  check(
    'window placement kept (kind, bounds)',
    isDeepStrictEqual(placement(after.db.head.workspaceWindows), placement(copy.head.workspaceWindows)),
  )
  check(
    "the registry's active chat",
    after.db.head.activeChat === keyOf.get(copy.head.activeWorkspaceId),
    after.db.head.activeChat,
  )

  // What each window shows.
  // A row says when it last ran and whether its agents run now; neither is the upgrade's.
  const shown = (summary) => ({
    rows: summary.rows.map((row) => row.replace(/ \(agents resident\)$/u, '').replace(/^.*?(Chat \d+)$/u, '$1')),
    tabsets: summary.tabsets.map((tabs) => tabs.map((tab) => tab.replace(/\d+[smhd]$/u, ''))),
  })
  for (const [id, summary] of Object.entries(before.windows)) {
    const now = after.windows[id]
    const diff = now ? differences(shown(summary), shown(now)) : ['(window missing)']
    check(
      `window ${id.slice(0, 14)} shows the same chat list and tabs`,
      diff.length === 0,
      diff.length
        ? `${diff.join(' ')}: before ${JSON.stringify(shown(summary).tabsets)}, after ${JSON.stringify(now && shown(now).tabsets)}`
        : `${summary.rows.length} rows`,
    )
  }
}

function same(leftFile, rightFile) {
  const left = read(leftFile)
  const right = read(rightFile)
  const dump = (state) => state.db
  for (const part of ['migrations', 'head', 'chats', 'views', 'imports']) {
    const diff = differences(dump(left)[part], dump(right)[part], VOLATILE)
    check(`${part} unchanged`, diff.length === 0, diff.length ? diff.slice(0, 8).join(' ') : '')
  }
  check('format unchanged', left.files.format?.format === right.files.format?.format, `${right.files.format?.format}`)
}

const [command, a, b] = process.argv.slice(2)
if (command === 'views' && a && b) views(a, b)
else if (command === 'same' && a && b) same(a, b)
else {
  console.error('usage: check.mjs views <before.json> <after.json> | same <a.json> <b.json>')
  process.exit(2)
}
if (failed) {
  console.log(`${failed} check(s) failed`)
  process.exitCode = 1
}
