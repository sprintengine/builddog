import { ipc, type RendererIpc } from '../ipc-router'
import type { ElectronApi } from '../../shared/electron-api'

// Showing an installed extension's folder in this computer's file manager,
// and staging the document an extension's surface is drawn from with the
// shell, which serves it to the window's sandboxed frame
// (main/extension-frames). Listing, installing, approving and switching
// extensions, and building a frame's document, are the window's Studio's
// (`extension.*`).
export function createModulesApi(renderer: Pick<RendererIpc, 'invoke'>) {
  return {
    revealThirdPartyModule: (id) => renderer.invoke('modules:third-party:reveal', id),
    stageExtensionFrame: (hash, html) => renderer.invoke('extension-frames:stage', hash, html),
  } satisfies Partial<ElectronApi>
}

export const modulesApi = createModulesApi(ipc)
