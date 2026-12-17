// A surface panel's AgentPicker: the app's own agent and model picker
// (ui/CliModelPicker, design-system/components/cli-model-picker), the one the
// composer's engine chip opens, never a copy of it.
//
// The window lists the runtimes. They are the chat runtimes the window's
// BuildDog can start a chat on, the same rows the composer offers a chat
// (`useLaunchableCliOptions`), handed in by the panel's host. The panel's
// extension runs on that same BuildDog, so a chat that it starts with the
// choice runs where the list was read. None of it reaches the panel: it gives
// the choice in force (`cli`, `model`, `effort`) and hears only the person's
// choice. Stars and the starred entry are the person's, kept by the app.
// It offers only the effort levels that a chat on each runtime runs, so a
// choice that the panel hands to the conversation service's `create` is
// never refused for its effort.
//
// The choice is a value the window owns while the person changes it: each
// choice goes out numbered (the edit protocol, componentValue.ts), and a
// render that has not caught up with it leaves the person's choice on screen.

import { useMemo, type JSX } from 'react'

import { chatReasoningEfforts } from '../../../../../shared/chat-reasoning-efforts'
import { copy } from '../../../../../shared/copy'
import type { AgentCli } from '../../../../../shared/workspace'
import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { CliModelPickerButton } from '../../ui/CliModelPicker'
import type { CliRuntimeOption } from '../../ui/cliRuntimeCatalog'
import { TriggerButton } from '../../ui/TriggerButton'
import { callbackOf, editAckOf, useComponents } from './componentsContext'
import { useHostValue } from './componentValue'

type Props = { node: ComponentNode; path: string }

/** A choice as the window holds it. */
export type AgentChoiceArgs = { cli: string; model?: string; effort?: string }

const t = copy.extensions.components.componentsAgentPicker

/**
 * The runtimes as a chat runs them: each one's effort levels narrowed to the
 * ones that its chat provider runs, as `create` checks them. A runtime whose
 * chat runs none of its levels offers no effort, and a default that its chat
 * does not run is dropped.
 */
export function chatRuntimeOptions(options: ReadonlyArray<CliRuntimeOption>): CliRuntimeOption[] {
  return options.map((option) => {
    if (!option.reasoningSelection) return option
    const { reasoningSelection, ...rest } = option
    const runs = chatReasoningEfforts(option.value)
    const levels = reasoningSelection.levels.filter((level) => runs.includes(level.id))
    if (levels.length === 0) return rest
    const keepsDefault = reasoningSelection.default !== undefined && runs.includes(reasoningSelection.default)
    return { ...rest, reasoningSelection: { levels, ...(keepsDefault ? { default: reasoningSelection.default } : {}) } }
  })
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** One choice as one comparable string, so a render that repeats it is the same value. */
function encode(choice: AgentChoiceArgs): string {
  return JSON.stringify([choice.cli, choice.model ?? null, choice.effort ?? null])
}

function decode(value: string): AgentChoiceArgs | null {
  if (!value) return null
  const [cli, model, effort] = JSON.parse(value) as [string, string | null, string | null]
  return { cli, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}

export function AgentPickerView({ node }: Props): JSX.Element {
  const view = useComponents()
  const callback = callbackOf(node.props.onChange)
  const given = text(node.props.cli)
  const host = useHostValue<string>({
    value: given
      ? encode({
          cli: given,
          ...(text(node.props.model) ? { model: text(node.props.model) } : {}),
          ...(text(node.props.effort) ? { effort: text(node.props.effort) } : {}),
        })
      : undefined,
    defaultValue: undefined,
    fallback: '',
    acked: editAckOf(node),
    callback,
    send: (id, value, edit) => view.send(id, [decode(value)], edit),
  })
  const label = String(node.props.label ?? '')
  const options = useMemo(() => chatRuntimeOptions(view.agentRuntimes), [view.agentRuntimes])
  // With no choice of the panel's yet, the trigger asks for one and the list opens on the first runtime. Nothing
  // is chosen or sent for the person: the panel would hold no agent while the screen showed one.
  const choice = decode(host.value)
  const opensOn = choice?.cli ?? options[0]?.value
  // With no onChange the panel takes no choice, so the person is not offered one.
  const disabled = node.props.disabled === true || view.inert || host.readOnly || !callback

  if (opensOn === undefined) {
    return (
      <TriggerButton size="xs" disabled aria-label={`${label}: ${t.noneHere}`} className="max-w-[220px]">
        <span className="min-w-0 flex-1 truncate">{t.noneHere}</span>
      </TriggerButton>
    )
  }

  const change = (next: AgentChoiceArgs) => {
    if (view.inert) return
    host.change(encode(next))
  }
  const onSame = (cli: string) => cli === choice?.cli
  return (
    <span className="inline-flex min-w-0" data-agent-picker="">
      <CliModelPickerButton
        ariaLabel={label}
        options={options}
        cli={opensOn as AgentCli}
        {...(choice ? {} : { placeholder: t.choose })}
        disabled={disabled}
        effectiveModelFor={(cli) => (onSame(cli) ? choice?.model : undefined)}
        effectiveReasoningFor={(cli) => (onSame(cli) ? choice?.effort : undefined)}
        onSelectReasoning={(cli, effort) =>
          change({
            cli,
            ...(onSame(cli) && choice?.model ? { model: choice.model } : {}),
            ...(effort ? { effort } : {}),
          })
        }
        onSelectCli={(cli) => change({ cli })}
        // A model chosen on the same runtime keeps the effort; another runtime's levels are its own.
        onSelectModel={(cli, model) =>
          change({
            cli,
            ...(model ? { model } : {}),
            ...(onSame(cli) && choice?.effort ? { effort: choice.effort } : {}),
          })
        }
      />
    </span>
  )
}
