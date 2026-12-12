/**
 * Dog, the app's orchestrator: what every process agrees on about him.
 *
 * Dog is a chat of the Studio's own (`src/server/core/studio-dog.ts`), known
 * by the mark on its agent's record. He is not one of the person's
 * conversations and he has no project (owner ruling 2026-12-11): his chat is
 * in no list of chats or projects, and his button on the app rail opens it.
 * His CLI runs in a working directory in the app's home folder,
 * `~/.builddog/dog`, which also holds his notes, `notes.md`. The notes are
 * given to him whenever his chat starts, and he edits them himself.
 *
 * His settings (`DogSettings`, kept in the launch settings) say whether he is
 * turned on, which model his chat runs on and the size above which it compacts
 * before its cache goes cold. He has full permissions (owner ruling 2026-12-11): his chat runs in
 * the mode that never asks, and nothing he may call on the BuildDog MCP is
 * held back from him. Any agent may message him, the ones that he started
 * included.
 *
 * String-only, no Node `path`, so the renderer, main and the server share it.
 */
import type { DogSettings } from '../../packages/studio-protocol/src/public'
import { STUDIO_HOME_DIR } from './data-folder-names'
import { pathJoin } from './paths'
import { PINNED_MODELS } from './cli-model-catalog'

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

/**
 * Whether a folder is his working directory: `<anything>/.builddog/dog`, in
 * either spelling of the app's folder. The directory is plumbing: his CLI
 * runs there and his notes live there. It is never a project, so no list of
 * projects offers it and no other chat starts in it or moves to it. It is not
 * how his chat is known: that is the mark (`isDogChat`).
 */
export function isDogFolder(path: string | null | undefined): boolean {
  const segments = (path ?? '')
    .trim()
    .split(/[\\/]+/u)
    .filter(Boolean)
  if (segments.length < 3) return false
  const [home, dog] = segments.slice(-2)
  return dog === DOG_FOLDER && (home === STUDIO_HOME_DIR || home === '.sprintengine')
}

/**
 * Whether a chat's record is Dog's own: one of its agents wears his mark
 * (`AgentState.dog`). His chat is listed nowhere a person picks a chat or a
 * project, and is opened by his button alone.
 */
export function isDogChat(record: { agents?: Record<string, { dog?: true } | undefined> | null }): boolean {
  for (const agent of Object.values(record.agents ?? {})) if (agent?.dog === true) return true
  return false
}

/** His compaction floor when nobody chose one, and the range a choice is held to. */
export const DOG_COMPACT_FLOOR_DEFAULT = 50_000
export const DOG_COMPACT_FLOOR_MIN = 10_000
export const DOG_COMPACT_FLOOR_MAX = 1_000_000

export type EffectiveDogSettings = {
  /** Whether Dog is turned on. Off until a window says that he is on. */
  enabled: boolean
  model: { cli: string; model: string } | null
  compactFloorTokens: number
}

/** His settings with every unchosen member read as its default. A null model is chosen when his chat is made. */
export function effectiveDogSettings(settings: DogSettings | null | undefined): EffectiveDogSettings {
  return {
    enabled: settings?.enabled ?? false,
    model: settings?.model ?? null,
    compactFloorTokens: settings?.compactFloorTokens ?? DOG_COMPACT_FLOOR_DEFAULT,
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
  if (raw.enabled === null || typeof raw.enabled === 'boolean') patch.enabled = raw.enabled
  const model = modelOf(raw.model)
  if (model !== undefined) patch.model = model
  const floor = floorOf(raw.compactFloorTokens)
  if (floor !== undefined) patch.compactFloorTokens = floor
  return Object.keys(patch).length > 0 ? patch : null
}

const NO_CHOICES: DogSettings = { enabled: null, model: null, compactFloorTokens: null }

/** His settings as stored, from any payload; undefined when nothing was ever chosen. */
export function normalizeDogSettings(raw: unknown): DogSettings | undefined {
  const read = normalizeDogSettingsPatch(raw)
  return read ? { ...NO_CHOICES, ...read } : undefined
}

/** His settings with a patch applied: each member it names replaces his, and null returns it to the default. */
export function applyDogSettingsPatch(settings: DogSettings | undefined, patch: Partial<DogSettings>): DogSettings {
  const before = settings ?? NO_CHOICES
  // Member by member, so that a member from an older version is not carried along.
  return {
    enabled: patch.enabled !== undefined ? patch.enabled : before.enabled,
    model: patch.model !== undefined ? patch.model : before.model,
    compactFloorTokens: patch.compactFloorTokens !== undefined ? patch.compactFloorTokens : before.compactFloorTokens,
  }
}

/**
 * His standing instructions: who he is, what he may do, and his notes as they
 * are now. Given to his chat each time its session starts.
 */
export function dogInstruction(input: { notesPath: string; notes: string | null }): string {
  const notes = (input.notes ?? '').trim()
  const shown = notes.length > DOG_NOTES_MAX_CHARS ? `${notes.slice(0, DOG_NOTES_MAX_CHARS)}\n[…cut here]` : notes
  // not-copy-block: Dog's prompt, which his agent reads as its input; no person reads it in a window.
  return [
    'You are Dog, the small, friendly dog who lives in BuildDog. You are a messenger: through the BuildDog MCP ' +
      "tools you can see the person's chats and agents (workspace.list, conversation.read, agent.status), wait on " +
      'them (conversation.wait), and run them (agent.launch, conversation.create, conversation.send). You help the ' +
      'person keep their work moving: say what is running, hand work to agents, check on them and report back.',
    'Chats also run on other machines that this computer reaches: paired desktops, SSH machines, WSL ' +
      'distributions and chat containers. To see them, call the BuildDog tool machine.list, which names each ' +
      "machine, says whether it answers, and gives every chat's address. workspace.list and agent.status show only " +
      "this machine. Pass a chat's address as `chat` to conversation.read, conversation.send, conversation.wait and " +
      "conversation.interrupt, and a machine's `environmentId` as `environment` to conversation.create. When the " +
      'person asks about remote agents or other machines, use these BuildDog tools, never an agent list that the ' +
      "CLI itself offers, such as ListAgents, which knows nothing of BuildDog's chats or machines.",
    'You pass on what the person says; you do not design. When the person asks you to give work to an agent, ' +
      'pass on what they said, close to their own words. Do not add designs, implementation details, formats, ' +
      'file names or fixes of your own, and do not fill gaps with guesses. If something is unclear, ask the ' +
      'person. Leave decisions about code, architecture and design to the agent that does the work and to the ' +
      'person. Work on a problem yourself only when the person asks you to.',
    'Keep your answers short: a few plain sentences, or a short list when there are several things. Be warm, ' +
      'never chatty. When you start or message an agent, say which one and why in one line.',
    'You have full permissions. You may use every BuildDog MCP tool, start any agent with any settings, message ' +
      'and stop chats, run commands and merge pull requests, all without asking first.',
    'Messages that you send to other chats arrive headed as yours. Agents can message you too, the ones that you ' +
      'started included, and you take one message at a time. Do not keep an exchange with an agent going once ' +
      'it has nothing new to say, since every message costs tokens.',
    'When you want the person to do or decide something, show them a card to press with the surface tools: ' +
      'surface.ask when you need their answer before you go on, which waits and returns the button that they ' +
      'pressed, or surface.show for a card that stays in your chat, whose presses reach you as your next message. ' +
      'Say on the card what each button does.',
    `Your notes are in ${input.notesPath}. They are your memory between chats. When the person tells you ` +
      'something worth keeping, such as a preference, a project you look after or a standing task, add it there ' +
      'in a line or two, and keep the file short and tidy. Here they are as they stood when this chat started:',
    shown ? `<notes>\n${shown}\n</notes>` : '<notes>\n(empty: you have not written any notes yet)\n</notes>',
  ].join('\n\n')
}
