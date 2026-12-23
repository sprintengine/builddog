// An MCP server as the person adds or changes it in a form (`mcpServers.save`).

export const MCP_SERVER_LIMITS = {
  name: 100,
  /** A command, an address or a line of arguments. */
  text: 16_000,
  values: 64,
  valueName: 200,
  value: 16_000,
} as const

/**
 * One variable or header. With `secret`, its value is sealed where the server
 * runs and never sent back; without a value, the one that is already saved
 * under the name is kept. A variable with no value that is not a secret is
 * read from the environment of the machine that the server runs on. On a
 * server with an address, that is the variable that holds its bearer token.
 */
export type McpServerValue = { name: string; value?: string; secret?: boolean }

export type McpServerInput = {
  /** The server to change; absent for a new one. It keeps its id when it is renamed. */
  id?: string
  name: string
  /** A program on the PATH, or a full path. A server has this or a `url`. */
  command?: string
  /** The arguments on one line. Quotes keep spaces together. */
  argsLine?: string
  url?: string
  env: McpServerValue[]
  headers: McpServerValue[]
}

export type McpServerSaveResult = { ok: true; id: string } | { ok: false; message: string }
