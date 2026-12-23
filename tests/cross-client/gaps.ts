import type { ClientId } from './client'

// What each client is held to, and what it cannot do yet.
//
// Every row of the matrix runs. A row that fails and is listed here is a known
// gap: the gate says so and passes. A row that fails and is not listed fails
// the gate. A listed row that passes fails it too ("remove it from the
// list"), so this list only ever shrinks: the cut-over that closes a gap
// deletes its line in the same change.

export const SCENARIOS = [
  'create',
  'stream',
  'upload',
  'approval',
  'subagent',
  'schedule',
  'resume',
  'restart',
  'isolation',
  'launch',
  'machine',
  'carried',
  'list',
  'open',
  'discover',
  'extension',
  'switch',
  'merged',
  'panel',
  'frame',
  'action',
  'worker',
  'away',
  'refusal',
  'sync',
  'conflict',
  'deletion',
  'global',
  'pickup',
] as const
export type ScenarioId = (typeof SCENARIOS)[number]

export const SCENARIO_WORDS: Record<ScenarioId, string> = {
  create: 'start a chat on the fake provider; the others follow it',
  stream: 'send a turn; every client sees it streamed and waiting on its approval',
  upload: 'send a message with a picture; every client sees it',
  approval: "answer the approval another client's turn raised; every client sees the turn end",
  subagent: 'message a running sub-agent; every client sees the words',
  schedule: 'schedule a send; the clients that list them see it, and it survives a restart',
  resume: 'drop mid-turn, miss events, come back by cursor: no gap, no duplicate, no reset',
  restart:
    'the server is killed and started again; the client comes back by itself and by its cursor (no gap, no duplicate, no reset) and goes on',
  isolation: 'held to its one chat, reading: every other ask is refused',
  launch:
    "a terminal agent's MCP bridge reaches the machine's gateway, proven by the launch token the desktop told it; revoked, it proves nothing",
  machine:
    'git, the home, CLI detection and a git-directory watch by the environment methods, and the files the window reads there',
  carried:
    'the phone and a paired desktop, as the owner’s own, are carried to it through the desktop that runs it, as the owner’s own there; a guest is refused, and no method lists it',
  list: 'a chat is listed at its address with what its row draws; a star and a settle asked by one client read back in every list',
  open: 'a chat is opened by its link: the client finds the BuildDog the link names, the chat in its list, and reads it',
  discover:
    'the CLIs it runs, a project’s checkout and what a chat there can use are answered by BuildDog on the machine, to a window and to an agent there',
  extension:
    'the gate’s extension is installed from a folder on the machine, approved and switched on as Settings does it, and its worker runs there; on another machine the window also draws its panel and presses it, and the worker there answers',
  switch:
    'the window switches the extension off and on again there: off, the machine lists it so and the open panel says that it was switched off; on, the panel is drawn again with what the worker kept',
  merged:
    'the desktop and the other machine both have the extension: the window shows one door for it, with both machines’ items and their counts added up, and a press on the other machine’s item is answered there alone',
  panel:
    'the extension’s surface panel is listed and drawn by the client’s own session, with the same content as the desktop window draws',
  frame:
    'the extension’s door is built as a frame on the client’s own connection, a call through the frame reaches the worker as that client, and the worker’s push reaches the client',
  action: 'a press in the panel is answered by the extension’s worker; every client sees the result',
  worker:
    'the extension’s worker is killed; the client says that the panel stopped, then draws it again from a new snapshot with what the worker kept',
  away: 'cut off from its desktop with a panel open, it says so; once the desktop answers again, a press there is answered',
  refusal:
    'a press that the worker refuses, a panel written for a newer catalogue and a press by a pairing that may only read are each refused in a sentence, a panel written for an older catalogue is drawn, and the client goes on',
  sync: 'one of two paired desktops is chosen as the home machine: Claude Code’s instructions, a skill, its settings and its MCP servers reach the other, which keeps what they replaced in its backup folder, what only the other has reaches the home machine, and no login moves (each of these legs also checks that the global ~/.claude is unchanged and that both desktops say nothing waits)',
  conflict:
    'of two edits made apart, the home machine’s stands, and the other desktop keeps its own in its backup folder',
  deletion: 'a skill deleted on one desktop is deleted on the home machine, and a later sync does not bring it back',
  global: 'a desktop whose agents use the global setup takes no setup files, and catches up once it is back',
  pickup:
    'an edit is read when a chat starts on that desktop, with Settings closed there, and reaches the home machine',
}

/** Which rows each client is held to. A read-only embed is not asked to write. */
export const ROWS: Record<ClientId, readonly ScenarioId[]> = {
  desktop: [
    'create',
    'stream',
    'upload',
    'approval',
    'subagent',
    'schedule',
    'resume',
    'restart',
    'list',
    'open',
    'extension',
    'panel',
    'frame',
    'action',
    'worker',
    'refusal',
  ],
  peer: [
    'create',
    'stream',
    'upload',
    'approval',
    'subagent',
    'schedule',
    'resume',
    'restart',
    'list',
    'open',
    'panel',
    'frame',
    'action',
    'worker',
    'refusal',
    'sync',
    'conflict',
    'deletion',
    'global',
    'pickup',
  ],
  phone: [
    'create',
    'stream',
    'upload',
    'approval',
    'subagent',
    'schedule',
    'resume',
    'restart',
    'list',
    'open',
    'panel',
    'action',
    'worker',
    'away',
    'refusal',
  ],
  embed: ['stream', 'resume', 'restart', 'isolation'],
  ssh: [
    'create',
    'stream',
    'upload',
    'approval',
    'subagent',
    'schedule',
    'resume',
    'restart',
    'list',
    'open',
    'discover',
    'extension',
    'switch',
  ],
  wsl: [
    'create',
    'stream',
    'approval',
    'schedule',
    'restart',
    'launch',
    'machine',
    'carried',
    'list',
    'open',
    'discover',
    'extension',
    'switch',
    'merged',
  ],
}

/** `expect`: what the row's failure says today; failing for any other reason is a failure. */
export type KnownGap = { reason: string; closedBy: string; expect: RegExp }

export const KNOWN_GAPS: Partial<Record<`${ClientId}:${ScenarioId}`, KnownGap>> = {
  'peer:create': {
    reason:
      'a paired desktop’s window starts a chat by naming a CLI (conversation.create on the BuildDog protocol, /tailnet/v1/studio), and the fake provider has none; the request is sent and must be refused as it is today',
    closedBy: 'a contract that starts a chat by provider as well as by CLI, or a fake CLI runtime in the gate',
    // Paired the standard way, the peer is the owner's own and is told a refusal in the window's words.
    expect: /can(?:not|’t) run as a chat/u,
  },
  'phone:create': {
    reason:
      'the phone starts a chat by naming a CLI (conversation.create on the BuildDog protocol, /tailnet/v1/studio), and the fake provider has none; the request is sent and must be refused as it is today',
    closedBy: 'a contract that starts a chat by provider as well as by CLI, or a fake CLI runtime in the gate',
    expect: /can(?:not|’t) run as a chat/u,
  },
}

/** What the gate cannot run on a hosted runner, and how a person checks it by hand. */
export const NOT_RUN = [
  {
    what: 'WSL itself (the wsl row stands `sh` in for wsl.exe)',
    why: 'WSL 2 does not run on the hosted Windows runners (no nested virtualization)',
    manual:
      'On a Windows PC with a WSL 2 distribution: build the app (npm run dist:win), start a chat in the distribution, send a turn, answer its approval, open a terminal agent there, then quit and reopen the app and send again.',
  },
] as const
