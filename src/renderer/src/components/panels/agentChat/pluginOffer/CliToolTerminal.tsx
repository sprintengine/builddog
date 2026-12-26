import React, { useEffect, useRef, useState } from 'react'

import PlainTerminalPanel from '../../PlainTerminalPanel'
import { TerminalPopover } from '../../../ui/TerminalPopover'
import { onTerminalData, onTerminalExit, writeTerminal } from '../../../../studio/terminals'

// The terminal that a tool card's Install or Sign in runs in: the terminal
// popover under the card, with a shell of this computer's in it. The command
// is typed once the shell has drawn its prompt, and it ends the shell when it
// ends, so the shell's exit says whether it worked. On success the popover
// says so and closes itself a moment later. On a failure it stays open, so
// that the person can read why. Closing it ends the shell.

/** How long the done line shows before the terminal closes itself. */
const CLOSE_AFTER_DONE_MS = 1200
/** The terminal's text size, so that about eight lines fit. */
const FONT_SIZE = 11.5

export function CliToolTerminal({
  anchor,
  workspaceId,
  cwd,
  command,
  onClosed,
}: {
  anchor: HTMLElement | null
  workspaceId: string
  cwd: string
  /** The whole line, ending the shell with its own outcome (`runOnceAndExit`). */
  command: string
  /** The terminal has gone, however it went. */
  onClosed: () => void
}): React.ReactNode {
  const [terminalId] = useState(() => `tool-run-${Date.now()}`)
  const [done, setDone] = useState(false)
  const onClosedRef = useRef(onClosed)
  onClosedRef.current = onClosed

  useEffect(() => {
    const sessionId = `terminal-${terminalId}`
    let typed = false
    let closeTimer: ReturnType<typeof setTimeout> | undefined
    // The first thing the shell writes is its prompt, and then it reads what is typed.
    const stopData = onTerminalData(sessionId, () => {
      if (typed) return
      typed = true
      void writeTerminal(sessionId, `${command}\r`)
    })
    const stopExit = onTerminalExit(sessionId, (code) => {
      if (code !== 0) return
      setDone(true)
      closeTimer = setTimeout(() => onClosedRef.current(), CLOSE_AFTER_DONE_MS)
    })
    return () => {
      stopData()
      stopExit()
      clearTimeout(closeTimer)
    }
  }, [command, terminalId])

  return (
    <TerminalPopover anchor={anchor} done={done} onClose={() => onClosedRef.current()}>
      <PlainTerminalPanel
        workspaceId={workspaceId}
        terminalId={terminalId}
        cwdOverride={cwd}
        killOnUnmount
        runsOneCommand
        fontSize={FONT_SIZE}
      />
    </TerminalPopover>
  )
}
