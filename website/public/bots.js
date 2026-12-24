// The hero: a pack of dog bots. The dogs are in the page already, drawn from
// the parts that the app builds a face from. This moves them with the app's own
// clips (dog-clips.js), and plays what a few of them do in a glass window over
// the hero's painting.
// Pressing a dog plays its own scene. Nothing here needs WebGL.
import { $, $$, calm, dots, g, lights, player, point, cur } from './window.js'
import { clip, faceHtml as small } from './dog-clips.js'

const host = $('#bots'), win = $('.bot-win', host), bw = $('.bw', win)
const bots = Object.fromEntries($$('.bot', host).map((el) => [el.dataset.bot, el]))
const name = (id) => $('b', bots[id]).textContent, faceOf = (id) => $('.dg', bots[id])

/* ---------- what each dog does ---------- */
const does = {} // what each dog is busy with, which a jump for joy returns to
const set = (id, which) => { does[id] = which; clip(faceOf(id), which) }
const jump = (id) => { if (faceOf(id).dataset.clip !== 'pet-reaction') clip(faceOf(id), 'pet-reaction', () => clip(faceOf(id), does[id])) }

/* ---------- the window ---------- */
const globe = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c2.2 2.3 3.2 5 3.2 8s-1 5.7-3.2 8c-2.2-2.3-3.2-5-3.2-8s1-5.7 3.2-8Z"/></svg>'
const chat = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M5 5.75h14a1.75 1.75 0 0 1 1.75 1.75v7a1.75 1.75 0 0 1-1.75 1.75H10l-3.75 3v-3H5A1.75 1.75 0 0 1 3.25 15.5v-8A1.75 1.75 0 0 1 5 5.75Z"/></svg>'
const reload = g('<path d="M13.25 7.25A5.25 5.25 0 0 0 4.05 4.1L2.75 5.5m0 0H6m-3.25 0V2.25M2.75 8.75a5.25 5.25 0 0 0 9.2 3.15l1.3-1.4m0 0H10m3.25 0v3.25"/>', 1.35)
const html = (el, s) => { el.insertAdjacentHTML('beforeend', s); return el.lastElementChild }

let S // the parts of the window that is open
function open(id) {
  bw.className = 'bw lt'; bw.setAttribute('aria-label', `${name(id)}’s page in BuildDog`)
  bw.innerHTML = `<div class="bw-in"><div class="bw-top">${lights}<span class="pl bwho">${small(id)}<span></span></span><span class="pl ib net">${globe}</span><span class="pl ib clk">${ICON.schedule}</span></div>
    <div class="thr"></div><div class="pl bw-cmp"><span class="tx"></span><span class="snd">${ICON.send}</span></div>
    <div class="web"><div class="frm"><div class="adr">${ICON.back}${ICON.forward}${reload}<span></span></div><div class="hole"></div></div><div class="pl hnd">${small(id)}<span class="st"></span><span class="pb out"></span></div></div>
    <div class="pl rts"></div></div>${cur}`
  S = { id, thr: $('.thr', bw), web: $('.web', bw), tx: $('.tx', bw), rts: $('.rts', bw) }
  $('.bwho > span:last-child', bw).textContent = name(id); S.tx.textContent = `Message ${name(id)}`
  for (const [k, b] of Object.entries(bots)) { b.classList.toggle('on', k === id); if (does[k] !== 'waiting-for-input' && k !== id) set(k, 'waiting-for-input'); needs(k, false) }
  aim()
}
// The window points at the dog that it belongs to.
function aim() {
  if (!S) return
  const a = win.getBoundingClientRect(), b = bots[S.id].getBoundingClientRect()
  win.style.setProperty('--bx', `${Math.max(42, Math.min(a.width - 42, b.left + b.width / 2 - a.left)).toFixed(0)}px`)
}
const size = () => { bw.style.transform = `scale(${win.clientWidth / bw.offsetWidth})`; aim(); if (S) $$('.page', bw).forEach(fitPage) }
new ResizeObserver(size).observe(win)
addEventListener('resize', aim)

/* ---------- what a scene is made of ---------- */
const jobs = {}
const needs = (id, on) => { const j = $('.job', bots[id]); jobs[id] ??= j.textContent; j.textContent = on ? 'Needs you' : jobs[id]; bots[id].classList.toggle('needs', on) }
const routine = (s) => html(S.thr, `<div class="pl rtl pop">${ICON.schedule}<span>${s}</span></div>`)
const says = (s) => html(S.thr, `<div class="pl bb pop">${s}</div>`)
const mine = (s) => html(S.thr, `<div class="pl bb mine pop">${s}</div>`)
const thinks = () => html(S.thr, `<div class="pl wk pop">${dots}</div>`)
async function ask(t, s) { await t.type(S.tx, s, 34); S.tx.classList.add('typed'); await t.wait(420); S.tx.classList.remove('typed'); S.tx.textContent = `Message ${name(S.id)}`; mine(s) }
const fitPage = (p) => { p.style.transform = `scale(${p.parentNode.clientWidth / 480})` }
// One page, which is a picture in the chat or fills the window.
function page(body, url) { const p = document.createElement('div'); p.className = 'page'; p.innerHTML = `<div class="in">${body}</div>`; S.page = p; $('.adr span', bw).textContent = url; return p }
const put = (hole) => { hole.append(S.page); fitPage(S.page) }
function picture(reason) { const el = html(S.thr, `<div class="pl pic pop"><div class="hole"></div>${reason ? `<div class="ask1"><span>${reason}</span><span class="pb">Take control</span></div>` : ''}</div>`); S.hole = $('.hole', el); put(S.hole); return el }
const goto = (body, url) => { $('.in', S.page).innerHTML = body; $('.in', S.page).style.transform = ''; if (url) $('.adr span', bw).textContent = url }
const scroll = (y) => { $('.in', S.page).style.transform = `translateY(${-y}px)` }
function watch(on) { bw.classList.toggle('watch', on); $('.net', bw).innerHTML = on ? chat : globe; put(on ? $('.frm .hole', bw) : S.hole) }
function control(on) { S.web.classList.toggle('mine', on); $('.st', bw).textContent = on ? 'You’re in control' : `${name(S.id)} is browsing`; const b = $('.hnd .pb', bw); b.textContent = on ? 'Hand back' : 'Take control'; b.classList.toggle('out', !on) }
const away = () => $('.cur', bw).classList.remove('on')

const SIGN = (a, b) => `<div class="sg"><h5>Sign in</h5><div class="a">${a || 'Email'}</div><div class="b">${b || 'Password'}</div><u>Sign in</u></div>`
const BILLS = `<div class="bl"><h5>Invoices</h5><p class="i1"><b>Fern Studio</b><span>$420.00</span><span class="due">Due Friday</span></p><p class="i2"><b>Harbour Print</b><span>$86.50</span><span class="due">Due 3 Jan</span></p><p><b>Oak Street Garage</b><span>$310.00</span><span class="paid">Paid</span></p><p><b>Little Bakery</b><span>$54.20</span><span class="paid">Paid</span></p></div>`
const TENT = (c) => `<div class="im"><svg viewBox="0 0 160 130"><path d="M8 112h144" stroke="#7da07d" stroke-width="5" stroke-linecap="round"/><path d="M80 20 24 112h112z" fill="${c}"/><path d="M80 20 58 112h44z" fill="#fff" opacity=".35"/><path d="M80 46 68 112h24z" fill="#1d2433"/><path d="M80 20V8l16 6-16 6" fill="#e0533a"/></svg></div>`
const SHELF = `<div class="shop"><div class="ttl"><h5>Tents</h5></div><div class="ls"><div>${TENT('#d9a441')}<b>One-person tent</b><br>$139</div><div>${TENT('#3f7d6b')}<b>Two-person tent</b><br>$189</div><div>${TENT('#7b68b8')}<b>Family tent</b><br>$349</div></div></div>`
const ITEM = `<div class="shop"><div class="it">${TENT('#3f7d6b')}<div><h5>Two-person tent</h5><p class="pr">$189</p><s>$229</s><br><u>Add to basket</u></div></div></div>`

const R = (title, when, next) => `<div><b>${title}</b>${when}<br>Next ${next}</div>`

const SCENES = {
  async biscuit(t) {
    set('biscuit', 'working'); routine('Check the invoices'); const w = thinks(); await t.wait(1700); w.remove()
    page(SIGN(), 'billing.example.com/sign-in'); const pic = picture('Please sign in, so that I can check the invoices.'); set('biscuit', 'waiting-for-input'); needs('biscuit', true)
    await t.wait(2100); await point(t, bw, $('.ask1 .pb', bw)); needs('biscuit', false); control(true); watch(true); await t.wait(700)
    const a = $('.sg .a', bw), b = $('.sg .b', bw)
    await point(t, bw, a); a.classList.add('f', 'v'); await t.type(a, 'sam@example.com', 45); await t.wait(200)
    a.classList.remove('f'); b.classList.add('f', 'v'); await t.type(b, '••••••••••', 60); await t.wait(250)
    // With less motion, the finished still is the moment that says the most.
    if (calm) return
    await point(t, bw, $('.sg u', bw)); goto(BILLS, 'billing.example.com/invoices'); b.classList.remove('f'); await t.wait(900)
    await point(t, bw, $('.hnd .pb', bw)); control(false); away(); set('biscuit', 'working'); await t.wait(1000)
    $('.i1', bw).classList.add('hit'); await t.wait(700); $('.i2', bw).classList.add('hit'); await t.wait(1100)
    $('.ask1', pic).remove(); watch(false); await t.wait(500); says('Two invoices are new. Fern Studio is due on Friday, and Harbour Print on 3 January.'); set('biscuit', 'waiting-for-input'); jump('biscuit')
  },
  async juniper(t) {
    await t.wait(500); await ask(t, 'How much power did we use last week?'); set('juniper', 'working'); const w = thinks(); await t.wait(1500); w.remove()
    const card = html(S.thr, '<div class="pl key pop"><div><b>Energy meter key</b>I’ll read last week’s use with it.<br><span class="host">meter.example.com</span></div><div class="boxx"></div><div class="ln">BuildDog sends this only to api.meter.example.com. The agent never sees it.</div><div class="bts"><span class="pb dim">Save</span><span class="no">Don’t give it</span></div></div>')
    set('juniper', 'waiting-for-input'); needs('juniper', true); await t.wait(2300)
    const box = $('.boxx', card); await point(t, bw, box); box.classList.add('f'); await t.type(box, '••••••••••••••••••••', 60); $('.pb', card).classList.remove('dim'); await t.wait(700)
    if (calm) return
    await point(t, bw, $('.pb', card)); needs('juniper', false); card.outerHTML = '<div class="pl kept">You saved “Energy meter key”. <u>Forget it</u></div>'; away(); set('juniper', 'working')
    const w2 = thinks(); await t.wait(1800); w2.remove(); says('You used 58 kWh. Tuesday was the highest, with 14 kWh.'); set('juniper', 'waiting-for-input'); jump('juniper')
  },
  async radar(t) {
    set('radar', 'working'); routine('Check the websites'); const w = thinks(); await t.wait(1700); w.remove(); says('All four websites are up.'); set('radar', 'waiting-for-input')
    await t.wait(1300); await ask(t, 'Send me a summary every Friday at 4.'); set('radar', 'working'); const w2 = thinks(); await t.wait(1500); w2.remove(); says('I’ll do that. The first one comes this Friday.'); set('radar', 'waiting-for-input'); await t.wait(900)
    await point(t, bw, $('.clk', bw)); $('.clk', bw).classList.add('is')
    S.rts.innerHTML = R('Check the websites', 'Every 30 minutes', 'Today 9:30 AM') + R('Sum up the week', 'Every Friday at 4:00 PM', 'Fri 8 Jan 4:00 PM') + '<span class="pb out">Add a routine</span>'; S.rts.classList.add('on'); jump('radar'); await t.wait(700); away()
  },
  async pixel(t) {
    set('pixel', 'working'); routine('Watch the tent’s price'); const w = thinks(); await t.wait(1100); w.remove()
    page(SHELF, 'shop.example.com/tents'); const pic = picture(); await t.wait(1500); await point(t, bw, pic); control(false); watch(true); away(); await t.wait(1300)
    goto(ITEM, 'shop.example.com/tents/two-person'); if (calm) return
    await t.wait(2800); watch(false); await t.wait(400); says('The tent is <b>$189</b> today, down from $229. Shall I order it?'); set('pixel', 'waiting-for-input'); jump('pixel')
    await t.wait(1900); await ask(t, 'Yes please!')
  },
  async truffle(t) {
    set('truffle', 'working'); routine('Plan dinner'); const w = thinks(); await t.wait(1700); w.remove()
    says('Leek and potato soup tonight. You have everything but the leeks and the cream.'); set('truffle', 'waiting-for-input'); jump('truffle')
  },
  async maple(t) {
    set('maple', 'working'); routine('Look for concert tickets'); const w = thinks(); await t.wait(1700); w.remove()
    says('Nothing new for the harbour concert. I’ll look again in two hours.'); set('maple', 'waiting-for-input'); jump('maple')
  },
}

/* ---------- the order ---------- */
const P = player(win), show = (id, on) => P.play(async (t) => { open(id); await t.wait(450); await SCENES[id](t); for (const next of on || []) { await t.wait(4200); open(next); await t.wait(450); await SCENES[next](t) } })
for (const id of Object.keys(bots)) set(id, 'waiting-for-input')
open('biscuit'); set('biscuit', 'working'); size()
show('biscuit', calm ? [] : ['juniper', 'radar', 'pixel'])
// A scene waits while its window is off the screen, so a press brings the window into view. `nearest` moves nothing
// when all of it shows already. On a screen that is too short for all of it, the middle says the most.
const look = () => win.scrollIntoView({ block: win.offsetHeight > innerHeight ? 'center' : 'nearest', behavior: calm ? 'auto' : 'smooth' })
for (const [id, b] of Object.entries(bots)) {
  b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') jump(id) })
  b.addEventListener('click', () => { jump(id); show(id); look() })
}
