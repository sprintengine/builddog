// The files that an extension.json names, for every command that checks an
// extension folder: `validate`, `check`, `pack` and `sign`.

import { parseLanguageConfiguration, parseTextMateGrammar } from './content-syntaxes.js'
import { parseThemeFile } from './content-themes.js'
import { EXTENSION_SURFACE_POINTS, type ExtensionManifest } from './extension-manifest.js'

/** Every file extension.json names, with where it names it. */
export function declaredExtensionFiles(manifest: ExtensionManifest): Array<{ path: string; file: string }> {
  const files: Array<{ path: string; file: string }> = []
  if (manifest.main) files.push({ path: 'main', file: manifest.main })
  for (const point of EXTENSION_SURFACE_POINTS)
    manifest.contributes[point].forEach((surface, index) => {
      // A surface panel has no entry: its worker draws it.
      if (surface.entry !== undefined) files.push({ path: `contributes.${point}[${index}].entry`, file: surface.entry })
    })
  manifest.contributes.hiddenPages.forEach((page, index) =>
    files.push({ path: `contributes.hiddenPages[${index}].entry`, file: page.entry }),
  )
  manifest.contributes.syntaxes.forEach((syntax, index) => {
    files.push({ path: `contributes.syntaxes[${index}].path`, file: syntax.path })
    if (syntax.configuration)
      files.push({ path: `contributes.syntaxes[${index}].configuration`, file: syntax.configuration })
  })
  manifest.contributes.themes.forEach((theme, index) =>
    files.push({ path: `contributes.themes[${index}].path`, file: theme.path }),
  )
  manifest.contributes.doors.forEach((door, index) => {
    if (door.railIcon) files.push({ path: `contributes.doors[${index}].railIcon`, file: door.railIcon })
  })
  if (manifest.icon) files.push({ path: 'icon', file: manifest.icon })
  if (manifest.cover) files.push({ path: 'cover', file: manifest.cover })
  manifest.screenshots?.forEach((file, index) => files.push({ path: `screenshots[${index}]`, file }))
  return files
}

/**
 * What is wrong with the grammars, language configurations and themes, as
 * Studio checks them at install and when it serves them. `read` answers a
 * file's text, or null for one that is not there, which is not reported here.
 */
export function contentFileIssues(
  manifest: ExtensionManifest,
  read: (file: string) => string | null,
): Array<{ path: string; message: string }> {
  type Checked = { ok: true } | { ok: false; issues: Array<{ path: string; message: string }> }
  const issues: Array<{ path: string; message: string }> = []
  const check = (path: string, file: string, parse: (text: string) => Checked) => {
    const text = read(file)
    const checked = text === null ? null : parse(text)
    if (!checked || checked.ok) return
    for (const issue of checked.issues)
      issues.push({ path, message: `${file}${issue.path ? ` (${issue.path})` : ''}: ${issue.message}` })
  }
  manifest.contributes.syntaxes.forEach((syntax, index) => {
    const at = `contributes.syntaxes[${index}]`
    check(`${at}.path`, syntax.path, (text) => parseTextMateGrammar(text, syntax.scopeName))
    if (syntax.configuration) check(`${at}.configuration`, syntax.configuration, parseLanguageConfiguration)
  })
  manifest.contributes.themes.forEach((theme, index) =>
    check(`contributes.themes[${index}].path`, theme.path, parseThemeFile),
  )
  return issues
}
