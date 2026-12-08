// The model manifest: the models BuildDog knows for each agent CLI beyond what
// an installed CLI reports about itself. Without it a CLI's model list was
// only ever what that CLI's own version knew, so an older CLI offered older
// models and a model released since (a new Fable) was simply missing, with
// nothing saying the CLI needed an update to run it.
//
// The file beside this one is the copy that ships. A running BuildDog also
// reads the same file from the repository (`CLI_MODEL_MANIFEST_URL`, at most
// hourly, src/main/model-discovery/model-manifest-client.ts), so a model
// released between builds reaches the pickers without a release. A copy is
// only ever replaced by a newer one (`updatedAt`).
//
// The schema is a contract older builds keep reading: add fields, never remove
// or repurpose one. A body whose `schemaVersion` this build does not know is
// rejected whole, and the last good copy stays.
//
// Node-free: the renderer and main both read it.

import type {
  CliModelManifest,
  CliModelManifestCli,
  CliModelManifestModel,
} from '../../packages/studio-protocol/src/public'
import bundledManifestJson from './cli-model-manifest.json'
import { isRecord } from './records'

export type { CliModelManifest, CliModelManifestCli, CliModelManifestModel }

/** The repository's raw copy of `cli-model-manifest.json`, on `main`. */
export const CLI_MODEL_MANIFEST_URL =
  'https://raw.githubusercontent.com/sprintengine/builddog/main/src/shared/cli-model-manifest.json'

const SCHEMA_VERSION = 1

// A model id is passed as the value of `--model`: no spaces, no leading dash,
// and no longer than the wire carries (conversation-model-catalog.ts).
const MAX_ID_CHARS = 200
const isModelId = (value: unknown): value is string =>
  typeof value === 'string' && /^[^\s-][^\s]*$/.test(value) && value.length <= MAX_ID_CHARS

const optionalText = (value: unknown, max = 200): string | undefined =>
  typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : undefined

function parseModel(value: unknown): CliModelManifestModel | null {
  if (!isRecord(value) || !isModelId(value.id)) return null
  const displayName = optionalText(value.displayName)
  const aliases = Array.isArray(value.aliases) ? value.aliases.filter(isModelId) : []
  const status = value.status === 'legacy' ? 'legacy' : value.status === 'current' ? 'current' : undefined
  const releasedAt =
    typeof value.releasedAt === 'string' && !Number.isNaN(Date.parse(value.releasedAt)) ? value.releasedAt : undefined
  const minCliVersion = optionalText(value.minCliVersion, 40)
  return {
    id: value.id,
    ...(displayName ? { displayName } : {}),
    ...(aliases.length > 0 ? { aliases } : {}),
    ...(status ? { status } : {}),
    ...(releasedAt ? { releasedAt } : {}),
    ...(minCliVersion ? { minCliVersion } : {}),
    ...(value.reasoning === true ? { reasoning: true } : {}),
  }
}

export type CliModelManifestParse = { ok: true; manifest: CliModelManifest } | { ok: false; message: string }

/** Reads a manifest from its JSON text or parsed value. A model it cannot read is skipped; a bad file is refused. */
export function parseCliModelManifest(source: unknown): CliModelManifestParse {
  let raw: unknown = source
  if (typeof source === 'string') {
    try {
      raw = JSON.parse(source)
    } catch {
      // not-copy: the only caller catches this refusal and keeps the manifest it already holds, so no person or agent reads it.
      return { ok: false, message: 'The model manifest is not valid JSON.' }
    }
  }
  // not-copy: the only caller catches this refusal and keeps the manifest it already holds, so no person or agent reads it.
  if (!isRecord(raw)) return { ok: false, message: 'The model manifest is not an object.' }
  if (raw.schemaVersion !== SCHEMA_VERSION) {
    // not-copy: the only caller catches this refusal and keeps the manifest it already holds, so no person or agent reads it.
    return {
      ok: false,
      message: `The model manifest's schema version (${String(raw.schemaVersion)}) is not one this build reads.`,
    }
  }
  if (typeof raw.updatedAt !== 'string' || Number.isNaN(Date.parse(raw.updatedAt))) {
    // not-copy: the only caller catches this refusal and keeps the manifest it already holds, so no person or agent reads it.
    return { ok: false, message: 'The model manifest has no readable updatedAt.' }
  }
  // not-copy: the only caller catches this refusal and keeps the manifest it already holds, so no person or agent reads it.
  if (!isRecord(raw.clis)) return { ok: false, message: 'The model manifest lists no CLIs.' }
  const clis: Record<string, CliModelManifestCli> = {}
  for (const [cli, entry] of Object.entries(raw.clis)) {
    if (!isRecord(entry) || !Array.isArray(entry.models)) continue
    const models = entry.models.map(parseModel).filter((model): model is CliModelManifestModel => model !== null)
    const defaultModel = isModelId(entry.defaultModel) ? entry.defaultModel : undefined
    clis[cli] = { ...(defaultModel ? { defaultModel } : {}), models }
  }
  return { ok: true, manifest: { schemaVersion: SCHEMA_VERSION, updatedAt: raw.updatedAt, clis } }
}

function parseBundled(): CliModelManifest {
  const parsed = parseCliModelManifest(bundledManifestJson)
  // The shipped file is checked by its test; an unreadable one is no models.
  return parsed.ok ? parsed.manifest : { schemaVersion: SCHEMA_VERSION, updatedAt: new Date(0).toISOString(), clis: {} }
}

/** The manifest this build shipped with. */
export const BUNDLED_CLI_MODEL_MANIFEST: CliModelManifest = parseBundled()

/** The newer of two copies, by `updatedAt`; the first on a tie, and whichever exists. */
export function newerCliModelManifest(
  a: CliModelManifest | null | undefined,
  b: CliModelManifest | null | undefined,
): CliModelManifest | null {
  if (!a) return b ?? null
  if (!b) return a
  return Date.parse(b.updatedAt) > Date.parse(a.updatedAt) ? b : a
}
