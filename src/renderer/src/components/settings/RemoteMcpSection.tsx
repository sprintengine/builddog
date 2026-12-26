import React from 'react'

import type { TailnetDevice, TailnetRemoteStatus, TailnetScope } from '../../../../shared/tailnet'
import { relativeSeen } from '../../../../shared/tailnet-machines'
import { CopyGlyphButton, GhostButton, LinkButton, OutlineButton, Popover, PrimaryButton } from '../ui'
import { McpGlyph } from '../ui/CapabilityGlyphs'
import { ScopePicker } from '../remote/ScopePicker'
import { clientAccessInWords } from '../remote/scopePickerModel'
import { AccessRow, RemoveAccessButton } from './AccessList'
import { SettingsRow, SettingToggle } from './SettingsAtoms'
import { mcpHttpsHelp, mcpUrlHelp, signInEnds } from './tailnetPanelModel'
import { copy } from '../../../../shared/copy'

// Settings → Remote access: the MCP clients that sign in over the tailnet.
//
// An outside client is given the URL and nothing else: it finds how to sign
// in from the endpoint itself, and the person approves it in this window
// (the sign-in arrives as a pair request, answered on the same card). Each
// one approved is a paired device with origin `oauth`, so removing or
// re-scoping it here is the same IPC a machine's row uses; its row in the list
// of who has access is not a machine's, because it is a program and several can
// sign in from one laptop.

const words = copy.settings.remoteMcpSection

/** The address to give a client on another machine, and what it needs to sign in. */
export function TailnetMcpRows({
  status,
  busy,
  onSetHttps,
}: {
  status: TailnetRemoteStatus | null
  busy: boolean
  onSetHttps: (enabled: boolean) => void
}) {
  const mcp = status?.mcp ?? null
  const https = mcp?.https ?? null
  const url = mcp?.url ?? null
  return (
    <>
      <SettingsRow label={words.mCPURL} help={mcpUrlHelp(mcp) ?? undefined} stacked={Boolean(url)}>
        {url ? (
          <div className="flex min-w-0 items-center gap-1.5">
            <code className="min-w-0 flex-1 select-all truncate font-mono text-meta text-[color:var(--text-default)]">
              {url}
            </code>
            <CopyGlyphButton text={url} label={words.copyTheMCPURL} />
          </div>
        ) : null}
      </SettingsRow>
      <SettingToggle
        label={words.hTTPSWithTailscaleServe}
        description={mcpHttpsHelp(https) ?? words.whatHttpsIsFor}
        enabled={https?.enabled ?? false}
        onChange={onSetHttps}
        disabled={busy || !status?.running || https?.state === 'starting'}
        requirement={status?.running ? undefined : words.needsRemoteControlOn}
      />
    </>
  )
}

/** A registration is a signed client id, held by the client and not here, so
 *  the only way to take them back is to stop honouring all of them. Signed-in
 *  clients are removed on their own rows. */
export function ResetRegistrationsRow({ onReset }: { onReset: () => void }) {
  return (
    <SettingsRow label={words.clientRegistrations} help={words.whatResetDoes}>
      <OutlineButton size="sm" onClick={onReset}>
        {words.reset}
      </OutlineButton>
    </SettingsRow>
  )
}

export function McpClientRow({
  device,
  now,
  busy,
  onRevoke,
  onUpdateScopes,
}: {
  device: TailnetDevice
  now: number
  busy: boolean
  onRevoke: () => void
  onUpdateScopes: (scopes: TailnetScope[]) => void
}) {
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<TailnetScope[]>(device.scopes)
  React.useEffect(() => {
    if (!open) setDraft(device.scopes)
  }, [open, device.scopes])
  const seen = relativeSeen(device.lastSeenAt, now)
  const ends = signInEnds(device.signInEndsAt ?? null, now)
  const facts: React.ReactNode[] = [
    words.kind,
    <span key="from">{device.lastPeerNode ? words.on(device.lastPeerNode) : words.notUsedYet}</span>,
    <Popover
      key="scopes"
      open={open}
      onOpenChange={setOpen}
      ariaLabel={words.whatMayDo(device.name)}
      popupRole="dialog"
      placement="bottom-start"
      className="align-baseline"
      renderTrigger={({ ref, togglePopover, triggerProps }) => (
        <LinkButton ref={ref} {...triggerProps} ink="quiet" onClick={togglePopover}>
          {words.scopes(device.scopes.length)}
        </LinkButton>
      )}
    >
      <div className="flex min-w-[280px] max-w-[340px] flex-col gap-2 px-3 py-2">
        <ScopePicker value={draft} onChange={setDraft} disabled={busy} idPrefix={`mcp-client-${device.id}`} />
        <div className="flex justify-end gap-1.5">
          <GhostButton size="sm" onClick={() => setOpen(false)}>
            {words.cancel}
          </GhostButton>
          <PrimaryButton
            size="sm"
            disabled={busy}
            onClick={() => {
              onUpdateScopes(draft)
              setOpen(false)
            }}
          >
            {words.save}
          </PrimaryButton>
        </div>
      </div>
    </Popover>,
  ]
  if (ends) facts.push(ends)
  if (seen.short) facts.push(<span title={seen.long}>{words.lastSeen(seen.short)}</span>)

  return (
    <AccessRow
      data-mcp-client={device.id}
      glyph={<McpGlyph className="size-icon-md" />}
      name={device.name}
      may={clientAccessInWords(device.scopes)}
      facts={facts}
      actions={<RemoveAccessButton name={device.name} disabled={busy} onClick={onRevoke} />}
    />
  )
}
