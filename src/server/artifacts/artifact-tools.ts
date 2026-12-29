import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'

import { artifactLinkFor } from '../../../packages/studio-protocol/src/chat-link'
import {
  isStudioArtifactFormat,
  isStudioArtifactId,
  STUDIO_ARTIFACT_FORMATS,
} from '../../../packages/studio-protocol/src/public'
import { launchingAgentOf } from '../../main/agent-launch-notices'
import { expandHomePath } from '../../main/home-path'
import { copy } from '../../shared/copy'
import { sniffConversationImage } from '../../shared/conversation-image-type'
import { errorMessage } from '../../shared/errors'
import {
  isRecord,
  toolError,
  toolSuccess,
  type McpToolRegistration,
  type McpToolResult,
} from '../../shared/modules/mcp-tools'
import { MAX_PICTURE_BYTES, type ArtifactChat, type ArtifactEdit, type Artifacts } from './artifacts'

// `artifact.save`, `artifact.list` and `artifact.read`: what a chat's agent
// makes for the person to look at and come back to, under a name
// (artifacts.ts). They act on the calling agent's own chat and no other.
//
// Only a picture is read from a path, and only when its bytes are a picture's:
// `artifact.read` answers what was saved, so a path to any other file would
// let an agent read through BuildDog what its own sandbox keeps from it.

export const ARTIFACT_SAVE_TOOL = 'artifact.save'

const MAX_TITLE = 120
const MAX_NOTE = 200
const MAX_EDITS = 50

export type ArtifactToolsDeps = {
  artifacts: Pick<Artifacts, 'save' | 'list' | 'read'>
  /** The folder that a relative path is read from: the agent's own. */
  folderOf(chat: ArtifactChat): string | null
  /** The agents that a sub-agent runs under, its chat's own first; none for a chat's own agent. */
  agentsOver(chat: ArtifactChat): string[]
  /** This server's own id, which a link names; null when it has none yet. */
  environmentId(): string | null
}

const ID_SCHEMA = {
  type: 'string',
  pattern: '^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$',
  description: 'Your own name for the artifact, unique in this chat, such as "checkout-page".',
}

async function pictureAt(path: string): Promise<{ content: string; mediaType: string } | string> {
  const said = copy.server.artifacts
  try {
    const info = await stat(path)
    if (!info.isFile()) return said.notAPicture
    if (info.size > MAX_PICTURE_BYTES) return said.pictureTooLarge(MAX_PICTURE_BYTES / 1024 / 1024)
    const bytes = await readFile(path)
    const mediaType = sniffConversationImage(bytes)
    return mediaType ? { content: bytes.toString('base64'), mediaType } : said.notAPicture
  } catch (error) {
    return said.pictureNotRead(errorMessage(error))
  }
}

function editsOf(value: unknown): ArtifactEdit[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_EDITS) return null
  const edits: ArtifactEdit[] = []
  for (const each of value) {
    if (!isRecord(each) || typeof each.find !== 'string' || !each.find || typeof each.replace !== 'string') return null
    edits.push({ find: each.find, replace: each.replace })
  }
  return edits
}

/** One line of text, cut to a length; undefined for none. */
function line(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/\s+/gu, ' ').trim()
  return text ? text.slice(0, max) : undefined
}

export function createArtifactTools(deps: ArtifactToolsDeps): McpToolRegistration[] {
  const said = copy.server.artifacts
  const { artifacts } = deps

  const linkOf = (chat: ArtifactChat, artifactId: string): string | null => {
    const environmentId = deps.environmentId()
    return environmentId
      ? artifactLinkFor({
          environmentId,
          chatId: chat.workspaceId,
          agentId: chat.agentId,
          artifactId,
          under: deps.agentsOver(chat),
        })
      : null
  }

  /** What to save of a call: its content, its edits or its picture; a sentence when it is none of them. */
  async function givenOf(
    chat: ArtifactChat,
    args: Record<string, unknown>,
  ): Promise<{ content: string; mediaType?: string } | { edits: ArtifactEdit[] } | string> {
    const { content, edits, path } = args
    if ([content, edits, path].filter((each) => each !== undefined).length !== 1) return said.oneSource
    if (typeof content === 'string') return args.format === 'picture' ? said.pictureNeedsPath : { content }
    if (edits !== undefined) {
      const read = editsOf(edits)
      return read ? { edits: read } : said.editsShape(MAX_EDITS)
    }
    if (typeof path !== 'string' || !path.trim()) return said.oneSource
    if (args.format !== undefined && args.format !== 'picture') return said.onlyPicturesByPath
    const expanded = expandHomePath(path.trim())
    const folder = deps.folderOf(chat)
    if (!isAbsolute(expanded) && !folder) return said.pathNeedsFolder
    return pictureAt(isAbsolute(expanded) ? expanded : resolve(folder!, expanded))
  }

  return [
    {
      name: ARTIFACT_SAVE_TOOL,
      description:
        'Save something you made for the person under a name, so that they can open it large, comment on its parts ' +
        'and come back to it: a mock-up, a page, a plan or another document, a diagram, a picture. It shows in this ' +
        'chat as a card, and is kept with the chat. Use it instead of a ```visual block or a long reply for a thing ' +
        'they will want to review or find again. Save again under the same `artifactId` to make the next version; ' +
        'the person can switch between versions, and see before and after. Formats: `page` is HTML with inline CSS ' +
        'and SVG, and an inline <script> if it needs one, drawn sealed (it loads nothing from anywhere, so inline ' +
        'everything; the same rules as a ```visual block). The person may open a page on a phone, so it must read well ' +
        'at 360 px wide: put columns under each other there. `document` is Markdown; `diagram` is Mermaid source; ' +
        '`picture` is a PNG, JPEG, WebP or GIF file, given by `path`. For a change to a long one, give `edits` ' +
        'instead of the whole content. The answer has a `link`: write it in a reply as a Markdown link, ' +
        '`[Checkout](link)`, wherever you name the artifact. Do not repeat its content in your reply.',
      inputSchema: {
        type: 'object',
        properties: {
          artifactId: ID_SCHEMA,
          title: {
            type: 'string',
            maxLength: MAX_TITLE,
            description: 'A short name that the person reads. Needed the first time.',
          },
          format: { type: 'string', enum: [...STUDIO_ARTIFACT_FORMATS], description: 'Needed the first time.' },
          content: { type: 'string', description: 'The whole source, for a page, a document or a diagram.' },
          edits: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_EDITS,
            description: 'Changes to the newest version, in order. Each `find` is text that stands in it exactly once.',
            items: {
              type: 'object',
              properties: { find: { type: 'string', minLength: 1 }, replace: { type: 'string' } },
              required: ['find', 'replace'],
              additionalProperties: false,
            },
          },
          path: {
            type: 'string',
            description: 'A picture’s file: absolute, `~/`-relative, or relative to your working folder.',
          },
          note: { type: 'string', maxLength: MAX_NOTE, description: 'What changed in this version, in a few words.' },
        },
        required: ['artifactId'],
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context): Promise<McpToolResult> => {
        const chat = launchingAgentOf(context)
        if (!chat) return toolError('not_an_agent', said.notAnAgent)
        if (!isStudioArtifactId(args.artifactId)) return toolError('invalid_arguments', said.badId)
        if (args.format !== undefined && !isStudioArtifactFormat(args.format))
          return toolError('invalid_arguments', said.badFormat(STUDIO_ARTIFACT_FORMATS.join(', ')))
        const given = await givenOf(chat, args)
        if (typeof given === 'string') return toolError('invalid_arguments', given)
        const title = line(args.title, MAX_TITLE)
        const note = line(args.note, MAX_NOTE)
        const format = args.path === undefined ? args.format : 'picture'
        const saved = await artifacts.save(chat, {
          id: args.artifactId,
          ...(title ? { title } : {}),
          ...(isStudioArtifactFormat(format) ? { format } : {}),
          ...(note ? { note } : {}),
          ...given,
        })
        if (!saved.ok) return toolError(saved.code, saved.message)
        const link = linkOf(chat, saved.id)
        return toolSuccess({
          ok: true,
          artifactId: saved.id,
          title: saved.title,
          version: saved.version,
          ...(link ? { link } : {}),
          said: said.saved,
        })
      },
    },
    {
      name: 'artifact.list',
      description:
        'The artifacts that you saved in this chat, the newest change first: each one’s id, title, format, link and ' +
        'versions, with what changed in each.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      mutates: false,
      handler: async (_args, context) => {
        const chat = launchingAgentOf(context)
        if (!chat) return toolError('not_an_agent', said.notAnAgent)
        const listed = await artifacts.list(chat)
        return toolSuccess({
          ok: true,
          artifacts: listed.map((artifact) => ({ ...artifact, link: linkOf(chat, artifact.id) })),
        })
      },
    },
    {
      name: 'artifact.read',
      description:
        'The source of an artifact that you saved in this chat, the newest version or the one that you name. Read it ' +
        'before you change one that you no longer have in view. A picture is answered by its type and size alone.',
      inputSchema: {
        type: 'object',
        properties: { artifactId: ID_SCHEMA, version: { type: 'integer', minimum: 1 } },
        required: ['artifactId'],
        additionalProperties: false,
      },
      mutates: false,
      handler: async (args, context) => {
        const chat = launchingAgentOf(context)
        if (!chat) return toolError('not_an_agent', said.notAnAgent)
        if (!isStudioArtifactId(args.artifactId)) return toolError('invalid_arguments', said.badId)
        const version =
          typeof args.version === 'number' && Number.isSafeInteger(args.version) ? args.version : undefined
        const done = await artifacts.read(chat, args.artifactId, version)
        if (!done.ok) return toolError(done.code, done.message)
        const { content, mediaType } = done.read
        return toolSuccess({
          ok: true,
          artifactId: args.artifactId,
          version: done.read.version,
          ...(mediaType ? { mediaType, bytes: Buffer.byteLength(content, 'base64') } : { content }),
        })
      },
    },
  ]
}
