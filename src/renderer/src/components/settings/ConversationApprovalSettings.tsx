import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ConversationApprovalRule } from '../../../../shared/conversation/approvalRules'
import type { MeshApprovalRulesResult } from '../../../../shared/tailnet-mesh'
import { plainError } from '../../utils/plainError'
import { UnreadableRow, WaitingLine } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { useRead } from '../actions/useRead'
import { EmptyState, GhostButton, SettingCard, SettingRow } from '../ui'
import { windowChatServices } from '../panels/agentChat/windowChat'
import { SettingsSectionTitle } from './SettingsAtoms'
import {
  approvalRuleServers,
  environmentApprovalRules,
  revokeEnvironmentApprovalRule,
} from '../../studio/environmentChatRecords'
import { environmentStudioAvailable, pairedTarget, type EnvironmentTarget } from '../../studio/environmentStudio'
import { useMachineManagedPolicy } from '../../studio/machineManagedPolicy'
import { useManagedPolicy, type WindowManagedPolicy } from '../../studio/managedPolicy'
import { policyPermissionCap } from '../../../../shared/policy/policy-limits'
import { useEnvironments } from '../../hooks/useEnvironments'
import { tailnetApi } from '../../studio/tailnet'
import { copy } from '../../../../shared/copy'

const words = copy.settings.conversationApprovalSettings

/** Said over a machine's rules while its managed policy asks every time: they are kept, and answer nothing. */
function RulesOnHold({ managed }: { managed: WindowManagedPolicy | null }) {
  if (policyPermissionCap(managed?.policy ?? null) !== 'manual') return null
  return <p className="text-meta text-[color:var(--text-muted)]">{words.onHold(managed!.organization)}</p>
}

/** The same for another machine's rules, by that machine's own policy. */
function MachineRulesOnHold({ target }: { target: EnvironmentTarget }) {
  return <RulesOnHold managed={useMachineManagedPolicy(target.route, target.name)} />
}

const readRules = async (): Promise<ConversationApprovalRule[]> => {
  const answer = await windowChatServices().approvalRules.list()
  if (!answer.ok) throw new Error(answer.message)
  return answer.rules
}

export function ConversationApprovalSettings() {
  const { value: rules, error, reading, retry, set: setRules } = useRead(readRules)
  const managed = useManagedPolicy()
  const action = useAction()
  // The rule leaves the list only once it is revoked, and a failure leaves the list as it was.
  const revoke = (rule: ConversationApprovalRule) =>
    void action.run({
      key: rule.id,
      failed: words.couldNotRevoke(rule.label),
      act: () => windowChatServices().approvalRules.revoke(rule.id),
      done: () => {
        setRules((rules ?? []).filter((each) => each.id !== rule.id))
        retry()
      },
    })
  return (
    <section className="space-y-3 pt-2" aria-labelledby="conversation-permissions-title">
      <SettingsSectionTitle id="conversation-permissions-title" count={rules?.length}>
        {words.rememberedChatPermissions}
      </SettingsSectionTitle>
      {rules?.length ? <RulesOnHold managed={managed} /> : null}
      {error && !rules ? (
        <SettingCard>
          <UnreadableRow label={words.rememberedChatPermissions} error={error} reading={reading} onRetry={retry} />
        </SettingCard>
      ) : !rules ? (
        <WaitingLine label={words.loadingChatPermissions} />
      ) : rules.length ? (
        <SettingCard>
          {rules.map((rule) => (
            <SettingRow key={rule.id} label={rule.label} help={rule.workspaceRoot}>
              <GhostButton
                size="sm"
                aria-label={words.revoke(rule.label)}
                busy={action.busy(rule.id)}
                onClick={() => revoke(rule)}
              >
                {action.busy(rule.id) ? words.removing : words.revoke2}
              </GhostButton>
            </SettingRow>
          ))}
        </SettingCard>
      ) : (
        <SettingCard>
          <EmptyState density="list" title={words.noRememberedPermissions} />
        </SettingCard>
      )}
      <MachineApprovalRules />
    </section>
  )
}

type MachineRules = {
  target: EnvironmentTarget
  /** A server that this desktop holds, which is listed only when it has rules or could not say. */
  held: boolean
  /** Its rules, or why they could not be read. */
  answer: MeshApprovalRulesResult
}

/**
 * The "always allow" rules that the chats on every other machine run with,
 * beside this computer's: a chat there asks its own machine's rules, not
 * these, so they are listed under that machine and revoked there
 * (`approval-rules`). Those are each paired desktop, and each WSL
 * distribution, SSH machine and container that this desktop holds and that
 * answers now. A paired desktop that does not share them is said so, and one
 * that cannot be reached says why. A server that this desktop holds is
 * listed only when it has a rule, or when it could not say: a container is
 * made for each chat that asks for one, and a heading over nothing for each
 * would bury the rules. A pairing that may only follow its chats sees the
 * Revoke refused in that machine's words.
 */
function MachineApprovalRules() {
  const environments = useEnvironments()
  // Read again when the servers that answer change, not each time a machine's words do.
  const serversKey = JSON.stringify(environmentStudioAvailable() ? approvalRuleServers(environments) : [])
  const servers = useMemo(() => JSON.parse(serversKey) as EnvironmentTarget[], [serversKey])
  const [machines, setMachines] = useState<MachineRules[]>([])
  const action = useAction()
  const asked = useRef(0)
  const read = useCallback(
    async (target: EnvironmentTarget, held: boolean): Promise<MachineRules> => ({
      target,
      held,
      answer: await environmentApprovalRules(target),
    }),
    [],
  )
  const load = useCallback(async () => {
    if (!environmentStudioAvailable()) return
    const ticket = ++asked.current
    const connections = await tailnetApi.meshListConnections().catch(() => [])
    const paired = Array.isArray(connections)
      ? connections.map((connection) => pairedTarget({ id: connection.id, machineName: connection.machineName }))
      : []
    const answers = await Promise.all([
      ...paired.map((target) => read(target, false)),
      ...servers.map((target) => read(target, true)),
    ])
    // A read that lands after a newer one is dropped.
    if (ticket === asked.current) setMachines(answers)
  }, [read, servers])
  useEffect(() => {
    void load()
  }, [load])
  const revoke = (machine: MachineRules, rule: { id: string; label: string }) =>
    void action.run({
      key: `${machine.target.route}:${rule.id}`,
      failed: words.couldNotRevoke(rule.label),
      act: () => revokeEnvironmentApprovalRule(machine.target, rule.id),
      done: () =>
        void read(machine.target, machine.held).then((next) =>
          setMachines((current) =>
            current.map((entry) => (entry.target.route === machine.target.route ? next : entry)),
          ),
        ),
    })
  const shown = machines.filter((machine) => !machine.held || !machine.answer.ok || machine.answer.rules.length > 0)
  if (shown.length === 0) return null
  return (
    <div className="space-y-3 pt-2">
      {shown.map((machine) => {
        const answer = machine.answer
        const rules = answer.ok ? answer.rules : null
        const name = machine.target.name
        return (
          <div key={machine.target.route} className="space-y-2">
            <SettingsSectionTitle count={rules?.length}>
              {words.on}
              {name}
            </SettingsSectionTitle>
            {rules?.length ? <MachineRulesOnHold target={machine.target} /> : null}
            {!answer.ok ? (
              <SettingCard>
                <UnreadableRow
                  label={words.rememberedChatPermissions}
                  error={plainError(answer.message)}
                  onRetry={() => void load()}
                />
              </SettingCard>
            ) : answer.rules.length ? (
              <SettingCard>
                {answer.rules.map((rule) => (
                  <SettingRow key={rule.id} label={rule.label} help={rule.project}>
                    <GhostButton
                      size="sm"
                      aria-label={words.revokeOn(rule.label, name)}
                      busy={action.busy(`${machine.target.route}:${rule.id}`)}
                      disabled={action.busy(`${machine.target.route}:${rule.id}`)}
                      onClick={() => revoke(machine, rule)}
                    >
                      {action.busy(`${machine.target.route}:${rule.id}`) ? words.removing : words.revoke2}
                    </GhostButton>
                  </SettingRow>
                ))}
              </SettingCard>
            ) : (
              <SettingCard>
                <EmptyState density="list" title={words.noRememberedPermissions} />
              </SettingCard>
            )}
          </div>
        )
      })}
    </div>
  )
}
