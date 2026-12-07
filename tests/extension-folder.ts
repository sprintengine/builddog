// An installed-extension folder for tests: an extension.json, the files it
// names, and, when asked, the extension.sig `builddog-extension sign`
// would write. One helper so every suite builds extensions the way the SDK
// does, rather than each keeping its own idea of the format.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { EXTENSION_MANIFEST_SINCE } from '../packages/extension-sdk/src/extension-manifest'
import {
  computeModuleFileDigestsSync,
  generateModuleSigningKeyPair,
  signExtensionFiles,
  type ModuleSigningKeyPair,
} from '../packages/extension-sdk/src/signing'

/** A worker that registers nothing, as CommonJS. */
export const EMPTY_WORKER_SOURCE = 'exports.activate = () => {}\n'

/** A ui entry that draws one line, as an ES module. */
export const HELLO_MOUNT_SOURCE = "export function mount(root) { root.textContent = 'Hello' }\n"

/** A valid extension.json, worker tier by default; `overrides` replace top-level fields. */
export function extensionManifest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    manifestVersion: 1,
    id: 'demo',
    version: '1.0.0',
    engines: { studio: `>=${EXTENSION_MANIFEST_SINCE}` },
    tier: 'worker',
    name: 'Demo',
    description: 'A demo.',
    permissions: ['storage:own'],
    main: 'dist/main.cjs',
    ...overrides,
  }
}

export type ExtensionFolderOptions = {
  /** extension.json's content; a string is written as it is. Default: `extensionManifest()`. */
  manifest?: Record<string, unknown> | string
  /** Other files by relative path. Default: the worker the default manifest names. */
  files?: Record<string, string>
  /** Sign the folder as it ends up, writing extension.sig. */
  signer?: ModuleSigningKeyPair
}

/** Write an extension folder at `dir` (created), and return it. */
export function writeExtensionFolder(dir: string, options: ExtensionFolderOptions = {}): string {
  mkdirSync(dir, { recursive: true })
  const manifest = options.manifest ?? extensionManifest()
  writeFileSync(join(dir, 'extension.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest))
  for (const [path, content] of Object.entries(options.files ?? { 'dist/main.cjs': EMPTY_WORKER_SOURCE })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  if (options.signer) signExtensionFolder(dir, options.signer)
  return dir
}

/** Write extension.sig over the folder as it is now. */
export function signExtensionFolder(dir: string, signer: ModuleSigningKeyPair): void {
  const scan = computeModuleFileDigestsSync(dir, { walk: 'pack' })
  if (!scan.ok) throw new Error(`cannot sign ${dir}: ${scan.issues.map((issue) => issue.message).join('; ')}`)
  writeFileSync(join(dir, 'extension.sig'), JSON.stringify(signExtensionFiles(scan.files, signer.privateKeyPem)))
}

/** A fresh signing key and its fingerprint, as trusted-publishers.json would list it. */
export function newExtensionSigner(): ModuleSigningKeyPair {
  return generateModuleSigningKeyPair()
}

/** The tool that a notes extension (`writeNotesExtension`) under `id` hands agents: `<id>_write`. */
export function noteTool(id: string) {
  return {
    name: `${id}_write`,
    description: 'Keep a note in the extension’s own storage.',
    access: 'operate' as const,
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'The note.' } },
      required: ['text'],
      additionalProperties: false,
    },
  }
}

// The worker counts its starts in its own storage, so that a suite can tell
// whether it ever ran. Its tool writes the note into that storage and answers
// with where the note is, the machine that it ran on and its process, so that
// a suite can see that all three are the server's. It imports the SDK, which
// it does not carry, as most extensions do: the server lends it its own copy.
const notesWorker = (id: string) => `const { appendFileSync, mkdirSync, writeFileSync } = require('node:fs')
const { hostname } = require('node:os')
const { join } = require('node:path')
const { isExtensionPermission } = require('@builddog/extension-sdk')
exports.activate = (studio) => {
  const dir = studio.getModuleDataDir()
  mkdirSync(dir, { recursive: true })
  appendFileSync(join(dir, 'starts.txt'), process.pid + '\\n')
  studio.registerMcpTools([{
    name: '${noteTool(id).name}',
    description: 'from code',
    inputSchema: ${JSON.stringify(noteTool(id).inputSchema)},
    handler: async (args) => {
      const file = join(dir, 'note.txt')
      writeFileSync(file, String(args.text))
      const sdk = isExtensionPermission('storage:own')
      return { content: [{ type: 'text', text: JSON.stringify({ file, machine: hostname(), pid: process.pid, sdk }) }] }
    },
  }])
}
`

/**
 * An extension whose one tool (`noteTool(id)`) writes a note into the
 * extension's own storage. Installed from a folder, its id is `local.<id>`.
 */
export function writeNotesExtension(dir: string, id = 'notes'): string {
  return writeExtensionFolder(dir, {
    manifest: extensionManifest({
      id,
      name: 'Notes',
      permissions: ['tools:contribute', 'storage:own'],
      contributes: { mcpTools: [noteTool(id)] },
    }),
    files: { 'dist/main.cjs': notesWorker(id) },
  })
}
