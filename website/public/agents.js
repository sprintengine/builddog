// The agents section. Each agent is a cube that is painted live, brush stroke
// by brush stroke, into the night picture. Its mark is drawn afterwards, flat
// and unpainted, so that nobody's logo is altered. A cube turns toward the
// pointer, is pushed aside by it, and can be picked up and thrown.
import * as THREE from 'three'
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js'
import { pace, painter, renderer } from './paint.js'
{
  const field = document.getElementById('ag-field')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const tile = (d, w = 2.1) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5" stroke-width="2"/><path d="${d}" stroke-width="${w}"/></svg>`
  // The Gemini mark: a four-pointed sparkle with concave sides, in
  // Gemini's gradient.
  const GEMINI = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><defs><linearGradient id="ag-gem" x1="2" y1="21" x2="22" y2="3" gradientUnits="userSpaceOnUse"><stop stop-color="#4285f4"/><stop offset=".5" stop-color="#9b72cb"/><stop offset="1" stop-color="#d96570"/></linearGradient></defs><path fill="url(#ag-gem)" d="M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81"/></svg>'
  const TOKENS = [
    ['Claude Code', ICON.claude],
    ['Codex', ICON.codex],
    ['Cursor', tile('M9.25 7.75L15.5 12.1L12.4 13L11.2 16.25L9.25 7.75Z', 1.9)],
    ['OpenCode', '<svg viewBox="112 80 288 352" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M384 416H128V96H384V416ZM320 160H192V352H320V160Z"/><path d="M320 224V352H192V224H320Z" fill-opacity=".55"/></svg>'],
    ['Grok', tile('M14.75 7.75L9.25 16.25M9.25 7.75L12 12')],
    ['Kimi Code', tile('M9.25 7.75V16.25M15 7.75L9.25 13.25M11.6 11L15 16.25')],
    ['Z.AI', tile('M8.25 8.5H15.75L8.25 15.5H15.75')],
    ['Antigravity', tile('M8 16.25L12 7.75L16 16.25M9.4 13.25H14.6')],
    ['Gemini CLI', GEMINI],
    ['ACP', '<b>ACP</b>'],
  ]
  // The colour of each cube, and of the mark on it when the mark is one ink.
  const LOOK = [['#fff0d2', ''], ['#1f9c94', '#ffffff'], ['#ffc02e', '#190d08'], ['#a77df5', '#190d08'], ['#ff4d22', '#ffffff'], ['#fff0d2', '#190d08'], ['#4b78f0', '#ffffff'], ['#ff8fa3', '#190d08'], ['#fff0d2', ''], ['#ffc02e', '#190d08']]
  const WIDE = [[0.09, 0.3], [0.28, 0.24], [0.47, 0.32], [0.66, 0.22], [0.86, 0.3], [0.18, 0.74], [0.37, 0.7], [0.56, 0.76], [0.75, 0.68], [0.93, 0.76]]
  const TALL = [[0.2, 0.1], [0.52, 0.13], [0.82, 0.09], [0.34, 0.36], [0.7, 0.36], [0.18, 0.61], [0.5, 0.62], [0.82, 0.6], [0.33, 0.87], [0.69, 0.87]]

  let W = 0, H = 0, tall = false, toks = [], pointer = null, grabbed = null, seen = false, ticking = false, last = 0

  // ---- the picture
  const host = document.getElementById('agents'), canvas = host.querySelector('canvas')
  let ox = 0, oy = 0
  const gl = renderer(canvas, { antialias: true })
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 1, 100)
  scene.add(new THREE.HemisphereLight('#dfe6ff', '#38306a', 1.9))
  const moon = new THREE.DirectionalLight('#fff0c4', 3); moon.position.set(5, 7, 6); scene.add(moon)
  const P = gl && painter({ host, gl, scene, cam, image: 'night', horizon: 0.6, fit: (w) => ({ x: w < 760 ? 0.42 : 0.8, y: 1, px: 60, feet: 0.9 }) })
  const geo = new RoundedBoxGeometry(1, 1, 1, 4, 0.12), sheet = new THREE.PlaneGeometry(0.7, 0.7)
  function cube(i) {
    const g = new THREE.Group(); g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: LOOK[i][0], roughness: 0.7 })))
    // The mark is on layer 1, which the painter never sees.
    const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = c.height = 320
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8
    const m = new THREE.Mesh(sheet, new THREE.MeshBasicMaterial({ map: tx, transparent: true })); m.position.z = 0.503; m.layers.set(1); g.add(m); scene.add(g)
    const mark = TOKENS[i][1], ink = LOOK[i][1] || '#190d08'
    if (mark.startsWith('<b>')) { x.fillStyle = ink; x.font = "800 138px 'Clone Inter', Inter, sans-serif"; x.textAlign = 'center'; x.textBaseline = 'middle'; x.letterSpacing = '-6px'; x.fillText('ACP', 157, 168) }
    else { const im = new Image(); im.onload = () => { const k = Math.min(300 / im.width, 300 / im.height), w = im.width * k, h = im.height * k; x.drawImage(im, 160 - w / 2, 160 - h / 2, w, h); tx.needsUpdate = true; paint(performance.now()) }
      const vb = mark.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number); im.src = 'data:image/svg+xml,' + encodeURIComponent(mark.replace('<svg', `<svg xmlns="http://www.w3.org/2000/svg" width="${320 * vb[2] / Math.max(vb[2], vb[3])}" height="${320 * vb[3] / Math.max(vb[2], vb[3])}"`).replaceAll('currentColor', ink)) }
    return g
  }
  function paint(now) {
    if (!P?.ready || !toks.length) return
    P.paint(now / 1000); cam.layers.set(1); gl.render(scene, cam); cam.layers.set(0); canvas.style.opacity = 1
  }

  async function build() {
    // Without WebGL each cube is a flat tile, which moves in the same way.
    field.innerHTML = TOKENS.map(([name, mark], i) => `<button class="tk" type="button" aria-label="${name}">${gl ? '' : `<span class="tk-flat" style="background:${LOOK[i][0]};color:${LOOK[i][1] || '#190d08'}">${mark}</span>`}<span class="tk-n">${name}</span></button>`).join('')
    // One cube at a time, so that scrolling stays smooth meanwhile.
    const cubes = []
    if (gl) for (let i = 0; i < TOKENS.length; i++) { cubes.push(cube(i)); await new Promise((r) => setTimeout(r)) }
    toks = [...field.children].map((el, i) => ({ el, cube: cubes[i], i, x: 0, y: 0, vx: 0, vy: 0, rx: 0, ry: 0, ph: i * 1.7 }))
    place(true); await new Promise((r) => setTimeout(r))
    P?.start()
    toks.forEach((t) => {
      t.el.addEventListener('pointerdown', (e) => { grabbed = t; t.el.setPointerCapture(e.pointerId); t.el.classList.add('held'); track(e); wake() })
      const drop = () => { if (grabbed === t) grabbed = null; t.el.classList.remove('held') }
      t.el.addEventListener('pointerup', drop)
      t.el.addEventListener('pointercancel', drop)
    })
    field.addEventListener('pointermove', track)
    field.addEventListener('pointerleave', () => { if (!grabbed) pointer = null })
  }
  function track(e) {
    const r = field.getBoundingClientRect(), now = performance.now()
    const x = e.clientX - r.left, y = e.clientY - r.top
    const dt = pointer ? Math.max(1, now - pointer.at) : 16
    pointer = { x, y, vx: pointer ? (x - pointer.x) / dt : 0, vy: pointer ? (y - pointer.y) / dt : 0, at: now }
  }
  // Each token's home, and its size, from the field's size.
  function place(jump) {
    W = field.clientWidth; H = field.clientHeight
    if (P) {
      P.size(); const a = host.getBoundingClientRect(), b = field.getBoundingClientRect(); ox = b.left - a.left; oy = b.top - a.top
      cam.fov = Math.atan(P.H / 2 / 1500) * 360 / Math.PI; cam.aspect = P.W / P.H; cam.near = 100; cam.far = 4000; cam.position.set(0, 0, 1500); cam.updateProjectionMatrix(); cam.updateMatrixWorld()
    }
    tall = W < 760
    const spots = tall ? TALL : WIDE
    const base = tall ? Math.min(92, W * 0.24) : Math.min(150, W * 0.112)
    toks.forEach((t) => {
      t.r = (base * (t.i % 3 === 0 ? 1.08 : 1)) / 2
      t.hx = Math.min(W - t.r - 6, Math.max(t.r + 6, spots[t.i][0] * W)); t.hy = spots[t.i][1] * H
      t.el.style.setProperty('--s', `${(t.r * 2).toFixed(1)}px`)
      if (jump) { t.x = t.hx; t.y = t.hy }
      draw(t)
    })
  }
  const draw = (t) => {
    t.el.style.transform = `translate3d(${(t.x - t.r).toFixed(2)}px, ${(t.y - t.r).toFixed(2)}px, 0)`
    if (!t.cube) return
    t.cube.position.set(ox + t.x - P.W / 2, P.H / 2 - oy - t.y, 0)
    t.cube.rotation.set(-t.rx * Math.PI / 180 + 0.12, t.ry * Math.PI / 180, 0)
    t.cube.scale.setScalar(t.r * 1.5)
  }
  const clamp = (v, m) => Math.max(-m, Math.min(m, v))

  const due = pace()
  function frame(now) {
    if (!seen || document.hidden || reduce.matches) { ticking = false; return }
    // A cube in the hand follows it on every frame.
    if (!due(now) && !grabbed) { requestAnimationFrame(frame); return }
    const dt = Math.min(34, now - last), ease = (k) => 1 - Math.pow(1 - k, dt / 16.7)
    last = now
    for (const t of toks) {
      // The place that the token drifts round, which moves slowly by itself.
      const tx = t.hx + Math.sin(now * 0.00042 + t.ph) * (tall ? 7 : 16)
      const ty = t.hy + Math.cos(now * 0.00051 + t.ph * 2) * (tall ? 8 : 14)
      if (t === grabbed && pointer) {
        const nx = t.x + (pointer.x - t.x) * ease(0.3), ny = t.y + (pointer.y - t.y) * ease(0.3)
        t.vx = (nx - t.x) / dt; t.vy = (ny - t.y) / dt
        t.x = nx; t.y = ny
      } else {
        let ax = (tx - t.x) * 0.000028 - t.vx * 0.0034
        let ay = (ty - t.y) * 0.000028 - t.vy * 0.0034
        if (pointer && !grabbed) {
          const dx = t.x - pointer.x, dy = t.y - pointer.y, d = Math.hypot(dx, dy) || 1, reach = t.r + 46
          if (d < reach) {
            const push = (1 - d / reach) * (0.0016 + Math.hypot(pointer.vx, pointer.vy) * 0.0022)
            ax += (dx / d) * push; ay += (dy / d) * push
          }
        }
        t.vx += ax * dt; t.vy += ay * dt
        t.x += t.vx * dt; t.y += t.vy * dt
        if (t.x < t.r) { t.x = t.r; t.vx = Math.abs(t.vx) * 0.5 } else if (t.x > W - t.r) { t.x = W - t.r; t.vx = -Math.abs(t.vx) * 0.5 }
        if (t.y < t.r) { t.y = t.r; t.vy = Math.abs(t.vy) * 0.5 } else if (t.y > H - t.r) { t.y = H - t.r; t.vy = -Math.abs(t.vy) * 0.5 }
      }
    }
    // Two tokens that touch push each other apart.
    for (let a = 0; a < toks.length; a++) for (let b = a + 1; b < toks.length; b++) {
      const p = toks[a], q = toks[b], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 1, gap = p.r + q.r + 4 - d
      if (gap <= 0) continue
      const ux = dx / d, uy = dy / d, pm = p === grabbed ? 0 : q === grabbed ? 1 : 0.5
      p.x -= ux * gap * pm; p.y -= uy * gap * pm; q.x += ux * gap * (1 - pm); q.y += uy * gap * (1 - pm)
      const rel = (q.vx - p.vx) * ux + (q.vy - p.vy) * uy
      if (rel < 0) { p.vx += ux * rel * pm * 1.4; p.vy += uy * rel * pm * 1.4; q.vx -= ux * rel * (1 - pm) * 1.4; q.vy -= uy * rel * (1 - pm) * 1.4 }
    }
    for (const t of toks) {
      // The face turns toward the pointer, and leans the way the token moves.
      let wantX = Math.sin(now * 0.0007 + t.ph) * 9, wantY = Math.cos(now * 0.0006 + t.ph) * 12
      if (pointer) { wantY = clamp((pointer.x - t.x) / 9, 30); wantX = clamp(-(pointer.y - t.y) / 9, 30) }
      wantY += clamp(t.vx * 34, 26); wantX -= clamp(t.vy * 34, 26)
      t.rx += (wantX - t.rx) * ease(0.1); t.ry += (wantY - t.ry) * ease(0.1)
      draw(t)
    }
    paint(now)
    requestAnimationFrame(frame)
  }
  function wake() {
    if (ticking || !seen || reduce.matches) return
    ticking = true; last = performance.now()
    requestAnimationFrame(frame)
  }

  new IntersectionObserver(async (entries, io) => {
    if (!entries.some((e) => e.isIntersecting)) return
    io.disconnect()
    await build()
    new IntersectionObserver((es) => { seen = es[es.length - 1].isIntersecting; wake() }).observe(field)
    document.addEventListener('visibilitychange', wake)
    addEventListener('resize', () => { place(true); paint(performance.now()) })
    if (reduce.matches) { const wait = setInterval(() => { if (!P || P.ready) { clearInterval(wait); paint(0) } }, 100) }
    reduce.addEventListener('change', () => { toks.forEach((t) => { t.rx = t.ry = 0; t.x = t.hx; t.y = t.hy; draw(t) }); paint(0); wake() })
  }, { rootMargin: '1200px 0px' }).observe(field)
}
