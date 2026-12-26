import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import {
  STUDIO_MAX_UPLOAD_BYTES,
  STUDIO_MAX_UPLOADS_PER_SEND,
  STUDIO_UPLOAD_CHUNK_BYTES,
} from '../../../packages/studio-protocol/src/public'
import { createStudioUploads, type StudioUploads } from './studio-uploads'
import { pngHeader } from '../../../tests/image-headers'

// The pictures a client stages ahead of a send: its own, counted against the
// connection that staged them, given back on discard, and let go of on a
// timer, or once a receipt answers for the send that spent them.

const open: StudioUploads[] = []
afterEach(() => {
  for (const uploads of open.splice(0)) uploads.close()
  vi.useRealTimers()
})

function staged(options: Parameters<typeof createStudioUploads>[0] = {}) {
  const uploads = createStudioUploads(options)
  open.push(uploads)
  return uploads
}

const one = { client: 'owner', connection: 'w1' }
const png = (byteLength = 3) => ({ mediaType: 'image/png', byteLength })

function finished(uploads: StudioUploads, holder = one): string {
  const begun = uploads.begin(holder, png())
  assert.ok(begun.ok)
  assert.ok(uploads.append(holder, { uploadId: begun.uploadId, offset: 0, dataBase64: 'AAAA' }).ok)
  return begun.uploadId
}

test("each window has its own budget: one that has staged all it may does not hold up another's", () => {
  const uploads = staged()
  for (let index = 0; index < STUDIO_MAX_UPLOADS_PER_SEND * 2; index++) assert.ok(uploads.begin(one, png()).ok)
  const full = uploads.begin(one, png())
  assert.equal(!full.ok && full.code, 'busy')
  assert.ok(uploads.begin({ client: 'owner', connection: 'w2' }, png()).ok, 'another window of the same Studio')
  const big = staged()
  for (let index = 0; index < STUDIO_MAX_UPLOADS_PER_SEND; index++)
    assert.ok(big.begin(one, png(STUDIO_MAX_UPLOAD_BYTES)).ok)
  const over = big.begin(one, png(1))
  assert.equal(!over.ok && over.code, 'too_large')
  assert.ok(big.begin({ client: 'owner', connection: 'w2' }, png(1)).ok)
})

test('a discarded upload is gone; one already sent, or another client’s, is passed over', () => {
  const uploads = staged()
  const kept = finished(uploads)
  const dropped = finished(uploads)
  const theirs = finished(uploads, { client: 'app-1', connection: 'c1' })
  assert.ok(uploads.spend('owner', [kept], 'owner:c1').ok)
  assert.deepEqual(uploads.discard('owner', [kept, dropped, theirs, 'no-such-upload']), { discarded: 1 })
  assert.equal(uploads.size(), 2)
  const gone = uploads.spend('owner', [dropped], 'owner:c2')
  assert.equal(!gone.ok && gone.code, 'not_found')
})

test('unfinished uploads expire on a timer, and a closed window’s wait only a minute for its reconnect', () => {
  vi.useFakeTimers()
  const uploads = staged({ now: () => Date.now(), sweepEveryMs: 1_000 })
  const begun = (connection: string) => {
    const upload = uploads.begin({ client: 'owner', connection }, png(6))
    assert.ok(upload.ok)
    return upload.uploadId
  }
  begun('w1')
  const orphan = begun('w2')
  const adopted = begun('w3')
  uploads.release('w2')
  uploads.release('w3')
  // The reconnect takes up one of its old connection's uploads.
  assert.ok(
    uploads.append({ client: 'owner', connection: 'w4' }, { uploadId: adopted, offset: 0, dataBase64: 'AAAA' }).ok,
  )
  vi.advanceTimersByTime(62_000)
  assert.equal(uploads.size(), 2, 'the orphan went, with no upload arriving to trigger a sweep')
  const lost = uploads.spend('owner', [orphan], 'owner:c1')
  assert.equal(!lost.ok && lost.code, 'not_found')
  vi.advanceTimersByTime(10 * 60_000)
  assert.equal(uploads.size(), 0, 'nothing unfinished outlives ten minutes')
})

test('a finished picture waits an hour for its message, across a dropped connection, and a recording does not', () => {
  vi.useFakeTimers()
  const uploads = staged({ now: () => Date.now(), sweepEveryMs: 1_000 })
  const phone = { client: 'phone', connection: 'p1' }
  const picture = finished(uploads, phone)
  const late = finished(uploads, phone)
  const audio = uploads.begin(phone, { ...png(), purpose: 'audio' })
  assert.ok(audio.ok)
  assert.ok(uploads.append(phone, { uploadId: audio.uploadId, offset: 0, dataBase64: 'AAAA' }).ok)
  uploads.release('p1')
  vi.advanceTimersByTime(50 * 60_000)
  assert.equal(uploads.size(), 2)
  assert.ok(uploads.spend('phone', [picture], 'phone:c1').ok)
  vi.advanceTimersByTime(11 * 60_000)
  const gone = uploads.spend('phone', [late], 'phone:c2')
  assert.equal(!gone.ok && gone.code, 'not_found')
})

test('what waits with no connection is bounded for each client, the oldest going first', () => {
  let at = 1
  const uploads = staged({ now: () => at })
  const whole = Buffer.alloc(STUDIO_UPLOAD_CHUNK_BYTES)
  const stage = (connection: string, client = 'phone') => {
    at++
    const holder = { client, connection }
    const begun = uploads.begin(holder, png(STUDIO_MAX_UPLOAD_BYTES))
    assert.ok(begun.ok)
    for (let offset = 0; offset < STUDIO_MAX_UPLOAD_BYTES; offset += whole.length)
      assert.ok(
        uploads.append(holder, {
          uploadId: begun.uploadId,
          offset,
          dataBase64: whole.subarray(0, Math.min(whole.length, STUDIO_MAX_UPLOAD_BYTES - offset)).toString('base64'),
        }).ok,
      )
    return begun.uploadId
  }
  const first = stage('p0')
  const theirs = stage('t1', 'tablet')
  uploads.release('p0')
  uploads.release('t1')
  const later = Array.from({ length: STUDIO_MAX_UPLOADS_PER_SEND }, () => stage('p1'))
  uploads.release('p1')
  assert.deepEqual(uploads.discard('phone', [first]), { discarded: 0 })
  assert.deepEqual(uploads.discard('phone', later), { discarded: STUDIO_MAX_UPLOADS_PER_SEND })
  assert.deepEqual(uploads.discard('tablet', [theirs]), { discarded: 1 })
})

test('a picture whose connection closed during a send that did not run is bounded with the others', () => {
  let at = 1
  const uploads = staged({ now: () => at })
  const whole = Buffer.alloc(STUDIO_UPLOAD_CHUNK_BYTES)
  const ids = Array.from({ length: STUDIO_MAX_UPLOADS_PER_SEND + 1 }, (_, index) => {
    at++
    const holder = { client: 'phone', connection: `p${index}` }
    const begun = uploads.begin(holder, png(STUDIO_MAX_UPLOAD_BYTES))
    assert.ok(begun.ok)
    for (let offset = 0; offset < STUDIO_MAX_UPLOAD_BYTES; offset += whole.length)
      uploads.append(holder, {
        uploadId: begun.uploadId,
        offset,
        dataBase64: whole.subarray(0, Math.min(whole.length, STUDIO_MAX_UPLOAD_BYTES - offset)).toString('base64'),
      })
    assert.ok(uploads.spend('phone', [begun.uploadId], `phone:c${index}`, 'picture').ok)
    uploads.release(holder.connection)
    return begun.uploadId
  })
  for (const [index] of ids.entries()) {
    at++
    uploads.settle('phone', `phone:c${index}`, false)
  }
  assert.deepEqual(uploads.discard('phone', ids), { discarded: STUDIO_MAX_UPLOADS_PER_SEND })
})

test('a recorded send lets its bytes go but keeps that they were sent; an unrecorded one hands them back', () => {
  const uploads = staged()
  const picture = finished(uploads)
  assert.ok(uploads.spend('owner', [picture], 'owner:c1').ok)
  uploads.settle('owner', 'owner:c1', false)
  // Nothing ran, so a retry under another id may carry them.
  const retried = uploads.spend('owner', [picture], 'owner:c2')
  assert.ok(retried.ok)
  assert.equal(retried.pictures[0].bytes.length, 3)
  uploads.settle('owner', 'owner:c2', true)
  const again = uploads.spend('owner', [picture], 'owner:c3')
  assert.equal(!again.ok && again.message, 'A picture in this message was already sent with another one.')
  assert.equal(uploads.size(), 1)
})

test('a file’s bytes are spent only by a file write, and a picture only by a send', () => {
  const uploads = staged()
  const file = uploads.begin(one, { mediaType: 'application/json', byteLength: 3, purpose: 'file' })
  assert.ok(file.ok)
  assert.ok(uploads.append(one, { uploadId: file.uploadId, offset: 0, dataBase64: 'AAAA' }).ok)
  const asPicture = uploads.spend('owner', [file.uploadId], 'send-1')
  assert.equal(!asPicture.ok && asPicture.code, 'invalid_params')
  assert.ok(uploads.spend('owner', [file.uploadId], 'write-1', 'file').ok)
  const picture = finished(uploads)
  const asFile = uploads.spend('owner', [picture], 'write-2', 'file')
  assert.equal(!asFile.ok && asFile.code, 'invalid_params')
})

test('a picture whose header declares more than 100 megapixels is not sent', () => {
  const uploads = staged()
  const stage = (bytes: Uint8Array): string => {
    const begun = uploads.begin(one, png(bytes.byteLength))
    assert.ok(begun.ok)
    const dataBase64 = Buffer.from(bytes).toString('base64')
    assert.ok(uploads.append(one, { uploadId: begun.uploadId, offset: 0, dataBase64 }).ok)
    return begun.uploadId
  }
  const refused = uploads.spend('owner', [stage(pngHeader(100_000, 100_000))], 'owner:c1')
  assert.equal(!refused.ok && refused.code, 'invalid_params')
  assert.ok(uploads.spend('owner', [stage(pngHeader(4032, 3024))], 'owner:c2').ok)
})
