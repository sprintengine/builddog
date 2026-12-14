import React, { useEffect, useRef, useState } from 'react'

import type { AgentSetupImportRuntime, AgentSetupMode } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { showToast } from '../../store/toastStore'
import { readAgentSetupImportOffer } from '../../studio/agentSetupImport'
import { holdAgentSetup, type AgentSetupView, type HeldAgentSetup } from '../../studio/agentSetupMode'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { CardButton } from '../ui'
import { AgentSetupImportRows } from './AgentSetupImportRows'

// The choice between BuildDog's own setup for the agents on a machine and the
// person's existing global setup, as two tiles side by side. Settings ▸ Agents
// shows this machine's above the sync section, which shows only while
// BuildDog's own setup is chosen (`children`), because a machine in global
// mode does not sync. A paired desktop's row in Settings ▸ Machines shows that
// machine's (`target`).
//
// Nothing is drawn until the machine has answered. A machine that answers
// that this window may not choose shows the tiles, without letting them be
// pressed.
//
// While this machine uses BuildDog's own setup and the one-time import is
// still to be answered (the existing setup was chosen in first-run setup and
// has since been switched away from, or setup was left part way), the
// import's rows show under the tiles until it is.

const CHOICES: ReadonlyArray<{ setup: AgentSetupMode; title: string; line: string }> = [
  { setup: 'builddog', title: copy.settings.agentSetupChoice.own, line: copy.settings.agentSetupChoice.ownLine },
  {
    setup: 'global',
    title: copy.settings.agentSetupChoice.existing,
    line: copy.settings.agentSetupChoice.existingLine,
  },
]

export function AgentSetupChoice({
  target = null,
  children,
}: {
  /** A paired machine; this window's own machine when absent. */
  target?: EnvironmentTarget | null
  /** What shows below the choice while BuildDog's own setup is chosen. */
  children?: React.ReactNode
}): React.JSX.Element | null {
  const [view, setView] = useState<AgentSetupView | null>(null)
  const [importRows, setImportRows] = useState<readonly AgentSetupImportRuntime[] | null>(null)
  const held = useRef<HeldAgentSetup | null>(null)
  const route = target?.route ?? null
  const name = target?.name ?? null

  useEffect(() => {
    setView(null)
    const hold = holdAgentSetup(route !== null && name !== null ? { route, name } : null, setView)
    held.current = hold
    return () => {
      hold.release()
      if (held.current === hold) held.current = null
    }
  }, [route, name])

  const own = route === null && view?.setup === 'builddog'
  useEffect(() => {
    setImportRows(null)
    if (!own) return
    let alive = true
    readAgentSetupImportOffer().then(
      (offer) => {
        if (alive && offer?.state === 'offered' && offer.runtimes.length > 0) setImportRows(offer.runtimes)
      },
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [own])

  if (!view) return null

  const choose = (setup: AgentSetupMode) => {
    if (!view.canChoose || setup === view.setup) return
    const before = view
    setView({ ...view, setup })
    held.current?.choose(setup).catch((error: unknown) => {
      setView(before)
      const why = error instanceof Error ? error.message : String(error)
      showToast({ tone: 'error', title: copy.settings.agentSetupChoice.couldNotChoose(why) })
    })
  }

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0) return
    event.preventDefault()
    const next = CHOICES[(index + step + CHOICES.length) % CHOICES.length]
    choose(next.setup)
    const group = (event.currentTarget as HTMLElement).parentElement
    requestAnimationFrame(() => group?.querySelectorAll<HTMLElement>('[role="radio"]')[CHOICES.indexOf(next)]?.focus())
  }

  return (
    <>
      <div role="radiogroup" aria-label={copy.settings.agentSetupChoice.whichSetup} className="grid grid-cols-2 gap-3">
        {CHOICES.map((choice, index) => {
          const chosen = view.setup === choice.setup
          return (
            <CardButton
              key={choice.setup}
              variant="bordered"
              selected={chosen}
              role="radio"
              aria-checked={chosen}
              // A radio states its state as `aria-checked`; the tile's own
              // `aria-pressed` would be read beside it.
              aria-pressed={undefined}
              disabled={!view.canChoose}
              tabIndex={chosen ? 0 : -1}
              onClick={() => choose(choice.setup)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className="gap-0.5 px-4 py-3"
            >
              <span className="text-body font-medium text-[color:var(--text-strong)]">{choice.title}</span>
              <span className="text-meta text-[color:var(--text-muted)]">{choice.line}</span>
            </CardButton>
          )
        })}
      </div>
      {view.setup === 'builddog' && importRows ? (
        <AgentSetupImportRows runtimes={importRows} onAnswered={() => setImportRows(null)} />
      ) : null}
      {view.setup === 'builddog' ? children : null}
    </>
  )
}
