// `codex` format: TOML with one `[mcp_servers.<id>]` table per server.
//
// Deliberately not a TOML dependency: the only thing anyone needs out of a
// codex config here is those tables and their scalar/array/inline-table values,
// and a full TOML parser would buy nothing but a larger parse surface for
// third-party bytes. Unbalanced or unterminated values throw, which the file
// reader turns into `malformed` rather than silently dropping a server.

import { createFileMcpConfigReader, type McpConfigReader, type RawMcpServer } from './reader'
import { stringArray, stringRecord, stringValue } from './values'

import type { McpTransport } from '../../shared/electron-api'
import { copy } from '../../shared/copy'

export function parseCodexMcpServers(raw: string): RawMcpServer[] {
  const sections = parseCodexConfigTables(raw, 'mcp_servers')
  const servers: RawMcpServer[] = []
  for (const [id, config] of Object.entries(sections)) {
    if (!id) continue
    const url = stringValue(config.url)
    const command = stringValue(config.command)
    const transport: McpTransport = url ? 'http' : 'stdio'
    if (transport === 'stdio' && !command) continue
    const bearer = stringValue(config.bearer_token_env_var)
    const envVarNames = [...stringArray(config.env_vars), ...(bearer ? [bearer] : [])]
    servers.push({
      id,
      name: id,
      transport,
      command,
      args: stringArray(config.args),
      url,
      env: stringRecord(config.env),
      headers: stringRecord(config.http_headers),
      envVarNames,
      enabled: config.enabled === false ? false : true,
    })
  }
  return servers
}

export const codexMcpReader: McpConfigReader = createFileMcpConfigReader('codex', parseCodexMcpServers)

export function parseCodexConfigTables(
  raw: string,
  table: 'mcp_servers' | 'plugins' | 'skills',
): Record<string, Record<string, unknown>> {
  const sections: Record<string, Record<string, unknown>> = {}
  let current: Record<string, unknown> | null = null
  const lines = raw.split(/\r?\n/)
  const header = new RegExp(`^\\[\\s*${table}\\s*(?:\\.\\s*(.+?)\\s*)?\\]$`)

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = stripTomlComment(lines[lineIndex]!).trim()
    if (!line) continue

    const section = line.match(header)
    if (section) {
      const id = section[1] ? parseTomlKey(section[1]) : ''
      current = sections[id] ?? (sections[id] = {})
      continue
    }
    // A table that is not one of ours ends the current server; codex configs
    // carry model, profile and sandbox tables alongside the MCP ones.
    if (/^\[\[?/.test(line)) {
      current = null
      continue
    }
    if (!current) continue

    const separator = indexOfUnquoted(line, '=')
    if (separator <= 0) continue
    const key = parseTomlKey(line.slice(0, separator).trim())
    if (!key) continue
    let value = line.slice(separator + 1).trim()
    while (value && !isCompleteTomlValue(value)) {
      lineIndex += 1
      if (lineIndex >= lines.length) {
        throw new Error(copy.main.mcpConfigReaders.codex.unterminatedTOMLValueForKey(key))
      }
      const continuation = stripTomlComment(lines[lineIndex]!).trim()
      if (continuation) value = `${value} ${continuation}`
    }
    current[key] = parseTomlValue(value)
  }

  return sections
}

function parseTomlValue(value: string): unknown {
  if (!value) return ''
  if (!isCompleteTomlValue(value)) throw new Error(copy.main.mcpConfigReaders.codex.unbalancedTOMLValue)
  if (value === 'true') return true
  if (value === 'false') return false
  if (value.startsWith('"') || value.startsWith("'")) return parseTomlString(value)
  if (value.startsWith('[')) {
    if (!value.endsWith(']')) throw new Error(copy.main.mcpConfigReaders.codex.invalidTOMLArrayValue)
    return splitTopLevel(value.slice(1, -1)).map((part) => parseTomlValue(part.trim()))
  }
  if (value.startsWith('{')) {
    if (!value.endsWith('}')) throw new Error(copy.main.mcpConfigReaders.codex.invalidTOMLInlineTableValue)
    const record: Record<string, unknown> = {}
    for (const part of splitTopLevel(value.slice(1, -1))) {
      const separator = indexOfUnquoted(part, '=')
      if (separator <= 0) continue
      const key = parseTomlKey(part.slice(0, separator).trim())
      if (!key) continue
      record[key] = parseTomlValue(part.slice(separator + 1).trim())
    }
    return record
  }
  return value
}

/**
 * Walk the characters of a TOML fragment that sit outside its strings. `visit`
 * is told whether the character is inside an array or inline table, and stops
 * the walk by returning true. Answers whether every string, bracket and brace
 * that was opened was also closed.
 */
function walkUnquoted(value: string, visit: (char: string, index: number, nested: boolean) => boolean): boolean {
  let quote: string | null = null
  let escaped = false
  let brackets = 0
  let braces = 0
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]!
    if (quote === '"' && char === '\\' && !escaped) {
      escaped = true
      continue
    }
    if (!escaped && (char === '"' || char === "'")) {
      quote = quote === char ? null : (quote ?? char)
    } else if (!quote) {
      if (char === '[') brackets += 1
      if (char === ']') brackets -= 1
      if (char === '{') braces += 1
      if (char === '}') braces -= 1
      if (visit(char, index, brackets !== 0 || braces !== 0)) break
    }
    escaped = false
  }
  return quote === null && brackets === 0 && braces === 0
}

/** Where a character first appears outside a string, or -1. */
function indexOfUnquoted(value: string, wanted: string): number {
  let found = -1
  walkUnquoted(value, (char, index) => {
    if (char === wanted) found = index
    return found !== -1
  })
  return found
}

function isCompleteTomlValue(value: string): boolean {
  return walkUnquoted(value, () => false)
}

function parseTomlKey(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('"') || trimmed.startsWith("'")) return parseTomlString(trimmed)
  return trimmed
}

function parseTomlString(value: string): string {
  const trimmed = value.trim()
  if (trimmed.startsWith('"')) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return trimmed.slice(1, trimmed.endsWith('"') ? -1 : undefined)
    }
  }
  if (trimmed.startsWith("'")) return trimmed.slice(1, trimmed.endsWith("'") ? -1 : undefined)
  return trimmed
}

function stripTomlComment(line: string): string {
  const comment = indexOfUnquoted(line, '#')
  return comment === -1 ? line : line.slice(0, comment)
}

function splitTopLevel(value: string): string[] {
  const parts: string[] = []
  let start = 0
  walkUnquoted(value, (char, index, nested) => {
    if (char === ',' && !nested) {
      parts.push(value.slice(start, index))
      start = index + 1
    }
    return false
  })
  parts.push(value.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}
