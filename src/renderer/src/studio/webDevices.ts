import { STUDIO_WEB_DEVICES_CAPABILITY, type WebDevicesStatus } from '../../../../packages/studio-protocol/src/public'
import { followWindowStudioPush, rereadOnReopen } from './windowStudioPush'
import { windowStudioAsk } from './windowStudioAsk'
import { copy } from '../../../shared/copy'

// A web tab's way to the browsers paired with its server's web listener
// (`webDevices.*`, and the `webDevices.changed` stream), over the tab's own
// connection, under the names the tab's tunnel had. Each is an owner's. Only
// a Studio running the web listener offers `web-devices`; a desktop window's
// runs none, so there every read rejects and Settings draws nothing.

export type WebDevicesApi = {
  webDevicesStatus(): Promise<WebDevicesStatus>
  /** Remove a browser: its connections close at once. */
  webDevicesRevoke(id: string): Promise<boolean>
  /** Let a browser in by the six digits it shows. Three wrong tries decline it. */
  webDevicesApprove(requestId: string, code: string): Promise<{ ok: true } | { ok: false; message: string }>
  webDevicesDecline(requestId: string): Promise<boolean>
  /** The status, whole, as it changes; kept across reconnects. */
  onWebDevicesChanged(cb: (status: WebDevicesStatus) => void): () => void
}

const { call, act } = windowStudioAsk(STUDIO_WEB_DEVICES_CAPABILITY, copy.studio.webDevices.thisCopyOfBuildDogRuns)

export const webDevicesApi: WebDevicesApi = {
  webDevicesStatus: () => call('webDevices.status', {}),
  webDevicesRevoke: async (id) => (await act('webDevices.revoke', { id })).revoked,
  webDevicesApprove: (requestId, code) => act('webDevices.approve', { requestId, code }),
  webDevicesDecline: async (requestId) => (await act('webDevices.decline', { requestId })).declined,
  onWebDevicesChanged: (cb) =>
    followWindowStudioPush({
      topic: 'webDevices.changed',
      params: {},
      capability: STUDIO_WEB_DEVICES_CAPABILITY,
      onPayload: cb,
      reread: rereadOnReopen(() => call('webDevices.status', {}), cb),
    }),
}
