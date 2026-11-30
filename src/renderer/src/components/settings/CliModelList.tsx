import React, { useId, useMemo, useState } from 'react'

import {
  cliModelListing,
  type CliModelListingRow,
  type CliModelNeedingUpdate,
  type DiscoveredCliModelCatalog,
} from '../../../../shared/cli-model-catalog'
import type { CliModelManifestCli } from '../../../../shared/cli-model-manifest'
import type { PluginModelSelection } from '../../../../shared/plugin-manifest'
import { useRelativeNowFor } from '../../hooks/useRelativeNow'
import { isImeKey } from '../../utils/imeKey'
import {
  CloseIconButton,
  GhostButton,
  IconButton,
  InlineNotice,
  Input,
  MicroChip,
  NewChip,
  OutlineButton,
  RefreshIcon,
  Spinner,
  Switch,
  Tooltip,
} from '../ui'
import { DefaultChip } from '../ui/DefaultChip'
import { StarGlyph } from '../ui/StarGlyph'
import { modelFavouriteKey, toggleModelFavourite, useModelFavourites } from '../ui/modelFavourites'
import {
  addTypedModel,
  removeCustomModel,
  renameCustomModel,
  setModelHidden,
  type CliModelEdit,
} from './cliModelListEdit'
import { modelDiscoveryLine, modelRefreshProblem, type CliModelRefreshOutcome } from './modelDiscoveryLine'
import { copy } from '../../../../shared/copy'

const EMPTY: string[] = []

type CliModelListProps = {
  /** The CLI's registry id: what its stars are keyed by. */
  cli: string
  name: string
  declared: PluginModelSelection | undefined
  catalog: DiscoveredCliModelCatalog | undefined
  /** This CLI's entry in the model manifest. */
  manifest: CliModelManifestCli | undefined
  userModels: string[] | undefined
  /** The ids hidden from the picker (stored under their old name). */
  removedModels: string[] | undefined
  refreshing: boolean
  /** What the last Refresh found, when it found a problem. */
  outcome: CliModelRefreshOutcome | null
  /** The model new chats on this CLI start with, when one is remembered. */
  selectedModel: string | null
  onRefresh: () => void
  /** A changed list, and the ids that have just left every picker. */
  onEdit: (edit: CliModelEdit, retired: string[]) => void
  /** Update the CLI, for a model it is too old to run; absent where this row cannot. */
  onUpdateCli?: (() => void) | undefined
  updateRunning?: boolean
}

/**
 * One CLI's models in Settings ▸ Agents: every model the pickers can offer
 * (what the CLI reports, what the model manifest knows, and the person's own
 * ids), starred ones first, each with a switch that shows or hides it in the
 * picker, and the ones this CLI is too old to run, with the update that would
 * bring them. A CLI that will not report its models is still fully usable from
 * here: a custom id can always be added.
 */
export function CliModelList({
  cli,
  name,
  declared,
  catalog,
  manifest,
  userModels,
  removedModels,
  refreshing,
  outcome,
  selectedModel,
  onRefresh,
  onEdit,
  onUpdateCli,
  updateRunning = false,
}: CliModelListProps): React.JSX.Element {
  const words = copy.settings.cliModelList
  const line = (now: number) => modelDiscoveryLine({ name, catalog, refreshing, now })
  const now = useRelativeNowFor(line)
  const fieldId = useId()
  const [filter, setFilter] = useState('')
  // The custom-model form: closed, adding a new id, or editing one.
  const [form, setForm] = useState<{ editing: string | null } | null>(null)
  const [draft, setDraft] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  // Says what hiding a model did to the next chat, which the row dimming does not.
  const [selectionNote, setSelectionNote] = useState<string | null>(null)
  const favourites = useModelFavourites()

  const edit: CliModelEdit = { models: userModels ?? EMPTY, removedModels: removedModels ?? EMPTY }
  const listing = cliModelListing(declared, userModels, catalog, now, removedModels, {
    manifest,
    cliVersion: catalog?.cliVersion,
  })
  const allowTyping = declared?.allowCustomId === true
  const problem = refreshing
    ? null
    : modelRefreshProblem({ name, outcome, catalog, hasRows: listing.listed.length > 0 })
  const starred = useMemo(() => new Set(favourites), [favourites])
  const isStarred = (id: string) => starred.has(modelFavouriteKey(cli, id))

  const query = filter.trim().toLowerCase()
  const matches = (row: { id: string; label?: string }) =>
    !query || row.id.toLowerCase().includes(query) || (row.label ?? '').toLowerCase().includes(query)
  const shown = listing.rows.filter(matches)
  const favouriteRows = shown.filter((row) => !row.hidden && isStarred(row.id))
  const allRows = shown.filter((row) => !row.hidden && !isStarred(row.id))
  const hiddenRows = shown.filter((row) => row.hidden)
  const updateRows = listing.needsUpdate.filter(matches)
  const favouriteCount = listing.rows.filter((row) => isStarred(row.id)).length
  const hiddenCount = listing.rows.filter((row) => row.hidden).length

  const openForm = (editing: string | null) => {
    setForm({ editing })
    setDraft(editing ?? '')
    setFieldError(null)
  }
  const closeForm = () => {
    setForm(null)
    setDraft('')
    setFieldError(null)
  }
  const submit = (): void => {
    const listedIds = new Set(listing.rows.map((row) => row.id))
    const result = form?.editing
      ? renameCustomModel(draft, form.editing, edit, listedIds, name)
      : addTypedModel(draft, edit, listedIds, name)
    if (!result.ok) {
      setFieldError(result.reason)
      return
    }
    const renamedFrom = form?.editing && form.editing !== result.id ? form.editing : null
    onEdit(result.edit, renamedFrom ? [renamedFrom] : [])
    closeForm()
    setSelectionNote(null)
  }
  const setHidden = (id: string, hidden: boolean): void => {
    onEdit(setModelHidden(edit, id, hidden), hidden ? [id] : [])
    setSelectionNote(hidden && id === selectedModel ? words.newChatsUseDefault(name) : null)
  }
  const removeCustom = (id: string): void => {
    onEdit(removeCustomModel(edit, id), [id])
    setSelectionNote(id === selectedModel ? words.newChatsUseDefault(name) : null)
  }

  const countParts = [
    words.modelCount(listing.rows.length),
    ...(favouriteCount > 0 ? [words.favouriteCount(favouriteCount)] : []),
    ...(hiddenCount > 0 ? [words.hiddenCount(hiddenCount)] : []),
    ...(listing.needsUpdate.length > 0 ? [words.needUpdateCount(listing.needsUpdate.length)] : []),
  ]

  const renderRow = (row: CliModelListingRow) => (
    <ModelRow
      key={row.id}
      row={row}
      name={name}
      starred={isStarred(row.id)}
      selected={row.id === selectedModel}
      onToggleStar={() => toggleModelFavourite(modelFavouriteKey(cli, row.id))}
      onSetHidden={(hidden) => setHidden(row.id, hidden)}
      {...(row.origin === 'user' ? { onEdit: () => openForm(row.id), onRemove: () => removeCustom(row.id) } : {})}
    />
  )

  return (
    <section aria-label={words.modelsFor(name)} className="px-3 py-2.5 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-body font-medium text-[color:var(--text-strong)]">{words.models}</h4>
          <p className="mt-0.5 text-meta leading-5 text-[color:var(--text-muted)]">{countParts.join(' · ')}</p>
          <p aria-live="polite" className="text-meta leading-5 text-[color:var(--text-subtle)]">
            {line(now)}
          </p>
        </div>
        <OutlineButton size="xs" disabled={refreshing} onClick={onRefresh} className="shrink-0">
          {refreshing ? <Spinner className="icon-sm" /> : <RefreshIcon className="icon-xs" />}
          {refreshing ? words.refreshing : words.refresh}
        </OutlineButton>
      </div>

      {problem ? (
        <InlineNotice tone="warn" title={problem.title} hint={problem.hint} className="mt-2">
          {problem.detail ? (
            <span className="break-words text-meta text-[color:var(--text-muted)]">{problem.detail}</span>
          ) : null}
        </InlineNotice>
      ) : null}

      <div className="mt-2 flex items-center gap-2">
        <Input
          value={filter}
          aria-label={words.filterModels(name)}
          placeholder={words.filter}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => setFilter(event.target.value)}
          size="sm"
          variant="well"
          fullWidth={false}
          className="min-w-0 flex-1"
        />
        {allowTyping && !form ? (
          <GhostButton size="sm" onClick={() => openForm(null)} className="shrink-0">
            {words.customModel}
          </GhostButton>
        ) : null}
      </div>

      {form ? (
        <div className="mt-2">
          <div className="flex items-center gap-2">
            <Input
              id={fieldId}
              value={draft}
              aria-label={form.editing ? words.editModelId(form.editing) : words.addAModelIdFor(name)}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? `${fieldId}-error` : undefined}
              placeholder={words.typeAModelId}
              autoComplete="off"
              spellCheck={false}
              autoFocus
              onChange={(event) => {
                setDraft(event.target.value)
                setFieldError(null)
              }}
              onKeyDown={(event) => {
                if (isImeKey(event)) return
                if (event.key === 'Enter') {
                  event.preventDefault()
                  submit()
                } else if (event.key === 'Escape') {
                  event.preventDefault()
                  closeForm()
                }
              }}
              size="md"
              variant="well"
              fullWidth={false}
              className="min-w-0 flex-1 font-mono"
            />
            <OutlineButton size="md" onClick={submit} className="shrink-0">
              {form.editing ? words.save : words.add}
            </OutlineButton>
            <GhostButton size="md" onClick={closeForm} className="shrink-0">
              {words.cancel}
            </GhostButton>
          </div>
          {fieldError ? (
            <p id={`${fieldId}-error`} className="mt-1 text-meta text-[color:var(--tone-error)]">
              {fieldError}
            </p>
          ) : null}
        </div>
      ) : null}

      {listing.rows.length === 0 && listing.needsUpdate.length === 0 ? (
        <p className="mt-2 border-y border-[color:var(--border-subtle)] py-3 text-body text-[color:var(--text-muted)]">
          {allowTyping ? words.noModelsYetAddOne : words.noModels}
        </p>
      ) : shown.length === 0 && updateRows.length === 0 ? (
        <p className="mt-2 py-3 text-body text-[color:var(--text-muted)]">{words.noModelMatches(filter.trim())}</p>
      ) : (
        <>
          <ModelGroup label={words.favourites} rows={favouriteRows} render={renderRow} />
          <ModelGroup
            label={favouriteRows.length > 0 || hiddenRows.length > 0 ? words.all : null}
            ariaLabel={words.models2(name)}
            rows={allRows}
            render={renderRow}
          />
          <ModelGroup label={words.hiddenFromPicker} rows={hiddenRows} render={renderRow} />
          {updateRows.length > 0 ? (
            <div className="mt-3">
              <h5 className="text-meta font-medium text-[color:var(--text-muted)]">{words.needsAnUpdate(name)}</h5>
              <ul className="mt-1 divide-y divide-[color:var(--border-subtle)] border-y border-[color:var(--border-subtle)]">
                {updateRows.map((row) => (
                  <NeedsUpdateRow key={row.id} row={row} onUpdate={onUpdateCli} running={updateRunning} name={name} />
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}

      <div aria-live="polite" className="text-meta leading-5 text-[color:var(--text-muted)] empty:hidden">
        {selectionNote ? <p className="mt-1.5">{selectionNote}</p> : null}
      </div>
    </section>
  )
}

function ModelGroup({
  label,
  ariaLabel,
  rows,
  render,
}: {
  /** The group's heading; null draws none (the one group there is). */
  label: string | null
  ariaLabel?: string
  rows: CliModelListingRow[]
  render: (row: CliModelListingRow) => React.ReactNode
}) {
  if (rows.length === 0) return null
  return (
    <div className="mt-3">
      {label ? <h5 className="text-meta font-medium text-[color:var(--text-muted)]">{label}</h5> : null}
      <ul
        aria-label={ariaLabel ?? label ?? undefined}
        className="mt-1 divide-y divide-[color:var(--border-subtle)] border-y border-[color:var(--border-subtle)]"
      >
        {rows.map(render)}
      </ul>
    </div>
  )
}

function ModelName({ id, label }: { id: string; label: string | undefined }) {
  const name = label?.trim()
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
      <span className={`min-w-0 truncate text-body text-[color:var(--text-default)] ${name ? '' : 'font-mono'}`}>
        {name || id}
      </span>
      {name && name !== id ? (
        <span className="min-w-0 truncate font-mono text-micro text-[color:var(--text-subtle)]">{id}</span>
      ) : null}
    </div>
  )
}

function ModelRow({
  row,
  name,
  starred,
  selected,
  onToggleStar,
  onSetHidden,
  onEdit,
  onRemove,
}: {
  row: CliModelListingRow
  name: string
  starred: boolean
  selected: boolean
  onToggleStar: () => void
  onSetHidden: (hidden: boolean) => void
  onEdit?: () => void
  onRemove?: () => void
}) {
  const words = copy.settings.cliModelList
  const shownName = row.label?.trim() || row.id
  return (
    <li
      data-hidden={row.hidden || undefined}
      className={`flex min-h-control-lg items-center gap-2 py-1 ${row.hidden ? 'opacity-60' : ''}`}
    >
      <IconButton
        size="sm"
        aria-label={starred ? words.unstar(shownName) : words.star(shownName)}
        aria-pressed={starred}
        onClick={onToggleStar}
        className={starred ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--text-subtle)]'}
      >
        <StarGlyph filled={starred} stroked={!starred} className="size-icon-xs" />
      </IconButton>
      <ModelName id={row.id} label={row.label} />
      <span className="flex shrink-0 items-center gap-1">
        {row.isDefault ? <DefaultChip /> : null}
        {row.reasoning ? <MicroChip>{words.reasoning}</MicroChip> : null}
        {row.origin === 'user' ? <MicroChip>{words.custom}</MicroChip> : null}
        {row.isNew ? <NewChip /> : null}
        {selected ? <MicroChip>{words.newChats}</MicroChip> : null}
      </span>
      {onEdit ? (
        <GhostButton size="xs" onClick={onEdit} aria-label={words.editModel(row.id)}>
          {words.edit}
        </GhostButton>
      ) : null}
      {onRemove ? (
        <Tooltip content={words.removeCustomModel}>
          <CloseIconButton size="sm" aria-label={words.removeFromModels(row.id, name)} onClick={onRemove} />
        </Tooltip>
      ) : null}
      <Switch checked={!row.hidden} onChange={(show) => onSetHidden(!show)} ariaLabel={words.showInPicker(shownName)} />
    </li>
  )
}

function NeedsUpdateRow({
  row,
  name,
  onUpdate,
  running,
}: {
  row: CliModelNeedingUpdate
  name: string
  onUpdate: (() => void) | undefined
  running: boolean
}) {
  const words = copy.settings.cliModelList
  return (
    <li className="flex min-h-control-lg items-center gap-2 py-1 opacity-60">
      <ModelName id={row.id} label={row.label} />
      <span className="shrink-0 text-meta text-[color:var(--text-muted)]">{words.needsVersion(row.minCliVersion)}</span>
      {onUpdate ? (
        <OutlineButton size="xs" disabled={running} onClick={onUpdate} aria-label={words.updateFor(name, row.id)}>
          {running ? <Spinner className="icon-sm" /> : null}
          {words.update}
        </OutlineButton>
      ) : null}
    </li>
  )
}
