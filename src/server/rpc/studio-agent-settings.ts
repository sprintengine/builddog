import type {
  StudioAgentSettingsMethod,
  StudioAgentSettingsMethodMap,
  StudioGrant,
  StudioHandlerOf,
} from '../../../packages/studio-protocol/src/public'
import type { CliRuntimes } from '../../main/cli-runtimes'
import type { StudioAgentSettings } from '../agent-settings/agent-settings-domain'
import type { MachineMarkSync } from '../machine/machine-mark-sync'
import type { LayoutTemplateSync } from '../settings-sync/layout-template-sync'
import type { StudioPathPurpose, StudioRequestContext } from './studio-rpc-types'
import { copy } from '../../shared/copy'

// The router's answers to `cliRuntimes.*`, `cliVersions.*`, `cliModels.*`,
// `launchSettings.*`, `customAgents.*`, `personSettings.apply`, `textGeneration.*` and `commitMessage.*`: each method's
// domain call, once the router has held the grant to the method's scope and a
// CLI's `command` to an owner. What is left here is the one rule of their
// own: a commit message is drafted from a checkout a client that is not an
// owner names only inside the folders Studio knows, and its draft is keyed by
// the client, so one client never stops another's.

type Asking = { grant: StudioGrant; context: StudioRequestContext }

export type StudioAgentSettingsHandlers = {
  readonly [M in StudioAgentSettingsMethod]: StudioHandlerOf<StudioAgentSettingsMethodMap[M], Asking>
}

export type StudioAgentSettingsHandlerOptions = {
  /** The CLIs on this machine; without them, `cliRuntimes.*` and `cliVersions.*` are answered `unavailable`. */
  runtimes?: CliRuntimes
  /** The launch settings and the CLIs' texts; without them, the rest are answered `unavailable`. */
  settings?: StudioAgentSettings
  /** The machine marks kept the same on the owner's desktops; without them, `machineMarks.*` is answered `unavailable`. */
  machineMarks?: Pick<MachineMarkSync, 'list' | 'take'>
  /** The saved layout templates kept the same on the owner's desktops; without them, `layoutTemplates.*` is answered `unavailable`. */
  layoutTemplates?: Pick<LayoutTemplateSync, 'list' | 'take'>
  /** Whether the asker may name this folder to read or write there: any, for an owner's own connection; else one Studio knows for it. */
  mayName(path: string, asking: Asking, purpose: StudioPathPurpose): Promise<boolean>
}

const UNKNOWN_FOLDER = copy.server.rpc.studioAgentSettings.thatFolderIsNotOne

const unserved = (method: StudioAgentSettingsMethod) =>
  ({
    ok: false,
    error: { code: 'unavailable', message: copy.server.rpc.studioAgentSettings.thisBuildDogDoesNotServe(method) },
  }) as const

function ok<T>(result: T): { ok: true; result: T } {
  return { ok: true, result }
}

export function createStudioAgentSettingsHandlers(
  options: StudioAgentSettingsHandlerOptions,
): StudioAgentSettingsHandlers {
  const { runtimes, settings, machineMarks, layoutTemplates } = options
  const draftKey = (grant: StudioGrant, draftId: string) => `${grant.clientId}:${draftId}`
  return {
    'cliRuntimes.detect': async ({ cli, runtime }) =>
      runtimes ? ok(await runtimes.detect(cli, runtime)) : unserved('cliRuntimes.detect'),
    'cliRuntimes.installMethods': async ({ cli, runtime }) =>
      runtimes ? ok({ methods: await runtimes.installMethods(cli, runtime) }) : unserved('cliRuntimes.installMethods'),
    'cliRuntimes.install': async ({ cli, methodId, runtime }) =>
      runtimes ? ok(await runtimes.install({ cli, methodId }, runtime)) : unserved('cliRuntimes.install'),
    'cliRuntimes.update': async ({ cli, runtime }) =>
      runtimes ? ok(await runtimes.update(cli, runtime)) : unserved('cliRuntimes.update'),
    'cliRuntimes.updateAll': async () =>
      runtimes ? ok(await runtimes.updateAll()) : unserved('cliRuntimes.updateAll'),
    'cliVersions.advisories': async (input) =>
      runtimes ? ok(await runtimes.advisories(input)) : unserved('cliVersions.advisories'),
    'cliVersions.setEnabled': ({ enabled }) =>
      runtimes ? ok({ enabled: runtimes.setVersionChecksEnabled(enabled) }) : unserved('cliVersions.setEnabled'),

    'cliModels.discover': async (input) =>
      settings ? ok(await settings.discoverModels(input)) : unserved('cliModels.discover'),
    'launchSettings.get': async () => (settings ? ok(await settings.launchSettings()) : unserved('launchSettings.get')),
    'launchSettings.update': async ({ patch }) =>
      settings ? ok(await settings.updateLaunchSettings(patch)) : unserved('launchSettings.update'),
    'machineMarks.list': async () =>
      machineMarks ? ok({ entries: await machineMarks.list() }) : unserved('machineMarks.list'),
    // Taking an offer twice takes nothing the second time, so a retried command needs no record of its first answer.
    'machineMarks.offer': async ({ entries }) =>
      machineMarks ? ok({ taken: await machineMarks.take(entries) }) : unserved('machineMarks.offer'),
    'layoutTemplates.list': async () =>
      layoutTemplates ? ok({ entries: await layoutTemplates.list() }) : unserved('layoutTemplates.list'),
    // As for the marks: an offer taken twice takes nothing the second time.
    'layoutTemplates.offer': async ({ entries }) =>
      layoutTemplates ? ok({ taken: await layoutTemplates.take(entries) }) : unserved('layoutTemplates.offer'),
    'personSettings.apply': ({ settings: chosen }) => {
      if (!settings?.applyPersonSettings) return unserved('personSettings.apply')
      settings.applyPersonSettings(chosen)
      return ok({})
    },
    'customAgents.list': async () =>
      settings?.customAgents ? ok({ agents: await settings.customAgents.list() }) : unserved('customAgents.list'),
    'customAgents.save': async ({ agent }) =>
      settings?.customAgents ? ok(await settings.customAgents.save(agent)) : unserved('customAgents.save'),
    'mcpServers.save': async ({ server }) =>
      settings?.mcpServerForm ? ok(await settings.mcpServerForm.save(server)) : unserved('mcpServers.save'),
    'customAgents.registry': async () =>
      settings?.customAgents ? ok(await settings.customAgents.registry()) : unserved('customAgents.registry'),
    // Installing what is installed at that version already changes nothing, so a retried command needs no record.
    'customAgents.install': async ({ agentId, version }) =>
      settings?.customAgents
        ? ok(await settings.customAgents.install(agentId, version))
        : unserved('customAgents.install'),
    // Removing one that is gone removes nothing, so a retried command needs no record of its first answer.
    'customAgents.remove': async ({ id }) =>
      settings?.customAgents ? ok(await settings.customAgents.remove(id)) : unserved('customAgents.remove'),
    'textGeneration.setSettings': ({ settings: chosen }) => {
      if (!settings) return unserved('textGeneration.setSettings')
      settings.setTextGenerationSettings(chosen)
      return ok({})
    },
    'textGeneration.chatTitle': async (request) =>
      settings ? ok(await settings.chatTitle(request)) : unserved('textGeneration.chatTitle'),
    'commitMessage.draft': async ({ draftId, ...request }, asking) => {
      if (!settings) return unserved('commitMessage.draft')
      if (!(await options.mayName(request.repoRoot, asking, 'read')))
        return { ok: false, error: { code: 'not_found', message: UNKNOWN_FOLDER } }
      return ok(
        await settings.draftCommitMessage(request, draftId === undefined ? null : draftKey(asking.grant, draftId)),
      )
    },
    'commitMessage.cancel': ({ draftId }, { grant }) => {
      if (!settings) return unserved('commitMessage.cancel')
      settings.cancelCommitMessage(draftKey(grant, draftId))
      return ok({})
    },
  }
}
