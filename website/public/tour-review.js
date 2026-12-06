// The tour's extension scene: the BuildDog window, in the homepage clone's
// light theme, with a code-review extension of our own called Lookover open
// in the pane beside a chat. Lookover is drawn only from what the extension
// SDK offers: a panel in the workspace's pane draws the branch's diff, its
// worker serves MCP tools, and an agent in the chat calls those tools to
// explain the change and to pin notes to lines of the diff. The panel hears
// each call from its worker and draws the note in place.
//
// It reuses the homepage clone: the tokens, the frame and chat styles, the
// icons, the rail (app-clone.js) and the composer (app-clone-scenes.js).

const LK_ASK = 'Review the upload retry on this branch. Explain it in Lookover and pin anything I should look at.'
const LK_REPLY = 'The change does what it says, with one problem. A 401 from the server is caught and retried like a dropped connection, so an expired sign-in spins for half a minute before anyone hears about it. I pinned that to line 54, with a note on the waits beside it.'
const LK_EXPLAIN = 'An upload used to fail for good the moment the connection dropped. Now the queue keeps the file and tries again, waiting a little longer each time. After five tries it gives up and tells the person, and the file stays saved.'

// The diff that the panel draws: [line, kind, code]. `+` is added, `-` is
// removed, and a space is unchanged.
const LK_DIFF = [
  [50, ' ', '  async send(file: QueuedFile) {'],
  [50, '-', '    const res = await this.put(file)'],
  [51, '-', '    if (!res.ok) throw new UploadFailed(file, res)'],
  [51, '+', '    for (let attempt = 1; ; attempt++) {'],
  [52, '+', '      try {'],
  [53, '+', '        return await this.put(file)'],
  [54, '+', '      } catch (err) {'],
  [55, '+', '        if (attempt === MAX_TRIES) throw new UploadFailed(file, err)'],
  [56, '+', '        await sleep(backoff(attempt))'],
  [57, '+', '      }'],
  [58, '+', '    }'],
  [59, ' ', '  }'],
]

// The notes that the agent pins, by the line that each one sits under. The
// beat is the moment in the chat when its tool call lands.
const LK_NOTES = {
  54: { beat: 4, tone: 'warn', text: 'A 401 lands here too, so an expired sign-in is retried five times before the person hears about it. Stop at once on a 401 and ask them to sign in again.' },
  56: { beat: 5, tone: 'info', text: 'The wait doubles each time, from 1 s up to 16 s, so five tries take about half a minute.' },
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function lkDiffHtml() {
  return LK_DIFF.map(([n, kind, code]) => {
    const cls = kind === '+' ? 'add' : kind === '-' ? 'del' : ''
    const note = kind !== '-' && LK_NOTES[n]
    const row = `<div class="lk-line ${cls}"><span class="lk-num">${n}</span><span class="lk-sign">${kind.trim()}</span><code>${esc(code)}</code></div>`
    if (!note) return row
    return `${row}<div class="lk-note ${note.tone}" data-beat="${note.beat}"><span class="lk-note-glyph">${ICON.claude}</span><p>${note.text}</p></div>`
  }).join('')
}

// A sequence diagram of the new flow, which the agent hands to the panel
// with its explanation. Three lifelines, and the messages between them.
function lkFlowHtml() {
  const x = { app: 34, queue: 150, server: 266 }
  const arrow = (from, to, y, label, cls = '') => {
    const dir = to > from ? -1 : 1
    return `<g class="${cls}"><line x1="${from}" y1="${y}" x2="${to + dir * 2}" y2="${y}"/><path class="head" d="M${to + dir * 6} ${y - 3.5} L${to} ${y} L${to + dir * 6} ${y + 3.5}"/><text x="${(from + to) / 2}" y="${y - 5}">${label}</text></g>`
  }
  return `
  <svg class="lk-flow" viewBox="0 0 300 170" role="img" aria-label="The app adds a file to the upload queue. The queue sends it, the connection drops, the queue waits and sends it again, and the server answers 200 OK.">
    ${Object.entries({ App: x.app, 'Upload queue': x.queue, Server: x.server }).map(([name, cx]) => `<text class="who" x="${cx}" y="12">${name}</text><line class="life" x1="${cx}" y1="22" x2="${cx}" y2="168"/>`).join('')}
    ${arrow(x.app, x.queue, 38, 'add file')}
    ${arrow(x.queue, x.server, 60, 'send')}
    <g class="lost"><line x1="${x.server - 4}" y1="74" x2="${x.queue + 4}" y2="74"/><text x="${(x.queue + x.server) / 2}" y="87">connection lost</text><path d="M${x.queue + 6} 70l8 8m0-8-8 8"/></g>
    <g class="wait"><rect x="${x.queue - 5}" y="94" width="10" height="22" rx="3"/><text x="${x.queue + 12}" y="109" text-anchor="start">wait 1 s, then 2 s</text></g>
    ${arrow(x.queue, x.server, 130, 'send again')}
    ${arrow(x.server, x.queue, 148, '200 OK', 'ok')}
    ${arrow(x.queue, x.app, 164, 'uploaded', 'ok')}
  </svg>`
}

function lkPanelHtml() {
  return `
  <section class="ac-aside lk-aside">
    <div class="ac-aside-strip"><span class="ac-tab"><span class="ac-tab-glyph">${ICON.extensions}</span><span class="ac-tab-title">Lookover</span></span></div>
    <div class="lk-panel">
      <div class="lk-head">
        <h3>Retry uploads when the connection drops</h3>
        <div class="lk-meta"><span class="ac-branch">${ICON.branch}agent/upload-retry</span><span class="ac-diff"><em class="add">+38</em><em class="del">−4</em></span><span>2 files</span></div>
      </div>
      <div class="lk-explain lk-wait" data-show="3">
        <p>${LK_EXPLAIN}</p>
        ${lkFlowHtml()}
      </div>
      <div class="lk-file">
        <div class="lk-file-head"><code>src/upload/queue.ts</code><span class="ac-diff"><em class="add">+31</em><em class="del">−2</em></span></div>
        <div class="lk-diff">${lkDiffHtml()}</div>
      </div>
    </div>
  </section>`
}

function lkChatHtml() {
  return `
  <div class="ac-chat">
    <div class="ac-column ac-transcript">
      <div class="ac-ask" data-beat="1"><div class="ac-bubble">${LK_ASK}</div></div>
      <div class="ac-turn">
        <div class="ac-fold open running" data-beat="2">${ICON.mcp}<span class="ac-fold-label"><span class="live">Calling</span><span class="done">Called 3 tools and ran 1 command</span></span>${ICON.chevron}</div>
        <div class="ac-steps">
          <div data-beat="2">${stepRow(ICON.prompt, 'Ran git', 'diff main...agent/upload-retry', '0.2s')}</div>
          <div data-beat="3">${stepRow(ICON.mcp, 'sprintengine-studio: lookover explain', 'src/upload/queue.ts', '0.1s')}</div>
          <div data-beat="4">${stepRow(ICON.mcp, 'sprintengine-studio: lookover pin', 'queue.ts:54', '0.1s')}</div>
          <div data-beat="5">${stepRow(ICON.mcp, 'sprintengine-studio: lookover pin', 'queue.ts:56', '0.1s')}</div>
        </div>
        <p class="ac-reply" data-beat="6">${LK_REPLY}</p>
        <div class="ac-turn-meta" data-beat="6">31s · 4 steps · 16:02</div>
      </div>
    </div>
    <div class="ac-column ac-dock">
      <div class="ac-pills">
        <span class="ac-pill" style="--pill: var(--sem-color-pill-pr)"><span class="ac-pill-glyph">${ICON.pr}</span>#88 open</span>
        <span class="ac-pills-gap"></span>
        <span class="ac-pill" style="--pill: var(--sem-color-pill-mcp)"><span class="ac-pill-glyph">${ICON.mcp}</span>MCP<b>4</b></span>
        <span class="ac-pill" style="--pill: var(--sem-color-pill-skills)"><span class="ac-pill-glyph">${ICON.skills}</span>Skills<b>12</b></span>
        <span class="ac-pill-min">${ICON.minimise}</span>
      </div>
      ${composerHtml()}
    </div>
  </div>`
}

function lkWindowHtml() {
  return `
  <div class="ac-win lk-win">
    ${railHtml()}
    <section class="ac-work">
      <div class="ac-band">
        <span class="ac-tab"><span class="ac-tab-glyph">${ICON.claude}</span><span class="ac-tab-title">Review the upload retry</span><i class="ac-notch"></i></span>
      </div>
      <div class="ac-scene">${lkChatHtml()}</div>
    </section>
    ${lkPanelHtml()}
  </div>`
}

{
  const stage = document.getElementById('review')
  stage.innerHTML = lkWindowHtml()
  const win = stage.querySelector('.lk-win')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const $$ = (sel) => [...stage.querySelectorAll(sel)]
  const H = 700

  // The window is drawn at the app's size, and runs past the card's right
  // edge where the card is narrower than it. On phone-sized screens it is
  // drawn smaller, so that the chat and the start of the panel still fit.
  const fitReview = () => {
    const w = stage.clientWidth
    const narrow = innerWidth < 960
    const s = narrow ? Math.min(1, w / 820) : 1
    win.style.width = `${narrow ? 1240 : Math.min(1480, Math.max(1240, w + 40))}px`
    win.style.transform = `scale(${s})`
    stage.style.height = `${Math.ceil(H * s)}px`
  }
  addEventListener('resize', fitReview)
  fitReview()

  const show = (n) => {
    $$(`[data-beat="${n}"]`).forEach((el) => { el.hidden = false; el.classList.add('ac-enter') })
    $$(`[data-show="${n}"]`).forEach((el) => el.classList.remove('lk-wait'))
  }
  const finish = () => {
    for (let n = 1; n <= 6; n++) show(n)
    $$('.ac-fold').forEach((f) => f.classList.remove('running'))
  }
  const reset = () => {
    $$('[data-beat]').forEach((el) => { el.hidden = true; el.classList.remove('ac-enter') })
    $$('[data-show]').forEach((el) => el.classList.add('lk-wait'))
    $$('.ac-fold').forEach((f) => f.classList.add('running'))
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))

  async function play() {
    for (;;) {
      reset()
      await wait(800); show(1)
      await wait(1100); show(2)
      await wait(1500); show(3)
      await wait(1900); show(4)
      await wait(1900); show(5)
      await wait(1300); $$('.ac-fold').forEach((f) => f.classList.remove('running'))
      await wait(400); show(6)
      await wait(7000)
    }
  }

  // The scene plays once the card comes into view, and stands still with
  // reduced motion.
  if (reduced) finish()
  else {
    reset()
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); play() } }, { threshold: 0.25 })
    io.observe(stage)
  }
}
