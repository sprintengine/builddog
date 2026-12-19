import type {
  CloneProgress,
  GitHubOwnerListResult,
  NewProjectInput,
  NewProjectResult,
  RepositoryCloneInput,
  RepositoryCloneResult,
} from '../../../shared/electron-api'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { STUDIO_FILES_CAPABILITY, STUDIO_GIT_CAPABILITY } from '../../../../packages/studio-protocol/src/public'
import {
  environmentCommandId,
  holdEnvironmentStudio,
  withEnvironmentStudio,
  type EnvironmentTarget,
} from './environmentStudio'
import { gitApi } from './git'
import { filesApi } from './files'
import { copy } from '../../../shared/copy'

/**
 * Where a new project comes from, on one machine: a clone, a new folder, and
 * the folder that either lands in. New chat's project menus take one of these,
 * so a paired machine offers Import from Git and New project as this one does,
 * each run by that machine's own server.
 */
export type ProjectSources = {
  clone(input: RepositoryCloneInput): Promise<RepositoryCloneResult>
  cancelClone(cloneId: string): Promise<void>
  onCloneProgress(listener: (progress: CloneProgress) => void): () => void
  createProject(input: NewProjectInput): Promise<NewProjectResult>
  listOwners(): Promise<GitHubOwnerListResult>
  /** The machine's own place for new projects, or null when it has none to say. */
  defaultParent(): Promise<string | null>
  /**
   * Opens a folder dialog on this computer. Null for another machine, whose
   * disk no dialog here can show: the folder is typed there instead.
   */
  chooseFolder: ((defaultPath: string | null) => Promise<string | null>) | null
}

/** This computer's: the window's own server, and the folder dialog. */
export const thisMachineProjectSources: ProjectSources = {
  clone: (input) => gitApi.cloneRepository(input),
  cancelClone: (cloneId) => gitApi.cancelRepositoryClone(cloneId),
  onCloneProgress: (listener) => gitApi.onRepositoryCloneProgress(listener),
  createProject: (input) => gitApi.createNewProject(input),
  listOwners: () => gitApi.listGitHubOwners(),
  defaultParent: async () => (await filesApi.defaultWorkspaceParentDir?.()) ?? null,
  chooseFolder: (defaultPath) => window.api.openDir(defaultPath ? { defaultPath } : undefined),
}

/** How long a clone or a new project on another machine may take before the window stops waiting for it. */
const LONG_WORK_MS = 30 * 60 * 1000

/**
 * Another machine's, asked of its own server: the clone runs there, into a
 * folder on its disk, with its git and its sign-ins. Its server serves these
 * to the owner's own devices and refuses them to any other, in its own words.
 */
export function environmentProjectSources(target: EnvironmentTarget): ProjectSources {
  const ask = <T>(work: (client: StudioClient) => Promise<T>, timeoutMs?: number) =>
    withEnvironmentStudio(target, work, timeoutMs === undefined ? {} : { timeoutMs })
  const failed = (error: unknown) => (error instanceof Error ? error.message : String(error))
  return {
    clone: (input) =>
      ask(async (client) => {
        if (!client.supports(STUDIO_GIT_CAPABILITY))
          throw new Error(copy.studio.projectSources.cannotClone(target.name))
        return client.rpc['github.clone']({ commandId: environmentCommandId(), input })
      }, LONG_WORK_MS).catch((error: unknown): RepositoryCloneResult => ({ ok: false, message: failed(error) })),
    cancelClone: async (cloneId) => {
      await ask((client) => client.rpc['github.cancelClone']({ commandId: environmentCommandId(), cloneId }))
    },
    onCloneProgress: (listener) => {
      const held = holdEnvironmentStudio(target)
      let stop: (() => void) | null = null
      let ended = false
      void held.client.then(
        (client) => {
          if (ended || !client.supports(STUDIO_GIT_CAPABILITY)) return
          stop = client.subscribe('github.cloneProgress', {}, { onPayload: listener })
        },
        () => undefined,
      )
      return () => {
        ended = true
        stop?.()
        held.release()
      }
    },
    createProject: (input) =>
      ask(async (client) => {
        if (!client.supports(STUDIO_GIT_CAPABILITY))
          throw new Error(copy.studio.projectSources.cannotMakeProjects(target.name))
        return client.rpc['github.newProject']({ commandId: environmentCommandId(), input })
      }, LONG_WORK_MS).catch((error: unknown): NewProjectResult => ({
        ok: false,
        reason: 'failed',
        message: failed(error),
      })),
    listOwners: () => ask((client) => client.rpc['github.listOwners']({})),
    defaultParent: () =>
      ask(async (client) =>
        client.supports(STUDIO_FILES_CAPABILITY) ? (await client.rpc['files.defaultWorkspaceParent']({})).path : null,
      ).catch(() => null),
    chooseFolder: null,
  }
}
