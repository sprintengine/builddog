import { join } from 'node:path'

import type { StudioCore } from '../../server/core/studio-core'
import type { MainHost } from '../module-host/main-host'
import { createModuleActivityRegistry } from '../module-host/module-activity'
import { createModuleBacklogRegistry } from '../module-host/module-backlog'
import { createModulePullRequestRegistry, type ModulePullRequestDeps } from '../module-host/module-pull-requests'
import {
  ActivityModuleServiceToken,
  BacklogModuleServiceToken,
  PullRequestsModuleServiceToken,
  UsageModuleServiceToken,
} from '../module-host/service-tokens'
import { sharedUsageService } from '../usage/usage-service'

// The Backlog, usage, activity and pull request services modules reach through
// the SDK (`getBacklogService`, `getUsageService`, `getActivityService`,
// `getPullRequestService`), seeded by the
// agent-runtime core beside the other moduleId-first registries. Each checks
// the calling module's permission on every call. None does any work at
// startup: the usage scan starts at the first query.

export function provideHostDataServices(
  host: MainHost,
  services: Pick<StudioCore, 'workspaceSyncService' | 'conversations'> & {
    /** The server's pull request record; absent where none is built (a test). */
    pullRequests?: { record: ModulePullRequestDeps['record'] } | null
  },
  options: {
    dataDir: () => string
  },
): void {
  const workspaces = () => services.workspaceSyncService.getSnapshot().state.workspaces
  host.provideService(BacklogModuleServiceToken, () =>
    createModuleBacklogRegistry({
      getWorkspace: (workspaceId) => {
        const workspace = workspaces().find((entry) => entry.id === workspaceId)
        return workspace ? { id: workspace.id, name: workspace.name, folderPath: workspace.folderPath ?? null } : null
      },
    }),
  )
  // Shared with the usage dashboard's IPC (usage-ipc.ts): one scan for both.
  const usage = sharedUsageService({
    dataDir: options.dataDir,
    getWorkspaces: workspaces,
    // Built beside main's entry (electron.vite.config.ts); where it is not
    // there, the scan runs inline.
    workerPath: join(__dirname, 'usage-scan-worker.js'),
  })
  host.provideService(UsageModuleServiceToken, () => usage.registry)
  host.onShutdownBegin(() => usage.dispose())
  // Read from the record the sidebar reads, on its schedule (module-pull-requests.ts).
  const pullRequests = services.pullRequests
  if (pullRequests)
    host.provideService(PullRequestsModuleServiceToken, () =>
      createModulePullRequestRegistry({ record: pullRequests.record }),
    )
  host.provideService(ActivityModuleServiceToken, () =>
    createModuleActivityRegistry({
      getWorkspaces: workspaces,
      runtime: services.conversations,
    }),
  )
}
