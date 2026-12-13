#!/usr/bin/env node
// Chat locality gate: no chat code asks what kind of machine a chat is on.
//
// Under src/renderer/src/components/panels/ and the embed, a chat view never
// asks whether its chat is "local" or "remote". A chat names its environment
// (`transport.environment`), what it may do is negotiated from its server
// (`transport.capabilities`), and what the window's shell reaches of its disk
// is asked of `useShellReach`. Fails on:
//   - a transport's `.kind`, or a `kind: 'local' | 'remote'` union;
//   - `.kind === 'remote'` / `!== 'remote'` and `kind: 'remote'`;
//   - `.kind === 'local'` / `!== 'local'`;
//   - `isLocal…` / `isRemote…` names;
//   - a transport's `machineName`, `remoteExtensions`, `commandsFolder` or
//     `environmentId`, read or picked.
//
// No record names another machine: every chat record is this computer's
// own, and another machine's chat is held by its address. Across the
// renderer's chat code (panels/, the embed, workspace/, palette/, settings/,
// hooks/, store/, utils/ and studio/) it fails on:
//   - `remoteOrigin`, a record standing for a paired desktop's chat;
//   - a record's `environment` (`Pick<Workspace, 'environment'>`,
//     `workspace.environment`, `environment: { kind: 'ssh' }`, a destructured
//     `{ environment } = record` or `= ….find(…)`), a record standing for an SSH
//     machine's or a WSL distribution's chat. A transport's environment
//     (`const { environment } = transport`) is its address, not a record's.
//
// Outside studio/, where a route is turned into a connection, it fails on:
//   - `pairedConnectionOf(…)` and `meshConnectionIdOfEnvironmentRoute(…)`;
//   - a route-kind test (`route.kind === 'ssh'`, `parseEnvironmentRoute(…).kind`,
//     `.kind === 'wsl' | 'ssh' | 'tailnet'`, `case 'ssh':`).
//
// Under panels/, the embed, workspace/, palette/, settings/ and hooks/ it fails
// on a record's `hostId` read (`workspace.hostId`, `….find(…)?.hostId`,
// `workspaceHostIdOf(…)`, `wslRouteOfMachine(…)`, a destructured
// `{ hostId } = record` or `= ….find(…)`). `hostId` says only where this computer runs a chat's
// terminals, git or agents, never which machine the chat belongs to; each
// read that is about that says so on its line.
//
// A reviewed exception says why on its line (`chat-locality-allow: <reason>`).
// Tests are scanned too: a test that builds a record of another machine's
// chat tests a path that no longer exists. Exit 1 with `file:line: rule`
// findings, 0 otherwise.
//
// `--root <dir>` scans that tree instead of this checkout (the guard's own
// probes, scripts/testing/chat-locality-guard-probes.mjs).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const rootFlag = process.argv.indexOf('--root')
const root = rootFlag !== -1 ? process.argv[rootFlag + 1] : process.cwd()

const R = 'src/renderer/src'
const PANELS = [`${R}/components/panels`, `${R}/web/embed`]
const CHAT_UI = [`${R}/components/workspace`, `${R}/components/palette`, `${R}/components/settings`, `${R}/hooks`]
const STATE = [`${R}/store`, `${R}/utils`]
const STUDIO = [`${R}/studio`]

const PANEL_RULES = [
  [
    'transport-kind',
    /\b\w*[tT]ransport\??\.kind\b/,
    "a chat's transport has no kind: read its environment or its capabilities",
  ],
  [
    'local-remote',
    /'local'\s*\|\s*'remote'|'remote'\s*\|\s*'local'/,
    'no local/remote kind: a chat names its environment',
  ],
  ['remote-kind', /\.kind\s*[!=]==?\s*'remote'|\bkind:\s*'remote'/, "no 'remote' kind: a chat names its environment"],
  ['local-kind', /\.kind\s*[!=]==?\s*'local'/, "no 'local' kind: ask useShellReach or the chat's environment"],
  ['is-local', /\bis(Local|Remote)[A-Z_]?\w*\b/, 'no isLocal/isRemote: ask useShellReach or the capabilities'],
  [
    'transport-identity',
    /\b\w*[tT]ransport\??\.(machineName|remoteExtensions|commandsFolder|environmentId)\b/,
    "the transport's identity is its environment (`transport.environment`)",
  ],
  [
    'transport-identity',
    /Pick<\s*ConversationTransport\s*,[^>]*'(kind|machineName|remoteExtensions|commandsFolder|environmentId)'/,
    "the transport's identity is its environment (`environment`)",
  ],
]

const RETIRED_RECORD_RULES = [
  ['remote-origin', /\bremoteOrigin\b/, "no record stands for a paired desktop's chat: hold it by its address"],
  [
    'record-environment',
    /Pick<\s*Workspace\s*,[^>]*'environment'|\b(workspace|record|ws|w|copy|activeWorkspace|existing)\??\.environment\b|\benvironment:\s*\{\s*kind:\s*'(ssh|wsl)'|\{[^}]*\benvironment\b[^}]*\}\s*=\s*(?:workspace|record|ws|w|copy|activeWorkspace|existing|chat)\b|\{[^}]*\benvironment\b[^}]*\}\s*=\s*[^;]*\.find\(/,
    "no record names another machine's chat (`environment`): hold it by its address",
  ],
]

const ROUTE_RULES = [
  [
    'route-connection',
    /\b(pairedConnectionOf|meshConnectionIdOfEnvironmentRoute)\s*\(/,
    'a route becomes a connection in studio/, not in chat code',
  ],
  [
    'route-kind',
    /\b(route|parsed)\??\.kind\s*[!=]==?\s*'(local|ssh|wsl|tailnet)'|parseEnvironmentRoute\([^)]*\)\??\.kind\b|\.kind\s*[!=]==?\s*'(ssh|wsl|tailnet)'|\bcase\s+'(ssh|wsl|tailnet)'\s*:/,
    'chat code does not ask what kind of machine a route reaches',
  ],
]

const HOST_ID_RULES = [
  [
    'host-id',
    /\b(workspace|record|ws|w|activeWorkspace|existing|chat)\??\.hostId\b|\)\??\.hostId\b|\bworkspaceHostIdOf\s*\(|\bwslRouteOfMachine\s*\(|\{[^}]*\bhostId\b[^}]*\}\s*=\s*(?:workspace|record|ws|w|copy|activeWorkspace|existing|chat)\b|\{[^}]*\bhostId\b[^}]*\}\s*=\s*[^;]*\.find\(/,
    "a record's hostId says where this computer runs its terminals, never where the chat lives",
  ],
]

const SCOPES = [
  { dirs: PANELS, rules: [...PANEL_RULES, ...RETIRED_RECORD_RULES, ...ROUTE_RULES, ...HOST_ID_RULES] },
  { dirs: CHAT_UI, rules: [...RETIRED_RECORD_RULES, ...ROUTE_RULES, ...HOST_ID_RULES] },
  { dirs: STATE, rules: [...RETIRED_RECORD_RULES, ...ROUTE_RULES] },
  { dirs: STUDIO, rules: RETIRED_RECORD_RULES },
]

// Settings ▸ Machines lists machines, not chats, by the route that reaches
// each, and the shared places by their kind; a machine's mark is drawn from
// its route. None of them asks where a chat is, so none is held to the
// route-kind rule (a test of any of them with it).
const ROUTE_KIND_FILES = new Set([
  `${R}/components/settings/MachinesSettingsTab.tsx`,
  `${R}/components/settings/LearnedPlaces.tsx`,
  `${R}/hooks/useMachineIdentity.ts`,
])

function* walk(dir) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) yield* walk(full)
    else if (/\.tsx?$/.test(entry)) yield full
  }
}

const violations = []
let scanned = 0
for (const scope of SCOPES) {
  for (const dir of scope.dirs) {
    for (const file of walk(join(root, dir))) {
      scanned += 1
      const path = relative(root, file).split(sep).join('/')
      // A test reads what the file it tests reads.
      const subject = path.replace(/(\.[\w-]+)?\.test(\.tsx?)$/, '$2')
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          // A reviewed exception says why on its line.
          if (/chat-locality-allow:\s*\S/.test(line)) return
          for (const [rule, pattern, message] of scope.rules) {
            if (!pattern.test(line)) continue
            if (rule === 'route-kind' && ROUTE_KIND_FILES.has(subject)) continue
            violations.push(`${path}:${index + 1}: [${rule}] ${message}`)
          }
        })
    }
  }
}

if (violations.length > 0) {
  console.error('Chat locality gate failed:')
  for (const violation of violations) console.error(`  ${violation}`)
  process.exit(1)
}
console.log(`lint-chat-locality: ok (${scanned} files across the renderer's chat code; 0 violations)`)
