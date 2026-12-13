# Containers on Windows: the manual checklist

What the automated suites cannot show about chat containers on a Windows PC
(`docs/windows-containers-plan.md`, `docs/design/container-chats.md`),
checked by hand before a release that changes them. The tests run the Windows
steps against a stand-in `docker.exe` and a plain `sh` in place of `wsl.exe`.
The Docker suites run on macOS and Linux only, because the hosted Windows
runners cannot run Linux containers. This list covers a real PC.

Use a PC that you are allowed to install software on. The examples call its
WSL distribution `Ubuntu`.

## Before each setup

1. Quit BuildDog. In PowerShell, run `docker ps -a --filter label=sprintengine.studio.container`
   with each Docker that is there, and note what it lists, so that you can
   tell what the checks made.
2. Open BuildDog and go to Settings › Machines › Containers.

## The checks for each setup

Run these checks in each of the four setups below.

1. Look at the row for this PC.
   Expect: the line that the setup names, and no other place's words.
2. New chat, then "+" ▸ Container, with a project that lives on Windows (a
   folder such as `C:\Users\dev\code\acme`). Send a message.
   Expect: the chat says that it is downloading BuildDog's container image the
   first time, then that it is starting the container and the server, and the
   agent answers. In the log, the image was pulled from the published
   repository and was not built.
3. The same with a project that lives in WSL (a folder under
   `\\wsl$\Ubuntu\home\dev\`).
   Expect: the same as step 2, with no second download.
4. Leave a chat idle until its container is stopped, then send to it again.
   Expect: the container starts again and the chat answers.
5. Delete each chat, and say yes to deleting its container.
   Expect: the chat and its container are gone. The `docker ps -a` from
   before lists only what it listed then, and `docker volume ls` has no
   `sprintengine-…-home` volume for the deleted container.

## Setup 1: Docker Desktop, with its WSL integration off

In Docker Desktop's settings, turn off WSL integration for every
distribution, so that `docker` in `Ubuntu` prints Docker Desktop's sentence
about the integration.

Expect on the row: "Docker <version> is running, so it can make containers."
Every check above runs with `docker.exe` on Windows. In Docker Desktop's
Containers list, the chat containers appear while they run.

## Setup 2: Docker Engine in a distribution, with no Docker Desktop

Quit Docker Desktop and uninstall it, or use a PC that never had it. Install
Docker Engine in `Ubuntu` and start it (`sudo service docker start`).

Expect on the row: "Docker <version> is running, so it can make containers."
Every check above runs inside `Ubuntu`, so `docker ps` in `Ubuntu` lists the
chat containers.

## Setup 3: both at once

Run Docker Desktop with WSL integration off, and Docker Engine in `Ubuntu`.

Expect: Docker on Windows is used, as in setup 1. Then quit Docker Desktop,
open Settings › Machines › Containers again, and check that the row now
names the Docker in `Ubuntu`. A container that Docker Desktop made is not
looked for in `Ubuntu`: its chat cannot reach its container until Docker
Desktop runs again, and the container is not deleted.

## Setup 4: Docker Desktop installed and stopped

Quit Docker Desktop, and make sure that no distribution has a Docker of its
own that runs.

Expect on the row: "Docker Desktop is installed but not running, so it cannot
make containers yet." and a Start Docker Desktop button. Press it.
Expect: Docker Desktop opens, the row shows Starting Docker Desktop until its
Docker answers, and then the row says that Docker is running. Then run the
checks above.

## Windows containers

In Docker Desktop, switch to Windows containers.

Expect on the row: Docker on this PC is set to Windows containers, and
BuildDog needs Linux containers. No container can be made. Switch back to
Linux containers before you go on.
