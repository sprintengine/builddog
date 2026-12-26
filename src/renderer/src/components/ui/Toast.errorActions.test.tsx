// @vitest-environment jsdom
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { Toast } from './Toast'

// Error toasts carry Copy error, may carry one fix and a Details section
// (owner ruling 2026-11-29); every other toast stays as its producer drew it.

test('an error toast offers Copy error beside its one fix, and folds the raw words under Details', () => {
  const html = renderToStaticMarkup(
    <Toast
      tone="error"
      title="Codex did not update"
      description="The update command stopped with an error."
      detail="npm ERR! code EACCES"
      actions={[{ id: 'settings', label: 'Settings', run: () => undefined }]}
      onDismiss={() => undefined}
    />,
  )
  expect(html).toContain('Copy error</span></button>')
  expect(html).toContain('Settings</span></button>')
  expect(html).toMatch(/<details[^>]*><summary[^>]*>.*Details<\/summary>/)
  expect(html).toContain('npm ERR! code EACCES')
})

test('a polite toast draws no Copy error', () => {
  const html = renderToStaticMarkup(<Toast tone="good" title="Chat exported" onDismiss={() => undefined} />)
  expect(html).not.toContain('Copy error')
})
