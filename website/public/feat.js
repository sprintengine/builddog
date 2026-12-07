// Small drawings of four features, which the homepage places beside their
// words: subagents on other models, an HTML visual, a forwarded port, and a
// pull request's checks. They need ICON from app-clone-icons.js and
// mb-scene.js.
{
  const tick = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7"/></svg>'
  const dots = '<span class="fv-dots"><i></i><i></i><i></i></span>'
  const spark = (() => {
    const v = [9, 8.6, 9.4, 9, 9.2, 23.5, 9.2, 8.8, 9.5, 9.1, 21.4, 9, 9.3, 8.7, 9.2, 25.8, 9.1, 9]
    const x = (i) => 6 + (i / (v.length - 1)) * 228, y = (n) => 74 - (n / 28) * 62
    const line = v.map((n, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(n).toFixed(1)}`).join('')
    const peaks = [5, 10, 15].map((i) => `<circle cx="${x(i)}" cy="${y(v[i])}" r="3"/>`).join('')
    return `<svg viewBox="0 0 240 80" aria-hidden="true"><line x1="6" x2="234" y1="${y(16.7)}" y2="${y(16.7)}" class="b"/><path d="${line}L${x(v.length - 1)} 76L6 76Z" class="a"/><path d="${line}" class="l" pathLength="1"/>${peaks}</svg>`
  })()
  const VIG = {
    agents: `
      <div class="fv-card"><span class="fv-logo">${ICON.claude}</span><span class="fv-text"><b>Opus review of PR 212</b><small>Now: Checking how a 401 is retried</small></span><span class="fv-work">${dots}<span data-fv-timer="133"></span></span></div>
      <div class="fv-card"><span class="fv-logo">${ICON.codex}</span><span class="fv-text"><b>Tests for the retry queue</b><small>Now: Running vitest</small></span><span class="fv-work">${dots}<span data-fv-timer="131"></span></span></div>`,
    visual: `<div class="fv-frame"><div class="fv-frame-head">${ICON.html}<span>Visual</span></div><div class="fv-chart">${spark}</div></div>`,
    ports: `<div class="fv-port"><span class="fv-chip">${ICON.container}orbit-dev on build-box</span><span class="fv-wire"><i></i></span><span class="fv-chip fv-url">${ICON.server}localhost:5173</span></div>`,
    pr: `<div class="fv-pr"><span class="fv-pill"><i>${ICON.pr}</i>#212<span class="fv-ci"><i></i>${tick}</span><em>+10</em></span><div class="fv-checks"><span class="ok">${tick}lint</span><span class="ok">${tick}tests</span><span class="fv-last">${tick}<i></i>build</span></div></div>`,
  }
  document.querySelectorAll('[data-vig]').forEach((el) => { el.classList.add('fv'); el.setAttribute('aria-hidden', 'true'); el.innerHTML = VIG[el.dataset.vig] })
  const fmt = (s) => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
  let n = 0
  const draw = () => document.querySelectorAll('[data-fv-timer]').forEach((t) => { t.textContent = fmt(+t.dataset.fvTimer + n) })
  draw()
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setInterval(() => { n += 1; draw() }, 1000)

  // A piece comes into focus when it scrolls into view.
  const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { threshold: 0.15 })
  document.querySelectorAll('.reveal, .fv').forEach((el) => io.observe(el))
}
