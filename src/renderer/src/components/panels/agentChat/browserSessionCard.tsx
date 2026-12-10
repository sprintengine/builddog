import { memo, type JSX } from 'react'

import { CardButton, WorkingMark } from '../../ui'
import { BrowserGlyph } from '../../workspace/pane/paneKinds'
import { showAgentPage } from '../../workspace/pane/browser/openInPane'
import type { BrowserSession } from '../../../../../../packages/conversation-timeline/src/browserSessions'
import { useConversationLinkContext } from './conversationLinks'
import { SiteIcon } from './siteIcon'
import { useToolImage } from './useLocalImage'
import { copy } from '../../../../../shared/copy'

// A turn's work in the in-app browser, as one card where the agent first
// opened the page (owner ruling 2026-12-10): a picture of the page, its
// title, and the words "In-app browser". Clicking it shows the page in the
// pane. The browser steps themselves still fold with the turn's other work.

function hostOf(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(/^[a-z]+:\/\//iu.test(url) ? url : `http://${url}`).host || url
  } catch {
    return url
  }
}

function absolute(url: string): string {
  return /^[a-z]+:\/\//iu.test(url) ? url : `http://${url}`
}

// The newest screenshot of the page when a step took one; the site's icon
// on a quiet tile when none did, or when the picture cannot be read here.
function PagePicture({ session }: { session: BrowserSession }): JSX.Element {
  const picture = useToolImage(session.image?.toolUseId ?? '', session.image?.path ?? null)
  const tile =
    'flex h-12 w-20 shrink-0 items-center justify-center overflow-hidden rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)]'
  if (session.image && picture.src && !picture.failed)
    return (
      <span className={tile}>
        <img src={picture.src} alt="" className="h-full w-full object-cover object-top" draggable={false} />
      </span>
    )
  return (
    <span className={`${tile} text-[color:var(--text-subtle)]`}>
      {session.url ? (
        <SiteIcon href={absolute(session.url)} className="size-icon-md" />
      ) : (
        <BrowserGlyph className="size-icon-md" />
      )}
    </span>
  )
}

export const BrowserSessionCard = memo(function BrowserSessionCard({
  session,
}: {
  session: BrowserSession
}): JSX.Element {
  const context = useConversationLinkContext()
  const words = copy.panels.agentChat.browserSessionCard
  const title = session.title ?? hostOf(session.url) ?? words.newTab
  const workspaceId = context?.workspaceId
  return (
    <div className="mb-2" data-copy-exclude="" data-browser-session="">
      <CardButton
        variant="bordered"
        disabled={!workspaceId}
        onClick={() => {
          if (workspaceId) showAgentPage(workspaceId, session.url)
        }}
        aria-label={words.showThePage(title)}
        title={session.url ?? undefined}
        className="w-full p-2 pr-3"
      >
        {/* A card button flows in a column; the picture sits beside the words. */}
        <span className="flex w-full min-w-0 items-center gap-3">
          <PagePicture session={session} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-body text-[color:var(--text-default)]">{title}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
              <BrowserGlyph className="icon-xs shrink-0" />
              <span className="truncate">{words.inAppBrowser}</span>
              {session.live ? <WorkingMark label={words.agentIsUsingIt} className="ml-1" /> : null}
            </span>
          </span>
        </span>
      </CardButton>
    </div>
  )
})
