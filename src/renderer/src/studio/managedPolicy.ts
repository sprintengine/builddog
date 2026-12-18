import { useSyncExternalStore } from 'react'

import type { StudioWelcomeFrame } from '../../../../packages/studio-protocol/src/public'
import type { ManagedPolicy } from '../../../shared/policy/policy-schema'
import { validateManagedPolicy } from '../../../shared/policy/policy-validate'
import { watchWindowStudioWelcome, windowStudioWelcome } from './windowStudioClient'

// The managed policy of the machine whose Studio this window belongs to, as
// that Studio's welcome says (docs/managed-policy.md). A window uses it to
// lock a setting and to leave out what the policy switches off. The Studio
// refuses those calls itself, so this only decides what the window shows.
//
// A chat on another machine is held to that machine's policy, which its own
// Studio enforces. What a window draws for it comes from that Studio's
// welcome, through `welcomeManagedPolicy`.

/** A Studio's policy, with the organisation that manages it. */
export type WindowManagedPolicy = { policy: ManagedPolicy; organization: string; supportUrl: string | null }

const read = new WeakMap<object, WindowManagedPolicy | null>()

/** The policy that a welcome carries, or null for a Studio on an unmanaged machine. */
export function welcomeManagedPolicy(welcome: StudioWelcomeFrame | null | undefined): WindowManagedPolicy | null {
  if (!welcome?.policy) return null
  const cached = read.get(welcome)
  if (cached !== undefined) return cached
  const checked = validateManagedPolicy(welcome.policy.document)
  // A document that this window cannot read is shown as no policy. The
  // Studio still holds every call to it.
  const answer = checked.ok
    ? { policy: checked.policy, organization: welcome.policy.organization, supportUrl: welcome.policy.supportUrl ?? null }
    : null
  read.set(welcome, answer)
  return answer
}

/** The policy of this window's own Studio. */
export function windowManagedPolicy(api: object = window.api): WindowManagedPolicy | null {
  return welcomeManagedPolicy(windowStudioWelcome(api))
}

/** The policy of this window's own Studio, kept current as its welcome changes. */
export function useManagedPolicy(api: object = window.api): WindowManagedPolicy | null {
  return useSyncExternalStore(
    (listener) => watchWindowStudioWelcome(api, listener),
    () => windowManagedPolicy(api),
  )
}
