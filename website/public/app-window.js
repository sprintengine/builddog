// The app window the homepage and the tour both show: its markup, and a
// fit that scales it to its card. app-window.css draws it.

const SPARK = '<svg class="spark" viewBox="0 0 16 16" fill="currentColor"><path d="M8 0l1.6 5.2L15 3.4l-3.9 4 4.9 2.3-5.4.4L12 15.4 8 11.3 4 15.4l1.4-5.3-5.4-.4 4.9-2.3L1 3.4l5.4 1.8z"/></svg>'
const DOTS = '<span class="dots"><b></b><b></b><b></b></span>'

// The window. Every region is a zone, so the focus section can blur the rest.
function windowHtml() {
  return `
  <div class="bar" data-zone="bar"><div class="lights"><i></i><i></i><i></i></div>
    <div class="tab">${SPARK}Fix the save migration ${DOTS}</div>
    <div class="tab off"><i class="codex"></i>Enemy footsteps</div></div>
  <aside class="side" data-zone="side">
    <div class="new">✎ New chat</div>
    <h6>skyhold</h6>
    <div class="chat sel">${SPARK}<span>Fix the save migration</span>${DOTS}</div>
    <div class="chat"><i class="codex"></i><span>Enemy footsteps</span><i class="needs"></i></div>
    <div class="chat">${SPARK}<span>Weapon recoil feels floaty</span><em>12m</em></div>
    <div class="chat">${SPARK}<span>Localise the main menu</span><em>2h</em></div>
    <h6>skyhold-site</h6>
    <div class="chat"><i class="codex"></i><span>Trailer page</span><em>1d</em></div>
    <div class="chat">${SPARK}<span>Press kit downloads</span><em>3d</em></div>
    <h6>skyhold-companion</h6>
    <div class="chat">${SPARK}<span>Push alerts when a build fails</span><em>5d</em></div>
  </aside>
  <section class="talk" data-zone="talk">
    <div class="ask">Old saves crash on load since the v3 migration. Find out why and fix it.</div>
    <div class="step"><div><b>Read</b> <code>Save/SaveSystem.cpp</code><small>214 lines</small></div></div>
    <div class="step"><div><b>Search</b> <code>Migrate(</code><small>Found in 3 files</small></div></div>
    <div class="step"><div><b>Edit</b> <code>Save/Migrate.cpp</code><small>6 lines added, 2 removed</small>
      <div class="diff"><div class="del">-  bag.items = ReadItems(stream);</div><div class="add">+  if (version &lt; 3) bag.items = UpgradeItems(stream);</div><div class="add">+  else bag.items = ReadItems(stream);</div></div></div></div>
    <div class="step ok"><div><b>Run</b> <code>npm test -- save</code><small>14 passed</small></div></div>
    <div class="step reply">Version 2 saves skipped the inventory step, so the loader read past the end of the bag. The migration now upgrades it first, and a new test loads a version 2 save.</div>
    <div class="composer"><span>Ask anything</span><span class="who">${SPARK}Claude Code</span></div>
  </section>
  <section class="pane" data-zone="pane">
    <div class="head"><i class="codex"></i>Codex <span>Enemy footsteps</span></div>
    <div class="term">
      <div>› Footsteps play on every surface now.</div>
      <div>› Added a test for the stone bridge.</div>
      <div class="g">✓ 31 tests passed</div>
      <div>› Ready to push the branch.</div>
    </div>
    <div class="ask-card"><b>Codex wants to run</b><code>git push origin footsteps</code><div class="btns"><i>Deny</i><i class="yes">Allow</i></div></div>
  </section>`
}

// Fit the window to its card: scale down, never up.
function fit(win, card, room = 0.92) {
  const s = Math.min(1, (card.clientHeight * room) / 760, (card.clientWidth * 1.5) / 1060)
  win.style.transform = `scale(${Math.max(s, 0.5)})`
}
