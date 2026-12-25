// The usage scan's worker thread. The usage service starts it with
// `new Worker(<main build>/usage-scan-worker.js)` for one scan at a time, or
// with several at once that each take a part of a first read of everything;
// all file reading and JSON parsing happens here, off the process's main
// thread, so gigabytes of session logs never stall the app.

import { parentPort } from 'node:worker_threads'

import { errorMessage } from '../../shared/errors'
import { runUsageScan, type UsageCacheEntry, type UsageScanRoots } from './usage-scan'

export type UsageScanWorkerRequest = {
  roots: UsageScanRoots
  previous: Record<string, string>
  part?: { index: number; count: number }
  known?: Record<string, UsageCacheEntry>
}

parentPort?.on('message', ({ roots, previous, part, known }: UsageScanWorkerRequest) => {
  const port = parentPort!
  void runUsageScan(roots, previous, { onEntry: (entry) => port.postMessage({ type: 'entry', entry }), part, known })
    .then((result) => port.postMessage({ type: 'done', result }))
    .catch((error: unknown) => port.postMessage({ type: 'error', message: errorMessage(error) }))
})
