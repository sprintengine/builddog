// The closing painting is a jigsaw. Its pieces fly into place, and a press, a
// flick or a throw knocks them off. They fall, bounce and pile up, and go home
// once they are left alone.
const host = document.getElementById('jig'), box = host.querySelector('.jig-pieces'), still = matchMedia('(prefers-reduced-motion: reduce)').matches
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)); let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647), rr = (a, b) => a + (b - a) * rnd()
const img = new Image(); img.src = `art/dawn${matchMedia('(max-width: 759px)').matches ? '-small' : ''}.webp`
let W, H, cols, rows, cw, ch, pieces = [], tall, held = null, last = 0, touched = 0, raf = 0, seen = false
function side(path, p, q, s) {
  if (!s) { path.lineTo(q[0], q[1]); return }
  const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy), nx = dy / L, ny = -dx / L, m = Math.min(cw, ch) * s, at = (t, n) => [p[0] + dx * t + nx * m * n, p[1] + dy * t + ny * m * n], c = (...a) => path.bezierCurveTo(...a.flatMap(([t, n]) => at(t, n)))
  c([0.22, -0.02], [0.44, -0.05], [0.4, 0.06]); c([0.36, 0.14], [0.4, 0.225], [0.5, 0.225]); c([0.6, 0.225], [0.64, 0.14], [0.6, 0.06]); c([0.56, -0.05], [0.78, -0.02], [1, 0])
}
function outline(p, vs, hs) {
  const path = new Path2D(), a = p.pad, r = a + cw, b = a + ch; path.moveTo(a, a)
  side(path, [a, a], [r, a], p.r ? hs[p.r][p.c] : 0); side(path, [r, a], [r, b], p.c + 1 < cols ? vs[p.r][p.c + 1] : 0); side(path, [r, b], [a, b], p.r + 1 < rows ? -hs[p.r + 1][p.c] : 0); side(path, [a, b], [a, a], p.c ? -vs[p.r][p.c] : 0); path.closePath(); return path
}
function picture() {
  const c = document.createElement('canvas'), d = Math.min(devicePixelRatio, 2); c.width = W * d; c.height = H * d; const g = c.getContext('2d'); g.scale(d, d)
  const s = tall ? W / 1180 : Math.max(W / 2400, H / 1400), w = 2400 * s, h = 1400 * s, x = (W - w) * (tall ? 0.985 : 0.6), y = tall ? H - h * 1.36 : (H - h) / 2
  if (tall) { g.save(); g.translate(0, y + 1); g.scale(1, -1); g.drawImage(img, 60, 0, 230 * W / y, 230, 0, 0, W, y + 1); g.restore() }
  for (const k of tall ? [0, 1] : [0]) { g.save(); g.translate(x, y + h * k); if (k) { g.translate(0, h); g.scale(1, -1) } g.drawImage(img, 0, 0, w, h + (k ? 0 : 0.6)); g.restore() }
  return { c, d }
}
const pose = (p) => { p.el.style.transform = `translate(${p.dx.toFixed(1)}px,${p.dy.toFixed(1)}px) rotate(${p.rot.toFixed(1)}deg)` }
// A piece's shadow is drawn the first time that the piece is taken or knocked off.
function shadow(p) {
  if (p.sh) return
  const k = p.sh = document.createElement('canvas'), d = Math.min(devicePixelRatio, 2); k.className = 'sh'; k.width = p.W * d; k.height = p.H * d
  const g = k.getContext('2d'); g.scale(d, d); g.filter = 'blur(6px)'; g.fillStyle = 'rgba(30,10,50,.6)'; g.fill(p.path); p.el.prepend(k)
}
const set = (p, m) => { p.mode = m; if (m === 'loose' || m === 'held') shadow(p); p.el.className = 'pc ' + ({ home: '', loose: 'loose', held: 'held', fly: 'loose' })[m] }
// Sends a piece home, from wherever it is.
function home(p, ms = 700, delay = 0) { p.from = [p.dx, p.dy, Math.atan2(Math.sin(p.rot * Math.PI / 180), Math.cos(p.rot * Math.PI / 180)) * 180 / Math.PI]; p.t = -delay; p.ms = ms; set(p, 'fly'); wake() }
function off(p, vx, vy) { if (p.mode === 'fly' && p.t < 0) return; set(p, 'loose'); p.vx = vx; p.vy = vy; p.vr = clamp(vx * 0.35, -500, 500) + rr(-160, 160); p.rest = 0; touched = performance.now(); wake() }
// Cutting the pieces takes a while, so it stops for breath every few
// milliseconds, and scrolling stays smooth. A later cut replaces this one.
const breath = () => new Promise((r) => setTimeout(r))
let cut = 0, built = false, shown = false
async function build() {
  const id = ++cut, made = []; let since = performance.now(); built = false
  W = host.clientWidth; H = host.clientHeight; tall = W < 760; cols = tall ? 4 : clamp(Math.round(W / 140), 8, 12); rows = tall ? 10 : 6; cw = W / cols; ch = H / rows; seed = 5
  const sg = () => rnd() < 0.5 ? 1 : -1, vs = Array.from({ length: rows }, () => Array.from({ length: cols }, sg)), hs = Array.from({ length: rows }, () => Array.from({ length: cols }, sg)), pic = picture(), d = pic.d
  await breath(); if (id !== cut) return
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const p = { c, r, vx: 0, vy: 0, vr: 0, rot: 0, dx: 0, dy: 0, mode: 'home' }; p.pad = Math.ceil(Math.min(cw, ch) * 0.24); p.x = c * cw - p.pad; p.y = r * ch - p.pad; p.W = cw + p.pad * 2; p.H = ch + p.pad * 2; p.path = outline(p, vs, hs)
    p.el = document.createElement('div'); p.el.className = 'pc'; p.el.style.cssText = `left:${p.x}px;top:${p.y}px;width:${p.W}px;height:${p.H}px`; const mk = (cls) => { const k = document.createElement('canvas'); k.className = cls; k.width = p.W * d; k.height = p.H * d; const g = k.getContext('2d'); g.scale(d, d); p.el.append(k); return g }
    const g = mk(''); g.save(); g.clip(p.path); g.drawImage(pic.c, -p.x, -p.y, W, H); g.lineWidth = 3; g.translate(1.1, 1.1); g.strokeStyle = 'rgba(255,255,255,.34)'; g.stroke(p.path); g.translate(-2.2, -2.2); g.strokeStyle = 'rgba(30,8,40,.36)'; g.stroke(p.path); g.restore()
    made.push(p)
    if (performance.now() - since > 5) { await breath(); if (id !== cut) return; since = performance.now() }
  }
  pic.c.className = 'jig-under'; host.querySelector('.jig-under')?.remove(); host.prepend(pic.c)
  if (!still) for (const p of made) { const a = rr(0, 6.28); p.dx = Math.cos(a) * W * 0.8 + W / 2 - p.x; p.dy = Math.sin(a) * H * 1.1 + H / 2 - p.y; p.rot = rr(-170, 170); pose(p) }
  pieces = made; held = null; box.replaceChildren(...made.map((p) => p.el)); built = true; gather()
}
// The pieces fly home once they are cut and the jigsaw is in view.
function gather() {
  if (still || !built || !shown) return
  const order = [...pieces].sort((a, b) => (a.c + a.r * 0.6) - (b.c + b.r * 0.6) + rr(-1.5, 1.5)); order.forEach((p, i) => { home(p, 900, 150 + i * (tall ? 34 : 24)) })
}
const R = () => Math.min(cw, ch) * 0.46
function step(dt, now) {
  let busy = held ? 1 : 0; const rad = R(), loose = []
  for (const p of pieces) {
    if (p.mode === 'fly') { busy = 1; p.t += dt * 1000; const k = clamp(p.t / p.ms, 0, 1), e = 1 - Math.pow(1 - k, 3), o = k > 0.75 ? 0 : 0; p.dx = p.from[0] * (1 - e) + o; p.dy = p.from[1] * (1 - e) - Math.sin(k * Math.PI) * Math.min(90, Math.abs(p.from[0]) * 0.12); p.rot = p.from[2] * (1 - e); if (k >= 1) { p.dx = p.dy = p.rot = 0; set(p, 'home'); p.el.animate([{ scale: 1.06 }, { scale: 1 }], 160) } pose(p) }
    else if (p.mode === 'loose') { loose.push(p); if (!p.rest) { busy = 1; p.vy += 2500 * dt; p.dx += p.vx * dt; p.dy += p.vy * dt; p.rot += p.vr * dt } }
  }
  for (let i = 0; i < loose.length; i++) for (let j = i + 1; j < loose.length; j++) { const a = loose[i], b = loose[j]; if (a.rest && b.rest) continue; const dx = b.x + b.dx - a.x - a.dx, dy = b.y + b.dy - a.y - a.dy, q = Math.hypot(dx, dy) || 1, over = rad * 1.75 - q; if (over > 0) { const nx = dx / q, ny = dy / q, m = over * 0.5; a.dx -= nx * m; a.dy -= ny * m; b.dx += nx * m; b.dy += ny * m; const v = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny; if (v < 0) { const f = v * 0.6; a.vx += f * nx; a.vy += f * ny; b.vx -= f * nx; b.vy -= f * ny; if (v < -160) a.rest = b.rest = 0 } } }
  for (const p of loose) {
    const cx = p.x + p.W / 2 + p.dx, cy = p.y + p.H / 2 + p.dy
    if (cy > H - rad) { p.dy -= cy - H + rad; if (p.vy > 0) p.vy *= -0.42; p.vx *= 0.86; p.vr = p.vr * 0.7 + p.vx * 0.2; if (Math.abs(p.vy) < 90 && Math.abs(p.vx) < 26) { p.vy = 0; if (Math.abs(p.vr) < 30) p.rest = 1 } }
    if (cx < rad) { p.dx += rad - cx; p.vx = Math.abs(p.vx) * 0.6 } else if (cx > W - rad) { p.dx -= cx - W + rad; p.vx = -Math.abs(p.vx) * 0.6 }
    pose(p)
  }
  if (loose.length) { busy = 1; if (!held && now - touched > 4500) loose.sort((a, b) => a.r - b.r).forEach((p, i) => home(p, 750, i * 45)) }
  return busy
}
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame) } }
function frame(n) { raf = 0; const dt = Math.min(0.03, (n - last) / 1000); last = n; if (seen && !document.hidden) { if (step(dt, n)) raf = requestAnimationFrame(frame) } else raf = requestAnimationFrame(frame) }
// A press takes a piece. A fast sweep knocks off every piece that it crosses.
const at = (x, y) => { let best = null; for (const p of pieces) { const dx = x - (p.x + p.W / 2 + p.dx), dy = y - (p.y + p.H / 2 + p.dy); if (p.mode !== 'fly' && Math.abs(dx) < cw / 2 && Math.abs(dy) < ch / 2 && (!best || p.mode === 'loose')) best = p } return best }
if (!still) {
  const pt = (e) => { const r = host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  box.addEventListener('pointerdown', (e) => { const [x, y] = pt(e), p = at(x, y); if (!p) return; e.preventDefault(); box.setPointerCapture(e.pointerId); held = { p, ox: x - p.dx, oy: y - p.dy, x, y, sx: x, sy: y, t: performance.now(), vx: 0, vy: 0 }; set(p, 'held'); p.rest = 0; touched = performance.now(); wake() })
  box.addEventListener('pointermove', (e) => { if (!held) return; const [x, y] = pt(e), n = performance.now(), dt = Math.max(4, n - held.t) / 1000, h = held, ax = h.x, ay = h.y; h.vx = h.vx * 0.5 + (x - h.x) / dt * 0.5; h.vy = h.vy * 0.5 + (y - h.y) / dt * 0.5; h.x = x; h.y = y; h.t = n; h.p.dx = x - h.ox; h.p.dy = y - h.oy; h.p.rot += (clamp(h.vx * 0.012, -14, 14) - h.p.rot) * 0.2; pose(h.p); touched = n
    if (Math.hypot(h.vx, h.vy) > 1100) for (let k = 1; k <= 6; k++) { const q = at(ax + (x - ax) * k / 6, ay + (y - ay) * k / 6); if (q && q !== h.p && q.mode === 'home') off(q, h.vx * rr(0.25, 0.5), h.vy * rr(0.25, 0.5) - 260) } })
  const up = () => { if (!held) return; const { p, vx, vy, x, y, sx, sy, t } = held, slow = performance.now() - t > 90; held = null; if (Math.hypot(x - sx, y - sy) < 6) off(p, rr(-420, 420), -820); else if (Math.hypot(p.dx, p.dy) < cw * 0.32) home(p, 260); else off(p, slow ? 0 : clamp(vx, -2600, 2600), slow ? 0 : clamp(vy, -2600, 2600)) }
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up)
}
let begun = 0, lastW = 0, tm; const start = () => { lastW = host.clientWidth; build() }
new IntersectionObserver((e) => { seen = e[0].isIntersecting; if (e[0].intersectionRatio > 0.25 && !shown) { shown = true; gather() } }, { threshold: [0, 0.3] }).observe(host)
new IntersectionObserver((e, io) => { if (!e.some((x) => x.isIntersecting)) return; io.disconnect(); begun = 1; img.decode().then(start) }, { rootMargin: '1500px 0px' }).observe(host)
addEventListener('resize', () => { if (!begun) return; clearTimeout(tm); tm = setTimeout(() => { if (host.clientWidth !== lastW) start() }, 250) })
