# Dog bots

Status: owner's design of 2026-12-23. Where the code and this file disagree,
fix one of them in the same change.

## What it is

A person makes a few agents that stay. Each has a name, a face that the person
builds, a painting behind its chat, one chat that never ends, notes that it
keeps for itself, and routines that wake it. They work on a computer of their
own: one container that they all share, with a browser that the person can watch
and take control of. They are for looking after things, such as invoices, a
price or a set of websites. Work in a project is done by ordinary chats, and an
agent may hand work to those when the person allows it (see "Other chats").

People call them **Dog bots**, and one of them a dog bot (owner's ruling of
2026-12-24). They were called Agents before, a word that also means Claude Code,
Codex and the rest. In code the feature is `residents` and one of them is a
`resident`. This file also calls them the agents.

## What the owner decided

- All the agents share one container (2026-12-23). A container for each was
  recommended, since it keeps their logins apart. The owner chose one, because
  a person then signs in to a website once and the machine holds one browser.
- An agent's face shows whether it is working.
- The phone has the whole feature.
- The feature has a switch, and a managed policy can turn it off.
- Each agent has its own painting.
- The desktop keeps the keys for web APIs that a person gives an agent, and
  makes the requests with them (2026-12-24, see "Keys").
- They work with all of the person's agents, on all of their machines, behind a
  switch that is off at first (2026-12-24,
  `docs/decisions/0005-dog-bots-work-with-other-chats.md`).
- New ones live on the home machine, and every one is in one list (2026-12-24,
  `docs/decisions/0004-new-dog-bots-live-on-the-home-machine.md`).

Decided while building, for the owner to overrule:

- It is off until it is turned on.
- The agents' container has its own logins volume, apart from the one that
  chat containers share. An agent that reads the open web therefore cannot
  read the person's GitHub login. The cost is one more sign-in to the AI
  provider.
- Agents run without approval cards, held to the policy's cap. Their
  instructions tell them to ask before they buy, send, publish or delete.

## Which computer they live on

A new one is made on the home machine that the person chose
(`docs/design/home-machine.md`). While none is chosen it is made on the
window's own desktop, or on the desktop that the phone is looking at. The
client works this out and asks that desktop: `residentHomeOf` in the window,
and `newResidentPlace` on the phone. The window reads the choice from its own
desktop. The phone reads it from every desktop that it is paired with and takes
the later one, so it knows the home machine while any of them answers.

When none can be made, the list has no button to make one, and says why in one
sentence: the home machine can't be reached, its organization doesn't allow
them, or its BuildDog is too old. Where they are only turned off, the window's
button leads to a page that opens Settings, and the phone says where to turn
them on. A maker that is already open stays open when the connection drops, so
that nothing typed is lost. When another home machine is chosen meanwhile, the
open maker makes it there, or says why it can't.

One that lives on another desktop stays there and keeps working. Nothing is
moved, and choosing another home machine moves nothing either.

## Turning it on and off

`AgentLaunchSettings.residents` is `{ enabled, model, workWithChats }`, kept by the desktop's
server and never sent to another machine (`machine` in `person-settings.ts`).
Null reads as off. The switch is in Settings, on a page of its own. That page
sets the home machine's switch, over the window's connection to it
(`launchSettings.update`, an owner's), because that is the one that a new agent
needs. A desktop where the person ever used its own switch shows that one too,
below, so that the agents that live there can still be turned off. The model
and "Delete computer" go with the switch that they are under.

The policy key is `limits.longLivedAgents.enabled`. Agents are also off where
`limits.containers.enabled` is false. Where `limits.browser.enabled` is false
they run without a browser.

Off means off everywhere: no glyph on the rail or the phone, every
`residents.*` method but `residents.list` refused in words, no routine fires,
and the container is stopped. Nothing is deleted, so turning it on again
brings every agent back.

## Where things live

| Thing                                          | Where                                                  |
| ---------------------------------------------- | ------------------------------------------------------ |
| The agent's record: name, face, painting, chat | the desktop's server, `residents.json` in its data dir |
| Its routines and when they last ran            | the desktop's server, in the same file                 |
| Its chat and log                               | the server in the agents' container                    |
| The keys that it was given, sealed             | the desktop's server, in the same file                 |
| The chats that it needs a yes for              | the desktop's server, in the same file                 |
| Its folder and notes                           | `/home/node/agents/<id>/` in the container's home      |
| The browser's profile and its logins           | `/home/node/browser/` in the container's home          |

The desktop keeps the records because the container sleeps, and a sleeping
agent must still be listed and its routines must still fire. This widens the
one exception in `AGENTS.md` for a record that names another server's chat: it
holds only for the container that this desktop made.

## The container

One for each desktop, on this computer's Docker. It is a saved machine as a
chat's container is (`SavedSshEnvironment.container`), marked
`residents: true`, and never listed as a machine, a place or a chat container.
A window still has its connection, and the mark is on that entry
(`chatContainer.residents`), so that no list of chats shows the agents' chats,
also when agents are off. `ResidentsComputer`
(`src/main/environments/container/residents-computer.ts`) owns its life in the
app's main process. The desktop's server asks it through
`ResidentsComputerPort`, and starts it for the owner's phone.

- **Image.** A second recipe beside the chat containers': the same base, the
  libraries that Chrome needs, fonts, `agent-browser` and Chrome for Testing,
  both pinned and checked, then BuildDog's server. It is built at the place and
  never published, since Chrome is not ours to redistribute.
- **Run.** As a chat's container: every capability dropped,
  `no-new-privileges`, no folder of the host. It mounts its own home volume,
  its own logins volume (`builddog-logins-residents`) and the agent cache,
  read-only. Not the repository cache. The desktop's own agent setups and
  extensions are not carried into it.
- **Made** the first time that an agent is made or opened, with the steps said
  as a chat container's are. A making that failed keeps its record, and the next
  wake makes the container again on it.
- **Rest.** Stopped after 30 minutes in which no agent worked, no client
  watched a screen and nobody held control. A window or a phone that has the
  agents' chat open keeps it up too, and so does work that the server in it has
  still to do: a pull request that an agent watches, a scheduled run, a message
  kept to be sent, or a compaction that is due. Before it is stopped its server
  is asked to close Chrome (`computer.close`), because Chrome writes new
  cookies late: a login made moments before an abrupt stop was lost in the
  trial, and one before a clean close was kept.
- **Update.** When it starts and this build's image is another one, the
  container is made again from the new image on the same home and logins
  volumes. Files and logins stay. Programs that an agent installed outside its
  home go, and its instructions say so. One that is working is updated at a
  later wake, and one whose new image could not be built runs on as it was. A
  policy that changes whether there is a browser makes it again in the same way.
- **Delete the computer.** A client that shows a chat when the computer is
  deleted from elsewhere says so, with a button that starts again. It never
  opens the chat by itself, because that would make a new computer. A routine
  that comes due does make one, and starts a new chat on it. Settings says so
  before it deletes the computer.
- **Delete.** Deleting an agent removes its chat, folder and routines. The
  container and its volumes stay until the person presses "Delete the dog
  bots' computer" in Settings, which first says what goes.

## The browser

One Chrome runs in the container, headless, with one profile, so a login is
every agent's. Each agent has a tab of its own through `agent-browser`:
`AGENT_BROWSER_SESSION=<resident id>` and `AGENT_BROWSER_CDP`. A new session
must open its own tab before anything else. In the trial two sessions that did
not were put on the same tab.

Chrome's own sandbox needs a kernel feature that the container's settings
refuse, so it runs with `--no-sandbox` and the container is the wall around it.

- **The command.** `agent-browser` on the agent's PATH is a small script of
  ours, written to `~/.local/bin` when the server starts, that starts Chrome through the server, gives the agent its tab, and runs
  the real command. While the person has control it refuses, in words that tell
  the agent to wait. This keeps the two from fighting over the mouse. It is not
  a security wall. The command's own guide tells agents to name a session, so
  the script drops `--session` and every other flag and variable that chooses
  another browser or profile, and refuses `connect`.
- **Watching.** The server talks to Chrome's DevTools port on loopback, and
  sends JPEG frames to clients on the protocol. It shows the tab that
  `agent-browser` wrote down as the session's own. This has fewer parts than
  the session's own stream, which ends with the session. Only the newest frame is sent,
  one at a time, each after the client acknowledged the last, so a slow phone
  sees the present and not a backlog. Nothing is captured while nobody watches.
- **Control.** A client takes control, and its mouse, touch and keys go to the
  tab until it hands back. A window that the page opens meanwhile, as a sign-in
  does, becomes the agent's tab, and when it closes the page before it does. One client at a time. Control ends by itself when
  that client's connection closes.
- **Drop-down lists.** Headless Chrome draws the open list of a `<select>`
  outside the page, where no frame shows it. While a client has control the
  server gives the page a style, `appearance: base-select`, that has Chrome draw
  the list in the page. The style is taken away at hand back. A drop-down may
  look a little different meanwhile. Two kinds are not reached, so their lists
  stay out of sight: those in a frame of another site, and those in a shadow
  root.
- **Asking for help.** The agent calls `computer.ask_for_help` with a short
  reason, such as a sign-in. Its state becomes `needs-you` and the call waits
  until the person hands back, or for 30 minutes. Codex ends a tool call after 5
  minutes, and Claude Code after 30 in which the server is silent, so in the
  container both are told to allow 31. Agents on other CLIs keep their CLI's own
  limit. What is typed goes only to the page and is
  never logged.

The server is told what it is with variables. The container is started with
`BUILDDOG_RESIDENTS=1`, and with `BUILDDOG_RESIDENTS_BROWSER=0` where a policy
turned the browser off. The image sets `BUILDDOG_RESIDENTS_CHROME` to the path of Chrome when it is not on the PATH
as `chrome`, `google-chrome` or `chromium`.

## Routines

A routine belongs to one agent: a title, what to do, and a schedule (cron and
time zone, `src/shared/cron.ts`). When it is due the desktop starts the
container if it sleeps, and sends the instruction to the agent's one chat,
marked as from the routine. If the agent is working, it is queued behind that
turn. A time that passed while the computer was off runs once when it is back,
not once for each time missed. The agent makes and changes its own routines
with `routine.*` tools, which the desktop offers to the server in the container
over its owner connection. A person can pause, run now and delete one.

A project's agent has routines too (`project-agents.md`, section 5). When each is
due, how one run is recorded and the tools are one code for both
(`src/server/residents/routine-book.ts`, `routine-schedule.ts`,
`routine-tools.ts`).

The mark is the message's first line, `[Routine: <title>]`, because a client of
another server cannot set a message's origin. `residentRoutineMessage` writes it
and `readResidentRoutineMessage` reads it (`src/shared/residents.ts`). Times are
at least 5 minutes apart. Times that pass while a routine is paused, or while
the agents are turned off, are not made up. "Run now" is answered at once, and
how it went is the routine's last run, because the container may take minutes
to start. The last run says whether the instruction reached the agent's chat,
not how the agent's turn went: the message is always sent as a queued one, which
the server in the container holds and sends at once to a chat at rest.

The desktop tells its shell when an agent works, needs the person or rests, as
it does for a chat on an SSH machine. So one that needs the person raises the
same notification, and one that finishes raises none.

## Keys

An agent that needs a key for a web API asks for it with `key.ask`, and names
the https sites that the key is for. The person types it into a card at the foot
of the agent's chat, in a window, in a paired desktop's window or on the phone.
The client sends it straight to the desktop that keeps the agent
(`residents.key.save`). That desktop seals it with the operating system's own
protection (Electron's `safeStorage`) and keeps it with the agent's record. When
the agent calls `key.fetch`, the desktop makes the web request itself, only to
the sites that the card named, refuses redirects, and takes the key out of the
answer. The code is `src/server/residents/key-tools.ts`, on the same request
code as `secret.fetch`.

- **The key never enters the container**, neither when it is typed nor when it
  is used. Sealing it in there would protect nothing, because the agents' own
  user could read whatever opens it.
- **It is kept until the person removes it or deletes the agent.** It outlives a
  rest, an update and a deletion of the container, so a routine can use it weeks
  later. The agent's edit page lists the keys that it holds, with a button that
  removes each one.
- **The tools are the desktop's**, offered to the server in the container as the
  `routine.*` tools are. Which agent asks comes from the calling chat, which
  that server proves. That keeps one agent's keys apart from another's in the
  list. It is not a wall: the agents share one user, so one that was tricked
  could act in another's name.
- **A key that waits for the person** makes the agent `needs-you`, also while
  the container sleeps. The answer reaches the agent as its next message.
- **In the container, `secret.ask` keeps only its `file` kind**, and there is no
  `secret.fetch`. A file has to reach the container, because a command there
  reads it, so the agents can read it as well. The card says so, and the file
  goes after 24 hours at most. The instructions tell an agent to prefer a key. A
  client also does not draw a card for a site's key that the container asks for.
- **Where the desktop has no protected storage**, such as a Linux desktop with
  no keyring, `key.*` is not offered and `Resident.keys` is absent. `secret.ask`
  and `secret.fetch` then work in the container as in any chat: the value is in
  memory, for 24 hours at most.

## Other chats

An agent can work with the person's other agents: see the machines, projects and
chats, start a chat, write to one, read it, wait for it and stop its turn. The
desktop runs its own gateway tools for it and offers them to the server in the
container, as it does the `routine.*` tools. So an agent reaches exactly the
machines that the desktop reaches, and nothing that opens one is in the
container. The code is `src/server/residents/chat-tools.ts`.

- **What is offered** is a list there, by tool and by parameter: `machine.list`,
  `workspace.list`, `workspace.status`, `workspace.checkout`, `agent.status`, and
  `conversation.create`, `send`, `read`, `wait` and `interrupt`. A permission
  level, a container, skills and pictures by their path are not parameters of
  theirs. A test holds the list against the desktop's real tools.
- **The server in the container** serves none of `machine.*`, `workspace.*` and
  `conversation.*` itself, because its own would show only the container.
  `conversation.compact` stays, with which an agent compacts its own chat.
- **The switch** is `workWithChats`, in Settings under the agents' own, and the
  policy key is `limits.longLivedAgents.workWithChats`. Both are read at every
  call. While it is off the tools are still listed, and each refuses in words
  that tell the agent where the person can turn it on.
- **A chat that it starts** is always a new one. It runs at the level that the
  person chose for that CLI on this desktop, and below full access at most, also
  under the policy's cap. An agent that the person added by hand is refused, and
  so is a CLI that does not take that level (Cursor and Kimi Code take no
  Manual), because BuildDog cannot hold it below full access. The refusal names
  the CLIs that are installed on that machine and can be used. When no CLI is
  named, it is one that is installed there. A chat that is started or resumed
  under an agent's limit never falls back to its CLI's own configuration: the
  start fails.
- **A chat with full access** takes a message only with the person's yes, and so
  does one on Own settings, which runs on its CLI's own configuration and so may have
  full access. The card says which of the two it is. The
  chat's own server refuses the message, held to a limit as between any two
  chats. The desktop then asks the person, with a card at the foot of the
  agent's chat, as for a key. The card names the chat and its machine as the
  desktop knows them. The answer goes from the person's client to the desktop
  (`residents.chat.allow`, `residents.chat.forbid`), and reaches the agent as its
  next message. A yes is for that agent and that chat, is kept, and is taken back
  on the agent's edit page. A no holds for a day. An agent can wait for three
  answers at a time.
- **A message that waits** for a busy chat's turn to end keeps its limit, also
  over a restart. If the person raised the chat meanwhile, it does not run, and
  it stays in the chat's queue with the reason.
- **Another machine** takes these calls only when its BuildDog holds the same
  limits (`strict-caller-limit`). An older one has to be updated first.
- **What it writes** starts with a line that says which dog bot it is from. The
  first prompt of a chat ends with that line, because the chat is named from its
  first words.
- **The agents' own container** is no machine to work on, so one agent cannot
  write to another in this way.

## Protocol

Every client uses the BuildDog protocol, so a desktop window, a paired desktop,
a browser tab and the phone behave alike, as far as a browser tab reaches (see
"Left for later").

On the desktop's server, capability `residents`:

```ts
type ResidentLook = { colour: string; ears: string; head: string; eyes: string; snout: string }
type ResidentState = 'asleep' | 'idle' | 'working' | 'needs-you' | 'failed'
type Resident = {
  id: string
  name: string
  look: ResidentLook
  painting: string
  createdAt: number
  state: ResidentState
  /** The reason it gave, while it needs the person. */
  needs: string | null
  /** The start of its last message, for the list. */
  lastLine: string | null
  lastAt: number | null
  unread: boolean
  /** Null until its chat was first made. */
  chat: { environmentId: string; workspaceId: string; agentId: string } | null
  /** Never with a value. Absent from a desktop that has no protected storage. */
  keys?: ResidentKey[]
  /** Absent from a desktop that offers it no other chats. */
  chats?: ResidentChatLeave[]
}
type ResidentChatLeave = {
  /** `<environmentId>:<chatId>` */
  chat: string
  title: string | null
  machine: string | null
  /** It runs on its agent's own settings, which may give it full access. */
  ownSettings?: true
  state: 'waiting' | 'allowed'
}
type ResidentKey = {
  name: string
  title: string
  reason: string
  url?: string
  /** The https origins that the desktop sends it to. */
  sites: string[]
  state: 'waiting' | 'saved'
}
type ResidentRoutine = {
  id: string
  residentId: string
  title: string
  prompt: string
  schedule: { cron: string; timezone: string }
  pausedAt: number | null
  nextAt: number | null
  lastRun: { at: number; ok: boolean; message?: string } | null
}
type ResidentComputer = {
  state: 'none' | 'making' | 'stopped' | 'starting' | 'running' | 'failed'
  /** The steps taken so far, in words, while it is made or started. */
  steps: string[]
  problem: string | null
}
type ResidentsSnapshot = {
  availability: 'on' | 'off' | 'policy'
  residents: Resident[]
  routines: ResidentRoutine[]
  computer: ResidentComputer
  /** Absent from a desktop whose agents cannot work with other chats. */
  workWithChats?: 'on' | 'off' | 'policy'
}
```

| Method                      | Params                                                | Result                |
| --------------------------- | ----------------------------------------------------- | --------------------- |
| `residents.list`            | none                                                  | `ResidentsSnapshot`   |
| `residents.create`          | `commandId, name, look, painting, job?`               | `{ resident }`        |
| `residents.update`          | `id, name?, look?, painting?`                         | `{ resident }`        |
| `residents.delete`          | `id`                                                  | `{}`                  |
| `residents.open`            | `id`                                                  | `{ resident }`, awake |
| `residents.seen`            | `id`                                                  | `{}`                  |
| `residents.routine.save`    | `commandId, id?, residentId, title, prompt, schedule` | `{ routine }`         |
| `residents.routine.pause`   | `id, paused`                                          | `{ routine }`         |
| `residents.routine.run`     | `id`                                                  | `{}`                  |
| `residents.routine.delete`  | `id`                                                  | `{}`                  |
| `residents.key.save`        | `id, name, value`                                     | `{}`                  |
| `residents.key.forget`      | `id, name`                                            | `{}`                  |
| `residents.chat.allow`      | `id, chat`                                            | `{}`                  |
| `residents.chat.forbid`     | `id, chat`                                            | `{}`                  |
| `residents.computer.check`  | none                                                  | `{ problem }`         |
| `residents.computer.delete` | none                                                  | `{}`                  |

Every method but `residents.list` and `residents.computer.check` also takes a
`commandId`, and is carried out once for it.

`residents.computer.check` asks Docker how it stands and changes nothing. The
maker asks it before a person designs an agent that could not run: `problem` is
null, or `{ words, canFix }`, and `canFix` is false for a build that has no
server to put in a container.

Topic `residents.changed` carries the whole snapshot. Every one is an owner's.

On the server in the container, capability `resident-computer`:

```ts
type ComputerView = {
  available: boolean
  open: boolean
  url: string | null
  title: string | null
  control: 'agent' | 'you' | 'someone-else'
  help: { reason: string; since: number } | null
}
type ComputerFrame = { seq: number; jpeg: string; width: number; height: number }
type ComputerInput =
  | { kind: 'pointer'; type: 'down' | 'up' | 'move'; x: number; y: number; button?: 'left' | 'right'; clicks?: number }
  | { kind: 'wheel'; x: number; y: number; dx: number; dy: number }
  | { kind: 'key'; type: 'down' | 'up'; key: string; code?: string; modifiers?: number }
  | { kind: 'text'; text: string }
```

| Method               | Params                              | Result              |
| -------------------- | ----------------------------------- | ------------------- |
| `resident.chat`      | `commandId, id, name, job?, model?` | the chat, made once |
| `resident.forget`    | `id`                                | `{}`                |
| `computer.state`     | `resident`                          | `ComputerView`      |
| `computer.take`      | `resident`                          | `ComputerView`      |
| `computer.handBack`  | `resident`                          | `ComputerView`      |
| `computer.input`     | `resident, events: ComputerInput[]` | `{}`                |
| `computer.navigate`  | `resident, to: { url } or { go }`   | `ComputerView`      |
| `computer.frameSeen` | `resident, seq`                     | `{}`                |
| `computer.close`     | none                                | `{}`                |

`resident.chat`, `resident.forget` and `computer.close` take a `commandId`. The
others belong to the connection that calls them, as a terminal's keys do.

Topics: `computer.changed { resident }` carries a `ComputerView`, and
`computer.frames { resident, maxWidth }` carries `ComputerFrame`.

Coordinates are in the page's own pixels, as `width` and `height` of the frame.

## How it looks

- **Rail.** One glyph, Dog bots, under Extensions. The glyph is there while the home
  machine's agents or this desktop's are on, or a paired desktop of the owner's
  has some. A policy against agents on this
  desktop hides both.
- **List.** The column beside the rail lists the agents: face, name, and one
  line with the start of the last message. The face shows the state by its
  clip: `working`, `waiting-for-input`, `sleep`. One that needs the person says
  so in its line. No status dot. Every desktop's agents are in the one list, the
  home machine's first. One that lives on another computer has that computer's
  name after its own.
  A paired desktop keeps the container out of every list of machines, so the window
  has no entry for it. It works out the way there itself, as
  `relay:<connection>.<environmentId>`, and that desktop carries the owner's own
  devices to it.
- **Making one.** A large face, a name, six choices (colour, ears, head, eyes,
  snout, painting), "What should it look after?", Surprise me and Create. The
  parts are in `resources/brand/mascot/dog-parts.json`, beside the drawing that
  they vary, and the phone reads the same file.
- **Chat.** Bubbles, as a text-message thread, on the agent's painting. None of
  its steps shows, and one line says what it is doing while it works. The painting is
  there under every theme. A routine's message is a line across the thread
  with the routine's name, not a bubble. The chat is on the Dog bots page only,
  and the container's chats are left out of every other list of chats.
- **Browser.** A picture of the page in the chat opens the browser view, which
  fills the main area. It has the page, Take control, and Hand back. While the
  person has control the frame is ringed in the accent.
- **Phone.** The same list, maker, chat, routines and browser. In the browser a
  tap is a click, a press that is held is a right click, a drag scrolls, two
  fingers zoom the picture, and a button brings up the keyboard. Leaving the
  browser hands the page back. Pressing the site's name while in control offers
  pasting the phone's text, going back a page and reloading it. An agent that needs the person is on the
  phone's bell while the app is connected.

## Threat model

- **Shared, by the owner's decision:** every agent can read every other's
  files, notes and website logins. A web page that tricks one agent reaches
  what all of them are signed in to.
- **Kept out:** the desktop's folders, credentials and other containers' logins.
- **A key for a web API** stays on the desktop. A tricked agent can still use it,
  on the sites that the person saw and for whatever the key allows there, and it
  can read the answers. It cannot take the key away. A person who wants less
  gives a key that may do less.
- **The person's other chats** are out of reach until the person turns the switch
  on. From then on a tricked agent can read all of them, on every machine that
  the desktop reaches, and carry what it read away through its browser. It can
  ask a chat below full access for harm, and that chat's own approvals decide.
  It cannot run a command on a computer itself, start a chat with full access,
  or write to one that has it, or may have it, without the person's yes.
- **A yes** is one agent's in the list. As with a key, that is no wall between
  agents that share one user.
- **The person's typing** passes through the container's server, which an agent
  there could in principle read, since both run as one user. A key for a web API
  is not typed there.
- **A device** may watch and control only when it is the owner's own.

## Left for later

- A container for each agent, for a person who wants logins kept apart.
- The agents' computer on an SSH machine rather than on this one.
- The chat and the browser in a browser tab. A tab reaches only the server that
  served it, so it lists the agents and says that they open in the desktop app.
- Uploading a file from the phone into the browser, and sound.
