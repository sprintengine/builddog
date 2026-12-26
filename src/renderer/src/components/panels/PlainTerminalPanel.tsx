import { NotOnMachineYet } from '../environments/NotOnMachineYet'
import { EmptyState } from '../ui/EmptyState'
import { terminalsOfReach, usePaneReach } from './agentChat/paneChat'
import { shellWaitsForFolder, useChatFolderThere, usePaneFolder } from './agentChat/paneFolder'
import React, { useEffect, useRef, useState } from 'react'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { useWorkspaceFolderStatus } from '../../hooks/useWorkspaceFolderStatus'
import { resolveWorkspaceTerminalCwd, resolveWorkspaceWorktree } from '../../utils/workspaceWorktree'
import { publishDiagnosticSync } from '../../utils/diagnostics'
import { logPerfEvent } from '../../utils/perfDiagnostics'
import { recordReplayProfile } from '../../utils/diagnostics/replayProfileStore'
import { createStudioTerminal, type StudioTerminal, type TerminalSurface } from '../../utils/createStudioTerminal'
import { useTerminalFind } from '../../hooks/useTerminalFind'
import { isTerminalChromeTarget, TERMINAL_SURFACE_ATTRIBUTE } from '../../utils/keyboard'
import { terminalExitLine } from '../../utils/terminalExitLine'
import { createTerminalDiagnostics } from '../../utils/terminalDiagnostics'
import { createTerminalFileLinkProvider, terminalWslDistro } from '../../utils/terminalFileLinks'
import { parseTerminalOscCwd } from '../../utils/terminalOscLinks'
import { registerMountedTerminalPromptNavigation } from '../../utils/terminalPromptNavigation'
import {
  createTerminalShellMarkTracker,
  terminalPromptSearchAnchor,
  type TerminalShellMarkTracker,
} from '../../utils/terminalShellMarks'
import { createXtermOutputQueue, createXtermReplayGate } from '../../utils/xtermOutputQueue'
import { createTerminalAckReporter } from '../../utils/terminalOutputAck'
import { registerTerminalInstance, unregisterTerminalInstance } from '../../utils/diagnostics/terminalInstanceRegistry'
import { InlineNotice, OutlineButton, RetryButton } from '../ui'
import { plainError, type PlainError } from '../../utils/plainError'
import { TerminalReplaySkeleton } from '../ui/TerminalReplaySkeleton'
import { bindTerminalClipboardHandlers } from '../../utils/terminalClipboard'
import { createTerminalFitScheduler } from '../../utils/terminalFitScheduler'
import { onTerminalFocusRequest } from '../../utils/terminalFocusRequest'
import { TerminalMount } from '../terminal/TerminalMount'
import { TerminalFindBar } from '../terminal/TerminalFindBar'
import { TerminalJumpToLatest } from '../terminal/TerminalJumpToLatest'
import { inspectLinkedPath, useTerminalPaneOverlays } from '../terminal/useTerminalPaneOverlays'
import { clientPlatform, hostPlatform } from '../../clientCapabilities'
import { lineEditSequence } from '../../utils/terminalLineEditKeys'
import { filesApi } from '../../studio/files'
import { copy as appCopy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

interface Props {
  workspaceId: string
  terminalId: string
  cwdOverride?: string | null
  killOnUnmount?: boolean
  shouldKillOnUnmount?: (sessionId: string) => boolean
  /** The shell runs one line and ends with it, so its end offers no new shell. */
  runsOneCommand?: boolean
  /** The text size in pixels, for a small terminal (the terminal popover). Absent, the panes' own. */
  fontSize?: number
}

function PlainTerminalPanelOnItsMachine({
  workspaceId,
  terminalId,
  cwdOverride = null,
  killOnUnmount = false,
  shouldKillOnUnmount,
  runsOneCommand = false,
  fontSize,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  // The padding-free box xterm is opened into; see TerminalMount.
  const terminalMountRef = useRef<HTMLDivElement>(null)
  const sessionIdRef = useRef(`terminal-${terminalId}`)
  // The live terminal, for anything outside the mount effect that needs it —
  // today `useTerminalFind`, which loads the search addon on the first find.
  const studioTerminalRef = useRef<StudioTerminal | null>(null)
  const find = useTerminalFind({ workspaceId, containerRef, terminalRef: studioTerminalRef })
  // Scrolled up away from the newest output, so "Jump to latest" is offered.
  const [scrolledAway, setScrolledAway] = useState(false)
  // The shell is not running: it never started, or it ended. Said under the
  // terminal with the way to start one again, over whatever it printed.
  const [stopped, setStopped] = useState<StoppedShell | null>(null)
  // Counts the presses of Start again; a new one builds the terminal afresh.
  const [attempt, setAttempt] = useState(0)
  // The press closed the old shell already, so the rebuild does not close the new one, which has its name.
  const restarting = useRef(false)
  // Set by the mount effect, which owns the terminal and its focus path.
  const jumpToLatestRef = useRef<(() => void) | null>(null)
  const {
    folderPath: savedFolderPath,
    folderReadyPath,
    folderMissing,
    checkingFolder,
    message: folderStatusMessage,
  } = useWorkspaceFolderStatus(workspaceId)
  // Where the shell runs, by the chat's route: a WSL distribution's chat's
  // shell is `wsl.exe` there, and this computer's chats leave the host to main
  // (their folder's distribution, else this machine). A paired desktop's chat
  // has its shell on that desktop, opened through its own server in the
  // chat's folder as that desktop spells it, under the chat's id there.
  const paneReach = usePaneReach(workspaceId)
  const terminalReach = paneReach.terminal
  const terminalHostId = terminalReach?.hostId
  const server = terminalReach?.server
  const serverChatId = server?.chatId ?? null
  const terminals = terminalsOfReach(terminalReach)
  const { linkHandlers, dropHandlers, overlays } = useTerminalPaneOverlays(workspaceId, (kind) =>
    // A path on this computer names nothing on the machine that runs the shell.
    kind === 'files' && server
      ? { refused: appCopy.panels.plainTerminalPanel.fileDropOnOtherMachine(server.target.name) }
      : { sessionId: sessionIdRef.current, terminals },
  )
  const folderThere = useChatFolderThere(server)
  const waitsForFolder = shellWaitsForFolder(paneReach, usePaneFolder(workspaceId), folderThere, cwdOverride)
  // Derived string, not the workspace object: a workspace record churns object
  // identity on every store write, but the gitRoot string is stable, so the
  // spawn effect below re-runs at most once (null -> path).
  const workspaceWorktreeGitRoot = useWorkspaceStore((s) => {
    const ws = s.workspaces.find((w) => w.id === workspaceId)
    return ws ? (resolveWorkspaceWorktree(ws)?.gitRoot ?? null) : null
  })
  const workspaceName = useWorkspaceStore((s) => s.workspaces.find((w) => w.id === workspaceId)?.name)
  // Read by the effect below only to label a diagnostic, so it goes through a
  // ref: as a dependency, renaming the workspace tore the terminal down and
  // rebuilt it — a fresh xterm and a full replay of the shell's history — for a
  // label nobody sees until something fails.
  const workspaceNameRef = useRef(workspaceName)
  workspaceNameRef.current = workspaceName

  useEffect(() => {
    const container = containerRef.current
    const mount = terminalMountRef.current
    if (!container || !mount) return
    // The terminal built here says for itself how its shell is: a notice about
    // the one before, or a press of Start again that built none, is over.
    setStopped(null)
    restarting.current = false
    if (!cwdOverride && savedFolderPath && !folderReadyPath) return
    // A shell on another machine waits for that machine's list to say where
    // the chat's folder is, rather than starting in its home folder.
    if (waitsForFolder) return

    const sessionId = sessionIdRef.current
    // A shell pane carries its workspace root and no launch-time execution root:
    // unlike an agent, nothing here resolves a cwd of its own up front. The live
    // one arrives over the wire instead — see the OSC 7 handler below.
    const terminalSurface: TerminalSurface = {
      kind: 'shell',
      workspaceRoot: folderReadyPath ?? savedFolderPath ?? null,
    }
    // Where this shell actually IS, in two layers, newest first.
    //
    // `launchExecutionRoot` is the directory the pty was spawned in, which is
    // only known after the async worktree probe below — so it is written there
    // rather than captured here, and the link provider reads both through a
    // thunk.
    //
    // `oscExecutionRoot` is what the shell itself reports over OSC 7, and it is
    // the only one that stays true: the launch directory stops being the cwd the
    // first time the user types `cd`, and every relative path printed afterwards
    // then resolves into a tree the shell left. That failure is invisible —
    // the same relative path usually exists in the old tree too — so the link
    // opens the wrong copy instead of failing.
    let launchExecutionRoot: string | null = null
    let oscExecutionRoot: string | null = null
    // A shell on another machine prints that machine's paths, which this
    // computer has no spelling for (as a paired desktop's files have none,
    // `chatFileToOpen`): none of them is looked for on this computer's disk,
    // where a folder of the same name would be another one.
    const inspectPath = serverChatId !== null ? async () => ({ exists: false, isDirectory: false }) : inspectLinkedPath
    const links = linkHandlers(terminalSurface.workspaceRoot)
    // OSC 133 — the shell's own prompt/command marks, emitted by the same
    // generated shell integration that emits OSC 7 (`terminal-launch.ts`), for
    // `shell` panes only. What they buy is shell ergonomics: prompts to jump
    // between.
    //
    // They are NOT an agent status source and must never become one. Agent
    // phase comes from `agent-state.ts` over the state socket (decision of
    // record 2026-08-31, hooks only); an agent pane is `TerminalView`, which
    // constructs no tracker and registers no 133 handler.
    //
    // The handler is a CONSTRUCTION option and the tracker needs the terminal it
    // marks, so the two are tied together through this binding rather than one
    // waiting on the other. Nothing can be written to a terminal that does not
    // exist yet, so `?? true` is a guard against a future reordering, not a
    // live case.
    let markTracker: TerminalShellMarkTracker | null = null
    const studioTerminal = createStudioTerminal({
      surface: terminalSurface,
      ...(fontSize !== undefined ? { fontSize } : {}),
      oscLinks: { inspectPath, ...links },
      onWebLink: (event, uri) => links.onActivateUrl(uri, { x: event.clientX, y: event.clientY }),
      onScrolledAwayChange: setScrolledAway,
      // OSC 7 — the shell reporting its working directory. xterm registers
      // handlers for 0,1,2,4,8,10-12,104,110-112 and NOT 7, so without this the
      // sequence the startup script now emits (`terminal-launch.ts`) would be
      // parsed and thrown away.
      oscHandlers: {
        7: (data) => {
          // Same gate as an OSC 8 payload, and for the same reason: this is a
          // sequence any program with a pane can print. A payload naming
          // another host leaves the previous value standing.
          const cwd = parseTerminalOscCwd(data)
          if (cwd) oscExecutionRoot = cwd
          // Handled either way: nothing else in the app wants OSC 7, and
          // reporting it unhandled would only put it back on xterm's floor.
          return true
        },
        // OSC 133 — prompt start/end, pre-execution, command finished. xterm
        // registers no handler for it either. Registered here through the
        // factory's slot rather than on the terminal by hand, so it is torn
        // down with everything else the factory owns.
        133: (data) => markTracker?.handleOsc133(data) ?? true,
      },
    })
    studioTerminalRef.current = studioTerminal
    const term = studioTerminal.terminal
    markTracker = createTerminalShellMarkTracker(term)
    // Jump to the previous or next prompt — `terminal.promptPrevious` and
    // `terminal.promptNext`. The viewport's top line is the cursor for this,
    // not the text cursor: the user is navigating what they are LOOKING at.
    //
    // `lastPromptJump` is what the last jump AIMED at, which is not always where
    // the viewport ended up: `scrollToLine` clamps at the bottom of the buffer,
    // so without it a second Next inside the last screenful finds the same
    // prompt again and nothing moves. `terminalPromptSearchAnchor` drops it
    // again as soon as the user scrolls the target off screen.
    let lastPromptJump: number | null = null
    const disposePromptNavigation = registerMountedTerminalPromptNavigation({
      workspaceId,
      isFocused: () => {
        const active = document.activeElement
        return Boolean(active && container.contains(active))
      },
      scrollToPrompt: (direction) => {
        const from = terminalPromptSearchAnchor({
          viewportY: term.buffer.active.viewportY,
          rows: term.rows,
          lastJumpLine: lastPromptJump,
        })
        const line =
          direction === 'previous'
            ? (markTracker?.previousPromptLine(from) ?? null)
            : (markTracker?.nextPromptLine(from) ?? null)
        if (line === null) return false
        term.scrollToLine(line)
        lastPromptJump = line
        return true
      },
    })
    registerTerminalInstance(sessionId, term)
    const fitAddon = studioTerminal.fitAddon
    const terminalDiagnostics = createTerminalDiagnostics({
      scope: 'PlainTerminalPanel',
      sessionId,
      workspaceId,
      terminalId,
      kind: 'terminal',
    })

    const fitTerminal = () => {
      if (mount.clientWidth === 0 || mount.clientHeight === 0) return
      fitAddon.fit()
      if (term.cols > 0 && term.rows > 0) {
        void terminals.resizeTerminal(sessionId, term.cols, term.rows)
      }
    }

    const focusTerminal = () => {
      terminalDiagnostics.recordFocus()
      term.focus()
    }
    // Back to the bottom, and the keyboard back to the terminal: the person
    // jumped there to see what the program is doing now, usually to answer it.
    jumpToLatestRef.current = () => {
      term.scrollToBottom()
      focusTerminal()
    }

    term.attachCustomKeyEventHandler((event) => {
      if (event.type === 'keydown') {
        terminalDiagnostics.recordKeydown(event)
      }
      const sequence = lineEditSequence(event, {
        mac: clientPlatform() === 'darwin',
        fullScreen: term.buffer.active.type === 'alternate',
      })
      if (sequence === null) return true
      event.preventDefault()
      term.input(sequence)
      return false
    })
    term.open(mount)
    // Immediately after `open()`: the WebGL addon reads `term.element`, and a
    // GPU failure loaded before that point escapes through `open()` itself.
    studioTerminal.loadWebglRenderer()

    const linkRoots = studioTerminal.linkRoots
    const fileLinkDisposable = term.registerLinkProvider(
      createTerminalFileLinkProvider({
        terminal: term,
        workspaceRoot: linkRoots.workspaceRoot,
        // A thunk, so a `cd` (or the async spawn-cwd resolution below) reaches the
        // links already on screen without re-registering the provider.
        executionRoot: () => oscExecutionRoot ?? launchExecutionRoot,
        // A shell under WSL reports its cwd and prints its paths the Linux
        // way; a folder inside a distribution's share says which one.
        wslDistro: () =>
          terminalWslDistro({
            platform: hostPlatform(),
            roots: [oscExecutionRoot ?? launchExecutionRoot, linkRoots.workspaceRoot],
          }),
        inspectPath,
        onActivate: links.onActivateFile,
        onOpenError: links.onOpenError,
        // A matched path that never became a link leaves no trace on screen, so
        // count it — a workspace with no configured folder drops every relative
        // path in the pane and looks identical to a pane containing none.
        onDrop: terminalDiagnostics.recordFileLinkDrop,
      }),
    )

    // Loaded AFTER the file-link provider on purpose: xterm resolves link
    // providers in registration order and the earlier one's links suppress the
    // later one's on the same row, so a path that is also a valid URL fragment
    // must reach the file provider first.
    studioTerminal.loadWebLinks()

    fitTerminal()
    focusTerminal()
    let disposed = false
    // Fits once the code face has loaded, and again whenever Settings changes
    // it: the cells change size under a container that does not.
    studioTerminal.followCodeFont(() => {
      if (disposed) return
      fitTerminal()
      term.refresh(0, Math.max(0, term.rows - 1))
    })
    let reportedTerminalFailure = false
    // Whether the notice says that the shell could not start. An open whose
    // answer was lost can have started it all the same: the shell is heard once
    // the connection is back. The machine is asked then, because one that never
    // started has a last output to show again too.
    let failedToStart = false
    const noteFailedStart = (error: PlainError) => {
      setStopped({ kind: 'failed', error })
      failedToStart = true
    }
    const clearIfRunning = () => {
      if (!failedToStart) return
      failedToStart = false
      terminals.terminalStatus(sessionId).then(
        ({ processAlive }) => {
          if (disposed) return
          if (processAlive) setStopped((current) => (current?.kind === 'failed' ? null : current))
          else failedToStart = true
        },
        () => {
          failedToStart = true
        },
      )
    }
    // Flow control: tell main what this pane has parsed, so a burst the pane
    // cannot keep up with pauses the pty instead of queueing ahead of the
    // person's own keystroke echo.
    const ackReporter = createTerminalAckReporter((units) => terminals.ackTerminal(sessionId, units))
    const outputQueue = createXtermOutputQueue(term, {
      recordWrite: terminalDiagnostics.recordOutputWrite,
      onConsumed: ackReporter.ack,
    })
    const replayGate = createXtermReplayGate(term, outputQueue, {
      recordWrite: terminalDiagnostics.recordOutputWrite,
      onReplayProfile: (profile) => {
        logPerfEvent('PlainTerminalPanel', 'terminal-replay-profile', {
          sessionId,
          workspaceId,
          terminalId,
          kind: 'terminal',
          ...profile,
        })
        recordReplayProfile({
          ...profile,
          recordedAt: Date.now(),
          sessionId,
          workspaceId,
          terminalId,
          kind: 'terminal',
        })
      },
    })

    const disposeData = terminals.onTerminalData(sessionId, (data) => {
      clearIfRunning()
      replayGate.handleLiveData(data)
    })
    const disposeReplay = terminals.onTerminalReplay(sessionId, (data) => {
      clearIfRunning()
      replayGate.handleReplay(data)
    })

    const disposeExit = terminals.onTerminalExit(sessionId, (code) => {
      term.write(terminalExitLine(code, appCopy.panels.plainTerminalPanel.terminalExitedBanner(code)))
      setStopped((current) => current ?? { kind: 'ended', code })
      if (code !== 0 && !reportedTerminalFailure) {
        reportedTerminalFailure = true
        publishDiagnosticSync({
          level: 'error',
          source: 'terminal',
          title: appCopy.panels.plainTerminalPanel.terminalExited,
          message: appCopy.panels.plainTerminalPanel.terminalExitedWithCode(code),
          details: `Session: ${sessionId}`,
          workspaceId,
          workspaceName: workspaceNameRef.current,
          sessionId,
        })
      }
    })

    const disposeError = terminals.onTerminalError(sessionId, (message) => {
      noteFailedStart(plainError(message))
      reportedTerminalFailure = true
      publishDiagnosticSync({
        level: 'error',
        source: 'terminal',
        title: appCopy.panels.plainTerminalPanel.terminalFailedToStart,
        message,
        details: `Session: ${sessionId}`,
        workspaceId,
        workspaceName: workspaceNameRef.current,
        sessionId,
      })
    })

    const onDataDisposable = term.onData((data) => {
      terminalDiagnostics.recordInput(data)
      outputQueue.noteInput()
      terminals.writeTerminal(sessionId, data)
      terminalDiagnostics.recordInputDispatch(data)
    })

    const onResizeDisposable = term.onResize(({ cols, rows }) => {
      void terminals.resizeTerminal(sessionId, cols, rows)
    })

    const fitScheduler = createTerminalFitScheduler(fitTerminal, mount)
    const resizeObserver = new ResizeObserver(() => {
      fitScheduler.requestFit()
    })
    resizeObserver.observe(mount)
    // A pointer landing on the pane's own chrome (the find bar) is not a click
    // on the terminal: focusing here would take the keyboard back out of the
    // find field on the mouseup of the click that just entered it.
    const focusTerminalFromPointer = (event: Event) => {
      if (isTerminalChromeTarget(event.target)) return
      focusTerminal()
    }
    container.addEventListener('mousedown', focusTerminalFromPointer)
    container.addEventListener('mouseup', focusTerminalFromPointer)
    container.addEventListener('click', focusTerminalFromPointer)
    // `focus` does not bubble, so this only ever fires for the container itself.
    container.addEventListener('focus', focusTerminal)
    const disposeClipboardHandlers = bindTerminalClipboardHandlers({
      container,
      term,
      focusTerminal,
      recordKeydown: terminalDiagnostics.recordContainerKeydown,
    })
    // Opening a workspace hands the keyboard to its visible terminal
    // (WorkspaceManager); the mount-time focusTerminal above can't do that job
    // because it also fires in panes stacked behind the visible tab.
    const disposeFocusRequest = onTerminalFocusRequest({ workspaceId, terminalId }, focusTerminal)

    if (cwdOverride || !(savedFolderPath && !folderReadyPath)) {
      void (async () => {
        // Redirect the spawn into the run worktree when this workspace is
        // worktree-backed; short-circuits (no fs probe) for normal, worktree-
        // opened, and connector-chat workspaces. Awaited before spawn so the pty
        // starts in the right directory.
        const resolved = await resolveWorkspaceTerminalCwd(
          workspaceWorktreeGitRoot,
          folderReadyPath,
          filesApi.pathExists,
        )
        if (disposed) return
        const terminalCwd =
          serverChatId !== null
            ? (folderThere.folderPath ?? undefined)
            : (cwdOverride ?? resolved.cwd ?? folderReadyPath ?? undefined)
        // The directory the pty is about to start in — the resolution base for
        // relative paths until the shell reports one of its own. It matters most
        // for a pane with a `cwdOverride` or a worktree redirect, where it is
        // NOT the workspace root the surface carries.
        launchExecutionRoot = terminalCwd ?? null
        if (resolved.missing) {
          term.write(
            `\r\n\x1b[31m${appCopy.panels.plainTerminalPanel.worktreeMissingBanner(terminalCwd ?? savedFolderPath)}\x1b[0m\r\n`,
          )
        }
        void terminals
          .terminalStatus(sessionId)
          .then((status) => {
            logPerfEvent(
              'PlainTerminalPanel',
              status.processAlive ? 'terminal-reattach-existing-session' : 'terminal-spawn-fresh',
              {
                sessionId,
                workspaceId,
                terminalId,
                kind: 'terminal',
                processAlive: status.processAlive,
                resumeRequested: false,
                willSpawnFresh: !status.processAlive,
              },
            )
          })
          .catch(() => {})
        replayGate.beginReplayWait()
        void terminals
          .openTerminal(sessionId, term.cols, term.rows, terminalCwd, false, undefined, undefined, undefined, true, {
            kind: 'terminal',
            workspaceId: serverChatId ?? workspaceId,
            terminalId,
            visible: true,
            ...(terminalHostId ? { hostId: terminalHostId } : {}),
          })
          .then((spawnResult) => {
            replayGate.finishReplayWait()
            // A pane gone before its answer came — a popped-out terminal brought
            // back, whose re-attach main refused — has nothing to report.
            if (spawnResult.ok || disposed) return
            // Said in the pane too: a shell refused (another machine that
            // does not take this device as its owner's) must not look like
            // one that is only slow to print.
            noteFailedStart(plainError(spawnResult.message))
            clearIfRunning()
            if (!reportedTerminalFailure) {
              reportedTerminalFailure = true
              publishDiagnosticSync({
                level: 'error',
                source: 'terminal',
                title: appCopy.panels.plainTerminalPanel.terminalWasNotStarted,
                message: spawnResult.message,
                details: [
                  `Session: ${sessionId}`,
                  `Workspace path: ${terminalCwd ?? savedFolderPath ?? 'default app path'}`,
                ].join('\n'),
                workspaceId,
                workspaceName: workspaceNameRef.current,
                sessionId,
              })
            }
          })
          .catch((error) => {
            replayGate.finishReplayWait()
            if (disposed) return
            noteFailedStart(plainError(error))
            clearIfRunning()
            if (reportedTerminalFailure) return
            reportedTerminalFailure = true
            publishDiagnosticSync({
              level: 'error',
              source: 'terminal',
              title: appCopy.panels.plainTerminalPanel.terminalWasNotStarted,
              message: errorMessage(error, appCopy.panels.plainTerminalPanel.failedToStartTerminal),
              details: `Session: ${sessionId}`,
              workspaceId,
              workspaceName: workspaceNameRef.current,
              sessionId,
            })
          })
      })()
    }
    const settleTimer = window.setTimeout(() => {
      fitTerminal()
      focusTerminal()
    }, 50)

    return () => {
      disposed = true
      window.clearTimeout(settleTimer)
      resizeObserver.disconnect()
      fitScheduler.dispose()
      container.removeEventListener('mousedown', focusTerminalFromPointer)
      container.removeEventListener('mouseup', focusTerminalFromPointer)
      container.removeEventListener('click', focusTerminalFromPointer)
      container.removeEventListener('focus', focusTerminal)
      disposeClipboardHandlers()
      disposeFocusRequest()
      disposeData()
      disposeReplay()
      disposeExit()
      disposeError()
      onDataDisposable.dispose()
      onResizeDisposable.dispose()
      fileLinkDisposable.dispose()
      disposePromptNavigation()
      markTracker?.dispose()
      terminalDiagnostics.dispose()
      replayGate.dispose()
      outputQueue.dispose()
      ackReporter.dispose()
      unregisterTerminalInstance(sessionId)
      studioTerminalRef.current = null
      // The next terminal this effect builds starts at its bottom.
      jumpToLatestRef.current = null
      setScrolledAway(false)
      // Last: it unbinds the theme and disposes the terminal itself, so nothing
      // above may still be reading `term`.
      studioTerminal.dispose()
      if (restarting.current) {
        restarting.current = false
      } else if (killOnUnmount || shouldKillOnUnmount?.(sessionId)) {
        void terminals.closeTerminal(sessionId).catch(() => {})
      } else {
        logPerfEvent('PlainTerminalPanel', 'terminal-detached-from-renderer', {
          sessionId,
          workspaceId,
          terminalId,
          kind: 'terminal',
        })
        void terminals.setTerminalVisible(sessionId, false).catch(() => {})
      }
    }
  }, [
    attempt,
    cwdOverride,
    folderReadyPath,
    folderThere,
    fontSize,
    killOnUnmount,
    linkHandlers,
    savedFolderPath,
    serverChatId,
    shouldKillOnUnmount,
    terminalHostId,
    terminalId,
    terminals,
    waitsForFolder,
    workspaceId,
    workspaceWorktreeGitRoot,
  ])

  const folderBlocked = Boolean(!cwdOverride && savedFolderPath && !folderReadyPath)

  return (
    <div className="flex h-full flex-col bg-[color:var(--terminal-bg)]">
      <div className="relative min-h-0 flex-1">
        <div
          ref={containerRef}
          tabIndex={0}
          {...dropHandlers}
          className="terminal-pane absolute inset-0 cursor-text overflow-hidden p-2"
          // Marks this as a terminal surface, so a ⌘F pressed anywhere in it —
          // including in the find bar — activates the `terminal` command scope.
          {...{ [TERMINAL_SURFACE_ATTRIBUTE]: '' }}
        >
          <TerminalMount ref={terminalMountRef} />
          <TerminalFindBar find={find} />
          <TerminalJumpToLatest visible={scrolledAway} onJump={() => jumpToLatestRef.current?.()} />
          {/* No replay skeleton on terminals (see TerminalView): xterm renders
            its own content; keep the skeleton only for the folder check. */}
          {folderBlocked && checkingFolder ? <TerminalReplaySkeleton /> : null}
          {overlays}
          {server && folderThere.unreadable ? (
            <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-meta text-[color:var(--text-muted)]">
              {appCopy.panels.plainTerminalPanel.folderNotListedThere(server.target.name)}
            </div>
          ) : null}
          {folderBlocked && folderMissing ? (
            <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-meta text-[color:var(--text-muted)]">
              {folderStatusMessage ?? appCopy.panels.plainTerminalPanel.savedWorkspaceFolderIsMissing}
            </div>
          ) : null}
        </div>
      </div>
      {stopped && (stopped.kind === 'failed' || !runsOneCommand) ? (
        <StoppedShellNotice
          stopped={stopped}
          onStartAgain={() => {
            // Opening a shell that ended shows what it printed, so it is closed first.
            void terminals
              .closeTerminal(sessionIdRef.current)
              .catch(() => {})
              .then(() => {
                restarting.current = true
                setStopped(null)
                setAttempt((count) => count + 1)
              })
          }}
        />
      ) : null}
    </div>
  )
}

type StoppedShell = { kind: 'ended'; code: number } | { kind: 'failed'; error: PlainError }

function StoppedShellNotice({ stopped, onStartAgain }: { stopped: StoppedShell; onStartAgain: () => void }) {
  const words = appCopy.panels.plainTerminalPanel
  if (stopped.kind === 'failed')
    return (
      <div className="shrink-0 p-2">
        <InlineNotice
          tone="error"
          title={words.couldNotStart}
          hint={stopped.error.text}
          {...(stopped.error.detail ? { detail: stopped.error.detail } : {})}
          action={<RetryButton onClick={onStartAgain} />}
        />
      </div>
    )
  return (
    <div role="status" className="flex shrink-0 items-center gap-2 px-3 py-2 text-meta text-[color:var(--text-muted)]">
      <span className="min-w-0 flex-1">{words.ended}</span>
      <OutlineButton size="sm" onClick={onStartAgain}>
        {words.startAgain}
      </OutlineButton>
    </div>
  )
}

/**
 * A terminal is a pty on the machine its chat runs on: this computer's, on
 * the host the chat runs on (a WSL distribution's through `wsl.exe`, picked
 * by the chat's route), or a paired desktop's, through that desktop's own
 * server. A chat whose terminals cannot be opened from here says so, and where they open.
 */
export default function PlainTerminalPanel(props: Props) {
  const reach = usePaneReach(props.workspaceId)
  if (reach.noTerminal) return <EmptyState title={reach.noTerminal} />
  if (!reach.terminal && reach.machine)
    return <NotOnMachineYet what={appCopy.panels.plainTerminalPanel.terminals} machine={reach.machine} />
  return <PlainTerminalPanelOnItsMachine {...props} />
}
