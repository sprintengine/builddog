import { useEffect, useRef, useState, type ReactNode } from 'react'

import type { ConversationWirePullRequest } from '../../../../../../../packages/conversation-protocol/src/public'
import { copy } from '../../../../../../shared/copy'
import { pullRequestWords } from '../../../../../../shared/conversation/projectThreads'
import { PULL_REQUEST_TONE_VAR, pullRequestTone } from '../../../../../../shared/git/pull-request'
import type { ProjectArtifact } from '../../../panels/agentChat/projectThreads'
import { CardButton, IconButton, OverflowMenu, PullRequestGlyph, RowButton, Tooltip } from '../../../ui'
import { openPullRequestExternally } from '../../PullRequestMark'
import { ArtifactPicture } from './ArtifactPicture'

// One agent that works for a chat, on its Work tab: a project's thread, or a
// sub-agent. It is one calm line: its logo, its name, and at the end the
// newest thing that it made, drawn small, and its pull request's glyph. Under
// the name it says what it is doing while it works, and what stopped it. One
// that is done says nothing there: the pointer and a screen reader get that.

export function WorkAgentRow({
  icon,
  title,
  line,
  about,
  label,
  open,
  artifact,
  openArtifact,
  pullRequests,
  end,
}: {
  icon: ReactNode
  title: string
  /** What it is doing, or what stopped it; null for one that is done. */
  line: ReactNode
  /** What the row says on hover, beside the whole of its name. */
  about: ReactNode
  /** What a screen reader says of the row. */
  label: string
  open: () => void
  /** The newest thing that it made. */
  artifact: ProjectArtifact | undefined
  openArtifact: (made: ProjectArtifact) => void
  /** Newest first. */
  pullRequests: readonly ConversationWirePullRequest[]
  /** A control of the row's own, such as Stop. */
  end?: ReactNode
}) {
  return (
    <div className="flex min-w-0 items-center gap-1" data-work-agent="">
      <Tooltip
        placement="left"
        wrapperClassName="flex min-w-0 flex-1"
        content={
          <span className="flex flex-col">
            <span>{title}</span>
            {about ? <span className="text-[color:var(--text-muted)]">{about}</span> : null}
          </span>
        }
      >
        <RowButton
          density="row"
          aria-label={label}
          onClick={open}
          data-panel-row="action"
          className={`flex min-h-control-md w-full min-w-0 gap-2.5 ${line ? 'items-start' : 'items-center'}`}
        >
          <span className={`flex shrink-0 text-[color:var(--text-muted)] ${line ? 'mt-0.5' : ''}`}>{icon}</span>
          <span className="min-w-0 flex-1 text-left">
            <span className="block truncate text-body text-[color:var(--text-strong)]">{title}</span>
            {line ? <span className="line-clamp-2 text-meta text-[color:var(--text-muted)]">{line}</span> : null}
          </span>
        </RowButton>
      </Tooltip>
      {end}
      {artifact ? <Thumbnail made={artifact} open={() => openArtifact(artifact)} /> : null}
      {pullRequests.length > 0 ? (
        <PullRequests pullRequests={pullRequests} />
      ) : artifact ? (
        // The thumbnails stand under each other, whichever rows have a pull request.
        <span aria-hidden="true" className="w-6 shrink-0" />
      ) : null}
    </div>
  )
}

/** Whether an element has been on screen yet. */
function useSeen() {
  const ref = useRef<HTMLSpanElement | null>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (seen || !ref.current) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true)
      return undefined
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [seen])
  return { ref, seen }
}

function Thumbnail({ made, open }: { made: ProjectArtifact; open: () => void }) {
  const { ref, seen } = useSeen()
  const { title, versions } = made.artifact
  return (
    <Tooltip content={title}>
      <CardButton
        variant="bordered"
        onClick={open}
        aria-label={copy.panels.agentChat.artifacts.open(title, versions[0]!.version)}
        className="flex shrink-0 overflow-hidden !rounded-[var(--radius-xs)] !p-0"
        data-thread-artifact={made.artifact.id}
      >
        <span ref={ref} className="relative block h-6 w-9 overflow-hidden bg-[color:var(--bg-surface-raised)]">
          {/* A list of what is done can be long, and each of these is a whole page or document. */}
          {seen ? <ArtifactPicture made={made} width={360} scale={0.1} /> : null}
        </span>
      </CardButton>
    </Tooltip>
  )
}

const nameOf = ({ title, number }: ConversationWirePullRequest) => title.trim() || `#${number}`

/** The glyph of the one that is open, or else of the newest. Its shape says which. With several, it lists them. */
function PullRequests({ pullRequests }: { pullRequests: readonly ConversationWirePullRequest[] }) {
  const shown = pullRequests.find(({ state }) => state === 'open') ?? pullRequests[0]!
  const glyph = ({ state }: ConversationWirePullRequest) => (
    <span className="inline-flex" style={{ color: PULL_REQUEST_TONE_VAR[pullRequestTone(state)] }}>
      <PullRequestGlyph state={state} className="icon-sm" />
    </span>
  )
  if (pullRequests.length === 1) {
    const says = `${nameOf(shown)}. ${pullRequestWords(shown)}`
    return (
      <Tooltip content={says}>
        <IconButton
          size="xs"
          aria-label={says}
          onClick={() => openPullRequestExternally(shown.url)}
          data-thread-pull-request={shown.state}
        >
          {glyph(shown)}
        </IconButton>
      </Tooltip>
    )
  }
  const says = `${copy.projects.threads.pullRequests(pullRequests.length)}. ${pullRequestWords(shown)}`
  return (
    <OverflowMenu
      ariaLabel={says}
      items={pullRequests.map((each) => ({
        id: each.url,
        label: nameOf(each),
        icon: <PullRequestGlyph state={each.state} label={pullRequestWords(each)} className="icon-sm" />,
        onSelect: () => openPullRequestExternally(each.url),
      }))}
      renderTriggerControl={(props) => (
        <Tooltip content={says}>
          <IconButton size="xs" {...props} data-thread-pull-request={shown.state}>
            {glyph(shown)}
          </IconButton>
        </Tooltip>
      )}
    />
  )
}
