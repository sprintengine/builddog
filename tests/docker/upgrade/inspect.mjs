#!/usr/bin/env node
// What a running desktop of the harness holds, as one JSON file, for the
// true upgrade test (tests/docker/upgrade/README.md): the data folder's
// format and kept copy, its database (records, registry, views), each
// window's registry snapshot and environment list as the window reads them,
// a summary of what each window shows, and the processes running (a
// terminal agent's command line carries its session id).
//
//   node tests/docker/upgrade/inspect.mjs <stack> <out.json>
//
// Needs `npm ci` (playwright-core). Reads only: nothing in the app or its
// data is changed.

import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-core')

const PROFILE = '/data/profile'

function exec(container, script) {
  return execFileSync('docker', ['exec', '-u', 'tester', container, 'sh', '-c', script], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
}

const readJson = (container, file) => {
  const text = exec(container, `cat ${PROFILE}/${file} 2>/dev/null || true`)
  return text.trim() ? JSON.parse(text) : null
}

/** A database's records, registry and views (the live one, read beside the running app, or a kept copy). */
function databaseDump(container, file = 'studio.sqlite') {
  const script = `
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync('${PROFILE}/${file}', { readOnly: true })
    const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((row) => row.name))
    const rows = (sql) => db.prepare(sql).all().map((row) => ({ ...row }))
    process.stdout.write(JSON.stringify({
      migrations: rows('SELECT id, name FROM schema_migrations ORDER BY id'),
      imports: rows('SELECT source, records, skipped FROM imports ORDER BY source'),
      head: JSON.parse(db.prepare('SELECT body FROM chat_registry WHERE id = 1').get().body),
      chats: rows('SELECT id, position, body FROM chats ORDER BY position').map((row) => ({ ...row, body: JSON.parse(row.body) })),
      views: tables.has('chat_views')
        ? rows('SELECT id, position, body FROM chat_views ORDER BY position, id').map((row) => ({ ...row, body: JSON.parse(row.body) }))
        : null,
    }))
  `
  const out = execFileSync('docker', ['exec', '-u', 'tester', container, 'node', '--no-warnings', '-e', script], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
  return JSON.parse(out)
}

/** One request on the window's own Studio connection, with a ticket of its own. */
async function studioRequest(page, method, params) {
  return page.evaluate(
    async ({ method, params }) => {
      const { url, token } = await window.api.studioWindowTicket()
      const socket = new WebSocket(url)
      const frames = []
      let wake = () => {}
      // A large frame comes in chunks: `{ t: 'chunk', frameId, index, total, json }`.
      const chunks = new Map()
      socket.onmessage = (event) => {
        const frame = JSON.parse(event.data)
        if (frame.t !== 'chunk') frames.push(frame)
        else {
          const parts = chunks.get(frame.frameId) ?? []
          parts[frame.index] = frame.json
          chunks.set(frame.frameId, parts)
          if (parts.filter((part) => part !== undefined).length === frame.total) {
            chunks.delete(frame.frameId)
            frames.push(JSON.parse(parts.join('')))
          }
        }
        wake()
      }
      const next = async (match) => {
        for (;;) {
          const found = frames.find(match)
          if (found) return found
          await new Promise((done, fail) => {
            wake = done
            setTimeout(() => fail(new Error(`no answer to ${method}`)), 30_000)
          })
        }
      }
      await new Promise((done, fail) => {
        socket.onopen = done
        socket.onerror = () => fail(new Error('the window could not reach its Studio'))
      })
      socket.send(
        JSON.stringify({
          t: 'hello',
          protocolVersion: 1,
          minProtocolVersion: 1,
          client: { name: 'upgrade check', instanceId: crypto.randomUUID() },
          auth: { token },
        }),
      )
      await next((frame) => frame.t === 'welcome')
      socket.send(JSON.stringify({ t: 'req', id: 'r1', method, params }))
      const reply = await next((frame) => frame.t === 'res' && frame.id === 'r1')
      socket.close()
      if (!reply.ok) throw new Error(`${method}: ${JSON.stringify(reply.error)}`)
      return reply.result
    },
    { method, params },
  )
}

/** What the window shows: its panes' tabs (the selected one starred) and its chat list. */
function domSummary(page) {
  return page.evaluate(() => {
    const text = (element) => element.textContent.trim()
    // Visible ones only: a chat visited earlier keeps its panes mounted, hidden.
    const visible = (element) => element.getBoundingClientRect().width > 0
    const tabsets = [...document.querySelectorAll('.flexlayout__tabset')]
      .filter(visible)
      .map((tabset) =>
        [...tabset.querySelectorAll('.flexlayout__tab_button')].map(
          (button) => `${button.className.includes('--selected') ? '*' : ''}${text(button)}`,
        ),
      )
    const rows = [...document.querySelectorAll('[role="treeitem"][data-workspace-id]')]
    return {
      tabsets,
      rows: rows.map(text),
      selectedRows: rows.filter((row) => row.getAttribute('aria-selected') === 'true').map(text),
      composers: [...document.querySelectorAll('.cm-content')].map(text),
    }
  })
}

async function main() {
  const [stack, out] = process.argv.slice(2)
  if (!stack || !out) throw new Error('usage: inspect.mjs <stack> <out.json>')
  const ls = execFileSync('node', [new URL('../studio-docker.mjs', import.meta.url).pathname, 'ls'], {
    encoding: 'utf8',
  })
  const info = ls
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find((each) => each.stack === stack)
  const desktop = info?.desktops[0]
  if (!desktop) throw new Error(`No desktop running in stack ${stack}.`)
  const container = desktop.container

  const state = {
    at: new Date().toISOString(),
    stack,
    image: execFileSync('docker', ['inspect', '-f', '{{.Config.Image}}', container], { encoding: 'utf8' }).trim(),
    files: {
      format: readJson(container, 'format.json'),
      copies: exec(container, `ls ${PROFILE}/database-copies 2>/dev/null || true`).split('\n').filter(Boolean),
      environments: readJson(container, 'environments.json'),
      ownEnvironmentId: readJson(container, 'studio-environment.json')?.id ?? null,
    },
    db: databaseDump(container),
    // The copy the last upgrade kept: the database as it was just before its first step.
    copy: null,
    processes: exec(container, 'ps -eo args')
      .split('\n')
      .filter((line) => line && !/electron|Xvfb|socat|app-entry|docker-init|^ps |^COMMAND|^sh -c/u.test(line)),
    windows: {},
    snapshot: null,
    environmentList: null,
  }

  const copy = state.files.copies.find((name) => name.endsWith('.sqlite'))
  if (copy) state.copy = { name: copy, ...databaseDump(container, `database-copies/${copy}`) }

  const browser = await chromium.connectOverCDP(desktop.cdp)
  try {
    const seen = new Set()
    for (const page of browser.contexts().flatMap((context) => context.pages())) {
      const windowId = new URL(page.url()).searchParams.get('windowId')
      if (!windowId || seen.has(windowId)) continue
      seen.add(windowId)
      state.windows[windowId] = await domSummary(page)
      if (windowId === 'primary') {
        state.snapshot = await studioRequest(page, 'workspaceSync.snapshot', {})
        state.environmentList = await page.evaluate(() => window.api.environmentsList())
      }
    }
  } finally {
    await browser.close()
  }
  writeFileSync(out, `${JSON.stringify(state, null, 1)}\n`)
  const views = state.db.views ? `, ${state.db.views.length} views` : ''
  console.log(
    `${stack} (${state.image}): format ${state.files.format?.format}, ${state.db.chats.length} records${views}, windows ${Object.keys(state.windows).join(' ')}`,
  )
}

main().catch((error) => {
  console.error(`inspect: ${error.message}`)
  process.exitCode = 1
})
