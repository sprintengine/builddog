// Mounts the app clone in the homepage's right card, fits it to the card and
// plays its scenes in a loop. With reduced motion it shows one still scene.

const clone = document.getElementById('clone')
clone.innerHTML = windowHtml() + (typeof phoneHtml === 'function' ? phoneHtml() : '')
const win = clone.querySelector('.ac-win')
const phone = clone.querySelector('.ac-phone')
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches

// The window keeps the app's own size and scales down to fit the card. From
// 1500px up the phone stands at the right and the window makes room for it.
function fitClone() {
  const w = clone.clientWidth
  const h = clone.clientHeight
  const wide = innerWidth >= 1500 && phone
  const pad = Math.max(20, Math.min(w, h) * 0.05)
  const s = Math.min((w - pad * 2) / 960, (h - pad * 2) / 1000)
  const x = wide ? pad : (w - 960 * s) / 2
  win.style.transform = `translate(${x}px, ${(h - 1000 * s) / 2}px) scale(${s})`
  if (phone) {
    phone.hidden = !wide
    if (wide) {
      const ph = Math.min(h * 0.8, 700)
      const ps = ph / 844
      phone.style.transform = `translate(${w - pad - 390 * ps}px, ${h - pad - ph}px) scale(${ps})`
    }
  }
}
addEventListener('resize', fitClone)
fitClone()
