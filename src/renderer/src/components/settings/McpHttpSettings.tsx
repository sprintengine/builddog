import { useState, type ReactNode } from 'react'

import type { McpHttpStatus } from '../../../../shared/mcp-http'
import { copy } from '../../../../shared/copy'
import { clientSupports } from '../../clientCapabilities'
import { accessApi } from '../../studio/access'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { confirmRevoke } from '../actions/confirmRevoke'
import { UnreadableRow } from '../actions/StateRows'
import { useRead } from '../actions/useRead'
import { CopyGlyphButton, GhostButton, InlineNotice, OutlineButton } from '../ui'
import { AddMcpClientDialog } from './AddMcpClientDialog'
import { SettingCard, SettingsRow } from './SettingsAtoms'

// Settings → MCPs: the gateway over loopback HTTP, for an MCP client that
// takes a URL. Each client gets a token of its own, named for it here, and
// "Add a client" ends on the settings to paste into it, with the URL and that
// token together: the token is kept only hashed, so this is the one time it
// can be copied.
//
// A token is minted at Studio's own desktop window only (`mcpHttp.create` is
// a window's): a web tab lists and revokes the clients, and says where a new
// one is made.
//
// The rows sit in the Automation card, under the rows it is handed (`rows`:
// the gateway and its bridge command), so the section is one list. "Add a
// client" is the HTTP row's own control.

const words = copy.settings.mcpHttpSettings
const readStatus = () => accessApi.mcpHttpStatus()

export function McpHttpSettings({ rows }: { rows?: ReactNode }) {
  const { value: status, error, reading, retry, set: setStatus } = useRead<McpHttpStatus>(readStatus)
  const [adding, setAdding] = useState(false)

  if (!status)
    return rows || error ? (
      <SettingCard>
        {rows}
        {error ? <UnreadableRow label={words.mCPOverHTTP} error={error} reading={reading} onRetry={retry} /> : null}
      </SettingCard>
    ) : null
  // The desktop's own window, which alone may mint a token.
  const mints = clientSupports('tailnet-admin')

  const now = Date.now()
  return (
    <>
      <SettingCard>
        {rows}
        {/* Whether it is on is said under the name, by the URL when there is
            one, so that the row's end holds only its buttons: in a narrow
            window the word and the button crowded the name. */}
        <SettingsRow
          label={words.mCPOverHTTP}
          help={
            <>
              {words.whatItIs} {status.url ? <span className="break-all font-mono text-meta">{status.url}</span> : null}
              {status.url || status.running ? null : `${words.off}.`}
            </>
          }
        >
          {status.url ? <CopyGlyphButton text={status.url} label={words.copyTheAddress} /> : null}
          {mints ? <OutlineButton onClick={() => setAdding(true)}>{words.addAClient}</OutlineButton> : null}
        </SettingsRow>
        {status.clients.map((client) => (
          <SettingsRow
            key={client.id}
            label={client.name}
            help={client.lastUsedAt ? words.lastUsed(formatRelativeMsAgo(client.lastUsedAt, now)) : words.notUsedYet}
          >
            <GhostButton
              tone="danger"
              onClick={() =>
                void confirmRevoke({
                  name: client.name,
                  body: words.itsTokenStopsWorkingNow,
                  act: async () => setStatus(await accessApi.mcpHttpRevoke(client.id)),
                })
              }
            >
              {words.revoke2}
            </GhostButton>
          </SettingsRow>
        ))}
      </SettingCard>
      {mints ? null : (
        <p className="text-meta text-[color:var(--text-muted)]">
          {words.makeANewMCPURL} <code>{words.studioServerMcpTokenName}</code>.
        </p>
      )}
      {status.lastError ? (
        <InlineNotice noAction="control-beside" tone="error">
          {status.lastError}
        </InlineNotice>
      ) : null}
      {adding ? <AddMcpClientDialog onStatus={setStatus} onClose={() => setAdding(false)} /> : null}
    </>
  )
}
