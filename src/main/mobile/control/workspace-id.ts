import { createHash } from 'crypto'
import { resolve } from 'path'

// A workspace's folder as an opaque, path-free key. The key is a one-way hash,
// so the absolute path never appears in anything that carries the key, such as
// the names of the canvas stores.

const WORKSPACE_ID_PREFIX = 'ws_'

export function deriveWorkspaceId(workspaceRoot: string): string {
  const normalized = resolve(workspaceRoot)
  return WORKSPACE_ID_PREFIX + createHash('sha256').update(normalized).digest('hex').slice(0, 24)
}
