import { randomUUID } from 'node:crypto'

import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import {
  CONTAINER_AGENT_SETUPS_MEDIA_TYPE,
  type ContainerAgentSetups as ContainerAgentSetupsUpload,
} from '../../../../packages/studio-protocol/src/agent-sync'
import { STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY } from '../../../../packages/studio-protocol/src/handshake'
import {
  readDesktopAgentSetups,
  wireAgentSetup,
  type DesktopAgentSetup,
} from '../../../server/agent-sync/container-setups'
import { localAgentConfigContext, type AgentConfigContext } from '../../../server/platform/agent-config-dirs'
import { sendUpload } from './container-extensions'

// A chat's own container has the agents' setup of the desktop that made it
// (src/server/agent-sync/container-setups.ts says what is sent and where it
// lands). The desktop sends every runtime's setup when it makes the container
// and each time that it connects to it again, which is each time that the
// container starts after a rest. While the container runs, it sends each setup
// that changed whenever sync reads the setups again: before each agent that
// the desktop launches, once a day, and when it takes a setup from a paired
// machine.
//
// The setups go as the extensions do, over the desktop's own connection to
// the container's server: staged as one upload, and written there by
// `agentSync.receiveSetups`. A container whose server predates it keeps the
// setup that its volume already holds.

/** Read the desktop's setups as they would be sent; the real reader unless a test gives its own. */
type ReadSetups = (context: AgentConfigContext) => Promise<{ setups: DesktopAgentSetup[]; tooLarge: string[] }>

export type ContainerAgentSetupsDeps = {
  machines: {
    get(id: string): { container?: { name: string } } | null
    ownerClient(
      id: string,
      capability: null,
    ): Promise<{ ok: true; client: StudioClient } | { ok: false; message: string }>
  }
  /** The chats' containers that are connected now and are not being made, by id. */
  running(): string[]
  /** The desktop's user, system and choice of setup; this machine's unless a test gives its own. */
  context?(): AgentConfigContext
  read?: ReadSetups
  log?(message: string): void
}

export class ContainerAgentSetups {
  private readonly log: (message: string) => void
  /** The checksum of each setup that each container was last sent, by container and item. */
  private readonly sent = new Map<string, Map<string, string>>()
  /** Every send runs after the one before it, so two never write one volume at once. */
  private chain: Promise<void> = Promise.resolve()
  /** A check for changes is already waiting to run, so another asked for meanwhile is the same one. */
  private changedQueued: Promise<void> | null = null

  constructor(private readonly deps: ContainerAgentSetupsDeps) {
    this.log = deps.log ?? (() => undefined)
  }

  /**
   * Send every setup into a container: when it is made, and each time that
   * it connects again. It never fails. What could not be done goes to the
   * log, and the chat starts with what the container holds.
   */
  carry(id: string): Promise<void> {
    return this.serial(async () => {
      this.sent.delete(id)
      await this.send(id, await this.read())
    })
  }

  /** The desktop's setups may have changed: send each that did into every running chat's container. */
  carryChanged(): Promise<void> {
    if (this.changedQueued) return this.changedQueued
    const queued = this.serial(async () => {
      this.changedQueued = null
      const running = this.deps.running()
      for (const id of [...this.sent.keys()]) if (!running.includes(id)) this.sent.delete(id)
      if (running.length === 0) return
      const read = await this.read()
      for (const id of running) await this.send(id, read)
    })
    this.changedQueued = queued
    return queued
  }

  private serial(work: () => Promise<void>): Promise<void> {
    const next = this.chain.then(work).catch((error: unknown) => {
      this.log(`The agents' setups were not sent: ${error instanceof Error ? error.message : String(error)}`)
    })
    this.chain = next
    return next
  }

  private async read(): Promise<{ home: string; setups: DesktopAgentSetup[] }> {
    const context = this.deps.context?.() ?? localAgentConfigContext()
    const read = await (this.deps.read ?? readDesktopAgentSetups)(context)
    for (const item of read.tooLarge) this.log(`${item} is too large to send into the chats' containers.`)
    return { home: context.home, setups: read.setups }
  }

  private async send(id: string, read: { home: string; setups: DesktopAgentSetup[] }): Promise<void> {
    const container = this.deps.machines.get(id)?.container
    if (!container) return
    const before = this.sent.get(id) ?? new Map<string, string>()
    const changed = read.setups.filter((setup) => before.get(setup.item) !== setup.checksum)
    if (changed.length === 0) return
    const owner = await this.deps.machines.ownerClient(id, null)
    if (!owner.ok) {
      this.log(`The agents' setups were not sent into ${container.name}: ${owner.message}`)
      return
    }
    // A container from before this keeps the setup that its volume holds.
    if (!owner.client.supports(STUDIO_CONTAINER_AGENT_SETUPS_CAPABILITY)) return
    const upload: ContainerAgentSetupsUpload = {
      home: read.home,
      // Put in base64 only now, once the checksums said which changed.
      setups: changed.map(wireAgentSetup),
    }
    const uploadId = await sendUpload(owner.client, Buffer.from(JSON.stringify(upload), 'utf8'), {
      mediaType: CONTAINER_AGENT_SETUPS_MEDIA_TYPE,
      purpose: 'file',
    })
    const answer = await owner.client.request('agentSync.receiveSetups', { commandId: randomUUID(), uploadId })
    for (const item of answer.applied) {
      const checksum = changed.find((setup) => setup.item === item)?.checksum
      if (checksum) before.set(item, checksum)
    }
    for (const failed of answer.failed)
      this.log(`${failed.item} was not written in ${container.name}: ${failed.message}`)
    this.sent.set(id, before)
  }
}
