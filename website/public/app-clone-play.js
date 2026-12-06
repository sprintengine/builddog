// Mounts the app clone in the homepage's right card, fits it to the card and
// plays its two scenes in a loop. With reduced motion it shows the finished
// chat as a still, and nothing moves.

const clone = document.getElementById('clone')
clone.innerHTML = windowHtml() + (typeof phoneHtml === 'function' ? phoneHtml() : '')
const win = clone.querySelector('.ac-win')
const phone = clone.querySelector('.ac-phone')
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
const $$ = (sel) => [...clone.querySelectorAll(sel)]

// The window keeps the app's own size and scales down to fit the card. From
// 1500px up the phone stands at the right and the window makes room for it.
function fitClone() {
  const w = clone.clientWidth
  const h = clone.clientHeight
  const wide = innerWidth >= 1500 && phone
  const pad = Math.max(20, Math.min(w, h) * 0.05)
  if (phone) phone.hidden = !wide
  if (!wide) {
    const s = Math.min((w - pad * 2) / 960, (h - pad * 2) / 1000)
    win.style.height = ''
    win.style.transform = `translate(${(w - 960 * s) / 2}px, ${(h - 1000 * s) / 2}px) scale(${s})`
    return
  }
  // The phone stands at the bottom right. The window takes the width that is
  // left, less a strip that the phone overlaps at its lower-right edge, and
  // grows taller so that it fills the card's height, as a window someone has
  // stretched would. The composer's field stays clear of the phone.
  const ph = Math.min(h * 0.6, 560)
  const pw = 390 * (ph / 844)
  const s = (w - pad * 2 - pw * 0.55) / 960
  win.style.height = `${Math.max(1000, (h - pad * 2) / s)}px`
  win.style.transform = `translate(${pad}px, ${pad}px) scale(${s})`
  phone.style.transform = `translate(${w - pad - pw}px, ${h - pad - ph}px) scale(${ph / 844})`
}
// The feeds follow their newest line, as a chat scrolled to its end does.
const follow = () => $$('.ac-follow, .ac-term-screen').forEach((el) => { el.scrollTop = el.scrollHeight })

addEventListener('resize', () => { fitClone(); follow() })
fitClone()
document.fonts?.ready.then(follow)

// One row in the chat list is selected: the chat that the scene shows.
function select(id) {
  $$('.ac-row').forEach((r) => r.classList.toggle('sel', r.dataset.chat === id))
}

function setTasks(done) {
  $$('.ac-tasks').forEach((el) => { el.innerHTML = taskRing(done, 3) })
  $$('.ac-tasks-count').forEach((el) => { el.textContent = `${done}/3` })
}

// The chart's chat is working until its reply is finished.
function setWorking(on) {
  $$('.ac-row[data-chat="chart"] .ac-seat').forEach((seat) => {
    seat.classList.toggle('working', on)
    seat.innerHTML = on ? `${WORKING}1m` : 'now'
  })
}

function showBeat(n) {
  $$(`[data-beat="${n}"]`).forEach((el) => { el.hidden = false; el.classList.add('ac-enter') })
  $$('.ac-follow').forEach((el) => el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' }))
}

// The chat at its end: every beat shown and every row settled.
function finishChat() {
  for (let n = 1; n <= 6; n++) showBeat(n)
  $$('.ac-fold').forEach((f) => f.classList.remove('running'))
  clone.classList.add('ac-drawn')
  setTasks(3)
  setWorking(false)
}

function resetChat() {
  $$('[data-beat]').forEach((el) => { el.hidden = true; el.classList.remove('ac-enter') })
  $$('.ac-fold').forEach((f) => f.classList.add('running'))
  clone.classList.remove('ac-drawn')
  setTasks(1)
  setWorking(true)
}

// Terminal lines appear at their moments; a typed line types itself out.
function resetTerms() {
  $$('.tl').forEach((l) => { l.hidden = true })
  $$('.t-type').forEach((t) => { t.textContent = ''; t.classList.remove('done') })
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function typeOut(el) {
  const text = el.dataset.text
  for (let i = 1; i <= text.length; i++) { el.textContent = text.slice(0, i); await wait(32) }
  el.classList.add('done')
}

async function playTerms() {
  const lines = $$('.tl').sort((a, b) => a.dataset.t - b.dataset.t)
  const start = performance.now()
  for (const l of lines) {
    const at = +l.dataset.t * 1000 - (performance.now() - start)
    if (at > 0) await wait(at)
    l.hidden = false
    const typed = l.querySelector('.t-type')
    if (typed) typeOut(typed)
    if (+l.dataset.t >= 4.6) $$('.until-4').forEach((u) => { u.hidden = true })
    $$('.ac-term-screen, .ac-follow').forEach((el) => { el.scrollTop = el.scrollHeight })
  }
}

async function playChat() {
  resetChat()
  await wait(700); showBeat(1)
  await wait(900); showBeat(2)
  await wait(1900); $$('.ac-thought').forEach((f) => f.classList.remove('running')); showBeat(3)
  await wait(1800); $$('.ac-ran').forEach((f) => f.classList.remove('running')); setTasks(2)
  await wait(500); showBeat(4)
  await wait(1000); showBeat(5); clone.classList.add('ac-drawn')
  await wait(2600); showBeat(6); setTasks(3); setWorking(false)
}

async function loop() {
  for (;;) {
    clone.dataset.scene = 'chat'
    select('chart')
    await playChat()
    await wait(5200)
    resetTerms()
    clone.dataset.scene = 'term'
    select('dev')
    await playTerms()
    await wait(4200)
  }
}

if (reduced) {
  finishChat()
  $$('.t-type').forEach((t) => { t.textContent = t.dataset.text; t.classList.add('done') })
} else {
  loop()
}
