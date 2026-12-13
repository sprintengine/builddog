import { useCallback, useEffect, useState } from 'react'

import type { AutomationServerStatus } from '../../../../shared/automation'
import { accessApi } from '../../studio/access'
import { IconButton, InlineNotice, Tooltip } from '../ui'
import { CopyIcon } from '../AppIcons'
import { McpHttpSettings } from './McpHttpSettings'
import { SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import { copy as appCopy } from '../../../../shared/copy'

// Settings ▸ Remote access ▸ Automation: how a local MCP client reaches the
// always-on Studio MCP gateway. Studio agents receive it automatically; the bridge command is
// retained for external local MCP clients.

export function AutomationServerSettings() {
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

  if (!status) return null

  const bridgeCommand = status.bridgeScriptPath
    ? `claude mcp add sprintengine-studio -- node "${status.bridgeScriptPath}"`
    : null

  // One row, no prose: the command that an outside MCP client needs, behind a
  // copy glyph, since a path nobody can retype is a thing to copy rather than
  // to read. It leads the one card of the section, which the gateway over HTTP
  // continues. The row that said the server is running went when Settings was
  // regrouped (owner, 2026-12-13): the server is shown once, on Advanced.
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
                    onClick={() => void window.api.clipboardWriteText(bridgeCommand)}
                  >
                    <CopyIcon className="icon-sm" />
                  </IconButton>
                </Tooltip>
              </SettingsRow>
            ) : null}
          </>
        }
      />
      {status.lastError ? <InlineNotice tone="error">{status.lastError}</InlineNotice> : null}
    </section>
  )
}
