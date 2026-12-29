import { expect, test } from 'vitest'

import { gifHeader, jpegHeader, pngHeader, webpVp8xHeader } from '../../../../../../tests/image-headers'
import { base64Dimensions } from './pictureSize'

const base64 = (...parts: Uint8Array[]) => Buffer.concat(parts).toString('base64')

test('the size of a picture is read from its header', () => {
  const size = { width: 1920, height: 1080 }
  for (const header of [pngHeader, jpegHeader, gifHeader, webpVp8xHeader])
    expect(base64Dimensions(base64(header(1920, 1080), new Uint8Array(500_000))), header.name).toEqual(size)
})

test("a photo's size is found behind its camera's notes", () => {
  const jpeg = jpegHeader(4032, 3024)
  const notes = new Uint8Array(60_000)
  notes.set([0xff, 0xe1, (60_000 - 2) >> 8, (60_000 - 2) & 0xff])
  expect(base64Dimensions(base64(jpeg.subarray(0, 2), notes, jpeg.subarray(2)))).toEqual({ width: 4032, height: 3024 })
})

test('bytes that are no picture have no size', () => {
  expect(base64Dimensions('Zm9v')).toBeNull()
  expect(base64Dimensions('not base64!')).toBeNull()
  expect(base64Dimensions('')).toBeNull()
})
