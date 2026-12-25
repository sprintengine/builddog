import { afterEach, expect, test, vi } from 'vitest'

import { closeEnvironmentStudios, configureEnvironmentStudio } from './environmentStudio'
import { OWN_DESKTOP, setDesktopTakesPart } from './homeMachine'

const api = {} as object
;(globalThis as { window?: unknown }).window = { api }
afterEach(() => {
  vi.useRealTimers()
  closeEnvironmentStudios(api as never)
})

test("this desktop's own refusal says who did not answer", async () => {
  vi.useFakeTimers()
  configureEnvironmentStudio(api, { connect: () => new Promise(() => undefined) })
  const refused = expect(setDesktopTakesPart(OWN_DESKTOP, false)).rejects.toThrow(/^BuildDog didn’t respond in time/u)
  await vi.advanceTimersByTimeAsync(16_000)
  await refused
})
