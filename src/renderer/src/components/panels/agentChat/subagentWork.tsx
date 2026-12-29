import { useId, useState, type JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import { RowButton, TruncatedText } from '../../ui'
import { Chevron, Disclosure } from '../../ui/Disclosure'
import { ChatWorkRows } from '../../workspace/pane/panel/ChatWorkRows'
import { useChatPanelFacts } from './chatPanelStore'
import { TaskRing, TaskSteps, type ChatPillFacts } from './chatPills'

// Above a subagent's transcript: how far it is and what it has to show. Its
// checklist, its changes, its branch and its pull request, which its own
// chat would otherwise say in a pill each and in a card that is about the chat
// at its left. It folds to one line, since the transcript is what the rest of
// the room is for, and it stays folded while the window is open.

let folded = false

/** Whether a subagent has anything to show yet. One that only reads and replies has not. */
export function subagentHasWork(input: {
  tasks: ChatPillFacts['tasks']
  changed: boolean
  worktree: boolean
  pullRequests: number
}): boolean {
  return input.tasks !== null || input.changed || input.worktree || input.pullRequests > 0
}

export function SubagentWork({
  workspaceId,
  agentId,
  tasks,
}: {
  workspaceId: string
  agentId: string
  tasks: ChatPillFacts['tasks']
}): JSX.Element | null {
  const words = copy.panels.agentChat.subagentWork
  const id = useId()
  const facts = useChatPanelFacts(workspaceId, agentId)
  const [open, setOpen] = useState(!folded)
  const changes = facts?.changes ?? null
  const shows = subagentHasWork({
    tasks,
    changed: changes !== null && (changes.added > 0 || changes.removed > 0),
    worktree: facts?.branch?.worktree === true,
    pullRequests: facts?.pullRequests.length ?? 0,
  })
  if (!shows) return null
  const current = tasks?.steps.find((step) => step.status === 'in_progress')?.label
  const said = !tasks
    ? words.itsWork
    : [words.tasksDone(tasks.completed, tasks.total), open ? null : current].filter(Boolean).join(' · ')
  return (
    <section
      data-subagent-work=""
      aria-label={words.itsWork}
      className="mx-3 mt-2 flex max-h-[45%] shrink-0 flex-col overflow-y-auto rounded-md bg-[color:var(--agent-inset)] px-3 py-1"
    >
      <RowButton
        density="row"
        aria-expanded={open}
        aria-controls={id}
        className="-mx-2 w-auto gap-2"
        onClick={() => {
          folded = open
          setOpen(!open)
        }}
      >
        {tasks ? <TaskRing done={tasks.total > 0 ? tasks.completed / tasks.total : 0} /> : null}
        <TruncatedText as="span" text={said} className="min-w-0 flex-1 text-left text-meta" />
        <Chevron open={open} />
      </RowButton>
      <Disclosure open={open} id={id}>
        <div className="flex flex-col gap-1 pb-1">
          {tasks ? <TaskSteps tasks={tasks} /> : null}
          <ChatWorkRows workspaceId={workspaceId} agentId={agentId} facts={facts} />
        </div>
      </Disclosure>
    </section>
  )
}
