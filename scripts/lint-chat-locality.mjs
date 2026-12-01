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
// Under components/workspace/, palette/, settings/ and hooks/, no record
// names another machine: every chat record is this computer's own, and
// another machine's chat is held by its address. Fails on:
//   - `remoteOrigin`, a record standing for a paired desktop's chat;
//   - a record's `environment`, a record standing for an SSH machine's or a
//     WSL distribution's chat;
//   - `pairedConnectionOf` and `meshConnectionIdOfEnvironmentRoute`, which
//     belong to studio/, where a route is turned into a connection;
//   - a route-kind test (`route.kind === 'ssh'`, `parseEnvironmentRoute(…).kind`);
//   - a record's `hostId` read anywhere but the files below that read it for
//     where this computer runs the chat's terminals, git or agents. `hostId`
//     never says which machine a chat belongs to.
//
// A reviewed exception says why on its line (`chat-locality-allow: <reason>`).
// Tests are scanned too: a test that builds a record of another machine's
// chat tests a path that no longer exists. Exit 1 with file:line findings, 0
// otherwise.
//
// `--root <dir>` scans that tree instead of this checkout (the guard's own
// probes, scripts/testing/chat-locality-guard-probes.mjs).

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const rootFlag = process.argv.indexOf('--root')
const root = rootFlag !== -1 ? process.argv[rootFlag + 1] : process.cwd()

const PANEL_RULES = [
  [/\b\w*[tT]ransport\??\.kind\b/, "a chat's transport has no kind: read its environment or its capabilities"],
  [/'local'\s*\|\s*'remote'|'remote'\s*\|\s*'local'/, 'no local/remote kind: a chat names its environment'],
  [/\.kind\s*[!=]==?\s*'remote'|\bkind:\s*'remote'/, "no 'remote' kind: a chat names its environment"],
  [/\.kind\s*[!=]==?\s*'local'/, "no 'local' kind: ask useShellReach or the chat's environment"],
  [/\bis(Local|Remote)[A-Z_]?\w*\b/, 'no isLocal/isRemote: ask useShellReach or the capabilities'],
  [
    /\b\w*[tT]ransport\??\.(machineName|remoteExtensions|commandsFolder|environmentId)\b/,
    "the transport's identity is its environment (`transport.environment`)",
  ],
  [
    /Pick<\s*ConversationTransport\s*,[^>]*'(kind|machineName|remoteExtensions|commandsFolder|environmentId)'/,
    "the transport's identity is its environment (`environment`)",
  ],
]

const HOST_ID = 'hostId'

const RECORD_RULES = [
  [/\bremoteOrigin\b/, "no record stands for a paired desktop's chat: hold it by its address"],
  [
    /Pick<\s*Workspace\s*,[^>]*'environment'|\b(workspace|record|ws|w|copy|activeWorkspace|existing)\??\.environment\b|\benvironment:\s*\{\s*kind:\s*'(ssh|wsl)'/,
    "no record names another machine's chat (`environment`): hold it by its address",
  ],
  [
    /\b(pairedConnectionOf|meshConnectionIdOfEnvironmentRoute)\s*\(/,
    'a route becomes a connection in studio/, not in chat code',
  ],
  [
    /\b(route|parsed)\??\.kind\s*[!=]==?\s*'(local|ssh|wsl|tailnet)'|parseEnvironmentRoute\([^)]*\)\??\.kind\b/,
    'chat code does not ask what kind of machine a route reaches',
  ],
  [
    /\b(workspace|record|ws|w|activeWorkspace|existing|chat)\??\.hostId\b|\)\??\.hostId\b/,
    "a record's hostId says where this computer runs its terminals, never where the chat lives",
    HOST_ID,
  ],
]

// The files that read a record's `hostId` for where this computer runs the
// chat's terminals, git or agents, each with its reason. (The terminal
// itself, git's `gitHostIdForPath` and the runtime's refusal of chat agents,
// `conversation-backend.ts`, live outside these folders.)
const HOST_ID_READERS = new Map([
  ['src/renderer/src/components/palette/InstalledSkillsPanel.tsx', 'the skills its CLI reads where its terminals run'],
  ['src/renderer/src/components/workspace/WorkspaceLayout.tsx', 'the mark its terminal tabs wear'],
  [
    'src/renderer/src/components/workspace/WorkspaceManager.tsx',
    'New chat runs its terminals where the chat in front runs them',
  ],
  ['src/renderer/src/components/workspace/WorkspaceSidebar.tsx', "the row's mark of where its terminals run"],
  [
    'src/renderer/src/components/workspace/agentComposer/NewAgentPanel.tsx',
    'a file dropped on a chat whose terminals run in WSL is typed as its path',
  ],
  ['src/renderer/src/components/workspace/conversationPeekRow.ts', "where the chat's terminal agent runs, on its card"],
  ['src/renderer/src/components/workspace/manager/chatAgentsOffered.ts', 'no chat agent joins a WSL terminal chat'],
])

const SCOPES = [
  { dirs: ['src/renderer/src/components/panels', 'src/renderer/src/web/embed'], rules: PANEL_RULES },
  {
    dirs: [
      'src/renderer/src/components/workspace',
      'src/renderer/src/components/palette',
      'src/renderer/src/components/settings',
      'src/renderer/src/hooks',
    ],
    rules: RECORD_RULES,
  },
]

// Settings ▸ Machines lists machines, not chats, by the route that reaches
// each; a machine's mark is drawn from its route. Neither asks where a chat is.
const ROUTE_KIND_FILES = new Set([
  'src/renderer/src/components/settings/MachinesSettingsTab.tsx',
  'src/renderer/src/hooks/useMachineIdentity.ts',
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
          for (const [pattern, message, kind] of scope.rules) {
            if (!pattern.test(line)) continue
            if (kind === HOST_ID && HOST_ID_READERS.has(subject)) continue
            if (message.startsWith('chat code does not ask') && ROUTE_KIND_FILES.has(subject)) continue
            violations.push(`${path}:${index + 1}: ${message}`)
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
console.log(
  `lint-chat-locality: ok (${scanned} files under panels/, web/embed, workspace/, palette/, settings/ and hooks/; 0 violations)`,
)
