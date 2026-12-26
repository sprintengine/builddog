// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import { ContainerSetupLines } from './ContainerSetupLines'

test('a container that failed says why in plain words, and can be tried again or left out', async () => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onRetry = vi.fn()
  const onWithoutContainer = vi.fn()
  await act(async () =>
    root.render(
      <ContainerSetupLines
        steps={['Getting the image']}
        failed="spawn docker ENOENT"
        onRetry={onRetry}
        onWithoutContainer={onWithoutContainer}
      />,
    ),
  )
  expect(host.textContent).not.toContain('ENOENT')
  const press = (label: string) =>
    act(async () => [...host.querySelectorAll('button')].find((each) => each.textContent === label)!.click())
  await press('Try again')
  expect(onRetry).toHaveBeenCalledOnce()
  await press('Start without a container')
  expect(onWithoutContainer).toHaveBeenCalledOnce()
  await act(async () => root.unmount())
})
