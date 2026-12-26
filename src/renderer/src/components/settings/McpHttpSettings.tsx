import { useCallback, useEffect, useId, useState, type ReactNode } from 'react'

import { MCP_HTTP_CLIENT_NAME_MAX, mcpHttpClientConfig, type McpHttpStatus } from '../../../../shared/mcp-http'
import { STUDIO_MCP_SERVER_ID } from '../../../../shared/product-identity'
import { clientSupports } from '../../clientCapabilities'
import { accessApi } from '../../studio/access'
import { isImeKey } from '../../utils/imeKey'
import { formatRelativeMsAgo } from '../../utils/relativeTime'
import { Field, GhostButton, InlineNotice, Input, OutlineButton, PrimaryButton, useConfirmDialog } from '../ui'
import { SettingCard, SettingsRow } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

// Settings → MCPs: the gateway over loopback HTTP, for an MCP client that
// takes a URL. Each client gets a token of its own, named for it here, and
// "Copy MCP URL" puts the URL and that token on the clipboard together: the
// token is kept only hashed, so this is the one time it can be copied.
//
// A token is minted at Studio's own desktop window only (`mcpHttp.create` is
// a window's): a web tab lists and revokes the clients, and says where a new
// one is made.
//
// The rows sit in the Automation card, under the rows it is handed (`rows`:
// the gateway and its bridge command), so the section is one list. "Copy MCP
// URL" is the HTTP row's own control.

export function McpHttpSettings({ rows }: { rows?: ReactNode }) {
  const [status, setStatus] = useState<McpHttpStatus | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const dialog = useConfirmDialog()
  const nameId = useId()

  const refresh = useCallback(async () => {
    try {
      setStatus(await accessApi.mcpHttpStatus())
    } catch {
      // Status stays unknown; the rows do not render.
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  if (!status) return rows ? <SettingCard>{rows}</SettingCard> : null
  // The desktop's own window, which alone may mint a token.
  const mints = clientSupports('tailnet-admin')

  const create = async () => {
    if (name === null) return
    setError(null)
    try {
      const made = await accessApi.mcpHttpCreate(name)
      setStatus(made.status)
      if (!made.ok) {
        setError(made.message)
        return
      }
      await window.api.clipboardWriteText(mcpHttpClientConfig(STUDIO_MCP_SERVER_ID, made.url, made.token))
      setCopied(made.client.name)
      setName(null)
    } catch (failure) {
      setError(errorMessage(failure, copy.settings.mcpHttpSettings.theTokenCouldNotBe))
    }
  }

  const revoke = async (id: string, clientName: string) => {
    const confirmed = await dialog.confirm({
      title: copy.settings.mcpHttpSettings.revoke(clientName),
      body: copy.settings.mcpHttpSettings.itsTokenStopsWorkingNow,
      confirmLabel: copy.settings.mcpHttpSettings.revoke2,
      tone: 'danger',
    })
    if (!confirmed) return
    setCopied(null)
    setStatus(await accessApi.mcpHttpRevoke(id))
  }

  const now = Date.now()
  return (
    <>
      <SettingCard>
        {rows}
        {/* Whether it is on is said under the name, beside the URL when
            there is one, so that the row's end holds only its button: in a
            narrow window the word and the button crowded the name. */}
        <SettingsRow
          label={copy.settings.mcpHttpSettings.mCPOverHTTP}
          help={
            status.url ? (
              <span className="break-all font-mono text-meta">{status.url}</span>
            ) : status.running ? (
              copy.settings.mcpHttpSettings.on
            ) : (
              copy.settings.mcpHttpSettings.off
            )
          }
        >
          {name === null && mints ? (
            <OutlineButton
              onClick={() => {
                setCopied(null)
                setError(null)
                setName('')
              }}
            >
              {copy.settings.mcpHttpSettings.copyMCPURL}
            </OutlineButton>
          ) : null}
        </SettingsRow>
        {status.clients.map((client) => (
          <SettingsRow
            key={client.id}
            label={client.name}
            help={
              client.lastUsedAt
                ? copy.settings.mcpHttpSettings.lastUsed(formatRelativeMsAgo(client.lastUsedAt, now))
                : copy.settings.mcpHttpSettings.notUsedYet
            }
          >
            <GhostButton tone="danger" onClick={() => void revoke(client.id, client.name)}>
              {copy.settings.mcpHttpSettings.revoke2}
            </GhostButton>
          </SettingsRow>
        ))}
        {name !== null ? (
          <SettingsRow label={copy.settings.mcpHttpSettings.copyMCPURL} stacked>
            <div className="space-y-3">
              <Field label={copy.settings.mcpHttpSettings.client} htmlFor={nameId}>
                <Input
                  id={nameId}
                  value={name}
                  maxLength={MCP_HTTP_CLIENT_NAME_MAX}
                  placeholder={copy.settings.mcpHttpSettings.editor}
                  onChange={(event) => setName(event.target.value)}
                  onKeyDown={(event) => {
                    if (!isImeKey(event) && event.key === 'Enter' && name.trim()) void create()
                  }}
                />
              </Field>
              <div className="flex items-center gap-2">
                <PrimaryButton disabled={!name.trim()} onClick={() => void create()}>
                  {copy.settings.mcpHttpSettings.copyMCPURL}
                </PrimaryButton>
                <GhostButton onClick={() => setName(null)}>{copy.settings.mcpHttpSettings.cancel}</GhostButton>
              </div>
            </div>
          </SettingsRow>
        ) : null}
      </SettingCard>
      {name === null && !mints ? (
        <p className="text-meta text-[color:var(--text-muted)]">
          {copy.settings.mcpHttpSettings.makeANewMCPURL}{' '}
          <code>{copy.settings.mcpHttpSettings.studioServerMcpTokenName}</code>.
        </p>
      ) : null}
      {copied ? (
        <p role="status" className="text-meta text-[color:var(--text-muted)]">
          {copy.settings.mcpHttpSettings.copiedTheURLAndA(copied)}
        </p>
      ) : null}
      {error ? (
        <InlineNotice noAction="control-beside" tone="error">
          {error}
        </InlineNotice>
      ) : null}
      {status.lastError ? (
        <InlineNotice noAction="control-beside" tone="error">
          {status.lastError}
        </InlineNotice>
      ) : null}
    </>
  )
}
