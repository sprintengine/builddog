// The font packages name each font more than once in their stylesheets: as
// WOFF2, and as WOFF or TrueType for browsers that cannot read WOFF2. Every
// browser that runs this app reads WOFF2 and never asks for the others, so a
// build leaves them out (renderer.vite.config.ts). A font that comes in one
// format alone keeps it, as the code editor's icon font does.

// A small WOFF2 is written into the stylesheet itself, as a `data:` URL, so the
// first address is known by its format and not by its name.
const WOFF2_WITH_FALLBACKS =
  /(url\([^)]+\)\s*format\((["']?)woff2\2\))((?:\s*,\s*url\([^)]+\)\s*format\((["']?)(?:woff|truetype)\4\))+)/gu

/** A built stylesheet without the fallbacks of its WOFF2 fonts, and the file names of those fallbacks. */
export function withoutFontFallbacks(css: string): { css: string; dropped: string[] } {
  const dropped: string[] = []
  const kept = css.replace(WOFF2_WITH_FALLBACKS, (_all, woff2: string, _quote: string, fallbacks: string) => {
    for (const [, file] of fallbacks.matchAll(/([^/("']+\.(?:woff|ttf))["']?\)/gu)) dropped.push(file!)
    return woff2
  })
  return { css: kept, dropped }
}
