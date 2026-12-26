import { sanitizeSvg } from "../components/document/rich/svgSanitizer";
import type { DoorStudio } from "../features/doors/doorHost";
import type { PhoneDoor } from "../features/doors/doorLogic";
import type { DoorSource } from "../features/doors/DoorSourceContext";

// A fake of a desktop's doors for the screenshot harness. Never bundled into
// the app (see index.js / App.tsx).
//
// The harness desktop has two doors: Canvas, which ships a rail glyph and
// keeps its boards in the sidebar, and Release notes, which has neither. The
// Mac mini lists none. A door's document is a small page that speaks the
// frame bridge's envelope as Studio's bootstrap does: it says it is ready,
// draws itself once it is handed the theme, sets its navigation, and shows
// the board that the phone's list selects.
//
//   builddog://verify/settings
//   builddog://verify/door/dev_verify/sprintengine.canvas/boards
//   builddog://verify/door/dev_verify/sprintengine.notes/notes

// design-tokens-allow: an extension's own glyph, drawn in its own colours, as the desktop draws it.
const CANVAS_GLYPH =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="16" rx="3" fill="#7c5cff"/>' +
  // design-tokens-allow: the same glyph's white line.
  '<path d="M6 14l4-4 3 3 5-5" stroke="#ffffff" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const DOORS: PhoneDoor[] = [
  {
    key: "sprintengine.canvas\nboards",
    extensionId: "sprintengine.canvas",
    doorId: "boards",
    title: "Canvas",
    extensionName: "Canvas",
    sidebar: true,
    surface: false,
    railIcon: true,
    revision: "r1",
    merge: null,
    joinsFrames: false,
  },
  {
    key: "sprintengine.notes\nnotes",
    extensionId: "sprintengine.notes",
    doorId: "notes",
    title: "Release notes",
    extensionName: "Release notes",
    sidebar: false,
    surface: false,
    railIcon: false,
    revision: "r1",
    merge: null,
    joinsFrames: false,
  },
];

const BOARDS = [
  { id: "export-flow", label: "Export flow", detail: "Changed 12 minutes ago", section: "mobile" },
  { id: "pairing", label: "Pairing", detail: "Changed 5 hours ago", section: "multicode" },
  { id: "architecture", label: "Architecture", detail: "Changed yesterday", section: "multicode" },
];

/** A door's page, speaking the bridge's envelope as Studio's bootstrap does. */
function doorDocument(doorId: string): string {
  const boards = JSON.stringify(BOARDS);
  const script = `
var host = window.parent, next = 1, pending = {};
var boards = ${boards};
function post(m) { m.se = 1; host.postMessage(m, '*'); }
function call(method, params) { var id = next++; post({ kind: 'req', id: id, method: method, params: params }); return new Promise(function (r) { pending[id] = r; }); }
function theme(t) {
  if (!t || !t.tokens) return;
  var css = ''; Object.keys(t.tokens).forEach(function (k) { css += k + ':' + t.tokens[k] + ';'; });
  document.getElementById('tokens').textContent = ':root{' + css + '}';
}
function nav(selected) { call('nav.set', { items: boards.map(function (b) { return Object.assign({}, b, { menu: [{ id: 'rename', label: 'Rename' }, { id: 'delete', label: 'Delete', danger: true }] }); }), selected: selected, create: { label: 'New board' } }); }
function show(id) {
  var board = boards.filter(function (b) { return b.id === id; })[0];
  document.getElementById('title').textContent = board ? board.label : '';
}
window.addEventListener('message', function (e) {
  if (e.source !== host) return;
  var m = e.data; if (!m || m.se !== 1) return;
  if (m.kind === 'res' && pending[m.id]) pending[m.id](m);
  else if (m.kind === 'evt' && m.event === 'hello') { theme(m.payload.theme); ${doorId === "boards" ? "nav(null);" : ""} }
  else if (m.kind === 'evt' && m.event === 'theme') theme(m.payload);
  else if (m.kind === 'evt' && m.event === 'nav.select') { show(m.payload.id); call('nav.select', { id: m.payload.id }); }
  else if (m.kind === 'evt' && m.event === 'nav.create') { boards.unshift({ id: 'b' + next, label: 'Untitled board', section: 'mobile' }); nav('b' + next); show(boards[0].id); }
});
post({ kind: 'evt', event: 'ready', payload: {} });`;
  const body =
    doorId === "boards"
      ? `<h1 id="title"></h1><svg viewBox="0 0 320 220" width="100%">
<rect x="20" y="30" width="110" height="54" rx="10" fill="none" stroke="var(--accent-primary)" stroke-width="2.5"/>
<text x="75" y="62" text-anchor="middle" fill="var(--text-strong)" font-size="14">Phone</text>
<rect x="190" y="30" width="110" height="54" rx="10" fill="none" stroke="var(--text-muted)" stroke-width="2.5"/>
<text x="245" y="62" text-anchor="middle" fill="var(--text-strong)" font-size="14">Desktop</text>
<path d="M132 57h54" stroke="var(--text-default)" stroke-width="2" marker-end="url(#a)"/>
<rect x="105" y="140" width="110" height="54" rx="27" fill="none" stroke="var(--text-muted)" stroke-width="2.5" stroke-dasharray="6 5"/>
<text x="160" y="172" text-anchor="middle" fill="var(--text-strong)" font-size="14">Extension</text>
<path d="M245 86 L200 138" stroke="var(--text-default)" stroke-width="2" marker-end="url(#a)"/>
<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--text-default)"/></marker></defs>
</svg>`
      : `<h1>Release notes</h1><p>Doors now open on the phone, drawn by the desktop's extensions.</p>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style id="tokens"></style>
<style>body{margin:0;padding:20px;background:var(--bg-surface);color:var(--text-default);font:15px/1.5 -apple-system,system-ui,sans-serif}h1{font-size:20px;color:var(--text-strong)}</style>
</head><body>${body}<script>${script}</script></body></html>`;
}

const fakeStudio: DoorStudio = {
  frame: async (request) => ({ hash: `fake-${request.id}`, html: doorDocument(request.id) }),
  onDoorNav: (_moduleId, _doorId, deliver) => {
    deliver(null);
    return () => undefined;
  },
  call: async () => ({ ok: true, result: { ok: true } }),
  onEvents: () => () => undefined,
  onStudioEvents: () => () => undefined,
  onSettingsChanged: () => () => undefined,
};

export const fakeDoorSource: DoorSource = {
  list: async ({ session, machine }) => ({ ok: true, data: session.deviceId === "dev_verify" && !machine ? DOORS : [] }),
  railIcon: async (_session, door) => (door.railIcon ? sanitizeSvg(CANVAS_GLYPH) : null),
  studio: () => fakeStudio,
  hold: () => () => undefined,
};
