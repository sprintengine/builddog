import {
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import { STUDIO_ARTIFACTS_CAPABILITY } from './handshake.js'
import { parseStudioConversationKey, type StudioConversationKey } from './key.js'

// What a chat's agent made for the person and named: a mock-up, a page, a
// document, a diagram or a picture, saved with the tool `artifact.save` on
// BuildDog's MCP server. Saving it again under the same id makes a new version,
// and the older ones stay readable.
//
// An artifact is a record of its chat, kept on the Studio that the chat lives
// on. A client follows what one chat has with the push `artifacts.list`, which
// carries names and versions and no content, and reads one version with
// `artifacts.read`. Both need `conversation:read`, as reading the chat does.
// Only an agent saves one: there is no method that writes. Offered as
// `artifacts`.

/**
 * What an artifact holds. `page`: HTML, drawn as a ```visual block is.
 * `document`: Markdown. `diagram`: Mermaid source. `picture`: an image, in
 * base64.
 */
export const STUDIO_ARTIFACT_FORMATS = ['page', 'document', 'diagram', 'picture'] as const
export type StudioArtifactFormat = (typeof STUDIO_ARTIFACT_FORMATS)[number]

export type StudioArtifactVersion = {
  /** Counted from 1. */
  version: number
  at: number
  /** What changed, in the agent's words. */
  note?: string
}

export type StudioArtifact = {
  /** The agent's own name for it, unique in its chat. */
  id: string
  title: string
  format: StudioArtifactFormat
  /** The versions kept, newest first. The oldest are let go of past a bound, so the last may not be 1. */
  versions: StudioArtifactVersion[]
}

export type StudioArtifactContent = {
  version: number
  /** The source, or a picture's bytes in base64. */
  content: string
  /** A picture's type, such as `image/png`. */
  mediaType?: string
}

const ARTIFACT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/u

/** Whether a value is an id that an agent may give an artifact. A link carries it as it is. */
export function isStudioArtifactId(value: unknown): value is string {
  return typeof value === 'string' && ARTIFACT_ID.test(value)
}

export function isStudioArtifactFormat(value: unknown): value is StudioArtifactFormat {
  return (STUDIO_ARTIFACT_FORMATS as readonly unknown[]).includes(value)
}

export type StudioArtifactsMethodMap = {
  /** One version of an artifact; the newest when `version` is left out. */
  'artifacts.read': {
    params: { key: StudioConversationKey; artifactId: string; version?: number }
    result: StudioArtifactContent
    errors: 'not_found'
  }
}

export type StudioArtifactsTopicMap = {
  /** What one chat's agent has saved, newest change first: at once, and then on each change. */
  'artifacts.list': {
    params: { key: StudioConversationKey }
    payload: { artifacts: StudioArtifact[] }
    stream: 'push'
  }
}

const NO_KEY = '"key" names the chat whose agent saved it.'

export const STUDIO_ARTIFACTS_METHODS: StudioMethodTable<StudioArtifactsMethodMap> = {
  'artifacts.read': {
    scope: 'conversation:read',
    mutation: false,
    capability: STUDIO_ARTIFACTS_CAPABILITY,
    params: (value) => {
      const key = parseStudioConversationKey(value.key)
      if (!key) return refuse(NO_KEY)
      if (!isStudioArtifactId(value.artifactId)) return refuse('"artifactId" is the id that the agent gave it.')
      if (value.version === undefined) return studioParams({ key, artifactId: value.artifactId })
      if (typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 1)
        return refuse('"version" is a whole number from 1.')
      return studioParams({ key, artifactId: value.artifactId, version: value.version })
    },
  },
}

export const STUDIO_ARTIFACTS_TOPICS: StudioTopicTable<StudioArtifactsTopicMap> = {
  'artifacts.list': {
    scope: 'conversation:read',
    capability: STUDIO_ARTIFACTS_CAPABILITY,
    push: true,
    params: (value) => {
      const key = parseStudioConversationKey(value.key)
      return key ? studioParams({ key }) : refuse(NO_KEY)
    },
  },
}
