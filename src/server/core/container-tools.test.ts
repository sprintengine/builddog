import { expect, test } from 'vitest'

import { createContainerTools } from './container-tools'

const [places] = createContainerTools({
  places: async () => [
    { place: { kind: 'local' }, name: 'this Mac', ready: true, words: 'Docker is running.', imageReady: false },
  ],
})

test('container.places answers the places the shell lists', async () => {
  const result = await places!.handler({}, undefined)
  expect(result.isError).toBeUndefined()
  expect((result.structuredContent as { places: unknown[] }).places).toHaveLength(1)
})

test('container.places says so where this computer makes no containers, or the shell could not be asked', async () => {
  const [off] = createContainerTools({})
  expect(((await off!.handler({}, undefined)).structuredContent as { error: { code: string } }).error.code).toBe(
    'unavailable',
  )
  const [failing] = createContainerTools({ places: () => Promise.reject(new Error('timed out')) })
  const failed = await failing!.handler({}, undefined)
  expect(failed.isError).toBe(true)
  expect(JSON.stringify(failed.structuredContent)).toMatch(/timed out/u)
})
