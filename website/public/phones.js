// "Control your bots from your phone" is three phones that play one story: a
// dog bot needs the person, who takes control of its page and hands it back.
// The screens are the phone app's own (mobile/src/features/residents).
import { $, $$, calm, dots, g, player } from './window.js'
import { clip, faceHtml } from './dog-clips.js'

const back = `<span class="up rnd">${ICON.back}</span>`, sb = '<div class="sb">8:41<i></i></div>'
const keys = g('<rect x="1.6" y="3.8" width="12.8" height="8.4" rx="1.3"/><path d="M4 6.5h.01M6.6 6.5h.01M9.3 6.5h.01M12 6.5h.01M5.4 9.7h5.2"/>', 1.3)
const ASKS = 'Choose two seats, and I’ll hold them for you.'
const LINES = { truffle: 'Leek and potato soup tonight.', maple: `Needs you: ${ASKS}`, pixel: 'The price is the same today.', biscuit: 'Nothing new to pay.', juniper: 'Power is cheapest at night.', radar: 'All four websites are up.' }
const name = (id) => $(`#bots .bot[data-bot=${id}] b`).textContent
const A = $('#fa .fs'), B = $('#fb .fs'), C = $('#fc .fs')

const FREE = ['A2', 'B9', 'C7', 'C8', 'E1', 'E4']
const SEATS = `<h5>Harbour concert</h5><span>12 January</span><div class="stg">Stage</div><div class="rw">${['A', 'B', 'C', 'D', 'E'].map((r) => `<div>${r}${Array.from({ length: 10 }, (_, i) => `<i class="${FREE.includes(r + (i + 1)) ? 'free' : ''}" data-s="${r}${i + 1}">${i + 1}</i>`).join('')}</div>`).join('')}</div>`
const HELD = '<div class="got"><h5>C7 and C8</h5>Harbour concert, 12 January<b>Held until 6:00\u00a0PM</b></div>'
// The chat's picture and the page itself show the same thing, as both are the bot's one browser.
const pages = () => $$('.ph-sec .seat'), fit = () => pages().forEach((p) => { p.style.transform = `scale(${p.parentNode.clientWidth / 480})` })
new ResizeObserver(fit).observe($('.phs'))

// Where only one phone fits, the row moves on with the story, until somebody swipes it.
const phs = $('.phs'); let swiped = false
// Only a sideways movement counts, because a finger that scrolls the page lands here too.
let from = null
phs.addEventListener('touchstart', (e) => { from = e.touches[0] }, { passive: true })
phs.addEventListener('touchmove', (e) => { const p = e.touches[0], x = Math.abs(p.clientX - from.clientX); if (x > 8 && x > Math.abs(p.clientY - from.clientY)) swiped = true }, { passive: true })
phs.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) swiped = true }, { passive: true })
const one = () => phs.scrollWidth > phs.clientWidth + 2
const show = (id) => { if (swiped || !one()) return; const f = $(id); phs.scrollTo({ left: f.offsetLeft - (phs.clientWidth - f.offsetWidth) / 2, behavior: calm ? 'auto' : 'smooth' }) }

const does = (which) => $$('.ph-sec .dg[data-of=maple]').forEach((d) => clip(d, which))
const line = (s, strong) => { const p = $('[data-id=maple]', A); $('u', p).textContent = s; p.classList.toggle('strong', strong) }
// What the foot of the browser says, and its button.
function hand(says, button, quiet) { $('.st', C).textContent = says; const b = $('.pl-hand .pb', C); b.textContent = button; b.classList.toggle('out', !!quiet) }
const tap = async (t, el) => { el.classList.add('tap'); await t.wait(480); el.classList.remove('tap') }

function start() {
  const seat = `<div class="pane"><div class="seat">${SEATS}</div></div>`
  A.innerHTML = `${sb}<div class="ph-top">${back}<b>Dog bots</b><span class="up rnd">${ICON.plus}</span></div><div class="pl-list">${Object.entries(LINES).map(([id, s]) => `<p data-id="${id}" class="${id === 'maple' ? 'strong' : ''}">${faceHtml(id)}<span><b></b><u>${s}</u></span></p>`).join('')}</div>`
  for (const id of Object.keys(LINES)) $(`[data-id=${id}] b`, A).textContent = name(id)
  B.innerHTML = `${sb}<div class="ph-top">${back}<span class="up ph-pill">${faceHtml('maple')}Maple${ICON.chevron}</span><span class="up rnd">${ICON.schedule}</span></div>
    <div class="pl-chat"><div class="up pl-rt"><b>${ICON.schedule}Look for concert tickets</b>Find two seats together.</div><div class="up pl-say">Row C has two seats together.</div><div class="up pl-web">${seat}<div class="help">${ASKS}<span class="pb">Take control</span></div></div><div class="pl-foot">${faceHtml('maple')}<span></span></div></div><div class="up pl-cmp">Reply…<span class="rnd">${ICON.send}</span></div>`
  C.className = 'fs'; C.innerHTML = `${sb}<div class="ph-top">${back}<span class="up ph-pill">tickets.example.com</span></div><div class="pl-stage">${seat}<u class="fing"></u><u class="fing"></u></div><div class="up pl-hand"><div>${faceHtml('maple')}<span class="st"></span><span class="up rnd">${keys}</span></div><span class="pb"></span></div>`
  hand(ASKS, 'Take control'); fit(); $$('.ph-sec .dg').forEach((d) => clip(d, 'waiting-for-input'))
}
start()
const pick = (s) => pages().forEach((p) => $(`[data-s=${s}]`, p).classList.replace('free', 'mine'))
player(phs).play(async (t) => { for (;;) {
  start(); show('#fa'); await t.wait(2400)
  const row = $('[data-id=maple]', A); row.classList.add('press'); await tap(t, $('.dg', row)); row.classList.remove('press'); show('#fb'); await t.wait(1900)
  await tap(t, $('.help .pb', B)); show('#fc'); await t.wait(300); C.classList.add('has'); hand('You’re in control', 'Hand back'); await t.wait(1300)
  // With less motion, the still is this moment, with the seats chosen.
  if (calm) { C.classList.add('zoom'); pick('C7'); pick('C8'); return }
  C.classList.add('pinch'); await t.wait(180); C.classList.add('zoom'); await t.wait(1300); C.classList.remove('pinch')
  for (const s of ['C7', 'C8']) { const el = $(`[data-s=${s}]`, C); el.classList.add('tap'); await t.wait(220); pick(s); await t.wait(600); el.classList.remove('tap') }
  await t.wait(700); await tap(t, $('.pl-hand .pb', C)); C.classList.remove('has', 'zoom'); hand('Maple is using the browser', 'Take control', true); $('.help', B).remove(); does('working'); $('.pl-foot span:last-child', B).innerHTML = dots; line('Working · Row C has two seats together.', false)
  await t.wait(2300); pages().forEach((p) => { p.innerHTML = HELD }); await t.wait(1600)
  show('#fb'); await t.wait(one() ? 700 : 0); $('.pl-web', B).insertAdjacentHTML('beforebegin', '<div class="up pl-say pop">C7 and C8 are yours until 6:00\u00a0PM. They’re $70 together, so pay when you’re ready.</div>'); $('.pl-foot span:last-child', B).textContent = ''
  does('waiting-for-input'); line('C7 and C8 are yours until 6:00\u00a0PM. They’re $70 together, so pay when you’re ready.', true); await t.wait(9000)
} })
