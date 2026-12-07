// A planner: tasks to hand to an agent, with catalogue 6's parts. A Menu opens
// from a button to add a task or clear the done ones, and each row has a
// context menu. A Dialog asks for a new task: its title, the agent and model
// that will work on it (BuildDog's own picker, listing what this machine can
// run), and the moment it should start. A Drawer shows a task in full, its
// title wrapping. Everything is kept for this run only.

import {
  atom,
  read,
  set,
  update,
  AgentIcon,
  AgentPicker,
  Button,
  DateTimeInput,
  Dialog,
  Drawer,
  EmptyState,
  IconButton,
  Input,
  KeyValue,
  List,
  ListItem,
  Menu,
  MenuItem,
  RelativeTime,
  Row,
  Stack,
  Text,
  type AgentChoice,
} from '@builddog/extension-sdk/components'

type Task = { id: number; title: string; agent: AgentChoice; startAt: number | null; done: boolean }
type Draft = { title: string; agent: AgentChoice; startAt: number | null }

const EMPTY: Draft = { title: '', agent: { cli: 'claude-code' }, startAt: null }

const tasks = atom<Task[]>('planner.tasks', [])
const draft = atom<Draft>('planner.draft', EMPTY)
const adding = atom('planner.adding', false)
// The task the drawer shows, by its id.
const shown = atom<number | null>('planner.shown', null)

function edit(change: Partial<Draft>): void {
  update(draft, (now) => ({ ...now, ...change }))
}

function add(): void {
  const now = read(draft)
  const title = now.title.trim()
  if (!title) return
  update(tasks, (list) => [...list, { ...now, title, id: (list.at(-1)?.id ?? 0) + 1, done: false }])
  set(draft, EMPTY)
  set(adding, false)
}

function markDone(id: number): void {
  update(tasks, (list) => list.map((task) => (task.id === id ? { ...task, done: true } : task)))
}

function remove(id: number): void {
  update(tasks, (list) => list.filter((task) => task.id !== id))
  if (read(shown) === id) set(shown, null)
}

export default function Planner() {
  const list = read(tasks)
  const now = read(draft)
  const open = list.find((task) => task.id === read(shown))
  return (
    <Stack gap="md">
      <Row justify="end">
        <Menu label="Planner actions">
          <IconButton icon="more" label="Planner actions" />
          <MenuItem label="New task" icon="add" onSelect={() => set(adding, true)} />
          <MenuItem
            label="Clear done tasks"
            icon="delete"
            tone="danger"
            disabled={!list.some((task) => task.done)}
            onSelect={() => update(tasks, (all) => all.filter((task) => !task.done))}
          />
        </Menu>
      </Row>
      {list.length === 0 ? (
        <EmptyState title="Nothing planned" description="Add a task from the menu above." icon="agent" />
      ) : (
        <List label="Tasks">
          {list.map((task) => (
            <ListItem
              key={task.id}
              title={task.title}
              description={task.done ? 'Done' : undefined}
              onPress={() => set(shown, task.id)}
            >
              <Menu label={`Actions for ${task.title}`}>
                <MenuItem label="Mark done" icon="check" disabled={task.done} onSelect={() => markDone(task.id)} />
                <MenuItem label="Delete" icon="delete" tone="danger" onSelect={() => remove(task.id)} />
              </Menu>
            </ListItem>
          ))}
        </List>
      )}
      <Dialog
        title="New task"
        open={read(adding)}
        onClose={() => set(adding, false)}
        confirmLabel="Add"
        onConfirm={add}
        cancelLabel="Cancel"
      >
        <Input label="Title" value={now.title} onChange={(title) => edit({ title })} onSubmit={add} />
        <AgentPicker label="Agent" {...now.agent} onChange={(agent) => edit({ agent })} />
        <DateTimeInput label="Start at" value={now.startAt} onChange={(startAt) => edit({ startAt })} />
      </Dialog>
      {/* Drawn while closed too, so it can slide shut; a title is required either way. */}
      <Drawer title={open?.title ?? 'Task'} open={open !== undefined} onClose={() => set(shown, null)}>
        {open ? (
          <Stack gap="sm">
            <Row gap="sm">
              <AgentIcon cli={open.agent.cli} {...(open.agent.model ? { model: open.agent.model } : {})} />
              <Text>{open.agent.model ?? open.agent.cli}</Text>
            </Row>
            <KeyValue
              items={[
                { label: 'Effort', value: open.agent.effort ?? 'The model’s own' },
                { label: 'State', value: open.done ? 'Done' : 'To do' },
              ]}
            />
            {open.startAt === null ? (
              <Text muted>Starts when you start it.</Text>
            ) : (
              <Text>
                Starts <RelativeTime at={open.startAt} />
              </Text>
            )}
            <Row justify="end">
              <Button variant="ghost" disabled={open.done} onPress={() => markDone(open.id)}>
                Mark done
              </Button>
            </Row>
          </Stack>
        ) : null}
      </Drawer>
    </Stack>
  )
}
