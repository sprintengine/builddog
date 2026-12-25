import {
  STUDIO_EXTENSION_HOST_CAPABILITY,
  type StudioCatalogueEntryView,
  type StudioCatalogueView,
} from '../../../../packages/studio-protocol/src/public'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { windowStudioClient } from './windowStudioClient'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'

// What Settings ▸ Extensions ▸ Browse reads of a Studio: its catalogues, one
// extension's page, and a catalogue image's bytes. The window's own Studio's,
// or the machine's that the page shows (machineExtensions.ts). Reading needs
// `extensions:read`; installing, updating and adding a catalogue are the
// owner's lifecycle commands (moduleLifecycle.ts).

export type ExtensionCatalogueApi = {
  catalogues(refresh?: boolean): Promise<StudioCatalogueView[]>
  entry(
    catalogue: string,
    id: string,
  ): Promise<{ ok: true; entry: StudioCatalogueEntryView } | { ok: false; message: string }>
  image(catalogue: string, path: string, sha256: string): Promise<string | null>
}

/** The catalogue reads over a client. */
export function extensionCatalogueApiOver(connect: () => Promise<StudioClient>): ExtensionCatalogueApi {
  async function client() {
    const connected = await connect()
    if (!connected.supports(STUDIO_EXTENSION_HOST_CAPABILITY))
      throw new Error(copy.studio.extensionCatalogue.thisCopyOfBuildDogDoes)
    return connected
  }
  return {
    async catalogues(refresh = false) {
      return (await (await client()).request('extension.catalogues', refresh ? { refresh: true } : {})).catalogues
    },
    async entry(catalogue, id) {
      try {
        return await (await client()).request('extension.catalogueEntry', { catalogue, id })
      } catch (error) {
        return { ok: false, message: errorMessage(error) }
      }
    },
    async image(catalogue, path, sha256) {
      try {
        const answer = await (await client()).request('extension.catalogueImage', { catalogue, path, sha256 })
        return answer.ok ? `data:${answer.mime};base64,${answer.base64}` : null
      } catch {
        return null
      }
    },
  }
}

/** The window's own Studio's catalogues. */
export const extensionCatalogueApi: ExtensionCatalogueApi = extensionCatalogueApiOver(() => windowStudioClient())
