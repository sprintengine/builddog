import { LOCAL_EXTENSION_PUBLISHER } from '../../../packages/extension-sdk/src/extension-manifest'
import type { InstalledModule } from '../../main/modules/user-module-registry'
import {
  policyAllows,
  policyExtensionRefusal,
  type PolicyExtensionOrigin,
  type PolicyExtensionRefusal,
} from '../../shared/policy/policy-limits'
import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { copy } from '../../shared/copy'
import { inBuilddogContainer } from '../platform/agent-config-dirs'
import { machinePolicy, policyWasDelivered } from '../policy/machine-policy'
import {
  COMMUNITY_CATALOGUE,
  OFFICIAL_CATALOGUE,
  readInstallRecordsSync,
  type ExtensionInstallRecord,
} from './catalogue/catalogue-files'

// The extensions that this machine's managed policy allows
// (docs/managed-policy.md, `limits.extensions`).
//
// It is asked in two places. An extension that is already installed and that
// the policy does not allow has a standing that says so (`policyBlocked`), so
// its panels, its content and what it hands agents are all held back, and it
// is passed to the kernel as ineligible, with the reason `policy_blocked`, so
// nothing of it loads (`planInstalledExtensions`).
// An install that the policy does not allow is refused before anything is
// copied (`policyInstallRefusal`), whichever client asked for it: a window,
// a paired desktop, the phone or an agent.
//
// A container that BuildDog made has its extensions from the desktop, which
// judges each one by its own id and origin and carries none that the policy
// blocks (container-extensions.ts). In the container every one is a folder
// install under `local`, so the allow list and `catalogueOnly` cannot be
// judged there again. What a carried one hands agents is given to the agents
// in that container (`agents-only`). An agent there could give itself the same
// by writing the CLI's own files. Its panels and its worker stay blocked,
// because an agent in the container could put a panel there that the person's
// own window would draw.

/**
 * How an installed extension came to be here, as the policy tells them apart.
 * Only the official and community catalogues count as the catalogue. An
 * added catalogue is a repository that the person chose, so under
 * `catalogueOnly` it counts as installing from anywhere else.
 */
export function installedOrigin(
  installed: Pick<InstalledModule, 'key' | 'development'>,
  records: Record<string, ExtensionInstallRecord>,
): PolicyExtensionOrigin {
  if (installed.development) return 'development'
  const origin = records[installed.key]?.origin
  if (
    origin?.kind === 'catalogue' &&
    (origin.catalogue === OFFICIAL_CATALOGUE || origin.catalogue === COMMUNITY_CATALOGUE)
  )
    return 'catalogue'
  return 'folder'
}

/** Why the policy does not allow an installed extension to run, or null when it may. */
export function installedExtensionRefusal(
  installed: Pick<InstalledModule, 'key' | 'publisher' | 'development' | 'extension'>,
  records: Record<string, ExtensionInstallRecord>,
  policy: ManagedPolicy | null = machinePolicy(),
): PolicyExtensionRefusal | null {
  if (!policy) return null
  return policyExtensionRefusal(policy, {
    id: installed.key,
    publisher: installed.publisher,
    origin: installedOrigin(installed, records),
    worker: installed.extension.tier === 'worker',
  })
}

/** Whether a refusal is about an id or an origin that only the desktop of this container knows. */
function onlyTheDesktopKnows(refusal: PolicyExtensionRefusal): boolean {
  return (
    (refusal === 'not-allowed' || refusal === 'not-from-catalogue') &&
    policyWasDelivered() &&
    inBuilddogContainer(process.env)
  )
}

/** What the policy holds back of an installed extension: all of it, all but what it hands agents, or nothing. */
export function installedExtensionBlock(
  installed: Pick<InstalledModule, 'key' | 'publisher' | 'development' | 'extension'>,
  records: Record<string, ExtensionInstallRecord>,
): 'all' | 'agents-only' | null {
  const refusal = installedExtensionRefusal(installed, records)
  if (!refusal) return null
  const carried = installed.publisher === LOCAL_EXTENSION_PUBLISHER && !installed.development
  return carried && onlyTheDesktopKnows(refusal) ? 'agents-only' : 'all'
}

/** The test that `planInstalledExtensions` asks, over the install records in a data folder. */
export function policyBlocksInstalled(dataDir: string): (installed: InstalledModule) => boolean {
  return (installed) => {
    const policy = machinePolicy()
    if (!policy) return false
    return installedExtensionRefusal(installed, readInstallRecordsSync(dataDir), policy) !== null
  }
}

/**
 * Why an install is refused before it starts, in words for the person, or
 * null when it may go ahead. `id` is the extension's install key when it is
 * known before the files are read (a catalogue install), and `worker` whether
 * it runs code of its own, when that is known. `uploaded` says that its files
 * were sent to this server, which is how a desktop carries one into a container.
 */
export function policyInstallRefusal(
  install: {
    origin: PolicyExtensionOrigin
    id?: string
    publisher?: string | null
    worker?: boolean
    uploaded?: boolean
  },
  policy: ManagedPolicy | null = machinePolicy(),
): string | null {
  if (!policy) return null
  const words = copy.server.extensions.policy
  if (!policyAllows(policy, 'extensions')) return words.extensionsOff(policy.organization)
  // An install whose id is not known yet is not held to the allow list here.
  // It is held to it once its manifest is read, when the extension is
  // planned, and it does not load if the list leaves it out.
  const extensions = policy.limits?.extensions
  const judged: ManagedPolicy =
    install.id === undefined && extensions?.allow
      ? { ...policy, limits: { ...policy.limits, extensions: { ...extensions, allow: undefined } } }
      : policy
  const refusal = policyExtensionRefusal(judged, {
    id: install.id ?? '',
    publisher: install.publisher ?? null,
    origin: install.origin,
    worker: install.worker === true,
  })
  if (!refusal || (install.uploaded && onlyTheDesktopKnows(refusal))) return null
  return refusalWords(refusal, policy.organization)
}

/** A refusal in the words that a person reads. */
export function refusalWords(refusal: PolicyExtensionRefusal, organization: string): string {
  const words = copy.server.extensions.policy
  switch (refusal) {
    case 'extensions-off':
      return words.extensionsOff(organization)
    case 'not-allowed':
      return words.notAllowed(organization)
    case 'not-from-catalogue':
      return words.catalogueOnly(organization)
    case 'development':
      return words.noDevelopment(organization)
    case 'worker':
      return words.noWorkers(organization)
  }
}
