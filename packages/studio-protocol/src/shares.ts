import { studioNoParams, type StudioMethodTable } from './contract.js'
import { STUDIO_SHARES_CAPABILITY } from './handshake.js'

// ── Shares ──────────────────────────────────────────────────────────────────
//
// The web pages on a Studio's machine that another device can open: a dev
// server published on the tailnet (`tailscale serve`), a real HTTPS origin
// any device there reaches. A browser tab's `localhost` is not one: on a
// phone, localhost is the phone. A read, on `workspaces:read`, behind the
// `shares` capability.

export interface StudioShare {
  /** Stable while the share stands: the HTTPS port publishing it. */
  id: string
  /** What a person recognises: the local port and the process serving it. */
  label: string
  /** The published HTTPS origin, opened as it is, never rewritten. */
  url: string
  /** The loopback port on the Studio's machine. */
  localPort: number
  /** The machine publishing it, by its tailnet name. */
  machine: string
}

export type StudioSharesMethodMap = {
  'shares.list': { params: Record<string, never>; result: { shares: StudioShare[] } }
}

export const STUDIO_SHARES_METHODS: StudioMethodTable<StudioSharesMethodMap> = {
  'shares.list': {
    scope: 'workspaces:read',
    mutation: false,
    capability: STUDIO_SHARES_CAPABILITY,
    params: studioNoParams,
  },
}
