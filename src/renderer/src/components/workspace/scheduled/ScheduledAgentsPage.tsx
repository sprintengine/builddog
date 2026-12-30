import { useContext, useMemo, type JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import {
  scheduledAgentScheduleWords,
  scheduledAgentTitle,
  type ScheduledAgentView,
} from '../../../../../shared/scheduled-agents'
import { currentEnvironments } from '../../../hooks/useEnvironments'
import { useRelativeNow } from '../../../hooks/useRelativeNow'
import { useManagedPolicy } from '../../../studio/managedPolicy'
import { schedulesRefusalOf } from '../../../studio/schedulesPolicy'
import { useScheduledAgents, useScheduledAgentsPause } from '../../../store/scheduledAgentsStore'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { formatDateTime } from '../../../utils/clockFormat'
import { formatRelativeMsAgo } from '../../../utils/relativeTime'
import { pausedSinceWords } from '../../../utils/scheduledAgentsPause'
import { useAction } from '../../actions/useAction'
import CliIcon from '../../CliIcon'
import { EmptyState, LinkButton, OutlineButton, OverflowMenu, PrimaryButton, SettingCard, Tooltip } from '../../ui'
import { GlobalSurfaceShell } from '../globalSurface/GlobalSurfaceShell'
import { useSurfaceBackNav } from '../globalSurface/surfaceBackNav'
import { chatOnRoute, environmentIdOfRoute } from '../otherMachines/environmentChatsNow'
import { openSpecOfConversation, type RemoteConversation } from '../otherMachines/remoteSessionsModel'
import { useEnvironmentChatRows } from '../otherMachines/useEnvironmentChatRows'
import { nextRunLabel } from '../sidebar/ScheduledAgentRow'
import { PauseAllScheduledAgentsControl, ScheduledAgentsPausedNotice } from '../sidebar/ScheduledPauseControls'
import { folderDisplayName } from '../sidebar/folderGroups'
import { useRemoteScheduledMachines, type RemoteScheduledMachine } from '../sidebar/useRemoteScheduledAgents'
import {
  deleteScheduledAgent,
  runScheduledAgentNow,
  toggleScheduledAgentPause,
  type ScheduledOn,
} from './scheduledAgentActs'
import { ScheduledAgentsOpenersContext } from './scheduledAgentsPlace'

// Every scheduled agent, on this computer and on the person's other machines:
// when each runs next, how its last run went and why one did not start, with
// Run now, Pause and Delete. The sidebar's Scheduled section holds the same
// agents as small rows with room for one of these at a time.

const words = copy.workspace.scheduled.page

export default function ScheduledAgentsPage(): JSX.Element {
  const back = useSurfaceBackNav()
  const now = useRelativeNow()
  const openers = useContext(ScheduledAgentsOpenersContext)
  const agents = useScheduledAgents()
  // Where this machine's policy lets nothing run at a set time, the saved ones stay, each with the reason.
  const turnedOff = schedulesRefusalOf(useManagedPolicy())
  const paused = useScheduledAgentsPause()
  const pausedAll = turnedOff ? null : paused
  const machines = useRemoteScheduledMachines()
  // The other machines' chats, settled ones too: where a run there left its chat.
  const listed = useEnvironmentChatRows()
  const settled = useEnvironmentChatRows(true)
  const chats = useMemo(() => [...listed, ...settled], [listed, settled])
  const rows: { on: ScheduledOn; agent: ScheduledAgentView; pausedAll: boolean; turnedOff: boolean }[] = [
    ...agents.map((agent) => ({ on: null, agent, pausedAll: pausedAll !== null, turnedOff: turnedOff !== null })),
    ...machines.flatMap((on) =>
      on.agents.map((agent) => ({
        on,
        agent,
        pausedAll: on.pausedAll !== null && !on.turnedOff,
        turnedOff: on.turnedOff,
      })),
    ),
  ]
  const make =
    openers && !turnedOff ? (
      <PrimaryButton size="sm" onClick={openers.newAgent}>
        {words.newScheduledAgent}
      </PrimaryButton>
    ) : null

  return (
    <GlobalSurfaceShell
      ariaLabel={words.scheduledAgents}
      bar={{ title: words.scheduledAgents }}
      onBack={back.onBack}
      canGoBack={back.canGoBack}
    >
      <div className="flex h-full min-h-0 flex-col overflow-y-auto">
        {rows.length === 0 ? (
          <EmptyState title={words.noneYet} body={turnedOff ?? words.whatTheyDo} action={make} />
        ) : (
          <div className="mx-auto w-full max-w-4xl space-y-3 px-6 pb-8 pt-5">
            <div className="flex items-center gap-2">
              <p className="m-0 min-w-0 flex-1 text-body text-[color:var(--text-muted)]">{words.whatTheyDo}</p>
              {turnedOff ? null : <PauseAllScheduledAgentsControl pause={pausedAll} />}
              {make}
            </div>
            {pausedAll ? <ScheduledAgentsPausedNotice pause={pausedAll} now={now} /> : null}
            <SettingCard as="ul" ariaLabel={words.scheduledAgents}>
              {rows.map((row) => (
                <ScheduledAgentItem
                  key={`${row.on?.route ?? 'here'}:${row.agent.id}`}
                  {...row}
                  chats={chats}
                  now={now}
                />
              ))}
            </SettingCard>
          </div>
        )}
      </div>
    </GlobalSurfaceShell>
  )
}

function ScheduledAgentItem({
  on,
  agent,
  pausedAll,
  turnedOff,
  chats,
  now,
}: {
  on: RemoteScheduledMachine | null
  agent: ScheduledAgentView
  pausedAll: boolean
  /** Its machine's policy lets nothing run at a set time, so nothing here starts it. */
  turnedOff: boolean
  chats: readonly RemoteConversation[]
  now: number
}): JSX.Element {
  const openers = useContext(ScheduledAgentsOpenersContext)
  const action = useAction()
  const title = scheduledAgentTitle(agent.prompt, agent.name)
  // A pairing that may only read has nothing to press here.
  const operable = on === null || on.operable
  const ownPause = agent.pausedAt !== undefined
  const open = openers && operable ? () => openers.openAgent({ route: on?.route ?? null, id: agent.id }) : null
  const about = [
    scheduledAgentScheduleWords(agent.schedule) ?? agent.schedule.cron,
    agent.folderPath ? folderDisplayName(agent.folderPath) : null,
    on?.machineName,
  ].filter(Boolean)
  return (
    <li className="flex min-w-0 items-start gap-3 px-4 py-3">
      <span className="mt-0.5 flex size-icon-sm shrink-0 items-center justify-center">
        <CliIcon cli={agent.cli} className="icon-sm" />
      </span>
      <div className="min-w-0 flex-1">
        {open ? (
          <LinkButton ink="quiet" size="inherit" onClick={open} className="block max-w-full truncate text-body">
            <span className="font-medium text-[color:var(--text-strong)]">{title}</span>
          </LinkButton>
        ) : (
          <p className="m-0 truncate text-body font-medium text-[color:var(--text-strong)]">{title}</p>
        )}
        <p className="m-0 mt-0.5 truncate text-meta text-[color:var(--text-muted)]">{about.join(' · ')}</p>
        <p className="m-0 mt-0.5 text-meta text-[color:var(--text-muted)]">
          <NextRun agent={agent} pausedAll={pausedAll} now={now} />
        </p>
        <LastRun agent={agent} on={on} chats={chats} now={now} />
      </div>
      {operable ? (
        <div className="flex shrink-0 items-center gap-1">
          {turnedOff ? null : (
            <OutlineButton
              size="sm"
              busy={action.busy('run')}
              // The act says why it failed, with Try again.
              onClick={() => void action.run({ key: 'run', failed: title, act: () => runScheduledAgentNow(on, agent) })}
              aria-label={words.runNowNamed(title)}
            >
              {words.runNow}
            </OutlineButton>
          )}
          <OverflowMenu
            ariaLabel={words.moreFor(title)}
            items={[
              ...(open ? [{ id: 'edit', label: words.edit, onSelect: open }] : []),
              ...(turnedOff && ownPause
                ? []
                : [
                    {
                      id: 'pause',
                      label: ownPause ? words.resume : words.pause,
                      onSelect: () => void toggleScheduledAgentPause(on, agent),
                    },
                  ]),
              { kind: 'separator' as const, id: 'before-delete' },
              {
                id: 'delete',
                label: words.deleteSchedule,
                destructive: true,
                onSelect: () => void deleteScheduledAgent(on, agent),
              },
            ]}
          />
        </div>
      ) : null}
    </li>
  )
}

/** When it runs next, or what keeps it from running. */
function NextRun({
  agent,
  pausedAll,
  now,
}: {
  agent: ScheduledAgentView
  pausedAll: boolean
  now: number
}): JSX.Element {
  if (agent.pausedAt !== undefined) return <>{pausedSinceWords(agent.pausedAt, now)}</>
  if (pausedAll) return <>{words.pausedWithTheOthers}</>
  if (agent.waiting) return <>{words.waiting(agent.waiting)}</>
  const next = nextRunLabel(agent.nextRunAt, now)
  if (!next) return <>{words.noMoreRuns}</>
  return (
    <Tooltip content={formatDateTime(agent.nextRunAt!)}>
      <span>{words.nextRun(next)}</span>
    </Tooltip>
  )
}

/** How the last run went: the chat that it started, or why it started none. */
function LastRun({
  agent,
  on,
  chats,
  now,
}: {
  agent: ScheduledAgentView
  on: RemoteScheduledMachine | null
  chats: readonly RemoteConversation[]
  now: number
}): JSX.Element {
  const openers = useContext(ScheduledAgentsOpenersContext)
  const run = agent.lastRun
  const chat = run?.ok ? run.workspaceId : null
  // A chat that was closed since has nothing left to open.
  const chatIsHere = useWorkspaceStore(
    (state) => on === null && chat !== null && state.workspaces.some((workspace) => workspace.id === chat),
  )
  // One on another machine is opened by its address, while that machine lists it.
  const there =
    on && chat ? chatOnRoute(chats, on.route, environmentIdOfRoute(currentEnvironments(), [])(on.route), chat) : null
  const open =
    chatIsHere && chat
      ? () => openers?.openChat(chat)
      : there
        ? () => openers?.openChatThere(openSpecOfConversation(there))
        : null
  if (!run) return <p className="m-0 mt-0.5 text-meta text-[color:var(--text-subtle)]">{words.notRunYet}</p>
  const when = formatRelativeMsAgo(run.at, now)
  if (!run.ok)
    return (
      <p className="m-0 mt-0.5 text-meta text-[color:var(--tone-error)] [overflow-wrap:anywhere]">
        {words.lastRunDidNotStart(when, run.message)}
      </p>
    )
  return (
    <p className="m-0 mt-0.5 flex items-center gap-1.5 text-meta text-[color:var(--text-muted)]">
      {words.lastRun(when)}
      {openers && open ? (
        <LinkButton size="inherit" onClick={open}>
          {words.openItsChat}
        </LinkButton>
      ) : null}
    </p>
  )
}
