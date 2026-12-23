// The Bark page below its hero: the app's window, and the before and after of a dictation.
import { barkMark } from './bark-mark.js'
import { barkWindow, DICTATIONS, THEMES } from './bark-window.js'

const pick = document.querySelector('.themes')
pick.innerHTML = THEMES.map(([id, name]) => `<button type="button" data-id="${id}">${name}</button>`).join('')
const app = barkWindow(document.getElementById('app'), {
  theme: 'bark-dark',
  onTheme: (id) => { for (const b of pick.children) b.setAttribute('aria-pressed', b.dataset.id === id) },
})
pick.addEventListener('click', (e) => { if (e.target.dataset.id) app.setTheme(e.target.dataset.id) })

// ---- the ums. The arrow keys move between the tabs, as they do in any tab list.
const tabs = document.querySelector('.tabs'), paper = document.getElementById('paper')
const SHOWN = [['Email', 0], ['Message', 3], ['Code', 2]]
tabs.innerHTML = SHOWN.map(([name], i) => `<button type="button" role="tab" id="tab-${i}" aria-controls="paper">${name}</button>`).join('')
const show = (n) => {
  [...tabs.children].forEach((b, i) => { b.setAttribute('aria-selected', i === n); b.tabIndex = i === n ? 0 : -1 })
  const d = DICTATIONS[SHOWN[n][1]]
  paper.setAttribute('aria-labelledby', `tab-${n}`)
  paper.innerHTML = `<p class="raw">${d.raw}</p><div class="tidy">${d.out.map((p) => `<p>${p}</p>`).join('')}</div>`
}
tabs.addEventListener('click', (e) => { const n = [...tabs.children].indexOf(e.target); if (n >= 0) show(n) })
tabs.addEventListener('keydown', (e) => {
  const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!by) return
  const n = ([...tabs.children].indexOf(e.target) + by + SHOWN.length) % SHOWN.length; e.preventDefault(); show(n); tabs.children[n].focus()
})
show(0)

document.getElementById('bark-face').innerHTML = barkMark()
