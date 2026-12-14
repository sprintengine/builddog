# <picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/logo-dark.png"><img alt="BuildDog" src="docs/images/readme/logo-light.png" height="64"></picture>

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**Run any coding agent on any of your machines, or in a container that is thrown
away afterwards, from one app or from your phone.**

BuildDog is a home base for the coding agents you already use, such as Claude
Code and Codex. You chat with an agent about a project, it does the work, and
you watch what it changes. It is free, and it needs no account.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme/hero-dark.png">
  <img alt="A chat in BuildDog: the sidebar lists chats by project beside the app rail, and the reply explains a symplectic integrator with typeset maths" src="docs/images/readme/hero-light.png">
</picture>

## Every machine you own, in one list

Pair your computers over your own [Tailscale](https://tailscale.com) network,
and every chat on every one of them shows up in one list. Start a chat on any
machine, and the agent runs there, with that machine's files, tools and git.

A Linux server works too. Add it as an SSH machine, and BuildDog installs and
starts its own server there for you. Agents keep working on it while your
laptop is closed.

## A container for each chat

A chat can run in a Docker container of its own. BuildDog makes the container
when the chat starts and removes it with the chat, so the agent can do whatever
it needs to without touching your machine. The container can run on your own
computer or on any SSH machine that has Docker.

## Built to be extended

Install plugins and skills from the marketplaces, or build an extension of your
own. You can describe the extension you want and have an agent build it with
you. Extensions can add panels, tools and themes, and each one asks before it
does anything sensitive.

<p>
  <img alt="The plugin marketplace" src="docs/images/readme/plugins.png" width="49%">
  <img alt="The Extensions home, with Build your own extension" src="docs/images/readme/extensions.png" width="49%">
</p>

The [extension SDK](packages/extension-sdk) and the
[conversation protocol](packages/conversation-protocol) are published, so
your own apps and scripts can drive BuildDog as well.

## Your phone

The phone app puts every chat on every paired computer in your pocket. You can
read along, reply, steer an agent while it works, and start a new chat on any
project. The phone talks straight to your computers over Tailscale, with no
server in between.

<p>
  <img alt="A chat on the phone in dark mode: four subagent cards, two still working, and a follow-up queued on the desktop until the turn ends" src="docs/images/mobile/chat-subagents-queued-dark.png" width="24%">
  <img alt="A failing test run's output in a chat on the phone, with the exit code and the failing assertion" src="docs/images/mobile/chat-tool-output-dark.png" width="24%">
  <img alt="The phone's composer in light mode, about to steer a message into the turn that is running" src="docs/images/mobile/composer-steer-light.png" width="24%">
  <img alt="The phone's Settings: paired desktops, shared web servers, notifications and steering" src="docs/images/mobile/settings-light.png" width="24%">
</p>

The phone app is not in the app stores yet. To build it, see
[mobile/README.md](mobile/README.md).

## What the agents get

- **Several agents at once.** Run different agents side by side on the same
  project. A chat can also send work off to several agents and collect what
  they report back.
- **A worktree each.** Every chat can work in its own copy of the repository.
  Finished copies are reset and reused, so the next chat starts quickly.
- **A browser.** Agents open, read and click through pages in a built-in
  browser, and you can watch what they see.
- **A canvas.** Ask for a diagram, and the agent draws it on a board beside the
  chat. Move things around, and the agent reads your changes back.

![The agent's colour-coded pipeline diagram open on a canvas next to the chat](docs/images/readme/canvas.png)

BuildDog drives Claude Code, Codex, Cursor, Grok Build, Kimi Code, Muse Code and
OpenCode, and any other command-line tool through a plugin manifest (see
[resources/plugins/](resources/plugins/)). It uses the agents' own sign-ins and
never calls a model with an API key of its own.

## Install

Installers for macOS, Windows and Linux are on the
[Releases](https://github.com/sprintengine/builddog/releases) page. An installed
app keeps itself up to date.

To build it from source, you need Node 22 and npm:

```
git clone https://github.com/sprintengine/builddog.git
cd builddog
npm ci
npm run dev
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers the rest: packaging, the checks that a
pull request has to pass, and how the code is laid out.

## Uninstalling

You can simply delete the app. While it runs, BuildDog adds hooks and an MCP
server entry to the repositories that you open, and it takes them out again
every time it quits. It keeps its own files in `~/.builddog` and in its data
folder: `~/Library/Application Support/BuildDog` on macOS, `%APPDATA%\BuildDog`
on Windows, and `~/.config/builddog` on Linux.

## Licence and contributing

BuildDog is released under the [MIT License](LICENSE). Contributions are
welcome, and there is no CLA. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and
the [Code of Conduct](CODE_OF_CONDUCT.md) first. Report security problems
through [SECURITY.md](SECURITY.md), not the issue tracker.
