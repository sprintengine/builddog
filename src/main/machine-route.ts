import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'

// Which way this machine's traffic leaves it. An agent keeps its connection to
// its service open between messages, and one opened over a Wi-Fi or a VPN that
// is gone since is dead without the agent knowing: its next request waits on
// it for minutes. The runtime compares the way out at the last answered turn
// with the one now, before it hands an agent that sat idle a message.

export type MachineRoute = { address: string; interfaceName: string }

export type MachineRouteReader = {
  /** The way out now, or null when there is none or it cannot be told. */
  current(): Promise<MachineRoute | null>
  /** Whether a connection opened over `before` can no longer be in use. */
  lost(before: MachineRoute): Promise<boolean>
}

type Interfaces = ReturnType<typeof networkInterfaces>

// Addresses kept for documentation, which lie outside every local network, so
// the system answers with its way to the internet.
const FAR_ADDRESSES = [
  ['udp4', '198.51.100.1'],
  ['udp6', '2001:db8::1'],
] as const

// What the systems and the VPN programs call their tunnels. A tunnel with
// another name is missed, and the chat goes on as it did before.
const TUNNEL_NAME = /^(utun|tun|tap|wg|ppp|ipsec|gpd|cscotun|nordlynx|proton|tailscale|wireguard)/i

/** Connecting a UDP socket only picks the way out; nothing is sent. */
function outgoingAddress(type: 'udp4' | 'udp6', far: string): Promise<string | null> {
  return new Promise((resolve) => {
    const socket = createSocket(type)
    const settle = (address: string | null) => {
      socket.close()
      resolve(address)
    }
    socket.once('error', () => settle(null))
    socket.connect(9, far, () => settle(socket.address().address))
  })
}

function interfaceHolding(address: string, interfaces: Interfaces): string | null {
  for (const [name, entries] of Object.entries(interfaces))
    if (entries?.some((entry) => entry.address === address)) return name
  return null
}

export function createMachineRouteReader(
  read: {
    outgoingAddress: typeof outgoingAddress
    interfaces: () => Interfaces
  } = { outgoingAddress, interfaces: networkInterfaces },
): MachineRouteReader {
  // The system may refuse to list them (a service that may not open a netlink
  // socket). Then nothing can be told, and a message must go all the same.
  const interfaces = (): Interfaces | null => {
    try {
      return read.interfaces()
    } catch {
      return null
    }
  }
  const current = async (): Promise<MachineRoute | null> => {
    for (const [type, far] of FAR_ADDRESSES) {
      const address = await read.outgoingAddress(type, far)
      const held = address && interfaces()
      const interfaceName = held && interfaceHolding(address, held)
      if (address && interfaceName) return { address, interfaceName }
    }
    return null
  }
  return {
    current,
    async lost(before) {
      const held = interfaces()
      if (!held) return false
      if (interfaceHolding(before.address, held) === null) return true
      // The old address stays when a VPN comes up over it, but what was open
      // on it is sent into the tunnel or stopped. A second ordinary network
      // (a cable plugged in beside the Wi-Fi) leaves the first one's working.
      const now = await current()
      return now !== null && now.interfaceName !== before.interfaceName && TUNNEL_NAME.test(now.interfaceName)
    },
  }
}
