// What one model of a chat's CLI can do that another may not. Each CLI says it
// about its own models (`DiscoveredCliModel`), so a control is offered only
// where the chosen model has what it changes, whichever agent runs the chat.

import type { DiscoveredCliModelCatalog } from './cli-model-catalog'
import { CONVERSATION_DEFAULT_MODEL_ID, cliForConversationProvider } from './conversation-harness'

export type ChatModelTraits = {
  /** The model has a faster speed, which can cost more. */
  fastMode?: true
}

type TraitedModel = { id: string } & ChatModelTraits

/**
 * The traits of the model picked in a picker: its row's, or for the CLI's own
 * default (no model) those of the row the CLI lists for it, where it lists one.
 */
export function pickedModelTraits(
  models: readonly TraitedModel[] | undefined,
  model: string | null | undefined,
  defaultModel?: ChatModelTraits,
): ChatModelTraits {
  const id = model || CONVERSATION_DEFAULT_MODEL_ID
  const row = models?.find((entry) => entry.id === id)
  return row ?? (id === CONVERSATION_DEFAULT_MODEL_ID ? defaultModel : undefined) ?? {}
}

/** The traits of a chat's model, from what the CLIs on this machine last listed; null when it was not listed. */
export function discoveredModelTraits(
  catalogs: Partial<Record<string, DiscoveredCliModelCatalog>>,
  providerId: string,
  modelId: string,
): ChatModelTraits | null {
  const cli = cliForConversationProvider(providerId)
  const row = cli ? catalogs[cli]?.models.find((model) => model.id === modelId) : undefined
  return row ? { ...(row.supportsFastMode === true ? { fastMode: true as const } : {}) } : null
}
