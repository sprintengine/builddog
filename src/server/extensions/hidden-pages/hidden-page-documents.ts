// A hidden page's document as the extension stands now: read from the files
// that it was approved with (an installed extension's, checked against their
// digests) or from its development folder as it is on disk, with the same
// reader that a frame's document is built with (extension-surface-entries.ts).
// Only an approved extension that is switched on has a page to run.

import { formatSourceProblem } from '../../../../packages/extension-sdk/src/source-modules'
import { readSurfaceModules } from '../../../main/modules/extension-surface-entries'
import { isExtensionRunnable } from '../../../main/modules/module-signature'
import type { InstalledModule } from '../../../main/modules/user-module-registry'
import { copy } from '../../../shared/copy'
import { extensionFrameHash } from '../frames/frame-document'
import { buildHiddenPageDocument } from './hidden-page-document'
import type { HiddenPageDocumentAnswer } from './hidden-pages'

const words = copy.server.extensions.hiddenPages

/** The documents kept, newest last: a page's document is built again only when its code changed. */
const KEPT_DOCUMENTS = 16

export function createHiddenPageDocuments(deps: {
  /** The extensions installed here now, development folders among them. */
  installed: () => readonly InstalledModule[]
  /** Whether the person switched the extension off here. */
  switchedOff: (extensionId: string) => boolean
}): (extensionId: string, pageId: string) => Promise<HiddenPageDocumentAnswer> {
  const kept = new Map<string, { hash: string; html: string }>()
  return async (extensionId, pageId) => {
    const target = deps.installed().find((module) => module.key === extensionId)
    if (!target) return { ok: false, code: 'unavailable', message: words.notInstalled(extensionId) }
    if (!target.extension.contributes.hiddenPages.some((page) => page.id === pageId))
      return { ok: false, code: 'not_declared', message: words.notDeclared(extensionId, pageId) }
    if (!isExtensionRunnable(target.standing) || deps.switchedOff(extensionId))
      return { ok: false, code: 'unavailable', message: words.switchedOff(extensionId) }
    const entry = await readSurfaceModules(target, 'hiddenPages', pageId)
    // An author's own mistake (a syntax error, an import that cannot load) is
    // built into the page, which reports it at its file and line when it starts.
    if (!entry.ok && !entry.problem)
      return { ok: false, code: 'unavailable', message: words.notAvailable(extensionId, entry.message) }
    const key = JSON.stringify([extensionId, pageId, entry.contentKey ?? null])
    const known = entry.contentKey !== undefined ? kept.get(key) : undefined
    if (known) {
      kept.delete(key)
      kept.set(key, known)
      return { ok: true, ...known }
    }
    const contribution = target.extension.contributes.hiddenPages.find((page) => page.id === pageId)!
    const html = buildHiddenPageDocument({
      pageId,
      entryPath: contribution.entry,
      ...(entry.ok
        ? { modules: entry.modules, token: entry.token }
        : { modules: [], token: 'se-module-none-', problem: formatSourceProblem(entry.problem!) }),
    })
    const built = { hash: extensionFrameHash(html), html }
    if (entry.contentKey !== undefined) {
      kept.set(key, built)
      while (kept.size > KEPT_DOCUMENTS) kept.delete(kept.keys().next().value!)
    }
    return { ok: true, ...built }
  }
}
