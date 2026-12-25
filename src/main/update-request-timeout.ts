import { EventEmitter } from 'node:events'
import type { AppUpdater } from 'electron-updater'
import { copy } from '../shared/copy'

/** What electron-updater asks of its executor for every request it sends: call back when the server goes quiet. */
type TimeOutHandler = (request: EventEmitter & { abort(): void }, callback: (error: Error) => void, ms: number) => void

/**
 * Makes electron-updater give up on a server that has gone quiet.
 *
 * Its own limit (a minute without a byte) is set on the request's socket, once
 * the request says `socket`. A request sent through Electron never does, so the
 * limit was never set: a check or a download whose connection died without a
 * word waited until the app was restarted, and every later check and Download
 * was answered by that one. This keeps the same limit by the bytes that
 * arrive. A request that runs into it fails as any other failed request does,
 * so a partial download falls back to a full one, and a full one can be
 * tried again.
 */
export function timeOutQuietRequests(autoUpdater: AppUpdater): void {
  const executor = (autoUpdater as unknown as { httpExecutor?: { addTimeOutHandler: TimeOutHandler } }).httpExecutor
  if (!executor) return
  executor.addTimeOutHandler = (request, callback, ms) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let over = false
    const heard = () => {
      if (over) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        done()
        // First, so this is the reason given rather than the abort it causes.
        callback(new Error(copy.main.updateService.updateServerStoppedAnswering))
        request.abort()
      }, ms)
    }
    const done = () => {
      over = true
      clearTimeout(timer)
    }
    heard()
    // Not `close`: Electron's request says that once it is sent, before any answer.
    for (const end of ['error', 'abort']) request.once(end, done)
    request.on('response', (response: EventEmitter) => {
      heard()
      response.on('data', heard)
      for (const end of ['end', 'error', 'aborted']) response.once(end, done)
    })
  }
}
