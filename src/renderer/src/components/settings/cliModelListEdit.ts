// The rules for editing one CLI's model list in Settings ▸ Agents, apart from
// the component so the table of cases can be pinned without a DOM.
//
// Two stored lists make up an edit, both on the CLI's runtime settings:
//
//   models         the ids the person typed (custom models)
//   removedModels  the ids hidden from the picker (named for when hiding was
//                  removing, so nothing hidden then comes back)
//
// They are separate because the CLI's own list is replaced on every refresh. A
// typed id has to survive that replacement, and so does the fact that a
// reported id was hidden. Stars are the model picker's own
// (ui/modelFavourites.ts), so a star set here and one set there are one star.

import { copy } from '../../../../shared/copy'

export type CliModelEdit = { models: string[]; removedModels: string[] }

// The wire drops an id past this length rather than cutting it, because a
// shortened id is a different model (conversation-model-catalog.ts).
const MAX_MODEL_ID_CHARS = 200

export type TypedModelResult =
  { ok: true; id: string; edit: CliModelEdit; restored: boolean } | { ok: false; reason: string }

/**
 * What typing `raw` into the add field does to the list. An id the person
 * removed earlier is put back as the CLI's own row, label and all, rather than
 * stored a second time as a typed copy.
 */
export function addTypedModel(
  raw: string,
  edit: CliModelEdit,
  listedIds: ReadonlySet<string>,
  displayName: string,
): TypedModelResult {
  const id = raw.trim()
  if (!id) return { ok: false, reason: copy.settings.cliModelListEdit.typeAModelIdFirst }
  if (/\s/.test(id)) return { ok: false, reason: copy.settings.cliModelListEdit.aModelIdHasNo }
  // It is passed as the value of `--model`, where a leading dash reads as a flag.
  if (id.startsWith('-')) return { ok: false, reason: copy.settings.cliModelListEdit.aModelIdCannotStart }
  if (id.length > MAX_MODEL_ID_CHARS) {
    return { ok: false, reason: copy.settings.cliModelListEdit.aModelIdIsAt(MAX_MODEL_ID_CHARS) }
  }
  if (listedIds.has(id)) return { ok: false, reason: copy.settings.cliModelListEdit.isAlreadyInSList(id, displayName) }
  if (edit.removedModels.includes(id)) {
    return { ok: true, id, restored: true, edit: restoreListedModel(edit, id) }
  }
  return { ok: true, id, restored: false, edit: { ...edit, models: [...edit.models, id] } }
}

/**
 * Take `id` off the list. An id the CLI reports is remembered as
 * removed, or the next refresh would bring it straight back; one only the
 * person typed just goes.
 */
export function removeListedModel(edit: CliModelEdit, id: string, reportedIds: ReadonlySet<string>): CliModelEdit {
  return {
    ...edit,
    models: edit.models.filter((model) => model !== id),
    removedModels:
      reportedIds.has(id) && !edit.removedModels.includes(id) ? [...edit.removedModels, id] : edit.removedModels,
  }
}

/** Put a removed id back on the list. */
export function restoreListedModel(edit: CliModelEdit, id: string): CliModelEdit {
  return { ...edit, removedModels: edit.removedModels.filter((model) => model !== id) }
}

/** Show `id` in the picker, or hide it there. Hiding is remembered whoever lists it. */
export function setModelHidden(edit: CliModelEdit, id: string, hidden: boolean): CliModelEdit {
  if (!hidden) return restoreListedModel(edit, id)
  return edit.removedModels.includes(id) ? edit : { ...edit, removedModels: [...edit.removedModels, id] }
}

/** Forget a custom model: its id and whether it was hidden. */
export function removeCustomModel(edit: CliModelEdit, id: string): CliModelEdit {
  return {
    ...edit,
    models: edit.models.filter((model) => model !== id),
    removedModels: edit.removedModels.filter((model) => model !== id),
  }
}

/** Change a custom model's id in place: the same checks a new id gets, and its place kept. */
export function renameCustomModel(
  raw: string,
  from: string,
  edit: CliModelEdit,
  listedIds: ReadonlySet<string>,
  displayName: string,
): TypedModelResult {
  const others = new Set([...listedIds].filter((id) => id !== from))
  const without = removeCustomModel(edit, from)
  const added = addTypedModel(raw, without, others, displayName)
  if (!added.ok) return added
  const at = edit.models.indexOf(from)
  const models = added.edit.models.filter((model) => model !== added.id)
  if (!added.restored) models.splice(at < 0 ? models.length : at, 0, added.id)
  return { ...added, edit: { ...added.edit, models } }
}
