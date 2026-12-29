import { expect, test } from 'vitest'

import { SENT_PICTURE, thumbnailSize } from './thumbnail-size'

test('a screenshot is drawn whole, in its own proportions', () => {
  expect(thumbnailSize({ width: 1920, height: 1080 }, SENT_PICTURE)).toEqual({ width: 240, height: 135 })
  expect(thumbnailSize({ width: 1000, height: 1000 }, SENT_PICTURE)).toEqual({ width: 160, height: 160 })
  expect(thumbnailSize({ width: 1170, height: 2532 }, SENT_PICTURE)).toEqual({ width: 74, height: 160 })
})

test('a small picture is not blown up, and a thin or tiny one keeps a side that can be pressed', () => {
  expect(thumbnailSize({ width: 120, height: 90 }, SENT_PICTURE)).toEqual({ width: 120, height: 90 })
  expect(thumbnailSize({ width: 16, height: 16 }, SENT_PICTURE)).toEqual({ width: 64, height: 64 })
  expect(thumbnailSize({ width: 300, height: 9000 }, SENT_PICTURE)).toEqual({ width: 64, height: 160 })
})

test('a picture whose size is not known holds the whole box', () => {
  expect(thumbnailSize(null, SENT_PICTURE)).toEqual({ width: 240, height: 160 })
  expect(thumbnailSize({ width: 0, height: 0 }, SENT_PICTURE)).toEqual({ width: 240, height: 160 })
})
