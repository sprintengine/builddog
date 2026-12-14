import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import {
  extensionInstallKey,
  isReservedExtensionId,
  LOCAL_EXTENSION_PUBLISHER,
} from '../../../../packages/extension-sdk/src/extension-manifest'
import { STUDIO_UPLOAD_CHUNK_BYTES } from '../../../../packages/studio-protocol/src/chat'
import {
  STUDIO_EXTENSION_HOST_CAPABILITY,
  STUDIO_EXTENSION_UPLOAD_CAPABILITY,
} from '../../../../packages/studio-protocol/src/handshake'
import {
  STUDIO_EXTENSION_ARCHIVE_LIMITS,
  STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE,
  type StudioModuleSummary,
  type StudioModulesMethodMap,
} from '../../../../packages/studio-protocol/src/modules'
import type { ThirdPartyModuleView } from '../../../../packages/studio-protocol/src/extensions-types'
import type { ContainerHost } from '../../../shared/containers'
import { buildTar } from '../../hosts/wsl-install'
import { extensionFolderFiles, packExtensionFolder } from '../../modules/extension-archive'
import { carriedExtensionsScript, CARRY_READY_MARKER, removeCarriedExtensionsScript } from './container-scripts'
import { runOnHost, type HostRunner } from './docker-host'

// A chat's own container has the extensions of the desktop that made it
// (docs/design/container-chats.md): every installed extension that is
// switched on there and that the person approved there, or that needs no
// approval. Development folders are not carried. Nothing is managed per
// container: the desktop brings the container's server to the same set when
// it makes the container, and again each time that it connects to it, which
// is each time that the container starts again after a rest.
//
// The files go in as the desktop holds them, over the desktop's own
// connection to the container's server: each extension's folder is sent as an
// archive (`uploads.begin` with `purpose: 'extension'`), and that server
// installs it through its owner's `extension.install`, so that it digests the
// files itself. Nothing of this needs Docker's channel, so it works the same
// for any place that a container runs. A server from before `extension-upload`
// is the one exception: its files are still copied in through `docker exec`
// and installed from that folder (`stageThroughDocker`), for that server only. The desktop then approves each one there only when the
// fingerprint that the container's server worked out is the one that the
// person approved here, so the approval stays bound to those files: a file
// changed inside the container makes it wait there, as it would here. An
// extension that the desktop switched off, or that waits there for an
// approval again, is switched off in the container, so that what it stored in
// the chat is kept for when it comes back. One that the desktop uninstalled is
// uninstalled there too.
//
// The container's server installs a folder under the `local` publisher, so an
// extension that came from a catalogue has its id there under `local`. An
// id that only BuildDog's own catalogue may install cannot be carried that way
// and stays on the desktop.

/** One extension that a container should hold: where its files are here, and what was approved. */
export type CarriedExtension = {
  /** Its key on the desktop, which names its folder there. */
  desktopKey: string
  /** Its key in the container: `local.<id>`. */
  key: string
  version: string
  /** The fingerprint that the person approved on the desktop; null for one that needs no approval. */
  fingerprint: string | null
}

export type CarryPlan = {
  /** Copied in and installed, then approved when that is what was approved here. */
  copy: CarriedExtension[]
  /** In the container as approved here, still waiting there for its approval. */
  approve: Array<{ key: string; fingerprint: string }>
  /** In the container and switched off there, and carried again. */
  switchOn: string[]
  /** Put in the container by the desktop, and still installed on the desktop but not carried. */
  switchOff: string[]
  /** Put in the container by the desktop, and no longer installed on the desktop. */
  uninstall: string[]
}

/** The keys in a container of every extension that is installed on the desktop, carried or not. */
export function desktopKeys(installed: readonly ThirdPartyModuleView[]): Set<string> {
  return new Set(
    installed
      .filter((view) => !view.development)
      .map((view) => extensionInstallKey(LOCAL_EXTENSION_PUBLISHER, view.extension.id)),
  )
}

/** The extensions that the desktop carries into its containers, from what it lists. */
export function carriedExtensions(
  installed: readonly ThirdPartyModuleView[],
  summaries: readonly StudioModuleSummary[],
): CarriedExtension[] {
  const enabled = new Map(summaries.map((summary) => [summary.id, summary.enabled]))
  const out = new Map<string, CarriedExtension>()
  // A folder install keeps its key, so it comes first when two share an id.
  const ordered = [...installed].sort((a, b) => {
    const local = (view: ThirdPartyModuleView) => (view.manifest.id.startsWith(`${LOCAL_EXTENSION_PUBLISHER}.`) ? 0 : 1)
    return local(a) - local(b) || a.manifest.id.localeCompare(b.manifest.id)
  })
  for (const view of ordered) {
    if (view.development || view.killed || view.signature === 'invalid') continue
    if (enabled.get(view.manifest.id) === false) continue
    const approval = view.approval
    if (approval.state !== 'approved' && approval.state !== 'not-needed') continue
    if (isReservedExtensionId(view.extension.id)) continue
    const key = extensionInstallKey(LOCAL_EXTENSION_PUBLISHER, view.extension.id)
    if (out.has(key)) continue
    out.set(key, {
      desktopKey: view.manifest.id,
      key,
      version: view.extension.version,
      fingerprint: approval.state === 'approved' ? approval.fingerprint : null,
    })
  }
  return [...out.values()]
}

/**
 * What to do in a container for it to run `carried`. `onDesktop` holds the
 * keys of everything installed on the desktop, `switches` the container's own
 * switches by key, and `carriedBefore` the keys that the desktop put there
 * earlier. An extension that was installed in the container by other means
 * (an agent there installing one) is not the desktop's, and is left alone
 * with what it stored.
 */
export function planCarry(
  carried: readonly CarriedExtension[],
  inContainer: readonly ThirdPartyModuleView[],
  onDesktop: ReadonlySet<string>,
  switches: ReadonlyMap<string, boolean>,
  carriedBefore: ReadonlySet<string>,
): CarryPlan {
  const plan: CarryPlan = { copy: [], approve: [], switchOn: [], switchOff: [], uninstall: [] }
  // A development folder there is the container's own work, never the desktop's to remove.
  const installed = new Map(
    inContainer.filter((view) => !view.development).map((view) => [view.manifest.id, view] as const),
  )
  for (const extension of carried) {
    const there = installed.get(extension.key)
    if (there && switches.get(extension.key) === false) plan.switchOn.push(extension.key)
    const approval = there?.approval
    if (extension.fingerprint === null) {
      // Nothing to approve, and no fingerprint to compare: its version says whether it is the same.
      if (approval?.state === 'not-needed' && there?.extension.version === extension.version) continue
    } else if (approval?.state === 'approved' && approval.fingerprint === extension.fingerprint) continue
    else if (approval?.state === 'pending' && approval.fingerprint === extension.fingerprint) {
      plan.approve.push({ key: extension.key, fingerprint: extension.fingerprint })
      continue
    }
    plan.copy.push(extension)
  }
  const keys = new Set(carried.map((extension) => extension.key))
  for (const key of installed.keys()) {
    if (keys.has(key) || !carriedBefore.has(key)) continue
    if (!onDesktop.has(key)) plan.uninstall.push(key)
    // An uninstall would drop what it stored in the chat, so one that is only switched off here is switched off there.
    else if (switches.get(key) !== false) plan.switchOff.push(key)
  }
  return plan
}

type InstallAnswer = StudioModulesMethodMap['extension.install']['result']

/**
 * Send bytes to a server in pieces that each fit a frame; the upload's id,
 * which the command that spends it takes: an extension's archive for
 * `extension.install`, or the agents' setups for `agentSync.receiveSetups`.
 */
export async function sendUpload(
  client: StudioClient,
  archive: Buffer,
  as: { mediaType: string; purpose: 'extension' | 'file' } = {
    mediaType: STUDIO_EXTENSION_ARCHIVE_MEDIA_TYPE,
    purpose: 'extension',
  },
): Promise<string> {
  const begun = await client.request('uploads.begin', {
    mediaType: as.mediaType,
    byteLength: archive.length,
    purpose: as.purpose,
  })
  const chunk = Math.min(begun.chunkBytes || STUDIO_UPLOAD_CHUNK_BYTES, STUDIO_UPLOAD_CHUNK_BYTES)
  try {
    for (let offset = 0; offset < archive.length; offset += chunk)
      await client.request('uploads.append', {
        uploadId: begun.uploadId,
        offset,
        dataBase64: archive.subarray(offset, offset + chunk).toString('base64'),
      })
  } catch (error) {
    // Given back, so that it stops counting against the connection.
    void client.request('uploads.discard', { uploadIds: [begun.uploadId] }).catch(() => undefined)
    throw error
  }
  return begun.uploadId
}

type Owner = { ok: true; client: StudioClient } | { ok: false; message: string }

export type ContainerExtensionsDeps = {
  /** The desktop's own server, as the shell reaches it; null while it is not connected. */
  desktop(): StudioClient | null
  /** Where the desktop keeps its installed extensions, a folder for each by its key. */
  moduleRoot(): string
  machines: {
    get(id: string): {
      container?: { host: ContainerHost; name: string; context?: string | null; carriedExtensions?: string[] }
    } | null
    updateContainer(id: string, patch: { carriedExtensions: string[] }): void
    hostRunner(host: ContainerHost): HostRunner
    ownerClient(id: string, capability: typeof STUDIO_EXTENSION_HOST_CAPABILITY): Promise<Owner>
  }
  log?(message: string): void
}

export class ContainerExtensions {
  private readonly log: (message: string) => void
  /** The carry under way for each container, so that two never run at once in one container. */
  private readonly running = new Map<string, Promise<void>>()

  constructor(private readonly deps: ContainerExtensionsDeps) {
    this.log = deps.log ?? (() => undefined)
  }

  /**
   * Bring a container's extensions to what the desktop carries. It never
   * fails: what could not be done goes to the log, and the chat starts with
   * what its container has.
   */
  carry(id: string): Promise<void> {
    const before = this.running.get(id) ?? Promise.resolve()
    const next = before
      .then(() => this.carryNow(id))
      .catch((error: unknown) =>
        this.log(
          `The extensions were not carried into ${id}: ${error instanceof Error ? error.message : String(error)}`,
        ),
      )
    this.running.set(id, next)
    void next.finally(() => {
      if (this.running.get(id) === next) this.running.delete(id)
    })
    return next
  }

  private async carryNow(id: string): Promise<void> {
    const container = this.deps.machines.get(id)?.container
    if (!container) return
    const desktop = this.deps.desktop()
    if (!desktop) {
      this.log(`The extensions were not carried into ${container.name}: the desktop's server is not connected.`)
      return
    }
    const owner = await this.deps.machines.ownerClient(id, STUDIO_EXTENSION_HOST_CAPABILITY)
    if (!owner.ok) {
      this.log(`The extensions were not carried into ${container.name}: ${owner.message}`)
      return
    }
    const [installed, listed, there, switchedThere] = await Promise.all([
      desktop.request('extension.installed', {}),
      desktop.request('extension.list', {}),
      owner.client.request('extension.installed', {}),
      owner.client.request('extension.list', {}),
    ])
    const carried = carriedExtensions(installed.modules, listed.modules)
    const switches = new Map(switchedThere.modules.map((module) => [module.id, module.enabled]))
    const carriedBefore = new Set(container.carriedExtensions ?? [])
    const plan = planCarry(carried, there.modules, desktopKeys(installed.modules), switches, carriedBefore)
    // What the desktop has put there, kept on the container's record as it changes.
    const mine = new Set(carriedBefore)
    const remember = () => {
      const next = [...mine].sort()
      if (next.join('\n') !== [...carriedBefore].sort().join('\n'))
        this.deps.machines.updateContainer(id, { carriedExtensions: next })
    }
    const steps = plan.copy.length + plan.approve.length + plan.switchOn.length + plan.switchOff.length
    if (steps + plan.uninstall.length === 0) return
    const client = owner.client
    const command = () => randomUUID()
    for (const key of plan.uninstall) {
      const removed = await client.request('extension.uninstall', { moduleId: key, commandId: command() })
      if (!removed.ok) this.log(`${key} was not uninstalled from ${container.name}: ${removed.message}`)
      else mine.delete(key)
    }
    remember()
    const turn = async (key: string, enabled: false | null) => {
      const turned = await client.request('extension.setEnabled', { moduleId: key, enabled, commandId: command() })
      if (!turned.ok)
        this.log(`${key} was not switched ${enabled === false ? 'off' : 'on'} in ${container.name}: ${turned.message}`)
    }
    for (const key of plan.switchOff) await turn(key, false)
    // Switched on as it is by default, so that the container keeps no choice of its own.
    for (const key of plan.switchOn) await turn(key, null)
    const approve = async (key: string, fingerprint: string) => {
      const approved = await client.request('extension.approve', { moduleId: key, fingerprint, commandId: command() })
      if (!approved.ok) this.log(`${key} was not approved in ${container.name}: ${approved.message}`)
    }
    for (const each of plan.approve) await approve(each.key, each.fingerprint)
    if (plan.copy.length === 0) return
    // What the container's server answered for one that it installed: kept as the desktop's, and approved there as here.
    const settle = async (extension: CarriedExtension, answer: InstallAnswer) => {
      if (!answer.ok) {
        this.log(`${extension.key} was not installed in ${container.name}: ${answer.message}`)
        return
      }
      mine.add(extension.key)
      const approval = answer.approval
      if (extension.fingerprint === null || approval.state !== 'pending') return
      // Approved there only as the person approved it here: the same files and the same access.
      if (approval.fingerprint === extension.fingerprint) await approve(extension.key, extension.fingerprint)
      else
        this.log(
          `${extension.key} waits for approval in ${container.name}: its files there are not those approved here.`,
        )
    }
    if (!client.supports(STUDIO_EXTENSION_UPLOAD_CAPABILITY)) {
      try {
        await this.stageThroughDocker(container, plan.copy, client, settle)
      } finally {
        remember()
      }
      return
    }
    try {
      for (const extension of plan.copy) {
        try {
          const archive = await packExtensionFolder(join(this.deps.moduleRoot(), extension.desktopKey))
          if (archive.length > STUDIO_EXTENSION_ARCHIVE_LIMITS.archiveBytes) {
            this.log(
              `${extension.desktopKey} was not carried into ${container.name}: its archive is larger than one install may carry.`,
            )
            continue
          }
          const uploadId = await sendUpload(client, archive)
          await settle(extension, await client.request('extension.install', { uploadId, commandId: command() }))
        } catch (error) {
          this.log(
            `${extension.desktopKey} was not carried into ${container.name}: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      }
    } finally {
      remember()
    }
  }

  /**
   * For a container whose server predates `extension-upload` alone: copy the
   * extensions' files into a folder of their own in the container through
   * `docker exec`, install each from there, and remove the folder. It needs
   * Docker's channel, which a newer server never does.
   */
  private async stageThroughDocker(
    container: { host: ContainerHost; name: string; context?: string | null },
    extensions: readonly CarriedExtension[],
    client: StudioClient,
    settle: (extension: CarriedExtension, answer: InstallAnswer) => Promise<void>,
  ): Promise<void> {
    const staged = await this.stage(container, extensions)
    if (!staged) return
    try {
      for (const extension of staged.extensions)
        await settle(
          extension,
          await client.request('extension.install', {
            path: `${staged.dir}/${extension.key}`,
            commandId: randomUUID(),
          }),
        )
    } finally {
      const removed = await runOnHost(
        this.deps.machines.hostRunner(container.host),
        removeCarriedExtensionsScript(container.name, staged.dir, container.context ?? null),
        { timeoutMs: 60_000, interactive: false },
      ).catch(() => null)
      if (removed?.code !== 0) this.log(`The copies carried into ${container.name} were left in ${staged.dir}.`)
    }
  }

  /** Copy the extensions' files into a folder of their own in the container; the folder, with those copied. */
  private async stage(
    container: { host: ContainerHost; name: string; context?: string | null },
    extensions: readonly CarriedExtension[],
  ): Promise<{ dir: string; extensions: CarriedExtension[] } | null> {
    const files: Array<{ path: string; data: Buffer; mode: number }> = []
    const copied: CarriedExtension[] = []
    for (const extension of extensions) {
      try {
        const own = (await extensionFolderFiles(join(this.deps.moduleRoot(), extension.desktopKey))).map((file) => ({
          ...file,
          path: `${extension.key}/${file.path}`,
        }))
        // A path the archive cannot hold leaves this one out, not the others.
        buildTar(own)
        files.push(...own)
        copied.push(extension)
      } catch (error) {
        this.log(
          `${extension.desktopKey} was not carried into ${container.name}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    if (copied.length === 0) return null
    const result = await runOnHost(
      this.deps.machines.hostRunner(container.host),
      carriedExtensionsScript(container.name, container.context ?? null),
      { input: buildTar(files), timeoutMs: 120_000, interactive: false, holdUntil: CARRY_READY_MARKER },
    )
    const dir = /^@@carried (\S+)$/mu.exec(result.stdout)?.[1]
    if (result.code !== 0 || !dir) {
      const said = result.stderr.trim().split('\n').filter(Boolean).pop() ?? ''
      this.log(`The extensions were not copied into ${container.name}: ${said || 'it said nothing'}`)
      return null
    }
    return { dir, extensions: copied }
  }
}
