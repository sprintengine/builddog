// The app's window, drawn large so that it can be read: the rail, the chat
// list and the work beside it. The page has two of them.
//   data-show="build": the person asks for a tool, the agent makes it, and it
//      opens in the same window, where the person uses it.
//   data-show="term": Claude Code in a terminal on another machine, with the
//      dev server and its tests beside it.
//
// It reuses the clone's icons, rail, chat list, terminals and clock
// (app-clone-*.js). The page supplies .mb-track > .mb-stage, with
// .mb-view > .mb-cam inside it.

ICON.plug = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2v3M10.5 2v3M3.5 5h9v2.5a4.5 4.5 0 0 1-9 0zM8 12v2"/></svg>'
ICON.sparkle = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M7 2.5 8.2 6l3.3 1-3.3 1.2L7 11.5 5.8 8.2 2.5 7l3.3-1zM12 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/></svg>'
ICON.ext = { board: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="3" height="11" rx="1"/><rect x="6.5" y="2.5" width="3" height="7" rx="1"/><rect x="10.5" y="2.5" width="3" height="9" rx="1"/></svg>' }

const TITLES = { build: 'Build a deploys tool', term: '' }

// The composer as the app draws it today: the plus, the plug with its count
// of plugins, the skills spark and the model.
function mbComposer(model = 'Fable 5.2') {
  return `
  <div class="ac-composer">
    <div class="ac-field"><span class="ac-placeholder">Reply…</span></div>
    <div class="ac-composer-row">
      <span class="ac-plus">${ICON.plus}</span>
      <span class="ac-tool"><i>${ICON.plug}</i><b>3</b></span>
      <span class="ac-tool"><i>${ICON.sparkle}</i></span>
      <span class="ac-grow"></span>
      <span class="ac-model"><span class="ac-model-logo">${ICON.claude}</span>${model}</span>
      <span class="ac-send">${ICON.send}</span>
    </div>
  </div>`
}

function stepRow(glyph, title, path, time) {
  return `<div class="ac-step">${glyph}<span class="ac-step-title">${title}</span><span class="ac-step-path">${path}</span><span class="ac-step-time">${time}</span>${ICON.chevron}</div>`
}

// The terminals. Claude Code in one terminal, on gpu-box, and the dev server in
// the other, where the tests stream their results.
function termsHtml() {
  return `<div class="ac-terms">${termCard('claude · gpu-box', `<span class="ac-term-glyph">${ICON.claude}</span>`, claudeTuiHtml(), true)}${termCard('npm run dev · gpu-box', `<span class="ac-term-glyph">${ICON.terminal}</span>`, devServerHtml(), false)}</div>`
}

// The build scene. The person asks for a tool, the agent makes it, and it
// opens in the same window, where the person uses it.
ICON.ext.deploys = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13.2V3M4 7l4-4 4 4"/></svg>'
const DEPLOYS = [
  ['2.4.1', 'Retry uploads in chunks', '6 minutes ago'],
  ['2.4.0', 'New sign-in page', '2 hours ago'],
  ['2.3.9', 'Faster search', 'Yesterday'],
  ['2.3.8', 'Shorter invoices', 'Monday'],
]
function buildScene() {
  const row = ([v, what, when]) => `<div class="dp-row" data-v="${v}"><i class="dp-dot"></i><b>${v}</b><span>${what}</span><em>${when}</em><span class="dp-end"><span class="dp-live">Live</span><span class="dp-back">Roll back</span></span></div>`
  return `
  <div class="mb-build">
    <div class="ac-chat">
      <div class="ac-column ac-transcript ac-follow">
        <div class="ac-ask" data-beat="1"><div class="ac-bubble">Build me a tool that shows our deploys, and lets me roll one back.</div></div>
        <div class="ac-turn">
          <p class="ac-reply" data-beat="2">I’ll make it an extension, so that it sits beside your other tools.</p>
          <div class="ac-steps">
            <div data-beat="3">${stepRow(ICON.terminal, 'Read', 'deploy.yml', '0.1s')}</div>
            <div data-beat="4">${stepRow(ICON.terminal, 'Wrote', 'deploys/panel.ts', '9s')}</div>
            <div data-beat="5">${stepRow(ICON.terminal, 'Installed', 'Deploys', '1s')}</div>
          </div>
          <p class="ac-reply" data-beat="6">It’s ready, and it’s on your rail.</p>
        </div>
      </div>
      <div class="ac-column ac-dock mb-dock">${mbComposer()}</div>
    </div>
    <div class="dp"><div class="dp-in">
      <div class="dp-top"><span class="dp-glyph">${ICON.ext.deploys}</span>Deploys</div>
      <div class="dp-now"><strong>2.4.1</strong><p><b class="dp-rate">4.8%</b> of requests are failing</p></div>
      <div class="dp-bars">${'<i></i>'.repeat(44)}</div>
      <div class="dp-rows">${DEPLOYS.map(row).join('')}</div>
    </div></div>
  </div>`
}

function mbWindowHtml(id) {
  return `
  <div class="ac-win mb-win">
    ${railHtml()}
    ${sidebarHtml()}
    <section class="ac-work">
      <div class="ac-band"><span class="ac-tab"><span class="ac-tab-glyph">${ICON.claude}</span><span class="ac-tab-title mb-title"></span><i class="ac-notch"></i></span><span class="ac-band-end">${ICON.sidebar}</span></div>
      <div class="ac-scene mb-scene" data-s="${id}">${id === 'build' ? buildScene() : termsHtml()}</div>
    </section>
  </div>`
}

document.querySelectorAll('.mb-track').forEach((track) => {
  const id = track.dataset.show
  const stage = track.querySelector('.mb-stage')
  const view = stage.querySelector('.mb-view')
  const cam = stage.querySelector('.mb-cam')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')

  cam.innerHTML = `
  <div class="mb">
    <div class="mb-screen ac" data-mode="builddog-dark" data-scene="${id}">${mbWindowHtml(id)}<div class="mb-co"></div><i class="mb-cursor"><svg viewBox="0 0 20 22" aria-hidden="true"><path d="M3 2v15.5l4.2-3.6 2.6 6 2.9-1.3-2.6-5.9H16z" fill="#fff" stroke="#0a0807" stroke-width="1.5" stroke-linejoin="round"/></svg></i></div>
  </div>`

  const mb = cam.querySelector('.mb')
  const clone = cam.querySelector('.mb-screen')
  const win = clone.querySelector('.mb-win')
  const $$ = (sel) => [...clone.querySelectorAll(sel)]
  clone.querySelector('.ac-rail-stack').insertAdjacentHTML('beforeend', `<span class="ac-rail-btn mb-rail-door">${ICON.ext.board}</span>`)
  if (id === 'build') {
    clone.querySelector('.ac-rail-stack').insertAdjacentHTML('beforeend', `<span class="ac-rail-btn mb-rail-new">${ICON.ext.deploys}</span>`)
    const first = clone.querySelector('.ac-row'); first.dataset.chat = 'build'
    first.innerHTML = first.innerHTML.replace('What changed in frame times', TITLES.build).replace('agent/soak-report', 'agent/deploys')
  }
  const sceneEl = clone.querySelector('.mb-scene')

  // The window in its own units: the rail, the chat list, and the chat.
  const WW = 1180, WH = 740, SIDE = 56 + 240
  let ww = WW, wh = WH

  // On a wide screen the whole window shows, at about the app's own size.
  // On a phone the view is a crop of the chat column alone, at a size that
  // reads, with the rail and the chat list off to its left.
  function layout() {
    const vw = view.clientWidth
    const narrow = vw < 760
    win.classList.toggle('mb-narrow', narrow)
    if (narrow) {
      const s = Math.min(1, vw / 420), W = Math.ceil(vw / s)
      ww = SIDE + W; wh = 580
      const vh = Math.round(wh * s)
      view.style.height = `${vh}px`
      mb.style.transform = `translate(${(-SIDE * s).toFixed(2)}px, 0) scale(${s.toFixed(4)})`
    } else {
      ww = WW; wh = WH
      const s = Math.min(vw, 1240) / WW
      const x0 = (vw - WW * s) / 2
      view.style.height = `${Math.round((WH + 56) * s)}px`
      mb.style.transform = `translate(${x0.toFixed(2)}px, 0) scale(${s.toFixed(4)})`
    }
    mb.style.width = `${ww}px`; mb.style.height = `${wh}px`
    view.classList.toggle('mb-crop', narrow)
  }
  const relayout = () => { layout(); follow(); }
  addEventListener('resize', relayout)

  // A callout: a cream card with one sentence, a thick line from it, and at
  // the line's end either a ring with a pulsing dot, for one small thing, or
  // a box round a larger area. It is drawn in the window's own units, inside
  // the window, so it stays attached to the window however that is drawn.
  const coLayer = clone.querySelector('.mb-co')
  function seenPart() {
    const v = view.getBoundingClientRect(), sc = clone.getBoundingClientRect(), k = sc.width / ww
    const narrow = win.classList.contains('mb-narrow')
    return { k, sc, narrow, x0: Math.max(0, (v.left - sc.left) / k), x1: Math.min(ww, (v.right - sc.left) / k), y0: 8, y1: Math.min(wh - 10, (v.bottom - sc.top) / k - (narrow ? 30 : 0)) }
  }
  const edge = (cx, cy, hw, hh, dx, dy) => { const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity); return [cx + dx * t, cy + dy * t] }
  function showCallout(target, text, kind = 'ring', side = 'right') {
    const el = typeof target === 'string' ? clone.querySelector(target) : target
    if (!el) return null
    const { k, sc, narrow, x0, x1, y0, y1 } = seenPart()
    const r = el.getBoundingClientRect()
    const cx = (r.left + r.width / 2 - sc.left) / k, cy = (r.top + r.height / 2 - sc.top) / k
    if (!r.width || cx < x0 || cx > x1 || cy < y0 || cy > y1) return null
    const pad = kind === 'box' ? 7 : 0
    const hw = kind === 'box' ? Math.min(r.width / k / 2 + pad, (x1 - x0) / 2 - 6) : 17, hh = kind === 'box' ? Math.min(r.height / k / 2 + pad, (y1 - y0) / 2 - 6) : 17
    const co = document.createElement('div')
    co.className = `mb-call ${kind}${narrow ? ' small' : ''}`
    co.innerHTML = `<svg viewBox="0 0 ${ww} ${wh}"><path class="mb-call-line" pathLength="1"/>${kind === 'box' ? `<rect class="mb-call-box" pathLength="1" x="${cx - hw}" y="${cy - hh}" width="${hw * 2}" height="${hh * 2}" rx="14"/>` : ''}</svg>${kind === 'ring' ? `<i class="mb-call-ring" style="left:${cx}px;top:${cy}px"><b></b></i>` : ''}<div class="mb-call-card"><img src="brand/hound-color.svg" alt="" /><p>${text}</p></div>`
    coLayer.append(co)
    const card = co.lastChild
    const far = side.endsWith('-far')
    side = side.replace('-far', '')
    const cw = card.offsetWidth, ch = card.offsetHeight, gap = (narrow ? 44 : 84) * (far && !narrow ? 2.3 : 1)
    let x = side === 'right' ? cx + hw + gap : side === 'left' ? cx - hw - gap - cw : cx - cw / 2
    let y = side === 'below' ? cy + hh + gap : side === 'above' ? cy - hh - gap - ch : cy - ch / 2
    x = Math.max(x0 + 10, Math.min(x1 - cw - 10, x)); y = Math.max(y0 + 10, Math.min(y1 - ch - 10, y))
    // A card that landed on the box that it describes moves under the box,
    // or over it, when there is room there.
    if (kind === 'box' && x < cx + hw && x + cw > cx - hw && y < cy + hh && y + ch > cy - hh) {
      const under = cy + hh + gap * 0.6, over = cy - hh - gap * 0.6 - ch
      if (under + ch < y1 - 10) y = under
      else if (over > y0 + 10) y = over
    }
    // A card that could not clear a ring moves to the ring's other side.
    if (kind === 'ring' && Math.abs(x + cw / 2 - cx) < cw / 2 + 24 && Math.abs(y + ch / 2 - cy) < ch / 2 + 24) y = cy - hh - gap - ch > y0 ? cy - hh - gap - ch : cy + hh + gap
    card.style.left = `${x}px`; card.style.top = `${y}px`
    const mx = x + cw / 2, my = y + ch / 2, dx = cx - mx, dy = cy - my, d = Math.hypot(dx, dy) || 1
    const from = edge(mx, my, cw / 2, ch / 2, dx, dy)
    const to = kind === 'box' ? edge(cx, cy, hw, hh, -dx, -dy) : [cx - (dx / d) * 17, cy - (dy / d) * 17]
    const clear = (to[0] - from[0]) * dx + (to[1] - from[1]) * dy > 0
    if (clear) co.querySelector('.mb-call-line').setAttribute('d', `M${from[0].toFixed(1)} ${from[1].toFixed(1)}L${to[0].toFixed(1)} ${to[1].toFixed(1)}`)
    card.style.transformOrigin = `${dx > 0 ? 100 : 0}% ${dy > 0 ? 100 : 0}%`
    void co.offsetWidth
    co.classList.add('in')
    return co
  }
  function hideCallout(co) {
    if (!co) return
    co.classList.add('out')
    setTimeout(() => co.remove(), 320)
  }
  const clearCallouts = () => { coLayer.innerHTML = '' }
  // Shows a callout for a while, then takes it away before the scene moves on.
  async function say(pass, wait, target, text, kind, side, hold = 3000) {
    const co = showCallout(target, text, kind, side)
    if (!co) return wait(700, pass)
    try { await wait(hold, pass) } finally { hideCallout(co) }
    await wait(380, pass)
  }
  // The pointer that clicks the rail.
  const cursor = clone.querySelector('.mb-cursor')
  function point(sel, show = true) {
    const el = clone.querySelector(sel)
    const { k, sc } = seenPart()
    const r = el.getBoundingClientRect()
    cursor.style.transform = `translate(${((r.left + r.width * 0.55 - sc.left) / k).toFixed(1)}px, ${((r.top + r.height * 0.55 - sc.top) / k).toFixed(1)}px)`
    cursor.classList.toggle('on', show)
  }
  const click = () => { cursor.classList.remove('click'); void cursor.offsetWidth; cursor.classList.add('click') }

  function follow(smooth = false) {
    $$('.mb-scene.on .ac-follow, .mb-scene.on .ac-term-screen').forEach((el) => {
      el.scrollTo({ top: el.scrollHeight - el.clientHeight, behavior: smooth && !reduce.matches ? 'smooth' : 'auto' })
    })
  }

  function setScene() {
    clone.querySelector('.mb-scene').classList.add('on')
    $$('.ac-row').forEach((r) => r.classList.toggle('sel', r.dataset.chat === id))
    clone.querySelector('.mb-title').textContent = TITLES[id]
    $$('.ac-rail-stack .ac-rail-btn').forEach((el, n) => el.classList.toggle('sel', n === 0))
    clearCallouts()
  }

  const show = (n) => {
    sceneEl.querySelectorAll(`[data-beat="${n}"]`).forEach((el) => { el.hidden = false; el.classList.add('ac-enter') })
    follow(true)
  }
  const reset = () => sceneEl.querySelectorAll('[data-beat]').forEach((el) => { el.hidden = true; el.classList.remove('ac-enter') })

  // The terminals: Claude Code on gpu-box, with the dev server beside it.
  async function typeOut(el, pass, wait) {
    const text = el.dataset.text
    for (let i = 1; i <= text.length; i++) { await wait(26, pass); el.textContent = text.slice(0, i) }
    el.classList.add('done')
  }
  async function playTerm(pass, wait) {
    const el = sceneEl
    const lines = [...el.querySelectorAll('.tl')].sort((a, b) => a.dataset.t - b.dataset.t)
    lines.forEach((l) => { l.hidden = true })
    el.querySelectorAll('.t-type').forEach((t) => { t.textContent = ''; t.classList.remove('done') })
    el.querySelectorAll('.until-4').forEach((u) => { u.hidden = false })
    let at = 0, told = false
    await wait(500, pass)
    await say(pass, wait, '.ac-side-card .ac-rows', 'Chats from every machine that you own, on your tailnet or over SSH, in one list.', 'box', 'right', 3000)
    for (const l of lines) {
      await wait((+l.dataset.t - at) * 800, pass)
      at = +l.dataset.t
      l.hidden = false
      const typed = l.querySelector('.t-type')
      if (typed) typeOut(typed, pass, wait).catch(() => {})
      if (at >= 4.6) el.querySelectorAll('.until-4').forEach((u) => { u.hidden = true })
      follow()
      if (!told && at >= 2.4) {
        told = true
        const co = showCallout('.mb-scene.on .ac-term.focused .ac-term-tab', 'This terminal runs on gpu-box, and it feels local.', 'ring', 'below')
        setTimeout(() => hideCallout(co), 4600)
      }
    }
    await wait(600, pass)
    await say(pass, wait, '.mb-scene.on .ac-term.focused', 'Any chat can be a terminal that runs your own coding agent.', 'box', 'right', 2800)
    await wait(400, pass)
  }

  // The build scene. The bars are the share of requests that failed, minute by
  // minute. They climb after 2.4.1 goes out, and fall when it is rolled back.
  const quiet = (i) => 5 + ((i * 37) % 11) * 0.6
  const spike = (i) => 34 + (i - 34) * 6 + ((i * 53) % 9)
  let bars = []
  function drawBars() { $$('.dp-bars i').forEach((el, i) => { el.style.height = `${Math.min(100, bars[i])}%`; el.classList.toggle('bad', bars[i] > 20) }) }
  function deploy(live) {
    const bad = live === '2.4.1'
    $$('.dp-row').forEach((el) => { el.classList.toggle('live', el.dataset.v === live); el.classList.toggle('bad', bad && el.dataset.v === live) })
    clone.querySelector('.dp-now strong').textContent = live
    clone.querySelector('.dp-now').classList.toggle('bad', bad)
    clone.querySelector('.dp-rate').textContent = bad ? '4.8%' : '0.1%'
  }
  function resetBuild() {
    bars = Array.from({ length: 44 }, (_, i) => (i < 34 ? quiet(i) : spike(i)))
    drawBars(); deploy('2.4.1')
    sceneEl.classList.remove('open')
    const g = clone.querySelector('.mb-rail-new'); g.classList.remove('on', 'sel')
    $$('.dp-back').forEach((b) => b.classList.remove('press'))
  }
  const openTool = () => { sceneEl.classList.add('open'); $$('.ac-rail-stack .ac-rail-btn').forEach((el) => el.classList.toggle('sel', el.classList.contains('mb-rail-new'))) }
  async function playBuild(pass, wait) {
    reset(); resetBuild(); cursor.classList.remove('on')
    await wait(500, pass); show(1)
    await wait(1200, pass); show(2)
    await wait(800, pass); show(3)
    await wait(600, pass); show(4)
    await wait(1100, pass); show(5)
    await wait(500, pass); clone.querySelector('.mb-rail-new').classList.add('on')
    await wait(500, pass); show(6); point('.mb-rail-new')
    await wait(1500, pass); click()
    await wait(260, pass); openTool()
    await wait(1900, pass); point('.dp-row[data-v="2.4.0"] .dp-back')
    await wait(1500, pass); click(); sceneEl.querySelector('[data-v="2.4.0"] .dp-back').classList.add('press')
    await wait(420, pass); deploy('2.4.0')
    for (let n = 0; n < 22; n++) { bars = [...bars.slice(1), n < 3 ? 40 - n * 14 : quiet(n)]; drawBars(); if (n === 3) cursor.classList.remove('on'); await wait(170, pass) }
    await wait(5200, pass)
  }

  // The still that the window rests in with reduced motion: the scene, finished.
  function still() {
    setScene()
    if (id === 'build') {
      resetBuild()
      for (let n = 1; n <= 6; n++) show(n)
      clone.querySelector('.mb-rail-new').classList.add('on')
      openTool()
    } else {
      sceneEl.querySelectorAll('.tl').forEach((l) => { l.hidden = false })
      sceneEl.querySelectorAll('.t-type').forEach((t) => { t.textContent = t.dataset.text; t.classList.add('done') })
      sceneEl.querySelectorAll('.until-4').forEach((u) => { u.hidden = true })
    }
    follow()
    cursor.classList.remove('on')
  }

  layout()
  setScene()
  scenePlayer(stage, {
    still,
    async play(pass, wait) {
      for (;;) {
        setScene()
        await (id === 'build' ? playBuild : playTerm)(pass, wait)
      }
    },
  })
})
