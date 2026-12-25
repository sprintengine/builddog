// The checks every reader of the wire starts from, defined once for the
// package's own modules. Not part of the package's entry (public.ts).

/** A plain object: an array is not one. */
export function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** A plain object's fields, or none for anything else. */
export function fields(value: unknown): Record<string, unknown> {
  return record(value) ? value : {}
}

export function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
}

/** A whole number, zero or more. */
export function integer(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function text(value: unknown, max = 20_000): value is string {
  return typeof value === 'string' && value.length <= max
}

/** The chat a frame names, by its workspace and agent alone. */
export function chatKey(value: unknown): { workspaceId: string; agentId: string } | null {
  return record(value) && id(value.workspaceId) && id(value.agentId)
    ? { workspaceId: value.workspaceId, agentId: value.agentId }
    : null
}
