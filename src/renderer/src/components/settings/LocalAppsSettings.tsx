import { useEffect, useRef, useState } from 'react'

import type {
  StudioLocalAppOfferView,
  StudioLocalAppToolset,
  StudioLocalAppsStatus,
} from '../../../../shared/studio-local-apps'
import { copy } from '../../../../shared/copy'
import { accessApi } from '../../studio/access'
import { formatRelativeMsAgo, relativeFromNow } from '../../utils/relativeTime'
import { reportDone } from '../../utils/reportFailure'
import { confirmRevoke } from '../actions/confirmRevoke'
import { UnreadableRow } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { useRead } from '../actions/useRead'
import { Field, GhostButton, InlineNotice, OutlineButton, Select } from '../ui'
import { PRESET_CHIP_LABEL } from '../workspace/agentComposer/agentSpawnShared'
import { REACH_ITEMS, scopeWords } from './localAppsModel'
import { PairAppDialog } from './PairAppDialog'
import { SettingCard, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'

// Settings → Agents, under the MCP gateway: the applications on this machine
// paired with Studio's owner socket (the Studio RPC that @builddog/agent-sdk
// speaks). Each row says what the app may do — its scopes, and the loosest
// preset its chats may run on — and whether it is connected, and revokes it.
// Pairing mints a one-time code the app presents once; the code is shown here
// that once and is never readable again.

const words = copy.settings.localAppsSettings

const TOOLSET_STATE: Record<StudioLocalAppToolset['state'], string> = {
  offered: words.offered,
  reconnecting: words.reconnecting,
  not_offered: words.notOfferedNow,
}

/** One line per toolset an app gives agents: its name, how many tools, and whether it is there now. */
function toolsetsLine(toolsets: StudioLocalAppToolset[]): string {
  return toolsets
    .map(
      (toolset) =>
        `${toolset.title} (${toolset.name}) · ${words.toolCount(toolset.tools)} · ${TOOLSET_STATE[toolset.state]}`,
    )
    .join('\n')
}

/** One keyed function, so that a read that fails can be asked for again. */
const readStatus = () => accessApi.studioLocalAppsStatus()

export function LocalAppsSettings() {
  const {
    value: status,
    error: unreadable,
    reading,
    retry,
    set: setStatus,
  } = useRead<StudioLocalAppsStatus>(readStatus)
  const [pairing, setPairing] = useState(false)
  const [minted, setMinted] = useState<StudioLocalAppOfferView | null>(null)
  const mintedNow = useRef<StudioLocalAppOfferView | null>(null)
  mintedNow.current = minted
  const [now, setNow] = useState(() => Date.now())
  const action = useAction()

  useEffect(
    () =>
      accessApi.onStudioLocalAppsChanged((next) => {
        setStatus(next)
        // A code redeemed or cancelled from anywhere is no longer one to show,
        // and an app that has just used it is the news the person waits for.
        const shown = mintedNow.current?.offer
        if (!shown || next.offers.some((offer) => offer.id === shown.id)) return
        setMinted(null)
        setPairing(false)
        if (next.apps.some((app) => app.name === shown.name)) reportDone(words.appIsPaired(shown.name))
      }),
    [setStatus],
  )

  // Ticks only while a code's expiry is on screen.
  useEffect(() => {
    if (!status?.offers.length) return undefined
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [status?.offers.length])

  if (!status)
    return unreadable ? (
      <section className="space-y-3 pt-2">
        <SettingsSectionTitle>{words.localApps}</SettingsSectionTitle>
        <SettingCard>
          <UnreadableRow label={words.localApps} error={unreadable} reading={reading} onRetry={retry} />
        </SettingCard>
      </section>
    ) : null

  const empty = status.apps.length === 0 && status.offers.length === 0
  // Pairing and revoking belong to the Studio serving the socket. Another one
  // on the same profile (a second dev build) would write the same store under
  // it, so here they are shown and not offered.
  const elsewhere = !status.running && status.lastError !== null

  const revoke = (id: string, name: string) =>
    void confirmRevoke({
      name,
      body: words.itSDisconnectedAtOnce,
      act: async () => setStatus(await accessApi.studioLocalAppsRevoke(id)),
    })

  return (
    <section className="space-y-3 pt-2">
      <SettingsSectionTitle
        action={
          <OutlineButton
            size="sm"
            disabled={!status.running}
            onClick={() => {
              setMinted(null)
              setPairing(true)
            }}
          >
            {words.pairAnApp}
          </OutlineButton>
        }
      >
        {words.localApps}
      </SettingsSectionTitle>
      <SettingCard>
        {status.apps.map((app) => {
          const seen = app.connected
            ? words.connected
            : app.lastSeenAt
              ? words.lastSeen(formatRelativeMsAgo(Date.parse(app.lastSeenAt), now))
              : words.notConnectedYet
          return (
            <SettingsRow
              key={app.id}
              label={app.name}
              help={words.chatsUpTo(seen, PRESET_CHIP_LABEL[app.ceiling])}
              stacked
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-meta text-[color:var(--text-muted)]">{words.may(scopeWords(app.scopes))}</p>
                <GhostButton tone="danger" disabled={!status.running} onClick={() => revoke(app.id, app.name)}>
                  {words.revoke2}
                </GhostButton>
              </div>
              {app.scopes.includes('tools:offer') ? (
                <div className="mt-2 space-y-2">
                  <p className="whitespace-pre-line text-meta text-[color:var(--text-muted)]">
                    {app.toolsets.length > 0 ? toolsetsLine(app.toolsets) : words.hasNotOfferedAnyTools}
                  </p>
                  <Field label={words.itsToolsReach}>
                    <Select
                      ariaLabel={words.whichAgentsSToolsReach(app.name)}
                      items={REACH_ITEMS}
                      value={app.toolReach}
                      disabled={!status.running || action.busy(`reach:${app.id}`)}
                      onChange={(reach) =>
                        void action.run({
                          key: `reach:${app.id}`,
                          failed: words.couldNotChange(app.name),
                          act: () => accessApi.studioLocalAppsSetReach(app.id, reach),
                          done: setStatus,
                        })
                      }
                    />
                  </Field>
                </div>
              ) : null}
            </SettingsRow>
          )
        })}
        {status.offers.map((offer) => (
          <SettingsRow
            key={offer.id}
            label={offer.name}
            help={words.waitingToPairTheCode(relativeFromNow(Date.parse(offer.expiresAt), now))}
          >
            <GhostButton
              busy={action.busy(`offer:${offer.id}`)}
              disabled={action.busy(`offer:${offer.id}`)}
              onClick={() =>
                void action.run({
                  key: `offer:${offer.id}`,
                  failed: words.couldNotCancel,
                  act: () => accessApi.studioLocalAppsCancelOffer(offer.id),
                  done: setStatus,
                })
              }
            >
              {words.cancel}
            </GhostButton>
          </SettingsRow>
        ))}
        {empty ? (
          <SettingsRow label={words.noAppsArePaired} help={words.whenAScriptOrApp}>
            <span className="text-body text-[color:var(--text-muted)]">{status.running ? words.ready : words.off}</span>
          </SettingsRow>
        ) : null}
      </SettingCard>

      {status.lastError ? (
        <InlineNotice noAction="control-beside" tone="error">
          {elsewhere ? words.pairAndRevokeAppsFrom(status.lastError) : status.lastError}
        </InlineNotice>
      ) : null}
      {pairing ? (
        <PairAppDialog
          minted={minted}
          onMinted={(view) => {
            setMinted(view)
            setStatus(view.status)
            setNow(Date.now())
          }}
          onClose={() => {
            setPairing(false)
            setMinted(null)
          }}
        />
      ) : null}
    </section>
  )
}
