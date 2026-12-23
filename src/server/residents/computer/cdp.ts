import { copy } from '../../../shared/copy'

// A small client of Chrome's DevTools protocol, over the browser's one socket
// on loopback. A tab is a session on that socket (`Target.attachToTarget` with
// `flatten`), so one connection serves every tab.

export type CdpEvent = { method: string; params: Record<string, unknown>; sessionId?: string }

export type Cdp = {
  /** Rejects when Chrome refuses the command or the socket closes. */
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<Record<string, unknown>>
  onEvent(listener: (event: CdpEvent) => void): void
  /** Settles once the socket has closed, whoever closed it. */
  closed: Promise<void>
}

type Waiting = { resolve(result: Record<string, unknown>): void; reject(error: Error): void }

export async function connectCdp(url: string): Promise<Cdp> {
  const socket = new WebSocket(url)
  const waiting = new Map<number, Waiting>()
  const listeners = new Set<(event: CdpEvent) => void>()
  let sequence = 0
  let open = false
  const closed = new Promise<void>((resolve) => {
    socket.addEventListener('close', () => {
      open = false
      for (const each of waiting.values()) each.reject(new Error(copy.server.residentsComputer.browserClosed))
      waiting.clear()
      resolve()
    })
  })
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true })
    socket.addEventListener('error', () => reject(new Error(copy.server.residentsComputer.browserDidNotAnswer)), {
      once: true,
    })
  })
  open = true
  socket.addEventListener('message', (message) => {
    const heard = JSON.parse(String(message.data)) as {
      id?: number
      result?: Record<string, unknown>
      error?: { message?: string }
      method?: string
      params?: Record<string, unknown>
      sessionId?: string
    }
    if (heard.id !== undefined) {
      const asked = waiting.get(heard.id)
      waiting.delete(heard.id)
      if (heard.error) asked?.reject(new Error(heard.error.message ?? copy.server.residentsComputer.browserRefused))
      else asked?.resolve(heard.result ?? {})
      return
    }
    if (!heard.method) return
    const event: CdpEvent = {
      method: heard.method,
      params: heard.params ?? {},
      ...(heard.sessionId ? { sessionId: heard.sessionId } : {}),
    }
    for (const listener of listeners) listener(event)
  })
  return {
    send(method, params = {}, sessionId) {
      if (!open) return Promise.reject(new Error(copy.server.residentsComputer.browserClosed))
      const id = ++sequence
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
      })
    },
    onEvent: (listener) => void listeners.add(listener),
    closed,
  }
}
