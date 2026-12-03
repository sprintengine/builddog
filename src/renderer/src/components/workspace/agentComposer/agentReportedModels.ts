import React from 'react'

import { conversationProviderForCli } from '../../../../../shared/conversation-harness'
import type { AgentCliCatalogOption } from '../newWorkspace/cliRuntimeOptions'
import type { ChatProviderSource } from '../../panels/agentChat/chatServices'
import { windowChatServices } from '../../panels/agentChat/windowChat'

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

const windowProviders = (): ChatProviderSource => windowChatServices().providers

/**
 * Asks, once per composer while `active`, which chat CLIs' agents name their
 * own models, and asks each of those agents for its list (a bare session of
 * its own where it has not said; the Studio keeps the answer).
 */
export function useAgentReportedModels(
  options: readonly AgentCliCatalogOption[],
  active: boolean,
  source: () => ChatProviderSource = windowProviders,
): AgentReportedModels {
  const [reported, setReported] = React.useState<AgentReportedModels>({})
  const clis = options.map((option) => option.value).join('\u0000')
  React.useEffect(() => {
    if (!active || !clis) return
    let alive = true
    const providers = source()
    void (async () => {
      const listed = await providers.list().catch(() => null)
      if (!alive || !listed?.ok) return
      const agentNamed = clis.split('\u0000').flatMap((cli) => {
        const providerId = conversationProviderForCli(cli)
        const provider = listed.providers.find((entry) => entry.id === providerId)
        return provider && Array.isArray(provider.capabilities?.models) ? [{ cli, providerId: provider.id }] : []
      })
      if (!agentNamed.length) return
      setReported((current) => ({
        ...Object.fromEntries(agentNamed.map(({ cli }) => [cli, null])),
        ...current,
      }))
      await Promise.all(
        agentNamed.map(async ({ cli, providerId }) => {
          const answer = await providers.models({ providerId, probe: true }).catch(() => null)
          if (!alive || !answer?.ok) return
          const models = answer.models
            .filter((model) => model.id !== 'default')
            .map((model) => ({ id: model.id, ...(model.displayName ? { label: model.displayName } : {}) }))
          setReported((current) => ({ ...current, [cli]: models }))
        }),
      )
    })()
    return () => {
      alive = false
    }
  }, [active, clis, source])
  return reported
}
