import React from 'react'

import { conversationProviderForCli } from '../../../../../shared/conversation-harness'
import type { AgentCliCatalogOption } from '../newWorkspace/cliRuntimeOptions'
import type { ChatProviderSource } from '../../panels/agentChat/chatServices'
import { windowChatServices } from '../../panels/agentChat/windowChat'
import { rememberModels, savedModels } from './newChatMachineCache'

// The models a New chat offers for a CLI whose agent names its own (an ACP
// agent, whose provider declares `capabilities.models`): what the agent said,
// as a chat's own picker offers them, never the CLI's terminal catalog. Its
// ids are not ones the agent takes over ACP (Cursor's `--list-models`), so a
// pick from it failed the chat's first start.

/** Per CLI: the agent's own list, or null while it has not said. Absent for a CLI whose models are its catalog. */
export type AgentReportedModels = Record<string, Array<{ id: string; label?: string }> | null>

/**
 * A chat CLI's row with its agent's own models in place of its catalog: none
 * but the CLI's default row until the agent has said. Any other CLI's row as
 * it is.
 */
export function withAgentReportedModels(
  options: readonly AgentCliCatalogOption[],
  reported: AgentReportedModels,
): AgentCliCatalogOption[] {
  return options.map((option) => {
    if (!(option.value in reported)) return option
    const models = reported[option.value] ?? []
    return {
      ...option,
      modelSelection: {
        options: models.map((model) => ({
          id: model.id,
          ...(model.label ? { label: model.label } : {}),
          origin: 'discovered' as const,
        })),
        allowCustomId: false,
      },
    }
  })
}

/**
 * Whether a model a New chat would start a chat on is one its agent takes: any
 * model for a CLI whose models are its catalog, and for an agent that names
 * its own, one of those (a remembered terminal pick is not).
 */
export function agentTakesModel(reported: AgentReportedModels, cli: string, model: string | undefined): boolean {
  if (model === undefined || !(cli in reported)) return true
  return (reported[cli] ?? []).some((entry) => entry.id === model)
}

/** What a provider list and model ask go to: this window's Studio, or another machine's. */
export type AgentModelSource = Pick<ChatProviderSource, 'list' | 'models'>

/**
 * Where New chat would start the chat: the machine (`key` names it, and
 * `source` asks it) and the folder there, which an agent's list can follow
 * (OpenCode reads the project's configuration). No folder asks in a scratch
 * one over there.
 */
export type AgentModelScope = { key: string; source: () => AgentModelSource; cwd?: string }

const windowProviders = (): AgentModelSource => windowChatServices().providers

/** This window's own machine, in `cwd` where one is chosen. */
export function localAgentModelScope(cwd?: string | null): AgentModelScope {
  return { key: 'local', source: windowProviders, ...(cwd ? { cwd } : {}) }
}

const LOCAL_SCOPE = localAgentModelScope()

/**
 * Asks, while `active`, which chat CLIs' agents name their own models on the
 * scope's machine, and asks each of those agents for its list in the scope's
 * folder (a bare session of its own where it has not said; that machine's
 * Studio keeps the answer). Asked again when the machine or folder changes.
 * Until it answers, an agent's row offers what it named there last time, or
 * its default alone where it has never named any there.
 */
export function useAgentReportedModels(
  options: readonly AgentCliCatalogOption[],
  active: boolean,
  scope: AgentModelScope = LOCAL_SCOPE,
): AgentReportedModels {
  const scopeKey = `${scope.key}\u0000${scope.cwd ?? ''}`
  const [held, setHeld] = React.useState<{ scope: string; reported: AgentReportedModels }>(() => ({
    scope: scopeKey,
    reported: savedModels(scopeKey) ?? {},
  }))
  // Whether an agent has answered since the panel opened, so that what it
  // said is kept for the next one, and what was kept is not written back.
  const heard = React.useRef(false)
  const clis = options.map((option) => option.value).join('\u0000')
  const scopeRef = React.useRef(scope)
  scopeRef.current = scope
  React.useEffect(() => {
    // Another machine or folder: what was said for the last is not this one's.
    setHeld((current) =>
      current.scope === scopeKey ? current : { scope: scopeKey, reported: unsaid(scopeKey, current.reported) },
    )
    if (!active || !clis) return
    let alive = true
    const { source, cwd } = scopeRef.current
    const providers = source()
    const tell = (update: (reported: AgentReportedModels) => AgentReportedModels) => {
      heard.current = true
      setHeld((current) =>
        current.scope === scopeKey ? { scope: scopeKey, reported: update(current.reported) } : current,
      )
    }
    void (async () => {
      const listed = await providers.list().catch(() => null)
      if (!alive || !listed?.ok) return
      const agentNamed = clis.split('\u0000').flatMap((cli) => {
        const providerId = conversationProviderForCli(cli)
        const provider = listed.providers.find((entry) => entry.id === providerId)
        return provider && Array.isArray(provider.capabilities?.models) ? [{ cli, providerId: provider.id }] : []
      })
      // The agents that name their own models there now: one that named a
      // list last time keeps it until it says again, and one that no longer
      // names any offers its CLI's catalog.
      tell((current) => Object.fromEntries(agentNamed.map(({ cli }) => [cli, current[cli] ?? null])))
      if (!agentNamed.length) return
      await Promise.all(
        agentNamed.map(async ({ cli, providerId }) => {
          const answer = await providers.models({ providerId, probe: true, ...(cwd ? { cwd } : {}) }).catch(() => null)
          if (!alive || !answer?.ok) return
          const models = answer.models
            .filter((model) => model.id !== 'default')
            .map((model) => ({ id: model.id, ...(model.displayName ? { label: model.displayName } : {}) }))
          tell((current) => ({ ...current, [cli]: models }))
        }),
      )
    })()
    return () => {
      alive = false
    }
  }, [active, clis, scopeKey])
  React.useEffect(() => {
    if (heard.current) rememberModels(held.scope, held.reported)
  }, [held])
  return held.scope === scopeKey ? held.reported : unsaid(scopeKey, held.reported)
}

/** What a scope offers before its agents answer: what they named there last time, else nothing yet. */
function unsaid(scopeKey: string, before: AgentReportedModels): AgentReportedModels {
  return savedModels(scopeKey) ?? Object.fromEntries(Object.keys(before).map((cli) => [cli, null]))
}
