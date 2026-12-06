// The clock that the clone's scenes play by, on the homepage and on the tour.
// A scene plays only while its card is on screen and the page is in view,
// and its clock stands still the rest of the time. With reduced motion, the
// scene shows its finished still, and it changes over at once when that
// setting changes.
//
// `play(pass, wait)` runs the scene's loop. Every wait inside it is
// `await wait(ms, pass)`, which throws once a later pass, or reduced motion,
// has taken over, so a stale pass stops at its next wait. `still()` draws the
// finished scene.

function scenePlayer(card, { play, still }) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const CANCEL = Symbol('cancel')
  let current = 0
  let onScreen = false
  let sleepers = []

  const active = () => onScreen && !document.hidden
  const wake = () => {
    if (!active()) return
    const woken = sleepers
    sleepers = []
    woken.forEach((resume) => resume())
  }
  new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting
    wake()
  }).observe(card)
  document.addEventListener('visibilitychange', wake)

  // Waits for `ms` of the time in which the scene can be seen.
  async function wait(ms, pass) {
    let left = ms
    while (left > 0) {
      if (pass !== current) throw CANCEL
      if (!active()) {
        await new Promise((resume) => sleepers.push(resume))
        continue
      }
      const at = performance.now()
      await new Promise((resume) => setTimeout(resume, Math.min(left, 120)))
      if (active()) left -= performance.now() - at
    }
    if (pass !== current) throw CANCEL
  }

  // A stale pass ends in CANCEL, which is not an error.
  const quietly = (promise) => promise.catch((error) => { if (error !== CANCEL) throw error })
  const start = () => { current += 1; quietly(play(current, wait)) }
  const stop = () => { current += 1; still() }

  motion.addEventListener('change', () => (motion.matches ? stop() : start()))
  if (motion.matches) still()
  else start()
}
