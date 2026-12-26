import type { StudioAgentSettingsMethodMap, StudioGrant } from '../../../packages/studio-protocol/src/public'
import type { CliRuntimes } from '../../main/cli-runtimes'
import type { StudioAgentSettings } from '../agent-settings/agent-settings-domain'
import { serve, unknownFolder, type FamilyHandlers, type MayName } from './studio-rpc-answers'

// The router's answers to `cliRuntimes.*`, `cliVersions.*`, `cliModels.*`,
// `launchSettings.*`, `customAgents.*`, `personSettings.apply`, `textGeneration.*` and `commitMessage.*`: each method's
// domain call, once the router has held the grant to the method's scope and a
// CLI's `command` to an owner. What is left here is the one rule of their
// own: a commit message is drafted from a checkout a client that is not an
// owner names only inside the folders Studio knows, and its draft is keyed by
// the client, so one client never stops another's.

export function createStudioAgentSettingsHandlers(
  /** The CLIs on this machine; without them, `cliRuntimes.*` and `cliVersions.*` are answered `unavailable`. */
  runtimes: CliRuntimes | undefined,
  /** The launch settings and the CLIs' texts; without them, the rest are answered `unavailable`. */
  settings: StudioAgentSettings | undefined,
  mayName: MayName,
): FamilyHandlers<StudioAgentSettingsMethodMap> {
  const customAgents = settings?.customAgents
  const draftKey = (grant: StudioGrant, draftId: string) => `${grant.clientId}:${draftId}`
  return {
    'cliRuntimes.detect': ({ cli, runtime, afterInstall }) =>
      serve('cliRuntimes.detect', runtimes, (clis) =>
        afterInstall ? clis.detectAfterInstall(cli, runtime) : clis.detect(cli, runtime),
      ),
    'cliRuntimes.installMethods': ({ cli, runtime }) =>
      serve('cliRuntimes.installMethods', runtimes, async (clis) => ({
        methods: await clis.installMethods(cli, runtime),
      })),
    'cliRuntimes.install': ({ cli, methodId, runtime }) =>
      serve('cliRuntimes.install', runtimes, (clis) => clis.install({ cli, methodId }, runtime)),
    'cliRuntimes.cancelInstall': ({ cli, runtime }) =>
      serve('cliRuntimes.cancelInstall', runtimes, (clis) => ({ cancelled: clis.cancelInstall(cli, runtime) })),
    'cliRuntimes.update': ({ cli, runtime }) =>
      serve('cliRuntimes.update', runtimes, (clis) => clis.update(cli, runtime)),
    'cliRuntimes.updateAll': () => serve('cliRuntimes.updateAll', runtimes, (clis) => clis.updateAll()),
    'cliVersions.advisories': (input) => serve('cliVersions.advisories', runtimes, (clis) => clis.advisories(input)),
    'cliVersions.setEnabled': ({ enabled }) =>
      serve('cliVersions.setEnabled', runtimes, (clis) => ({ enabled: clis.setVersionChecksEnabled(enabled) })),

    'cliModels.discover': (input) => serve('cliModels.discover', settings, (own) => own.discoverModels(input)),
    'launchSettings.get': () => serve('launchSettings.get', settings, (own) => own.launchSettings()),
    'launchSettings.update': ({ patch }) =>
      serve('launchSettings.update', settings, (own) => own.updateLaunchSettings(patch)),
    'personSettings.apply': ({ settings: chosen }) =>
      serve('personSettings.apply', settings?.applyPersonSettings, (apply) => {
        apply(chosen)
        return {}
      }),
    'personSettings.held': () => serve('personSettings.held', settings, (own) => own.heldSettings()),
    'customAgents.list': () => serve('customAgents.list', customAgents, async (own) => ({ agents: await own.list() })),
    'customAgents.save': ({ agent }) => serve('customAgents.save', customAgents, (own) => own.save(agent)),
    'mcpServers.save': ({ server }) => serve('mcpServers.save', settings?.mcpServerForm, (form) => form.save(server)),
    'customAgents.registry': () => serve('customAgents.registry', customAgents, (own) => own.registry()),
    // Installing what is installed at that version already changes nothing, so a retried command needs no record.
    'customAgents.install': ({ agentId, version }) =>
      serve('customAgents.install', customAgents, (own) => own.install(agentId, version)),
    // Removing one that is gone removes nothing, so a retried command needs no record of its first answer.
    'customAgents.remove': ({ id }) => serve('customAgents.remove', customAgents, (own) => own.remove(id)),
    'textGeneration.setSettings': ({ settings: chosen }) =>
      serve('textGeneration.setSettings', settings, (own) => {
        own.setTextGenerationSettings(chosen)
        return {}
      }),
    'textGeneration.chatTitle': (request) =>
      serve('textGeneration.chatTitle', settings, (own) => own.chatTitle(request)),
    'commitMessage.draft': async ({ draftId, ...request }, asking) => {
      if (settings && !(await mayName(request.repoRoot, asking, 'read'))) return unknownFolder()
      return serve('commitMessage.draft', settings, (own) =>
        own.draftCommitMessage(request, draftId === undefined ? null : draftKey(asking.grant, draftId)),
      )
    },
    'commitMessage.cancel': ({ draftId }, { grant }) =>
      serve('commitMessage.cancel', settings, (own) => {
        own.cancelCommitMessage(draftKey(grant, draftId))
        return {}
      }),
  }
}
