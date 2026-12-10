# Containers

Status: owner's design of 2026-11-15 (the second one: "a container is just a
machine"). It replaces the first cut, which made a disposable container for
each chat. Where the code and this file disagree, fix one of them in the same
change.

## What it is

A container is a machine. It is exactly like an SSH machine, except that
BuildDog reaches it with `docker exec` rather than `ssh`. A person makes one
with **New container** (in Settings › Machines, or New chat's "+" ▸
Container), on this computer or on any SSH machine that has
Docker (Colima on a Mac is just a Docker host). It is listed in Settings ›
Machines and in New chat's machine picker. Repositories are cloned inside it,
chats there use worktrees, and a chat there has everything a chat on an SSH
machine has, because it is a machine: what SSH machines gain (Files and
terminals in the pane are still to come for them), containers gain with them.
A container lives until the person deletes it.

There is one way to run a chat in a container: pick the container as the
chat's machine.

## New chat: "+" ▸ Container, and the cube

The way in is New chat's "+" menu (one sliding menu everywhere, owner ruling
2026-12-03). Its **Container** row slides to a page, "Where this chat runs":

- the machine the chat is on outside a container: this computer (or the WSL
  distribution picked), or the SSH or paired machine picked, with the folder
  picked there;
- each container, with the machine it runs on ("on this Mac", "on
  build-box"); one still being made says its step and can be picked once
  it is made;
- **New container…**, which slides to the three questions below on a page
  of its own and picks the container it made.

A row picks and closes the menu. A container whose clone did not work is
still made and picked, and a notice says why the clone failed. When the menu
is closed while a container is being made, the container is made and listed
but not picked, since the chat may be aimed elsewhere by then. Only New chat
has the row: a chat cannot
change machine once it has started (owner, 2026-12-03).

The cube chip, wearing the still isometric cube (`ContainerGlyph`,
`design-system/glyphs/container.svg`; it never animates), is on the strip
only once a container is picked, and in the machine chip's place, since a
container is the machine the chat runs on. It reads the container's name and
where it runs, and opens the same rows. With no container picked, New chat
shows the machine chip and no cube: there is no "No container" chip to read
past on every new chat. The container design of 2026-11-15 had the cube
beside Worktree on every new chat; this replaced it on 2026-12-04. It was
decided while the app shell was built, as the design note recommended, and
the owner may still overrule it.

Leaving a container from its first row goes back to where the chat was aimed
before the container was picked, folder and all, rather than to this
computer. Back on this computer, that is the project the door was on, even
when a project picked in the container has a copy here; the machine chip's
This device is where a project is carried from one machine to another.

Picking a container is the same as picking it in the machine chip, which
lists containers among the other machines: the folder is typed as for an SSH
machine (`/home/node/work/<repo>`), and Worktree is offered when that folder
is a git repository. Code: `agentComposer/ContainerMenu.tsx` (the row, the
pages and their state) and `agentComposer/ContainerChip.tsx` (the cube).

## Making one

New container asks three things: where it runs (this computer, or an SSH
machine), a name, and optionally a repository to clone into
`/home/node/work`. The page shows those three and Make container, and nothing
else (owner, 2026-12-04). Docker on that machine is one quiet word beside
where it runs, never a dot: "Colima" or "Docker" while it answers, and
"Stopped", "Not running", "No Docker" or "Can't reach" when it does not. The
full sentence ("Docker 29.2.1 is running on this Mac (Colima).") is the
word's tooltip. Where Colima is installed and stopped, the word is a **Start
Colima** button. Make container is off until it can work, and its tooltip
says why: Docker's sentence, a name still to type, or a build without the
server a container runs. That last one has a developer's fix, so it is
written to the log and never shown. A failure is one line under the fields,
with the whole message in Settings ▸ Log. The image's agents and their
versions are not listed on the page.

Then BuildDog:

1. builds the image on that machine if it is not there yet (below);
2. saves the container as a machine (`SavedSshEnvironment.container` in
   `userData/ssh-environments.json`) before Docker is asked to start it, so a
   making that is cut short is still listed and can be deleted;
3. starts it: `docker run -d --init --cap-drop ALL --security-opt
no-new-privileges`, as the image's unprivileged `node` user, on Docker's
   default network (full network), labelled `sprintengine.studio.container=1`,
   with the container's own home on a volume (`sprintengine-<id>-home` at
   `/home/node`), the machine's logins (below), and the machine's repository
   cache, read-only (below);
4. connects BuildDog's server in it, which the image already carries (an
   older container's server is installed first, as for an SSH machine);
5. clones the repository, if one was given, through the repository cache.

If any step after the start fails, the container and its home volume are
removed again. Each step is said in words on the container's row while it
runs.

The container is kept on the Docker context it was made under (`docker
context show` then), and that context is named on every later call. A
container Docker stopped (a restart, Colima stopped overnight) is started
again by the next connection.

## How BuildDog reaches it

A container runs BuildDog's own server, as an SSH machine does. Everything the
SSH machines built works on it unchanged: the probe, the install of the
pinned Node and the server tree (which a container on a current image skips:
see The image), the managed server, the relay, reconnects,
window tickets, the pane's traffic, the sign-in dialog, worktrees from the
machine's own pool. Only the exec channel differs:

| Machine                     | Exec channel                                                                           |
| --------------------------- | -------------------------------------------------------------------------------------- |
| SSH machine                 | `ssh … -- <machine> sh -s`                                                             |
| Container on this computer  | `/bin/sh -c 'docker start <c> && exec docker exec -i -u node -w /home/node <c> sh -s'` |
| Container on an SSH machine | `ssh … -- <machine> sh -s`, running the same docker lines                              |

Every other Docker action is a short POSIX shell script run on the
container's host (`container/docker-host.ts`, `container/container-scripts.ts`).
Values from outside BuildDog are single-quoted; container, volume and image
names are BuildDog's and checked before they are spelled.

A container's chats are recorded as `environment: { kind: 'ssh', id }` and
reached by the `ssh:<id>` route. The route kind `ssh` names "a machine this
desktop saved and reaches over an exec channel it spawns"; a separate route
kind would have to be taught to every file that reads route kinds for no
difference in behaviour. Containers are managed through the same channels as
SSH machines (`SSH_ENV_CHANNELS`), in main, which runs Docker and holds the
sessions.

## Logins

One Docker volume per Docker host, `sprintengine-logins` (labelled
`sprintengine.studio.logins=1`), is mounted at `/studio-logins` in every
container BuildDog makes on that host. It holds every agent's login and the git
and GitHub credentials, so signing in once on a host serves every container
there, and a container that is deleted or made again keeps them. Each CLI is
pointed there by its own variable, set on the container, read from where that
CLI really writes inside the image (`container/container-logins.ts`). Each
is the CLI's whole folder, not only its login (see Threat model). Once a
container is made or made again, BuildDog readies the volume: every folder, the
first files (Claude Code's first-run answers, `gh` as git's credential helper)
only where none is yet, and the home's links; a failure there fails the make
or the Rebuild, in words:

| CLI         | Where its login is kept                                                |
| ----------- | ---------------------------------------------------------------------- |
| Claude Code | `CLAUDE_CONFIG_DIR`, with its first-run answers seeded                 |
| Codex       | `CODEX_HOME`                                                           |
| Grok        | `GROK_HOME`                                                            |
| OpenCode    | `XDG_DATA_HOME/opencode`                                               |
| Cursor      | `XDG_CONFIG_HOME/cursor`                                               |
| Muse        | `XDG_CONFIG_HOME/muse`                                                 |
| Kimi Code   | `~/.kimi-code`, a link into the volume                                 |
| GitHub CLI  | `XDG_CONFIG_HOME/gh`                                                   |
| git         | `XDG_CONFIG_HOME/git/config`: `gh` is its credential helper for GitHub |

Signing in uses the machine sign-in dialog (`providers.signInStart`,
`server/machine/machine-sign-in.ts`), from a container's Sign in row in
Settings › Machines or a chat's sign-in failure: each CLI's own login runs
inside the container and its link and code show in BuildDog (a device code, or
a code pasted back), as does GitHub's (`gh auth login --web`). OpenCode has
no login BuildDog can run without a terminal; it is told the command. No
credential on the host is ever copied in.

## The image

Written by BuildDog (`container/container-image.ts`) from the agent CLIs set
up on this computer (what Settings › Agents shows as installed), and built on
the container's host. A base layer (Node 22 pinned by digest, git, ripgrep,
and the GitHub CLI checked against its published digest), then one layer per
agent in a fixed order, so a changed set rebuilds only from its first
difference. Claude Code, Codex, OpenCode and Grok are npm packages at the
versions this build of BuildDog pins. Cursor, Kimi Code and Muse install only
with their own scripts, which take the newest build when the image is built:
New container says so beside them. Each script installs under `/opt`, outside
the home volume, which a new image would never reach. An agent with no Linux
build at all is left out and said so. The image is tagged by a digest of its
Dockerfile, so a changed set builds a new one and an unchanged one is reused. When which agents
are set up cannot be told (a check failed, or a CLI was being updated), no
image is worked out and New container says why, rather than build one of a
guess.

**BuildDog's server is the image's last layers.** After the agents come the
pinned Node, then this version's server tree, each copied into
`/opt/sprintengine-studio` (owned by the agent's user, as an SSH machine's
install directory is; outside the home volume, which would hide it), and then
one step that runs the server once to check that it loads. They are copied
from a build context that is sent with the build on stdin: the same archive
that an SSH machine's install is sent (`ssh/ssh-install.ts`), holding the
pinned Node for the architecture that Docker on the host runs (asked first,
with `docker version`) and the server tree, with the Dockerfile and the two
markers that an install writes once a tree is in place. So the build runs
wherever Docker is, on this computer or over the person's own ssh on an SSH
machine, and nothing else needs to be on the host. The Dockerfile names the
server's version and its payload's digest, so either changing gives the image
a new tag. An app update rebuilds only the server's layers, once on each host:
the layers before them, the Node layer included, come from Docker's cache.

A container made from such an image is recorded so
(`SavedContainer.serverInImage`), and its connect uses the image's folder as
its install directory. The probe finds the markers there and installs
nothing, so a new container on an image that is already built answers in
about a second and a half. A container made before images carried the server
keeps its install in its home, as before. After an app update, a container's
server is installed again in the image's folder, as on an SSH machine, until
the container is rebuilt.

A container made before the set or a version changed says so in its detail,
and **Rebuild** makes it again on the new image, keeping its home volume
(repositories, worktrees, BuildDog's server) and the logins. It first says
whether a chat is running in it (one would stop) and asks. The new image must
be there, under the container's own Docker context, before the old container
is removed; the record names the new image only once the new container runs
and its logins are readied, so a Rebuild that fails is offered again. Its server's run
lock, kept in the home, is from before the container started again, and is
taken over (`server/core/data-dir.ts`).

## The repository cache

One Docker volume for each Docker host, `sprintengine-repos` (labelled
`sprintengine.studio.repos=1`), holds a bare mirror of each repository that a
container there has cloned, at `<name>-<digest of the address>.git`
(`container/container-repos.ts`). Only the repository's name and a digest of
its address are kept in the cache's folder names, and no remote is saved in a
mirror, so a token typed into an address is not written there.

A clone into a container goes in two steps, in one script on its host
(`cloneScript` in `container/container-scripts.ts`):

1. A short-lived helper container, made like every other one (BuildDog's
   label, every capability dropped, the agent's user) from the container's own
   image and removed when it ends, fetches the repository into its mirror. It
   has the cache mounted writable and the host's logins read-only. Its git
   reads no global or system configuration, since a container can write those
   files in the logins volume; the GitHub CLI is given to it as the credential
   helper for GitHub on the command line. Two fetches into one mirror take
   turns (`flock`).
2. The container copies the mirror into `/home/node/work/<folder>` with
   `git clone --no-hardlinks`, from the cache that it has mounted read-only,
   and points `origin` at the repository itself. The copy has every object of
   its own and no alternates, so it keeps working if the cache is deleted.

When either step fails (a repository that the helper cannot reach, such as one
over SSH with a key in a container's own home), the clone is made directly, as
before, and the log says why. A container made before the cache is cloned
into directly. The cache is never removed with a container. Cloning a
repository again that is already in the cache takes about two seconds for a
medium-sized repository, where a direct clone took about nine.

## Deleting one

**Delete container** in Settings › Machines first says what exists only in
the container, and asks: in each repository in its home (up to three folders below it)
and every worktree of it, branches with commits no remote has, uncommitted or
untracked changes, commits on a detached HEAD on no branch or remote, and
stashes; and whether a chat is running in it. It says only what it looked
at. Deleting removes the container and its home volume, only when they carry
BuildDog's label. The host's logins volume stays: other containers there use
it. When Docker cannot remove it (not running, the machine away) the record
is kept and the person may forget only the record, which touches nothing in
Docker. A container whose start did not answer in time keeps its record too,
since Docker may still be starting it. An SSH machine with containers on it
is not forgotten silently: each is deleted first, the same way, or, when the
person says the machine is gone, only their records are dropped.

## A chat's own container

A chat can own a container that is made for it, at a place: this computer's
Docker, or Docker on an SSH machine that is already set up and connected.
One chat has one container, and the container belongs to that chat alone.

**Asking for one.** `conversation.create` takes `container: { place }` from
any client of the desktop (the `chat-containers` capability). The desktop's
server reads the project's `origin` remote and asks the shell, through
`shell.chat-container.create`, the one shell method beside `sshOpen` for
this. The shell gets the remote, never a path on this disk, and how the chat
starts, already held to the caller's ceiling. The shell makes the container,
clones the project through the repository cache, connects to its server and
starts the chat there with the same create. A GitHub SSH remote is cloned
over HTTPS, since a container holds no SSH key and the GitHub sign-in on its
Docker host answers HTTPS; the project's own remote is not changed. When the
host has no GitHub sign-in, the failure says so and says where to sign in. A
project with no `origin` remote is refused in words. When anything after the container is made fails,
the container is removed again.

**The records.** The container's record names its chat
(`SavedContainer.chat.workspaceId`), and says when it is stopped. The chat
names its container by where it runs: its route is the container's
`ssh:<id>`. A chat's own container is not listed among the machines to pick,
in Settings or on New chat.

**Resting.** A chat's container is stopped, never removed, when its chat has
rested. The shell checks every minute. A container stops when its chat is
settled and has been for 2 minutes, or when its chat has not worked for 30
minutes (none of starting, running or waiting for an approval or an answer).
A message kept to send later, or a resume set for when a usage limit resets,
counts as work, since the server in the container holds them. Both times
count from the later of that and the last use: a connection, or a window
that has the chat open, which says so every minute. A stopped container is
marked so, and nothing connects to it in the background. Sending a message
to the chat starts it again first, and the message goes once this window's
connection to it is open. The chat's tray says "Starting this chat's
container…" meanwhile. After a relaunch the chat is drawn from its last-known
copy, which is read only, so its banner offers Start. A start that fails is
said. A person's own Connect, or a sign-in, starts it too.

**Deleting.** Deleting the chat removes its container and its home volume.
It uses the question that settled chats' worktrees already use: one dialog
that says what would be lost, then Delete or Cancel. For a container that is
what Delete container already checks: commits no remote has, changes that are
not committed, stashes, and a chat running in it.

**New chat.** The Container page, the one control that already says where a
chat runs, lists "A fresh container on this Mac" and one row for each
connected SSH machine. A row is shown only where Docker answers and the build
has a server to put in the container. Picking one puts down any container or
other machine that was picked, and the cube chip names it. Files, pictures
and skills attached on this computer are refused, since the container has
only its clone. Settings › Machines has one row, "New chats start", that
makes a fresh container the first pick on New chat. It is off by default, and
it is shown only once a place can make one. A chat in a container cannot be
reached from another device until the later work that does so is done.

## Setting up a place

A place is where containers can be made: this computer (not Windows itself,
where BuildDog does not drive Docker yet), or an SSH machine that is set up
and connected. Settings › Machines lists each place under Containers, in one
row. Its line says whether it can make containers: Docker answers there,
something is installed but not running, nothing is installed, or BuildDog
could not ask. The status script also says the place's system (`uname -s`)
and whether Homebrew is there, so the row can offer the one next thing that
BuildDog can honestly help with (`settings/containerPlaces.ts`):

| How the place stands                     | What is offered                                      |
| ---------------------------------------- | ---------------------------------------------------- |
| Docker answers                           | nothing                                              |
| Colima installed and stopped             | **Start Colima** (`colima start`), here or over SSH  |
| Docker installed and not running         | nothing: BuildDog does not know how to start it      |
| Nothing installed, this Mac, Homebrew    | **Install Colima** (`brew install colima docker`)    |
| Nothing installed, this Mac, no Homebrew | **Get Docker**, which opens Docker's installers page |
| Nothing installed, Linux                 | the install command, shown and never run             |
| Nothing installed, a Mac over SSH        | nothing                                              |
| Could not be asked                       | nothing                                              |

Nothing is installed or started unless the person presses it. Homebrew runs
as the person and asks for no administrator rights. On Linux, the install
asks for them, so BuildDog only shows `curl -fsSL https://get.docker.com |
sh`. When Homebrew fails, its last line is said under the row and the rest is
in the log. After Start or Install, New chat asks the place again rather than
trust its earlier answer.

## Paired devices and the phone

A container's chats behave like an SSH machine's: paired devices do not reach
SSH machines through the desktop (owner ruling), so nothing extra is built
for them. A paired client with `conversation:create` can ask the desktop for
a chat in a fresh container, since the server, not a window, asks the shell.
The chat runs on that desktop, and reaching it from the device that asked is
left for later. New chat offers fresh containers only at this computer's
places, and the phone's New chat does not offer them yet.

## Threat model

- **Kept out:** the host's folders (no bind mounts), the host's credentials
  of every kind, its SSH agent and keys, every Linux capability and any way to
  regain one.
- **Inside, by design:** the repositories cloned there, whatever an agent
  downloads, and the host's logins volume, which holds more than logins: each
  CLI's whole folder there (Claude Code's, Codex's and Grok's homes with their
  transcripts, history, sessions, settings and hooks; OpenCode's data;
  Cursor's and Muse's configuration; Kimi Code's home folder), the GitHub
  CLI's login, and git's global configuration (`XDG_CONFIG_HOME/git/config`).
  Every container on that host mounts it, so an agent in any of them can read
  and change all of it (and send it anywhere: the network is full), and it
  stays when a container is deleted. Delete says so.
- **Inside, read-only:** the host's repository cache, so an agent in any
  container on that host can read every repository that a container there has
  cloned. It could already fetch each of them with the shared logins. An
  address that carries a token or a password is cloned directly, never through
  the cache, so neither the credential nor that repository reaches it. No
  container can write to the cache: it is mounted read-only. The helper that
  writes to it mounts the logins volume read-only, and its git reads no
  configuration from there, so a git setting that a container put there cannot
  run a command in it. Only the GitHub CLI reads its own folder there, to
  answer git with its login (`gh auth git-credential`, which runs nothing that
  its configuration names).
- **BuildDog's server** sits in the image's `/opt/sprintengine-studio`, owned
  by the agent's user, as it was in the home before. This is no change: the
  agent could already change its own container's server (the known gap below).
- **A chat's own container:** any client allowed to start a chat
  (`conversation:create`) can now cause the desktop to make a container,
  build the image there and clone the project from its remote, at this
  computer or at a connected SSH machine. It is held to the same ceiling as
  any chat it starts. Nothing new reaches the container: it gets the same
  logins volume and cache as one a person makes.
- **Known gap:** the agent and BuildDog's server run as the same user, so an
  agent can drive its own container's server. The desktop already holds that
  server to what it holds an SSH machine's server to.

## Containers from the first cut

The first cut's per-chat containers are not migrated. Their records still
read as container machines: each is listed in Settings › Machines and can be
deleted there.

## Left for later

- Reaching a chat's own container from a device that is not driving that
  computer, and offering fresh containers on the phone and on a paired
  desktop's New chat.
- Setting up places, and showing or clearing the repository cache.
- Copying a repository on this computer into a container.
- Saving a container and moving it to another machine.
- A credential proxy that keeps even the logins out.
- Network allow-lists.
- A project's devcontainer or Dockerfile as the image.
- Containers in WSL.
