import type { NetworkInterfaceInfo, networkInterfaces } from 'node:os'
import { expect, test } from 'vitest'
import { createMachineRouteReader } from './machine-route'

function machine() {
  const state = {
    out: '192.168.1.5' as string | null,
    interfaces: { en0: ['192.168.1.5'] } as Record<string, string[]>,
  }
  const reader = createMachineRouteReader({
    outgoingAddress: async (type) => (type === 'udp4' ? state.out : null),
    interfaces: () =>
      Object.fromEntries(
        Object.entries(state.interfaces).map(([name, held]) => [
          name,
          held.map((address) => ({ address }) as NetworkInterfaceInfo),
        ]),
      ) as ReturnType<typeof networkInterfaces>,
  })
  return { state, reader }
}

test('a network is lost when its address is gone, whether or not another took its place', async () => {
  const { state, reader } = machine()
  const before = (await reader.current())!
  expect(before).toEqual({ address: '192.168.1.5', interfaceName: 'en0' })
  expect(await reader.lost(before)).toBe(false)
  Object.assign(state, { out: '10.0.0.7', interfaces: { en0: ['10.0.0.7'] } })
  expect(await reader.lost(before)).toBe(true)
  Object.assign(state, { out: null, interfaces: {} })
  expect(await reader.lost(before)).toBe(true)
  expect(await reader.current()).toBeNull()
})

test('a VPN that comes up over a network takes it over; a cable beside the Wi-Fi does not', async () => {
  const { state, reader } = machine()
  const before = (await reader.current())!
  Object.assign(state, { out: '10.8.0.2', interfaces: { en0: ['192.168.1.5'], utun4: ['10.8.0.2'] } })
  expect(await reader.lost(before)).toBe(true)
  Object.assign(state, { out: '192.168.1.9', interfaces: { en0: ['192.168.1.5'], en7: ['192.168.1.9'] } })
  expect(await reader.lost(before)).toBe(false)
  // A VPN for some addresses only leaves the way out as it was.
  Object.assign(state, { out: '192.168.1.5', interfaces: { en0: ['192.168.1.5'], utun4: ['10.8.0.2'] } })
  expect(await reader.lost(before)).toBe(false)
})

test("this machine's own way out is read without failing, and is not lost a moment later", async () => {
  const reader = createMachineRouteReader()
  const route = await reader.current()
  if (route) expect(await reader.lost(route)).toBe(false)
})

test('a system that will not list its interfaces tells no way out, and loses none', async () => {
  const reader = createMachineRouteReader({
    outgoingAddress: async () => '192.168.1.5',
    interfaces: () => {
      throw new Error('ERR_SYSTEM_ERROR')
    },
  })
  expect(await reader.current()).toBeNull()
  expect(await reader.lost({ address: '192.168.1.5', interfaceName: 'en0' })).toBe(false)
})
