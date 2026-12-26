import { useCallback, useEffect, useState } from 'react'

import type { AutomationServerStatus } from '../../../../shared/automation'
import { STUDIO_MCP_SERVER_NAME } from '../../../../shared/product-identity'
import { accessApi } from '../../studio/access'
import { copyToClipboardWithToast } from '../../utils/copyToClipboardWithToast'
import { IconButton, InlineNotice, Tooltip } from '../ui'
import { CopyIcon } from '../AppIcons'
import { McpHttpSettings } from './McpHttpSettings'
import { SettingCard, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import { copy as appCopy } from '../../../../shared/copy'

// Settings ▸ Remote access ▸ Automation: how a local MCP client reaches the
// always-on Studio MCP gateway. Studio agents receive it automatically; the bridge command is
// retained for external local MCP clients.

/** The gateway's status as main reports it, or null until it answers (or when it cannot). */
function useAutomationServerStatus(): AutomationServerStatus | null {
  const [status, setStatus] = useState<AutomationServerStatus | null>(null)

  const refresh = useCallback(async () => {
    try {
      setStatus(await accessApi.automationGetStatus())
    } catch {
      // Status stays unknown; the diagnostics section does not render.
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])
  return status
}

/**
 * Settings ▸ Advanced: whether the MCP gateway's socket is up, and where it
 * listens. Nothing else shows the socket's path, so it sits beside the server
 * that hosts it.
 */
export function McpGatewaySocketSettings() {
  const status = useAutomationServerStatus()
  if (!status) return null
  return (
    <SettingCard>
      <SettingsRow
        label={STUDIO_MCP_SERVER_NAME}
        help={
          status.running && status.socketPath ? (
            <span className="break-all font-mono text-meta">{status.socketPath}</span>
          ) : (
            appCopy.settings.automationServerSettings.notRunning
          )
        }
      >
        <span className="text-body text-[color:var(--text-muted)]">
          {status.running
            ? appCopy.settings.automationServerSettings.alwaysOn
            : appCopy.settings.automationServerSettings.off}
        </span>
      </SettingsRow>
    </SettingCard>
  )
}

export function AutomationServerSettings() {
  const status = useAutomationServerStatus()
  if (!status) return null

  const bridgeCommand = status.bridgeScriptPath ? `claude mcp add builddog -- node "${status.bridgeScriptPath}"` : null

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
              <SettingsRow label={appCopy.settings.automationServerSettings.bridgeCommand}>
                <Tooltip content={appCopy.settings.automationServerSettings.copyTheBridgeCommand}>
                  <IconButton
                    aria-label={appCopy.settings.automationServerSettings.copyTheBridgeCommand}
                    onClick={() => void copyToClipboardWithToast(bridgeCommand)}
                  >
                    <CopyIcon className="icon-sm" />
                  </IconButton>
                </Tooltip>
              </SettingsRow>
            ) : null}
          </>
        }
      />
      {status.lastError ? (
        <InlineNotice noAction="control-beside" tone="error">
          {status.lastError}
        </InlineNotice>
      ) : null}
    </section>
  )
}
