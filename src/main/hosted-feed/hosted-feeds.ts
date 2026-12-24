import { existsSync } from 'node:fs'

import type { HostedSourcesFeedReadResult } from '../../../packages/studio-protocol/src/public'
import type { StudioPaths } from '../../server/platform/studio-paths'
import {
  HostedSourcesFeedClient,
  configuredSourcesFeedUrl,
  defaultSourcesFeedCachePath,
  sourcesFeedSeedCandidates,
} from './sources-feed-client'
import { managedFeedIsOff } from '../../server/policy/feed-policy'
import { errorMessage } from '../../shared/errors'

// The hosted feed a Studio holds: the recommended skill sources, one client
// per Studio, so a scheduled refresh and a client's read share the client's
// in-flight guard, cache and retry gap. A client reads only what is on disk
// (`sourcesFeed.get`): the door draws before anyone could wait out a fetch.
// What fetches is `refresh`, which the desktop's hourly poller calls.

export type HostedFeedClients = {
  sources: Pick<HostedSourcesFeedClient, 'read'>
}

export type HostedFeeds = {
  /** The recommended sources as this machine holds them; never fetches. */
  sourcesFeed(): Promise<HostedSourcesFeedReadResult>
  /** Fetch the feed when due. */
  refresh(): Promise<void>
}

function seed(candidates: string[]): string | null {
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

/** The clients over a Studio's paths: its data folder for the caches, its resources for the seeds. */
export function hostedFeedClients(paths: StudioPaths): HostedFeedClients {
  const where = {
    isPackaged: paths.isPackaged(),
    ...(paths.resourcesDir() ? { resourcesPath: paths.resourcesDir() as string } : {}),
    appPath: paths.appRoot(),
    cwd: process.cwd(),
  }
  return {
    sources: new HostedSourcesFeedClient({
      feedUrl: configuredSourcesFeedUrl(),
      cachePath: defaultSourcesFeedCachePath(paths.dataDir()),
      packagedSeedPath: seed(sourcesFeedSeedCandidates(where)),
    }),
  }
}

export function createHostedFeeds(clients: () => HostedFeedClients): HostedFeeds {
  let built: HostedFeedClients | undefined
  const feeds = () => (built ??= clients())

  return {
    sourcesFeed: () => feeds().sources.read({ cachedOnly: true }),
    async refresh() {
      // A feed that the managed policy switched off is never fetched. The
      // recommendations then come from the list that the app ships with.
      if (managedFeedIsOff('skillSources')) return
      await feeds().sources.read({})
    },
  }
}

/** A failed read, in the shape a feed answers. */
export function sourcesFeedFailure(error: unknown): HostedSourcesFeedReadResult {
  return {
    ok: false,
    state: 'fetch-error',
    feedUrl: configuredSourcesFeedUrl(),
    message: errorMessage(error),
  }
}
