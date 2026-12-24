import {
  STUDIO_METHODS,
  type StudioWorktreesMethod,
  type StudioWorktreesMethodMap,
} from '../../../packages/studio-protocol/src/public'
import { isMachinePath } from '../../shared/machine-paths'
import type { StudioWorktrees } from '../worktrees/studio-worktrees-types'
import { copy } from '../../shared/copy'
import { ok, refuse, unserved, type FamilyHandlers, type KeepAnswer, type StudioAsking } from './studio-rpc-answers'

// The router's answers to `worktrees.*` and `settledChats.*`. The method
// table holds who may run what: the pool and the agents' worktrees are an
// owner's, each with its reason; a settled chat's delete is a chat's, as a
// paired device's Delete on a chat here is. Every write runs once per
// command id. A machine's worktrees are its own Studio's, cut from its own
// pool: a window asks that Studio for them (the window's `studio/worktrees.ts`).
// A step sent here that names a folder on an SSH machine is refused in words,
// since this machine's git cannot reach it; the inventory leaves such a
// project out, and a pool read for one finds no pool here.

/** The steps that run git on the folders they name. */
const STEPS: ReadonlySet<StudioWorktreesMethod> = new Set([
  'worktrees.create',
  'worktrees.restore',
  'worktrees.remove',
  'worktrees.removeOther',
  'worktrees.cleanupAgents',
])

/** Whether anything in these params names a folder on an SSH machine: a member, or an entry of a list. */
function namesMachine(params: Record<string, unknown>, depth = 0): boolean {
  for (const value of Object.values(params)) {
    if (isMachinePath(value)) return true
    if (Array.isArray(value) && value.some(isMachinePath)) return true
    if (depth === 0 && value !== null && typeof value === 'object' && !Array.isArray(value))
      if (namesMachine(value as Record<string, unknown>, depth + 1)) return true
  }
  return false
}

export function createStudioWorktreesHandlers(
  worktrees: StudioWorktrees | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioWorktreesMethodMap> {
  async function answer(method: StudioWorktreesMethod, raw: Record<string, unknown>, asking: StudioAsking) {
    if (!worktrees) return unserved(method)
    const { commandId: _commandId, ...asked } = raw
    let params: Record<string, unknown> = asked
    if (STEPS.has(method) && namesMachine(params))
      return refuse('unavailable', copy.server.rpc.studioWorktrees.thatFolderIsOnAn(method))
    if (method === 'worktrees.inventory')
      params = { ...params, repoRoots: (params.repoRoots as string[]).filter((root) => !isMachinePath(root)) }
    const run = worktrees.run[method] as (
      params: Record<string, unknown>,
      asker: { owner: boolean },
    ) => Promise<unknown>
    return ok(await run(params, { owner: asking.grant.owner }))
  }

  return Object.fromEntries(
    (Object.keys(STUDIO_METHODS) as StudioWorktreesMethod[])
      .filter((method) => /^(worktrees|settledChats)\./u.test(method))
      .map((method) => [
        method,
        (params: Record<string, unknown>, asking: StudioAsking) =>
          STUDIO_METHODS[method].mutation
            ? kept(method, asking, params.commandId as string, () => answer(method, params, asking))
            : answer(method, params, asking),
      ]),
  ) as unknown as FamilyHandlers<StudioWorktreesMethodMap>
}
