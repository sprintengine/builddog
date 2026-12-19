import type {
  CapabilityManifest,
  ModuleEnablementOverrides,
  ModuleResolution,
  ModuleResolutionError,
  ModuleResolutionErrorCode,
} from './manifest'
import { copy } from '../copy'

export type ModuleResolutionOptions = {
  /**
   * Modules that cannot load regardless of enablement, keyed by id to the reason
   * (e.g. an unapproved or invalid-signature extension). Computed outside
   * this pure function (signature verification + trust store live in main); the
   * resolver just excludes them and cascades the effect to their dependents.
   */
  ineligible?: Record<string, ModuleResolutionErrorCode>
  /** The organisation whose managed policy blocks a module, named in the reason that it gives. */
  organization?: string
}

// Pure function: given the installed module manifests and the user's enablement
// overrides, decide which modules load, in what order, and why any are blocked.
//
// No I/O, no globals — the main/preload/renderer hosts and the eventual chooser
// UI all share this so "what's enabled" is computed identically everywhere.
export function resolveModuleEnablement(
  manifests: CapabilityManifest[],
  overrides: ModuleEnablementOverrides = {},
  options: ModuleResolutionOptions = {},
): ModuleResolution {
  const errors: ModuleResolutionError[] = []
  const ineligible = options.ineligible ?? {}

  // 1. Index by id; first definition of an id wins.
  const byId = new Map<string, CapabilityManifest>()
  for (const manifest of manifests) {
    if (byId.has(manifest.id)) {
      errors.push({
        id: manifest.id,
        code: 'duplicate_id',
        message: copy.shared.modules.resolve.duplicateModuleIdIgnoringThe(manifest.id),
      })
      continue
    }
    byId.set(manifest.id, manifest)
  }

  // 2. Desired enabled set from core flag / default / override.
  const desired = new Set<string>()
  for (const manifest of byId.values()) {
    const enabled = manifest.core ? true : (overrides[manifest.id] ?? manifest.defaultEnabled)
    if (enabled) desired.add(manifest.id)
  }

  // 3. Drop conflicting modules deterministically (sorted by id; later loser).
  const accepted = new Set<string>()
  for (const id of [...desired].sort()) {
    const manifest = byId.get(id)!
    const conflict = (manifest.conflictsWith ?? []).find((other) => accepted.has(other))
    if (conflict) {
      errors.push({
        id,
        code: 'conflict',
        message: copy.shared.modules.resolve.extensionConflictsWithEnabled(id, conflict),
      })
      continue
    }
    accepted.add(id)
  }

  // 3b. Drop modules the caller marked ineligible (unapproved, invalid-signature
  //     or host-API-incompatible third-party). Done before dependency
  //     validation so a dependent of an ineligible module cascades to
  //     disabled_dependency below.
  for (const id of [...accepted]) {
    const reason = ineligible[id]
    if (!reason) continue
    errors.push({ id, code: reason, message: ineligibleMessage(byId.get(id)!, reason, options.organization) })
    accepted.delete(id)
  }

  // 4. Dependency validation with cascading exclusion. Excluding a module can
  //    break a dependent, so iterate to a fixpoint.
  let changed = true
  while (changed) {
    changed = false
    for (const id of [...accepted]) {
      const manifest = byId.get(id)!
      for (const dep of manifest.dependsOn ?? []) {
        if (!byId.has(dep)) {
          errors.push({
            id,
            code: 'missing_dependency',
            message: copy.shared.modules.resolve.requiresWhichIsNotInstalled(id, dep),
          })
          accepted.delete(id)
          changed = true
          break
        }
        if (!accepted.has(dep)) {
          errors.push({
            id,
            code: 'disabled_dependency',
            message: copy.shared.modules.resolve.requiresWhichIsNotEnabled(id, dep),
          })
          accepted.delete(id)
          changed = true
          break
        }
      }
    }
  }

  // 5. Topological order (dependencies first). Detect cycles defensively.
  const order: string[] = []
  const visiting = new Set<string>()
  const visited = new Set<string>()
  let cycleDetected = false

  const visit = (id: string): void => {
    if (visited.has(id)) return
    if (visiting.has(id)) {
      cycleDetected = true
      return
    }
    visiting.add(id)
    for (const dep of byId.get(id)!.dependsOn ?? []) {
      if (accepted.has(dep)) visit(dep)
    }
    visiting.delete(id)
    visited.add(id)
    order.push(id)
  }
  for (const id of [...accepted].sort()) visit(id)

  if (cycleDetected) {
    errors.push({
      id: '',
      code: 'dependency_cycle',
      message: copy.shared.modules.resolve.dependencyCycleDetectedAmongEnabled,
    })
  }

  const erroredIds = new Set(errors.map((error) => error.id).filter((id) => id.length > 0))
  const disabled = [...byId.keys()].filter((id) => !accepted.has(id) && !erroredIds.has(id)).sort()

  return {
    order: order.filter((id) => accepted.has(id)),
    disabled,
    errors,
  }
}

// Each reason says what the user can do about it: approving fixes an
// unapproved extension, nothing the user does fixes a tampered one, and one
// that the managed policy blocks is a question for the organisation's IT.
function ineligibleMessage(
  manifest: CapabilityManifest,
  reason: ModuleResolutionErrorCode,
  organization: string | undefined,
): string {
  const id = manifest.id
  switch (reason) {
    case 'invalid_signature':
      return copy.shared.modules.resolve.extensionHasAnInvalidSignature(id)
    case 'policy_blocked':
      return copy.shared.modules.resolve.extensionBlockedByPolicy(id, organization ?? null)
    default:
      return copy.shared.modules.resolve.extensionWaitsForYourApproval(id)
  }
}
