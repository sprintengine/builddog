import type { ConversationProviderListEntry, ConversationProviderModel } from '../../../../../shared/plugin-manifest'

// One provider's models as this view reads them for the current model's label
// and context length.
export type ModelGroup = {
  providerId: string
  providerLabel: string
  // Whose credential the provider runs on. An agent runtime uses its CLI's own
  // sign-in (`native`), and that never implies a subscription plan.
  credentialSource?: 'native' | 'api-key' | 'none'
  // Plain-language reason the provider cannot start sessions.
  unavailable?: string
  models: ConversationProviderModel[]
}

// Model groups: one per provider, merging each provider's own live catalog
// (fetched when the user browses to it) over its manifest seed. Providers that
// run on their CLI's own sign-in sort first.
export function buildModelGroups(
  providers: ConversationProviderListEntry[],
  catalogByProvider: Record<string, ConversationProviderModel[]>,
): ModelGroup[] {
  return [...providers]
    .sort((a, b) => Number(b.credentialSource === 'native') - Number(a.credentialSource === 'native'))
    .map((entry): ModelGroup => {
      const liveCatalog = catalogByProvider[entry.id]
      const hasLive = Array.isArray(liveCatalog) && liveCatalog.length > 0
      return {
        providerId: entry.id,
        providerLabel: entry.displayName,
        unavailable: entry.unavailable,
        credentialSource: entry.credentialSource,
        models: hasLive ? liveCatalog : entry.models,
      }
    })
}
