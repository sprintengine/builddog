import React, { useEffect, useId, useRef, useState } from 'react'

import type {
  CustomAgentInput,
  CustomAgentListing,
  CustomAgentSaveResult,
  RegistryAgent,
} from '../../../../../packages/studio-protocol/src/public'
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
  MicroChip,
  OutlineButton,
  PrimaryButton,
  ProviderRow,
  ProviderStateId,
  Textarea,
  useConfirmDialog,
} from '../ui'
import { Modal, ModalBody, ModalHeader } from '../ui/Modal'
import { plainError } from '../../utils/plainError'
import { reportDone } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { UnreadableRow, WaitingLine } from '../actions/StateRows'
import { useRead } from '../actions/useRead'
import { AgentRegistryList } from './AgentRegistryList'
import { SettingCard, SettingsSectionTitle } from './SettingsAtoms'
import { useInstallsRefusal } from '../../studio/installsPolicy'

// Settings ▸ Agents ▸ Agents you add: programs that speak the Agent Client
// Protocol, which BuildDog runs in chats. The person installs one from the
// public registry (AgentRegistryList), or names a command, both in one dialog. Clicking an
// agent opens its form in its place. The Studio starts an agent before it
// saves it, so what is in this list has answered at least once.

const words = copy.settings.customAgentsSection
const NEW = 'new'
const REGISTRY = 'registry'
const readAgents = () => agentSettingsApi.customAgentsList()

type Installable = { id: string; name: string; version: string }

/**
 * An install of an agent, and what the section has open. Called by the panel
 * rather than the section, which unmounts with its tab: an install takes a
 * while, and it must still be there, or say how it ended, when the person
 * comes back.
 */
export function useCustomAgentInstall() {
  const [open, setOpen] = useState<string | null>(null)
  const [signIn, setSignIn] = useState<string | null>(null)
  const [installing, setInstalling] = useState<Installable | null>(null)
  const [notInstalled, setNotInstalled] = useState<(Failure & { name: string }) | null>(null)
  // How many installs have ended. The lists are read again after each.
  const [ended, setEnded] = useState(0)
  const refreshPluginCatalog = useWorkspaceStore((s) => s.refreshPluginCatalog)
  const refreshCliAvailability = useWorkspaceStore((s) => s.refreshCliAvailability)

  // New chat reads the agents from the catalogue, and whether each is there from the availability map.
  const refreshNewChat = () => refreshPluginCatalog().then(() => refreshCliAvailability())

  const saved = (result: Extract<CustomAgentSaveResult, { ok: true }>): void => {
    setNotInstalled(null)
    setSignIn(result.signedIn === false ? words.needsSignIn(result.agent.name, result.signInHint) : null)
  }

  /** Installs an agent of the registry, or brings an installed one to its version there. */
  const install = async (agent: Installable): Promise<void> => {
    setInstalling(agent)
    setNotInstalled(null)
    try {
      const result = await agentSettingsApi.customAgentsInstall(agent.id, agent.version)
      if (result.ok) {
        saved(result)
        setOpen(null)
        reportDone(words.registry.isReady(agent.name), words.registry.pickItInNewChat)
        await refreshNewChat()
      } else setNotInstalled({ name: agent.name, message: plainError(result.message).text, output: result.output })
    } catch (error) {
      setNotInstalled({ name: agent.name, message: plainError(error).text })
    }
    setInstalling(null)
    setEnded((count) => count + 1)
  }

  /** Forgets how the last install or save went. */
  const clear = (): void => {
    setNotInstalled(null)
    setSignIn(null)
  }

  return { open, setOpen, signIn, installing, notInstalled, ended, refreshNewChat, saved, clear, install }
}

export function CustomAgentsSection({
  run,
}: {
  run: ReturnType<typeof useCustomAgentInstall>
}): React.JSX.Element | null {
  const { open, setOpen, signIn, notInstalled, ended, refreshNewChat, install } = run
  const installing = run.installing?.id ?? null
  const { value: listed, error: unreadable, reading, retry: read } = useRead(readAgents)
  const agents = listed ?? undefined
  const managed = useManagedPolicy()
  const installsRefused = useInstallsRefusal()
  const { confirm: askFirst } = useConfirmDialog()
  const dialogTitle = useId()

  // An agent's version in the registry may be another one after a failure, too.
  const seen = useRef(ended)
  useEffect(() => {
    if (seen.current === ended) return
    seen.current = ended
    read()
  }, [ended, read])

  const changed = async (): Promise<void> => {
    setOpen(null)
    read()
    await refreshNewChat()
  }

  const save = async (input: CustomAgentInput): Promise<Failure | null> => {
    try {
      const saved = await agentSettingsApi.customAgentsSave(input)
      if (!saved.ok) return { message: plainError(saved.message).text, output: saved.output }
      run.saved(saved)
    } catch (error) {
      return { message: plainError(error).text }
    }
    await changed()
    return null
  }

  const installFirst = async (agent: RegistryAgent): Promise<void> => {
    const sure = await askFirst({
      title: words.registry.installIt(agent.name),
      body: words.registry.runsCodeFrom(agent.publisher),
      confirmLabel: words.registry.install,
    })
    if (sure) await install(agent)
  }

  const remove = async (agent: CustomAgentListing): Promise<void> => {
    const did = await confirmAction({
      title: words.removeIt(agent.name),
      body: words.removeStops(agent.runningChats),
      confirmLabel: words.remove,
      pendingLabel: words.removing,
      failed: words.couldNotRemove(agent.name),
      act: () => agentSettingsApi.customAgentsRemove(agent.id),
    })
    if (!did) return
    run.clear()
    await changed()
  }

  // A Studio that is too old to have any, or one that has not answered yet.
  if (!agents && !unreadable) return null

  const refusedBy = managed && !policyAllowsCustomAgents(managed.policy) ? managed.organization : null
  if (refusedBy && agents?.length === 0) return null
  const installed = new Set(
    (agents ?? []).flatMap(({ source }) => (source.kind === 'registry' ? [source.agentId] : [])),
  )
  const adding = open === REGISTRY || open === NEW
  const close = () => setOpen(null)
  const failed = notInstalled ? (
    <InlineNotice
      noAction="control-beside"
      tone="error"
      title={words.registry.couldNotInstall(notInstalled.name)}
      hint={notInstalled.message}
    >
      <Printed output={notInstalled.output} />
    </InlineNotice>
  ) : null
  const add = (
    <OutlineButton size="sm" onClick={() => setOpen(REGISTRY)}>
      {words.add}
    </OutlineButton>
  )
  return (
    <section className="space-y-2">
      <SettingsSectionTitle action={refusedBy || agents?.length === 0 ? null : add}>{words.title}</SettingsSectionTitle>
      {refusedBy ? <InlineNotice tone="warn">{words.notAllowed(refusedBy)}</InlineNotice> : null}
      {signIn ? <InlineNotice tone="warn">{signIn}</InlineNotice> : null}
      {adding ? null : failed}
      {/* The dialog may be closed while it goes on. */}
      {!adding && run.installing ? <WaitingLine label={words.registry.installing(run.installing.name)} /> : null}
      <Modal open={adding} onClose={close} labelledBy={dialogTitle} size="standard">
        <ModalHeader
          title={open === NEW ? words.registry.ownCommand : words.add}
          titleId={dialogTitle}
          onClose={close}
        />
        <ModalBody className="space-y-3">
          {failed}
          {/* With no list to install from, the dialog opens on a command of the person's own. */}
          {installsRefused ? <InlineNotice tone="warn">{installsRefused}</InlineNotice> : null}
          {open === NEW ? (
            <CustomAgentForm onSave={save} onCancel={close} />
          ) : (
            <SettingCard>
              <AgentRegistryList
                installed={installed}
                installing={installing}
                search={run.installing?.name}
                ended={ended}
                onInstall={(agent) => void installFirst(agent)}
                onCommand={() => setOpen(NEW)}
              />
            </SettingCard>
          )}
        </ModalBody>
      </Modal>
      {!agents && unreadable ? (
        <SettingCard>
          <UnreadableRow label={words.title} error={unreadable} reading={reading} onRetry={read} />
        </SettingCard>
      ) : (
        <SettingCard as="ul" ariaLabel={words.title}>
          {(agents ?? []).map((agent) => (
            <ProviderRow
              key={agent.id}
              as="li"
              surface="card"
              icon={<CliIcon cli={agent.id} className="size-icon-lg text-[color:var(--text-default)]" />}
              name={agent.name}
              version={agent.version}
              stateLine={
                agent.source.kind === 'registry' ? (
                  <>
                    {words.registry.fromTheRegistry}
                    {agent.update ? (
                      <>
                        {' '}
                        <MicroChip>{words.registry.updateAvailable(agent.update)}</MicroChip>
                      </>
                    ) : null}
                  </>
                ) : (
                  <ProviderStateId>{[agent.command, ...agent.args].join(' ')}</ProviderStateId>
                )
              }
              actions={<UpdateButton agent={agent} installing={installing} onUpdate={install} />}
              expanded={open === agent.id}
              onExpandedChange={(next) => setOpen(next ? agent.id : null)}
            >
              <CustomAgentForm
                agent={agent}
                onSave={save}
                onCancel={() => setOpen(null)}
                onRemove={() => void remove(agent)}
              />
            </ProviderRow>
          ))}
          {agents?.length === 0 ? (
            <li>
              <EmptyState density="list" title={words.none} body={words.whatTheyAre} action={add} />
            </li>
          ) : null}
        </SettingCard>
      )}
    </section>
  )
}

function UpdateButton({
  agent,
  installing,
  onUpdate,
}: {
  agent: CustomAgentListing
  /** The registry's id of the agent that is being installed now. */
  installing: string | null
  onUpdate: (agent: Installable) => Promise<void>
}): React.JSX.Element | null {
  const { source, update, name } = agent
  if (source.kind !== 'registry' || !update) return null
  return (
    <OutlineButton
      size="xs"
      busy={installing === source.agentId}
      disabled={installing !== null}
      onClick={() => void onUpdate({ id: source.agentId, name, version: update })}
    >
      {installing === source.agentId ? words.registry.updating : words.registry.update}
    </OutlineButton>
  )
}

/** The last lines that a program printed, where there are any. */
function Printed({ output }: { output?: string }): React.JSX.Element | null {
  if (!output) return null
  return (
    <pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-micro text-[color:var(--text-muted)]">
      {output}
    </pre>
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
  onRemove?: () => void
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
      {agent?.source.kind === 'registry' ? null : (
        <>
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
        </>
      )}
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
        <InlineNotice noAction="control-beside" tone="error" title={failure.message}>
          <Printed output={failure.output} />
        </InlineNotice>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton size="sm" type="submit" busy={saving} disabled={saving || !name.trim() || !command.trim()}>
          {agent ? words.save : words.add}
        </PrimaryButton>
        <GhostButton size="sm" onClick={onCancel}>
          {words.cancel}
        </GhostButton>
        {saving ? <WaitingLine label={words.trying} /> : null}
        {onRemove ? (
          <GhostButton size="sm" tone="danger" className="ml-auto" disabled={saving} onClick={onRemove}>
            {words.remove}
          </GhostButton>
        ) : null}
      </div>
    </form>
  )
}
