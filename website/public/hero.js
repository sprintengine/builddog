// The dog that is built from extensions: a BuildDog cube drops into a painted field, extensions snap on to
// it, and it becomes a dog that walks about and watches the pointer. The dog is
// a small three.js scene, drawn again on every frame as brush strokes over the
// painted field.
import * as THREE from 'three'
import { dogkit } from './dogkit.js'
import { pace, painter, renderer } from './paint.js'

const host = document.getElementById('scene'), canvas = host.querySelector('canvas'), labels = host.querySelector('.labels')
const gl = renderer(canvas, { antialias: false, alpha: false })
if (gl) run()
else host.querySelector('.again').remove()

function run() {
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const rr = (a, b) => a + (b - a) * Math.random(), pick = (a) => a[Math.random() * a.length | 0]
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 0.1, 200)
scene.fog = new THREE.Fog('#ffbe78', 14, 95)
scene.add(new THREE.HemisphereLight('#ffe9cf', '#c8622c', 2.1))
const key = new THREE.DirectionalLight('#fff3dc', 2.3); key.position.set(-5, 7, 8); scene.add(key)
const rim = new THREE.DirectionalLight('#ffd27a', 4.2); rim.position.set(5, 5, -9); scene.add(rim)

const { Dog, KIT, LEGS, box, mix, V, clamp, back } = dogkit(scene)
const P = painter({ host, gl, scene, cam, image: 'field', horizon: 0.605, fit: (w, h) => w < 760 ? { x: 0.7, px: w * 0.2, feet: 0.87 } : { x: 0.7, px: Math.min(h * 0.128, w * 0.082), feet: 0.885 } })

let W = 0, H = 0, PX = 100, lane = [0, 0], tall = false
function size() {
  P.size(); ({ W, H, PX } = P); tall = W < 760
  const at = (x) => (x - W / 2) / PX; lane = tall ? [at(W * 0.38), at(W * 0.62)] : [at(W * 0.55), at(W * 0.82)]
}
const paint = () => P.paint(now)

/* ---------- what happens ---------- */
const dust = Array.from({ length: 48 }, () => { const m = box(scene, pick(['cream', 'yellow', 'orange', 'lav']), 0.11, 0.11, 0.11, 0, -9, 0, 0.02); m.visible = false; return { m, v: V(0, 0, 0), t: 0 } }); let di = 0
const burst = (p, n) => { for (let i = 0; i < n; i++) { const d = dust[di++ % dust.length]; d.m.position.copy(p); d.m.visible = true; d.t = rr(0.5, 0.95); d.v.set(rr(-2.4, 2.4), rr(0.6, 3.6), rr(-1.4, 2)) } }
const jobs = []; let now = 0
const job = (delay, dur, step, done) => jobs.push({ at: now + delay, dur, step, done })
let dog, first = true, busy = 0, target = { x: 0, z: 0 }, nextMove = 0, pack = [], lastPtr = -99, side = 1
const ptr = new THREE.Vector2(), ray = new THREE.Raycaster(), lookAt = V(0, 2, 10)

const label = (part, d = 1.05) => { const el = document.createElement('div'); el.className = 'lab'; el.textContent = part.name; labels.append(el); const p = V(0, 0, 0), up = part.slot.startsWith('leg') ? -0.2 : part.slot === 'hip' ? -0.75 : part.slot === 'chest' ? 0.95 : 0.8; const w = el.offsetWidth
  job(0, d, () => { part.g.getWorldPosition(p); p.y += up; p.project(cam); const x = clamp((p.x + 1) / 2 * W - w / 2, 8, W - w - 8), y = (1 - p.y) / 2 * H - 20; el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; el.classList.add('on') }, () => { el.classList.remove('on'); setTimeout(() => el.remove(), 300) }) }
const snap = (part, delay, dur, say) => job(delay, dur, (k) => part.place(k), () => { part.place(1); const p = part.g.getWorldPosition(V(0, 0, 0)); burst(p, 6); dog.kick = 1; if (say) label(part) })

function build(v) {
  if (dog) dog.drop(); dog = new Dog(v); const x0 = tall ? 0 : lane[0] + (lane[1] - lane[0]) * 0.45
  dog.root.position.set(x0, 0, 0); side = first || Math.random() < 0.6 ? -1 : 1; dog.heading = dog.root.rotation.y = side < 0 ? Math.PI + 0.5 : -0.5; target = { x: x0, z: 0 }
  if (still) { dog.gait(0, 0); return }
  const D = dog.parts; for (const p of Object.values(D)) p.scatter()
  D.chest.off = V(0, 7, 0); D.chest.spin = V(0, 2.4, 0.6); const low = -0.94; dog.lift = low
  const T = first ? 0.5 : 0.1; busy = now + T + 5.6
  job(T, 0.62, (k) => { const c = D.chest; c.g.visible = true; c.g.position.set(c.home.x, c.home.y + 7 * (1 - k * k), 0); c.g.rotation.set(0, 2.4 * (1 - k), 0.6 * (1 - k)) }, () => { D.chest.place(1); burst(V(x0, 0.1, 0.4), 14); dog.kick = 1.6; label(D.chest, 1.1) })
  snap(D.mid, T + 1.3, 0.6, 1); snap(D.hip, T + 1.75, 0.6, 1)
  dog.legs.forEach((l, i) => { l.off.y = rr(0.3, 1.6); snap(l, T + 2.35 + i * 0.13, 0.55, i === 0) }); job(T + 2.7, 0.55, (k) => { dog.lift = low * (1 - back(k)) }, () => { dog.lift = 0 })
  snap(D.back, T + 3.3, 0.6, 1); snap(D.head, T + 3.85, 0.65, 1); snap(D.ears, T + 4.5, 0.5, 1); D.ears.off = V(0, 2.4, 0); snap(D.tail, T + 4.95, 0.55, 1)
  job(T + 5.6, 0.01, () => {}, () => { dog.happy = now + 2; if (first) herd(); first = false; nextMove = now + 1.2 })
}
// Other people's dogs, no two of them the same, come over the field.
function herd() {
  const n = tall ? 3 : 6; for (let i = 0; i < n; i++) { const d = new Dog(mix()); d.z = [-15, -22, -30, -19, -38, -26][i]; const reach = (W / 2 / PX) * (10 - d.z) / 10; d.reach = reach; const s = tall && i % 2 ? -1 : 1; d.root.position.set(still ? reach * (0.9 - i * 0.2) : s * (reach + 3 + i * 1.5), 0, d.z); d.heading = d.root.rotation.y = s > 0 ? Math.PI : 0; d.tx = reach * [0.75, -0.05, 0.5, 0.2, -0.3, 0.85][i]; d.sp = rr(0.8, 1.25); d.wait = 0; pack.push(d); if (still) d.gait(0, i) }
}
function swap(part) {
  if (now < busy) return; const s = part.slot
  if (s.startsWith('leg')) { const i = ((dog.v.legs ?? 0) + 1) % LEGS.length; dog.v.legs = i; dog.legs.forEach((l, n) => { off(l); l.g = new THREE.Group(); l.g.userData.part = l; dog.body.add(l.g); l.name = LEGS[i][0]; LEGS[i][1](l.g); l.scatter(V(rr(-1.5, 1.5), rr(1, 2), rr(0.5, 2))); snap(l, 0.15 + n * 0.08, 0.5, n === 0) }); busy = now + 1.1; return }
  if (!KIT[s]) { dog.happy = now + 1.6; job(0, 0.55, (k) => { dog.lift = Math.sin(k * Math.PI) * 0.8 }, () => { dog.lift = 0; burst(dog.root.position.clone().setY(0.1), 8) }); label(part, 1.2); return }
  off(part); const parent = part.slot === 'ears' ? dog.head : dog.body; part.i = (part.i + 1) % KIT[s].length; dog.v[s] = part.i; part.g = new THREE.Group(); part.g.userData.part = part; parent.add(part.g); part.name = KIT[s][part.i][0]; KIT[s][part.i][1](part.g); part.scatter(V(rr(-1.5, 1.5), 3, 1.5)); snap(part, 0.15, 0.6, 1); busy = now + 0.8
}
const off = (part) => { const g = part.g; g.userData.part = null; scene.attach(g); const v = V(rr(-2, 2), 4.5, rr(0, 1.5)), r = V(rr(-6, 6), rr(-6, 6), rr(-6, 6)); let l = 0; const s0 = g.scale.x; job(0, 0.8, (k) => { const d = (k - l) * 0.8; l = k; v.y -= 11 * d; g.position.addScaledVector(v, d); g.rotation.x += r.x * d; g.rotation.z += r.z * d; g.scale.setScalar(s0 * (1 - k * k) + 0.001) }, () => scene.remove(g)) }

function hit(e) { const r = canvas.getBoundingClientRect(); ptr.set((e.clientX - r.left) / W * 2 - 1, 1 - (e.clientY - r.top) / H * 2); ray.setFromCamera(ptr, cam); let o = ray.intersectObject(dog.root, true)[0]?.object, p = null; while (o && !p) { p = o.userData.part; o = o.parent } return p }
host.addEventListener('pointermove', (e) => { if (!dog) return; canvas.style.cursor = hit(e) ? 'pointer' : ''; lastPtr = now; ray.ray.at(8.4 / -ray.ray.direction.z, lookAt); if (now > busy && !first && !tall) { const x = clamp(lookAt.x, lane[0], lane[1]); if (Math.abs(x - target.x) > 1.6) target = { x, z: 0 } } })
canvas.addEventListener('click', (e) => { const p = hit(e); if (p && !still) swap(p) })
host.querySelector('.again').addEventListener('click', () => { if (!still && now < busy) return; let v; do v = mix(); while (dog && v.back === (dog.v.back ?? 0)); if (!still) for (const p of Object.values(dog.parts)) if (p.slot !== 'ears') off(p); build(v); if (still) paint() })

function step(dt) {
  now += dt; const t = now
  for (let i = jobs.length - 1; i >= 0; i--) { const j = jobs[i], k = (now - j.at) / j.dur; if (k < 0) continue; j.step(clamp(k, 0, 1)); if (k >= 1) { jobs.splice(i, 1); j.done?.() } }
  for (const d of dust) if (d.m.visible) { d.t -= dt; d.v.y -= 9 * dt; d.m.position.addScaledVector(d.v, dt); d.m.rotation.x += dt * 7; d.m.rotation.y += dt * 5; if (d.t < 0 || d.m.position.y < 0) d.m.visible = false }
  if (!first && now > busy) { if (now - lastPtr > 3.5 && now > nextMove) { target = { x: rr(lane[0], lane[1]), z: rr(-1.2, 0.2) }; nextMove = now + rr(4, 7) } if (target.x !== dog.root.position.x) side = target.x > dog.root.position.x ? 1 : -1; dog.go(dt, target.x, target.z, 1.7, side > 0 ? -0.5 : Math.PI + 0.5) }
  dog.gait(dt, t); dog.kick = (dog.kick || 0) * Math.pow(0.002, dt); const q = Math.sin(now * 34) * dog.kick * 0.05; dog.body.scale.set(1 + q, 1 - q, 1 + q)
  dog.root.updateMatrixWorld(); const eye = now - lastPtr < 4 ? lookAt : V(dog.root.position.x + Math.sin(t * 0.6) * 2.5, 2 + Math.sin(t * 0.43), 8); if (dog.parts.head.p === 1) dog.look(eye, dt)
  for (const d of pack) { if (d.go(dt, d.tx, d.z, d.sp, d.tx > 0 ? Math.PI + 0.4 : -0.4)) { if (!d.wait) d.wait = now + rr(2, 6); else if (now > d.wait) { d.wait = 0; d.tx = rr(-0.35, 0.95) * d.reach } } d.gait(dt, t); d.root.updateMatrixWorld(); d.look(dog.root.position.clone().setY(2), dt, 0.8) }
}
size(); build({}); if (still) herd()
P.start()
let seen = true, last = performance.now(); new IntersectionObserver((e) => { seen = e[0].isIntersecting }).observe(host)
addEventListener('resize', () => { size(); if (still) paint() })
const due = pace()
const loop = (n) => { requestAnimationFrame(loop); if (!due(n)) return; const dt = Math.min(0.05, (n - last) / 1000); last = n; if (!seen || !P.ready || document.hidden) return; if (still) { if (!loop.done) { step(0.001); paint(); loop.done = 1 } return } step(dt); paint() }
requestAnimationFrame(loop)
}
