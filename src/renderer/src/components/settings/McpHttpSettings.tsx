import { useState, type JSX } from 'react'

import type { McpHttpStatus } from '../../../../shared/mcp-http'
import { copy } from '../../../../shared/copy'
import { clientSupports } from '../../clientCapabilities'
import { accessApi } from '../../studio/access'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { confirmRevoke } from '../actions/confirmRevoke'
import { UnreadableRow } from '../actions/StateRows'
import { useRead } from '../actions/useRead'
import { CopyGlyphButton, InlineNotice } from '../ui'
import { McpGlyph } from '../ui/CapabilityGlyphs'
import { AccessRow, RemoveAccessButton, accessRead, type AccessSource } from './AccessList'
import { AddMcpClientDialog } from './AddMcpClientDialog'
import { SettingsRow } from './SettingsAtoms'

// The gateway over loopback HTTP, for an MCP client on this computer that takes
// a URL. Each client gets a token of its own, named for it here, and adding one
// ends on the settings to paste into it, with the URL and that token together:
// the token is kept only hashed, so this is the one time it can be copied.
//
// A token is minted at Studio's own desktop window only (`mcpHttp.create` is
// a window's): a web tab lists and removes the clients, and says where a new
// one is made.

const words = copy.settings.mcpHttpSettings
const readStatus = () => accessApi.mcpHttpStatus()

/** The clients for the access list, and the address for the list of ways to connect. */
export function useMcpHttpClients(): AccessSource & { address: JSX.Element | null } {
  const { value: status, error, reading, retry, set: setStatus } = useRead<McpHttpStatus>(readStatus)
  const [adding, setAdding] = useState(false)

  const read = accessRead(copy.settings.accessList.mcpClients, { value: status, error, reading, retry })
  if (!status)
    return {
      read,
      rows: [],
      add: [],
      address: error ? (
        <UnreadableRow key="http" label={words.address} error={error} reading={reading} onRetry={retry} />
      ) : null,
    }
  // The desktop's own window, which alone may mint a token.
  const mints = clientSupports('tailnet-admin')

  const now = Date.now()
  return {
    read,
    rows: status.clients.map((client) => (
      <AccessRow
        key={`http-${client.id}`}
        glyph={<McpGlyph className="size-icon-md" />}
        name={client.name}
        may={words.may}
        facts={[
          words.kind,
          client.lastUsedAt ? words.lastUsed(formatRelativeMsAgo(client.lastUsedAt, now)) : words.notUsedYet,
        ]}
        actions={
          <RemoveAccessButton
            name={client.name}
            onClick={() =>
              void confirmRevoke({
                name: client.name,
                body: words.itsTokenStopsWorkingNow,
                act: async () => setStatus(await accessApi.mcpHttpRevoke(client.id)),
              })
            }
          />
        }
      />
    )),
    add: mints
      ? [
          {
            id: 'http',
            label: words.addAClient,
            icon: <McpGlyph className="icon-sm" />,
            onSelect: () => setAdding(true),
          },
        ]
      : [],
    beside: (
      <>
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
    ),
    address: (
      <SettingsRow
        key="http"
        label={words.address}
        help={
          <>
            {words.whatItIs}
            {status.url ? <span className="block break-all font-mono text-meta">{status.url}</span> : null}
          </>
        }
      >
        {status.url ? (
          <CopyGlyphButton text={status.url} label={words.copyTheAddress} />
        ) : (
          <span className="text-body text-[color:var(--text-muted)]">{status.running ? null : words.off}</span>
        )}
      </SettingsRow>
    ),
  }
}
