import { useSyncExternalStore } from 'react'

import type { StudioWelcomeFrame } from '../../../../packages/studio-protocol/src/public'
import { policySetting, settingUnderPolicy } from '../../../shared/policy/policy-limits'
import type { ManagedPolicy, PolicySettingKey } from '../../../shared/policy/policy-schema'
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
    ? {
        policy: checked.policy,
        organization: welcome.policy.organization,
        supportUrl: welcome.policy.supportUrl ?? null,
      }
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

/** A setting with the policy applied: the value to use, and the organisation that locks it, if one does. */
export type PolicedSetting = { value: boolean; lockedBy: string | null }

/**
 * A setting's value under the policy of this window's Studio. A locked value
 * wins over the person's. An unlocked value is only the default, for a person
 * who has not chosen. A stored value that differs from the app's default is
 * always a choice. One that equals it is a choice only when `chosen` says so,
 * because builds from before that was recorded stored the default for everyone.
 */
export function policedSetting(
  managed: WindowManagedPolicy | null,
  key: PolicySettingKey,
  stored: boolean,
  appDefault: boolean,
  chosen: boolean,
): PolicedSetting {
  const policy = managed?.policy ?? null
  const setting = policySetting(policy, key)
  return {
    value: settingUnderPolicy(policy, key, chosen || stored !== appDefault ? stored : undefined, appDefault),
    lockedBy: setting?.locked ? managed!.organization : null,
  }
}
