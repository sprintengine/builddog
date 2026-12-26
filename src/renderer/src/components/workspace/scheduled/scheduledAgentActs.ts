import { copy } from '../../../../../shared/copy'
import { scheduledAgentTitle, type ScheduledAgentView } from '../../../../../shared/scheduled-agents'
import { showToast } from '../../../store/toastStore'
import { pairedScheduledAgentAction } from '../../../studio/pairedSchedules'
import { schedulesApi } from '../../../studio/schedules'
import { orThrow, reportDone, reportFailure } from '../../../utils/reportFailure'
import { setScheduledAgentPaused } from '../../../utils/scheduledAgentsPause'
import { confirmAction } from '../../actions/confirmAction'
import {
  refreshRemoteScheduledMachine,
  remoteScheduleActionWords,
  type RemoteScheduledMachine,
} from '../sidebar/useRemoteScheduledAgents'

// What a person can do to a scheduled agent, from its sidebar row and from the
// Scheduled agents page: the same calls and the same words, on this computer or
// on the machine that it runs on. Each one says what it did, or why it did not.

const words = copy.workspace.scheduled.acts

/** Where a scheduled agent runs: null for this computer. */
export type ScheduledOn = RemoteScheduledMachine | null

const askMachine = async (
  machine: RemoteScheduledMachine,
  id: string,
  action: 'run' | 'pause' | 'resume' | 'delete',
) => {
  const answer = await pairedScheduledAgentAction(
    machine.connectionId
      ? { id: machine.connectionId, machineName: machine.machineName }
      : { route: machine.route, name: machine.machineName },
    id,
    action,
  )
  if (answer.ok) refreshRemoteScheduledMachine(machine.route)
  return answer
}

/** Starts a run now, paused or not. Its chat starts in the background, as every run's does. */
export async function runScheduledAgentNow(on: ScheduledOn, agent: ScheduledAgentView): Promise<boolean> {
  try {
    if (on) orThrow(await askMachine(on, agent.id, 'run'))
    else {
      const answer = await schedulesApi.runScheduledAgentNow(agent.id)
      // The ask can go through and its run still not start.
      orThrow(answer.ok ? answer.run : answer)
    }
  } catch (error) {
    reportFailure(
      words.couldNotRun(scheduledAgentTitle(agent.prompt, agent.name)),
      error,
      () => void runScheduledAgentNow(on, agent),
    )
    return false
  }
  reportDone(words.started, on ? remoteScheduleActionWords('run', on.machineName) : words.itsChatIsInTheSidebar)
  return true
}

/** Pauses it, or lets it run again. */
export async function toggleScheduledAgentPause(on: ScheduledOn, agent: ScheduledAgentView): Promise<boolean> {
  const pause = agent.pausedAt === undefined
  if (!on) return setScheduledAgentPaused(agent, pause)
  try {
    orThrow(await askMachine(on, agent.id, pause ? 'pause' : 'resume'))
  } catch (error) {
    const title = scheduledAgentTitle(agent.prompt, agent.name)
    reportFailure(
      pause ? words.couldNotPause(title) : words.couldNotResume(title),
      error,
      () => void toggleScheduledAgentPause(on, agent),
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
export function deleteScheduledAgent(on: ScheduledOn, agent: ScheduledAgentView): Promise<boolean> {
  const title = scheduledAgentTitle(agent.prompt, agent.name)
  return confirmAction({
    title: words.deleteTitle(title),
    body: words.deleteBody,
    confirmLabel: words.deleteSchedule,
    pendingLabel: words.deleting,
    failed: words.couldNotDelete(title),
    act: () => (on ? askMachine(on, agent.id, 'delete') : schedulesApi.removeScheduledAgent(agent.id)),
  })
}
