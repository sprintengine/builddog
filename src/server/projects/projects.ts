import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

import type {
  StudioCreatedConversation,
  StudioProject,
  StudioProjectChoices,
  StudioProjectPictureBytes,
  StudioProjectRecord,
  StudioProjects,
  StudioProjectWork,
} from '../../../packages/studio-protocol/src/public'
import {
  STUDIO_PROJECT_PICTURE_MAX_BYTES,
  STUDIO_PROJECT_PICTURE_MAX_SIDE,
} from '../../../packages/studio-protocol/src/public'
import { isSubagentRecord } from '../../shared/agent-state'
import { copy } from '../../shared/copy'
import { projectWorkOf } from '../../shared/conversation/activity'
import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import { errorMessage } from '../../shared/errors'
import { imageDimensions, imageHeaderKind } from '../../shared/image-dimensions'
import type { Workspace } from '../../shared/workspace'
import { changeProjectNotes, type ProjectNoteChange } from './project-notes'
import { createProjectRoutines, type ProjectRoutineChats } from './project-routines'
import { openProjectsStore, type KeptProject } from './projects-store'
import { isPassing, type ElsewhereThread } from './elsewhere-record'
import type { RoutineTimerClock } from '../residents/routine-schedule'

// The person's projects, on the server that keeps them: a name, a look and
// folders, each with one ordinary chat that is made with its first message
// (`projects.*` on the Studio protocol).
//
// The chat's record names its project (`Workspace.projectId`) and the project
// names its chat (`chatId`). The project's word counts: a copy of the chat's
// record carries the same `projectId` and is an ordinary chat all the same.

type Chat = Pick<Workspace, 'id' | 'agents' | 'createdAt' | 'projectId'>
export type ProjectRefusal<C extends string = 'not_found' | 'conflict' | 'invalid_params'> = {
  ok: false
  code: C
  message: string
}
type Answer<R, C extends string = 'not_found'> = Promise<{ ok: true; result: R } | ProjectRefusal<C>>

export type ProjectsDeps = {
  /** The folder that holds a folder for each project. */
  root: string
  chats: {
    record(workspaceId: string): Chat | null
    records(): readonly Chat[]
    /** Deleted, and not only missing: a registry that has not loaded holds nothing either. */
    deleted(workspaceId: string): boolean
    sessions(workspaceId: string): readonly ConversationSessionSummary[]
    rename(workspaceId: string, name: string): void
    /** Stop the chat's agents and delete it. */
    delete(workspaceId: string): Promise<{ ok: true } | { ok: false; message: string }>
  }
  /** The project's threads that are chats on other machines (`elsewhere-threads.ts`), as far as a project says them. */
  elsewhere?: {
    /** Where the ones of a chat stand, each as a session here would say it. */
    sessions(chatId: string): readonly ConversationSessionSummary[]
    /** Their project or its chat is gone: stop and delete them where their machine is reached. */
    remove(chatId: string, threads: readonly ElsewhereThread[]): Promise<void>
  }
  /** How a routine that is due reaches its project's chat. Absent, none runs. */
  routines?: ProjectRoutineChats & { clock?: RoutineTimerClock }
  log(message: string): void
  now?: () => number
  /** How long changes are gathered before the clients hear of them. */
  gatherMs?: number
}

export type Projects = ReturnType<typeof createProjects>

type Started = { ok: true; conversation: StudioCreatedConversation } | { ok: false; code: string; message: string }

/** Where a project's chat is made: in its first folder, or null for one of its own. */
export type ProjectChatPlace = { projectId: string; name: string; folder: string | null }

/**
 * The bytes of a picture that a client sent, or null for any that are no small
 * square PNG. Read from the bytes, whatever the client says that they are: they
 * are kept here and handed to every other client to draw.
 */
function pictureBytes({ dataBase64 }: StudioProjectPictureBytes): Buffer | null {
  const bytes = Buffer.from(dataBase64, 'base64')
  const size = imageHeaderKind(bytes) === 'png' ? imageDimensions(bytes) : null
  return bytes.length <= STUDIO_PROJECT_PICTURE_MAX_BYTES &&
    size !== null &&
    size.width === size.height &&
    size.width > 0 &&
    size.width <= STUDIO_PROJECT_PICTURE_MAX_SIDE
    ? bytes
    : null
}

const NOTHING_STARTED: StudioProjectWork = { state: 'new', working: 0 }

export function createProjects(deps: ProjectsDeps) {
  const now = deps.now ?? Date.now
  const words = copy.server.projects
  const store = openProjectsStore(deps.root, deps.log)
  const projects = new Map<string, KeptProject>(store.found.map((project) => [project.id, project]))
  // The project of each chat, so that asking about a chat is one look-up.
  const byChat = new Map<string, string>()
  for (const project of projects.values()) if (project.chatId) byChat.set(project.chatId, project.id)
  const starting = new Set<string>()
  /** The threads elsewhere of a project that is being deleted, until their machines have let them go. */
  const leavingWith = new Map<string, readonly ElsewhereThread[]>()
  const deleting = new Set<string>()
  const listeners = new Set<(all: StudioProjects) => void>()
  let noting: Promise<unknown> = Promise.resolve()
  let picturing: Promise<unknown> = Promise.resolve()

  const gone = (): ProjectRefusal<'not_found'> => ({ ok: false, code: 'not_found', message: words.noSuchProject })

  /** The agent that a person talks to in a project's chat: the first that no other agent started. */
  const leadOf = (chat: Chat | null): string | undefined =>
    Object.entries(chat?.agents ?? {}).find(([, agent]) => !isSubagentRecord(agent))?.[0]

  /** The newest session of each of a chat's agents, which is the one that its rows are drawn from. */
  const sessionsOf = (chatId: string): ConversationSessionSummary[] => {
    const newest = new Map<string, ConversationSessionSummary>()
    for (const session of deps.chats.sessions(chatId)) {
      const held = newest.get(session.agentId)
      if (!held || held.updatedAt < session.updatedAt) newest.set(session.agentId, session)
    }
    return [...newest.values()]
  }

  const shown = ({ routines: _routines, elsewhere: _elsewhere, ...record }: KeptProject): StudioProject => {
    const kept = projects.get(record.id)
    const listed = kept ? routines.viewOf(kept) : []
    const elsewhere = kept?.elsewhere ?? []
    // A client joins the lists of several machines, and leaves these out of the chats there. One whose chat is
    // being made is said by its agent already: that machine lists the chat before this server hears its id.
    // Those of a project that is being deleted stay its own until the project goes, so that none shows up as a chat
    // for the seconds that it takes.
    const threadsElsewhere = (leavingWith.get(record.id) ?? elsewhere).flatMap(
      ({ agentId, place: { environmentId, chatId } }) => (environmentId ? [{ environmentId, chatId, agentId }] : []),
    )
    const project = {
      ...record,
      ...(listed.length > 0 ? { routines: listed } : {}),
      ...(threadsElsewhere.length > 0 ? { threadsElsewhere } : {}),
    }
    const chat = project.chatId ? deps.chats.record(project.chatId) : null
    const agentId = leadOf(chat)
    if (!project.chatId || !chat || !agentId) return { ...project, work: NOTHING_STARTED }
    const subagents = new Set([
      ...Object.entries(chat.agents).flatMap(([id, agent]) => (isSubagentRecord(agent) ? id : [])),
      ...elsewhere.map((thread) => thread.agentId),
    ])
    const sessions = [...sessionsOf(project.chatId), ...(deps.elsewhere?.sessions(project.chatId) ?? [])]
    return { ...project, agentId, work: projectWorkOf(sessions, subagents) }
  }
  const list = (): StudioProjects => ({
    projects: [...projects.values()]
      .sort((a, b) => a.sortOrder - b.sortOrder || b.createdAt - a.createdAt)
      .map((project) => shown(project)),
  })

  let told = ''
  let gathering: ReturnType<typeof setTimeout> | null = null
  const tell = () => {
    if (gathering) clearTimeout(gathering)
    gathering = null
    if (listeners.size === 0) return
    const all = list()
    // A turn writes many events that change nothing a project says.
    const said = JSON.stringify(all)
    if (said === told) return
    told = said
    for (const listener of listeners) listener(all)
  }
  const tellSoon = () => {
    gathering ??= setTimeout(tell, deps.gatherMs ?? 50)
    gathering.unref?.()
  }

  /** Put a changed project in place, and write it. A write that fails puts the old one back. */
  const keep = async (project: KeptProject): Promise<void> => {
    const before = projects.get(project.id)
    projects.set(project.id, project)
    try {
      await store.write(project)
    } catch (error) {
      if (projects.get(project.id) === project) {
        if (before) projects.set(project.id, before)
        else projects.delete(project.id)
      }
      // A client may have been told of it while it was written.
      tellSoon()
      throw error
    }
    tell()
  }

  const removeElsewhere = async (chatId: string, threads: readonly ElsewhereThread[]): Promise<void> => {
    await deps.elsewhere
      ?.remove(chatId, threads)
      .catch((error: unknown) =>
        deps.log(`A project's threads on other machines were not deleted: ${errorMessage(error)}`),
      )
  }

  const link = (projectId: string, chatId: string | null) => {
    const project = projects.get(projectId)
    if (!project || (project.chatId ?? null) === chatId) return
    if (project.chatId) byChat.delete(project.chatId)
    if (chatId) byChat.set(chatId, projectId)
    const { chatId: before, ...rest } = project
    // Its threads were its old chat's, and go with that one as the ones at home
    // do. A project that is being deleted sees to them itself.
    const leaving = before && !deleting.has(projectId) ? project.elsewhere : []
    if (before && leaving.length > 0) void removeElsewhere(before, leaving)
    const linked = { ...rest, elsewhere: leaving.length > 0 ? [] : project.elsewhere, ...(chatId ? { chatId } : {}) }
    projects.set(projectId, linked)
    // The chat's own record names the project, so a link that could not be
    // written is found again from there when the server next starts.
    void store
      .write(linked)
      .catch((error: unknown) => deps.log(`A project's chat could not be written down: ${errorMessage(error)}`))
    tellSoon()
  }

  // What was heard of threads on other machines, waiting to be written.
  const toWrite = new Set<string>()
  // The projects whose file is only behind on the steps of a turn (`isPassing`).
  // They go with the next write, or with a clean stop.
  const behind = new Set<string>()
  let writing: ReturnType<typeof setTimeout> | null = null
  const writeElsewhere = async (): Promise<void> => {
    if (writing) clearTimeout(writing)
    writing = null
    const due = [...toWrite].flatMap((id) => projects.get(id) ?? [])
    toWrite.clear()
    for (const project of due) behind.delete(project.id)
    const written = await Promise.allSettled(due.map((project) => store.write(project)))
    const failed = written.find((each) => each.status === 'rejected')
    if (!failed) return
    // Written with the next change, or at the next ask.
    written.forEach((each, n) => each.status === 'rejected' && toWrite.add(due[n]!.id))
    deps.log(`A project's threads on other machines could not be written: ${errorMessage(failed.reason)}`)
    throw failed.reason
  }

  const projectOfChat = (chatId: string) => projects.get(byChat.get(chatId) ?? '')
  const keepElsewhere = (project: KeptProject, elsewhere: ElsewhereThread[], passing = false) => {
    projects.set(project.id, { ...project, elsewhere })
    tellSoon()
    if (passing) return void behind.add(project.id)
    toWrite.add(project.id)
    writing ??= setTimeout(() => void writeElsewhere().catch(() => undefined), deps.gatherMs ?? 50)
  }

  /** Bring the links in line with the chats that are there: one that was just made, and one that was deleted. */
  const chatsChanged = () => {
    for (const project of projects.values())
      if (project.chatId && deps.chats.deleted(project.chatId)) link(project.id, null)
    for (const chat of deps.chats.records()) {
      const project = chat.projectId ? projects.get(chat.projectId) : undefined
      if (project && !project.chatId && !deleting.has(project.id)) link(project.id, chat.id)
    }
    tellSoon()
  }

  const routines = createProjectRoutines({
    // not-copy: nothing starts the routines of a server that gives them no chats.
    chats: deps.routines ?? { busy: () => true, send: async () => ({ ok: false, message: 'No chats' }) },
    projects: () => [...projects.values()].filter((project) => !deleting.has(project.id)),
    chatOf: ({ chatId }) => {
      if (!chatId || deps.chats.deleted(chatId)) return null
      const agentId = leadOf(deps.chats.record(chatId))
      return agentId ? { workspaceId: chatId, agentId } : 'pending'
    },
    setRoutines: (id, next) => {
      const project = projects.get(id)
      return project ? keep({ ...project, routines: next }) : Promise.resolve()
    },
    saved: async (id) => {
      const project = projects.get(id)
      if (!project) return
      tellSoon()
      await store
        .write(project)
        .catch((error: unknown) => deps.log(`A project's routines could not be written: ${errorMessage(error)}`))
    },
    changed: tellSoon,
    ...(deps.routines?.clock ? { clock: deps.routines.clock } : {}),
  })
  chatsChanged()

  /** Why a folder cannot be one of a project's, in words. */
  const missingFolder = async (repositories: readonly string[]): Promise<ProjectRefusal<'not_found'> | null> => {
    for (const path of repositories) {
      const found = isAbsolute(path) ? await stat(path).catch(() => null) : null
      if (!found?.isDirectory()) return { ok: false, code: 'not_found', message: words.noSuchFolder(path) }
    }
    return null
  }

  const noPicture = (): ProjectRefusal<'invalid_params'> => ({
    ok: false,
    code: 'invalid_params',
    message: words.noPicture,
  })
  const letGo = (slug: string, picture: string) =>
    store
      .removePicture(slug, picture)
      .catch((error: unknown) => deps.log(`A project's old picture could not be deleted: ${errorMessage(error)}`))

  type Changes = { id: string; sortOrder?: number } & Partial<StudioProjectChoices>
  /** Change a project, and its picture where `bytes` says so: other bytes, or null for none. */
  const change = async (
    { id, ...changes }: Changes,
    bytes?: Buffer | null,
  ): Answer<{ project: StudioProject }, 'not_found'> => {
    const added = (changes.repositories ?? []).filter((path) => !projects.get(id)?.repositories.includes(path))
    const missing = projects.has(id) ? await missingFolder(added) : null
    if (missing) return missing
    const at = projects.get(id)
    if (!at || deleting.has(id)) return gone()
    const written = bytes ? await store.writePicture(at.slug, bytes) : undefined
    // Read again: something else about it may have changed while the picture was written.
    const project = projects.get(id)
    if (!project || deleting.has(id)) return gone()
    const { picture: before, ...rest } = project
    const picture = bytes === undefined ? before : written
    const changed: KeptProject = { ...rest, ...changes, ...(picture ? { picture } : {}), updatedAt: now() }
    try {
      await keep(changed)
    } catch (error) {
      if (written && written !== before) await letGo(project.slug, written)
      throw error
    }
    if (before && before !== picture) await letGo(project.slug, before)
    // One name, on the project and on its chat's own title.
    if (changed.chatId && changed.name !== project.name) deps.chats.rename(changed.chatId, changed.name)
    return { ok: true, result: { project: shown(projects.get(id) ?? changed) } }
  }

  return {
    list,
    onChanged(listener: (all: StudioProjects) => void): () => void {
      if (listeners.size === 0) told = JSON.stringify(list())
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    async create({
      picture,
      ...choices
    }: StudioProjectChoices & { picture?: StudioProjectPictureBytes }): Answer<
      { project: StudioProject },
      'not_found' | 'invalid_params'
    > {
      const bytes = picture ? pictureBytes(picture) : undefined
      if (bytes === null) return noPicture()
      const missing = await missingFolder(choices.repositories)
      if (missing) return missing
      const slug = await store.claim(choices.name)
      const at = now()
      const project: KeptProject = {
        id: randomUUID(),
        slug,
        ...choices,
        createdAt: at,
        updatedAt: at,
        // A new one goes first, where the person who made it looks for it. A
        // client joins the lists of several servers, so its place is by the
        // time that it was made, which they all count the same way.
        sortOrder: Math.min(-at, ...[...projects.values()].map((other) => other.sortOrder - 1)),
        routines: [],
        elsewhere: [],
      }
      try {
        if (bytes) project.picture = await store.writePicture(slug, bytes)
        await keep(project)
      } catch (error) {
        await store.remove(slug).catch(() => undefined)
        throw error
      }
      return { ok: true, result: { project: shown(project) } }
    },
    async update({
      picture,
      ...changes
    }: Changes & { picture?: StudioProjectPictureBytes | null }): Answer<
      { project: StudioProject },
      'not_found' | 'invalid_params'
    > {
      if (picture === undefined) return change(changes)
      const bytes = picture && pictureBytes(picture)
      if (picture && !bytes) return noPicture()
      // One at a time, so that no change deletes the picture that another has just kept.
      const done = picturing.then(() => change(changes, bytes))
      picturing = done.catch(() => undefined)
      return done
    },
    /** The bytes of the picture that a project has now, by its name. */
    async picture({ id, picture }: { id: string; picture: string }): Answer<StudioProjectPictureBytes> {
      const project = projects.get(id)
      const bytes = project?.picture === picture ? await store.picture(project.slug, picture).catch(() => null) : null
      return bytes
        ? { ok: true, result: { dataBase64: bytes.toString('base64') } }
        : { ok: false, code: 'not_found', message: words.pictureGone }
    },
    async delete(id: string): Answer<Record<string, never>, 'not_found' | 'conflict'> {
      const project = projects.get(id)
      if (!project) return gone()
      if (starting.has(id) || deleting.has(id)) return { ok: false, code: 'conflict', message: words.stillStarting }
      deleting.add(id)
      try {
        if (project.chatId && deps.chats.record(project.chatId)) {
          const deleted = await deps.chats.delete(project.chatId)
          if (!deleted.ok) return { ok: false, code: 'conflict', message: deleted.message || words.chatNotDeleted }
        }
        // Read again: one that was being started when the deletion began is listed by now.
        const { elsewhere } = projects.get(id) ?? project
        leavingWith.set(id, elsewhere)
        projects.set(id, { ...project, elsewhere: [] })
        if (project.chatId && elsewhere.length > 0) await removeElsewhere(project.chatId, elsewhere)
        await store.remove(project.slug)
        projects.delete(id)
        if (project.chatId) byChat.delete(project.chatId)
        routines.moved(id)
      } finally {
        deleting.delete(id)
        leavingWith.delete(id)
        // Still here, because its chat would not go: what came due meanwhile was held back.
        if (projects.has(id)) routines.wokeUp()
      }
      tell()
      return { ok: true, result: {} }
    },
    /**
     * Make a project's one chat through `start`, or say why not. Two clients
     * that send a first message at once make one chat between them.
     */
    async startChat(
      id: string,
      start: (place: ProjectChatPlace) => Promise<Started>,
    ): Promise<Started | ProjectRefusal> {
      const project = projects.get(id)
      if (!project || deleting.has(id)) return gone()
      if (project.chatId || starting.has(id)) return { ok: false, code: 'conflict', message: words.hasAChat }
      starting.add(id)
      try {
        const started = await start({ projectId: id, name: project.name, folder: project.repositories[0] ?? null })
        if (started.ok) link(id, started.conversation.workspaceId)
        return started
      } finally {
        starting.delete(id)
      }
    },
    /**
     * The project whose chat this is, or null. For what a chat's runtime is
     * given as it is made: two look-ups, and no reading of files. A sub-agent
     * of the chat is not the project's chat.
     */
    ofChat(chat: { workspaceId: string; agentId: string }): KeptProject | null {
      const id = byChat.get(chat.workspaceId)
      if (!id || leadOf(deps.chats.record(chat.workspaceId)) !== chat.agentId) return null
      return projects.get(id) ?? null
    },
    /** The project that a thread works for: an agent that the project's own agent started. Null for any other. */
    ofThread(chat: { workspaceId: string; agentId: string }): StudioProjectRecord | null {
      const id = byChat.get(chat.workspaceId)
      const record = id ? deps.chats.record(chat.workspaceId) : null
      const under = record?.agents[chat.agentId]?.subagentOf?.agentId
      return under && under === leadOf(record) ? (projects.get(id!) ?? null) : null
    },
    /** The notes that a project's agent keeps for itself. */
    notesOf: async (id: string): Promise<string> => {
      const project = projects.get(id)
      return project ? store.notes(project.slug) : ''
    },
    /** Change one of the notes. Changes take turns, so that two at once are both kept. */
    note(id: string, change: ProjectNoteChange): Promise<{ ok: true; notes: string } | { ok: false; message: string }> {
      const done = noting.then(async () => {
        const project = projects.get(id)
        if (!project || deleting.has(id)) return gone()
        const changed = changeProjectNotes(await store.notes(project.slug), change)
        if (changed.ok) await store.writeNotes(project.slug, changed.notes)
        return changed
      })
      noting = done.catch(() => undefined)
      return done
    },
    /** The project's threads that are chats on other machines, by the chat that started them. */
    elsewhere: {
      chats: (): string[] => [...byChat.keys()],
      of: (chatId: string): readonly ElsewhereThread[] => projectOfChat(chatId)?.elsewhere ?? [],
      /** List a new one. False for a chat whose project is gone or being deleted. */
      add(chatId: string, thread: ElsewhereThread): boolean {
        const project = projectOfChat(chatId)
        if (!project || deleting.has(project.id)) return false
        keepElsewhere(project, [...project.elsewhere, thread])
        return true
      },
      /**
       * Change one, or take it off the list with null. False for one that is no
       * longer listed. Everyone reads the change at once; it is written soon
       * after, many changes in one write. A step of a turn that goes on is not
       * worth a write of its own, since the file holds the whole project.
       */
      set(chatId: string, agentId: string, next: ElsewhereThread | null): boolean {
        const project = projectOfChat(chatId)
        const before = project?.elsewhere.find((thread) => thread.agentId === agentId)
        if (!project || !before) return false
        keepElsewhere(
          project,
          project.elsewhere.flatMap((thread) => (thread.agentId !== agentId ? thread : (next ?? []))),
          next !== null && isPassing(before, next),
        )
        return true
      },
      /** Everything set so far is on disk, but for the steps of a turn. Rejects when it could not be written. */
      written: (): Promise<void> => writeElsewhere(),
    },
    nameOfChat: (workspaceId: string): string => projectOfChat(workspaceId)?.name ?? '',
    /** The project that a listed chat is the chat of. */
    idOfChat: (workspaceId: string): string | null => byChat.get(workspaceId) ?? null,
    routines,
    chatsChanged,
    /** Something happened in a chat, which its project may now say. */
    chatMoved(workspaceId: string): void {
      const id = byChat.get(workspaceId)
      if (!id) return
      routines.moved(id)
      tellSoon()
    },
    async dispose(): Promise<void> {
      routines.close()
      if (gathering) clearTimeout(gathering)
      listeners.clear()
      for (const id of behind) toWrite.add(id)
      await writeElsewhere().catch(() => undefined)
      await store.settled()
    },
  }
}
