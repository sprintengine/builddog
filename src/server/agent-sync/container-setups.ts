import { posix, win32 } from 'node:path'

import {
  readContainerAgentSetups,
  type AgentSyncSetupFile,
  type ContainerAgentSetups,
} from '../../../packages/studio-protocol/src/agent-sync'
import { copy } from '../../shared/copy'
import {
  globalAgentConfigDir,
  inBuilddogContainer,
  localAgentConfigContext,
  type AgentConfigContext,
} from '../platform/agent-config-dirs'
import { setupRuntimeOf, SYNC_RUNTIMES, syncedFolder } from './runtime-setups'
import { applySetup, readSetup, rewriteHome, setupChecksum, type SetupFile } from './setup-files'
import { errorMessage } from '../../shared/errors'

// A chat's container gets the agents' setup of the desktop that started it
// (owner ruling, recorded in the agent setup design). The desktop reads each
// runtime's setup as the home machine shares it, from the same files and
// without the same entries (`readSetup`), and sends the setups over its own
// connection to the container's server (`agentSync.receiveSetups`). The
// container writes them as a desktop that takes them from the home machine
// does (`applySetup`).
//
// Where they land: the folders that the agents in the container read, which
// are in its own home, or in its volume of sign-ins where a container is older
// (container-logins.ts). In a container that BuildDog made, those are the
// folders that the runtimes find from the environment
// (`globalAgentConfigDir`), which is what `agentConfigDir` answers there. Each
// runtime keeps its login in that same folder, so the setup is written beside
// it. `applySetup` writes only the files that make up a setup, and keeps the
// parts of a shaped file that belong to the machine, so the login and the rest
// of Claude's `.claude.json` stay as they are. The older containers on a
// Docker host share the volume, so they all read the setup that the last one
// was sent.
//
// A desktop that uses the person's global setup sends nothing, as it shares
// nothing from it with a home machine (`syncedFolder`), and its containers
// keep what they hold. A container never sends a setup back: its agents do not
// use BuildDog's folders, so there is nothing of theirs to share.

/** One runtime's setup on the desktop, with its checksum. Its files are put in base64 only when it is sent. */
export type DesktopAgentSetup = Omit<ContainerAgentSetups['setups'][number], 'files'> & {
  files: SetupFile[]
  checksum: string
}

/** A setup as it goes into the upload. */
export function wireAgentSetup(setup: DesktopAgentSetup): ContainerAgentSetups['setups'][number] {
  const { checksum: _checksum, files, ...rest } = setup
  const wire: AgentSyncSetupFile[] = files.map((file) => ({
    path: file.path,
    data: file.bytes.toString('base64'),
    ...(file.executable ? { executable: true } : {}),
  }))
  return { ...rest, files: wire }
}

/**
 * The setups that the desktop sends into its containers: each runtime whose
 * agents use their BuildDog folder here and whose setup holds something. A
 * setup past sync's limits is named in `tooLarge` and not sent. None in
 * global mode.
 */
export async function readDesktopAgentSetups(
  context: AgentConfigContext,
): Promise<{ setups: DesktopAgentSetup[]; tooLarge: string[] }> {
  const setups: DesktopAgentSetup[] = []
  const tooLarge: string[] = []
  for (const entry of SYNC_RUNTIMES) {
    const root = syncedFolder(entry, context)
    if (!root) continue
    // A container has none of the person's dotfiles, so a link in the setup is sent as what it leads to.
    const read = await readSetup(entry, root, context.platform, { followLinks: true })
    if (!read.ok) {
      tooLarge.push(entry.item)
      continue
    }
    // An empty setup is not sent: it would empty what the container holds.
    if (read.files.length === 0) continue
    setups.push({
      item: entry.item,
      folder: root,
      files: read.files,
      ...(read.links.length > 0 ? { links: read.links } : {}),
      checksum: setupChecksum(read.files, context.home),
    })
  }
  return { setups, tooLarge }
}

/**
 * Each way that a file in the setup names the runtime's folder on the
 * desktop: as a full path, and from the home as a shell writes it.
 */
function folderForms(folder: string, home: string): string[] {
  const paths = /^[A-Za-z]:[\\/]/u.test(home) || home.includes('\\') ? win32 : posix
  const forms = [folder]
  const inside = paths.relative(home, folder)
  if (inside && !inside.startsWith('..') && !paths.isAbsolute(inside)) {
    const relative = inside.split(paths.sep).join('/')
    forms.push(`~/${relative}`, `$HOME/${relative}`, `\${HOME}/${relative}`)
  }
  return forms
}

/** A file's bytes with every path to the runtime's folder on the desktop written as its folder here. */
function withFolder(file: AgentSyncSetupFile, forms: readonly string[], root: string): AgentSyncSetupFile {
  const before = Buffer.from(file.data, 'base64')
  let bytes: Buffer = before
  for (const form of forms) bytes = rewriteHome(bytes, form, root)
  return bytes === before ? file : { ...file, data: bytes.toString('base64') }
}

export type ContainerSetupAnswer = { applied: string[]; failed: Array<{ item: string; message: string }> }

export type ContainerSetupReceiver = {
  /** Write the setups in an upload that the desktop sent; null when the upload does not hold them. */
  receive(bytes: Buffer): Promise<ContainerSetupAnswer | null>
}

/**
 * What a container's server does with the setups that its desktop sends.
 * Null outside a container that BuildDog made, where nothing may be written
 * into the agents' folders by another machine.
 */
export function createContainerSetupReceiver(
  options: {
    /** This machine's user and system; the real ones unless a test gives its own. */
    context?: () => AgentConfigContext
    /** Whether this server runs in a container that BuildDog made; read from the environment unless a test says. */
    inContainer?: boolean
    log?: (message: string) => void
  } = {},
): ContainerSetupReceiver | null {
  const context = options.context ?? (() => localAgentConfigContext())
  if (!(options.inContainer ?? inBuilddogContainer(context().env))) return null
  // One upload at a time, so two never write the same folder at once.
  let chain: Promise<unknown> = Promise.resolve()
  const receive = async (bytes: Buffer): Promise<ContainerSetupAnswer | null> => {
    let parsed: unknown
    try {
      parsed = JSON.parse(bytes.toString('utf8'))
    } catch {
      return null
    }
    const sent = readContainerAgentSetups(parsed)
    if (!sent) return null
    const ctx = context()
    const answer: ContainerSetupAnswer = { applied: [], failed: [] }
    for (const setup of sent.setups) {
      const entry = setupRuntimeOf(setup.item)
      if (!entry) {
        answer.failed.push({ item: setup.item, message: copy.server.agentSync.unknownItem })
        continue
      }
      const root = globalAgentConfigDir(entry.folder, ctx)
      const forms = folderForms(setup.folder, sent.home)
      try {
        await applySetup({
          entry,
          root,
          context: ctx,
          from: sent.home,
          files: setup.files.map((file) => withFolder(file, forms, root)),
          links: setup.links ?? [],
        })
        answer.applied.push(setup.item)
      } catch (error) {
        const message = errorMessage(error)
        options.log?.(`The desktop's ${setup.item} was not written here: ${message}`)
        answer.failed.push({ item: setup.item, message })
      }
    }
    return answer
  }
  return {
    receive(bytes) {
      const run = chain.then(
        () => receive(bytes),
        () => receive(bytes),
      )
      chain = run.catch(() => undefined)
      return run
    },
  }
}
