import { useMemo, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { extensionRefusalWords } from '../../../../../shared/policy/extension-refusal'
import { policyAllows } from '../../../../../shared/policy/policy-limits'
import { plainError } from '../../../utils/plainError'
import { plainReason } from '../../../utils/reportFailure'
import { LoadingLine } from '../../ui'
import { refreshThirdPartyRendererModules } from '../../../modules'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { extensionCatalogueApi } from '../../../studio/extensionCatalogue'
import { useManagedPolicy } from '../../../studio/managedPolicy'
import { windowCatalogueLifecycle } from '../../../studio/moduleLifecycle'
import { useExtensionCatalogues } from '../../settings/useExtensionCatalogues'
import { CardButton } from '../../ui/CardButton'
import { ExtensionIcon } from '../../ui/ExtensionIcon'
import { setupExtensionChoices, type SetupExtensionChoice } from '../packSetupModel'
import { SetupNote, SetupOk, SetupProblem, SetupProgressBar, SetupTick } from '../parts'
import { useSetupContinue, useSetupState, type SetupStep } from '../setupStep'

// The extensions sub-step of the pack: the extensions that the official
// extension catalogue lists, as Settings ▸ Extensions ▸ Browse reads it, one
// card each. The app's built-in features are not here, because nothing needs
// to be installed for them. A ticked card is installed when the person presses
// Done, approved and switched on, because ticking it is the person's yes: the
// step's sentence says that what is turned on here is installed. That yes is
// enough only for the official catalogue, so community extensions are added
// from Settings, where their permissions show.

const words = copy.setup.extensions

/** Install one extension from its catalogue, approve it and switch it on. Answers why not, in words. */
async function installChoice(choice: SetupExtensionChoice): Promise<string | null> {
  const lifecycle = windowCatalogueLifecycle()
  if (!lifecycle) return copy.settings.useThirdPartyExtensions.cannotInstallHere
  const read = await extensionCatalogueApi.entry(choice.catalogue, choice.id)
  if (!read.ok) return read.message
  const { entry } = read
  const installed = await lifecycle.installFrom({
    catalogue: choice.catalogue,
    id: entry.id,
    version: entry.version,
    commit: entry.commit,
    contentHash: entry.contentHash,
    source: entry.source,
    ownerId: entry.ownerId ?? null,
  })
  if (!installed.ok) return installed.message
  if (installed.approval.state === 'pending') {
    const approved = await lifecycle.approve(installed.moduleId, installed.approval.fingerprint)
    if (!approved.ok) return approved.message
  }
  const switched = await lifecycle.setEnabled(installed.moduleId, true)
  if (!switched.ok) return switched.message
  useWorkspaceStore.getState().setModuleEnabled(installed.moduleId, true)
  return null
}

function ExtensionsBody() {
  const catalogues = useExtensionCatalogues()
  const managed = useManagedPolicy()
  const choices = useMemo(() => setupExtensionChoices(catalogues.catalogues, managed), [catalogues.catalogues, managed])
  const [ticked, setTicked] = useSetupState<string[]>('extensions.ticked', [])
  const [failures, setFailures] = useState<string[]>([])
  // The one being installed, so that its card says so while Done waits.
  const [installing, setInstalling] = useState<string | null>(null)

  useSetupContinue(async () => {
    const wanted = choices.filter((choice) => !choice.installed && !choice.refused && ticked.includes(choice.id))
    if (wanted.length === 0) return true
    const failed: string[] = []
    setFailures([])
    for (const choice of wanted) {
      setInstalling(choice.id)
      const problem = await installChoice(choice).catch((cause: unknown) => cause ?? '')
      if (problem !== null) failed.push(words.couldNotInstall(choice.name, plainReason(choice.name, problem)))
    }
    setInstalling(null)
    await refreshThirdPartyRendererModules().catch(() => undefined)
    await catalogues.reload()
    setFailures(failed)
    return failed.length === 0
  })

  const toggle = (id: string): void =>
    setTicked((previous) => (previous.includes(id) ? previous.filter((other) => other !== id) : [...previous, id]))

  if (managed && !policyAllows(managed.policy, 'extensions'))
    return <SetupNote>{extensionRefusalWords('extensions-off', managed.organization)}</SetupNote>

  // On a first run the last copies are all unread and empty while the real
  // read runs, so the step says it is reading rather than that there is none.
  const reading =
    catalogues.loading ||
    catalogues.catalogues.length === 0 ||
    catalogues.catalogues.every((catalogue) => catalogue.unread)
  if (choices.length === 0 && catalogues.error && !catalogues.loading)
    return <SetupProblem onRetry={catalogues.refresh}>{words.couldNotRead(catalogues.error.text)}</SetupProblem>
  if (choices.length === 0 && reading) return <LoadingLine label={words.reading} />

  if (choices.length === 0) {
    const failure = catalogues.catalogues.find(
      (catalogue) => catalogue.kind === 'official' && catalogue.error && !catalogue.unread,
    )?.error
    return failure ? (
      <SetupProblem onRetry={catalogues.refresh}>{words.couldNotRead(plainError(failure).text)}</SetupProblem>
    ) : (
      <SetupNote>{words.nothingYet}</SetupNote>
    )
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {choices.map((choice) => {
          const on = choice.installed || ticked.includes(choice.id)
          return (
            <CardButton
              key={choice.id}
              variant="bordered"
              selected={on}
              role="checkbox"
              aria-checked={on}
              aria-pressed={undefined}
              disabled={choice.installed || choice.refused !== undefined || installing !== null}
              className="setup-option flex-row items-start gap-3 disabled:opacity-100"
              onClick={() => toggle(choice.id)}
            >
              <ExtensionIcon name={choice.name} size={32} />
              <span className="setup-row-text">
                <span className="setup-row-title">{choice.name}</span>
                {(choice.refused ?? choice.sentence) ? (
                  <span className="setup-row-description whitespace-normal">{choice.refused ?? choice.sentence}</span>
                ) : null}
              </span>
              {choice.installed ? (
                <SetupOk>{words.installed}</SetupOk>
              ) : installing === choice.id ? (
                <SetupProgressBar value={null} label={words.installing(choice.name)} />
              ) : choice.refused ? null : (
                <SetupTick checked={on} />
              )}
            </CardButton>
          )
        })}
      </div>
      {installing !== null ? (
        <SetupNote>{words.installing(choices.find((choice) => choice.id === installing)?.name ?? '')}</SetupNote>
      ) : null}
      {failures.length > 0 ? (
        <SetupProblem>
          {failures.map((failure) => (
            <p key={failure}>{failure}</p>
          ))}
          <p>{words.pressDoneAgain}</p>
        </SetupProblem>
      ) : null}
    </>
  )
}

export const step: SetupStep = { words, Body: ExtensionsBody }
