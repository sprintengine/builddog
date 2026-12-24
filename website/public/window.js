// The app's window, drawn for the homepage: its icons, its chat list, and the
// clock that its scenes play by. extensions.js, terminals.js, bots.js and
// phones.js draw with it. A window is drawn at one size and scaled to its place: 1240 by
// 775, or 430 by 780 on a phone, where it is `slim` and has no chat list.
// The headings inside a window are part of the drawing, so they are marked as
// presentation and stay out of the page's own outline.
export const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)]
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
export const g = (b, w = 1.4) => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${b}</svg>`
export const M = {
  server: g('<rect x="2" y="2.2" width="12" height="11.6" rx="1.4"/><path d="M2 6.07h12M2 9.93h12M4.4 4.13h1.6M4.4 8h1.6M4.4 11.87h1.6"/>'),
  mini: g('<rect x="2" y="5.2" width="12" height="5.6" rx="1.6"/><circle cx="4.7" cy="8" r=".75" fill="currentColor"/>'),
  laptop: g('<rect x="3" y="2.8" width="10" height="7.4" rx="1.3"/><path d="M1.8 12.2h12.4"/>'),
  tower: g('<rect x="4.4" y="1.8" width="7.2" height="12.4" rx="1.3"/><path d="M6.6 4.6h2.8M6.6 6.8h2.8"/>'),
  day: g('<rect x="2.2" y="3" width="11.6" height="10.8" rx="2"/><path d="M2.2 6.6h11.6M5.4 1.8v2.4M10.6 1.8v2.4M5.6 10l1.6 1.5 3-3"/>'),
  rel: g('<path d="M1.6 8.4h3l1.8-4.8 3 9 1.9-4.2h3.1"/>'),
  cv: g('<path d="M10.9 2.6l2.5 2.5-7.6 7.6-3.3.8.8-3.3zM2.4 5.2c.6-2.4 2.6-3 3.6-2.2"/>'),
  rm: g('<path d="M2 3.6h6.4M5 8h7M8 12.4h6" stroke-width="2.4"/>'),
  cm: g('<rect x="1.8" y="2" width="5" height="5" rx="1.2"/><rect x="9.4" y="4" width="4.8" height="4" rx="1.2"/><rect x="4.4" y="10" width="7" height="4" rx="1.2"/><path d="M4.4 7l1.8 3M11.6 8l-1.6 2"/>'),
  tick: g('<path d="M3 8.5l3.2 3.2L13 4.8"/>', 2), file: g('<path d="M4 1.8h5l3 3v9.4H4zM9 1.8v3h3"/>'), look: g('<circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4 14 14"/>'), run: g('<path d="M2.6 4l4 4-4 4M8 12.4h5.4"/>'),
  codex: '<img src="brand/hound-color.svg" alt="" width="13">',
}
export const cur = '<div class="cur"><svg viewBox="0 0 24 26"><path d="M3 2l17 11-7.6 1.3L8.6 22z" fill="#190d08" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg></div>'
export const dots = '<span class="dots3"><i></i><i></i><i></i></span>', av = `<span class="av">${ICON.claude}</span>`
export const row = (r, c = '') => `<div class="r ${c}"><p>${M[r[0]]}<span>${r[1]}</span><em>${r[4] || ''}</em></p><b>${r[2]}</b><p class="ln2 ${r[5] || ''}"><span>${r[3]}</span></p></div>`
export const ROWS = [['server', 'web-shop', 'Speed up the search page', 'Running the tests', '2m', 'go'], ['laptop', 'phone-app', 'Dark mode for settings', 'Ready for you to look at', '9m'], ['mini', 'web-shop', 'Move invoices to the new API', 'PR #212 is waiting for checks', '31m'], ['server', 'data-jobs', 'Last night’s import stopped', 'The disk filled up at 02:14', '1h'], ['tower', 'docs', 'Write the upgrade guide', 'Merged', '3h'], ['laptop', 'phone-app', 'Fix the badge on Android', 'Merged', '5h']]
export const side = (rows) => `<div class="side"><div class="nc">${ICON.newChat}New chat</div><div class="list">${rows.map((r) => row(r)).join('')}</div></div>`
export const lights = '<div class="li"><i></i><i></i><i></i></div>'
export const railFoot = `<div class="foot"><span class="rb">${ICON.settings}</span><img src="brand/hound-color.svg" alt=""></div>`

// A run stops when another one starts, and waits while its window is off the screen.
export const player = (box) => {
  let id = 0, seen = false, first = null
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen && first) { const f = first; first = null; f() } }, { threshold: .25 }).observe(box)
  return { play(fn) { const me = ++id, t = { live: () => me === id }
    t.wait = async (ms) => { let left = calm ? 0 : ms; do { await new Promise((r) => setTimeout(r, Math.min(left, 100))); if (me !== id) throw 0; if ((seen && !document.hidden) || calm) left -= 100 } while (left > 0) }
    t.type = async (el, s, ms = 24) => { el.classList.add('caret'); if (calm) el.textContent = s; else for (let i = 2; i < s.length + 2; i += 2) { el.textContent = s.slice(0, i); await t.wait(ms) } el.classList.remove('caret') }
    const go = () => fn(t).catch((e) => { if (e) console.error(e) }); seen || calm ? go() : (first = go) } }
}
// A phone, by the same width as the stylesheets. innerWidth is no use for this:
// a phone's browser can report it too wide while the page is still loading.
export const phone = matchMedia('(max-width: 759px)')
// `again` runs when a window that is on the page changes between its two shapes.
export const fit = (xw, again) => {
  const w = $('.w', xw), f = $('.xw-fit', xw)
  let was
  const set = () => {
    const slim = phone.matches
    w.classList.toggle('slim', slim)
    const k = f.clientWidth / (slim ? 430 : 1240)
    w.style.transform = `scale(${k})`
    if (was !== undefined && was !== slim) again?.()
    was = slim
  }
  new ResizeObserver(set).observe(xw); phone.addEventListener('change', set); set()
  // The painting behind a new chat is large, so it waits until the window is close.
  new IntersectionObserver(([e], io) => { if (e.isIntersecting) { w.classList.add('near'); io.disconnect() } }, { rootMargin: '700px' }).observe(xw)
}
// Where an element is inside its window, in the window's own units.
const at = (el, w) => { const a = el.getBoundingClientRect(), b = w.getBoundingClientRect(), k = b.width / w.offsetWidth; return [(a.left - b.left + a.width / 2) / k, (a.top - b.top + a.height / 2) / k] }
export const point = async (t, w, el) => { const c = $('.cur', w), [x, y] = at(el, w); c.classList.add('on'); c.style.transform = `translate(${x - 3}px,${y - 2}px)`; await t.wait(900); c.classList.remove('hit'); void c.offsetWidth; c.classList.add('hit'); await t.wait(180) }
