# Containers on Windows

Implementation plan, 2026-12-13. Status: approved by the owner on 2026-12-13,
to be built on the feature branch `feat/windows-containers`.

## Decision

On a Windows PC, BuildDog makes a chat's container with the Docker that the
person already has. It finds that Docker where it is and runs the `docker`
command next to it:

- **Docker on Windows** (Docker Desktop, or any engine whose `docker.exe`
  answers on Windows). BuildDog runs `docker.exe` from Windows. Docker Desktop
  picks its own back end, WSL 2 or Hyper-V, and BuildDog neither knows nor
  cares which. The person needs no WSL distribution of their own, and Docker
  Desktop's WSL integration setting does not matter.
- **Docker Engine inside a WSL distribution**, with nothing answering on
  Windows. BuildDog runs its existing shell scripts inside that distribution
  through `wsl.exe`, the way that it already installs and starts its server
  there (`src/main/hosts/wsl-runner.ts`).
- **A Mac, Linux and SSH machines** do not change.

When both answer, BuildDog uses the Docker on Windows.

Why this and not something else:

- It reuses what the person already has. There is nothing to install and no
  setting to find.
- It is the established pattern on Windows. The widely used dev-containers
  tooling calls the Windows `docker` command by default, and runs the docker
  commands inside a distribution only for people whose engine lives there.
- It needs no relay of a socket or a named pipe between Windows and WSL.
  People do build those relays, but reports show that they break when Docker
  Desktop updates.
- Running the scripts through the `sh.exe` that ships with Git for Windows
  was considered and turned down. It depends on Git for Windows being
  installed, and Git's shell rewrites Linux paths such as `/home/node` into
  Windows paths unless that is turned off.

## What a container needs from its host

Most of the work for a container already happens inside Linux containers, so
it runs the same on any host. Cloning, installing an agent, the repository
cache and the GitHub sign-in check all run as scripts inside the chat's
container or a helper container. The host only passes such a script to
`docker run --rm … sh -c <script>` or `docker exec … sh -c <script>` as one
argument. Every volume is a named Docker volume, and no host path is mounted,
so nothing needs a Windows path translated.

What the host itself does is a thin layer of docker calls with a little
shell around them (`container-scripts.ts`):

| Step                                                       | Docker calls                                                                  |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Status                                                     | `docker version`, `docker context show`, `docker image inspect`               |
| Architecture                                               | `docker version`                                                              |
| Pull                                                       | `docker pull`, `image inspect`, `tag`, `image rm`                             |
| Build                                                      | `docker build -` with the context on stdin                                    |
| Run                                                        | four `docker volume create`, then `docker run -d`                             |
| Prepare logins                                             | `docker exec … sh -c`                                                         |
| The chat's connection                                      | `docker start`, then `docker exec -i … sh -s` for as long as the chat is open |
| Stop and remove                                            | `docker inspect`, `docker stop` or `docker rm -f`, `docker volume rm`         |
| Helper steps (agents, repositories, GitHub, unpushed work) | one `docker run --rm` or `docker exec` with a script as its last argument     |

The steps that carry extensions to a container whose server is too old for
`extension-upload` are not needed on Windows. A Windows place has no such
old containers.

## The work

### 1. Windows offers this computer as a place

- `containersOn` (`src/shared/ssh-preview.ts`) answers yes on Windows too. It
  no longer depends on SSH machines being on.
- `containerPlacesNow` (`container-places.ts`) lists this computer on Windows.
- Settings names the place "this PC".
- `docs/design/container-chats.md` drops "not Windows itself" and describes
  the two kinds of Docker on Windows. "Containers in WSL" leaves the list of
  later work.

### 2. Finding Docker on Windows

The status check asks, in this order, and stops at the first one that
answers:

1. `docker.exe`, looked for on `PATH` and in Docker Desktop's install folder
   (`%ProgramFiles%\Docker\Docker\resources\bin`). If
   `docker version --format {{.Server.Version}}` answers, the place uses
   Docker on Windows.
2. Each WSL distribution except Docker Desktop's own (`docker-desktop` and
   `docker-desktop-data`), with the existing status script. The first one
   whose Docker answers is the one used. In a distribution where Docker
   Desktop's integration is off, `docker` is a stub that prints an error, and
   that does not count as an answer. It does not need to, because step 1 has
   already found the Docker on Windows.
3. If neither answers and Docker Desktop is installed, the place says that
   Docker is installed but not running, and offers Start, which opens Docker
   Desktop, as the row offers Start for Colima on a Mac. If nothing is
   installed, it links to Docker's installer.

If Docker Desktop is in Windows-containers mode (`{{.Server.Os}}` is
`windows`), the place says that it needs Linux containers and is not ready.

The choice is worked out again each time that the status is checked, so
starting Docker Desktop later moves the place over to it. A container
remembers which Docker made it, as it already remembers its Docker context,
so that it is never looked for in the wrong engine.

### 3. Docker inside a WSL distribution

This is a new `HostRunner` (`docker-host.ts`) built on `wsl-runner.ts`'s
`spawnShell`. The scripts do not change. Every step, the chat's connection
included, works as it does on an SSH machine, with `wsl.exe -d <distro>` in
place of `ssh`.

### 4. Docker on Windows

Windows has no `sh`, so the host steps above become direct calls to
`docker.exe` from TypeScript, each with an argument array and never through a
shell. A script that runs inside a container stays one argument, as it is
today.

- Put the host steps behind one interface, with a method for each step in the
  table. The first implementation wraps today's scripts and parsers, and it
  serves a Mac, Linux, SSH machines and WSL. Moving the callers onto this
  interface changes no behaviour, and it goes in on its own, before the
  Windows implementation.
- The second implementation calls `docker.exe` directly, and it returns the
  same results that the parsers return today, so that the callers cannot tell
  the two apart.
- The chat's connection on Windows is `docker.exe start`, followed by a
  long-lived `docker.exe exec -i … sh -s` whose pipes are the connection, as
  they are today. The `sh -s` runs inside the container.

This means that there are two ways to drive Docker: shell scripts and direct
calls. A new host step has to be written for both. The table above is short,
and new steps mostly run inside a container, where they are written once.

### 5. Tests

- The Windows implementation is tested with a stand-in `docker.exe`, a small
  Node script that records the arguments that it is given and prints set
  answers.
- The WSL runner is tested with a plain `sh` in place of `wsl.exe`, as the
  WSL server's tests already are.
- The Docker suites (`STUDIO_TEST_DOCKER=1`) go on running on Linux and macOS.
  The hosted Windows runners cannot run Linux containers, so there is no
  Windows Docker suite in CI.
- A new manual checklist, `docs/windows-containers-checklist.md`, covers a
  real PC. It checks Docker Desktop with WSL integration off, Docker Engine in
  a distribution without Docker Desktop, both at once, and Docker Desktop
  stopped. In each case, it checks a chat in a container from a Windows
  project and from a WSL project, the pull of the published image, and
  deleting the chat.

## Order of the pieces

The work is a feature branch, with each piece as its own pull request into it:

1. Windows lists this computer as a place, the detection, and the WSL runner.
   This alone gives containers to anyone whose Docker answers inside a WSL
   distribution.
2. The interface for the host steps, with today's scripts behind it. This
   changes no behaviour.
3. The direct `docker.exe` implementation, and Start for Docker Desktop.
4. The design doc and the checklist.

## Not in this plan

- **A Windows PC as an SSH machine.** SSH on Windows opens `cmd` or
  PowerShell, and BuildDog's SSH machines run Linux or macOS
  (`docs/design/studio-server.md`). Someone with a Windows PC runs BuildDog
  on it.
- **Podman.** Its `docker` command and its API are close to Docker's, but they
  are untested here. A place that has Podman says what it found. Other engines
  that ship the real `docker` command work as Docker already. Colima on a Mac
  stays as it is.
- **A choice between two Dockers on one PC.** BuildDog uses the Docker on
  Windows. A setting can come later if someone needs the other one.
- **Windows containers**, as opposed to Linux containers on Windows.

## The owner's answers

The owner asked that BuildDog use the person's own Docker in every case: Docker
Desktop on Windows without depending on WSL, and an engine inside WSL as
well. The pushback was about cost. Direct `docker.exe` calls are a second way
to drive Docker, and every host step has to be kept in step with its script.
Running only through WSL, or through Git for Windows' `sh.exe`, would be
cheaper, but the first fails the owner's rule and the second is brittle. The
owner settled on this plan, which covers both cases.

- When both a Docker on Windows and a Docker in WSL answer, use the one on
  Windows? Recommended: yes. **Owner: yes.**
- Offer Start for a stopped Docker Desktop, as the row does for Colima?
  Recommended: yes. **Owner: yes.**
