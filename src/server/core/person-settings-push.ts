import { errorMessage } from '../../shared/errors'
import { randomUUID } from 'node:crypto'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { PersonSettings } from '../../../packages/studio-protocol/src/public'
import {
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_CHAT_STORES_CAPABILITY,
} from '../../../packages/studio-protocol/src/handshake'

// The desktop's server hands the person's settings to each server that it
// owns: each WSL distribution, each SSH machine and each chat container
// (`shared/person-settings.ts` lists them). Each one is told when it connects,
// on this desktop's owner connection to it, and again whenever one of the
// settings changes while it stays connected. What was last sent to each is
// remembered, so a change elsewhere in the same stores sends nothing. A push
// that failed is sent again with the next change, or when the server connects
// again. Paired desktops are never told: each is the person's other computer.
//
// One more thing travels the other way. A chat's "Always resume at reset" is
// answered by the chat's own server, which turns its own switch on. The
// desktop's switch is the person's one switch, so when a server that this
// desktop told "off" says that somebody turned its switch on there
// (`turnedOnHere`), this desktop turns its own on, and the next push carries it
// to every server. A switch that is on because another desktop handed it over
// is nobody's new choice, and is not read back: that desktop may only have been
// asleep since the switch was turned off here. Nor is anything read back while
// a push to that server is under way.

export type PersonSettingsPushDeps = {
  /** The person's settings as this desktop holds them now, for the server at a route. */
  settingsFor(route: string): PersonSettings
  /** Hear each change to the stores the settings are read from. Returns the unsubscriber. */
  onChanged(listener: () => void): () => void
  /** Settles once every store that the settings are read from has been read, so a default is never sent for a choice. */
  ready?: Promise<unknown>
  /** This desktop's own usage-limit resume switch. */
  autoResume: { get(): boolean; turnOn(): void }
  log?(message: string): void
}

export type PersonSettingsPush = {
  /** A server that this desktop owns has connected, on this owner client of it. */
  follow(route: string, owner: StudioClient): void
  dispose(): void
}

type Followed = {
  owner: StudioClient
  /** What was last sent, as text, or null when nothing has gone or the last push failed. */
  sent: string | null
  /** The usage-limit switch that was last sent, or null before the first push. */
  sentAutoResume: boolean | null
  inFlight: number
  stop(): void
}

export function createPersonSettingsPush(deps: PersonSettingsPushDeps): PersonSettingsPush {
  const followed = new Map<string, Followed>()
  const ready = deps.ready ?? Promise.resolve()
  let disposed = false

  async function push(route: string, entry: Followed): Promise<void> {
    await ready.catch(() => undefined)
    if (disposed || followed.get(route) !== entry || entry.owner.state === 'closed') return
    if (!entry.owner.supports(STUDIO_AGENT_SETTINGS_CAPABILITY)) return
    let settings: PersonSettings
    try {
      settings = deps.settingsFor(route)
    } catch (error) {
      deps.log?.(`The settings for ${route} could not be read: ${errorMessage(error)}`)
      return
    }
    const text = JSON.stringify(settings)
    if (text === entry.sent) return
    entry.sent = text
    entry.sentAutoResume = settings.usageLimitAutoResume
    entry.inFlight += 1
    try {
      await entry.owner.request('personSettings.apply', { commandId: randomUUID(), settings })
    } catch (error) {
      // Sent again with the next change, unless a newer push has gone since.
      if (entry.sent === text) entry.sent = null
      deps.log?.(`The settings were not handed to ${route}: ${errorMessage(error)}`)
    } finally {
      entry.inFlight -= 1
    }
  }

  const stopListening = deps.onChanged(() => {
    for (const [route, entry] of followed) void push(route, entry)
  })

  return {
    follow(route, owner) {
      if (disposed) return
      followed.get(route)?.stop()
      let unsubscribe: (() => void) | null = null
      const entry: Followed = {
        owner,
        sent: null,
        sentAutoResume: null,
        inFlight: 0,
        stop: () => {
          unsubscribe?.()
          unsubscribe = null
          if (followed.get(route) === entry) followed.delete(route)
        },
      }
      followed.set(route, entry)
      if (owner.supports(STUDIO_CHAT_STORES_CAPABILITY))
        unsubscribe = owner.subscribe(
          'usageLimitResumes.changed',
          {},
          {
            onPayload: (state) => {
              if (
                state.turnedOnHere &&
                entry.sentAutoResume === false &&
                entry.inFlight === 0 &&
                followed.get(route) === entry &&
                !deps.autoResume.get()
              )
                deps.autoResume.turnOn()
            },
          },
        )
      owner.closed.then(entry.stop, entry.stop)
      void push(route, entry)
    },
    dispose() {
      disposed = true
      stopListening()
      for (const entry of [...followed.values()]) entry.stop()
    },
  }
}
