// The JSON settings files that this app shares with a CLI and with the person
// who edits them: read without guessing, and written whole or not at all.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { isRecord } from '../../shared/records'

/** A JSON object file; one that is missing or empty reads as `{}`. `label` names it in a refusal. */
export async function readJsonObject(
  path: string,
  label = path,
): Promise<{ ok: true; value: Record<string, unknown>; raw: string } | { ok: false; message: string }> {
  let raw: string
  try {
    raw = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, value: {}, raw: '' }
    return { ok: false, message: copy.main.skills.studioPlugin.couldNotBeRead(label, errorMessage(error)) }
  }
  if (raw.trim() === '') return { ok: true, value: {}, raw }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return { ok: false, message: copy.main.skills.studioPlugin.isNotAJSONObject(label) }
    return { ok: true, value: parsed, raw }
  } catch (error) {
    // A file that does not parse is someone's work in progress; writing over it
    // would destroy whatever they were typing.
    return { ok: false, message: copy.main.skills.studioPlugin.isNotValidJSONSo(label, errorMessage(error)) }
  }
}

export async function writeJsonObject(
  path: string,
  value: Record<string, unknown>,
  /** What was read; an unchanged file is not rewritten. */
  before?: string,
  label = path,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const next = `${JSON.stringify(value, null, 2)}\n`
  // `.claude/settings.json` is a file a project commits. Rewriting it with
  // identical bytes on every workspace open would show up as a touched file in
  // everyone's editor for no reason.
  if (before !== undefined && before === next) return { ok: true }
  try {
    await mkdir(dirname(path), { recursive: true })
    const temp = `${path}.${process.pid}.tmp`
    await writeFile(temp, next, 'utf8')
    await rename(temp, path)
    return { ok: true }
  } catch (error) {
    return { ok: false, message: copy.main.skills.studioPlugin.couldNotBeWritten(label, errorMessage(error)) }
  }
}
