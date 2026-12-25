import React from 'react'

import type { MeshPairRequestView } from '../../../../shared/tailnet-mesh'
import { OutlineButton, StatusDot } from '../ui'
import { showToast } from '../../store/toastStore'
import { PAIR_REQUEST_FRAME, pairRequestCountdown } from './pairRequestAnswer'
import { tailnetApi } from '../../studio/tailnet'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

// A request THIS machine made, while it waits (pair-from-the-scan-and-stay-
// paired, phases 2–3). The code is shown large because the person at the
// other machine has to type it; the sentence says exactly that. Main owns
// the wait, so this card is drawable anywhere — the Remote popover, Settings,
// the Mesh — and closing whichever surface asked does not end the request.

/** "481 972": the digits grouped the way a person reads them aloud. */
function displayCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code
}

export function OutboundPairRequestCard({
  request,
  now,
  variant = 'card',
}: {
  request: MeshPairRequestView
  now: number
  /**
   * `row` draws it inside the machine row it was asked of (Settings ›
   * Remote): the row names the machine and the row's edges frame it, so it
   * says only that this is the pairing code and where it goes.
   */
  variant?: 'card' | 'flush' | 'row'
}) {
  const [stopping, setStopping] = React.useState(false)
  const left = pairRequestCountdown(request.expiresAt, now)
  const stop = async (): Promise<void> => {
    setStopping(true)
    try {
      await tailnetApi.meshCancelPairing(request.requestId)
    } catch (error) {
      showToast({
        tone: 'error',
        title: copy.remote.outboundPairRequestCard.couldNotStopWaiting,
        description: errorMessage(error),
      })
    } finally {
      setStopping(false)
    }
  }
  return (
    <div className={variant === 'row' ? 'mt-2' : PAIR_REQUEST_FRAME[variant]} data-outbound-request={request.requestId}>
      <div className="flex items-center gap-2 text-meta">
        <StatusDot tone="warn" pulse={left !== null} label={copy.remote.outboundPairRequestCard.waiting} />
        <span className="min-w-0 flex-1 truncate font-medium text-[color:var(--text-default)]">
          {variant === 'row' ? (
            copy.remote.outboundPairRequestCard.pairingCodeTypeItThere
          ) : (
            <>
              {copy.remote.outboundPairRequestCard.waitingFor}
              {request.machineName}
            </>
          )}
        </span>
      </div>
      <div className="my-2 rounded-md border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] py-1.5 text-center">
        <div
          className="font-mono text-title tracking-[0.3em] text-[color:var(--text-strong)]"
          aria-label={copy.remote.outboundPairRequestCard.code(request.comparisonCode)}
        >
          {displayCode(request.comparisonCode)}
        </div>
        <div className="mt-0.5 text-micro text-[color:var(--text-subtle)]">
          {(left === null
            ? copy.remote.outboundPairRequestCard.didNotRespondInTime
            : copy.remote.outboundPairRequestCard.typeCodeOnMachine)(request.machineName)}
        </div>
      </div>
      {request.reverseOffered ? (
        <p className="mb-2 text-micro text-[color:var(--text-subtle)]">
          {copy.remote.outboundPairRequestCard.allowingItAlsoLets}
          {request.machineName}
          {copy.remote.outboundPairRequestCard.driveThisDevice}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <span className="font-mono text-micro tabular-nums text-[color:var(--tone-warn)]">
          {left ?? copy.remote.outboundPairRequestCard.lapsed}
        </span>
        <span className="flex-1" />
        <OutlineButton size="sm" disabled={stopping} onClick={() => void stop()}>
          {stopping ? copy.remote.outboundPairRequestCard.stopping : copy.remote.outboundPairRequestCard.stopWaiting}
        </OutlineButton>
      </div>
    </div>
  )
}
