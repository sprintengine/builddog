// The homepage's laptop: a notched laptop that stands still under the
// headline, with the BuildDog window from the app clone running on its
// screen. The window plays six scenes in a loop: agents on several models,
// an HTML visual in a reply, a forwarded port, a terminal, an extension's
// board that an agent drives, which opens full screen from the rail, and
// then the Extensions page. As a scene
// plays, a white card on the screen points at the thing that matters.
// The app is in full screen, so its window fills the laptop's screen. After
// the scene with the chart, a phone comes up in front of the laptop with the
// same chat on it, and a question asked on the phone is answered on both.
//
// It reuses the clone's icons, rail, chat list, chart, terminal and clock
// (app-clone-*.js). The page supplies .mb-track > .mb-stage, with
// .mb-view > .mb-cam inside it.

ICON.codex = '<svg viewBox="0 0 158.7128 157.296" fill="currentColor" aria-hidden="true"><path d="M60.8734,57.2556v-14.9432c0-1.2586.4722-2.2029,1.5728-2.8314l30.0443-17.3023c4.0899-2.3593,8.9662-3.4599,13.9988-3.4599,18.8759,0,30.8307,14.6289,30.8307,30.2006,0,1.1007,0,2.3593-.158,3.6178l-31.1446-18.2467c-1.8872-1.1006-3.7754-1.1006-5.6629,0l-39.4812,22.9651ZM131.0276,115.4561v-35.7074c0-2.2028-.9446-3.7756-2.8318-4.8763l-39.481-22.9651,12.8982-7.3934c1.1007-.6285,2.0453-.6285,3.1458,0l30.0441,17.3024c8.6523,5.0341,14.4708,15.7296,14.4708,26.1107,0,11.9539-7.0769,22.965-18.2461,27.527v.0021ZM51.593,83.9964l-12.8982-7.5497c-1.1007-.6285-1.5728-1.5728-1.5728-2.8314v-34.6048c0-16.8303,12.8982-29.5722,30.3585-29.5722,6.607,0,12.7403,2.2029,17.9324,6.1349l-30.987,17.9324c-1.8871,1.1007-2.8314,2.6735-2.8314,4.8764v45.6159l-.0014-.0015ZM79.3562,100.0403l-18.4829-10.3811v-22.0209l18.4829-10.3811,18.4812,10.3811v22.0209l-18.4812,10.3811ZM91.2319,147.8591c-6.607,0-12.7403-2.2031-17.9324-6.1344l30.9866-17.9333c1.8872-1.1005,2.8318-2.6728,2.8318-4.8759v-45.616l13.0564,7.5498c1.1005.6285,1.5723,1.5728,1.5723,2.8314v34.6051c0,16.8297-13.0564,29.5723-30.5147,29.5723v.001ZM53.9522,112.7822l-30.0443-17.3024c-8.652-5.0343-14.471-15.7296-14.471-26.1107,0-12.1119,7.2356-22.9652,18.403-27.5272v35.8634c0,2.2028.9443,3.7756,2.8314,4.8763l39.3248,22.8068-12.8982,7.3938c-1.1007.6287-2.045.6287-3.1456,0ZM52.2229,138.5791c-17.7745,0-30.8306-13.3713-30.8306-29.8871,0-1.2585.1578-2.5169.3143-3.7754l30.987,17.9323c1.8871,1.1005,3.7757,1.1005,5.6628,0l39.4811-22.807v14.9435c0,1.2585-.4721,2.2021-1.5728,2.8308l-30.0443,17.3025c-4.0898,2.359-8.9662,3.4605-13.9989,3.4605h.0014ZM91.2319,157.296c19.0327,0,34.9188-13.5272,38.5383-31.4594,17.6164-4.562,28.9425-21.0779,28.9425-37.908,0-11.0112-4.719-21.7066-13.2133-29.4143.7867-3.3035,1.2595-6.607,1.2595-9.909,0-22.4929-18.2471-39.3247-39.3251-39.3247-4.2461,0-8.3363.6285-12.4262,2.045-7.0792-6.9213-16.8318-11.3254-27.5271-11.3254-19.0331,0-34.9191,13.5268-38.5384,31.4591C11.3255,36.0212,0,52.5373,0,69.3675c0,11.0112,4.7184,21.7065,13.2125,29.4142-.7865,3.3035-1.2586,6.6067-1.2586,9.9092,0,22.4923,18.2466,39.3241,39.3248,39.3241,4.2462,0,8.3362-.6277,12.426-2.0441,7.0776,6.921,16.8302,11.3251,27.5271,11.3251Z"/></svg>'
ICON.container = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 1.6 13.6 4.8 8 8 2.4 4.8Z" fill="currentColor" fill-opacity=".45"/><path d="M13.6 4.8V11.2L8 14.4V8Z" fill="currentColor" fill-opacity=".18"/><path d="M8 1.6 13.6 4.8V11.2L8 14.4 2.4 11.2V4.8ZM2.4 4.8 8 8 13.6 4.8M8 8V14.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
ICON.plug = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2v3M10.5 2v3M3.5 5h9v2.5a4.5 4.5 0 0 1-9 0zM8 12v2"/></svg>'
ICON.sparkle = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M7 2.5 8.2 6l3.3 1-3.3 1.2L7 11.5 5.8 8.2 2.5 7l3.3-1zM12 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/></svg>'
ICON.check = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>'

const TITLES = {
  agents: 'Ship the upload retry queue',
  visual: 'Chart the frame times',
  ports: 'Preview the soak report',
  term: '',
  board: 'Plan release 2.4',
  ext: '',
}
const PANES = { agents: 'subs', visual: 'viz', ports: 'browser', term: 'browser', board: 'plan' }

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

// What is asked from the phone once it has arrived, and the reply that
// streams onto the phone and the laptop together.
const PHONE_ASK = 'Which autosave was the worst?'
const PHONE_REPLY = 'The one at 1:52 was the worst. It held the frame for 25.8 ms, and the other two stayed under 24 ms.'

// The frame-time chart again, drawn as the phone's own component: the same
// run and the same three spikes, at a phone's width.
function phoneChartHtml() {
  const data = frameTimes()
  const W = 300, H = 150, L = 22, R = 6, T = 16, B = 18
  const x = (i) => L + (i / (data.length - 1)) * (W - L - R)
  const y = (v) => T + (1 - v / 28) * (H - T - B)
  const line = data.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')
  const grid = [0, 8, 16, 24].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="g"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')
  const ticks = ['0:00', '1:00', '2:00'].map((t, k) => `<text x="${x((k * 239) / 2)}" y="${H - 3}" text-anchor="${['start', 'middle', 'end'][k]}">${t}</text>`).join('')
  const peaks = [80, 160, 224].map((i, k) => `<g class="ac-peak" style="--k:${k}"><circle cx="${x(i)}" cy="${y(data[i])}" r="4"/>${k === 2 ? `<text x="${x(i)}" y="${y(data[i]) - 8}" text-anchor="middle">${data[i].toFixed(1)} ms</text>` : ''}</g>`).join('')
  return `<div class="ph-well"><b>Frame time over the overnight soak</b><div class="ph-stats"><span><b>9.1 ms</b>median</span><span><b>3</b>spikes over budget</span></div>
    <svg viewBox="0 0 ${W} ${H}" class="ac-chart-plot"><defs><linearGradient id="ph-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0c84fa" stop-opacity=".3"/><stop offset="1" stop-color="#0c84fa" stop-opacity="0"/></linearGradient></defs>${grid}${ticks}<line x1="${L}" x2="${W - R}" y1="${y(16.7)}" y2="${y(16.7)}" class="budget"/><path d="${line}L${x(239)} ${y(0)}L${x(0)} ${y(0)}Z" fill="url(#ph-fill)" class="ac-area"/><path d="${line}" pathLength="1" class="ac-line"/>${peaks}</svg></div>`
}

// The phone: its frame, and the phone app's chat on its screen. The chat is
// the laptop's "Chart the frame times", with the same words and the same
// chart.
function phoneHtml() {
  const bars = '<svg viewBox="0 0 18 12" width="18" height="12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>'
  const wifi = '<svg viewBox="0 0 17 12" width="17" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M1.5 4.2a10 10 0 0 1 14 0M4 7a6.4 6.4 0 0 1 9 0"/><circle cx="8.5" cy="10" r="1.3" fill="currentColor" stroke="none"/></svg>'
  const battery = '<svg viewBox="0 0 28 13" width="27" height="12.5" fill="none"><rect x=".7" y=".7" width="23" height="11.6" rx="3.6" stroke="currentColor" stroke-opacity=".45" stroke-width="1.2"/><rect x="2.4" y="2.4" width="17" height="8.2" rx="2" fill="currentColor"/><path d="M25.6 4.4v4.2" stroke="currentColor" stroke-opacity=".45" stroke-width="1.6" stroke-linecap="round"/></svg>'
  return `
  <div class="ph" aria-hidden="true"><div class="ph-body">
    <i class="ph-btn a"></i><i class="ph-btn b"></i><i class="ph-btn c"></i><i class="ph-btn d"></i>
    <div class="ph-screen ac" data-mode="tokyo">
      <div class="ph-status"><b>10:22</b><i class="ph-island"></i><span>${bars}${wifi}${battery}</span></div>
      <div class="ph-head"><span class="ph-back">${ICON.back}</span><span class="ph-title">${ICON.claude}${TITLES.visual}</span></div>
      <div class="ph-chat">
        <div class="ph-ask">Chart last night’s frame times so I can see where the spikes are.</div>
        <p class="ph-reply">Frame time holds near 9 ms, and it jumps past the 16.7 ms budget three times.</p>
        ${phoneChartHtml()}
        <div class="ph-meta">Fable 5.2 · 38s · 3 steps · 10:21</div>
        <div class="ph-ask" data-ph="ask">${PHONE_ASK}</div>
        <div class="ph-working" data-ph="working">${WORKING}Working</div>
        <p class="ph-reply ph-stream" data-ph="reply"></p>
      </div>
      <div class="ph-dock"><div class="ph-box"><div class="ph-input"></div><div class="ph-row"><i>${ICON.plus}</i><i>${ICON.plug}</i><i>${ICON.sparkle}</i><span class="ph-model">${ICON.claude}Fable 5.2</span><i class="ph-send">${ICON.send}</i></div></div></div>
      <i class="ph-home"></i>
    </div>
    <i class="ph-glare"></i>
  </div></div>
  <div class="ph-note" aria-hidden="true"><div class="mb-call-card"><img src="brand/hound-color.svg" alt="" /><p>Your phone shows the same chat, and draws the same chart.</p></div></div>`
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
      <div class="ac-ask" data-beat="7"><div class="ac-bubble">${PHONE_ASK}</div></div>
      <div class="ac-turn" data-beat="8"><p class="ac-reply mb-stream"></p></div>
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
// The panel beside the chat that plans the release. Its board is not here:
// an extension opens full screen, from its glyph on the rail.
function planPane() {
  return `
  <div class="mb-pane mb-panel" data-p="plan">
    <header class="mb-panel-head">
      <span class="mb-panel-icon">${ICON.claude}</span>
      <h2>Plan release 2.4</h2>
      <p>Claude Code · Fable 5.2 · This Mac</p>
    </header>
    <section class="mb-panel-sec"><h4>This chat</h4>
      ${panelRow(ICON.folder, 'Files', '', '')}
      ${panelRow(ICON.terminal, 'Terminal', '', '')}
      ${panelRow(ICON.branch, 'Branch', 'main', '')}
    </section>
  </div>`
}

// The board extension's door, which fills the window when its glyph on the
// rail is pressed, as the app opens a door. Its list takes the sidebar's
// place: a row back to the chats, its "New board" row, and the boards of
// every machine that has the extension, under each machine's name. Its page
// takes the rest of the window, under a bar that names the door and the board.
function doorHtml() {
  const lane = (id, name) => `<div class="mb-col" data-lane="${id}"><div class="mb-col-head">${name}<b>0</b></div><div class="mb-col-cards"></div></div>`
  const row = (label, sel = false) => `<div class="mb-drow${sel ? ' sel' : ''}"><i></i><span>${label}</span></div>`
  return `
  <section class="mb-door">
    <div class="mb-dlist">
      <div class="ac-side-chrome"><span>${ICON.back}</span><span>${ICON.forward}</span><span>${ICON.search}</span><span>${ICON.sidebar}</span></div>
      <div class="mb-drow">${ICON.back}<span>Chats</span></div>
      <div class="mb-drow">${ICON.newChat}<span>New board</span></div>
      <div class="mb-dsecs">
        <div class="mb-dsec"><h5>build-box</h5>${row('Release 2.4', true)}${row('Release 2.3')}</div>
        <div class="mb-dsec"><h5>This Mac</h5>${row('Website refresh')}</div>
      </div>
    </div>
    <div class="mb-dpage">
      <div class="mb-dbar"><span>Sprint board</span>${ICON.chevron}<b>Release 2.4</b></div>
      <div class="mb-board">
        <div class="mb-board-head"><h3>Release 2.4</h3><span class="mb-badge"><span class="mb-open">0</span> open</span></div>
        <div class="mb-progress"><i></i></div>
        <div class="mb-cols">${lane('next', 'Up next')}${lane('doing', 'Doing')}${lane('done', 'Done')}</div>
      </div>
    </div>
  </section>`
}

// The Extensions page, which the rail's second glyph opens in the main area
// while the list of chats stays. It lists what is installed, by kind. An
// extension belongs to a server, so its row names the machine that it runs
// on.
ICON.ext = { board: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="2.5" width="3" height="11" rx="1"/><rect x="6.5" y="2.5" width="3" height="7" rx="1"/><rect x="10.5" y="2.5" width="3" height="9" rx="1"/></svg>', notes: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 2.5h8a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5.5 6h5M5.5 8.5h5M5.5 11h3"/></svg>', gauge: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 11.5a5.5 5.5 0 1 1 11 0M8 11.5l2.6-3.4"/></svg>' }
function extPage() {
  const row = (id, glyph, name, line, where) => `<div class="mb-xrow" data-x="${id}"><span class="mb-xicon">${glyph}</span><span class="mb-xtext"><b>${name}</b><span>${line}</span></span><span class="mb-xwhere">${where}</span><span class="mb-xopen">Open</span></div>`
  const here = '<span class="mb-xhost">This Mac</span>'
  const mcp = (name, line, on) => `<div class="mb-xrow"><span class="mb-xicon">${ICON.mcp}</span><span class="mb-xtext"><b>${name}</b><span>${line}</span></span><i class="mb-switch${on ? ' on' : ''}"></i></div>`
  return `
  <section class="mb-ext">
    <div class="mb-xpage">
      <header><h2>Extensions</h2><span class="mb-xopen">Browse the catalogue</span></header>
      <div class="mb-xfilters"><span class="on">All</span><span>Extensions</span><span>Plugins</span><span>MCP servers</span><span>Skills</span></div>
      <h4>Extensions <em>3</em></h4>
      ${row('board', ICON.ext.board, 'Sprint board', 'A board for a release, which agents can move cards on', `<span class="mb-xhost remote"><i>${ICON.remote}</i>build-box</span>`)}
      ${row('notes', ICON.ext.notes, 'Release notes', 'Drafts the notes from the merged pull requests', here)}
      ${row('soak', ICON.ext.gauge, 'Soak watch', 'Charts the frame times from each nightly soak run', here)}
      <h4>MCP servers <em>2</em></h4>
      ${mcp('github', 'Connected · 34 tools', true)}
      ${mcp('linear', 'Switched off', false)}
    </div>
  </section>`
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
    <section class="ac-aside">${subsPane()}${vizPane()}${browserPane()}${planPane()}</section>
    ${doorHtml()}
    ${extPage()}
  </div>`
}

{
  const track = document.querySelector('.mb-track')
  const stage = track.querySelector('.mb-stage')
  const view = stage.querySelector('.mb-view')
  const cam = stage.querySelector('.mb-cam')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')

  cam.innerHTML = `
  <div class="mb">
    <div class="mb-shadow"></div>
    <div class="mb-lid">
      <div class="mb-screen ac" id="clone" data-mode="builddog-dark" data-scene="agents">${mbWindowHtml()}<div class="mb-co"></div><i class="mb-cursor"><svg viewBox="0 0 20 22" aria-hidden="true"><path d="M3 2v15.5l4.2-3.6 2.6 6 2.9-1.3-2.6-5.9H16z" fill="#fff" stroke="#0a0807" stroke-width="1.5" stroke-linejoin="round"/></svg></i></div>
      <i class="mb-notch"></i>
      <i class="mb-glare"></i>
    </div>
    <div class="mb-base"><i></i></div>
  </div>`

  stage.insertAdjacentHTML('beforeend', phoneHtml())
  const ph = stage.querySelector('.ph')
  const note = stage.querySelector('.ph-note')
  const mb = cam.querySelector('.mb')
  const clone = cam.querySelector('.mb-screen')
  const win = clone.querySelector('.mb-win')
  const $$ = (sel) => [...clone.querySelectorAll(sel)]
  clone.querySelector('.ac-rail-stack').insertAdjacentHTML('beforeend', `<span class="ac-rail-btn mb-rail-door">${ICON.ext.board}</span>`)
  const sceneEl = (id) => clone.querySelector(`.mb-scene[data-s="${id}"]`)

  // The laptop in its own units: the screen, the thin bezel round it, and
  // the base that stands out a little on each side.
  const SW = 1512, SH = 982, BZ = 9, OVER = 76, BASE = 22
  const LW = SW + 2 * BZ + 2 * OVER, LH = SH + 2 * BZ + BASE
  const SIDE = 56 + 264

  // The laptop stands still. On a wide screen the whole of it shows. On a
  // phone the view is a fixed crop of its top: the notch and the chat column
  // at a size that reads, with the rest running off the sides.
  function layout() {
    const vw = view.clientWidth
    const narrow = vw < 760
    win.classList.toggle('mb-narrow', narrow)
    if (narrow) {
      // The chat column fills the crop from edge to edge, so nothing of the
      // list beside it, or of the bare screen, shows at its sides.
      const s = Math.min(1, vw / 400), W = Math.max(400, Math.ceil(vw / s)), H = 560
      win.style.setProperty('--w', `${W}px`)
      win.style.left = `${SW / 2 - SIDE - W / 2}px`
      win.style.height = `${H}px`
      const vh = Math.round((BZ + 32 + H + 12) * s)
      view.style.height = `${vh}px`
      mb.style.transform = `translate(${((vw - LW * s) / 2).toFixed(2)}px, 0) scale(${s.toFixed(4)})`
      // The phone stands in the middle, in front of the crop, with its
      // sentence under it.
      const ps = Math.min(0.72, (vh - 78) / 790)
      ph.style.transform = `translate(${((vw - 372 * ps) / 2).toFixed(1)}px, 4px) scale(${ps.toFixed(4)})`
      ph.style.setProperty('--ph-tilt', '0deg')
      note.style.cssText = `top:${Math.round(790 * ps + 14)}px`
    } else {
      const s = Math.min(vw, 1240) / LW
      win.style.removeProperty('--w')
      win.style.left = '0px'
      win.style.height = ''
      view.style.height = `${Math.round((LH + 96) * s)}px`
      const x0 = (vw - LW * s) / 2
      mb.style.transform = `translate(${x0.toFixed(2)}px, 0) scale(${s.toFixed(4)})`
      // The phone stands in front of the laptop's lower right corner, and
      // its sentence is on the laptop's screen beside it.
      const ps = s * 0.95, px = x0 + 1292 * s, py = 318 * s
      ph.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) scale(${ps.toFixed(4)})`
      ph.style.removeProperty('--ph-tilt')
      note.style.cssText = `right:${(vw - px + 22 * s).toFixed(1)}px;top:${(py + 150 * s).toFixed(1)}px;transform:scale(${s.toFixed(4)})`
    }
    note.classList.toggle('small', narrow)
    view.classList.toggle('mb-crop', narrow)
  }
  const relayout = () => { layout(); follow(); if (reduce.matches) stillCallout() }
  addEventListener('resize', relayout)

  // A callout: a white card with one sentence, a thick line from it, and at
  // the line's end either a ring with a pulsing dot, for one small thing, or
  // a box round a larger area. It is drawn in the screen's own units, inside
  // the screen, so it stays attached to the screen however that is drawn.
  const coLayer = clone.querySelector('.mb-co')
  function seenPart() {
    const v = view.getBoundingClientRect(), sc = clone.getBoundingClientRect(), k = sc.width / SW
    const narrow = win.classList.contains('mb-narrow')
    return { k, sc, narrow, x0: Math.max(0, (v.left - sc.left) / k), x1: Math.min(SW, (v.right - sc.left) / k), y0: 36, y1: Math.min(SH - 10, (v.bottom - sc.top) / k - (narrow ? 30 : 0)) }
  }
  const edge = (cx, cy, hw, hh, dx, dy) => { const t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity); return [cx + dx * t, cy + dy * t] }
  function showCallout(target, text, kind = 'ring', side = 'right') {
    const el = typeof target === 'string' ? clone.querySelector(target) : target
    if (!el) return null
    const { k, sc, narrow, x0, x1, y0, y1 } = seenPart()
    const r = el.getBoundingClientRect()
    const cx = (r.left + r.width / 2 - sc.left) / k, cy = (r.top + r.height / 2 - sc.top) / k
    if (!r.width || cx < x0 || cx > x1 || cy < y0 || cy > y1) return null
    const pad = kind === 'box' ? 7 : 0
    const hw = kind === 'box' ? Math.min(r.width / k / 2 + pad, (x1 - x0) / 2 - 6) : 17, hh = kind === 'box' ? r.height / k / 2 + pad : 17
    const co = document.createElement('div')
    co.className = `mb-call ${kind}${narrow ? ' small' : ''}`
    co.innerHTML = `<svg viewBox="0 0 ${SW} ${SH}"><path class="mb-call-line" pathLength="1"/>${kind === 'box' ? `<rect class="mb-call-box" pathLength="1" x="${cx - hw}" y="${cy - hh}" width="${hw * 2}" height="${hh * 2}" rx="14"/>` : ''}</svg>${kind === 'ring' ? `<i class="mb-call-ring" style="left:${cx}px;top:${cy}px"><b></b></i>` : ''}<div class="mb-call-card"><img src="brand/hound-color.svg" alt="" /><p>${text}</p></div>`
    coLayer.append(co)
    const card = co.lastChild
    const far = side.endsWith('-far')
    side = side.replace('-far', '')
    const cw = card.offsetWidth, ch = card.offsetHeight, gap = (narrow ? 44 : 84) * (far && !narrow ? 2.3 : 1)
    let x = side === 'right' ? cx + hw + gap : side === 'left' ? cx - hw - gap - cw : cx - cw / 2
    let y = side === 'below' ? cy + hh + gap : side === 'above' ? cy - hh - gap - ch : cy - ch / 2
    x = Math.max(x0 + 10, Math.min(x1 - cw - 10, x)); y = Math.max(y0 + 10, Math.min(y1 - ch - 10, y))
    // A card that landed on the box that it describes moves under the box,
    // or over it, when there is room there.
    if (kind === 'box' && x < cx + hw && x + cw > cx - hw && y < cy + hh && y + ch > cy - hh) {
      const under = cy + hh + gap * 0.6, over = cy - hh - gap * 0.6 - ch
      if (under + ch < y1 - 10) y = under
      else if (over > y0 + 10) y = over
    }
    // A card that could not clear a ring moves to the ring's other side.
    if (kind === 'ring' && Math.abs(x + cw / 2 - cx) < cw / 2 + 24 && Math.abs(y + ch / 2 - cy) < ch / 2 + 24) y = cy - hh - gap - ch > y0 ? cy - hh - gap - ch : cy + hh + gap
    card.style.left = `${x}px`; card.style.top = `${y}px`
    const mx = x + cw / 2, my = y + ch / 2, dx = cx - mx, dy = cy - my, d = Math.hypot(dx, dy) || 1
    const from = edge(mx, my, cw / 2, ch / 2, dx, dy)
    const to = kind === 'box' ? edge(cx, cy, hw, hh, -dx, -dy) : [cx - (dx / d) * 17, cy - (dy / d) * 17]
    const clear = (to[0] - from[0]) * dx + (to[1] - from[1]) * dy > 0
    if (clear) co.querySelector('.mb-call-line').setAttribute('d', `M${from[0].toFixed(1)} ${from[1].toFixed(1)}L${to[0].toFixed(1)} ${to[1].toFixed(1)}`)
    card.style.transformOrigin = `${dx > 0 ? 100 : 0}% ${dy > 0 ? 100 : 0}%`
    void co.offsetWidth
    co.classList.add('in')
    return co
  }
  function hideCallout(co) {
    if (!co) return
    co.classList.add('out')
    setTimeout(() => co.remove(), 320)
  }
  const clearCallouts = () => { coLayer.innerHTML = '' }
  // Shows a callout for a while, then takes it away before the scene moves on.
  async function say(pass, wait, target, text, kind, side, hold = 3000) {
    const co = showCallout(target, text, kind, side)
    if (!co) return wait(700, pass)
    try { await wait(hold, pass) } finally { hideCallout(co) }
    await wait(380, pass)
  }
  function stillCallout() {
    clearCallouts()
    showCallout('.mb-scene.on .mb-sub', 'One agent hands work to others, each on a different model.', 'box', 'below-far')
  }

  // The pointer that clicks the rail and a row on the Extensions page.
  const cursor = clone.querySelector('.mb-cursor')
  function point(sel, show = true) {
    const el = clone.querySelector(sel)
    const { k, sc } = seenPart()
    const r = el.getBoundingClientRect()
    cursor.style.transform = `translate(${((r.left + r.width * 0.55 - sc.left) / k).toFixed(1)}px, ${((r.top + r.height * 0.55 - sc.top) / k).toFixed(1)}px)`
    cursor.classList.toggle('on', show)
  }
  const click = () => { cursor.classList.remove('click'); void cursor.offsetWidth; cursor.classList.add('click') }

  // On a phone the pane beside the chat fades in over the chat column, so
  // the crop itself never moves.
  function look(where) { win.classList.toggle('mb-aside', where === 'aside') }

  function follow(smooth = false) {
    $$('.mb-scene.on .ac-follow, .mb-scene.on .ac-term-screen').forEach((el) => {
      el.scrollTo({ top: el.scrollHeight - el.clientHeight, behavior: smooth && !reduce.matches ? 'smooth' : 'auto' })
    })
  }

  // Which glyph on the rail is lit: Home, Extensions or the board's door.
  function lightRail() {
    const rail = $$('.ac-rail-stack .ac-rail-btn')
    const at = win.classList.contains('mb-door-on') ? 2 : clone.dataset.scene === 'ext' ? 1 : 0
    rail.forEach((el, n) => el.classList.toggle('sel', n === at))
  }
  function door(open) { win.classList.toggle('mb-door-on', open); lightRail() }

  function setScene(id) {
    clone.dataset.scene = id
    $$('.mb-scene').forEach((el) => el.classList.toggle('on', el.dataset.s === id))
    $$('.mb-pane').forEach((el) => el.classList.toggle('on', el.dataset.p === PANES[id]))
    $$('.ac-row').forEach((r) => r.classList.toggle('sel', r.dataset.chat === id))
    clone.querySelector('.mb-title').textContent = TITLES[id]
    win.classList.toggle('mb-ext-on', id === 'ext')
    door(false)
    clearCallouts()
    look('work')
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
    await wait(900, pass)
    await say(pass, wait, '.mb-scene.on .mb-sub', 'The agent handed its review to a helper on another model.', 'box', 'below-far')
    look('aside'); now('Checking how a 401 is retried')
    await wait(700, pass)
    await say(pass, wait, '.mb-pane.on .mb-panel-sec', 'Every helper has a row here, so you can watch them all.', 'box', 'left')
    now('Writing its report')
    await wait(900, pass); look('work'); ci('agents', 'ok')
    await wait(600, pass)
    await say(pass, wait, '.mb-scene.on .mb-ci', 'The pull request reports its checks on the chat.', 'ring', 'above')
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
    await wait(2200, pass)
    await say(pass, wait, '.mb-scene.on .ac-visual', 'Agents can answer with live charts, drawn in the chat.', 'box', 'right')
    show('visual', 4)
    await wait(1500, pass); sortAll('at')
    await say(pass, wait, '.mb-scene.on .mb-th .sorted', 'This table sorts when you click a column.', 'ring', 'right', 2400)
    sortAll('ms')
    await wait(1000, pass); show('visual', 5)
    await wait(1200, pass); look('aside')
    await wait(700, pass)
    await say(pass, wait, '.mb-pane.on .mb-diagram', 'The agent drew this diagram beside the chat.', 'box', 'left')
    look('work')
    await wait(900, pass)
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
    await wait(700, pass)
    await say(pass, wait, '.mb-scene.on [data-beat="3"] .ac-pill', 'The dev server runs in a container on another machine.', 'ring', 'above', 2600)
    show('ports', 4); browser(true)
    await wait(900, pass); show('ports', 5)
    await wait(1200, pass); look('aside')
    await wait(700, pass)
    await say(pass, wait, '.mb-pane.on .ac-page', 'Its port is forwarded, so the page opens right here.', 'box', 'left')
    look('work'); ci('ports', 'ok')
    await wait(1200, pass)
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
    await wait(600, pass)
    await say(pass, wait, '.mb-scene.on .ac-term', 'Any chat can be a terminal that runs your own coding agent.', 'box', 'right')
    await wait(600, pass)
  }

  // Scene 5: the board extension. The agent calls the board's tools from the
  // chat, and then the board's glyph on the rail opens it full screen, where
  // the agent's next moves show as they happen.
  const doorEl = clone.querySelector('.mb-door')
  const cardHtml = (c, working) => `<div class="mb-card ac-enter" data-card="${c.id}"><span>${c.title}</span><small><code>${c.tag}</code>${working ? `<span class="mb-working">${ICON.claude}${WORKING}</span>` : ''}</small></div>`
  function board(state) {
    let open = 0, total = 0
    for (const id of ['next', 'doing', 'done']) {
      const col = doorEl.querySelector(`[data-lane="${id}"]`)
      const ids = state[id] || []
      const box = col.querySelector('.mb-col-cards')
      const have = [...box.children].map((c) => c.dataset.card)
      if (have.join() !== ids.join()) box.innerHTML = ids.map((cid) => cardHtml(BOARD_CARDS.find((c) => c.id === cid), id === 'doing')).join('')
      col.querySelector('b').textContent = ids.length
      total += ids.length
      if (id !== 'done') open += ids.length
    }
    doorEl.querySelector('.mb-open').textContent = open
    doorEl.querySelector('.mb-progress i').style.width = `${total ? ((total - open) / total) * 100 : 0}%`
  }
  async function playBoard(pass, wait) {
    reset('board'); board({ done: ['freeze'] }); ci('board', 'ok')
    await wait(600, pass); show('board', 1)
    await wait(1100, pass); show('board', 2); board({ next: ['retry'], done: ['freeze'] })
    await wait(1000, pass); show('board', 3); board({ next: ['retry', 'notes', 'soak'], done: ['freeze'] })
    await wait(900, pass)
    await say(pass, wait, '.mb-scene.on .ac-steps', 'The agent works the board through the extension’s tools.', 'box', 'right', 2600)
    point('.mb-rail-door')
    await wait(1000, pass); click()
    await wait(250, pass); door(true)
    await wait(700, pass); cursor.classList.remove('on')
    await say(pass, wait, '.mb-rail-door', 'Extensions open full screen, from their own place on the rail.', 'ring', 'right', 2800)
    show('board', 4); board({ next: ['notes', 'soak'], doing: ['retry'], done: ['freeze'] })
    await wait(900, pass)
    await say(pass, wait, '.mb-door [data-lane="doing"] .mb-card', 'The agent moves the cards while you watch.', 'box', 'right', 2600)
    show('board', 5); board({ next: ['notes'], doing: ['retry'], done: ['soak', 'freeze'] })
    await wait(1000, pass)
    await say(pass, wait, '.mb-door .mb-dsecs', 'Its list joins the boards from every machine that you own.', 'box', 'right', 3000)
    show('board', 6)
    await wait(1200, pass)
  }

  // Scene 6: the rail's second glyph opens the Extensions page in the main
  // area, which lists what is installed and where each extension runs.
  async function playExt(pass, wait) {
    point('.ac-rail-stack .ac-rail-btn:nth-child(2)')
    await wait(1000, pass); click()
    await wait(250, pass); setScene('ext')
    await wait(900, pass)
    await say(pass, wait, '.ac-rail-stack .ac-rail-btn:nth-child(2)', 'The Extensions page lists everything that is installed.', 'ring', 'right', 2600)
    cursor.classList.remove('on')
    await say(pass, wait, '.mb-xrow[data-x="board"] .mb-xhost', 'This extension runs on the server on build-box.', 'ring', 'below', 3000)
    await wait(500, pass)
  }

  // The phone. After the scene with the chart, the laptop stays on that
  // chat, and the phone comes up in front of it with the same chat. A question is typed on the phone, and it and its reply arrive on
  // both screens together.
  const phPart = (name) => ph.querySelector(`[data-ph="${name}"]`)
  const phChat = ph.querySelector('.ph-chat'), phInput = ph.querySelector('.ph-input'), phBox = ph.querySelector('.ph-box')
  const streams = [ph.querySelector('.ph-stream'), clone.querySelector('.mb-stream')]
  const phFollow = () => phChat.scrollTo({ top: phChat.scrollHeight, behavior: 'smooth' })
  function resetPhone() {
    ph.classList.remove('on'); note.classList.remove('on'); stage.classList.remove('ph-over')
    for (const name of ['ask', 'working', 'reply']) phPart(name).hidden = true
    sceneEl('visual').querySelectorAll('[data-beat="7"], [data-beat="8"]').forEach((el) => { el.hidden = true; el.classList.remove('ac-enter') })
    streams.forEach((el) => { el.textContent = '' })
    phInput.textContent = ''; phBox.classList.remove('ph-typed'); phChat.classList.remove('ac-drawn'); phChat.scrollTop = 0
  }
  const phShow = (name) => { const el = phPart(name); el.hidden = false; el.classList.add('ac-enter'); phFollow() }
  async function playPhone(pass, wait) {
    resetPhone(); setScene('visual'); follow()
    await wait(900, pass)
    ph.classList.add('on'); stage.classList.add('ph-over')
    await wait(1100, pass); phChat.classList.add('ac-drawn')
    await wait(1500, pass); note.classList.add('on')
    await wait(3000, pass)
    for (let i = 1; i <= PHONE_ASK.length; i++) { await wait(42, pass); phInput.textContent = PHONE_ASK.slice(0, i); phBox.classList.add('ph-typed') }
    await wait(500, pass)
    phInput.textContent = ''; phBox.classList.remove('ph-typed'); phShow('ask'); show('visual', 7)
    await wait(500, pass); phShow('working')
    await wait(1200, pass); phPart('working').hidden = true; phShow('reply'); show('visual', 8)
    const words = PHONE_REPLY.split(' ')
    for (let i = 1; i <= words.length; i++) { await wait(75, pass); streams.forEach((el) => { el.textContent = words.slice(0, i).join(' ') }); phFollow(); follow(true) }
    await wait(4200, pass)
    note.classList.remove('on')
    await wait(300, pass); ph.classList.remove('on'); stage.classList.remove('ph-over')
    await wait(1300, pass)
  }

  // The stills that the other scenes rest in while they are out of view.
  function still() {
    resetPhone()
    for (const id of ['visual', 'ports', 'board']) for (let n = 1; n <= 6; n++) show(id, n)
    sceneEl('visual').classList.add('ac-drawn')
    browser(true)
    board({ next: ['notes'], doing: ['retry'], done: ['soak', 'freeze'] })
    setScene('agents')
    finishAgents()
    follow()
    cursor.classList.remove('on')
    stillCallout()
  }

  layout()
  resetPhone()
  setScene('agents')
  scenePlayer(stage, {
    still,
    async play(pass, wait) {
      browser(false)
      for (;;) {
        resetPhone()
        setScene('agents'); await playAgents(pass, wait)
        setScene('visual'); await playVisual(pass, wait)
        await playPhone(pass, wait)
        setScene('ports'); await playPorts(pass, wait)
        setScene('term'); await playTerm(pass, wait)
        setScene('board'); await playBoard(pass, wait)
        await playExt(pass, wait)
      }
    },
  })
}
