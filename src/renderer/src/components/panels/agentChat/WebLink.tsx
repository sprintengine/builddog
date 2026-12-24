import { Children, isValidElement, type ReactNode } from 'react'

import { saysItsAddress, siteMark } from '../../../../../shared/links/siteMark'
import { classifyPullRequestUrl } from '../../../../../shared/git/pr-url'
import { PULL_REQUEST_TONE_VAR, pullRequestTone, type BranchPullRequest } from '../../../../../shared/git/pull-request'
import { PullRequestGlyph, Tooltip } from '../../ui'
import { FOCUS_RING_CLASS } from '../../ui/tokens'
import { ToolKindGlyph } from '../../ui/ToolKindGlyph'
import { peekMarkCopy, MarkTooltip } from '../../workspace/PullRequestMark'
import { chatPanelFacts } from './chatPanelStore'
import { useConversationLinkContext } from './conversationLinks'

/** The mark of the site that a link goes to, in the ink of the words beside it. Nothing for a link that is not on the web. */
export function SiteMark({ href, className = '' }: { href: string; className?: string }) {
  const mark = siteMark(href)
  if (!mark) return null
  if (mark === 'web') return <ToolKindGlyph kind="web" className={className} />
  return (
    <svg data-site-mark="" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d={mark.path} />
    </svg>
  )
}

export function linkWords(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') return String(child)
      return isValidElement<{ children?: ReactNode }>(child) ? linkWords(child.props.children) : ''
    })
    .join('')
}

function LinkPreview({ href, known }: { href: string; known: () => BranchPullRequest | undefined }) {
  const pr = known()
  const copy = pr && peekMarkCopy([pr], Date.now())
  if (!pr || !copy) return href
  return (
    <span className="flex gap-1.5">
      <span className="mt-0.5 shrink-0" style={{ color: PULL_REQUEST_TONE_VAR[pullRequestTone(pr.state)] }}>
        <PullRequestGlyph state={pr.state} className="icon-xs" />
      </span>
      <span className="min-w-0">
        <MarkTooltip copy={copy} />
      </span>
    </span>
  )
}

/**
 * A web address in a chat: the site's mark, then the words. Words that are not
 * the address say it when the pointer rests on them, since the words are the
 * agent's and may name another place. A pull request of this chat's says what
 * it is instead, from what the chat already holds: nothing is asked of its host.
 */
export function WebLink({ href, children }: { href: string; children: ReactNode }) {
  const context = useConversationLinkContext()
  const link = (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={`relative ${siteMark(href) ? 'pl-[1.2em]' : ''} underline text-[color:var(--sem-color-accent-primary)] ${FOCUS_RING_CLASS}`}
    >
      {/* Out of the line, over the link's own padding, so that a line never ends between the mark and its words. */}
      <SiteMark href={href} className="absolute left-0 top-[0.2em] size-[0.95em]" />
      {children}
    </a>
  )
  const said = saysItsAddress(linkWords(children), href)
  const pullRequest = classifyPullRequestUrl(href)?.url
  if (said && !pullRequest) return link
  const known = () => {
    const facts = chatPanelFacts(context?.workspaceId ?? null, context?.agentId ?? null)
    return pullRequest ? facts?.pullRequests.find((each) => each.url === pullRequest) : undefined
  }
  return (
    <Tooltip
      // Read when it opens: what the chat knows of its pull requests changes, and a link does not follow it.
      content={<LinkPreview href={href} known={known} />}
      shouldOpen={() => !said || known() !== undefined}
      multiline
      wrapperClassName="inline"
    >
      {link}
    </Tooltip>
  )
}
