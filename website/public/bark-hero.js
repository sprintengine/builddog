// The Bark page's hero: the Bark dog stands in a painted field and says
// things. Each word leaves his mouth and lands in the text box. Without WebGL
// the painting stands alone, and the box holds the first sentence.
import * as THREE from 'three'
import { barkDog } from './bark-dog.js'
import { dogkit } from './dogkit.js'
import { pace, painter, renderer } from './paint.js'

const host = document.getElementById('scene'), canvas = host.querySelector('canvas'), words = host.querySelector('.words'), box = host.querySelector('.heard'), typed = box.querySelector('b')
const LINES = [typed.textContent, 'Could you send the revised quote by Friday?', 'Rename the button, then ship it.', 'Remind me to buy dog biscuits.']
const still = matchMedia('(prefers-reduced-motion: reduce)').matches
const gl = renderer(canvas, { antialias: false, alpha: false })
if (gl) run()

function run() {
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 0.1, 200); scene.fog = new THREE.Fog('#cfe4f0', 14, 95)
scene.add(new THREE.HemisphereLight('#fff6e6', '#6f9a72', 2.2))
const key = new THREE.DirectionalLight('#fff3dc', 2.3); key.position.set(-5, 7, 8); scene.add(key)
const rim = new THREE.DirectionalLight('#ffe0a0', 3.4); rim.position.set(5, 5, -9); scene.add(rim)
const K = dogkit(scene), { V } = K, dog = barkDog(K)
const P = painter({ host, gl, scene, cam, image: 'shore', horizon: 0.605, fit: (w, h) => w < 760 ? { x: 0.7, px: w * 0.17, feet: 0.7 } : { x: 0.7, px: Math.min(h * 0.128, w * 0.082), feet: 0.86 } })
const size = () => { P.size(); dog.root.position.x = (P.W * (P.W < 760 ? 0.6 : 0.74) - P.W / 2) / P.PX; dog.heading = dog.root.rotation.y = Math.PI + 0.62 }

let now = 0, open = 0, line = 0, next = 0, at = 0.6, pause = 0, flying = []
const lips = V(0, 0, 0), look = V(0, 0, 0)
function say(text) {
  const el = document.createElement('span'); el.textContent = text; words.append(el); open = 1
  // Aim past the words before this one, including those that are still in the air.
  const before = LINES[line].split(' ').slice(0, next).join(' ').length
  dog.lips(lips).project(cam); const b = box.getBoundingClientRect(), h = host.getBoundingClientRect()
  flying.push({ el, t: 0, x: (lips.x + 1) / 2 * P.W, y: (1 - lips.y) / 2 * P.H, tx: b.left - h.left + 40 + before * 9.6 % (b.width * 0.8), ty: b.top - h.top + 34 })
}
function talk(dt) {
  const list = LINES[line].split(' ')
  if (now > at && next < list.length) { if (next === 0) typed.textContent = ''; say(list[next]); next++; at = now + 0.34 + Math.random() * 0.1 }
  else if (next === list.length && !flying.length) {
    if (!pause) { pause = now + 2.4; dog.happy = now + 2 } else if (now > pause) { pause = 0; line = (line + 1) % LINES.length; next = 0 }
  }
  flying = flying.filter((f) => {
    f.t += dt / 0.85; const k = Math.min(1, f.t), e = k * k * (3 - 2 * k), s = Math.min(1, 0.35 + k * 2.4) * (k > 0.88 ? 1 - (k - 0.88) * 3 : 1)
    f.el.style.transform = `translate(${f.x + (f.tx - f.x) * e}px,${f.y + (f.ty - f.y) * e - Math.sin(k * Math.PI) * P.H * 0.13}px) translate(-50%,-50%) scale(${s}) rotate(${(1 - k) * -9}deg)`
    if (k < 1) return true
    f.el.remove(); typed.textContent += `${typed.textContent ? ' ' : ''}${f.el.textContent}`; return false
  })
}
function step(dt) {
  now += dt; open *= Math.pow(0.02, dt)
  if (still) open = 1; else talk(dt)
  dog.voice(open, now, still ? 1 : Math.min(1, dt * 16)); dog.gait(dt, now); dog.root.updateMatrixWorld()
  dog.look(look.set(dog.root.position.x - 7, 3.2 + open * 1.6 + Math.sin(now * 0.6) * 0.4, 5), dt)
}
size(); P.start()
let seen = true, last = performance.now(), drawn = false; new IntersectionObserver((e) => { seen = e[0].isIntersecting }).observe(host)
addEventListener('resize', () => { size(); drawn = false })
const due = pace()
const loop = (n) => {
  requestAnimationFrame(loop); if (!due(n)) return
  const dt = Math.min(0.05, (n - last) / 1000); last = n
  if (!seen || !P.ready || document.hidden || (still && drawn)) return
  if (still) { for (let i = 0; i < 40; i++) step(0.05); drawn = true } else step(dt)
  P.paint(now)
}
requestAnimationFrame(loop)
}
