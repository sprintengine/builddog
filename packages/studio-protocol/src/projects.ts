import { cleanId, commandedBy, type Commanded, NAMES_COMMAND } from './checks.js'
import {
  studioNoParams,
  studioParams,
  studioParamsRefused as refuse,
  type StudioMethodTable,
  type StudioTopicTable,
} from './contract.js'
import { STUDIO_PROJECTS_CAPABILITY } from './handshake.js'
import { isStudioPath } from './key.js'
import type { ResidentRoutine } from './residents.js'

// The person's projects: a name, a look and the repositories that the work is
// in. One server keeps each, in a folder of its own beside that server's
// chats, and a client joins every server's into one list.
//
// "Project" also names the folder of a chat in older parts of this protocol
// (`projectHue`, `projectFrecency`, `noProject`). Those are about a folder;
// everything here is about a project that a person made.

/** What a server keeps of a project. */
export type StudioProjectRecord = {
  id: string
  /** The name of its folder on its server, made from its first name and never changed. */
  slug: string
  name: string
  /** A glyph of `SKILL_WORD_GLYPHS` or `SKILL_SHAPE_GLYPHS`, by id. */
  glyph: string
  /** A whole degree on the colour wheel, 0 to 359. */
  hue: number
  /**
   * Its picture, which is drawn in place of the glyph: a name for its bytes,
   * new with each picture, that `projects.picture` reads it by. Absent when it
   * has none. The glyph and the hue are drawn while it can't be read.
   */
  picture?: string
  /** Folders on the project's machine. Its chat runs in the first. */
  repositories: string[]
  /** The one chat that a person talks to; absent until the first message. */
  chatId?: string
  createdAt: number
  updatedAt: number
  /** Its place in the list, lowest first. */
  sortOrder: number
}

/** What a project says of itself, by the rule that its chat's own row is drawn by. */
export type StudioProjectWork = {
  /** `idle`: nothing is at work, and how the last of it ended is not known, as after a restart. */
  state: 'new' | 'question' | 'approval' | 'working' | 'failed' | 'done' | 'idle'
  /** How many of its threads are at work. Its chat's own agent is not counted, so `working` can come with 0. */
  working: number
}

/**
 * What a project's agent does at set times: its message comes to the project's
 * chat when it is due. The agent makes and changes them, and a person can pause
 * or delete one.
 */
export type StudioProjectRoutine = Omit<ResidentRoutine, 'residentId' | 'prompt'> & {
  /** The start of what the agent is asked to do each time. */
  about: string
  /** It is due, and starts once the chat is free. `nextAt` is then the time after this one. */
  waiting?: true
}

/**
 * A thread of the project that is a chat on another machine, by its address
 * there. A client lists it with the project, and in no list of chats.
 */
export type StudioProjectThreadElsewhere = {
  environmentId: string
  /** The chat's id on that machine; empty until the chat is made, when only its agent's id is known. */
  chatId: string
  /** The thread's agent there. */
  agentId: string
}

export type StudioProject = StudioProjectRecord & {
  /** The agent of `chatId` that a person talks to. */
  agentId?: string
  work: StudioProjectWork
  /** Its routines, the oldest first; absent when it has none. */
  routines?: StudioProjectRoutine[]
  /** Its threads that are chats on other machines; absent when it has none. */
  threadsElsewhere?: StudioProjectThreadElsewhere[]
}

export type StudioProjects = { projects: StudioProject[] }

export const STUDIO_PROJECT_NAME_MAX_CHARS = 80
export const STUDIO_PROJECT_REPOSITORIES_MAX = 20
export const STUDIO_PROJECT_ROUTINES_MAX = 20
/** The most of a routine's prompt that a list of projects carries. */
export const STUDIO_PROJECT_ROUTINE_ABOUT_MAX_CHARS = 300

/** The most bytes that a project's picture has, and the most pixels on a side of it. */
export const STUDIO_PROJECT_PICTURE_MAX_BYTES = 512 * 1024
export const STUDIO_PROJECT_PICTURE_MAX_SIDE = 512
/**
 * The side that a window draws the picture at before it sends it. A window's
 * PNG has 8 bits a channel, and one of this side is never over the most bytes.
 * One with 16 bits a channel can be, so the phone, whose photos can come out
 * that way, draws a smaller one (`pickProjectPicture.ts`).
 */
export const STUDIO_PROJECT_PICTURE_SIDE = 320

/**
 * A picture as a client gives it: a square PNG that is already small. The
 * client makes it from whatever the person chose, because a server has nothing
 * that decodes pictures. An SVG is pixels by the time that it is sent.
 */
export type StudioProjectPictureBytes = { dataBase64: string }

/** The parts of a project that a person chooses, but for its picture. */
export type StudioProjectChoices = Pick<StudioProjectRecord, 'name' | 'glyph' | 'hue' | 'repositories'>

export type StudioProjectsMethodMap = {
  'projects.list': { params: Record<string, never>; result: StudioProjects }
  /**
   * `not_found` for a repository that is no folder there, or one that the asker may not name.
   * `invalid_params` for a picture that is no small square PNG.
   */
  'projects.create': {
    params: Commanded<StudioProjectChoices & { picture?: StudioProjectPictureBytes }>
    result: { project: StudioProject }
    errors: 'not_found' | 'invalid_params'
  }
  /** Change what is given and leave the rest. The project's folder keeps its name. A null picture takes it away. */
  'projects.update': {
    params: Commanded<
      { id: string; sortOrder?: number; picture?: StudioProjectPictureBytes | null } & Partial<StudioProjectChoices>
    >
    result: { project: StudioProject }
    errors: 'not_found' | 'invalid_params'
  }
  /** A project's picture, by the name that its record gives it. `not_found` once the project has another. */
  'projects.picture': {
    params: { id: string; picture: string }
    result: StudioProjectPictureBytes
    errors: 'not_found'
  }
  /**
   * Delete the project with its chat and the agents that the chat started.
   * Its repositories, and every file in them, stay.
   */
  'projects.delete': {
    params: Commanded<{ id: string }>
    result: Record<string, never>
    errors: 'not_found' | 'conflict'
  }
  /** Pause a routine of the project, or resume it. The times that pass meanwhile are not made up. */
  'projects.routine.pause': {
    params: Commanded<{ id: string; routineId: string; paused: boolean }>
    result: Record<string, never>
    errors: 'not_found'
  }
  'projects.routine.delete': {
    params: Commanded<{ id: string; routineId: string }>
    result: Record<string, never>
    errors: 'not_found'
  }
}

export type StudioProjectsTopicMap = {
  /** Every project of the server, on subscribing and again on each change. */
  'projects.changed': { params: Record<string, never>; payload: StudioProjects; stream: 'push' }
}

const name = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= STUDIO_PROJECT_NAME_MAX_CHARS
// A glyph is named by its id. A client that does not know the id draws another
// in its place, so a newer client's choice is kept.
const glyph = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,31}$/u.test(value)
const hue = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0 && Number(value) < 360
const repositories = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  value.length <= STUDIO_PROJECT_REPOSITORIES_MAX &&
  value.every((path) => isStudioPath(path) && path.trim().length > 0)

/** A folder is one folder, whether or not a person typed a slash after it. A root keeps its own. */
const folderPath = (path: string): string => path.trim().replace(/([^/\\:])[/\\]+$/u, '$1')

const CHOICES = [
  ['name', name, `"name" is a name of 1 to ${STUDIO_PROJECT_NAME_MAX_CHARS} characters.`],
  ['glyph', glyph, '"glyph" names a glyph by its id.'],
  ['hue', hue, '"hue" is a whole degree from 0 to 359.'],
  ['repositories', repositories, `"repositories" is a list of at most ${STUDIO_PROJECT_REPOSITORIES_MAX} folders.`],
] as const

/** The choices that are given, each checked; `whole` asks for all of them. */
function readChoices(value: Record<string, unknown>, whole: boolean) {
  const choices: Partial<StudioProjectChoices> = {}
  for (const [key, valid, words] of CHOICES) {
    if (value[key] === undefined && !whole) continue
    if (!valid(value[key])) return refuse(words)
  }
  if (value.name !== undefined) choices.name = (value.name as string).trim()
  if (value.glyph !== undefined) choices.glyph = value.glyph as string
  if (value.hue !== undefined) choices.hue = value.hue as number
  if (value.repositories !== undefined)
    choices.repositories = [...new Set((value.repositories as string[]).map(folderPath))]
  return studioParams(choices)
}

const PICTURE_MAX_CHARS = Math.ceil(STUDIO_PROJECT_PICTURE_MAX_BYTES / 3) * 4

/** The picture that is given, if any; `null` takes one away, where there can be one already. */
function readPicture<P extends object>(value: Record<string, unknown>, given: P, takesNull: boolean) {
  const { picture } = value
  if (picture === undefined) return studioParams(given)
  if (picture === null && takesNull) return studioParams({ ...given, picture })
  const data = (picture as Record<string, unknown> | null)?.dataBase64
  if (typeof data !== 'string' || data.length > PICTURE_MAX_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/u.test(data))
    return refuse(`"picture" is a PNG of at most ${STUDIO_PROJECT_PICTURE_MAX_BYTES / 1024} KB, as base64.`)
  return studioParams({ ...given, picture: { dataBase64: data } })
}

const commanded = commandedBy(cleanId, NAMES_COMMAND)
const NAMES_PROJECT = '"id" names the project.'
const NAMES_ROUTINE = '"id" names the project, and "routineId" one of its routines.'

const read = { scope: 'workspaces:read', mutation: false, capability: STUDIO_PROJECTS_CAPABILITY } as const
const operate = { ...read, scope: 'workspaces:operate', mutation: true } as const

export const STUDIO_PROJECTS_METHODS: StudioMethodTable<StudioProjectsMethodMap> = {
  'projects.list': { ...read, params: studioNoParams },
  'projects.create': {
    ...operate,
    params: commanded((value) => {
      const choices = readChoices(value, true)
      return choices.ok ? readPicture(value, choices.params as StudioProjectChoices, false) : choices
    }),
  },
  'projects.update': {
    ...operate,
    params: commanded((value) => {
      if (!cleanId(value.id)) return refuse(NAMES_PROJECT)
      const { sortOrder } = value
      if (sortOrder !== undefined && !(typeof sortOrder === 'number' && Number.isFinite(sortOrder)))
        return refuse('"sortOrder" is a number.')
      const choices = readChoices(value, false)
      return choices.ok
        ? readPicture(
            value,
            { id: value.id, ...choices.params, ...(sortOrder === undefined ? {} : { sortOrder }) },
            true,
          )
        : choices
    }),
  },
  'projects.picture': {
    ...read,
    params: (value) =>
      cleanId(value.id) && cleanId(value.picture)
        ? studioParams({ id: value.id, picture: value.picture })
        : refuse(`${NAMES_PROJECT} "picture" names its picture.`),
  },
  // It deletes the project's chat, so it takes what deleting that chat takes.
  'projects.delete': {
    ...operate,
    scope: 'conversation:operate',
    params: commanded((value) => (cleanId(value.id) ? studioParams({ id: value.id }) : refuse(NAMES_PROJECT))),
  },
  // A routine is a message to the chat, so changing one takes what sending does.
  'projects.routine.pause': {
    ...operate,
    scope: 'conversation:operate',
    params: commanded((value) =>
      cleanId(value.id) && cleanId(value.routineId) && typeof value.paused === 'boolean'
        ? studioParams({ id: value.id, routineId: value.routineId, paused: value.paused })
        : refuse(`${NAMES_ROUTINE} "paused" is true or false.`),
    ),
  },
  'projects.routine.delete': {
    ...operate,
    scope: 'conversation:operate',
    params: commanded((value) =>
      cleanId(value.id) && cleanId(value.routineId)
        ? studioParams({ id: value.id, routineId: value.routineId })
        : refuse(NAMES_ROUTINE),
    ),
  },
}

export const STUDIO_PROJECTS_TOPICS: StudioTopicTable<StudioProjectsTopicMap> = {
  'projects.changed': {
    scope: 'workspaces:read',
    capability: STUDIO_PROJECTS_CAPABILITY,
    push: true,
    params: studioNoParams,
  },
}
