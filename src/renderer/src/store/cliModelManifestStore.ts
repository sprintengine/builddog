// The model manifest this window merges into every model picker
// (src/shared/cli-model-manifest.ts): the copy the build shipped until the
// Studio hands a newer one over with a discovery answer, and only ever a newer
// one after that. Not persisted: the Studio keeps the saved copy.
import { create } from 'zustand'

import {
  BUNDLED_CLI_MODEL_MANIFEST,
  newerCliModelManifest,
  type CliModelManifest,
} from '../../../shared/cli-model-manifest'

type CliModelManifestState = { manifest: CliModelManifest }

export const useCliModelManifestStore = create<CliModelManifestState>(() => ({
  manifest: BUNDLED_CLI_MODEL_MANIFEST,
}))

/** Take a copy the Studio sent, when it is newer than the one held. */
export function takeCliModelManifest(manifest: CliModelManifest | null | undefined): void {
  if (!manifest || typeof manifest.updatedAt !== 'string' || !manifest.clis) return
  const held = useCliModelManifestStore.getState().manifest
  const next = newerCliModelManifest(held, manifest)
  if (next && next !== held) useCliModelManifestStore.setState({ manifest: next })
}

export function getCliModelManifest(): CliModelManifest {
  return useCliModelManifestStore.getState().manifest
}

export function useCliModelManifest(): CliModelManifest {
  return useCliModelManifestStore((state) => state.manifest)
}
