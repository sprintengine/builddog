// The call that work in the testing kit is part of, kept across awaits and
// timers as BuildDog's worker keeps it. A viewer's action runs as that
// viewer, and what the worker set going in it, a timer say, stays that
// viewer's work. Once the action has answered, a call into BuildDog from
// that work is refused, with the error that BuildDog gives. Work that no
// action set going, such as what `activate` starts, runs as the person at
// the machine, as a background extension's own work does.
//
// Node only, as the rest of the testing kit is.

import { AsyncLocalStorage } from 'node:async_hooks'

import type { ExtensionHostRequirement } from './services.js'
import type { SurfaceInvoker } from './surfaces/panel.js'

type Invocation = { invoker: SurfaceInvoker; ended: boolean }

const invocations = new AsyncLocalStorage<Invocation>()

/** Runs one of a viewer's actions as that viewer, and ends it once it has answered. */
export async function runAsViewer<T>(invoker: SurfaceInvoker, run: () => Promise<T>): Promise<T> {
  const invocation: Invocation = { invoker, ended: false }
  try {
    return await invocations.run(invocation, run)
  } finally {
    invocation.ended = true
  }
}

/** An error as the worker receives a refused call into BuildDog: its sentence, with the refusal's code. */
function refusal(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

/** BuildDog's refusal of a call into it from an action that has answered, or null when the work is not such. */
export function endedRefusal(moduleId: string): Error | null {
  if (!invocations.getStore()?.ended) return null
  return refusal(
    'invocation_ended',
    `Extension "${moduleId}" called BuildDog for a call that has already ended, so BuildDog refused it.`,
  )
}

/**
 * BuildDog's refusal of a call that needs something that the viewer whose
 * action set it off does not hold, or null. It is checked after the
 * extension's own approval, as BuildDog checks it.
 */
export function viewerRefusal(
  moduleId: string,
  what: string,
  requirement: ExtensionHostRequirement | undefined,
): Error | null {
  const invoker = invocations.getStore()?.invoker
  const needed = requirement?.invoker ?? null
  if (!invoker || needed === null || invoker.clientId === 'owner') return null
  const label = `"${invoker.deviceName ?? invoker.clientId}"`
  if (needed === 'owner')
    return refusal(
      'not_permitted',
      `"${what}" acts with the sign-in of the person at this machine, so only they can set it off; ${label} cannot.`,
    )
  if (needed === 'terminals')
    return refusal(
      'not_permitted',
      `"${what}" reaches this machine's terminals, so only the person at this machine can set it off; ${label} cannot.`,
    )
  if (invoker.grants.includes(needed)) return null
  return refusal(
    'not_permitted',
    `"${what}" of extension "${moduleId}" needs "${needed}", which ${label} does not hold.`,
  )
}
