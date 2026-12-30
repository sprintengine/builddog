import { useCallback, useEffect, useRef, useState } from 'react'

import { isWindowVisible } from '../../../../utils/windowActivity'
import { EMPTY_TAILNET_SHARE_STATUS, type TailnetShareStatus } from '../../../../../../shared/tailnet-share'
import { policyAllows } from '../../../../../../shared/policy/policy-limits'
import { useManagedPolicy, type WindowManagedPolicy } from '../../../../studio/managedPolicy'
import { tailnetApi } from '../../../../studio/tailnet'
import { clientSupports } from '../../../../clientCapabilities'
import { copy } from '../../../../../../shared/copy'

// Which of this machine's dev servers are published on the tailnet.
//
// Read, never remembered. `tailscale serve` config lives in the daemon and
// outlives the app, so a person can turn a share off from a terminal and this
// surface has to notice. Every mutation re-reads, and the status comes back
// attached to the result so a share and the list it changed can never disagree.
//
// Polled only alongside the local-server poll on the start page — the same
// "only while someone is looking at it" rule, for the same reason. Only in
// Studio's own window: sharing a port is a window's (`tailnet.share`), so a
// browser tab is shown nothing to share.

export type TailnetShares = {
  /** The tailnet URL for a loopback port, or null when it is not shared. */
  urlFor: (localPort: number) => string | null
  /** In flight, so a row can disable its action without a spinner per row. */
  busyPort: number | null
  /** The managed policy that forbids remote control: nothing new is shared, and a share that is there can be stopped. */
  heldBy: WindowManagedPolicy | null
  share: (localPort: number) => Promise<{ ok: boolean; message: string; url: string | null }>
  unshare: (localPort: number) => Promise<{ ok: boolean; message: string }>
}

export function useTailnetShares(active: boolean, pollMs: number): TailnetShares {
  const [status, setStatus] = useState<TailnetShareStatus>(EMPTY_TAILNET_SHARE_STATUS)
  const [busyPort, setBusyPort] = useState<number | null>(null)
  const managed = useManagedPolicy()
  const heldBy = managed && !policyAllows(managed.policy, 'remoteControl') ? managed : null
  // A mutation's fresh status must not be overwritten by a poll that was
  // already in flight when it landed.
  const generation = useRef(0)

  useEffect(() => {
    if (!active || !clientSupports('tailnet-admin')) return
    let cancelled = false
    let timer: number | null = null
    const poll = async () => {
      if (isWindowVisible()) {
        const mine = ++generation.current
        try {
          const next = await tailnetApi.tailnetShareStatus()
          if (!cancelled && generation.current === mine) setStatus(next)
        } catch {
          if (!cancelled && generation.current === mine) setStatus(EMPTY_TAILNET_SHARE_STATUS)
        }
      }
      if (!cancelled) timer = window.setTimeout(() => void poll(), pollMs)
    }
    void poll()
    return () => {
      cancelled = true
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [active, pollMs])

  const urlFor = useCallback(
    (localPort: number) => status.shares.find((share) => share.localPort === localPort)?.url ?? null,
    [status],
  )

  const share = useCallback(async (localPort: number) => {
    setBusyPort(localPort)
    try {
      const result = await tailnetApi.tailnetSharePort(localPort)
      generation.current += 1
      setStatus(result.status)
      return result.ok
        ? { ok: true, message: '', url: result.share?.url ?? null }
        : { ok: false, message: result.message, url: null }
    } catch {
      return {
        ok: false,
        message: copy.workspace.pane.browser.useTailnetShares.studioCouldNotReachTailscale,
        url: null,
      }
    } finally {
      setBusyPort(null)
    }
  }, [])

  const unshare = useCallback(
    async (localPort: number) => {
      const servePort = status.shares.find((share) => share.localPort === localPort)?.servePort
      if (servePort === undefined) return { ok: true, message: '' }
      setBusyPort(localPort)
      try {
        const result = await tailnetApi.tailnetUnsharePort(servePort)
        generation.current += 1
        setStatus(result.status)
        return result.ok ? { ok: true, message: '' } : { ok: false, message: result.message }
      } catch {
        return { ok: false, message: copy.workspace.pane.browser.useTailnetShares.studioCouldNotReachTailscale }
      } finally {
        setBusyPort(null)
      }
    },
    [status],
  )

  return { urlFor, busyPort, heldBy, share, unshare }
}
