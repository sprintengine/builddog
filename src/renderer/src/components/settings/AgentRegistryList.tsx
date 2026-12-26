import React, { useCallback, useEffect, useState } from 'react'

import type { RegistryAgent, RegistryAgentsResult } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { agentSettingsApi } from '../../studio/agentSettings'
import { EmptyState, InboxSearchInput, InlineNotice, RowButton, Spinner, RetryButton, SkeletonRows } from '../ui'
import { ExtensionIcon } from '../ui/ExtensionIcon'

// The public registry of agents, where the person adds one: a search and the
// agents. Clicking an agent installs it, and one that cannot be checked opens
// its own page. The last row is for a command of the person's own.

const words = copy.settings.customAgentsSection.registry

export function AgentRegistryList({
  installed,
  installing,
  search: searchFirst = '',
  ended,
  onInstall,
  onCommand,
}: {
  /** The registry's ids of the agents that are here already. */
  installed: ReadonlySet<string>
  /** The registry's id of the agent that is being installed now. */
  installing: string | null
  /** What to search for at first: the agent whose install is under way, when the person comes back to it. */
  search?: string
  /** How many installs have ended. The list is read again after each, since one fails when the list has changed. */
  ended: number
  onInstall: (agent: RegistryAgent) => void
  /** The person has a command of their own, or there is no list to choose from. */
  onCommand: () => void
}): React.JSX.Element {
  const [list, setList] = useState<RegistryAgentsResult | null>(null)
  const [search, setSearch] = useState(searchFirst)

  const read = useCallback(async () => {
    try {
      const next = await agentSettingsApi.customAgentsRegistry()
      // No list and nothing wrong: a policy turned it off, or this BuildDog is too old to have one.
      if (!next.agents && !next.message) onCommand()
      else setList(next)
    } catch (error) {
      setList({ agents: null, message: errorMessage(error) })
    }
    // `onCommand` is only for an answer without a list, and a new one of it is no reason to read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => void read(), [read, ended])

  const typed = search.trim().toLowerCase()
  const shown = (list?.agents ?? []).filter(
    (agent) =>
      !installed.has(agent.id) &&
      [agent.name, agent.id, agent.publisher, agent.description].some((text) => text.toLowerCase().includes(typed)),
  )
  return (
    <>
      <div className="flex px-4 py-3">
        <InboxSearchInput
          value={search}
          onChange={setSearch}
          ariaLabel={words.search}
          placeholder={words.search}
          autoFocus
        />
      </div>
      {list?.message ? (
        <div className="px-4 pb-3">
          <InlineNotice
            tone="error"
            title={words.couldNotBeRead}
            hint={list.message}
            action={<RetryButton onClick={() => void read()} />}
          />
        </div>
      ) : null}
      <ul aria-label={words.agents} aria-busy={!list} className="max-h-96 overflow-y-auto px-2">
        {!list ? (
          <li>
            <SkeletonRows label={words.agents} twoLine />
          </li>
        ) : null}
        {shown.map((agent) => (
          <li key={agent.id}>
            <RowButton
              // The one that is being installed is not dimmed with the others, and a press on it does nothing.
              disabled={installing !== null && installing !== agent.id}
              aria-busy={installing === agent.id || undefined}
              onClick={() =>
                installing ? undefined : agent.installs ? onInstall(agent) : void window.api.openExternal(agent.page!)
              }
            >
              <ExtensionIcon name={agent.name} icon={agent.icon} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-semibold text-[color:var(--text-strong)]">
                  {agent.name}
                </span>
                <span className="block text-meta text-[color:var(--text-muted)]">
                  {agent.installs ? agent.description : words.byHand(agent.description)}
                </span>
              </span>
              {installing === agent.id ? <Spinner className="icon-sm" label={words.installing(agent.name)} /> : null}
            </RowButton>
          </li>
        ))}
        {list?.agents && shown.length === 0 ? (
          <li>
            <EmptyState density="list" title={words.noneFound} />
          </li>
        ) : null}
      </ul>
      <div className="px-2 py-2">
        <RowButton disabled={installing !== null} onClick={onCommand}>
          <span className="text-body">{words.ownCommand}</span>
        </RowButton>
      </div>
    </>
  )
}
