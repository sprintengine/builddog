import type { ComponentProps } from 'react'
import { TourCallout } from '@renderer/components/ui/TourCallout'
import { TourReadyCard, TourStepList } from '@renderer/components/ui/TourStepList'
import { TourProgress, TourStrip } from '@renderer/components/ui/TourStrip'
import { LONG, LONG_PATH, noop, within, type Specimen } from '../specimen'

const callout = (props: Partial<ComponentProps<typeof TourCallout>>) =>
  within(520, () => (
    <TourCallout
      index={1}
      count={5}
      title="The queue is shared now"
      kind="explain"
      body="Both schedulers put their work in one place."
      location="src/queue.ts:12"
      status="ok"
      excerpt={[]}
      visible
      onPrev={noop}
      onNext={noop}
      ask={{ kind: 'idle' }}
      onAsk={noop}
      onCancelQueued={noop}
      onAskNewAgent={noop}
      {...props}
    />
  ))

const strip = (props: Partial<ComponentProps<typeof TourStrip>>) => () => (
  <TourStrip
    title="How the retries work"
    index={1}
    count={5}
    onStep={noop}
    playing={false}
    onTogglePlay={noop}
    follow
    onFollowChange={noop}
    listOpen={false}
    onToggleList={noop}
    onClose={noop}
    pointer={null}
    progress={['visited', 'current', 'moved', 'gone', 'ahead']}
    {...props}
  />
)

/** The card lies over the diff that it is about, so it needs one's room. */
const ready = (props: Partial<ComponentProps<typeof TourReadyCard>>) =>
  within(420, () => (
    <div style={{ height: 260 }}>
      <TourReadyCard
        title="How the retries work"
        stepCount={5}
        fileCount={3}
        authorName="Claude"
        resumeAt={null}
        onStart={noop}
        onDismiss={noop}
        {...props}
      />
    </div>
  ))

const steps = [
  { id: 'a', title: 'The queue is shared now', file: 'queue.ts', status: 'ok', visited: true, kind: 'explain' },
  { id: 'b', title: LONG, file: LONG_PATH, status: 'moved', visited: false, kind: 'context' },
  { id: 'c', title: 'The old table', file: 'table.sql', status: 'gone', visited: false, kind: 'caveat' },
] as const

export const specimens: Specimen[] = [
  {
    name: 'TourStrip',
    covers: ['TourStrip', 'TourProgress'],
    cells: {
      default: within(720, strip({})),
      playing: within(720, strip({ playing: true, listOpen: true, follow: false })),
      'agent is elsewhere': within(720, strip({ pointer: { index: 3, onGo: noop } })),
      'narrow place': within(360, strip({ title: LONG })),
      progress: () => <TourProgress marks={['visited', 'current', 'moved', 'gone', 'ahead']} />,
    },
  },
  {
    name: 'TourCallout',
    covers: ['TourCallout'],
    cells: {
      default: callout({}),
      caveat: callout({ kind: 'caveat', variant: 'card' }),
      moved: callout({ status: 'moved' }),
      gone: callout({ status: 'gone', excerpt: ['-drop table retries', '-drop table schedule'] }),
      queued: callout({ ask: { kind: 'queued', askId: 'a' } }),
      answering: callout({ ask: { kind: 'answering', agentName: 'Claude' } }),
      answered: callout({ ask: { kind: 'answered', agentName: 'Claude' } }),
      'author gone': callout({ ask: { kind: 'author-gone' } }),
      failed: callout({ ask: { kind: 'failed', message: 'Couldn’t reach the agent.' } }),
      'long text': callout({ title: LONG, body: `${LONG}. ${LONG}.`, location: LONG_PATH }),
    },
  },
  {
    name: 'TourStepList',
    covers: ['TourStepList', 'TourReadyCard'],
    cells: {
      list: within(280, () => <TourStepList steps={steps} current={0} onSelect={noop} />),
      ready: ready({ overview: 'Start with the queue.' }),
      'part way': ready({ title: LONG, authorName: null, resumeAt: 2 }),
      closed: ready({ resumeAt: 2, closed: true }),
    },
  },
]
