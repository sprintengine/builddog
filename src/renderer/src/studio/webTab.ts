import {
  STUDIO_WEB_TAB_CAPABILITY,
  type FolderBrowserListing,
  type PreviewOpenAnswer,
  type PreviewPort,
  type PreviewSummary,
} from '../../../../packages/studio-protocol/src/public'
import { followWindowStudioPush } from './windowStudioPush'
import { windowStudioAsk } from './windowStudioAsk'
import { copy } from '../../../shared/copy'

// What a web tab asks of the Studio that served it (`webFolders.browse`,
// `webPreviews.*`, and the `webPreviews.changed` stream), over the tab's own
// connection. Each is an owner's, and shown only to a browser on the server's
// loopback. Only a Studio running the web listener offers `web-tab`; a desktop
// window's runs none, and draws the native browser pane instead.

const { call, act } = windowStudioAsk(STUDIO_WEB_TAB_CAPABILITY, copy.studio.webTab.thisCopyOfBuildDogRuns)

/** The loopback name this tab was opened on: its previews open on the same one. */
function loopbackName(): '127.0.0.1' | 'localhost' {
  return typeof window !== 'undefined' && window.location.hostname === 'localhost' ? 'localhost' : '127.0.0.1'
}

/** One folder on the server's machine, for the dialog that stands in for the native folder picker. */
export async function browseServerFolders(input: {
  path?: string
  showHidden?: boolean
}): Promise<FolderBrowserListing> {
  return call('webFolders.browse', input)
}

/** The ports the server's agents listen on, offered for a preview. */
export async function listPreviewPorts(): Promise<{ ports: PreviewPort[] }> {
  return call('webPreviews.list', {})
}

export async function openPreview(input: { port: number; typed?: boolean }): Promise<PreviewOpenAnswer> {
  return act('webPreviews.open', { ...input, host: loopbackName() })
}

export async function closePreview(previewId: string): Promise<boolean> {
  return (await act('webPreviews.close', { previewId })).closed
}

/**
 * This browser's open previews, whole, as they change; kept across
 * reconnects. The stream sends the list as it stands each time it is
 * followed, so nothing is read again on a reopen.
 */
export function onPreviewsChanged(cb: (previews: PreviewSummary[]) => void): () => void {
  return followWindowStudioPush({
    topic: 'webPreviews.changed',
    params: {},
    capability: STUDIO_WEB_TAB_CAPABILITY,
    onPayload: cb,
  })
}
