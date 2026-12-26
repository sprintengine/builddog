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
import { Field, GhostButton, InlineNotice, Select } from '../ui'
import { TerminalPromptGlyph } from '../ui/CodeBlockGlyphs'
import { PRESET_CHIP_LABEL } from '../workspace/agentComposer/agentSpawnShared'
import { AccessRow, RemoveAccessButton, type AccessSource } from './AccessList'
import { REACH_ITEMS, scopeWords } from './localAppsModel'
import { PairAppDialog } from './PairAppDialog'
import { SettingCard } from './SettingsAtoms'

// Settings → Remote access: the applications on this machine paired with
// Studio's owner socket (the Studio RPC that @builddog/agent-sdk speaks), for
// the page's one list of who has access. Each row says what the app may do — its scopes, and the loosest
// preset its chats may run on — and whether it is connected, and takes its access away.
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

export function useLocalApps(): AccessSource {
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
    return {
      rows: [],
      add: [],
      beside: unreadable ? (
        <SettingCard>
          <UnreadableRow label={words.localApps} error={unreadable} reading={reading} onRetry={retry} />
        </SettingCard>
      ) : null,
    }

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

  const rows = status.apps.map((app) => {
    const seen = app.connected
      ? words.connected
      : app.lastSeenAt
        ? words.lastSeen(formatRelativeMsAgo(Date.parse(app.lastSeenAt), now))
        : words.notConnectedYet
    return (
      <AccessRow
        key={`app-${app.id}`}
        glyph={<TerminalPromptGlyph className="size-icon-md" />}
        name={app.name}
        may={words.may(scopeWords(app.scopes))}
        facts={[words.kind, seen, words.chatsUpTo(PRESET_CHIP_LABEL[app.ceiling])]}
        actions={
          <RemoveAccessButton name={app.name} disabled={!status.running} onClick={() => revoke(app.id, app.name)} />
        }
      >
        {app.scopes.includes('tools:offer') ? (
          <div className="space-y-2">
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
      </AccessRow>
    )
  })
  const offers = status.offers.map((offer) => (
    <AccessRow
      key={`offer-${offer.id}`}
      glyph={<TerminalPromptGlyph className="size-icon-md" />}
      name={offer.name}
      may={words.waitingToPair}
      facts={[words.kind, words.theCodeExpires(relativeFromNow(Date.parse(offer.expiresAt), now))]}
      actions={
        <GhostButton
          size="xs"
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
      }
    />
  ))

  return {
    rows: [...rows, ...offers],
    add: [
      {
        id: 'app',
        label: words.pairAnApp,
        icon: <TerminalPromptGlyph className="icon-sm" />,
        onSelect: () => {
          setMinted(null)
          setPairing(true)
        },
        ...(status.running ? {} : { held: words.off }),
      },
    ],
    beside: (
      <>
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
      </>
    ),
  }
}
