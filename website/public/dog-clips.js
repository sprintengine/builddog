// Moves a dog bot's face with the app's own clips. The face is a `.dg` in the
// page, whose moving parts are marked `data-p`. The hero and the phones use it.
import { $, calm } from './window.js'

// Copied from resources/brand/mascot/dog.json. Each part has its poses: how far
// through the clip one falls, and where the part is then.
const CLIPS = {
  'waiting-for-input': { ms: 700, rest: 4300, loop: true, glad: false, moves: {
    eyes: [[0, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.16, 'translate(0%, 0%) rotate(0deg) scaleY(0.12)'], [0.32, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [1, 'translate(0%, 0%) rotate(0deg) scaleY(1)']],
    earFront: [[0, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.45, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.72, 'translate(0%, 0%) rotate(9deg) scaleY(1)'], [1, 'translate(0%, 0%) rotate(0deg) scaleY(1)']],
  } },
  'working': { ms: 2100, rest: 0, loop: true, glad: false, moves: {
    head: [[0, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.08, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.24, 'translate(-5.19%, -2.45%) rotate(0deg) scaleY(1)'], [0.4, 'translate(-5.19%, -2.45%) rotate(0deg) scaleY(1)'], [0.56, 'translate(0.52%, 0.29%) rotate(0deg) scaleY(1)'], [0.72, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [1, 'translate(0%, 0%) rotate(0deg) scaleY(1)']],
    jaw: [[0, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.08, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.24, 'translate(3.9%, 8.66%) rotate(0deg) scaleY(1)'], [0.48, 'translate(3.9%, 8.66%) rotate(0deg) scaleY(1)'], [0.62, 'translate(-0.39%, -0.58%) rotate(0deg) scaleY(1)'], [0.78, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [1, 'translate(0%, 0%) rotate(0deg) scaleY(1)']],
    nose: [[0, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.08, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.24, 'translate(11.04%, -4.33%) rotate(0deg) scaleY(1)'], [0.56, 'translate(11.04%, -4.33%) rotate(0deg) scaleY(1)'], [0.7, 'translate(-0.78%, 0.29%) rotate(0deg) scaleY(1)'], [0.86, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [1, 'translate(0%, 0%) rotate(0deg) scaleY(1)']],
  } },
  'pet-reaction': { ms: 900, rest: 0, loop: false, glad: true, moves: {
    all: [[0, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [0.12, 'translate(0%, 0%) rotate(0deg) scaleY(0.9)'], [0.36, 'translate(0%, -10.82%) rotate(0deg) scaleY(1)'], [0.62, 'translate(0%, 0%) rotate(0deg) scaleY(1)'], [1, 'translate(0%, 0%) rotate(0deg) scaleY(1)']],
  } },
}

const playing = new Map()
// A face moves only while it is on the screen, and one that has left the page is forgotten.
const io = new IntersectionObserver((all) => { for (const { target: dg, isIntersecting: on } of all) if (dg.isConnected) { dg.dataset.on = on ? 1 : ''; playing.get(dg)?.forEach((a) => on ? a.play() : a.pause()) } else { io.unobserve(dg); playing.delete(dg) } })

/** Play a clip. One that rests between plays holds still for that long at its end, so that it is one animation. `then` runs after a clip that plays once. */
export function clip(dg, which, then) {
  const c = CLIPS[which]
  playing.get(dg)?.forEach((a) => a.cancel())
  dg.classList.toggle('is-glad', c.glad && !calm); dg.dataset.clip = which
  if (calm) return
  const all = c.ms + c.rest, list = []
  for (const [part, poses] of Object.entries(c.moves)) {
    const frames = poses.map(([at, transform]) => ({ offset: at * c.ms / all, transform, easing: 'ease-in-out' }))
    if (c.rest) frames.push({ offset: 1, transform: frames.at(-1).transform })
    const a = $(`[data-p=${part}]`, dg).animate(frames, { duration: all, iterations: c.loop ? Infinity : 1 })
    // Two dogs that do the same thing do it at different moments.
    if (c.loop) a.currentTime = Math.random() * all
    if (dg.dataset.on === '') a.pause()
    list.push(a)
  }
  if (!playing.has(dg)) io.observe(dg)
  playing.set(dg, list)
  if (then) list[0].onfinish = then
}
/** A copy of a dog's face from the hero's pack, to draw somewhere else. */
export const faceHtml = (id) => { const d = $(`#bots .bot[data-bot=${id}] .dg`).cloneNode(true); d.dataset.of = id; d.classList.remove('is-glad'); delete d.dataset.on; return d.outerHTML }
