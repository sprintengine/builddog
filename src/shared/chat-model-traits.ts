// What one model of a chat's CLI can do that another may not. Each CLI says it
// about its own models (`DiscoveredCliModel`), so a control is offered only
// where the chosen model has what it changes, whichever agent runs the chat.

import type { DiscoveredCliModelCatalog } from './cli-model-catalog'
import { CONVERSATION_DEFAULT_MODEL_ID, cliForConversationProvider } from './conversation-harness'

export type ChatModelTraits = {
  /** The model has a faster speed, which can cost more. */
  fastMode?: true
  /** The effort levels that the model lists, cheapest first. Absent, the CLI did not say. */
  effortLevels?: string[]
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

/**
 * What a change of model writes to the chat beside the model: the faster speed
 * goes off where the new model has none, so that it cannot come back unseen
 * with a later model or agent.
 */
export function speedForModel(fast: boolean, traits: ChatModelTraits): { conversationFast?: undefined } {
  return fast && !traits.fastMode ? { conversationFast: undefined } : {}
}

/**
 * The traits of a chat's model, from what the CLIs on this machine last listed;
 * null when it was not listed, or when the person hid it in Settings
 * (`hidden`): no picker shows the switches of a hidden model, so it runs
 * without what they set.
 */
export function discoveredModelTraits(
  catalogs: Partial<Record<string, DiscoveredCliModelCatalog>>,
  providerId: string,
  modelId: string,
  hidden?: readonly string[],
): ChatModelTraits | null {
  const cli = cliForConversationProvider(providerId)
  const row = cli ? catalogs[cli]?.models.find((model) => model.id === modelId) : undefined
  if (!row || hidden?.some((id) => id.trim() === modelId)) return null
  return {
    ...(row.supportsFastMode === true ? { fastMode: true as const } : {}),
    ...(row.effortLevels?.length ? { effortLevels: row.effortLevels } : {}),
  }
}

/**
 * The effort levels that a chat can run on its model: the ones that the model
 * lists, or for a model that lists none the ones that its provider always
 * runs (`capabilities.reasoningEfforts`). None where the provider takes none.
 */
export function modelEfforts(
  provider: readonly string[] | null | undefined,
  model: readonly string[] | undefined,
): readonly string[] {
  return provider?.length ? (model ?? provider) : []
}

// Every level that an agent names, cheapest first.
const EFFORT_RAMP = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']

/**
 * The picked effort as a model can run it: the same level, or the nearest
 * cheaper one that the model has, or its cheapest. A level that is on no ramp
 * is left to the model's own default (undefined).
 */
export function fitEffort(effort: string | null | undefined, levels: readonly string[]): string | undefined {
  if (!effort || levels.includes(effort)) return effort || undefined
  const at = EFFORT_RAMP.indexOf(effort)
  if (at === -1) return undefined
  const ranked = levels.filter((level) => EFFORT_RAMP.includes(level))
  return ranked.filter((level) => EFFORT_RAMP.indexOf(level) < at).at(-1) ?? ranked[0]
}
