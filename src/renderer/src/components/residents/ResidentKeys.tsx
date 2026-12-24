import { useState, type JSX } from 'react'

import type { Resident, ResidentKey } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { residentsApi } from '../../studio/residents'
import { SecretAskBody } from '../panels/agentChat/secretAsk/SecretAskCard'
import { GhostButton } from '../ui'
import { secretSiteHosts } from '../ui/secretInputProps'
import { residentProblem } from './ResidentBrowser'

const words = copy.residents

// The keys for web APIs that an agent is given. Its desktop keeps them and
// asks for them itself, so what is typed here goes from this window to that
// desktop and never into the agents' container.

/** A card at the foot of the chat for each key that the agent waits for. */
export function ResidentKeyCards({
  desktop,
  resident,
  name,
  keys,
}: {
  desktop: EnvironmentTarget
  resident: string
  name: string
  keys: readonly ResidentKey[] | undefined
}): JSX.Element[] {
  const answered = (work: Promise<unknown>) =>
    work.then(
      () => ({ ok: true as const }),
      (error: unknown) => ({ ok: false as const, message: error instanceof Error ? error.message : String(error) }),
    )
  return (keys ?? [])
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
    ))
}

/** The keys that an agent holds, on the page where it is changed, each with the way to take it back. */
export function ResidentHeldKeys({
  desktop,
  resident,
}: {
  desktop: EnvironmentTarget
  resident: Resident
}): JSX.Element | null {
  const [removing, setRemoving] = useState<string | null>(null)
  const held = (resident.keys ?? []).filter((key) => key.state === 'saved')
  if (held.length === 0) return null
  const remove = async (key: ResidentKey): Promise<void> => {
    setRemoving(key.name)
    await residentsApi
      .forgetKey(desktop, resident.id, key.name)
      .catch((error: unknown) => residentProblem(words.couldNotRemove(key.title), error))
    setRemoving(null)
  }
  return (
    <ul aria-label={words.keys} className="flex flex-col gap-1">
      {held.map((key) => (
        <li key={key.name} className="flex items-center gap-2">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body text-[color:var(--text-strong)]">{key.title}</span>
            <span className="block truncate text-meta text-[color:var(--text-muted)]">
              {secretSiteHosts(key.sites).join(', ')}
            </span>
          </span>
          <GhostButton
            size="sm"
            aria-label={words.removeNamed(key.title)}
            disabled={removing !== null}
            onClick={() => void remove(key)}
          >
            {words.remove}
          </GhostButton>
        </li>
      ))}
    </ul>
  )
}
