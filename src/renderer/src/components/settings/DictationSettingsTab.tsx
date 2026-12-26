// Settings › Dictation: the speech provider that turns a recording into text,
// whether it polishes the text, the language spoken, and the person's
// dictionary of words that the provider should know.
//
// The settings are the window's own BuildDog's (`AgentLaunchSettings.speech`),
// because that BuildDog transcribes with no window open: the phone and a
// browser tab dictate through it too. A chat on a paired machine dictates
// with that machine's settings, which are set in that machine's own window.
//
// A provider choice shows only when there are several to choose between, and
// polish only when the provider in use can polish.

import { useEffect, useMemo, useRef, useState, type JSX } from 'react'

import type { StudioSpeechProvider, StudioSpeechStatus } from '../../../../../packages/studio-protocol/src/speech'
import {
  effectiveSpeechSettings,
  normalizeSpeechDictionary,
  type SpeechDictionaryEntry,
  type SpeechSettings,
} from '../../../../shared/speech/settings'
import { copy } from '../../../../shared/copy'
import { agentSettingsApi } from '../../studio/agentSettings'
import { showToast } from '../../store/toastStore'
import { isImeKey } from '../../utils/imeKey'
import { useWindowSpeechStatus } from '../panels/agentChat/dictation/dictationReach'
import { UnreadableRow, WaitingLine } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { useRead } from '../actions/useRead'
import {
  CloseIconButton,
  ComposerPlusGlyph,
  EmptyState,
  IconButton,
  Input,
  PrimaryButton,
  Select,
  type SelectItem,
  Tooltip,
} from '../ui'
import { SettingCard, SettingsPageHeader, SettingsRow, SettingsSectionTitle, SettingToggle } from './SettingsAtoms'

const words = copy.settings.dictationSettingsTab

// The languages offered when the provider takes any language: the ones that
// speech providers commonly understand, named in the person's own language.
const COMMON_LANGUAGES = [
  'ar',
  'cs',
  'da',
  'de',
  'el',
  'en',
  'en-AU',
  'en-GB',
  'en-IN',
  'en-US',
  'es',
  'es-MX',
  'fi',
  'fr',
  'fr-CA',
  'he',
  'hi',
  'hu',
  'id',
  'it',
  'ja',
  'ko',
  'nb',
  'nl',
  'pl',
  'pt',
  'pt-BR',
  'ro',
  'ru',
  'sv',
  'th',
  'tr',
  'uk',
  'vi',
  'zh',
  'zh-TW',
]

// The value that the language select gives to "let the provider decide".
const ANY_LANGUAGE = ''

const readSpeechSettings = async () =>
  effectiveSpeechSettings((await agentSettingsApi.launchSettingsGet()).settings.speech)

export function DictationSettingsTab({ onOpenExtensions }: { onOpenExtensions: () => void }): JSX.Element {
  const { served, status } = useWindowSpeechStatus()
  const read = useRead(served ? readSpeechSettings : undefined)
  const { set } = read
  const action = useAction()
  const saves = useRef(0)

  useEffect(() => {
    if (!served) return undefined
    return agentSettingsApi.onLaunchSettingsChanged((record) => set(effectiveSpeechSettings(record.settings.speech)))
  }, [served, set])

  const settings = read.value
  const update = (patch: Partial<SpeechSettings>) => {
    if (!settings) return
    void action.run({
      // Each its own: a second word added while the first is being saved is saved too.
      key: `save:${(saves.current += 1)}`,
      failed: words.settingsWereNotSaved,
      apply: () => set(effectiveSpeechSettings({ ...settings, ...patch })),
      act: () => agentSettingsApi.launchSettingsUpdate({ speech: patch }),
      undo: () => set(settings),
    })
  }
  // Nothing on the page does anything until something can turn speech into
  // text. The words that a person added before stay in view, to be kept or taken out.
  const noProvider = status !== null && status.providers.length === 0

  return (
    <div role="tabpanel" id="settings-panel-dictation" aria-labelledby="settings-tab-dictation" className="space-y-5">
      <SettingsPageHeader title={words.dictation} />
      {!served ? (
        <EmptyState density="list" title={words.thisBuildDogCannotDictate} />
      ) : read.error ? (
        <SettingCard>
          <UnreadableRow label={words.dictation} error={read.error} reading={read.reading} onRetry={read.retry} />
        </SettingCard>
      ) : !status || !settings ? (
        <WaitingLine label={copy.actions.checking} />
      ) : (
        <>
          {noProvider ? (
            <SettingCard>
              <EmptyState
                density="list"
                title={words.noProvider}
                body={words.whatAProviderDoes}
                action={
                  <PrimaryButton size="md" onClick={onOpenExtensions}>
                    {words.openExtensions}
                  </PrimaryButton>
                }
              />
            </SettingCard>
          ) : (
            <SettingCard>
              {status.providers.length > 1 ? (
                <ProviderRow status={status} onChange={(provider) => update({ provider })} />
              ) : null}
              {status.polish.available ? (
                <SettingToggle
                  label={words.polish}
                  description={words.polishHelp}
                  enabled={settings.polish}
                  onChange={(polish) => update({ polish })}
                />
              ) : null}
              <LanguageRow
                provider={providerInUse(status)}
                language={settings.language}
                onChange={(language) => update({ language })}
              />
            </SettingCard>
          )}
          {!noProvider || settings.dictionary.length > 0 ? (
            <Dictionary entries={settings.dictionary} onChange={(dictionary) => update({ dictionary })} />
          ) : null}
        </>
      )}
    </div>
  )
}

function providerInUse(status: StudioSpeechStatus): StudioSpeechProvider | null {
  return status.providers.find((provider) => provider.key === status.selected) ?? null
}

function ProviderRow({
  status,
  onChange,
}: {
  status: StudioSpeechStatus
  onChange: (provider: string) => void
}): JSX.Element {
  // Two providers of the same name are told apart by their extensions.
  const items: SelectItem[] = status.providers.map((provider) => ({
    value: provider.key,
    label: status.providers.some((other) => other !== provider && other.name === provider.name)
      ? words.providerFrom(provider.name, provider.extensionName)
      : provider.name,
  }))
  return (
    <SettingsRow label={words.provider}>
      <Select
        ariaLabel={words.provider}
        items={items}
        value={status.selected}
        placeholder={words.chooseAProvider}
        onChange={onChange}
      />
    </SettingsRow>
  )
}

function languageName(tag: string, names: Intl.DisplayNames | null): string {
  try {
    return names?.of(tag) ?? tag
  } catch {
    return tag
  }
}

function LanguageRow({
  provider,
  language,
  onChange,
}: {
  provider: StudioSpeechProvider | null
  language: string | null
  onChange: (language: string | null) => void
}): JSX.Element {
  const items = useMemo((): SelectItem[] => {
    const names =
      typeof Intl.DisplayNames === 'function'
        ? new Intl.DisplayNames(typeof navigator === 'undefined' ? undefined : [navigator.language], {
            type: 'language',
          })
        : null
    const tags = new Set(provider?.languages ?? COMMON_LANGUAGES)
    // A language chosen before stays on the list, though the provider no longer names it.
    if (language) tags.add(language)
    const languages = [...tags]
      .map((tag) => ({ value: tag, label: languageName(tag, names) }))
      .sort((a, b) => a.label.localeCompare(b.label))
    return [{ value: ANY_LANGUAGE, label: words.anyLanguage }, ...languages]
  }, [provider, language])
  return (
    <SettingsRow label={words.language}>
      <Select
        ariaLabel={words.language}
        items={items}
        value={language ?? ANY_LANGUAGE}
        onChange={(value) => onChange(value === ANY_LANGUAGE ? null : value)}
      />
    </SettingsRow>
  )
}

const splitMisspellings = (text: string): string[] =>
  text
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

const joinMisspellings = (misspellings: readonly string[]): string => misspellings.join(', ')

/**
 * The dictionary: a row for each term, with the ways that it is misheard
 * beside it, and an empty row at the end that adds a term. A field is saved
 * when it is left or Enter is pressed; a term cleared away is removed.
 */
function Dictionary({
  entries,
  onChange,
}: {
  entries: readonly SpeechDictionaryEntry[]
  onChange: (entries: SpeechDictionaryEntry[]) => void
}): JSX.Element {
  const save = (next: SpeechDictionaryEntry[]) => onChange(normalizeSpeechDictionary(next))
  const replace = (index: number, entry: SpeechDictionaryEntry | null) =>
    save(entry ? entries.map((each, at) => (at === index ? entry : each)) : entries.filter((_, at) => at !== index))
  const add = (entry: SpeechDictionaryEntry) => {
    const known = entries.findIndex((each) => each.term === entry.term)
    if (known < 0) save([...entries, entry])
    else {
      const before = entries[known]!
      replace(known, { term: before.term, misspellings: [...before.misspellings, ...entry.misspellings] })
    }
  }
  // Read when Undo is pressed, which is after the list that this render drew has changed.
  const now = useRef(entries)
  now.current = entries
  const remove = (index: number) => {
    const taken = entries[index]!
    replace(index, null)
    showToast({
      tone: 'neutral',
      title: words.removed(taken.term),
      actions: [
        {
          id: 'undo',
          label: words.undo,
          run: () =>
            onChange(
              normalizeSpeechDictionary([
                ...now.current.slice(0, index),
                taken,
                ...now.current.slice(index).filter((entry) => entry.term !== taken.term),
              ]),
            ),
        },
      ],
    })
  }
  return (
    <section className="space-y-2">
      <SettingsSectionTitle count={entries.length || undefined}>{words.dictionary}</SettingsSectionTitle>
      <SettingCard as="ul" ariaLabel={words.dictionary}>
        {entries.map((entry, index) => (
          <DictionaryRow
            key={entry.term}
            entry={entry}
            onChange={(next) => (next ? replace(index, next) : remove(index))}
            onRemove={() => remove(index)}
          />
        ))}
        <NewTermRow onAdd={add} />
      </SettingCard>
    </section>
  )
}

const ROW = 'flex items-center gap-2 px-4 py-2'
const TERM_FIELD = 'w-48 shrink-0'

/** Enter leaves the field, which saves it; a key that an input method holds is left to it. */
function leaveOnEnter(event: React.KeyboardEvent<HTMLInputElement>): void {
  if (isImeKey(event)) return
  if (event.key === 'Enter') event.currentTarget.blur()
}

function DictionaryRow({
  entry,
  onChange,
  onRemove,
}: {
  entry: SpeechDictionaryEntry
  onChange: (entry: SpeechDictionaryEntry | null) => void
  onRemove: () => void
}): JSX.Element {
  const [term, setTerm] = useState(entry.term)
  const [misspellings, setMisspellings] = useState(joinMisspellings(entry.misspellings))
  useEffect(() => setTerm(entry.term), [entry.term])
  useEffect(() => setMisspellings(joinMisspellings(entry.misspellings)), [entry.misspellings])
  const commitTerm = () => {
    const next = term.trim()
    if (next === entry.term) return
    onChange(next ? { term: next, misspellings: entry.misspellings } : null)
  }
  const commitMisspellings = () => {
    const next = splitMisspellings(misspellings)
    if (joinMisspellings(next) === joinMisspellings(entry.misspellings)) {
      setMisspellings(joinMisspellings(entry.misspellings))
      return
    }
    onChange({ term: entry.term, misspellings: next })
  }
  return (
    <li className={ROW}>
      <Input
        aria-label={words.termField(entry.term)}
        className={TERM_FIELD}
        fullWidth={false}
        value={term}
        onChange={(event) => setTerm(event.target.value)}
        onBlur={commitTerm}
        onKeyDown={leaveOnEnter}
      />
      <Input
        aria-label={words.misspellingsOf(entry.term)}
        className="min-w-0 flex-1"
        value={misspellings}
        onChange={(event) => setMisspellings(event.target.value)}
        onBlur={commitMisspellings}
        onKeyDown={leaveOnEnter}
      />
      <CloseIconButton size="sm" aria-label={words.removeTerm(entry.term)} onClick={onRemove} />
    </li>
  )
}

/** The empty row at the end: a term typed there is added when the row is left or Enter is pressed. */
function NewTermRow({ onAdd }: { onAdd: (entry: SpeechDictionaryEntry) => void }): JSX.Element {
  const [term, setTerm] = useState('')
  const [misspellings, setMisspellings] = useState('')
  const termField = useRef<HTMLInputElement>(null)
  const commit = () => {
    const next = term.trim()
    if (!next) return
    onAdd({ term: next, misspellings: splitMisspellings(misspellings) })
    setTerm('')
    setMisspellings('')
  }
  return (
    <li
      className={ROW}
      onBlur={(event) => {
        // Moving between the row's two fields is still writing the same term.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) commit()
      }}
    >
      <Input
        ref={termField}
        aria-label={words.newTerm}
        placeholder={words.newTerm}
        className={TERM_FIELD}
        fullWidth={false}
        value={term}
        onChange={(event) => setTerm(event.target.value)}
        onKeyDown={(event) => {
          if (isImeKey(event) || event.key !== 'Enter') return
          commit()
          termField.current?.focus()
        }}
      />
      <Input
        aria-label={words.misspellings}
        placeholder={words.misspellings}
        className="min-w-0 flex-1"
        value={misspellings}
        onChange={(event) => setMisspellings(event.target.value)}
        onKeyDown={(event) => {
          if (isImeKey(event) || event.key !== 'Enter') return
          commit()
          termField.current?.focus()
        }}
      />
      {/* At the end of the row, where the rows above have their remove button. */}
      <Tooltip content={words.add}>
        <IconButton
          aria-label={words.add}
          size="sm"
          disabled={!term.trim()}
          onClick={() => {
            commit()
            termField.current?.focus()
          }}
        >
          <ComposerPlusGlyph className="icon-sm" />
        </IconButton>
      </Tooltip>
    </li>
  )
}
