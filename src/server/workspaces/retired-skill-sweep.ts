// The skill copies that an earlier build wrote into a server's own workspaces.
//
// On the desktop, the shell's workspace pass (studio-plugin-service.ts) removes
// the built-in plugin's retired skill copies from every workspace in the
// registry. A server on another machine, such as one in a WSL distribution,
// keeps its own registry, and the desktop's pass never sees those folders. So
// the server runs the same guarded prune over its own workspaces: once at
// start, and once for each workspace that appears after that. Each folder is
// swept once per process, because the copies never come back.

import { pruneStudioPluginSkillCopies } from '../../main/skills/studio-plugin'
import { uniqueResolvedRoots } from '../../main/workspace-roots'

type Prune = typeof pruneStudioPluginSkillCopies

export type RetiredSkillSweepDeps = {
  /** The folders of the workspaces that this server holds now. */
  roots: () => ReadonlyArray<string | null | undefined>
  /** Calls `listener` after each change to the workspace registry. Returns an unsubscribe. */
  subscribe: (listener: () => void) => () => void
  log: (diagnostic: { level: 'info' | 'warning'; title: string; message: string; details?: string }) => void
  prune?: Prune
}

export type RetiredSkillSweep = {
  /** Settles when every folder that is known so far has been swept. */
  settled(): Promise<void>
  stop(): void
}

export function startRetiredSkillSweep(deps: RetiredSkillSweepDeps): RetiredSkillSweep {
  const prune = deps.prune ?? pruneStudioPluginSkillCopies
  const swept = new Set<string>()
  let chain: Promise<void> = Promise.resolve()
  let stopped = false

  async function sweep(root: string): Promise<void> {
    const result = await prune(root).catch(() => ({ removed: [], warnings: [], excludeFile: null }))
    for (const warning of result.warnings) {
      deps.log({ level: 'warning', title: 'BuildDog skill copy not removed', message: warning })
    }
    const tidied = [...result.removed, ...(result.excludeFile ? [result.excludeFile] : [])]
    if (tidied.length > 0) {
      deps.log({
        level: 'info',
        title: 'Workspace tidied',
        message: 'Skills BuildDog no longer ships, and their git exclude lines, were removed from this workspace.',
        details: tidied.join(', '),
      })
    }
  }

  function sweepNew(): void {
    if (stopped) return
    // One folder at a time, in the order they were found, so a burst of
    // registry changes never runs two prunes over one folder.
    for (const root of uniqueResolvedRoots(deps.roots())) {
      if (swept.has(root)) continue
      swept.add(root)
      chain = chain.then(() => (stopped ? undefined : sweep(root)))
    }
  }

  const unsubscribe = deps.subscribe(sweepNew)
  sweepNew()
  return {
    settled: () => chain,
    stop() {
      stopped = true
      unsubscribe()
    },
  }
}
