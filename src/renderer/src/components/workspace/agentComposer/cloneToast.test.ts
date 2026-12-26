import { afterEach, expect, test, vi } from 'vitest'

import type { CloneProgress, RepositoryCloneResult } from '../../../../../shared/electron-api'
import type { ProjectSources } from '../../../studio/projectSources'
import { useToastStore } from '../../../store/toastStore'
import { followCloneInToast, type RunningClone } from './cloneToast'

const toasts = () => useToastStore.getState().toasts
const press = (label: string) =>
  toasts()
    .flatMap((toast) => toast.actions ?? [])
    .find((action) => action.label === label)!
    .run()

afterEach(() => useToastStore.setState({ toasts: [] }))

function clone(id: string, again: () => RunningClone = () => clone('next').run) {
  let end!: (result: RepositoryCloneResult) => void
  let tell: (progress: CloneProgress) => void = () => {}
  const cancelClone = vi.fn(async () => {})
  const openExisting = vi.fn()
  const sources = {
    cancelClone,
    onCloneProgress: (listener: (progress: CloneProgress) => void) => {
      tell = listener
      return () => {
        tell = () => {}
      }
    },
  } as unknown as ProjectSources
  const run: RunningClone = {
    id,
    name: 'parser-kit',
    sources,
    ended: new Promise((resolve) => (end = resolve)),
    again,
    openExisting,
  }
  return { run, end, cancelClone, openExisting, progress: (progress: CloneProgress) => tell(progress) }
}

test('a clone whose menu closed says how far it is, and can be cancelled', () => {
  const { run, cancelClone, progress } = clone('a')
  followCloneInToast(run)
  expect(toasts()[0]).toMatchObject({ title: 'Cloning parser-kit', autoDismissMs: false })
  progress({ cloneId: 'a', stage: 'receiving', percent: 50, detail: '12 MiB' } as CloneProgress)
  expect(toasts()[0]?.description).toContain('40%')
  progress({ cloneId: 'other', stage: 'receiving', percent: 100, detail: null } as CloneProgress)
  expect(toasts()[0]?.description).toContain('40%')
  press('Cancel')
  expect(cancelClone).toHaveBeenCalledWith('a')
})

test('a failure says why, and Try again starts the same clone afresh', async () => {
  const next = clone('b')
  const { run, end } = clone('a', () => next.run)
  followCloneInToast(run)
  end({ ok: false, message: 'Couldn’t reach example.com. Check your connection.' })
  await vi.waitFor(() => expect(toasts()[0]?.title).toBe('Couldn’t clone parser-kit'))
  expect(toasts()[0]?.description).toBe('Couldn’t reach example.com. Check your connection.')
  press('Try again')
  expect(toasts().map((toast) => toast.id)).toEqual(['clone:b'])
})

test('a folder that is there already is offered to open; a cancel is no news', async () => {
  const there = clone('a')
  followCloneInToast(there.run)
  there.end({ ok: false, message: 'It is there already.', existingPath: '/Users/dev/parser-kit' })
  await vi.waitFor(() => expect(toasts()[0]?.tone).toBe('error'))
  press('Open it')
  expect(there.openExisting).toHaveBeenCalledWith('/Users/dev/parser-kit')
  const stopped = clone('c')
  followCloneInToast(stopped.run)
  stopped.end({ ok: false, message: 'Cancelled', reason: 'cancelled' })
  await vi.waitFor(() => expect(toasts()).toEqual([]))
})
