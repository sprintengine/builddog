import type { AutomationServerStatus } from '../../../../shared/automation'
import { STUDIO_MCP_SERVER_NAME } from '../../../../shared/product-identity'
import { accessApi } from '../../studio/access'
import { UnreadableRow } from '../actions/StateRows'
import { useRead } from '../actions/useRead'
import { CopyGlyphButton, InlineNotice } from '../ui'
import { McpHttpSettings } from './McpHttpSettings'
import { SettingCard, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import { copy as appCopy } from '../../../../shared/copy'

// Settings ▸ Remote access ▸ Automation: how a local MCP client reaches the
// always-on Studio MCP gateway. Studio agents receive it automatically; the bridge command is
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

export function AutomationServerSettings() {
  const { value: status, error, reading, retry } = useRead<AutomationServerStatus>(readStatus)
  if (!status && !error) return null

  const bridgeCommand = status?.bridgeScriptPath ? `claude mcp add builddog -- node "${status.bridgeScriptPath}"` : null

  // One row, no prose: the command that an outside MCP client needs, behind a
  // copy glyph, since a path nobody can retype is a thing to copy rather than
  // to read. It leads the one card of the section, which the gateway over HTTP
  // continues. The gateway socket's own state and path are on Advanced, beside
  // the server that hosts it (McpGatewaySocketSettings).
  return (
    // No top rule on the section: the card draws its own edge, and a section
    // rule above it doubled the boundary.
    <section className="space-y-3 pt-2">
      <SettingsSectionTitle>{appCopy.settings.automationServerSettings.automation}</SettingsSectionTitle>
      <McpHttpSettings
        rows={
          <>
            {bridgeCommand ? (
              <SettingsRow
                label={appCopy.settings.automationServerSettings.bridgeCommand}
                help={appCopy.settings.automationServerSettings.whatTheCommandDoes}
              >
                <CopyGlyphButton
                  text={bridgeCommand}
                  label={appCopy.settings.automationServerSettings.copyTheBridgeCommand}
                />
              </SettingsRow>
            ) : null}
            {error && !status ? (
              <UnreadableRow
                label={appCopy.settings.automationServerSettings.bridgeCommand}
                error={error}
                reading={reading}
                onRetry={retry}
              />
            ) : null}
          </>
        }
      />
      {status?.lastError ? (
        <InlineNotice noAction="control-beside" tone="error">
          {status.lastError}
        </InlineNotice>
      ) : null}
    </section>
  )
}
