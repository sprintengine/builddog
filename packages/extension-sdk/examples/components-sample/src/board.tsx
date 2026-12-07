// A task board. The panel holds which card is in which lane, in order, and
// BuildDog draws the board with its own lanes and cards. A card moves by drag,
// or by Option and an arrow key (Alt off macOS), and the panel hears each move
// as one `onMove`, which it applies to its own state. Done refuses cards
// dropped on it, to show a lane that takes none. The foot of To do adds a card.

import {
  atom,
  read,
  set,
  update,
  AgentIcon,
  Board,
  BoardCard,
  Icon,
  Input,
  Lane,
  LaneFoot,
  StackedProgress,
  Stack,
  Text,
  type BoardMove,
  type IconName,
} from '@builddog/extension-sdk/components'

type Task = { id: string; title: string; description?: string; agent?: { cli: string; model: string }; pr?: IconName }

type Column = { id: string; title: string; icon: IconName; emptyText: string; acceptsDrop?: boolean }

const COLUMNS: Column[] = [
  { id: 'todo', title: 'To do', icon: 'lifecycle-todo', emptyText: 'Nothing to start' },
  { id: 'doing', title: 'In progress', icon: 'lifecycle-in-progress', emptyText: 'Nothing running' },
  { id: 'review', title: 'In review', icon: 'lifecycle-needs-input', emptyText: 'Nothing to review' },
  { id: 'done', title: 'Done', icon: 'lifecycle-done', emptyText: 'Nothing done yet', acceptsDrop: false },
]

const TASKS: Record<string, Task> = {
  export: { id: 'export', title: 'Export a board as a file', description: 'One file per board, read back on import.' },
  search: { id: 'search', title: 'Search card titles' },
  undo: {
    id: 'undo',
    title: 'Undo a move',
    agent: { cli: 'claude-code', model: 'Opus 5.5' },
  },
  colours: {
    id: 'colours',
    title: 'Lane colours follow the theme',
    agent: { cli: 'codex', model: 'GPT 6.1' },
    pr: 'pull-request',
  },
  keys: {
    id: 'keys',
    title: 'Move a card from the keyboard',
    agent: { cli: 'claude-code', model: 'Opus 5.5' },
    pr: 'pull-request-merged',
  },
}

const PR_WORDS: Partial<Record<IconName, string>> = {
  'pull-request': 'Pull request open',
  'pull-request-merged': 'Pull request merged',
}

const lanes = atom<Record<string, string[]>>('board.lanes', {
  todo: ['export', 'search'],
  doing: ['undo'],
  review: ['colours'],
  done: ['keys'],
})
const added = atom<Record<string, Task>>('board.added', {})
const draft = atom('board.draft', '')

// A move is applied to the lanes as they are now, not as the last render read
// them: two moves can arrive before the panel renders again. The card is taken
// out of whichever lane holds it, found by its id, so it is never in two lanes.
function move({ cardId, toLaneId, index }: BoardMove) {
  update(lanes, (old) => {
    const next = Object.fromEntries(
      Object.entries(old).map(([id, cards]) => [id, cards.filter((each) => each !== cardId)]),
    )
    const target = next[toLaneId] ?? []
    next[toLaneId] = [...target.slice(0, index), cardId, ...target.slice(index)]
    return next
  })
}

function add(title: string) {
  const text = title.trim()
  if (!text) return
  const id = `added-${Object.keys(read(added)).length + 1}`
  set(added, { ...read(added), [id]: { id, title: text } })
  set(lanes, { ...read(lanes), todo: [...(read(lanes).todo ?? []), id] })
  set(draft, '')
}

function Card({ task }: { task: Task }) {
  return (
    <BoardCard
      id={task.id}
      title={task.title}
      {...(task.description ? { description: task.description } : {})}
      draggable
    >
      {task.agent ? <AgentIcon cli={task.agent.cli} model={task.agent.model} /> : null}
      {task.agent ? <Text>{task.agent.model}</Text> : null}
      {task.pr ? <Icon name={task.pr} label={PR_WORDS[task.pr] ?? ''} /> : null}
    </BoardCard>
  )
}

export default function TaskBoard() {
  const now = read(lanes)
  const tasks = { ...TASKS, ...read(added) }
  const count = (lane: string) => (now[lane] ?? []).length
  return (
    <Stack gap="md">
      <StackedProgress
        label="Board progress"
        labelHidden
        done={count('done')}
        inReview={count('review')}
        inProgress={count('doing')}
        remaining={count('todo')}
      />
      <Board label="Sample tasks" onMove={move}>
        {COLUMNS.map((column) => (
          <Lane
            key={column.id}
            id={column.id}
            title={column.title}
            icon={column.icon}
            emptyText={column.emptyText}
            {...(column.acceptsDrop === false ? { acceptsDrop: false } : {})}
          >
            {(now[column.id] ?? []).map((id) => (tasks[id] ? <Card key={id} task={tasks[id]} /> : null))}
            {column.id === 'todo' ? (
              <LaneFoot>
                <Input
                  label="Add a task"
                  labelHidden
                  placeholder="Add a task"
                  value={read(draft)}
                  onChange={(value) => set(draft, value)}
                  onSubmit={add}
                />
              </LaneFoot>
            ) : null}
          </Lane>
        ))}
      </Board>
    </Stack>
  )
}
