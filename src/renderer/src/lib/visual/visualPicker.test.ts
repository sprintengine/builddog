// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'

import { pickInFrame } from './visualPicker'

/** A frame of 200 by 100, 40 in from the document's left edge and 300 down it. */
function frame() {
  const element = document.createElement('iframe')
  element.title = 'Sales'
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 320, 200, 100))
  return element
}
const page = { left: 10, top: 20 }
const part = (rect: { x: number; y: number; width: number; height: number }) => ({
  selector: '#pay',
  tagName: 'button',
  text: 'Pay',
  attributes: {},
  outerHtml: '<button>',
  rect,
})

test('a visual is asked about the point in its own frame, and its answer is placed in the document', async () => {
  const picker = vi.fn(async () => part({ x: 10, y: 5, width: 50, height: 20 }))
  const pick = await pickInFrame(frame(), 2, picker, { x: 70, y: 330 }, page)
  expect(picker).toHaveBeenCalledExactlyOnceWith(20, 10)
  expect(pick).toMatchObject({ selector: 'visual:nth-of-type(2) #pay', text: 'Pay' })
  expect(pick.rect).toEqual({ x: 50, y: 305, width: 50, height: 20 })
})

test('a box that a visual makes up stays in its own frame', async () => {
  const wide = await pickInFrame(
    frame(),
    1,
    async () => part({ x: -999, y: -999, width: 9e9, height: 9e9 }),
    point,
    page,
  )
  expect(wide.rect).toEqual({ x: 40, y: 300, width: 200, height: 100 })
  const far = await pickInFrame(frame(), 1, async () => part({ x: 9e9, y: 9e9, width: 5, height: 5 }), point, page)
  expect(far.rect).toEqual({ x: 240, y: 400, width: 0, height: 0 })
})

test('a visual that says nothing is named itself, with its place in the document', async () => {
  const pick = await pickInFrame(frame(), 3, async () => null, point, page)
  expect(pick).toEqual({
    selector: 'visual:nth-of-type(3)',
    tagName: 'visual',
    text: '',
    attributes: { title: 'Sales' },
    outerHtml: '',
    rect: { x: 40, y: 300, width: 200, height: 100 },
  })
})

const point = { x: 60, y: 330 }
