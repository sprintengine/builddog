import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { copy } from '../../../shared/copy'

// One extension's worker log: its own output and what Studio did with its
// process, one line each, under the logs folder. Kept to about a megabyte; the
// one before it is kept beside it as `.old.log`.
//
// A line is queued and written later, so that a slow disk never stalls the
// server's event loop. Each file has one writer, which appends the lines in
// the order that they were queued. Code that reads a log straight after
// writing to it, and the server as it shuts down, awaits `flushWorkerLogs()`.

const MAX_BYTES = 1024 * 1024
// The most text that may wait for a slow disk before lines are dropped. More
// than this would only be rotated out of the file again.
const MAX_QUEUED_BYTES = 1024 * 1024

export type WorkerLog = (line: string) => void

type Writer = {
  dir: string
  path: string
  oldPath: string
  queue: { text: string; size: number }[]
  queuedBytes: number
  dropped: number
  draining: Promise<void> | null
}

// The writer for each file that has lines on their way to it. A writer leaves
// this map once its queue is empty, and the next line reads the file's size again.
const writers = new Map<string, Writer>()

export function createWorkerLog(logDir: string, extensionId: string): WorkerLog {
  const safe = extensionId.replace(/[^A-Za-z0-9._-]/gu, '_')
  const path = join(logDir, `${safe}.log`)
  const oldPath = join(logDir, `${safe}.old.log`)
  return (line) => {
    let writer = writers.get(path)
    if (!writer) {
      writer = { dir: logDir, path, oldPath, queue: [], queuedBytes: 0, dropped: 0, draining: null }
      writers.set(path, writer)
    }
    enqueue(writer, `${new Date().toISOString()} ${line}\n`)
    writer.draining ??= drain(writer)
  }
}

/** Settles once every line queued so far, and any queued meanwhile, is written or has failed to be. */
export async function flushWorkerLogs(): Promise<void> {
  for (;;) {
    const pending = [...writers.values()].flatMap((writer) => (writer.draining ? [writer.draining] : []))
    if (pending.length === 0) return
    await Promise.all(pending)
  }
}

function enqueue(writer: Writer, text: string): void {
  const size = Buffer.byteLength(text)
  if (writer.queuedBytes + size > MAX_QUEUED_BYTES) {
    writer.dropped++
    return
  }
  noteDropped(writer)
  push(writer, text)
}

// Where lines were dropped, the log says how many.
function noteDropped(writer: Writer): void {
  if (writer.dropped === 0) return
  push(writer, `${new Date().toISOString()} [studio] ${copy.server.extensions.workerLogLinesDropped(writer.dropped)}\n`)
  writer.dropped = 0
}

function push(writer: Writer, text: string): void {
  const size = Buffer.byteLength(text)
  writer.queue.push({ text, size })
  writer.queuedBytes += size
}

// Never rejects: a log that cannot be written must not stop the worker, and
// the failure has nowhere else to go.
async function drain(writer: Writer): Promise<void> {
  let bytes = 0
  try {
    await mkdir(writer.dir, { recursive: true })
    bytes = (await stat(writer.path)).size
  } catch {
    // Not there yet, or a folder that cannot be made, which the append finds too.
  }
  while (writer.queue.length > 0) {
    if (bytes > 0 && bytes + writer.queue[0]!.size > MAX_BYTES) {
      try {
        await rename(writer.path, writer.oldPath)
      } catch {
        // Nothing to keep yet.
      }
      bytes = 0
    }
    // As many lines as the file still has room for go in one append.
    let count = 0
    let size = 0
    while (count < writer.queue.length) {
      const next = writer.queue[count]!.size
      if (count > 0 && bytes + size + next > MAX_BYTES) break
      size += next
      count++
    }
    const text = writer.queue
      .splice(0, count)
      .map((entry) => entry.text)
      .join('')
    writer.queuedBytes -= size
    try {
      await appendFile(writer.path, text)
      bytes += size
    } catch {
      // A log that cannot be written must not stop the worker.
    }
    // Caught up after a stall: the count is said before the writer goes.
    if (writer.queue.length === 0) noteDropped(writer)
  }
  writer.draining = null
  writers.delete(writer.path)
}
