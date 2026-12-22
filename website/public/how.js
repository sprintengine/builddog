// How it works, as one painted place with four moments. Each machine carries a BuildDog cube.
import * as THREE from 'three'
import { dogkit } from './dogkit.js'
import { pace, painter, renderer } from './paint.js'
const host = document.getElementById('pic'), canvas = host.querySelector('canvas'), tale = document.getElementById('tale'), labels = host.querySelector('.labels'), still = matchMedia('(prefers-reduced-motion: reduce)').matches
// ---- the passages, which work without the picture too
let stepN = 0, since = 0, now = 0; const secs = [...host.querySelectorAll('.words section')], dots = host.querySelector('.dots'); dots.innerHTML = secs.map((_, i) => `<button aria-label="Part ${i + 1}"></button>`).join('');[...dots.children].forEach((b, i) => { b.onclick = () => { const r = tale.getBoundingClientRect(), span = tale.offsetHeight - host.offsetHeight; scrollTo({ top: scrollY + r.top + span * (i + 0.5) / 4, behavior: still ? 'instant' : 'smooth' }) } })
const setStep = (n) => { stepN = n; since = now; secs.forEach((s, i) => s.classList.toggle('on', i === n));[...dots.children].forEach((b, i) => b.classList.toggle('on', i === n)) }
const read = () => { const n = Math.max(0, Math.min(3, Math.floor(-tale.getBoundingClientRect().top / (tale.offsetHeight - host.offsetHeight) * 4))); if (n !== stepN) setStep(n) }
setStep(0); addEventListener('scroll', read, { passive: true }); read()

const gl = renderer(canvas, { antialias: false })
if (gl) run()

function run() {
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 0.1, 200); scene.fog = new THREE.Fog('#d9e6b0', 22, 80)
scene.add(new THREE.HemisphereLight('#f3f8ff', '#7aa050', 2.2)); const key = new THREE.DirectionalLight('#fff6dc', 2.8); key.position.set(5, 8, 7); scene.add(key)
const K = dogkit(scene), { box, cyl, V, clamp, mark, back } = K, tall = () => host.clientWidth < 760
const P = painter({ host, gl, scene, cam, image: 'day', horizon: 0.45, fit: (W, H) => W < 760 ? { x: 0.5, px: W * 0.118, feet: 0.86 } : { x: 0.5, px: Math.min(W * 0.062, H * 0.105), feet: 0.88 } })
const G = (x, z, s = 1) => { const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(s); scene.add(g); return g }
const plate = (g, w, h, d, x, y, z, m) => { const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); f.position.set(x, y, z + d); g.add(f); return f }
// ---- the machines, each with the top on which its cube stands
const MAKE = {
  laptop: (g) => { box(g, '#b9bcc4', 2.7, 0.16, 1.8, 0, 0.1, 0.5, 0.06); const l = box(g, '#8f939d', 2.7, 1.75, 0.12, 0, 1.0, -0.45, 0.07); l.rotation.x = -0.12; const s = box(g, 'coal', 2.4, 1.45, 0.06, 0, 1.0, -0.37, 0.04); s.rotation.x = -0.12; return 1.9 },
  mini: (g) => { box(g, '#c9ccd3', 2.1, 0.75, 2, 0, 0.38, 0, 0.2); box(g, 'coal', 0.34, 0.1, 0.05, -0.5, 0.34, 1, 0.02); return 0.77 },
  tower: (g) => { box(g, '#3f4350', 1.75, 2.9, 1.7, 0, 1.46, 0, 0.1); for (let i = 0; i < 5; i++) { box(g, '#5c6272', 1.42, 0.3, 0.1, 0, 0.5 + i * 0.5, 0.84, 0.04); box(g, i % 2 ? 'teal' : 'yellow', 0.14, 0.14, 0.08, 0.5, 0.5 + i * 0.5, 0.91, 0.03) } return 2.92 },
  box: (g) => { box(g, 'teal', 2.5, 1.4, 1.6, 0, 0.72, 0, 0.06); for (let i = 0; i < 7; i++) box(g, '#177a74', 0.14, 1.12, 0.08, -0.99 + i * 0.33, 0.72, 0.81, 0.02); return 1.43 },
}
const M = [['laptop', 'Laptop'], ['mini', 'Mac mini'], ['tower', 'Linux server'], ['box', 'Container']].map(([k, name]) => { const g = G(0, 0), top = MAKE[k](g), c = new THREE.Group(); g.add(c); box(c, 'coal', 1.05, 1.05, 1.05, 0, 0.53, 0, 0.13); plate(c, 0.86, 0.86, 0.53, 0, 0.53, 0, mark); return { k, name, g, c, top, glow: 0 } })
// ---- the extension, as a cube, and the screens that it opens on
const paper = (w, h, dark) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), R = (x, y, a, b, r, f) => { g.fillStyle = f; g.beginPath(); g.roundRect(x, y, a, b, r); g.fill() }; R(0, 0, w, h, 0, dark ? '#0a0a0a' : '#fffaf0'); const slim = w < h, u = slim ? w / 9 : h / 11; R(u, u, slim ? w * 0.5 : w * 0.3, u * 0.9, u * 0.3, dark ? '#f1e6d2' : '#2a1a12'); const bars = [0.45, 0.7, 0.55, 0.9, 0.75], bw = slim ? w - 2 * u : w * 0.5, bh = slim ? h * 0.3 : h * 0.66, by = u * 2.8 + bh; bars.forEach((b, i) => R(u + i * bw / 5, by - bh * b, bw / 5 - u * 0.4, bh * b, u * 0.25, i === 3 ? '#ff4d22' : '#a77df5')); for (let i = 0; i < 3; i++) { const x = slim ? u : w * 0.5 + u * 2, y = slim ? by + u * (1 + i * 1.9) : u * (2.8 + i * 2.5), ww = slim ? w - 2 * u : w * 0.5 - u * 3; R(x, y, ww, slim ? u * 1.5 : u * 2, u * 0.4, dark ? '#322e3f' : '#efe2c8'); R(x + u * 0.4, y + u * 0.4, u * 0.7, u * 0.7, u * 0.35, ['#ffc02e', '#1f9c94', '#ff4d22'][i]) } const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshBasicMaterial({ map: t, fog: false }) }
const ext = G(0, 0); box(ext, 'lav', 1.05, 1.05, 1.05, 0, 0.53, 0, 0.13); for (const [i, h] of [0.3, 0.55, 0.42].entries()) box(ext, 'cream', 0.17, h, 0.08, -0.26 + i * 0.26, 0.24 + h / 2, 0.54, 0.03)
const S = [['Desktop', 3.9, 2.5, 1], ['Browser', 3.0, 2.1, 0], ['Phone', 1.25, 2.4, 1]].map(([name, w, h, dark], i) => { const g = G(0, 0); box(g, i === 1 ? '#e9e3d8' : 'coal', w, h, 0.18, 0, h / 2 + 0.1, 0, i === 2 ? 0.16 : 0.08); const top = i === 1 ? 0.3 : 0.12; plate(g, w - 0.22, h - 0.12 - top, 0.1, 0, (h - top) / 2 + 0.13, 0, paper(Math.round(w * 200), Math.round((h - top) * 200), dark)); if (i === 1) for (let j = 0; j < 3; j++) box(g, ['orange', 'yellow', 'teal'][j], 0.11, 0.11, 0.06, -w / 2 + 0.25 + j * 0.2, h - 0.08, 0.1, 0.05); return { name, g, h, k: 0 } })
const you = G(0, 0); MAKE.laptop(you)
// ---- stepping stones, laid one at a time
const PATHS = []
function path(from, to, bend) { const g = new THREE.Group(); scene.add(g); const n = Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.82), l = []; for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, s = box(g, i % 3 ? 'cream' : 'yellow', 0.52, 0.12, 0.42, from[0] + (to[0] - from[0]) * t + Math.sin(t * Math.PI) * bend, 0.06, from[1] + (to[1] - from[1]) * t, 0.05); s.rotation.y = (i * 1.7) % 1 - 0.5; l.push(s) } PATHS.push({ l, k: 0 }) }
const dog = new K.Dog({}), pack = [new K.Dog({ hip: 1, mid: 1, back: 1, ears: 1, tail: 1, legs: 1, head: 'yellow' }), new K.Dog({ hip: 2, mid: 2, back: 2, ears: 2, tail: 2, legs: 2, head: 'teal' }), new K.Dog({ hip: 1, mid: 0, back: 0, ears: 1, tail: 0, legs: 2, head: 'lav' })]
const LAB = [...M.map((m) => ({ g: m.g, y: () => m.top + 1.35 + (m === M[2] && stepN === 2 ? 1.1 : 0), name: m.name, on: (s) => s < 3 })), { g: you, y: () => 1.75, name: 'You', on: (s) => s === 1 }, ...S.map((s) => ({ g: s.g, y: () => s.h + 0.45, name: s.name, on: (n) => n === 3 }))].map((l) => { l.el = document.createElement('div'); l.el.className = 'lab'; l.el.textContent = l.name; labels.append(l.el); return l })
let place = {}
function layout() {
  P.size(); const t = tall(); place = t ? { m: [[-3.4, -6], [3.4, -7], [-3.2, -15], [4.6, -16]], you: [0, 0.4], s: [[-0.9, -2.6], [1.7, 0.2], [-2.2, 1.2]], dog: [[1.2, 0], [-2.2, -1.6], [0.6, -3], [3.3, -5]] } : { m: [[-7.2, -4.5], [-2.6, -7.5], [3.2, -7], [8.6, -4.5]], you: [1.0, 0.9], s: [[-3.4, 0], [1.4, 0.5], [4.4, 1]], dog: [[0.4, 0], [4.4, 0.2], [0.6, -2.6], [7.4, -0.6]] }
  M.forEach((m, i) => { m.g.position.set(place.m[i][0], 0, place.m[i][1]); m.g.rotation.y = -place.m[i][0] * 0.045; m.c.position.y = m.top }); you.position.set(place.you[0], 0, place.you[1]); S.forEach((s, i) => { s.g.position.set(place.s[i][0], 0, place.s[i][1]); s.g.rotation.y = -place.s[i][0] * 0.05 })
  for (const p of PATHS) p.l[0].parent.removeFromParent(); PATHS.length = 0; const Y = [place.you[0], place.you[1] - 1.2]; for (const i of [1, 0, 2, 3]) path(Y, [place.m[i][0], place.m[i][1] + 1.6], (i - 1.5) * 0.5)
  dog.root.position.set(place.dog[0][0], 0, place.dog[0][1]); pack.forEach((d, i) => { const m = place.m[[0, 2, 3][i]]; d.root.position.set(m[0] + (t ? 2 : 2.4) * (i === 2 ? -1 : 1), 0, m[1] + 0.8); d.home2 = [d.root.position.x, m[1] + 0.8]; d.root.scale.setScalar(0.62) }); dog.root.scale.setScalar(t ? 0.72 : 0.8)
}
const to = (v, t, k) => v + (t - v) * k; let ek = 0, yk = 0, dim = 0
function tick(dt) {
  now += dt; const k = still ? 1 : Math.min(1, dt * 6), age = still ? 99 : now - since
  yk = to(yk, stepN === 1 ? 1 : 0, k); you.scale.setScalar(Math.max(0.001, yk * 0.78)); you.visible = yk > 0.02
  PATHS.forEach((p, i) => { const want = stepN === 1 ? clamp((age - 0.5 - (i ? 1.3 + (i - 1) * 0.35 : 0)) / 1.1, 0, 1) : 0; p.k = still ? want : stepN === 1 ? Math.max(Math.min(p.k, want + 0.5), want) : to(p.k, want, k); p.l.forEach((s, j) => { const q = clamp(p.k * p.l.length - j, 0, 1); s.visible = q > 0; s.scale.setScalar(Math.max(0.001, q < 1 ? back(q) : 1)); s.position.y = 0.06 + (1 - q) * 0.7 }) })
  const lit = (i) => stepN === 1 ? clamp((age - (i === 1 ? 1.6 : 2.9 + (i > 1 ? (i - 1) * 0.35 : 0))) * 2.4, 0, 1) : 0; M.forEach((m, i) => { const l = lit(i), h = l > 0 && l < 1 ? Math.sin(l * Math.PI) * 0.75 : 0; m.c.position.y = m.top + h; m.c.rotation.y = l > 0 && l < 1 ? l * Math.PI * 2 : 0 })
  // The extension drops beside the server's cube and stays there.
  ek = still ? (stepN >= 2 ? 1 : 0) : stepN === 2 ? clamp((age - 0.35) / 0.8, 0, 1) : stepN > 2 ? 1 : 0; const srv = M[2]; ext.visible = ek > 0; ext.position.set(srv.g.position.x, srv.top + 1.06 + 7 * (1 - ek * ek), srv.g.position.z); ext.rotation.y = srv.g.rotation.y + (1 - ek) * 3; const sq = stepN === 2 && age > 1.15 && age < 1.7 ? Math.sin((age - 1.15) * 28) * 0.07 * (1.7 - age) * 2 : 0; ext.scale.set(1 + sq, 1 - sq, 1 + sq)
  S.forEach((s, i) => { const q = stepN === 3 ? clamp((age - 0.25 - i * 0.28) / 0.6, 0, 1) : 0; s.k = still ? q : stepN === 3 ? q : to(s.k, 0, k); s.g.visible = s.k > 0.02; s.g.scale.setScalar(Math.max(0.001, stepN === 3 ? back(s.k) : s.k)) })
  const T = place.dog[stepN]; dog.go(dt, T[0], T[1], 4.2, stepN === 2 ? 0.9 : stepN === 3 ? Math.PI + 0.3 : -0.6); dog.gait(dt, now); dog.happy = stepN === 2 && age > 1.1 && age < 3 ? now + 1 : 0; dog.root.updateMatrixWorld(); dog.look(stepN === 2 ? ext.position.clone() : stepN === 3 ? V(place.s[1][0], 1.4, place.s[1][1]) : V(dog.root.position.x + Math.sin(now * 0.6) * 3, 2.2, 9), dt)
  pack.forEach((d, i) => { d.go(dt, d.home2[0] + Math.sin(now * 0.22 + i * 2) * 0.7, d.home2[1], 0.8, i === 2 ? Math.PI : 0); d.gait(dt, now); d.root.updateMatrixWorld(); d.look(V(d.root.position.x + Math.sin(now * 0.5 + i) * 4, 1.5, 6), dt, 0.8) })
  const p = V(0, 0, 0); for (const l of LAB) { const on = l.on(stepN) && l.g.visible && (still || age > 0.4 || stepN < 3); l.el.classList.toggle('on', on); if (on) { p.set(0, l.y() * l.g.scale.y, 0).applyMatrix4(l.g.matrixWorld); p.y = l.g.position.y + l.y(); p.project(cam); const w = l.w ||= l.el.offsetWidth; l.el.style.transform = `translate(${clamp((p.x + 1) / 2 * P.W - w / 2, 6, P.W - w - 6).toFixed(1)}px,${((1 - p.y) / 2 * P.H - 30).toFixed(1)}px)` } }
}
layout(); addEventListener('resize', () => { layout(); drawn = -1 }); P.start()
let last = performance.now(), seen = true, drawn = -1; new IntersectionObserver((e) => { seen = e[0].isIntersecting }).observe(host)
const due = pace()
const loop = (n) => { requestAnimationFrame(loop); if (!due(n)) return; const dt = Math.min(0.05, (n - last) / 1000); last = n; if (!seen || !P.ready || document.hidden) return; if (still) { if (drawn !== stepN) { drawn = stepN; for (let i = 0; i < 3; i++) tick(0.001); P.paint(1) } return } tick(dt); P.paint(now) }
requestAnimationFrame(loop)
}
