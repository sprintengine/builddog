import type { StudioProtocolWindow } from '../../../packages/studio-protocol/src/handshake'

/** The protocol window a record read from disk or from a machine carries; null when it carries none. */
export function readProtocolWindow(record: unknown): StudioProtocolWindow | null {
  const { protocolVersion, minProtocolVersion } = (record ?? {}) as Record<string, unknown>
  return isVersion(protocolVersion) && isVersion(minProtocolVersion) ? { protocolVersion, minProtocolVersion } : null
}

function isVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1
}
