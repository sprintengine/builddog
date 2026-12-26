import React from 'react'

import { copy } from '../../../../shared/copy'
import type { HealthFinding } from '../../utils/diagnostics/healthSummary'
import { Heading, LifecycleGlyph, LoadingLine, Spinner } from '../ui'

export type HeavyChat = { id: string; name: string; memory: string; share: number }

const words = copy.diagnostics.diagnosticsOverview

/** Diagnostics' first page, in everyday words: how things are, what to do, and which chats use the most memory. */
export function DiagnosticsOverview({ findings, chats }: { findings: HealthFinding[]; chats: HeavyChat[] }) {
  if (findings.length === 0) return <LoadingLine label={words.looking} />
  const worries = findings.filter((finding) => finding.state === 'attention').length
  return (
    <div className="flex flex-col gap-5">
      <div>
        <Heading step="section" level={2}>
          {worries > 0 ? words.worthALook(worries) : words.runningWell}
        </Heading>
        <ul className="mt-2 divide-y divide-[color:var(--border-subtle)]">
          {findings.map((finding) => (
            <li key={finding.id} className="flex items-start gap-3 py-2.5">
              <span className="flex h-5 min-w-4 shrink-0 items-center justify-center">
                {finding.state === 'measuring' ? (
                  <Spinner size={12} />
                ) : (
                  <LifecycleGlyph
                    state={finding.state === 'attention' ? 'needs_input' : 'done'}
                    live={false}
                    label={finding.state === 'attention' ? words.needsALook : words.fine}
                  />
                )}
              </span>
              <span className="min-w-0">
                <span className="block text-body text-[color:var(--text-strong)]">{finding.title}</span>
                <span className="block text-meta text-[color:var(--text-muted)]">{finding.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
      {chats.length > 0 ? (
        <div>
          <Heading step="group" level={2}>
            {words.whatUsesTheMost}
          </Heading>
          <ul className="mt-2 space-y-2.5">
            {chats.map((chat) => (
              <li key={chat.id} title={chat.id}>
                <span className="flex items-baseline justify-between gap-3 text-meta">
                  <span className="min-w-0 truncate text-[color:var(--text-default)]">{chat.name}</span>
                  <span className="shrink-0 tabular-nums text-[color:var(--text-muted)]">{chat.memory}</span>
                </span>
                <span
                  aria-hidden="true"
                  className="mt-1 block h-1 overflow-hidden rounded-full bg-[color:var(--bg-well)]"
                >
                  <span
                    className="block h-full rounded-full bg-[color:var(--accent-primary)]"
                    style={{ width: `${Math.max(2, Math.round(chat.share * 100))}%` }}
                  />
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
