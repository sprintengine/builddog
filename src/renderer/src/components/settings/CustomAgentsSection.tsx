import React, { useCallback, useEffect, useId, useState } from 'react'

import type { CustomAgentInput, CustomAgentListing } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { policyAllowsCustomAgents } from '../../../../shared/policy/policy-limits'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { agentSettingsApi } from '../../studio/agentSettings'
import { useManagedPolicy } from '../../studio/managedPolicy'
import CliIcon from '../CliIcon'
import {
  CloseIconButton,
  EmptyState,
  Field,
  GhostButton,
  InlineNotice,
  Input,
  OutlineButton,
  PrimaryButton,
  ProviderRow,
  ProviderStateId,
  Textarea,
  useConfirmDialog,
  WorkingMark,
} from '../ui'
import { SettingCard, SettingsSectionTitle } from './SettingsAtoms'

// Settings ▸ Agents ▸ Agents you add: programs that speak the Agent Client
// Protocol, which the person names and BuildDog runs in chats. Clicking an
// agent opens its form in its place. The Studio starts an agent before it
// saves it, so what is in this list has answered at least once.

const words = copy.settings.customAgentsSection
const NEW = 'new'

const said = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function CustomAgentsSection(): React.JSX.Element | null {
  const [agents, setAgents] = useState<CustomAgentListing[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [signIn, setSignIn] = useState<string | null>(null)
  const refreshPluginCatalog = useWorkspaceStore((s) => s.refreshPluginCatalog)
  const refreshCliAvailability = useWorkspaceStore((s) => s.refreshCliAvailability)
  const managed = useManagedPolicy()
  const { confirm: askFirst } = useConfirmDialog()

  const read = useCallback(async () => {
    try {
      setAgents(await agentSettingsApi.customAgentsList())
      setProblem(null)
    } catch (error) {
      setProblem(said(error))
    }
  }, [])
  useEffect(() => void read(), [read])

  // New chat reads the agents from the catalogue, and whether each is there from the availability map.
  const changed = async (): Promise<void> => {
    setOpen(null)
    await Promise.all([read(), refreshPluginCatalog().then(() => refreshCliAvailability())])
  }

  const save = async (input: CustomAgentInput): Promise<Failure | null> => {
    try {
      const saved = await agentSettingsApi.customAgentsSave(input)
      if (!saved.ok) return { message: saved.message, output: saved.output }
      setSignIn(saved.signedIn === false ? words.needsSignIn(saved.agent.name, saved.signInHint) : null)
    } catch (error) {
      return { message: said(error) }
    }
    await changed()
    return null
  }

  const remove = async (agent: CustomAgentListing): Promise<Failure | null> => {
    const sure = await askFirst({
      title: words.removeIt(agent.name),
      body: words.removeStops(agent.runningChats),
      confirmLabel: words.remove,
      tone: 'danger',
    })
    if (!sure) return null
    try {
      await agentSettingsApi.customAgentsRemove(agent.id)
    } catch (error) {
      return { message: said(error) }
    }
    setSignIn(null)
    await changed()
    return null
  }

  if (problem !== null)
    return (
      <InlineNotice
        tone="error"
        title={words.couldNotBeRead}
        hint={problem}
        action={
          <OutlineButton size="md" onClick={() => void read()}>
            {words.retry}
          </OutlineButton>
        }
      />
    )
  // A Studio that is too old to have any, or one that has not answered yet.
  if (!agents) return null

  const refusedBy = managed && !policyAllowsCustomAgents(managed.policy) ? managed.organization : null
  if (refusedBy && agents.length === 0) return null
  return (
    <section className="space-y-2">
      <SettingsSectionTitle
        action={
          refusedBy || open === NEW ? null : (
            <OutlineButton size="sm" onClick={() => setOpen(NEW)}>
              {words.add}
            </OutlineButton>
          )
        }
      >
        {words.title}
      </SettingsSectionTitle>
      {refusedBy ? <InlineNotice tone="warn">{words.notAllowed(refusedBy)}</InlineNotice> : null}
      {signIn ? <InlineNotice tone="warn">{signIn}</InlineNotice> : null}
      <SettingCard as="ul" ariaLabel={words.title}>
        {agents.map((agent) => (
          <ProviderRow
            key={agent.id}
            as="li"
            surface="card"
            icon={<CliIcon cli={agent.id} className="size-icon-lg text-[color:var(--text-default)]" />}
            name={agent.name}
            version={agent.version}
            stateLine={<ProviderStateId>{[agent.command, ...agent.args].join(' ')}</ProviderStateId>}
            expanded={open === agent.id}
            onExpandedChange={(next) => setOpen(next ? agent.id : null)}
          >
            <CustomAgentForm
              agent={agent}
              onSave={save}
              onCancel={() => setOpen(null)}
              onRemove={() => remove(agent)}
            />
          </ProviderRow>
        ))}
        {open === NEW ? (
          <li className="px-4 py-3">
            <CustomAgentForm onSave={save} onCancel={() => setOpen(null)} />
          </li>
        ) : agents.length === 0 ? (
          <li>
            <EmptyState density="list" title={words.none} />
          </li>
        ) : null}
      </SettingCard>
    </section>
  )
}

type Failure = { message: string; output?: string }

/** A variable as it is typed. One that is `saved` keeps its value until another is typed over it. */
type VariableDraft = { key: number; name: string; value: string; saved: boolean }

/** One line for each argument, passed as it is. A blank line is no argument. */
function argumentsIn(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.trim() !== '')
}

function CustomAgentForm({
  agent,
  onSave,
  onCancel,
  onRemove,
}: {
  /** The agent to change; absent for a new one. */
  agent?: CustomAgentListing
  onSave: (input: CustomAgentInput) => Promise<Failure | null>
  onCancel: () => void
  onRemove?: () => Promise<Failure | null>
}): React.JSX.Element {
  const id = useId()
  const [name, setName] = useState(agent?.name ?? '')
  const [command, setCommand] = useState(agent?.command ?? '')
  const [args, setArgs] = useState((agent?.args ?? []).join('\n'))
  const [variables, setVariables] = useState<VariableDraft[]>(() =>
    (agent?.envNames ?? []).map((variable, key) => ({ key, name: variable, value: '', saved: true })),
  )
  const [failure, setFailure] = useState<Failure | null>(null)
  const [saving, setSaving] = useState(false)

  const change = (key: number, patch: Partial<VariableDraft>): void =>
    setVariables((all) => all.map((each) => (each.key === key ? { ...each, ...patch } : each)))

  const submit = async (): Promise<void> => {
    setSaving(true)
    setFailure(null)
    const problem = await onSave({
      ...(agent ? { id: agent.id } : {}),
      name,
      command,
      args: argumentsIn(args),
      env: variables
        .filter((each) => each.name.trim() || each.value)
        .map((each) => ({
          name: each.name.trim(),
          ...(each.saved && !each.value ? {} : { value: each.value }),
        })),
    })
    setSaving(false)
    setFailure(problem)
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!saving) void submit()
      }}
    >
      <Field label={words.name} htmlFor={`${id}-name`}>
        <Input value={name} autoFocus={!agent} onChange={(event) => setName(event.currentTarget.value)} />
      </Field>
      <Field label={words.command} htmlFor={`${id}-command`} help={words.commandHelp}>
        <Input
          value={command}
          className="font-mono"
          spellCheck={false}
          onChange={(event) => setCommand(event.currentTarget.value)}
        />
      </Field>
      <Field label={words.arguments} htmlFor={`${id}-arguments`} help={words.argumentsHelp}>
        <Textarea
          value={args}
          rows={Math.min(8, Math.max(2, args.split('\n').length))}
          className="font-mono"
          spellCheck={false}
          onChange={(event) => setArgs(event.currentTarget.value)}
        />
      </Field>
      <Field label={words.variables}>
        <div role="group" aria-label={words.variables} className="space-y-2">
          {variables.map((each) => (
            <div key={each.key} className="flex items-center gap-2">
              <Input
                value={each.name}
                aria-label={words.variableName}
                placeholder={words.variableName}
                className="font-mono"
                spellCheck={false}
                readOnly={each.saved}
                onChange={(event) => change(each.key, { name: event.currentTarget.value })}
              />
              <Input
                type="password"
                autoComplete="off"
                value={each.value}
                aria-label={words.variableValue(each.name)}
                placeholder={each.saved ? words.savedValue : words.variableValue('')}
                className="font-mono"
                onChange={(event) => change(each.key, { value: event.currentTarget.value })}
              />
              <CloseIconButton
                aria-label={words.removeVariable(each.name)}
                onClick={() => setVariables((all) => all.filter((other) => other.key !== each.key))}
              />
            </div>
          ))}
          <OutlineButton
            size="sm"
            onClick={() =>
              setVariables((all) => [
                ...all,
                { key: Math.max(-1, ...all.map((each) => each.key)) + 1, name: '', value: '', saved: false },
              ])
            }
          >
            {words.addVariable}
          </OutlineButton>
        </div>
      </Field>
      {failure ? (
        <InlineNotice tone="error" title={failure.message}>
          {failure.output ? (
            <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-micro text-[color:var(--text-muted)]">
              {failure.output}
            </pre>
          ) : null}
        </InlineNotice>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton size="sm" type="submit" disabled={saving || !name.trim() || !command.trim()}>
          {agent ? words.save : words.add}
        </PrimaryButton>
        <GhostButton size="sm" onClick={onCancel}>
          {words.cancel}
        </GhostButton>
        {saving ? <WorkingMark label={words.trying} /> : null}
        {onRemove ? (
          <GhostButton
            size="sm"
            tone="danger"
            className="ml-auto"
            disabled={saving}
            onClick={() => void onRemove().then(setFailure)}
          >
            {words.remove}
          </GhostButton>
        ) : null}
      </div>
    </form>
  )
}
