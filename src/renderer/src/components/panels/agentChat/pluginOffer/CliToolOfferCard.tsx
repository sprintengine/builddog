import React, { lazy, memo, Suspense, useCallback, useEffect, useState } from 'react'

import { copy as appCopy } from '../../../../../../shared/copy'
import { gitApi } from '../../../../studio/git'
import { OfferFrame, OfferText } from './offerFrame'
import { PrimaryButton } from '../../../ui'
import { useConversationLinkContext } from '../conversationLinks'
import type { TranscriptToolEntry } from '../conversationProjection'
import { useConversationTransport } from '../conversationTransport'
import { useShellReach } from '../shellReach'
import { cliToolOfferAction, cliToolOfferId } from './cliToolOfferModel'
import {
  cliTool,
  cliToolInstallCommand,
  cliToolSignInCommand,
  runOnceAndExit,
  type CliToolCheck,
} from '../../../../../../shared/cli-tools'
import { useInstallsRefusal } from '../../../../studio/installsPolicy'

// The command-line tool that an agent offered with Studio's `plugin.offer_tool`:
// its name, one line, and one button. Install runs the tool's install in a
// small terminal that pops up under the card, where a password or a sign-in
// can be answered. Once it is in, Sign in runs its sign-in the same way, and
// then the card rests. The card asks again whether the tool is in when the
// terminal closes, and each time the person comes back to the window.
//
// Everything on the card, and every command that it runs, is read from
// BuildDog's own list (src/shared/cli-tools.ts). The agent only names the tool.

const copy = appCopy.panels.agentChat.pluginOffer.cliToolOfferCard

// The terminal brings xterm with it, so it loads only when a card first runs something.
const CliToolTerminal = lazy(() => import('./CliToolTerminal').then((module) => ({ default: module.CliToolTerminal })))

type Running = { kind: 'install' | 'sign-in'; command: string }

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
  const installsRefused = useInstallsRefusal()
  const operable = transport.capabilities.operate && context !== null
  const [check, setCheck] = useState<CliToolCheck | null>(null)
  const [checks, setChecks] = useState(0)
  const [running, setRunning] = useState<Running | null>(null)
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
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

  // A sign-in finishes in the browser; coming back to the window is when to look again.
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
  const line =
    action === 'install' ? (installsRefused ?? offered.description) : action === 'sign-in' ? copy.installed : copy.ready

  const start = (kind: Running['kind']): void => {
    const platform = window.api?.platform ?? ''
    const command =
      kind === 'install' ? cliToolInstallCommand(offered, platform) : cliToolSignInCommand(offered, platform)
    if (!command || running) return
    setRunning({ kind, command: runOnceAndExit(command, platform) })
  }

  return (
    <>
      <OfferFrame frameRef={setFrame}>
        <OfferText name={offered.name} line={line} />
        {action === 'install' ? (
          installsRefused ? null : (
            <PrimaryButton
              size="sm"
              aria-label={copy.install(offered.name)}
              disabled={running !== null}
              onClick={() => start('install')}
            >
              {running?.kind === 'install' ? copy.installing : copy.installButton}
            </PrimaryButton>
          )
        ) : action === 'sign-in' ? (
          <PrimaryButton
            size="sm"
            aria-label={copy.signIn(offered.name)}
            disabled={running !== null}
            onClick={() => start('sign-in')}
          >
            {running?.kind === 'sign-in' ? copy.signingIn : copy.signInButton}
          </PrimaryButton>
        ) : null}
      </OfferFrame>
      {running ? (
        <Suspense fallback={null}>
          <CliToolTerminal
            anchor={frame}
            workspaceId={context.workspaceId}
            cwd={context.cwd}
            command={running.command}
            onClosed={() => {
              setRunning(null)
              recheck()
            }}
          />
        </Suspense>
      ) : null}
    </>
  )
})
