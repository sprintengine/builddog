import type {
  FolderBrowserListing,
  PreviewOpenAnswer,
  PreviewPort,
  PreviewSummary,
  StudioWebTabMethodMap,
  WebTabLoopbackName,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { familyOf, refuse, type FamilyHandlers, type KeepAnswer } from './studio-rpc-answers'

// The router's answers to a web tab's own asks (`webFolders.browse`,
// `webPreviews.*`), once the router has held the grant to an owner's
// connection, which every one of them is. The front door holds the folder
// browser and the previews, and hands its domain over once it starts
// (`provideWebTab`); until it does, and on a Studio that runs none, every
// method is answered `unavailable` and the capability is not offered. A
// command is carried out once per command id.
//
// Each ask is the asking browser's: its session is named by its grant
// (`web:<session id>`), and only a browser paired on this machine's loopback
// is shown a folder or a port.

/** The folder browser and the previews, as the front door holds them, each asked as one browser. */
export type StudioWebTabDomain = {
  browse(clientId: string, input: { path?: string; showHidden?: boolean }): Promise<FolderBrowserListing>
  ports(clientId: string): Promise<{ ports: PreviewPort[] }>
  open(clientId: string, input: { port: number; typed?: boolean; host: WebTabLoopbackName }): Promise<PreviewOpenAnswer>
  close(clientId: string, previewId: string): Promise<boolean>
  /** The previews the browser `clientId` has open now. */
  previews(clientId: string): PreviewSummary[]
  /** Every change of a browser's previews: the listener reads its own again. */
  onPreviewsChanged(listener: () => void): () => void
}

export function createStudioWebTabHandlers(
  /** The domain, once the front door gave it; null where no web listener runs. */
  webTab: () => StudioWebTabDomain | null,
  kept: KeepAnswer,
): FamilyHandlers<StudioWebTabMethodMap> {
  const { read, command } = familyOf(webTab, kept, (method) =>
    refuse('unavailable', copy.server.rpc.studioWebTab.thisBuildDogRunsNoWeb(method)),
  )
  return {
    'webFolders.browse': (params, { grant }) =>
      read('webFolders.browse', (domain) => domain.browse(grant.clientId, params)),
    'webPreviews.list': (_params, { grant }) => read('webPreviews.list', (domain) => domain.ports(grant.clientId)),
    'webPreviews.open': ({ commandId, ...input }, asking) =>
      command('webPreviews.open', asking, commandId, (domain) => domain.open(asking.grant.clientId, input)),
    'webPreviews.close': ({ commandId, previewId }, asking) =>
      command('webPreviews.close', asking, commandId, async (domain) => ({
        closed: await domain.close(asking.grant.clientId, previewId),
      })),
  }
}
