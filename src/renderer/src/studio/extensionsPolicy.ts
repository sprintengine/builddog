import type { StudioCatalogueListing, StudioCatalogueView } from '../../../../packages/studio-protocol/src/public'
import {
  extensionInstallRefusal,
  extensionRefusalWords,
  type ExtensionInstall,
} from '../../../shared/policy/extension-refusal'
import type { WindowManagedPolicy } from './managedPolicy'

// What a machine's managed policy says about installing extensions there
// (docs/managed-policy.md, `limits.extensions`). That machine refuses the
// install as well, so a window asks this only to say so before a press.

/** Why the machine refuses an install, in words that name the organisation, or null when it does not. */
export function extensionInstallRefusalOf(
  managed: WindowManagedPolicy | null,
  install: ExtensionInstall,
): string | null {
  const refusal = managed ? extensionInstallRefusal(managed.policy, install) : null
  return refusal ? extensionRefusalWords(refusal, managed!.organization) : null
}

/** The same for a listing in a catalogue. One that the person added counts as installing from anywhere else. */
export function listingRefusalOf(
  managed: WindowManagedPolicy | null,
  catalogue: StudioCatalogueView['kind'],
  listing: Pick<StudioCatalogueListing, 'id' | 'publisher' | 'tier'>,
): string | null {
  return extensionInstallRefusalOf(managed, {
    origin: catalogue === 'added' ? 'folder' : 'catalogue',
    id: listing.id,
    publisher: listing.publisher,
    worker: listing.tier === 'worker',
  })
}
