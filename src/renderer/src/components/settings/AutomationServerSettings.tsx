import type React from 'react'

import type { AutomationServerStatus } from '../../../../shared/automation'
import { STUDIO_MCP_SERVER_NAME } from '../../../../shared/product-identity'
import { accessApi } from '../../studio/access'
import { UnreadableRow } from '../actions/StateRows'
import { useRead } from '../actions/useRead'
import { CopyGlyphButton, InlineNotice } from '../ui'
import { AccessList } from './AccessList'
import { useMcpHttpClients } from './McpHttpSettings'
import { SettingCard, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import { copy as appCopy } from '../../../../shared/copy'

// How an MCP client reaches the always-on Studio MCP gateway. Studio agents receive it automatically; the bridge command is
// retained for external local MCP clients.

const readStatus = () => accessApi.automationGetStatus()

/**
 * Settings ▸ Advanced: whether the MCP gateway's socket is up, and where it
 * listens. Nothing else gives the socket's path, so the row copies it, beside
 * the server that hosts it.
 */
export function McpGatewaySocketSettings() {
  const { value: status, error, reading, retry } = useRead<AutomationServerStatus>(readStatus)
  if (!status)
    return error ? (
      <SettingCard>
        <UnreadableRow label={STUDIO_MCP_SERVER_NAME} error={error} reading={reading} onRetry={retry} />
      </SettingCard>
    ) : null
  return (
    <SettingCard>
      <SettingsRow
        label={STUDIO_MCP_SERVER_NAME}
        help={
          status.running
            ? appCopy.settings.automationServerSettings.whereAgentsReachIt
            : appCopy.settings.automationServerSettings.notRunning
        }
      >
        <span className="text-body text-[color:var(--text-muted)]">
          {status.running
            ? appCopy.settings.automationServerSettings.alwaysOn
            : appCopy.settings.automationServerSettings.off}
        </span>
        {status.running && status.socketPath ? (
          <CopyGlyphButton text={status.socketPath} label={appCopy.settings.automationServerSettings.copyItsAddress} />
        ) : null}
      </SettingsRow>
    </SettingCard>
  )
}

/**
 * Settings ▸ Remote access ▸ Connect an MCP client: what to give a client, by
 * where it runs. `tailnet` is the rows for one on another machine, and `last`
 * what is about all of them; a web tab has neither. The gateway socket's own
 * state and path are on Advanced, beside the server that hosts it
 * (McpGatewaySocketSettings).
 */
export function ConnectMcpClient({
  address,
  tailnet,
  last,
}: {
  /** The address for a client on this computer (`useMcpHttpClients`). */
  address: React.ReactNode
  tailnet?: React.ReactNode
  last?: React.ReactNode
}) {
  const { value: status, error, reading, retry } = useRead<AutomationServerStatus>(readStatus)
  const words = appCopy.settings.automationServerSettings
  const bridgeCommand = status?.bridgeScriptPath ? `claude mcp add builddog -- node "${status.bridgeScriptPath}"` : null
  if (!address && !tailnet && !last && !bridgeCommand && !error) return null

  return (
    <section className="space-y-2">
      <SettingsSectionTitle>{words.automation}</SettingsSectionTitle>
      <SettingCard>
        {/* A copy glyph and no path: nobody can retype it, so it is a thing to
            copy rather than to read. */}
        {bridgeCommand ? (
          <SettingsRow label={words.bridgeCommand} help={words.whatTheCommandDoes}>
            <CopyGlyphButton text={bridgeCommand} label={words.copyTheBridgeCommand} />
          </SettingsRow>
        ) : null}
        {error && !status ? (
          <UnreadableRow label={words.bridgeCommand} error={error} reading={reading} onRetry={retry} />
        ) : null}
        {address}
        {tailnet}
        {last}
      </SettingCard>
      {status?.lastError ? (
        <InlineNotice noAction="control-beside" tone="error">
          {status.lastError}
        </InlineNotice>
      ) : null}
    </section>
  )
}

/** A web tab's half of the page: the MCP clients on the server's own computer, and how to connect one. */
export function LocalMcpAccess() {
  const clients = useMcpHttpClients()
  return (
    <>
      <AccessList
        title={appCopy.settings.accessList.mcpClients}
        nobody={appCopy.settings.accessList.noMcpClients}
        sources={[clients]}
      />
      <ConnectMcpClient address={clients.address} />
    </>
  )
}
