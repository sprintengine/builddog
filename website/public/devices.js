// "Write it once" is one extension's page on three devices, beside its code.
// "Change your tools from your phone" is three phones that play one story.
import { $, $$, M, calm, dots, phone, player } from './window.js'

const HOUND = '<svg viewBox="0 0 16 16"></svg>'

// One page on the server, drawn by three devices. Every press changes the one model, and all three draw it.
{
  const CODE = [['', '<i class="k">const</i> layout = Stack({ children: ['], ['', "  Heading({ text: bind(<i class=\"s\">'/title'</i>) }),"], ['p', "  Progress({ label: <i class=\"s\">'Ready'</i>, value: bind(<i class=\"s\">'/ready'</i>) }),"], ['t', "  Stack({ children: each(<i class=\"s\">'/steps'</i>, <i class=\"s\">'key'</i>,"], ['t', '    Checkbox({'], ['t', "      label: bind(<i class=\"s\">'label'</i>),"], ['t', "      checked: bind(<i class=\"s\">'done'</i>),"], ['t', "      onChange: action(<i class=\"s\">'step.tick'</i>, …),"], ['t', '    })) }),'], ['s', "  Button({ text: <i class=\"s\">'Ship it'</i>,"], ['s', "    onPress: action(<i class=\"s\">'ship'</i>) }),"], ['', '] })'], ['', ' '], ['', '<i class="c">// This part runs on your server.</i>'], ['', '<i class="k">const</i> release = definePanel({'], ['', "  id: <i class=\"s\">'release'</i>, layout, load,"], ['', '  actions: {'], ['t', "    <i class=\"s\">'step.tick'</i>: ({ context, model }) =&gt;"], ['t', '      model.update((r) =&gt; tick(r, context.key)),'], ['s', "    <i class=\"s\">'ship'</i>: () =&gt; deploy(<i class=\"s\">'production'</i>),"], ['', '  },'], ['', '})'], ['', ' '], ['', 'studio.registerPanels([release])']]
  $('.src').innerHTML = '<h5 role="presentation">release.ts</h5>' + CODE.map(([k, l]) => `<div data-l="${k}" style="font-style:normal">${l.replace(/<i /g, '<i style="font-style:normal" ')}</div>`).join('')
  const STEPS = ['Tests pass on every platform', 'Release notes are written', 'Priya has tried it', 'Backups are fresh'], li = '<div class="li"><i></i><i></i><i></i></div>'
  const page = (c) => `<div class="rx ${c}"><h6 role="presentation"></h6><div class="pr"><i></i></div>${STEPS.map((s, i) => `<button class="ck1" type="button" data-i="${i}"><u>${M.tick}</u>${s}</button>`).join('')}<button class="sh" type="button"></button></div>`
  const box = $('.trio'); box.innerHTML = `<div class="dv d1">${li}<div class="rl"><span>${ICON.home}</span><span>${ICON.search}</span><span class="on">${M.rm}</span><span>${M.cv}</span></div>${page('')}</div><div class="dv d2"><div class="bar2">${li}<b>BuildDog</b></div>${page('l')}</div><div class="dv d3"><div class="sb">8:41<i></i></div>${page('')}</div>`
  const D = ['.d1', '.d2', '.d3'].map((s) => $('.rx', $(s, box))); let done, live
  const draw = () => { const n = done.filter(Boolean).length; D.forEach((d) => { $('h6', d).textContent = live ? '2.4 is live' : 'Release 2.4'; $('.pr i', d).style.width = n * 25 + '%'; $$('.ck1', d).forEach((b, i) => { b.classList.toggle('y', done[i]); b.setAttribute('aria-pressed', done[i]) }); d.classList.toggle('go1', n === 4 && !live); d.classList.toggle('up', live); $('.sh', d).textContent = live ? 'Shipped just now' : 'Ship it' }) }
  let off; const hot = (k) => { clearTimeout(off); $$('.src div').forEach((l) => l.classList.toggle('hot', l.dataset.l === k || (k === 't' && l.dataset.l === 'p'))); off = setTimeout(() => $$('.src div').forEach((l) => l.classList.remove('hot')), 1500) }
  const tick = (i) => { if (live) { live = false; done = [false, false, false, false] } done[i] = !done[i]; draw(); hot('t'); D.forEach((d) => { const b = $$('.ck1', d)[i]; b.classList.remove('fl'); void b.offsetWidth; b.classList.add('fl') }) }
  const ship = () => { if (done.every(Boolean) && !live) { live = true; draw(); hot('s') } }
  done = [true, false, false, false]; live = false; draw()
  // It plays by itself until somebody presses something, and then it is theirs.
  let theirs = false; box.addEventListener('click', (e) => { const c = e.target.closest('.ck1'), s = e.target.closest('.sh'); if (!c && !s) return; theirs = true; c ? tick(+c.dataset.i) : ship() })
  const tap = async (t, el) => { el.classList.add('tap'); await t.wait(330) }
  player($('.one')).play(async (t) => { if (calm) return
    for (;;) { for (const [d, i] of [[2, 1], [1, 2], [0, 3]]) { await t.wait(2100); if (theirs) return; const b = $$('.ck1', D[d])[i]; await tap(t, $('u', b)); if (theirs) return; tick(i); await t.wait(300); $('u', b).classList.remove('tap') }
      await t.wait(2200); if (theirs) return; await tap(t, $('.sh', D[2])); ship(); await t.wait(300); $('.sh', D[2]).classList.remove('tap'); await t.wait(6000); if (theirs) return; done = [true, false, false, false]; live = false; draw() } })
  const one = $('.one'), fit = () => { if (phone.matches) { one.style.transform = `scale(${Math.min(1, (document.documentElement.clientWidth - 50) / 340)})`; one.style.marginLeft = '20px'; one.style.marginBottom = ''; return } const k = Math.min(1, (one.parentElement.clientWidth - 48) / 1240); one.style.transform = `scale(${k})`; one.style.marginLeft = k < 1 ? '24px' : ''; one.style.marginBottom = -664 * (1 - k) + 'px' }; new ResizeObserver(fit).observe(one.parentElement); fit()
}

const sb = '<div class="sb">8:41<i></i></div>', back = '<span class="rnd"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.8 3.4 5.2 8l4.6 4.6"/></svg></span>'
const row = (c, i, p, m, n, s, w) => `<div class="ch1 ${c}"><p>${ICON.folder}${p}&ensp;${M[i]}${m}<em>${w}</em></p><b>${n}</b><p>${s}</p></div>`
const LIST = [['nd', 'server', 'web-shop', 'build-box', 'Upgrade the image library', 'Needs approval', '4m'], ['gd', 'mini', 'web-shop', 'studio-mini', 'Fix the discount end date', 'PR #224 is ready for you', '12m'], ['', 'tower', 'ranker', 'gpu-box', 'Train on last month’s searches', 'Finished overnight', '2h'], ['', 'laptop', 'phone-app', 'laptop', 'Tablet layout', 'Merged', '14h']]
const home = (top) => `<div class="tp1"><img src="brand/hound-color.svg" alt=""><span class="rnd">${ICON.search}</span><span class="rnd">${ICON.schedule}</span><span class="rnd">${ICON.settings}</span></div>${top}${LIST.map((r) => row(...r)).join('')}<span class="fab">${ICON.plus}</span>`
const ASK = 'Add a restart button to each service on my On call page.'
const A = $('#fa .fs'), B = $('#fb .fs'), C = $('#fc .fs')
const flat = '0 44L24 41 48 45 72 40 96 43 120 41 144 44 168 40 192 42 216 41 240 42', bad = '0 44L24 41 48 45 72 40 96 43 120 41 144 38 168 20 192 9 216 6 240 8'
const chart = (d, c) => `<svg viewBox="0 0 240 72" preserveAspectRatio="none"><path class="f" d="M${d}V72H0Z" fill="${c}" fill-opacity=".2"/><path class="l" d="M${d}" fill="none" stroke="${c}" stroke-width="2.6" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`
const svc = (c, n, s) => `<div class="sv1" style="--c:${c}"><u></u><div><b>${n}</b><span>${s}</span></div><i class="rs" style="font-style:normal">Restart</i></div>`
let hound = ''
const ready = fetch('brand/hound-mono-on-light.svg').then((r) => r.text()).then((s) => { hound = s.replace(/#[0-9a-f]{6}\b/gi, (m) => (parseInt(m.slice(1, 3), 16) < 90 ? '#f9f1df' : m)) }).catch(() => {})
// Where only one phone fits, the row moves on with the story, until somebody swipes it.
const phs = $('.phs'); let swiped = false
// Only a sideways movement counts, because a finger that scrolls the page lands here too.
let from = null
phs.addEventListener('touchstart', (e) => { from = e.touches[0] }, { passive: true })
phs.addEventListener('touchmove', (e) => { const p = e.touches[0], x = Math.abs(p.clientX - from.clientX); if (x > 8 && x > Math.abs(p.clientY - from.clientY)) swiped = true }, { passive: true })
phs.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) swiped = true }, { passive: true })
const show = (id) => { if (swiped || phs.scrollWidth <= phs.clientWidth + 2) return; const f = $(id); phs.scrollTo({ left: f.offsetLeft - (phs.clientWidth - f.offsetWidth) / 2, behavior: calm ? 'auto' : 'smooth' }) }
player(phs).play(async (t) => { await ready
  for (;;) {
    show('#fa'); A.innerHTML = `${sb}<div class="sc new1 on"><div class="hey">${hound || HOUND}What should we build?</div><div class="chips"><span class="chip">${ICON.folder}my-tools</span><span class="chip">${M.mini}studio-mini</span></div><div class="cp"><div class="tx"><span class="dim">Describe a task in my-tools</span></div><div class="row"><span class="rnd">${ICON.plus}</span><span class="chip">${ICON.claude}Claude</span><span class="rnd go">${ICON.send}</span></div></div></div><div class="sc hm"></div>`
    B.innerHTML = `${sb}<div class="sc hm on">${home('')}</div><div class="sc ct"><div class="hd">${back}<span class="chip">Restart from On call</span></div><div class="bd"></div><div class="rp1">Reply…<span class="rnd">${ICON.send}</span></div></div>`
    C.innerHTML = `${sb}<div class="hd">${back}<span class="chip">On call</span></div><div class="sc oc on"><div class="big1">Payments is down</div><div class="sub">Since 8:37. 41 orders are waiting.</div><div class="gr1">${chart(bad, '#f27591')}</div>${svc('#f27591', 'Payments', 'Not answering')}${svc('#8fc79a', 'Checkout', '212 ms')}${svc('#8fc79a', 'Search', '38 ms')}${svc('#8fc79a', 'Accounts', '64 ms')}</div>`
    const tx = $('.tx', A), go = $('.go', A), bd = $('.bd', B), add = (h) => bd.insertAdjacentHTML('beforeend', `<div class="pop ${h}</div>`)
    await t.wait(1300); tx.textContent = ''; await t.type(tx, ASK, 42); go.classList.add('on'); await t.wait(500); go.classList.add('tap'); await t.wait(500)
    const top = (s, c) => { $('.hm', A).innerHTML = home(row(c, 'mini', 'my-tools', 'studio-mini', 'Restart from On call', s, 'now')) }
    $('.hm', B).classList.remove('on'); $('.ct', B).classList.add('on'); add(`me1">${ASK}`); top(`Working ${dots}`, 'wk'); $('.new1', A).classList.remove('on'); $('.hm', A).classList.add('on'); await t.wait(1100); show('#fb')
    add('">I’ll add the button, and let the server side do the restart.'); await t.wait(1400)
    add(`sp">${M.look}Read 4 files`); await t.wait(800); add(`cd">Button({\n<i>  text: 'Restart',\n  onPress: action('restart'),</i>\n})`); await t.wait(1400)
    add('prm"><b>Permission needed</b><span class="dim">Restart the test server</span><div class="bs"><span>Allow once</span><span>Deny</span></div>'); top('Needs approval', 'nd'); await t.wait(1500)
    const ok = $('.prm span', B.querySelector('.bs')) || $('.bs span', B); ok.classList.add('tap'); await t.wait(550); $('.prm', B).remove(); top(`Working ${dots}`, 'wk'); add(`sp">${M.run}Restarted the test server`); await t.wait(1200)
    add('">Done. Every service on your On call page has a restart button now.'); top('On call is updated', 'gd'); await t.wait(700)
    await t.wait(phs.scrollWidth > phs.clientWidth + 2 ? 1300 : 0); show('#fc'); const oc = $('.oc', C); oc.classList.add('btns'); await t.wait(1900)
    const s = $('.sv1', C), b = $('.rs', s); b.classList.add('hot'); await t.wait(500); b.classList.add('tap'); await t.wait(550); b.classList.remove('hot', 'tap'); $('span', s).textContent = 'Restarting'; s.style.setProperty('--c', '#f0c060'); await t.wait(1700)
    $('span', s).textContent = '231 ms'; s.style.setProperty('--c', '#8fc79a'); $('.big1', C).textContent = 'Everything is up'; $('.sub', C).textContent = 'Payments came back at 8:42.'; $('.gr1', C).innerHTML = chart(flat, '#8fc79a')
    if (calm) return; await t.wait(9000)
  } })
