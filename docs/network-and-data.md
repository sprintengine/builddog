# Network and data

This document is for a security reviewer who needs to know what BuildDog sends
over the network, to whom, and how an organisation can stop it. It lists every
connection that the shipped desktop app makes by itself, every connection that
it makes because a person asked for it, and every port or socket that it
listens on. For each one it says what is sent, when it happens, and which
setting or managed-policy key stops it. The policy keys are described in
[docs/managed-policy.md](managed-policy.md).

Keep this document up to date in the same change whenever an outbound call is
added or changed.

## The short version

- **There is no telemetry, analytics or crash reporting.** BuildDog includes no
  analytics or error-reporting library, and it never starts Electron's crash
  reporter. Its diagnostics log is written to the local disk and is never
  uploaded.
- **Every listener binds to loopback, a Unix socket or a named pipe.** The one
  exception is the remote-control gateway, which binds to the machine's
  Tailscale interface. It is off by default, and the managed policy can keep it
  off.
- **The app's own feeds are files on GitHub.** BuildDog reads a few lists from
  public repositories of its own, and each one can be switched off or pointed
  at an internal mirror by the policy.
- **Every window is sandboxed.** The app's own windows, the windows that show
  outside content and the browser pane all run with Chromium's sandbox and
  context isolation. The app's own windows also carry a strict
  Content-Security-Policy that allows no outside host, except a WebSocket to
  a BuildDog on a paired machine. A window's request for
  a permission is refused unless the app itself needs it, such as the
  microphone for dictation in the app's own page.
- **Code goes to an AI vendor only through the agent CLIs.** BuildDog starts the
  agent CLIs (Claude Code, Codex and the others), and each CLI talks to its own
  vendor under the organisation's own agreement with that vendor. BuildDog does
  not proxy or copy that traffic. The policy can limit which CLIs may run, pin
  their environment (for example to route Claude Code through Amazon Bedrock),
  and turn their telemetry off.

## 1. The app's own feeds

These are public files in the project's own GitHub repositories. Nothing in
these requests identifies the person or the machine: there are no cookies, no
tokens and no ids, only the address and, for some, an ETag that lets the server
answer "not changed".

| Feed                      | Host and file                                                                                                                                                                                                                                       | What is sent                                                                                              | When                                                                                                                                                                                                                                              | What stops it                                                                                                                                                                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App updates               | `github.com/sprintengine/builddog` releases, through electron-updater, which follows GitHub's redirect to its release storage                                                                                                                       | The request for the update manifest of the chosen channel, and the installer when the person downloads it | Once at start, then hourly, on waking from sleep, and when the app regains focus after half an hour. Installers are downloaded only when the person presses Download or has turned automatic downloads on.                                        | `limits.updates.enabled: false`, or `limits.updates.feedUrl` for an internal feed. `limits.updates.allowNightly: false` keeps the stable channel.                                                                                                                                            |
| Recommended skill sources | `raw.githubusercontent.com/sprintengine/studio-releases/main/sources.json`                                                                                                                                                                          | A GET with an ETag                                                                                        | 15 seconds after the window opens, then hourly                                                                                                                                                                                                    | `limits.feeds.skillSources` (off or a mirror). The variable `BUILDDOG_SOURCES_FEED_URL` is ignored under a policy.                                                                                                                                                                           |
| Skill source updates      | `github.com` for the repositories of the skill sources that are always listed (`sprintengine/studio-releases` and `anthropics/claude-plugins-official`), read with `git ls-remote` and `git fetch`, or through `api.github.com` when git is missing | The repository's address. If the person saved a GitHub token, git sends it to github.com.                 | At most hourly, on the same timer as the feed above                                                                                                                                                                                               | `limits.feeds.skillSources.enabled: false` stops this check too.                                                                                                                                                                                                                             |
| Agent model list          | `raw.githubusercontent.com/sprintengine/builddog/main/src/shared/cli-model-manifest.json`                                                                                                                                                           | A plain GET                                                                                               | With each model discovery: 10 seconds after start, and when the person re-checks or installs a CLI. At most hourly.                                                                                                                               | `limits.feeds.modelManifest` (off or a mirror). Off, the app uses the list that it shipped with.                                                                                                                                                                                             |
| Plugin marketplace        | `raw.githubusercontent.com/sprintengine/studio-releases/main/marketplace.json`                                                                                                                                                                      | A GET with an ETag                                                                                        | When a person opens the connectors or the installed extensions, and when an agent uses the marketplace tool                                                                                                                                       | `limits.feeds.marketplace` (off or a mirror). Off, the copy that ships with the app is used. The variable `BUILDDOG_MARKETPLACE_REGISTRY_URL` is ignored under a policy.                                                                                                                     |
| Extension catalogue       | `raw.githubusercontent.com/sprintengine/extensions/main`: the catalogues, the publishers, the release lock and the list of withdrawn extensions                                                                                                     | A plain GET, with credentials left out and redirects refused                                              | When a person browses or installs. Once an extension from a catalogue is installed, the list of withdrawn extensions is read 5 seconds after start and then every 6 hours, and updates are checked 60 seconds after start and then every 6 hours. | `limits.feeds.extensionCatalogue` (off or a mirror), which also stops the withdrawn list and the updates. `limits.extensions.autoUpdate: false` stops only the updates. The variables `BUILDDOG_EXTENSION_CATALOGUE_BASE` and `BUILDDOG_EXTENSION_GIT_FILE_URLS` are ignored under a policy. |
| Public agent registry     | `cdn.agentclientprotocol.com/registry/v1/latest/registry.json`, which the Agent Client Protocol's project publishes                                                                                                                                 | A plain GET, with credentials left out and redirects refused                                              | When a person opens the list of agents that they can add, and when they install or update one from it. Never in the background.                                                                                                                   | `limits.feeds.agentRegistry` (off or a mirror), and `limits.agents.allowCustom: false`, which turns off every agent that a person adds.                                                                                                                                                      |

## 2. Third parties that the app contacts by itself

| What                    | Host                                                                                                                                               | What is sent                                                                                                                                  | When                                                                                                                                                                       | What stops it                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Agent CLI version check | `registry.npmjs.org/<package>/latest`, for the CLIs that are published on npm (Claude Code, Codex, Grok and OpenCode)                              | The package name only. The installed version is compared on the machine and never sent.                                                       | 15 seconds after start and then hourly, one request for each installed CLI, cached for an hour. Also when the person presses Check again or Update.                        | The setting Check for CLI updates, and the policy's `settings.checkCliVersions`. Locked off, nothing is requested. The same goes for `limits.installs.enabled: false`. |
| Catalogue pictures      | Whatever https host a catalogue or marketplace entry names for its logo, and `avatars.githubusercontent.com` for the account behind a skill source | A GET with no credentials. Addresses that are bare IP addresses or local names are refused, and the answer must be an image under a size cap. | When a window shows a catalogue, a plugin or a skill source. Each picture is read once and kept in memory. The window itself never contacts these hosts.                   | `limits.catalogueImages.enabled: false`. Each entry then wears its initials.                                       |
| Spelling dictionaries   | Chromium's dictionary server, run by Google                                                                                                        | A request for the dictionary of the window's language                                                                                         | On Windows and Linux, the first time that a window or a page in the browser pane needs a dictionary. On macOS the system's spellchecker is used and nothing is downloaded. | `limits.spellcheck.enabled: false`, or `limits.spellcheck.dictionaryUrl` for an internal copy.                     |

The model price list on the usage page, and the icons of MCP servers, ship with
the app. Neither is fetched.

## 3. What the person configured or asked for

These connections happen because a person, or an agent working for them, asked
for them. Each goes only where the person pointed it.

- **An agent from the public registry.** When the person installs or updates
  one, BuildDog downloads its program from the https address in the registry's
  entry, or runs `npm install` for its package, which asks the npm registry that
  the person's npm is set to. Nothing about the person or the project is sent.
  The agent's own traffic is then its own, as for any agent CLI. Policy:
  `limits.installs.enabled: false`.
- **The agent CLIs.** Each CLI talks to its own vendor, with the person's own
  sign-in or key, under the organisation's agreement with that vendor. Some CLI
  profiles point Claude Code at another provider's compatible endpoint, such as
  `api.z.ai` or `api.moonshot.ai`. Policy: `limits.agents.allow` chooses which
  CLIs may run, `limits.agents.env` pins their environment, and
  `limits.agentTelemetry.enabled: false` starts each one with the switches that
  turn its telemetry off. Only some CLIs document such a switch, and
  docs/managed-policy.md says which. BuildDog also starts a CLI by itself, with
  no chat open in front of the person: to write the title of a chat, to ask
  which models the CLI offers, and to ask Claude Code and Codex where the
  account's usage limits stand when the person looks at them. The request for a
  title sends the text that the title is written from. Reading the usage limits
  sends no message.
- **Agent work that nobody is watching.** BuildDog also gives agents work with
  nobody at the window, because someone set it up earlier. It runs the
  scheduled agents, the routines of projects and of dog bots, and the messages
  that a person scheduled for later, each at its time. A policy can stop all of
  those with `limits.schedules`. It wakes a chat when
  there is news about a pull request that its agent asked it to watch. It
  carries on a chat that a usage limit stopped once the limit resets, which
  Settings can turn off, and work that a restart cut short. Each of these is an
  ordinary message to the agent CLI, which goes to that CLI's vendor.
- **Tools that an agent offers to install.** An agent can offer the person one
  of a few command-line tools, such as `gh`. The command comes from a list that
  ships with BuildDog, and it runs in a terminal that the person can see, after
  they press the button. Policy:
  `limits.installs.enabled: false`.
- **MCP servers.** BuildDog writes the MCP servers that the person chose into
  each CLI's configuration, and the CLI connects to them. BuildDog itself does
  not connect to them.
- **Installing and updating agent CLIs.** On the person's request, BuildDog
  runs the CLI's own installer or `npm install -g`, or `brew`. Several vendors
  publish an installer script, which is downloaded and run, as the vendor
  documents. BuildDog installs, updates and starts only the CLIs that
  the policy's `limits.agents.allow` lists. With `limits.installs.enabled: false`
  it installs and updates none.
- **Container chats.** The container image comes from
  `ghcr.io/sprintengine/builddog-container`, or is built on this machine from a
  Node image pinned by digest. On a Mac that has Homebrew and no Docker,
  BuildDog runs `brew install colima docker` when the person presses Install,
  unless the policy sets `limits.installs.enabled: false`.
  The image's build downloads packages from Debian, and
  GitHub's CLI from its releases on `github.com`, whose SHA-256 is checked.
  Inside the container, the agents are installed from npm at pinned
  versions, Cursor and Kimi Code from the vendors' versioned downloads with
  their published SHA-256 checked, and Muse from the vendor's script, because
  that vendor publishes no versioned build. Policy:
  `limits.containers.enabled: false`, and the allow list.
- **Dog bots.** Their container is built on this machine and never
  published: a Node image pinned by digest, packages from Debian,
  `agent-browser` from npm at a pinned version, and Chrome for Testing from
  Google, whose SHA-256 is checked. The browser in it then connects to whatever
  sites the agents and the person open. When a dog bot uses a key for a web API
  that the person gave it, the desktop itself makes that request, over https and
  only to the sites that the person saw on the card. When the person turns it
  on, dog bots also read, start and write to chats on the machines that this
  one reaches, over the same connections as the rest of the app. Policy:
  `limits.longLivedAgents.enabled: false`, or
  `limits.longLivedAgents.workWithChats: false` for the other chats alone.
- **Web requests with a secret.** An agent in any chat can ask the person for a
  password or a key to use on named websites. If the person gives it, BuildDog
  makes the agent's requests to those sites itself, over https and only to the
  sites that the person saw on the card, and the agent never sees the value. An
  agent can also ask for a secret as a file, for a command that needs it. The
  value is then a private file in the data folder, which the agent can read, and
  the card says so. Either value is kept for 24 hours at most. It goes sooner
  when the person forgets it, or when the chat is settled or deleted. No policy
  key turns this off.
- **WSL and SSH machines.** BuildDog downloads Node.js from `nodejs.org` for the
  server that it installs there, at a pinned version whose SHA-256 is checked,
  and connects over the person's own SSH configuration. Policy:
  `limits.sshMachines.enabled: false` stops all of this for SSH machines.
- **GitHub.** With the token that the person saved, or the one from their
  shell or from `gh`, BuildDog calls `api.github.com` to check a token when
  it is saved and read whose it is, to list repositories, create a repository,
  search for skills and read skill repositories, and uses git over https to
  clone and push. In the fallback path that reads a skill
  repository without git, the token is also sent to `raw.githubusercontent.com`
  for the files of that repository. Pull requests are read and opened through
  the person's own `gh`, which keeps checking the open ones every one to ten
  minutes while their chats are recent. The token is never put into an agent's
  environment by BuildDog.
  With the policy's `limits.skills.allowSources`, skill and plugin repositories
  that the list leaves out are not read, not even to look for updates. Before
  BuildDog reads one that is on the list, it asks `github.com` for the
  repository's page, or `api.github.com` with the token, to learn whether the
  repository has moved.
- **GitLab and Gitea.** BuildDog lists repositories and opens merge requests and
  pull requests there through the person's own `glab` and `tea`, which talk to
  the servers that the person signed in to. BuildDog holds no token for them.
- **Installing the CLIs of GitHub, GitLab and Gitea.** When the person asks for
  it in setup, BuildDog installs `gh`, `glab` or `tea` with Homebrew. Without
  Homebrew, it installs only `gh`: it asks `api.github.com` for the latest
  release and downloads it from `github.com`, and checks it against the
  checksums that GitHub publishes. Policy: `limits.installs.enabled: false`.
- **Git.** Fetch, pull and push run on the remotes of the person's own
  repositories, when the person or an agent asks. BuildDog also fetches by
  itself, so that work starts from current code: when a new chat starts in a
  project's main checkout, when it makes a worktree, and when a chat moves to
  another machine. No policy key turns this off.
- **A project's knowledge base on GitHub.** When the person chooses a repository
  as a project's knowledge base, BuildDog clones it from `github.com` with the
  person's own `gh` or git credentials, and pulls it before a chat in that
  project starts. No policy key turns this off.
- **The browser pane.** It loads the sites that the person or an agent opens,
  like a browser does. Policy: `limits.browser.enabled: false`.
- **Extensions.** An extension that runs a worker runs as a program of its own
  and can reach the network. Extensions that only draw a panel reach nothing
  outside BuildDog. An extension's calls to GitHub and to services whose keys
  it stores go through BuildDog, which holds the token and sends it only to the
  host that the key was saved for. The files of an extension are fetched with
  git from the repository that its catalogue entry names, when it is installed
  and when it updates. A mirror of the catalogue moves the lists and not these
  files, unless its entries name other repositories. Policy: `limits.extensions`
  (off, an allow list, catalogue only, no development loading, no workers).
- **Remote control.** When the person turns it on, BuildDog reaches paired
  machines over the tailnet with each machine's device token, checks every five
  minutes that they can be reached while a window is looking, lists the
  tailnet's machines through the `tailscale` command, and reads the paired
  machines' usage counts for the usage page. A window opens the paired
  machines' chats over the same connection. Policy:
  `limits.remoteControl.enabled: false`, which stops everything in this point
  and in the next two, and the threads on paired machines in the one after.
- **Settings shared with the home machine.** When the person has chosen one of
  their paired desktops as the home machine, each of the others compares its
  settings with it and copies what changed, in both directions. That covers
  the person's preferences and the setup files of the agent CLIs:
  instructions, skills, hooks and MCP servers, with any keys that those files
  hold. Each desktop has a switch to keep its own settings. Policy:
  `limits.homeMachine.enabled: false` stops it in both directions on the managed
  machine.
- **Moving a chat to another machine.** When the person moves a chat to another
  machine that this one reaches, which is a paired machine, an SSH machine or a
  WSL distribution, its transcript, its pictures and its git work go to
  that machine. So do the files that were attached to its messages (up to 25 MB
  each and 100 MB in all), its artifacts, the forms and other cards that its
  agent showed, and the list of its pull requests. The keys that switch those
  machines off stop this too: `limits.remoteControl.enabled: false` for paired
  machines and `limits.sshMachines.enabled: false` for SSH machines.
- **A project's threads on another machine.** A project's chat can start threads
  on the other machines that this one reaches. The first message of such a
  thread carries the task, and up to 8,000 characters of what the person wrote
  in the project's chat. BuildDog keeps a connection to each machine that has a
  thread, with no window open, and when the machine is away it tries again
  after 5 seconds and then less and less often, up to every 5 minutes. When the
  machine has no copy of the repository, BuildDog asks it to clone one from the
  repository's own address, with any credentials taken out of that address. A
  paired desktop refuses that, and its person clones the repository there.
- **Dependencies of a worktree.** When a project has opted in, BuildDog runs the
  project's own package manager to install dependencies in a new worktree.

## 4. The phone app

The phone app talks to the BuildDog of each paired machine over the tailnet.
Three more things leave the phone:

- **Updates on Android.** The app reads its update manifest from the releases of
  `github.com/sprintengine/builddog` when it opens, and at most every 15 minutes
  when the person comes back to it. It downloads the new version from there when
  the person asks for it. On an iPhone it does neither.
- **Dictation.** When the chat's computer has an extension that turns speech
  into text, the recording goes to that computer, and the extension does the
  work there. An extension may send it on to a service of its own. The person
  can choose the phone instead in the app's settings. The phone's own speech
  recogniser is used then, and also when the computer has no such extension. The
  app asks for recognition on the phone wherever the phone supports it. Where it
  does not, the audio goes to the speech service that the phone uses, which is
  Apple's or Google's. The app says which it is.
- **Pictures from the web.** When a reply names a picture by its web address, the
  app shows where the picture is. It loads the picture straight from that site
  only after the person taps it.

The managed policy is read on computers, and no key turns off the update check
on Android or the phone's own recogniser. The keys under `limits.extensions`
decide whether a computer may run an extension that turns speech into text.

## 5. Listeners

| What                                        | Where it binds                                                                                                                                          | When                                                                          | Who may use it                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| The window's connection to its BuildDog     | `127.0.0.1`, on a random port                                                                                                                           | Always                                                                        | A window, with a one-time ticket that lasts 30 seconds. The Host and Origin headers are checked. |
| The BuildDog owner socket                   | A Unix socket in the data folder, readable only by its owner, or a named pipe on Windows                                                                | Always                                                                        | A client that presents the owner's credential                                                    |
| The agents' MCP gateway                     | A Unix socket in the app's data folder, or a named pipe                                                                                                 | Always                                                                        | The agents that BuildDog started                                                                 |
| The agents' state reports                   | A Unix socket in the app's data folder, or a named pipe                                                                                                 | Always                                                                        | The agents that BuildDog started                                                                 |
| MCP over HTTP                               | `127.0.0.1`, on a saved or random port                                                                                                                  | Only while the person has made a token for it in Settings                     | A client that presents that token                                                                |
| Remote control                              | The machine's Tailscale address only, port 8471 by default, and a loopback port behind `tailscale serve` when HTTPS is chosen                           | Off by default. Policy: `limits.remoteControl.enabled: false` keeps it off.   | Paired devices, each with a token of its own                                                     |
| Previews in a browser tab                   | `127.0.0.1`, on a random port for each preview                                                                                                          | Only while a browser on the machine itself previews a local dev server        | That browser, with a one-time code that it exchanges for a cookie                                |
| OpenCode's own server                       | `127.0.0.1`, on a random port                                                                                                                           | While an OpenCode chat runs, with the versions of OpenCode that work this way | BuildDog, with a password that it makes for that one server                                      |
| Routes to WSL, SSH and container machines   | `127.0.0.1`, on random ports, and a Unix socket for SSH passwords in a folder that only the owner can read                                              | Only while such a machine is in use                                           | This app                                                                                         |
| A server on a WSL, SSH or container machine | `127.0.0.1` and a Unix socket on that machine. With `serve --web`, a web listener on `127.0.0.1`, reached from elsewhere only through `tailscale serve` | When that machine is used                                                     | The desktop that started it, and paired browsers                                                 |

## 6. Where secrets are kept

- **What is sealed.** The GitHub token, the keys of AI providers, the secrets of
  extensions, the secret values of MCP servers and of agents that the person
  added, the tokens for paired machines, and the keys that a person gave a dog
  bot are encrypted before they are written to the data folder.
- **What an agent in a chat asked for.** A secret that BuildDog uses in web
  requests for the agent is sealed by the operating system on the desktop. On a
  BuildDog server elsewhere it stays in memory and is never written. A secret
  that the agent's own commands read is a plain file in the data folder, which
  only its owner can read.
- **What they are sealed with.** The desktop app uses the operating system: the
  keychain on macOS, the data protection API on Windows, and the secret service
  on Linux. A BuildDog server that the desktop starts elsewhere is handed a key
  by the desktop. A server that a person starts on its own keeps its key in a
  file beside the data, which only its owner can read. That protects a copy of
  the data without the key, and not against a program that runs as the same
  person.
- **When nothing can seal them.** They are not written at all, and last until
  BuildDog stops. The secrets of extensions and the keys of dog bots are refused
  instead, and the person is told.
- **How long they last.** Until the person removes them. A dog bot's keys also
  go when the dog bot is deleted. The secrets that an agent in a chat asks for
  last for a day at most, as section 3 says.
- **What is kept only as a hash.** The tokens that others present to this
  machine, which are those of paired devices and of MCP over HTTP, are kept as
  SHA-256 hashes and cannot be read back.

## 7. Choices that a reviewer will ask about

**Why the RunAsNode fuse stays on.** BuildDog runs its own server, its
extension workers, the MCP bridge that agents use, the npm that it ships and
the agents' hooks with the app's own binary, by setting
`ELECTRON_RUN_AS_NODE`. Shipping a separate Node binary would double the size
of the app and add a second binary to sign and keep patched. With the fuse on,
a program on the machine can start the app's binary as Node, which is no more
than it can do with any Node that is installed. On macOS, Electron ignores
`NODE_OPTIONS` and similar variables when another program starts the signed
binary as Node.

**Why the NodeOptions fuse stays on.** The same fuse controls
`NODE_EXTRA_CA_CERTS`, which the app passes on from the person's shell. On a
network whose proxy inspects HTTPS, that variable is what lets the bundled npm
and the extension workers trust the proxy. Turning the fuse off would break the
app on exactly the networks of the organisations that this review is for. The
fuse for Node's inspector flags is off, the app loads only from its own asar
archive, and on macOS the archive's integrity is checked at start.

**Why library validation is off on macOS.** The app's binary, run as Node,
loads native modules from npm packages that the project did not sign, such as
an extension's dependencies and an agent's tools. Library validation would
refuse them. The entitlement that let environment variables inject a library
into the app (`allow-dyld-environment-variables`) has been removed.

**The app's windows.** Every window runs with Chromium's sandbox and context
isolation. The app's own windows load a preload that exposes a typed set of
calls and nothing else, and their Content-Security-Policy allows scripts only
from the app itself, no inline scripts, and no outside host for any request
but a WebSocket. A window talks to its own BuildDog over a socket on the
loopback address, and to a paired machine's BuildDog over a socket to that
machine's tailnet address. That address is not known when the page is built,
so the policy allows any `ws:` or `wss:` address and no `http:` or `https:`
one. Pictures that a catalogue names are read by the BuildDog and handed to
the window as data, so the window never needs to reach an outside host.

## 8. The supply chain

- **Locked dependencies.** Installs use `npm ci`, which checks each package
  against the integrity hash that `package-lock.json` records.
- **Pinned downloads.** The npm that ships inside the app is downloaded at build
  time and checked against a pinned SHA-512 (`scripts/fetch-runtimes.mjs`). The
  Node.js that BuildDog installs on WSL and SSH machines, the GitHub CLI and the
  container agents from versioned downloads are each checked against a pinned
  or published SHA-256.
- **Licences.** `npm run notices:check` fails the build when a package that
  ships has a licence outside the allowed list, and the app ships the notices
  of every package that it includes in `resources/third-party-notices.txt`.
- **A bill of materials.** Each release carries a CycloneDX SBOM beside its
  installers, written from the lockfile.
- **Scanning.** CodeQL scans the code and the workflows on every pull request.
  CI fails a pull request and a release when `npm audit` finds a high or
  critical advisory in a production dependency. Dependabot alerts and security
  updates, secret scanning and push protection are on for the repository, and
  Dependabot keeps the npm packages, the website and the GitHub Actions
  current.
- **Pinned Actions.** Every third-party GitHub Action is pinned by its full
  commit SHA.
- **Signing.** The macOS app is signed and notarised.
