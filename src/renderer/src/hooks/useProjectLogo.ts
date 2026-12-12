import { useEffect, useSyncExternalStore } from 'react'
import { ensureProjectLogo, getProjectLogoDataUrl, subscribeProjectLogos } from '../utils/projectLogos'
import { filesApi } from '../studio/files'
import { readEnvironmentProjectLogo, type ProjectEnvironment } from '../studio/projectIcons'

/**
 * The key a project's icon is held under: its folder here, and its machine
 * with it elsewhere, because two machines may each have a project at one path.
 */
export function projectIconKey(folderPath: string, environmentId: string | null): string {
  return environmentId === null ? folderPath : `environment:${environmentId}:${folderPath}`
}

/**
 * The project's own logo for an icon slot, or null when the repo has
 * none — which is every caller's cue to keep rendering the workspace-type
 * glyph. Detection runs once per folder per session and is shared across every
 * surface that asks. A project on another machine (`environment`) is read by
 * that machine, once it answers.
 */
export function useProjectLogo(
  folderPath: string | null | undefined,
  environment: ProjectEnvironment | null = null,
): string | null {
  const environmentId = environment?.id ?? null
  const route = environment?.route ?? null
  const name = environment?.name ?? ''
  const answering = environment?.answering ?? true
  const key = folderPath ? projectIconKey(folderPath, environmentId) : null
  useEffect(() => {
    if (!folderPath || !key || !answering) return
    if (route === null) ensureProjectLogo(key, () => filesApi.detectProjectLogo(folderPath))
    else
      ensureProjectLogo(key, () => readEnvironmentProjectLogo({ route, name }, folderPath), {
        askAgainAfterFailure: true,
      })
  }, [folderPath, key, route, name, answering])

  return useSyncExternalStore(
    subscribeProjectLogos,
    () => getProjectLogoDataUrl(key),
    () => null,
  )
}
