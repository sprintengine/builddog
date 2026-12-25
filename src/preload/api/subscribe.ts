import { ipc } from '../ipc-router'

/** Hear every push on `channel`, until the returned function is called. What it carries is typed by the member that uses it. */
export function subscribe(channel: string, onPush: (payload: any) => void): () => void {
  const listener = (_event: unknown, payload: unknown): void => onPush(payload)
  ipc.on(channel, listener)
  return () => void ipc.removeListener(channel, listener)
}
