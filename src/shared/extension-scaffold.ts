// "Build an extension" (the New chat door's extension mode): the wire shapes
// between the door and main, which scaffolds the project from the SDK's own
// templates (packages/extension-sdk/src/scaffold.ts). Renderer-safe: types and
// pure helpers only.

import { copy } from './copy'

/**
 * The template every project starts from, in New chat's "Build an extension"
 * and in the `extension.create` tool when the agent names none: a surface
 * panel, which the worker owns as data and every client that reaches the
 * server draws. The extension guide has the agent change it toward what the
 * person described (its `surfaces` topic).
 */
export const EXTENSION_START_TEMPLATE_ID = 'surface-panel'

export type {
  ExtensionScaffoldCreateInput,
  ExtensionScaffoldCreateResult,
  ExtensionScaffoldTarget,
  ExtensionScaffoldTargetInput,
  ExtensionScaffoldTargetState,
} from '../../packages/studio-protocol/src/public'

/**
 * A module id from a name as a person types it: lowercase letters, digits and
 * single hyphens, at most 63 characters — the rule the manifest validator
 * applies. Empty when nothing usable is left.
 *
 * `typing` keeps one trailing hyphen, so "pr " can become "pr-radar" one key
 * at a time rather than having its separator taken away under the caret.
 */
export function extensionIdFromName(name: string, options: { typing?: boolean } = {}): string {
  const id = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/g, '')
    .slice(0, 63)
  return options.typing ? id : id.replace(/-+$/g, '')
}

/**
 * Why an id cannot be used, or null when it can: the rule the SDK's
 * scaffolder and manifest validator hold an id to, said before the press
 * rather than after it.
 */
export function extensionIdProblem(id: string): string | null {
  if (id === '') return copy.shared.extensionScaffold.nameTheExtension
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > 63) {
    return copy.shared.extensionScaffold.useLowercaseLettersDigitsAnd
  }
  if (id.startsWith('studio-') || id.startsWith('sprintengine-')) {
    return copy.shared.extensionScaffold.idsStartingStudioOrSprintengine
  }
  return null
}

/** The name a person reads, from the id: "pr-radar" is "Pr radar". The agent can change it in the manifest. */
export function extensionDisplayName(id: string): string {
  const words = id.split('-').filter(Boolean).join(' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * The project's IDEA.md, from the message the chat opens with: the person's
 * words as they sent them, and the questions the template's own brief leaves
 * open (templates/_shared/IDEA.md). The agent reads it first, and a later
 * session in the same project has the brief without the chat.
 */
export function extensionBriefMarkdown(id: string, request: string): string {
  const quoted = request
    .trim()
    .split(/\r?\n/)
    .map((line) => (line.trim() ? `> ${line}` : '>'))
    .join('\n')
  // not-copy-block: this is the brief that the agent reads first as its input.
  return [
    `# ${extensionDisplayName(id)}`,
    '',
    'What the person asked for, in their words:',
    '',
    quoted || '> -',
    '',
    '## What it needs from BuildDog',
    '',
    '- Which surface: a panel, a door on the Extensions page, a top-bar control, a',
    '  command, a Backlog or Files action, an MCP tool, a scheduled agent, a chat it',
    '  starts?',
    '- Which permissions, and why each one (they are shown to whoever installs it).',
    '',
    '## Out of scope',
    '',
    '-',
    '',
  ].join('\n')
}
