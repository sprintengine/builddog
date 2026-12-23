// One `followSteps`: the frames of a chat's log turned into frames of steps.
//
// A cursor names a place in the log, and the items at that place are worked out
// again rather than remembered: the follow always joins with the newest page,
// and a caller that comes back with a cursor is sent what that page holds now
// and did not hold then. A cursor that the page cannot vouch for (another log,
// or further back than the page) gets a snapshot, as `follow` gives.
//
// Words stream in token by token, so the changes of a moment go out as one
// frame (`FLUSH_MS`).

import type { ConversationEvent, ConversationSessionFrame } from '../../shared/conversation-runtime'
import type {
  ActivityFollowStepsOptions,
  ActivityStepItems,
  ActivityStepsFrame,
} from '../../shared/modules/activity-service'
import { redactEvent } from '../companion-agent-service'
import { activityStepsPage, createActivityStepsReader } from './module-activity-steps'

const FLUSH_MS = 250
const DEFAULT_TURNS = 10
const LISTS = ['turns', 'messages', 'steps', 'lanes'] as const

export function createActivityStepsStream(
  options: ActivityFollowStepsOptions,
  onFrame: (frame: ActivityStepsFrame) => void,
): { receive(frame: ConversationSessionFrame): void; close(): void } {
  const reader = createActivityStepsReader()
  const turnLimit = options.turnLimit ?? DEFAULT_TURNS
  let events: ConversationEvent[] = []
  let earlier: { hasMore: boolean; beforeCursor: number | null } = { hasMore: false, beforeCursor: null }
  let generation: string | undefined
  let shown: ActivityStepItems = { turns: [], messages: [], steps: [], lanes: [] }
  let head = 0
  let joined = false
  let closed = false
  let timer: ReturnType<typeof setTimeout> | null = null

  function send(frame: ActivityStepsFrame): void {
    if (closed) return
    try {
      onFrame(frame)
    } catch {
      // An extension's callback throwing is its own problem; the stream goes on.
    }
  }
  const fence = () => send({ type: 'synchronized', seq: head, ...(generation === undefined ? {} : { generation }) })

  function snapshot(reset: boolean): void {
    const page = activityStepsPage(reader, { events, ...earlier })
    shown = page
    send({
      type: 'snapshot',
      page,
      ...(reset ? { reset: true } : {}),
      ...(generation === undefined ? {} : { generation }),
    })
  }

  function join(): void {
    joined = true
    const { afterSeq } = options
    const first = events[0]?.seq
    const vouched =
      afterSeq !== undefined &&
      options.generation !== undefined &&
      options.generation === generation &&
      afterSeq <= head &&
      (!earlier.hasMore || (first !== undefined && first <= afterSeq + 1))
    if (!vouched) snapshot(afterSeq !== undefined)
    else {
      const then = createActivityStepsReader().read(events.filter((event) => (event.seq ?? 0) <= afterSeq))
      shown = reader.read(events)
      const changed = changesBetween(then, shown)
      // A lane from an earlier page is only partly here, and the caller may
      // hold the whole of it.
      if (!changed || changed.lanes.some((lane) => lane.turnId === null)) snapshot(true)
      else if (holdsAny(changed)) send({ type: 'changed', seq: head, ...changed })
    }
    fence()
  }

  function flush(): void {
    if (timer) clearTimeout(timer)
    timer = null
    const now = reader.read(events)
    const changed = changesBetween(shown, now)
    const partLane = changed?.lanes.some(
      (lane) => lane.turnId === null && !shown.lanes.some((known) => known.id === lane.id && known.turnId === null),
    )
    if (!changed || partLane) {
      snapshot(true)
      fence()
    } else {
      shown = now
      if (holdsAny(changed)) send({ type: 'changed', seq: head, ...changed })
    }
    trim()
  }

  // A follow can stay open for as long as the app runs, so it lets go of the
  // turns that nothing will change any more.
  function trim(): void {
    if (shown.turns.some((turn) => turn.state === 'running') || shown.lanes.some((lane) => lane.state === 'running'))
      return
    const starts = events.flatMap((event, index) => (event.type === 'user_message' ? [index] : []))
    if (starts.length <= turnLimit * 2) return
    events = events.slice(starts.at(-turnLimit))
    earlier = { hasMore: true, beforeCursor: events[0]!.seq ?? null }
    shown = reader.read(events)
  }

  return {
    receive(frame) {
      if (closed) return
      if (frame.type === 'snapshot') {
        events = frame.page.events.map(redactEvent)
        earlier = { hasMore: frame.page.hasMore, beforeCursor: frame.page.beforeCursor }
      } else if (frame.type === 'event') {
        events.push(redactEvent(frame.event))
        head = frame.event.seq ?? head
        if (joined) timer ??= setTimeout(flush, FLUSH_MS)
      } else if (frame.type === 'synchronized') {
        head = frame.seq
        generation = frame.generation
        join()
      } else {
        if (timer) flush()
        send(frame)
      }
    },
    close() {
      closed = true
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}

/** The items that are new or not as they were; null when one is gone, which only a snapshot can say. */
function changesBetween(before: ActivityStepItems, now: ActivityStepItems): ActivityStepItems | null {
  const changed: ActivityStepItems = { turns: [], messages: [], steps: [], lanes: [] }
  for (const list of LISTS) {
    const known = new Map<string, object>(before[list].map((item) => [item.id, item]))
    const isNew = (item: { id: string }): boolean => {
      const old = known.get(item.id)
      known.delete(item.id)
      return old !== item && (!old || JSON.stringify(old) !== JSON.stringify(item))
    }
    ;(changed[list] as object[]) = now[list].filter(isNew)
    if (known.size > 0) return null
  }
  return changed
}

function holdsAny(items: ActivityStepItems): boolean {
  return LISTS.some((list) => items[list].length > 0)
}
