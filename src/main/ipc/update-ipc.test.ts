import { beforeEach, expect, test, vi } from 'vitest'

const asked = vi.hoisted(() => [] as string[][])
vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: () => null } }))
vi.mock('../quit-confirmation-electron', () => ({
  askToLoseUnsavedFiles: async (_win: unknown, files: string[]) => {
    asked.push([...files])
    return true
  },
}))
const files = vi.hoisted(() => ({ now: [] as string[] }))
vi.mock('../unsaved-files', () => ({ unsavedFiles: () => files.now }))

const { registerUpdateIpc } = await import('./update-ipc')

beforeEach(() => {
  asked.length = 0
})

test('restart to update asks again only about files edited while it waited', async () => {
  const handlers = new Map<string, (event: unknown) => Promise<unknown>>()
  let edited: string[] = []
  registerUpdateIpc(
    { handle: (channel: string, handler: never) => void handlers.set(channel, handler) } as never,
    {
      updateService: {
        quitAndInstall: async (mayLeave: () => boolean | Promise<boolean>) => {
          files.now = [...files.now, ...edited]
          return { ok: await mayLeave() }
        },
      },
    } as never,
  )
  const restart = () => handlers.get('update:quit-and-install')!({ sender: { isDestroyed: () => false } })
  files.now = ['a.ts']
  expect(await restart()).toEqual({ ok: true })
  expect(asked).toEqual([['a.ts']])
  edited = ['b.ts']
  await restart()
  expect(asked.slice(1)).toEqual([['a.ts'], ['a.ts', 'b.ts']])
})
