import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'

import type { Resident, ResidentComputer } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { environmentStudioAvailable, type EnvironmentTarget } from '../../studio/environmentStudio'
import {
  computerApi,
  residentsApi,
  useComputerView,
  useResidentEnvironment,
  type ResidentDesktop,
} from '../../studio/residents'
import { useWindowPageVisible } from '../../utils/windowActivity'
import { BrowserSettingsIcon, ChatGlyph, ScheduleGlyph } from '../AppIcons'
import { ArtifactPane } from '../panels/agentChat/artifacts/ArtifactPane'
import { closeArtifactAlone, useArtifactAlone } from '../panels/agentChat/artifacts/openArtifact'
import { ChatViewErrorBoundary } from '../panels/agentChat/ChatViewErrorBoundary'
import { openLinkedSubagent } from '../panels/agentChat/subagentViewStack'
import { GhostButton, IconButton, OutlineButton, Popover, Spinner, Tooltip } from '../ui'
import { ComputerProblemActions, useComputerCheck } from './ComputerCheck'
import { ResidentAskCards } from './ResidentAsks'
import { ResidentBrowser, residentProblem } from './ResidentBrowser'
import { ResidentFigure, residentClip } from './ResidentFigure'
import { ResidentGround } from './ResidentGround'
import { ResidentPicture } from './ResidentPicture'
import { ResidentRoutines } from './ResidentRoutines'
import { ResidentChatContext } from './residentChat'

import { goToResidentsPlace, useResidentsPlace } from './residentsPlace'
const AgentChatView = React.lazy(() => import('../panels/AgentChatView'))
const words = copy.residents

type Opening =
  | { phase: 'opening' }
  | { phase: 'open'; chat: Resident['chat'] }
  | { phase: 'failed'; message: string }
  /** The agents' computer was deleted while the chat was open. */
  | { phase: 'deleted' }

// One agent: its chat on its painting, its routines, and its browser. Opening
// it wakes the computer that the agents share, and makes it the first time, so
// the steps are said while that runs. The caller keys this by the agent.
export function ResidentView({
  desktop,
  resident,
  onEdit,
}: {
  desktop: ResidentDesktop
  resident: Resident
  onEdit: () => void
}): JSX.Element {
  const { target, snapshot } = desktop
  const { computer } = snapshot
  const { id, name } = resident
  // A browser tab reaches the BuildDog that served it and no other server.
  const reaches = environmentStudioAvailable()
  const [opening, setOpening] = useState<Opening>({ phase: 'opening' })
  const [watching, setWatching] = useState(false)

  const open = useCallback(() => {
    if (!reaches) return () => undefined
    let live = true
    setOpening({ phase: 'opening' })
    residentsApi.open(target, id).then(
      (opened) => live && setOpening({ phase: 'open', chat: opened.chat }),
      (error: unknown) => live && setOpening({ phase: 'failed', message: errorMessage(error) }),
    )
    return () => {
      live = false
    }
  }, [reaches, target, id])
  useEffect(() => open(), [open])

  const chat = resident.chat ?? (opening.phase === 'open' ? opening.chat : null)
  const environment = useResidentEnvironment(desktop, chat)
  // Once it shows it stays: a computer that goes to sleep under a chat that is
  // being read leaves the chat there, and the next message wakes it.
  const [shown, setShown] = useState(false)
  const ready = chat !== null && environment !== null && (opening.phase === 'open' || computer.state === 'running')
  useEffect(() => {
    if (ready) setShown(true)
  }, [ready])

  // Deleting the computer from another window or desktop takes the open chat
  // away. Opening it again would make a new computer, so that waits for the person.
  const hasChat = resident.chat !== null
  const hadChat = useRef(hasChat)
  useEffect(() => {
    const went = hadChat.current && !hasChat
    hadChat.current = hasChat
    if (!went || opening.phase !== 'open') return
    setOpening({ phase: 'deleted' })
    setShown(false)
    setWatching(false)
  }, [hasChat, opening.phase])

  const [view, setView] = useComputerView(environment, id, computer.state === 'running')

  // Reading the chat is seeing it.
  const visible = useWindowPageVisible()
  const sees = shown && visible && resident.unread
  useEffect(() => {
    if (sees) residentsApi.seen(target, id).catch(() => undefined)
  }, [sees, target, id, resident.lastAt])

  const takeControl = useCallback(() => {
    if (!environment) return
    setWatching(true)
    computerApi
      .take(environment, id)
      .then(setView, (error: unknown) => residentProblem(words.couldNotTakeControl, error))
  }, [environment, id, setView])

  const { look, keys, chats } = resident
  const inChat = useMemo(
    () => ({
      face: { name, look },
      keepsKeys: keys !== undefined,
      foot: (
        <>
          <ResidentAskCards desktop={target} resident={id} name={name} keys={keys} chats={chats} />
          {environment && view ? (
            <ResidentPicture
              target={environment}
              resident={id}
              name={name}
              view={view}
              onOpen={() => setWatching(true)}
              onTake={takeControl}
            />
          ) : null}
        </>
      ),
    }),
    [name, look, target, keys, chats, environment, id, view, takeControl],
  )

  const showsChat = (ready || shown) && chat !== null && environment !== null
  return (
    <ResidentGround painting={resident.painting}>
      <header className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-1">
        <GhostButton
          size="md"
          aria-label={words.change(name)}
          onClick={onEdit}
          className="resident-plate min-w-0 gap-2"
        >
          <ResidentFigure look={look} clip={residentClip(resident.state)} size={28} />
          <span className="truncate font-semibold text-[color:var(--text-strong)]">{name}</span>
        </GhostButton>
        <span className="flex-1" />
        {watching ? (
          <Tooltip content={words.backToTheChat} placement="bottom">
            <IconButton
              size="md"
              aria-label={words.backToTheChat}
              onClick={() => setWatching(false)}
              className="resident-plate"
            >
              <ChatGlyph className="icon-md" />
            </IconButton>
          </Tooltip>
        ) : showsChat && view?.available !== false ? (
          <Tooltip content={words.browser} placement="bottom">
            <IconButton
              size="md"
              aria-label={words.browser}
              onClick={() => setWatching(true)}
              className="resident-plate"
            >
              <BrowserSettingsIcon className="icon-md" />
            </IconButton>
          </Tooltip>
        ) : null}
        <RoutinesButton desktop={target} resident={resident} snapshot={snapshot} />
      </header>
      {!reaches ? (
        <Plate>{words.notReachedInABrowser(name)}</Plate>
      ) : showsChat && watching ? (
        <ResidentBrowser target={environment} resident={resident} view={view} onView={setView} />
      ) : showsChat ? (
        <div className="min-h-0 flex-1">
          <ResidentChatContext.Provider value={inChat}>
            <ResidentChatPane environment={environment} chatId={chat.workspaceId} agentId={chat.agentId} title={name} />
          </ResidentChatContext.Provider>
        </div>
      ) : opening.phase === 'failed' ? (
        <Plate>
          <span className="font-semibold text-[color:var(--text-strong)]">{words.couldNotOpen(name)}</span>
          <WhyAndAgain desktop={target} reason={computer.problem ?? opening.message} onOpen={open} />
        </Plate>
      ) : opening.phase === 'deleted' ? (
        <Plate>
          <span className="font-semibold text-[color:var(--text-strong)]">{words.computerWasDeleted}</span>
          <span>{words.chatWentWithIt(name)}</span>
          <OutlineButton size="md" onClick={open}>
            {words.startAgain}
          </OutlineButton>
        </Plate>
      ) : (
        <GettingReady name={name} computer={computer} />
      )}
    </ResidentGround>
  )
}

/** The ordinary chat view, by where the chat lives. */
function ResidentChatPane({
  environment,
  chatId,
  agentId,
  title,
}: {
  environment: EnvironmentTarget
  chatId: string
  agentId: string
  title: string
}): JSX.Element {
  const chat = useMemo(() => ({ environment, chatId, listed: { title } }), [environment, chatId, title])
  const artifact = useArtifactAlone(chatId)
  useEffect(() => closeArtifactAlone, [])
  return (
    <ChatViewErrorBoundary chatKey={`${environment.route}:${chatId}:${agentId}`}>
      {/* The chat stays drawn behind an open artifact, whose comments go into its message box. */}
      <div className={artifact ? 'hidden' : 'h-full'}>
        <Suspense fallback={null}>
          <AgentChatView workspaceId={chatId} agentId={agentId} chat={chat} />
        </Suspense>
      </div>
      {artifact ? (
        <ArtifactPane
          owner={{ workspaceId: chatId, rootAgentId: agentId, chat }}
          opened={artifact}
          onOpenAgent={() => {
            closeArtifactAlone()
            openLinkedSubagent(chatId, [artifact.rootAgentId, ...artifact.under], artifact.agentId)
          }}
          leading={
            <Tooltip content={words.backToTheChat} placement="bottom">
              <IconButton size="sm" aria-label={words.backToTheChat} onClick={closeArtifactAlone}>
                <ChatGlyph className="icon-sm" />
              </IconButton>
            </Tooltip>
          }
        />
      ) : null}
    </ChatViewErrorBoundary>
  )
}

function Plate({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div className="resident-plate m-auto flex w-96 max-w-[calc(100%-2rem)] flex-col items-start gap-3 p-5 text-body text-[color:var(--text-default)] [overflow-wrap:anywhere]">
      {children}
    </div>
  )
}

/**
 * Why it did not open, then Try again, and before that what to do about Docker
 * when Docker is why. A build that can't make the computer says only that, and
 * offers a look for a newer one, since another try would end the same way.
 */
function WhyAndAgain({
  desktop,
  reason,
  onOpen,
}: {
  desktop: EnvironmentTarget
  reason: string
  onOpen: () => void
}): JSX.Element | null {
  const { value: problem, reading } = useComputerCheck(desktop)
  if (reading && problem === undefined) return null
  if (problem && !problem.canFix)
    return (
      <>
        <span>{problem.words}</span>
        <ComputerProblemActions desktop={desktop} problem={problem} checking={false} onCheck={onOpen} />
      </>
    )
  return (
    <>
      {/* A reason can carry a path with no space to break at. */}
      <span className="max-w-full">{reason}</span>
      <span className="flex flex-wrap gap-2">
        {problem ? (
          <ComputerProblemActions desktop={desktop} problem={problem} checking={false} onCheck={onOpen} />
        ) : (
          <OutlineButton size="md" onClick={onOpen}>
            {words.tryAgain}
          </OutlineButton>
        )}
      </span>
    </>
  )
}

/** The steps of making or starting the computer, in words, the one that runs now last. */
function GettingReady({ name, computer }: { name: string; computer: ResidentComputer }): JSX.Element {
  const steps = computer.steps
  return (
    <Plate>
      <span role="status" className="flex items-center gap-2 font-semibold text-[color:var(--text-strong)]">
        <Spinner className="icon-sm" />
        {words.gettingReady(name)}
      </span>
      {computer.state === 'making' ? <span>{words.firstTimeTakesMinutes}</span> : null}
      {steps.length > 0 ? (
        <ol className="flex flex-col gap-1">
          {steps.map((step, index) => (
            <li
              key={index}
              className={
                index === steps.length - 1 ? 'text-[color:var(--text-strong)]' : 'text-[color:var(--text-muted)]'
              }
            >
              {step}
            </li>
          ))}
        </ol>
      ) : null}
    </Plate>
  )
}

function RoutinesButton({
  desktop,
  resident,
  snapshot,
}: {
  desktop: EnvironmentTarget
  resident: Resident
  snapshot: ResidentDesktop['snapshot']
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const place = useResidentsPlace()
  useEffect(() => {
    if (place?.kind !== 'resident' || !place.routines) return
    setOpen(true)
    goToResidentsPlace({ kind: 'resident', route: place.route, id: place.id })
  }, [place])
  const routines = snapshot.routines.filter((routine) => routine.residentId === resident.id)
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      ariaLabel={words.routines}
      popupRole="dialog"
      placement="bottom-end"
      surfaceClassName="w-[380px] p-2"
      renderTrigger={({ ref, triggerProps, togglePopover }) => (
        <Tooltip content={words.routines} placement="bottom" suppressed={open}>
          <IconButton
            ref={ref}
            size="md"
            aria-label={words.routines}
            pressed={open}
            onClick={togglePopover}
            className="resident-plate"
            {...triggerProps}
          >
            <ScheduleGlyph className="icon-md" />
          </IconButton>
        </Tooltip>
      )}
    >
      <ResidentRoutines desktop={desktop} resident={resident} routines={routines} />
    </Popover>
  )
}
