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
  list: '<path d="M3.5 6h13M3.5 10h13M3.5 14h8"/>',
}
const icon = (n) => `<svg class="i" viewBox="0 0 20 20" aria-hidden="true">${ICONS[n]}</svg>`

// `raw` is what was said, with the words that Bark takes out struck through.
export const DICTATIONS = [
  { app: 'Mail', at: '2m', day: 'Today', title: 'Could you send the revised quote', raw: 'Hi Aoife, <s>um,</s> could you send the revised quote by <s>Thursday, no wait,</s> Friday, and copy in Declan? He’s handling the kitchen side now. Thanks, Sam.', out: ['Hi Aoife,', 'Could you send the revised quote by Friday, and copy in Declan? He’s handling the kitchen side now.', 'Thanks,<br>Sam'] },
  { app: 'Slack', at: '14m', title: 'Running ten minutes late, start without me', raw: '<s>Uh,</s> running ten minutes late, start without me', out: ['Running ten minutes late, start without me'] },
  { app: 'Xcode', at: '41m', title: 'Rename fetchQuote to loadQuote', raw: 'Rename fetch quote to load quote <s>and, um,</s> and make it async', out: ['Rename <code>fetchQuote</code> to <code>loadQuote</code> and make it <code>async</code>'] },
  { app: 'Messages', at: '1h', title: 'On the train now, home by half six', raw: 'On the train now, home by <s>six, I mean</s> half six', out: ['On the train now, home by half six'] },
  { app: 'Notes', at: '3h', title: 'Ask about the worktop and the tiles', raw: 'Ask about the worktop, <s>uh,</s> and the, <s>the</s> tiles', out: ['Ask about the worktop and the tiles.'] },
  { app: 'Mail', at: '4:12 pm', day: 'Yesterday', title: 'Lovely to meet you both today', raw: 'Lovely to meet you both today. <s>Um,</s> I’ll send the drawings over tomorrow.', out: ['Lovely to meet you both today. I’ll send the drawings over tomorrow.'] },
  { app: 'Safari', at: '11:30 am', title: 'Best way to seal an oak worktop', raw: 'Best way to seal an oak worktop', out: ['Best way to seal an oak worktop'] },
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

  const PAGES = {
    home: () => `<div class="bw-page bw-home"><p class="bw-title">Hold fn and speak.</p><div class="bw-comp"><p class="bw-say" aria-live="polite">Press the microphone to see it type.</p><div class="bw-tools">Parakeet v3 <em>on this Mac</em><button class="bw-mic" aria-label="Dictate">${icon('mic')}</button></div></div><div class="bw-week"><p><b>11,787</b>words this week</p><p><b>3h 32m</b>saved on typing</p><p><b>144</b>words a minute</p></div></div>`,
    one: () => { const d = DICTATIONS[row]; return `<div class="bw-page"><div class="bw-one"><p class="bw-raw">${d.raw}</p><div class="bw-out">${d.out.map((p) => `<p>${p}</p>`).join('')}</div><p class="bw-meta">Typed into ${d.app}</p><button class="bw-copy">${icon('copy')}Copy</button></div></div>` },
    look: () => `<div class="bw-page"><div class="bw-in"><p class="bw-title">Appearance</p><div class="bw-themes">${THEMES.map(([id, name, art, c]) => `<button data-theme-id="${id}" aria-pressed="${id === theme}"><i style="background-image:${art};--c:${c}"></i>${name}</button>`).join('')}</div></div></div>`,
  }
  const door = (v, name) => `<button class="bw-ic${v === view ? ' on' : ''}" data-view="${v}" aria-label="${name}">${icon(v)}</button>`
  const rows = () => DICTATIONS.map((d, i) => `${d.day ? `<p class="bw-day">${d.day}</p>` : ''}<button class="bw-row${view === 'one' && row === i ? ' on' : ''}" data-row="${i}"><span>${d.app}<time>${d.at}</time></span><b>${d.title}</b></button>`).join('')

  function draw(focus) {
    stop?.(); el.dataset.theme = theme; el.classList.remove('list')
    el.innerHTML = `<div class="bw-side"><div class="bw-top" aria-hidden="true"><i></i><i></i><i></i><div class="bw-brand">${barkMark()}${barkWord()}</div></div><div class="bw-search" aria-hidden="true">${icon('search')}Search<kbd>⌘F</kbd></div><div class="bw-list">${rows()}</div><div class="bw-foot">${door('home', 'Home')}<span class="bw-ic" aria-hidden="true">${icon('models')}</span><span class="bw-ic" aria-hidden="true">${icon('train')}</span>${door('look', 'Appearance')}</div></div><div class="bw-main${view === 'home' ? ' paint' : ''}"><button class="bw-menu" aria-label="Dictations" aria-expanded="false">${icon('list')}</button>${PAGES[view]()}</div>`
    // Drawing replaces the button that was pressed, so focus goes to the new one. On a phone that one may be in the closed list.
    if (focus) { const next = el.querySelector(focus); (next?.checkVisibility({ visibilityProperty: true }) ? next : el.querySelector('.bw-menu')).focus({ preventScroll: true }) }
  }

  function dictate() {
    const say = el.querySelector('.bw-say'), mic = el.querySelector('.bw-mic'), main = el.querySelector('.bw-main')
    el.querySelector('.bw-pill')?.remove()
    const pill = document.createElement('div'); pill.className = 'bw-pill'
    let said = 0, gone
    const finish = () => {
      pill.innerHTML = `${barkMark(0)}Got it <small>${said} word${said === 1 ? '' : 's'}</small>`
      gone = setTimeout(() => pill.remove(), 2200)
    }
    say.textContent = ''; say.classList.add('has'); main.append(pill)
    if (still) { say.textContent = SENTENCE.join(' '); said = SENTENCE.length; finish(); return }
    // One announcement of the whole sentence, not one for each word.
    say.setAttribute('aria-busy', 'true')
    mic.classList.add('live'); mic.innerHTML = icon('stop'); mic.setAttribute('aria-label', 'Stop')
    pill.innerHTML = `${barkMark(4)}<div class="bw-level">${'<i></i>'.repeat(18)}</div><time>0:00</time>`
    const chin = pill.querySelector('.bark-chin'), bars = [...pill.querySelectorAll('i')], clock = pill.querySelector('time'), heard = bars.map(() => 0), t0 = performance.now()
    const level = setInterval(() => {
      const t = (performance.now() - t0) / 1000, v = loudness(t); heard.push(v); heard.shift()
      bars.forEach((b, i) => { b.style.height = `${5 + heard[i] * 21}px` }); chin.style.transform = `rotate(${2 + v * 30}deg)`; clock.textContent = `0:0${Math.floor(t)}`
    }, 70)
    const words = setInterval(() => { if (said === SENTENCE.length) stop(); else say.insertAdjacentHTML('beforeend', `<span>${SENTENCE[said++]} </span>`) }, 290)
    stop = () => {
      clearInterval(level); clearInterval(words); clearTimeout(gone); stop = null
      say.removeAttribute('aria-busy'); mic.classList.remove('live'); mic.innerHTML = icon('mic'); mic.setAttribute('aria-label', 'Dictate'); finish()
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
