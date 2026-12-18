import { isAbsolute } from 'node:path'

import {
  EXTENSION_GUIDE_TOPICS,
  isExtensionGuideTopic,
  readExtensionGuideTopic,
} from '../../../packages/extension-sdk/src/guide'
import {
  EXTENSION_START_TEMPLATE_ID,
  extensionBriefMarkdown,
  extensionIdProblem,
  type ExtensionScaffoldCreateInput,
} from '../../shared/extension-scaffold'
import { toolError, type McpToolRegistration, type McpToolResult } from '../../shared/modules/mcp-tools'
import type { createExtensionScaffoldHandlers } from '../extension-scaffold'
import { copy } from '../../shared/copy'

// How an agent builds a BuildDog extension: `extension.create`
// makes the project, and `extension.guide` is the manual, a topic at a time.
// They replace the extension-builder skill (owner ruling 2026-10-30). A skill
// had to be installed into a workspace before an agent could see it, and was
// then a standing instruction to every agent there; a tool is listed to every
// agent Studio serves, costs a line until it is called, and the project it
// makes is the same one the New chat door makes (the scaffold IPC's own
// handler, so a name the door refuses is refused here too).
//
// The guide is the SDK's (packages/extension-sdk/guide), read from the copy that
// ships beside the app, so it describes the host API this build provides.

export const EXTENSION_CREATE_TOOL = 'extension.create'
export const EXTENSION_GUIDE_TOOL = 'extension.guide'

/** Writes a project to this machine's disk. */
export const EXTENSION_MUTATION_TOOL_NAMES: readonly string[] = [EXTENSION_CREATE_TOOL]

/**
 * The templates and parts the scaffolder takes, in its own order
 * (`listModuleTemplates`, `listModuleParts`). Listed here rather than read from
 * disk, so the tools' schemas are fixed for a build; a test holds them to the
 * SDK's folders.
 */
export const EXTENSION_TEMPLATE_IDS: readonly string[] = [
  'surface-panel',
  'blank',
  'panel',
  'door',
  'editor',
  'chat-companion',
  'top-bar-item',
  'settings-section',
  'file-action',
  'mcp-tools',
  'hook-guard',
  'speech-provider',
  'agent-kit',
]
export const EXTENSION_PART_IDS: readonly string[] = ['main', 'mcp', 'settings', 'door']

const MAX_BRIEF_CHARS = 10_000

export type ExtensionToolsDeps = {
  scaffold: Pick<ReturnType<typeof createExtensionScaffoldHandlers>, 'create'>
  /** The folder holding the guide's topics: beside the app when packaged, the SDK's in a checkout. */
  guideRoot: () => string
}

function topicIndex() {
  return EXTENSION_GUIDE_TOPICS.map(({ id, summary }) => ({ id, summary }))
}

/** A summary for the agent to act on, and the guide topic as Markdown it reads as written. */
function withGuide(structured: Record<string, unknown>, markdown: string): McpToolResult {
  return {
    content: [
      { type: 'text', text: JSON.stringify(structured, null, 2) },
      { type: 'text', text: markdown },
    ],
    structuredContent: { ...structured, guide: markdown },
  }
}

function readTopic(deps: ExtensionToolsDeps, id: string): string | McpToolResult {
  try {
    return (
      readExtensionGuideTopic(id, deps.guideRoot()) ??
      toolError('unknown_topic', copy.main.automation.extensionTools.isNotATopic(id))
    )
  } catch (error) {
    return toolError(
      'guide_unavailable',
      copy.main.automation.extensionTools.theExtensionGuideCouldNot(
        deps.guideRoot(),
        error instanceof Error ? error.message : String(error),
      ),
    )
  }
}

function optionalAbsolutePath(
  args: Record<string, unknown>,
  key: 'folder' | 'parentDir',
): string | null | McpToolResult {
  const value = args[key]
  if (value === undefined) return null
  if (typeof value !== 'string' || value.trim() === '') {
    return toolError('invalid_arguments', copy.main.automation.extensionTools.isAnAbsoluteFolderPath(key))
  }
  if (!isAbsolute(value)) {
    return toolError('invalid_arguments', copy.main.automation.extensionTools.mustBeAnAbsolutePath(key, value))
  }
  return value
}

export function createExtensionTools(deps: ExtensionToolsDeps): McpToolRegistration[] {
  const create: McpToolRegistration = {
    name: EXTENSION_CREATE_TOOL,
    description:
      'Create a new BuildDog extension (one that adds panels, pages, commands, menu items, Settings ' +
      'sections, MCP tools, chats and more to BuildDog) as a project ready to build: extension/extension.json, ' +
      'TypeScript source that loads with no build step, tests against the SDK fake hosts and its headless panel ' +
      'viewer, and the check and dev-loop scripts, and IDEA.md holding the brief. An extension belongs to a ' +
      'server: its worker owns each panel as data, and the desktop window, a paired window, a browser tab ' +
      'and the phone draw it.' +
      ' Use it whenever you are asked to build an extension, plugin or ' +
      'module for BuildDog, rather than writing those files yourself. It never writes over anything: ' +
      'the folder must be new or empty, and one that already holds an extension is handed back untouched. Before ' +
      'you build, read the guide’s `start` topic: the answer here carries it, and extension.guide with topic ' +
      '`start` returns it for a project that already exists. It says how to install, check, try and finish the ' +
      'project, and that only the person approves an extension. Read the other topics with extension.guide.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description:
            'The extension’s id: lowercase letters, digits and single hyphens, e.g. "pr-radar". It is the ' +
            'manifest id, the new folder’s name, and (as local.<id>) the key BuildDog installs it under.',
        },
        folder: {
          type: 'string',
          description:
            'Absolute path of the project folder itself, when one was chosen: one that does not exist yet (its ' +
            'parent must) or an empty one. Give this or parentDir, not both; with neither, the project goes in a ' +
            'new folder in this computer’s extensions home (Documents/BuildDog/Extensions).',
        },
        parentDir: {
          type: 'string',
          description: 'Absolute path of an existing folder to make `<parentDir>/<name>` in.',
        },
        brief: {
          type: 'string',
          description:
            'What the extension should do, in the person’s own words where you have them. Written to IDEA.md, ' +
            'which the work starts from.',
        },
        template: {
          type: 'string',
          enum: [...EXTENSION_TEMPLATE_IDS],
          description:
            'What the project starts as. "surface-panel" (the default) is a panel that the worker owns as data ' +
            '(`definePanel`, `"ui": "surface"`) and that BuildDog draws with its own controls in the desktop ' +
            'window, a paired window, a browser tab and the phone. Start there for any panel. The others: blank ' +
            '(a panel that says hello: the smallest project that draws its own page in a frame, `"ui": "html"`, shown in a ' +
            'desktop window and a browser tab but not on the phone: choose it only when the panel must own its pixels), ' +
            'panel (a smaller surface panel: notes for each workspace), door (a page of its own that fills the window, ' +
            'a surface that the worker owns like a surface panel, with its own list in the sidebar), ' +
            'editor (a custom editor for a file type, in a frame), chat-companion (an agent working in chats ' +
            'it starts), top-bar-item, settings-section, file-action, mcp-tools (tools agents ' +
            'call), hook-guard (agent hooks), speech-provider (dictation turned into text by a speech server that ' +
            'the person hosts), agent-kit (skills and an MCP server).',
        },
        parts: {
          type: 'array',
          items: { type: 'string', enum: [...EXTENSION_PART_IDS] },
          description:
            'Parts to add on top of the template: main (the worker, Node code that BuildDog runs for it), mcp (MCP tools ' +
            'from it), settings (a Settings section), door (a page of its own). The same as running ' +
            '`npx --no-install builddog-extension add <part>` in the project later.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
    mutates: true,
    handler: async (args) => {
      const { name, brief, template, parts } = args
      if (typeof name !== 'string')
        return toolError('invalid_arguments', copy.main.automation.extensionTools.nameIsTheExtensionsId)
      const idProblem = extensionIdProblem(name)
      if (idProblem) return toolError('invalid_name', `"${name}": ${idProblem}`)
      const folder = optionalAbsolutePath(args, 'folder')
      if (folder !== null && typeof folder !== 'string') return folder
      const parentDir = optionalAbsolutePath(args, 'parentDir')
      if (parentDir !== null && typeof parentDir !== 'string') return parentDir
      if (folder !== null && parentDir !== null) {
        return toolError('invalid_arguments', copy.main.automation.extensionTools.giveFolderOrParentDirNot)
      }
      if (brief !== undefined && (typeof brief !== 'string' || brief.length > MAX_BRIEF_CHARS)) {
        return toolError('invalid_arguments', copy.main.automation.extensionTools.briefIsTextOfAt(MAX_BRIEF_CHARS))
      }
      if (template !== undefined && (typeof template !== 'string' || !EXTENSION_TEMPLATE_IDS.includes(template))) {
        return toolError(
          'invalid_arguments',
          copy.main.automation.extensionTools.templateIsOneOf(EXTENSION_TEMPLATE_IDS.join(', ')),
        )
      }
      if (
        parts !== undefined &&
        (!Array.isArray(parts) || parts.some((part) => typeof part !== 'string' || !EXTENSION_PART_IDS.includes(part)))
      ) {
        return toolError(
          'invalid_arguments',
          copy.main.automation.extensionTools.partsListsPartsFrom(EXTENSION_PART_IDS.join(', ')),
        )
      }

      const input: ExtensionScaffoldCreateInput = {
        id: name,
        ...(folder !== null ? { folder } : {}),
        ...(parentDir !== null ? { parentDir } : {}),
        ...(typeof brief === 'string' && brief.trim() !== ''
          ? { ideaMarkdown: extensionBriefMarkdown(name, brief) }
          : {}),
      }
      const templateId = typeof template === 'string' ? template : EXTENSION_START_TEMPLATE_ID
      const made = await deps.scaffold.create(input, {
        templateId,
        ...(Array.isArray(parts) && parts.length > 0 ? { parts: parts as string[] } : {}),
      })
      if (!made.ok) return toolError(made.code, made.message)

      const start = readTopic(deps, 'start')
      if (typeof start !== 'string') return start
      return withGuide(
        {
          ok: true,
          id: name,
          folder: made.folder,
          ...(made.existing
            ? {
                existing: true,
                note: copy.main.automation.extensionTools.theFolderAlreadyHeldAn,
              }
            : { template: templateId, ...(Array.isArray(parts) && parts.length > 0 ? { parts } : {}) }),
          ...(made.notes && made.notes.length > 0 ? { notes: made.notes } : {}),
          nextSteps: [
            copy.main.automation.extensionTools.workInReadIDEAMd(made.folder),
            copy.main.automation.extensionTools.npmInstallThenNodeScripts,
            copy.main.automation.extensionTools.npmRunDevInA,
            copy.main.automation.extensionTools.changeTheProjectTowardThe,
          ],
          topics: topicIndex(),
        },
        start,
      )
    },
  }

  const guide: McpToolRegistration = {
    name: EXTENSION_GUIDE_TOOL,
    description:
      'Read the guide to building BuildDog extensions with @builddog/extension-sdk, one topic at a ' +
      'time: how to start (start), a surface panel end to end, which every window draws (panels), the ' +
      'catalogue of components that a panel draws with (components), the dev loop with no build step ' +
      '(dev-loop), which API adds which surface (surfaces), the manifest, permissions, the rules that bite, ' +
      'the frame API of the frame kind and the worker’s API (api-renderer, api-main), chats, brokers, ' +
      'styling a frame, troubleshooting a module BuildDog will not list, approve or run, and publishing. Before you build or change ' +
      'any BuildDog extension, read topic `start`, even when extension.create did not make the project: it is the ' +
      'working method, the dev loop and the approval rules. Without a topic the answer lists them all.',
    inputSchema: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          enum: EXTENSION_GUIDE_TOPICS.map((entry) => entry.id),
          description: 'The topic to read. Leave out to list the topics.',
        },
      },
      additionalProperties: false,
    },
    mutates: false,
    handler: async (args) => {
      if (args.topic === undefined) {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  topics: topicIndex(),
                  note: copy.main.automation.extensionTools.readStartFirstExtensionCreate,
                },
                null,
                2,
              ),
            },
          ],
          structuredContent: { topics: topicIndex() },
        }
      }
      if (!isExtensionGuideTopic(args.topic)) {
        return toolError(
          'unknown_topic',
          copy.main.automation.extensionTools.isNotATopicThe(
            String(args.topic),
            EXTENSION_GUIDE_TOPICS.map((entry) => entry.id).join(', '),
          ),
        )
      }
      const text = readTopic(deps, args.topic)
      if (typeof text !== 'string') return text
      return { content: [{ type: 'text', text }], structuredContent: { topic: args.topic, guide: text } }
    },
  }

  return [create, guide]
}
