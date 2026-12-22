import { describe, expect, test } from 'vitest'

import { STUDIO_PRODUCT_NAME } from '../../shared/product-identity'
import {
  explainCodexConfigFailure,
  isCodexConfigLoadFailure,
  parseCodexConfigError,
  type CodexConfigProbe,
} from './codex-config-failure'

// What `codex login status` prints for a project config.toml with a server
// listed twice (codex-cli 0.161.0).
const DUPLICATE_KEY_OUTPUT = [
  'Error loading configuration: Error parsing project config file /Users/dev/app/.codex/config.toml: TOML parse error at line 17, column 14',
  '   |',
  '17 | [mcp_servers.railway]',
  '   |              ^^^^^^^',
  'duplicate key',
  '',
].join('\n')

const base = { command: '/usr/local/bin/codex', cwd: '/Users/dev/app', env: { CODEX_HOME: '/Users/dev/.codex' } }

describe('isCodexConfigLoadFailure', () => {
  test('matches the app-server words for a configuration it could not load, and nothing else', () => {
    expect(isCodexConfigLoadFailure('failed to load workspace requirements')).toBe(true)
    expect(isCodexConfigLoadFailure('failed to reload workspace requirements')).toBe(true)
    expect(isCodexConfigLoadFailure('failed to load configuration: Error parsing ...')).toBe(true)
    expect(isCodexConfigLoadFailure('Error loading config.toml: Error parsing ...')).toBe(true)
    expect(isCodexConfigLoadFailure('The model is overloaded.')).toBe(false)
    expect(isCodexConfigLoadFailure('workspace routing discovery failed')).toBe(false)
    expect(isCodexConfigLoadFailure('failed to load skills')).toBe(false)
  })
})

describe('parseCodexConfigError', () => {
  test('reads the file, line, quoted source and reason out of a TOML parse error', () => {
    expect(parseCodexConfigError(DUPLICATE_KEY_OUTPUT)).toEqual({
      path: '/Users/dev/app/.codex/config.toml',
      reason: 'duplicate key',
      line: 17,
      source: '[mcp_servers.railway]',
    })
  })

  test('reads the hooks loader wording, and a fault that is not a parse error', () => {
    expect(
      parseCodexConfigError(
        'Error parsing project hooks config file /Users/dev/app/.codex/config.toml: TOML parse error at line 3, column 1\n  |\n3 | x\n  | ^\nexpected `=`',
      ),
    ).toMatchObject({ path: '/Users/dev/app/.codex/config.toml', line: 3, reason: 'expected `=`' })
    expect(parseCodexConfigError('Failed to read project hooks config file /a/b.toml: permission denied')).toEqual({
      path: '/a/b.toml',
      reason: 'permission denied',
      line: null,
      source: null,
    })
  })

  test('names no cause when Codex printed none', () => {
    expect(parseCodexConfigError('Not logged in')).toBeNull()
  })
})

async function explainCodexConfigLoadFailure(input: Parameters<typeof explainCodexConfigFailure>[0]): Promise<string> {
  return (await explainCodexConfigFailure(input)).message
}

describe('explainCodexConfigLoadFailure', () => {
  test('adds the cause the probe found to the failure', async () => {
    const asked: Parameters<CodexConfigProbe>[0][] = []
    const message = await explainCodexConfigLoadFailure({
      ...base,
      message: 'failed to load workspace requirements',
      probe: async (input) => {
        asked.push(input)
        return DUPLICATE_KEY_OUTPUT
      },
      readAppBlock: async () => false,
    })
    expect(message).toBe(
      "failed to load workspace requirements. Codex couldn't read /Users/dev/app/.codex/config.toml: duplicate key [mcp_servers.railway] at line 17.",
    )
    expect(asked).toEqual([{ ...base, timeoutMs: 5_000 }])
  })

  test('says so when the file holds a block the app writes', async () => {
    const read: string[] = []
    const message = await explainCodexConfigLoadFailure({
      ...base,
      message: 'failed to load workspace requirements',
      probe: async () => DUPLICATE_KEY_OUTPUT,
      readAppBlock: async (path) => {
        read.push(path)
        return true
      },
    })
    expect(read).toEqual(['/Users/dev/app/.codex/config.toml'])
    expect(message).toContain(`${STUDIO_PRODUCT_NAME} adds its own section to this file`)
    expect(message).toContain('You can safely delete the section between the `# >>> … managed` markers')
  })

  test('uses a report already in hand instead of probing', async () => {
    let probes = 0
    const probe: CodexConfigProbe = async () => {
      probes++
      return null
    }
    const fromWarning = await explainCodexConfigLoadFailure({
      ...base,
      message: 'failed to load workspace requirements',
      known: DUPLICATE_KEY_OUTPUT.replace('Error loading configuration: ', ''),
      probe,
      readAppBlock: async () => false,
    })
    expect(fromWarning).toContain('duplicate key [mcp_servers.railway] at line 17')
    // A failure that carries the detail itself is said once, plainly.
    const carried = await explainCodexConfigLoadFailure({
      ...base,
      message: `failed to load configuration: ${DUPLICATE_KEY_OUTPUT.replace('Error loading configuration: ', '')}`,
      probe,
      readAppBlock: async () => false,
    })
    expect(carried).toBe(
      "Codex couldn't read /Users/dev/app/.codex/config.toml: duplicate key [mcp_servers.railway] at line 17.",
    )
    expect(probes).toBe(0)
  })

  test('leaves the failure as it was when no cause is found or it is another failure', async () => {
    const silent: CodexConfigProbe = async () => null
    expect(
      await explainCodexConfigLoadFailure({ ...base, message: 'failed to load workspace requirements', probe: silent }),
    ).toBe('failed to load workspace requirements')
    expect(
      await explainCodexConfigLoadFailure({
        ...base,
        message: 'failed to load workspace requirements',
        probe: async () => {
          throw new Error('spawn failed')
        },
      }),
    ).toBe('failed to load workspace requirements')
    let probes = 0
    expect(
      await explainCodexConfigLoadFailure({
        ...base,
        message: 'The model is overloaded.',
        probe: async () => {
          probes++
          return DUPLICATE_KEY_OUTPUT
        },
      }),
    ).toBe('The model is overloaded.')
    expect(probes).toBe(0)
  })
})

describe('explainCodexConfigFailure', () => {
  test('names the file it found, absolute, beside the words', async () => {
    const found = await explainCodexConfigFailure({
      ...base,
      message: 'failed to load workspace requirements',
      probe: async () => DUPLICATE_KEY_OUTPUT,
      readAppBlock: async () => false,
    })
    expect(found.configLoad).toBe(true)
    expect(found.path).toBe('/Users/dev/app/.codex/config.toml')
    const none = await explainCodexConfigFailure({
      ...base,
      message: 'failed to load configuration',
      probe: async () => null,
    })
    expect(none).toEqual({ message: 'failed to load configuration', configLoad: true, path: null })
    const other = await explainCodexConfigFailure({ ...base, message: 'The model is overloaded.' })
    expect(other.configLoad).toBe(false)
  })
})
