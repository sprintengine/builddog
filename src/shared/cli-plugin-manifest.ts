// Agent CLI plugin manifest: the `plugin.json` contract and its validator.
//
// A CLI plugin tells the studio how to launch, resume, drive and complete an
// agent CLI (claude-code, codex, opencode, …). The app ships its CLIs as
// bundled plugins under `resources/plugins/<id>/plugin.json`; this validator is
// what the plugin registry runs over each one (src/main/plugin-manifest-validate.ts
// delegates its CLI branch here). It is app-side only: extensions talk to agents
// through the chat conversation API, so the published SDK carries no CLI plugin
// contract. Pure (no Node or DOM APIs), safe in any runtime.

import { parseCliPermissionModeId } from './cli-permission-mode'
import { parseCliPermissionPreset } from './cli-permission-preset'
import { isRecord } from './records'
import { copy } from './copy'

// ── Manifest shape ───────────────────────────────────────────────────────────

export type CliVariableType = 'string' | 'enum' | 'boolean' | 'number'

export type CliVariableDecl = {
  type: CliVariableType
  label: string
  description?: string
  default?: string | number | boolean
  required?: boolean
  options?: string[]
}

export type CliPermissionPreset = {
  label: string
  args: string[]
  env?: Record<string, string>
  /** The generic preset a mode of the CLI's own sits at; required for any key that is not one. */
  level?: 'manual' | 'auto' | 'bypass'
  summary?: string
  description?: string
}

/**
 * A launch/resume argv token: a literal string, or a directive that the host
 * expands from caller variables at spawn time.
 * - `{ spread }` — splice an array variable in place.
 * - `{ spreadIf }` — splice a variable only when it is set.
 * - `{ valueIf, value }` — emit `value` only when the named variable is set.
 */
export type CliArgvToken = string | { spread: string } | { spreadIf: string } | { valueIf: string; value: string }

export type CliLaunchSpec = {
  argv: CliArgvToken[]
  cwd?: string
  env?: Record<string, string>
}

export type CliResumeSpec = {
  supported: boolean
  argv?: CliArgvToken[]
}

export type CliPromptInjectionMode = 'positional-arg' | 'stdin-pipe' | 'send-after-ready' | 'file'

/**
 * When a CLI whose first message is typed in (`send-after-ready`, or an `input`
 * overflow) is ready to take it. The message goes as one bracketed paste and
 * one Enter, once the signal has been seen and the screen has been quiet for
 * half a second.
 *
 * - `bracketed-paste`: the CLI's line editor turned bracketed paste on, or its
 *   lifecycle hook reported in. Past `timeoutMs` with neither, the message is
 *   sent anyway. This is what a manifest that declares nothing gets.
 * - `output-match`: the CLI printed `pattern` (a regular expression over its raw
 *   output), or its lifecycle hook reported in. For a CLI that turns bracketed
 *   paste on for a dialog before its composer, where an Enter would answer the
 *   dialog. Past `timeoutMs` without a match, nothing is typed: the host tells
 *   the person the message was not sent and gives it back to them.
 */
export type CliReadinessSignal =
  { type: 'bracketed-paste'; timeoutMs: number } | { type: 'output-match'; pattern: string; timeoutMs: number }

/**
 * What a launch does with a first prompt too long for the platform's command
 * line. `input` (the default): launch without it and type it in once the CLI is
 * ready, adding `args` and `env` to that launch only. `file`: write it to a file
 * and render `args` (naming `{{promptFile}}`) in its place, for a CLI that
 * documents a file option. Either way the args are spread as
 * `promptOverflowArgs`.
 *
 * A `send-after-ready` manifest types every first message in, so its `input`
 * args and env ride every launch that carries one; `file` is not valid there.
 */
export type CliPromptOverflow =
  { mode: 'input'; args?: string[]; env?: Record<string, string> } | { mode: 'file'; args: string[] }

export type CliPromptInjection = {
  mode: CliPromptInjectionMode
  readiness?: CliReadinessSignal
  overflow?: CliPromptOverflow
}

export type CliCompletionMode = 'process-exit' | 'output-sentinel' | 'mcp-signal' | 'idle-at-prompt'

export type CliCompletionSpec = {
  mode: CliCompletionMode
  sentinel?: string
  signalTool?: string
  idleMs?: number
  promptPattern?: string
  fallback?: CliCompletionSpec
}

export type CliMcpConfigFormat = 'claude-code' | 'codex' | 'opencode' | 'generic'

export type CliMcpConfigSpec = {
  path: string
  userPath?: string
  format: CliMcpConfigFormat
}

export type CliCapabilities = {
  resumeSession: boolean
  sessionIdFromCaller: boolean
  toolUse: boolean
  mcpServers: boolean
  imageInput?: boolean
  chatHistoryFile?: string
}

// The manifest names no models: a picker lists what the CLI reports about
// itself and the ids the person adds in Settings (`allowCustomId`).
export type CliModelSelectionSpec = {
  args: string[]
  allowCustomId?: boolean
}

// Declares that the CLI supports reasoning-effort selection. Mirrors
// `modelSelection`: `args` are substituted templates spread into launch argv as
// `reasoningArgs`, with `{{reasoning}}` resolving to the selected level id
// (e.g. Codex: ["-c", "model_reasoning_effort=\"{{reasoning}}\""]). Args render
// only when a level is selected and differs from `default`, so an unset or
// default level passes no flag. `levels` is the closed set the CLI accepts.
type CliReasoningOption = {
  id: string
  label?: string
}

type CliReasoningSelectionSpec = {
  args: string[]
  levels: CliReasoningOption[]
  default?: string
}

// Declares that the CLI can be launched matching the host's light/dark color
// scheme. `args` are substituted templates spread into launch/resume argv as
// `themeArgs`, with `{{colorScheme}}` resolving to 'light' or 'dark'
// (e.g. ["--settings", "{\"theme\":\"{{colorScheme}}\"}"] for Claude Code).
//
// `schemes` is for CLIs that have no literal "light"/"dark" value and instead
// take a named theme per scheme. When set, the active scheme resolves through
// this map and is exposed to `args` as `{{themeName}}`
// (e.g. Codex's syntect theme names: ["-c", "tui.theme=\"{{themeName}}\""] with
// { light: "catppuccin-latte", dark: "catppuccin-mocha" }). A scheme absent
// from the map renders no theme args, so the CLI keeps its own detection.
type CliThemeSelectionSpec = {
  args: string[]
  schemes?: { light: string; dark: string }
}

/**
 * How the host's out-of-band context document reaches this CLI.
 *
 * `promptInjection` says how the USER's request gets in; this says how
 * everything the HOST wants the agent to know gets in without pretending to be
 * the user (an attached design system, the project's knowledge folder).
 *
 * - `argv` — the CLI takes an out-of-band flag. `args` are substituted
 *   templates spread into LAUNCH and RESUME argv as `contextArgs`, so a resumed
 *   session is re-told (e.g. ["--append-system-prompt-file", "{{contextFile}}"],
 *   or Cursor's ["--plugin-dir", "{{contextFile}}"] pointing at a one-session
 *   plugin directory).
 * - `env` — the CLI reads instructions out of an environment variable; `env` is
 *   merged into the launch env.
 * - `prompt` — the CLI has no out-of-band channel, so the host wraps the
 *   document in `<host-context>` tags and places it AFTER the user's prompt
 *   (the title hook reads the first words of that combined string).
 *
 * Omitted ⇒ `prompt`. Templates may reference `{{contextFile}}` (absolute path
 * of the document the host wrote), `{{contextFileJson}}` (that path as a JSON
 * string literal, quotes included, for a template that embeds it in a JSON
 * document), `{{contextText}}` (the document itself) and
 * `{{contextToml}}` (the document as a TOML basic-string literal, quoted and
 * escaped, for a CLI that takes it through a config override). Nothing renders
 * when the host has nothing to say.
 */
export type CliContextInjectionMode = 'argv' | 'env' | 'prompt'

export type CliContextInjection = {
  mode: CliContextInjectionMode
  args?: string[]
  env?: Record<string, string>
}

export type CliSkillSupport = 'native' | 'prompt-shim' | 'unsupported'
export type CliSkillInstallScope = 'workspace' | 'user'
export type CliSkillFormat = 'agent-skills-v1' | 'claude-code' | 'codex' | 'opencode' | 'generic'

export type CliSkillInstallTarget = {
  scope: CliSkillInstallScope
  path: string
  format: CliSkillFormat
  restartRequired?: boolean
}

export type CliSkillInvocation = {
  fileDropTemplate?: string
  explicitTemplate?: string
  nativeSlashCommand?: boolean
  explicitMention?: boolean
  implicitInvocation?: boolean
  /**
   * The character typed to name a skill mid-prompt (`/`, `$`). Omit when the
   * CLI has no in-prompt form — surfaces then offer a picker instead of a
   * type-ahead rather than borrowing another CLI's trigger.
   */
  mentionPrefix?: string
  /** What a picked skill inserts; defaults to `{{mentionPrefix}}{{skillId}}`. */
  mentionTemplate?: string
}

export type CliSkillIntegration = {
  support: CliSkillSupport
  harnessId: string
  installTargets?: CliSkillInstallTarget[]
  invocation?: CliSkillInvocation
}

/**
 * Authoritative agent-state integration: how the CLI's lifecycle hooks are
 * registered and how its native event names map to the studio's shared agent
 * phase vocabulary. A manifest without this spec declares that the CLI cannot
 * report authoritative agent state. Mirrors the app's `PluginAgentStateSpec`.
 */
type CliAgentStatePhase = 'starting' | 'thinking' | 'tool_use' | 'awaiting_input' | 'idle' | 'exited'

/** Payload fields the reporter forwards for discriminators to consult. */
type CliAgentStateDiscriminatorField = 'notificationType' | 'status' | 'terminationReason' | 'fullyIdle'

type CliAgentStateEventSpec = {
  /** Native event name exactly as the CLI's hook payload names it. */
  event: string
  /** Registration matcher (Claude-style `matcher` key), when the CLI wants one. */
  matcher?: string
  phase: CliAgentStatePhase
  /**
   * Payload discriminator: the phase applies only when the named frame field's
   * value is in `oneOf`; any other (or absent) value drops the frame.
   */
  when?: { field: CliAgentStateDiscriminatorField; oneOf: string[] }
  /**
   * Failure discriminator: the event additionally counts as a failed turn when
   * the named frame field's value is in `oneOf` (a turn-end whose payload
   * carries the outcome). Absent/unlisted values leave declared flags as-is.
   */
  failureWhen?: { field: CliAgentStateDiscriminatorField; oneOf: string[] }
  /** Registered in the CLI's hook config (default true); false = map-only. */
  register?: boolean
  /** This event is the session's turn end. */
  turnEnd?: boolean
  /** This event signals a failed turn. */
  failure?: boolean
  /**
   * This event opens (`start`) or closes (`stop`) background work the session
   * still owns (a subagent). A turn end arriving with work open is held as
   * working until the turn end that arrives with nothing outstanding.
   */
  background?: 'start' | 'stop'
}

/** Where `path` resolves from: the workspace root (default) or the user's home. */
type CliAgentStateRegistrationScope = 'workspace' | 'user'

type CliAgentStateRegistrationSpec = (
  | { kind: 'settings-json'; path: string }
  | { kind: 'flat-hooks-json'; path: string }
  | { kind: 'toml-block'; path: string }
  | { kind: 'toml-array-block'; path: string }
  | { kind: 'owned-json'; path: string }
  | { kind: 'named-hooks-json'; path: string }
  | { kind: 'plugin-file'; path: string; template: string }
) & { scope?: CliAgentStateRegistrationScope }

type CliAgentStateSpec = {
  registration: CliAgentStateRegistrationSpec
  events: CliAgentStateEventSpec[]
  /**
   * Opt in to the status-line forwarder: this CLI supports Claude Code's
   * `statusLine` setting, so the install also writes one into the same settings
   * file, wrapping whatever status line the person already configured. It is
   * how the studio learns a session's context-window usage; no hook event
   * carries that number. Only meaningful for a `settings-json` registration.
   */
  statusLine?: boolean
}

/**
 * A credential the CLI needs to reach an authenticated endpoint. The studio
 * stores the value in its shared, encrypted credential store and exposes it to
 * `launch.env` as `{{secret}}` at spawn time — the token never appears in argv
 * or the manifest. `env` optionally names an environment variable consulted as a
 * fallback source. Most CLIs use the user's own logged-in account and declare no
 * `auth`; declare it only when the CLI talks to a keyed endpoint (e.g. an
 * Anthropic-compatible provider such as Z.AI).
 */
export type CliAuthSpec = {
  type: 'api-key'
  label: string
  env?: string
}

/**
 * The authoring contract for a BYO-CLI plugin (`kind: 'cli'`). This is the
 * public mirror of the app's internal CLI plugin manifest. Fields the app adds
 * later are accepted leniently by the validator so a forward-compatible plugin
 * still loads.
 */
export type CliPluginManifest = {
  kind?: 'cli'
  id: string
  displayName: string
  publisher?: string
  version: number
  binary: string
  variables?: Record<string, CliVariableDecl>
  /**
   * The CLI's permission modes, keyed by id. `manual`, `auto` and `bypass` key
   * the mode that stands for that preset (the retired keys `default`,
   * `auto_workspace` and `bypass_all` are still read for them); any other key
   * is a mode of the CLI's own when it names the preset it sits at in
   * `level`, and is ignored when it does not. `none` passes no permission
   * flag: it may be keyed for its label alone (bundled manifests give it no
   * args). A CLI with no permission setting declares an empty object.
   */
  permissionPresets: Record<string, CliPermissionPreset>
  launch: CliLaunchSpec
  resume?: CliResumeSpec
  promptInjection: CliPromptInjection
  /** How the host-context document reaches this CLI. Omitted ⇒ `prompt`. */
  contextInjection?: CliContextInjection
  completion: CliCompletionSpec
  mcpConfig?: CliMcpConfigSpec
  capabilities: CliCapabilities
  modelSelection?: CliModelSelectionSpec
  reasoningSelection?: CliReasoningSelectionSpec
  themeSelection?: CliThemeSelectionSpec
  /** Plugin directories the CLI accepts at launch, one flag per directory. */
  launchPlugins?: CliLaunchPluginsSpec
  /** A settings document the CLI accepts at launch, as one merged value. */
  launchSettings?: CliLaunchSettingsSpec
  skillIntegration?: CliSkillIntegration
  agentStateSpec?: CliAgentStateSpec
  auth?: CliAuthSpec
  /** The CLI's own updater, right however the CLI was installed: `args` run against its binary. */
  update?: CliUpdateSpec
  /**
   * The CLI's own updater for an install no package manager made (the vendor's
   * install script). Run only when the binary is under neither Homebrew nor npm.
   */
  selfUpdate?: CliUpdateSpec
}

export type CliUpdateSpec = {
  args: string[]
}

// Plugin directories handed to the CLI on its command line, one flag per
// directory: `args` is rendered once per directory with `{{pluginDir}}` bound
// to it. It is how a host ships its own skills, hooks and MCP server to a
// session without installing anything into the user's repository.
export type CliLaunchPluginsSpec = {
  args: string[]
}

// A settings document handed to the CLI on its command line, for settings a
// plugin cannot carry. `args` is rendered once with `{{launchSettingsJson}}`
// bound to every setting the launch wants, merged into ONE value — a host that
// passed two such flags would be relying on repeat behaviour no CLI documents.
export type CliLaunchSettingsSpec = {
  args: string[]
}

// ── Validator ────────────────────────────────────────────────────────────────

export type CliManifestIssue = { path: string; message: string }

export type CliManifestResult = { ok: true; manifest: CliPluginManifest } | { ok: false; issues: CliManifestIssue[] }

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/
const INJECTION_MODES: CliPromptInjectionMode[] = ['positional-arg', 'stdin-pipe', 'send-after-ready', 'file']
const CONTEXT_INJECTION_MODES: CliContextInjectionMode[] = ['argv', 'env', 'prompt']
/** The variables a `contextInjection` template may spend the document through. */
const CONTEXT_TEMPLATE_VARIABLES = ['contextFile', 'contextFileJson', 'contextText', 'contextToml'] as const
const COMPLETION_MODES: CliCompletionMode[] = ['process-exit', 'output-sentinel', 'mcp-signal', 'idle-at-prompt']
const MCP_FORMATS: CliMcpConfigFormat[] = ['claude-code', 'codex', 'opencode', 'generic']
const VARIABLE_TYPES: CliVariableType[] = ['string', 'enum', 'boolean', 'number']
const SKILL_SUPPORTS: CliSkillSupport[] = ['native', 'prompt-shim', 'unsupported']
const SKILL_INSTALL_SCOPES = ['workspace', 'user'] as const
const SKILL_FORMATS = ['agent-skills-v1', 'claude-code', 'codex', 'opencode', 'generic'] as const
// Fields that only belong on provider manifests (kind: 'provider'); a CLI
// manifest carrying any of them is malformed. Mirrors the app's loader. `auth`
// is intentionally NOT here: it is a shared credential descriptor a CLI plugin
// may declare when it proxies an authenticated endpoint (e.g. Z.AI).
const PROVIDER_ONLY_FIELDS = ['providerType', 'models', 'adapter', 'signature'] as const
const AUTH_TYPES = ['api-key'] as const

/**
 * Validate an untrusted value as a CLI plugin manifest. Pure structural check
 * mirroring the app's required-field rules: a manifest that passes here is
 * accepted by the studio's loader (which re-validates and additionally checks
 * deep skill/template details). Provider manifests (`kind: 'provider'`) are not
 * handled here.
 */
export function validateCliPluginManifest(value: unknown): CliManifestResult {
  const issues: CliManifestIssue[] = []
  if (!isRecord(value)) {
    return { ok: false, issues: [{ path: '', message: copy.shared.cliPluginManifest.cLIPluginManifestMustBe }] }
  }

  if (value.kind !== undefined && value.kind !== 'cli') {
    issues.push({
      path: 'kind',
      message: copy.shared.cliPluginManifest.kindMustBeCliWhen,
    })
  }
  for (const field of PROVIDER_ONLY_FIELDS) {
    if (field in value) {
      issues.push({ path: field, message: copy.shared.cliPluginManifest.isOnlyValidOnProvider(field) })
    }
  }

  requireString(value, 'id', issues, ID_PATTERN)
  requireString(value, 'displayName', issues)
  requireString(value, 'binary', issues)
  if (typeof value.version !== 'number' || !Number.isInteger(value.version) || value.version < 1) {
    issues.push({ path: 'version', message: copy.shared.cliPluginManifest.versionMustBeAPositive })
  }
  if (value.publisher !== undefined) {
    // Present ⇒ must be a non-empty string (matches the app's requireString).
    requireString(value, 'publisher', issues)
  }

  validatePermissionPresets(value.permissionPresets, issues)
  validateLaunch(value.launch, issues)
  if (value.resume !== undefined) validateResume(value.resume, issues)
  validatePromptInjection(value.promptInjection, issues)
  if (value.contextInjection !== undefined) validateContextInjection(value.contextInjection, issues)
  validateCompletion(value.completion, 'completion', issues)
  if (value.mcpConfig !== undefined) validateMcpConfig(value.mcpConfig, issues)
  validateCapabilities(value.capabilities, issues)
  if (value.variables !== undefined) validateVariables(value.variables, issues)
  if (value.modelSelection !== undefined) validateModelSelection(value.modelSelection, issues)
  if (value.reasoningSelection !== undefined) validateReasoningSelection(value.reasoningSelection, issues)
  if (value.themeSelection !== undefined) validateThemeSelection(value.themeSelection, issues)
  if (value.launchPlugins !== undefined) validateLaunchPlugins(value.launchPlugins, issues)
  if (value.launchSettings !== undefined) validateLaunchSettings(value.launchSettings, issues)
  if (value.skillIntegration !== undefined) validateSkillIntegration(value.skillIntegration, issues)
  if (value.agentStateSpec !== undefined) validateAgentStateSpec(value.agentStateSpec, issues)
  if (value.auth !== undefined) validateAuth(value.auth, issues)
  if (value.update !== undefined) validateUpdateSpec(value.update, 'update', issues)
  if (value.selfUpdate !== undefined) validateUpdateSpec(value.selfUpdate, 'selfUpdate', issues)

  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, manifest: value as unknown as CliPluginManifest }
}

/** Parse and validate plugin.json source text. */
export function parseCliPluginManifest(source: string): CliManifestResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch (error) {
    return {
      ok: false,
      issues: [{ path: '', message: copy.shared.cliPluginManifest.invalidJson(error) }],
    }
  }
  return validateCliPluginManifest(parsed)
}

function validatePermissionPresets(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'permissionPresets', message: copy.shared.cliPluginManifest.permissionPresetsMustBeAnObject })
    return
  }
  for (const [name, preset] of Object.entries(value)) {
    const path = `permissionPresets.${name}`
    if (!isRecord(preset)) {
      issues.push({ path, message: copy.shared.cliPluginManifest.presetMustBeAnObject })
      continue
    }
    requireString(preset, 'label', issues, undefined, path)
    if (!Array.isArray(preset.args) || preset.args.some((arg) => typeof arg !== 'string')) {
      issues.push({ path: `${path}.args`, message: copy.shared.cliPluginManifest.argsMustBeAnArray })
    }
    if (
      preset.env !== undefined &&
      (!isRecord(preset.env) || Object.values(preset.env).some((entry) => typeof entry !== 'string'))
    ) {
      issues.push({ path: `${path}.env`, message: copy.shared.cliPluginManifest.envMustBeAnObject })
    }
    for (const key of ['summary', 'description'] as const) {
      if (preset[key] !== undefined && typeof preset[key] !== 'string')
        issues.push({ path: `${path}.${key}`, message: copy.shared.cliPluginManifest.mustBeAString(key) })
    }
    // `none` passes nothing whatever its entry says, so only its label is read.
    if (name === 'none') continue
    const generic = parseCliPermissionPreset(name)
    if (generic) {
      if (preset.level !== undefined && preset.level !== generic)
        issues.push({ path: `${path}.level`, message: copy.shared.cliPluginManifest.aKeyIsTheLevel(name, generic) })
    } else if (preset.level !== undefined) {
      // A key with no level is no mode at all, and is ignored as keys for
      // retired presets always were: a third-party manifest written before
      // modes of a CLI's own existed still loads.
      if (!parseCliPermissionModeId(name)) issues.push({ path, message: copy.shared.cliPluginManifest.aModeIdIsA })
      else if (preset.level !== 'manual' && preset.level !== 'auto' && preset.level !== 'bypass')
        issues.push({
          path: `${path}.level`,
          message: copy.shared.cliPluginManifest.aModeOfTheCLIs,
        })
    }
  }
}

function validateArgv(value: unknown, path: string, issues: CliManifestIssue[]): void {
  if (!Array.isArray(value) || value.length === 0) {
    issues.push({ path, message: copy.shared.cliPluginManifest.mustBeANonEmpty(path) })
    return
  }
  value.forEach((token, index) => {
    const tokenPath = `${path}[${index}]`
    if (typeof token === 'string') return
    if (!isRecord(token)) {
      issues.push({ path: tokenPath, message: copy.shared.cliPluginManifest.argvTokensMustBeStrings })
      return
    }
    const directives = ['spread', 'spreadIf', 'valueIf'].filter((key) => key in token)
    if (directives.length !== 1) {
      issues.push({ path: tokenPath, message: copy.shared.cliPluginManifest.argvDirectiveMustUseExactly })
      return
    }
    if (directives[0] === 'valueIf') {
      if (typeof token.valueIf !== 'string')
        issues.push({ path: `${tokenPath}.valueIf`, message: copy.shared.cliPluginManifest.valueIfMustBeAString })
      if (typeof token.value !== 'string')
        issues.push({ path: `${tokenPath}.value`, message: copy.shared.cliPluginManifest.valueMustBeAString })
    } else if (typeof token[directives[0]] !== 'string') {
      issues.push({
        path: `${tokenPath}.${directives[0]}`,
        message: copy.shared.cliPluginManifest.mustBeAStringVariable(directives[0]),
      })
    }
  })
}

function validateLaunch(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'launch', message: copy.shared.cliPluginManifest.launchMustBeAnObject })
    return
  }
  validateArgv(value.argv, 'launch.argv', issues)
  if (value.cwd !== undefined && typeof value.cwd !== 'string') {
    issues.push({ path: 'launch.cwd', message: copy.shared.cliPluginManifest.launchCwdMustBeA })
  }
  if (value.env !== undefined) {
    if (!isRecord(value.env) || Object.values(value.env).some((v) => typeof v !== 'string')) {
      issues.push({ path: 'launch.env', message: copy.shared.cliPluginManifest.launchEnvMustBeAn })
    }
  }
}

function validateResume(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'resume', message: copy.shared.cliPluginManifest.resumeMustBeAnObject })
    return
  }
  if (typeof value.supported !== 'boolean') {
    issues.push({ path: 'resume.supported', message: copy.shared.cliPluginManifest.resumeSupportedMustBeA })
  }
  if (value.argv !== undefined) validateArgv(value.argv, 'resume.argv', issues)
}

function validatePromptInjection(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'promptInjection', message: copy.shared.cliPluginManifest.promptInjectionMustBeAnObject })
    return
  }
  if (typeof value.mode !== 'string' || !INJECTION_MODES.includes(value.mode as CliPromptInjectionMode)) {
    issues.push({
      path: 'promptInjection.mode',
      message: copy.shared.cliPluginManifest.modeMustBeOneOf(INJECTION_MODES.join(', ')),
    })
  }
  if (value.mode === 'send-after-ready' && !isRecord(value.readiness)) {
    issues.push({ path: 'promptInjection.readiness', message: copy.shared.cliPluginManifest.sendAfterReadyRequiresA })
  } else if (value.readiness !== undefined) {
    validateReadiness(value.readiness, issues)
  }
  if (value.mode === 'send-after-ready' && isRecord(value.overflow) && value.overflow.mode === 'file') {
    issues.push({
      path: 'promptInjection.overflow.mode',
      message: copy.shared.cliPluginManifest.sendAfterReadyTypesThe,
    })
  }
  if (value.overflow !== undefined) validatePromptOverflow(value.overflow, issues)
}

function validateReadiness(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'promptInjection.readiness', message: copy.shared.cliPluginManifest.readinessMustBeAnObject })
    return
  }
  if (value.type !== 'output-match' && value.type !== 'bracketed-paste') {
    issues.push({
      path: 'promptInjection.readiness.type',
      message: copy.shared.cliPluginManifest.readinessTypeMustBeOne,
    })
  }
  if (value.type === 'output-match') {
    if (typeof value.pattern !== 'string' || value.pattern.length === 0) {
      issues.push({
        path: 'promptInjection.readiness.pattern',
        message: copy.shared.cliPluginManifest.readinessPatternMustBeA,
      })
    } else if (!isValidRegExp(value.pattern)) {
      issues.push({
        path: 'promptInjection.readiness.pattern',
        message: copy.shared.cliPluginManifest.readinessPatternMustBeA2,
      })
    }
  }
  if (typeof value.timeoutMs !== 'number' || !Number.isFinite(value.timeoutMs) || value.timeoutMs <= 0) {
    issues.push({
      path: 'promptInjection.readiness.timeoutMs',
      message: copy.shared.cliPluginManifest.readinessTimeoutMsMustBeA,
    })
  }
}

function isValidRegExp(pattern: string): boolean {
  try {
    new RegExp(pattern)
    return true
  } catch {
    return false
  }
}

function validatePromptOverflow(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'promptInjection.overflow', message: copy.shared.cliPluginManifest.overflowMustBeAnObject })
    return
  }
  if (value.mode !== 'input' && value.mode !== 'file') {
    issues.push({ path: 'promptInjection.overflow.mode', message: copy.shared.cliPluginManifest.overflowModeMustBeOne })
  }
  const args = value.args
  const argsAreStrings = Array.isArray(args) && args.every((arg) => typeof arg === 'string')
  if (args !== undefined && !argsAreStrings) {
    issues.push({ path: 'promptInjection.overflow.args', message: copy.shared.cliPluginManifest.overflowArgsMustBeAn })
  }
  const env = value.env
  if (env !== undefined) {
    if (value.mode !== 'input') {
      issues.push({
        path: 'promptInjection.overflow.env',
        message: copy.shared.cliPluginManifest.overflowEnvIsOnlyValid,
      })
    } else if (!isRecord(env) || !Object.values(env).every((entry) => typeof entry === 'string')) {
      issues.push({
        path: 'promptInjection.overflow.env',
        message: copy.shared.cliPluginManifest.overflowEnvMustMapNames,
      })
    }
  }
  if (value.mode === 'file' && (!argsAreStrings || !(args as string[]).some((arg) => arg.includes('{{promptFile}}')))) {
    issues.push({
      path: 'promptInjection.overflow.args',
      message: copy.shared.cliPluginManifest.aFileOverflowMustName,
    })
  }
}

function validateContextInjection(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'contextInjection', message: copy.shared.cliPluginManifest.contextInjectionMustBeAnObject })
    return
  }
  if (typeof value.mode !== 'string' || !CONTEXT_INJECTION_MODES.includes(value.mode as CliContextInjectionMode)) {
    issues.push({
      path: 'contextInjection.mode',
      message: copy.shared.cliPluginManifest.modeMustBeOneOf(CONTEXT_INJECTION_MODES.join(', ')),
    })
    return
  }

  const hasArgs = Array.isArray(value.args) && value.args.length > 0
  if (value.args !== undefined) {
    if (!Array.isArray(value.args) || value.args.some((arg) => typeof arg !== 'string')) {
      issues.push({
        path: 'contextInjection.args',
        message: copy.shared.cliPluginManifest.contextInjectionArgsMustBeAn,
      })
    } else {
      value.args.forEach((template, index) => {
        validateTemplateVariables(
          template as string,
          `contextInjection.args[${index}]`,
          CONTEXT_TEMPLATE_VARIABLES,
          issues,
        )
      })
    }
  }

  const hasEnv = isRecord(value.env) && Object.keys(value.env).length > 0
  if (value.env !== undefined) {
    if (!isRecord(value.env) || Object.values(value.env).some((entry) => typeof entry !== 'string')) {
      issues.push({
        path: 'contextInjection.env',
        message: copy.shared.cliPluginManifest.contextInjectionEnvMustBeAn,
      })
    } else {
      for (const [name, template] of Object.entries(value.env)) {
        validateTemplateVariables(
          template as string,
          `contextInjection.env.${name}`,
          CONTEXT_TEMPLATE_VARIABLES,
          issues,
        )
      }
    }
  }

  // A declared channel with nothing to send down it is the failure that would
  // otherwise be silent: the manifest reads as "this CLI takes a system prompt"
  // and the CLI is told nothing.
  if (value.mode === 'argv' && !hasArgs) {
    issues.push({ path: 'contextInjection.args', message: copy.shared.cliPluginManifest.argvContextInjectionRequiresA })
  }
  if (value.mode === 'env' && !hasEnv) {
    issues.push({ path: 'contextInjection.env', message: copy.shared.cliPluginManifest.envContextInjectionRequiresA })
  }
  // And the reverse: args/env on a `prompt` manifest would never render, so the
  // author is saying one thing and getting another.
  if (value.mode === 'prompt' && (hasArgs || hasEnv)) {
    issues.push({
      path: 'contextInjection',
      message: copy.shared.cliPluginManifest.promptContextInjectionRendersNo,
    })
  }
}

function validateCompletion(value: unknown, path: string, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path, message: copy.shared.cliPluginManifest.mustBeAnObject(path) })
    return
  }
  if (typeof value.mode !== 'string' || !COMPLETION_MODES.includes(value.mode as CliCompletionMode)) {
    issues.push({
      path: `${path}.mode`,
      message: copy.shared.cliPluginManifest.modeMustBeOneOf(COMPLETION_MODES.join(', ')),
    })
    return
  }
  if (value.mode === 'output-sentinel' && typeof value.sentinel !== 'string') {
    issues.push({ path: `${path}.sentinel`, message: copy.shared.cliPluginManifest.outputSentinelCompletionRequiresA })
  }
  if (value.mode === 'mcp-signal' && typeof value.signalTool !== 'string') {
    issues.push({ path: `${path}.signalTool`, message: copy.shared.cliPluginManifest.mcpSignalCompletionRequiresA })
  }
  if (value.mode === 'idle-at-prompt') {
    if (typeof value.idleMs !== 'number' || value.idleMs <= 0) {
      issues.push({ path: `${path}.idleMs`, message: copy.shared.cliPluginManifest.idleAtPromptRequiresA })
    }
    if (typeof value.promptPattern !== 'string' || value.promptPattern.length === 0) {
      issues.push({ path: `${path}.promptPattern`, message: copy.shared.cliPluginManifest.idleAtPromptRequiresA2 })
    }
  }
  if (value.fallback !== undefined) validateCompletion(value.fallback, `${path}.fallback`, issues)
}

function validateMcpConfig(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'mcpConfig', message: copy.shared.cliPluginManifest.mcpConfigMustBeAnObject })
    return
  }
  if (typeof value.path !== 'string' || value.path.length === 0) {
    issues.push({ path: 'mcpConfig.path', message: copy.shared.cliPluginManifest.mcpConfigPathMustBeA })
  }
  if (value.userPath !== undefined && (typeof value.userPath !== 'string' || value.userPath.length === 0)) {
    issues.push({ path: 'mcpConfig.userPath', message: copy.shared.cliPluginManifest.mcpConfigUserPathMustBeA })
  }
  if (typeof value.format !== 'string' || !MCP_FORMATS.includes(value.format as CliMcpConfigFormat)) {
    issues.push({
      path: 'mcpConfig.format',
      message: copy.shared.cliPluginManifest.mcpConfigFormatMustBeOne(MCP_FORMATS.join(', ')),
    })
  }
}

const AGENT_STATE_PHASES: CliAgentStatePhase[] = [
  'starting',
  'thinking',
  'tool_use',
  'awaiting_input',
  'idle',
  'exited',
]
const AGENT_STATE_REGISTRATION_KINDS = [
  'settings-json',
  'flat-hooks-json',
  'toml-block',
  'toml-array-block',
  'owned-json',
  'named-hooks-json',
  'plugin-file',
] as const
const AGENT_STATE_REGISTRATION_SCOPES = ['workspace', 'user', 'agent-config'] as const
const AGENT_STATE_DISCRIMINATOR_FIELDS = ['notificationType', 'status', 'terminationReason', 'fullyIdle'] as const

// Registration paths are written inside their scope root (the workspace, or
// the user's home for scope: user) at install time, so they must stay strictly
// relative — no traversal, no absolute paths, no backslashes, and no `:` in
// any segment: on Windows a `C:`-style segment makes path.resolve()
// drive-relative and escapes the scope root entirely.
function isSafeWorkspaceRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.includes('\0') || value.includes('\\') || value.includes(':') || value.startsWith('/')) return false
  const segments = value.split('/')
  return !segments.some((segment) => segment === '..' || segment === '.' || segment.length === 0)
}

function validateAgentStateSpec(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'agentStateSpec', message: copy.shared.cliPluginManifest.agentStateSpecMustBeAnObject })
    return
  }
  const registration = value.registration
  if (!isRecord(registration)) {
    issues.push({
      path: 'agentStateSpec.registration',
      message: copy.shared.cliPluginManifest.agentStateSpecRegistrationMustBeAn,
    })
  } else {
    if (
      typeof registration.kind !== 'string' ||
      !(AGENT_STATE_REGISTRATION_KINDS as readonly string[]).includes(registration.kind)
    ) {
      issues.push({
        path: 'agentStateSpec.registration.kind',
        message: copy.shared.cliPluginManifest.registrationKindMustBeOne(AGENT_STATE_REGISTRATION_KINDS.join(', ')),
      })
    }
    if (!isSafeWorkspaceRelativePath(registration.path)) {
      issues.push({
        path: 'agentStateSpec.registration.path',
        message: copy.shared.cliPluginManifest.registrationPathMustBeA,
      })
    }
    if (registration.kind === 'plugin-file') {
      if (typeof registration.template !== 'string' || registration.template.length === 0) {
        issues.push({
          path: 'agentStateSpec.registration.template',
          message: copy.shared.cliPluginManifest.pluginFileRegistrationRequiresA,
        })
      }
    } else if (registration.template !== undefined) {
      issues.push({
        path: 'agentStateSpec.registration.template',
        message: copy.shared.cliPluginManifest.registrationTemplateIsOnlyValid,
      })
    }
    if (
      registration.scope !== undefined &&
      !(AGENT_STATE_REGISTRATION_SCOPES as readonly string[]).includes(registration.scope as string)
    ) {
      issues.push({
        path: 'agentStateSpec.registration.scope',
        message: copy.shared.cliPluginManifest.registrationScopeMustBeOne(AGENT_STATE_REGISTRATION_SCOPES.join(', ')),
      })
    }
  }
  if (value.statusLine !== undefined) {
    if (typeof value.statusLine !== 'boolean') {
      issues.push({
        path: 'agentStateSpec.statusLine',
        message: copy.shared.cliPluginManifest.statusLineMustBeABoolean,
      })
    } else if (
      value.statusLine &&
      isRecord(registration) &&
      registration.scope !== undefined &&
      registration.scope !== 'workspace'
    ) {
      // A user-global registration has no project `.claude/` to read the
      // person's own status line out of, so the install skips it entirely.
      issues.push({
        path: 'agentStateSpec.statusLine',
        message: copy.shared.cliPluginManifest.statusLineIsNotSupportedFor,
      })
    } else if (value.statusLine && isRecord(registration) && registration.kind !== 'settings-json') {
      // The setting being written is Claude Code's `statusLine`, which lives in
      // the same settings JSON the hooks do. Declaring it against any other
      // registration kind is an authoring error, not a silent no-op.
      issues.push({
        path: 'agentStateSpec.statusLine',
        message: copy.shared.cliPluginManifest.statusLineIsOnlySupportedFor,
      })
    }
  }
  if (!Array.isArray(value.events) || value.events.length === 0) {
    issues.push({ path: 'agentStateSpec.events', message: copy.shared.cliPluginManifest.agentStateSpecEventsMustBeA })
    return
  }
  const seen = new Set<string>()
  value.events.forEach((entry, index) => {
    const path = `agentStateSpec.events[${index}]`
    if (!isRecord(entry)) {
      issues.push({ path, message: copy.shared.cliPluginManifest.eventSpecMustBeAn })
      return
    }
    if (typeof entry.event !== 'string' || entry.event.length === 0) {
      issues.push({ path: `${path}.event`, message: copy.shared.cliPluginManifest.eventMustBeANon })
    } else if (seen.has(entry.event)) {
      issues.push({ path: `${path}.event`, message: copy.shared.cliPluginManifest.duplicateEvent(entry.event) })
    } else {
      seen.add(entry.event)
    }
    if (typeof entry.phase !== 'string' || !(AGENT_STATE_PHASES as readonly string[]).includes(entry.phase)) {
      issues.push({
        path: `${path}.phase`,
        message: copy.shared.cliPluginManifest.phaseMustBeOneOf(AGENT_STATE_PHASES.join(', ')),
      })
    }
    if (entry.matcher !== undefined && typeof entry.matcher !== 'string') {
      issues.push({ path: `${path}.matcher`, message: copy.shared.cliPluginManifest.matcherMustBeAString })
    }
    for (const flag of ['register', 'turnEnd', 'failure'] as const) {
      if (entry[flag] !== undefined && typeof entry[flag] !== 'boolean') {
        issues.push({ path: `${path}.${flag}`, message: copy.shared.cliPluginManifest.mustBeABooleanWhen(flag) })
      }
    }
    if (entry.background !== undefined && entry.background !== 'start' && entry.background !== 'stop') {
      issues.push({ path: `${path}.background`, message: copy.shared.cliPluginManifest.backgroundMustBeStartOr })
    }
    for (const clause of ['when', 'failureWhen'] as const) {
      const value = entry[clause]
      if (value === undefined) continue
      if (
        !isRecord(value) ||
        !(AGENT_STATE_DISCRIMINATOR_FIELDS as readonly string[]).includes(value.field as string)
      ) {
        issues.push({
          path: `${path}.${clause}.field`,
          message: copy.shared.cliPluginManifest.fieldMustBeOneOf(clause, AGENT_STATE_DISCRIMINATOR_FIELDS.join(', ')),
        })
      } else if (
        !Array.isArray(value.oneOf) ||
        value.oneOf.length === 0 ||
        value.oneOf.some((v: unknown) => typeof v !== 'string' || v.length === 0)
      ) {
        issues.push({
          path: `${path}.${clause}.oneOf`,
          message: copy.shared.cliPluginManifest.oneOfMustBeANon(clause),
        })
      }
    }
  })
}

function validateCapabilities(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'capabilities', message: copy.shared.cliPluginManifest.capabilitiesMustBeAnObject })
    return
  }
  for (const name of ['resumeSession', 'sessionIdFromCaller', 'toolUse', 'mcpServers'] as const) {
    if (typeof value[name] !== 'boolean') {
      issues.push({ path: `capabilities.${name}`, message: copy.shared.cliPluginManifest.mustBeABoolean(name) })
    }
  }
  if (value.imageInput !== undefined && typeof value.imageInput !== 'boolean') {
    issues.push({ path: 'capabilities.imageInput', message: copy.shared.cliPluginManifest.imageInputMustBeABoolean })
  }
  if (value.chatHistoryFile !== undefined && typeof value.chatHistoryFile !== 'string') {
    issues.push({
      path: 'capabilities.chatHistoryFile',
      message: copy.shared.cliPluginManifest.chatHistoryFileMustBeAString,
    })
  }
}

// The host renders these args once per plugin directory, with `{{pluginDir}}`
// bound to it, so a manifest that never spends that variable would pass the
// same flag twice and hand the CLI one directory it was not given.
function validateLaunchPlugins(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'launchPlugins', message: copy.shared.cliPluginManifest.launchPluginsMustBeAnObject })
    return
  }
  if (!Array.isArray(value.args) || value.args.length === 0 || value.args.some((arg) => typeof arg !== 'string')) {
    issues.push({
      path: 'launchPlugins.args',
      message: copy.shared.cliPluginManifest.launchPluginsArgsMustBeA,
    })
    return
  }
  if (!value.args.some((arg) => typeof arg === 'string' && arg.includes('{{pluginDir}}'))) {
    issues.push({
      path: 'launchPlugins.args',
      message: copy.shared.cliPluginManifest.launchPluginsArgsMustReference,
    })
  }
}

// Rendered once with the whole document bound to `{{launchSettingsJson}}`, so a
// manifest that never spends that variable would pass a flag with no settings
// in it — and, because declaring this suppresses the separate theme flag, would
// silently drop the theme as well.
function validateLaunchSettings(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'launchSettings', message: copy.shared.cliPluginManifest.launchSettingsMustBeAnObject })
    return
  }
  if (!Array.isArray(value.args) || value.args.length === 0 || value.args.some((arg) => typeof arg !== 'string')) {
    issues.push({
      path: 'launchSettings.args',
      message: copy.shared.cliPluginManifest.launchSettingsArgsMustBeA,
    })
    return
  }
  if (!value.args.some((arg) => typeof arg === 'string' && arg.includes('{{launchSettingsJson}}'))) {
    issues.push({
      path: 'launchSettings.args',
      message: copy.shared.cliPluginManifest.launchSettingsArgsMustReference,
    })
  }
}

function validateThemeSelection(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'themeSelection', message: copy.shared.cliPluginManifest.themeSelectionMustBeAnObject })
    return
  }
  if (!Array.isArray(value.args) || value.args.length === 0 || value.args.some((arg) => typeof arg !== 'string')) {
    issues.push({
      path: 'themeSelection.args',
      message: copy.shared.cliPluginManifest.themeSelectionArgsMustBeA,
    })
  }
  if (value.schemes !== undefined) {
    if (!isRecord(value.schemes)) {
      issues.push({
        path: 'themeSelection.schemes',
        message: copy.shared.cliPluginManifest.themeSelectionSchemesMustBeAn,
      })
    } else {
      for (const scheme of ['light', 'dark'] as const) {
        const name = (value.schemes as Record<string, unknown>)[scheme]
        if (typeof name !== 'string' || name.length === 0) {
          issues.push({
            path: `themeSelection.schemes.${scheme}`,
            message: copy.shared.cliPluginManifest.themeSelectionSchemesMustBeA(scheme),
          })
        }
      }
    }
  }
}

function validateReasoningSelection(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'reasoningSelection', message: copy.shared.cliPluginManifest.reasoningSelectionMustBeAnObject })
    return
  }
  if (!Array.isArray(value.args) || value.args.length === 0 || value.args.some((arg) => typeof arg !== 'string')) {
    issues.push({
      path: 'reasoningSelection.args',
      message: copy.shared.cliPluginManifest.reasoningSelectionArgsMustBeA,
    })
  }
  const levelIds: string[] = []
  if (!Array.isArray(value.levels) || value.levels.length === 0) {
    issues.push({
      path: 'reasoningSelection.levels',
      message: copy.shared.cliPluginManifest.reasoningSelectionLevelsMustBeA,
    })
  } else {
    value.levels.forEach((level, index) => {
      const path = `reasoningSelection.levels[${index}]`
      if (!isRecord(level)) {
        issues.push({ path, message: copy.shared.cliPluginManifest.reasoningLevelMustBeAn })
        return
      }
      requireString(level, 'id', issues, undefined, path)
      if (typeof level.id === 'string') levelIds.push(level.id)
      // Present ⇒ non-empty string (matches the app's requireString).
      if (level.label !== undefined) requireString(level, 'label', issues, undefined, path)
    })
  }
  if (value.default !== undefined) {
    if (typeof value.default !== 'string' || value.default.length === 0) {
      issues.push({
        path: 'reasoningSelection.default',
        message: copy.shared.cliPluginManifest.reasoningSelectionDefaultMustBeA,
      })
    } else if (levelIds.length > 0 && !levelIds.includes(value.default)) {
      issues.push({
        path: 'reasoningSelection.default',
        message: copy.shared.cliPluginManifest.reasoningSelectionDefaultMustBeOne,
      })
    }
  }
}

function validateModelSelection(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'modelSelection', message: copy.shared.cliPluginManifest.modelSelectionMustBeAnObject })
    return
  }
  if (!Array.isArray(value.args) || value.args.length === 0 || value.args.some((arg) => typeof arg !== 'string')) {
    issues.push({
      path: 'modelSelection.args',
      message: copy.shared.cliPluginManifest.modelSelectionArgsMustBeA,
    })
  }
  if (value.allowCustomId !== undefined && typeof value.allowCustomId !== 'boolean') {
    issues.push({
      path: 'modelSelection.allowCustomId',
      message: copy.shared.cliPluginManifest.modelSelectionAllowCustomIdMustBeA,
    })
  }
}

function validateVariables(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'variables', message: copy.shared.cliPluginManifest.variablesMustBeAnObject })
    return
  }
  for (const [name, decl] of Object.entries(value)) {
    const path = `variables.${name}`
    if (!isRecord(decl)) {
      issues.push({ path, message: copy.shared.cliPluginManifest.variableDeclarationMustBeAn })
      continue
    }
    if (typeof decl.type !== 'string' || !(VARIABLE_TYPES as readonly string[]).includes(decl.type)) {
      issues.push({
        path: `${path}.type`,
        message: copy.shared.cliPluginManifest.typeMustBeOneOf(VARIABLE_TYPES.join(', ')),
      })
    }
    if (typeof decl.label !== 'string') {
      issues.push({ path: `${path}.label`, message: copy.shared.cliPluginManifest.labelMustBeAString })
    }
    if (decl.type === 'enum') {
      if (!Array.isArray(decl.options) || decl.options.length === 0) {
        issues.push({ path: `${path}.options`, message: copy.shared.cliPluginManifest.enumVariablesRequireANon })
      } else if (decl.options.some((option) => typeof option !== 'string')) {
        issues.push({ path: `${path}.options`, message: copy.shared.cliPluginManifest.enumOptionsMustBeStrings })
      }
    }
  }
}

function validateAuth(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'auth', message: copy.shared.cliPluginManifest.authMustBeAnObject })
    return
  }
  if (typeof value.type !== 'string' || !(AUTH_TYPES as readonly string[]).includes(value.type)) {
    issues.push({ path: 'auth.type', message: copy.shared.cliPluginManifest.authTypeMustBeOne(AUTH_TYPES.join(', ')) })
  }
  requireString(value, 'label', issues, undefined, 'auth')
  if (value.env !== undefined) requireString(value, 'env', issues, undefined, 'auth')
}

// An updater the Update button runs: arguments for the CLI's own binary. Each
// is one argv entry, never a shell line, so none may be empty.
function validateUpdateSpec(value: unknown, path: string, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path, message: copy.shared.cliPluginManifest.mustBeAnObjectWhen(path) })
    return
  }
  const args = value.args
  if (!Array.isArray(args) || args.length === 0 || !args.every((arg) => typeof arg === 'string' && arg.trim())) {
    issues.push({ path: `${path}.args`, message: copy.shared.cliPluginManifest.argsMustBeANon(path) })
  }
}

function validateSkillIntegration(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path: 'skillIntegration', message: copy.shared.cliPluginManifest.skillIntegrationMustBeAnObject })
    return
  }
  if (typeof value.support !== 'string' || !SKILL_SUPPORTS.includes(value.support as CliSkillSupport)) {
    issues.push({
      path: 'skillIntegration.support',
      message: copy.shared.cliPluginManifest.skillIntegrationSupportMustBeOne(SKILL_SUPPORTS.join(', ')),
    })
  }
  requireString(value, 'harnessId', issues, ID_PATTERN, 'skillIntegration')

  if (value.support === 'native') {
    if (!Array.isArray(value.installTargets) || value.installTargets.length === 0) {
      issues.push({
        path: 'skillIntegration.installTargets',
        message: copy.shared.cliPluginManifest.nativeSkillIntegrationRequiresAt,
      })
    } else {
      value.installTargets.forEach((target, index) =>
        validateSkillInstallTarget(target, `skillIntegration.installTargets[${index}]`, issues),
      )
    }
  } else if (value.installTargets !== undefined) {
    issues.push({
      path: 'skillIntegration.installTargets',
      message: copy.shared.cliPluginManifest.installTargetsAreOnlyValidWhen,
    })
  }

  if (value.invocation !== undefined) validateSkillInvocation(value.invocation, issues)
}

function validateSkillInstallTarget(value: unknown, path: string, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({ path, message: copy.shared.cliPluginManifest.skillInstallTargetMustBe })
    return
  }
  if (typeof value.scope !== 'string' || !(SKILL_INSTALL_SCOPES as readonly string[]).includes(value.scope)) {
    issues.push({
      path: `${path}.scope`,
      message: copy.shared.cliPluginManifest.scopeMustBeOneOf(SKILL_INSTALL_SCOPES.join(', ')),
    })
  }
  if (typeof value.format !== 'string' || !(SKILL_FORMATS as readonly string[]).includes(value.format)) {
    issues.push({
      path: `${path}.format`,
      message: copy.shared.cliPluginManifest.formatMustBeOneOf(SKILL_FORMATS.join(', ')),
    })
  }
  if (value.restartRequired !== undefined && typeof value.restartRequired !== 'boolean') {
    issues.push({
      path: `${path}.restartRequired`,
      message: copy.shared.cliPluginManifest.restartRequiredMustBeABoolean,
    })
  }
  if (typeof value.path !== 'string' || value.path.length === 0) {
    issues.push({ path: `${path}.path`, message: copy.shared.cliPluginManifest.pathMustBeANon })
    return
  }
  if (!value.path.includes('{{skillId}}')) {
    issues.push({ path: `${path}.path`, message: copy.shared.cliPluginManifest.pathMustIncludeSkillIdSo })
  }
  validateTemplateVariables(value.path, `${path}.path`, ['workspaceRoot', 'home', 'skillId'], issues)
  if (value.path.includes('\0')) {
    issues.push({ path: `${path}.path`, message: copy.shared.cliPluginManifest.pathMustNotContainNUL })
  }
  if (value.scope === 'workspace' && !isWorkspaceSkillPathTemplate(value.path)) {
    issues.push({
      path: `${path}.path`,
      message: copy.shared.cliPluginManifest.workspaceSkillPathsMustBe,
    })
  }
  if (value.scope === 'user' && !value.path.startsWith('{{home}}/')) {
    issues.push({ path: `${path}.path`, message: copy.shared.cliPluginManifest.userSkillPathsMustStart })
  }
}

function validateSkillInvocation(value: unknown, issues: CliManifestIssue[]): void {
  if (!isRecord(value)) {
    issues.push({
      path: 'skillIntegration.invocation',
      message: copy.shared.cliPluginManifest.invocationMustBeAnObject,
    })
    return
  }
  for (const [key, template] of Object.entries({
    fileDropTemplate: value.fileDropTemplate,
    explicitTemplate: value.explicitTemplate,
  })) {
    if (template === undefined) continue
    if (typeof template !== 'string' || template.length === 0) {
      issues.push({
        path: `skillIntegration.invocation.${key}`,
        message: copy.shared.cliPluginManifest.mustBeANonEmpty2(key),
      })
      continue
    }
    validateTemplateVariables(template, `skillIntegration.invocation.${key}`, ['skillId', 'skillName', 'path'], issues)
  }
  for (const key of ['nativeSlashCommand', 'explicitMention', 'implicitInvocation'] as const) {
    if (key in value && typeof value[key] !== 'boolean') {
      issues.push({
        path: `skillIntegration.invocation.${key}`,
        message: copy.shared.cliPluginManifest.mustBeABooleanWhen2(key),
      })
    }
  }
  // A trigger is one character the user types, not a word: a multi-character
  // "prefix" would fire the type-ahead partway through ordinary typing.
  if ('mentionPrefix' in value) {
    const prefix = value.mentionPrefix
    if (typeof prefix !== 'string' || prefix.trim().length !== 1) {
      issues.push({
        path: 'skillIntegration.invocation.mentionPrefix',
        message: copy.shared.cliPluginManifest.mentionPrefixMustBeASingle,
      })
    }
  }
  if ('mentionTemplate' in value) {
    const template = value.mentionTemplate
    if (typeof template !== 'string' || template.length === 0) {
      issues.push({
        path: 'skillIntegration.invocation.mentionTemplate',
        message: copy.shared.cliPluginManifest.mentionTemplateMustBeANon,
      })
    } else {
      validateTemplateVariables(
        template,
        'skillIntegration.invocation.mentionTemplate',
        ['skillId', 'skillName', 'mentionPrefix'],
        issues,
      )
      if (!('mentionPrefix' in value)) {
        issues.push({
          path: 'skillIntegration.invocation.mentionTemplate',
          message: copy.shared.cliPluginManifest.mentionTemplateNeedsAMentionPrefix,
        })
      }
    }
  }
}

function validateTemplateVariables(
  template: string,
  path: string,
  allowed: readonly string[],
  issues: CliManifestIssue[],
): void {
  const variablePattern = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g
  let match: RegExpExecArray | null
  while ((match = variablePattern.exec(template)) !== null) {
    const name = match[1]
    if (!allowed.includes(name)) {
      issues.push({
        path,
        message: copy.shared.cliPluginManifest.unsupportedTemplateVariableAllowed(
          name,
          allowed.map((item) => `{{${item}}}`).join(', '),
        ),
      })
    }
  }
}

function isSafeRelativePath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.includes('\0') || value.includes('\\') || value.startsWith('/')) return false
  return !value.split('/').some((segment) => segment === '..' || segment === '.' || segment.length === 0)
}

function isWorkspaceSkillPathTemplate(value: string): boolean {
  if (value.startsWith('{{workspaceRoot}}/')) return !value.includes('/../') && !value.endsWith('/..')
  if (value.startsWith('/') || value.startsWith('{{home}}/')) return false
  return isSafeRelativePath(value.replace(/\{\{skillId\}\}/g, 'skill'))
}

function requireString(
  value: Record<string, unknown>,
  key: string,
  issues: CliManifestIssue[],
  pattern?: RegExp,
  rootPath?: string,
): void {
  const path = rootPath ? `${rootPath}.${key}` : key
  const v = value[key]
  if (typeof v !== 'string' || v.length === 0) {
    issues.push({ path, message: copy.shared.cliPluginManifest.isRequiredAndMustBe(path) })
    return
  }
  if (pattern && !pattern.test(v)) {
    issues.push({ path, message: copy.shared.cliPluginManifest.doesNotMatchTheRequired(path, pattern) })
  }
}
