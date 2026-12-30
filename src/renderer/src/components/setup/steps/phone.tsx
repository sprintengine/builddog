import { useCallback, useEffect, useMemo, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { plainError } from '../../../utils/plainError'
import { plainReason } from '../../../utils/reportFailure'
import { LoadingLine } from '../../ui'
import { encodeQrCode } from '../../../../../shared/qr-code'
import type { TailnetPairingOfferView, TailnetRemoteStatus } from '../../../../../shared/tailnet'
import { policyAllows } from '../../../../../shared/policy/policy-limits'
import { useManagedPolicy } from '../../../studio/managedPolicy'
import { ManagedByLine } from '../../settings/ManagedByLine'
import { tailnetApi } from '../../../studio/tailnet'
import { STANDARD_SCOPES } from '../../remote/scopePickerModel'
import { QrSquare } from '../../settings/RemoteTailnetSettingsTab'
import { tailnetReadiness } from '../../settings/tailnetPanelModel'
import { SetupCard, SetupNote, SetupOk, SetupProblem, SetupRow, SetupSmallButton } from '../parts'
import { openLink, useSetupState, type SetupStep } from '../setupStep'
import { TAILSCALE_DOWNLOAD, TAILSCALE_WATCH_MS } from './machinesModel'

// The phone sub-step of the pack: the code that pairs a phone with this
// computer, drawn in the step. It is the pairing that Settings ▸ Remote makes
// for "a phone or another device", through the same service and with the
// same standard permissions that its dialog starts with. The phone app pairs
// only by this link (it has no field for a shorter code), so the square and
// the link are the whole of it.
//
// Pairing needs remote access over the tailnet. When that is off, the step
// says so and offers to turn it on. When Tailscale is not running, it says so.

const words = copy.setup.phone

function PhoneBody() {
  const [status, setStatus] = useState<TailnetRemoteStatus | null>(null)
  // The offer holds the one-time code, which is never served again, so it is
  // kept while setup is open: coming back to this step shows the same square.
  const [offer, setOffer] = useSetupState<TailnetPairingOfferView | null>('phone.offer', null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  // The devices that were paired when the step opened, so that a new one is news.
  const [pairedBefore, setPairedBefore] = useState<ReadonlySet<string> | null>(null)

  const read = useCallback(async () => {
    const answer = await tailnetApi.tailnetGetStatus()
    setStatus(answer)
    setPairedBefore((before) => before ?? new Set(answer.devices.map((device) => device.id)))
  }, [])

  /** Read where remote access stands, or clear a code that could not be made, which makes one again. */
  const tryAgain = useCallback(() => {
    setError(null)
    void read().catch((cause: unknown) => setError(plainReason(words.couldNotMakeCode, cause)))
  }, [read])

  useEffect(() => {
    tryAgain()
    return tailnetApi.onTailnetEvent((payload) => setStatus(payload.status))
  }, [tryAgain])

  const readiness = tailnetReadiness(status)
  const managed = useManagedPolicy()
  const heldBy = managed && !policyAllows(managed.policy, 'remoteControl') ? managed : null

  // Until Tailscale is running, look again every few seconds, so that the step
  // carries on by itself once it is.
  const watching = !heldBy && readiness.state === 'no-tailnet'
  useEffect(() => {
    if (!watching) return
    const timer = setInterval(() => void read().catch(() => undefined), TAILSCALE_WATCH_MS)
    return () => clearInterval(timer)
  }, [watching, read])
  // An offer that was cancelled or replaced from anywhere else no longer pairs anything.
  const live = offer !== null && offer.pairingUrl !== null && status?.pairing?.expiresAt === offer.expiresAt

  useEffect(() => {
    if (!readiness.canPair || live || busy || error) return
    setBusy(true)
    void (async () => {
      try {
        setOffer(await tailnetApi.tailnetOfferPairing([...STANDARD_SCOPES]))
        // The status names the new offer, which is what makes it live here.
        setStatus(await tailnetApi.tailnetGetStatus())
      } catch (cause) {
        setError(plainReason(words.couldNotMakeCode, cause))
      } finally {
        setBusy(false)
      }
    })()
  }, [readiness.canPair, live, busy, error, setOffer])

  const url = live ? offer.pairingUrl : null
  const matrix = useMemo(() => (url ? encodeQrCode(url) : null), [url])

  const turnOn = (): void => {
    setBusy(true)
    setError(null)
    tailnetApi
      .tailnetSetEnabled(true)
      .then(setStatus)
      .catch((cause: unknown) => setError(plainReason(words.notListening, cause)))
      .finally(() => setBusy(false))
  }

  const copyLink = (link: string): void => {
    window.api
      .clipboardWriteText(link)
      .then(() => setNote(words.copied))
      .catch(() => setNote(words.couldNotCopy))
  }

  const newlyPaired = pairedBefore
    ? status?.devices.find((device) => device.origin.kind === 'code' && !pairedBefore.has(device.id))
    : undefined
  if (newlyPaired) return <SetupOk>{words.paired(newlyPaired.name)}</SetupOk>

  // Turning it on would only be refused, so the step says who switched it off.
  if (heldBy)
    return (
      <SetupCard>
        <SetupRow
          title={
            <ManagedByLine managed={heldBy}>{copy.server.policy.remoteControlOff(heldBy.organization)}</ManagedByLine>
          }
        />
      </SetupCard>
    )

  switch (readiness.state) {
    case 'loading':
      return error ? <SetupProblem onRetry={tryAgain}>{error}</SetupProblem> : <LoadingLine label={words.looking} />
    case 'no-tailnet':
      return (
        <SetupCard>
          <SetupRow
            title={words.noTailscale}
            description={words.noTailscaleNext}
            wrap
            trailing={
              <SetupSmallButton onClick={() => openLink(TAILSCALE_DOWNLOAD)}>
                {copy.setup.machines.getTailscale}
              </SetupSmallButton>
            }
          />
        </SetupCard>
      )
    case 'off':
    case 'not-listening':
      return (
        <SetupCard>
          <SetupRow
            title={error ?? (readiness.state === 'off' ? words.off : words.notListening)}
            // Why it isn't listening, such as a port that something else uses.
            description={
              !error && readiness.state === 'not-listening' && status?.lastError
                ? plainError(status.lastError).text
                : undefined
            }
            wrap
            trailing={
              <SetupSmallButton busy={busy} onClick={turnOn}>
                {readiness.state === 'off' ? words.turnOn : words.tryAgain}
              </SetupSmallButton>
            }
          />
        </SetupCard>
      )
    case 'listening':
      break
  }

  if (error) return <SetupProblem onRetry={tryAgain}>{error}</SetupProblem>
  if (!url || !matrix) return <LoadingLine label={words.makingCode} />

  return (
    <>
      <SetupCard>
        <div className="flex items-center gap-6 p-6">
          <QrSquare matrix={matrix} label={words.qrLabel} />
          <div className="flex min-w-0 flex-col gap-1">
            <span className="setup-row-title">{words.scan}</span>
            <SetupNote>{words.scanNote}</SetupNote>
            <div className="mt-4">
              <SetupSmallButton quiet onClick={() => copyLink(url)}>
                {words.copyLink}
              </SetupSmallButton>
            </div>
          </div>
        </div>
      </SetupCard>
      {note ? <SetupNote>{note}</SetupNote> : null}
    </>
  )
}

export const step: SetupStep = { words, Body: PhoneBody }
