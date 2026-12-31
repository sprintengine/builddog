import { copy } from '../copy'
import { policyExtensionRefusal, type PolicyExtensionOrigin, type PolicyExtensionRefusal } from './policy-limits'
import type { ManagedPolicy } from './policy-schema'

// Why a managed policy refuses to install an extension, for the server that
// refuses it and for the window that says so before anyone presses Install.

/** An install as far as it is known before its files are read. */
export type ExtensionInstall = {
  origin: PolicyExtensionOrigin
  /** The extension's install key, when it is known (a catalogue install). */
  id?: string
  publisher?: string | null
  /** Whether it runs code of its own, when that is known. */
  worker?: boolean
}

/**
 * Why the policy refuses an install, or null when it may start. An install
 * whose id is not known yet is not held to the allow list here. It is held to
 * it once its manifest is read, when the extension is planned, and it does not
 * load if the list leaves it out.
 */
export function extensionInstallRefusal(
  policy: ManagedPolicy | null,
  install: ExtensionInstall,
): PolicyExtensionRefusal | null {
  const extensions = policy?.limits?.extensions
  const judged: ManagedPolicy | null =
    policy && install.id === undefined && extensions?.allow
      ? { ...policy, limits: { ...policy.limits, extensions: { ...extensions, allow: undefined } } }
      : policy
  return policyExtensionRefusal(judged, {
    id: install.id ?? '',
    publisher: install.publisher ?? null,
    origin: install.origin,
    worker: install.worker === true,
  })
}

/** A refusal in the words that a person reads. */
export function extensionRefusalWords(refusal: PolicyExtensionRefusal, organization: string): string {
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
