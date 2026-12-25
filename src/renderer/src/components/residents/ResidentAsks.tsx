import { useState, type JSX } from 'react'

import type { Resident } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { residentsApi } from '../../studio/residents'
import { SecretAskBody } from '../panels/agentChat/secretAsk/SecretAskCard'
import { GhostButton } from '../ui'
import { secretSiteHosts } from '../ui/secretInputProps'
import { residentProblem } from './ResidentBrowser'

const words = copy.residents

// What an agent asks the person for that its desktop holds: a key for a web
// API, and a yes to write to a chat that has full access. The answer goes from
// this window to that desktop, and never through the agents' container, so
// nothing in there can give it.

const answered = (work: Promise<unknown>) =>
  work.then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, message: errorMessage(error) }),
  )

/** A card at the foot of the chat for each key and each yes that the agent waits for. */
export function ResidentAskCards({
  desktop,
  resident,
  name,
  keys,
  chats,
}: {
  desktop: EnvironmentTarget
  resident: string
  name: string
  keys: Resident['keys']
  chats: Resident['chats']
}): JSX.Element {
  return (
    <>
      {(keys ?? [])
        .filter((key) => key.state === 'waiting')
        .map(({ sites, ...key }) => (
          <SecretAskBody
            key={key.name}
            ask={{
              ...key,
              use: { kind: 'site', sites },
              fields: [{ name: 'value', label: key.title, hidden: true, optional: false }],
            }}
            line={words.keyKept(name, secretSiteHosts(sites))}
            canAnswer
            onSave={(values) => answered(residentsApi.saveKey(desktop, resident, key.name, values.value ?? ''))}
            onDismiss={() => answered(residentsApi.forgetKey(desktop, resident, key.name))}
          />
        ))}
      {(chats ?? [])
        .filter((leave) => leave.state === 'waiting')
        .map(({ chat, title, machine, ownSettings }) => (
          <SecretAskBody
            key={chat}
            // Nothing to type: only the yes or the no.
            ask={{
              name: chat,
              title: words.mayWrite(name, title, machine),
              reason: words.mayWriteWhat(name, ownSettings === true),
              state: 'waiting',
              use: { kind: 'site', sites: [] },
              fields: [],
            }}
            line={words.mayWriteUntil(name)}
            answers={{ save: words.allow, decline: words.dontAllow }}
            canAnswer
            onSave={() => answered(residentsApi.allowChat(desktop, resident, chat))}
            onDismiss={() => answered(residentsApi.forbidChat(desktop, resident, chat))}
          />
        ))}
    </>
  )
}

/** What an agent was given, on the page where it is changed, each with the way to take it back. */
export function ResidentHeld({
  desktop,
  resident,
}: {
  desktop: EnvironmentTarget
  resident: Resident
}): JSX.Element | null {
  const [removing, setRemoving] = useState(false)
  const rows = (list: string, held: { id: string; title: string; about: string; remove: () => Promise<unknown> }[]) =>
    held.length === 0 ? null : (
      <ul aria-label={list} className="flex flex-col gap-1">
        {held.map(({ id, title, about, remove }) => (
          <li key={id} className="flex items-center gap-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-body text-[color:var(--text-strong)]">{title}</span>
              <span className="block truncate text-meta text-[color:var(--text-muted)]">{about}</span>
            </span>
            <GhostButton
              size="sm"
              aria-label={words.removeNamed(title)}
              disabled={removing}
              onClick={() => {
                setRemoving(true)
                void remove()
                  .catch((error: unknown) => residentProblem(words.couldNotRemove(title), error))
                  .then(() => setRemoving(false))
              }}
            >
              {words.remove}
            </GhostButton>
          </li>
        ))}
      </ul>
    )
  const keys = (resident.keys ?? []).filter((key) => key.state === 'saved')
  const chats = (resident.chats ?? []).filter((leave) => leave.state === 'allowed')
  if (keys.length + chats.length === 0) return null
  return (
    <>
      {rows(
        words.keys,
        keys.map((key) => ({
          id: key.name,
          title: key.title,
          about: secretSiteHosts(key.sites).join(', '),
          remove: () => residentsApi.forgetKey(desktop, resident.id, key.name),
        })),
      )}
      {rows(
        words.chats,
        chats.map(({ chat, title, machine, ownSettings }) => ({
          id: chat,
          title: title ?? words.aChat,
          about: words.mayBeWrittenTo(machine, ownSettings === true),
          remove: () => residentsApi.forbidChat(desktop, resident.id, chat),
        })),
      )}
    </>
  )
}
