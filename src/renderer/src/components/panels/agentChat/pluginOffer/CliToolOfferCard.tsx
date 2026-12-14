import React, { memo, useCallback, useEffect, useState } from 'react'

import { LOCAL_HOST_ID } from '../../../../../../shared/execution-host'
import { copy as appCopy } from '../../../../../../shared/copy'
import { showToast } from '../../../../store/toastStore'
import { gitApi } from '../../../../studio/git'
import { openTerminal, writeTerminal } from '../../../../studio/terminals'
import { focusOrAddTerminalTab } from '../../../../utils/modelRegistry'
import { OfferFrame, OfferText } from './offerFrame'
import { PrimaryButton } from '../../../ui'
import { useConversationLinkContext } from '../conversationLinks'
import type { TranscriptToolEntry } from '../conversationProjection'
import { useConversationTransport } from '../conversationTransport'
import { useShellReach } from '../shellReach'
import { cliToolOfferAction, cliToolOfferId, type CliToolOfferAction } from './cliToolOfferModel'
import {
  cliTool,
  cliToolInstallCommand,
  cliToolSignInCommand,
  type CliToolCheck,
} from '../../../../../../shared/cli-tools'

// The command-line tool that an agent offered with Studio's `plugin.offer_tool`: its
// name, one line, and one button. Install runs the tool's install in a
// terminal on this computer that the person can see. Once it is in, Sign in
// runs its sign-in the same way, and then the card rests. The card asks again
// whether the tool is in each time the person comes back to the window.
//
// Everything on the card, and every command that it runs, is read from
// BuildDog's own list (src/shared/cli-tools.ts). The agent only names the tool.

const copy = appCopy.panels.agentChat.pluginOffer.cliToolOfferCard

export const CliToolOfferCard = memo(function CliToolOfferCard({
  tool,
  fallback,
}: {
  tool: TranscriptToolEntry
  /** Drawn instead where there is nothing to draw: no tool named, or a view that acts on nothing. */
  fallback: React.ReactNode
}): React.ReactNode {
  const toolId = cliToolOfferId(tool.input)
  const context = useConversationLinkContext()
  const transport = useConversationTransport()
  // The install runs on this computer, so only a chat that runs here gets the button.
  const { sameDisk } = useShellReach()
  const operable = transport.capabilities.operate && context !== null
  const [check, setCheck] = useState<CliToolCheck | null>(null)
  const [checks, setChecks] = useState(0)
  const [starting, setStarting] = useState(false)
  const recheck = useCallback(() => setChecks((count) => count + 1), [])

  useEffect(() => {
    if (!toolId || !sameDisk || !operable) return
    let cancelled = false
    gitApi
      .checkCliTool(toolId)
      .then((next) => {
        if (!cancelled) setCheck(next)
      })
      // A check that could not run leaves the card offering the install.
      .catch(() => {
        if (!cancelled) setCheck({ toolId, installed: false, signedIn: null })
      })
    return () => {
      cancelled = true
    }
  }, [checks, operable, sameDisk, toolId])

  // An install or a sign-in finishes in a terminal or a browser; coming back
  // to the window is when to look again.
  useEffect(() => {
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [recheck])

  if (!toolId || !operable) return fallback
  const offered = cliTool(toolId)
  if (!sameDisk) {
    return (
      <OfferFrame>
        <OfferText name={offered.name} line={copy.otherMachine} />
      </OfferFrame>
    )
  }
  if (!check) return null

  const action = cliToolOfferAction(check)
  const line = action === 'install' ? offered.description : action === 'sign-in' ? copy.installed : copy.ready

  const run = async (next: CliToolOfferAction): Promise<void> => {
    const platform = window.api?.platform ?? ''
    const command =
      next === 'install' ? cliToolInstallCommand(offered, platform) : cliToolSignInCommand(offered, platform)
    if (!command || starting) return
    setStarting(true)
    try {
      const terminalId = `tool-${offered.id}-${Date.now()}`
      const sessionId = `terminal-${terminalId}`
      const spawned = await openTerminal(
        sessionId,
        100,
        30,
        context.cwd,
        false,
        undefined,
        undefined,
        undefined,
        true,
        {
          kind: 'terminal',
          workspaceId: context.workspaceId,
          terminalId,
          hostId: LOCAL_HOST_ID,
        },
      )
      if (!spawned.ok) {
        showToast({ tone: 'error', title: copy.couldNotStart(offered.name), description: spawned.message })
        return
      }
      // The command is BuildDog's own, from its list, so it runs as it is typed.
      await writeTerminal(sessionId, `${command}\r`)
      focusOrAddTerminalTab(context.workspaceId, terminalId, offered.name)
    } finally {
      setStarting(false)
    }
  }

  return (
    <OfferFrame>
      <OfferText name={offered.name} line={line} />
      {action === 'install' ? (
        <PrimaryButton
          size="sm"
          aria-label={copy.install(offered.name)}
          disabled={starting}
          onClick={() => void run('install')}
        >
          {copy.installButton}
        </PrimaryButton>
      ) : action === 'sign-in' ? (
        <PrimaryButton
          size="sm"
          aria-label={copy.signIn(offered.name)}
          disabled={starting}
          onClick={() => void run('sign-in')}
        >
          {copy.signInButton}
        </PrimaryButton>
      ) : null}
    </OfferFrame>
  )
})
