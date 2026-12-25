import type { StudioExtensionsMethodMap } from '../../../packages/studio-protocol/src/public'
import { isMachinePath } from '../../shared/machine-paths'
import type { StudioCliCatalogue, StudioExtensions } from '../extensions/extensions-domain'
import { copy } from '../../shared/copy'
import {
  familyOf,
  ok,
  unknownFolder,
  unserved,
  type FamilyHandlers,
  type KeepAnswer,
  type MayName,
} from './studio-rpc-answers'

// The router's answers to the extensions family (`marketplace.*`,
// `cliPlugins.*`, `studioPlugin.status`, `extensionScaffold.*`,
// `sourcesFeed.get`): each method's domain call, once the router has held the
// grant to the method's scope and an owner's methods to an owner. What is left
// here is the family's own rules: an install, an update, an uninstall and a
// new project are carried out once per command id, a retry answered with the
// first answer; and Studio's plugin is read in a folder a client that is not
// an owner may name only inside the folders Studio knows.

const ON_ANOTHER_MACHINE = copy.server.rpc.studioExtensions.anExtensionIsMadeOn

function onAnotherMachine(input: { folder?: string; parentDir?: string }): boolean {
  return [input.folder, input.parentDir].some((path) => path !== undefined && isMachinePath(path))
}

export function createStudioExtensionsHandlers({
  extensions,
  cliCatalogue,
  kept,
  mayName,
}: {
  /** The domain; without it, every method but `cliPlugins.*` is answered `unavailable`. */
  extensions?: StudioExtensions
  /** The agent CLIs' catalogue, where there is no domain that has it. */
  cliCatalogue?: StudioCliCatalogue
  kept: KeepAnswer
  mayName: MayName
}): FamilyHandlers<StudioExtensionsMethodMap> {
  const { read, command, ask } = familyOf(() => extensions, kept)
  const clis = familyOf(() => extensions ?? cliCatalogue, kept)

  return {
    'marketplace.read': (input) => read('marketplace.read', (domain) => domain.marketplace.read(input)),
    'marketplace.updateStates': (input) =>
      read('marketplace.updateStates', (domain) => domain.marketplace.updateStates(input)),
    'marketplace.verify': ({ id }) => read('marketplace.verify', (domain) => domain.marketplace.verify(id)),
    'marketplace.install': ({ commandId, ...input }, asking) =>
      command('marketplace.install', asking, commandId, (domain) => domain.marketplace.install(input)),
    'marketplace.update': ({ commandId, ...input }, asking) =>
      command('marketplace.update', asking, commandId, (domain) => domain.marketplace.update(input)),
    'marketplace.uninstall': ({ commandId, ...input }, asking) =>
      command('marketplace.uninstall', asking, commandId, (domain) => domain.marketplace.uninstall(input)),

    'cliPlugins.list': () => clis.read('cliPlugins.list', (catalogue) => catalogue.cliPlugins()),
    'cliPlugins.availability': (input) =>
      clis.read('cliPlugins.availability', (catalogue) => catalogue.cliAvailability(input)),
    'cliPlugins.launchPreview': (input) =>
      clis.read('cliPlugins.launchPreview', (catalogue) => catalogue.launchPreview(input)),

    'studioPlugin.status': ({ workspaceFolder }, asking) =>
      ask('studioPlugin.status', async (domain) => {
        if (workspaceFolder !== null && !(await mayName(workspaceFolder, asking, 'read'))) return unknownFolder()
        const status = domain.studioPluginStatus(workspaceFolder)
        return status ? ok(await status) : unserved('studioPlugin.status')
      }),

    'extensionScaffold.home': () => read('extensionScaffold.home', (domain) => ({ folder: domain.scaffold.home() })),
    // A project is made on this Studio's own disk: a folder on an SSH machine
    // is not one of its folders, and is answered so rather than read here.
    'extensionScaffold.target': (input) =>
      read('extensionScaffold.target', (domain) => ({
        target: onAnotherMachine(input) ? null : domain.scaffold.target(input),
      })),
    'extensionScaffold.create': ({ commandId, ...input }, asking) =>
      onAnotherMachine(input)
        ? ok({ ok: false, code: 'no_parent', message: ON_ANOTHER_MACHINE })
        : command('extensionScaffold.create', asking, commandId, (domain) => domain.scaffold.create(input)),

    'sourcesFeed.get': () => read('sourcesFeed.get', (domain) => domain.sourcesFeed()),
  }
}
