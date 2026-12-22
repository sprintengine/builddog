// Draws a three.js scene as live brush strokes over a painted picture.
import * as THREE from 'three'
// The renderer for a canvas, or null where the browser has no WebGL or would
// run it on the processor, which is too slow for this. The page then shows
// the painting that stands behind the canvas.
export function renderer(canvas, options) {
  try {
    const gl = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true, ...options })
    gl.autoClear = false
    // Reading a shader's error log makes the page wait for the compiler.
    gl.debug.checkShaderErrors = false
    return gl
  } catch { canvas.remove(); return null }
}
const rr = (a, b) => a + (b - a) * Math.random(), clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const common = (a, b) => { while (b) [a, b] = [b, a % b]; return a }
// Says when a picture is due its next frame. Paint looks right at about 30
// frames a second, and painting on every frame of a fast screen would take the
// time that scrolling needs.
export function pace() { let last = 0; return (now) => { if (now - last < 26) return false; last = now; return true } }
export function painter({ host, gl, scene, cam, image, horizon, fit }) {
const P = { ready: false }
/* ---------- the paint ---------- */
const field = new THREE.Texture(); field.colorSpace = THREE.NoColorSpace; field.generateMipmaps = false; field.minFilter = THREE.LinearFilter
const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
const flat = new THREE.Camera(), U = { map: { value: rt.texture }, field: { value: field }, res: { value: new THREE.Vector2() }, cover: { value: new THREE.Vector4() }, t: { value: 0 } }
const SRGB = 'vec3 srgb(vec3 c){c=clamp(c,0.,1.);return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}'
const quad = (fragmentShader, o = {}) => { const s = new THREE.Scene(), m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: U, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}', fragmentShader, ...o })); m.frustumCulled = false; s.add(m); return s }
// The field, with its brush marks drifting very slightly, as if repainted.
const plate = quad(`uniform sampler2D field;uniform vec2 res;uniform vec4 cover;uniform float t;varying vec2 u;void main(){vec2 p=vec2(u.x,1.-u.y)*res;vec2 q=(p-cover.xy)/cover.zw;float sky=1.-smoothstep(.5,.62,q.y);float g=smoothstep(.72,.95,q.y);
 q.x+=sky*(.0011*sin(q.y*46.+t*.55)+.0008*sin(q.x*30.-t*.4));q.y+=sky*.0011*cos(q.x*38.+t*.5);q.x+=g*.0016*sin(q.x*60.+q.y*20.+t*1.5)*g;gl_FragColor=vec4(texture2D(field,vec2(q.x,1.-q.y)).rgb,1.);}`)
const under = quad(`uniform sampler2D map;varying vec2 u;${SRGB}void main(){vec4 c=texture2D(map,u);gl_FragColor=vec4(srgb(c.rgb/max(c.a,.001)),c.a);}`, { transparent: true })
const brush = (() => { // alpha is where the bristles leave paint, red is how high the paint stands
  const w = 128, h = 48, d = new Uint8Array(w * h * 4); const lane = Array.from({ length: h }, () => [Math.random(), Math.random(), Math.random()])
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const u = x / w, v = y / h * 2 - 1, L = lane[y], L2 = lane[Math.min(h - 1, y + 1)], b = (L[0] + L2[0]) / 2; const s = 0.03 + L[1] * 0.09, e = 0.8 + L[2] * 0.19 - v * v * 0.1; let a = clamp((u - s) * 22, 0, 1) * clamp((e - u) * 9, 0, 1) * clamp((1 - Math.abs(v)) * 6, 0, 1); a *= 0.72 + 0.28 * b; const i = (y * w + x) * 4; d[i] = 255 * clamp(0.5 + (b - 0.5) * 0.75 + (Math.abs(v) > 0.72 ? 0.16 : 0), 0, 1); d[i + 1] = d[i + 2] = 0; d[i + 3] = 255 * a }
  const t = new THREE.DataTexture(d, w, h); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t })()
U.brush = { value: brush }
const strokes = [[9, 25, 10.5, 0], [5.2, 15, 5.6, 1], [3.6, 8.5, 3.1, 2]].map(([gap, len, wid, kind]) => {
  const geo = new THREE.InstancedBufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); geo.setIndex([0, 1, 2, 0, 2, 3])
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: { ...U, size: { value: new THREE.Vector2(len, wid) } }, defines: { KIND: kind }, transparent: true, depthTest: false, depthWrite: false,
    vertexShader: `uniform sampler2D map;uniform vec2 res,size;attribute vec4 spot;varying vec2 u;varying vec4 c;${SRGB}
    float L(vec2 p,float l){vec4 s=textureLod(map,p/res,l);return dot(s.rgb,vec3(.4,.5,.2))+s.a*.35;}
    void main(){vec2 p=spot.xy;
     // Most spots have nothing under them, and stop here.
     if(textureLod(map,p/res,3.).a<.002){gl_Position=vec4(2.,2.,2.,1.);return;}
     vec4 s=textureLod(map,p/res,KIND==0?1.:0.);float a=textureLod(map,p/res,KIND==0?3.:1.).a;
     float r=KIND==0?5.:KIND==1?3.5:2.2;float lv=KIND==0?2.:1.;vec2 g=vec2(L(p+vec2(r,0.),lv)-L(p-vec2(r,0.),lv),L(p+vec2(0.,r),lv)-L(p-vec2(0.,r),lv));float m=length(g);
     bool keep=KIND==0?a>.8:KIND==1?(s.a>.42&&(m>.05||spot.z>.45)):(s.a>.5&&m>.13);
     float an=m>.035?atan(g.x,-g.y):(-.55+spot.w*.5);an+=(spot.z-.5)*.35;vec2 dir=vec2(cos(an),sin(an));if(spot.w<.0)dir=-dir;
     vec2 sz=size*(.75+spot.z*.5);if(s.a<.75)sz*=vec2(.9,.8);vec2 q=p+dir*(position.x-.5)*sz.x+vec2(-dir.y,dir.x)*position.y*sz.y*.5;
     u=vec2(position.x,position.y*.5+.5);vec3 col=srgb(s.rgb/max(s.a,.001));col+=(spot.z-.5)*(KIND==0?.09:.07)+vec3(spot.w,0.,-spot.w)*.022;c=vec4(col,s.a<.75?s.a*.95:1.);
     gl_Position=keep?vec4(q/res*2.-1.,0.,1.):vec4(2.,2.,2.,1.);}`,
    fragmentShader: 'uniform sampler2D brush;varying vec2 u;varying vec4 c;void main(){vec4 b=texture2D(brush,u);float h=b.r-texture2D(brush,u+vec2(.0,.05)).r;gl_FragColor=vec4(c.rgb+(b.r-.5)*.1+h*.16,b.a*c.a*.96);}' }))
  m.frustumCulled = false; const s = new THREE.Scene(); s.add(m); return { s, geo, gap }
})
const shade = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: 'void main(){vec4 w=modelMatrix*vec4(position,1.);w.x-=w.y*.42;w.z+=w.y*.42;w.y=0.;gl_Position=projectionMatrix*viewMatrix*w;}', fragmentShader: 'void main(){gl_FragColor=vec4(vec3(.105,.018,.03)*.58,.58);}' })

let W = 0, H = 0
P.size = () => {
  W = host.clientWidth; H = host.clientHeight; gl.setPixelRatio(Math.min(devicePixelRatio, 1.5, Math.max(1, Math.sqrt(3e6 / (W * H))))); gl.setSize(W, H, false); rt.setSize(W, H); U.res.value.set(W, H)
  const f0 = fit(W, H), s = Math.max(W / 2400, H / 1400), cx = (W - 2400 * s) * f0.x, cy = (H - 1400 * s) * (f0.y ?? 0.5); U.cover.value.set(cx, cy, 2400 * s, 1400 * s)
  const hz = cy + 1400 * s * horizon, PX = f0.px, camH = (H * f0.feet - hz) / PX, f = PX * 20 / H, M = cam.projectionMatrix
  cam.position.set(0, camH, 10); M.makePerspective(-0.1 * W / H / f, 0.1 * W / H / f, 0.1 / f, -0.1 / f, 0.1, 200); M.elements[9] = -(1 - 2 * hz / H); cam.projectionMatrixInverse.copy(M).invert(); cam.updateMatrixWorld()
  Object.assign(P, { W, H, PX })
  for (const l of strokes) {
    // Every spot is visited once, in a scattered order, so that no direction
    // shows in how the strokes overlap. The golden step does the scattering.
    const cols = Math.ceil(W / l.gap), n = cols * Math.ceil(H / l.gap), a = new Float32Array(n * 4); let step = Math.round(n * 0.618034); while (common(step, n) > 1) step++
    for (let i = 0, at = 0; i < n; i++, at = (at + step) % n) { a[i * 4] = (at % cols + rr(-0.5, 0.5)) * l.gap; a[i * 4 + 1] = (Math.floor(at / cols) + rr(-0.5, 0.5)) * l.gap; a[i * 4 + 2] = Math.random(); a[i * 4 + 3] = rr(-1, 1) }
    l.geo.setAttribute('spot', new THREE.InstancedBufferAttribute(a, 4)); l.geo.instanceCount = n
  }
}
function paint() {
  gl.setRenderTarget(rt); gl.setClearColor(0, 0); gl.clear(); scene.overrideMaterial = shade; const f = scene.fog; scene.fog = null; gl.render(scene, cam); gl.clearDepth(); scene.overrideMaterial = null; scene.fog = f; gl.render(scene, cam)
  gl.setRenderTarget(null); gl.render(plate, flat); gl.render(under, flat); for (const l of strokes) gl.render(l.s, flat)
}
// Loads the picture, and compiles every shader without holding up the page.
// Call it once the scene holds what it will show.
P.start = async () => {
  const img = new Image(); img.src = `art/${image}${matchMedia('(max-width: 759px)').matches ? '-small' : ''}.webp`; await img.decode()
  field.image = img; field.needsUpdate = true
  const compile = (target, ...what) => { gl.setRenderTarget(target); const done = gl.compileAsync(...what); gl.setRenderTarget(null); return done }
  await compile(rt, scene, cam); await compile(rt, new THREE.Mesh(new THREE.PlaneGeometry(1, 1), shade), cam, scene)
  for (const s of [plate, under, ...strokes.map((l) => l.s)]) await compile(null, s, flat)
  P.ready = true
}
P.paint = (t) => { U.t.value = t; paint() }
return P
}
