import type { CapabilityManifest } from '../../shared/modules/manifest'

/**
 * The permissions a module holds now. An extension holds what its approval
 * grants at this moment, which can be narrower than what its manifest asks
 * for (an approval narrowed since it loaded), and nothing once it is not
 * approved or not loaded. BuildDog's own modules hold what their manifests
 * say. `grant` is the kernel's `extensionGrant`, or null before the kernel
 * exists.
 */
export function modulePermissionsNow(
  manifest: CapabilityManifest | undefined,
  grant: ((moduleId: string) => readonly string[] | null) | null,
): readonly string[] | undefined {
  if (!manifest) return undefined
  if (manifest.source !== 'third-party') return manifest.permissions
  return grant?.(manifest.id) ?? []
}
