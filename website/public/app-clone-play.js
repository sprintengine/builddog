// Mounts the app clone in the homepage's right card, places it on the card and
// plays its two scenes in a loop by the clock in app-clone-motion.js. With
// reduced motion it shows the finished chat as a still, and nothing moves.

const clone = document.getElementById('clone')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
clone.innerHTML = [desktopHtml(), cloneWindowHtml(), devWindowHtml(), phoneHtml()].join('')
const win = clone.querySelector('.ac-win')
const devWin = clone.querySelector('.ac-devwin')
const phone = clone.querySelector('.ac-phone')
const dock = clone.querySelector('.ac-dock-bar')
const $$ = (sel) => [...clone.querySelectorAll(sel)]

// The rail, the chat list and the chat take this much of the window's width.
const CHAT_END = 56 + 188 + 440

// The window is drawn at the app's own size at every width, so its text reads
// as it does in the app. It sits at a fixed inset from the card's top and
// left, ends above the dock, and runs off the card's right edge, where the
// card crops it. From 1280px up the card is wide enough to show the whole
// chat. Only on narrow, phone-sized screens is the window drawn smaller, so
// that the rail, the chat list and the chat still fit across the card.
function fitClone() {
  const w = clone.clientWidth
  const h = clone.clientHeight
  const narrow = innerWidth < 960
  const s = narrow ? Math.min(1, (w - 32) / CHAT_END) : 1
  const left = narrow ? 16 : 32

  // The phone stands at the card's bottom right, over the window's lower
  // right corner, and never over the chat, where the chart plays. It shows
  // only where the card has room for it to the right of the chat column (the
  // rail, the chat list and the chat), and shrinks a little before it gives
  // up its place.
  let ph = 0
  if (!narrow) {
    const room = w - 24 - (left + CHAT_END * s + 16)
    ph = Math.min(h * 0.6, 560, (room * 844) / 390)
    if (ph < Math.min(h * 0.48, 460)) ph = 0
  }
  const wide = ph > 0
  const top = narrow ? 20 : 56
  const dockH = 64 * s + (narrow ? 10 : 14)
  const bottom = (dockH + 14) * (narrow ? 0.7 : 1)
  const height = Math.max(360, (h - top - bottom) / s)
  win.style.height = `${height}px`
  win.style.transform = `translate(${left}px, ${top}px) scale(${s})`

  // The dev server's window stands in front of the main one, lower down and to
  // the right. When the phone shows, it starts further left, over the chat
  // list, so that its tests stay in view beside the phone. The lines of
  // Claude Code that it covers are kept clear.
  const dTop = Math.round(height * 0.44)
  const dLeft = wide ? 60 : 200
  devWin.style.height = `${height - dTop + 8}px`
  devWin.style.transform = `translate(${left + dLeft * s}px, ${top + dTop * s}px) scale(${s})`
  clone.style.setProperty('--cover', `${height - 4 - dTop}px`)

  // The dock moves to the middle of the space left of the phone, so that the
  // phone doesn't cover it.
  phone.hidden = !wide
  let dockRoom = w
  if (wide) {
    const pw = 390 * (ph / 844)
    phone.style.transform = `translate(${w - 24 - pw}px, ${h - 24 - ph}px) scale(${ph / 844})`
    dockRoom = w - 24 - pw
  }
  dock.style.transform = `translate(${(dockRoom - dock.offsetWidth * s) / 2}px, ${h - dockH}px) scale(${s})`
}

// The feeds follow their newest line, as a chat scrolled to its end does. A
// chart that the agent drew stays in view while there is room for it.
function follow(smooth = false) {
  $$('.ac-follow, .ac-term-screen').forEach((el) => {
    let to = el.scrollHeight - el.clientHeight
    const visual = el.querySelector('.ac-visual:not([hidden]), .ap-visual:not([hidden])')
    if (visual) to = Math.min(to, visual.offsetTop - 12)
    el.scrollTo({ top: to, behavior: smooth && !motion.matches ? 'smooth' : 'auto' })
  })
}

addEventListener('resize', () => { fitClone(); follow() })
fitClone()
document.fonts?.ready.then(() => { fitClone(); follow() })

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
  follow(true)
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

function resetTerms() {
  $$('.tl').forEach((l) => { l.hidden = true })
  $$('.t-type').forEach((t) => { t.textContent = ''; t.classList.remove('done') })
}

// Terminal lines appear at their moments, and a typed line types itself out.
// A typer belongs to one pass, so a stale one stops before its next letter.
async function typeOut(el, pass, wait) {
  const text = el.dataset.text
  for (let i = 1; i <= text.length; i++) {
    await wait(32, pass)
    el.textContent = text.slice(0, i)
  }
  el.classList.add('done')
}

async function playTerms(pass, wait) {
  const lines = $$('.tl').sort((a, b) => a.dataset.t - b.dataset.t)
  let at = 0
  for (const l of lines) {
    await wait((+l.dataset.t - at) * 1000, pass)
    at = +l.dataset.t
    l.hidden = false
    const typed = l.querySelector('.t-type')
    // A typer that a later pass has taken over from just stops.
    if (typed) typeOut(typed, pass, wait).catch(() => {})
    if (at >= 4.6) $$('.until-4').forEach((u) => { u.hidden = true })
    follow()
  }
}

async function playChat(pass, wait) {
  resetChat()
  await wait(700, pass); showBeat(1)
  await wait(900, pass); showBeat(2)
  await wait(1900, pass); $$('.ac-thought').forEach((f) => f.classList.remove('running')); showBeat(3)
  await wait(1800, pass); $$('.ac-ran').forEach((f) => f.classList.remove('running')); setTasks(2)
  await wait(500, pass); showBeat(4)
  await wait(1000, pass); showBeat(5); clone.classList.add('ac-drawn')
  await wait(2600, pass); showBeat(6); setTasks(3); setWorking(false)
}

// The scenes at their ends: the finished chat in view, and every terminal
// line written.
function stillScene() {
  clone.dataset.scene = 'chat'
  select('chart')
  finishChat()
  $$('.tl').forEach((l) => { l.hidden = false })
  $$('.until-4').forEach((u) => { u.hidden = true })
  $$('.t-type').forEach((t) => { t.textContent = t.dataset.text; t.classList.add('done') })
  follow()
}

scenePlayer(clone, {
  still: stillScene,
  async play(pass, wait) {
    for (;;) {
      clone.dataset.scene = 'chat'
      select('chart')
      await playChat(pass, wait)
      await wait(5200, pass)
      resetTerms()
      clone.dataset.scene = 'term'
      select('dev')
      await playTerms(pass, wait)
      await wait(4200, pass)
    }
  },
})
