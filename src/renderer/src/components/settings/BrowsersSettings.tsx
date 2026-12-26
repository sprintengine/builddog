import { useEffect, useState } from 'react'

import type { WebDevicesStatus } from '../../../../shared/web-client'
import { useRelativeNow } from '../../hooks/useRelativeNow'
import { formatRelativeMsAgo, relativeFromNow } from '../../utils/relativeTime'
import { webDevicesApi } from '../../studio/webDevices'
import { reportDone } from '../../utils/reportFailure'
import { confirmAction } from '../actions/confirmAction'
import { UnreadableRow } from '../actions/StateRows'
import { useAction } from '../actions/useAction'
import { useRead } from '../actions/useRead'
import { GhostButton, Input, OutlineButton } from '../ui'
import { SettingCard, SettingsRow, SettingsSectionTitle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Settings → Remote, in a web tab: the browsers paired with this server.
// Every paired browser is listed with where it paired from and when it was
// last seen, and is removed here; removing one closes its connections at once. A browser asking to pair by approval waits
// here until the owner types the six digits it shows. That is how another
// browser, a phone's included, is paired from a tab: no tab is handed a
// pairing link (a one-time credential), so a stolen session cannot mint one.
// On the machine itself, `studio-server pair` prints one.
//
// Only a server running the web listener answers these, so Settings draws this
// in a tab and never in a desktop window.

const words = copy.settings.browsersSettings
const readStatus = () => webDevicesApi.webDevicesStatus()

export function BrowsersSettings() {
  const { value: status, error, reading, retry, set: setStatus } = useRead<WebDevicesStatus>(readStatus)
  const [codes, setCodes] = useState<Record<string, string>>({})
  const action = useAction()

  useEffect(() => webDevicesApi.onWebDevicesChanged(setStatus), [setStatus])

  // "last seen 2 minutes ago" and "pairing ends in 3 days" move with the
  // clock while the panel stays open, not only when the device list changes.
  const now = useRelativeNow(30_000, status !== undefined)

  if (!status)
    return error ? (
      <section className="space-y-3">
        <SettingsSectionTitle>{words.browsers}</SettingsSectionTitle>
        <SettingCard>
          <UnreadableRow label={words.browsers} error={error} reading={reading} onRetry={retry} />
        </SettingCard>
      </section>
    ) : null

  const approve = (requestId: string, name: string) =>
    void action.run({
      key: requestId,
      failed: words.couldNotLetIn(name),
      act: () => webDevicesApi.webDevicesApprove(requestId, codes[requestId] ?? ''),
      done: retry,
    })
  const decline = (requestId: string, name: string) =>
    void action.run({
      key: requestId,
      failed: words.couldNotDecline(name),
      act: () => webDevicesApi.webDevicesDecline(requestId),
      done: retry,
    })
  const revoke = async (id: string, name: string, current: boolean) => {
    const did = await confirmAction({
      title: current ? words.removeThisBrowser : words.remove(name),
      body: current ? words.disconnectsThisBrowserNowPair : words.disconnectsItNowPairIt,
      confirmLabel: words.remove2,
      pendingLabel: words.removing,
      failed: words.couldNotRemove(name),
      act: () => webDevicesApi.webDevicesRevoke(id),
    })
    if (!did) return
    reportDone(words.removed(name))
    retry()
  }

  return (
    <section aria-labelledby="browsers-settings-title" className="space-y-3">
      <SettingsSectionTitle id="browsers-settings-title" count={status.devices.length}>
        {words.browsers}
      </SettingsSectionTitle>

      {status.requests.length > 0 ? (
        <SettingCard>
          {status.requests.map((request) => (
            <SettingsRow
              key={request.requestId}
              label={words.asksToPair(request.name)}
              help={[
                request.route === 'tailnet' ? words.overTheTailnet : words.onThisMachine,
                words.typeTheSixDigitsItShows,
              ].join(' · ')}
            >
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  approve(request.requestId, request.name)
                }}
              >
                <Input
                  aria-label={words.theCodeShows(request.name)}
                  inputMode="numeric"
                  autoComplete="off"
                  size="sm"
                  fullWidth={false}
                  className="w-28"
                  value={codes[request.requestId] ?? ''}
                  onChange={(event) =>
                    setCodes((current) => ({
                      ...current,
                      [request.requestId]: event.target.value.replace(/[^0-9]/gu, '').slice(0, 6),
                    }))
                  }
                />
                <OutlineButton
                  type="submit"
                  busy={action.busy(request.requestId)}
                  disabled={action.busy(request.requestId) || (codes[request.requestId] ?? '').length !== 6}
                >
                  {words.letIn}
                </OutlineButton>
                <GhostButton
                  disabled={action.busy(request.requestId)}
                  onClick={() => decline(request.requestId, request.name)}
                >
                  {words.decline}
                </GhostButton>
              </form>
            </SettingsRow>
          ))}
        </SettingCard>
      ) : null}

      <SettingCard>
        {status.devices.map((device) => (
          <SettingsRow
            key={device.id}
            label={device.current ? words.thisBrowser(device.name) : device.name}
            help={[
              device.route === 'tailnet' ? words.overTheTailnet : words.onThisMachine,
              device.lastSeenAt ? words.lastSeen(formatRelativeMsAgo(Date.parse(device.lastSeenAt), now)) : null,
              words.pairingEnds(relativeFromNow(Date.parse(device.expiresAt), now)),
            ]
              .filter(Boolean)
              .join(' · ')}
          >
            <GhostButton tone="danger" onClick={() => void revoke(device.id, device.name, device.current)}>
              {words.remove2}
            </GhostButton>
          </SettingsRow>
        ))}
      </SettingCard>

      <SettingCard>
        <SettingsRow label={words.pairAnotherBrowser} help={words.openThisServerToPair(status.origins[0])}>
          {null}
        </SettingsRow>
      </SettingCard>
    </section>
  )
}
