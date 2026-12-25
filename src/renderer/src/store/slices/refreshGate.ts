type RefreshOptions = { background?: boolean }

/**
 * One refresh at a time (rapid window focus changes, startup and focus racing).
 * A caller rides the run in flight when that run does at least what it asked
 * for. A foreground run sets loading and surfaces its errors, which serves a
 * background caller too; a background run does neither, so a foreground caller
 * waits for it to settle and then gets a run of its own.
 */
export function refreshGate<Options extends RefreshOptions>(
  run: (options: Options) => Promise<void>,
): (options: Options) => Promise<void> {
  let inFlight: { promise: Promise<void>; background: boolean } | null = null
  return (options) => {
    const background = options.background ?? false
    const current = inFlight
    if (current && (background || !current.background)) return current.promise
    const promise = (current ? current.promise.then(() => run(options)) : run(options)).finally(() => {
      if (inFlight?.promise === promise) inFlight = null
    })
    inFlight = { promise, background }
    return promise
  }
}
