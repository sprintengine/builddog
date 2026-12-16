// The hosted sources feed, as the Studio protocol defines what a
// read of it answers (`extensions-types.ts`), under the names the app has
// always used. ../electron-api.ts re-exports everything here.

export type { HostedSourcesFeedReadResult } from '../../../packages/studio-protocol/src/public'

/** How a feed is read: from the network when due (or `forceRefresh`), or only what is on disk (`cachedOnly`). */
export type HostedFeedReadInput = {
  forceRefresh?: boolean
  cachedOnly?: boolean
}
export type HostedSourcesFeedReadInput = HostedFeedReadInput
