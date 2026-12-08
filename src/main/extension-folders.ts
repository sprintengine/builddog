import { mkdirSync, writeFileSync, existsSync } from 'fs'
import { join } from 'path'

import { defaultUserModuleRoot } from './modules/user-module-registry'
import { copy } from '../shared/copy'

// The extensions folder. On a packaged install nothing tells a user where
// installed extensions are kept, and the folder only exists once something has
// been installed. This ensures it exists on startup and seeds it with a README
// so a user (or an SDK author shipping a folder) can discover the contract
// without reading source. Best-effort: a failure here must never block app
// startup.

const EXTENSION_README_FILENAME = 'README.md'

export const MODULE_FOLDER_README = copy.main.extensionFolders.extensionsFolderReadme

export type EnsureExtensionFoldersOptions = {
  moduleRoot?: string
}

export type EnsureExtensionFoldersResult = {
  moduleRoot: string
  errors: string[]
}

/**
 * Create the extensions folder if absent and seed it with a README describing
 * the contract. Idempotent: an existing folder is left in place and an
 * existing README is never overwritten (a user may have edited or removed
 * it). Returns the resolved root and any non-fatal errors.
 */
export function ensureExtensionFolders(options: EnsureExtensionFoldersOptions = {}): EnsureExtensionFoldersResult {
  const moduleRoot = options.moduleRoot ?? defaultUserModuleRoot()
  const errors: string[] = []
  seedFolder(moduleRoot, MODULE_FOLDER_README, errors)
  return { moduleRoot, errors }
}

function seedFolder(root: string, readme: string, errors: string[]): void {
  try {
    mkdirSync(root, { recursive: true })
  } catch (err) {
    // not-copy: These errors go only to a console warning at startup, which no window shows.
    errors.push(`Could not create "${root}": ${formatError(err)}`)
    return
  }
  const readmePath = join(root, EXTENSION_README_FILENAME)
  if (existsSync(readmePath)) return
  try {
    writeFileSync(readmePath, readme, 'utf8')
  } catch (err) {
    // not-copy: These errors go only to a console warning at startup, which no window shows.
    errors.push(`Could not write "${readmePath}": ${formatError(err)}`)
  }
}

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
