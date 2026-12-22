// The rules that the phone's doors follow, kept apart from their views so
// that `node --test` can pin them: which doors a server offers, how a door's
// rail glyph is read, what a door's navigation list may hold, the page that
// the WebView loads around a door's frame, and which loads that page may make.
// No react-native import.

import { readDoorMerge, type ExtensionDoorMerge } from "../../../../packages/extension-sdk/src/door-merge";
import { doorNavProgressTotal, type ExtensionDoorNavProgress } from "../../../../packages/extension-sdk/src/door-nav";
import type { ExtensionContributionsResult } from "../../../../packages/studio-protocol/src/public";
import { EXTENSION_FRAME_CSP, type ExtensionFrameTheme } from "../../../../src/shared/extension-frames";
import { EXTENSION_FRAME_THEMES } from "../../../../src/shared/extension-frame-themes.generated";
import { sanitizeSvg, type SanitizedSvg } from "../../components/document/rich/svgSanitizer";
import { createSandboxNavigationGate, type SandboxNavigationGate } from "../../components/document/htmlSandbox";

/** One door of an extension on a paired desktop, as the phone lists it. */
export type PhoneDoor = {
  /** The extension's install key and the door's id, which no other door has. */
  key: string;
  extensionId: string;
  doorId: string;
  title: string;
  /** The extension's name, which orders the doors as the desktop's app rail orders them. */
  extensionName: string;
  /** The door draws its navigation in the sidebar (`sidebar: true`), which the phone shows as a list first. */
  sidebar: boolean;
  /** BuildDog draws the door from what its worker sends (`ui: "surface"`), in the phone's own controls, with no WebView. */
  surface: boolean;
  /** The door ships a glyph for the app rail (`railIcon`). */
  railIcon: boolean;
  /** Moves with every change to the extension's files, so a glyph is read again after an update. */
  revision: string;
  /**
   * What a surface door declares about the lists that are joined and the
   * values that are added up when several machines have it. Null for a door
   * that declares nothing, and for a frame door, which is never merged.
   */
  merge: ExtensionDoorMerge | null;
  /**
   * A frame door whose worker sets its navigation list (`sidebarFromWorker`).
   * The phone shows it once for the owner's own machines and joins their lists.
   */
  joinsFrames: boolean;
};

/**
 * Every door in what a desktop's extensions contribute, ordered as the
 * desktop's app rail orders its glyphs: by the extension's name, then by its
 * install key, then by the door's place in its extension.json.
 */
export function doorsOf(result: ExtensionContributionsResult): PhoneDoor[] {
  const extensions = [...(Array.isArray(result?.extensions) ? result.extensions : [])].sort(
    (a, b) =>
      (a.extension?.name ?? "").localeCompare(b.extension?.name ?? "") || a.id.localeCompare(b.id),
  );
  return extensions.flatMap((extension) =>
    (extension.extension?.contributes?.doors ?? []).flatMap((door) => {
      if (!door || typeof door.id !== "string" || !door.id) return [];
      // `sidebar` is the door navigation contract's field, read as data so
      // that a desktop which does not send it reads as false.
      const sidebar = (door as { sidebar?: unknown }).sidebar === true;
      return [
        {
          key: `${extension.id}\n${door.id}`,
          extensionId: extension.id,
          doorId: door.id,
          title: typeof door.title === "string" && door.title ? door.title : door.id,
          extensionName: extension.extension?.name ?? extension.id,
          sidebar,
          surface: door.ui === "surface",
          railIcon: typeof door.railIcon === "string" && door.railIcon.length > 0,
          revision: extension.revision ?? "",
          merge: door.ui === "surface" ? readDoorMerge((door as { merge?: unknown }).merge) : null,
          joinsFrames: door.ui !== "surface" && sidebar && (door as { sidebarFromWorker?: unknown }).sidebarFromWorker === true,
        },
      ];
    }),
  );
}

const SVG_DATA_URL_PREFIX = "data:image/svg+xml;base64,";
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 to bytes, or null for anything that is not base64. */
function base64Bytes(text: string): Uint8Array | null {
  const clean = text.replace(/\s+/gu, "").replace(/=+$/u, "");
  if (!/^[A-Za-z0-9+/]*$/u.test(clean) || clean.length % 4 === 1) return null;
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let at = 0;
  for (const char of clean) {
    buffer = (buffer << 6) | BASE64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[at++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes;
}

/** UTF-8 bytes as text, a broken sequence read as U+FFFD. */
function utf8Text(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const first = bytes[i]!;
    const length = first < 0x80 ? 1 : first >= 0xf0 ? 4 : first >= 0xe0 ? 3 : first >= 0xc0 ? 2 : 0;
    if (length === 0 || i + length > bytes.length) {
      out += "�";
      i += 1;
      continue;
    }
    let code = length === 1 ? first : first & (0xff >> (length + 1));
    for (let k = 1; k < length; k++) code = (code << 6) | (bytes[i + k]! & 0x3f);
    out += String.fromCodePoint(code);
    i += length;
  }
  return out;
}

/**
 * A door's rail glyph, from what `extension.content` answered: the SVG
 * image read out of its data URL and rebuilt from the drawing allow-list
 * (`svgSanitizer.ts`), so that nothing in it links, loads or runs. Null for
 * anything else.
 */
export function readRailIcon(content: unknown): SanitizedSvg | null {
  const src = (content as { kind?: unknown; src?: unknown } | null)?.src;
  if ((content as { kind?: unknown } | null)?.kind !== "railIcon" || typeof src !== "string") return null;
  if (!src.startsWith(SVG_DATA_URL_PREFIX)) return null;
  const bytes = base64Bytes(src.slice(SVG_DATA_URL_PREFIX.length));
  return bytes ? sanitizeSvg(utf8Text(bytes)) : null;
}

/** One row of a door's navigation (`studio.nav.set`). A row of a machine that is away, in a joined list, is dimmed. */
export type DoorNavItem = {
  id: string;
  label: string;
  detail?: string;
  /** How far along the work behind the row is, drawn in place of its detail. */
  progress?: ExtensionDoorNavProgress;
  section?: string;
  menu?: { id: string; label: string; danger?: boolean }[];
  away?: true;
};

/** A door's navigation: its rows, the selected one, and the row that makes a new one. */
export type DoorNav = { items: DoorNavItem[]; selected: string | null; create: { label: string } | null };

/** The most rows, and menu entries per row, that the phone draws. */
export const DOOR_NAV_LIMITS = { items: 2_000, menu: 20, text: 200 };

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.slice(0, DOOR_NAV_LIMITS.text) : null;

/** A row's progress, or null when it is not one, or counts nothing. */
function readProgress(value: unknown): ExtensionDoorNavProgress | null {
  const given = value as Record<string, unknown> | null | undefined;
  if (!given || typeof given !== "object") return null;
  const count = (name: string): number => {
    const held = given[name];
    return typeof held === "number" && Number.isSafeInteger(held) && held > 0 ? held : 0;
  };
  const progress = { done: count("done"), inReview: count("inReview"), inProgress: count("inProgress"), remaining: count("remaining") };
  return doorNavProgressTotal(progress) > 0 ? progress : null;
}

/**
 * What a door's frame sent with `nav.set`, read member by member, or null
 * when it is not a list. A row without an id or a label is left out, and so
 * is a second row with the same id. A selection that names no row is none.
 */
export function readDoorNav(params: unknown): DoorNav | null {
  const given = params as { items?: unknown; selected?: unknown; create?: unknown } | null;
  if (!given || typeof given !== "object" || !Array.isArray(given.items)) return null;
  const seen = new Set<string>();
  const items: DoorNavItem[] = [];
  for (const entry of given.items.slice(0, DOOR_NAV_LIMITS.items)) {
    const row = entry as Record<string, unknown> | null;
    if (!row || typeof row !== "object" || typeof row.id !== "string" || !row.id || seen.has(row.id)) continue;
    const label = text(row.label);
    if (!label) continue;
    seen.add(row.id);
    const detail = text(row.detail);
    const progress = readProgress(row.progress);
    const section = text(row.section);
    const menu = (Array.isArray(row.menu) ? row.menu : []).slice(0, DOOR_NAV_LIMITS.menu).flatMap((action) => {
      const item = action as Record<string, unknown> | null;
      const words = text(item?.label);
      return item && typeof item.id === "string" && item.id && words
        ? [{ id: item.id, label: words, ...(item.danger === true ? { danger: true } : {}) }]
        : [];
    });
    items.push({
      id: row.id,
      label,
      ...(detail ? { detail } : {}),
      ...(progress ? { progress } : {}),
      ...(section ? { section } : {}),
      ...(menu.length ? { menu } : {}),
    });
  }
  const selected = typeof given.selected === "string" && seen.has(given.selected) ? given.selected : null;
  const createLabel = text((given.create as { label?: unknown } | null)?.label);
  return { items, selected, create: createLabel ? { label: createLabel } : null };
}

/** The share of a row's work that is done, such as "5/9", or null when the row counts nothing. */
export function doorNavShare(item: DoorNavItem): string | null {
  const total = item.progress ? doorNavProgressTotal(item.progress) : 0;
  return item.progress && total > 0 ? `${item.progress.done}/${total}` : null;
}

/**
 * What a screen reader says for a row that shows its share, from the same
 * counts: a joined row keeps one machine's `detail` beside every machine's
 * total. Undefined when the row counts nothing, and its own text is read.
 */
export function doorNavSpoken(item: DoorNavItem): string | undefined {
  const total = item.progress ? doorNavProgressTotal(item.progress) : 0;
  return item.progress && total > 0 ? `${item.label}, ${item.progress.done} of ${total} done` : undefined;
}

/** The rows under each heading, in the order that the headings first come. Rows with no section come first. */
export function doorNavGroups(items: readonly DoorNavItem[]): { section: string | null; items: DoorNavItem[] }[] {
  const groups = new Map<string | null, DoorNavItem[]>();
  for (const item of items) {
    const key = item.section ?? null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  const loose = groups.get(null);
  groups.delete(null);
  return [...(loose ? [{ section: null, items: loose }] : []), ...[...groups].map(([section, rows]) => ({ section, items: rows }))];
}

/** The BuildDog theme that a door is drawn in on the phone, by the phone's scheme. */
export function doorThemeId(dark: boolean): string {
  return dark ? "builddog-dark" : "builddog-light";
}

/** The theme that a door's frame is handed: the same colours that the desktop sends for that theme. */
export function doorTheme(themeId: string): ExtensionFrameTheme {
  return EXTENSION_FRAME_THEMES[themeId] ?? { colorScheme: "dark", tokens: {} };
}

const escapeText = (value: string) => value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");

/**
 * The page that the WebView loads: the phone's own wrapper around the door's
 * frame, as a browser tab's `ext-frame-host` wrapper is. It holds the frame's
 * document as text, and `DOOR_PAGE_BRIDGE` puts that document in a frame
 * that is sandboxed with `allow-scripts` alone, so that the extension's code
 * runs in an opaque origin with no reach into this page.
 *
 * The wrapper's policy is the frame's own (`EXTENSION_FRAME_CSP`). The frame
 * inherits it, so it adds nothing to what the frame may do, and its
 * `frame-src 'none'` keeps the frame from being navigated anywhere. The
 * wrapper runs no script of its own: the bridge is injected by the WebView.
 */
export function doorPageHtml(frameHtml: string, theme: ExtensionFrameTheme): string {
  const background = (theme.tokens["--bg-surface"] ?? "").replace(/[^#(),.%\w\s-]/gu, "");
  return [
    "<!doctype html>",
    `<html class="${theme.colorScheme}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="${EXTENSION_FRAME_CSP}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">',
    `<style>html,body{margin:0;height:100%;overflow:hidden${background ? `;background:${background}` : ""}}iframe{display:block;width:100%;height:100%;border:0}textarea{display:none}</style>`,
    "</head><body>",
    `<textarea id="door-document">${escapeText(frameHtml)}</textarea>`,
    "</body></html>",
  ].join("\n");
}

/**
 * The bridge that the WebView injects into the wrapper once it has loaded,
 * before the frame exists, so that it hears the frame's first message:
 *
 * - It makes the sandboxed frame from the document that the wrapper holds.
 * - What the frame posts to its window (the bridge's envelope, `se: 1`) goes
 *   to the app as JSON, from that frame alone.
 * - The app hands the frame a message through `window.__door`, which only
 *   the app's own injected script can reach: the frame's opaque origin
 *   cannot touch this page.
 * - A second load of the frame means its document was left, and the app
 *   closes the door, as a desktop window does.
 */
export const DOOR_PAGE_BRIDGE = `(function () {
  if (window.__door) return;
  var source = document.getElementById('door-document');
  if (!source) return;
  var frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  window.addEventListener('message', function (event) {
    if (!frame.contentWindow || event.source !== frame.contentWindow) return;
    var data = event.data;
    if (!data || typeof data !== 'object' || data.se !== 1) return;
    var text;
    try { text = JSON.stringify(data) } catch (_) { return }
    window.ReactNativeWebView.postMessage(text);
  });
  var loads = 0;
  frame.addEventListener('load', function () {
    loads += 1;
    if (loads > 1) window.ReactNativeWebView.postMessage('{"door":"left"}');
  });
  window.__door = function (message) {
    if (frame.contentWindow) frame.contentWindow.postMessage(message, '*');
  };
  frame.srcdoc = source.value;
  source.parentNode.removeChild(source);
  document.body.appendChild(frame);
})();
true;`;

/** The script that hands the frame one message: JSON, which is a JavaScript literal once its line separators are escaped. */
export function doorDeliverScript(message: unknown): string {
  const payload = JSON.stringify(message).replace(/\u2028/gu, "\\u2028").replace(/\u2029/gu, "\\u2029");
  return `window.__door && window.__door(${payload});true;`;
}

/**
 * Which loads the door's WebView may make: the wrapper itself, once, as the
 * app's other sandboxed pages are gated (`htmlSandbox.ts`, whose
 * `noteLoadStart` stops a second top-level load), and its frame's document,
 * which the wrapper writes in (`about:srcdoc`). Anything else, at the top or
 * in a frame, is refused. iOS asks about a frame's loads as well as the
 * top's; Android asks about the top alone.
 */
export function createDoorNavigationGate(): SandboxNavigationGate & {
  allowRequest(request: { url: string; isTopFrame?: boolean }): boolean;
} {
  const gate = createSandboxNavigationGate();
  return {
    ...gate,
    allowRequest({ url, isTopFrame }) {
      if (isTopFrame === false) return url === "about:srcdoc" || url === "about:blank";
      return gate.allow(url);
    },
  };
}
