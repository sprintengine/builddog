import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ConversationApprovalRule } from '../../../../shared/conversation/approvalRules'
import type { MeshApprovalRulesResult } from '../../../../shared/tailnet-mesh'
import { GhostButton, InlineNotice, SettingCard, SettingRow, Spinner } from '../ui'
import { windowChatServices } from '../panels/agentChat/windowChat'
import { SettingsSectionTitle } from './SettingsAtoms'
import {
  approvalRuleServers,
  environmentApprovalRules,
  revokeEnvironmentApprovalRule,
} from '../../studio/environmentChatRecords'
import { environmentStudioAvailable, pairedTarget, type EnvironmentTarget } from '../../studio/environmentStudio'
import { useEnvironments } from '../../hooks/useEnvironments'
import { tailnetApi } from '../../studio/tailnet'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

export function ConversationApprovalSettings() {
  const [rules, setRules] = useState<ConversationApprovalRule[]>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState<string>()
  const load = useCallback(async () => {
    try {
      setError(undefined)
      const result = await windowChatServices().approvalRules.list()
      if (!result.ok) throw new Error(result.message)
      setRules(result.rules)
    } catch (failure) {
      setError(errorMessage(failure))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  async function revoke(rule: ConversationApprovalRule) {
    setBusy(rule.id)
    try {
      const result = await windowChatServices().approvalRules.revoke(rule.id)
      if (!result.ok) throw new Error(result.message)
      await load()
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(undefined)
    }
  }
  return (
    <section className="space-y-3 pt-2" aria-labelledby="conversation-permissions-title">
      <SettingsSectionTitle id="conversation-permissions-title" count={rules?.length}>
        {copy.settings.conversationApprovalSettings.rememberedChatPermissions}
      </SettingsSectionTitle>
      {error ? (
        <InlineNotice
          tone="error"
          action={
            <GhostButton size="inline" onClick={() => void load()}>
              {copy.settings.conversationApprovalSettings.retry}
            </GhostButton>
          }
        >
          {error}
        </InlineNotice>
      ) : !rules ? (
        <Spinner label={copy.settings.conversationApprovalSettings.loadingChatPermissions} />
      ) : rules.length ? (
        <SettingCard>
          {rules.map((rule) => (
            <SettingRow key={rule.id} label={rule.label} help={rule.workspaceRoot}>
              <GhostButton
                size="sm"
                aria-label={copy.settings.conversationApprovalSettings.revoke(rule.label)}
                disabled={Boolean(busy)}
                onClick={() => void revoke(rule)}
              >
                {busy === rule.id
                  ? copy.settings.conversationApprovalSettings.removing
                  : copy.settings.conversationApprovalSettings.revoke2}
              </GhostButton>
            </SettingRow>
          ))}
        </SettingCard>
      ) : (
        <p className="text-body text-[color:var(--sem-color-text-muted)]">
          {copy.settings.conversationApprovalSettings.noRememberedPermissions}
        </p>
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
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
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
  async function revoke(machine: MachineRules, ruleId: string) {
    setBusy(`${machine.target.route}:${ruleId}`)
    try {
      setError(undefined)
      const result = await revokeEnvironmentApprovalRule(machine.target, ruleId)
      if (!result.ok) throw new Error(result.message)
      const next = await read(machine.target, machine.held)
      setMachines((current) => current.map((entry) => (entry.target.route === machine.target.route ? next : entry)))
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(undefined)
    }
  }
  const shown = machines.filter((machine) => !machine.held || !machine.answer.ok || machine.answer.rules.length > 0)
  if (shown.length === 0) return null
  return (
    <div className="space-y-3 pt-2">
      {error ? (
        <InlineNotice noAction="control-beside" tone="error">
          {error}
        </InlineNotice>
      ) : null}
      {shown.map((machine) => {
        const answer = machine.answer
        const rules = answer.ok ? answer.rules : null
        const name = machine.target.name
        return (
          <div key={machine.target.route} className="space-y-2">
            <SettingsSectionTitle count={rules?.length}>
              {copy.settings.conversationApprovalSettings.on}
              {name}
            </SettingsSectionTitle>
            {!answer.ok ? (
              <p className="text-body text-[color:var(--sem-color-text-muted)]">{answer.message}</p>
            ) : answer.rules.length ? (
              <SettingCard>
                {answer.rules.map((rule) => (
                  <SettingRow key={rule.id} label={rule.label} help={rule.project}>
                    <GhostButton
                      size="sm"
                      aria-label={copy.settings.conversationApprovalSettings.revokeOn(rule.label, name)}
                      disabled={Boolean(busy)}
                      onClick={() => void revoke(machine, rule.id)}
                    >
                      {busy === `${machine.target.route}:${rule.id}`
                        ? copy.settings.conversationApprovalSettings.removing
                        : copy.settings.conversationApprovalSettings.revoke2}
                    </GhostButton>
                  </SettingRow>
                ))}
              </SettingCard>
            ) : (
              <p className="text-body text-[color:var(--sem-color-text-muted)]">
                {copy.settings.conversationApprovalSettings.noRememberedPermissions}
              </p>
            )}
          </div>
        )
      })}
    </div>
  )
}
