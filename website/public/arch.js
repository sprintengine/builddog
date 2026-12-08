// The architecture section: a 2D drawing that plays in six steps while it is
// on screen. In the first three steps the network grows: the servers appear,
// then the clients, and then the line that joins them. In the last three,
// one server sends an extension's panel, a release board, to the four
// clients as A2UI data. Each client draws it inside the app in its own
// style, and a card that is dragged on the phone moves on every other
// device through the server.
//
// The drawing is laid out in its own units and scaled to fit the page. It
// has a wide layout and a narrow one. One clock drives it, so that it can
// stop when it is off screen, and so that a click on the bar can jump to a
// step.
{
  const host = document.getElementById('arch')
  const fit = host.parentNode
  const section = host.closest('section')
  const steps = [...section.querySelectorAll('.ar-steps li')]
  const bar = section.querySelector('.ar-bar')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const NS = 'http://www.w3.org/2000/svg'
  const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild }
  const svg = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n }

  // The servers, the clients, and the extension: a release board. Its code is
  // the SDK's own API for a panel that the server owns, and its messages are
  // the envelopes and the A2UI 1.0 messages that the server and a client
  // exchange, shortened with an ellipsis where they repeat.
  const SRV = [['build-box', 'Linux', 3, 'box'], ['orbit-dev', 'Container', 2, 'hex'], ['cloud-vm', 'Linux', 4, 'box'], ['mac-mini', 'macOS', 2, 'box']]
  const WAYS = ['SSH', 'Tailscale', 'Tailscale']
  const CARDS = { sync: ['Sync engine', 'claude', 0, 'warning', '3/6', '12m'], search: ['Search API', 'codex', 0, 'warning', '5/6', '40m'], retry: ['Retry queue', 'codex', 0, 'success', '6/6', '2h'], dark: ['Dark mode', 'claude', 0, 'success', '6/6', '3h'], login: ['Login fix', 'claude', 1, 'success', '6/6', '1d'] }
  const LANES = [['In progress', ['sync', 'search']], ['In review', ['retry', 'dark']], ['Ready to ship', ['login']]]
  const CODE = `import { action, AgentIcon, Badge, bind, Board, BoardCard,
  definePanel, each, Icon, Lane, RelativeTime,
} from '@builddog/extension-sdk/surfaces'

const card = BoardCard({
  cardId: bind('key'), title: bind('title'),
  draggable: true, children: [
    AgentIcon({ cli: bind('agent') }),
    Icon({ name: bind('pr'), tone: bind('tone') }),
    Badge({ text: bind('checks'), tone: bind('tone') }),
    RelativeTime({ at: bind('at') }),
  ] })
const layout = Board({
  label: 'Release 2.4', onMove: action('card.move'),
  children: each('/lanes', 'key', Lane({
    laneId: bind('key'), title: bind('title'),
    children: each('cards', 'key', card) })) })

export const board = definePanel({ id: 'release', layout,
  load, actions: { 'card.move': ({ context, model }) => {
    const { cardId, toLaneId } = context.$event as Move
    model.update((draft) => {
      lane(draft, toLaneId).cards.push(take(draft, cardId))
    })
  } } })`.split('\n')
  const MSG = `{ "surface": "release", "revision": 4, "appliedEdit": 0,
  "messages": [{ "version": "1.0", "createSurface": {
    "surfaceId": "release",
    "catalogId": "builddog/catalog/7",
    "dataModel": { "lanes": [ …,
      { "key": "review", "title": "In review",
        "cards": [{ "key": "retry",
          "title": "Retry queue", "agent": "codex",
          "pr": "pull-request", "tone": "success",
          "checks": "6/6", "at": 1796638800000 }, … ] },
      … ] } } }] }

{ "surface": "release", "revision": 4, "appliedEdit": 0,
  "messages": [{ "version": "1.0", "updateComponents": {
    "surfaceId": "release", "components": [
      { "id": "root", "component": "Board",
        "label": "Release 2.4",
        "onMove": { "event": { "name": "card.move" } },
        "children": { "componentId": "root_item",
          "path": "/lanes", "key": "key" } },
      { "id": "root_item", "component": "Lane",
        "laneId": { "@path": "key" }, … },
      … ] } }] }`.split('\n')
  const MSG2 = `// The phone sends the move.
{ "surface": "release", "edit": 1, "revision": 4,
  "message": { "version": "1.0", "action": {
    "name": "card.move", "surfaceId": "release",
    "sourceComponentId": "root",
    "timestamp": "2026-12-07T10:24:09.120Z",
    "context": { "$event": { "cardId": "retry",
      "fromLaneId": "review", "toLaneId": "ready",
      "index": 1, "beforeCardId": null } } } } }

// The server sends the two lanes that changed.
{ "surface": "release", "revision": 5, "appliedEdit": 1,
  "messages": [
    { "version": "1.0", "updateDataModel": {
      "surfaceId": "release", "path": "/lanes/1/cards",
      "value": [{ "key": "dark", … }] } },
    { "version": "1.0", "updateDataModel": {
      "surfaceId": "release", "path": "/lanes/2/cards",
      "value": [{ "key": "login", … },
        { "key": "retry", … }] } }] }`.split('\n')
  const UP = 10 // The lines of MSG2 that the phone sends.
  const HANDLER = 19 // The line of CODE at which the panel and its handler start.
  const json = (lines) => lines.map((l) => `<span>${l.startsWith('//') ? `<s>${l}</s>` : l.replace(/"([^"]+)"(:)?/g, (m, k, c) => (c ? `<b>"${k}"</b>:` : `<i>"${k}"</i>`)).replace(/\b(true|false|null|\d+)\b(?![^<]*<\/[bi]>)/g, '<u>$1</u>')}\n</span>`).join('')
  const ts = (lines) => lines.map((l) => `<span>${l.replace(/('[^']*')|\b(import|from|const|export|as)\b|\b([A-Z]\w+|definePanel|each|bind|action|update)\b/g, (m, str, kw) => (str ? `<i>${m}</i>` : kw ? `<s>${m}</s>` : `<b>${m}</b>`))}\n</span>`).join('')

  const DOG = '<img src="brand/hound-mono-on-dark.svg" alt="" />'
  const HOUND = '<img src="brand/hound-color.svg" alt="" />'
  // The agents' marks are the ones that the page already draws.
  const MARK = { claude: typeof ICON === 'undefined' ? '' : ICON.claude, codex: typeof ICON === 'undefined' ? '' : ICON.codex || '' }
  const PR = ['<svg viewBox="0 0 12 12"><circle cx="3.2" cy="2.8" r="1.5"/><circle cx="3.2" cy="9.2" r="1.5"/><circle cx="8.8" cy="9.2" r="1.5"/><path d="M3.2 4.3v3.4M8.8 7.7V5.2a2 2 0 0 0-2-2H5.8M7 1.9 5.7 3.2 7 4.5"/></svg>', '<svg viewBox="0 0 12 12"><circle cx="3.2" cy="2.8" r="1.5"/><circle cx="3.2" cy="9.2" r="1.5"/><circle cx="8.8" cy="6.8" r="1.5"/><path d="M3.2 4.3v3.4M3.3 4.3c.5 1.7 1.9 2.5 4 2.5"/></svg>']
  const EXT = '<svg viewBox="0 0 12 12"><path d="M1.8 1.8h3.4v3.4H1.8zM1.8 6.8h3.4v3.4H1.8zM6.8 6.8h3.4v3.4H6.8zM8.5 1.2l2.3 2.3-2.3 2.3-2.3-2.3z"/></svg>'
  // The board, which every client draws from the same data, and the app that
  // it is a panel of: the rail, the chats and the tabs, drawn quietly.
  const board = `<div class="bd">${LANES.map(([t, ks]) => `<section><h6 class="p">${t}<small>${ks.length}</small></h6><div class="cs">${ks.map((k) => { const [title, cli, merged, tone, checks, age] = CARDS[k]; return `<div class="cd p" data-k="${k}"><b>${title}</b><p><i class="ag">${MARK[cli]}</i><i class="pr${merged ? ' m' : ''}">${PR[merged]}</i><em class="t-${tone}">${checks}</em><time>${age}</time></p></div>` }).join('')}</div></section>`).join('')}</div>`
  const app = `<div class="app"><div class="rl">${HOUND}<i></i><i></i><i></i><i></i></div><div class="sb">${'<i></i>'.repeat(7)}</div><div class="ws"><div class="tabs"><span><i></i></span><span class="on">${EXT}Release board</span><span><i></i></span></div><div class="pn">${board}</div></div></div>`
  const CLI = [
    ['Mac app', '<path d="M5 5.5h14v10H5zM2.5 18.5h19"/>', `<div class="ar-ui ar-mac ar-mv"><div class="tb"><i></i><i></i><i></i><u></u></div>${app}</div>`],
    ['Windows app', '<path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z"/>', `<div class="ar-ui ar-win ar-mv"><div class="tb">${HOUND}<u></u><svg viewBox="0 0 66 22"><path d="M7 11.5h8M29 7.5h8v8h-8zM51 7.5l8 8M59 7.5l-8 8"/></svg></div>${app}</div>`],
    ['Phone', '<rect x="7" y="2.5" width="10" height="19" rx="2.6"/><path d="M10.5 18.5h3"/>', `<div class="ar-ui ar-ph ar-mv"><div class="sc"><i class="cam"></i><div class="st"><b>10:24</b><svg viewBox="0 0 36 10"><path class="f" d="M0 6.5h2V10H0zM3.2 4.5h2V10h-2zM6.4 2.5h2V10h-2zM9.6.5h2V10h-2z"/><path d="M15 3.9a5.6 5.6 0 0 1 7.6 0M16.7 6a3.2 3.2 0 0 1 4.2 0"/><circle class="f" cx="18.8" cy="8.3" r="1.1"/><rect x="26" y="1.7" width="8.6" height="6.6" rx="2"/><rect class="f" x="27.3" y="3" width="5" height="4" rx="1"/></svg></div><div class="hd"><svg viewBox="0 0 12 12"><path d="M7.5 2.5 4 6l3.5 3.5"/></svg><b>Release board</b></div><div class="pn">${board}</div><i class="hm"></i></div></div>`],
    ['Browser', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>', `<div class="ar-ui ar-web ar-mv"><div class="bt"><span>${HOUND}BuildDog</span><i></i></div><div class="tb"><svg viewBox="0 0 24 10"><path d="M5 1L1 5l4 4M1 5h8M19 1l4 4-4 4M23 5h-8"/></svg><code>build-box:7777</code></div>${app}</div>`],
  ]

  host.innerHTML = `<svg class="ar-links"><g data-g="a"></g><g data-g="b"></g><g data-g="r"></g><g data-g="pk"></g></svg><div class="ar-frame ar-mv"></div>`
    + SRV.map(([name, os, n, k]) => `<div class="ar-srv ar-mv ar-pop" data-k="${k}"><i class="ar-sm">${DOG}</i><p><b>${name}</b><em>${os}</em><span><u>${n}</u> agents<s> running</s></span></p></div>`).join('')
    + WAYS.map((w) => `<div class="ar-pill ar-mv ar-pop"><span>${w}</span></div>`).join('')
    + `<div class="ar-code ar-mv"><h6>release-board/src/main.ts</h6><pre>${ts(CODE)}</pre></div><div class="ar-json ar-mv"><pre class="m1">${json(MSG)}</pre><pre class="m2">${json(MSG2)}</pre></div>`
    + CLI.map(([name, icon, ui]) => `${ui}<div class="ar-cm ar-mv ar-pop"><svg viewBox="0 0 24 24">${icon}</svg></div><div class="ar-cn ar-mv">${name}</div>`).join('')
    + `<i class="ar-tap ar-mv"></i>`
  const q = (s) => [...host.querySelectorAll(s)]
  const frame = q('.ar-frame')[0], srv = q('.ar-srv'), pills = q('.ar-pill'), code = q('.ar-code')[0], jsonEl = q('.ar-json')[0]
  const uis = q('.ar-ui'), marks = q('.ar-cm'), names = q('.ar-cn'), tap = q('.ar-tap')[0]
  const codeLines = q('.ar-code span'), m1 = q('.m1 span'), m2 = q('.m2 span'), m1Pre = q('.m1')[0]
  const [gA, gB, gR, gPk] = q('.ar-links g')

  // The two layouts. Each gives the drawing's size and where everything
  // sits in part A, the network, and in part B, the one server. The drawing
  // keeps one height on a wide page, so that the page below it never moves,
  // and the network sits in the middle of that height. On a narrow page the
  // network is much shorter than the server and the devices, so the drawing
  // is only as tall as the network until part B, and then it grows.
  function geometry(m) {
    if (m === 'w') {
      const c = [136, 408, 680, 952], o = 160
      return { W: 1088, H: 916, c, a: { frame: [12, 44 + o, 520, 92], srv: c.map((x) => [x - 108, 62 + o]), tether: [240, 90 + o, 298, 90 + o], port: [[136, 136 + o], [680, 136 + o], [952, 136 + o]], bus: 312 + o, mark: c.map((x) => [x, 500 + o]), name: c.map((x) => [x, 535 + o]) },
        b: { frame: [60, 0, 968, 528], srv: [80, 14], code: [80, 72, 470, 440], json: [574, 72, 434, 440], emit: [550, 292, 574, 292], port: [544, 528], ui: [[0, 690, 296, 190], [312, 690, 296, 190], [625, 580, 150, 300], [792, 690, 296, 190]], name: [[148, 892], [460, 892], [700, 892], [940, 892]] } }
    }
    const c = [40, 120, 200, 280]
    return { W: 320, H: 1246, HA: 440, c, a: { frame: [0, 8, 160, 122], srv: c.map((x) => [x - 39, 22]), tether: [62, 40, 98, 40], port: [[40, 130], [200, 130], [280, 130]], bus: 250, mark: c.map((x) => [x, 370]), name: c.map((x) => [x, 400]) },
      b: { frame: [0, 0, 320, 762], srv: [10, 8], code: [8, 64, 304, 364], json: [8, 434, 304, 320], emit: [160, 428, 160, 434], port: [160, 762], trunk: 120, ui: [[124, 812, 196, 112], [124, 950, 196, 114], [2, 896, 114, 236], [124, 1090, 196, 130]], name: [[222, 929], [222, 1069], [59, 1138], [222, 1225]] } }
  }

  let G, mode = '', part = 'a', scale = 1
  const box = (n, [x, y, w, h]) => { n.style.left = `${x}px`; n.style.top = `${y}px`; if (w) { n.style.width = `${w}px`; n.style.height = `${h}px` } }

  // Places everything for the part that is showing.
  function arrange() {
    const A = G.a, B = G.b, b = part === 'b'
    box(frame, b ? B.frame : A.frame)
    srv.forEach((s, i) => box(s, b && !i ? B.srv : A.srv[i]))
    srv[0].classList.toggle('row', b)
    pills.forEach((p, i) => { const at = b && !i ? B.port : A.port[i]; box(p, [at[0], at[1] - 10]) })
    box(code, B.code); box(jsonEl, B.json)
    uis.forEach((u, i) => {
      const r = B.ui[i]
      box(u, r)
      box(marks[i], b ? [r[0] + r[2] / 2, r[1] + r[3] / 2] : A.mark[i])
      box(names[i], b ? B.name[i] : A.name[i])
    })
    host.dataset.part = part
  }

  // Draws the links for both parts. In part A the servers and the clients
  // share one line: each server drops to it and each client rises to it, so
  // every client reaches every server and no two links cross. The routes
  // that a pulse takes along it are paths that are never drawn. In part B
  // the four clients hang from the one server.
  const curve = (x1, y1, x2, y2) => { const k = (y2 - y1) * 0.5; return `M${x1},${y1}C${x1},${y1 + k} ${x2},${y2 - k} ${x2},${y2}` }
  let linksA = [], linksB = [], routes = [], portsA = [], portB, tether, emit
  function drawLinks() {
    const A = G.a, B = G.b, r = mode === 'w' ? 28 : 24, by = A.bus
    gA.textContent = ''; gB.textContent = ''; gR.textContent = ''
    const path = (g, d) => g.appendChild(svg('path', { d, pathLength: 1 }))
    tether = path(gA, `M${A.tether[0]},${A.tether[1]}L${A.tether[2]},${A.tether[3]}`)
    const xs = A.mark.map((p) => p[0]), foot = A.mark[0][1] - r
    linksA = A.port.map(([px, py]) => path(gA, `M${px},${py}L${px},${xs.includes(px) ? foot : by}`))
    linksA.push(path(gA, `M${xs[0]},${by}L${xs[3]},${by}`))
    xs.forEach((x) => { if (!A.port.some((p) => p[0] === x)) linksA.push(path(gA, `M${x},${by}L${x},${foot}`)) })
    portsA = xs.map((x) => gA.appendChild(svg('circle', { class: 'ar-jn', cx: x, cy: by, r: 2.6 })))
    routes = []
    A.port.forEach(([px, py]) => xs.forEach((x) => routes.push(path(gR, x === px ? `M${px},${py}L${x},${foot}` : `M${px},${py}L${px},${by}L${x},${by}L${x},${foot}`))))
    emit = path(gB, `M${B.emit[0]},${B.emit[1]}L${B.emit[2]},${B.emit[3]}`)
    const [px, py] = B.port
    linksB = B.ui.map(([x, y, w, h]) => {
      // On a phone one line runs down between the phone and the windows,
      // and branches to each of them.
      if (mode === 'n') { const t = B.trunk, d = x > t ? 1 : -1, my = y + h / 2; return path(gB, `M${px},${py}C${px},${py + 16} ${t},${py + 8} ${t},${py + 26}L${t},${my - 4}Q${t},${my} ${t + 4 * d},${my}`) }
      return path(gB, curve(px, py, x + w / 2, y))
    })
    portB = gB.appendChild(svg('circle', { class: 'ar-port', cx: px, cy: py, r: 3.5 }))
  }

  function layout() {
    const cw = fit.parentNode.clientWidth - parseFloat(getComputedStyle(fit.parentNode).paddingLeft) * 2
    const m = cw >= 860 ? 'w' : 'n'
    if (m !== mode) {
      mode = m; G = geometry(m); host.dataset.m = m
      host.style.width = `${G.W}px`; host.style.height = `${G.H}px`
      drawLinks()
      host.classList.add('ar-fast'); arrange(); if (started) seek(stepAt(T)); host.offsetWidth; host.classList.remove('ar-fast')
    }
    scale = Math.min(cw, m === 'w' ? 1088 : 520) / G.W
    host.style.transform = `scale(${scale})`
    fit.style.width = `${G.W * scale}px`; fitHeight()
  }
  // The drawing's height: the network's own height in part A on a narrow
  // page, and the full height everywhere else.
  function fitHeight() {
    const h = G.HA && shown < 3 ? G.HA : G.H
    fit.style.height = `${h * scale}px`
  }

  // The state that the steps change.
  const add = (n, c = 'in') => n.classList.add(c)
  const drop = (n, c = 'in') => n.classList.remove(c)
  const flash = (n) => { if (fast) return; add(n, 'hot'); setTimeout(() => drop(n, 'hot'), 420) }
  const cardOf = (u, key) => uis[u].querySelector(`[data-k="${key}"]`)
  // Moves a card to a lane on one client, as the new data says. Every card
  // on that client that ends up somewhere else glides there from where it
  // was.
  function place(u, key, lane, front) {
    const cards = [...uis[u].querySelectorAll('.cd')], was = cards.map((c) => [c.offsetLeft, c.offsetTop])
    const card = cardOf(u, key), lanes = [...uis[u].querySelectorAll('.cs')]
    lanes[lane][front ? 'prepend' : 'append'](card)
    lanes.forEach((l) => { l.previousSibling.lastChild.textContent = l.children.length })
    if (fast) return
    add(card, 'mvg'); setTimeout(() => drop(card, 'mvg'), 1000)
    cards.forEach((c, i) => { c.style.transition = 'none'; c.style.transform = `translate(${was[i][0] - c.offsetLeft}px,${was[i][1] - c.offsetTop}px)` })
    host.offsetWidth
    cards.forEach((c) => { c.style.transition = ''; c.style.transform = '' })
  }
  function reset() {
    q('.in, .hot, .gone, .press, .drag, .mvg').forEach((n) => n.classList.remove('in', 'hot', 'gone', 'press', 'drag', 'mvg'))
    uis.forEach((u, i) => place(i, 'retry', 1, true))
    packs.forEach((p) => p.el.remove()); packs = []
    part = 'a'; arrange()
  }
  const centre = (n) => { let x = n.offsetWidth / 2, y = n.offsetHeight / 2; for (let e = n; e && e !== host; e = e.offsetParent) { x += e.offsetLeft + (e === n ? 0 : e.clientLeft); y += e.offsetTop + (e === n ? 0 : e.clientTop) } return [x, y] }

  // Orange marks that travel a link: a dot for a pulse, a dash for a line
  // of the message, and a ring for an event that goes back to the server.
  let packs = [], fast = false
  function send(path, kind, dur, back, wait = 0) {
    if (fast || !path) return
    const n = gPk.appendChild(kind === 'pk' ? svg('rect', { class: 'ar-pk', x: -5, y: -2, width: 10, height: 4, rx: 2 }) : svg('circle', { class: kind === 'ev' ? 'ar-ev' : 'ar-pk', r: kind === 'ev' ? 4.5 : 2.6 }))
    n.style.opacity = 0
    packs.push({ el: n, path, len: path.getTotalLength(), t0: T + wait, dur, back })
  }
  function movePacks() {
    packs = packs.filter((p) => {
      const u = (T - p.t0) / p.dur
      if (u >= 1) { p.el.remove(); return false }
      if (u < 0) return true
      const e = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u)
      const at = p.len * (p.back ? 1 - e : e)
      const a = p.path.getPointAtLength(at), b = p.path.getPointAtLength(Math.min(p.len, at + 1))
      p.el.setAttribute('transform', `translate(${a.x.toFixed(1)},${a.y.toFixed(1)}) rotate(${(Math.atan2(b.y - a.y, b.x - a.x) * 57.3).toFixed(1)})`)
      p.el.style.opacity = Math.min(1, u * 8, (1 - u) * 8)
      return true
    })
  }

  // Each server's count of agents changes now and then. The old number
  // rises out and the new one rises in.
  const counts = SRV.map((s) => s[2])
  let countAt = 6
  function live() {
    if (T > countAt || T < countAt - 6) {
      countAt = T + 3.5
      const i = Math.floor(Math.random() * 4), u = srv[i].querySelector('u')
      counts[i] = counts[i] <= 2 ? 3 : counts[i] >= 5 ? 4 : counts[i] + (Math.random() < 0.5 ? -1 : 1)
      if (fast || !u.animate) { u.textContent = counts[i]; return }
      u.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-55%)' }], { duration: 220, easing: 'ease-in' }).onfinish = () => {
        u.textContent = counts[i]
        u.animate([{ opacity: 0, transform: 'translateY(55%)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
      }
    }
  }

  // The timeline: the time at which each step starts, and what happens when.
  const START = [0, 4.2, 7.6, 12.8, 20, 26.4], END = 35.6
  const cues = []
  const at = (t, fn) => cues.push({ t, fn })
  // Step 1: the servers.
  at(0.3, () => add(srv[0]))
  at(1.0, () => { add(frame); add(tether) })
  at(1.3, () => add(srv[1]))
  at(2.1, () => add(srv[2]))
  at(2.9, () => add(srv[3]))
  // Step 2: the clients.
  CLI.forEach((c, i) => at(4.4 + i * 0.5, () => { add(marks[i]); add(names[i]) }))
  // Step 3: the shared line, and then pulses along it.
  at(7.7, () => linksA.slice(0, 3).forEach((l) => add(l)))
  at(8.1, () => linksA.slice(3).forEach((l) => add(l)))
  at(8.6, () => portsA.forEach((p) => add(p)))
  WAYS.forEach((w, i) => at(8.5 + i * 0.5, () => add(pills[i])))
  for (let t = 10; t < 12.5; t += 0.22) at(t, () => send(routes[Math.floor(Math.random() * 12)], 'dot', 1.6, Math.random() < 0.5))
  // Step 4: one server, its code and the messages.
  at(12.8, () => {
    linksA.concat(tether, portsA).forEach((n) => add(n, 'gone'))
    srv.slice(1).concat(pills.slice(1)).forEach((n) => drop(n))
    part = 'b'; arrange()
  })
  at(13.6, () => { marks.forEach((m) => drop(m)); uis.forEach((u) => add(u)); add(portB) })
  at(13.8, () => linksB.forEach((l) => add(l)))
  at(14.0, () => add(code))
  CODE.forEach((l, i) => at(14.2 + i * 0.07, () => add(codeLines[i])))
  at(16.2, () => { add(jsonEl); add(emit) })
  MSG.forEach((l, i) => at(16.4 + i * 0.13, () => { add(m1[i]); flash(m1[i]) }))
  // Step 5: the messages travel, and each client draws the board.
  MSG.forEach((l, i) => at(20.1 + i * 0.05, () => { flash(m1[i]); if (i % 3 === 0) linksB.forEach((p) => send(p, 'pk', 1.2)) }))
  ;[0, 1, 2, 3].forEach((k) => at(21.5 + k * 0.45, () => uis.forEach((u) => (k ? [...u.querySelectorAll('.cs')[k - 1].children] : u.querySelectorAll('h6')).forEach((n) => add(n)))))
  // Step 6: a card is dragged on the phone, the phone sends the move, and
  // the server sends the lanes that changed.
  at(26.8, () => { box(tap, centre(cardOf(2, 'retry'))); add(tap) })
  at(27.4, () => { add(tap, 'press'); add(cardOf(2, 'retry'), 'drag') })
  at(27.9, () => { place(2, 'retry', 2); box(tap, centre(cardOf(2, 'retry'))) })
  at(29.0, () => { drop(tap, 'press'); drop(cardOf(2, 'retry'), 'drag'); send(linksB[2], 'ev', 1.1, true); add(m1Pre, 'gone'); m2.slice(0, UP).forEach((n) => add(n)) })
  at(29.4, () => drop(tap))
  at(30.1, () => codeLines.slice(HANDLER).forEach((n) => flash(n)))
  at(30.5, () => m2.slice(UP).forEach((n) => { add(n); flash(n) }))
  at(30.9, () => [0, 1, 3].forEach((u) => send(linksB[u], 'pk', 1.1)))
  ;[0, 1, 3].forEach((u, k) => at(32 + k * 0.12, () => { place(u, 'retry', 2); flash(cardOf(u, 'retry')) }))
  at(END - 0.5, () => add(host, 'out'))
  cues.sort((a, b) => a.t - b.t)

  // The clock. It runs only while the section is on screen.
  let T = 0, next = 0, last = 0, raf = 0, seen = false, started = false, shown = -1
  const stepAt = (t) => START.reduce((n, s, i) => (t >= s ? i : n), 0)
  function caption() {
    const n = stepAt(T)
    if (n !== shown) { shown = n; steps.forEach((li, i) => li.classList.toggle('on', i === n)); fitHeight() }
    fills.forEach((f, i) => { f.style.transform = `scaleX(${i < n ? 1 : i > n ? 0 : Math.min(1, (T - START[n]) / ((START[n + 1] || END - 0.5) - START[n]))})` })
  }
  // Jumps to the start of a step, with everything before it already done.
  function seek(n, to = START[n]) {
    fast = true; host.classList.add('ar-fast'); drop(host, 'out')
    reset()
    next = 0; T = to
    while (next < cues.length && cues[next].t < to) cues[next++].fn()
    host.offsetWidth; host.classList.remove('ar-fast'); fast = false
    caption()
  }
  function frameStep(now) {
    raf = 0
    if (!seen || document.hidden || reduce.matches) return
    T += Math.min(0.05, (now - last) / 1000); last = now
    if (T >= END) seek(0)
    while (next < cues.length && cues[next].t <= T) cues[next++].fn()
    movePacks(); live(); caption()
    raf = requestAnimationFrame(frameStep)
  }
  const wake = () => { if (!raf && seen && !reduce.matches) { last = performance.now(); raf = requestAnimationFrame(frameStep) } }

  bar.innerHTML = steps.map((s, i) => `<button type="button" aria-label="Show step ${i + 1}"><i><b></b></i></button>`).join('')
  const fills = [...bar.querySelectorAll('b')]
  bar.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !reduce.matches) { seek([...bar.children].indexOf(b)); wake() } })

  // With reduced motion the finished picture is shown, and the steps are a
  // list beside it.
  function start() {
    section.classList.toggle('ar-still', reduce.matches)
    layout()
    started = true
    if (reduce.matches) { seek(5, END - 1); T = 0; steps.forEach((li) => li.classList.add('on')) } else { seek(0); wake() }
  }
  addEventListener('resize', layout)
  document.addEventListener('visibilitychange', wake)
  reduce.addEventListener('change', start)
  new IntersectionObserver((es) => { seen = es[es.length - 1].isIntersecting; wake() }, { rootMargin: '-10% 0px' }).observe(fit)
  start()
}
