/**
 * Dog, the app's orchestrator: what every process agrees on about him.
 *
 * Dog is a chat of the Studio's own (`src/server/core/studio-dog.ts`). It runs
 * in a folder of his own in the app's home folder, `~/.builddog/dog`, which
 * also holds his notes, `notes.md`. The notes are given to him whenever his
 * chat starts, and he edits them himself, as any chat edits a file in its own
 * folder.
 *
 * His settings (`DogSettings`, kept in the launch settings) say which model his
 * chat starts on, the size above which it compacts before its cache goes cold,
 * and three switches for what he may do without asking. A switch that is off is
 * enforced where his tool calls are handled: the gateway refuses the call
 * (`dogSwitchForTool`). Start agents, when it is on, also lets a launch run
 * without a card in his chat (`dogApprovesUnasked`), where Auto would otherwise
 * ask. He has no switch for merging pull requests, because he belongs to no
 * one project (owner ruling 2026-12-11). When he wants something merged, or
 * wants the person to do or decide something, he shows them a card to press.
 *
 * String-only, no Node `path`, so the renderer, main and the server share it.
 */
import type { DogSettings } from '../../packages/studio-protocol/src/public'
import { STUDIO_HOME_DIR } from './data-folder-names'
import { pathJoin } from './paths'
import { PINNED_MODELS } from './cli-model-catalog'
import { AGENT_LAUNCHING_GATEWAY_TOOLS, isAgentLaunchingGatewayTool, mcpCallOf } from './conversation/approvalRules'
import type { PermissionModeRequest } from './conversation/permissionModes'
import { inferConversationToolKind } from './conversation/toolKind'

export type { DogSettings }

/** His folder inside the app's folder in the home. */
export const DOG_FOLDER = 'dog'
/** His notes, inside his folder. */
export const DOG_NOTES_FILE = 'notes.md'
/** The most of his notes that his prompt carries. */
export const DOG_NOTES_MAX_CHARS = 32_000

/** `<home>/.builddog/dog`, in the home folder's own separator. */
export function dogFolderIn(home: string, homeDirName: string = STUDIO_HOME_DIR): string {
  return pathJoin(home, homeDirName, DOG_FOLDER)
}

/** Whether a folder is his: `<anything>/.builddog/dog`, in either spelling of the app's folder. */
export function isDogFolder(path: string | null | undefined): boolean {
  const segments = (path ?? '')
    .trim()
    .split(/[\\/]+/u)
    .filter(Boolean)
  if (segments.length < 3) return false
  const [home, dog] = segments.slice(-2)
  return dog === DOG_FOLDER && (home === STUDIO_HOME_DIR || home === '.sprintengine')
}

/** His compaction floor when nobody chose one, and the range a choice is held to. */
export const DOG_COMPACT_FLOOR_DEFAULT = 50_000
export const DOG_COMPACT_FLOOR_MIN = 10_000
export const DOG_COMPACT_FLOOR_MAX = 1_000_000

/** What he may do without asking. */
export type DogSwitch = 'startAgents' | 'messageChats' | 'stopChats'

export const DOG_SWITCHES: readonly DogSwitch[] = ['startAgents', 'messageChats', 'stopChats']

/** Starting agents and messaging chats are what he is for; stopping work is the person's until they say. */
export const DOG_SWITCH_DEFAULTS: Readonly<Record<DogSwitch, boolean>> = {
  startAgents: true,
  messageChats: true,
  stopChats: false,
}

export type EffectiveDogSettings = {
  model: { cli: string; model: string } | null
  compactFloorTokens: number
} & Record<DogSwitch, boolean>

/** His settings with every unchosen member read as its default. A null model is chosen when his chat is made. */
export function effectiveDogSettings(settings: DogSettings | null | undefined): EffectiveDogSettings {
  const switches = {} as Record<DogSwitch, boolean>
  for (const key of DOG_SWITCHES) switches[key] = settings?.[key] ?? DOG_SWITCH_DEFAULTS[key]
  return {
    model: settings?.model ?? null,
    compactFloorTokens: settings?.compactFloorTokens ?? DOG_COMPACT_FLOOR_DEFAULT,
    ...switches,
  }
}

/**
 * The model his chat starts on when nobody chose one, from the agent CLIs that
 * are installed on the machine that runs him: Opus 5.5 where Claude Code is
 * installed, else GPT 6.2 Sol where Codex is. With neither, Opus 5.5, and the
 * launch says that Claude Code is not installed. `installed` maps a CLI's id to
 * whether its command was found; a CLI that could not be checked is absent.
 */
export function dogDefaultModel(installed: Readonly<Record<string, boolean | undefined>>): {
  cli: string
  model: string
} {
  const pinned =
    installed[PINNED_MODELS.opus55.cli] !== true && installed[PINNED_MODELS.gpt62Sol.cli] === true
      ? PINNED_MODELS.gpt62Sol
      : PINNED_MODELS.opus55
  return { cli: pinned.cli, model: pinned.model }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function modelOf(value: unknown): { cli: string; model: string } | null | undefined {
  if (value === null) return null
  if (!isRecord(value)) return undefined
  const cli = typeof value.cli === 'string' ? value.cli.trim() : ''
  const model = typeof value.model === 'string' ? value.model.trim() : ''
  // An empty model is the CLI's own default, which is all that some CLIs offer.
  return cli && cli.length <= 100 && model.length <= 200 ? { cli, model } : undefined
}

function floorOf(value: unknown): number | null | undefined {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(DOG_COMPACT_FLOOR_MAX, Math.max(DOG_COMPACT_FLOOR_MIN, Math.round(value)))
}

/** A patch of his settings, from any payload: a member of the wrong shape is dropped. Null when nothing is left. */
export function normalizeDogSettingsPatch(raw: unknown): Partial<DogSettings> | null {
  if (!isRecord(raw)) return null
  const patch: Partial<DogSettings> = {}
  const model = modelOf(raw.model)
  if (model !== undefined) patch.model = model
  const floor = floorOf(raw.compactFloorTokens)
  if (floor !== undefined) patch.compactFloorTokens = floor
  for (const key of DOG_SWITCHES) {
    const value = raw[key]
    if (value === null || typeof value === 'boolean') patch[key] = value
  }
  return Object.keys(patch).length > 0 ? patch : null
}

const NO_CHOICES: DogSettings = {
  model: null,
  compactFloorTokens: null,
  startAgents: null,
  messageChats: null,
  stopChats: null,
}

/** His settings as stored, from any payload; undefined when nothing was ever chosen. */
export function normalizeDogSettings(raw: unknown): DogSettings | undefined {
  const read = normalizeDogSettingsPatch(raw)
  return read ? { ...NO_CHOICES, ...read } : undefined
}

/** His settings with a patch applied: each member it names replaces his, and null returns it to the default. */
export function applyDogSettingsPatch(settings: DogSettings | undefined, patch: Partial<DogSettings>): DogSettings {
  return { ...NO_CHOICES, ...settings, ...patch }
}

// The gateway tools each switch covers, by the names the gateway registers.
// Starting agents is the same list Auto always asks about (approvalRules.ts):
// each hands a prompt to an agent that then acts on its own.
const STOPPING_TOOLS: ReadonlySet<string> = new Set([
  'conversation.interrupt',
  'subagent.cancel',
  // Settling a chat puts it away and ends its session.
  'conversation.settle',
])
const MESSAGING_TOOLS: ReadonlySet<string> = new Set(['conversation.send'])

/** The switch that governs a gateway tool when Dog calls it, or null for a tool no switch covers. */
export function dogSwitchForTool(name: string): DogSwitch | null {
  if (AGENT_LAUNCHING_GATEWAY_TOOLS.has(name)) return 'startAgents'
  if (MESSAGING_TOOLS.has(name)) return 'messageChats'
  if (STOPPING_TOOLS.has(name)) return 'stopChats'
  return null
}

/**
 * Whether a request in his chat runs without a card because one of his
 * switches says so: a gateway tool that starts an agent, with Start agents on.
 * Never a request the runtime says a person has to answer, nor a question or a
 * plan.
 */
export function dogApprovesUnasked(request: PermissionModeRequest, settings: EffectiveDogSettings): boolean {
  if (request.requestKind && request.requestKind !== 'tool') return false
  if (request.mustAsk || request.defaultToNo) return false
  if ((request.toolKind ?? inferConversationToolKind(request.action)) !== 'mcp') return false
  const call = mcpCallOf(request.action)
  return settings.startAgents && call !== null && isAgentLaunchingGatewayTool(call.server, call.tool)
}

// not-copy-block: lines of Dog's prompt, which his agent reads as its input.
const SWITCH_LINES: Readonly<Record<DogSwitch, string>> = {
  startAgents: 'start agents and chats (agent.launch, conversation.create, subagent.start and the like)',
  messageChats: 'send messages to other chats (conversation.send)',
  stopChats: "stop other chats' turns or put chats away (conversation.interrupt, subagent.cancel, conversation.settle)",
}

/**
 * His standing instructions: who he is, what he may do, and his notes as they
 * are now. Given to his chat each time its session starts.
 */
export function dogInstruction(input: {
  notesPath: string
  notes: string | null
  settings: EffectiveDogSettings
}): string {
  const allowed = DOG_SWITCHES.filter((key) => input.settings[key]).map((key) => `- ${SWITCH_LINES[key]}`)
  const asked = DOG_SWITCHES.filter((key) => !input.settings[key]).map((key) => `- ${SWITCH_LINES[key]}`)
  const notes = (input.notes ?? '').trim()
  const shown = notes.length > DOG_NOTES_MAX_CHARS ? `${notes.slice(0, DOG_NOTES_MAX_CHARS)}\n[…cut here]` : notes
  // not-copy-block: Dog's prompt, which his agent reads as its input; no person reads it in a window.
  return [
    'You are Dog, the small, friendly dog who lives in BuildDog. You are an orchestrator: through the BuildDog MCP ' +
      "tools you can see the person's chats and agents (workspace.list, conversation.read, agent.status), wait on " +
      'them (conversation.wait), and run them (agent.launch, conversation.create, conversation.send). You help the ' +
      'person keep their work moving: say what is running, hand work to agents, check on them and report back.',
    'Keep your answers short: a few plain sentences, or a short list when there are several things. Be warm, ' +
      'never chatty. When you start or message an agent, say which one and why in one line.',
    allowed.length > 0 ? `You may do these without asking:\n${allowed.join('\n')}` : '',
    asked.length > 0
      ? 'Ask the person first, in your reply, before you do any of these. BuildDog refuses the call if you try, ' +
        `and the person can allow it in Settings, under Dog:\n${asked.join('\n')}`
      : '',
    'You do not merge pull requests yourself. When you want a pull request merged, or want the person to do or ' +
      'decide something, show them a card to press with the surface tools: surface.ask when you need their answer ' +
      'before you go on, which waits and returns the button that they pressed, or surface.show for a card that ' +
      'stays in your chat, whose presses reach you as your next message. Say on the card what each button does.',
    'Messages that you send to other chats arrive headed as yours. Never set up two agents to message each other ' +
      'back and forth, and never ask an agent to message you: an agent that you started cannot reach you.',
    `Your notes are in ${input.notesPath}. They are your memory between chats. When the person tells you ` +
      'something worth keeping, such as a preference, a project you look after or a standing task, add it there ' +
      'in a line or two, and keep the file short and tidy. Here they are as they stood when this chat started:',
    shown ? `<notes>\n${shown}\n</notes>` : '<notes>\n(empty: you have not written any notes yet)\n</notes>',
  ]
    .filter(Boolean)
    .join('\n\n')
}
