// The models an ACP agent last reported on this machine, kept across restarts
// of the app, for an agent that cannot be asked before a chat has started
// (`AcpProfile.bareSessionNeedsDelete`). Without it, its model picker is empty
// after every launch and the model that the person picked last is not used. Any
// other agent is asked instead, so its list is never an old one.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import {
  CONVERSATION_MAX_MODEL_OPTIONS,
  type ConversationWireModelOption,
} from '../../../packages/conversation-protocol/src/public'
import { studioPlatform } from '../../server/platform/platform'

const FILE_NAME = 'acp-agent-models.json'

export type AcpModelMemory = {
  read(agent: string): Promise<ConversationWireModelOption[] | null>
  /** Keeps an agent's models, or forgets them with null. */
  write(agent: string, models: ConversationWireModelOption[] | null): Promise<void>
}

function isModel(value: unknown): value is ConversationWireModelOption {
  const { id, label } = (value ?? {}) as { id?: unknown; label?: unknown }
  return typeof id === 'string' && id !== '' && (label === undefined || typeof label === 'string')
}

/** A memory in one file. A file that cannot be read is an empty one, which costs the list until the next chat. */
export function createAcpModelMemory(
  resolvePath: () => string = () => join(studioPlatform().paths.dataDir(), FILE_NAME),
): AcpModelMemory {
  let loaded: Promise<Record<string, unknown>> | null = null
  let queue: Promise<void> = Promise.resolve()
  const load = () =>
    (loaded ??= Promise.resolve()
      .then(() => readFile(resolvePath(), 'utf8'))
      .then((raw) => {
        const parsed: unknown = JSON.parse(raw)
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
      })
      .catch((): Record<string, unknown> => ({})))
  return {
    async read(agent) {
      const agents = await load()
      const models = Object.hasOwn(agents, agent) ? agents[agent] : undefined
      return Array.isArray(models) ? models.filter(isModel).slice(0, CONVERSATION_MAX_MODEL_OPTIONS) : null
    },
    write(agent, models) {
      queue = queue.then(async () => {
        const { [agent]: _last, ...others } = await load()
        if (!models && _last === undefined) return
        const agents = models ? { ...others, [agent]: models } : others
        loaded = Promise.resolve(agents)
        try {
          const path = resolvePath()
          await mkdir(dirname(path), { recursive: true })
          await writeFile(`${path}.tmp`, `${JSON.stringify(agents, null, 2)}\n`, 'utf8')
          await rename(`${path}.tmp`, path)
        } catch (error) {
          console.warn("[acp] an agent's model list could not be saved:", error)
        }
      })
      return queue
    },
  }
}
