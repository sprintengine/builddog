// The homepage's A2UI demo. A worker's messages stream into
// a code window, and the same surface draws itself in three clients at once:
// the desktop window, the phone and a browser tab. The messages follow the
// shapes of A2UI 1.0 and the catalogue builddog/catalog/7. The clients here
// are a drawing of the idea, not the real reader.

const AX_CATALOG = ['Stack', 'Row', 'Text', 'Heading', 'Button', 'IconButton', 'Badge', 'Card', 'List', 'ListItem', 'Input', 'Switch', 'Select', 'Separator', 'Progress', 'Spinner', 'EmptyState', 'Link', 'Code', 'Textarea', 'Checkbox', 'RadioGroup', 'Slider', 'Field', 'Tabs', 'Tab', 'Collapsible', 'Toolbar', 'Grid', 'Table', 'Tree', 'Markdown', 'CodeView', 'Image', 'KeyValue', 'Callout', 'Skeleton', 'RelativeTime', 'Box', 'Board', 'Lane', 'LaneFoot', 'BoardCard', 'AgentIcon', 'Icon', 'StackedProgress', 'AgentPicker', 'Menu', 'MenuItem', 'Dialog', 'Drawer', 'DateTimeInput']

const AX_CHECKS = [
  { id: 'tests', name: 'Tests pass' },
  { id: 'review', name: 'Review is in' },
  { id: 'notes', name: 'Release notes written' },
]

// Each message is the lines that stream in, and what the clients then draw.
const AX_MESSAGES = [
  {
    lines: [
      '{"version":"1.0","createSurface":{',
      '  "surfaceId":"release",',
      '  "catalogId":"builddog/catalog/7",',
      '  "dataModel":{"title":"Release 2.4","done":0,',
      '    "checks":[{"id":"tests","name":"Tests pass"},',
      '      {"id":"review","name":"Review is in"},',
      '      {"id":"notes","name":"Release notes written"}]}}}',
    ],
    apply: (s) => { s.parts.add('surface') },
  },
  {
    lines: [
      '{"updateComponents":{"surfaceId":"release","components":[',
      '  {"id":"root","component":"Stack",',
      '    "children":["head","bar","list","ship"]},',
      '  {"id":"head","component":"Row","children":["title","open"]},',
      '  {"id":"title","component":"Heading","text":{"@path":"/title"}},',
      '  {"id":"open","component":"Badge","text":{"@call":"formatString",',
      '    "args":{"value":"${/done} of 3 done"}}}]}}',
    ],
    apply: (s) => { s.parts.add('head'); s.used.push('Stack', 'Row', 'Heading', 'Badge') },
  },
  {
    lines: [
      '{"updateComponents":{"surfaceId":"release","components":[',
      '  {"id":"bar","component":"Progress","value":{"@path":"/done"},"max":3},',
      '  {"id":"list","component":"Stack","children":',
      '    {"componentId":"row","path":"/checks","key":"id"}},',
      '  {"id":"row","component":"Checkbox","label":{"@path":"name"},',
      '    "checked":{"@path":"done"}}]}}',
    ],
    apply: (s) => { s.parts.add('bar'); s.parts.add('list'); s.used.push('Progress', 'Checkbox') },
  },
  {
    lines: [
      '{"updateComponents":{"surfaceId":"release","components":[',
      '  {"id":"ship","component":"Button","text":"Ship it","variant":"solid",',
      '    "onPress":{"event":{"name":"ship"}},',
      '    "@checks":[{"@call":"numeric","args":{"value":{"@path":"/done"},"min":3},',
      '      "message":"Every check has to pass first."}]}]}}',
    ],
    apply: (s) => { s.parts.add('ship'); s.used.push('Button') },
  },
  ...AX_CHECKS.map((c, i) => ({
    pause: 900,
    lines: [`{"updateDataModel":{"surfaceId":"release","path":"/checks/${i}/done","value":true}}`, `{"updateDataModel":{"surfaceId":"release","path":"/done","value":${i + 1}}}`],
    apply: (s) => { s.done.add(c.id) },
  })),
]

const axEsc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function axPaint(line) {
  return axEsc(line)
    .replace(/"component":"([^"]*)"/g, '\u0001$1\u0002')
    .replace(/"([^"]*)"(:)?/g, (m, s, colon) => (colon ? `<span class="k">"${s}"</span>:` : `<span class="s">"${s}"</span>`))
    .replace(/\u0001([^\u0002]*)\u0002/g, '<span class="k">"component"</span>:<span class="c">"$1"</span>')
}

const AX_TICK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>'

function axSurface() {
  return `
  <div class="ax-ui">
    <div class="ax-part ax-head" data-part="head"><b>Release 2.4</b><span class="ax-badge"><span class="ax-done">0</span> of 3 done</span></div>
    <div class="ax-part ax-progress" data-part="bar"><i></i></div>
    <div class="ax-part ax-list" data-part="list">${AX_CHECKS.map((c) => `<button type="button" class="ax-check" data-check="${c.id}" aria-pressed="false"><i>${AX_TICK}</i><span>${c.name}</span></button>`).join('')}</div>
    <button type="button" class="ax-part ax-btn" data-part="ship" disabled>Ship it</button>
  </div>`
}

{
  const root = document.getElementById('a2ui')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  root.classList.add('ax')
  root.innerHTML = `
  <div class="ax-stream" aria-hidden="true">
    <div class="ax-stream-bar"><i></i><i></i><i></i><span>release-board, a worker on build-box</span></div>
    <div class="ax-code"><div class="ax-lines"></div></div>
  </div>
  <div class="ax-clients">
    <div class="ax-client ax-win"><div class="ax-chrome"><i></i><i></i><i></i><span>Release board</span></div><div class="ax-surface">${axSurface()}</div></div>
    <div class="ax-client ax-web"><div class="ax-chrome"><span class="ax-url">mac-mini.example.ts.net</span></div><div class="ax-surface">${axSurface()}</div></div>
    <div class="ax-client ax-phone"><div class="ax-chrome"><i></i></div><div class="ax-surface">${axSurface()}</div></div>
  </div>
  <div class="ax-catalog" aria-hidden="true">${AX_CATALOG.map((n) => `<span data-name="${n}">${n}</span>`).join('')}</div>`

  const lines = root.querySelector('.ax-lines')
  const code = root.querySelector('.ax-code')
  const fresh = () => ({ parts: new Set(), used: [], done: new Set(), shipped: false })
  let state = fresh()

  function draw() {
    root.querySelectorAll('.ax-surface').forEach((el) => {
      el.classList.toggle('live', state.parts.has('surface'))
      el.querySelectorAll('[data-part]').forEach((part) => part.classList.toggle('in', state.parts.has(part.dataset.part)))
      el.querySelectorAll('[data-check]').forEach((c) => { const on = state.done.has(c.dataset.check); c.classList.toggle('on', on); c.setAttribute('aria-pressed', on) })
      el.querySelector('.ax-done').textContent = state.done.size
      el.querySelector('.ax-progress i').style.width = `${(state.done.size / 3) * 100}%`
      const ship = el.querySelector('.ax-btn')
      ship.disabled = state.done.size < 3 || state.shipped
      ship.textContent = state.shipped ? 'Shipped' : 'Ship it'
    })
    root.querySelectorAll('.ax-catalog span').forEach((chip) => chip.classList.toggle('on', state.used.includes(chip.dataset.name)))
  }

  function put(text, out = false) {
    const el = document.createElement('div')
    el.className = `ax-line${out ? ' out' : ''}`
    el.innerHTML = axPaint(text)
    lines.appendChild(el)
    while (lines.children.length > 80) lines.firstChild.remove()
    code.scrollTop = code.scrollHeight
  }

  // A press in any client changes all three, and sends the worker an action.
  let touched = 0
  root.addEventListener('click', (event) => {
    const check = event.target.closest('[data-check]')
    const ship = event.target.closest('.ax-btn')
    if (!check && !ship) return
    touched = performance.now()
    if (check) {
      const id = check.dataset.check
      if (state.done.has(id)) state.done.delete(id); else state.done.add(id)
      state.shipped = false
      put(`{"action":{"name":"toggle","surfaceId":"release","sourceComponentId":"row","context":{"id":"${id}"}}}`, true)
    } else if (!ship.disabled) {
      state.shipped = true
      put('{"action":{"name":"ship","surfaceId":"release","sourceComponentId":"ship","context":{}}}', true)
    }
    draw()
  })

  function still() {
    state = fresh()
    lines.innerHTML = ''
    for (const m of AX_MESSAGES) { m.lines.forEach((l) => put(l)); m.apply(state) }
    draw()
  }

  // The stream plays while the demo is on screen, and waits while a visitor
  // is pressing things.
  let pass = 0
  let seen = false
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  async function play(mine) {
    for (;;) {
      state = fresh(); lines.innerHTML = ''; draw()
      await sleep(500)
      for (const m of AX_MESSAGES) {
        if (m.pause) await sleep(m.pause)
        for (const l of m.lines) {
          while (!seen) await sleep(300)
          if (mine !== pass) return
          put(l)
          await sleep(110)
        }
        m.apply(state); draw()
        await sleep(650)
      }
      await sleep(5200)
      while (performance.now() - touched < 9000) await sleep(500)
      if (mine !== pass) return
    }
  }
  const start = () => { pass += 1; if (reduce.matches) still(); else play(pass) }
  new IntersectionObserver((entries) => { seen = entries[entries.length - 1].isIntersecting }, { threshold: 0.15 }).observe(root)
  reduce.addEventListener('change', start)
  start()
}
