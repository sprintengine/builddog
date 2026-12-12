import {
  getModuleStorage,
  type ExtensionCommandContext,
  type MainHost,
  type ModuleMethodParsed,
} from '@builddog/extension-sdk'

// extension.json declares the command "Remember these files" and puts it in
// the Files tree's menu (`contributes.menus`, where "file"). The command has
// no `action`, so running it calls this worker's method of the same name, an
// `operate` method, with what it was picked on: the workspace and the paths,
// relative to the workspace's folder. The list is kept in the extension's own
// storage, which needs "storage:own".

export type FileMethods = {
  'remember-files': {
    access: 'operate'
    params: RememberRequest
    result: { count: number }
  }
}

export type RememberRequest = { workspaceId: string; filePaths: string[] }

export function readRememberRequest(value: unknown): ModuleMethodParsed<RememberRequest> {
  const context = (value ?? {}) as Partial<ExtensionCommandContext>
  if (typeof context.workspaceId !== 'string' || context.workspaceId === '') {
    return { ok: false, message: 'Run it from the Files tree.' }
  }
  const paths = Array.isArray(context.filePaths)
    ? context.filePaths.filter((path): path is string => typeof path === 'string' && path !== '')
    : []
  if (paths.length === 0) return { ok: false, message: 'Pick at least one file.' }
  return { ok: true, params: { workspaceId: context.workspaceId, filePaths: paths } }
}

/** The list with the picked files added once each, in the order they were first picked. */
export function remembered(before: readonly string[], picked: readonly string[]): string[] {
  return [...new Set([...before, ...picked])]
}

export function activate(studio: MainHost): void {
  const storage = getModuleStorage(studio)
  studio.registerMethods<FileMethods>({
    'remember-files': {
      access: 'operate',
      params: readRememberRequest,
      handler: async (request) => {
        const key = `files.${request.workspaceId}`
        const stored = await storage.get({ key })
        const before = stored.ok && stored.found && Array.isArray(stored.value) ? (stored.value as string[]) : []
        const list = remembered(before, request.filePaths)
        const saved = await storage.set({ key, value: list })
        return saved.ok
          ? { ok: true, result: { count: list.length } }
          : { ok: false, code: saved.code, message: saved.message }
      },
    },
  })
}
