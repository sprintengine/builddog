import { copy } from '../../../../../shared/copy'
import { scheduledAgentTitle, type ScheduledAgentView } from '../../../../../shared/scheduled-agents'
import { showToast } from '../../../store/toastStore'
import { environmentCommandId } from '../../../studio/environmentStudio'
import { pairedScheduledAgentAction } from '../../../studio/pairedSchedules'
import { schedulesApi } from '../../../studio/schedules'
import { orThrow, reportDone, reportFailure } from '../../../utils/reportFailure'
import { setScheduledAgentPaused } from '../../../utils/scheduledAgentsPause'
import { confirmAction } from '../../actions/confirmAction'
import {
  refreshRemoteScheduledAgents,
  remoteScheduleActionWords,
  type RemoteScheduledMachine,
} from '../sidebar/useRemoteScheduledAgents'

// What a person can do to a scheduled agent, from its sidebar row and from the
// Scheduled agents page: the same calls and the same words, on this computer or
// on the machine that it runs on. Each one says what it did, or why it did not.

const words = copy.workspace.scheduled.acts

/** Where a scheduled agent runs: null for this computer. */
export type ScheduledOn = RemoteScheduledMachine | null

/**
 * One thing asked of another machine, however often it is tried. A try whose
 * answer was lost may have gone through, so the next one carries the same
 * command id, and the machine does it once. An answer that refuses is final
 * for its id, so a try after one is a new command.
 */
type Ask = { commandId: string }
const newAsk = (): Ask => ({ commandId: environmentCommandId() })

async function askMachine(
  machine: RemoteScheduledMachine,
  id: string,
  action: 'run' | 'pause' | 'resume' | 'delete',
  ask: Ask,
) {
  try {
    const answer = await pairedScheduledAgentAction(
      machine.connectionId
        ? { id: machine.connectionId, machineName: machine.machineName }
        : { route: machine.route, name: machine.machineName },
      id,
      action,
      ask.commandId,
    )
    if (!answer.ok && !answer.unanswered) ask.commandId = environmentCommandId()
    return answer
  } finally {
    // The machine pushes its list too. This read is for a push that was
    // missed, and for an act that went through with its answer lost.
    refreshRemoteScheduledAgents(machine.route)
  }
}

/** Starts a run now, paused or not. Its chat starts in the background, as every run's does. */
export async function runScheduledAgentNow(
  on: ScheduledOn,
  agent: ScheduledAgentView,
  ask = newAsk(),
): Promise<boolean> {
  try {
    if (on) orThrow(await askMachine(on, agent.id, 'run', ask))
    else {
      const answer = await schedulesApi.runScheduledAgentNow(agent.id)
      // The ask can go through and its run still not start.
      orThrow(answer.ok ? answer.run : answer)
    }
  } catch (error) {
    reportFailure(
      words.couldNotRun(scheduledAgentTitle(agent.prompt, agent.name)),
      error,
      () => void runScheduledAgentNow(on, agent, ask),
    )
    return false
  }
  reportDone(words.started, on ? remoteScheduleActionWords('run', on.machineName) : words.itsChatIsInTheSidebar)
  return true
}

/** Pauses it, or lets it run again. */
export async function toggleScheduledAgentPause(
  on: ScheduledOn,
  agent: ScheduledAgentView,
  ask = newAsk(),
): Promise<boolean> {
  const pause = agent.pausedAt === undefined
  if (!on) return setScheduledAgentPaused(agent, pause)
  try {
    orThrow(await askMachine(on, agent.id, pause ? 'pause' : 'resume', ask))
  } catch (error) {
    const title = scheduledAgentTitle(agent.prompt, agent.name)
    reportFailure(
      pause ? words.couldNotPause(title) : words.couldNotResume(title),
      error,
      () => void toggleScheduledAgentPause(on, agent, ask),
    )
    return false
  }
  showToast({
    tone: 'neutral',
    title: pause ? words.paused : words.resumed,
    description: remoteScheduleActionWords(pause ? 'pause' : 'resume', on.machineName),
  })
  return true
}

/** Asks, then deletes it for good. The chats that it started stay. */
export async function deleteScheduledAgent(on: ScheduledOn, agent: ScheduledAgentView): Promise<boolean> {
  const title = scheduledAgentTitle(agent.prompt, agent.name)
  const ask = newAsk()
  const deleted = await confirmAction({
    title: words.deleteTitle(title),
    body: words.deleteBody,
    confirmLabel: words.deleteSchedule,
    pendingLabel: words.deleting,
    failed: words.couldNotDelete(title),
    act: () => (on ? askMachine(on, agent.id, 'delete', ask) : schedulesApi.removeScheduledAgent(agent.id)),
  })
  if (deleted)
    showToast({
      tone: 'neutral',
      title: words.deleted,
      ...(on ? { description: remoteScheduleActionWords('delete', on.machineName) } : {}),
    })
  return deleted
}
