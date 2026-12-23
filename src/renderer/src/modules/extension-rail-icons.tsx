import React, { useEffect, useState } from 'react'

import type { ExtensionContent, StudioExtensionContentRequest } from '../../../../packages/studio-protocol/src/public'
import { extensionsApi } from '../studio/extensions'
import type { SurfaceIconComponent } from './renderer-host'

// A door's glyph on the app rail: the SVG image that the extension ships
// (`railIcon` in extension.json). One drawn in a single colour takes the ink
// that Home and the rail's other glyphs have, so it is as bright as they are
// on every theme. One with more colours keeps them.
//
// An SVG can carry scripts, event handlers and links, so its markup never
// enters the page. The Studio that the window draws reads the file, holds it
// to the bytes the extension was verified with, and sends it as a data URL
// (`extension.content`, kind `railIcon`). The window only ever puts that URL in
// an `<img>` or in a CSS mask, which both draw an SVG as a still picture and
// run none of it. The
// same request reaches whichever machine the window belongs to, so a paired
// window and a browser tab draw the glyph as the desktop's own window does. A
// door of a WSL distribution's or an SSH machine's server is read from that
// server (machine-doors.tsx), which holds its glyph to its own bytes.

const SVG_DATA_URL_PREFIX = 'data:image/svg+xml;base64,'

// One fetch per glyph and revision of its extension. A failed fetch is
// forgotten, so the next time the rail draws, it asks again.
const sources = new Map<string, Promise<string | null>>()
const settled = new Map<string, string>()

function sourceKey(moduleId: string, doorId: string, revision: string): string {
  return JSON.stringify([moduleId, doorId, revision])
}

/**
 * Whether a glyph is drawn in one colour: its root names a fill, and every
 * fill and stroke in it is that one colour or none. Anything that could bring
 * another colour (a style, a gradient, an image) makes it a picture.
 */
export function isOneColourGlyph(src: string): boolean {
  let svg: string
  try {
    svg = atob(src.slice(SVG_DATA_URL_PREFIX.length))
  } catch {
    return false
  }
  if (/<style|\sstyle\s*=|url\(|<image|<foreignObject|<use/i.test(svg)) return false
  // Without a fill on the root, a shape that names none is drawn black.
  if (!/<svg\b[^>]*\sfill\s*=/i.test(svg)) return false
  const colours = new Set<string>()
  for (const match of svg.matchAll(/\s(?:fill|stroke)\s*=\s*["']([^"']*)["']/gi)) {
    const colour = match[1]!.trim().toLowerCase()
    if (colour !== 'none' && colour !== 'transparent') colours.add(colour)
  }
  return colours.size === 1
}

/** Where a glyph is read from: the window's own Studio, unless the door is another server's. */
export type RailIconReader = (request: StudioExtensionContentRequest) => Promise<ExtensionContent>

const readWindowContent: RailIconReader = (request) => extensionsApi.extensionContent(request)

/**
 * The data URL of a door's rail glyph, or null when the Studio does not serve
 * it. `cacheKey` is the door's module in this window, which differs from the
 * extension's id for another server's door; `moduleId` is the id there.
 */
export function railIconSource(
  moduleId: string,
  doorId: string,
  revision: string,
  read: RailIconReader = readWindowContent,
  cacheKey: string = moduleId,
): Promise<string | null> {
  const key = sourceKey(cacheKey, doorId, revision)
  let source = sources.get(key)
  if (!source) {
    source = read({ moduleId, kind: 'railIcon', id: doorId })
      .then((content) =>
        // Anything but an SVG data URL is not put in the page at all.
        content.kind === 'railIcon' && content.src.startsWith(SVG_DATA_URL_PREFIX) ? content.src : null,
      )
      .catch(() => null)
      .then((src) => {
        if (src === null) sources.delete(key)
        else settled.set(key, src)
        return src
      })
    sources.set(key, source)
  }
  return source
}

/** Forget every fetched glyph: for tests. */
export function resetRailIconSources(): void {
  sources.clear()
  settled.clear()
}

/**
 * The rail glyph of one door. Until its image arrives, or when it cannot be
 * had, the square shows the door's own glyph from BuildDog's set, so the
 * square is never blank and still opens the door.
 */
export function extensionRailIcon(options: {
  moduleId: string
  doorId: string
  revision: string
  Fallback: SurfaceIconComponent
  /** Another server's door: where its glyph is read, and the door's module in this window. */
  read?: RailIconReader
  cacheKey?: string
}): SurfaceIconComponent {
  const { moduleId, doorId, revision, Fallback, read = readWindowContent, cacheKey = moduleId } = options
  const key = sourceKey(cacheKey, doorId, revision)
  return function ExtensionRailIcon({ className }: { className?: string }) {
    const [src, setSrc] = useState<string | null>(() => settled.get(key) ?? null)
    useEffect(() => {
      if (src !== null) return
      let live = true
      void railIconSource(moduleId, doorId, revision, read, cacheKey).then((next) => {
        if (live && next !== null) setSrc(next)
      })
      return () => {
        live = false
      }
    }, [src])
    if (src === null) return <Fallback className={className} />
    if (isOneColourGlyph(src))
      return (
        <span
          aria-hidden="true"
          className={`inline-block bg-current ${className ?? ''}`}
          style={{ mask: `url("${src}") center / contain no-repeat` }}
        />
      )
    return <img src={src} alt="" aria-hidden="true" draggable={false} className={className} />
  }
}
