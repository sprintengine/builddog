import { useEffect, useMemo, useState } from 'react'

import { copy } from '../../../../../shared/copy'
import { encodeQrCode } from '../../../../../shared/qr-code'
import type { TailnetPairingOfferView, TailnetRemoteStatus } from '../../../../../shared/tailnet'
import { tailnetApi } from '../../../studio/tailnet'
import { STANDARD_SCOPES } from '../../remote/scopePickerModel'
import { QrSquare } from '../../settings/RemoteTailnetSettingsTab'
import { tailnetReadiness } from '../../settings/tailnetPanelModel'
import { SetupCard, SetupNote, SetupOk, SetupRow, SetupSmallButton } from '../parts'
import { useSetupState, type SetupStep } from '../setupStep'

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

function message(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback
}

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

  useEffect(() => {
    let open = true
    void tailnetApi
      .tailnetGetStatus()
      .then((read) => {
        if (!open) return
        setStatus(read)
        setPairedBefore(new Set(read.devices.map((device) => device.id)))
      })
      .catch((cause: unknown) => {
        if (open) setError(message(cause, words.couldNotMakeCode))
      })
    const stop = tailnetApi.onTailnetEvent((payload) => setStatus(payload.status))
    return () => {
      open = false
      stop()
    }
  }, [])

  const readiness = tailnetReadiness(status)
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
        setError(message(cause, words.couldNotMakeCode))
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
      .catch((cause: unknown) => setError(message(cause, words.notListening)))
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

  switch (readiness.state) {
    case 'loading':
      return error ? <SetupNote>{error}</SetupNote> : null
    case 'no-tailnet':
      return <SetupNote>{words.noTailscale}</SetupNote>
    case 'off':
    case 'not-listening':
      return (
        <SetupCard>
          <SetupRow
            title={error ?? (readiness.state === 'off' ? words.off : (status?.lastError ?? words.notListening))}
            trailing={
              <SetupSmallButton busy={busy} disabled={busy} onClick={turnOn}>
                {readiness.state === 'off' ? words.turnOn : words.tryAgain}
              </SetupSmallButton>
            }
          />
        </SetupCard>
      )
    case 'listening':
      break
  }

  if (error) return <SetupNote>{error}</SetupNote>
  if (!url || !matrix) return null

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
