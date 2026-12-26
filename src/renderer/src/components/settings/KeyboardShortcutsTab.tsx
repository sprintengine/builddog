// Shortcuts settings tab. A searchable, grouped editor over the command
// registry and the person's stored keybindings. The tab reads effective
// bindings (override ?? registry default) rather than hardcoded display
// strings, records new chords through the chord parser, and surfaces same-scope
// conflicts inline.
//
// The view-model helpers below are pure and exported so the focused test can
// cover search, conflict text, disable/reset, and recorder key parsing without
// a DOM. The component wires them to the workspace store and the recorder.
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useWorkspaceStore } from '../../store/workspaceStore'
import {
  collapseDuplicateKeybindings,
  findKeybindingConflicts,
  keyFromEvent,
  normalizeKeybinding,
  renderKeybinding,
  keybindingSearchText,
  type CommandCategory,
  type CommandContribution,
  type CommandScope,
  type KeybindingConflict,
  type KeybindingConflictCandidate,
  type KeybindingPlatform,
} from '../../commands'
import { getRendererHost, onThirdPartyRendererModulesLoaded, selectModuleEnabled } from '../../modules'
import { foldForSearch, readSearch } from '../../../../shared/text-search'
import type { KeybindingSettings } from '../../../../shared/workspace'
import { SettingCard, SettingsPageHeader, SettingsSectionTitle } from './SettingsAtoms'
import {
  ComposerPlusGlyph,
  GhostButton,
  IconButton,
  InboxSearchInput,
  KbdChord,
  OutlineButton,
  StatusDot,
  Tooltip,
} from '../ui'
import { ResetIcon } from '../AppIcons'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import { defaultKeybindingsHere } from '../../commands/browserKeymap'
import { copy } from '../../../../shared/copy'

const words = copy.settings.keyboardShortcutsTab

// --- View model (pure, exported for tests) ---------------------------------

export type ShortcutRow = {
  id: string
  title: string
  /** A built-in CommandCategory or a module command's own grouping label. */
  category: string
  scopes: readonly CommandScope[]
  /** Canonical registry defaults. */
  defaults: string[]
  /** Canonical user override, or null when none is persisted. */
  overrides: string[] | null
  disabled: boolean
  /** What actually fires: [] when disabled, else override ?? defaults. */
  effective: string[]
  /** Has a persisted override or disable flag. */
  customized: boolean
}

const CATEGORY_LABELS: Record<CommandCategory, string> = {
  settings: words.settings,
  command_palette: words.commandPalette,
  workspace: words.workspace,
  panel: words.panels,
  git: words.git,
  terminal: words.terminal,
  diagnostics: words.diagnostics,
}

// Module command categories are already display labels, so they pass through.
export function categoryLabel(category: string): string {
  return (CATEGORY_LABELS as Partial<Record<string, string>>)[category] ?? category
}

export function buildShortcutRows(
  commands: readonly CommandContribution[],
  keybindings: KeybindingSettings,
): ShortcutRow[] {
  return commands.map((def) => {
    const defaults = collapseDuplicateKeybindings(defaultKeybindingsHere(def.defaultKeybindings ?? []))
    const rawOverride = keybindings.overrides[def.id]
    const collapsedOverride = Array.isArray(rawOverride) ? collapseDuplicateKeybindings(rawOverride) : []
    const overrides = collapsedOverride.length > 0 ? collapsedOverride : null
    const disabled = keybindings.disabled[def.id] === true
    const effective = disabled ? [] : (overrides ?? defaults)
    return {
      id: def.id,
      title: def.title,
      category: def.category,
      scopes: def.scopes,
      defaults,
      overrides,
      disabled,
      effective,
      customized: Boolean(overrides) || disabled,
    }
  })
}

function toCandidate(row: ShortcutRow): KeybindingConflictCandidate {
  return { commandId: row.id, commandTitle: row.title, keybindings: row.effective, scopes: row.scopes }
}

/** Conflicts keyed by command id. Disabled rows contribute no bindings, so
 *  disabling a command clears its conflicts. */
export function computeConflicts(rows: readonly ShortcutRow[]): Map<string, KeybindingConflict[]> {
  const candidates = rows.map(toCandidate)
  const byId = new Map<string, KeybindingConflict[]>()
  for (const candidate of candidates) {
    const conflicts = findKeybindingConflicts(candidate, candidates)
    if (conflicts.length > 0) byId.set(candidate.commandId, conflicts)
  }
  return byId
}

/** Short, color-independent conflict sentence that names the other command. */
export function conflictMessage(conflicts: readonly KeybindingConflict[]): string | null {
  if (conflicts.length === 0) return null
  const blocking = conflicts.find((conflict) => conflict.severity === 'blocking')
  const primary = blocking ?? conflicts[0]
  const extra = conflicts.length - 1
  return words.conflictsWith(primary.severity === 'blocking', primary.conflictingCommandTitle, extra)
}

export function conflictTone(conflicts: readonly KeybindingConflict[]): 'error' | 'warn' | null {
  if (conflicts.length === 0) return null
  return conflicts.some((conflict) => conflict.severity === 'blocking') ? 'error' : 'warn'
}

export function rowMatchesQuery(row: ShortcutRow, query: string, platform: KeybindingPlatform): boolean {
  const rendered = [...row.effective, ...row.defaults].map((chord) => keybindingSearchText(chord, platform))
  const text = foldForSearch(
    [row.title, categoryLabel(row.category), ...row.effective, ...row.defaults, ...rendered].join(' '),
  )
  const { phrase, words } = readSearch(query)
  if (text.includes(phrase)) return true
  // A lone letter beside another word is a key: "cmd k" asks for the shortcuts
  // on K, not for every Command shortcut with a k somewhere in its name.
  const keys = new Set(text.split(/[^\p{L}\p{N}]+/u))
  return words.every((word) => (/^[\p{L}\p{N}]$/u.test(word) ? keys.has(word) : text.includes(word)))
}

export type ShortcutGroup = { category: string; label: string; rows: ShortcutRow[] }

/** Group rows by category, preserving the order categories first appear in. */
export function groupRows(rows: readonly ShortcutRow[]): ShortcutGroup[] {
  const groups: ShortcutGroup[] = []
  const index = new Map<string, ShortcutGroup>()
  for (const row of rows) {
    let group = index.get(row.category)
    if (!group) {
      group = { category: row.category, label: categoryLabel(row.category), rows: [] }
      index.set(row.category, group)
      groups.push(group)
    }
    group.rows.push(row)
  }
  return groups
}

// not-copy: KeyboardEvent key values that code compares, which no person reads.
const RECORDER_IGNORED_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'Dead', 'Unidentified'])

export type RecorderKeyEvent = {
  key: string
  /** Physical key code (e.g. `Slash`), for the keys that the dispatcher reads by their place. */
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/**
 * Convert a recorder keydown into a canonical chord, or null when the press is
 * a lone modifier / unparseable. The key identity comes from the dispatcher's
 * `keyFromEvent`, so the key printed A records as `a` on every keyboard, and
 * Shift+/ records as `shift+/` and
 * resolves at dispatch instead of saving the unmatched shifted char `?`. The
 * platform's primary accelerator (Cmd on macOS, Ctrl elsewhere) maps to the
 * abstract `Primary` modifier so recorded chords match the registry convention
 * and conflict detection works cross-OS.
 */
export function eventToChordString(event: RecorderKeyEvent, platform: KeybindingPlatform): string | null {
  if (RECORDER_IGNORED_KEYS.has(event.key)) return null
  const modifiers: string[] = []
  // not-copy: Keybinding tokens that the keybinding parser reads back, not labels.
  if (platform === 'darwin') {
    if (event.metaKey) modifiers.push('Primary')
    if (event.ctrlKey) modifiers.push('Ctrl')
  } else {
    if (event.ctrlKey) modifiers.push('Primary')
    if (event.metaKey) modifiers.push('Meta')
  }
  // not-copy: A keybinding token that the keybinding parser reads back, not a label.
  if (event.altKey) modifiers.push('Alt')
  // not-copy: A keybinding token that the keybinding parser reads back, not a label.
  if (event.shiftKey) modifiers.push('Shift')
  const keyToken = keyFromEvent(event)
  if (!keyToken) return null
  return normalizeKeybinding([...modifiers, keyToken].join('+'))
}

function resolvePlatform(): KeybindingPlatform {
  const platform = typeof window !== 'undefined' ? window.api?.platform : undefined
  if (platform === 'darwin') return 'darwin'
  if (platform === 'win32') return 'windows'
  return 'linux'
}

/** What is being recorded: a new key in place of the one at `index`, or one more when it is past the last. */
export type Recording = { commandId: string; index: number }

/** The command's keys with the pressed one put where it was recorded; its other keys stay. */
export function withRecordedChord(row: ShortcutRow, index: number, chord: string): string[] {
  const next = [...row.effective]
  next[Math.min(index, next.length)] = chord
  return collapseDuplicateKeybindings(next)
}

/** The commands that would answer to `chord` in the same place as `row`, so one of them would never run. */
export function commandsHolding(row: ShortcutRow, chord: string, rows: readonly ShortcutRow[]): ShortcutRow[] {
  const held = new Set(
    findKeybindingConflicts({ ...toCandidate(row), keybindings: [chord] }, rows.map(toCandidate))
      .filter((conflict) => conflict.severity === 'blocking')
      .map((conflict) => conflict.conflictingCommandId),
  )
  return rows.filter((other) => held.has(other.id))
}

// --- Component -------------------------------------------------------------

export function KeyboardShortcutsTab() {
  const overrides = useWorkspaceStore((s) => s.appSettings.keybindings.overrides)
  const disabled = useWorkspaceStore((s) => s.appSettings.keybindings.disabled)
  const setCommandKeybindings = useWorkspaceStore((s) => s.setCommandKeybindings)
  const setCommandKeybindingDisabled = useWorkspaceStore((s) => s.setCommandKeybindingDisabled)
  const resetCommandKeybindings = useWorkspaceStore((s) => s.resetCommandKeybindings)
  const resetAllKeybindings = useWorkspaceStore((s) => s.resetAllKeybindings)
  const dialog = useConfirmDialog()

  const platform = useMemo(resolvePlatform, [])
  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState<Recording | null>(null)
  // A pressed key that another command holds waits here for an answer.
  const [taken, setTaken] = useState<(Recording & { chord: string; by: ShortcutRow[] }) | null>(null)

  const keybindings = useMemo<KeybindingSettings>(() => ({ overrides, disabled }), [overrides, disabled])
  // Shell commands plus the commands of currently enabled modules. Disabling a
  // module drops its rows here reactively; its persisted overrides stay in
  // settings, so re-enabling restores the rows with the customization intact.
  const moduleEnablement = useWorkspaceStore((s) => s.appSettings.modules)
  const [moduleRegistryGeneration, setModuleRegistryGeneration] = useState(0)
  useEffect(() => onThirdPartyRendererModulesLoaded(() => setModuleRegistryGeneration((value) => value + 1)), [])
  const commands = useMemo(
    () => getRendererHost().getCommandContributions((moduleId) => selectModuleEnabled(moduleEnablement, moduleId)),
    [moduleEnablement, moduleRegistryGeneration],
  )
  const rows = useMemo(() => buildShortcutRows(commands, keybindings), [commands, keybindings])
  const conflicts = useMemo(() => computeConflicts(rows), [rows])
  const visibleRows = useMemo(
    () => rows.filter((row) => rowMatchesQuery(row, query, platform)),
    [rows, query, platform],
  )
  const groups = useMemo(() => groupRows(visibleRows), [visibleRows])
  const customizedCount = useMemo(() => rows.filter((row) => row.customized).length, [rows])

  const setKeys = useCallback(
    (commandId: string, chords: string[]) => {
      if (chords.length > 0) setCommandKeybindings(commandId, chords)
      setCommandKeybindingDisabled(commandId, chords.length === 0)
    },
    [setCommandKeybindings, setCommandKeybindingDisabled],
  )

  const startRecording = (commandId: string, index: number) => {
    setTaken(null)
    setRecording({ commandId, index })
  }

  const handleCapture = (row: ShortcutRow, index: number, chord: string) => {
    setRecording(null)
    const by = commandsHolding(row, chord, rows)
    if (by.length > 0) setTaken({ commandId: row.id, index, chord, by })
    else setKeys(row.id, withRecordedChord(row, index, chord))
  }

  // The other commands keep any further keys they have, and lose only this one.
  const takeOver = (row: ShortcutRow) => {
    if (!taken) return
    for (const other of taken.by)
      setKeys(
        other.id,
        other.effective.filter((chord) => chord !== taken.chord),
      )
    setKeys(row.id, withRecordedChord(row, taken.index, taken.chord))
    setTaken(null)
  }

  const handleResetAll = useCallback(async () => {
    const confirmed = await dialog.confirm({
      title: words.resetAllShortcuts,
      body: words.allShortcutsReturnToTheir,
      confirmLabel: words.resetAll,
      tone: 'danger',
    })
    if (confirmed) resetAllKeybindings()
  }, [dialog, resetAllKeybindings])

  return (
    <div role="tabpanel" id="settings-panel-shortcuts" aria-labelledby="settings-tab-shortcuts" className="space-y-4">
      <SettingsPageHeader title={words.shortcuts} />
      {/* The list's controls, over the list that they filter (owner,
          2026-12-17: a page's controls sit in the page, not in the bar): the
          search field, the count, and the reset as a glyph that names how many
          it would undo. */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex w-52 max-w-full">
          <InboxSearchInput
            value={query}
            onChange={setQuery}
            ariaLabel={words.searchShortcutsByCommandCategory}
            placeholder={words.search}
          />
        </div>
        <span className="ml-1 text-meta text-[color:var(--text-subtle)]">{words.bindingCount(rows.length)}</span>
        <div className="ml-auto">
          <Tooltip content={customizedCount > 0 ? words.resetAllChanged(customizedCount) : words.nothingToReset}>
            <IconButton
              onClick={handleResetAll}
              disabled={customizedCount === 0}
              aria-label={words.resetAllKeyboardShortcutsTo}
            >
              <ResetIcon className="icon-sm" />
            </IconButton>
          </Tooltip>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="px-1 py-6 text-center text-body text-[color:var(--text-muted)]">
          {words.noShortcutsMatch(query.trim())}
        </p>
      ) : (
        <div className="flex flex-col">
          {groups.map((group, index) => (
            <section
              key={group.category}
              // No rule between groups: each group's card draws its own edge,
              // so a border here was a second boundary beside the first.
              className={index > 0 ? 'mt-5' : ''}
            >
              <SettingsSectionTitle count={group.rows.length} className="mb-1.5">
                {group.label}
              </SettingsSectionTitle>
              <SettingCard as="ul">
                {group.rows.map((row) => (
                  <ShortcutRowView
                    key={row.id}
                    row={row}
                    platform={platform}
                    conflicts={conflicts.get(row.id) ?? []}
                    recording={recording?.commandId === row.id ? recording.index : null}
                    taken={taken?.commandId === row.id ? taken : null}
                    onStartRecording={(at) => startRecording(row.id, at)}
                    onCancelRecording={() =>
                      setRecording((current) => (current?.commandId === row.id ? null : current))
                    }
                    onCapture={(at, chord) => handleCapture(row, at, chord)}
                    onTakeOver={() => takeOver(row)}
                    onLeaveTaken={() => setTaken(null)}
                    onRemove={() => {
                      setCommandKeybindingDisabled(row.id, true)
                      setTaken(null)
                    }}
                    onReset={() => {
                      resetCommandKeybindings(row.id)
                      setTaken(null)
                    }}
                  />
                ))}
              </SettingCard>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

function ShortcutRowView({
  row,
  platform,
  conflicts,
  recording,
  taken,
  onStartRecording,
  onCancelRecording,
  onCapture,
  onTakeOver,
  onLeaveTaken,
  onRemove,
  onReset,
}: {
  row: ShortcutRow
  platform: KeybindingPlatform
  conflicts: readonly KeybindingConflict[]
  /** Which of the row's keys is being recorded; past the last is one more. */
  recording: number | null
  taken: { chord: string; by: readonly ShortcutRow[] } | null
  onStartRecording: (index: number) => void
  onCancelRecording: () => void
  onCapture: (index: number, chord: string) => void
  onTakeOver: () => void
  onLeaveTaken: () => void
  onRemove: () => void
  onReset: () => void
}) {
  const tone = conflictTone(conflicts)
  const message = conflictMessage(conflicts)
  const hasBinding = row.effective.length > 0
  const defaultRendered = row.defaults.map((chord) => renderKeybinding(chord, platform)).join(' or ')
  // One cell for each key, and one more for a key being added or a command that has none.
  const cells: (string | null)[] =
    recording === row.effective.length || !hasBinding ? [...row.effective, null] : [...row.effective]

  return (
    <li className="group px-3 py-2">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="truncate text-body text-[color:var(--text-strong)]">{row.title}</span>
          {tone && message ? (
            <span className="inline-flex shrink-0 items-center gap-1.5">
              <StatusDot tone={tone} label={message} />
              <span
                className={`whitespace-nowrap text-meta ${tone === 'error' ? 'text-[color:var(--tone-error)]' : 'text-[color:var(--tone-warn)]'}`}
              >
                {message}
              </span>
            </span>
          ) : null}
        </div>

        {/* The glyphs sit inside of the keys, so the keys keep one right edge
            down the list whether or not a row shows any. */}
        <div className="flex shrink-0 items-center gap-1.5">
          {hasBinding ? (
            <span className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
              <Tooltip content={words.removeShortcut}>
                <IconButton onClick={onRemove} aria-label={words.removeTheShortcut(row.title)}>
                  <RemoveIcon />
                </IconButton>
              </Tooltip>
              <Tooltip content={words.addAnother}>
                <IconButton
                  onClick={() => onStartRecording(row.effective.length)}
                  aria-label={words.addAnotherFor(row.title)}
                >
                  <ComposerPlusGlyph className="icon-sm" />
                </IconButton>
              </Tooltip>
            </span>
          ) : null}
          {row.customized ? (
            <Tooltip content={defaultRendered ? words.resetTo(defaultRendered) : words.resetToDefault}>
              <IconButton onClick={onReset} aria-label={words.resetTheShortcutToDefault(row.title)}>
                <ResetIcon className="icon-sm" />
              </IconButton>
            </Tooltip>
          ) : null}
          <span className="inline-flex flex-wrap items-center justify-end gap-1">
            {cells.map((chord, index) => (
              <React.Fragment key={chord ?? 'new'}>
                {index > 0 ? <span className="text-meta text-[color:var(--text-subtle)]">{words.or}</span> : null}
                <KeybindingCell
                  title={row.title}
                  chord={chord}
                  only={row.effective.length <= 1}
                  platform={platform}
                  recording={recording === index}
                  onStartRecording={() => onStartRecording(index)}
                  onCancelRecording={onCancelRecording}
                  onCapture={(pressed) => onCapture(index, pressed)}
                />
              </React.Fragment>
            ))}
          </span>
        </div>
      </div>
      {taken ? (
        <div role="alert" className="mt-1.5 flex flex-wrap items-center justify-end gap-2">
          <span className="text-meta text-[color:var(--text-default)]">
            {words.usedBy(
              renderKeybinding(taken.chord, platform),
              taken.by.map((other) => other.title),
            )}
          </span>
          <GhostButton size="sm" onClick={onLeaveTaken}>
            {copy.actions.cancel}
          </GhostButton>
          <OutlineButton size="sm" onClick={onTakeOver} autoFocus>
            {words.replace}
          </OutlineButton>
        </div>
      ) : null}
    </li>
  )
}

// One key of a command is the edit affordance: click to record, Escape to cancel.
// With no key it is a muted "Add shortcut" (default removed or never bound).
function KeybindingCell({
  title,
  chord,
  only,
  platform,
  recording,
  onStartRecording,
  onCancelRecording,
  onCapture,
}: {
  title: string
  chord: string | null
  /** The command's one key, which needs no naming beside the command's title. */
  only: boolean
  platform: KeybindingPlatform
  recording: boolean
  onStartRecording: () => void
  onCancelRecording: () => void
  onCapture: (chord: string) => void
}) {
  const liveId = useId()
  const button = useRef<HTMLButtonElement>(null)
  // "Add another" is pressed on a glyph, so the cell it opens takes the keys itself.
  useEffect(() => {
    if (recording) button.current?.focus()
  }, [recording])

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (!recording) return
      // Tab must move focus, not be trapped — let it bubble and end recording.
      if (event.key === 'Tab') {
        onCancelRecording()
        return
      }
      // Swallow everything else so Settings does not close and app shortcuts do
      // not fire while capturing (the overlay closes on a bubbling Escape).
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') {
        onCancelRecording()
        return
      }
      const pressed = eventToChordString(event, platform)
      if (pressed) onCapture(pressed)
    },
    [recording, platform, onCancelRecording, onCapture],
  )

  return (
    <>
      {/* `armed`, not `pressed`: the recorder is LISTENING, which is the one
          borderless state that takes the accent — as a tint, for the moment it
          lasts. `end`, because the chord is right-aligned under its column. */}
      <GhostButton
        ref={button}
        size="sm"
        align="end"
        armed={recording}
        // The window's own shortcuts let go of the keys meanwhile (keyTargetGate.ts).
        data-records-keys={recording ? '' : undefined}
        aria-pressed={recording}
        aria-describedby={recording ? liveId : undefined}
        aria-label={
          recording
            ? words.recordingShortcutEscapeToCancel(title)
            : !chord
              ? words.addAShortcutFor(title)
              : only
                ? words.changeTheShortcut(title)
                : words.changeOneShortcut(renderKeybinding(chord, platform), title)
        }
        onClick={() => (recording ? onCancelRecording() : onStartRecording())}
        onKeyDown={handleKeyDown}
        onBlur={() => recording && onCancelRecording()}
      >
        {recording ? (
          <span className="text-body font-medium text-[color:var(--accent-primary)]">{words.pressKeys}</span>
        ) : chord ? (
          <KbdChord chord={chord} platform={platform} />
        ) : (
          <span className="text-body text-[color:var(--text-subtle)] group-hover:text-[color:var(--text-muted)]">
            {words.addShortcut}
          </span>
        )}
      </GhostButton>
      <span id={liveId} role="status" aria-live="polite" className="sr-only">
        {recording ? words.recordingAShortcutForPress(title) : ''}
      </span>
    </>
  )
}

function RemoveIcon() {
  return (
    <svg
      className="icon-sm"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m5.6 5.6 12.8 12.8" />
    </svg>
  )
}
