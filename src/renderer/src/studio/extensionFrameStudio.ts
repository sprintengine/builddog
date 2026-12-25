import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import {
  STUDIO_EXTENSION_FRAMES_CAPABILITY,
  studioGrantAllows,
  type ExtensionFrameDocument,
  type StudioExtensionCall,
  type StudioExtensionCallAnswer,
  type StudioExtensionFrameRequest,
  type StudioModuleEvent,
} from '../../../../packages/studio-protocol/src/public'
import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'
import { environmentCommandId, holdEnvironmentStudio, type EnvironmentTarget } from './environmentStudio'
import { extensionsApi } from './extensions'

// Where an extension's frame gets its document, sends its host calls and
// hears its pushes: the window's own Studio, or the machine of the chat that a
// pane or an editor shows. A frame of another machine's extension is drawn in
// this window all the same: the window stages its document in its shell, and
// every call and push goes to that machine over the window's own connection
// there, so that machine holds each call to that connection's grant.

export type ExtensionFrameStudio = {
  frame(request: StudioExtensionFrameRequest): Promise<ExtensionFrameDocument>
  call(request: StudioExtensionCall): Promise<StudioExtensionCallAnswer>
  onEvents(moduleId: string, listener: (event: StudioModuleEvent) => void): () => void
  onStudioEvents(moduleId: string, event: string, deliver: (payload: unknown) => void): () => void
  onSettingsChanged(listener: (moduleId: string | null) => void): () => void
  /** Whether this window's connection there may write files, so that a custom editor may save. */
  canWriteFiles(): Promise<boolean>
}

/** The window's own Studio. */
export const windowFrameStudio: ExtensionFrameStudio = {
  frame: (request) => extensionsApi.extensionFrame(request),
  call: (request) => extensionsApi.extensionCall(request),
  onEvents: (moduleId, listener) => extensionsApi.onExtensionEvents(moduleId, listener),
  onStudioEvents: (moduleId, event, deliver) => extensionsApi.onStudioEvents(moduleId, event, deliver),
  onSettingsChanged: (listener) => extensionsApi.onExtensionSettingsChanged(listener),
  canWriteFiles: () => extensionsApi.canWriteFiles(),
}

/** Another machine's frames, over the window's connection there, held open until released. */
export type MachineFrameStudio = ExtensionFrameStudio & {
  /** The extensions' surfaces there, as that machine serves them. */
  client: Promise<StudioClient>
  release(): void
}

export function holdMachineFrameStudio(
  target: EnvironmentTarget,
  hold: (target: EnvironmentTarget) => ReturnType<typeof holdEnvironmentStudio> = holdEnvironmentStudio,
): MachineFrameStudio {
  const held = hold(target)
  const framing = async (method: string): Promise<StudioClient> => {
    const client = await held.client
    if (!client.supports(STUDIO_EXTENSION_FRAMES_CAPABILITY))
      throw new Error(copy.studio.extensions.thisCopyOfBuildDogDoes(method))
    return client
  }
  // A push is followed once the connection is open; the client follows it again on each new connection.
  const follow = (start: (client: StudioClient) => () => void): (() => void) => {
    let stop: (() => void) | null = null
    let ended = false
    held.client.then(
      (client) => {
        if (!ended) stop = start(client)
      },
      () => undefined,
    )
    return () => {
      ended = true
      stop?.()
    }
  }
  return {
    client: held.client,
    frame: async (request) => (await framing('extension.frame')).request('extension.frame', request),
    async call(request) {
      try {
        const client = await framing('extension.call')
        return await client.request('extension.call', { ...request, commandId: environmentCommandId() })
      } catch (error) {
        return { ok: false, code: 'unavailable', message: errorMessage(error) }
      }
    },
    onEvents: (moduleId, listener) =>
      follow((client) => client.subscribe('extension.events', { moduleId }, { onPayload: listener })),
    onStudioEvents: (moduleId, event, deliver) =>
      follow((client) =>
        client.subscribe(
          'extension.studioEvents',
          { moduleId, event },
          { onPayload: (heard) => deliver(heard.payload) },
        ),
      ),
    onSettingsChanged: (listener) =>
      follow((client) =>
        client.subscribe('extension.settingsChanged', {}, { onPayload: (changed) => listener(changed.moduleId) }),
      ),
    canWriteFiles: async () => studioGrantAllows((await held.client).grant, 'files.writeText'),
    release: () => held.release(),
  }
}

/** What a frame of another machine's extension is refused here: a chat draft, which only this window's own extensions start. */
export function notForAnotherMachine(): Promise<never> {
  return Promise.reject(new Error(copy.studio.extensionFrameStudio.notForAnotherMachine))
}
