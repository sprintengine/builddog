import React, { createContext, memo, useCallback, useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import type { InstalledPluginRecord } from '../../../../../../shared/ipc/skills'
import { scanPlugins, type AgentMcpServer, type ScannedPlugin, type SkillSource } from '../../../../../../shared/skills'

import { showToast } from '../../../../store/toastStore'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { OutlineButton, PrimaryButton } from '../../../ui'
import { ExtensionIcon } from '../../../ui/ExtensionIcon'
import { extensionIconProps, pluginArtwork } from '../../../workspace/globalSurface/extensions/catalogue/pluginArtwork'
import { dispatchExtensionsSurfaceTarget } from '../../../workspace/globalSurface/extensions/extensionsSurfaceTarget'
import { useConversationLinkContext } from '../conversationLinks'
import type { TranscriptToolEntry } from '../conversationProjection'
import { useConversationTransport } from '../conversationTransport'
import { McpSignInFinish, type ChatMcpActionResult } from '../mcpSignIn'
import { useShellReach } from '../shellReach'
import { OfferFrame, OfferText } from './offerFrame'
import { PluginInstallDialog } from './PluginInstallDialog'
import {
  installedRecord,
  pluginOfferAction,
  pluginOfferIds,
  serverConnected,
  serverNeedingSignIn,
  type PluginOfferIds,
} from './pluginOfferModel'
import { agentSkillsApi } from '../../../../studio/agentSkills'
import { errorMessage } from '../../../../../../shared/errors'
import { copy as appCopy } from '../../../../../../shared/copy'

// The plugin an agent offered with Studio's `plugin.offer`: its icon, its
// name, one line, and one button (owner ruling 2026-11-02). Install opens the
// dialog where the person sees and picks what it adds; once it is in, the
// button signs this chat in to a server that needs it, or opens the plugin in
// the Extensions door to manage it.
//
// Everything on the card is read from the catalogue and this workspace, never
// from what the agent wrote: the agent only names the plugin.

/** What the chat around the card lends it: its CLI, and its hand on its own servers. */
export type PluginOfferChat = {
  /** The chat's CLI, whose servers' state the card reads. */
  cli: string | null
  /** Signs this chat in to one of its servers; null where it cannot. */
  signIn: ((serverId: string) => Promise<ChatMcpActionResult>) | null
}

const PluginOfferChatContext = createContext<PluginOfferChat>({ cli: null, signIn: null })
export const PluginOfferChatProvider = PluginOfferChatContext.Provider

const ICON_SIZE = 40

type Loaded =
  | { status: 'loading' }
  | { status: 'missing'; message: string }
  | {
      status: 'ready'
      source: SkillSource
      plugin: ScannedPlugin
      record: InstalledPluginRecord | null
      servers: AgentMcpServer[]
    }

async function readOffer(ids: PluginOfferIds, workspaceRoot: string, cli: string | null): Promise<Loaded> {
  const scan = await agentSkillsApi.skillsGetScan({ sourceId: ids.sourceId })
  if (!scan.ok) return { status: 'missing', message: scan.message }
  const plugin = scanPlugins(scan.scan).find((candidate) => candidate.id === ids.pluginId)
  if (!plugin)
    return {
      status: 'missing',
      message: appCopy.panels.agentChat.pluginOffer.pluginOfferCard.noLongerIn(scan.source.name),
    }
  const installed = workspaceRoot
    ? await agentSkillsApi.skillsListInstalledPlugins({ workspaceRoot }).catch(() => null)
    : null
  const record = installed?.ok ? installedRecord(installed.plugins, ids) : null
  // How the servers it added are doing, as chats here last reported them.
  const capabilities =
    record && record.mcpServerIds.length > 0 && cli
      ? await agentSkillsApi.agentCapabilities({ workspaceRoot, pluginId: cli }).catch(() => null)
      : null
  const servers = capabilities?.ok ? (capabilities.servers ?? []) : []
  return { status: 'ready', source: scan.source, plugin, record, servers }
}

export const PluginOfferCard = memo(function PluginOfferCard({
  tool,
  fallback,
}: {
  tool: TranscriptToolEntry
  /** Drawn instead where there is no card to draw: no ids, or a chat on another machine. */
  fallback: React.ReactNode
}): React.ReactNode {
  const ids = pluginOfferIds(tool.input)
  const sourceId = ids?.sourceId ?? ''
  const pluginId = ids?.pluginId ?? ''
  const workspaceRoot = useConversationLinkContext()?.workspaceRoot ?? ''
  const transport = useConversationTransport()
  // The card reads and installs through the window's own Studio, so only a
  // chat that Studio runs has it: another environment's plugins are its own.
  // A read-only view acts on nothing; and a plugin installs into a workspace,
  // so a chat without one has nowhere to put it.
  const { openDocument } = useShellReach()
  const drawable = openDocument && transport.capabilities.operate && workspaceRoot !== ''
  const chat = useContext(PluginOfferChatContext)
  const openExtensionsSurface = useWorkspaceStore((state) => state.openExtensionsSurface)
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [reads, setReads] = useState(0)
  const [installing, setInstalling] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [finish, setFinish] = useState<ChatMcpActionResult['finish']>(undefined)
  const reread = useCallback(() => setReads((count) => count + 1), [])

  useEffect(() => {
    if (!sourceId || !pluginId || !drawable) return
    let cancelled = false
    readOffer({ sourceId, pluginId }, workspaceRoot, chat.cli)
      .then((next) => {
        if (!cancelled) setLoaded(next)
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoaded({ status: 'missing', message: errorMessage(error) })
      })
    return () => {
      cancelled = true
    }
  }, [chat.cli, drawable, pluginId, reads, sourceId, workspaceRoot])

  // A sign-in finishes in the browser; coming back to the window is when to
  // look again at whether it took.
  useEffect(() => {
    window.addEventListener('focus', reread)
    return () => window.removeEventListener('focus', reread)
  }, [reread])

  if (!ids || !drawable) return fallback
  if (loaded.status === 'loading') return null
  // Gone from its source, or the source cannot be read: the card would have
  // only the agent's own words to show, so the call stays its tool row.
  if (loaded.status === 'missing') return fallback

  const { source, plugin, record } = loaded
  const signInServerId = serverNeedingSignIn(record, loaded.servers)
  const action = pluginOfferAction({
    installed: record !== null,
    signInServerId,
    canSignIn: chat.signIn !== null,
  })
  const line =
    record === null
      ? plugin.description || appCopy.panels.agentChat.pluginOffer.pluginOfferCard.fromSource(source.name)
      : signInServerId
        ? appCopy.panels.agentChat.pluginOffer.pluginOfferCard.installedSignInToConnect
        : serverConnected(record, loaded.servers)
          ? appCopy.panels.agentChat.pluginOffer.pluginOfferCard.connected
          : appCopy.panels.agentChat.pluginOffer.pluginOfferCard.installed

  const manage = (): void => {
    openExtensionsSurface({ view: 'plugins' })
    dispatchExtensionsSurfaceTarget({ view: 'plugins', sourceId: source.id, pluginId: plugin.id })
  }
  const signIn = async (): Promise<void> => {
    if (!chat.signIn || !signInServerId || signingIn) return
    setSigningIn(true)
    try {
      const result = await chat.signIn(signInServerId)
      if (!result.ok) {
        showToast({
          tone: 'error',
          title: appCopy.panels.agentChat.pluginOffer.pluginOfferCard.couldNotSignInTo(plugin.name),
          description: result.message,
        })
        return
      }
      if (result.authUrl) void window.api.openExternal(result.authUrl)
      setFinish(() => result.finish)
      reread()
    } finally {
      setSigningIn(false)
    }
  }

  return (
    <>
      <OfferFrame>
        <ExtensionIcon
          name={plugin.name}
          size={ICON_SIZE}
          {...extensionIconProps(pluginArtwork(plugin, source, ICON_SIZE))}
        />
        <OfferText name={plugin.name} line={line} />
        {action === 'install' ? (
          <PrimaryButton
            size="sm"
            aria-label={appCopy.panels.agentChat.pluginOffer.pluginOfferCard.install(plugin.name)}
            onClick={() => setInstalling(true)}
          >
            {appCopy.panels.agentChat.pluginOffer.pluginOfferCard.install2}
          </PrimaryButton>
        ) : action === 'sign-in' ? (
          <PrimaryButton
            size="sm"
            aria-label={appCopy.panels.agentChat.pluginOffer.pluginOfferCard.signInTo(plugin.name)}
            disabled={signingIn}
            onClick={() => void signIn()}
          >
            {appCopy.panels.agentChat.pluginOffer.pluginOfferCard.signIn}
          </PrimaryButton>
        ) : (
          <OutlineButton
            size="sm"
            aria-label={appCopy.panels.agentChat.pluginOffer.pluginOfferCard.manage(plugin.name)}
            onClick={manage}
          >
            {appCopy.panels.agentChat.pluginOffer.pluginOfferCard.manage2}
          </OutlineButton>
        )}
      </OfferFrame>
      {finish && signInServerId ? (
        <McpSignInFinish
          finish={finish}
          onFinished={() => {
            setFinish(undefined)
            reread()
          }}
        />
      ) : null}
      {/* Portalled to the body: the card sits in the transcript's virtual
          list, whose rows contain their paint, so a dialog opened in the row
          is clipped to it rather than drawn over the window. Keys and pastes
          stop at its edge, or the chat would take typing meant for the dialog
          into its composer. Escape goes on: the dialog hears it on the window. */}
      {installing
        ? createPortal(
            <div onKeyDown={keepTyping} onPaste={stopPropagation}>
              <PluginInstallDialog
                source={source}
                plugin={plugin}
                workspaceRoot={workspaceRoot}
                onClose={() => setInstalling(false)}
                onInstalled={() => {
                  setInstalling(false)
                  reread()
                }}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  )
})

function stopPropagation(event: React.SyntheticEvent): void {
  event.stopPropagation()
}

function keepTyping(event: React.KeyboardEvent): void {
  if (event.key !== 'Escape') event.stopPropagation()
}
