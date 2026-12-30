import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

import {
  STUDIO_PROJECT_NAME_MAX_CHARS,
  STUDIO_PROJECT_REPOSITORIES_MAX,
  type StudioProjectRecord,
} from '../../../packages/studio-protocol/src/public'
import { errorMessage } from '../../shared/errors'
import { isRecord } from '../../shared/records'
import { isProjectColor, projectHue } from '../../shared/project-hue'
import { writeFileAtomic } from '../platform/atomic-file'
import { readKeptRoutine } from '../residents/residents-store'
import { readElsewhereThread, type ElsewhereThread } from './elsewhere-record'
import type { KeptRoutine } from '../residents/routine-book'

// Where a server keeps its projects: `projects/<slug>/project.json` in its data
// folder, a folder for each, so that what a project comes to hold later has a
// place beside its record.
//
// A path here is only ever made from a slug that `isProjectSlug` passed, and a
// slug is made here or read back as the name of a folder that is there. No
// client names one.

export const PROJECTS_DIRNAME = 'projects'
const RECORD_FILE = 'project.json'
const NOTES_FILE = 'notes.md'
/** A picture's name is the start of the SHA-256 of its bytes, so a new picture is a new file. */
const PICTURE_NAME = /^[0-9a-f]{32}$/u
const pictureFile = (picture: string): string => `picture-${picture}.png`
const MAX_SLUG_CHARS = 48
export const FIRST_GLYPH = 'folder'

// Names that Windows keeps for devices, in every folder and in either case.
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/u

export function isProjectSlug(value: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value) && value.length <= MAX_SLUG_CHARS + 8 && !DEVICE_NAME.test(value)
}

/** The folder name that a project's name asks for: `Acme's API` is `acme-s-api`, and a name with no such letters is `project`. */
export function projectSlugOf(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .slice(0, MAX_SLUG_CHARS)
    .replace(/^-+|-+$/gu, '')
  return isProjectSlug(slug) ? slug : `project${slug ? `-${slug}` : ''}`
}

/**
 * A project as its server has it: what a client is told, its routines whole,
 * and its threads that are chats on other machines (`elsewhere-record.ts`).
 */
export type KeptProject = StudioProjectRecord & { routines: KeptRoutine[]; elsewhere: ElsewhereThread[] }

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const time = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** A record as a file holds it. A look that cannot be read is no reason to lose the project. */
export function readProject(slug: string, value: unknown): KeptProject | null {
  if (!isRecord(value)) return null
  const id = text(value.id)
  const name = text(value.name)?.trim().slice(0, STUDIO_PROJECT_NAME_MAX_CHARS)
  if (!id || !name) return null
  const chatId = text(value.chatId)
  const picture = text(value.picture)
  const repositories = Array.isArray(value.repositories) ? value.repositories : []
  return {
    id,
    // The folder it was found in, whatever the file says.
    slug,
    name,
    glyph: text(value.glyph) ?? FIRST_GLYPH,
    hue: isProjectColor(value.hue) ? value.hue : projectHue(name),
    ...(picture && PICTURE_NAME.test(picture) ? { picture } : {}),
    repositories: repositories.flatMap((path) => text(path) ?? []).slice(0, STUDIO_PROJECT_REPOSITORIES_MAX),
    ...(chatId ? { chatId } : {}),
    createdAt: time(value.createdAt),
    updatedAt: time(value.updatedAt),
    sortOrder: time(value.sortOrder),
    routines: (Array.isArray(value.routines) ? value.routines : []).flatMap((entry) => readKeptRoutine(entry) ?? []),
    elsewhere: (Array.isArray(value.elsewhere) ? value.elsewhere : []).flatMap(
      (entry) => readElsewhereThread(entry) ?? [],
    ),
  }
}

export type ProjectsStore = {
  /** Every project that was readable when the server started. */
  readonly found: KeptProject[]
  /** Make the folder of a new project, named after it, and answer its name. Rejects when it cannot be made. */
  claim(name: string): Promise<string>
  /** Write a project as it is now. Rejects when it could not be written, and the file stays as it was. */
  write(project: KeptProject): Promise<void>
  /** The notes that the project's agent keeps; empty when it has written none. Rejects when they could not be read. */
  notes(slug: string): Promise<string>
  writeNotes(slug: string, notes: string): Promise<void>
  /** Keep the bytes of a picture beside the record, which is what names it. Answers its name. */
  writePicture(slug: string, bytes: Uint8Array): Promise<string>
  /** The bytes of a picture that a record names. Rejects when they could not be read. */
  picture(slug: string, picture: string): Promise<Buffer>
  removePicture(slug: string, picture: string): Promise<void>
  /** Delete a project's own folder, and nothing outside it. */
  remove(slug: string): Promise<void>
  settled(): Promise<void>
}

/**
 * Read at the start, in one go: a client's first list then has every project,
 * and a chat that starts first already knows whose it is. The server's core is
 * put together in one synchronous step, so this read is synchronous too: they
 * are a few small files.
 */
export function openProjectsStore(root: string, log: (message: string) => void): ProjectsStore {
  const found: KeptProject[] = []
  // What each file holds beyond the record, so that a build that does not know
  // a member keeps it when it writes the file again.
  const whole = new Map<string, Record<string, unknown>>()
  const ids = new Set<string>()
  let names: string[] = []
  try {
    names = readdirSync(root, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? entry.name : []))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      log(`The projects folder could not be read: ${errorMessage(error)}`)
  }
  for (const slug of names) {
    if (!isProjectSlug(slug)) continue
    const path = join(root, slug, RECORD_FILE)
    try {
      const stored: unknown = JSON.parse(readFileSync(path, 'utf8'))
      const project = readProject(slug, stored)
      if (!project || ids.has(project.id)) {
        // It is left as it is, and no new project takes its folder.
        log(
          `${path} is left out of the projects: ${project ? 'another folder holds the same project' : 'it is no project'}.`,
        )
        continue
      }
      ids.add(project.id)
      whole.set(slug, stored as Record<string, unknown>)
      found.push(project)
    } catch (error) {
      log(`${path} could not be read, and is left as it is: ${errorMessage(error)}`)
    }
  }

  const folderOf = (slug: string): string => {
    // not-copy: a slug is this file's own, so only a fault in it reaches this.
    if (!isProjectSlug(slug)) throw new Error(`"${slug}" names no project folder`)
    return join(root, slug)
  }
  let last: Promise<unknown> = Promise.resolve()
  /** One after another, so that an older record is never written over a newer one. */
  const inTurn = (work: () => Promise<void>): Promise<void> => {
    const done = last.then(work)
    last = done.catch(() => undefined)
    return done
  }
  return {
    found,
    async claim(name) {
      const wanted = projectSlugOf(name)
      await mkdir(root, { recursive: true })
      for (let n = 1; ; n += 1) {
        const slug = n === 1 ? wanted : `${wanted}-${n}`
        try {
          // Made here and not looked for first, so two projects of one name never share a folder.
          await mkdir(folderOf(slug))
          return slug
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
      }
    },
    write: (project) =>
      inTurn(async () => {
        const stored: Record<string, unknown> = { ...whole.get(project.slug), v: 1, ...project }
        if (project.chatId === undefined) delete stored.chatId
        if (project.picture === undefined) delete stored.picture
        await writeFileAtomic(join(folderOf(project.slug), RECORD_FILE), `${JSON.stringify(stored, null, 2)}\n`, {
          mode: 0o600,
        })
        whole.set(project.slug, stored)
      }),
    async notes(slug) {
      try {
        return await readFile(join(folderOf(slug), NOTES_FILE), 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ''
        throw error
      }
    },
    writeNotes: (slug, notes) =>
      inTurn(() => writeFileAtomic(join(folderOf(slug), NOTES_FILE), notes, { mode: 0o600 })),
    async writePicture(slug, bytes) {
      const picture = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
      await inTurn(() => writeFileAtomic(join(folderOf(slug), pictureFile(picture)), bytes, { mode: 0o600 }))
      return picture
    },
    picture: async (slug, picture) => readFile(join(folderOf(slug), pictureFile(picture))),
    removePicture: (slug, picture) => inTurn(() => rm(join(folderOf(slug), pictureFile(picture)), { force: true })),
    remove: (slug) =>
      inTurn(async () => {
        await rm(folderOf(slug), { recursive: true, force: true })
        whole.delete(slug)
      }),
    settled: async () => {
      await last
    },
  }
}
