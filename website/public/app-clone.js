// The homepage's clone of the BuildDog window in its BuildDog Dark theme. This file
// writes the frame: the rail, the chat list and the band over the workspace.
// app-clone-scenes.js writes what plays inside the workspace, and
// mb-scene.js draws it on the homepage and runs the loop. The look follows the app's own components
// (AppRail, WorkspaceSidebar, WorkspaceBand), with the tokens copied into
// app-clone-tokens.css.

// The chats in the list, in the flat order that shows each chat's project.
// `hue` is the project's colour, drawn the way the app draws project marks.
// Two chats run on this machine. The others run on other machines
// (`machine`), and their rows carry the app's remote-machine glyph: build-box
// is on the person's tailnet, and gpu-box is reached over SSH.
const CHATS = [
  { id: 'perf', project: 'orbit', hue: 190, machine: 'build-box', title: 'What changed in frame times', agent: 'claude', branch: 'agent/soak-report', pr: 'open', add: 64, del: 2, state: 'working', seat: '2m', sel: true },
  { id: 'term', project: 'orbit', hue: 190, machine: 'gpu-box', title: 'Budget test for frame times', agent: 'terminal', branch: 'main', seat: '14m' },
  { id: 'board', project: 'skyhold', hue: 40, title: 'Plan release 2.4', agent: 'claude', branch: 'main', state: 'unread', seat: '1h' },
  { id: 'retry', project: 'orbit', hue: 190, machine: 'build-box', title: 'Ship the upload retry queue', agent: 'claude', branch: 'agent/upload-retry', pr: 'open', add: 142, del: 8, seat: '3h' },
  { id: 'docs', project: 'site', hue: 300, title: 'Refresh the docs pages', agent: 'claude', branch: 'agent/docs', add: 31, del: 12, seat: '1d' },
]

function railHtml() {
  return `
  <nav class="ac-rail">
    <div class="ac-lights"><i></i><i></i><i></i></div>
    <div class="ac-rail-stack">
      <span class="ac-rail-btn sel">${ICON.home}<b class="ac-badge warn">1</b></span>
      <span class="ac-rail-btn">${ICON.extensions}</span>
    </div>
    <div class="ac-rail-foot">
      <span class="ac-rail-btn">${ICON.settings}<b class="ac-badge good">2</b></span>
      <span class="ac-rail-btn"><img class="ac-account" src="brand/hound-color.svg" alt="" /></span>
    </div>
  </nav>`
}

function diffStat(c) {
  if (!c.add && !c.del) return ''
  return `<span class="ac-diff">${c.add ? `<em class="add">+${c.add}</em>` : ''}${c.del ? `<em class="del">−${c.del}</em>` : ''}</span>`
}

function seatHtml(c) {
  if (c.state === 'working') return `<span class="ac-seat working">${WORKING}${c.seat}</span>`
  return `<span class="ac-seat">${c.seat}</span>`
}

function chatRowHtml(c) {
  const glyph = c.agent === 'terminal' ? ICON.terminal : ICON.claude
  const pr = c.pr ? `<span class="ac-pr ${c.pr}">${ICON.pr}</span>` : ''
  const cls = ['ac-row', c.state, c.sel ? 'sel' : ''].filter(Boolean).join(' ')
  return `
    <div class="${cls}" data-chat="${c.id}" style="--project: oklch(0.74 0.125 ${c.hue})">
      <div class="ac-row-project">${ICON.folder}<span>${c.project}</span>${seatHtml(c)}</div>
      <div class="ac-row-title">${c.machine ? `<i class="ac-machine">${ICON.remote}</i>` : ''}<span>${c.title}</span></div>
      <div class="ac-row-meta"><span class="ac-agent ${c.agent}">${glyph}</span>${pr}<span class="ac-branch">${ICON.branch}<span>${c.branch}</span></span>${diffStat(c)}</div>
    </div>`
}

function sidebarHtml() {
  return `
  <aside class="ac-side">
    <div class="ac-side-chrome"><span>${ICON.back}</span><span>${ICON.forward}</span><span>${ICON.search}</span><span>${ICON.sidebar}</span></div>
    <div class="ac-side-card">
      <div class="ac-new"><span class="ac-new-row">${ICON.newChat}New chat</span><span class="ac-quiet">${ICON.schedule}</span></div>
      <div class="ac-rows">${CHATS.map(chatRowHtml).join('')}</div>
    </div>
  </aside>`
}

// The band over the workspace holds the open tab as one centred pill.
function bandHtml() {
  return `
  <div class="ac-band">
    <span class="ac-tab"><span class="ac-tab-glyph">${ICON.claude}</span><span class="ac-tab-title">Chart the frame times</span><i class="ac-notch"></i></span>
    <span class="ac-band-end">${ICON.sidebar}</span>
  </div>`
}

// The pane beside the chat: the dev server's page in the app's browser,
// with the chart that the agent made. It sits at the window's right, where
// the card crops it, so it only has to look right in passing.
function asideHtml() {
  return `
  <section class="ac-aside">
    <div class="ac-aside-strip"><span class="ac-tab"><span class="ac-tab-glyph">${ICON.server}</span><span class="ac-tab-title">localhost:5173</span></span></div>
    <div class="ac-address"><span>${ICON.back}</span><span>${ICON.forward}</span><code>localhost:5173/soak</code></div>
    <div class="ac-page"><h3>Soak report</h3>${chartHtml()}</div>
  </section>`
}

function cloneWindowHtml() {
  return `
  <div class="ac-win">
    ${railHtml()}
    ${sidebarHtml()}
    <section class="ac-work">
      ${bandHtml()}
      <div class="ac-scene ac-scene-chat">${chatSceneHtml()}</div>
      <div class="ac-scene ac-scene-term">${termSceneHtml()}</div>
    </section>
    ${asideHtml()}
  </div>`
}
