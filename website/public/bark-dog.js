// The Bark dog: a breed for dogkit.js. He is blue, his mouth opens, and his
// back is a level meter whose bars rise with his voice.
import * as THREE from 'three'
import { BLOCKS, POSE } from './bark-mark.js'

const BLUE = '#2f62f0', PALE = '#8fb4ff'

// The mark on his chest, drawn with his mouth open.
function chest() {
  const c = document.createElement('canvas'); c.width = c.height = 256
  const g = c.getContext('2d'), rad = Math.PI / 180, turn = ([x, y], a) => { g.translate(x, y); g.rotate(a * rad); g.translate(-x, -y) }
  const fill = (d, colour) => { g.fillStyle = colour; g.fill(new Path2D(d)) }
  g.translate(26, 42); g.scale(0.135, 0.135); turn(POSE.neck, POSE.tilt)
  for (const k of ['earB', 'earF', 'head', 'snout', 'nose']) fill(BLOCKS[k], PALE)
  fill(BLOCKS.eyes, '#fff6e9'); turn(POSE.hinge, 20); fill(BLOCKS.chin, PALE)
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace
  return new THREE.MeshStandardMaterial({ map, transparent: true, roughness: 0.7 })
}

export function barkDog({ Dog, box, cyl }) {
  let bars, jaw
  const dog = new Dog({ head: BLUE }, {
    mark: chest(),
    legs: ['', (g) => { box(g, 'cream', 0.34, 0.72, 0.34, 0, -0.32, 0, 0.1); box(g, BLUE, 0.46, 0.26, 0.42, 0.05, -0.89, 0, 0.1) }],
    kit: {
      hip: [['', (g) => box(g, 'cream', 0.92, 1, 1)]],
      mid: [['', (g) => box(g, BLUE, 0.84, 0.9, 0.92)]],
      back: [['', (g) => { bars = ['yellow', 'orange', 'cream', 'yellow', 'orange'].map((c, i) => { const p = new THREE.Group(); p.position.set(-0.86 + i * 0.3, -0.08, 0); g.add(p); box(p, c, 0.2, 1, 0.34, 0, 0.5, 0, 0.09); p.scale.y = 0.35; return p }) }]],
      ears: [['', (g) => { for (const s of [1, -1]) cyl(g, BLUE, 0.02, 0.25, 0.6, -0.12, 0.2, s * 0.3, 0, 0.18, 4).rotation.y = Math.PI / 4 }]],
      tail: [['', (g) => { box(g, BLUE, 0.2, 0.62, 0.2, -0.16, 0.26, 0, 0.08).rotation.z = 0.55; box(g, 'cream', 0.24, 0.24, 0.24, -0.36, 0.58, 0, 0.08) }]],
    },
    muzzle: ({ head }) => {
      box(head, 'cream', 0.72, 0.26, 0.6, 0.94, 0.42, 0, 0.1); box(head, 'coal', 0.22, 0.2, 0.32, 1.26, 0.56, 0, 0.08); box(head, '#5a1430', 0.1, 0.2, 0.44, 0.66, 0.22, 0, 0.04)
      // The jaw hangs from the back of the muzzle.
      jaw = new THREE.Group(); jaw.position.set(0.58, 0.24, 0); head.add(jaw)
      box(jaw, 'cream', 0.64, 0.17, 0.52, 0.34, -0.06, 0, 0.07); box(jaw, 'pink', 0.44, 0.07, 0.3, 0.32, 0.05, 0, 0.03)
    },
  })
  // How wide his mouth is, from 0 to 1, and where the bars stand at that moment.
  dog.voice = (open, t, ease = 1) => {
    jaw.rotation.z = -open * 0.62
    bars.forEach((b, i) => { b.scale.y += (0.35 + open * (0.5 + 0.7 * Math.abs(Math.sin(t * (7 + i * 2.3) + i))) - b.scale.y) * ease })
  }
  // A point between his lips, in the scene.
  dog.lips = (v) => { dog.head.updateWorldMatrix(true, false); return dog.head.localToWorld(v.set(1.15, 0.2, 0)) }
  return dog
}
