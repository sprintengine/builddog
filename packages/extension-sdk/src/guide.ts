// The extension guide: how to build, test and ship an extension, as topics an
// agent reads one at a time. The topics are the Markdown files in this
// package's `guide/` folder; this list says which ones there are, in reading
// order, and what each answers.
//
// Subpath export `@builddog/extension-sdk/guide`. Node-only (it reads the
// files), like `./scaffold`. BuildDog serves the same topics to
// agents with its `extension.guide` tool, and `extension.create` answers with
// the `start` topic, so an agent working on an extension never needs a copy of
// the guide inside the project.

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type ExtensionGuideTopic = {
  /** The topic's id, and its file's name without `.md`. */
  id: string
  /** When to read it, in a line. */
  summary: string
}

/** Every topic, in the order a newcomer reads them. `start` is the first. */
export const EXTENSION_GUIDE_TOPICS: readonly ExtensionGuideTopic[] = [
  {
    id: 'start',
    summary:
      'Read first: what an extension is, the project layout, the first steps toward a surface panel, the no-build dev loop (npm run dev, approve once, save and read what came back), testing without BuildDog, and what done means.',
  },
  {
    id: 'panels',
    summary:
      'A panel that the worker owns and every BuildDog client draws: the manifest, definePanel, the shared model and each viewer’s `/view`, actions and refusals, moves on a board, limits, testing with openSurface and check scenarios, and loading it from a folder while you write it.',
  },
  {
    id: 'components',
    summary:
      'The catalogue of components that a surface panel is made of, with an example of each family: layout, text, actions, inputs, lists, tables and trees, boards, menus, dialogs and drawers, moments, choosing an agent, and their limits.',
  },
  {
    id: 'dev-loop',
    summary:
      'The builddog-extension commands (validate, inspect, test, check, dev load, dev watch and the other dev commands, shot): every flag, the --json answers, the watch events, and the error and exit codes.',
  },
  {
    id: 'surfaces',
    summary:
      'Which contribution or API adds what to BuildDog (panel, door, command, menu, MCP tool, chat, …), and its tier and permission.',
  },
  { id: 'manifest', summary: 'extension.json, field by field: tiers, contributions, ids, versions, paths.' },
  { id: 'permissions', summary: 'Every permission, what it allows, and which the host enforces.' },
  {
    id: 'rules',
    summary:
      'The mistakes that cost earlier extensions time: how source loads, styling, approval, storage, untrusted input.',
  },
  {
    id: 'api-renderer',
    summary:
      'The frame kind: the `studio` that a frame’s mount is handed (an html panel, a door, a settings section, a custom editor), with its host calls, worker methods, events and ready().',
  },
  {
    id: 'api-main',
    summary: 'The worker’s activate(studio): methods, commands, MCP tools, services, storage, notifications.',
  },
  {
    id: 'hooks',
    summary:
      'Agent hooks: checking, changing or refusing what agents and BuildDog are about to do (tool calls, prompts, launches, saves), and hearing what they did.',
  },
  {
    id: 'events',
    summary:
      "BuildDog's events (workspaces made, removed or changed, agents' status) in a worker and a surface, and the person's terminals from a worker: send, create, read, close, list.",
  },
  {
    id: 'speech-providers',
    summary:
      'Dictation: turning a recording into text with a speech server or model that you host, and polishing the text.',
  },
  {
    id: 'usage-limits-providers',
    summary:
      'Usage limits from your own service: telling BuildDog how much of a plan or budget the agents have used, when their CLI cannot say.',
  },
  { id: 'conversations', summary: "The extension's own chats, and one-shot text generation." },
  { id: 'brokers', summary: 'API keys and GitHub through the host, never a token in the extension.' },
  {
    id: 'styling',
    summary:
      'The frame kind: drawing a frame of your own with plain DOM or JSX, the theme properties, BuildDog’s kit and your own CSS.',
  },
  {
    id: 'troubleshooting',
    summary: 'BuildDog does not list, trust or run the extension: what it shows, the cause, the fix.',
  },
  { id: 'publishing', summary: 'Signing with extension.sig, packing, and handing an extension to others.' },
  {
    id: 'catalogue',
    summary:
      'Listing an extension in a catalogue: the format, release entries, what BuildDog checks at install, updates, the kill list and install links.',
  },
]

/**
 * The `guide/` folder of this package. dist/guide.js (published) and
 * src/guide.ts (in the repository) both sit one level below the package root.
 * Worked out when asked, not when the module loads: an app that bundles this
 * file into CommonJS (Studio's server) has no `import.meta.url`, and always
 * passes the folder it ships the guide in instead.
 */
export function defaultGuideRoot(): string {
  return join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'guide')
}

export function isExtensionGuideTopic(id: unknown): id is string {
  return typeof id === 'string' && EXTENSION_GUIDE_TOPICS.some((topic) => topic.id === id)
}

/**
 * One topic's Markdown, or null for an id that is not a topic. Only ids from
 * `EXTENSION_GUIDE_TOPICS` are read, so the id never names a path. Throws when
 * a listed topic's file is missing: that is a packaging bug.
 */
export function readExtensionGuideTopic(id: string, guideRoot: string = defaultGuideRoot()): string | null {
  if (!isExtensionGuideTopic(id)) return null
  return readFileSync(join(guideRoot, `${id}.md`), 'utf8')
}
