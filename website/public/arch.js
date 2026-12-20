// The architecture section, "How it works": one clock drives a
// 2.5D drawing in SVG, in five beats. The server and its agents come first,
// then containers, then pairing, then the seat (where you sit), and
// extensions are the finale. BuildDog says what each beat shows in a white
// bubble that points at the thing that it is about.
//
// Every beat is a pure function of its own time, which returns where each
// thing is and how it looks. Between beats the drawing blends from the last
// beat's end to the next beat's start, so moves never jump. The drawing has
// a wide layout for a desk screen and a tall one for a phone.
;(() => {
  'use strict'
  const section = document.getElementById('how')
  const stage = section.querySelector('.ar-stage')
  const svgEl = stage.querySelector('svg')
  const NS = 'http://www.w3.org/2000/svg'
  const HOUND = 'brand/hound-color.svg'
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v))
  const lerp = (a, b, t) => a + (b - a) * t
  const eio = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
  const eo = (t) => 1 - Math.pow(1 - t, 3)
  const lin = (t) => t
  const back = (t) => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2) }
  const spring = (t) => (t >= 1 ? 1 : t <= 0 ? 0 : 1 - Math.exp(-6.5 * t) * Math.cos(t * 10.5))
  const seg = (t, a, b, f = eio) => f(clamp((t - a) / (b - a)))
  const win = (t, a, b, c, d, f = eio) => seg(t, a, b, f) * (1 - seg(t, c, d, f))
  const mk = (tag, attrs, parent) => { const n = document.createElementNS(NS, tag); if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]); if (parent) parent.appendChild(n); return n }
  const grp = (parent, html, attrs) => { const n = mk('g', attrs, parent); if (html) n.innerHTML = html; return n }
  const f1 = (v) => Math.round(v * 10) / 10
  // A seeded random, so the bars that stand for text look the same every time.
  let seed = 7
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646 }

  // The two layouts: wide for a desk screen, and tall for a phone. Each place
  // is the point on the floor under a thing. `s` is the scale of the devices.
  const LAYOUTS = {
    w: {
      vb: [1200, 700], s: 1, label: 14,
      pos: { desk: [455, 338], rack: [872, 318], ctrA: [1010, 372], ctrB: [168, 330], laptop: [205, 628], browser: [585, 640], phone: [948, 655] },
      cam: [600, 360],
    },
    n: {
      vb: [420, 850], s: 0.56, label: 11.5,
      pos: { desk: [138, 332], rack: [338, 308], ctrA: [282, 432], ctrB: [92, 490], laptop: [108, 670], browser: [282, 590], phone: [380, 782] },
      cam: [210, 480],
    },
  }

  // Gradients and patterns, shared by everything. The ground's colours come
  // from the section's custom properties in arch.css.
  function defs() {
    const d = mk('defs', null, svgEl)
    d.innerHTML = `
    <radialGradient id="ar-gShadow"><stop offset="0" style="stop-color:var(--shadow)"/><stop offset="1" style="stop-color:var(--shadow)" stop-opacity="0"/></radialGradient>
    <radialGradient id="ar-gFloor" cx="50%" cy="50%" r="50%"><stop offset="0" style="stop-color:var(--glow)"/><stop offset="1" style="stop-color:var(--glow)" stop-opacity="0"/></radialGradient>
    <radialGradient id="ar-gFloor2" cx="50%" cy="50%" r="50%"><stop offset="0" style="stop-color:var(--glow2)"/><stop offset="1" style="stop-color:var(--glow2)" stop-opacity="0"/></radialGradient>
    <radialGradient id="ar-gGridMask" cx="50%" cy="58%" r="50%"><stop offset="0" stop-color="#fff"/><stop offset=".5" stop-color="#fff" stop-opacity=".75"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <linearGradient id="ar-gBeam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff6b32" stop-opacity=".42"/><stop offset="1" stop-color="#ff6b32" stop-opacity="0"/></linearGradient>
    <linearGradient id="ar-gAlu" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1f2f4"/><stop offset=".45" stop-color="#c9cbcf"/><stop offset="1" stop-color="#8d9096"/></linearGradient>
    <linearGradient id="ar-gAluH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9a9da3"/><stop offset=".18" stop-color="#e6e7ea"/><stop offset=".5" stop-color="#f6f7f8"/><stop offset=".82" stop-color="#e6e7ea"/><stop offset="1" stop-color="#9a9da3"/></linearGradient>
    <linearGradient id="ar-gAluLid" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e4e5e8"/><stop offset=".6" stop-color="#c2c4c8"/><stop offset="1" stop-color="#a3a6ab"/></linearGradient>
    <linearGradient id="ar-gScreen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#17181d"/><stop offset="1" stop-color="#0c0d10"/></linearGradient>
    <linearGradient id="ar-gGlare" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".14"/><stop offset=".45" stop-color="#fff" stop-opacity=".03"/><stop offset=".46" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="ar-gRackF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34373e"/><stop offset="1" stop-color="#1d1f24"/></linearGradient>
    <linearGradient id="ar-gRackT" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#565a63"/><stop offset="1" stop-color="#7b808a"/></linearGradient>
    <linearGradient id="ar-gRackS" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#15161a"/><stop offset="1" stop-color="#24262c"/></linearGradient>
    <linearGradient id="ar-gGlassF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c9a8ff" stop-opacity=".42"/><stop offset="1" stop-color="#8551e8" stop-opacity=".22"/></linearGradient>
    <linearGradient id="ar-gGlassT" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#e1c5ff" stop-opacity=".55"/><stop offset="1" stop-color="#f4eaff" stop-opacity=".8"/></linearGradient>
    <linearGradient id="ar-gGlassS" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7a48d8" stop-opacity=".38"/><stop offset="1" stop-color="#5d33b0" stop-opacity=".3"/></linearGradient>
    <linearGradient id="ar-gChip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a302b"/><stop offset="1" stop-color="#16110f"/></linearGradient>
    <linearGradient id="ar-gChipEdge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0f0b09"/><stop offset="1" stop-color="#050403"/></linearGradient>
    <linearGradient id="ar-gHoundO" x1="0%" y1="0%" x2="95%" y2="84%"><stop offset="0" stop-color="#FF6B32"/><stop offset=".48" stop-color="#F84924"/><stop offset="1" stop-color="#D82D1C"/></linearGradient>
    <linearGradient id="ar-gLav" x1="0%" y1="0%" x2="98%" y2="87%"><stop offset="0" stop-color="#E1C5FF"/><stop offset=".58" stop-color="#B18AF8"/><stop offset="1" stop-color="#8551E8"/></linearGradient>
    <radialGradient id="ar-gHalo"><stop offset="0" stop-color="#ff6b32" stop-opacity=".55"/><stop offset=".45" stop-color="#f84924" stop-opacity=".18"/><stop offset="1" stop-color="#f84924" stop-opacity="0"/></radialGradient>
    <radialGradient id="ar-gHaloL"><stop offset="0" stop-color="#b18af8" stop-opacity=".6"/><stop offset=".5" stop-color="#8551e8" stop-opacity=".18"/><stop offset="1" stop-color="#8551e8" stop-opacity="0"/></radialGradient>
    <radialGradient id="ar-gPk"><stop offset="0" stop-color="#fff4e8"/><stop offset=".22" stop-color="#ff8a4c" stop-opacity=".95"/><stop offset=".55" stop-color="#f84924" stop-opacity=".3"/><stop offset="1" stop-color="#f84924" stop-opacity="0"/></radialGradient>
    <radialGradient id="ar-gPkL"><stop offset="0" stop-color="#fbf6ff"/><stop offset=".22" stop-color="#c9a8ff" stop-opacity=".95"/><stop offset=".55" stop-color="#8551e8" stop-opacity=".3"/><stop offset="1" stop-color="#8551e8" stop-opacity="0"/></radialGradient>
    <radialGradient id="ar-gPkG"><stop offset="0" stop-color="#f2fff6"/><stop offset=".22" stop-color="#6bd49a" stop-opacity=".95"/><stop offset=".55" stop-color="#2f8a52" stop-opacity=".3"/><stop offset="1" stop-color="#2f8a52" stop-opacity="0"/></radialGradient>
    <radialGradient id="ar-gSpot" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#ff6b32" stop-opacity=".5"/><stop offset=".6" stop-color="#f84924" stop-opacity=".12"/><stop offset="1" stop-color="#f84924" stop-opacity="0"/></radialGradient>
    <pattern id="ar-pDiag" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="none"/><line x1="0" y1="0" x2="0" y2="7" stroke="#fff" stroke-opacity=".035" stroke-width="1"/></pattern>`
  }

  // The hound, w units wide, centred on the origin. Its shape comes from the
  // brand's mark, so that it can be filled in any colour.
  const hound = (w, fill = 'url(#ar-gHoundO)', eye = '#FFF6E9') => {
    const k = w / 1700
    return `<g transform="translate(${-w / 2} ${-1098 * k / 2}) scale(${k})"><use href="${HOUND}#hound-body" fill="${fill}"/><use href="${HOUND}#hound-eye" fill="${eye}"/></g>`
  }

  // The floor: a wide soft light, and a grid in perspective that fades out at
  // its edges, so the scene has a sense of space without a hard horizon.
  function floor(layer, L) {
    const [W, H] = L.vb
    const cx = W / 2, top = H * 0.3, vy = -H * 0.7
    let lines = ''
    for (let i = 0; i <= 11; i++) { const y = top + (H * 1.05 - top) * Math.pow(i / 11, 1.6); lines += `<line x1="${-W}" x2="${2 * W}" y1="${f1(y)}" y2="${f1(y)}"/>` }
    const n = L === LAYOUTS.w ? 16 : 8
    for (let i = -n; i <= n; i++) { const bx = cx + i * (W / n) * 1.25; const t = (top - vy) / (H * 1.1 - vy); lines += `<line x1="${f1(lerp(cx, bx, t))}" y1="${f1(top)}" x2="${f1(bx)}" y2="${f1(H * 1.1)}"/>` }
    grp(layer, `
      <ellipse cx="${cx}" cy="${H * 0.6}" rx="${W * 0.62}" ry="${H * 0.42}" fill="url(#ar-gFloor)"/>
      <ellipse cx="${cx}" cy="${H * 0.52}" rx="${W * 0.4}" ry="${H * 0.3}" fill="url(#ar-gFloor2)"/>
      <mask id="ar-mGrid" maskUnits="userSpaceOnUse" x="${-W * 0.1}" y="${top}" width="${W * 1.2}" height="${H * 1.1 - top}"><rect x="${-W * 0.1}" y="${top}" width="${W * 1.2}" height="${H * 1.1 - top}" fill="url(#ar-gGridMask)"/></mask>
      <g mask="url(#ar-mGrid)" stroke="var(--grid)" stroke-width="1" style="stroke:var(--grid)">${lines}</g>`)
  }

  // The devices, drawn as objects. Each is built round the point on the floor
  // beneath it, and each has a screen (if it has one) that panels slide onto.
  let clipN = 0

  // The BuildDog client on a screen: the rail, the list of chats and a chat,
  // with grey bars where words would be. The phone has no rail or list.
  function appScreen(w, h, kind) {
    const id = 'ar-clip' + (++clipN)
    let s = `<clipPath id="${id}"><rect width="${w}" height="${h}" rx="${kind === 'phone' ? 9 : 2}"/></clipPath><g clip-path="url(#${id})">`
    s += `<rect width="${w}" height="${h}" fill="url(#ar-gScreen)"/><rect width="${w}" height="${h}" fill="url(#ar-pDiag)"/>`
    let x0 = 0
    if (kind !== 'phone') {
      const r = Math.max(11, w * 0.06)
      s += `<rect width="${r}" height="${h}" fill="#0a0a0c"/><g opacity=".9" transform="translate(${r / 2} ${r * 0.9})">${hound(r * 0.62)}</g>`
      for (let i = 0; i < 3; i++) s += `<rect x="${r * 0.3}" y="${r * 1.8 + i * r * 0.9}" width="${r * 0.4}" height="${r * 0.4}" rx="1.5" fill="#fff" opacity=".14"/>`
      x0 = r
      if (w > 150) {
        const sw = w * 0.24
        s += `<rect x="${x0}" width="${sw}" height="${h}" fill="#101115"/><line x1="${x0 + sw}" x2="${x0 + sw}" y2="${h}" stroke="#fff" stroke-opacity=".06"/>`
        for (let i = 0; i < 6; i++) {
          const y = 10 + i * (h / 6.6)
          if (i === 0) s += `<rect x="${x0 + 3}" y="${y - 4}" width="${sw - 6}" height="${h / 7.4}" rx="3" fill="#fff" opacity=".07"/>`
          s += `<rect x="${x0 + 6}" y="${y}" width="${(sw - 14) * (0.5 + rnd() * 0.45)}" height="2.6" rx="1.3" fill="#fff" opacity="${i === 0 ? 0.42 : 0.2}"/><rect x="${x0 + 6}" y="${y + 6}" width="${(sw - 14) * (0.3 + rnd() * 0.4)}" height="2" rx="1" fill="#fff" opacity=".1"/>`
        }
        x0 += sw
      }
    }
    const cw = w - x0, pad = Math.max(6, cw * 0.06)
    let y = kind === 'phone' ? 22 : 10
    if (kind === 'phone') s += `<rect width="${w}" height="16" fill="#0e0f12"/><circle cx="${w / 2}" cy="6" r="2.2" fill="#000"/><rect x="8" y="10" width="${w * 0.4}" height="2.4" rx="1.2" fill="#fff" opacity=".3"/>`
    // A message from you, then the agent's reply as lines.
    const ub = cw * 0.52
    s += `<rect x="${x0 + cw - pad - ub}" y="${y}" width="${ub}" height="${kind === 'phone' ? 14 : 12}" rx="4" fill="#3a2a22"/><rect x="${x0 + cw - pad - ub + 4}" y="${y + 5}" width="${ub * 0.7}" height="2.2" rx="1" fill="#f9f1df" opacity=".5"/>`
    y += 22
    for (let i = 0; i < 7 && y < h - 22; i++) {
      s += `<rect x="${x0 + pad}" y="${y}" width="${(cw - pad * 2) * (i % 3 === 2 ? 0.45 : 0.7 + rnd() * 0.28)}" height="2.3" rx="1.1" fill="#fff" opacity="${0.16 + (i === 0 ? 0.12 : 0)}"/>`
      y += i % 3 === 2 ? 11 : 6.5
    }
    s += `<rect x="${x0 + pad}" y="${h - 15}" width="${cw - pad * 2}" height="10" rx="5" fill="#fff" opacity=".07"/>`
    return { html: s, clip: id }
  }

  function makeScreen(parent, x, y, w, h, kind) {
    const g = grp(parent, '', { transform: `translate(${x} ${y})` })
    const a = appScreen(w, h, kind)
    g.innerHTML = a.html + '</g>'
    const inner = g.lastElementChild // the clipped group
    const panels = grp(inner)
    const dim = mk('rect', { width: w, height: h, fill: '#000', opacity: 0 }, inner)
    return { g, w, h, panels, dim }
  }

  // Builders. Each returns the device's group, its screen, the height of its
  // top (for the seat and the key), and the point that links join.
  const BUILD = {
    laptop(g) {
      grp(g, `<ellipse cx="0" cy="3" rx="150" ry="15" fill="url(#ar-gShadow)"/>
        <path d="M-118 -13 L118 -13 L131 -2 Q132 3 127 3 L-127 3 Q-132 3 -131 -2 Z" fill="url(#ar-gAlu)"/>
        <path d="M-131 -1 L131 -1 Q131 4 125 5 L-125 5 Q-131 4 -131 -1 Z" fill="url(#ar-gAluH)"/>
        <rect x="-24" y="-1" width="48" height="3" rx="1.5" fill="#7c7f85" opacity=".6"/>`)
      const lid = grp(g)
      grp(lid, `<rect x="-112" y="-165" width="224" height="152" rx="10" fill="#0b0b0d"/><rect x="-112" y="-165" width="224" height="152" rx="10" fill="none" stroke="#a8abb0" stroke-width="1.6"/><rect x="-14" y="-162" width="28" height="5" rx="2.5" fill="#000"/>`)
      const scr = makeScreen(lid, -104, -157, 208, 137, 'desk')
      grp(lid, `<rect x="-104" y="-157" width="208" height="137" fill="url(#ar-gGlare)" pointer-events="none"/>`)
      const back = grp(lid, `<rect x="-112" y="-165" width="224" height="152" rx="10" fill="url(#ar-gAluLid)"/><g transform="translate(0 -89)" opacity=".55">${hound(34, '#9ea1a7', '#c9cbcf')}</g>`)
      return { lid, back, scr, top: 165, link: [0, -95], key: [100, -168] }
    },
    desk(g) {
      // A monitor on a stand, and beside it the small computer that runs the
      // server.
      grp(g, `<ellipse cx="0" cy="2" rx="140" ry="13" fill="url(#ar-gShadow)"/><ellipse cx="200" cy="2" rx="66" ry="10" fill="url(#ar-gShadow)"/>
        <path d="M-58 -6 L58 -6 L64 0 L-64 0 Z" fill="url(#ar-gAlu)"/><rect x="-64" y="0" width="128" height="3" rx="1.5" fill="url(#ar-gAluH)"/>
        <path d="M-16 -44 L16 -44 L20 -6 L-20 -6 Z" fill="url(#ar-gAluH)"/>
        <rect x="-144" y="-226" width="288" height="184" rx="9" fill="#0b0b0d"/><rect x="-144" y="-226" width="288" height="184" rx="9" fill="none" stroke="#a8abb0" stroke-width="1.6"/>`)
      const scr = makeScreen(g, -136, -218, 272, 162, 'desk')
      grp(g, `<rect x="-136" y="-218" width="272" height="162" fill="url(#ar-gGlare)"/>
        <path d="M152 -28 L248 -28 L260 -40 L164 -40 Z" fill="#f3f4f6"/>
        <path d="M248 -28 L260 -40 L260 -12 L248 0 Z" fill="#9b9ea4"/>
        <rect x="152" y="-28" width="96" height="28" rx="3" fill="url(#ar-gAlu)"/>
        <rect x="160" y="-10" width="22" height="2" rx="1" fill="#6f7177" opacity=".7"/><circle cx="236" cy="-9" r="1.8" fill="#6bd49a"/>`)
      return { scr, top: 226, link: [0, -138], key: [128, -230], box: [206, -40] }
    },
    phone(g) {
      grp(g, `<ellipse cx="0" cy="3" rx="54" ry="8" fill="url(#ar-gShadow)"/>`)
      const b = grp(g)
      grp(b, `<rect x="-37" y="-172" width="74" height="150" rx="15" fill="#0b0b0d"/><rect x="-37" y="-172" width="74" height="150" rx="15" fill="none" stroke="#585a60" stroke-width="1.4"/><rect x="-39.5" y="-140" width="2.5" height="18" rx="1" fill="#2a2a2e"/>`)
      const scr = makeScreen(b, -33, -168, 66, 142, 'phone')
      grp(b, `<rect x="-33" y="-168" width="66" height="142" rx="11" fill="url(#ar-gGlare)"/>`)
      return { body: b, scr, top: 172, link: [0, -100], key: [36, -176] }
    },
    browser(g) {
      grp(g, `<ellipse cx="0" cy="3" rx="120" ry="12" fill="url(#ar-gShadow)"/>`)
      const b = grp(g)
      grp(b, `<rect x="-116" y="-212" width="232" height="148" rx="10" fill="#e7e8eb"/><rect x="-116" y="-212" width="232" height="148" rx="10" fill="none" stroke="#000" stroke-opacity=".12"/>
        <circle cx="-102" cy="-201" r="3" fill="#ec6a5e"/><circle cx="-92" cy="-201" r="3" fill="#f4bf4f"/><circle cx="-82" cy="-201" r="3" fill="#61c554"/>
        <path d="M-70 -191 L-66 -207 L-8 -207 L-4 -191 Z" fill="#f7f7f8"/><g transform="translate(-60 -199)">${hound(9)}</g><rect x="-52" y="-201" width="34" height="2.4" rx="1.2" fill="#3c4043" opacity=".55"/>
        <rect x="-116" y="-191" width="232" height="17" fill="#f7f7f8"/><rect x="-84" y="-188" width="168" height="11" rx="5.5" fill="#e6e8ec"/>
        <text x="0" y="-179.6" text-anchor="middle" class="mono" font-size="7.4" fill="#3c4043">tail1234.ts.net</text>`)
      const scr = makeScreen(b, -116, -174, 232, 110, 'desk')
      grp(b, `<rect x="-116" y="-174" width="232" height="110" fill="url(#ar-gGlare)" opacity=".7"/>`)
      return { body: b, scr, top: 212, link: [0, -132], key: [108, -216] }
    },
    rack(g) {
      // A server for a remote machine: a dark block with a lit top, drive bays
      // and lights that blink.
      let bays = ''
      for (let i = 0; i < 5; i++) {
        const y = -162 + i * 31
        bays += `<rect x="-54" y="${y}" width="108" height="26" rx="3" fill="#2a2d33" stroke="#000" stroke-opacity=".5"/><rect x="-54" y="${y}" width="108" height="1" fill="#fff" opacity=".08"/>`
        for (let k = 0; k < 7; k++) bays += `<rect x="${-44 + k * 7}" y="${y + 7}" width="3" height="12" rx="1" fill="#15161a"/>`
        bays += `<circle class="led" cx="36" cy="${y + 13}" r="2.2" fill="${i % 2 ? '#ff7a3d' : '#6bd49a'}"/><circle cx="45" cy="${y + 13}" r="2.2" fill="#3a3d44"/>`
      }
      grp(g, `<ellipse cx="14" cy="2" rx="92" ry="13" fill="url(#ar-gShadow)"/>
        <path d="M60 -172 L84 -190 L84 -18 L60 0 Z" fill="url(#ar-gRackS)"/>
        <path d="M-60 -172 L60 -172 L84 -190 L-36 -190 Z" fill="url(#ar-gRackT)"/>
        <path d="M-60 -172 L60 -172" stroke="#fff" stroke-opacity=".35"/>
        <rect x="-60" y="-172" width="120" height="172" rx="3" fill="url(#ar-gRackF)"/>${bays}`)
      return { top: 190, link: [12, -181], key: [70, -196], leds: [...g.querySelectorAll('.led')] }
    },
    ctr(g, cloud) {
      // A container: three translucent slabs stacked, lavender like the
      // hound's second colour. A container in the cloud sits on a cloud.
      let s = cloud
        ? `<path d="M-50 8 a15 15 0 0 1 2 -29 a22 22 0 0 1 38 -12 a24 24 0 0 1 44 4 a16 16 0 0 1 30 37 z" fill="#b18af8" fill-opacity=".16" stroke="#b18af8" stroke-opacity=".55" stroke-width="1.4"/>`
        : `<ellipse cx="8" cy="2" rx="52" ry="8" fill="url(#ar-gShadow)" opacity=".6"/>`
      for (let i = 0; i < 3; i++) {
        const y = -i * 22
        s += `<g><path d="M32 ${y - 18} L44 ${y - 27} L44 ${y - 9} L32 ${y} Z" fill="url(#ar-gGlassS)"/>
          <rect x="-32" y="${y - 18}" width="64" height="18" rx="2" fill="url(#ar-gGlassF)" stroke="#e1c5ff" stroke-opacity=".75" stroke-width="1"/>
          <path d="M-32 ${y - 18} L32 ${y - 18} L44 ${y - 27} L-20 ${y - 27} Z" fill="url(#ar-gGlassT)" stroke="#f4eaff" stroke-opacity=".9" stroke-width="1"/>
          <rect x="-26" y="${y - 11}" width="22" height="2" rx="1" fill="#fff" opacity=".55"/></g>`
      }
      grp(g, s)
      return { top: 71, link: [6, -64], key: [40, -74] }
    },
  }

  // A server: a dark keycap with the hound on it, a warm light under it, and
  // its agents as small marks that circle it while they work. The little
  // stack of discs beside it is its state.
  function makeChip(parent, beam) {
    const g = grp(parent)
    const ray = grp(g, `<path d="M-20 22 L20 22 L${36} ${22 + beam} L${-36} ${22 + beam} Z" fill="url(#ar-gBeam)"/><ellipse cx="0" cy="${22 + beam}" rx="40" ry="7" fill="#ff6b32" opacity=".22"/>`)
    const halo = mk('circle', { r: 62, fill: 'url(#ar-gHalo)' }, g)
    const haloL = mk('circle', { r: 70, fill: 'url(#ar-gHaloL)', opacity: 0 }, g)
    const orbit = mk('ellipse', { cx: 0, cy: 10, rx: 50, ry: 15, fill: 'none', stroke: '#ff8a4c', 'stroke-opacity': 0.35, 'stroke-width': 1 }, g)
    const back = grp(g)
    grp(g, `<rect x="-27" y="-21" width="54" height="48" rx="11" fill="url(#ar-gChipEdge)"/>
      <rect x="-27" y="-27" width="54" height="48" rx="11" fill="url(#ar-gChip)"/>
      <rect x="-26.3" y="-26.3" width="52.6" height="46.6" rx="10.4" fill="none" stroke="#fff" stroke-opacity=".16"/>
      <g transform="translate(0 -3)">${hound(32)}</g>
      <g transform="translate(37 4)"><ellipse cx="0" cy="12" rx="9" ry="3.2" fill="#c7b7a0"/><rect x="-9" y="0" width="18" height="12" fill="#c7b7a0"/><ellipse cx="0" cy="6" rx="9" ry="3.2" fill="#e8dcc8"/><rect x="-9" y="-6" width="18" height="12" fill="#e8dcc8"/><ellipse cx="0" cy="-6" rx="9" ry="3.2" fill="#fbf4e6"/></g>`)
    const front = grp(g)
    // Three different agents, each its own mark: a round one, a square one and
    // a diamond, each in its own colour.
    const orbs = [
      `<circle r="8" fill="url(#ar-gPk)"/><circle r="4" fill="#f84924" stroke="#fff6ea" stroke-width="1.4"/>`,
      `<circle r="8.5" fill="url(#ar-gPkL)"/><rect x="-3.8" y="-3.8" width="7.6" height="7.6" rx="1.8" fill="#8551e8" stroke="#fbf6ff" stroke-width="1.4"/>`,
      `<circle r="8.5" fill="url(#ar-gPkG)"/><path d="M0 -5 L5 0 L0 5 L-5 0 Z" fill="#2f8a52" stroke="#effff4" stroke-width="1.4" stroke-linejoin="round"/>`,
    ].map((html) => grp(null, html))
    return { g, halo, haloL, orbit, back, front, orbs, ray }
  }

  // The key that each device keeps, on a small white disc.
  const keyHTML = `<circle r="12" fill="#fff"/><circle r="12" fill="none" stroke="#000" stroke-opacity=".08"/>
    <g fill="none" stroke="#190d08" stroke-width="1.8" stroke-linecap="round" transform="rotate(-38)"><circle cx="-4" cy="0" r="3.4"/><path d="M-0.6 0 H7 M4.4 0 V3 M7 0 V2.6"/></g>
    <circle class="kr" r="12" fill="none" stroke="#f84924" stroke-width="2"/>`

  // The person: a small badge over the device that they are using, and a warm
  // spot of light on the floor under it.
  const seatHTML = `<circle r="15" fill="#f84924"/><circle r="15" fill="none" stroke="#fff" stroke-width="2.5"/>
    <circle cy="-4" r="4.2" fill="#fff"/><path d="M-7.5 8 Q-7.5 1 0 1 Q7.5 1 7.5 8 Z" fill="#fff"/>`

  // The things that an agent shows, drawn to fit a screen of w by h. Each
  // panel is built once per screen, and the story moves it between a small
  // card in the corner and the front of the screen.

  function diffPanel(w, h) {
    const p = 5, cw = w - p * 2, ch = h - p * 2
    const lh = Math.max(7, ch / 12)
    let s = `<rect x="${p}" y="${p}" width="${cw}" height="${ch}" rx="5" fill="#15161b" stroke="#ff8a4c" stroke-opacity=".55"/>
      <rect x="${p}" y="${p}" width="${cw}" height="${lh * 1.6}" rx="5" fill="#1d1f26"/>
      <text x="${p + 6}" y="${p + lh * 1.1}" class="mono" font-size="${lh * 0.72}" fill="#c0c8dc">queue.ts</text>
      ${w < 100 ? '' : `<text x="${p + cw - 6}" y="${p + lh * 1.1}" class="mono" font-size="${lh * 0.72}" fill="#72ba88" text-anchor="end">+12 <tspan fill="#f07a6a">−3</tspan></text>`}`
    const kinds = ['', '', '-', '-', '+', '+', '+', '', '+', '+', '', '']
    for (let i = 0; i < kinds.length; i++) {
      const y = p + lh * 1.9 + i * lh * 0.86
      if (y > p + ch - lh * 0.6) break
      const k = kinds[i], c = k === '+' ? '#72ba88' : k === '-' ? '#f07a6a' : '#8088a8'
      if (k) s += `<rect x="${p + 1}" y="${y - lh * 0.3}" width="${cw - 2}" height="${lh * 0.82}" fill="${c}" opacity=".14"/>`
      s += `<rect x="${p + 6}" y="${y}" width="${lh * 0.4}" height="${lh * 0.22}" fill="${c}" opacity=".9"/><rect x="${p + 6 + lh * 0.9}" y="${y}" width="${(cw - 20) * (0.3 + rnd() * 0.6)}" height="${lh * 0.22}" rx="1" fill="${c}" opacity="${k ? 0.85 : 0.45}"/>`
    }
    return s
  }

  // A photo of a whiteboard: the board, marker boxes, an arrow and a note.
  function photoPanel(w, h) {
    const p = 5, cw = w - p * 2, ch = h - p * 2
    const u = Math.min(cw / 100, ch / 64)
    const ox = p + (cw - 100 * u) / 2, oy = p + (ch - 64 * u) / 2
    return `<rect x="${p}" y="${p}" width="${cw}" height="${ch}" rx="5" fill="#2a2622"/>
      <g transform="translate(${ox} ${oy}) scale(${u})">
        <rect x="4" y="4" width="92" height="56" rx="2" fill="#efece4"/><rect x="4" y="4" width="92" height="56" rx="2" fill="url(#ar-pDiag)"/>
        <rect x="4" y="54" width="92" height="6" fill="#c9c4b8"/>
        <g fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6">
          <path d="M12 14 h20 v12 h-20 z" stroke="#2f5bd3"/><path d="M15 19 h13 M15 22 h9" stroke="#2f5bd3" stroke-width="1"/>
          <path d="M34 20 C44 18 48 22 56 22" stroke="#d23b2b"/><path d="M52 19 L57 22 L52 25" stroke="#d23b2b"/>
          <path d="M58 14 h24 v14 h-24 z" stroke="#2f5bd3"/><path d="M61 19 h16 M61 23 h11" stroke="#2f5bd3" stroke-width="1"/>
          <path d="M70 30 V40" stroke="#1d1d1d"/><path d="M67 37 L70 41 L73 37" stroke="#1d1d1d"/>
          <ellipse cx="70" cy="47" rx="11" ry="4.5" stroke="#1d1d1d"/>
        </g>
        <rect x="14" y="34" width="16" height="14" fill="#ffd666" transform="rotate(-4 22 41)"/><path d="M17 39 h9 M17 42 h6" stroke="#7a5a10" stroke-width="0.9"/>
      </g>
      <rect x="${p}" y="${p}" width="${cw}" height="${ch}" rx="5" fill="none" stroke="#fff" stroke-opacity=".12"/>`
  }

  // A browser that the agent drives: an address bar, a form and a button,
  // and the agent's pointer, which the story moves.
  function drivePanel(w, h) {
    const p = 5, cw = w - p * 2, ch = h - p * 2, bh = Math.max(8, ch * 0.12)
    return `<rect x="${p}" y="${p}" width="${cw}" height="${ch}" rx="5" fill="#fff"/>
      <rect x="${p}" y="${p}" width="${cw}" height="${bh}" rx="5" fill="#e7e8eb"/><rect x="${p}" y="${p + bh - 3}" width="${cw}" height="3" fill="#e7e8eb"/>
      <circle cx="${p + 6}" cy="${p + bh / 2}" r="1.8" fill="#ec6a5e"/><circle cx="${p + 12}" cy="${p + bh / 2}" r="1.8" fill="#f4bf4f"/><circle cx="${p + 18}" cy="${p + bh / 2}" r="1.8" fill="#61c554"/>
      <rect x="${p + cw * 0.25}" y="${p + bh * 0.22}" width="${cw * 0.5}" height="${bh * 0.56}" rx="${bh * 0.28}" fill="#fff"/>
      <rect x="${p + cw * 0.1}" y="${p + bh + ch * 0.1}" width="${cw * 0.45}" height="${ch * 0.07}" rx="2" fill="#190d08" opacity=".85"/>
      <rect x="${p + cw * 0.1}" y="${p + bh + ch * 0.22}" width="${cw * 0.62}" height="${ch * 0.035}" rx="1.5" fill="#190d08" opacity=".25"/>
      <rect x="${p + cw * 0.1}" y="${p + bh + ch * 0.34}" width="${cw * 0.8}" height="${ch * 0.13}" rx="3" fill="none" stroke="#190d08" stroke-opacity=".25"/>
      <rect class="typed" x="${p + cw * 0.13}" y="${p + bh + ch * 0.39}" width="${cw * 0.4}" height="${ch * 0.035}" rx="1.5" fill="#190d08" opacity=".6"/>
      <rect x="${p + cw * 0.1}" y="${p + bh + ch * 0.55}" width="${cw * 0.3}" height="${ch * 0.14}" rx="3" fill="#f84924"/>
      <circle class="ripple" cx="${p + cw * 0.25}" cy="${p + bh + ch * 0.62}" r="0" fill="#f84924" opacity="0"/>
      <path class="cursor" d="M0 0 L0 13 L3.6 9.6 L6.2 15 L8.4 14 L5.8 8.8 L10.4 8.8 Z" fill="#190d08" stroke="#fff" stroke-width="1.1" transform="scale(${clamp(w / 200, 0.55, 1.1)})"/>`
  }

  // The extensions' screens. Each slides in from the right and fills the
  // screen, as an extension opens full screen in the app: beside the rail on
  // a desktop client, and over the whole screen on the phone. Its header carries a
  // lavender piece, the extension's mark. The part with the class "nw" is what
  // an agent adds when it calls the extension's tool.
  function extFrame(w, h, body) {
    // The content is drawn 100 units wide and needs about 88 units of height.
    // It is scaled to fit both ways and centred, while the ground and the
    // header run the full width of the screen beside the rail.
    const full = w < 100, x = full ? 0 : Math.max(11, w * 0.06), pw = w - x, top = full ? 16 : 0
    const u = Math.min(pw / 100, (h - top) / 88), cx = x + (pw - 100 * u) / 2, H = (h - top) / u
    return `<rect x="${x}" y="${top}" width="${pw}" height="${h - top}" fill="#f7f3ea"/><rect x="${x}" y="${top}" width="1.2" height="${h - top}" fill="#b18af8"/>
      <g transform="translate(${cx} ${top}) scale(${u})">${body(H)}</g>
      <rect x="${x}" y="${top}" width="${pw}" height="${14 * u}" fill="#ece5d6"/>
      <g transform="translate(${x} ${top}) scale(${u})">
        <g transform="translate(8 7) scale(.55)"><path d="M-6 -6 h4 a2.5 2.5 0 0 1 5 0 h3 v4 a2.5 2.5 0 0 1 0 5 v3 h-12 z" fill="url(#ar-gLav)"/></g>
        <rect x="15" y="5.8" width="30" height="2.6" rx="1.3" fill="#190d08" opacity=".55"/></g>`
  }
  const card = (x, y, c, r = 0) => `<g transform="translate(${x} ${y}) rotate(${r} 12 7.5)"><rect width="24" height="15" rx="1.5" fill="${c}"/><path d="M4 5 h15 M4 9.5 h10" stroke="#190d08" stroke-opacity=".35" stroke-width="1.3"/></g>`
  // A task board: three columns of cards. The agent adds a card.
  function boardPanel(w, h) {
    return extFrame(w, h, (H) => {
      let s = ''
      for (const cx of [4, 36, 68]) s += `<rect x="${cx}" y="17" width="28" height="${H - 21}" rx="2" fill="#ece5d6" opacity=".55"/><rect x="${cx + 3}" y="20" width="12" height="2.4" rx="1.2" fill="#190d08" opacity=".35"/>`
      s += card(6, 26, '#ffd666', -2) + card(6, 44, '#ff9eb5', 1) + card(38, 26, '#9ec5ff', 2) + card(70, 26, '#a8e6b0', -1) + card(70, 44, '#ffd666', 2)
      return s + `<g class="nw" data-c="50 51.5">${card(38, 44, '#ffb870', -2)}</g>`
    })
  }
  // A canvas: shapes on a grid of dots. The agent adds a shape and an arrow.
  function canvasPanel(w, h) {
    return extFrame(w, h, (H) => {
      let s = `<rect y="14" width="100" height="${H - 14}" fill="#fdfcf9"/>`
      for (let x = 6; x < 100; x += 8) for (let y = 20; y < H; y += 8) s += `<circle cx="${x}" cy="${y}" r=".7" fill="#190d08" opacity=".18"/>`
      s += `<g fill-opacity="1" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <rect x="10" y="24" width="26" height="16" rx="3" fill="#e3ebff" stroke="#2f5bd3"/>
        <circle cx="74" cy="32" r="9" fill="#ffe3df" stroke="#d23b2b"/>
        <path d="M37 32 H62 M58 29 L62 32 L58 35" fill="none" stroke="#190d08" stroke-opacity=".6"/></g>
        <g class="nw" data-c="50 58" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <path d="M23 41 Q23 60 41 60 M37 57 L41 60 L37 63" fill="none" stroke="#190d08" stroke-opacity=".6"/>
        <path d="M54 49 L65 60 L54 71 L43 60 Z" fill="#fff1c2" stroke="#c99a1a"/></g>`
      return s
    })
  }
  // A design section: frames of a screen side by side. The agent adds a frame.
  const designFrame = (x, img, btn) => `<g transform="translate(${x} 22)"><rect width="38" height="58" rx="2" fill="#fff" stroke="#190d08" stroke-opacity=".14"/>
    <rect width="38" height="7" rx="2" fill="#190d08" opacity=".85"/><rect x="4" y="11" width="30" height="16" rx="2" fill="${img}"/>
    <rect x="4" y="32" width="24" height="2.4" rx="1.2" fill="#190d08" opacity=".5"/><rect x="4" y="37" width="18" height="2" rx="1" fill="#190d08" opacity=".25"/>
    <rect x="4" y="46" width="16" height="7" rx="2" fill="${btn}"/></g>`
  function designPanel(w, h) {
    return extFrame(w, h, (H) => `<rect y="14" width="100" height="${H - 14}" fill="#efebe4"/>${designFrame(8, '#d8c4ff', '#f84924')}<g class="nw" data-c="73 51">${designFrame(54, '#bcd6ff', '#2f8a52')}</g>`)
  }
  // The icons that the extensions add to the rail of a desktop client.
  function railPanel(w, h) {
    const r = Math.max(11, w * 0.06)
    let s = ''
    for (let i = 0; i < 3; i++) s += `<rect class="row" x="${r * 0.3}" y="${r * 1.8 + (3 + i) * r * 0.9}" width="${r * 0.4}" height="${r * 0.4}" rx="1.5" fill="#b18af8" opacity="0"/>`
    return s
  }
  // The extension as it arrives on the server: its screen, in small, over the
  // piece that plugs in. The screen lifts off when the piece is in.
  function extCard(kind) {
    const marks = {
      board: `<rect x="-10" y="-79" width="6" height="4" rx="1" fill="#ffd666"/><rect x="-3" y="-79" width="6" height="4" rx="1" fill="#9ec5ff"/><rect x="4" y="-79" width="6" height="4" rx="1" fill="#a8e6b0"/><rect x="-10" y="-73" width="6" height="4" rx="1" fill="#ff9eb5"/><rect x="4" y="-73" width="6" height="4" rx="1" fill="#ffd666"/>`,
      canvas: `<rect x="-10" y="-78" width="8" height="6" rx="1.5" fill="none" stroke="#2f5bd3" stroke-width="1.2"/><circle cx="6" cy="-75" r="3.5" fill="none" stroke="#d23b2b" stroke-width="1.2"/><path d="M-6 -72 Q-6 -68 0 -68" fill="none" stroke="#190d08" stroke-opacity=".5"/>`,
      design: `<rect x="-10" y="-80" width="9" height="14" rx="1" fill="#fff" stroke="#190d08" stroke-opacity=".3" stroke-width=".8"/><rect x="-9" y="-77" width="7" height="4" fill="#d8c4ff"/><rect x="-9" y="-70" width="4" height="2" fill="#f84924"/><rect x="1" y="-80" width="9" height="14" rx="1" fill="#fff" stroke="#190d08" stroke-opacity=".3" stroke-width=".8"/><rect x="2" y="-77" width="7" height="4" fill="#bcd6ff"/><rect x="2" y="-70" width="4" height="2" fill="#2f8a52"/>`,
    }[kind]
    return `<path d="M0 -64 V-58" stroke="#b18af8" stroke-width="2" stroke-dasharray="2 2"/><rect x="-13" y="-82" width="26" height="18" rx="3" fill="#f7f3ea" stroke="#b18af8" stroke-width="1.4"/>${marks}`
  }

  // The list of machines that the desk computer shares, as it arrives on the
  // laptop. Each row lights up when its machine does.
  const MACHINES = ['Mac Studio', 'Linux server', 'Docker container', 'Cloudflare container']
  function listPanel(w, h) {
    const cw = w * 0.74, x = (w - cw) / 2, rh = 19, y = (h - (rh * 4 + 22)) / 2
    let s = `<rect x="${x}" y="${y}" width="${cw}" height="${rh * 4 + 22}" rx="7" fill="#1b1c22" stroke="#fff" stroke-opacity=".1"/>
      <rect x="${x + 10}" y="${y + 9}" width="${cw * 0.36}" height="3" rx="1.5" fill="#fff" opacity=".45"/>`
    MACHINES.forEach((m, i) => {
      const ry = y + 18 + i * rh
      s += `<g class="row" opacity=".25"><rect x="${x + 5}" y="${ry}" width="${cw - 10}" height="${rh - 3}" rx="4" fill="#fff" opacity=".05"/>
        <circle cx="${x + 14}" cy="${ry + rh / 2 - 1.5}" r="3" fill="#6bd49a"/>
        <text x="${x + 24}" y="${ry + rh / 2 + 1.6}" class="mono" font-size="7.8" fill="#e8e3da">${m}</text></g>`
    })
    return s
  }

  // The message that you send from the phone.
  function msgPanel(w, h) {
    return `<rect x="${w * 0.22}" y="${h - 46}" width="${w * 0.7}" height="20" rx="7" fill="#f84924"/>
      <rect x="${w * 0.28}" y="${h - 40}" width="${w * 0.5}" height="2.4" rx="1.2" fill="#fff" opacity=".9"/><rect x="${w * 0.28}" y="${h - 34}" width="${w * 0.32}" height="2.4" rx="1.2" fill="#fff" opacity=".7"/>`
  }

  const PANELS = { diff: diffPanel, wb: photoPanel, drv: drivePanel, board: boardPanel, canvas: canvasPanel, design: designPanel, rail: railPanel, list: listPanel, msg: msgPanel }

  // The story. Each beat is a function of its own time t, in seconds, that
  // returns the whole state of the drawing. Nothing here touches the page.
  const DEVS = ['laptop', 'desk', 'phone', 'browser', 'rack', 'ctrA', 'ctrB']
  const TOPS = { laptop: 165, desk: 226, phone: 172, browser: 212, rack: 190, ctrA: 71, ctrB: 71 }
  const CHIPS = { c0: 'desk', cR: 'rack', cA: 'ctrA', cB: 'ctrB' }
  const LINKS = ['lLD', 'lBD', 'lPD', 'lLR', 'lRA', 'lLB', 'lPR', 'lBR', 'lDD']
  const KEYS = { kL: 'laptop', kD: 'desk', kR: 'rack', kP: 'phone', kB: 'browser' }
  const SCREENS = ['laptop', 'desk', 'phone', 'browser']
  // The extensions, in the order that they plug in. Each has a screen on every
  // client, and each adds an icon to the rail of the clients that have one.
  const EXTS = ['board', 'canvas', 'design']
  const PANEL_ON = { diff: SCREENS, wb: SCREENS, drv: ['laptop', 'desk'], board: SCREENS, canvas: SCREENS, design: SCREENS, rail: ['laptop', 'desk', 'browser'], list: ['laptop'], msg: ['phone'] }

  // Where a server sits over its machine, in the machine's own units.
  const CHIP_AT = { desk: [206, -100], rack: [12, -236], ctrA: [6, -108], ctrB: [6, -108] }
  function chipPos(d, m) { const [dx, dy] = CHIP_AT[m]; return [d.x + dx * d.s, d.y + dy * d.s] }

  function base(L) {
    const S = {}
    for (const id of DEVS) S[id] = { x: L.pos[id][0], y: L.pos[id][1], s: L.s * (id.startsWith('ctr') ? 0.92 : 1), o: 0, lid: 1, scr: 1 }
    for (const c in CHIPS) { const [x, y] = chipPos(S[CHIPS[c]], CHIPS[c]); S[c] = { x, y, s: L.s * (c === 'cA' || c === 'cB' ? 0.62 : 1), o: 0, work: 1, lav: 0, ray: 1, big: 0 } }
    for (const l of LINKS) S[l] = { d: 0, o: 1, f: 0 }
    for (const k in KEYS) S[k] = { k: 0 }
    S.cdL = { o: 0, ok: 0 }; S.cdD = { o: 0, ok: 0 }
    S.rgL = { k: 0, o: 0 }; S.rgD = { k: 0, o: 0 }
    S.seat = { x: S.laptop.x, y: S.laptop.y - (TOPS.laptop + 34) * L.s, o: 0, fx: S.laptop.x, fy: S.laptop.y }
    for (const p in PANEL_ON) for (const sc of PANEL_ON[p]) S[p + '_' + sc] = { o: 0, big: 0, k: 0, cur: 0, n: 0 }
    S.doc = { o: 0 }
    S.rgA = { k: 0, o: 0 }; S.rgB = { k: 0, o: 0 }; S.wA = { o: 0 }; S.wB = { o: 0 }
    // The tool server on the desk's server, its three sockets, the three
    // extensions that drop into them, and an agent's call to one of them.
    S.ts = { o: 0 }
    EXTS.forEach((x, i) => { S['x' + i] = { o: 0, dy: -110, split: 0 }; S['sk' + i] = { hot: 0 } })
    S.call = { o: 0, u: 0, i: 0 }
    S.cam = { x: L.cam[0], y: L.cam[1], z: 1 }
    S.bloom = { k: 0, o: 0 }
    S.packets = []
    return S
  }

  // Helpers that the beats share.
  function appear(d, t, a, dur = 0.7) {
    const k = clamp((t - a) / dur)
    d.o = eo(k); d.y += 26 * d.s * (1 - eo(k)); d.s *= lerp(0.9, 1, back(k))
    return k
  }
  function chipsFollow(S, L) {
    for (const c in CHIPS) {
      const d = S[CHIPS[c]], [x, y] = chipPos(d, CHIPS[c])
      S[c].x = x; S[c].y = y
    }
  }
  function popChip(c, t, a) { const k = clamp((t - a) / 0.8); c.o = clamp(k * 2.5); c.s *= spring(k) }
  function shot(S, l, t, a, dur, rev, lav) { if (t >= a && t <= a + dur) S.packets.push({ l, u: eio((t - a) / dur), rev, lav }) }
  function stream(S, l, t, a, b, period, dur, rev, lav) {
    for (let s = a; s <= b; s += period) shot(S, l, t, s, dur, rev, lav)
  }
  function seatAt(S, L, id) { const d = S[id]; return [d.x, d.y - (TOPS[id] + 34) * d.s, d.x, d.y] }
  function seatMove(S, L, t, a, b, from, to) {
    const A = seatAt(S, L, from), B = seatAt(S, L, to), k = seg(t, a, b)
    S.seat.x = lerp(A[0], B[0], k); S.seat.y = lerp(A[1], B[1], k) - Math.sin(Math.PI * k) * 70 * L.s
    S.seat.fx = lerp(A[2], B[2], k); S.seat.fy = lerp(A[3], B[3], k)
  }
  function drawLink(S, l, t, a, b, o = 1, f = 1) { S[l].d = seg(t, a, b); S[l].o = o; S[l].f = f * seg(t, b - 0.1, b + 0.3) }
  function allOn(S) { for (const id of DEVS) S[id].o = 1; for (const c in CHIPS) S[c].o = 1 }

  // A server on each machine. Its agents run on it, each through its own
  // SDK or through ACP. Then the clients connect, and the agents carry on when
  // the laptop closes.
  function beat1(t, L) {
    const S = base(L)
    appear(S.desk, t, 0.1); appear(S.rack, t, 0.45)
    chipsFollow(S, L)
    popChip(S.c0, t, 0.45); popChip(S.cR, t, 0.8)
    const side = 1 - 0.5 * seg(t, 2.2, 2.9)
    S.rack.o *= side; S.cR.o *= side
    S.bloom.k = seg(t, 0.35, 2.4, eo); S.bloom.o = win(t, 0.35, 0.6, 1.0, 2.4, lin)
    // The agents come forward while the bubble says how they run.
    S.c0.big = win(t, 8.0, 8.7, 11.7, 12.4)
    appear(S.laptop, t, 12.2); appear(S.browser, t, 12.4); appear(S.phone, t, 12.6)
    S.laptop.lid = 1 - seg(t, 17.2, 18.0)
    drawLink(S, 'lLD', t, 12.8, 13.5); drawLink(S, 'lBD', t, 13.0, 13.7); drawLink(S, 'lPD', t, 13.2, 13.9)
    S.lLD.o = 1 - 0.8 * seg(t, 17.3, 18.0); S.lLD.f *= 1 - seg(t, 17.2, 17.7)
    stream(S, 'lLD', t, 13.6, 16.8, 0.8, 0.8, false); stream(S, 'lLD', t, 13.95, 16.8, 0.8, 0.8, true)
    stream(S, 'lBD', t, 13.8, 19.0, 1.1, 0.85, false); stream(S, 'lBD', t, 14.3, 19.0, 1.1, 0.85, true)
    stream(S, 'lPD', t, 14.0, 19.0, 1.0, 0.85, true); stream(S, 'lPD', t, 14.5, 19.0, 1.0, 0.85, false)
    return S
  }

  // Containers. A Docker container appears on the Linux server, and a
  // Cloudflare container appears in the cloud. Each gets a server of its own,
  // and its agents work inside its walls. The phone reaches the Docker
  // container only through the machine that runs it. The laptop reaches the
  // Cloudflare container directly, as it would any machine.
  function beatC(t, L) {
    const S = base(L)
    allOn(S)
    for (const id of ['desk', 'browser', 'c0']) S[id].o = 0.3
    S.ctrA.o = 0; S.ctrB.o = 0
    appear(S.ctrA, t, 0.9); appear(S.ctrB, t, 1.4)
    chipsFollow(S, L)
    S.cA.o = 0; S.cB.o = 0
    popChip(S.cA, t, 1.9); popChip(S.cB, t, 2.3)
    // The Docker container hangs off the server of the machine that runs it.
    drawLink(S, 'lRA', t, 1.2, 1.8, 1, 0.5)
    // A server starts inside each one, then its agents start work.
    for (const [r, a] of [['rgA', 1.9], ['rgB', 2.3]]) if (t > a) { S[r].k = seg(t, a, a + 0.9, eo); S[r].o = 1 - seg(t, a, a + 0.9, lin) }
    S.cA.work = seg(t, 2.6, 3.2); S.cB.work = seg(t, 3.0, 3.6)
    S.cA.lav = seg(t, 2.8, 3.4); S.cB.lav = seg(t, 3.2, 3.8)
    S.wA.o = seg(t, 2.9, 3.5); S.wB.o = seg(t, 3.3, 3.9)
    // The phone goes through the Linux server, and the reply comes back the
    // same way.
    drawLink(S, 'lPR', t, 4.4, 5.1)
    shot(S, 'lPR', t, 5.2, 0.7, false); shot(S, 'lRA', t, 5.85, 0.45, false)
    shot(S, 'lRA', t, 6.45, 0.45, true); shot(S, 'lPR', t, 6.85, 0.7, true)
    S.diff_phone.o = seg(t, 7.4, 7.8); S.diff_phone.big = 1
    // The laptop goes straight to the container in the cloud.
    drawLink(S, 'lLB', t, 4.8, 5.5)
    shot(S, 'lLB', t, 5.6, 0.7, false); shot(S, 'lLB', t, 6.6, 0.7, true)
    S.diff_laptop.o = seg(t, 7.2, 7.6); S.diff_laptop.big = 1
    return S
  }

  // Pair once. The desk shares its list of machines, they light up, and the
  // laptop then reaches each one straight. A Docker container is reached
  // through the machine that runs it, and a Cloudflare container directly.
  // Each device keeps its own key.
  function beat2(t, L) {
    const S = base(L)
    allOn(S)
    const back = seg(t, 4.4, 5.3)
    const mx = (S.laptop.x + S.desk.x) / 2, my = (S.laptop.y + S.desk.y) / 2 - 70 * L.s
    S.cam = { x: lerp(lerp(L.cam[0], mx, 0.4), L.cam[0], back), y: lerp(lerp(L.cam[1], my, 0.3), L.cam[1], back), z: lerp(L === LAYOUTS.w ? 1.08 : 1.06, 1, back) }
    // The other machines wait in the dark until the list names them.
    const lit = { rack: 3.5, ctrA: 3.95, ctrB: 4.4 }
    for (const id in lit) { const k = seg(t, lit[id], lit[id] + 0.5, eo); S[id].o = lerp(0.16, 1, k); S[id].s *= lerp(0.96, 1, back_(k)) }
    chipsFollow(S, L)
    S.cR.o = S.rack.o; S.cA.o = S.ctrA.o; S.cB.o = S.ctrB.o
    for (const c of ['cR', 'cA', 'cB']) { const k = seg(t, lit[CHIPS[c]] + 0.1, lit[CHIPS[c]] + 0.9, lin); S[c].s *= lerp(0.3, 1, spring(k)) }
    for (const id of ['phone', 'browser']) S[id].o = lerp(0.2, 1, seg(t, 7.0, 7.6))
    // The code, on both screens, then the link that snaps on.
    for (const c of ['cdL', 'cdD']) { S[c].o = win(t, 0.7, 1.1, 2.9, 3.3); S[c].ok = seg(t, 1.6, 2.0, lin) }
    S.lLD.d = spring(seg(t, 2.0, 2.6, lin)); S.lLD.f = seg(t, 2.3, 2.7)
    for (const r of ['rgL', 'rgD']) if (t > 2.0) { S[r].k = seg(t, 2.0, 2.9, eo); S[r].o = 1 - seg(t, 2.0, 2.9, lin) }
    // The list arrives row by row, each row carried by a pulse from the desk.
    S.list_laptop.o = win(t, 2.6, 3.0, 5.0, 5.5)
    S.list_laptop.n = clamp((t - 3.05) / 0.45 + 1, 0, 4)
    for (let i = 0; i < 4; i++) shot(S, 'lLD', t, 2.7 + i * 0.45, 0.4, true)
    // Then the laptop connects straight to each machine.
    drawLink(S, 'lLR', t, 6.2, 6.9)
    drawLink(S, 'lRA', t, 6.75, 7.15); drawLink(S, 'lLB', t, 6.5, 7.2)
    shot(S, 'lLR', t, 6.9, 0.7, false); shot(S, 'lRA', t, 7.6, 0.4, false)
    shot(S, 'lLB', t, 7.3, 0.7, false)
    drawLink(S, 'lPD', t, 7.3, 7.9, 1, 0.6); drawLink(S, 'lBD', t, 7.4, 8.0, 1, 0.6)
    drawLink(S, 'lPR', t, 7.55, 8.2, 1, 0.6); drawLink(S, 'lBR', t, 7.65, 8.3, 1, 0.6)
    stream(S, 'lPR', t, 8.3, 13.6, 1.1, 0.9, false); stream(S, 'lBD', t, 8.6, 13.6, 1.2, 0.8, false)
    stream(S, 'lLR', t, 8.9, 13.6, 1.0, 0.8, true)
    // Each device shows the key that it keeps.
    let i = 0
    for (const k in KEYS) { S[k].k = seg(t, 9.8 + i * 0.14, 10.6 + i * 0.14, lin); i++ }
    return S
  }
  const back_ = back

  // The seat. What an agent shows is drawn by every client with the chat
  // open, and comes to the front where you sent your last message. When an
  // agent acts on a client, such as driving a real browser, it does so on the
  // desktop client where you sit, or on the server's own machine.
  function beat3(t, L) {
    const S = base(L)
    allOn(S)
    for (const id of ['rack', 'ctrA', 'ctrB', 'cR', 'cA', 'cB']) S[id].o = 0.28
    for (const l of ['lLD', 'lBD', 'lPD']) Object.assign(S[l], { d: 1, o: 0.5, f: 0.3 })
    S.doc.o = win(t, 0.5, 0.9, 12.2, 12.6)
    // Where you sit.
    if (t < 3.0) [S.seat.x, S.seat.y, S.seat.fx, S.seat.fy] = seatAt(S, L, 'laptop')
    else if (t < 7.9) seatMove(S, L, t, 3.0, 4.3, 'laptop', 'phone')
    else seatMove(S, L, t, 7.9, 9.0, 'phone', 'laptop')
    S.seat.o = seg(t, 0.15, 0.6) * (1 - seg(t, 11.0, 11.5))
    // A diff, while you are at the laptop.
    const out = [['lLD', 'laptop'], ['lPD', 'phone'], ['lBD', 'browser']]
    out.forEach(([l], i) => shot(S, l, t, 0.9 + i * 0.08, 0.55, true))
    for (const sc of SCREENS) { S['diff_' + sc].o = win(t, 1.4, 1.8, 5.9, 6.3); S['diff_' + sc].big = sc === 'laptop' ? 1 : 0 }
    // You move to the phone and send a message from there.
    S.msg_phone.o = win(t, 4.45, 4.8, 7.8, 8.2)
    shot(S, 'lPD', t, 4.8, 0.7, false)
    out.forEach(([l], i) => shot(S, l, t, 5.6 + i * 0.08, 0.55, true))
    for (const sc of SCREENS) { S['wb_' + sc].o = win(t, 6.1, 6.5, 7.8, 8.2); S['wb_' + sc].big = sc === 'phone' ? 1 : 0 }
    // The agent needs a real browser. You are at the laptop, so it opens there.
    shot(S, 'lLD', t, 9.05, 0.55, true)
    S.drv_laptop.o = win(t, 9.5, 9.9, 11.2, 11.6); S.drv_laptop.big = 1; S.drv_laptop.cur = seg(t, 9.9, 11.0, lin)
    S.laptop.lid = 1 - seg(t, 11.4, 12.1)
    S.lLD.o = 0.5 - 0.35 * seg(t, 11.4, 12)
    // Nobody is there now, so the next one opens on the desk itself.
    Object.assign(S.lDD, { d: seg(t, 11.9, 12.3), o: 1, f: seg(t, 12.2, 12.5) })
    shot(S, 'lDD', t, 12.15, 0.45, false)
    S.drv_desk.o = seg(t, 12.55, 12.95); S.drv_desk.big = 1; S.drv_desk.cur = seg(t, 12.95, 14.0, lin)
    const half = seg(t, 7.6, 8.6)
    S.cam = { x: L.cam[0], y: lerp(L.cam[1] + 40 * L.s, L.cam[1], half), z: lerp(1.04, 1, half) }
    return S
  }

  // Extensions, the finale. The BuildDog MCP rises out of the desk's server.
  // An extension arrives in two halves: one plugs into a socket of the MCP,
  // and the other, a screen, goes out to every client. An agent then calls
  // the new tool, and every screen changes. Two more extensions plug in the
  // same way.
  const PLUG = [4.4, 14.0, 18.2] // when each extension starts to drop
  const CALL = [10.0, 16.6, 21.0] // when an agent calls its tool
  const OUT = [['lLD', true], ['lBD', true], ['lPD', true], ['lDD', false]]
  function beat4(t, L) {
    const S = base(L)
    allOn(S)
    for (const id of ['rack', 'ctrA', 'ctrB', 'cR', 'cA', 'cB']) S[id].o = 0.28
    for (const l of ['lLD', 'lBD', 'lPD', 'lDD']) Object.assign(S[l], { d: 1, o: 0.5, f: 0.3 })
    ;[S.seat.x, S.seat.y, S.seat.fx, S.seat.fy] = seatAt(S, L, 'laptop')
    S.seat.o = seg(t, 0.6, 1.1)
    S.ts.o = seg(t, 0.3, 0.9)
    let lav = 0
    EXTS.forEach((ext, i) => {
      const a = PLUG[i], x = S['x' + i]
      // It drops onto its socket, then the screen half lifts off and leaves.
      x.o = seg(t, a, a + 0.3); x.dy = lerp(-110, 0, spring(seg(t, a, a + 1.1, lin)))
      x.split = seg(t, a + 1.1, a + 1.6)
      lav = Math.max(lav, win(t, a + 0.9, a + 1.2, a + 2.4, a + 3.0))
      OUT.forEach(([l, rev], j) => shot(S, l, t, a + 1.3 + j * 0.08, 0.6, rev, true))
      SCREENS.forEach((sc, j) => {
        const k = seg(t, a + 1.9 + j * 0.12, a + 2.7 + j * 0.12, back)
        S[ext + '_' + sc].k = k; S[ext + '_' + sc].o = clamp(k * 3)
      })
      for (const sc of PANEL_ON.rail) S['rail_' + sc].n = Math.max(S['rail_' + sc].n, i + seg(t, a + 2.0, a + 2.5, lin))
      // An agent calls the extension's tool, the socket lights, and the
      // change goes out to every screen.
      const c = CALL[i]
      if (t >= c - 0.1 && t <= c + 0.8) { S.call.i = i; S.call.u = seg(t, c, c + 0.6); S.call.o = win(t, c - 0.1, c + 0.1, c + 0.55, c + 0.75, lin) }
      S['sk' + i].hot = Math.max(seg(t, a + 0.9, a + 1.2) * (1 - seg(t, a + 1.6, a + 2.4)), win(t, c + 0.55, c + 0.75, c + 1.3, c + 1.9))
      OUT.forEach(([l, rev], j) => shot(S, l, t, c + 0.8 + j * 0.08, 0.6, rev, true))
      SCREENS.forEach((sc, j) => { S[ext + '_' + sc].n = seg(t, c + 1.4 + j * 0.06, c + 2.1 + j * 0.06, lin) })
    })
    for (const sc of PANEL_ON.rail) S['rail_' + sc].o = 1
    S.c0.lav = lav
    return S
  }

  // With reduced motion the finale stands as a still of everything, so that
  // nothing in it is dimmed.
  function finaleStill(t, L) {
    const S = beat4(t, L)
    allOn(S)
    for (const l of ['lLD', 'lBD', 'lPD', 'lDD']) S[l].o = 1
    return S
  }

  // What BuildDog says in each beat: when each bubble starts, what it says,
  // and the thing that it is about. A bubble stays up long enough to read: 2.5
  // seconds, and a quarter of a second for each word over ten, with its fade
  // in and out on top.
  const span = (text) => 0.45 + 2.5 + 0.25 * Math.max(0, text.split(/\s+/).length - 10) + 0.35
  const BEATS = [
    { f: beat1, dur: 19.4, lines: [
      [0.8, 'Each machine that you own runs a BuildDog server, and your agents work there.', 'c0'],
      [8.0, 'Claude Code, Codex and other agents run side by side.', 'c0'],
      [13.0, 'Use them from the desktop app, a browser tab or your phone.', 'browser'],
    ] },
    { f: beatC, dur: 11.2, lines: [
      [2.9, 'A container gets a server of its own, so its agents work inside it.', 'ctrA'],
      [7.2, 'Reach every machine and container from any device.', 'phone'],
    ] },
    { f: beat2, dur: 14.0, lines: [
      [1.0, 'Pair a device once, and it finds every other machine that you own.', 'laptop'],
      [6.1, 'It talks to each machine directly, with nothing in between.', 'rack'],
      [9.7, 'It connects on your Tailscale network or over SSH.', 'laptop'],
    ] },
    { f: beat3, dur: 14.8, lines: [
      [1.0, 'Whichever device you are on stays in sync as the work happens.', 'c0'],
      [9.8, 'An agent can show you things, and act, on the device where you sit.', 'laptop'],
    ] },
    { f: beat4, dur: 23.8, lines: [
      [0.5, 'Extensions shape BuildDog to the way that you work.', 'c0'],
      [4.6, 'An extension plugs into the server, and it opens full screen on every device.', 'c0'],
      [10.0, 'When an agent uses an extension, every device shows the change.', 'browser'],
      [14.2, 'An extension can send its screen as data, and every device draws it with BuildDog’s own components.', 'browser'],
    ] },
  ]
  // The bubble that is up at time t of a beat, if any, and how far it is in.
  function lineAt(b, t) {
    const lines = BEATS[b].lines
    for (let i = 0; i < lines.length; i++) {
      const [a, text, on] = lines[i], e = a + span(text)
      if (t >= a && t <= e) return { key: b + ':' + i, a, e, text, on, o: win(t, a, a + 0.45, e - 0.35, e, lin) }
    }
    return null
  }

  // The paths of the links in the wide layout, as route() chose them. After
  // a device moves, delete the layout here, and route() chooses again. The
  // tall layout has no entry, because its plain curves are quick to choose.
  const ROUTES = {"w":{"lDD":{"a":{"chip":true},"b":{"port":[146,-100]},"da":[-30,0],"db":[30,0],"hits":0,"cross":0},"lLD":{"a":{"port":[131,-80]},"b":{"chip":true},"da":[44.3,0],"db":[-101.9,101.9],"hits":1,"cross":0,"v":[360,440],"v1":[321.3,440],"v2":[486.1,440]},"lBD":{"a":{"port":[80,-214]},"b":{"chip":true},"da":[0,-56.9],"db":[35.6,35.6],"hits":0,"cross":0,"v":[760,320],"v1":[761.1,369.8],"v2":[759,275.9]},"lPD":{"a":{"port":[-39,-110]},"b":{"chip":true},"da":[-44.7,0],"db":[87.9,-87.9],"hits":0,"cross":0,"v":[800,520],"v1":[800,559.1],"v2":[800,411.2]},"lLB":{"a":{"port":[90,-168]},"b":{"chip":true},"da":[0,-115.8],"db":[115.8,0],"hits":0,"cross":0},"lLR":{"a":{"port":[-90,-168]},"b":{"chip":true},"da":[0,-63.5],"db":[-350.3,0],"hits":0,"cross":0,"v":[40,320],"v1":[40,375.6],"v2":[40,13.5]},"lRA":{"a":{"chip":true},"b":{"chip":true},"da":[103.7,0],"db":[0,-103.7],"hits":0,"cross":0},"lPR":{"a":{"port":[39,-110]},"b":{"chip":true},"da":[211.7,0],"db":[149.7,-149.7],"hits":0,"cross":0},"lBR":{"a":{"port":[118,-140]},"b":{"chip":true},"da":[156.9,0],"db":[-25.6,25.6],"hits":0,"cross":1,"v":[800,120],"v1":[745,245.8],"v2":[812.7,90.9]}}}

  // Building the drawing for a layout, and drawing a state into it.
  let L, R // the layout, and the references into the drawing

  function build(mode) {
    L = LAYOUTS[mode]
    seed = 7; clipN = 0
    svgEl.innerHTML = ''
    svgEl.setAttribute('viewBox', `0 0 ${L.vb[0]} ${L.vb[1]}`)
    stage.style.setProperty('--ar', `${L.vb[0]} / ${L.vb[1]}`)
    defs()
    R = { dev: {}, chip: {}, link: {}, key: {}, lab: {}, pan: {}, pk: [], phase: {} }
    const world = R.world = grp(svgEl)
    floor(grp(world), L)
    R.spot = mk('ellipse', { fill: 'url(#ar-gSpot)' }, world)
    R.bloom = mk('ellipse', { fill: 'url(#ar-gSpot)', stroke: '#ff6b32', 'stroke-width': 1.4, 'stroke-opacity': 0.55, opacity: 0 }, world)
    const wallL = grp(world), linkL = grp(world), pkL = grp(world), devL = grp(world), labL = grp(world), chipL = grp(world), topL = grp(world)
    // Devices, back to front, so nearer things cover farther ones.
    const order = [...DEVS].sort((a, b) => L.pos[a][1] - L.pos[b][1])
    for (const id of order) {
      const g = grp(devL)
      const kind = id.startsWith('ctr') ? 'ctr' : id
      const d = BUILD[kind](g, id === 'ctrB'); d.g = g; R.dev[id] = d
      R.lab[id] = mk('text', { 'text-anchor': 'middle', 'font-size': L.label, 'font-weight': 600, fill: 'var(--label)', style: 'fill:var(--label);letter-spacing:-0.01em' }, labL)
      R.lab[id].textContent = NAMES[id]
      if (d.scr) for (const p in PANEL_ON) if (PANEL_ON[p].includes(id)) {
        const pg = grp(d.scr.panels, PANELS[p](d.scr.w, d.scr.h))
        const nw = pg.querySelector('.nw')
        R.pan[p + '_' + id] = { g: pg, w: d.scr.w, h: d.scr.h, rows: [...pg.querySelectorAll('.row')], nw, nc: nw && nw.dataset.c.split(' ').map(Number), cursor: pg.querySelector('.cursor'), typed: pg.querySelector('.typed'), ripple: pg.querySelector('.ripple') }
      }
    }
    for (const l of LINKS) {
      const g = grp(linkL)
      R.link[l] = { g, base: mk('path', { fill: 'none', stroke: 'var(--line)', style: 'stroke:var(--line)', 'stroke-width': 1.6, 'stroke-linecap': 'round', pathLength: 1 }, g), glow: mk('path', { fill: 'none', stroke: '#f84924', 'stroke-width': 7, 'stroke-linecap': 'round', opacity: 0 }, g), flow: mk('path', { fill: 'none', stroke: '#ff8a4c', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-dasharray': '2 12', opacity: 0 }, g) }
    }
    for (const c in CHIPS) R.chip[c] = makeChip(chipL, { c0: 58, cR: 44, cA: 54, cB: 54 }[c])
    R.doc = grp(chipL, `<rect x="-11" y="-14" width="22" height="28" rx="3" fill="#fff"/><rect x="-11" y="-14" width="22" height="28" rx="3" fill="none" stroke="#000" stroke-opacity=".12"/><rect x="-7" y="-9" width="12" height="2.2" rx="1" fill="#190d08" opacity=".7"/><rect x="-7" y="-3" width="14" height="2.2" rx="1" fill="#2f8a52"/><rect x="-7" y="2" width="10" height="2.2" rx="1" fill="#d2483a"/><rect x="-7" y="7" width="13" height="2.2" rx="1" fill="#2f8a52"/>`)
    // The BuildDog MCP, a strip of sockets on top of the desk's server, and
    // the extensions that plug into it. Each extension is a piece for the
    // server with its screen above it.
    // It is drawn a little larger than the server, so that the pieces read.
    const mcp = grp(R.chip.c0.g, '', { transform: `translate(0 -27) scale(${MCPK()}) translate(0 27)` })
    R.ts = grp(mcp)
    grp(R.ts, `<rect x="-5" y="-36" width="10" height="10" fill="#16110f"/>
      <rect x="-40" y="-47" width="80" height="16" rx="5" fill="url(#ar-gChipEdge)"/><rect x="-40" y="-51" width="80" height="16" rx="5" fill="url(#ar-gChip)"/>
      <rect x="-39.4" y="-50.4" width="78.8" height="14.8" rx="4.4" fill="none" stroke="#fff" stroke-opacity=".16"/>
      ${SOCK.map((x) => `<rect x="${x - 9}" y="-47" width="18" height="7" rx="2.5" fill="#050403" stroke="#fff" stroke-opacity=".1"/>`).join('')}`)
    R.hot = SOCK.map((x) => mk('circle', { cx: x, cy: -48, r: 22, fill: 'url(#ar-gHaloL)', opacity: 0 }, R.ts))
    R.xs = EXTS.map((ext, i) => {
      const g = grp(mcp)
      const scr = grp(g, extCard(ext))
      const pc = grp(g)
      grp(pc, `<g transform="translate(0 -50.7) scale(.62)"><path d="M-14 -12 h8 a5 5 0 0 1 10 0 h8 v8 a5 5 0 0 1 0 10 v8 h-26 z" fill="url(#ar-gLav)" stroke="#fff" stroke-opacity=".6" stroke-width="1.4"/></g>`)
      return { g, scr, pc }
    })
    R.callT = mk('path', { fill: 'none', stroke: '#f84924', 'stroke-width': 3.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, R.chip.c0.g)
    R.call = grp(R.chip.c0.g, `<circle r="12" fill="url(#ar-gPk)"/><circle r="3" fill="#fff6ea"/>`)
    R.wall = { wA: mk('rect', WALL, wallL), wB: mk('rect', WALL, wallL) }
    for (let i = 0; i < 26; i++) {
      const g = grp(pkL, '', { opacity: 0 })
      R.pk.push({ g, t1: mk('path', { fill: 'none', 'stroke-width': 1.6, 'stroke-linecap': 'round', opacity: 0.3 }, g), t2: mk('path', { fill: 'none', 'stroke-width': 2.8, 'stroke-linecap': 'round', opacity: 0.65 }, g), glow: mk('circle', { r: 12 }, g), core: mk('circle', { r: 2.6, fill: '#fff6ea' }, g) })
    }
    for (const k in KEYS) R.key[k] = grp(topL, keyHTML)
    R.code = {}
    for (const c of ['cdL', 'cdD']) R.code[c] = grp(topL, `<rect x="-54" y="-16" width="108" height="32" rx="16" fill="#fff"/><rect x="-54" y="-16" width="108" height="32" rx="16" fill="none" stroke="#000" stroke-opacity=".1"/>
      <text x="-12" y="5.2" text-anchor="middle" class="mono" font-size="15" fill="#190d08" letter-spacing="1">482 913</text>
      <g class="ok" transform="translate(38 0)"><circle r="9" fill="#2f8a52"/><path d="M-4 0 L-1 3 L4.5 -3" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></g>`)
    R.ring = {}
    for (const rg in RINGS) R.ring[rg] = mk('circle', { fill: 'none', stroke: '#f84924', 'stroke-width': 2.5 }, topL)
    R.seat = grp(topL, seatHTML)
    route()
  }

  const NAMES = { laptop: 'MacBook Pro', desk: 'Mac Studio', phone: 'Android phone', browser: 'Chrome', rack: 'Linux server', ctrA: 'Docker container', ctrB: 'Cloudflare container' }
  const SOCK = [-24, 0, 24]
  // The MCP is drawn a little larger than the server so that the pieces read,
  // but less so on a phone, where it would touch the monitor.
  const MCPK = () => (L === LAYOUTS.n ? 1.1 : 1.3)
  const RINGS = { rgL: 'laptop', rgD: 'c0', rgA: 'cA', rgB: 'cB' }
  const WALL = { rx: 14, fill: '#b18af8', 'fill-opacity': 0.08, stroke: '#b18af8', 'stroke-opacity': 0.8, 'stroke-width': 1.5, 'stroke-dasharray': '6 5', opacity: 0 }

  // The space that each thing takes, as rectangles in its own units. Bubbles
  // keep off these, and links go round them.
  const BOXES = {
    laptop: [[-131, -168, 131, 6]],
    desk: [[-146, -228, 146, -40], [-66, -46, 66, 4], [150, -42, 262, 2]],
    phone: [[-39, -174, 39, -20]],
    browser: [[-118, -214, 118, -62]],
    rack: [[-62, -192, 86, 2]],
    ctrA: [[-34, -73, 46, 2]],
    ctrB: [[-52, -73, 76, 10]],
    chip: [[-52, -30, 52, 28]],
  }
  function rectsOf(S, id) {
    const d = S[id], bs = CHIPS[id] ? BOXES.chip.map(([a, b, c, e]) => [a * (1 + 0.5 * d.big), b, c * (1 + 0.5 * d.big), e * (1 + 0.3 * d.big)]) : BOXES[id]
    return bs.map(([a, b, c, e]) => [d.x + a * d.s, d.y + b * d.s, d.x + c * d.s, d.y + e * d.s])
  }
  function labelRect(S, id) {
    const d = S[id], el = R.lab[id], w = Math.max(el.getComputedTextLength ? el.getComputedTextLength() : 0, NAMES[id].length * L.label * 0.56)
    const y = d.y + 22 * d.s + L.label * 0.9
    return [d.x - w / 2 - 4, y - L.label, d.x + w / 2 + 4, y + 4]
  }
  // Everything that is lit in a state: devices, servers, their labels, and
  // the small things that float over them. Each comes with a weight, for how
  // much worse it is to cover it: a label or a server is worse than the edge
  // of a screen.
  function litRects(S, lit = 0.5) {
    const out = []
    for (const id of DEVS) if (S[id].o > lit) { out.push(...rectsOf(S, id)); out.push([...labelRect(S, id), 4]) }
    for (const c in CHIPS) if (S[c].o > lit) out.push(...rectsOf(S, c).map((r) => [...r, 3]))
    const c0 = S.c0, k = MCPK()
    if (S.ts.o > 0.3) out.push([c0.x - 56 * k * c0.s, c0.y - (27 + 75 * k) * c0.s, c0.x + 56 * k * c0.s, c0.y - 27 * c0.s])
    const r = 18 * Math.max(0.78, L.s * 1.1)
    if (S.seat.o > lit) out.push([S.seat.x - r, S.seat.y - r, S.seat.x + r, S.seat.y + r])
    for (const c of ['cdL', 'cdD']) if (S[c].o > lit) { const id = c === 'cdL' ? 'laptop' : 'desk', d = S[id], y = d.y - (TOPS[id] + 30) * d.s, w = 60 * Math.max(0.8, L.s * 1.2); out.push([d.x - w, y - w / 3, d.x + w, y + w / 3]) }
    return out
  }

  // The point where links join a thing.
  function anchor(S, id, T) {
    if (CHIPS[id]) return [S[id].x, S[id].y + 4 * S[id].s]
    const d = S[id], a = R.dev[id].link, b = bob(id, T) * d.s
    return [d.x + a[0] * d.s, d.y + a[1] * d.s + b]
  }
  const bob = (id, T) => (id === 'phone' ? Math.sin(T * 1.25) * 4 : id === 'browser' ? Math.sin(T * 1.05 + 1.3) * 5 : 0)
  const ENDS = { lLD: ['laptop', 'c0'], lBD: ['browser', 'c0'], lPD: ['phone', 'c0'], lLR: ['laptop', 'cR'], lRA: ['cR', 'cA'], lLB: ['laptop', 'cB'], lPR: ['phone', 'cR'], lBR: ['browser', 'cR'], lDD: ['c0', 'desk'] }

  // Where a link may leave a device, in the device's own units, and the way
  // that it heads out from there.
  const PORTS = {
    laptop: [[0, -168, 0, -1], [-90, -168, 0, -1], [90, -168, 0, -1], [-131, -80, -1, 0], [131, -80, 1, 0]],
    desk: [[0, -228, 0, -1], [100, -228, 0, -1], [-100, -228, 0, -1], [-146, -140, -1, 0], [146, -150, 1, 0], [146, -100, 1, 0]],
    phone: [[0, -174, 0, -1], [-39, -110, -1, 0], [39, -110, 1, 0]],
    browser: [[0, -214, 0, -1], [-80, -214, 0, -1], [80, -214, 0, -1], [-118, -140, -1, 0], [118, -140, 1, 0]],
  }
  const DIRS8 = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)])
  const cubic = (A, B, C, D, u) => { const v = 1 - u; return [v * v * v * A[0] + 3 * v * v * u * B[0] + 3 * v * u * u * C[0] + u * u * u * D[0], v * v * v * A[1] + 3 * v * v * u * B[1] + 3 * v * u * u * C[1] + u * u * u * D[1]] }
  const crosses = (p, q, r, s) => {
    const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    return d(p, q, r) * d(p, q, s) < 0 && d(r, s, p) * d(r, s, q) < 0
  }

  // Choose a path for each link, once for each layout. A path leaves through a
  // port of each end, and may bend once through a waypoint. The one that is
  // kept stays clear of every device, server and label, crosses the fewest
  // other links, keeps its distance from them, and is short. The search is
  // slow, so its result is kept in ROUTES and the page uses that. When a
  // layout is missing from ROUTES, the search runs as the page loads and
  // prints what it chose, to be saved in ROUTES.
  // In the tall layout the devices stand close together, and a bend would
  // send a link the long way round. There each link is a plain curve with
  // no waypoint, which leaves each end heading toward the other, and the
  // search is quick enough to run as the page loads.
  function route() {
    const mode = L === LAYOUTS.n ? 'n' : 'w', plain = mode === 'n'
    if (ROUTES[mode]) { R.route = ROUTES[mode]; return }
    const S = base(L)
    allOn(S)
    const [W, H] = L.vb, k = mode === 'n' ? 0.6 : 1
    const pad = (r, p) => [r[0] - p, r[1] - p, r[2] + p, r[3] + p]
    const obs = []
    for (const id of DEVS) { rectsOf(S, id).forEach((r) => obs.push({ id, r: pad(r, 8 * k) })); obs.push({ id: 'lab', r: pad(labelRect(S, id), 3) }) }
    for (const c in CHIPS) rectsOf(S, c).forEach((r) => obs.push({ id: c, r: pad(r, 4 * k) }))
    const c0 = S.c0, m = MCPK()
    obs.push({ id: 'mcp', r: [c0.x - 60 * m * c0.s, c0.y - (27 + 80 * m) * c0.s, c0.x + 60 * m * c0.s, c0.y - 27 * c0.s] })
    // The seat badge over the laptop, and the code over the laptop and desk.
    const sy = S.laptop.y - (TOPS.laptop + 34) * S.laptop.s
    obs.push({ id: 'seat', r: [S.laptop.x - 22 * k, sy - 22 * k, S.laptop.x + 22 * k, sy + 22 * k] })
    const ends = (id) => CHIPS[id]
      ? DIRS8.map((dir) => ({ chip: true, p: [S[id].x, S[id].y + 4 * S[id].s], dir }))
      : PORTS[id].map(([x, y, dx, dy]) => ({ port: [x, y], p: [S[id].x + x * S[id].s, S[id].y + y * S[id].s], dir: [dx, dy] }))
    const N = 20
    const sample = (c) => {
      const pts = []
      if (!c.v) for (let i = 0; i <= N * 2; i++) pts.push(cubic(c.A, c.B, c.C, c.D, i / (N * 2)))
      else {
        for (let i = 0; i <= N; i++) pts.push(cubic(c.A, c.B, c.v1, c.v, i / N))
        for (let i = 1; i <= N; i++) pts.push(cubic(c.v, c.v2, c.C, c.D, i / N))
      }
      return pts
    }
    const hitCost = (pts, a, b, A, D) => {
      let hits = 0
      for (let i = 1; i < pts.length - 1; i++) {
        const [x, y] = pts[i]
        if (x < 8 || x > W - 8 || y < 8 || y > H - 8) { hits++; continue }
        for (const o of obs) {
          if (o.id === a || o.id === b) {
            const near = Math.min(Math.hypot(x - A[0], y - A[1]), Math.hypot(x - D[0], y - D[1]))
            if (CHIPS[o.id] || near < 26 * k) continue
          }
          if (x > o.r[0] && x < o.r[2] && y > o.r[1] && y < o.r[3]) { hits++; break }
        }
      }
      let len = 0
      for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
      return { hits, len }
    }
    const step = 40 * k, vias = [null]
    if (!plain) for (let x = step; x < W; x += step) for (let y = step; y < H; y += step) vias.push([x, y])
    const done = {}
    const pick = (l) => {
      const [a, b] = ENDS[l], pool = []
      for (const ea of ends(a)) for (const eb of ends(b)) {
        const A = ea.p, D = eb.p, direct = Math.hypot(D[0] - A[0], D[1] - A[1])
        if (plain && (ea.dir[0] * (D[0] - A[0]) + ea.dir[1] * (D[1] - A[1]) < 0.2 * direct || eb.dir[0] * (A[0] - D[0]) + eb.dir[1] * (A[1] - D[1]) < 0.2 * direct)) continue
        for (const v of vias) {
          if (v && Math.hypot(v[0] - A[0], v[1] - A[1]) + Math.hypot(D[0] - v[0], D[1] - v[1]) > direct * 1.9 + 60 * k) continue
          const span1 = v ? Math.hypot(v[0] - A[0], v[1] - A[1]) : direct, span2 = v ? Math.hypot(D[0] - v[0], D[1] - v[1]) : direct
          for (const f of v ? [0.4] : [0.25, 0.45]) {
            const la = Math.max(30 * k, f * span1), lb = Math.max(30 * k, f * span2)
            const c = { A, D, B: [A[0] + ea.dir[0] * la, A[1] + ea.dir[1] * la], C: [D[0] + eb.dir[0] * lb, D[1] + eb.dir[1] * lb] }
            // At the waypoint the path heads along the line between its ends,
            // or straight across, or straight up or down.
            const tx = D[0] - A[0], ty = D[1] - A[1], tl = Math.hypot(tx, ty) || 1
            for (const [ux, uy] of v ? [[tx / tl, ty / tl], [Math.sign(tx) || 1, 0], [0, Math.sign(ty) || 1]] : [[0, 0]]) {
              const cc = { ...c }
              if (v) { cc.v = v; cc.v1 = [v[0] - ux * 0.35 * span1, v[1] - uy * 0.35 * span1]; cc.v2 = [v[0] + ux * 0.35 * span2, v[1] + uy * 0.35 * span2] }
              const pts = sample(cc), { hits, len } = hitCost(pts, a, b, A, D)
              pool.push({ c: cc, ea, eb, pts, hits, len, cost: hits * 300 + len * 0.6 + (v ? 30 : 0) })
            }
          }
        }
      }
      pool.sort((x, y) => x.cost - y.cost)
      let best = null
      for (const cand of pool.slice(0, 400)) {
        let cross = 0, near = 0
        for (const q in done) {
          const o = done[q].pts
          for (let i = 0; i < cand.pts.length - 1; i++) for (let j = 0; j < o.length - 1; j++) if (crosses(cand.pts[i], cand.pts[i + 1], o[j], o[j + 1])) cross++
          for (let i = 3; i < cand.pts.length - 3; i++) for (let j = 3; j < o.length - 3; j++) if (Math.hypot(cand.pts[i][0] - o[j][0], cand.pts[i][1] - o[j][1]) < 16 * k) near++
        }
        const cost = cand.cost + cross * 400 + near * 12
        if (!best || cost < best.cost) best = { ...cand, cross, cost }
      }
      const { c, ea, eb } = best
      const out = { a: ea.chip ? { chip: true } : { port: ea.port }, b: eb.chip ? { chip: true } : { port: eb.port }, da: [c.B[0] - c.A[0], c.B[1] - c.A[1]], db: [c.C[0] - c.D[0], c.C[1] - c.D[1]], hits: best.hits, cross: best.cross, pts: best.pts }
      if (c.v) Object.assign(out, { v: c.v, v1: c.v1, v2: c.v2 })
      return out
    }
    const order = ['lDD', 'lLD', 'lBD', 'lPD', 'lLB', 'lLR', 'lRA', 'lPR', 'lBR']
    for (let pass = 0; pass < (plain ? 1 : 2); pass++) for (const l of order) { delete done[l]; done[l] = pick(l) }
    R.route = done
    if (!plain) console.info(`ROUTES.${mode} =`, JSON.stringify(done, (k, v) => (k === 'pts' ? undefined : v)))
    return done
  }
  // The point where a link joins one of its ends, as the drawing moves.
  function linkEnd(S, id, e, T) {
    if (e.chip) return [S[id].x, S[id].y + 4 * S[id].s]
    const d = S[id]
    return [d.x + e.port[0] * d.s, d.y + e.port[1] * d.s + bob(id, T) * d.s]
  }

  function blend(A, B, k) {
    if (!A || k >= 1) return B
    const S = {}
    for (const key in B) {
      if (key === 'packets') { S[key] = B[key]; continue }
      const a = A[key] || {}, b = B[key], o = {}
      for (const p in b) o[p] = typeof b[p] === 'number' && typeof a[p] === 'number' ? lerp(a[p], b[p], k) : b[p]
      S[key] = o
    }
    return S
  }

  function render(S, T, dt) {
    const [W, H] = L.vb, cam = { x: S.cam.x + Math.sin(T * 0.23) * 7 * L.s, y: S.cam.y + Math.cos(T * 0.19) * 4 * L.s, z: S.cam.z }
    R.cam = cam
    R.world.setAttribute('transform', `translate(${W / 2} ${H / 2}) scale(${f1(cam.z * 1000) / 1000}) translate(${f1(-cam.x)} ${f1(-cam.y)})`)
    // Devices.
    for (const id of DEVS) {
      const d = S[id], r = R.dev[id]
      r.g.setAttribute('transform', `translate(${f1(d.x)} ${f1(d.y)}) scale(${d.s.toFixed(3)})`)
      r.g.setAttribute('opacity', d.o.toFixed(3))
      r.g.style.display = d.o < 0.005 ? 'none' : ''
      R.lab[id].setAttribute('x', f1(d.x)); R.lab[id].setAttribute('y', f1(d.y + 22 * d.s + L.label * 0.9))
      R.lab[id].setAttribute('opacity', (d.o * (d.o > 0.5 ? 1 : 0.6)).toFixed(3))
      if (r.body) r.body.setAttribute('transform', `translate(0 ${f1(bob(id, T))})`)
      if (r.lid) {
        const k = lerp(0.075, 1, eio(clamp(d.lid)))
        r.lid.setAttribute('transform', `translate(0 -13) scale(1 ${k.toFixed(3)}) translate(0 13)`)
        r.back.setAttribute('opacity', (1 - clamp(d.lid * 1.6)).toFixed(3))
      }
      if (r.scr) r.scr.dim.setAttribute('opacity', ((1 - d.scr) * 0.8).toFixed(3))
      if (r.leds) r.leds.forEach((e, i) => e.setAttribute('opacity', (0.35 + 0.65 * (Math.sin(T * (2 + i * 0.7) + i * 2) > -0.2 ? 1 : 0)).toFixed(2)))
    }
    {
      const b = S.bloom, d = S.desk
      R.bloom.setAttribute('opacity', b.o.toFixed(3))
      if (b.o > 0.003) Object.entries({ cx: d.x + 206 * d.s, cy: d.y, rx: 40 + 900 * b.k * L.s, ry: 10 + 200 * b.k * L.s }).forEach(([k, v]) => R.bloom.setAttribute(k, f1(v)))
    }
    // Servers.
    for (const c in CHIPS) {
      const s = S[c], r = R.chip[c]
      r.g.setAttribute('transform', `translate(${f1(s.x)} ${f1(s.y)}) scale(${Math.max(0.001, s.s).toFixed(3)})`)
      r.g.setAttribute('opacity', clamp(s.o).toFixed(3))
      r.g.style.display = s.o < 0.005 ? 'none' : ''
      R.phase[c] = (R.phase[c] || c.length) + dt * 1.7 * s.work * (1 - 0.7 * s.big)
      const breathe = 0.86 + 0.14 * Math.sin(T * 2.2 + c.length)
      r.ray.setAttribute('opacity', (s.ray * (0.4 + 0.6 * s.work)).toFixed(3))
      r.halo.setAttribute('opacity', ((0.25 + 0.75 * s.work) * breathe * (1 - 0.6 * s.lav)).toFixed(3))
      r.haloL.setAttribute('opacity', (s.lav * breathe).toFixed(3))
      r.orbit.setAttribute('stroke-opacity', (0.12 + 0.28 * s.work).toFixed(3))
      r.orbit.setAttribute('rx', f1(50 + 24 * s.big)); r.orbit.setAttribute('ry', f1(15 + 8 * s.big))
      r.orbs.forEach((o, i) => {
        const a = R.phase[c] + i * 2.094, z = Math.sin(a)
        const parent = z < 0 ? r.back : r.front
        if (o.parentNode !== parent) parent.appendChild(o)
        // When the agents come forward, their orbit widens and they grow.
        const rx = 50 + 24 * s.big, sc = (0.72 + 0.28 * z) * (1 + 1.5 * s.big)
        o.setAttribute('transform', `translate(${f1(Math.cos(a) * rx)} ${f1(10 + z * (15 + 8 * s.big))}) scale(${sc.toFixed(3)})`)
        o.setAttribute('opacity', ((0.3 + 0.7 * s.work) * (z < 0 ? lerp(0.55, 0.9, s.big) : 1)).toFixed(3))
        o.style.filter = s.work < 0.5 ? 'grayscale(1)' : ''
      })
    }
    const c0 = S.c0
    R.ts.setAttribute('opacity', S.ts.o.toFixed(3)); R.ts.style.display = S.ts.o < 0.005 ? 'none' : ''
    R.ts.setAttribute('transform', `translate(0 ${f1(12 * (1 - S.ts.o))})`)
    R.hot.forEach((h, i) => h.setAttribute('opacity', S['sk' + i].hot.toFixed(3)))
    R.xs.forEach((x, i) => {
      const s = S['x' + i]
      x.g.style.display = s.o < 0.005 ? 'none' : ''
      x.g.setAttribute('opacity', s.o.toFixed(3)); x.g.setAttribute('transform', `translate(${SOCK[i]} ${f1(s.dy)})`)
      const k = s.split
      const hk = 1 + 0.28 * S['sk' + i].hot
      x.pc.setAttribute('transform', `translate(0 -44) scale(${hk.toFixed(3)}) translate(0 44)`)
      x.scr.setAttribute('opacity', (1 - k).toFixed(3)); x.scr.setAttribute('transform', `translate(0 ${f1(-73 - 16 * eo(k))}) scale(${(1 - 0.6 * k).toFixed(3)}) translate(0 73)`)
    })
    {
      // An agent leaves its orbit for the socket of the tool that it calls.
      const c = S.call, B = [SOCK[c.i] * MCPK(), -27 - 17 * MCPK()], A = [-50, 10], C = [-72, -50]
      const at = (u) => [(1 - u) * (1 - u) * A[0] + 2 * (1 - u) * u * C[0] + u * u * B[0], (1 - u) * (1 - u) * A[1] + 2 * (1 - u) * u * C[1] + u * u * B[1]]
      const hide = c.o < 0.005
      R.call.style.display = R.callT.style.display = hide ? 'none' : ''
      if (!hide) {
        const h = at(c.u)
        R.call.setAttribute('opacity', c.o.toFixed(3)); R.call.setAttribute('transform', `translate(${f1(h[0])} ${f1(h[1])})`)
        let d = ''
        for (let k = 0; k <= 8; k++) { const q = at(Math.max(0, c.u - k * 0.04)); d += (k ? 'L' : 'M') + f1(q[0]) + ' ' + f1(q[1]) }
        R.callT.setAttribute('d', d); R.callT.setAttribute('opacity', (0.9 * c.o).toFixed(3))
      }
    }
    for (const [w, id, c] of [['wA', 'ctrA', 'cA'], ['wB', 'ctrB', 'cB']]) {
      const d = S[id], ch = S[c], el = R.wall[w], o = S[w].o * d.o
      el.style.display = o < 0.005 ? 'none' : ''
      if (o < 0.005) continue
      const x0 = d.x - 42 * d.s, x1 = d.x + 56 * d.s, y0 = ch.y - 42 * ch.s, y1 = d.y + 12 * d.s
      Object.entries({ x: x0, y: y0, width: x1 - x0, height: y1 - y0, opacity: o }).forEach(([k, v]) => el.setAttribute(k, k === 'opacity' ? v.toFixed(3) : f1(v)))
    }
    R.doc.setAttribute('opacity', S.doc.o.toFixed(3))
    R.doc.setAttribute('transform', `translate(${f1(c0.x - 52 * c0.s)} ${f1(c0.y - 30 * c0.s - 8 * (1 - S.doc.o))}) scale(${c0.s.toFixed(3)})`)
    // Links.
    for (const l of LINKS) {
      const s = S[l], r = R.link[l]
      if (s.d < 0.002 || s.o < 0.005) { r.g.style.display = 'none'; continue }
      r.g.style.display = ''
      const [a, b] = ENDS[l], rt = R.route[l], A = linkEnd(S, a, rt.a, T), D = linkEnd(S, b, rt.b, T)
      const P = (x, y) => `${f1(x)} ${f1(y)}`, B = P(A[0] + rt.da[0], A[1] + rt.da[1]), C = P(D[0] + rt.db[0], D[1] + rt.db[1])
      const d = rt.v ? `M${P(...A)} C${B} ${P(...rt.v1)} ${P(...rt.v)} C${P(...rt.v2)} ${C} ${P(...D)}` : `M${P(...A)} C${B} ${C} ${P(...D)}`
      r.base.setAttribute('d', d); r.glow.setAttribute('d', d); r.flow.setAttribute('d', d)
      r.base.setAttribute('stroke-dasharray', `${clamp(s.d, 0, 1.2).toFixed(4)} 3`)
      r.g.setAttribute('opacity', s.o.toFixed(3))
      const full = Math.pow(clamp(s.d), 6)
      r.glow.setAttribute('opacity', (0.1 * s.f * full).toFixed(3))
      r.flow.setAttribute('opacity', (0.85 * s.f * full).toFixed(3))
      r.flow.setAttribute('stroke-dashoffset', f1(-T * 26))
    }
    // Packets of data, each a light with a tail that fades.
    R.pk.forEach((p, i) => {
      const q = S.packets[i]
      if (!q || S[q.l].o < 0.05) { p.g.setAttribute('opacity', 0); return }
      const path = R.link[q.l].base, len = path.getTotalLength()
      const at = (u) => { const v = q.rev ? 1 - u : u; const pt = path.getPointAtLength(clamp(v) * len); return pt }
      const head = at(q.u)
      let t1 = '', t2 = ''
      for (let k = 0; k <= 8; k++) { const pt = at(Math.max(0, q.u - k * 0.022)); t1 += (k ? 'L' : 'M') + f1(pt.x) + ' ' + f1(pt.y); if (k <= 3) t2 += (k ? 'L' : 'M') + f1(pt.x) + ' ' + f1(pt.y) }
      const col = q.lav ? '#b18af8' : '#ff6b32'
      p.t1.setAttribute('d', t1); p.t2.setAttribute('d', t2); p.t1.setAttribute('stroke', col); p.t2.setAttribute('stroke', col)
      p.glow.setAttribute('fill', q.lav ? 'url(#ar-gPkL)' : 'url(#ar-gPk)')
      p.glow.setAttribute('cx', f1(head.x)); p.glow.setAttribute('cy', f1(head.y)); p.core.setAttribute('cx', f1(head.x)); p.core.setAttribute('cy', f1(head.y))
      const fade = Math.min(1, q.u * 8, (1 - q.u) * 8 + 0.25)
      p.g.setAttribute('opacity', (fade * S[q.l].o * 1.2).toFixed(3))
    })
    // Keys, codes, rings and the seat.
    for (const k in KEYS) {
      const id = KEYS[k], d = S[id], r = R.key[k], off = R.dev[id].key, sp = spring(S[k].k)
      r.setAttribute('transform', `translate(${f1(d.x + off[0] * d.s)} ${f1(d.y + off[1] * d.s + bob(id, T) * d.s)}) scale(${(Math.max(0.001, sp) * Math.max(0.8, L.s * 1.3)).toFixed(3)})`)
      r.setAttribute('opacity', (clamp(S[k].k * 3) * d.o).toFixed(3))
      const kr = r.querySelector('.kr'), ph = clamp(S[k].k * 1.4)
      kr.setAttribute('r', f1(12 + 14 * eo(ph))); kr.setAttribute('opacity', (1 - ph).toFixed(3))
    }
    for (const c of ['cdL', 'cdD']) {
      const id = c === 'cdL' ? 'laptop' : 'desk', d = S[id], s = S[c], r = R.code[c]
      r.setAttribute('transform', `translate(${f1(d.x)} ${f1(d.y - (TOPS[id] + 30) * d.s - 10 * (1 - s.o))}) scale(${(Math.max(0.8, L.s * 1.2) * lerp(0.85, 1, back(s.o))).toFixed(3)})`)
      r.setAttribute('opacity', s.o.toFixed(3))
      const ok = r.querySelector('.ok'); ok.setAttribute('opacity', clamp(s.ok * 2).toFixed(3)); ok.setAttribute('transform', `translate(38 0) scale(${Math.max(0.001, back(s.ok)).toFixed(3)})`)
    }
    for (const rg in RINGS) {
      const id = RINGS[rg], s = S[rg], [x, y] = anchor(S, id, T), c = R.ring[rg]
      c.setAttribute('cx', f1(x)); c.setAttribute('cy', f1(y)); c.setAttribute('r', f1((8 + 70 * s.k) * Math.max(0.6, L.s) * (id === 'cA' || id === 'cB' ? 0.6 : 1))); c.setAttribute('opacity', s.o.toFixed(3))
    }
    const st = S.seat
    R.seat.setAttribute('transform', `translate(${f1(st.x)} ${f1(st.y)}) scale(${Math.max(0.78, L.s * 1.1).toFixed(3)})`)
    R.seat.setAttribute('opacity', st.o.toFixed(3))
    Object.entries({ cx: st.fx, cy: st.fy + 2, rx: 150 * L.s, ry: 26 * L.s, opacity: st.o }).forEach(([k, v]) => R.spot.setAttribute(k, f1(v * 100) / 100))
    // What the screens show.
    for (const key in R.pan) {
      const p = R.pan[key], s = S[key], [type] = key.split('_')
      if (s.o < 0.005) { p.g.style.display = 'none'; continue }
      p.g.style.display = ''
      p.g.setAttribute('opacity', clamp(s.o).toFixed(3))
      if (EXTS.includes(type)) {
        p.g.setAttribute('transform', `translate(${f1(p.w * (1 - s.k))} 0)`)
        if (p.nw) { const [cx, cy] = p.nc, k = Math.max(0.001, back(clamp(s.n))); p.nw.setAttribute('opacity', clamp(s.n * 3).toFixed(3)); p.nw.setAttribute('transform', `translate(${cx} ${cy}) scale(${k.toFixed(3)}) translate(${-cx} ${-cy})`) }
      }
      else if (type === 'rail') p.rows.forEach((r, i) => r.setAttribute('opacity', clamp(s.n - i).toFixed(3)))
      else if (type === 'list') p.rows.forEach((r, i) => r.setAttribute('opacity', (0.22 + 0.78 * clamp(s.n - i)).toFixed(3)))
      else if (type === 'msg') p.g.setAttribute('transform', `translate(0 ${f1(10 * (1 - s.o))})`)
      else {
        const th = 0.4, big = eio(clamp(s.big)), sc = lerp(th, 1, big) * lerp(0.9, 1, back(clamp(s.o)))
        const tx = lerp(p.w * (1 - th) - 3, 0, big), ty = lerp(p.h * (1 - th) - 3, 0, big)
        p.g.setAttribute('transform', `translate(${f1(tx)} ${f1(ty)}) scale(${sc.toFixed(3)})`)
        if (type === 'drv' && p.cursor) {
          const c = s.cur, P = 5, cw = p.w - 10, ch = p.h - 10, bh = Math.max(8, ch * 0.12)
          const pts = [[cw * 0.85, ch * 0.95], [P + cw * 0.5, P + bh + ch * 0.42], [P + cw * 0.5, P + bh + ch * 0.42], [P + cw * 0.27, P + bh + ch * 0.64]]
          const seg3 = c < 0.35 ? [0, eio(c / 0.35)] : c < 0.6 ? [1, 0] : [2, eio(clamp((c - 0.6) / 0.25))]
          const A = pts[seg3[0]], B = pts[seg3[0] + 1]
          p.cursor.setAttribute('transform', `translate(${f1(lerp(A[0], B[0], seg3[1]))} ${f1(lerp(A[1], B[1], seg3[1]))}) scale(${clamp(p.w / 200, 0.55, 1.1).toFixed(2)})`)
          const tx0 = f1(P + cw * 0.13)
          p.typed.setAttribute('transform', `translate(${tx0} 0) scale(${Math.max(0.001, clamp((c - 0.35) / 0.25)).toFixed(3)} 1) translate(${-tx0} 0)`)
          const rk = clamp((c - 0.86) / 0.14)
          p.ripple.setAttribute('r', f1(rk * cw * 0.12)); p.ripple.setAttribute('opacity', ((1 - rk) * 0.5 * (rk > 0 ? 1 : 0)).toFixed(3))
        }
      }
    }
  }

  // The clock, BuildDog's bubbles and the progress dots. The drawing plays
  // only while it is on screen and the page is in view, and it pauses while
  // the mouse is over it. With reduced motion it shows the finished finale as
  // a still, with every sentence on a card under it, and it changes over at once
  // when that setting changes. The same list is always there for a screen
  // reader, which would otherwise hear nothing of the drawing.
  const bub = stage.querySelector('.ar-bub'), bubP = bub.querySelector('p')
  const dotsEl = section.querySelector('.ar-dots')
  const linesEl = section.querySelector('.ar-lines')
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const BLEND = 1.15
  let beat = 0, t = 0, T = 0, from = null, last = null, paused = false, seen = false, mode = null, lastS = null, raf = 0
  let still = false, held = false
  let plan = null // where the bubble that is up sits, chosen once per bubble

  for (const B of BEATS) for (const [, text] of B.lines) { const li = document.createElement('li'); li.textContent = text; linesEl.appendChild(li) }
  const dots = BEATS.map((b, i) => {
    const btn = document.createElement('button')
    btn.type = 'button'; btn.setAttribute('aria-label', `Step ${i + 1} of ${BEATS.length}`)
    btn.innerHTML = '<i><b></b></i>'
    btn.addEventListener('click', () => go(i))
    dotsEl.appendChild(btn)
    return btn.querySelector('b')
  })
  // The pause button, beside the dots, for anyone who cannot rest a mouse on
  // the drawing: a phone, a keyboard or a screen reader.
  const PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="4" y="3" width="2.6" height="10" rx="1"/><rect x="9.4" y="3" width="2.6" height="10" rx="1"/></svg>'
  const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5z"/></svg>'
  const hold = document.createElement('button')
  hold.type = 'button'; hold.className = 'ar-hold'
  const drawHold = () => { hold.innerHTML = held ? PLAY : PAUSE; hold.setAttribute('aria-label', held ? 'Play' : 'Pause') }
  hold.addEventListener('click', () => { held = !held; drawHold(); wake() })
  drawHold()
  dotsEl.appendChild(hold)
  // While the drawing is paused there is no time to blend in, so a dot draws
  // its beat at once.
  function go(i) { from = running() ? lastS : null; beat = i; t = 0; plan = null; frame(0); wake() }

  // From the drawing's units to pixels on the stage.
  function toPx(r, cam) {
    const [W, H] = L.vb, sw = stage.clientWidth, sh = stage.clientHeight
    const fx = (x) => ((x - cam.x) * cam.z + W / 2) / W * sw, fy = (y) => ((y - cam.y) * cam.z + H / 2) / H * sh
    return [fx(r[0]), fy(r[1]), fx(r[2]), fy(r[3])]
  }
  const union = (rs) => rs.reduce((u, r) => [Math.min(u[0], r[0]), Math.min(u[1], r[1]), Math.max(u[2], r[2]), Math.max(u[3], r[3])])
  const overlap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
  const GAP = 14
  // The thing that a bubble is about, with its label if it has one.
  const target = (S, on) => union([...rectsOf(S, on), ...(DEVS.includes(on) ? [labelRect(S, on)] : [])])

  // Where a bubble of w by h sits beside its target, for a side and a shift.
  function spot(side, shift, Tg, w, h, lift = 0) {
    const sw = stage.clientWidth, sh = stage.clientHeight
    const cx = (Tg[0] + Tg[2]) / 2, cy = (Tg[1] + Tg[3]) / 2
    let left, top
    if (side === 'above' || side === 'below') {
      left = clamp(cx - w / 2 + shift * w, 4, sw - w - 4)
      top = side === 'above' ? Tg[1] - GAP - h - lift : Tg[3] + GAP + lift
    } else {
      top = clamp(cy - h / 2 + shift * h, 4, sh - h - 4)
      left = side === 'left' ? Tg[0] - GAP - w : Tg[2] + GAP
    }
    return [left, top]
  }

  // Choose a side for a bubble: the one that covers the least of what is lit
  // while it is up, and that stays on the stage. Above is preferred.
  function choose(line) {
    const sw = stage.clientWidth, sh = stage.clientHeight
    const obs = []
    let Tg
    for (const tt of [line.a + 0.6, (line.a + line.e) / 2, line.e - 0.5]) {
      const S = BEATS[beat].f(tt, L)
      obs.push(...litRects(S).map((r) => [...toPx(r, S.cam), r[4] || 1.5]))
      // The thing that the bubble is about must stay in plain sight.
      const own = rectsOf(S, line.on).map((r) => toPx(r, S.cam))
      obs.push(...own.map((r) => [...r, 8]))
      if (!Tg) Tg = toPx(target(S, line.on), S.cam)
    }
    let best = null
    const cost = { above: 0, below: 900, left: 1600, right: 1600 }
    // A bubble may be narrower, on more lines, so that it fits between
    // things, and may float a little away from its target.
    for (const mw of [360, 280, 220]) {
      bub.style.maxWidth = `min(${mw}px, 80vw)`
      const w = bub.offsetWidth, h = bub.offsetHeight
      for (const side of ['above', 'below', 'left', 'right']) for (const shift of [0, -0.3, 0.3, -0.45, 0.45]) for (const lift of side === 'above' || side === 'below' ? [0, 0.4 * h, 0.8 * h] : [0]) {
        const [left, top] = spot(side, shift, Tg, w, h, lift), box = [left, top, left + w, top + h]
        const out = w * h - overlap(box, [0, 0, sw, sh])
        let c = cost[side] + Math.abs(shift) * 900 + lift * 30 + out * 6 + (360 - mw) * 4
        for (const o of obs) c += overlap(box, o) * o[4]
        if (!best || c < best.c) best = { c, side, shift, lift, w, h, mw }
      }
    }
    bub.style.maxWidth = `min(${best.mw}px, 80vw)`
    return best
  }

  function placeBubble(S) {
    const line = lineAt(beat, t)
    if (!line || line.o <= 0.003) { bub.style.opacity = 0; if (!line) plan = null; return }
    if (!plan || plan.key !== line.key || plan.sw !== stage.clientWidth) {
      bubP.textContent = line.text
      bub.style.transform = 'none'
      plan = { ...choose(line), key: line.key, sw: stage.clientWidth }
      bub.dataset.side = plan.side
    }
    const { side, shift, lift, w, h } = plan, cam = R.cam || S.cam
    const Tg = toPx(target(S, line.on), cam)
    const [left, top] = spot(side, shift, Tg, w, h, lift)
    const k = line.o, flat = side === 'above' || side === 'below'
    const tail = flat ? clamp((Tg[0] + Tg[2]) / 2 - left, 18, w - 18) : clamp((Tg[1] + Tg[3]) / 2 - top, 16, h - 16)
    bub.style.setProperty('--tail', `${tail}px`)
    bub.style.transformOrigin = { above: `${tail}px 100%`, below: `${tail}px 0`, left: `100% ${tail}px`, right: `0 ${tail}px` }[side]
    const d = 10 * (1 - k), [dx, dy] = { above: [0, d], below: [0, -d], left: [d, 0], right: [-d, 0] }[side]
    bub.style.opacity = clamp(k * 1.6).toFixed(3)
    bub.style.transform = `translate(${(left + dx).toFixed(1)}px, ${(top + dy).toFixed(1)}px) scale(${(0.78 + 0.22 * back(clamp(k))).toFixed(3)})`
  }

  function stateAt() {
    const B = BEATS[beat], cur = (still ? finaleStill : B.f)(t, L)
    return from && t < BLEND ? blend(from, cur, eio(t / BLEND)) : cur
  }

  function frame(dt) {
    const S = stateAt()
    render(S, T, dt)
    placeBubble(S)
    lastS = S
    dots.forEach((d, i) => { d.style.transform = `scaleX(${i < beat ? 1 : i === beat ? clamp(t / BEATS[beat].dur).toFixed(4) : 0})` })
  }

  function layout() {
    const m = stage.clientWidth < 640 ? 'n' : 'w'
    if (m !== mode) { mode = m; build(m); from = null; plan = null }
  }

  const running = () => seen && !paused && !held && !document.hidden && !reduce.matches
  function tick(now) {
    raf = 0
    if (!running()) { last = null; return }
    const dt = last == null ? 0 : Math.min(0.05, (now - last) / 1000)
    last = now
    T += dt; t += dt
    if (t >= BEATS[beat].dur) { from = BEATS[beat].f(BEATS[beat].dur, L); t -= BEATS[beat].dur; beat = (beat + 1) % BEATS.length }
    frame(dt)
    raf = requestAnimationFrame(tick)
  }
  function wake() { if (!raf && running()) raf = requestAnimationFrame(tick) }

  function start() {
    still = reduce.matches
    section.classList.toggle('ar-still', still)
    layout()
    from = null; plan = null
    if (still) { beat = BEATS.length - 1; t = BEATS[beat].dur - 0.4; T = 3 } else { beat = 0; t = 0 }
    frame(0)
    wake()
  }

  addEventListener('resize', () => { const old = mode; layout(); plan = null; if (mode !== old) frame(0); else if (lastS) placeBubble(lastS) })
  stage.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') paused = true })
  stage.addEventListener('pointerleave', () => { paused = false; wake() })
  document.addEventListener('visibilitychange', wake)
  reduce.addEventListener('change', start)
  new IntersectionObserver((es) => { seen = es[es.length - 1].isIntersecting; wake() }).observe(stage)
  if (document.fonts) document.fonts.ready.then(() => { plan = null })
  start()
})()
