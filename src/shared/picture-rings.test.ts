import { expect, test } from 'vitest'
import { drawRings, placeRings, type RingCanvas } from './picture-rings'

const at = (x: number, y: number, label?: string) => ({ spot: { x, y }, ...(label ? { label } : {}) })

test('a ring is centred on its spot and grows with the picture', () => {
  const [small] = placeRings({ width: 400, height: 300 }, [at(25, 50)])
  const [large] = placeRings({ width: 1200, height: 900 }, [at(25, 50)])
  expect([small!.x, small!.y]).toEqual([100, 150])
  expect([large!.x, large!.y]).toEqual([300, 450])
  expect(large!.radius).toBeGreaterThan(small!.radius * 2)
  expect(small!.badge).toBeUndefined()
})

test('a ring never covers most of a narrow picture, nor vanishes on a small one', () => {
  expect(placeRings({ width: 1500, height: 40 }, [at(50, 50)])[0]!.radius).toBeLessThanOrEqual(12)
  expect(placeRings({ width: 120, height: 90 }, [at(50, 50)])[0]!.radius).toBeGreaterThanOrEqual(12)
})

test('a number stays wholly on the picture, whichever edge its ring is at', () => {
  const size = { width: 800, height: 600 }
  const edges = [0, 50, 100].flatMap((x) => [0, 50, 100].map((y) => at(x, y, '7')))
  for (const { badge } of placeRings(size, edges)) {
    expect(badge!.x - badge!.radius).toBeGreaterThanOrEqual(0)
    expect(badge!.y - badge!.radius).toBeGreaterThanOrEqual(0)
    expect(badge!.x + badge!.radius).toBeLessThanOrEqual(size.width)
    expect(badge!.y + badge!.radius).toBeLessThanOrEqual(size.height)
  }
})

test('the rings are drawn at their spots, with their numbers', () => {
  const arcs: number[][] = []
  const words: string[] = []
  const canvas = {
    beginPath() {},
    arc: (x: number, y: number) => void arcs.push([x, y]),
    fill() {},
    stroke() {},
    fillText: (text: string) => void words.push(text),
  } as unknown as RingCanvas
  drawRings(canvas, { width: 200, height: 100 }, [at(10, 20, '1'), at(90, 80, '3')])
  expect(arcs.slice(0, 2)).toEqual([
    [20, 20],
    [180, 80],
  ])
  expect(words).toEqual(['1', '3'])
})
