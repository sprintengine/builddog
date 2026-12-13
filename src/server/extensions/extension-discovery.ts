import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { developmentFolderApproval, keepDevelopmentFolderApprovals } from '../../main/modules/extension-approvals'
import { readExtensionStandingContextSync } from '../../main/modules/extension-standing-context'
import type { ExtensionStandingContext } from '../../main/modules/module-signature'
import {
  discoverInstalledModulesSync,
  readDevelopmentFolder,
  withDevelopmentFolders,
  type DevelopmentFolderEntry,
  type UserModuleListResult,
} from '../../main/modules/user-module-registry'

// What a running Studio's extensions are on disk, discovered once per change
// and shared by everything that follows it: the workers' reconcile, the live
// reload, what extensions hand agents, and the lifecycle's reads (its listing,
// contributions, settings, content and frames). Reading every extension digests
// every file it has, so a save in a development folder reads only that folder
// again; the installed extensions are read again only when the extensions
// folder changes, or an install, approval, uninstall or registration does
// (`invalidate`).
//
// Each development folder it finds is approved as it is now, with no question
// (owner ruling 2026-12-13): its approval record is held before anything that
// follows discovery can read the extension (`keepDevelopmentFolderApprovals`).

export type ExtensionDiscovery = {
  /** Every extension as it stands: the installed ones, then the development folders. */
  current(): UserModuleListResult
  /** A save in this development folder: read it alone again. */
  folderChanged(folder: string): void
  /** Something else changed (the extensions folder, an approval, a registration): read everything again. */
  invalidate(): void
}

export function createExtensionDiscovery(deps: { moduleRoot: () => string; dataDir: string }): ExtensionDiscovery {
  let context: ExtensionStandingContext | null = null
  let installed: UserModuleListResult | null = null
  const folders = new Map<string, DevelopmentFolderEntry>()
  let combined: UserModuleListResult | null = null

  return {
    current() {
      if (combined) return combined
      context ??= readExtensionStandingContextSync(deps.dataDir)
      const ctx = context
      installed ??= discoverInstalledModulesSync(deps.moduleRoot(), ctx)
      const read = (folder: string) => {
        const cached = folders.get(folder)
        if (cached) return cached
        const entry = readDevelopmentFolder(folder, deps.moduleRoot(), ctx)
        folders.set(folder, entry)
        return entry
      }
      combined = withDevelopmentFolders(installed, ctx, read)
      keepDevelopmentFolderApprovals(
        deps.dataDir,
        combined.modules
          .filter((module) => module.development && module.standing.approval.state === 'approved')
          .map((module) => ({
            key: module.key,
            record: developmentFolderApproval(module.moduleRoot, module.extension),
          })),
      )
      return combined
    },
    folderChanged(folder) {
      folders.delete(folder)
      combined = null
    },
    invalidate() {
      context = null
      installed = null
      folders.clear()
      combined = null
    },
  }
}

/**
 * What a discovery is read against, as one string that a later one can be
 * compared with: everything in the standing context that decides how an
 * extension stands, and the name, size, times and inode of every entry in
 * the extensions folder and in each development folder. It takes a stat of
 * each file and reads none, so it notices an edit deep in an extension that
 * no watcher hears, for a small part of the cost of digesting the files
 * again. An installed extension's node_modules and .git are named and not
 * walked, since it is refused for holding them either way.
 */
export function discoveryStamp(root: string, context: ExtensionStandingContext): string {
  const sorted = <T>(entries: Iterable<T>) => [...entries].sort((a, b) => (String(a) < String(b) ? -1 : 1))
  const files: string[] = []
  const visit = (dir: string, development: boolean): void => {
    let names: string[]
    try {
      names = readdirSync(dir).sort()
    } catch {
      files.push(`${dir} unreadable`)
      return
    }
    for (const name of names) {
      // A development folder's node_modules and dotted entries are a tool's, never digested.
      if (development && (name === 'node_modules' || name.startsWith('.'))) continue
      const path = join(dir, name)
      try {
        const info = lstatSync(path)
        files.push(`${path} ${info.size} ${info.mtimeMs} ${info.ctimeMs} ${info.ino}`)
        if (info.isDirectory() && name !== 'node_modules' && name !== '.git') visit(path, development)
      } catch {
        files.push(`${path} gone`)
      }
    }
  }
  visit(root, false)
  for (const folder of context.devFolders ?? []) visit(folder, true)
  return JSON.stringify([
    sorted(context.approvals.entries()),
    sorted(context.trustedKeyFingerprints ?? []),
    context.devFolders ?? [],
    context.killList ?? null,
    sorted(context.askPerson ?? []),
    sorted(context.installedFrom ?? new Map()),
    files,
  ])
}
