import { useId, useState } from 'react'

import type { StudioScope } from '../../../../../packages/studio-protocol/src/public'
import type { CliPermissionPreset } from '../../../../shared/cli-permission-preset'
import type { StudioLocalAppOfferView, StudioLocalAppToolReach } from '../../../../shared/studio-local-apps'
import { copy } from '../../../../shared/copy'
import { accessApi } from '../../studio/access'
import { isImeKey } from '../../utils/imeKey'
import { useAction } from '../actions/useAction'
import {
  CopyGlyphButton,
  DescribedCheckRow,
  DescribedCheckRowList,
  Field,
  GhostButton,
  Input,
  PrimaryButton,
  Select,
} from '../ui'
import { Modal, ModalBody, ModalFooter, ModalHeader } from '../ui/Modal'
import { AGENT_SPAWN_PERMISSION_OPTIONS } from '../workspace/agentComposer/agentSpawnShared'
import { REACH_ITEMS, SCOPE_ROWS } from './localAppsModel'

// "Pair an app": name it, choose what it may do, and then the one-time code to
// give it. One dialog from start to end, the shape that pairing a machine has:
// the form used to open inside the page and leave its code in a card above.

const words = copy.settings.localAppsSettings

const CEILING_ITEMS = AGENT_SPAWN_PERMISSION_OPTIONS.map((option) => ({
  value: option.value as CliPermissionPreset,
  label: option.label,
  ...(option.value === 'bypass' ? { tone: 'warn' as const } : {}),
}))

type Draft = { name: string; scopes: StudioScope[]; ceiling: CliPermissionPreset; toolReach: StudioLocalAppToolReach }
const EMPTY_DRAFT: Draft = {
  name: '',
  scopes: ['conversation:read', 'conversation:operate'],
  ceiling: 'auto',
  toolReach: 'own',
}

export function PairAppDialog({
  minted,
  onMinted,
  onClose,
}: {
  /** The code, once there is one. Held by the page, which clears it when the app has used it. */
  minted: StudioLocalAppOfferView | null
  onMinted: (view: StudioLocalAppOfferView) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const action = useAction()
  const titleId = useId()
  const nameId = useId()
  const ready = draft.name.trim() !== '' && draft.scopes.length > 0
  const pairing = action.busy('pair')

  const pair = () => {
    if (!ready) return
    void action.run({
      key: 'pair',
      failed: words.couldntMakeAPairingCode,
      act: () => accessApi.studioLocalAppsOffer({ ...draft, name: draft.name.trim() }),
      done: onMinted,
    })
  }
  const toggleScope = (scope: StudioScope, on: boolean) =>
    setDraft((current) => ({
      ...current,
      scopes: on ? [...new Set([...current.scopes, scope])] : current.scopes.filter((held) => held !== scope),
    }))

  return (
    <Modal open onClose={onClose} labelledBy={titleId} size="standard">
      <ModalHeader
        title={minted ? words.pairingCodeFor(minted.offer.name) : words.pairAnApp}
        titleId={titleId}
        onClose={onClose}
      />
      {minted ? (
        <>
          <ModalBody className="space-y-3">
            <p className="text-body leading-5 text-[color:var(--text-default)]">{words.giveItToTheApp}</p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 select-all break-all font-mono text-body text-[color:var(--text-strong)]">
                {minted.code}
              </code>
              <CopyGlyphButton text={minted.code} label={words.copyThePairingCode} />
            </div>
          </ModalBody>
          <ModalFooter>
            <PrimaryButton size="md" onClick={onClose}>
              {words.done}
            </PrimaryButton>
          </ModalFooter>
        </>
      ) : (
        <>
          <ModalBody className="space-y-4">
            <Field label={words.name} htmlFor={nameId}>
              <Input
                id={nameId}
                autoFocus
                value={draft.name}
                placeholder={words.releaseBot}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                onKeyDown={(event) => {
                  if (!isImeKey(event) && event.key === 'Enter') pair()
                }}
              />
            </Field>
            <DescribedCheckRowList ariaLabel={words.whatTheAppMayDo}>
              {SCOPE_ROWS.map((row) => (
                <DescribedCheckRow
                  key={row.scope}
                  id={`local-app-scope-${row.scope}`}
                  title={row.title}
                  description={row.description}
                  checked={draft.scopes.includes(row.scope)}
                  onChange={(next) => toggleScope(row.scope, next)}
                />
              ))}
            </DescribedCheckRowList>
            {draft.scopes.includes('tools:offer') ? (
              <Field label={words.itsToolsReach}>
                <Select
                  ariaLabel={words.whichAgentsItsToolsReach}
                  items={REACH_ITEMS}
                  value={draft.toolReach}
                  onChange={(toolReach) => setDraft({ ...draft, toolReach })}
                />
              </Field>
            ) : null}
            <Field label={words.loosestPresetItsChatsMay}>
              <Select
                ariaLabel={words.loosestPresetItsChatsMay}
                items={CEILING_ITEMS}
                value={draft.ceiling}
                onChange={(ceiling) => setDraft({ ...draft, ceiling })}
              />
            </Field>
          </ModalBody>
          <ModalFooter>
            <GhostButton size="md" onClick={onClose}>
              {words.cancel}
            </GhostButton>
            <PrimaryButton size="md" onClick={pair} busy={pairing} disabled={!ready || pairing}>
              {pairing ? words.makingPairingCode : words.makePairingCode}
            </PrimaryButton>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}
