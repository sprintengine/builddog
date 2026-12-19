// The homepage's window: the BuildDog window from the app clone, drawn large
// under the headline so that it can be read, with the rail, the chat list
// and a wide chat. It plays three scenes in a loop:
//   1. An agent answers a question about performance with BuildDog's own
//      components: number tiles, a bar chart and a table that sorts.
//   2. Two terminals: Claude Code on a server that BuildDog reaches over SSH,
//      and the dev server running the tests beside it.
//   3. An agent fills a board extension from the chat. The board opens full
//      screen from its glyph on the rail, and a phone comes up in front of
//      the window with the same board on it.
// As a scene plays, a white card points at the thing that matters.
//
// It reuses the clone's icons, rail, chat list, terminals and clock
// (app-clone-*.js). The page supplies .mb-track > .mb-stage, with
// .mb-view > .mb-cam inside it.

ICON.container = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.6 13.6 4.8 8 8 2.4 4.8Z" fill="currentColor" fill-opacity=".45"/><path d="M13.6 4.8V11.2L8 14.4V8Z" fill="currentColor" fill-opacity=".18"/><path d="M8 1.6 13.6 4.8V11.2L8 14.4 2.4 11.2V4.8ZM2.4 4.8 8 8 13.6 4.8M8 8V14.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
ICON.plug = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2v3M10.5 2v3M3.5 5h9v2.5a4.5 4.5 0 0 1-9 0zM8 12v2"/></svg>'
ICON.sparkle = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M7 2.5 8.2 6l3.3 1-3.3 1.2L7 11.5 5.8 8.2 2.5 7l3.3-1zM12 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/></svg>'
ICON.check = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>'
ICON.ext = { board: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="3" height="11" rx="1"/><rect x="6.5" y="2.5" width="3" height="7" rx="1"/><rect x="10.5" y="2.5" width="3" height="9" rx="1"/></svg>', notes: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5.5 6h5M5.5 8.5h5M5.5 11h3"/></svg>', gauge: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 11.5a5.5 5.5 0 1 1 11 0M8 11.5l2.6-3.4"/></svg>' }

const TITLES = {
  perf: 'What changed in frame times',
  term: '',
  board: 'Plan release 2.4',
}

// The composer as the app draws it today: the plus, the plug with its count
// of plugins, the skills spark, the container that the chat runs in, and the
// model.
function mbComposer(model = 'Fable 5.2') {
  return `
  <div class="ac-composer">
    <div class="ac-field"><span class="ac-placeholder">Reply…</span></div>
    <div class="ac-composer-row">
      <span class="ac-plus">${ICON.plus}</span>
      <span class="ac-tool"><i>${ICON.plug}</i><b>3</b></span>
      <span class="ac-tool"><i>${ICON.sparkle}</i></span>
      <span class="mb-chip"><i>${ICON.container}</i>orbit-dev</span>
      <span class="ac-grow"></span>
      <span class="ac-model"><span class="ac-model-logo">${ICON.claude}</span>${model}</span>
      <span class="ac-send">${ICON.send}</span>
    </div>
  </div>`
}

const prPill = (n, add) => `<span class="ac-pill" style="--pill: var(--sem-color-pill-pr)"><span class="ac-pill-glyph">${ICON.pr}</span>#${n}<span class="mb-ci ok"><i></i>${ICON.check}</span><em class="mb-add">+${add}</em></span>`
const chevronPill = `<span class="ac-pill-min">${ICON.minimise}</span>`

function mbDock(pills) {
  return `<div class="ac-column ac-dock mb-dock"><div class="ac-pills">${pills}</div>${mbComposer()}</div>`
}

// Scene 1. The agent's answer is a surface: a description in data that the
// window draws with its own components. These are the ones that it uses:
// tiles, a bar chart, a table whose columns sort, and buttons.
const DAYS = [['Mon', 11.8], ['Tue', 11.7], ['Wed', 11.6], ['Thu', 10.2], ['Fri', 9.9], ['Sat', 9.3], ['Sun', 9.1]]
function barsHtml() {
  const W = 760, H = 150, L = 28, R = 4, T = 22, B = 22
  const slot = (W - L - R) / DAYS.length, bw = slot * 0.5
  const y = (v) => T + (1 - v / 14) * (H - T - B)
  const grid = [0, 4, 8, 12].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 8}" y="${y(v) + 3.5}" text-anchor="end">${v}</text>`).join('')
  const bars = DAYS.map(([day, ms], i) => {
    const x = L + slot * i + (slot - bw) / 2
    return `<rect class="mb-bar" style="--k:${i}" x="${x.toFixed(1)}" y="${y(ms).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(0) - y(ms)).toFixed(1)}" rx="4"/><text x="${(x + bw / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle">${day}</text>${i === DAYS.length - 1 || i === 0 ? `<text class="mb-bar-val" style="--k:${i}" x="${(x + bw / 2).toFixed(1)}" y="${(y(ms) - 7).toFixed(1)}" text-anchor="middle">${ms} ms</text>` : ''}`
  }).join('')
  return `<div class="mb-surf-chart"><b>Median frame time, day by day</b><svg viewBox="0 0 ${W} ${H}" class="ac-chart-plot" aria-hidden="true">${grid}${bars}</svg></div>`
}

// The slowest frames, which the person can sort by another column.
const SLOW = [
  { at: '1:52', ms: 25.8, cause: 'Autosave' },
  { at: '0:40', ms: 23.5, cause: 'Autosave' },
  { at: '1:20', ms: 21.4, cause: 'Autosave' },
  { at: '1:07', ms: 12.9, cause: 'Shader compile' },
]
function tableHtml() {
  return `<div class="mb-table"><div class="mb-tr mb-th"><span data-col="at">Time</span><span data-col="ms" class="sorted">Frame<i></i></span><span>Cause</span></div>${SLOW.map((r, i) => `<div class="mb-tr" data-at="${r.at}" style="--i:${i}"><span>${r.at}</span><span><b style="--w:${(r.ms / 28) * 100}%"></b>${r.ms.toFixed(1)} ms</span><span>${r.cause}</span></div>`).join('')}</div>`
}

function surfaceHtml() {
  return `
  <div class="mb-surf" data-beat="3">
    <div class="mb-tiles"><span><b>9.1 ms</b>median frame</span><span><b class="mb-good">−23%</b>since last Monday</span><span><b>3</b>frames over budget</span></div>
    ${barsHtml()}
    ${tableHtml()}
    <div class="mb-actions"><span class="mb-btn primary">Move the autosave off the main thread</span><span class="mb-btn">Run the soak again</span></div>
  </div>`
}

function perfScene() {
  return `
  <div class="ac-chat">
    <div class="ac-column ac-transcript ac-follow">
      <div class="ac-ask" data-beat="1"><div class="ac-bubble">What did last week’s changes do to performance?</div></div>
      <div class="ac-turn">
        <div class="ac-fold" data-beat="2">${ICON.prompt}<span class="ac-fold-label">Ran the overnight soak on build-box</span>${ICON.chevron}</div>
        <p class="ac-reply" data-beat="2">Frames got faster all week. The median is down by almost a quarter, and the three frames that still miss the budget all follow an autosave.</p>
        ${surfaceHtml()}
        <div class="ac-turn-meta" data-beat="4">Fable 5.2 · 41s · 3 steps · 10:21</div>
      </div>
    </div>
    ${mbDock(`${prPill(214, 64)}${chevronPill}`)}
  </div>`
}

// Scene 2. Claude Code in one terminal, on gpu-box, and the dev server in
// the other, where the tests stream their results.
function termsHtml() {
  return `<div class="ac-terms">${termCard('claude · gpu-box', `<span class="ac-term-glyph">${ICON.claude}</span>`, claudeTuiHtml(), true)}${termCard('npm run dev · gpu-box', `<span class="ac-term-glyph">${ICON.terminal}</span>`, devServerHtml(), false)}</div>`
}

// Scene 3. The agent fills the board through the extension's tools.
const BOARD_CARDS = [
  { id: 'retry', title: 'Retry uploads when the connection drops', tag: '#212' },
  { id: 'notes', title: 'Write the release notes', tag: 'docs' },
  { id: 'soak', title: 'Run the overnight soak', tag: 'perf' },
  { id: 'freeze', title: 'Freeze the feature list', tag: 'plan' },
]
function boardScene() {
  return `
  <div class="ac-chat">
    <div class="ac-column ac-transcript ac-follow">
      <div class="ac-ask" data-beat="1"><div class="ac-bubble">Put release 2.4 on the board and start on the first card.</div></div>
      <div class="ac-turn">
        <div class="ac-fold open" data-beat="2">${ICON.mcp}<span class="ac-fold-label">Called 4 tools</span>${ICON.chevron}</div>
        <div class="ac-steps">
          <div data-beat="2">${stepRow(ICON.mcp, 'Sprint board: add', 'Retry uploads', '0.1s')}</div>
          <div data-beat="3">${stepRow(ICON.mcp, 'Sprint board: add', '2 more cards', '0.1s')}</div>
          <div data-beat="4">${stepRow(ICON.mcp, 'Sprint board: move', 'Retry uploads to Doing', '0.1s')}</div>
          <div data-beat="5">${stepRow(ICON.mcp, 'Sprint board: move', 'Soak to Done', '0.1s')}</div>
        </div>
        <p class="ac-reply" data-beat="6">The release is on the board. I took the retry card, and the soak run from last night is already done.</p>
        <div class="ac-turn-meta" data-beat="6">Fable 5.2 · 11s · 4 steps · 10:31</div>
      </div>
    </div>
    ${mbDock(`${prPill(212, 10)}${chevronPill}`)}
  </div>`
}

const lanesHtml = () => [['next', 'Up next'], ['doing', 'Doing'], ['done', 'Done']].map(([id, name]) => `<div class="mb-col" data-lane="${id}"><div class="mb-col-head">${name}<b>0</b></div><div class="mb-col-cards"></div></div>`).join('')
const boardHeadHtml = () => `<div class="mb-board-head"><h3>Release 2.4</h3><span class="mb-badge"><span class="mb-open">0</span> open</span></div><div class="mb-progress"><i></i></div>`

// The board extension's door, which fills the window when its glyph on the
// rail is pressed, as the app opens a door. Its list takes the sidebar's
// place: a row back to the chats, its "New board" row, and the boards of
// every machine that has the extension, under each machine's name. Its page
// takes the rest of the window, under a bar that names the door and the board.
function doorHtml() {
  const row = (label, sel = false) => `<div class="mb-drow${sel ? ' sel' : ''}"><i></i><span>${label}</span></div>`
  return `
  <section class="mb-door">
    <div class="mb-dlist">
      <div class="ac-side-chrome"><span>${ICON.back}</span><span>${ICON.forward}</span><span>${ICON.search}</span><span>${ICON.sidebar}</span></div>
      <div class="mb-drow">${ICON.back}<span>Chats</span></div>
      <div class="mb-drow">${ICON.newChat}<span>New board</span></div>
      <div class="mb-dsecs">
        <div class="mb-dsec"><h5>build-box</h5>${row('Release 2.4', true)}${row('Release 2.3')}</div>
        <div class="mb-dsec"><h5>This Mac</h5>${row('Website refresh')}</div>
      </div>
    </div>
    <div class="mb-dpage">
      <div class="mb-dbar"><span>Sprint board</span>${ICON.chevron}<b>Release 2.4</b></div>
      <div class="mb-board">${boardHeadHtml()}<div class="mb-cols">${lanesHtml()}</div></div>
    </div>
  </section>`
}

// The phone, with the same board open full screen in the phone app.
function phoneHtml() {
  const bars = '<svg viewBox="0 0 18 12" width="18" height="12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>'
  const wifi = '<svg viewBox="0 0 17 12" width="17" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M1.5 4.2a10 10 0 0 1 14 0M4 7a6.4 6.4 0 0 1 9 0"/><circle cx="8.5" cy="10" r="1.3" fill="currentColor" stroke="none"/></svg>'
  const battery = '<svg viewBox="0 0 28 13" width="27" height="12.5" fill="none"><rect x=".7" y=".7" width="23" height="11.6" rx="3.6" stroke="currentColor" stroke-opacity=".45" stroke-width="1.2"/><rect x="2.4" y="2.4" width="17" height="8.2" rx="2" fill="currentColor"/><path d="M25.6 4.4v4.2" stroke="currentColor" stroke-opacity=".45" stroke-width="1.6" stroke-linecap="round"/></svg>'
  return `
  <div class="ph" aria-hidden="true"><div class="ph-body">
    <i class="ph-btn a"></i><i class="ph-btn b"></i><i class="ph-btn c"></i><i class="ph-btn d"></i>
    <div class="ph-screen ac" data-mode="tokyo">
      <div class="ph-status"><b>10:32</b><i class="ph-island"></i><span>${bars}${wifi}${battery}</span></div>
      <div class="ph-head"><span class="ph-back">${ICON.back}</span><span class="ph-title">${ICON.ext.board}Sprint board</span></div>
      <div class="ph-board">${boardHeadHtml()}${lanesHtml()}</div>
      <i class="ph-tap"></i>
      <i class="ph-home"></i>
    </div>
    <i class="ph-glare"></i>
  </div></div>
  <div class="ph-note" aria-hidden="true"><div class="mb-call-card"><img src="brand/hound-color.svg" alt="" /><p>Your phone opens the same board, and a change on either one shows on both.</p></div></div>`
}

function mbWindowHtml() {
  const scenes = { perf: perfScene(), term: termsHtml(), board: boardScene() }
  return `
  <div class="ac-win mb-win">
    ${railHtml()}
    ${sidebarHtml()}
    <section class="ac-work">
      <div class="ac-band"><span class="ac-tab"><span class="ac-tab-glyph">${ICON.claude}</span><span class="ac-tab-title mb-title"></span><i class="ac-notch"></i></span><span class="ac-band-end">${ICON.sidebar}</span></div>
      ${Object.entries(scenes).map(([id, html]) => `<div class="ac-scene mb-scene" data-s="${id}">${html}</div>`).join('')}
    </section>
    ${doorHtml()}
  </div>`
}

{
  const track = document.querySelector('.mb-track')
  const stage = track.querySelector('.mb-stage')
  const view = stage.querySelector('.mb-view')
  const cam = stage.querySelector('.mb-cam')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')

  cam.innerHTML = `
  <div class="mb">
    <div class="mb-screen ac" id="clone" data-mode="builddog-dark" data-scene="perf">${mbWindowHtml()}<div class="mb-co"></div><i class="mb-cursor"><svg viewBox="0 0 20 22" aria-hidden="true"><path d="M3 2v15.5l4.2-3.6 2.6 6 2.9-1.3-2.6-5.9H16z" fill="#fff" stroke="#0a0807" stroke-width="1.5" stroke-linejoin="round"/></svg></i></div>
  </div>`

  stage.insertAdjacentHTML('beforeend', phoneHtml())
  const ph = stage.querySelector('.ph')
  const note = stage.querySelector('.ph-note')
  const mb = cam.querySelector('.mb')
  const clone = cam.querySelector('.mb-screen')
  const win = clone.querySelector('.mb-win')
  const $$ = (sel) => [...clone.querySelectorAll(sel)]
  clone.querySelector('.ac-rail-stack').insertAdjacentHTML('beforeend', `<span class="ac-rail-btn mb-rail-door">${ICON.ext.board}</span>`)
  const sceneEl = (id) => clone.querySelector(`.mb-scene[data-s="${id}"]`)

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
      // The phone stands in the middle, in front of the crop, with its
      // sentence under it.
      const ps = Math.min(0.72, (vh - 78) / 790)
      ph.style.transform = `translate(${((vw - 372 * ps) / 2).toFixed(1)}px, 4px) scale(${ps.toFixed(4)})`
      ph.style.setProperty('--ph-tilt', '0deg')
      note.style.cssText = `top:${Math.round(790 * ps + 14)}px`
    } else {
      ww = WW; wh = WH
      const s = Math.min(vw, 1240) / WW
      const x0 = (vw - WW * s) / 2
      view.style.height = `${Math.round((WH + 56) * s)}px`
      mb.style.transform = `translate(${x0.toFixed(2)}px, 0) scale(${s.toFixed(4)})`
      // The phone stands in front of the window's lower right corner, inside
      // the window's width with room for its tilt, and its sentence is on the
      // window beside it.
      const ps = s * 0.8, px = x0 + (WW - 360) * s, py = (WH + 56 - 790 * 0.8) * s
      ph.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) scale(${ps.toFixed(4)})`
      ph.style.removeProperty('--ph-tilt')
      note.style.cssText = `right:${(vw - px + 22 * s).toFixed(1)}px;top:${(py + 170 * s).toFixed(1)}px;transform:scale(${s.toFixed(4)})`
    }
    mb.style.width = `${ww}px`; mb.style.height = `${wh}px`
    note.classList.toggle('small', narrow)
    view.classList.toggle('mb-crop', narrow)
  }
  const relayout = () => { layout(); follow(); if (reduce.matches) stillCallout() }
  addEventListener('resize', relayout)

  // A callout: a white card with one sentence, a thick line from it, and at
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
  const SURFACE_SAYS = 'Agents answer with live components: tiles, charts and tables that you can click.'
  function stillCallout() {
    clearCallouts()
    showCallout('.mb-scene.on .mb-surf-chart', SURFACE_SAYS, 'box', 'left')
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

  // Which glyph on the rail is lit: Home, or the board's door.
  function door(open) {
    win.classList.toggle('mb-door-on', open)
    const rail = $$('.ac-rail-stack .ac-rail-btn')
    rail.forEach((el, n) => el.classList.toggle('sel', n === (open ? 2 : 0)))
  }

  function setScene(id) {
    clone.dataset.scene = id
    $$('.mb-scene').forEach((el) => el.classList.toggle('on', el.dataset.s === id))
    $$('.ac-row').forEach((r) => r.classList.toggle('sel', r.dataset.chat === id))
    clone.querySelector('.mb-title').textContent = TITLES[id]
    door(false)
    clearCallouts()
  }

  const show = (id, n) => {
    sceneEl(id).querySelectorAll(`[data-beat="${n}"]`).forEach((el) => { el.hidden = false; el.classList.add('ac-enter') })
    follow(true)
  }
  const reset = (id) => sceneEl(id).querySelectorAll('[data-beat]').forEach((el) => { el.hidden = true; el.classList.remove('ac-enter') })

  // Scene 1: the agent answers with a surface. Its bars grow, and its table
  // sorts by another column, as a click on the column would sort it.
  const sortTable = (root, by) => {
    const order = [...SLOW].sort((a, b) => (by === 'at' ? a.at.localeCompare(b.at) : b.ms - a.ms)).map((r) => r.at)
    root.querySelectorAll('.mb-tr[data-at]').forEach((row) => row.style.setProperty('--i', order.indexOf(row.dataset.at)))
    root.querySelectorAll('.mb-th span').forEach((h) => h.classList.toggle('sorted', h.dataset.col === by))
    root.querySelectorAll('.mb-th i').forEach((i) => i.remove())
    root.querySelector(`.mb-th [data-col="${by}"]`).insertAdjacentHTML('beforeend', '<i></i>')
  }
  $$('.mb-table').forEach((table) => table.querySelectorAll('.mb-th [data-col]').forEach((h) => h.addEventListener('click', () => sortTable(table, h.dataset.col))))
  async function playPerf(pass, wait) {
    const el = sceneEl('perf')
    reset('perf'); el.classList.remove('ac-drawn'); sortTable(el, 'ms')
    await wait(600, pass); show('perf', 1)
    await wait(900, pass)
    await say(pass, wait, '.ac-side-card .ac-rows', 'Chats from every machine that you own, on your tailnet or over SSH, in one list.', 'box', 'right', 3000)
    show('perf', 2)
    await wait(1400, pass); show('perf', 3)
    await wait(300, pass); el.classList.add('ac-drawn')
    await wait(1600, pass)
    await say(pass, wait, '.mb-scene.on .mb-surf-chart', SURFACE_SAYS, 'box', 'left', 3200)
    show('perf', 4)
    await wait(800, pass); sortTable(el, 'at')
    await say(pass, wait, '.mb-scene.on .mb-th .sorted', 'This table sorts when you click a column.', 'ring', 'left', 2400)
    sortTable(el, 'ms')
    await say(pass, wait, '.mb-scene.on .mb-btn.primary', 'A press on a button goes back to the agent as your answer.', 'ring', 'left', 2800)
    await wait(600, pass)
  }

  // Scene 2: Claude Code on gpu-box, with the dev server beside it.
  async function typeOut(el, pass, wait) {
    const text = el.dataset.text
    for (let i = 1; i <= text.length; i++) { await wait(26, pass); el.textContent = text.slice(0, i) }
    el.classList.add('done')
  }
  async function playTerm(pass, wait) {
    const el = sceneEl('term')
    const lines = [...el.querySelectorAll('.tl')].sort((a, b) => a.dataset.t - b.dataset.t)
    lines.forEach((l) => { l.hidden = true })
    el.querySelectorAll('.t-type').forEach((t) => { t.textContent = ''; t.classList.remove('done') })
    el.querySelectorAll('.until-4').forEach((u) => { u.hidden = false })
    let at = 0, told = false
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
        const co = showCallout('.mb-scene.on .ac-term.focused .ac-term-tab', 'These terminals run on gpu-box, which BuildDog reaches over SSH.', 'ring', 'below')
        setTimeout(() => hideCallout(co), 3400)
      }
    }
    await wait(600, pass)
    await say(pass, wait, '.mb-scene.on .ac-term.focused', 'Any chat can be a terminal that runs your own coding agent.', 'box', 'right', 2800)
    await wait(400, pass)
  }

  // Scene 3: the board. Each tool call that the agent makes changes the
  // board's data, and the window and the phone both draw the change.
  const boards = [clone.querySelector('.mb-door'), ph.querySelector('.ph-board')]
  const cardHtml = (c, working) => `<div class="mb-card ac-enter" data-card="${c.id}"><span>${c.title}</span><small><code>${c.tag}</code>${working ? `<span class="mb-working">${ICON.claude}${WORKING}</span>` : ''}</small></div>`
  function board(state) {
    for (const root of boards) {
      let open = 0, total = 0
      for (const id of ['next', 'doing', 'done']) {
        const col = root.querySelector(`[data-lane="${id}"]`)
        const ids = state[id] || []
        const box = col.querySelector('.mb-col-cards')
        const have = [...box.children].map((c) => c.dataset.card)
        if (have.join() !== ids.join()) box.innerHTML = ids.map((cid) => cardHtml(BOARD_CARDS.find((c) => c.id === cid), id === 'doing' && cid === 'retry')).join('')
        col.querySelector('b').textContent = ids.length
        total += ids.length
        if (id !== 'done') open += ids.length
      }
      root.querySelector('.mb-open').textContent = open
      root.querySelector('.mb-progress i').style.width = `${total ? ((total - open) / total) * 100 : 0}%`
    }
  }
  const tap = ph.querySelector('.ph-tap')
  function tapOn(sel) {
    const el = ph.querySelector(sel), r = el.getBoundingClientRect(), sr = ph.querySelector('.ph-screen').getBoundingClientRect(), k = sr.width / 350
    tap.style.left = `${((r.left + r.width * 0.5 - sr.left) / k).toFixed(1)}px`; tap.style.top = `${((r.top + r.height * 0.5 - sr.top) / k).toFixed(1)}px`
    tap.classList.remove('on'); void tap.offsetWidth; tap.classList.add('on')
  }
  function resetPhone() {
    ph.classList.remove('on'); note.classList.remove('on'); stage.classList.remove('ph-over'); tap.classList.remove('on')
  }
  async function playBoard(pass, wait) {
    reset('board'); resetPhone(); board({ done: ['freeze'] })
    await wait(600, pass); show('board', 1)
    await wait(1100, pass); show('board', 2); board({ next: ['retry'], done: ['freeze'] })
    await wait(1000, pass); show('board', 3); board({ next: ['retry', 'notes', 'soak'], done: ['freeze'] })
    await wait(900, pass)
    await say(pass, wait, '.mb-scene.on .ac-steps', 'The agent works the board through the extension’s tools.', 'box', 'right', 2600)
    point('.mb-rail-door')
    await wait(1000, pass); click()
    await wait(250, pass); door(true)
    await wait(700, pass); cursor.classList.remove('on')
    await say(pass, wait, '.mb-rail-door', 'Extensions open full screen, from their own place on the rail.', 'ring', 'right', 2800)
    show('board', 4); board({ next: ['notes', 'soak'], doing: ['retry'], done: ['freeze'] })
    await wait(900, pass)
    await say(pass, wait, '.mb-door [data-lane="doing"] .mb-card', 'The agent moves the cards while you watch.', 'box', 'right', 2600)
    await say(pass, wait, '.mb-door .mb-dsecs', 'Its list joins the boards from every machine that you own.', 'box', 'right', 3000)
    // The phone comes up with the same board. The agent's next move shows on
    // both, and then a tap on the phone moves a card on both.
    ph.classList.add('on'); stage.classList.add('ph-over')
    await wait(1300, pass); note.classList.add('on')
    await wait(1200, pass); show('board', 5); board({ next: ['notes'], doing: ['retry'], done: ['soak', 'freeze'] })
    await wait(1800, pass); tapOn('[data-card="notes"]')
    await wait(450, pass); board({ doing: ['retry', 'notes'], done: ['soak', 'freeze'] })
    await wait(2600, pass); show('board', 6)
    note.classList.remove('on')
    await wait(300, pass); ph.classList.remove('on'); stage.classList.remove('ph-over')
    await wait(1300, pass)
  }

  // The still that the window rests in with reduced motion: the answer with
  // its surface, finished.
  function still() {
    resetPhone()
    for (const id of ['perf', 'board']) for (let n = 1; n <= 6; n++) show(id, n)
    sceneEl('perf').classList.add('ac-drawn')
    board({ next: ['notes'], doing: ['retry'], done: ['soak', 'freeze'] })
    setScene('perf')
    follow()
    cursor.classList.remove('on')
    stillCallout()
  }

  layout()
  resetPhone()
  setScene('perf')
  scenePlayer(stage, {
    still,
    async play(pass, wait) {
      for (;;) {
        setScene('perf'); await playPerf(pass, wait)
        setScene('term'); await playTerm(pass, wait)
        setScene('board'); await playBoard(pass, wait)
      }
    },
  })
}
