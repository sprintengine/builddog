# Managing BuildDog with a policy

This document is for the IT staff who deploy BuildDog in an organisation. It
explains how to switch features of BuildDog off, or point them at your own
servers, on the machines that you manage. You do this with a managed policy,
which you deploy with the tools that you already use: an MDM profile on macOS,
Group Policy or Intune on Windows, and a file on Linux.

There is one build of BuildDog. A managed machine runs the same app as anyone
else, and the policy decides what it may do. The person at the machine cannot
change the policy, and the app does not start when it cannot apply the policy
that you deployed. "The limits of the design" below says what a policy cannot
stop.

`docs/network-and-data.md` lists every connection that BuildDog makes, and
says which policy key stops each one. Read the two together.

## Where the policy goes

Each platform has one place for the policy. Only an administrator can write
to it.

### macOS

Install a configuration profile with a payload of the type
`com.sprintengine.studio`, which is BuildDog's bundle id. macOS writes the
payload's keys as managed preferences, and BuildDog reads them from
`/Library/Managed Preferences/com.sprintengine.studio.plist`.

Install the profile for the device (a profile scoped to the System). A
profile that is installed for the device always wins. BuildDog reads a
profile that is installed for the signed-in user, from
`/Library/Managed Preferences/<user>/com.sprintengine.studio.plist`, only when
the device has none. The file must belong to root, and no other account may be
able to change it.

The keys in the payload are the policy's keys. A nested key, such as
`limits.updates.enabled`, is a dictionary inside a dictionary in the profile.
The keys whose names start with `Payload` describe the profile itself, and
BuildDog leaves them out.

### Windows

Write the policy under the registry key
`HKEY_LOCAL_MACHINE\SOFTWARE\Policies\BuildDog`, with the ADMX template in
Group Policy or Intune, or with a `.reg` file. BuildDog reads the 64-bit view
of the registry. It reads it with `reg.exe`, and with Windows PowerShell where
`reg.exe` fails, such as where Group Policy prevents access to the registry
editing tools. If neither can read it, BuildDog does not start.

The registry holds the policy as a tree:

- An object is a subkey. `limits.updates.enabled` is the value `enabled` in
  the subkey `limits\updates`.
- `true` and `false` are a `REG_DWORD` of 1 and 0. A whole number is a
  `REG_DWORD` too.
- Text is a `REG_SZ`.
- A list is a subkey with one `REG_SZ` value for each entry. The ADMX template
  names the values 1, 2, 3 and so on. An older copy of the template made Windows
  name each value after its entry instead, such as a value `codex` that holds
  `codex`. BuildDog reads both, so a policy made with the older template keeps
  working. A `REG_MULTI_SZ` value is read as a list too.
- The environment variables for an agent CLI are a subkey named after the CLI,
  such as `limits\agents\env\claude-code`, with one `REG_SZ` value for each
  variable.

To withdraw the policy, remove its values. Group Policy can leave the key
`BuildDog` behind, with empty keys below it. BuildDog treats a key that holds no
value anywhere as no policy, and starts as it does on a machine that you do not
manage. A single value that is left anywhere below the key still counts as a
policy, and BuildDog does not start when that policy is not complete.

You can withdraw one entry in the same way, such as the list
`limits\agents\allow`. An empty key that stays behind counts as an entry that is
not set, and not as a list that allows nothing. A list that holds a blank value
is refused.

### Linux

Write the policy as JSON to `/etc/builddog/policy.json`. The file must belong
to root, no other account may be able to change it, and it must not be a
symbolic link. The folder `/etc/builddog` must belong to root as well, and no
other account may be able to change it. BuildDog refuses a policy that breaks
any of these rules, because someone other than the administrator could have
written it.

## When a policy cannot be applied

BuildDog reads the policy when it starts, before it starts anything that the
policy governs. If the policy is there but cannot be applied, BuildDog does
not start. This happens when:

- the policy cannot be read, or is not valid JSON or a valid property list;
- a key has a value of the wrong type, such as text where `true` or `false`
  belongs;
- the policy uses a key that this build of BuildDog does not know, which may
  be a key from a newer version of the policy;
- the policy names a `version` that is newer than this build understands; or
- on Linux or macOS, the file breaks the ownership rules above.

The desktop app then shows a dialog titled "BuildDog can’t start". It says
where the policy is and lists each problem with the path of its key, and asks
the person to contact their IT department. A BuildDog server started from a
shell prints the same message and exits with code 70.

BuildDog fails closed on purpose. A policy that is applied in part, or skipped
because it could not be read, would let the app do what you switched off. Use
`policy check` before you deploy a policy, so that this never reaches your
users.

## Every key

A policy that sets only `version` and `organization` is valid, and changes
nothing but the words that BuildDog shows. Every other key is optional. A key
that you leave out keeps BuildDog's own behaviour, which is the default given
below.

### The policy itself

| Key            | Type         | Default  | What it does                                                                                                             |
| -------------- | ------------ | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `version`      | whole number | required | The version of the policy format. This build understands version 1.                                                      |
| `organization` | text         | required | The name of your organisation. BuildDog shows it beside a setting that the policy locks, so that people know who to ask. |
| `supportUrl`   | https link   | none     | Where people can ask about the policy.                                                                                   |

### Settings

A setting is something that people can also change in BuildDog's Settings.
The policy sets its value, and `locked` says whether people may still change
it. A locked setting shows one line in Settings that says your organisation
manages it, and its control cannot be changed. An unlocked setting is only the
default for a person who has not chosen a value.

| Key                                | Type          | Default | What it does                                                                   |
| ---------------------------------- | ------------- | ------- | ------------------------------------------------------------------------------ |
| `settings.checkCliVersions.value`  | true or false | true    | Whether BuildDog compares the installed agent CLIs with their newest releases. |
| `settings.checkCliVersions.locked` | true or false | false   | Whether people may change the setting.                                         |

`settings.checkCliVersions.value` is required whenever
`settings.checkCliVersions` is set.

### Updates

| Key                           | Type          | Default         | What it does                                                                                                 |
| ----------------------------- | ------------- | --------------- | ------------------------------------------------------------------------------------------------------------ |
| `limits.updates.enabled`      | true or false | true            | Whether BuildDog checks for its own updates and installs them. When it is false, BuildDog never checks.      |
| `limits.updates.feedUrl`      | https link    | the public feed | An internal update feed to use in place of the public one. It has the same layout as the files of a release. |
| `limits.updates.allowNightly` | true or false | true            | Whether people may choose the nightly update channel.                                                        |

### Hosted feeds

BuildDog reads a few lists from its own hosted feeds. Each feed can be switched
off, or pointed at a mirror on your own network that serves the same content.
For four of the feeds, the address is that of one file. For the extension
catalogue, it is that of a folder.

| Key                                       | Type          | Default         | What it does                                                                                                                              |
| ----------------------------------------- | ------------- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `limits.feeds.skillSources.enabled`       | true or false | true            | Whether BuildDog reads the list of recommended skill sources. Off also stops the hourly check of the skill sources' repositories.         |
| `limits.feeds.skillSources.url`           | https link    | BuildDog's feed | A mirror of that list.                                                                                                                    |
| `limits.feeds.modelManifest.enabled`      | true or false | true            | Whether BuildDog reads the list of the models that each agent CLI offers. Without it, BuildDog uses the list that it shipped with.        |
| `limits.feeds.modelManifest.url`          | https link    | BuildDog's feed | A mirror of that list.                                                                                                                    |
| `limits.feeds.marketplace.enabled`        | true or false | true            | Whether BuildDog reads the marketplace of agent plugins.                                                                                  |
| `limits.feeds.marketplace.url`            | https link    | BuildDog's feed | A mirror of the marketplace.                                                                                                              |
| `limits.feeds.extensionCatalogue.enabled` | true or false | true            | Whether BuildDog reads the extension catalogue. This also stops the list of withdrawn extensions and the updates of installed extensions. |
| `limits.feeds.extensionCatalogue.url`     | https link    | BuildDog's feed | A mirror of the extension catalogue. This is the address of a folder, which is described below the table.                                 |
| `limits.feeds.agentRegistry.enabled`      | true or false | true            | Whether people can install agents from the public registry of the Agent Client Protocol. Off leaves adding an agent by its command.       |
| `limits.feeds.agentRegistry.url`          | https link    | the registry    | A mirror of the registry's `registry.json`. Its entries still say where each agent is downloaded from.                                    |

A mirror of the extension catalogue is a folder with the same files as
BuildDog's own: `official.json`, `community.json`, `owners.json`,
`release-lock.json` and `kill-list.json`, and the pictures that the catalogues
name by their paths. Give the address of the folder, such as
`https://mirror.example.com/builddog/extensions/`, and BuildDog adds the name of
each file. With the address of one file instead, BuildDog can read neither the
catalogue nor the list of withdrawn extensions. `policy check` warns about an
address that ends in `.json`.

While any policy is active, the environment variables that would otherwise
point a feed somewhere else are ignored. Only the policy moves a feed, so a
variable in a shell profile cannot route around the mirror that you chose.

### Extensions

| Key                                  | Type          | Default | What it does                                                                                                                                                  |
| ------------------------------------ | ------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limits.extensions.enabled`          | true or false | true    | Whether extensions may be installed and run at all.                                                                                                           |
| `limits.extensions.allow`            | list of text  | any     | The only extensions that may run. Name an extension by its id, such as `example-publisher.board`, or every extension of a publisher as `example-publisher/*`. |
| `limits.extensions.catalogueOnly`    | true or false | false   | Whether extensions may only be installed from the catalogue, and not from a folder.                                                                           |
| `limits.extensions.allowDevelopment` | true or false | true    | Whether people may load an extension from a folder that they are developing it in.                                                                            |
| `limits.extensions.allowWorkers`     | true or false | true    | Whether extensions that run their own code in a worker may run. Such an extension runs as a program of its own and has full network access.                   |
| `limits.extensions.autoUpdate`       | true or false | true    | Whether installed extensions update themselves from the catalogue.                                                                                            |

An extension that the policy refuses stays installed but does not load, and
BuildDog says why in its list of extensions. Its panels are not shown, and
agents are not given its tools, its skills or its MCP servers.

The desktop does not carry a refused extension into the containers of chats.
Under `allow` or `catalogueOnly`, agents in a container are given the skills and
the MCP servers of each extension that the desktop carried there. The panels
and the worker of those extensions do not run in the container, because its
BuildDog server cannot check where they came from.

### Skills and plugins

| Key                          | Type         | Default | What it does                                                                                                              |
| ---------------------------- | ------------ | ------- | ------------------------------------------------------------------------------------------------------------------------- |
| `limits.skills.allowSources` | list of text | any     | The only repositories that skills and plugins may come from. Name one as `owner/name`, or all of an owner's as `owner/*`. |

A repository on github.com needs no host. Name one on another host with its
host, such as `git.example.com/team/skills` or `git.example.com/team/*`. Capital
letters, a `.git` ending, and an https or ssh address make no difference. An
empty list allows no source. In the Windows registry, an empty key counts as a
list that is not set, as it does for the other lists. To allow no source there,
use an empty `REG_MULTI_SZ` value.

The machine refuses to add, read, update or install from any other source,
whoever asks: a window, a browser tab, a paired desktop or an agent. Folders on
the machine are refused too, because they are in no repository. The two sources
that BuildDog always lists, `sprintengine/studio-releases` and
`anthropics/claude-plugins-official`, are held to the list like any other. The
skills that BuildDog comes with and gives to agents itself always work.

A plugin that a source lists can be in another repository. It is judged by the
source that lists it, so allow a source only if you trust what it links to.

A skill that BuildDog installed earlier from a source that is refused now stops
agents from starting where they would read it: in their folder, in the folders
above it up to the root of the checkout, and in the home folder. This includes
the skills of a plugin. BuildDog never moves or deletes such a skill by itself.
The message names the skill, its source and its folder. The person removes it on
that machine, in Extensions, under Skills and then Installed, or deletes the
folder. When you allow the source again, agents start again.

The MCP servers of a refused plugin do not stop an agent. They are left out of
new chats and terminals, and are taken out of the MCP files that BuildDog wrote
them to, in the project and in the home folder. If BuildDog cannot change such a
file, the agent does not start.

github.com still answers for a repository under its old name after it was
renamed or given to another account. While there is a list, BuildDog asks
github.com where a repository is now before it reads from it, and reads nothing
if the new name is not on the list or if it cannot find out. It follows no
redirect from another host. Over ssh, it cannot tell that a host has moved a
repository.

The key does not cover these:

- Skills and plugins that an extension brings, which `limits.extensions`
  governs.
- A skill that someone copies into a folder by hand, or that a project's own
  repository holds, unless BuildDog installed it there.
- A plugin that someone installs with an agent CLI's own commands.

`limits.feeds.skillSources` stops only the list of recommended sources and the
hourly check for updates. A BuildDog that is older than `limits.skills` refuses a
policy that has it, so update BuildDog first.

### Remote control, containers, the browser and the spellchecker

| Key                                    | Type          | Default                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------- | ------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limits.remoteControl.enabled`         | true or false | true                         | Whether this machine may be reached from paired desktops, phones and browsers: the tailnet gateway, sharing over Tailscale Serve, sharing a dev server, and pairing. It also decides whether this machine may connect to the desktops that it is paired with. Turning it off forgets the devices that were paired with this machine. It keeps this machine's own pairings to other desktops, so they work again when it is allowed again. |
| `limits.homeMachine.enabled`           | true or false | true                         | Whether this machine may share settings with the person's other desktops through the home machine, in either direction. When it is false, this machine asks no other desktop for settings and sends it none, and it refuses a desktop that asks to read or write them here. The person's choice of home machine is kept, so it works again when it is allowed again.                                                                      |
| `limits.sshMachines.enabled`           | true or false | true                         | Whether people may add SSH machines and connect to them from this desktop. When it is false, BuildDog opens no SSH session: it installs nothing on an SSH machine and runs no chat, terminal or container there. The machines that are saved already stay in Settings, which says why they are not connected.                                                                                                                             |
| `limits.containers.enabled`            | true or false | true                         | Whether chats may run inside a container on this machine.                                                                                                                                                                                                                                                                                                                                                                                 |
| `limits.longLivedAgents.enabled`       | true or false | true                         | Whether dog bots, the person's long-lived agents, may be used. They also need `limits.containers.enabled`, and have a browser only where `limits.browser.enabled` allows it.                                                                                                                                                                                                                                                              |
| `limits.longLivedAgents.workWithChats` | true or false | true                         | Whether dog bots may read, start and write to the person's other chats, on every machine that this one reaches. When it is allowed, it is still off until the person turns it on.                                                                                                                                                                                                                                                         |
| `limits.schedules.enabled`             | true or false | true                         | Whether agents may start work at a set time: scheduled agents, the routines of projects and dog bots, and messages that a person schedules for later. When it is false, what is saved already is kept and does not run, and nothing new can be scheduled.                                                                                                                                                                                 |
| `limits.browser.enabled`               | true or false | true                         | Whether the browser pane and the browser tools that agents use may be used.                                                                                                                                                                                                                                                                                                                                                               |
| `limits.installs.enabled`              | true or false | true                         | Whether BuildDog may install and update other programs on this machine: agent CLIs, agents from the public registry, the command-line tools of GitHub, GitLab and Gitea, tools that an agent offers, and Colima.                                                                                                                                                                                                                          |
| `limits.catalogueImages.enabled`       | true or false | true                         | Whether BuildDog downloads the pictures that catalogues name on the web, such as a plugin's logo or the GitHub avatar of the account behind a skill source. When it is off, each entry wears its initials.                                                                                                                                                                                                                                |
| `limits.spellcheck.enabled`            | true or false | true                         | Whether the windows, and the pages in the browser pane, check spelling as people type.                                                                                                                                                                                                                                                                                                                                                    |
| `limits.spellcheck.dictionaryUrl`      | https link    | Electron's dictionary server | An internal copy of the spelling dictionaries to download them from.                                                                                                                                                                                                                                                                                                                                                                      |

When the key is false, a start of BuildDog also withdraws the dev servers that
were shared from this machine before. It withdraws only the ones on its own
list, and only while the port still points where the list says. When Tailscale
does not answer, the next start tries again. Some earlier versions of the
desktop app did not keep that list. A dev server that was shared from one of
them stays shared until someone turns it off with
`tailscale serve --https=<port> off`.

When `limits.schedules.enabled` is false, the machine that keeps a schedule
refuses to make, change, resume or run it, whoever asks: a window, the phone, an
extension or an agent. What is saved stays in the lists with the reason, and can
be paused or deleted. When you allow it again, nothing that was missed runs
late. Repeating schedules and routines go on at their next time. A one-time
schedule or message whose time passed says so, and waits for the person to run
it or delete it.

The key does not stop work that has no set time. A message that waits for the
end of a turn still goes, a person can still send a saved message themselves,
and a chat still carries on after a usage limit or a restart, or when a pull
request that it watches has news. The key also does not cover the timers that an
agent CLI keeps inside a running chat, such as Claude Code's own. A BuildDog
that is older than this key refuses a policy that has it, so update BuildDog
first.

When `limits.installs.enabled` is false, the machine refuses each of those
installs and updates, whoever asks: a window, a browser tab, a paired desktop or
an agent. BuildDog also stops looking for newer versions of the agent CLIs,
because it could not install them. Programs that are installed already keep
working. A person can still add an agent by its command, which
`limits.agents.allowCustom` governs.

The key does not cover these:

- What BuildDog needs for itself. Its own updates have `limits.updates`. Its
  server, and the Node that the server runs on, still go to a WSL distribution
  and to an SSH machine. It still puts agents in the containers that it makes,
  which `limits.containers.enabled` governs.
- An agent CLI that updates itself. For the CLIs that have a switch for this,
  `limits.agentTelemetry.enabled: false` sets it, and you can set it yourself in
  `limits.agents.env`.
- A person or an agent that runs an installer in a terminal. Use the tool that
  controls which programs may run on the machine.

A BuildDog that is older than this key refuses a policy that has it, so update
BuildDog first.

A BuildDog server that you start with `studio-server serve --web` follows
`limits.remoteControl.enabled` too. When the key is false, the server does not
start with `--public-origin` or `--tailscale-serve`, and it does not pair a
browser on another computer. It forgets the browsers that were paired from one.
A browser on the machine itself keeps working. If someone puts a proxy of their
own in front of the server, BuildDog can only tell that a browser is elsewhere
when the proxy sends the usual forwarding headers.

Two features carry a person's settings from one machine to another, and
`limits.homeMachine.enabled` stops only the first:

- The home machine keeps a person's own desktops the same. It works between
  desktops that are paired over the tailnet, and a desktop may be one that you
  do not manage. The settings include the setups of the agent CLIs: their
  instructions, skills, hooks and MCP servers, with any keys that those files
  hold.
- A desktop also gives its settings to the BuildDog servers that it starts
  itself, on WSL distributions, on SSH machines and in containers, so that chats
  there run as they do on the desktop. This goes in one direction, never reaches
  another desktop, and goes on when the home machine is switched off.

On Windows and Linux, the spellchecker downloads its dictionaries from a
Google server the first time that it needs them. On macOS it uses the system's
own spellchecker and downloads nothing.

### Agents

| Key                               | Type                         | Default | What it does                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------- | ---------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `limits.agents.allow`             | list of text                 | any     | The only agent CLIs that may run, by id. BuildDog does not install or update any other either. The ids are `antigravity`, `claude-code`, `codex`, `cursor`, `grok`, `kimi-claude`, `kimi-code`, `muse`, `opencode` and `zai`.                                                                                                                                            |
| `limits.agents.allowCustom`       | true or false                | true    | Whether people may add agents of their own: any program that speaks the Agent Client Protocol. When it is false, none can be added, and the ones that are there do not run.                                                                                                                                                                                              |
| `limits.agents.env`               | variables for each agent CLI | none    | Environment variables that BuildDog sets for every launch of an agent CLI, by the CLI's id. They are set last, over the person's own. For example, `CLAUDE_CODE_USE_BEDROCK` set to `1` for `claude-code` routes Claude Code through your own Amazon Bedrock account.                                                                                                    |
| `limits.agents.maxPermissionMode` | `manual`, `auto` or `bypass` | none    | The most that an agent may do without asking. A launch that asks for more is started at this level. A launch that leaves the level to the CLI's own configuration starts at `manual`, because the policy cannot tell how much that configuration allows. `manual` asks before every change, `auto` allows more, as the table for each CLI says, and `bypass` never asks. |
| `limits.agentTelemetry.enabled`   | true or false                | true    | Whether agent CLIs may send telemetry to their vendors. When it is false, BuildDog starts every agent CLI with the switches that turn its telemetry off.                                                                                                                                                                                                                 |

Claude Code also reads variables from its own settings files, and those replace
the ones that it was started with. So BuildDog gives the variables of the policy
to `claude-code`, `kimi-claude` and `zai` a second time, in the settings that
rank above the files of the person and of the project. The values are in a file
that only the person's own account can read, and never on a command line. Claude
Code's own managed settings still rank above all of these.

An agent that a person added has an id that starts with `acp-` and is made from
the name that they gave it. With `limits.agents.allow` set, such an agent runs
only when the list has its id. That id names the entry in BuildDog and not a
program that was checked: a person can point the same name at another command.
To be sure that no such agent runs, set `limits.agents.allowCustom` to false.
BuildDog cannot make these agents ask before they act, so none of them runs
while `limits.agents.maxPermissionMode` is `manual` or `auto`. A BuildDog that is
older than the key refuses a policy that has it, so update BuildDog first.

`auto` is each CLI's own middle level, and it can run commands without asking.
Read this table before you choose it:

| CLI                  | What `auto` allows without asking a person                                                                                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claude-code`        | Any tool call that Claude Code's own classifier judges safe, commands included. It turns the risky ones back to the agent. Where the plan or the model does not offer this mode, Claude Code asks instead. |
| `grok`               | Any tool call that Grok's own classifier judges safe, commands included. It holds the risky ones back, and in a chat a person is asked about those.                                                        |
| `codex`              | Edits and commands inside the workspace sandbox, with no network. Codex's own reviewer, not a person, judges each request to go past the sandbox.                                                          |
| `cursor`             | Any tool call that Cursor's own classifier judges safe, commands included. It asks about the rest.                                                                                                         |
| `kimi-claude`, `zai` | Edits to files in the workspace. Commands ask, except the ones that Claude Code knows to be safe.                                                                                                          |
| `opencode`           | Edits to files in the project. Commands, web requests and anything outside the project ask.                                                                                                                |
| `antigravity`        | In a terminal, what Antigravity decides needs no approval. A chat does not start at this level.                                                                                                            |
| `kimi-code`          | In a chat, routine edits and commands. A command that Kimi Code reads as dangerous, a file of secrets and the git folder ask. A terminal agent does not start at this level.                               |
| `muse`               | Nothing, because Muse has no flag for the level and does not start at it.                                                                                                                                  |

A person may also pick a CLI's own mode at this level: Accept edits, where edits
go through and commands ask, or Codex's Workspace mode, which works like its
`auto` except that a person is asked to go past the sandbox. In a chat,
BuildDog also answers some requests itself at `auto`: edits and lookups inside
the workspace, and the tools of the MCP servers that the person connected. It
never does that for a tool that starts another agent or publishes files. If
people must be asked before every change, choose `manual`.

Some agent CLIs have no flag for a level. Cursor and Antigravity have none for
`manual`, and Kimi Code and Muse have none for `manual` or `auto`. A terminal
agent on such a CLI does not start at that level, and BuildDog says why, because
the CLI would otherwise run by its own rules. Cursor's Ask and Plan modes and
Antigravity's Plan mode only read, so they still start under `manual`.

An extension or another program can ask for a chat with tools that it uses
without approval. While `limits.agents.maxPermissionMode` is `manual` or `auto`,
the chat starts without them and says so. An extension's own helper agent
cannot allow every tool by itself either: BuildDog refuses that run and says
why.

While the key is `manual`, an answer that a person saved in BuildDog does not
answer for them. "Always allow" and "Allow for this conversation" are not
offered on a request, in a window, in a browser or on the phone, and the
rules that were saved before do nothing. They are kept, and they work again
when the key is lifted. In a chat, the Don't ask mode of Claude Code and Grok
runs as Manual, because that mode lets the person's own allow rules answer.

While the key is `manual` or `auto`, only a person can allow an agent's request
to use a tool. A person answers on the card, in a window, in a browser tab, on
a paired desktop or on the phone. A program may turn a request down, and may
answer an agent's question or its plan, but it may not allow a tool:

- An extension cannot, in its own chats or in any other. Its chats are in the
  person's list, so the person answers there. An extension's helper agent has
  no chat that anyone can open, so BuildDog stops it when it asks to use a tool
  and tells the extension why.
- An extension cannot type into a terminal that BuildDog runs an agent in,
  because the agent's CLI asks there and a key can be the answer. It can still
  read that terminal, and type into a terminal with no agent.
- An app that is paired with this machine cannot. It reaches no terminal either.
- An agent cannot answer for another agent, and has no tool for it at any
  level. A person answers the requests of a sub-agent.

BuildDog cannot recognise an agent that was started by hand in a plain shell,
whether a person or an extension typed the command. To BuildDog that is a
terminal with no agent, so an extension that may type into terminals can answer
such an agent. To close that too, set `limits.extensions.allowWorkers` to false:
only an extension that runs its own code in a worker can reach a terminal.

While the key is `manual` or `auto`, OpenCode runs without the project's own
OpenCode configuration: its `opencode.json` and its `.opencode` folder. Those
files can define agents with looser rules, and can name a plugin, whose code
runs without asking. The project's `AGENTS.md` is still read, except by the
previews of OpenCode 2. In the person's own OpenCode configuration,
whatever they denied stays denied, and a rule that allows more than the level
does is held to the level. When an agent that they added there has permission
rules of its own, OpenCode does not start, and BuildDog names the agent. A plugin that the person installed in OpenCode still runs its own code.

Under the same two values, Codex treats every project as untrusted, because a
project's `.codex/rules` could otherwise let commands run without asking. So
nobody gets the settings, hooks, rules and MCP servers from a project's `.codex`
folder. Skills still load. Codex does not read an untrusted project's
`AGENTS.md` by itself, so BuildDog tells the agent where the file is and to read
it first. In a terminal, Codex first shows a screen that says the folder is
restricted, and a person presses Enter to go on.

Grok also reads the person's Claude Code settings. While the key is `manual` or
`auto` and those settings skip every permission question, Grok does not start,
and BuildDog says which setting makes Grok leave them out.

A person can switch off the question that Kimi Code asks before a dangerous
command. BuildDog switches it on again for a chat while the key is `auto`.

A CLI can keep allow rules of its own, in its own configuration. In a chat on
Claude Code or OpenCode, those rules do not skip a request at `manual`. BuildDog
cannot switch them off for a chat on Codex or Grok, or for any CLI in a
terminal, where the CLI can also offer to remember an answer itself. If that
matters, manage those rules with the CLI's own configuration, or leave the CLI
out of `limits.agents.allow`.

When `limits.agentTelemetry.enabled` is false, every agent CLI is started with
these environment variables: `DISABLE_TELEMETRY=1`,
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, `DISABLE_ERROR_REPORTING=1`,
`DISABLE_AUTOUPDATER=1`, `GEMINI_TELEMETRY_ENABLED=false`,
`GROK_TELEMETRY_ENABLED=false`, `GROK_TELEMETRY_TRACE_UPLOAD=false`,
`GROK_TELEMETRY_MIXPANEL_ENABLED=false`,
`OPENCODE_DISABLE_AUTOUPDATE=true` and `DO_NOT_TRACK=1`. A CLI ignores the
variables that are not its own.

These switches cover Claude Code, and so the `claude-code`, `kimi-claude` and
`zai` CLIs, which all run the Claude Code CLI. For OpenCode they stop its
update check. For Grok they are the switches that its own documentation names.
Codex, Cursor, Kimi Code, Muse and Antigravity document no
environment variable that turns their telemetry off, so this key does not
cover them. If you need those CLIs to send nothing, leave them out of
`limits.agents.allow`, or turn their telemetry off with their own
configuration.

Each agent CLI sends your code and prompts to its vendor, because that is how
it works. It does so under your organisation's own agreement with that vendor.
BuildDog does not send them anywhere else.

## Rolling a policy out

1. Write the templates, each with an example of every key:

   ```
   studio-server policy templates ./builddog-policy
   ```

   This writes `com.sprintengine.studio.mobileconfig` for macOS,
   `BuildDog.admx` and `en-US/BuildDog.adml` for Group Policy and Intune,
   `BuildDog.reg` for the Windows registry, and `policy.json` for Linux.

2. Edit the one that you need. Each template sets every key to an example
   value, so remove the keys that you do not want to set, and put your own
   organisation's name and links in.

3. Check it:

   ```
   studio-server policy check ./builddog-policy/policy.json
   ```

   This says whether the policy is valid, names each problem by the path of
   its key, and prints the policy's fingerprint. It exits with 1 when the
   policy is not valid, so it can run in a pipeline. It reads JSON files on
   every platform, and profiles and property lists on a Mac.

4. Deploy it: the profile through your MDM, the ADMX template through Group
   Policy or Intune, or the JSON file through your configuration management.

5. On a machine, see what BuildDog reads:

   ```
   studio-server policy show
   ```

   This prints the policy that the machine has, where it comes from and its
   fingerprint. It also says whether the BuildDog that is running loaded the
   same policy. BuildDog reads the policy when it starts, so a change applies
   the next time that it starts. Pass `--data-dir <dir>` to look at a BuildDog
   that keeps its data somewhere else.

### Running the policy commands

`studio-server` is BuildDog's server command line. The installed desktop app
carries it at `wsl-server/server.cjs` in its resources folder, and the app's
own binary runs it when `ELECTRON_RUN_AS_NODE` is set:

- On macOS:

  ```
  ELECTRON_RUN_AS_NODE=1 /Applications/BuildDog.app/Contents/MacOS/BuildDog \
    /Applications/BuildDog.app/Contents/Resources/wsl-server/server.cjs policy show
  ```

- On Windows, in PowerShell:

  ```
  $env:ELECTRON_RUN_AS_NODE = 1
  & "$env:LOCALAPPDATA\Programs\BuildDog\BuildDog.exe" `
    "$env:LOCALAPPDATA\Programs\BuildDog\resources\wsl-server\server.cjs" policy show
  ```

Node 22 or later runs the same file too, as `node server.cjs policy show`.

## What paired windows and the phone see

The policy belongs to the machine that runs the BuildDog server. That server
enforces it on every call, whichever window or device makes the call, and it
does not rely on a window hiding a button.

When a desktop window, a paired desktop, a browser tab or the phone connects
to a BuildDog, the server's first answer carries the policy: the
organisation, the support link, the fingerprint and the keys. The values of
the environment variables in `limits.agents.env` stay on the machine, and only
their names travel. A desktop window and a browser tab use the policy to lock settings
and to leave out what the policy switches off. The phone reads one key from it,
`limits.schedules.enabled`, to leave out the choices to schedule something. For
everything else it shows the server's reason when the server refuses something. A chat on a paired machine is governed by the
policy of the machine that it runs on.

In Settings, the line under a locked setting names your organisation. When the
policy has a `supportUrl`, most of these lines link to it. The lines about dog
bots, SSH machines and agents that a person adds do not.

## The limits of the design

- The desktop's policy reaches every BuildDog server that the desktop starts:
  the one inside each chat container, on each WSL distribution and on each SSH
  machine. It replaces any policy on that machine. The whole policy goes,
  with the values of the variables in `limits.agents.env`, because that
  server is the one that starts the agents. When the desktop has no policy,
  it sends none, and each of those servers keeps the policy of its own
  machine.
- When you withdraw the desktop's policy, a server on an SSH machine or in a
  container can still be running under it. The desktop that started that server
  starts it again without the policy, the next time that it starts and
  connects. Turns that are running get a minute to finish first. A server that
  another desktop started is left as it is, until that desktop connects or the
  server stops.
- A server takes a delivered policy from whoever starts it, because it cannot
  tell a desktop from a person. Someone who can run programs on a machine can
  start a BuildDog server from a shell with a policy of their own, as a desktop
  would, and that server does not follow the machine's policy. The desktop app
  always follows it. To close this, stop people from running BuildDog's server
  themselves, with the tool that controls which programs may run.
- A desktop with a policy does not use a server that runs under a different
  policy. One that the desktop started is started again with the desktop's
  policy. One that was started some other way, such as from the command line
  on an SSH machine, has to be stopped first. When two desktops with
  different policies share an SSH machine's server, each starts it again
  under its own policy only once on its own. After that, the machine waits
  until someone connects it by hand, so that the desktops do not keep
  stopping each other's chats.
- `limits.sshMachines.enabled` governs the SSH machines of the desktop that has
  the policy. It does not remove a BuildDog server that was installed on an SSH
  machine before, and one that still runs there keeps running. It does not stop
  a person or an agent from using `ssh` in a terminal, or git over SSH. When
  this desktop opens an SSH machine through another desktop that it is paired
  with, it is the other desktop's policy that counts, and
  `limits.remoteControl.enabled` decides whether the two may connect at all.
- Container chats are governed by the desktop's `limits.containers.enabled`.
  When it is false, the desktop does not make or start any chat container.
  When it starts, it also stops the containers that it made before and that are
  still running, with the agents and schedules in them. A turn that is running
  in one is cut off. Nothing in them is deleted, and they work again when the
  key allows it. When Docker does not answer, the desktop tries again while it
  runs. A container on an SSH machine is stopped over SSH, so it goes on running
  where `limits.sshMachines.enabled` is false.
- Dog bots are governed by the desktop's `limits.longLivedAgents.enabled`
  and `limits.containers.enabled`. When either is false, the desktop lists none,
  runs none of their routines and stops the container that they share. Nothing
  is deleted. When `limits.longLivedAgents.workWithChats` is false, they keep
  working, and that desktop refuses every call that they make about other chats.
  It is the policy of the desktop that they live on that counts.
- The policy is read when BuildDog starts. A policy that you change while
  BuildDog runs applies when it next starts, and `policy show` says whether
  the running app has it yet.
- The policy has no key for MCP servers. Each agent CLI reads its own
  configuration of MCP servers, and a person or a project can add servers there
  without BuildDog. A list in BuildDog could not hold them all, so use the
  managed configuration of the CLI itself. Claude Code has two ways, which its
  page on [managed MCP configuration](https://code.claude.com/docs/en/managed-mcp)
  describes:
  - In Claude Code's managed settings, `allowedMcpServers` and
    `deniedMcpServers` say which servers may load. Set
    `allowManagedMcpServersOnly` to true as well, or people can add to the
    allow list in their own settings. The allow list has to allow BuildDog's own
    server too, or the agents in BuildDog lose the tools that BuildDog gives
    them.
  - A `managed-mcp.json` file gives everyone a fixed set of servers and shuts out
    all others. Its documentation says that Claude Code then exits at startup
    when a program passes it servers with `--mcp-config`. BuildDog passes its own
    server to Claude Code in that way, so try the file on one machine before you
    deploy it.

  For any other CLI, look in that CLI's own documentation.

- The policy governs BuildDog. It does not manage the configuration files of
  the agent CLIs, so what a person sets there still applies, except where this
  page says otherwise. In Claude Code, those files cannot replace a variable
  that the policy sets. Codex reads a `.env` file in its own folder, so when
  that file sets a name that the policy sets for `codex`, Codex does not start,
  and BuildDog names the file. Codex ignores the names in that file that start
  with `CODEX_`, so those do not stop it.
- These gaps between the policy and an agent CLI's own files are known and still
  open. Where one matters to you, leave the CLI out of `limits.agents.allow`:
  - **Allow rules in Grok and Codex.** A person's own allow rules, in Grok's
    configuration, in their Claude Code settings or in Codex's rules, still let
    what they match run without a question at `manual` and `auto`.
  - **Repositories that a person told Grok to trust.** Such a repository's own
    rules can let commands run without a question. Grok ignores them in a
    folder that nobody trusted.
  - **A key for Grok or Kimi Code.** A key that the person wrote in that CLI's
    `config.toml` is used in place of one that the policy sets as a variable.
  - **Cursor's project file.** Cursor joins the permissions in a project's
    `.cursor/cli.json` with the person's own. This was read in its program and
    not tried, because Cursor does not run without a sign-in.
  - **What was not tried.** Grok was tried in chats and not in its terminal
    screen. The parts for Windows and WSL are covered by tests of the commands
    that BuildDog builds, and were not run on those systems.
