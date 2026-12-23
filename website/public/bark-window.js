// A working copy of the Bark app's window. The microphone types a sentence, a
// dictation opens from the list, and the theme changes. What doesn't work here
// is drawn as plain text, so that nobody tabs to a button that does nothing.
import { barkMark, barkWord } from './bark-mark.js'

const ICONS = {
  home: '<path d="M3 8.5 10 3l7 5.5V16a1 1 0 0 1-1 1h-3.5v-5h-5v5H4a1 1 0 0 1-1-1z"/>',
  models: '<path d="m10 3 7 3.6-7 3.6-7-3.6zM3 10.2l7 3.6 7-3.6M3 13.6l7 3.6 7-3.6"/>',
  train: '<path d="M2.5 10H6l2-6 4 12 2-6h3.5"/>',
  look: '<path d="M3 6h7M14 6h3M3 14h3M10 14h7"/><circle cx="12" cy="6" r="2"/><circle cx="8" cy="14" r="2"/>',
  search: '<circle cx="9" cy="9" r="5.5"/><path d="m13 13 4 4"/>',
  mic: '<rect x="7.2" y="2.5" width="5.6" height="9.5" rx="2.8"/><path d="M4.5 9.5a5.5 5.5 0 0 0 11 0M10 15v2.5"/>',
  stop: '<rect x="6" y="6" width="8" height="8" rx="1.6" fill="currentColor"/>',
  copy: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M13 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/>',
  check: '<path d="m4.5 10.5 3.8 3.8 7.4-8"/>',
  side: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M8 4v12"/>',
  style: '<path d="M5 6V4.5h10V6M10 4.5v11M8 15.5h4"/>',
  paste: '<path d="M7 5H5.5A1.5 1.5 0 0 0 4 6.5v9A1.5 1.5 0 0 0 5.5 17h9a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 14.5 5H13"/><rect x="7" y="3" width="6" height="4" rx="1"/>',
  edit: '<path d="m4 16 .8-3.2L13.5 4 16 6.5l-8.8 8.7z"/>',
  list: '<path d="M3.5 6h13M3.5 10h13M3.5 14h8"/>',
}
const icon = (n) => `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${ICONS[n]}</svg>`

// `raw` is what was said, with the words that Bark takes out marked. Each `out`
// is what Bark's own cleanup makes of it in that app's style, so run a new
// example through Bark before you add it here.
export const DICTATIONS = [
  { app: 'Mail', style: 'Email', at: '2m', day: 'Today', title: 'Could you send the revised quote', raw: 'Hi Aoife, <s>um,</s> could you send the revised quote by <s>Thursday, no wait,</s> Friday, and copy in Declan? He’s handling the kitchen side now. Thanks, Sam.', out: ['Hi Aoife,', 'Could you send the revised quote by Friday, and copy in Declan? He’s handling the kitchen side now.', 'Thanks,<br>Sam'] },
  { app: 'Slack', style: 'Casual', at: '14m', title: 'Running a bit late, start without me', raw: '<s>Uh,</s> running a bit late, start without me', out: ['Running a bit late, start without me'] },
  { app: 'Xcode', style: 'Code', at: '41m', title: 'Rename fetchQuote to loadQuote and make it async', raw: 'Rename camel case fetch quote to camel case load quote and, <s>um,</s> make it async', out: ['Rename fetchQuote to loadQuote and make it async'] },
  { app: 'Messages', style: 'Casual', at: '1h', title: 'On the train now, home by seven', raw: '<s>Um,</s> on the train now, home by <s>six, no wait,</s> seven', out: ['On the train now, home by seven'] },
  { app: 'Notes', style: 'Notes', at: '3h', title: 'Ask about the worktop and the tiles', raw: 'Ask about the worktop <s>uh</s> and the <s>the</s> tiles', out: ['Ask about the worktop and the tiles'] },
  { app: 'Mail', style: 'Email', at: '1d', day: 'Yesterday', title: 'Lovely to meet you both today', raw: 'Lovely to meet you both today. <s>Um,</s> I’ll send the drawings over tomorrow.', out: ['Lovely to meet you both today. I’ll send the drawings over tomorrow.'] },
]
export const THEMES = [
  ['bark-light', 'Bark Light', 'url(art/call-small.webp)', '#fffaf0'],
  ['bark-dark', 'Bark Dark', 'url(art/howl-small.webp)', '#111729'],
  ['light', 'Light', 'linear-gradient(#fff, #fff)', '#f1f1f4'],
  ['dark', 'Dark', 'linear-gradient(#0b0b0b, #0b0b0b)', '#222'],
]
const SENTENCE = 'Can you send the revised quote to Aoife by Thursday?'.split(' ')
// Loudness over time, shaped like speech: words with small gaps between them.
const loudness = (t) => (Math.sin(t * 9) * 0.5 + 0.5) * (0.55 + 0.45 * Math.sin(t * 2.3 + 1)) * (Math.sin(t * 1.1) > -0.85 ? 1 : 0.1)

export function barkWindow(host, { theme, onTheme }) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const el = document.createElement('div'); el.className = 'bw'; el.setAttribute('role', 'group'); el.setAttribute('aria-label', 'The Bark app, to try'); host.append(el)
  let view = 'home', row = 0, stop = null

  const words = (d) => d.out.join(' ').replace('<br>', ' ').split(' ').length
  const badge = (d) => `<i class="bw-app" data-app="${d.app}" aria-hidden="true">${d.app.slice(0, 2)}</i>`
  const path = (from, to) => `<div class="bw-path">${from} <i>/</i> <b>${to}</b></div>`
  const NOTE = `${icon('style')}Note`
  const PAGES = {
    home: () => `<div class="bw-page bw-home"><span class="bw-input" aria-hidden="true">${icon('mic')}MacBook Pro Microphone</span><p class="bw-title">Hold fn and speak.</p><div class="bw-comp"><p class="bw-say" aria-live="polite">Press the microphone to see it type.</p><div class="bw-tools"><span class="bw-take">${NOTE}</span><span class="bw-model">Parakeet v3 <em>This Mac</em></span><button class="bw-mic" aria-label="Dictate">${icon('mic')}</button></div></div><div class="bw-week"><p><b>11,787</b>words this week</p><p><b>3h 32m</b>saved</p><p><b>144</b>words a minute</p></div></div>`,
    one: () => { const d = DICTATIONS[row]; return `<div class="bw-page">${path(badge(d) + d.app, d.title)}<div class="bw-one"><div><p class="bw-raw">${d.raw}</p><p class="bw-when">${d.at} ago, into ${d.app}</p><div class="bw-out${d.style === 'Code' ? ' code' : ''}">${d.out.map((p) => `<p>${p}</p>`).join('')}</div></div><div class="bw-acts"><button class="bw-copy">${icon('copy')}Copy text</button><span aria-hidden="true">${icon('paste')}Paste again</span><span aria-hidden="true">${icon('edit')}Edit text</span><span aria-hidden="true">${icon('style')}${d.style} <em>style</em></span></div></div></div>` },
    look: () => `<div class="bw-page">${path('Settings', 'General')}<div class="bw-in"><p class="bw-title">General</p><p class="bw-head">Appearance</p><div class="bw-card bw-themes">${THEMES.map(([id, name, art, c]) => `<button data-theme-id="${id}" aria-pressed="${id === theme}"><i style="background-image:${art};--c:${c}"></i>${name}</button>`).join('')}</div><p class="bw-head">Shortcut</p><div class="bw-card"><p>Dictation shortcut<kbd>⇧⌘1</kbd></p><p>Hold fn to dictate<em>On</em></p></div></div></div>`,
  }
  const door = (v, name) => `<button class="bw-ic${v === view ? ' on' : ''}" data-view="${v}" aria-label="${name}">${icon(v)}</button>`
  const rows = () => DICTATIONS.map((d, i) => `${d.day ? `<p class="bw-day">${d.day}</p>` : ''}<button class="bw-row${view === 'one' && row === i ? ' on' : ''}${d.style === 'Code' ? ' code' : ''}" data-row="${i}"><span>${badge(d)}${d.app}<time>${d.at}</time></span><b>${d.title}</b><small>${d.style} · ${words(d)} words</small></button>`).join('')

  function draw(focus) {
    stop?.(); el.dataset.theme = theme; el.classList.remove('list')
    el.innerHTML = `<div class="bw-side"><div class="bw-top" aria-hidden="true"><i></i><i></i><i></i>${icon('side')}<div class="bw-brand">${barkMark()}${barkWord()}</div></div><div class="bw-search" aria-hidden="true">${icon('search')}Search<kbd>⌘F</kbd></div><div class="bw-list">${rows()}</div><div class="bw-ready" aria-hidden="true"><b>Parakeet v3</b><span>Ready on this Mac</span></div><div class="bw-foot">${door('home', 'Home')}<span class="bw-ic" aria-hidden="true">${icon('models')}</span><span class="bw-ic" aria-hidden="true">${icon('train')}</span>${door('look', 'Settings')}</div></div><div class="bw-main${view === 'home' ? ' paint' : ''}"><button class="bw-menu" aria-label="Dictations" aria-expanded="false">${icon('list')}</button>${PAGES[view]()}</div>`
    // Drawing replaces the button that was pressed, so focus goes to the new one. On a phone that one may be in the closed list.
    if (focus) { const next = el.querySelector(focus); (next?.checkVisibility({ visibilityProperty: true }) ? next : el.querySelector('.bw-menu')).focus({ preventScroll: true }) }
  }

  function dictate() {
    const say = el.querySelector('.bw-say'), mic = el.querySelector('.bw-mic'), take = el.querySelector('.bw-take'), ready = el.querySelector('.bw-ready')
    say.textContent = ''; say.classList.add('has')
    if (still) { say.textContent = SENTENCE.join(' '); return }
    // One announcement of the whole sentence, not one for each word.
    say.setAttribute('aria-busy', 'true')
    mic.classList.add('live'); ready.classList.add('live'); mic.innerHTML = icon('stop'); mic.setAttribute('aria-label', 'Stop')
    take.innerHTML = `${barkMark(4)}<time>0:00</time><span class="bw-level">${'<i></i>'.repeat(18)}</span>`
    const chin = take.querySelector('.bark-chin'), bars = [...take.querySelectorAll('i')], clock = take.querySelector('time'), heard = bars.map(() => 0), t0 = performance.now()
    let said = 0
    const level = setInterval(() => {
      const t = (performance.now() - t0) / 1000, v = loudness(t); heard.push(v); heard.shift()
      bars.forEach((b, i) => { b.style.height = `${3 + heard[i] * 13}px` }); chin.style.transform = `rotate(${2 + v * 30}deg)`
      clock.textContent = `0:0${Math.floor(t)}`; ready.lastChild.textContent = `Listening ${clock.textContent}`
    }, 70)
    const speech = setInterval(() => { if (said === SENTENCE.length) stop(); else say.insertAdjacentHTML('beforeend', `<span>${SENTENCE[said++]} </span>`) }, 290)
    stop = () => {
      clearInterval(level); clearInterval(speech); stop = null; take.innerHTML = NOTE
      ready.classList.remove('live'); ready.lastChild.textContent = 'Ready on this Mac'
      say.removeAttribute('aria-busy'); mic.classList.remove('live'); mic.innerHTML = icon('mic'); mic.setAttribute('aria-label', 'Dictate')
    }
  }

  const setTheme = (id, focus) => { theme = id; draw(focus); onTheme(id) }
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b) { if (e.target.closest('.bw-main')) list(false); return }
    if (b.dataset.view) { view = b.dataset.view; draw(`[data-view=${view}]`) }
    else if (b.dataset.row) { view = 'one'; row = +b.dataset.row; draw(`[data-row="${row}"]`) }
    else if (b.dataset.themeId) setTheme(b.dataset.themeId, `[data-theme-id=${b.dataset.themeId}]`)
    else if (b.matches('.bw-mic')) { if (stop) stop(); else dictate() }
    else if (b.matches('.bw-menu')) list(!el.classList.contains('list'))
    else if (b.matches('.bw-copy')) navigator.clipboard?.writeText(el.querySelector('.bw-out').innerText).then(() => { b.innerHTML = `${icon('check')}Copied` }, () => {})
  })
  const list = (open) => { el.classList.toggle('list', open); el.querySelector('.bw-menu').setAttribute('aria-expanded', open) }
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && el.classList.contains('list')) { list(false); el.querySelector('.bw-menu').focus() } })

  // On a wide page the window is scaled as one picture. On a phone the stylesheet lays it out instead.
  const fit = () => { el.style.transform = host.clientWidth < 760 ? '' : `scale(${host.clientWidth / 1180})` }
  draw(); fit(); new ResizeObserver(fit).observe(host); onTheme(theme)
  return { setTheme }
}
