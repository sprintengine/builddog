import { randomBytes } from 'node:crypto'
import { existsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import type { StudioRpcService } from '../../main/studio-rpc/studio-rpc-service'
import type { StudioCore } from '../core/studio-core'
import type { StudioGateway } from '../core/studio-gateway'
import { provideServerChat } from '../desktop/server-chat'
import { extensionFrameDocuments } from '../extensions/frames/frame-cache'
import { createExtensionFrameRoute } from '../extensions/frames/frame-route'
import { visualHostRoute } from './visual-host-route'
import { writeFileAtomicSync } from '../platform/atomic-file'
import type { StudioAuthenticator } from '../rpc/studio-rpc-types'
import type { WebDevicesStatus } from '../../shared/web-client'
import { createPreviewService } from './preview-service'
import { createPairRequests } from './web-pair-requests'
import { browseFolders } from './folder-browser'
import { createWebListener, type WebListener } from './web-listener'
import { createWebSessionStore, type WebSessionStore } from './web-sessions'
import { openWebStaticRoot } from './web-static'
import { createEmbedRoutes } from './embed-routes'
import { createMcpHttpRoutes } from './mcp-http-routes'
import { createEmbedStore, gateEmbedFrames, type EmbedStore } from './embeds'
import { WEB_RUN_FILENAME, readWebRunFile, type WebRunFile } from './web-run-file'
import { serveWebOnTailnet, type WebTailscaleServe } from './web-tailscale-serve'
import { createWebUploads } from './web-uploads'
import { copy } from '../../shared/copy'
import { machinePolicy } from '../policy/machine-policy'
import { remoteControlRefusal } from '../policy/remote-control-policy'

// The web client's side of a standalone server (phase 9): the web listener,
// the browser sessions it admits, and what a web tab reaches through it. Off
// unless `studio-server serve --web` asks for it, so a server nobody opened a
// browser to answers no HTTP at all.
//
// A web tab is Studio's own renderer in a browser. It reaches the server on
// the Studio protocol (`/ws`) alone, behind its session cookie, as a desktop
// window reaches its own: what only a tab asks (the folder browser, previews)
// is the front door's, provided to the protocol once it starts (`web-tab`).
//
// The run file (`run/web.json`, 0600 in the owner-only `run/`) says where the
// listener is and holds the key `studio-server pair` mints a code with: being
// able to read it is being this server's owner on this machine.

export type WebFrontDoorOptions = {
  port: number
  publicOrigins: readonly string[]
  devOrigin?: string | null
  /** Where `build:web` wrote the bundle. */
  staticDir: string | null
  /** Publish the listener on the tailnet over HTTPS with `tailscale serve`, on this port (R19). */
  tailscaleServe?: { port: number } | null
}

export type WebFrontDoor = {
  listener: WebListener
  sessions: WebSessionStore
  url: string
  stop(): Promise<void>
}

/**
 * The authenticator a session's or an embed's socket says hello under: the
 * cookie or the ticket was the proof, at the upgrade, and the grant is read
 * from its store live.
 */
function storeAuthenticator(
  kind: 'web' | 'embed',
  id: string,
  store: Pick<WebSessionStore | EmbedStore, 'grantFor' | 'onRevoked'>,
  gone: string,
): StudioAuthenticator {
  const clientId = `${kind}:${id}`
  return {
    authenticate() {
      const grant = store.grantFor(id)
      return grant ? { ok: true, grant } : { ok: false, message: gone }
    },
    grantFor: (asked) => (asked === clientId ? store.grantFor(id) : null),
    onRevoked: (listener) =>
      store.onRevoked((revoked) => {
        if (revoked === id) listener(clientId)
      }),
    onGrantChanged: () => () => undefined,
  }
}

const sessionAuthenticator = (sessions: WebSessionStore, sessionId: string): StudioAuthenticator => ({
  ...storeAuthenticator('web', sessionId, sessions, copy.server.web.webFrontDoor.thisBrowsersPairingWasRemoved),
  recordSeen: () => sessions.recordSeen(sessionId),
})

/**
 * Hold the web client to a managed policy that switches remote control off: it
 * is not served on a public origin, and the browsers that paired from another
 * computer are forgotten, as paired devices are. A browser on this machine
 * keeps working. Throws the refusal in words.
 */
export function holdWebToPolicy(sessions: Pick<WebSessionStore, 'list' | 'revoke'>, origins: readonly string[]): void {
  if (!remoteControlRefusal()) return
  for (const session of sessions.list()) if (session.route !== 'loopback') sessions.revoke(session.id)
  if (origins.length > 0)
    throw new Error(copy.server.web.webFrontDoor.publicOriginOffByPolicy(machinePolicy()!.organization))
}

export async function startWebFrontDoor(input: {
  core: StudioCore
  gateway: StudioGateway
  rpc: StudioRpcService
  environmentId: string
  version: string
  options: WebFrontDoorOptions
  log?: (message: string) => void
}): Promise<WebFrontDoor> {
  const { core, gateway, rpc } = input
  const dataDir = core.platform.paths.dataDir()
  const sessions = createWebSessionStore({
    database: core.database,
    environmentId: input.environmentId,
    log: input.log,
  })
  holdWebToPolicy(sessions, input.options.publicOrigins)

  const domains = provideServerChat({
    core,
    gateway,
    studioRpc: rpc,
    // No Resume in terminal: this server has no terminal of its own to hand
    // a chat to, so it does not offer one to any client.
  })

  // Previews: an agent's dev server on an origin of its own, per session.
  const previews = createPreviewService({
    ownPorts: () => {
      const port = listener.port()
      return port === null ? [] : [port]
    },
    studioOrigins: () => listener.origins(),
    log: input.log,
  })
  // What only a web tab asks: the folder browser and previews, each as the
  // asking browser, whose grant names its session (`web:<session id>`). The
  // folder browser answers any browser whose grant reaches it, wherever it
  // paired. A preview opens on this machine's loopback, which a browser on
  // another computer cannot reach, so one paired over the tailnet is told so
  // in words and offered no port.
  const sessionOfClient = (clientId: string): string | null =>
    clientId.startsWith('web:') ? clientId.slice('web:'.length) : null
  const onLoopback = (clientId: string): boolean => sessions.get(sessionOfClient(clientId) ?? '')?.route === 'loopback'
  rpc.provideWebTab({
    browse: async (_clientId, request) => browseFolders(request),
    ports: async (clientId) => (onLoopback(clientId) ? previews.list() : { ports: [] }),
    open: async (clientId, request) => {
      const sessionId = sessionOfClient(clientId)
      if (!sessionId || !onLoopback(clientId))
        return { ok: false, message: copy.server.web.webFrontDoor.previewsOpenInABrowser }
      return previews.open({ port: request.port, sessionId, typed: request.typed === true, name: request.host })
    },
    close: async (clientId, previewId) => {
      const sessionId = sessionOfClient(clientId)
      return sessionId ? previews.close(previewId, sessionId) : false
    },
    previews: (clientId) => {
      const sessionId = sessionOfClient(clientId)
      return sessionId ? previews.previewsOf(sessionId) : []
    },
    onPreviewsChanged: previews.onChanged,
  })
  // A removed browser's previews close with it.
  const stopPreviewRevocations = sessions.onRevoked((sessionId) => void previews.closeSession(sessionId))
  // A removed browser's uploads go with it.
  const uploads = createWebUploads({ dataDir })
  const stopUploadRevocations = sessions.onRevoked((sessionId) => uploads.forgetSession(sessionId))

  // Devices: the browsers paired here, and the ones asking by approval.
  const pairRequests = createPairRequests({ sessions })
  const devicesStatus = (current: string | null): WebDevicesStatus => ({
    devices: sessions.list().map((session) => ({
      id: session.id,
      name: session.name,
      route: session.route,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      lastSeenAt: session.lastSeenAt,
      current: session.id === current,
    })),
    requests: pairRequests.pending(),
    origins: listener.origins(),
  })
  // Settings ▸ Browsers, over the Studio protocol (`webDevices.*`): every
  // owner connection follows its changes; a browser's own row is marked by
  // its grant (`web:<session id>`). A pairing link, a credential in the
  // answer, is not served to a tab: a new browser asks by approval, or is
  // paired with `studio-server pair` on this machine.
  rpc.provideWebDevices({
    status: (clientId) => devicesStatus(sessionOfClient(clientId)),
    revoke: (id) => sessions.revoke(id),
    approve: (requestId, code) => pairRequests.approve(requestId, code),
    decline: (requestId) => pairRequests.decline(requestId),
    onChanged(listener) {
      const stops = [pairRequests.onChanged(listener), sessions.onChanged(listener)]
      return () => {
        for (const stop of stops) stop()
      }
    },
  })

  // Embeds: one conversation, read-only, framed by the pages their owner
  // named. Made, listed and revoked by `studio-server embed` (`embed-routes.ts`).
  const embeds = createEmbedStore({ database: core.database, log: input.log })
  const stopEmbedRevocations = embeds.onRevoked((embedId) => listener.closeEmbedSockets(embedId))
  // A session or an embed that runs out is pruned when its store is next
  // read, and the prune is what closes its sockets with 4401. A tab's tunnel
  // reads no store per frame, so the stores are read once a minute: what ran
  // out is closed within a minute of it, whether anything else asks or not.
  const expiry = setInterval(() => {
    sessions.list()
    embeds.list()
  }, 60_000)
  expiry.unref()

  const mintKey = randomBytes(32).toString('base64url')
  const { staticDir } = input.options
  const staticRoot = staticDir && existsSync(staticDir) ? openWebStaticRoot(staticDir) : null
  const listener = createWebListener({
    sessions,
    staticRoot,
    port: input.options.port,
    publicOrigins: input.options.publicOrigins,
    devOrigin: input.options.devOrigin ?? null,
    mintKey,
    pairRequests,
    uploads,
    version: input.version,
    studio: {
      connect(stream, who) {
        if ('session' in who) {
          rpc.connectWeb(stream, {
            authenticator: sessionAuthenticator(sessions, who.session.id),
            ownWindow: who.session.owner,
          })
          return
        }
        if (who.ticket.kind === 'session') {
          rpc.connectWeb(stream, {
            authenticator: sessionAuthenticator(sessions, who.ticket.sessionId),
            ownWindow: false,
          })
          return
        }
        const embed = embeds.get(who.ticket.embedId)
        if (!embed) {
          stream.destroy()
          return
        }
        // Read-only by its grant, and held to its one conversation by the gate.
        rpc.connectWeb(gateEmbedFrames(stream, embed.conversation), {
          authenticator: storeAuthenticator(
            'embed',
            embed.embedId,
            embeds,
            copy.server.web.webFrontDoor.thisEmbedWasRevokedOr,
          ),
          ownWindow: false,
        })
      },
    },
    extraRoutes: [
      createEmbedRoutes({
        embeds,
        sessions,
        staticRoot,
        mintKey,
      }),
      // `studio-server mcp-token`: a token to the agents' loopback endpoint, made on the machine.
      createMcpHttpRoutes({ mintKey, create: (name) => gateway.createMcpHttpClient(name) }),
      // An extension's frame document, built for this tab over the Studio protocol (`extension.frame`).
      createExtensionFrameRoute(extensionFrameDocuments),
      visualHostRoute,
    ],
    log: input.log,
  })
  const { port } = await listener.start()
  const url = `http://127.0.0.1:${port}`

  let tailnet: WebTailscaleServe | null = null
  if (input.options.tailscaleServe) {
    try {
      tailnet = await serveWebOnTailnet({
        localPort: port,
        servePort: input.options.tailscaleServe.port,
        runDir: join(dataDir, 'run'),
        log: input.log,
      })
    } catch (error) {
      await listener.stop().catch(() => undefined)
      throw error
    }
    listener.addTailscaleServeOrigin(tailnet.origin)
  }

  const runFile = join(dataDir, 'run', WEB_RUN_FILENAME)
  const body: WebRunFile = { pid: process.pid, port, url, origins: listener.origins(), mintKey }
  writeFileAtomicSync(runFile, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600, exactMode: true })

  return {
    listener,
    sessions,
    url,
    async stop() {
      clearInterval(expiry)
      stopPreviewRevocations()
      stopUploadRevocations()
      stopEmbedRevocations()
      await tailnet?.stop().catch(() => undefined)
      await previews.stop()
      await listener.stop()
      await domains.conversationCommands.dispose().catch(() => undefined)
      // Only this run's file: another server may have written its own since.
      if (readWebRunFile(dataDir)?.pid === process.pid) {
        try {
          unlinkSync(runFile)
        } catch {
          // Already gone.
        }
      }
    },
  }
}
