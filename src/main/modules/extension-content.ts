import { createHash } from 'crypto'
import { lstat, readFile, stat } from 'fs/promises'

import type { ExtensionContent, StudioExtensionContentRequest } from '../../../packages/studio-protocol/src/public'
import {
  GRAMMAR_MAX_BYTES,
  LANGUAGE_CONFIGURATION_MAX_BYTES,
  parseLanguageConfiguration,
  parseTextMateGrammar,
} from '../../../packages/extension-sdk/src/content-syntaxes'
import { parseThemeFile, THEME_MAX_BYTES } from '../../../packages/extension-sdk/src/content-themes'
import { DOOR_RAIL_ICON_MAX_BYTES, railIconProblem } from '../../../packages/extension-sdk/src/extension-manifest'
import type { ExtensionManifest } from '../../shared/modules/third-party-manifest'
import { resolveContainedEntry } from './entry-containment'
import { isExtensionRunnable } from './module-signature'
import type { InstalledModule } from './user-module-registry'
import { copy } from '../../shared/copy'

// What a content extension adds, and a door's glyph on the app rail, served to
// every client the same way a frame is (`extension.content`): the file its
// extension.json names, read now from its folder, held to the bytes the
// extension was verified with, and checked again (a grammar's keys, types,
// depth and size, a theme's names and colours, or that a rail glyph is an SVG
// image within its size) before any of it leaves the server. A rail glyph
// leaves as a data URL for an `<img>`, so a client never has its markup. A client never reads an extension's folder: it gets the checked
// data, never a path. Same gate as a frame: only an extension that may run as
// it is now. The same checks refuse an install whose files fail them
// (`contentFileIssues`).

export type ContentAnswer = { ok: true; content: ExtensionContent } | { ok: false; message: string }

type Issue = { path: string; message: string }

function firstProblem(path: string, issues: readonly Issue[]): string {
  const first = issues[0]
  return copy.main.modules.extensionContent.firstProblem(path, first?.path, first?.message)
}

/** A file the extension ships, read once and held to its verified digest. */
async function readVerifiedBytes(
  installed: InstalledModule,
  path: string,
  maxBytes: number,
): Promise<{ ok: true; bytes: Buffer } | { ok: false; message: string }> {
  const expected = installed.standing.verifiedFiles?.[path]
  if (expected === undefined)
    return { ok: false, message: copy.main.modules.extensionContent.isNotAmongTheExtensions(path) }
  let absolute: string
  try {
    absolute = resolveContainedEntry(installed.moduleRoot, path, path)
  } catch {
    return { ok: false, message: copy.main.modules.extensionContent.isNotInsideTheExtension(path) }
  }
  try {
    const info = await stat(absolute)
    if (!info.isFile()) return { ok: false, message: copy.main.modules.extensionContent.isNotAFile(path) }
    if (info.size > maxBytes)
      return {
        ok: false,
        message: copy.main.modules.extensionContent.isLargerThanKiB(path, Math.round(maxBytes / 1024)),
      }
    // The bytes used are the bytes hashed: read once, checked, then used.
    const bytes = await readFile(absolute)
    if (createHash('sha256').update(bytes).digest('hex') !== expected)
      return { ok: false, message: copy.main.modules.extensionContent.changedAfterTheExtensionWas(path) }
    return { ok: true, bytes }
  } catch {
    return { ok: false, message: copy.main.modules.extensionContent.couldNotBeRead(path) }
  }
}

async function readVerifiedText(
  installed: InstalledModule,
  path: string,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const file = await readVerifiedBytes(installed, path, maxBytes)
  return file.ok ? { ok: true, text: file.bytes.toString('utf8') } : file
}

/** A door's rail glyph, checked, as a data URL that an `<img>` draws. */
async function readRailIcon(installed: InstalledModule, doorId: string): Promise<ContentAnswer> {
  const door = installed.extension.contributes.doors.find((candidate) => candidate.id === doorId)
  if (!door?.railIcon)
    return { ok: false, message: copy.main.modules.extensionContent.extensionHasNoRailIcon(installed.key, doorId) }
  const file = await readVerifiedBytes(installed, door.railIcon, DOOR_RAIL_ICON_MAX_BYTES)
  if (!file.ok) return file
  const problem = railIconProblem(file.bytes.toString('utf8'))
  if (problem) return { ok: false, message: `${door.railIcon} ${problem}` }
  return { ok: true, content: { kind: 'railIcon', src: `data:image/svg+xml;base64,${file.bytes.toString('base64')}` } }
}

/** One piece of content an installed extension contributes, checked, or why it is not served. */
export async function readExtensionContent(
  installed: InstalledModule,
  request: Pick<StudioExtensionContentRequest, 'kind' | 'id'>,
): Promise<ContentAnswer> {
  if (!isExtensionRunnable(installed.standing))
    return { ok: false, message: copy.main.modules.extensionContent.extensionMayNotRunAs(installed.key) }
  if (request.kind === 'railIcon') return readRailIcon(installed, request.id)
  if (request.kind === 'theme') {
    const theme = installed.extension.contributes.themes.find((candidate) => candidate.id === request.id)
    if (!theme)
      return { ok: false, message: copy.main.modules.extensionContent.extensionHasNoTheme(installed.key, request.id) }
    const file = await readVerifiedText(installed, theme.path, THEME_MAX_BYTES)
    if (!file.ok) return file
    const parsed = parseThemeFile(file.text)
    if (!parsed.ok) return { ok: false, message: firstProblem(theme.path, parsed.issues) }
    return { ok: true, content: { kind: 'theme', scheme: parsed.theme.scheme, colors: { ...parsed.theme.colors } } }
  }
  const syntax = installed.extension.contributes.syntaxes.find((candidate) => candidate.id === request.id)
  if (!syntax)
    return { ok: false, message: copy.main.modules.extensionContent.extensionHasNoSyntax(installed.key, request.id) }
  const file = await readVerifiedText(installed, syntax.path, GRAMMAR_MAX_BYTES)
  if (!file.ok) return file
  const grammar = parseTextMateGrammar(file.text, syntax.scopeName)
  if (!grammar.ok) return { ok: false, message: firstProblem(syntax.path, grammar.issues) }
  if (syntax.configuration === undefined) return { ok: true, content: { kind: 'syntax', grammar: grammar.grammar } }
  const configurationFile = await readVerifiedText(installed, syntax.configuration, LANGUAGE_CONFIGURATION_MAX_BYTES)
  if (!configurationFile.ok) return configurationFile
  const configuration = parseLanguageConfiguration(configurationFile.text)
  if (!configuration.ok) return { ok: false, message: firstProblem(syntax.configuration, configuration.issues) }
  return {
    ok: true,
    content: { kind: 'syntax', grammar: grammar.grammar, configuration: configuration.configuration },
  }
}

/**
 * What is wrong with the content files a manifest names in the extension's
 * folder `root`: each grammar, language configuration, theme and door rail
 * glyph, as Studio will check them when it serves them.
 */
export async function contentFileIssues(
  extension: Pick<ExtensionManifest, 'contributes'>,
  root: string,
): Promise<Issue[]> {
  // Null for a file that is missing, too large, or not inside the folder as itself.
  const read = async (path: string, maxBytes: number): Promise<string | null> => {
    try {
      const file = resolveContainedEntry(root, path, path)
      const info = await lstat(file)
      if (!info.isFile() || info.size > maxBytes) return null
      return await readFile(file, 'utf8')
    } catch {
      return null
    }
  }
  const issues: Issue[] = []
  for (const [index, syntax] of extension.contributes.syntaxes.entries()) {
    const at = `contributes.syntaxes[${index}]`
    const text = await read(syntax.path, GRAMMAR_MAX_BYTES)
    if (text === null)
      issues.push({
        path: `${at}.path`,
        message: copy.main.modules.extensionContent.namesWhichIsMissingOr(syntax.path),
      })
    else {
      const grammar = parseTextMateGrammar(text, syntax.scopeName)
      if (!grammar.ok) issues.push({ path: `${at}.path`, message: firstProblem(syntax.path, grammar.issues) })
    }
    if (syntax.configuration === undefined) continue
    const configuration = await read(syntax.configuration, LANGUAGE_CONFIGURATION_MAX_BYTES)
    if (configuration === null)
      issues.push({
        path: `${at}.configuration`,
        message: copy.main.modules.extensionContent.namesWhichIsMissingOr2(syntax.configuration),
      })
    else {
      const parsed = parseLanguageConfiguration(configuration)
      if (!parsed.ok)
        issues.push({ path: `${at}.configuration`, message: firstProblem(syntax.configuration, parsed.issues) })
    }
  }
  for (const [index, theme] of extension.contributes.themes.entries()) {
    const text = await read(theme.path, THEME_MAX_BYTES)
    if (text === null)
      issues.push({
        path: `contributes.themes[${index}].path`,
        message: copy.main.modules.extensionContent.namesWhichIsMissingOr(theme.path),
      })
    else {
      const parsed = parseThemeFile(text)
      if (!parsed.ok)
        issues.push({ path: `contributes.themes[${index}].path`, message: firstProblem(theme.path, parsed.issues) })
    }
  }
  for (const [index, door] of extension.contributes.doors.entries()) {
    if (!door.railIcon) continue
    const path = `contributes.doors[${index}].railIcon`
    const text = await read(door.railIcon, DOOR_RAIL_ICON_MAX_BYTES)
    if (text === null) {
      issues.push({ path, message: copy.main.modules.extensionContent.namesWhichIsMissingOr(door.railIcon) })
      continue
    }
    const problem = railIconProblem(text)
    if (problem) issues.push({ path, message: `${door.railIcon} ${problem}` })
  }
  return issues
}
