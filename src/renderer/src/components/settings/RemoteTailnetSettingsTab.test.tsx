import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'

// jsdom globals must exist before React mounts
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { RemoteTailnetSettingsTab } from './RemoteTailnetSettingsTab'
import { ConfirmActionHost } from '../actions/confirmAction'
import { test } from 'vitest'

test('RemoteTailnetSettingsTab', async () => {
  // Settings › Remote, mounted.
  //
  // What this pins is the shape of the rebuilt tab, because the rebuild was
  // mostly SUBTRACTION and a subtraction has no other test: the notifications
  // switch, the "This machine" block with its address and port, the Scan button,
  // the second and third lists of the same machines, and every helper sentence
  // are gone, and nothing but a mount can say so. What it adds is the one thing
  // the old tab could not do — see and widen a paired machine's scopes.

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.HTMLInputElement = dom.window.HTMLInputElement
  anyGlobal.HTMLButtonElement = dom.window.HTMLButtonElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true

  const bridge = {
    forgetCalls: [] as Array<{ deviceIds?: string[]; connectionId?: string }>,
    revokeCalls: [] as string[],
    scopeCalls: [] as Array<{ deviceId: string; scopes: string[] }>,
    offerCalls: [] as string[][],
    enabledCalls: [] as boolean[],
    listPeersCalls: 0,
  }

  // Relative to the real clock, because the tab reads `Date.now()`: a fixed
  // timestamp would make the last-seen token drift with the calendar.
  const MINUTES_AGO_35 = new Date(Date.now() - 35 * 60_000).toISOString()
  const SECONDS_AGO_30 = new Date(Date.now() - 30_000).toISOString()

  const DEVICE = {
    id: 'tnd_1',
    name: 'DESKTOP-A1B2C3D',
    scopes: ['workspace:read', 'workspace:operate'],
    createdAt: '2026-09-01T09:00:00.000Z',
    lastSeenAt: SECONDS_AGO_30,
    lastPeerNode: 'desktop-a1b2c3d.example.ts.net',
    origin: { kind: 'approval', by: 'desktop-a1b2c3d.example.ts.net' },
  }

  const STATUS = {
    enabled: true,
    running: true,
    endpoint: '100.64.0.66:8471',
    port: 8471,
    tailnetAddress: '100.64.0.66',
    lastError: null,
    notifications: true,
    devices: [DEVICE],
    pairing: null,
    pairRequests: [],
  }

  const PEERS = [
    {
      id: 'n0',
      hostName: 'mac-mini',
      dnsName: 'mac-mini.example.ts.net',
      address: '100.64.0.66',
      os: 'macOS',
      online: true,
      isSelf: true,
      lastSeenAt: null,
      studio: { product: 'BuildDog MCP', transportVersion: 1, protocolVersions: [] },
    },
    {
      id: 'n1',
      hostName: 'DESKTOP-A1B2C3D',
      dnsName: 'desktop-a1b2c3d.example.ts.net',
      address: '100.64.0.70',
      os: 'windows',
      online: true,
      isSelf: false,
      lastSeenAt: SECONDS_AGO_30,
      studio: { product: 'BuildDog MCP', transportVersion: 1, protocolVersions: [] },
    },
    {
      id: 'n2',
      hostName: 'Android-Phone',
      dnsName: 'android-phone.example.ts.net',
      address: '100.64.0.80',
      os: 'android',
      online: false,
      isSelf: false,
      lastSeenAt: MINUTES_AGO_35,
      studio: null,
    },
  ]

  // A request this machine made to the phone, waiting for its code.
  const REQUEST = {
    requestId: 'req_1',
    endpoint: '100.64.0.80:8471',
    machineName: 'android-phone.example.ts.net',
    comparisonCode: '334021',
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    reverseOffered: false,
  }

  ;(dom.window as unknown as { api: unknown }).api = {
    platform: 'darwin',
    tailnetGetStatus: () => Promise.resolve(STATUS),
    tailnetGetLiveState: () => Promise.resolve({ revision: 0, devices: [] }),
    tailnetSetEnabled: (next: boolean) => {
      bridge.enabledCalls.push(next)
      return Promise.resolve(STATUS)
    },
    tailnetOfferPairing: (scopes: string[]) => {
      bridge.offerCalls.push(scopes)
      return Promise.resolve({ token: 'mcpair_x', scopes, expiresAt: '2026-10-10T12:00:00.000Z', pairingUrl: null })
    },
    tailnetCancelPairing: () => Promise.resolve(STATUS),
    tailnetForgetMachine: (input: { deviceIds?: string[]; connectionId?: string }) => {
      bridge.forgetCalls.push(input)
      return Promise.resolve({
        status: STATUS,
        connections: [],
        revokedDeviceIds: input.deviceIds ?? [],
        forgottenConnectionId: null,
      })
    },
    tailnetRevokeDevice: (deviceId: string) => {
      bridge.revokeCalls.push(deviceId)
      return Promise.resolve(STATUS)
    },
    tailnetUpdateDeviceScopes: (deviceId: string, scopes: string[]) => {
      bridge.scopeCalls.push({ deviceId, scopes })
      return Promise.resolve(STATUS)
    },
    tailnetListPeers: () => {
      bridge.listPeersCalls += 1
      return Promise.resolve({ tailscaleAvailable: true, unavailableReason: null, probedPort: 8471, peers: PEERS })
    },
    meshListConnections: () => Promise.resolve([]),
    meshGetLiveState: () => Promise.resolve({ revision: 0, attachments: [], requests: [REQUEST], reachability: [] }),
    onTailnetEvent: () => () => {},
    onMeshEvent: () => () => {},
    clipboardWriteText: () => Promise.resolve(),
    studioLocalAppsStatus: () =>
      Promise.resolve({ running: true, socketPath: '', lastError: null, apps: [], offers: [] }),
    onStudioLocalAppsChanged: () => () => {},
    mcpHttpStatus: () => Promise.resolve({ running: false, url: null, clients: [], lastError: null }),
    automationGetStatus: () =>
      Promise.resolve({ running: true, socketPath: null, bridgeScriptPath: null, lastError: null }),
  }

  let failures = 0
  let queue: Promise<void> = Promise.resolve()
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

  async function mount(): Promise<{ host: HTMLElement; unmount: () => void }> {
    const host = dom.window.document.createElement('div')
    dom.window.document.body.append(host)
    let root: Root | null = null
    await act(async () => {
      root = createRoot(host)
      root.render(
        <>
          <RemoteTailnetSettingsTab />
          <ConfirmActionHost />
        </>,
      )
    })
    // Let the mount-time reads (status, peers, presence) settle.
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    return {
      host,
      unmount: () => {
        act(() => root?.unmount())
        host.remove()
      },
    }
  }

  function buttonNamed(host: HTMLElement, name: RegExp): HTMLButtonElement | null {
    return (
      [...host.querySelectorAll('button')].find((button) =>
        name.test((button.getAttribute('aria-label') ?? button.textContent ?? '').trim()),
      ) ?? null
    )
  }

  const menuItem = (name: RegExp) =>
    [...dom.window.document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) =>
      name.test(item.textContent ?? ''),
    )

  run('the tab is a header, one switch, and one list of machines', async () => {
    const { host, unmount } = await mount()
    const markup = host.innerHTML

    assert.match(markup, /Remote/)
    assert.match(markup, /Listening/, 'the listener state is the page’s one status word')
    assert.match(markup, /Remote control from your other devices/)
    // Who is let in, then the machines that are not.
    const listed = (name: string) =>
      [...host.querySelectorAll(`ul[aria-label="${name}"] [data-machine]`)].map((row) =>
        row.getAttribute('data-machine'),
      )
    assert.equal(listed('Who has access').length, 1, 'the paired desktop alone')
    assert.equal(listed('Your machines').length, 2, 'this machine and the phone to pair')
    assert.match(markup, /Can change your projects and scheduled agents/, 'what it may do, in words')

    // The subtractions, each of which was its own row or section before.
    assert.doesNotMatch(markup, /Pairing notifications/, 'the notifications switch is gone from the UI')
    assert.doesNotMatch(markup, /This machine/, 'no This machine block')
    assert.doesNotMatch(markup, /100\.91\.70\.66/, 'no tailnet address anywhere')
    assert.doesNotMatch(markup, /8471/, 'no port, and no endpoint')
    assert.doesNotMatch(markup, />Scan</, 'the scan runs by itself')
    assert.doesNotMatch(markup, /same tools a local agent has/, 'every helper sentence is cut')
    assert.doesNotMatch(markup, /Scan to see the machines/)
    assert.doesNotMatch(markup, /Connect to another Studio/)

    // One row per Tailscale node, merged from devices + peers.
    assert.equal(host.querySelectorAll('[data-machine]').length, 3, 'this machine, the paired desktop, the phone')
    assert.match(markup, /This device/, 'the self row carries the chip')
    assert.match(markup, /Windows/)
    assert.match(markup, /2 permissions/, 'the scope count is the row’s one link')
    assert.match(markup, /Live/)
    // Never the word "offline": an asleep machine is not in an error state.
    assert.doesNotMatch(markup, /Offline/)
    assert.match(markup, /title="Last seen 35 minutes ago"/, 'the token’s long form rides the title')

    assert.ok(bridge.listPeersCalls > 0, 'the peer scan ran on mount with no Scan button')
    unmount()
  })

  run('the scopes popover names what is missing, and Grant widens the device', async () => {
    const { host, unmount } = await mount()
    const trigger = buttonNamed(host, /^2 permissions$/)
    assert.ok(trigger, 'the count is a button')
    await act(async () => {
      trigger?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    // The surface is portaled to <body>.
    const surface = dom.window.document.body.querySelector('[role="dialog"]')
    assert.ok(surface, 'the popover opened')
    const text = surface?.textContent ?? ''
    assert.match(text, /What it can do here/)
    // Said in the words the pairing dialog uses, and never as a scope's id.
    assert.match(text, /Operate workspaces/)
    assert.match(text, /Not allowed/)
    assert.match(text, /View conversations/)
    assert.match(text, /Operate conversations/)
    assert.doesNotMatch(text, /workspace:operate/)
    // What the missing conversation scopes cost, in a sentence.
    assert.match(text, /It can't see chats here\./)

    const grant = [...dom.window.document.body.querySelectorAll('button')].find(
      (button) => (button.textContent ?? '').trim() === 'Grant',
    )
    assert.ok(grant, 'Grant is offered beside the missing set')
    await act(async () => {
      grant?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    assert.deepEqual(bridge.scopeCalls.at(-1)?.deviceId, 'tnd_1')
    // Every family, never the owner's own machine: that is picked at a Standard pairing or by name.
    assert.deepEqual(bridge.scopeCalls.at(-1)?.scopes, [
      'workspace:read',
      'workspace:operate',
      'conversation:read',
      'conversation:operate',
    ])
    unmount()
  })

  run('machine:operate is given and taken back on its own line', async () => {
    const openScopes = async (host: HTMLElement, count: RegExp) => {
      const trigger = buttonNamed(host, count)
      assert.ok(trigger, 'the count is a button')
      await act(async () => {
        trigger?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
      return dom.window.document.body.querySelector('[role="dialog"]')
    }
    const click = async (button: Element | null | undefined) => {
      assert.ok(button)
      await act(async () => {
        button?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
      })
    }
    const held = DEVICE.scopes

    // Not granted: the line carries its own Grant, which adds it alone.
    let { host, unmount } = await mount()
    let surface = await openScopes(host, /^2 permissions$/)
    await click(surface?.querySelector('button[aria-label="Grant Operate this machine"]'))
    assert.deepEqual(bridge.scopeCalls.at(-1), {
      deviceId: 'tnd_1',
      scopes: ['workspace:read', 'workspace:operate', 'machine:operate'],
    })
    unmount()

    // Granted: the line carries Take back, which removes it alone.
    DEVICE.scopes = [...held, 'machine:operate']
    ;({ host, unmount } = await mount())
    surface = await openScopes(host, /^3 permissions$/)
    assert.equal(surface?.querySelector('button[aria-label="Grant Operate this machine"]'), null)
    await click(surface?.querySelector('button[aria-label="Take back Operate this machine"]'))
    assert.deepEqual(bridge.scopeCalls.at(-1)?.scopes, held)
    // It carries what the others name, so there is nothing beside it to grant.
    assert.doesNotMatch(surface?.textContent ?? '', /Not allowed|Grant/)
    DEVICE.scopes = held
    unmount()
  })

  run('Revoke ends both halves through one call', async () => {
    const { host, unmount } = await mount()
    const revoke = buttonNamed(host, /^Remove access for /)
    assert.ok(revoke, 'a paired row offers Revoke')
    await act(async () => {
      revoke?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    // It asks first: what is lost cannot be put back without pairing again.
    assert.equal(bridge.forgetCalls.length, 0)
    const dialog = dom.window.document.body.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    assert.ok(dialog, 'Revoke asks')
    await act(async () => {
      buttonNamed(dialog!, /^Remove access$/)?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    // Both ids go in every time: a row that revoked only the inbound device left
    // the outbound credential live, and the machine kept answering.
    assert.deepEqual(bridge.forgetCalls.at(-1), { deviceIds: ['tnd_1'], connectionId: undefined })
    unmount()
  })

  run(
    'Remove access takes what its question names: an MCP client alone, or a computer with all that is on it',
    async () => {
      const api = (dom.window as unknown as { api: { tailnetGetStatus: () => Promise<unknown> } }).api
      const read = api.tailnetGetStatus
      const client = { ...DEVICE, boundNode: 'nDesk', origin: { kind: 'oauth', by: null } }
      api.tailnetGetStatus = () =>
        Promise.resolve({
          ...STATUS,
          devices: [
            { ...DEVICE, boundNode: 'nDesk' },
            // The same desktop, introduced by another machine: it can do more than the first says.
            { ...DEVICE, id: 'tnd_2', boundNode: 'nDesk', scopes: ['machine:operate'], lastSeenAt: null },
            { ...client, id: 'tnd_editor', name: 'editor' },
            { ...client, id: 'tnd_cli', name: 'cli' },
            {
              ...client,
              id: 'tnd_other',
              name: 'elsewhere',
              boundNode: 'nOther',
              lastPeerNode: 'other.example.ts.net',
            },
          ],
        })
      const { host, unmount } = await mount()
      const dialog = () => dom.window.document.body.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
      const row = host.querySelector('[data-machine="desktop-a1b2c3d.example.ts.net"]')
      assert.match(
        row?.textContent ?? '',
        /Can do everything here that you can/,
        'what its two devices may do together',
      )
      assert.equal(host.querySelectorAll('ul[aria-label="Who has access"] [data-machine]').length, 1)

      await act(async () => buttonNamed(host, /^Remove access for editor$/)?.click())
      assert.match(dialog()?.textContent ?? '', /Nothing else on its computer loses access\./)
      await act(async () => buttonNamed(dialog()!, /^Remove access$/)?.click())
      assert.deepEqual(bridge.revokeCalls, ['tnd_editor'])
      const forgotten = bridge.forgetCalls.length

      await act(async () => buttonNamed(host, /^Remove access for DESKTOP-A1B2C3D$/)?.click())
      const question = dialog()?.textContent ?? ''
      assert.match(question, /The MCP clients on it are signed out too: editor and cli\./)
      assert.match(question, /other machines of yours cut it off as well/)
      assert.doesNotMatch(question, /elsewhere/)
      await act(async () => buttonNamed(dialog()!, /^Remove access$/)?.click())
      assert.equal(bridge.forgetCalls.length, forgotten + 1)
      assert.deepEqual(bridge.forgetCalls.at(-1)?.deviceIds, ['tnd_1', 'tnd_2'])

      // Taking a scope back takes it from each, and gives none of them another.
      await act(async () => buttonNamed(host, /^3 permissions$/)?.click())
      await act(async () =>
        dom.window.document.body
          .querySelector<HTMLElement>('button[aria-label="Take back Operate this machine"]')
          ?.click(),
      )
      assert.deepEqual(bridge.scopeCalls.slice(-2), [
        { deviceId: 'tnd_1', scopes: DEVICE.scopes },
        { deviceId: 'tnd_2', scopes: [] },
      ])
      api.tailnetGetStatus = read
      unmount()
    },
  )

  run('turning remote access off names who is cut off, and does nothing until told to', async () => {
    const { host, unmount } = await mount()
    await act(async () => {
      host.querySelector<HTMLElement>('[role="switch"]')?.click()
    })
    const dialog = dom.window.document.body.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')
    assert.match(dialog?.textContent ?? '', new RegExp(DEVICE.name))
    assert.deepEqual(bridge.enabledCalls, [])
    await act(async () => {
      buttonNamed(dialog!, /^Turn off$/)?.click()
    })
    assert.deepEqual(bridge.enabledCalls, [false])
    unmount()
  })

  run('a status that cannot be read keeps its row, with the reason and a way to look again', async () => {
    const api = (dom.window as unknown as { api: { tailnetGetStatus: () => Promise<unknown> } }).api
    const read = api.tailnetGetStatus
    api.tailnetGetStatus = () => Promise.reject(new Error('connect ECONNREFUSED 127.0.0.1:1'))
    const { host, unmount } = await mount()
    assert.match(host.textContent ?? '', /Remote control from your other devices/)
    assert.doesNotMatch(host.textContent ?? '', /ECONNREFUSED/)
    // Nor does the list say that nobody has access, which it has not been told.
    assert.doesNotMatch(host.textContent ?? '', /Nobody but you/)
    assert.match(
      host.querySelector('ul[aria-label="Who has access"]')?.textContent ?? '',
      /Paired devices and their MCP clients.*Try again/,
    )
    api.tailnetGetStatus = read
    await act(async () => {
      buttonNamed(host, /^Try again$/)?.click()
    })
    assert.match(host.textContent ?? '', /Listening/)
    unmount()
  })

  run('with no Tailscale the page says what is missing, where to get it, and looks again', async () => {
    const api = (dom.window as unknown as { api: Record<string, unknown> }).api
    const { tailnetGetStatus, tailnetListPeers } = api
    api.tailnetGetStatus = () =>
      Promise.resolve({ ...STATUS, enabled: false, running: false, endpoint: null, tailnetAddress: null, devices: [] })
    api.tailnetListPeers = () =>
      Promise.resolve({ tailscaleAvailable: false, unavailableReason: 'x', probedPort: 8471, peers: [] })
    const { host, unmount } = await mount()
    assert.ok(buttonNamed(host, /^Get Tailscale$/), 'the way to get it')
    await act(async () => buttonNamed(host, /^Add$/)?.click())
    assert.equal(menuItem(/^Pair a device/)?.disabled, true)
    await act(async () => buttonNamed(host, /^Add$/)?.click())
    Object.assign(api, { tailnetGetStatus, tailnetListPeers })
    await act(async () => {
      buttonNamed(host, /^Check again$/)?.click()
    })
    assert.equal(buttonNamed(host, /^Get Tailscale$/), null)
    unmount()
  })

  run('Pair a device opens the modal, and Create link mints the chosen set', async () => {
    const { host, unmount } = await mount()
    await act(async () => buttonNamed(host, /^Add$/)?.click())
    const pair = menuItem(/^Pair a device/)
    assert.ok(pair, 'the Add menu’s first way in')
    await act(async () => {
      pair?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    const dialog = dom.window.document.body.querySelector('[role="dialog"][aria-modal="true"]')
    assert.ok(dialog, 'the modal opened')
    const text = dialog?.textContent ?? ''
    assert.match(text, /Pair a device/)
    assert.match(text, /Read only/)
    assert.match(text, /Standard/)
    // Every row, named for what it reveals.
    assert.match(text, /View conversations/)
    assert.match(text, /Operate conversations/)
    assert.match(text, /Operate this machine/)
    assert.equal(dialog?.querySelectorAll('input[type="checkbox"]').length, 5)
    // Standard is the default preset, every scope included (owner ruling
    // 2026-09-10) — so every box is ticked when the dialog opens.
    assert.equal(dialog?.querySelectorAll('input[type="checkbox"]:checked').length, 5)

    const create = [...dom.window.document.body.querySelectorAll('button')].find(
      (button) => (button.textContent ?? '').trim() === 'Create link',
    )
    await act(async () => {
      create?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })
    assert.deepEqual(bridge.offerCalls.at(-1), [
      'workspace:read',
      'workspace:operate',
      'conversation:read',
      'conversation:operate',
      'machine:operate',
    ])
    unmount()
  })

  run('the code to type sits under the machine it was asked of', async () => {
    const { host, unmount } = await mount()
    const row = host.querySelector('[data-machine="android-phone.example.ts.net"]')
    const card = row?.querySelector('[data-outbound-request="req_1"]')
    assert.ok(card, 'the waiting request is drawn inside the phone’s row')
    assert.match(card?.textContent ?? '', /334 021/)
    assert.match(card?.textContent ?? '', /Pairing code: type it on that machine/)
    assert.match(card?.textContent ?? '', /Type this code on android-phone\.example\.ts\.net to allow it\./)
    assert.ok(!/^Pair$/.test(row?.querySelector('button')?.textContent?.trim() ?? ''), 'no second Pair while it waits')
    assert.equal(host.querySelectorAll('[data-outbound-request]').length, 1, 'drawn once, not again at the foot')
    assert.doesNotMatch(host.innerHTML, /Codes to type on other machines/)
    unmount()
  })

  const suiteRun = queue.then(() => {
    if (failures > 0) {
      console.error(`${failures} check(s) failed`)
      process.exit(1)
    }
    console.log('RemoteTailnetSettingsTab.test.tsx: ok')
  })

  await suiteRun
})
