import type { CliRuntimeOption } from '../../ui/CliModelPicker'
import type { ConversationWireModelOption } from '../../../../../../packages/conversation-protocol/src/public'
import { pickedModelTraits } from '../../../../../shared/chat-model-traits'
import { copy } from '../../../../../shared/copy'

// How a chat agent's engine chip reads its CLI's catalog row.

/**
 * The catalog row a chat's picker offers once the chat has started. The runtime
 * binds a session to one model, so the rail keeps the chat's CLI and the list
 * keeps the chat's model alone — effort and permissions stay editable on the
 * trailing row, which is what the picker is for mid-conversation. A chat on the
 * CLI's own default model keeps just the default row.
 */
export function lockedChatEngineOption(option: CliRuntimeOption, model: string | undefined): CliRuntimeOption {
  if (!option.modelSelection) return option
  return {
    ...option,
    ...(model ? {} : { defaultModel: pickedModelTraits(option.modelSelection.options, null, option.defaultModel) }),
    modelSelection: {
      ...option.modelSelection,
      options: model ? option.modelSelection.options.filter((entry) => entry.id === model) : [],
    },
  }
}

/**
 * Whether a chat agent's name is one this app derived from its model rather
 * than a name: chats used to be called after their model ("Opus 5.5",
 * "Opus 5.5 2", the raw id, or "Conversation Agent" when there was no label).
 * Such a chat is renamed from the shared pool, as a terminal agent is named,
 * so the model is never the name. A name the person typed is never matched.
 */
export function isModelDerivedChatName(
  name: string | null | undefined,
  modelId: string,
  modelLabels: ReadonlySet<string>,
): boolean {
  const base = (name ?? '').trim().replace(/ \d+$/u, '')
  if (!base) return true
  return base === 'Conversation Agent' || base === modelId || modelLabels.has(base)
}

/**
 * The catalog row for a chat whose agent names its own models
 * (`capabilities.models`, an ACP agent's report): those models and nothing
 * else, since they are the ids the agent switches to and the CLI's catalog
 * lists ids for its terminal (Cursor's `--list-models` are not ones it takes
 * over ACP). A chat with a live session offers what that session said, even
 * when it said none; one without (`known` given) offers what the agent last
 * said in the chat's folder, without the CLI's own default, which is the
 * row's own. Without `models` the CLI's row is the chat's, as for Claude and
 * Codex.
 */
export function agentModelsEngineOption(
  option: CliRuntimeOption,
  models: readonly ConversationWireModelOption[] | undefined,
  known: ReadonlyArray<{ id: string; displayName?: string }> | undefined,
): CliRuntimeOption {
  if (!models) return option
  const rows = known
    ? known
        .filter((model) => model.id !== 'default')
        .map((model) => ({ id: model.id, ...(model.displayName ? { label: model.displayName } : {}) }))
    : models
  return {
    ...option,
    modelSelection: {
      options: rows.map((model) => ({ id: model.id, ...(model.label ? { label: model.label } : {}) })),
      allowCustomId: false,
    },
  }
}

const EFFORT_LABELS: Readonly<Record<string, string>> = copy.panels.agentChat.chatEngine.effortLevels

/**
 * The row with the thinking levels that the chat's session reports
 * (`capabilities.reasoningEfforts`), for a CLI whose own row names none: an ACP
 * agent says them once a session is open, and says them again for each model.
 */
export function agentEffortsEngineOption(
  option: CliRuntimeOption,
  efforts: readonly string[] | null | undefined,
): CliRuntimeOption {
  if (option.reasoningSelection || !efforts?.length) return option
  return {
    ...option,
    reasoningSelection: { levels: efforts.map((id) => ({ id, label: EFFORT_LABELS[id] ?? id })) },
  }
}
