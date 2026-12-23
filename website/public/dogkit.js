// The dog's model, shared by the pages that draw it without the paint.
import * as THREE from 'three'
import { RoundedBoxGeometry } from './vendor/RoundedBoxGeometry.js'
const V = (x, y, z) => new THREE.Vector3(x, y, z), rr = (a, b) => a + (b - a) * Math.random(), pick = (a) => a[Math.random() * a.length | 0]
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), ease = (t) => 1 - Math.pow(1 - t, 3)
const back = (t) => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2) }
export function dogkit(scene) {
/* ---------- parts ---------- */
const C = { coal: '#2b2a33', cream: '#fff0d2', lav: '#a77df5', orange: '#ff4d22', teal: '#1f9c94', yellow: '#ffc02e', plum: '#6b2f5e', blue: '#4b78f0', pink: '#ff8fa3' }
const mats = {}, mat = (c) => mats[c] ||= new THREE.MeshStandardMaterial({ color: C[c] || c, roughness: 0.62 })
const geos = {}, bg = (w, h, d, r) => geos[[w, h, d, r]] ||= new RoundedBoxGeometry(w, h, d, 3, r)
const box = (g, c, w, h, d, x = 0, y = 0, z = 0, r = 0.09) => { const m = new THREE.Mesh(bg(w, h, d, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), mat(c)); m.position.set(x, y, z); g.add(m); return m }
const cyl = (g, c, r1, r2, h, x, y, z, rx = 0, rz = 0, n = 20) => { const m = new THREE.Mesh(geos['c' + [r1, r2, h, n]] ||= new THREE.CylinderGeometry(r1, r2, h, n), mat(c)); m.position.set(x, y, z); m.rotation.set(rx, 0, rz); g.add(m); return m }
const HOUND = 'M215.0 464.0 Q215.0 320.0 341.0 302.0 L413.0 62.0 Q443.0 -4.0 491.0 56.0 L659.0 284.0 L725.0 284.0 L791.0 50.0 Q821.0 -16.0 869.0 44.0 L1043.0 284.0 Q1175.0 290.0 1175.0 428.0 L1175.0 566.0 L1151.0 566.0 Q1097.0 572.0 1091.0 644.0 L929.0 644.0 Q785.0 644.0 785.0 788.0 L785.0 1064.0 L371.0 1064.0 Q215.0 1064.0 215.0 908.0 Z M839.0 800.0 Q839.0 698.0 941.0 698.0 L1103.0 698.0 Q1121.0 812.0 1223.0 812.0 L1451.0 812.0 L1451.0 968.0 Q1451.0 1094.0 1325.0 1094.0 L965.0 1094.0 Q839.0 1094.0 839.0 968.0 Z M1223.0 572.0 L1397.0 572.0 Q1469.0 572.0 1469.0 644.0 L1469.0 686.0 Q1469.0 758.0 1397.0 758.0 L1223.0 758.0 Q1151.0 758.0 1151.0 686.0 L1151.0 644.0 Q1151.0 572.0 1223.0 572.0 Z'
const mark = (() => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.translate(20, 58); g.scale(0.127, 0.127); g.fillStyle = '#ff5a2c'; g.fill(new Path2D(HOUND)); g.fillStyle = '#fff6e9'; g.fill(new Path2D('M689.0 410.0 L713.0 410.0 Q761.0 410.0 761.0 458.0 L761.0 548.0 Q761.0 596.0 713.0 596.0 L689.0 596.0 Q641.0 596.0 641.0 548.0 L641.0 458.0 Q641.0 410.0 689.0 410.0 Z M989.0 410.0 L1001.0 410.0 Q1049.0 410.0 1049.0 458.0 L1049.0 512.0 Q1049.0 560.0 1001.0 560.0 L989.0 560.0 Q941.0 560.0 941.0 512.0 L941.0 458.0 Q941.0 410.0 989.0 410.0 Z')); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.6, emissive: '#ff5a2c', emissiveMap: t, emissiveIntensity: 0.35 }) })()

// What can go in each slot. Every entry snaps on to the same place, so any
// of them can take another's.
const KIT = {
  hip: [
    ['Sprint board', (g) => { box(g, 'cream', 0.92, 1, 1); for (const s of [1, -1]) [[-0.27, 0.22, 'orange'], [-0.27, -0.1, 'lav'], [0, 0.22, 'teal'], [0.27, 0.22, 'yellow'], [0.27, -0.1, 'orange'], [0.27, -0.33, 'teal']].forEach(([x, y, c]) => box(g, c, 0.21, 0.2, 0.08, x, y, s * 0.51, 0.03)) }],
    ['Release tracker', (g) => { box(g, 'yellow', 0.92, 1, 1); for (const s of [1, -1]) for (let i = 0; i < 3; i++) box(g, i ? 'coal' : 'cream', 0.62 - i * 0.14, 0.13, 0.08, -i * 0.07, 0.24 - i * 0.24, s * 0.51, 0.04) }],
    ['Review queue', (g) => { box(g, 'teal', 0.92, 1, 1); for (const s of [1, -1]) { box(g, 'cream', 0.13, 0.42, 0.09, -0.02, 0, s * 0.51, 0.04).rotation.z = -0.75; box(g, 'cream', 0.13, 0.24, 0.09, -0.23, -0.08, s * 0.51, 0.04).rotation.z = 0.75 } }],
  ],
  mid: [
    ['Canvas', (g) => { box(g, 'lav', 0.84, 0.9, 0.92); for (const s of [1, -1]) { cyl(g, 'yellow', 0.15, 0.15, 0.1, -0.16, 0.14, s * 0.46, Math.PI / 2); box(g, 'cream', 0.26, 0.26, 0.09, 0.16, -0.14, s * 0.46, 0.03) } }],
    ['Log viewer', (g) => { box(g, 'blue', 0.84, 0.9, 0.92); for (const s of [1, -1]) for (let i = 0; i < 4; i++) box(g, 'cream', [0.5, 0.34, 0.44, 0.2][i], 0.08, 0.07, [0, -0.08, -0.03, -0.15][i], 0.26 - i * 0.17, s * 0.46, 0.03) }],
    ['Design tokens', (g) => { box(g, 'cream', 0.84, 0.9, 0.92); for (const s of [1, -1]) ['orange', 'lav', 'teal', 'yellow'].forEach((c, i) => cyl(g, c, 0.15, 0.15, 0.1, i % 2 ? 0.18 : -0.18, i < 2 ? 0.18 : -0.18, s * 0.46, Math.PI / 2)) }],
  ],
  back: [
    ['Metrics', (g) => { [['orange', 0.34], ['yellow', 0.62], ['cream', 0.46], ['orange', 0.86]].forEach(([c, h], i) => box(g, c, 0.22, h, 0.3, -0.5 + i * 0.28, h / 2 - 0.04, 0, 0.05)) }],
    ['Deploys', (g) => { const r = new THREE.Group(); r.rotation.z = -1.15; r.position.set(-0.1, 0.36, 0); g.add(r); cyl(r, 'cream', 0.24, 0.24, 0.75, 0, 0, 0); cyl(r, 'orange', 0.02, 0.24, 0.36, 0, 0.55, 0); for (const s of [1, -1]) box(r, 'orange', 0.08, 0.3, 0.3, 0, -0.32, s * 0.28, 0.03) }],
    ['On-call alerts', (g) => { cyl(g, 'coal', 0.05, 0.05, 0.5, -0.1, 0.2, 0); const d = new THREE.Mesh(geos.dish ||= new THREE.SphereGeometry(0.42, 24, 12, 0, 7, 0, 1.15), mats.dish ||= new THREE.MeshStandardMaterial({ color: C.cream, side: THREE.DoubleSide, roughness: 0.5 })); d.position.set(-0.16, 0.3, 0); d.rotation.z = 2.3; d.position.set(0.05, 0.78, 0); g.add(d); const b = new THREE.Mesh(geos.ball ||= new THREE.SphereGeometry(0.1, 14, 10), mat('orange')); b.position.set(-0.22, 1.02, 0); g.add(b) }],
  ],
  ears: [
    ['Code review', (g) => { for (const s of [1, -1]) { const e = cyl(g, 'orange', 0.02, 0.24, 0.56, -0.12, 0.2, s * 0.3, 0, 0.18, 4); e.rotation.y = Math.PI / 4 } }],
    ['Voice notes', (g) => { for (const s of [1, -1]) { const e = box(g, 'plum', 0.4, 0.72, 0.15, -0.14, -0.28, s * 0.56, 0.07); e.rotation.x = -s * 0.16 } }],
    ['Agent radio', (g) => { for (const s of [1, -1]) { cyl(g, 'coal', 0.035, 0.035, 0.6, -0.1, 0.26, s * 0.26, s * 0.25); const b = new THREE.Mesh(geos.ball ||= new THREE.SphereGeometry(0.1, 14, 10), mat('yellow')); b.position.set(-0.1, 0.58, s * 0.34); g.add(b) } }],
  ],
  tail: [
    ['Your idea', (g) => { const a = box(g, 'orange', 0.2, 0.62, 0.2, -0.16, 0.26, 0, 0.08); a.rotation.z = 0.55; box(g, 'cream', 0.24, 0.24, 0.24, -0.36, 0.58, 0, 0.08) }],
    ['Focus timer', (g) => { cyl(g, 'coal', 0.05, 0.05, 0.6, -0.14, 0.26, 0, 0, 0.5); box(g, 'lav', 0.42, 0.3, 0.06, -0.5, 0.52, 0, 0.03) }],
    ['Flaky tests', (g) => { for (let i = 0; i < 4; i++) box(g, i % 2 ? 'teal' : 'yellow', 0.24 - i * 0.02, 0.17, 0.24 - i * 0.02, -0.08 - i * 0.1, 0.06 + i * 0.17, 0, 0.05) }],
  ],
}
const LEGS = [
  ['Test runner', (g) => { box(g, 'cream', 0.34, 0.72, 0.34, 0, -0.32, 0, 0.1); box(g, 'orange', 0.46, 0.26, 0.42, 0.05, -0.89, 0, 0.1) }],
  ['CI pipelines', (g) => { box(g, 'coal', 0.24, 0.72, 0.24, 0, -0.3, 0, 0.08); cyl(g, 'yellow', 0.33, 0.33, 0.24, 0, -0.7, 0, Math.PI / 2).userData.wheel = 1; box(g, 'coal', 0.13, 0.13, 0.32, 0, -0.7, 0, 0.04) }],
  ['Scheduled runs', (g) => { for (let i = 0; i < 4; i++) box(g, i % 2 ? 'cream' : 'lav', 0.38, 0.15, 0.38, 0, -0.08 - i * 0.19, 0, 0.06); box(g, 'plum', 0.46, 0.2, 0.44, 0.04, -0.92, 0, 0.08) }],
]
const HEADS = ['cream', 'lav', 'yellow', 'teal', 'orange']

class Part {
  constructor(parent, home, name, slot) { this.g = new THREE.Group(); this.home = home; this.name = name; this.slot = slot; this.p = 1; this.off = V(0, 0, 0); this.spin = V(0, 0, 0); this.g.position.copy(home); parent.add(this.g); this.g.userData.part = this }
  scatter(o) { this.p = 0; this.off = o || V(rr(-2.6, 2.6), rr(1.4, 3.6), rr(-1.4, 1.2)); this.spin = V(rr(-3, 3), rr(-3, 3), rr(-3, 3)); this.g.visible = false; return this }
  place(t) { // t runs from 0, scattered, to 1, home
    const k = t < 0.72 ? ease(t / 0.72) * 0.86 : 0.86 + 0.14 * back((t - 0.72) / 0.28)
    this.g.visible = t > 0; this.g.position.copy(this.home).addScaledVector(this.off, 1 - k)
    this.g.rotation.set(this.spin.x * (1 - k), this.spin.y * (1 - k), this.spin.z * (1 - k)); this.g.scale.setScalar(clamp(t * 5, 0.001, 1)); this.p = t
  }
}

// What a dog of another breed changes: its own parts for the slots, its own
// legs, the mark on its chest and its muzzle (bark-dog.js is one).
class Dog {
  constructor(v = {}, breed = {}) {
    this.breed = breed
    this.root = new THREE.Group(); this.body = new THREE.Group(); this.root.add(this.body); scene.add(this.root)
    this.parts = {}; this.v = v; this.phase = rr(0, 6); this.speed = 0; this.heading = 0; this.lift = 0
    const chest = this.add('chest', this.body, V(0.62, 1.52, 0), 'BuildDog'); box(chest.g, 'coal', 1.12, 1.12, 1.08, 0, 0, 0, 0.16)
    for (const s of [1, -1]) { const m = new THREE.Mesh(geos.pl ||= new THREE.PlaneGeometry(0.9, 0.9), breed.mark || mark); m.position.z = s * 0.546; if (s < 0) { m.rotation.y = Math.PI } chest.g.add(m) }
    this.kit('hip', this.body, V(-1.12, 1.48, 0)); this.kit('mid', this.body, V(-0.33, 1.48, 0)); this.kit('back', this.body, V(-0.36, 1.94, 0)); this.kit('tail', this.body, V(-1.5, 1.82, 0))
    const L = breed.legs || LEGS[v.legs ?? 0]; this.legs = [[0.8, 1], [0.8, -1], [-1.18, 1], [-1.18, -1]].map(([x, s], i) => { const p = this.add('leg' + i, this.body, V(x, 1.08, s * 0.33), L[0]); L[1](p.g); return p })
    const H = this.add('head', this.body, V(1.22, 2.2, 0), 'Your agents'); this.head = new THREE.Group(); H.g.add(this.head)
    const hc = v.head || 'cream'; box(this.head, 'coal', 0.42, 0.5, 0.46, -0.08, -0.1, 0, 0.12).rotation.z = -0.4
    box(this.head, hc, 0.98, 0.88, 0.98, 0.2, 0.46, 0, 0.18)
    if (breed.muzzle) breed.muzzle(this)
    else { box(this.head, hc, 0.6, 0.44, 0.58, 0.88, 0.28, 0, 0.14); box(this.head, 'coal', 0.2, 0.2, 0.3, 1.16, 0.44, 0, 0.08) }
    this.eyes = [1, -1].map((s) => { const e = new THREE.Group(); e.position.set(0.68, 0.62, s * 0.26); box(e, '#ffffff', 0.09, 0.28, 0.24, 0, 0, 0, 0.04); const p = box(e, '#1a1210', 0.09, 0.16, 0.14, 0.03, 0, 0, 0.04); this.head.add(e); return { e, p } })
    this.kit('ears', this.head, V(0.16, 0.88, 0)); this.home = { x: 0, z: 0 }
  }
  add(slot, parent, home, name) { return this.parts[slot] = new Part(parent, home, name, slot) }
  kit(slot, parent, home) { const i = this.v[slot] ?? 0, k = (this.breed.kit || KIT)[slot][i], p = this.add(slot, parent, home, k[0]); p.i = i; k[1](p.g); return p }
  gait(dt, t) {
    this.phase += dt * this.speed * 5.2; const w = clamp(this.speed / 0.9, 0, 1), a = Math.sin(this.phase)
    this.legs.forEach((l, i) => { if (l.p === 1) l.g.rotation.z = (i === 0 || i === 3 ? a : -a) * 0.55 * w; l.g.traverse((m) => { if (m.userData.wheel) m.rotation.y -= dt * this.speed * 3 }) })
    this.body.position.y = Math.abs(Math.cos(this.phase)) * 0.09 * w + Math.sin(t * 2.1 + this.root.id) * 0.018 + this.lift
    this.body.rotation.z = Math.sin(this.phase * 2) * 0.02 * w
    const tail = this.parts.tail; if (tail.p === 1) tail.g.rotation.x = Math.sin(t * (this.happy > t ? 17 : 7)) * (this.happy > t ? 0.6 : 0.3)
    const bl = (t * 0.27 + this.root.id * 0.37) % 1 > 0.965 ? 0.12 : 1; this.eyes.forEach((e) => { e.e.scale.y += (bl - e.e.scale.y) * 0.5 })
  }
  // Turns toward its target on the ground, and walks to it.
  go(dt, tx, tz, max, rest) {
    const p = this.root.position, dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz), on = d > (this.speed > 0.05 ? 0.12 : 0.5)
    const want = on ? Math.atan2(-dz * 0.6, dx) : rest; let turn = Math.atan2(Math.sin(want - this.heading), Math.cos(want - this.heading))
    this.heading += clamp(turn, -1, 1) * Math.min(1, dt * 4.2); this.root.rotation.y = this.heading
    const goal = on && Math.abs(turn) < 1 ? Math.min(max, d * 1.6) : 0; this.speed += (goal - this.speed) * Math.min(1, dt * 5)
    if (d > 0.01) { p.x += dx / d * Math.min(d, this.speed * dt); p.z += dz / d * Math.min(d, this.speed * dt) } return !on
  }
  look(target, dt, amt = 1) {
    const l = this.body.worldToLocal(target.clone()).sub(this.parts.head.home).sub(V(0.2, 0.45, 0)); const y = clamp(Math.atan2(-l.z, l.x), -1.25, 1.25) * amt, z = clamp(Math.atan2(l.y, Math.hypot(l.x, l.z)), -0.45, 0.6) * amt, k = Math.min(1, dt * 7)
    this.head.rotation.order = 'YZX'; this.head.rotation.y += (y - this.head.rotation.y) * k; this.head.rotation.z += (z - this.head.rotation.z) * k; this.head.rotation.x += (Math.sin(performance.now() / 1900) * 0.09 - this.head.rotation.x) * k
    this.eyes.forEach((e) => { e.p.position.z = clamp((this.head.rotation.y - y) * 0.5, -0.05, 0.05); e.p.position.y = clamp((z - this.head.rotation.z) * 0.6, -0.05, 0.05) })
  }
  drop() { scene.remove(this.root) }
}
const mix = () => ({ hip: rr(0, 3) | 0, mid: rr(0, 3) | 0, back: rr(0, 3) | 0, ears: rr(0, 3) | 0, tail: rr(0, 3) | 0, legs: rr(0, 3) | 0, head: pick(HEADS) })


return { Dog, KIT, LEGS, HEADS, C, mat, box, cyl, mix, mark, V, clamp, ease, back }
}
