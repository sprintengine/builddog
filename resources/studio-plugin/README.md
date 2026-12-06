# The BuildDog marketplace

This directory is a Claude-format **marketplace**, and it carries only what
BuildDog itself authors: the plugin the app installs into every
workspace it opens. The studio does not author
or bundle skills or MCP servers for somebody else's tool — it points people at
the external sources that do, which are GitHub repositories in this same
Claude marketplace format.

```
resources/studio-plugin/
  .claude-plugin/marketplace.json     the marketplace manifest
  sprintengine-studio/
    .claude-plugin/plugin.json        name, description, version
    .mcp.json                         the stdio bridge to the running app
    hooks/hooks.json                  the agent-state reporter
```

`sprintengine-studio` is the built-in: its bridge and agent-state hook are
installed into every workspace the app opens, because they are how an agent
reaches the running app at all. It ships no skills — see
[No skills](#no-skills).

This marketplace used to list a second plugin, `studio-skills`: nine general
workflow skills (debug, backlog, frontend-design, prototype, handoff and the
rest), which the launch then handed to every Claude session whole. It was
removed on 2026-09-28 — an agent follows a skill it can see, and those were
instructions nobody had asked for. The one a prompt the app composes still
invokes, `backlog` (the Backlog handoff), lives in `resources/builtin-skills`,
outside this marketplace, and reaches only the launch that invokes it
(`src/main/builtin-skills.ts`). The other eight no longer ship — `debug` went
with Debug Mode, which agents do for themselves — and copies an earlier build
wrote are taken out of each workspace.

Anything published to `sprintengine/studio-releases` and installed from the
catalogue lives in that repository, not here. This directory carries only what
the app itself authors.

Installer: `src/main/skills/studio-plugin.ts` (what it writes) and
`src/main/studio-plugin-service.ts` (when).

## What is here is a template

Three things in this tree cannot be known until the app is running on a
particular machine: the binary that will run the bridge, the absolute path of
that bridge inside this app bundle, and the live agent-state socket. They appear
here as tokens — `__SPRINTENGINE_NODE__`, `__SPRINTENGINE_BRIDGE__`,
`__SPRINTENGINE_USER_DATA_DIR__`, `__SPRINTENGINE_AGENT_STATE_REPORTER__`,
`__SPRINTENGINE_AGENT_STATE_SOCKET__` — and install materialises the whole
marketplace into `<workspace>/.sprintengine/studio-plugin` with each one replaced.
A test walks every materialised file and fails if a token survives.

The JSON files here explain themselves under a `$comment` key, and that key
stops at the template. Install strips every `$comment`, at any depth, from each
JSON file it copies: Claude Code validates a plugin's `hooks/hooks.json` and
prints `unknown key "$comment" ignored` at the end of every session that loads
one, and under `mcpServers` the key would read as a server's name. A test walks
the materialised copy and fails if one survives.

## Where the bridge comes from

The item offered two ways to give the plugin its MCP server: **ship the bridge
inside the plugin**, or **rewrite the command at install** to the app's bundled
`resources/automation/mcp-stdio-bridge.mjs`, the way the agent-state hook
installer already rewrites its own absolute script path.

**We rewrite at install.** Three reasons:

1. **The bridge must belong to the running build.** It speaks that build's
   discovery file (`sprintengine-studio-mcp-info.json`), its connect frame, and
   its tailnet protocol constants, which the file itself says are kept in step
   with `src/main/automation/tailnet/tailnet-gateway-server.ts`. A copy inside
   the plugin would be a second 725-line file to keep in step with the first,
   and the failure mode of letting them drift is an agent that cannot reach the
   app at all.
2. **One resolver already exists.** `resolveStudioMcpBridgeScriptPath` in
   `src/main/app-services.ts` resolves the packaged and the development layout,
   and `syncStudioMcpConfig` already writes exactly this command
   into every CLI's own config. The plugin's `.mcp.json` now names the same
   path from the same resolver, so the two cannot disagree.
3. **`${CLAUDE_PLUGIN_ROOT}` cannot reach it.** That variable expands to the
   plugin's own directory, and the bridge is not in it. Shipping the bridge into
   the plugin purely so the variable could be used would be paying reason 1's
   price to avoid a substitution we already perform for the hook.

The same reasoning is why the hook command is rewritten rather than made
plugin-relative: the reporter's `--socket` argument is a per-profile path this
app run owns, and no path variable can stand for it.

## Native Claude Code enablement is wired, and off

Install writes both keys Claude Code documents for team-shared plugins:
`enabledPlugins` into `.claude/settings.json` (a project normally commits it,
and it names a plugin rather than a path, so it means the same thing on every
machine) and `extraKnownMarketplaces` into `.claude/settings.local.json` (which
is gitignored, because a directory marketplace's source is this machine's
absolute path).

Those two keys are **not enough on their own**. Measured against Claude Code
2.1.261 on 2026-09-06:

| `known_marketplaces.json` | workspace `extraKnownMarketplaces` | workspace `enabledPlugins` | plugin loads                                    |
| ------------------------- | ---------------------------------- | -------------------------- | ----------------------------------------------- |
| absent                    | present (directory source)         | present                    | **no** — no skills, no MCP server, no hooks     |
| present                   | absent                             | present                    | **yes** — skills, MCP server and hooks all load |

So native loading needs the marketplace to be in Claude Code's own user-global
`~/.claude/plugins/known_marketplaces.json`, which `claude plugin marketplace
add` writes. This app will not write another product's user-global state behind
a person's back, so native enablement waits for a marketplace Claude Code
fetches for itself — the GitHub marketplace child of this epic.

Until then `STUDIO_PLUGIN_NATIVE_CLAUDE_ENABLEMENT` in
`src/main/skills/studio-plugin.ts` is `false` and the app delivers the same
two things itself: the MCP server is written into each CLI's config by
`syncStudioMcpConfig`, and the hook is merged into
`.claude/settings.local.json` from the command and event set this plugin's own
`hooks/hooks.json` declares.

**When that flag goes true, the by-hand hook merge must stop** — Claude Code
would then register the plugin's hooks itself, and two registrations spawn the
reporter twice for every event. `installStudioPlugin` already skips the merge on
the flag; the flag is the whole change.

## No skills

Until 2026-12-06 this plugin carried eight "area skills": `studio-backlog`,
`studio-design-system`, `studio-canvas`, `studio-scheduled-agents`,
`studio-diff-tours`, `studio-workspaces`, `studio-extensions` and
`studio-ship`. Each was a switch in Settings and a one-time offer on its own
surface, and `studio-ship` was on by default. The owner never wanted BuildDog
to ship them, so they were removed with the switches, the offers and the
`areaSkills.*` wire methods. A skill is a standing instruction to every agent
that can see it, and these were instructions nobody had asked for.

What an agent needs to know about BuildDog is in its MCP server: each tool's
description, and the guides the tools serve. The extensions skill's guidance
lives in the `start` topic of `extension.guide`
(`packages/extension-sdk/guide/start.md`), and the descriptions of
`extension.create` and `extension.guide` tell an agent to read it before it
builds.

Copies an earlier build wrote are removed:

- **In a workspace**, every skill directory in a harness's skill folder whose
  provenance marker names this plugin (`.sprintengine-skill.json`, source
  `sprintengine-studio`, and the directory's own name or none) is removed on
  the next workspace pass, which runs over every known workspace at start
  (`pruneStudioPluginSkillCopies` in `src/main/skills/studio-plugin.ts`). A
  skill a person wrote, or one another source installed under the same name,
  carries no such marker and stays. So does a copy the repository committed,
  and so does a copy in a skills folder that is reached through a link,
  because that folder lives outside the workspace. The same pass takes the
  area skills' lines out of BuildDog's marked block in the git exclude file.
- **In a server's own workspaces**, such as those of a server in a WSL
  distribution, the server runs the same prune once at start and once for
  each workspace that opens later
  (`src/server/workspaces/retired-skill-sweep.ts`).
- **In the app-owned launch copy** under userData, the layout number in its
  marker went up (`AGENT_INTEGRATION_LAYOUT`), so the copy is rebuilt from a
  template with no `skills/`, and the plugin's version went up, so older
  version folders are pruned at start.
- **In a WSL distribution**, the copy its BuildDog builds is replaced whole
  when its contents change, which they did.

The person's old choices file, `studio-area-skills.json` in the data folder,
is deleted when the app or a server starts.

## Why no third-party servers live here

This tree used to carry `brave-search/`, `kubernetes/` and `snyk/` — each an
outside MCP server packaged as a plugin with a hand-written `use-*` skill
teaching it — alongside `use-codex` and `use-railway` under the since-retired
`studio-skills/`. They are gone (2026-09-08). The studio ships its own plugin; a manual for somebody else's tool belongs with that tool's publisher,
where it is maintained against the product rather than drifting here. People
reach those through external marketplaces: any GitHub repository in this
Claude marketplace format can be added as a source, and Anthropic's own
`claude-plugins-official` already carries most of what used to be listed here
(Railway included, via `railwayapp/railway-skills`).

What remains true of anything this directory does publish: a `.mcp.json` names
env VARIABLES and never values, because this tree is published to a public
repository.
