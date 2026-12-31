# Containers

Status: owner's design of 2026-12-09: a container is made for one chat and
removed with it. Before that, from 2026-11-15, "a container is a machine" that a
person made by hand, and before that a first cut made a disposable container
for each chat. Where the code and this file disagree, fix one of them in the
same change.

## What it is

A container runs one chat. It is exactly like an SSH machine, except that
BuildDog reaches it with `docker exec` rather than `ssh`, and that it belongs to
the chat that it was made for (A chat's own container, below). It is made at a
place: this computer, or an SSH machine that has Docker (Colima on a Mac is
just a Docker host). Everything that a chat on an SSH machine has, a chat in a
container has, because the container runs BuildDog's server as a machine does.

One container belongs to no chat: the one that the long-lived agents share
(`SavedContainer.residents`, `docs/design/long-lived-agents.md`). It is made
from an image, and on a logins volume, of its own, without the repository
cache, and only the class that owns its life (`container/residents-computer.ts`)
stops, updates or deletes it. What this file says of a chat's container is true
of it only where that document says so.

## Always on

Containers are always on (owner, 2026-12-10), on Windows too (Docker on
Windows, below). So are SSH machines (owner, 2026-12-13): the switch that
kept them behind a preview hid "Add an SSH machine", and nobody found it.
Containers are built on the SSH machines' machinery: the same records, the
same channels in main (`SSH_ENV_CHANNELS`), the same `ssh:<id>` route. Main
always builds it, the desktop's server always serves `chat-containers` and
`container-chat-list`, and a window offers SSH machines and containers by
`window.api.containersEnabled`, which the preload sets. A browser tab offers
neither, since main holds them. A saved switch from an older build is not
read.

## Containers made by hand

Until 2026-12-09 a person made a container by hand with **New container**, and
it lived until the person deleted it. Nothing makes one now (owner, 2026-12-09:
"the containers that people make by hand go away", with the pushback that they
cost nothing to keep recorded). One that exists keeps working as it did, so
nobody loses work:

- it is still listed in Settings › Machines, with its sign-ins, its
  diagnostics and Delete, which first says what would be lost (Deleting one,
  below);
- nothing offers to make it again or change it: Rebuild and Clone a
  repository are gone;
- its existing chats keep working, and it can still be picked as a chat's
  machine in New chat (the "+" ▸ Container page and the machine chip), since
  connecting to it and using it stay. The decided design removes these rows
  from the machine picker; they stay because the brief for this change says
  that a kept container keeps working exactly as it did, and they show only
  while such a container exists.

## New chat: "+" ▸ Container, and the cube

The way in is New chat's "+" menu (one sliding menu everywhere, owner ruling
2026-12-03). Its **Container** row slides to a page, "Where this chat runs":

- the machine the chat is on outside a container: this computer (or the WSL
  distribution picked), or the SSH or paired machine picked, with the folder
  picked there;
- each container made by hand, with the machine it runs on ("on this Mac",
  "on build-box");
- "A fresh container on this Mac", and one row for each place that can make
  one (A chat's own container, below).

A row picks and closes the menu. Only New chat has the row: a chat cannot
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

Picking a container made by hand is the same as picking it in the machine
chip, which lists those containers among the other machines: the folder is
typed as for an SSH machine (`/home/node/work/<repo>`), and Worktree is
offered when that folder is a git repository. Code:
`agentComposer/ContainerMenu.tsx` (the row, the page and its state) and
`agentComposer/ContainerChip.tsx` (the cube).

## Making one

A container is made for a chat (`ContainerMachines.create`, asked by
`ChatContainers`). Then BuildDog:

1. gets the image onto that machine if it is not there yet: pulls this
   build's image from where releases publish it, or builds it there when it
   cannot be pulled (The image, below);
2. installs the chat's agent CLI in the place's agent cache when the cache
   lacks it (The agent cache, below);
3. saves the container as a machine (`SavedSshEnvironment.container` in
   `userData/ssh-environments.json`) before Docker is asked to start it, so a
   making that is cut short is still listed and can be deleted;
4. starts it: `docker run -d --init --cap-drop ALL --security-opt
no-new-privileges`, as the image's unprivileged `node` user, on Docker's
   default network (full network), labelled `builddog.container=1`,
   with the container's own home on a volume (`builddog-<id>-home` at
   `/home/node`), the machine's logins (below), and the machine's repository
   cache and agent cache, both read-only (below);
5. connects BuildDog's server in it, which the image already carries (an
   older container's server is installed first, as for an SSH machine);
6. clones the repository, if one was given, through the repository cache.

If the agent's install fails, nothing is started. If any step after the start
fails, the container and its home volume are removed again.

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
| Container on Windows        | `docker.exe start <c>`, then `docker.exe exec -i -u node -w /home/node <c> sh -s`      |

Every other Docker action is a step that the container's host takes. The
steps sit behind one interface (`DockerDriver` in `container/docker-driver.ts`),
which has one method for each step and returns what the callers use, already
parsed. Its implementation for a Mac, Linux, SSH machines and WSL runs each
step as a short POSIX shell script on the host (`container/docker-host.ts`,
`container/container-scripts.ts`). Values from outside BuildDog are
single-quoted; container, volume and image names are BuildDog's and checked
before they are spelled. Docker on Windows has a second implementation, which
calls `docker.exe` directly (Docker on Windows, below). A new step that the
host takes is written for both, while a step that runs inside a container is
written once.

A container's chats are recorded as `environment: { kind: 'ssh', id }` and
reached by the `ssh:<id>` route. The route kind `ssh` names "a machine this
desktop saved and reaches over an exec channel it spawns"; a separate route
kind would have to be taught to every file that reads route kinds for no
difference in behaviour. Containers are managed through the same channels as
SSH machines (`SSH_ENV_CHANNELS`), in main, which runs Docker and holds the
sessions.

## Logins

The chat containers on a Docker host share their logins and nothing else of
an agent's. Each container has every CLI's folder in its own home, with its
settings, hooks, history and sessions, and those go when it is deleted. The
login files are in one Docker volume for the host, `builddog-logins-shared`
(labelled `builddog.logins=1`), mounted at `/studio-logins`. So signing in once
on a host serves every container there, and a container that is deleted keeps
the logins.

A CLI is pointed at its login in the way that survives a renewal, which was
read and run at the versions that BuildDog pins
(`container/container-logins.ts`):

| CLI         | What is in the volume, and how the CLI reaches it                                                   |
| ----------- | --------------------------------------------------------------------------------------------------- |
| Claude Code | `.credentials.json` and its renewal lock, through `CLAUDE_SECURESTORAGE_CONFIG_DIR`                 |
| Grok        | `auth.json` and its renewal lock, through `GROK_AUTH_PATH`                                          |
| Codex       | `auth.json`, a link in `~/.codex`                                                                   |
| OpenCode    | `auth.json`, a link in `~/.local/share/opencode`                                                    |
| Muse        | `auth.json`, a link in `~/.config/muse`                                                             |
| GitHub CLI  | `hosts.yml`, a link in `~/.config/gh`                                                               |
| Cursor      | The folder `~/.config/cursor`, a link: it holds only the login, and the settings are in `~/.cursor` |
| Kimi Code   | The folders `credentials` and `oauth` in `~/.kimi-code`, both links: the login and its lock         |

Claude Code, Grok, Cursor and Kimi Code replace a link to the file itself when
they renew, which would leave each container with a login of its own.
`CLAUDE_SECURESTORAGE_CONFIG_DIR` is not in Claude Code's documentation, so
`container-logins.docker.test.ts` fails if a new version stops reading it.

Once a container is made, BuildDog readies it: the volume's folders, the links,
Claude Code's first-run answers, the GitHub CLI's settings, and git's
configuration in the home, which makes `gh` its credential helper for GitHub. A failure there fails the make, in
words. Kimi Code also keeps its list of models in the home, and says that no
model is configured without it. So where a Kimi login is there already,
BuildDog runs `kimi login` in the new container, which writes the list and asks
nobody anything.

Two limits:

- `codex login` and `codex logout` begin by deleting the login in Codex's
  folder, which in a container is the link. BuildDog's own sign-in runs Codex in
  a private folder in the container's home instead, and then puts the login in
  the shared folder. It deletes nothing there, and it refuses a link in that
  folder's place, since an agent in any container can put one there. A person
  who types `codex login` in a container's terminal signs in that container
  alone.
- A container that was there before the first Kimi sign-in on its host has no
  list of models until `kimi login` runs in it.

**Containers from before.** A chat container made before the logins were shared
alone keeps the layout that it was made with: the volume `builddog-logins`,
which holds every CLI's whole folder, and the variables that point there
(`LOGINS_ENV`). Its chats' sessions are in that volume. Docker keeps both
through a rest and a restart. The container's record says which layout it has
(`loginFiles`), for the clone helper and for what Delete says. Nothing is
copied from the old volume, so each host is signed in once more. The long-lived
agents' container keeps whole folders too, in `builddog-logins-residents`.

Signing in uses the machine sign-in dialog (`providers.signInStart`,
`server/machine/machine-sign-in.ts`), from a hand-made container's Sign in
row in Settings › Machines or a chat's sign-in failure: each CLI's own login runs
inside the container and its link and code show in BuildDog (a device code, or
a code pasted back), as does GitHub's (`gh auth login --web`). OpenCode has
no login BuildDog can run without a terminal; it is told the command. No
credential on the host is ever copied in.

GitHub can also be signed in at a place with no container at all. Where Docker
runs, the place's row in Settings › Machines › Containers has Sign in to
GitHub. It makes a short-lived container there with the place's logins volume,
runs the same sign-in in it, and deletes it again, so every chat container made
there later has the login. While it is signed in, the row says so, which is
read from the volume by a helper container from the agent image. A clone that
fails for want of a GitHub sign-in points to that button.

## The image

Written by BuildDog (`container/container-image.ts`), published with each
release and each nightly, and built on the container's host only when it was
never published (Published images, below). It is slim: a base layer (Node 22 pinned by digest, git,
ripgrep, and the GitHub CLI checked against its published digest), then
BuildDog's server (below), and no agent CLI (owner ruling 2026-12-11). The
image is tagged by a digest of its Dockerfile, which does not depend on which
agents are set up on this computer, so it changes only with the base or with
the app's version, and an unchanged one is reused. Containers that are made
together at one place share one pull or build of the image. Until 2026-12-11 the
image held every agent CLI that the person had set up, one layer each; one
with six agents was about 3.8 GB and took four minutes to build.

**BuildDog's server is the image's last layers.** After the base come the
pinned Node, then this version's server tree, each copied into
`/opt/builddog` (owned by the agent's user, as an SSH machine's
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

### Published images

Each release and each nightly publishes the image to the GitHub container
registry, as `ghcr.io/sprintengine/builddog-container` (owner ruling
2026-12-11), so that a place pulls it and builds nothing. A place that has
no build tool, or a managed container provider where nothing can be built,
can then make containers too. The image is public, like the repository.

**The tag.** The published image has the tag that the app works out for
itself, the digest of the Dockerfile, which names the server's version and the
digest of its tree. So an app looks for exactly the image that holds its own
server, with no name recorded in the build and nothing to keep in step: the
desktop and the container's server speak a versioned protocol, and any other
server in the image would be a different tag. A nightly and the stable
promoted from it carry different versions, so each has its own image. The
image's version is a second tag, for people (`:0.5.0-nightly.20261211.42`);
the app never reads it.

For that tag to match, the installers and the image must carry the same server
tree, byte for byte. A tree built on each runner would not: its build time
differs, and on Windows its line endings too. So the release builds the tree
once (`server-tree` in `.github/workflows/release.yml`) and hands it to every
package leg and to the image's job. Each package leg checks that its copy
names the image that the release publishes.

**Honest.** The image is built from the app's own recipe and the build
context that the app itself sends a place, by
`scripts/release/container-image.mjs`, so there is one recipe. The recipe's
last step runs the server's `--version` and fails the build unless it says the
version that the Dockerfile names. The image carries a label with the full
digest of its recipe (`builddog.recipe`), and a place uses a pulled
image only when that label is the digest that its build works out. One pushed
under the wrong tag is removed again and never used.

**Pull first, build as the fallback.** When the image is not at a place, the
shell pulls `<published repository>:<tag>` there (`pullImageScript` in
`container/container-scripts.ts`), keeps it under the image's own local tag
(`builddog-agent:<tag>`), and removes the published name, so that
everything after treats it as an image built there. When the pull does not
give this build's image, for whatever reason, the image is built there as
before, and the log says why:

- a development build, whose tree was never published: the registry has no
  such tag;
- a build whose release did not publish its image (an older commit promoted,
  or a push that failed);
- no network, or a registry that refuses (a package that is not public yet,
  a place behind a proxy);
- an image whose recipe label is not this build's;
- a pull that has not finished in ten minutes.

A failed pull never fails the chat by itself. The chat's setup steps say which
is happening: "Downloading BuildDog's container image to this Mac…", and,
when that did not work, "Building BuildDog's container image on this Mac…"
after it. A place that has the image already does neither. Docker pulls the
image for its own architecture: both `linux/amd64` and `linux/arm64` are
published. A container made from an image that was built at its place keeps
working as it did, since the two are the same image under the same tag.

**Nothing secret in it** (the owner's condition, 2026-12-11). Only the release
workflow pushes, with its own token and `packages: write` on that one job, and
it signs in to the registry only after the build and the scan. The build is
given no build arguments, no secrets and no credentials, only the context that
the app sends a place, and Docker's default record of the build is turned off,
since it would name the run and the checks would not have read it. Before the
push, the job checks each architecture's image, and pushes nothing if either
finds anything. The release itself does not wait for the image, which leans on
outside services that the installers do not need: an app whose image is not
there builds its own. The server tree, which the installers carry too, is
checked by the second of these when it is built, and that does stop the
release:

- a secrets scan (gitleaks, pinned by digest, with no network) of the image's
  whole filesystem, and of its configuration, labels, environment and
  history (`docker image inspect`, `docker history --no-trunc`). Two public C
  headers of the base image are allowed by their exact paths
  (`scripts/release/image-gitleaks.toml`), because the generic key rule takes
  an identifier in each for a key;
- `scripts/release/check-image-layers.mjs` on BuildDog's own layers, the ones
  after the base: no home-directory path, nothing of the build machine (its
  home, its checkout's path, its host name, the runner's folders), no email
  address, no tailnet name and no private key or token, and nothing but the
  server tree and its Node, so no `.env`, `.git`, `.npmrc`, source map or
  stray file. What it finds is printed masked, since the log is public too.

CI runs the same build and scan on every pull request, for the runner's
architecture, so that a leak into the server tree fails its pull request
rather than a nightly.

A container made before an app update keeps its image. One made from an older
image that holds its agents keeps working as it is, with those agents. A chat's
own container is made on the image of its day and goes with its chat. A
container made by hand was offered **Rebuild** until 2026-12-09; nothing
makes one again now.

## The agent cache

The image holds no agent CLI (owner ruling 2026-12-11). One Docker volume for
each Docker host, `builddog-agents` (labelled `builddog.agents=1`),
holds the agent CLIs that chats there have needed
(`container/container-agents.ts`). It is never removed with a container.

**Keys.** A CLI at one version for one chip architecture is installed once at
a place, under its key:

- an npm CLI (Claude Code, Codex, OpenCode, Grok) by the version that this
  build pins, `codex-0.169.0-arm64`. Claude Code's version is still the one
  that the Agent SDK names. An app update that moves a pin installs the new
  version beside the old, the next time that a chat at the place needs it,
  and a container made before the update keeps its own;
- a CLI whose vendor publishes versioned builds with a SHA-256 for each
  (Cursor, Kimi Code) by the version that this build pins,
  `cursor-2026.12.15-99da7c2-arm64`. The helper downloads the build for its
  architecture over HTTPS and checks it against the SHA-256 that this build
  pins before it unpacks it. A download that does not match is removed, and
  the install fails and says so;
- a CLI that installs only with its own script (Muse, whose vendor publishes
  no versioned build) by a digest of its script, `muse-script-<digest>-arm64`.
  The script takes its newest build when it is first installed at a place,
  and that build is kept there: it is installed again only when this build
  changes the script.

**Where a container finds them.** The image has a link in `/usr/local/bin` for
each agent, at the key that this build pins for the image's own architecture
(`ln -s /studio-agents/<key>/bin/codex /usr/local/bin/codex`). Until the agent
is installed at that place the link leads nowhere, and the CLI is simply not
there. `/usr/local/bin` is on every PATH in the container, a login shell's too,
so BuildDog's server, an agent and a terminal all find the same commands, and
nothing has to set PATH. A container sees each version that its own image
names, so an install of a newer pin never changes what an older container runs.

**Installing one.** A chat container mounts the cache read-only, so an agent in
one container cannot change what another container runs. Installs are made by
a short-lived helper made like the repository cache's: BuildDog's label, every
capability dropped, the agent's user, the container's own image (so it is on
the host already, and its architecture is the one that its links name), and
the cache mounted writable (`installAgentScript` in
`container/container-scripts.ts`). It mounts nothing else: no logins, no
repository cache. Two installs of one agent take turns on its lock
(`.<key>.lock`, `flock`), as two fetches into one mirror do, so two chats that
need the same agent at once install it once and the second waits for the
first. The install is made in `.store/<key>`, which is its final place, since
a script writes absolute links into its own folder; the key's own name is a
link to it, made by a rename only once the install is whole and its command is
there. An install that fails or is cut short is never under its key, so no
container trusts it, and the next install removes it and starts again.

**When.** A chat that starts in a fresh container has its agent installed
first, and only that one, between the image and the container's start. A
second agent on another CLI, started in the pane's "+" of a chat whose
container is already running, is installed when its chat view finds that the
container's server lacks the CLI: the view says "Installing Codex for this
chat's container…" with the working mark while main installs it
(`containers.installAgent`, through `SSH_ENV_CHANNELS.containerInstallAgent`),
then main asks the container's server to look for the CLI again
(`cliRuntimes.detect`), and the agent starts. The running container sees the
cache's new entry because it is a mounted volume. A container made before the
agent cache (whose image holds its agents) is not given one: its chat says
that the agent is not in its image.

An agent with no Linux install is refused when a chat starts on it, in the
same words as before. An install that fails (no network, the source is down)
fails the chat's start with a sentence that names the agent and says that it
will be tried again the next time that a chat starts it.

**No Clear for the agent cache.** The repository cache's Clear is safe because
each clone is a full copy. An agent CLI is run from the cache itself, so
clearing it would pull the files out from under every agent that runs in a
container at that place. Nothing offers it, and a person who wants it gone
removes the volume with Docker once no chat container there runs.

## The repository cache

One Docker volume for each Docker host, `builddog-repos` (labelled
`builddog.repos=1`), holds a bare mirror of each repository that a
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
   files in the older layout's logins volume; the GitHub CLI is given to it as the credential
   helper for GitHub on the command line. Two fetches into one mirror take
   turns (`flock`).
2. The container copies the mirror into `/home/node/work/<folder>` with
   `git clone --no-hardlinks`, from the cache that it has mounted read-only,
   and points `origin` at the repository itself. The copy has every object of
   its own and no alternates, so it keeps working if the cache is deleted.

When either step fails (a repository that the helper cannot reach, such as one
over SSH with a key in a container's own home), the clone is made directly, as
before, and the log says why. A container made before the cache is cloned
into directly. The cache is never removed with a container; it is cleared only when a person
presses Clear cache (below). Cloning a
repository again that is already in the cache takes about two seconds for a
medium-sized repository, where a direct clone took about nine.

**Showing and clearing it.** Where Docker answers at a place, its row in
Settings › Machines › Containers also says how much the cache holds and for how
many repositories, and offers **Clear cache** (`repoCacheScript` and
`clearRepoCacheScript`). Both run in a short-lived helper made like the one
that fetches, from any image that BuildDog built on that host, since only such
a helper ever filled the cache. The size is read with the cache mounted
read-only. Clear removes everything in the volume, never the volume itself,
which every container there has mounted. Every clone keeps working, because
each is a full copy, and the next clone of a repository fetches it again.

Clear never runs under a clone. The cache has one lock, `.cache.lock` at its
root. The helper holds it shared while it fetches, and a container holds it
shared, through its read-only mount, while it copies a mirror. Clear takes it
alone, so it waits for both, for up to fifteen minutes, and says so when a
clone held it longer. Between the helper's fetch and the container's copy
nothing holds the lock. A Clear that lands in that moment removes the mirror,
the copy fails, and the clone is made directly, as when the cache fails.

## Deleting one

**Delete container** in Settings › Machines first says what exists only in
the container, and asks: in each repository in its home (up to three folders below it)
and every worktree of it, branches with commits no remote has, uncommitted or
untracked changes, commits on a detached HEAD on no branch or remote, and
stashes; and whether a chat is running in it. It says only what it looked
at. Deleting removes the container and its home volume, only when they carry
BuildDog's label. The agents' history, sessions and settings go with the home
volume. The host's logins volume stays: other containers there use it. When Docker cannot remove it (not running, the machine away) the record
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

**Setting up, in the chat.** While the container is made, the chat says what
is happening, one step at a time, as each step starts. The steps are the real
ones that the shell takes, as `ContainerMachines.create` and `ChatContainers`
report them: checking Docker, downloading the image and, when that did not
work, building it (only when the place lacks it), installing the chat's agent (only when the agent cache lacks it, and named),
starting the container, starting BuildDog's server in it, cloning the
project, and starting the chat. The shell tells its server each step under
the create's command id (`chat-containers.setup`), and the server pushes the
steps so far to the client that sent that create
(`conversation.containerSetup`, capability `chat-container-setup`). New chat
on the desktop shows them in the space above the box, where the greeting was:
the steps that are done, quiet, above the one under way, which wears the
working mark. Its first line is said the moment that Enter is pressed, and
the send button stays busy until the chat opens, so a second Enter is seen to
be under way. A making that fails says why in the same place, as a sentence,
after the steps that it took, and the words stay in the box. The phone shows
the same lines above its box. An agent's `conversation.create` answer lists
the steps under `container.setup`. A desktop before this capability sends no
steps, and a client says only that the chat is starting.

**The records.** The container's record names its chat
(`SavedContainer.chat.workspaceId`), and says when it is stopped. The chat
names its container by where it runs: its route is the container's
`ssh:<id>`. A chat's own container is not listed among the machines to pick,
in Settings or on New chat.

**Resting.** A chat's container is stopped, never removed, when its chat has
rested. The shell checks every minute. A container stops when its chat is
settled and has been for 2 minutes, or when its chat has not worked for 30
minutes (none of starting, running or waiting for an approval or an answer).
What the server in the container does on its own counts as work, since stopping
the container would end it: a schedule with a run to come, a pull request
watch, a message kept to send later, a resume set for when a usage limit
resets, a compaction that is due, and a shell open in one of the chat's
terminals. A repeating schedule therefore keeps its container running. Both times
count from the later of that and the last use: a connection, or a window
that has the chat open, which says so every minute. A stopped container is
marked so once Docker says that it stopped, and nothing connects to it in the
background. When Docker does not stop it, the shell asks again after a minute,
and then less and less often, until it stops or its chat is used. Sending a message
to the chat starts it again first, and the message goes once this window's
connection to it is open. The chat's tray says "Starting this chat's
container…" meanwhile. An agent's message, or its read, starts it too (Agents, below). The server's run lock lives in the home volume, so it
outlives the stop, and the new processes in the container reuse the same low
ids. The connect therefore takes the server that the lock names for alive only
when the lock was written since the container's process 1 started, as the
server's own lock does. Otherwise a new process with the old server's id would
make it attach to a dead socket, and the chat would not start again. After a relaunch the chat is drawn from its last-known
copy, which is read only, so its banner offers Start. A start that fails is
said. A person's own Connect, or a sign-in, starts it too.

**Extensions.** The container's server hosts its own extensions, as every
server does, and it is given the desktop's: every installed extension that is
switched on at the desktop, and that the person approved there or that needs
no approval (`src/main/environments/container/container-extensions.ts`).
Nothing is managed for one container on its own, and Settings does not list
containers. The shell sends the files when it makes the container, before
the chat starts, and again each time that it connects to the container, which
is each time that the container starts after a rest. It sends only what the
container lacks or holds otherwise than the desktop, judged by fingerprint and
version, so a start after a rest sends nothing when nothing changed. A
container is a remote machine that the app starts first (owner ruling
2026-12-11), so the files travel over the shell's own connection to the
container's server, as an archive of each extension's folder
(`extension-upload` in `docs/compatibility.md`), and nothing of it needs
`docker exec`. The container's own server unpacks each archive into a folder
of its own, installs it through its owner's `extension.install`, and removes
that folder, so that it digests the files itself. A container whose server is
too old to take an archive is the one exception: its files are still copied in
through `docker exec` and installed from that folder, for that container only.
The shell then approves each one there with
`extension.approve` only when the fingerprint that the container's server
worked out is the one that the person approved at the desktop, so the
approval stays bound to those files. A file changed inside the container
makes the extension wait there, and it runs again once the next start has
copied the approved files back. An extension that the desktop switched off,
or that waits there for an approval again, is switched off in the container,
so that what it stored in the chat is kept for when it comes back. One that
the desktop uninstalled is uninstalled in the container too, with what it
stored there. Development folders, and extensions that the managed policy
blocks on the desktop, are not carried. The container's server installs a folder under the `local`
publisher, so an extension that came from a catalogue has its id there under
`local`, and one whose id only BuildDog's own catalogue may install is not
carried. A chat that is open while the desktop's extensions change keeps what
its container has until the container next starts. A pane's "+" menu offers
the surface panels of the extensions that are switched on in the chat's
container, and reads them again when they change there. An extension that cannot
run in the container fails there as a failing extension fails on any server,
and the chat starts all the same. A paired desktop and the phone read the
container's own server, so they see the same extensions there.

**Deleting.** Deleting the chat removes its container and its home volume.
It uses the question that settled chats' worktrees already use: one dialog
that says what would be lost, then Delete or Cancel. For a container that is
what Delete container already checks: commits no remote has, changes that are
not committed, stashes, and a chat running in it.

**A container that no chat owns.** The record names its chat only once the
chat has started in it. Until then the container is marked as being made, so
it is never taken for one that nothing owns. A container that was being made
for a chat when BuildDog quit or crashed is left with no owner. So is one
whose chat started just before a crash, before the record named it, and that
one may hold the chat's work. A chat can also be deleted from a paired desktop
or the phone, which reach only the chat, through the container's own server.
When that server answers the rest check and no longer lists the chat, the
record forgets its chat and the container is stopped. Only the server that the
chat was started on counts (the record keeps its environment id), and a server
that does not answer, a resting container or a settled chat changes nothing.
So these are never removed on their own. Each is
listed in Settings › Machines › Containers, after the places, with Delete,
which first says what would be lost, as Delete container does
(`unownedChatContainers` in `shared/containers.ts`).

**New chat.** The Container page, the one control that already says where a
chat runs, lists "A fresh container on this Mac" and one row for each
connected SSH machine. A row is shown only where Docker answers and the build
has a server to put in the container. Picking one puts down any container or
other machine that was picked, and the cube chip names it. Files, pictures
and skills attached on this computer are refused, since the container has
only its clone. Settings › Machines has one row, "New chats start", that
makes a fresh container the first pick on New chat. It is off by default, and
it is shown only once a place can make one. A paired desktop lists the chat
and can open it ("Paired devices and the phone").

## Setting up a place

A place is where containers can be made: this computer ("this PC" on
Windows), or an SSH machine that is set up and connected. Settings › Machines lists each place under Containers, in one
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

### Docker on Windows

On a Windows PC, BuildDog uses the Docker that the person already has
(`container/windows-docker.ts`, and `docs/windows-containers-plan.md` for the
whole plan). Each time that the place is asked, it looks in this order and
stops at the first Docker that answers:

1. `docker.exe` on Windows, on `PATH` or in Docker Desktop's install folder.
   When it answers with Linux containers, the place uses Docker on Windows.
   It wins when a distribution's Docker answers too (owner, 2026-12-13). When
   it is set to Windows containers, the place says that it needs Linux
   containers and is not ready.
2. Each WSL distribution except Docker Desktop's own (`docker-desktop` and
   `docker-desktop-data`), the default first, with the status script that
   every other place runs. The first one whose Docker answers is the one
   used. Docker Desktop's stand-in `docker`, in a distribution whose
   integration is off, prints a sentence rather than a version, so it is no
   answer.

When Docker on Windows is used, every step is a few direct calls to
`docker.exe` from TypeScript (`container/windows-docker-driver.ts`), each with
an argument array and never through a shell. A script that runs inside a
container is still one argument, the same script that the shell
implementation passes, and each step returns the same parsed result. The
chat's exec channel is `docker.exe start`, then a long-lived `docker.exe exec
-i … sh -s` whose pipes are the connection. What the session writes is held
until that exec is under way. A container made there keeps that
(`SavedContainer.dockerOnWindows`), beside its Docker context, and is never
looked for in a distribution.

When a distribution's Docker is used, every step for the place and for its
containers, the chat's exec channel included, runs in that distribution
through `wsl.exe -d <distro> --cd ~ --exec sh -s`, with the script on stdin
as an SSH machine's is (`wslHostRunner` in `docker-host.ts`). A container
keeps the distribution that made it (`SavedContainer.wslDistro`), as it keeps
its Docker context, so that it is never looked for in another engine. The
place's own steps (its caches and its GitHub sign-in) run in the distribution
that answered when the place was last asked.

When nothing answers and Docker Desktop is installed, the place says so and
offers Start, which opens Docker Desktop and waits until its Docker answers,
as the row offers Start for Colima on a Mac. Otherwise it says that Docker is
installed but not running if `docker.exe` or a distribution's `docker` is
there, and that nothing is installed if neither is. The manual checks for a
real PC are in `docs/windows-containers-checklist.md`.

## Paired devices and the phone

Since 2026-12-12 the owner's own devices learn of the desktop's SSH machines,
WSL distributions and containers made by hand from the desktop's shared list
of places (`places.list`), which reverses the earlier ruling that a paired
machine does not share its places (R65). The desktop carries those devices to
them, as below. A chat's own container is left out of that list, because the
chat is one of the desktop's chats that happens to run somewhere else, and it
is reached as follows. It works in four parts.

**The desktop lists the container's chat among its own chats.** The desktop's
server follows each chat container that it made, on the owner connection that
it already holds to the server in the container
(`server/desktop/container-chat-rows.ts`). It keeps the chat's row and
conversations, and writes them to `chat-container-rows.json` in its data
directory, so a stopped container's row is the one from the last time it ran.
A device reads them with `containerChats.list`, behind the capability
`container-chat-list`, with `conversation:read`. This is the one record that
names another machine's chat; AGENTS.md notes the exception.

**The desktop vouches for its devices.** When a device opens such a chat, it
asks the desktop's tailnet listener for a ticket that names the container by
the environment id of its server (`ws-ticket` with `environmentId`). The
desktop looks the id up among its own places, and refuses any id that it does
not know. A container made by hand is carried too, but only for the owner's
own device (`machine:operate` on the desktop), which learns it from the shared
list of places (`docs/compatibility.md`), and a stopped one is not started
from afar (owner ruling 2026-12-13, which widens the ruling of 2026-12-10
below). A container made by hand holds no chat of the desktop's, so a device
that is less than the owner's own there has nothing in it that it may do on
the desktop. The desktop's WSL distributions and SSH machines are carried under
the same two rules (owner ruling 2026-12-18): the owner's own devices only, and
nothing is started from afar. A guest device is refused as if the id were
unknown, and a distribution or an SSH machine whose server is not running now
is refused in words that say to start it on the desktop. The desktop finds such
a machine by the routes that its registry of environments holds for the id
(`wsl:<distro>`, or `ssh:<machine>` for a saved machine that is not a
container), and supplies the route itself. A distribution's server is the
desktop server's own (the WSL manager's `current`, which never starts one), and
an SSH machine's is reached through main only while it is connected. The
desktop starts a stopped chat container, checks that the server there still
has that id, and asks it for a device ticket on its owner connection
(`environment.deviceTicket`, the shell's alone, behind `device-tickets`, which
a container's, a distribution's and an SSH machine's server all serve).
Whatever a device may do on the desktop it is paired with, it may do in the
containers that it reaches through that desktop, and nothing more (owner
ruling 2026-12-10). A chat in such a container uses the same protocol as any
other chat on the desktop, so a device does in it what it does in any chat
there. The desktop names the device's grant as it stands there
(`carriedDeviceGrant`): the same scopes, and the owner's own only where the
device is the owner's own on the desktop (`machine:operate`). Deciding who
else reaches a machine (`access:manage`) is no device's on the desktop, so
it is no device's in the container either (`STUDIO_CARRIED_DEVICE_SCOPES`
holds every other scope). The server in the container admits the device as
`carried:<deviceId>`. It shows the owner's own device what it shows an owner,
as the desktop does, and lets it offer none of the shell's toolsets. A
device paired as less sees what any client sees, there as on the desktop.

**The desktop carries the traffic.** The device's socket on
`/tailnet/v1/environments/<id>/studio` is carried through the server's front
door to its window listener's `/device` path
(`server/desktop/container-relay.ts`). The desktop writes the request line and
the headers there; the device names nothing but the id. Main opens that front
door for a container that the desktop made, and for a saved SSH machine only
while it is connected. The socket counts against the device's 32 sockets,
keeps a chat container from resting and a WSL distribution's server from
stopping for being idle while it is open, and closes when the
device is removed or its grant changes (becoming the owner's own or no longer
being it included), or when the desktop's owner connection to that server
ends. The long-lived agents' container is carried only for the owner's own
devices, and is started first when it is stopped.

**A stale grant is refused.** A container that was made again has a server
with another id, so a ticket for the old id is refused, both by the desktop
and by the server there. The same check holds for a distribution or an SSH
machine whose server answers with another id.

A paired desktop's window lists those chats under "Container on <place>"
(`relay:<pairing>.<environmentId>` routes). It reads them from the desktop's
list, and opens a socket to a container only while that container's chat is
the one that the window shows, since opening it starts the container. An older
desktop answers without the capability, and its containers are simply not
listed. A ticket that an older desktop answers with its own path is refused
with the words to update it.

A paired desktop's New chat offers fresh containers only at its own
computer's places.

**The phone.** The phone lists a desktop's container chats beside its own
chats, from `containerChats.list`, when the desktop advertises
`container-chat-list`. A row is drawn as any chat's row, with the
container's glyph before the project and "Container on <place>" in its
spoken label, as the desktop's sidebar shows a chat that runs elsewhere.
Settle, Snooze, Mark unread and Move are not offered on it. Such a chat is
listed and opened under an id that names the container beside the desktop
(`mobile/src/features/conversations/containerChats.ts`), so every screen
of the chat reaches the server in the container.

Opening one asks `ws-ticket` with `{ environmentId }`, opens the path that
it returns and presents the same ticket in the hello, on a second
connection beside the desktop's own. The phone waits for the ticket as
long as a paired desktop does (four minutes), and the chat's header says
meanwhile that it is opening the container and that a stopped one can take
a few minutes to start. A 404 with words stops the chat with those words.
The phone holds the connection only while the chat is open on screen and
the app is in front (`holdCarriedStudio` in `mobile/src/api/desktopStudio.ts`).
Leaving the chat or putting the app in the background closes it, so the
container can rest, and coming back opens it again.

New chat on the phone offers "A fresh container on <desktop>" in its "+"
where the desktop advertises `chat-containers`, which it does only while
its containers are on. Picked, it takes the machine's place on the strip
as "Container on <desktop>", and Worktree and the branch leave it. Nothing
can be attached or scheduled while it is picked, since the container has
only its clone. The first version offers only the desktop's own computer as
the place, not its SSH machines. The phone cannot ask whether Docker
answers there, since the desktop does not publish its places on the Studio
protocol, and the agents' `container.places` is not served to a paired
device. A desktop
whose Docker is not running refuses the create in its own words.

## Agents

An agent starts a chat in a fresh container with the MCP tool
`conversation.create` and its `container: { place }`. It has the same shape
and rules as the protocol's create: no worktree, no `environment`, no skills
from this computer, and a project whose `origin` remote is cloned in. The
desktop's server sends it through the same request that New chat and the
phone make (`chat-container-requests.ts`), so the chat owns its container,
which rests and starts again as every chat's container does. The tool's
description says that each call makes a new container, and that the first
container at a place can take several minutes, because the image is downloaded
or built there first. The answer carries the chat's address,
`<environmentId>:<workspaceId>`, which the other conversation tools take as
`chat`. The calling agent is not told when the chat's turn ends, because
this desktop does not hear that chat's events. It follows the chat with
`conversation.wait` instead. A retry from the same caller with the same
request, sent while the first is still being made (as a client that gave up
waiting on an image build sends one), joins the first, so it makes no second
container. Nothing limits how many containers an agent makes.

The other conversation tools reach a container's chat by its `ssh:` route,
as they reach an SSH machine's chat, and act on the server in the container.
A container that rests cannot be asked anything, so the tools treat it the
way a window does (`studio-gateway.ts`):

- `conversation.send` starts the container first, as a message from a window
  does, and then sends.
- `conversation.read` starts it too, since the agent has no other copy of
  the chat to read. The container then rests again on its own clock.
- `conversation.settle`, `visit`, `mark_unread`, `snooze`, `highlight` and
  `auto_settle` start it, because the chat's record is in the container
  (`environment-chat-calls.ts`).
- `conversation.wait` and `conversation.interrupt` start nothing. The chat
  is found from its row as this desktop last read it
  (`container-chat-rows.ts`), and it reads as at rest, so a wait answers
  "idle" and an interrupt stops nothing.
- `conversation.create` with `environment` set to a chat's container is
  refused, because the container belongs to its chat alone.

`workspace.list` lists the chats in this desktop's containers under
`containerChats`, each by its address, so that an agent finds them where it
looks for chats. A paired device is not given them.

The read-only tool `container.places` lists where a container can be made:
this computer and each connected SSH machine, as Settings › Machines ›
Containers lists them (`container/container-places.ts`, asked through the
shell method `shell.container.places`). Each place says whether it is ready,
as New chat decides it (Docker answers and this build has a server for a
container), the line that Settings shows for it (`placeLine` in
`shared/containers.ts`), and whether its image is built already. It runs
only the status script, quietly, so it never starts Docker, installs
anything, signs in, or asks the person for a passphrase. It is served only
to this computer's own callers and the owner's own device, never to a
paired guest device, because it names every SSH machine that this desktop
reaches and runs ssh to each one (`tailnet-scopes.ts`). Starting Docker,
installing it, signing in to GitHub, the repository cache and deleting a
container have no tool: the owner has not decided what an agent may do
there without a person.

The agents' tools follow the gate that New chat's Container row follows:
the server's one `chatContainerRequests`, made only while containers are
on (`desktop-server.ts`). When they are off, the tool says so.

## Threat model

- **Kept out:** the host's folders (no bind mounts), the host's credentials
  of every kind, its SSH agent and keys, every Linux capability and any way to
  regain one.
- **Inside, by design:** the repositories cloned there, whatever an agent
  downloads, the agents' settings, history and sessions of that container, and
  the logins that every chat container on the host shares. An agent in any of
  them can read those logins, use them, change them and send them anywhere: the
  network is full. They stay when a container is deleted, and Delete says so.
- **Kept from the other containers:** each CLI's settings, hooks, MCP servers,
  history and sessions, and git's configuration. The volume that they share
  holds login files and the locks beside them. None of the CLIs runs anything from there, with one exception.
  **OpenCode** reads its login file for more than logins: an entry of the kind
  `wellknown` names an address that OpenCode fetches settings from, and those
  can hold an MCP server, which is a command. So an agent in one container that
  writes such an entry can run a command in another container on the host, once
  OpenCode starts there.
- **A container from before** (Logins) shares whole folders with the others from
  before, so an agent in any of those can read and change the settings, hooks
  and history of them all.
- **Inside, read-only:** the host's agent cache, so no container can change
  the agent CLIs that another container runs. Only the helper that installs
  an agent writes to it, from npm or the CLI's own script over the network,
  with nothing else mounted.
- **Inside, read-only:** the host's repository cache, so an agent in any
  container on that host can read every repository that a container there has
  cloned. It could already fetch each of them with the shared logins. An
  address that carries a token or a password is cloned directly, never through
  the cache, so neither the credential nor that repository reaches it. No
  container can write to the cache: it is mounted read-only. The helper that
  writes to it mounts the logins volume read-only, and its git reads no
  configuration from there, so a git setting that an older container put there
  cannot run a command in it. Only the GitHub CLI reads there, its login file
  (its folder, for an older container), to answer git with its login (`gh auth git-credential`, which runs nothing that
  its configuration names).
- **BuildDog's server** sits in the image's `/opt/builddog`, owned
  by the agent's user, as it was in the home before. This is no change: the
  agent could already change its own container's server (the known gap below).
- **The published image:** a place trusts the GitHub container registry of
  BuildDog's own organisation for the image, as an installed app trusts the
  same organisation's releases for its updates. A pulled image is used only
  when its recipe label is the recipe that the app works out, which catches a
  mistake, not an attacker who can push there. The registry sees which places
  pull which build's image, as the releases page sees downloads.
- **A chat's own container:** any client allowed to start a chat
  (`conversation:create`) can now cause the desktop to make a container,
  pull or build the image there and clone the project from its remote, at this
  computer or at a connected SSH machine. It is held to the same ceiling as
  any chat it starts. Nothing new reaches the container: it gets the same
  logins volume and cache as one a person makes. An agent on this desktop
  can do the same through its `conversation.create` tool, held to its own
  ceiling, and with no limit on how many containers it makes.
- **A paired device in a chat's own container:** the desktop vouches for it,
  so the server in the container trusts the desktop's word about who the
  device is and what it may do. Nothing in the container says who the device
  is: the desktop names it, on its own owner connection, in a single-use
  ticket. A device that is removed, or whose grant changes, loses its socket
  at once. A device reaches only containers that this desktop made for a
  chat, by id, and only with the grant that it holds on this desktop. The
  owner's own device on the desktop is the owner's own in the container too,
  so it can open a terminal there, run git and the CLIs' sign-ins, and read
  and write any file in the container. That gives it nothing new. The
  container is the sandbox: it holds its clone and the logins that
  every container on its host shares, and the desktop's owner can already
  reach all of that from the desktop, which is the less protected machine (a
  terminal there runs `docker` and the person's own `ssh`). A device paired
  as less than the owner's own gets no more in the container than on the
  desktop: the same scopes, no owner's method and the view that any client
  gets. An agent in the container can drive that container's server (the
  known gap below), so it can see what a carried device does there, as it
  can see the chat itself.
- **The desktop's extensions in a chat's container:** each runs there with
  the access that the person approved at the desktop, without being asked
  again, because the container is made by the person's own desktop for the
  person's own chat. A worker there reaches the container only: its clone,
  the logins volume and the network, never the desktop's own files. Its
  approval covers only the files that were approved, which the container's
  server checks as any server does.
- **Known gap:** the agent and BuildDog's server run as the same user, so an
  agent can drive its own container's server. The desktop already holds that
  server to what it holds an SSH machine's server to.

## Containers from the first cut

The first cut's per-chat containers are not migrated. Their records still
read as container machines: each is listed in Settings › Machines and can be
deleted there.

## Left for later

- Fresh containers on a paired desktop's New chat, and at the desktop's SSH
  machines on the phone's.
- A list of the places where a desktop can make containers, which its
  devices can read, so that the phone offers a fresh container only where
  Docker answers.
- A paired desktop keeps the socket to a container only for the chat that it
  shows, so a chat open in a pane beside it reconnects when it is shown.
- The disk that stopped chat containers hold, with one button to clear the
  ones whose chats are settled.
- Signing in to an agent at a place, for its chat containers, without a
  container made by hand. Today that is a hand-made container's Sign in, or a
  chat's own sign-in failure. GitHub has its own button on the place's row.
- Copying a repository on this computer into a container.
- Saving a container and moving it to another machine.
- A credential proxy that keeps even the logins out.
- Network allow-lists.
- A project's devcontainer or Dockerfile as the image.
