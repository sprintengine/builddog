import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { ComposerRemoveBadge } from './ComposerRemoveBadge'

test('the cross hangs outside the picture’s corner, so that its wide target leaves the middle to open it', () => {
  const html = renderToStaticMarkup(<ComposerRemoveBadge label="Remove shot.png" onRemove={() => undefined} />)
  expect(html).toMatch(/^<span class="absolute -right-1\.5 -top-1\.5">/)
  expect(html).toContain('aria-label="Remove shot.png"')
})
