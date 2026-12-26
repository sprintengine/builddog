import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'

// jsdom globals must exist before React mounts
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { RemotePopover, deviceLivenessText } from './RemotePopover'
import { remoteGlyphState, remoteGlyphToneClass, remoteGlyphTooltip } from './remoteGlyph'
import { ConfirmActionHost } from '../../actions/confirmAction'
import { shortMachineName } from '../../remote/machineRowModel'
import type { TailnetPresence } from './useTailnetPresence'
import { useToastStore } from '../../../store/toastStore'
import type { TailnetLiveDevice, TailnetRemoteStatus } from '../../../../../shared/tailnet'
import type { MeshConnection, MeshMachineReachability } from '../../../../../shared/tailnet-mesh'
import { meshConnection } from '../../../../../shared/environment-connections'
import type { EnvironmentEntry } from '../../../../../shared/environments'
import { test } from 'vitest'

test('RemotePopover', async () => {
  // The Remote glyph's derivation and surface, with the incoming pair request
  // prompt. The push plumbing is
  // pinned main-side
  // (tailnet-live-events, tailnet-mesh); what this file pins is what the
  // chrome SAYS and DOES — mounted for real, so busy states and answers can be
  // driven by clicks.

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.HTMLElement = dom.window.HTMLElement
  // React's controlled-input change detection needs the real constructors on
  // the global, or a synthetic `input` event never reaches onChange.
  anyGlobal.HTMLInputElement = dom.window.HTMLInputElement
  anyGlobal.HTMLButtonElement = dom.window.HTMLButtonElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  // React DOM is required above these globals in the bundle (esbuild hoists the
  // import), so it decided at load that no DOM exists and uses its legacy
  // change-event polyfill, which watches the focused element through IE's
  // attachEvent/detachEvent. Give jsdom those as no-ops so the polyfill's
  // focus → set value → keyup sequence (see `typeInto`) reaches onChange on
  // every input, not just the first one focused.
  const inputProto = dom.window.HTMLInputElement.prototype as unknown as Record<string, unknown>
  inputProto.attachEvent = () => {}
  inputProto.detachEvent = () => {}

  // The bridge, with hooks a test can hold open or make fail.
  const bridge = {
    removeCalls: [] as Array<string[] | undefined>,
    removeFail: null as null | Error,
    approveResult: { ok: true } as {
      ok: boolean
      code?: string
      message?: string
      attemptsLeft?: number
      declined?: boolean
    },
    approveCalls: [] as Array<{ id: string; scopes: string[]; code: string }>,
    reachabilityCalls: [] as string[],
    cancelCalls: [] as string[],
    forgetCalls: [] as string[],
  }
  ;(dom.window as unknown as { api: unknown }).api = {
    tailnetForgetMachine: ({ deviceIds }: { deviceIds?: string[] }) => {
      bridge.removeCalls.push(deviceIds)
      return bridge.removeFail ? Promise.reject(bridge.removeFail) : Promise.resolve({})
    },
    tailnetApprovePairRequest: (id: string, scopes: string[], code: string) => {
      bridge.approveCalls.push({ id, scopes, code })
      return Promise.resolve(bridge.approveResult)
    },
    tailnetDenyPairRequest: () => Promise.resolve({}),
    environmentsRetry: (route: string) => {
      bridge.reachabilityCalls.push(route)
      return Promise.resolve()
    },
    meshCancelPairing: (requestId: string) => {
      bridge.cancelCalls.push(requestId)
      return Promise.resolve()
    },
    meshForget: (connectionId: string) => {
      bridge.forgetCalls.push(connectionId)
      return Promise.resolve([])
    },
  }

  let failures = 0
  function run(name: string, fn: () => void | Promise<void>): void {
    queue = queue
      .then(async () => {
        await fn()
        console.log(`ok - ${name}`)
      })
      .catch((error) => {
        failures += 1
        console.error(`not ok - ${name}`)
        console.error(error)
      })
  }
  let queue: Promise<void> = Promise.resolve()

  function status(overrides: Partial<TailnetRemoteStatus> = {}): TailnetRemoteStatus {
    return {
      enabled: true,
      running: true,
      endpoint: '100.64.0.66:8471',
      port: 8471,
      tailnetAddress: '100.64.0.66',
      lastError: null,
      notifications: true,
      devices: [],
      pairing: null,
      pairRequests: [],
      mcp: { url: null, httpUrl: null, https: { enabled: false, state: 'off', origin: null, message: null } },
      ...overrides,
    }
  }

  function connection(overrides: Partial<MeshConnection> = {}): MeshConnection {
    return {
      id: 'conn-1',
      machineName: 'Sam’s MacBook Air',
      endpoint: '100.64.0.101:8471',
      deviceId: 'tnd_x',
      deviceName: 'mini',
      scopes: ['workspace:read'],
      pairedAt: new Date(0).toISOString(),
      lastConnectedAt: null,
      pairedVia: 'request',
      ...overrides,
    }
  }

  function reach(overrides: Partial<MeshMachineReachability> = {}): MeshMachineReachability {
    return {
      connectionId: 'conn-1',
      machineName: 'Sam’s MacBook Air',
      checking: false,
      reachable: true,
      unauthorized: false,
      checkedAt: Date.now() - 5_000,
      lastReachedAt: Date.now() - 5_000,
      detail: null,
      ...overrides,
    }
  }

  function device(overrides: Partial<TailnetLiveDevice> = {}): TailnetLiveDevice {
    return {
      deviceId: 'd1',
      deviceName: 'BuildDog Android',
      connected: true,
      connectedSince: Date.now() - 12 * 60_000,
      lastActivityAt: Date.now() - 3 * 60_000,
      peerNode: null,
      peerAddress: '100.64.0.101',
      ...overrides,
    }
  }

  // The environment list as main builds it from these pairings and their checks.
  function envs(p: TailnetPresence): EnvironmentEntry[] {
    return p.mesh.map((entry) => ({
      environmentId: null,
      displayName: entry.machineName,
      routes: [{ kind: 'tailnet', connection: entry.id }],
      machine: { kind: 'paired', name: entry.machineName },
      descriptor: null,
      connection: meshConnection(p.meshReachability.get(entry.id)),
      compatibility: 'unknown',
    }))
  }
  const glyph = (p: TailnetPresence) => remoteGlyphState(p, envs(p))

  function presence(overrides: Partial<TailnetPresence> = {}): TailnetPresence {
    return {
      status: status(),
      live: { revision: 0, devices: [] },
      mesh: [],
      meshListed: true,
      meshRequests: [],
      meshReachability: new Map(),
      ...overrides,
    }
  }
  // React DOM is required above the jsdom globals in this bundle (esbuild
  // hoists the import), so it decided at load that no DOM exists and uses its
  // change-event polyfill: a focused element is watched, and a value change is
  // noticed on keyup. Typing here is that sequence — focus, set, keyup.
  async function typeInto(input: Element | null, value: string): Promise<void> {
    assert.ok(input instanceof dom.window.HTMLInputElement, 'the input exists')
    // jsdom's constructor, not the lib.dom type, so the guard above does not narrow for TS.
    const field = input as HTMLInputElement
    await act(async () => {
      field.dispatchEvent(new dom.window.FocusEvent('focusin', { bubbles: true }))
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(field, value)
      field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
      field.dispatchEvent(new dom.window.KeyboardEvent('keyup', { bubbles: true }))
    })
  }
  function codeInput(mounted: HTMLElement): HTMLInputElement | null {
    return mounted.querySelector('input[inputmode="numeric"]')
  }

  let root: Root | null = null
  let host: HTMLElement | null = null
  function mount(node: React.ReactNode): HTMLElement {
    const created = dom.window.document.createElement('div')
    host = created
    dom.window.document.body.appendChild(created)
    act(() => {
      root = createRoot(created)
      root.render(node)
    })
    return created
  }
  function unmount(): void {
    act(() => root?.unmount())
    host?.remove()
    root = null
    host = null
  }
  function click(element: Element | null): void {
    assert.ok(element, 'the element to click exists')
    act(() => {
      element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
  }
  function buttonNamed(mounted: HTMLElement, text: RegExp): HTMLButtonElement | null {
    return [...mounted.querySelectorAll('button')].find((button) => text.test(button.textContent ?? '')) ?? null
  }
  /** The row actions are glyphs now: they are addressed by their accessible name. */
  function buttonLabelled(mounted: HTMLElement, label: RegExp): HTMLButtonElement | null {
    return (
      [...mounted.querySelectorAll('button')].find((button) => label.test(button.getAttribute('aria-label') ?? '')) ??
      null
    )
  }
  async function flush(): Promise<void> {
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
  }
  function popover(p: TailnetPresence, onOpenRemoteSettings: () => void = () => {}) {
    return <RemotePopover presence={p} environments={envs(p)} onOpenRemoteSettings={onOpenRemoteSettings} />
  }

  // ── derivation ───────────────────────────────────────────────────────────

  run('the glyph is absent while the feature is off and nothing is paired — not present-but-empty', () => {
    assert.equal(glyph(presence({ status: status({ enabled: false, running: false, endpoint: null }) })).visible, false)
    assert.equal(glyph(presence({ status: null })).visible, false)
  })

  run('a paired mesh machine earns the glyph even with the inbound listener off', () => {
    const state = glyph(
      presence({ status: status({ enabled: false, running: false, endpoint: null }), mesh: [connection()] }),
    )
    assert.equal(state.visible, true)
  })

  run('connected = an inbound device live here; degraded = a paired machine that revoked this one', () => {
    const inbound = glyph(presence({ live: { revision: 1, devices: [device()] } }))
    assert.equal(inbound.connected, true)
    assert.equal(inbound.degraded, false)
    const outbound = glyph(presence({ mesh: [connection()], meshReachability: new Map([['conn-1', reach()]]) }))
    assert.equal(outbound.connected, false, 'a machine answering over there is not a device connected here')
    assert.equal(outbound.answering, 1)
    assert.equal(outbound.degraded, false)
    const quiet = glyph(
      presence({
        mesh: [connection()],
        meshReachability: new Map([['conn-1', reach({ reachable: false, detail: 'no answer' })]]),
      }),
    )
    assert.equal(quiet.degraded, false, 'a machine that is not answering may yet come back on its own')
    const revoked = glyph(
      presence({
        mesh: [connection()],
        meshReachability: new Map([['conn-1', reach({ reachable: false, unauthorized: true })]]),
      }),
    )
    assert.equal(revoked.degraded, true, 'a revocation will not fix itself')
    assert.equal(revoked.answering, 0)
    assert.equal(remoteGlyphTooltip(revoked), 'Remote — live · 0 machines connected · a machine revoked this pairing')
  })

  run('a machine’s state is its own environment’s: another machine’s check does not count', () => {
    const [only] = envs(
      presence({ mesh: [connection()], meshReachability: new Map([['other', reach({ connectionId: 'other' })]]) }),
    )
    assert.equal(only?.connection.state, 'unknown')
    assert.equal(glyph(presence({ mesh: [connection()] })).answering, 0)
  })

  run('device liveness reads "Connected for" from the socket, else "Last seen" from the last activity', () => {
    const now = Date.now()
    assert.equal(
      deviceLivenessText({ connectedSince: now - 12 * 60_000, lastActivityAt: now }, now),
      'Connected for 12m',
    )
    assert.equal(deviceLivenessText({ connectedSince: now - 20_000, lastActivityAt: now }, now), 'Connected for 20s')
    assert.equal(
      deviceLivenessText({ connectedSince: null, lastActivityAt: now - 3 * 60_000 }, now),
      'Last seen 3m ago',
    )
  })

  run(
    'the glyph itself carries the state: green for serving or connected, pulsing amber only when someone is wanted',
    () => {
      const tone = (p: TailnetPresence) => remoteGlyphToneClass(glyph(p))
      assert.match(tone(presence()), /tone-good/, 'serving alone is green — this Studio can be reached')
      assert.match(
        tone(presence({ live: { revision: 1, devices: [device()] } })),
        /tone-good/,
        'a connected phone is the feature working, not a summons',
      )
      assert.doesNotMatch(
        tone(presence({ live: { revision: 1, devices: [device()] } })),
        /animate-pulse/,
        'and green never pulses',
      )
      const waiting = presence({
        status: status({
          pairRequests: [
            {
              id: 'r1',
              deviceName: 'air',
              peerNode: null,
              peerAddress: '100.9.9.9',
              createdAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              requestedScopes: ['workspace:read', 'workspace:operate'],
            },
          ],
        }),
      })
      assert.match(tone(waiting), /animate-pulse[\s\S]*tone-warn/, 'a waiting pair request wants a person')
      // Owner ruling 2026-09-05: a machine that stopped answering says so on its
      // own glyph in the popover; the top-bar glyph stays green while this device is
      // reachable, and only a pair request may pulse it.
      assert.match(
        tone(
          presence({
            mesh: [connection()],
            meshReachability: new Map([['conn-1', reach({ reachable: false, detail: 'no answer' })]]),
          }),
        ),
        /tone-good/,
        'a quiet machine does not alarm the glyph',
      )
      assert.doesNotMatch(
        tone(
          presence({
            status: status({
              running: false,
              lastError: 'Tailnet remote control is enabled but no Tailscale interface was found.',
            }),
          }),
        ),
        /tone-good|tone-warn|tone-error/,
        'off the tailnet the glyph is the default ink — grey, never red: offline is not an error',
      )
      assert.equal(
        tone(presence({ status: status({ running: false, endpoint: null }) })),
        '',
        'idle remote takes the default ink',
      )
    },
  )

  run('a machine is named by its first label: the tailnet tail is the same on every row', () => {
    assert.equal(shortMachineName('sam-macbook-air.tailabc123.ts.net'), 'sam-macbook-air')
    assert.equal(shortMachineName('android-phone'), 'android-phone')
    assert.equal(shortMachineName('Sam’s MacBook Air'), 'Sam’s MacBook Air', 'a typed name is left alone')
    assert.equal(shortMachineName('Air. Studio'), 'Air. Studio', 'a full stop in a name is not a domain')
    assert.equal(shortMachineName('100.64.0.101'), '100.64.0.101', 'an address is not shortened into a lie')
  })

  // ── the surface ──────────────────────────────────────────────────────────

  run(
    'the popover lists the connected device and the machines — no addresses anywhere — and hosts the ACTING pair-request card',
    () => {
      const mounted = mount(
        popover(
          presence({
            status: status({
              pairRequests: [
                {
                  id: 'req1',
                  deviceName: 'macbook-air',
                  peerNode: 'sam-macbook-air',
                  peerAddress: '100.64.0.101',
                  createdAt: new Date().toISOString(),
                  expiresAt: new Date(Date.now() + 4 * 60_000).toISOString(),
                  requestedScopes: ['workspace:read', 'workspace:operate'],
                },
              ],
            }),
            live: { revision: 1, devices: [device()] },
            mesh: [connection()],
            meshReachability: new Map([['conn-1', reach()]]),
          }),
        ),
      )
      const markup = mounted.innerHTML
      // Owner ruling 2026-09-05: a popover opened on a shared screen does not
      // enumerate a tailnet. No listening endpoint, no peer address, no machine's
      // endpoint — the state is the answer, and Settings › Remote holds the rest.
      assert.doesNotMatch(markup, /100\.91\.70\.66/, 'this machine\u2019s endpoint is not here')
      assert.doesNotMatch(markup, /100\.106\.119\.1/, 'nor the peer the transport saw')
      assert.doesNotMatch(markup, /This machine/, 'one list, not two headings')
      // Owner ruling 2026-09-05: whether this device is on the tailnet is the
      // Remote row's ink and its tooltip, never a word over the list.
      assert.doesNotMatch(markup, /Serving/, 'no listener word over the list')
      for (const row of mounted.querySelectorAll('[data-machine-status]')) {
        assert.doesNotMatch(row.innerHTML, /rounded-full/, 'no status dot on a machine row — the glyph is the status')
      }
      assert.match(markup, /data-tailnet-listening="true"/)
      assert.match(markup, /BuildDog Android/)
      assert.match(markup, /Connected for 12m/, 'connected-for from connectedSince')
      assert.match(markup, /tabular-nums/, 'durations in tabular figures')
      // Connected is green and steady: amber is this app's word for "someone has
      // to do something", and a connected phone is the feature working (owner
      // ruling 2026-09-05).
      const connectedGlyph = mounted.querySelector('[aria-label="Connected"]')
      assert.ok(connectedGlyph, 'the connected device is announced on its glyph')
      assert.match(connectedGlyph?.innerHTML ?? '', /--tone-good/, 'and the glyph is green')
      assert.ok(
        buttonLabelled(mounted, /^Remove access for BuildDog Android$/),
        'a red X removes its access — the words are in its name and tooltip',
      )
      // The card: the proven node and the declared name, each labelled.
      assert.match(markup, /sam-macbook-air/)
      assert.match(markup, /asks to pair/)
      assert.match(markup, /Tailscale device/)
      assert.match(markup, /Calls itself/)
      assert.match(markup, /macbook-air/)
      // Phase 2: the code is TYPED here, not displayed — the digits live on the asker's screen.
      assert.doesNotMatch(markup, /481972/, 'the comparison code is not shown on the approving side')
      assert.match(markup, /Enter the code shown on sam-macbook-air/)
      assert.ok(codeInput(mounted), 'a numeric code input')
      assert.ok(buttonNamed(mounted, /^Allow/)?.disabled, 'Allow is dead until six digits are typed')
      // The scope rows are the shared `ScopePicker` now:
      // one row per scope, each naming exactly what it grants.
      assert.match(markup, /View conversations/)
      assert.match(markup, /Operate conversations/)
      // The owner's own machine: its row says it reaches the terminals.
      assert.match(markup, /Operate this machine/)
      assert.match(markup, /Allow/)
      assert.match(markup, /Decline/)
      assert.doesNotMatch(markup, /Review/, 'no pointer elsewhere — the card acts, right here')
      // Machines: the shared remote glyph leads the row, the phase dot and text follow.
      assert.match(markup, /Sam’s MacBook Air/)
      assert.match(markup, /data-machine-answering="true"/, 'a machine the last check reached is answering')
      assert.match(markup, /aria-label="Connected"/, 'said on its glyph')
      assert.match(markup, /Remote settings/)
      unmount()
    },
  )

  run('machine rows narrate the checking and failed phases in words, with no dots', () => {
    const mounted = mount(
      popover(
        presence({
          mesh: [
            connection(),
            connection({ id: 'conn-2', machineName: 'Mini', endpoint: '100.1.1.2:8471' }),
            connection({ id: 'conn-3', machineName: 'Studio', endpoint: '100.1.1.3:8471' }),
          ],
          meshReachability: new Map([
            ['conn-1', reach({ checking: true, checkedAt: null })],
            [
              'conn-2',
              reach({ connectionId: 'conn-2', machineName: 'Mini', reachable: false, detail: 'Not answering.' }),
            ],
          ]),
        }),
      ),
    )
    const markup = mounted.innerHTML
    assert.match(markup, /Checking…/)
    assert.doesNotMatch(
      markup,
      /status-dot-pulse/,
      'no dots: the words carry the check in flight, the glyph stays in the default ink',
    )
    assert.match(markup, /Offline · /)
    assert.match(markup, /aria-label="Offline"/)
    assert.match(markup, />Paired</, 'a machine with no check yet is paired, nothing more claimed')
    assert.equal((markup.match(/<svg/g) ?? []).length >= 3, true, 'the remote glyph leads every machine row')
    unmount()
  })

  run('a lapsed pair request keeps its card with Allow and Decline dead and the reason stated', () => {
    const mounted = mount(
      popover(
        presence({
          status: status({
            pairRequests: [
              {
                id: 'req-lapsed',
                deviceName: 'late',
                peerNode: null,
                peerAddress: '100.2.2.2',
                createdAt: new Date(Date.now() - 6 * 60_000).toISOString(),
                expiresAt: new Date(Date.now() - 60_000).toISOString(),
                requestedScopes: ['workspace:read', 'workspace:operate'],
              },
            ],
          }),
        }),
      ),
    )
    const allow = buttonNamed(mounted, /^Allow/)
    const decline = buttonNamed(mounted, /^Decline/)
    assert.ok(allow?.disabled, 'Allow is dead')
    assert.ok(decline?.disabled, 'Decline is dead')
    assert.match(mounted.innerHTML, /Expired/)
    assert.match(mounted.innerHTML, /This request ran out of time/)
    assert.match(
      mounted.innerHTML,
      /Address \(unverified\)/,
      'an unresolved peer is shown as the address, marked unverified',
    )
    unmount()
  })

  run('an answer of request_not_found is surfaced as an error toast, not swallowed', async () => {
    act(() => {
      useToastStore.setState({ toasts: [] })
    })
    bridge.approveResult = { ok: false, message: 'That pairing request is no longer waiting to be answered.' }
    const mounted = mount(
      popover(
        presence({
          status: status({
            pairRequests: [
              {
                id: 'req-gone',
                deviceName: 'gone',
                peerNode: 'gone-node',
                peerAddress: '100.3.3.3',
                createdAt: new Date().toISOString(),
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                requestedScopes: ['workspace:read', 'workspace:operate'],
              },
            ],
          }),
        }),
      ),
    )
    await typeInto(codeInput(mounted), '222333')
    click(buttonNamed(mounted, /^Allow/))
    await flush()
    assert.equal(bridge.approveCalls[0]?.id, 'req-gone')
    assert.equal(bridge.approveCalls[0]?.code, '222333', 'the typed code travels with the approval')
    const toast = useToastStore.getState().toasts[0]
    assert.equal(toast?.tone, 'error')
    assert.match(toast?.description ?? '', /no longer waiting/)
    bridge.approveResult = { ok: true }
    unmount()
  })

  run('Remove access asks, naming the MCP clients that go too, and says why when it fails', async () => {
    const paired = {
      name: 'BuildDog Android',
      scopes: [],
      createdAt: new Date(0).toISOString(),
      lastSeenAt: null,
      lastPeerNode: null,
      boundNode: 'nPhone',
    }
    const devices = [
      { ...paired, id: 'd1', origin: { kind: 'code' as const, by: null } },
      { ...paired, id: 'd2', name: 'pocket-client', origin: { kind: 'oauth' as const, by: 'pocket-client' } },
      { ...paired, id: 'd3', name: 'editor', boundNode: 'nDesk', origin: { kind: 'oauth' as const, by: 'editor' } },
    ]
    const mounted = mount(
      <>
        {popover(presence({ status: status({ devices }), live: { revision: 1, devices: [device()] } }))}
        <ConfirmActionHost />
      </>,
    )
    const dialog = () => dom.window.document.body.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    click(buttonLabelled(mounted, /^Remove access for BuildDog Android$/))
    assert.deepEqual(bridge.removeCalls, [], 'nothing before the answer')
    assert.match(dialog()?.textContent ?? '', /The MCP client on it is signed out too: pocket-client\./)
    assert.doesNotMatch(dialog()?.textContent ?? '', /editor/)
    bridge.removeFail = new Error('IPC went away')
    click(buttonNamed(dialog()!, /^Remove access$/))
    await flush()
    assert.deepEqual(bridge.removeCalls, [['d1']])
    assert.match(dialog()?.textContent ?? '', /Couldn’t remove access for BuildDog Android/)
    bridge.removeFail = null
    click(buttonNamed(dialog()!, /^Try again$/))
    await flush()
    assert.equal(dialog(), null, 'the question closes once it is done')
    unmount()
  })

  run('a quiet popover says so rather than rendering empty sections', () => {
    const mounted = mount(popover(presence()))
    assert.match(mounted.innerHTML, /No machines connected\./)
    assert.doesNotMatch(mounted.innerHTML, /No machines paired\./, 'one list, one empty line')
    assert.match(mounted.innerHTML, /Add a machine…/, 'the way in is offered from the popover itself')
    assert.match(mounted.innerHTML, /Remote settings/, 'beside the settings tab that holds the rest')
    assert.doesNotMatch(mounted.innerHTML, /Open Fleet/, 'the Fleet panel is retired — no button into it')
    unmount()
  })

  run(
    "off the tailnet the popover says nothing in its header and grays every machine; the words are the glyph tooltip's",
    () => {
      const error = 'Tailnet remote control is enabled but no Tailscale address was found.'
      const p = presence({
        status: status({ running: false, lastError: error }),
        mesh: [connection()],
        meshReachability: new Map([['conn-1', reach()]]),
      })
      const mounted = mount(popover(p))
      // The account menu's page head names the list, so the page has no header
      // of its own (shell-menu-account, 2026-12-04).
      assert.equal(mounted.querySelector('header'), null, 'no header of its own')
      // Owner ruling 2026-09-05: no dot and no sentence over the list. The
      // account menu's Remote row is grey, its tooltip says why, and every row
      // is drawn in disabled ink — remembered, not reachable.
      assert.doesNotMatch(mounted.textContent ?? '', /Not serving|Serving/, 'no listener word over the list')
      assert.ok(!mounted.querySelector('[class*="status-dot"]'), 'and no dot')
      assert.match(mounted.innerHTML, /data-tailnet-listening="false"/)
      assert.match(
        mounted.innerHTML,
        /aria-label="Not connected to Tailscale"/,
        'the machine glyph says why it is grey',
      )
      assert.match(mounted.innerHTML, /--text-disabled/, 'the machine row is in disabled ink')
      assert.doesNotMatch(mounted.innerHTML, /Check whether/, 'no Retry: nothing here can ask')
      assert.doesNotMatch(
        mounted.innerHTML,
        /data-machine-answering="true"/,
        'a machine main last saw answering is not claimed answering now',
      )
      const state = glyph(p)
      assert.equal(state.serving, false)
      assert.equal(state.answering, 0, 'nothing answers while this device is off the tailnet')
      assert.match(remoteGlyphTooltip(state), /not connected to Tailscale/)
      assert.match(remoteGlyphTooltip(state), /no Tailscale address/, 'the error rides the tooltip')
      assert.match(
        remoteGlyphTooltip(glyph(presence({ mesh: [connection()], meshReachability: new Map([['conn-1', reach()]]) }))),
        /live · 1 machine connected/,
      )
      assert.equal(
        glyph(presence({ mesh: [connection()], meshReachability: new Map([['conn-1', reach()]]) })).answering,
        1,
        'the count the glyph wears',
      )
      unmount()
    },
  )

  run('a paired machine can be dropped from here, and the half only they can do is said', async () => {
    act(() => {
      useToastStore.setState({ toasts: [] })
    })
    bridge.forgetCalls.length = 0
    const mounted = mount(popover(presence({ mesh: [connection()] })))
    click(buttonLabelled(mounted, /^Remove Sam’s MacBook Air/))
    await flush()
    assert.deepEqual(bridge.forgetCalls, ['conn-1'])
    const toast = useToastStore.getState().toasts[0]
    assert.match(toast?.title ?? '', /Sam’s MacBook Air disconnected/)
    assert.match(
      toast?.description ?? '',
      /remove access for “mini” in Settings › Remote access on that machine/,
      'the grant over there is theirs to end',
    )
    unmount()
  })

  // ── phase 2: a wrong code is refused inline, the third declines ──────────

  run('a wrong code is refused beside the field, in main’s words, and the field clears for another try', async () => {
    act(() => {
      useToastStore.setState({ toasts: [] })
    })
    bridge.approveCalls.length = 0
    bridge.approveResult = {
      ok: false,
      code: 'code_mismatch',
      message: 'That code did not match. 2 tries left.',
      attemptsLeft: 2,
      declined: false,
    }
    const mounted = mount(
      popover(
        presence({
          status: status({
            pairRequests: [
              {
                id: 'req-typo',
                deviceName: 'air',
                peerNode: 'sam-macbook-air',
                peerAddress: '100.4.4.4',
                createdAt: new Date().toISOString(),
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
                requestedScopes: ['workspace:read', 'workspace:operate'],
              },
            ],
          }),
        }),
      ),
    )
    await typeInto(codeInput(mounted), '48 19 7x2')
    click(buttonNamed(mounted, /^Allow/))
    await flush()
    assert.equal(bridge.approveCalls[0]?.code, '481972', 'digits only, six at most — what main is sent')
    assert.match(mounted.innerHTML, /2 tries left/, 'the mismatch reads beside the field')
    assert.equal(codeInput(mounted)?.value, '', 'cleared for another go')
    assert.equal(useToastStore.getState().toasts.length, 0, 'not a toast — the person is mid-typing')
    bridge.approveResult = { ok: true }
    unmount()
  })

  // ── phases 3 and 4: the waiting card, and rows that know whether the other end answers ──

  run(
    'a request this machine made shows its code large with the instruction to type it over there, and can be stopped',
    async () => {
      bridge.cancelCalls.length = 0
      const mounted = mount(
        popover(
          presence({
            meshRequests: [
              {
                requestId: 'tpr_9',
                endpoint: '100.5.5.5:8471',
                machineName: 'sam-macbook-air',
                comparisonCode: '481972',
                expiresAt: new Date(Date.now() + 4 * 60_000).toISOString(),
                reverseOffered: true,
              },
            ],
          }),
        ),
      )
      const markup = mounted.innerHTML
      assert.match(markup, /Waiting for sam-macbook-air/)
      assert.match(markup, /481 972/, 'the code, grouped the way it is read aloud')
      assert.match(markup, /Type this code on sam-macbook-air to allow it/)
      assert.match(markup, /If they allow it, sam-macbook-air can control this device too/, 'the reverse offer is said')
      click(buttonNamed(mounted, /Stop waiting/))
      await flush()
      assert.deepEqual(bridge.cancelCalls, ['tpr_9'])
      unmount()
    },
  )

  run(
    'machine rows read main’s reachability when no pane is open: reachable, not answering with Retry, revoked with Pair again',
    async () => {
      bridge.reachabilityCalls.length = 0
      let pairAgain = 0
      const retryPresence = presence({
        mesh: [
          connection(),
          connection({ id: 'conn-2', machineName: 'Studio', endpoint: '100.1.1.2:8471' }),
          connection({ id: 'conn-3', machineName: 'Old box', endpoint: '100.1.1.3:8471' }),
        ],
        meshReachability: new Map([
          ['conn-1', reach()],
          [
            'conn-2',
            reach({
              connectionId: 'conn-2',
              machineName: 'Studio',
              reachable: false,
              detail: 'no answer',
              lastReachedAt: Date.now() - 2 * 3_600_000,
            }),
          ],
          [
            'conn-3',
            reach({
              connectionId: 'conn-3',
              machineName: 'Old box',
              reachable: false,
              unauthorized: true,
              detail: 'Unauthorized.',
            }),
          ],
        ]),
      })
      const mounted = mount(
        <RemotePopover
          presence={retryPresence}
          environments={envs(retryPresence)}
          onOpenRemoteSettings={() => {
            pairAgain += 1
          }}
        />,
      )
      const markup = mounted.innerHTML
      // A machine that answers gets no line under its name (owner ruling
      // 2026-09-05): green is the whole message, and when the check ran is not a
      // fact anyone acts on.
      assert.doesNotMatch(markup, /checked just now/)
      assert.match(markup, /data-machine-answering="true"/)
      assert.match(markup, /aria-label="Connected"/)
      assert.match(
        markup,
        /Offline · 2 h/,
        'how long it has been silent — not a second clause about when it last was not',
      )
      assert.doesNotMatch(markup, /last reached/)
      assert.match(markup, /Access removed/)
      assert.match(markup, /aria-label="Pairing revoked"/)
      click(buttonLabelled(mounted, /^Check connection to Studio$/))
      await flush()
      assert.deepEqual(bridge.reachabilityCalls, ['tailnet:conn-2'], 'Retry re-checks that one machine')
      click(buttonNamed(mounted, /Pair again/))
      assert.equal(pairAgain, 1, 'Pair again opens the picker')
      assert.equal(
        glyph(
          presence({
            mesh: [connection()],
            meshReachability: new Map([['conn-1', reach({ reachable: false, unauthorized: true })]]),
          }),
        ).degraded,
        true,
        'a revocation degrades the glyph',
      )
      unmount()
    },
  )

  const suiteRun = queue.then(() => {
    if (failures > 0) {
      console.error(`RemotePopover.test.tsx: ${failures} failing`)
      process.exit(1)
    }
    console.log('RemotePopover.test.tsx: ok')
  })

  await suiteRun
})
