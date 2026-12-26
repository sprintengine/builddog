import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { Sparkline } from './Sparkline'

const heights = (values: number[], reach?: readonly [number, number]) =>
  /points="([^"]+)"/
    .exec(renderToStaticMarkup(<Sparkline values={values} reach={reach} width={100} height={100} />))![1]!
    .split(' ')
    .map((point) => Number(point.split(',')[1]))

test('a series fills the chart on its own scale', () => {
  expect(heights([16, 17, 16])).toEqual([100, 0, 100])
})

test('with a reach, a steady series is flat and a value past it still fits', () => {
  expect(heights([16, 17], [0, 100])).toEqual([84, 83])
  expect(heights([0, 200], [0, 100])).toEqual([100, 0])
})
