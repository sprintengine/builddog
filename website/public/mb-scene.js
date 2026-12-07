// The homepage's hero: a laptop on a desk, with the BuildDog window from the
// app clone running on its screen. The view starts on the whole laptop, holds
// there for a moment so the words can be read, and then zooms in on the
// screen by itself. Nothing waits on a scroll. The window then plays five scenes in a loop: agents on several
// models, an HTML visual in a reply, a forwarded port, a terminal, and an
// extension panel that an agent drives.
//
// It reuses the clone's icons, rail, chat list, chart, terminal, dock and
// clock (app-clone-*.js). The page supplies .mb-track > .mb-stage, with
// .mb-intro, .mb-view > .mb-cam and .mb-caption inside it.

ICON.codex = '<svg viewBox="0 0 158.7128 157.296" fill="currentColor" aria-hidden="true"><path d="M60.8734,57.2556v-14.9432c0-1.2586.4722-2.2029,1.5728-2.8314l30.0443-17.3023c4.0899-2.3593,8.9662-3.4599,13.9988-3.4599,18.8759,0,30.8307,14.6289,30.8307,30.2006,0,1.1007,0,2.3593-.158,3.6178l-31.1446-18.2467c-1.8872-1.1006-3.7754-1.1006-5.6629,0l-39.4812,22.9651ZM131.0276,115.4561v-35.7074c0-2.2028-.9446-3.7756-2.8318-4.8763l-39.481-22.9651,12.8982-7.3934c1.1007-.6285,2.0453-.6285,3.1458,0l30.0441,17.3024c8.6523,5.0341,14.4708,15.7296,14.4708,26.1107,0,11.9539-7.0769,22.965-18.2461,27.527v.0021ZM51.593,83.9964l-12.8982-7.5497c-1.1007-.6285-1.5728-1.5728-1.5728-2.8314v-34.6048c0-16.8303,12.8982-29.5722,30.3585-29.5722,6.607,0,12.7403,2.2029,17.9324,6.1349l-30.987,17.9324c-1.8871,1.1007-2.8314,2.6735-2.8314,4.8764v45.6159l-.0014-.0015ZM79.3562,100.0403l-18.4829-10.3811v-22.0209l18.4829-10.3811,18.4812,10.3811v22.0209l-18.4812,10.3811ZM91.2319,147.8591c-6.607,0-12.7403-2.2031-17.9324-6.1344l30.9866-17.9333c1.8872-1.1005,2.8318-2.6728,2.8318-4.8759v-45.616l13.0564,7.5498c1.1005.6285,1.5723,1.5728,1.5723,2.8314v34.6051c0,16.8297-13.0564,29.5723-30.5147,29.5723v.001ZM53.9522,112.7822l-30.0443-17.3024c-8.652-5.0343-14.471-15.7296-14.471-26.1107,0-12.1119,7.2356-22.9652,18.403-27.5272v35.8634c0,2.2028.9443,3.7756,2.8314,4.8763l39.3248,22.8068-12.8982,7.3938c-1.1007.6287-2.045.6287-3.1456,0ZM52.2229,138.5791c-17.7745,0-30.8306-13.3713-30.8306-29.8871,0-1.2585.1578-2.5169.3143-3.7754l30.987,17.9323c1.8871,1.1005,3.7757,1.1005,5.6628,0l39.4811-22.807v14.9435c0,1.2585-.4721,2.2021-1.5728,2.8308l-30.0443,17.3025c-4.0898,2.359-8.9662,3.4605-13.9989,3.4605h.0014ZM91.2319,157.296c19.0327,0,34.9188-13.5272,38.5383-31.4594,17.6164-4.562,28.9425-21.0779,28.9425-37.908,0-11.0112-4.719-21.7066-13.2133-29.4143.7867-3.3035,1.2595-6.607,1.2595-9.909,0-22.4929-18.2471-39.3247-39.3251-39.3247-4.2461,0-8.3363.6285-12.4262,2.045-7.0792-6.9213-16.8318-11.3254-27.5271-11.3254-19.0331,0-34.9191,13.5268-38.5384,31.4591C11.3255,36.0212,0,52.5373,0,69.3675c0,11.0112,4.7184,21.7065,13.2125,29.4142-.7865,3.3035-1.2586,6.6067-1.2586,9.9092,0,22.4923,18.2466,39.3241,39.3248,39.3241,4.2462,0,8.3362-.6277,12.426-2.0441,7.0776,6.921,16.8302,11.3251,27.5271,11.3251Z"/></svg>'
ICON.container = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.6 13.6 4.8 8 8 2.4 4.8Z" fill="currentColor" fill-opacity=".45"/><path d="M13.6 4.8V11.2L8 14.4V8Z" fill="currentColor" fill-opacity=".18"/><path d="M8 1.6 13.6 4.8V11.2L8 14.4 2.4 11.2V4.8ZM2.4 4.8 8 8 13.6 4.8M8 8V14.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
ICON.plug = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2v3M10.5 2v3M3.5 5h9v2.5a4.5 4.5 0 0 1-9 0zM8 12v2"/></svg>'
ICON.sparkle = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M7 2.5 8.2 6l3.3 1-3.3 1.2L7 11.5 5.8 8.2 2.5 7l3.3-1zM12 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/></svg>'
ICON.check = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>'

const CAPTIONS = {
  agents: 'One agent hands work to others, each on a different model. You can watch them all at once.',
  visual: 'Agents can answer with charts, tables and diagrams, drawn right in the chat.',
  ports: 'Run a dev server in a container on another machine, and open it right here.',
  term: 'Any chat can be a terminal that runs the coding agent that you already use.',
  board: 'An extension draws this board, and the agent moves its cards while you watch.',
}
const TITLES = {
  agents: 'Ship the upload retry queue',
  visual: 'Chart the frame times',
  ports: 'Preview the soak report',
  term: '',
  board: 'Plan release 2.4',
}
const PANES = { agents: 'subs', visual: 'viz', ports: 'browser', term: 'browser', board: 'board' }

// The composer as the app draws it today: the plus, the plug with its count
// of plugins, the skills spark, the container that the chat runs in, and the
// model.
function mbComposer(model = 'Fable 5.2') {
  return `
  <div class="ac-composer">
    <div class="ac-field"><span class="ac-placeholder">Reply…</span></div>
    <div class="ac-composer-row">
      <span class="ac-plus">${ICON.plus}</span>
      <span class="ac-tool"><i>${ICON.plug}</i><b>3</b></span>
      <span class="ac-tool"><i>${ICON.sparkle}</i></span>
      <span class="mb-chip"><i>${ICON.container}</i>orbit-dev</span>
      <span class="ac-grow"></span>
      <span class="ac-model"><span class="ac-model-logo">${ICON.claude}</span>${model}</span>
      <span class="ac-send">${ICON.send}</span>
    </div>
  </div>`
}

const prPill = (n, add) => `<span class="ac-pill" style="--pill: var(--sem-color-pill-pr)"><span class="ac-pill-glyph">${ICON.pr}</span>#${n}<span class="mb-ci run"><i></i>${ICON.check}</span><em class="mb-add">+${add}</em></span>`
const agentsPill = `<span class="ac-pill"><span class="ac-pill-logos mb-logos"><i class="cx">${ICON.codex}</i><i>${ICON.claude}</i></span><b>2</b></span>`
const serverPill = `<span class="ac-pill" style="--pill: var(--sem-color-pill-running)"><span class="ac-pill-glyph">${ICON.server}</span><code>:5173</code></span>`
const chevronPill = `<span class="ac-pill-min">${ICON.minimise}</span>`

function mbDock(pills, sub = '') {
  return `<div class="ac-column ac-dock mb-dock">${sub}<div class="ac-pills">${pills}</div>${mbComposer()}</div>`
}

function agentsScene() {
  return `
  <div class="ac-chat">
    <div class="ac-column ac-transcript ac-follow">
      <div class="ac-ask" data-beat="1"><div class="ac-bubble">Ship the upload retry queue. Get an Opus review while Codex writes the tests.</div></div>
      <div class="ac-turn">
        <div class="ac-fold" data-beat="2">${ICON.prompt}<span class="ac-fold-label">Ran 1 command · wrote 1 file</span>${ICON.chevron}</div>
        <div class="mb-sub" data-beat="3">
          <span class="mb-sub-logo">${ICON.claude}</span>
          <span class="mb-sub-text"><b>general-purpose agent</b><span>Opus review of PR 212</span><small>Now: <span class="mb-now">Reading the review brief</span></small></span>
          <span class="mb-working">Working · <span class="mb-timer" data-from="133"></span></span>
        </div>
        <div class="mb-started" data-beat="4"><span class="mb-started-logo">${ICON.codex}</span><span class="mb-started-words">Started a subagent · Codex · gpt-6.1</span><span class="mb-working">Working · <span class="mb-timer" data-from="131"></span></span></div>
        <div class="ac-turn-meta" data-beat="4">Fable 5.2 · 2m 16s · 2 steps · 10:15</div>
        <p class="ac-reply" data-beat="5">Both are at work in the orbit-dev container. I will merge once the review is in and the checks on the pull request pass.</p>
      </div>
    </div>
    ${mbDock(`${agentsPill}${prPill(212, 10)}${chevronPill}`, `<div class="mb-subline" data-beat="3"><span class="mb-working">${WORKING}<span class="mb-count">1 subagent working</span></span><span class="mb-timer-wrap">· <span class="mb-timer" data-from="65"></span></span><u>See subagents</u></div>`)}
  </div>`
}

// A table that the agent drew as HTML: the slowest frames, which sort
// themselves by another column while the scene plays.
const SLOW = [
  { at: '1:52', ms: 25.8, cause: 'Autosave' },
  { at: '0:40', ms: 23.5, cause: 'Autosave' },
  { at: '1:20', ms: 21.4, cause: 'Autosave' },
  { at: '1:07', ms: 12.9, cause: 'Shader compile' },
]
function tableHtml() {
  return `<div class="mb-table"><div class="mb-tr mb-th"><span data-col="at">Time</span><span data-col="ms" class="sorted">Frame<i></i></span><span>Cause</span></div>${SLOW.map((r, i) => `<div class="mb-tr" data-at="${r.at}" style="--i:${i}"><span>${r.at}</span><span><b style="--w:${(r.ms / 28) * 100}%"></b>${r.ms.toFixed(1)} ms</span><span>${r.cause}</span></div>`).join('')}</div>`
}

// A diagram that the agent drew as HTML: how an autosave holds up a frame,
// and the fix.
function diagramHtml() {
  const node = (cls, title, note) => `<div class="mb-node ${cls}"><b>${title}</b><small>${note}</small></div>`
  return `<div class="mb-diagram">
    <h3>How an autosave holds up a frame</h3>
    ${node('', 'The autosave starts', 'About every 40 seconds')}
    <i class="mb-arrow"></i>
    ${node('', 'The game is written to disk', 'On the main thread, for about 14 ms')}
    <i class="mb-arrow"></i>
    ${node('hot', 'The frame misses its 16.7 ms budget', 'It takes 25.8 ms at worst')}
    <div class="mb-fix"><b>The fix</b><span>Write the save on a worker thread, so the frame never waits for it.</span></div>
  </div>`
}

function visualScene() {
  return `
  <div class="ac-chat">
    <div class="ac-column ac-transcript ac-follow">
      <div class="ac-ask" data-beat="1"><div class="ac-bubble">Chart last night’s frame times so I can see where the spikes are.</div></div>
      <div class="ac-turn">
        <div class="ac-fold" data-beat="2">${ICON.prompt}<span class="ac-fold-label">Ran 2 commands</span>${ICON.chevron}</div>
        <p class="ac-reply" data-beat="2">Frame time holds near 9 ms, and it jumps past the 16.7 ms budget three times.</p>
        <div class="ac-visual" data-beat="3"><div class="ac-visual-head">${ICON.html}<span>Visual</span></div><div class="ac-visual-body">${chartHtml()}</div></div>
        <p class="ac-reply" data-beat="4">Each spike follows an autosave. Here are the slowest frames, which you can sort.</p>
        <div class="ac-visual" data-beat="4"><div class="ac-visual-head">${ICON.html}<span>Visual</span></div><div class="ac-visual-body">${tableHtml()}</div></div>
        <p class="ac-reply" data-beat="5">The save runs on the main thread, so the frame has to wait for it. I drew how that happens beside the chat.</p>
        <div class="ac-turn-meta" data-beat="5">Fable 5.2 · 38s · 3 steps · 10:21</div>
      </div>
    </div>
    ${mbDock(`${prPill(214, 64)}${chevronPill}`)}
  </div>`
}

function portsScene() {
  return `
  <div class="ac-chat">
    <div class="ac-column ac-transcript ac-follow">
      <div class="ac-ask" data-beat="1"><div class="ac-bubble">Start the dev server in the container and show me the soak report.</div></div>
      <div class="ac-turn">
        <div class="ac-fold open" data-beat="2">${ICON.prompt}<span class="ac-fold-label">Ran 1 command and opened 1 page</span>${ICON.chevron}</div>
        <div class="ac-steps">
          <div data-beat="2">${stepRow(ICON.prompt, 'Ran npm', 'run dev', '1.4s')}</div>
          <div data-beat="3">${stepRow(ICON.server, 'Forwarded port 5173', 'orbit-dev on build-box', '0.2s')}</div>
          <div data-beat="4">${stepRow(ICON.html, 'Opened', 'localhost:5173/soak', '0.3s')}</div>
        </div>
        <p class="ac-reply" data-beat="5">The server runs in the orbit-dev container on build-box. Port 5173 is forwarded to this machine, and the report is open beside the chat.</p>
        <div class="ac-turn-meta" data-beat="5">Fable 5.2 · 9s · 3 steps · 10:24</div>
      </div>
    </div>
    ${mbDock(`<span data-beat="3">${serverPill}</span>${prPill(214, 64)}${chevronPill}`)}
  </div>`
}

const BOARD_CARDS = [
  { id: 'retry', title: 'Retry uploads when the connection drops', tag: '#212' },
  { id: 'notes', title: 'Write the release notes', tag: 'docs' },
  { id: 'soak', title: 'Run the overnight soak', tag: 'perf' },
  { id: 'freeze', title: 'Freeze the feature list', tag: 'plan' },
]
function boardScene() {
  return `
  <div class="ac-chat">
    <div class="ac-column ac-transcript ac-follow">
      <div class="ac-ask" data-beat="1"><div class="ac-bubble">Put release 2.4 on the board and start on the first card.</div></div>
      <div class="ac-turn">
        <div class="ac-fold open" data-beat="2">${ICON.mcp}<span class="ac-fold-label">Called 4 tools</span>${ICON.chevron}</div>
        <div class="ac-steps">
          <div data-beat="2">${stepRow(ICON.mcp, 'Sprint board: add', 'Retry uploads', '0.1s')}</div>
          <div data-beat="3">${stepRow(ICON.mcp, 'Sprint board: add', '2 more cards', '0.1s')}</div>
          <div data-beat="4">${stepRow(ICON.mcp, 'Sprint board: move', 'Retry uploads to Doing', '0.1s')}</div>
          <div data-beat="5">${stepRow(ICON.mcp, 'Sprint board: move', 'Soak to Done', '0.1s')}</div>
        </div>
        <p class="ac-reply" data-beat="6">The release is on the board. I took the retry card, and the soak run from last night is already done.</p>
        <div class="ac-turn-meta" data-beat="6">Fable 5.2 · 11s · 4 steps · 10:31</div>
      </div>
    </div>
    ${mbDock(`${prPill(212, 10)}${chevronPill}`)}
  </div>`
}

// The pane beside the chat. One of three shows: the subagents at work, the
// built-in browser, or the extension's board.
// The panel beside a chat, as the app draws it when you choose See subagents:
// the chat's head, its subagents as rows, and the rows about this chat. It
// follows ChatPanel, ChatPanelSubagents and PanelRow in the app.
const DIFF_GLYPH = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="M5 3v5M2.5 5.5h5M9 11.5h4.5"/><rect x="1.5" y="1.5" width="13" height="13" rx="3"/></svg>'
function panelRow(glyph, label, detail, meta, attrs = '') {
  return `<div class="mb-prow" ${attrs}><span class="mb-prow-glyph">${glyph}</span><span class="mb-prow-text"><b>${label}</b>${detail ? `<span>${detail}</span>` : ''}</span>${meta ? `<span class="mb-prow-meta">${meta}</span>` : ''}</div>`
}
function subsPane() {
  const chevron = `<i class="mb-chev">${ICON.chevron}</i>`
  return `
  <div class="mb-pane mb-panel" data-p="subs">
    <header class="mb-panel-head">
      <span class="mb-panel-icon">${ICON.claude}</span>
      <h2>Ship the upload retry queue</h2>
      <p>Claude Code · Fable 5.2 · <i>${ICON.remote}</i>build-box</p>
    </header>
    <section class="mb-panel-sec"><h4>Subagents</h4>
      ${panelRow(ICON.claude, 'Opus review of PR 212', `<em class="mb-live">Working · <span class="mb-timer" data-from="133"></span></em>`, `<span class="mb-ro">Read-only</span>${chevron}`, 'data-subrow="0" hidden')}
      ${panelRow(ICON.codex, 'Tests for the retry queue', `<em class="mb-live">Working · <span class="mb-timer" data-from="131"></span></em>`, chevron, 'data-subrow="1" hidden')}
    </section>
    <section class="mb-panel-sec"><h4>This chat</h4>
      ${panelRow(DIFF_GLYPH, 'Changes', '', '<span class="mb-stat"><b>+142</b> <s>−8</s></span>')}
      ${panelRow(ICON.folder, 'Files', '', '')}
      ${panelRow(ICON.terminal, 'Terminal', '', '')}
      ${panelRow(ICON.branch, 'Branch', 'agent/upload-retry, in a worktree', '')}
      ${panelRow(ICON.pr, 'Pull request', '#212 · checks running', '')}
    </section>
  </div>`
}
function browserPane() {
  return `
  <div class="mb-pane" data-p="browser">
    <div class="ac-aside-strip"><span class="ac-tab"><span class="ac-tab-glyph">${ICON.server}</span><span class="ac-tab-title mb-url-tab">New tab</span></span></div>
    <div class="ac-address"><span>${ICON.back}</span><span>${ICON.forward}</span><code class="mb-url"></code><span class="mb-fwd" data-open><i>${ICON.remote}</i>build-box</span></div>
    <div class="mb-start" data-closed><b>Nothing to open yet</b><span>Enter a URL above, or start a dev server to see it here.</span></div>
    <div class="ac-page" data-open><h3>Soak report</h3><div class="mb-tiles"><span><b>7,200</b>frames</span><span><b>9.1 ms</b>median</span><span><b>3</b>over budget</span></div>${chartHtml()}</div>
  </div>`
}
function vizPane() {
  return `
  <div class="mb-pane" data-p="viz">
    <div class="ac-aside-strip"><span class="ac-tab"><span class="ac-tab-glyph">${ICON.html}</span><span class="ac-tab-title">Why frames spike</span></span></div>
    <div class="ac-page mb-viz">${diagramHtml()}</div>
  </div>`
}
function boardPane() {
  const lane = (id, name) => `<div class="mb-col" data-lane="${id}"><div class="mb-col-head">${name}<b>0</b></div><div class="mb-col-cards"></div></div>`
  return `
  <div class="mb-pane" data-p="board">
    <div class="ac-aside-strip"><span class="ac-tab"><span class="ac-tab-glyph">${ICON.extensions}</span><span class="ac-tab-title">Sprint board</span></span></div>
    <div class="mb-board">
      <div class="mb-board-head"><h3>Release 2.4</h3><span class="mb-badge"><span class="mb-open">0</span> open</span></div>
      <div class="mb-progress"><i></i></div>
      <div class="mb-cols">${lane('next', 'Up next')}${lane('doing', 'Doing')}${lane('done', 'Done')}</div>
    </div>
  </div>`
}

function menubarHtml() {
  return `<div class="mb-menubar"><img src="brand/hound-mono-on-dark.svg" alt="" /><b>BuildDog</b><span>File</span><span>Edit</span><span>View</span><span>Window</span><span class="mb-menubar-gap"></span><span>Mon 10:15</span></div>`
}

function mbWindowHtml() {
  const scenes = { agents: agentsScene(), visual: visualScene(), ports: portsScene(), term: termSceneHtml(), board: boardScene() }
  return `
  <div class="ac-win mb-win">
    ${railHtml()}
    ${sidebarHtml()}
    <section class="ac-work">
      <div class="ac-band"><span class="ac-tab"><span class="ac-tab-glyph">${ICON.claude}</span><span class="ac-tab-title mb-title"></span><i class="ac-notch"></i></span><span class="ac-band-end">${ICON.sidebar}</span></div>
      ${Object.entries(scenes).map(([id, html]) => `<div class="ac-scene mb-scene" data-s="${id}">${html}</div>`).join('')}
    </section>
    <section class="ac-aside">${subsPane()}${vizPane()}${browserPane()}${boardPane()}</section>
  </div>`
}

{
  const track = document.querySelector('.mb-track')
  const stage = track.querySelector('.mb-stage')
  const view = stage.querySelector('.mb-view')
  const cam = stage.querySelector('.mb-cam')
  const intro = stage.querySelector('.mb-intro')
  const caption = stage.querySelector('.mb-caption')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')

  cam.innerHTML = `
  <div class="mb">
    <div class="mb-desk"></div>
    <div class="mb-shadow"></div>
    <div class="mb-lid">
      <i class="mb-camdot"></i>
      <div class="mb-screen ac" id="clone" data-mode="light" data-scene="agents">${menubarHtml()}${mbWindowHtml()}${desktopHtml()}</div>
      <i class="mb-glare"></i>
    </div>
    <div class="mb-base"><i></i></div>
  </div>`
  caption.querySelector('img').insertAdjacentHTML('afterend', `<div class="mb-caps">${Object.entries(CAPTIONS).map(([id, text]) => `<p data-c="${id}">${text}</p>`).join('')}</div>`)

  const mb = cam.querySelector('.mb')
  const clone = cam.querySelector('.mb-screen')
  const win = clone.querySelector('.mb-win')
  const $$ = (sel) => [...clone.querySelectorAll(sel)]
  const sceneEl = (id) => clone.querySelector(`.mb-scene[data-s="${id}"]`)

  // The laptop in its own units: the screen, the bezel round it, and the base
  // that stands out a little on each side.
  const SW = 1280, SH = 800, BZ = 14, OVER = 76, BASE = 22
  const LW = SW + 2 * BZ + 2 * OVER, LH = SH + 2 * BZ + BASE
  const SX = OVER + BZ, SY = BZ

  let geo = null
  let focus = 'work'
  let p = 0

  // Where the view starts and where it ends. On a phone the screen ends up
  // as tall as the space under the caption, and the chat column is made as
  // wide as the phone, so the app reads at its own size.
  function measure() {
    const vw = view.clientWidth, vh = view.clientHeight
    const capH = caption.offsetHeight
    const narrow = vw < 760
    const availH = vh - capH
    let s1, W, A
    if (narrow) {
      s1 = availH / SH
      W = vw / s1
      if (W < 340) { W = 340; s1 = vw / 340 }
      W = Math.min(440, Math.floor(W))
      A = W
    } else {
      W = 440; A = 516
      s1 = Math.min(vw / SW, availH / SH, 1.7)
    }
    win.style.setProperty('--w', `${W}px`)
    win.style.setProperty('--a', `${A}px`)
    const winW = 244 + W + A
    const winL = Math.round((SW - winW) / 2)
    win.style.left = `${winL}px`
    // The laptop stands under the words, or beside them on a wide screen when
    // the page asks for that with data-mb="side".
    const introB = intro.offsetTop + intro.offsetHeight
    let s0, tx0, ty0
    if (!narrow && track.dataset.mb === 'side' && vw >= 1000) {
      s0 = Math.min((vw * 0.5) / LW, (vh - 200) / LH)
      tx0 = vw * 0.47
      ty0 = Math.max(96, (vh - LH * s0) * 0.56)
    } else {
      const gap = narrow ? 24 : 40
      s0 = Math.max(0.16, Math.min((vw * (narrow ? 1.12 : 0.8)) / LW, (vh - introB - gap * 2) / LH))
      tx0 = (vw - LW * s0) / 2
      ty0 = Math.max(introB + gap * 0.6, vh - LH * s0 - Math.max(gap, (vh - introB - LH * s0) * 0.5))
    }
    const ty1 = capH + Math.max(0, (availH - SH * s1) / 2) - SY * s1
    geo = { vw, vh, s0, s1, tx0, ty0, ty1, W, A, winL }
  }

  function tx1() {
    const { vw, s1, W, A, winL } = geo
    if (SW * s1 <= vw) return (vw - SW * s1) / 2 - SX * s1
    const fx = SX + winL + 244 + (focus === 'aside' ? W : 0)
    const fw = focus === 'aside' ? A : W
    const want = vw / 2 - (fx + fw / 2) * s1
    return Math.min(-SX * s1, Math.max(vw - (SX + SW) * s1, want))
  }

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
  function draw() {
    const { s0, s1, tx0, ty0, ty1 } = geo
    const e = ease(p)
    const s = s0 * Math.pow(s1 / s0, e)
    const q = s1 === s0 ? e : (s - s0) / (s1 - s0)
    const tx = tx0 + (tx1() - tx0) * q
    const ty = ty0 + (ty1 - ty0) * q
    mb.style.transform = `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px) scale(${s.toFixed(4)})`
    stage.style.setProperty('--p', e.toFixed(3))
    intro.style.opacity = Math.max(0, 1 - p * 2.6).toFixed(3)
    intro.style.transform = `translateY(${(-p * 60).toFixed(1)}px)`
    intro.style.visibility = p > 0.45 ? 'hidden' : ''
    caption.style.opacity = Math.max(0, Math.min(1, (p - 0.78) * 5)).toFixed(3)
    stage.classList.toggle('mb-zoomed', p >= 0.999)
  }

  // The zoom runs on the clock. It starts once the page is in view, after a
  // hold that leaves time to read the words over the laptop.
  const HOLD = 3200, ZOOM = 1800
  let zoomFrom = null
  function progress() {
    if (reduce.matches) return 1
    if (zoomFrom === null) return 0
    return Math.min(1, (performance.now() - zoomFrom) / ZOOM)
  }
  function zoomIn() {
    zoomFrom = performance.now()
    const step = () => { p = progress(); draw(); if (p < 1) requestAnimationFrame(step) }
    requestAnimationFrame(step)
  }
  function startWhenSeen() {
    if (document.hidden) { document.addEventListener('visibilitychange', startWhenSeen, { once: true }); return }
    setTimeout(zoomIn, HOLD)
  }
  startWhenSeen()
  const relayout = () => { measure(); p = progress(); draw(); follow() }
  addEventListener('resize', relayout)
  reduce.addEventListener('change', relayout)
  document.fonts?.ready.then(relayout)
  new ResizeObserver(relayout).observe(caption)

  // On a phone the view moves between the chat and the pane beside it.
  function look(where) { focus = where; draw() }

  function follow(smooth = false) {
    $$('.mb-scene.on .ac-follow, .mb-scene.on .ac-term-screen').forEach((el) => {
      el.scrollTo({ top: el.scrollHeight - el.clientHeight, behavior: smooth && !reduce.matches ? 'smooth' : 'auto' })
    })
  }

  function setScene(id) {
    clone.dataset.scene = id
    $$('.mb-scene').forEach((el) => el.classList.toggle('on', el.dataset.s === id))
    $$('.mb-pane').forEach((el) => el.classList.toggle('on', el.dataset.p === PANES[id]))
    $$('.ac-row').forEach((r) => r.classList.toggle('sel', r.dataset.chat === id))
    clone.querySelector('.mb-title').textContent = TITLES[id]
    caption.querySelectorAll('[data-c]').forEach((c) => c.classList.toggle('on', c.dataset.c === id))
    focus = 'work'
    draw()
  }

  const show = (id, n) => {
    sceneEl(id).querySelectorAll(`[data-beat="${n}"]`).forEach((el) => { el.hidden = false; el.classList.add('ac-enter') })
    follow(true)
  }
  const reset = (id) => sceneEl(id).querySelectorAll('[data-beat]').forEach((el) => { el.hidden = true; el.classList.remove('ac-enter') })
  const fmt = (s) => (s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`)

  // Every "Working" time counts up from where its scene started it.
  let tick = 0
  const drawTimers = () => $$('.mb-timer').forEach((t) => { t.textContent = fmt(+t.dataset.from + tick) })
  setInterval(() => { if (!reduce.matches) { tick += 1; drawTimers() } }, 1000)

  const ci = (id, state) => sceneEl(id).querySelectorAll('.mb-ci').forEach((el) => { el.className = `mb-ci ${state}` })

  // Scene 1: the main agent starts two subagents on other models.
  const subRows = () => $$('.mb-pane[data-p="subs"] [data-subrow]')
  function resetAgents() {
    reset('agents'); tick = 0; drawTimers(); ci('agents', 'run')
    subRows().forEach((el) => { el.hidden = true })
    clone.querySelector('.mb-now').textContent = 'Reading the review brief'
    clone.querySelector('.mb-count').textContent = '1 subagent working'
  }
  const lane = (n) => { const el = subRows()[n]; el.hidden = false; el.classList.add('ac-enter') }
  const now = (text) => { clone.querySelector('.mb-now').textContent = text }
  function finishAgents() {
    for (let n = 1; n <= 5; n++) show('agents', n)
    subRows().forEach((el) => { el.hidden = false })
    clone.querySelector('.mb-count').textContent = '2 subagents working'
    now('Checking how a 401 is retried')
    drawTimers()
  }
  async function playAgents(pass, wait) {
    resetAgents()
    await wait(600, pass); show('agents', 1)
    await wait(1100, pass); show('agents', 2)
    await wait(900, pass); show('agents', 3); lane(0)
    await wait(1300, pass); show('agents', 4); lane(1); clone.querySelector('.mb-count').textContent = '2 subagents working'
    await wait(1200, pass); show('agents', 5); now('Reading src/upload/queue.ts')
    await wait(1600, pass); look('aside'); now('Checking how a 401 is retried')
    await wait(4200, pass); now('Writing its report')
    await wait(1500, pass); look('work'); ci('agents', 'ok')
    await wait(2600, pass)
  }

  // Scene 2: a chart and a table that the agent drew as HTML in its reply.
  const sortTable = (root, by) => {
    const order = [...SLOW].sort((a, b) => (by === 'at' ? a.at.localeCompare(b.at) : b.ms - a.ms)).map((r) => r.at)
    root.querySelectorAll('.mb-tr[data-at]').forEach((row) => row.style.setProperty('--i', order.indexOf(row.dataset.at)))
    root.querySelectorAll('.mb-th span').forEach((h) => h.classList.toggle('sorted', h.dataset.col === by))
    root.querySelectorAll('.mb-th i').forEach((i) => i.remove())
    root.querySelector(`.mb-th [data-col="${by}"]`).insertAdjacentHTML('beforeend', '<i></i>')
  }
  $$('.mb-table').forEach((table) => table.querySelectorAll('.mb-th [data-col]').forEach((h) => h.addEventListener('click', () => sortTable(table, h.dataset.col))))
  async function playVisual(pass, wait) {
    const el = sceneEl('visual')
    const sortAll = (by) => sortTable(el, by)
    reset('visual'); el.classList.remove('ac-drawn'); sortAll('ms'); ci('visual', 'ok')
    await wait(600, pass); show('visual', 1)
    await wait(1200, pass); show('visual', 2)
    await wait(1000, pass); show('visual', 3); el.classList.add('ac-drawn')
    await wait(3000, pass); show('visual', 4)
    await wait(1800, pass); sortAll('at')
    await wait(1800, pass); sortAll('ms')
    await wait(1400, pass); show('visual', 5)
    await wait(1400, pass); look('aside')
    await wait(4200, pass); look('work')
    await wait(1500, pass)
  }

  // Scene 3: a dev server in a container on another machine, forwarded and
  // opened in the browser beside the chat.
  function browser(open) {
    const pane = clone.querySelector('.mb-pane[data-p="browser"]')
    pane.classList.toggle('open', open)
    pane.querySelector('.mb-url').textContent = open ? 'localhost:5173/soak' : 'Search or enter a URL'
    pane.querySelector('.mb-url-tab').textContent = open ? 'localhost:5173' : 'New tab'
  }
  async function playPorts(pass, wait) {
    reset('ports'); browser(false); ci('ports', 'run')
    await wait(600, pass); show('ports', 1)
    await wait(1100, pass); show('ports', 2)
    await wait(1100, pass); show('ports', 3)
    await wait(1000, pass); show('ports', 4); browser(true)
    await wait(900, pass); show('ports', 5)
    await wait(1500, pass); look('aside')
    await wait(4200, pass); look('work'); ci('ports', 'ok')
    await wait(1500, pass)
  }

  // Scene 4: Claude Code in a terminal, as the homepage's clone plays it.
  async function typeOut(el, pass, wait) {
    const text = el.dataset.text
    for (let i = 1; i <= text.length; i++) { await wait(26, pass); el.textContent = text.slice(0, i) }
    el.classList.add('done')
  }
  async function playTerm(pass, wait) {
    const el = sceneEl('term')
    const lines = [...el.querySelectorAll('.tl')].sort((a, b) => a.dataset.t - b.dataset.t)
    lines.forEach((l) => { l.hidden = true })
    el.querySelectorAll('.t-type').forEach((t) => { t.textContent = ''; t.classList.remove('done') })
    let at = 0
    for (const l of lines) {
      await wait((+l.dataset.t - at) * 800, pass)
      at = +l.dataset.t
      l.hidden = false
      const typed = l.querySelector('.t-type')
      if (typed) typeOut(typed, pass, wait).catch(() => {})
      if (at >= 4.6) el.querySelectorAll('.until-4').forEach((u) => { u.hidden = true })
      follow()
    }
    await wait(2600, pass)
  }

  // Scene 5: the extension's board. Each tool call that the agent makes
  // changes the board's data, and the panel draws the change.
  const boardPaneEl = clone.querySelector('.mb-pane[data-p="board"]')
  const cardHtml = (c, working) => `<div class="mb-card ac-enter" data-card="${c.id}"><span>${c.title}</span><small><code>${c.tag}</code>${working ? `<span class="mb-working">${ICON.claude}${WORKING}</span>` : ''}</small></div>`
  function board(state) {
    let open = 0, total = 0
    for (const id of ['next', 'doing', 'done']) {
      const col = boardPaneEl.querySelector(`[data-lane="${id}"]`)
      const ids = state[id] || []
      const box = col.querySelector('.mb-col-cards')
      const have = [...box.children].map((c) => c.dataset.card)
      if (have.join() !== ids.join()) box.innerHTML = ids.map((cid) => cardHtml(BOARD_CARDS.find((c) => c.id === cid), id === 'doing')).join('')
      col.querySelector('b').textContent = ids.length
      total += ids.length
      if (id !== 'done') open += ids.length
    }
    boardPaneEl.querySelector('.mb-open').textContent = open
    boardPaneEl.querySelector('.mb-progress i').style.width = `${total ? ((total - open) / total) * 100 : 0}%`
  }
  async function playBoard(pass, wait) {
    reset('board'); board({ done: ['freeze'] }); ci('board', 'ok')
    await wait(600, pass); show('board', 1)
    await wait(1100, pass); show('board', 2); board({ next: ['retry'], done: ['freeze'] })
    await wait(1000, pass); look('aside'); show('board', 3); board({ next: ['retry', 'notes', 'soak'], done: ['freeze'] })
    await wait(1700, pass); show('board', 4); board({ next: ['notes', 'soak'], doing: ['retry'], done: ['freeze'] })
    await wait(1700, pass); show('board', 5); board({ next: ['notes'], doing: ['retry'], done: ['soak', 'freeze'] })
    await wait(2600, pass); look('work'); show('board', 6)
    await wait(2800, pass)
  }

  // The stills that the other scenes rest in while they are out of view.
  function still() {
    for (const id of ['visual', 'ports', 'board']) for (let n = 1; n <= 6; n++) show(id, n)
    sceneEl('visual').classList.add('ac-drawn')
    browser(true)
    board({ next: ['notes'], doing: ['retry'], done: ['soak', 'freeze'] })
    setScene('agents')
    finishAgents()
    follow()
  }

  measure()
  setScene('agents')
  p = progress()
  draw()
  scenePlayer(stage, {
    still,
    async play(pass, wait) {
      browser(false)
      for (;;) {
        setScene('agents'); await playAgents(pass, wait)
        setScene('visual'); await playVisual(pass, wait)
        setScene('ports'); await playPorts(pass, wait)
        setScene('term'); await playTerm(pass, wait)
        setScene('board'); await playBoard(pass, wait)
      }
    },
  })
}
