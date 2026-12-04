import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'

import type { HostedCard } from '../../../../../../../shared/hosted-card-feed'
import { useNotificationStore } from '../../../../../store/notificationStore'
import { useWorkspaceStore } from '../../../../../store/workspaceStore'
import { homeCardCount, homeCardGrid, newHomeCardSlugs } from '../../../../extensions/homeCards'
import { CardPoster } from '../home/CardPoster'
import type { CardLaunchChoice } from '../home/CardGoPicker'
import { getExtensionsSurfaceHost } from '../extensionsSurfaceHost'

// The hosted cards: things a person could do with what the catalogue holds,
// each with a Go that installs what the card names and starts a chat. They
// were the body of the Extensions home. That landing page went (owner,
// 2026-12-03), and the cards stand at the foot of the catalogue instead,
// because browsing is where "what could I do" belongs. Nothing counts them:
// a card is news that waits on nobody.
//
// The feed is read, never fetched, here. WorkspaceManager loads it once at
// boot and follows the main process's push. A feed with no card this build
// can draw renders nothing at all, with no notice.

/**
 * The grid: one column, or two when the catalogue's region is wide enough. The
 * hero takes both columns. The breakpoint is the region rather than the
 * window, because the catalogue sits in whatever the sidebar leaves it.
 */
export function CatalogueCards(): JSX.Element | null {
  const cards = useWorkspaceStore((state) => state.cards)
  const drawable = useMemo(() => homeCardCount(cards), [cards])
  const grid = useMemo(() => homeCardGrid(cards), [cards])

  // The stamp this visit opened on, frozen on the first render so the New
  // chips stay up for the whole visit that reveals them; the write below makes
  // the next visit quiet. `undefined` is "not captured yet" and `null` is
  // "captured, and there was no stamp" (a fresh profile, where nothing is new).
  const visitSeenAt = useRef<string | null | undefined>(undefined)
  if (visitSeenAt.current === undefined) {
    visitSeenAt.current = useNotificationStore.getState().sectionSeenAt.extensions ?? null
  }
  const newSlugs = useMemo(() => newHomeCardSlugs(cards, visitSeenAt.current), [cards])
  // Again on every feed change, so a push that lands while the cards are on
  // screen has been seen.
  useEffect(() => {
    if (drawable === 0) return
    useNotificationStore.getState().markSectionSeen('extensions', new Date().toISOString())
  }, [cards, drawable])

  // One run at a time. The ref is what makes Go non-re-entrant (two clicks in
  // one tick read the same render's state); the state only draws it.
  const runningRef = useRef<string | null>(null)
  const [runningSlug, setRunningSlug] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const onLaunch = useCallback((card: HostedCard, choice: CardLaunchChoice) => {
    if (runningRef.current !== null) return
    // Null only when no WorkspaceManager is mounted (tests).
    const host = getExtensionsSurfaceHost()
    if (!host) return
    runningRef.current = card.slug
    setRunningSlug(card.slug)
    void host.onRunCard(card, choice).finally(() => {
      runningRef.current = null
      if (mounted.current) setRunningSlug(null)
    })
  }, [])

  if (drawable === 0) return null
  return (
    <div className="@container">
      <div className="grid grid-cols-1 gap-5 @[736px]:grid-cols-2">
        {grid.hero ? (
          <div className="@[736px]:col-span-2">
            <CardPoster
              card={grid.hero}
              shape="hero"
              running={runningSlug === grid.hero.slug}
              disabled={runningSlug !== null}
              isNew={newSlugs.has(grid.hero.slug)}
              onLaunch={(choice) => onLaunch(grid.hero as HostedCard, choice)}
            />
          </div>
        ) : null}
        {grid.rest.map((card) => (
          <CardPoster
            key={card.slug}
            card={card}
            running={runningSlug === card.slug}
            disabled={runningSlug !== null}
            isNew={newSlugs.has(card.slug)}
            onLaunch={(choice) => onLaunch(card, choice)}
          />
        ))}
      </div>
    </div>
  )
}
