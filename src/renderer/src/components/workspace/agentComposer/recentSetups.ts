import type { AgentState } from '../../../../../shared/agent-state'
import { pickedModelTraits } from '../../../../../shared/chat-model-traits'
import { parseCliPermissionPreset } from '../../../../../shared/cli-permission-preset'
import { CONVERSATION_DEFAULT_MODEL_ID, cliForConversationProvider } from '../../../../../shared/conversation-harness'
import { copy } from '../../../../../shared/copy'
import type { AgentCli, CliPermissionPreset } from '../../../../../shared/workspace'
import type { RecentSetupRow } from '../../ui/CliModelPicker'
import {
  buildModelFamilies,
  familyForModel,
  fittedReasoning,
  modelReasoning,
  type CliRuntimeOption,
} from '../../ui/cliRuntimeCatalog'
import { reasoningTriggerLabel } from '../../ui/ReasoningSelector'
import type { PermissionModeOption } from './agentSpawnShared'

// The setups that New chat's model picker opens on: a CLI, its model, the
// reasoning, Fast and the access, together, as this computer last started
// chats with them. Kept in localStorage, as the starred models are. The phone
// keeps a list of its own by the same rules (recentSetupLogic.ts there), over
// the catalog that it is sent.

/** What a chat is started with. A null model or reasoning is the CLI's own default. */
export type ChatSetup = {
  cli: AgentCli
  model: string | null
  reasoning: string | null
  /** The model's faster speed, which can cost more. */
  fast: boolean
  preset: CliPermissionPreset
  /** The CLI's own mode at that preset (Claude Code's Accept edits), when it is not the preset's own. */
  mode: string | null
}

const STORAGE_KEY = 'builddog.recent-setups'
/** How many rows are drawn. */
const SHOWN = 5
/** How many are kept: more than are drawn, because a machine may not offer some of them. */
const KEPT = 12

const words = copy.workspace.agentComposer.recentSetups

const setupKey = ({ cli, model, reasoning, fast, preset, mode }: ChatSetup): string =>
  JSON.stringify([cli, model, reasoning, fast, preset, mode])

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

/** One whose access this build does not know is dropped whole, so it is never applied with another. */
function normalizeSetups(raw: unknown): ChatSetup[] {
  if (!Array.isArray(raw)) return []
  return (raw as unknown[]).flatMap((entry): ChatSetup[] => {
    if (!entry || typeof entry !== 'object') return []
    const { cli, model, reasoning, fast, preset, mode } = entry as Record<string, unknown>
    const access = parseCliPermissionPreset(preset)
    if (!text(cli) || !access) return []
    return [
      {
        cli: cli as AgentCli,
        model: text(model),
        reasoning: text(reasoning),
        fast: fast === true,
        preset: access,
        mode: text(mode),
      },
    ]
  })
}

/** The setups as they are stored now, newest first. The picker reads them as it opens. */
export function storedRecentSetups(): ChatSetup[] {
  try {
    return normalizeSetups(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]'))
  } catch {
    // Damaged or blocked storage remembers nothing.
    return []
  }
}

/** Remember that a chat was started with this setup: at the front, and once only. */
export function rememberRecentSetup(setup: ChatSetup): void {
  const key = setupKey(setup)
  const next = [setup, ...storedRecentSetups().filter((kept) => setupKey(kept) !== key)].slice(0, KEPT)
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // The memory is a convenience, and blocked storage must not stop the chat.
  }
}

// The chats that New chat made in this window and whose agent has not started
// yet. A chat opened by an extension or a schedule is never among them, so its
// setup is not taken for one that the person picked.
const startingAgents = new Set<string>()

/** New chat made this agent. Its setup is remembered once it has started. */
export function newChatAgentMade(agentId: string | undefined): void {
  if (agentId) startingAgents.add(agentId)
}

/** This agent's session has started, with what its record holds now. */
export function newChatAgentStarted(
  agentId: string,
  agent: Pick<
    AgentState,
    'conversation' | 'conversationReasoningEffort' | 'conversationFast' | 'cliPermissionPreset' | 'cliPermissionMode'
  >,
): void {
  if (!startingAgents.delete(agentId)) return
  const cli = cliForConversationProvider(agent.conversation?.providerId)
  if (!cli || !agent.conversation || !agent.cliPermissionPreset) return
  const { modelId } = agent.conversation
  rememberRecentSetup({
    cli,
    model: modelId === CONVERSATION_DEFAULT_MODEL_ID ? null : modelId,
    reasoning: agent.conversationReasoningEffort ?? null,
    fast: agent.conversationFast === true,
    preset: agent.cliPermissionPreset,
    mode: agent.cliPermissionMode ?? null,
  })
}

/** A chat on another machine has started. It carries the preset alone, so it has no mode of the CLI's own. */
export function rememberLaunchedSetup(launch: {
  cli?: AgentCli
  cliModel?: string | null
  effort?: string
  fast?: true
  permissionPreset: CliPermissionPreset
}): void {
  if (!launch.cli) return
  rememberRecentSetup({
    cli: launch.cli,
    model: launch.cliModel ?? null,
    reasoning: launch.effort ?? null,
    fast: launch.fast === true,
    preset: launch.permissionPreset,
    mode: null,
  })
}

/**
 * The rows that the picker opens on, each with the setup that it applies. One
 * is left out when the machine that will run the chat does not offer its CLI,
 * its model or its access. The reasoning is said, and applied, as the model
 * can run it now, and Fast only where the model still has it.
 */
export function recentSetupRows(input: {
  setups: readonly ChatSetup[]
  options: readonly CliRuntimeOption[]
  /** The access that the launch can run on a CLI. */
  accessOffered: (cli: AgentCli) => readonly PermissionModeOption[]
  /** Whether the launch carries a reasoning level. */
  effortOffered: boolean
  /** What New chat is set to. */
  current: ChatSetup
}): Array<RecentSetupRow & { setup: ChatSetup }> {
  const { setups, options, accessOffered, effortOffered, current } = input
  const fitted = (setup: ChatSetup, option: CliRuntimeOption | undefined): ChatSetup => {
    const model = setup.model ?? undefined
    const reasoningSelection = effortOffered ? modelReasoning(option, model) : undefined
    return {
      ...setup,
      reasoning: reasoningSelection
        ? (fittedReasoning(setup.reasoning ?? undefined, reasoningSelection) ?? null)
        : null,
      fast: setup.fast && pickedModelTraits(option?.modelSelection?.options, model).fastMode === true,
    }
  }
  const optionOf = (cli: AgentCli) => options.find((option) => option.value === cli)
  const currentKey = setupKey(fitted(current, optionOf(current.cli)))
  const rows: Array<RecentSetupRow & { setup: ChatSetup }> = []
  for (const kept of setups) {
    if (rows.length === SHOWN) break
    const option = optionOf(kept.cli)
    if (!option) continue
    const model = kept.model ?? undefined
    const family = familyForModel(buildModelFamilies(option.modelSelection?.options), model)
    if (model && !family) continue
    const access = accessOffered(kept.cli).find(
      (offered) => offered.value === kept.preset && (offered.mode ?? null) === kept.mode,
    )
    if (!access) continue
    const setup = fitted(kept, option)
    const key = setupKey(setup)
    if (rows.some((row) => row.key === key)) continue
    const window = family && family.defaultId !== model ? family.variants.find(({ id }) => id === model)?.label : null
    const reasoning = reasoningTriggerLabel({
      reasoningSelection: modelReasoning(option, model),
      reasoningEnabled: effortOffered,
      reasoning: setup.reasoning ?? undefined,
      scope: 'reasoning',
    })
    rows.push({
      key,
      cli: kept.cli,
      name: family ? (family.label ?? family.defaultId) : option.label,
      mono: Boolean(family && !family.label),
      detail: [
        window,
        reasoning,
        setup.fast ? copy.ui.cliModelPicker.fast : null,
        // "Auto" is also a level of reasoning, so as an access it says which it is.
        access.label === copy.ui.reasoningSelector.auto ? words.autoAccess : access.label,
      ]
        .filter(Boolean)
        .join(' · '),
      selected: key === currentKey,
      setup,
    })
  }
  return rows
}

/** The CLIs with those used last first. One that was never used keeps its place after them. */
export function cliOptionsByUse<T extends CliRuntimeOption>(options: readonly T[], setups: readonly ChatSetup[]): T[] {
  const used = [...new Set(setups.map((setup) => setup.cli))]
  const rank = (option: T): number => {
    const at = used.indexOf(option.value)
    return at < 0 ? used.length : at
  }
  return [...options].sort((a, b) => rank(a) - rank(b))
}
