type PushedState<T> = {
  /** The first read; undefined where this window's shell has no such call. */
  read: () => Promise<T> | undefined
  /** Every later change; returns the unsubscribe. */
  subscribe: (take: (state: T) => void) => (() => void) | undefined
  take: (state: T) => void
}

/**
 * Keep a store on a state that is read once and then pushed. Returns the
 * unsubscribe. A push that lands before the read's answer is the newer of the
 * two, so that answer is dropped.
 */
export function followPushedState<T>({ read, subscribe, take }: PushedState<T>): () => void {
  let settled = false
  const unsubscribe = subscribe((state) => {
    settled = true
    take(state)
  })
  read()?.then(
    (state) => {
      if (!settled) take(state)
    },
    () => {},
  )
  return () => {
    settled = true
    unsubscribe?.()
  }
}

/** Run `follow` while at least one caller holds it. Each call returns that caller's release. */
export function sharedFollow<Source>(follow: (source: Source) => () => void): (source: Source) => () => void {
  let holders = 0
  let stop: (() => void) | null = null
  return (source) => {
    holders += 1
    if (holders === 1) stop = follow(source)
    let released = false
    return () => {
      if (released) return
      released = true
      holders -= 1
      if (holders > 0) return
      stop?.()
      stop = null
    }
  }
}
