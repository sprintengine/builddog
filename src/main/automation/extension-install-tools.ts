import { isAbsolute } from 'node:path'

import { customEditorMatchRank, fileNameOf } from '../../../packages/extension-sdk/src/custom-editors'
import { readExtensionInstallSource } from '../../../packages/extension-sdk/src/install-source'
import {
  createPanelOpenBudgets,
  panelOpenArgsProblem,
  type PanelOpenBudgets,
} from '../../../packages/extension-sdk/src/panels'
import type { JsonValue } from '../../../packages/extension-sdk/src/json-value'
import type { ExtensionOpener } from '../../shared/extension-open'
import { openableExtension, panelToOpen } from '../modules/extension-panel-open'
import {
  isRecord,
  toolError,
  toolSuccess,
  type McpConnectionContext,
  type McpToolRegistration,
  type McpToolResult,
  isGuestDevice,
} from '../../shared/modules/mcp-tools'
import type { ModuleLifecycle } from '../modules/module-lifecycle'
import type { ExtensionDevBackend } from './extension-dev-tools'
import { copy } from '../../shared/copy'

// Installing, updating and opening a published extension from outside the
// window, as tools on the Studio's gateway: what `builddog-extension
// install`, `update` and `open` call over the local socket, and what an agent
// with Studio's tools calls itself.
//
//   extension.install  install from a catalogue key, a GitHub repository, a git URL or a folder link
//   extension.update   update one installed extension, or every one, now
//   extension.open     show one of its panels (with an argument), or open a file in its editor, in a window here
//
// They take the path Settings takes (extension-catalogue.ts): the catalogue
// as it reads now, the release lock, the owner, the kill list. Nothing here
// approves anything. An install that runs code waits for the person, and
// their window asks them at once (`askReview`); an update that asks for more
// is held for their review, as an automatic one is, and the running version
// keeps running. Like the dev loop's tools, they act on this machine, so a
// paired device's call is refused.

export const EXTENSION_INSTALL_TOOL_NAMES = ['extension.install', 'extension.update', 'extension.open'] as const

export type ExtensionInstallToolsDeps = {
  backend: () => Pick<ExtensionDevBackend, 'lifecycle'> | null
  /** A window of this machine shows what `extension.open` names; absent, there is none. */
  openInWindow?: ExtensionOpener
  /**
   * The budgets of `extension.open`'s panel opens, one for each calling
   * connection and extension, apart from the extension's own `openPanel`, so
   * that no agent can use up an extension's opens. Absent, the tools keep their own.
   */
  panelOpenBudgets?: PanelOpenBudgets
}

/** Which connection is calling, as its metadata says: an agent by its id and workspace, else its kind. */
function callerKey(context: McpConnectionContext | undefined): string {
  const metadata = context?.metadata
  if (!metadata) return 'local'
  return [metadata.kind, metadata.agentId ?? '', metadata.workspaceId ?? '', metadata.deviceId ?? ''].join('\u0000')
}

function refused(code: string, message: string, data?: Record<string, unknown>): McpToolResult {
  const error = toolError(code, message)
  return data ? { ...error, structuredContent: { ok: false, error: { code, message, data } } } : error
}

function refusedRemote(context: McpConnectionContext | undefined): McpToolResult | null {
  return isGuestDevice(context)
    ? toolError('not_permitted', copy.main.automation.extensionInstallTools.installingAndOpeningExtensionsActs)
    : null
}

function lifecycleOf(deps: ExtensionInstallToolsDeps): ModuleLifecycle | McpToolResult {
  return (
    deps.backend()?.lifecycle() ??
    toolError('unavailable', copy.main.automation.extensionInstallTools.thisBuildDogsExtensionsHaveNot)
  )
}

const isResult = (value: unknown): value is McpToolResult =>
  isRecord(value) && Array.isArray((value as { content?: unknown }).content)

function stringArg(args: Record<string, unknown>, key: string, max = 4096): string | null {
  const value = args[key]
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value.trim() : null
}

const NOTHING_APPROVES = copy.main.automation.extensionInstallTools.nothingOverThisConnectionApproves

export function createExtensionInstallTools(deps: ExtensionInstallToolsDeps): McpToolRegistration[] {
  const panelOpenBudgets = deps.panelOpenBudgets ?? createPanelOpenBudgets()
  return [
    {
      name: 'extension.install',
      description:
        'Install a published extension the way Settings ▸ Extensions does: `source` is a catalogue key ' +
        '(`acme.notes`; when more than one catalogue lists it, choose with `catalogue`, else it is refused with ' +
        '`catalogue_ambiguous` naming them), a GitHub repository (`acme/notes`, `acme/notes@v1.2.0`), a git URL ' +
        '(`#<ref>` for a ref), a link to a folder in a repository (`…/tree/<ref>/<folder>`, a branch holding `/` ' +
        'included), or a release’s or tag’s page (`…/releases/tag/<tag>`). `ref` names the ref apart; with none, ' +
        'the newest vX.Y.Z tag is installed, else the default branch, and the answer says which (`ref`). A ' +
        'repository this machine’s git credentials cannot read is refused with `git_auth_failed`. BuildDog checks the owner, the kill list and the release lock first; ' +
        'a private repository is fetched with this machine’s own git credentials. An extension installed already is ' +
        'refused (`already_installed`): update it, or the person removes it in Settings first; while another ' +
        'install of the key runs, `install_in_progress`. A pull request’s ' +
        'ref, or another no publisher released, is refused. A content extension, and one from ' +
        "BuildDog's official catalogue, is ready at once. Anything else installs waiting for approval " +
        '(`approval.state: pending`), even skills and hosted MCP servers that Settings installs without asking: ' +
        "BuildDog's window asks the person now, and nothing in it runs or reaches an agent until they approve " +
        'it there. Nothing here approves it. Poll `extension.list` to see it approved.',
      inputSchema: {
        type: 'object',
        properties: {
          source: {
            type: 'string',
            description:
              'A catalogue key, owner/repo[@ref], a git URL[#ref], a folder link, or a release’s or tag’s page.',
          },
          ref: {
            type: 'string',
            description:
              'The branch, tag or full commit id of a repository or git URL that names none. Without one, the ' +
              'newest vX.Y.Z tag it has, else its default branch.',
          },
          catalogue: {
            type: 'string',
            description:
              'The catalogue a key installs from, when more than one lists it: official, community, or an added ' +
              'one’s URL.',
          },
        },
        required: ['source'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        if (args.approve !== undefined) return toolError('invalid_arguments', NOTHING_APPROVES)
        const text = stringArg(args, 'source')
        if (!text)
          return toolError('invalid_arguments', copy.main.automation.extensionInstallTools.sourceNamesWhatToInstall)
        for (const name of ['ref', 'catalogue'])
          if (args[name] !== undefined && stringArg(args, name, 1024) === null)
            return toolError('invalid_arguments', copy.main.automation.extensionInstallTools.isAString(name))
        const ref = stringArg(args, 'ref', 255)
        const catalogue = stringArg(args, 'catalogue', 1024)
        const read = readExtensionInstallSource(text, {
          ...(ref !== null ? { ref } : {}),
          ...(catalogue !== null ? { catalogue } : {}),
        })
        if (!read.ok) return toolError('invalid_arguments', read.message)
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle)) return lifecycle
        const { source } = read
        // Nobody is looking at what installs from here: it never replaces an
        // installed extension (`already_installed`), and it reads the kill list fresh.
        const answer =
          source.kind === 'catalogue'
            ? await lifecycle.catalogue.installKey(source.key, {
                unattended: true,
                ...(source.catalogue ? { catalogue: source.catalogue } : {}),
              })
            : await lifecycle.catalogue.installFrom(
                {
                  git: source.url,
                  ...(source.ref ? { ref: source.ref } : {}),
                  ...(source.path ? { path: source.path } : {}),
                  ...(source.tree ? { tree: source.tree } : {}),
                },
                { unattended: true },
              )
        if (!answer.ok)
          return refused(answer.code ?? 'install_failed', answer.message, {
            ...(answer.issues ? { issues: answer.issues } : {}),
            ...(answer.folders ? { folders: answer.folders } : {}),
            ...(answer.catalogues ? { catalogues: answer.catalogues } : {}),
          })
        // Only the person approves, in their window, which asks them now.
        if (answer.approval.state === 'pending') lifecycle.askReview(answer.moduleId)
        return toolSuccess({
          moduleId: answer.moduleId,
          approval: answer.approval,
          source,
          ...('catalogue' in answer && answer.catalogue ? { catalogue: answer.catalogue } : {}),
          // The ref a repository was installed at: the one named, its newest release tag, or HEAD.
          ...('ref' in answer && answer.ref ? { ref: answer.ref } : {}),
          ...('leftOut' in answer && answer.leftOut?.length ? { leftOut: answer.leftOut } : {}),
          ...(answer.strippedLinks.length > 0 ? { strippedLinks: answer.strippedLinks } : {}),
        })
      },
    },
    {
      name: 'extension.update',
      description:
        'Update an installed extension now (`moduleId`), or every one installed from a catalogue (`all: true`), to ' +
        'the newer release its catalogue lists, with the same checks as an install. One row per extension: ' +
        '`updated` (from, to), `up_to_date`, `held` or `refused` with why. A release that asks for more than was ' +
        "approved is held for the person's review in BuildDog's window, and the version installed keeps running; " +
        'nothing here approves it. A community or added catalogue’s release installs only once it has been listed ' +
        'for 12 hours, so a takedown can land first: until then it is `refused` with `held_back` and the time left.',
      inputSchema: {
        type: 'object',
        properties: {
          moduleId: { type: 'string', description: 'The extension’s install key.' },
          all: { type: 'boolean', description: 'Every extension installed from a catalogue.' },
        },
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const moduleId = stringArg(args, 'moduleId', 200)
        if ((moduleId === null) === (args.all !== true))
          return toolError('invalid_arguments', copy.main.automation.extensionInstallTools.nameOneExtensionModuleIdOr)
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle)) return lifecycle
        return toolSuccess({ updates: await lifecycle.catalogue.updateNow(moduleId ?? undefined) })
      },
    },
    {
      name: 'extension.open',
      description:
        "Show one of an installed extension's panels (`panel`, its first when neither is named), or open a file in " +
        "the extension's custom editor (`editor`: an absolute path), in a BuildDog window of this machine. It opens " +
        "in your own workspace's pane (another workspace with `workspaceId`, only on a connection that is bound to " +
        'none): in the window showing that workspace, or else in a window that holds it, where it waits for the ' +
        'person (`revealed: false`, which is not a failure). With no workspace at all, it opens in the workspace a ' +
        'window shows. `args` is JSON handed to the panel (at most 8 KiB): an id of what it should show. It never ' +
        'brings the window forward. Refused with `no_window` when no BuildDog window is open here, and ' +
        '`no_workspace` when none shows a workspace, if no workspace was named. What it opens answers its calls as ' +
        'the person, in their window. So an agent on a capped preset may open a panel but not hand it `args`, and ' +
        'is refused a file in a custom editor (`not_permitted`): ask the person to open that.',
      inputSchema: {
        type: 'object',
        properties: {
          moduleId: { type: 'string', description: 'The extension’s install key.' },
          panel: { type: 'string', description: "A panel's id in its extension.json." },
          editor: { type: 'string', description: 'An absolute path to open in its custom editor.' },
          args: {
            description:
              'What the panel should show, as JSON of at most 8 KiB: the panel reads it when it opens, and hears it when it is open already. A panel only.',
          },
          workspaceId: {
            type: 'string',
            description: 'The workspace whose pane shows it. Only for connections not bound to a workspace.',
          },
        },
        required: ['moduleId'],
        additionalProperties: false,
      },
      mutates: true,
      handler: async (args, context) => {
        const remote = refusedRemote(context)
        if (remote) return remote
        const moduleId = stringArg(args, 'moduleId', 200)
        if (!moduleId)
          return toolError(
            'invalid_arguments',
            copy.main.automation.extensionInstallTools.moduleIdIsTheExtensionsInstall,
          )
        const panelId = stringArg(args, 'panel', 200)
        const file = stringArg(args, 'editor')
        if (panelId && file)
          return toolError('invalid_arguments', copy.main.automation.extensionInstallTools.nameAPanelOrA)
        if (file && !isAbsolute(file))
          return toolError('invalid_arguments', copy.main.automation.extensionInstallTools.editorIsTheFileAs)
        const panelArgs = args.args
        if (panelArgs !== undefined && file)
          return toolError('invalid_arguments', '"args" is handed to a panel; a custom editor takes none.')
        // The agent's own workspace: an open lands where the agent works.
        const bound = context?.metadata.workspaceId
        const named = stringArg(args, 'workspaceId', 200)
        if (bound && named && named !== bound)
          return toolError('forbidden', 'This connection is bound to its own workspace; drop `workspaceId`.')
        const workspaceId = bound ?? named ?? undefined
        const lifecycle = lifecycleOf(deps)
        if (isResult(lifecycle)) return lifecycle
        const openable = await openableExtension(lifecycle, moduleId)
        if (!openable.ok) return toolError(openable.code, openable.message)
        const contributes = openable.contributes
        let request: Parameters<ExtensionOpener>[0]
        if (file) {
          const name = fileNameOf(file)
          const editor = contributes.customEditors
            .map((candidate) => ({ candidate, rank: customEditorMatchRank(candidate, name) }))
            .filter((entry) => entry.rank > 0)
            .sort((a, b) => b.rank - a.rank)[0]?.candidate
          if (!editor)
            return toolError(
              'not_found',
              copy.main.automation.extensionInstallTools.hasNoCustomEditorFor(moduleId, name),
            )
          request = { moduleId, file, editor: editor.id, title: editor.title }
        } else {
          const found = panelToOpen(moduleId, contributes.panels, panelId ?? undefined)
          if (!found.ok) return toolError(found.code, found.message)
          // This caller's budget for this extension, spent before the argument is looked into.
          const spent = panelOpenBudgets.take(`${callerKey(context)}\u0000${moduleId}`)
          if (!spent.ok)
            return refused(
              'rate_limited',
              `${moduleId}'s panels were opened too often. Try again in ${Math.ceil(spent.retryAfterMs / 1000)} s.`,
              { retryAfterMs: spent.retryAfterMs },
            )
          if (panelArgs !== undefined) {
            const problem = panelOpenArgsProblem(panelArgs)
            if (problem) return toolError('invalid_arguments', `${problem}.`)
          }
          request = {
            moduleId,
            panel: found.panel.id,
            title: found.panel.title,
            ...(panelArgs !== undefined ? { args: panelArgs as JsonValue } : {}),
          }
        }
        if (workspaceId) request.workspaceId = workspaceId
        // `waiting`: opened in the workspace's pane on this machine, but not in front of the person now.
        const shown = (at: string, how: 'revealed' | 'waiting' | 'nowhere') =>
          toolSuccess({
            moduleId,
            workspaceId: at,
            ...(request.panel ? { panel: request.panel } : { editor: request.editor, file: request.file }),
            revealed: how === 'revealed',
            ...(how === 'waiting'
              ? {
                  note: 'The panel is open in this workspace’s pane on the machine that this agent runs on, but it is not in front of the person now. A window on another machine cannot show it.',
                }
              : how === 'nowhere'
                ? {
                    note: 'Nothing was opened, because no BuildDog window on the machine that this agent runs on can show this workspace now. A panel cannot be shown in a window on another machine.',
                  }
                : {}),
          })
        if (!deps.openInWindow) {
          return workspaceId
            ? shown(workspaceId, 'nowhere')
            : toolError('no_window', copy.main.automation.extensionInstallTools.noBuildDogWindowIsOpen)
        }
        const outcome = await deps.openInWindow(request)
        if (outcome.ok) return shown(outcome.workspaceId, outcome.revealed ? 'revealed' : 'waiting')
        // A named workspace no window shows or holds is the same answer as the canvas's: not revealed.
        if (workspaceId && outcome.code !== 'not_found') return shown(workspaceId, 'nowhere')
        return toolError(outcome.code, outcome.message)
      },
    },
  ]
}
