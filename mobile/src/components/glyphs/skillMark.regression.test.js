/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// A skill's mark on the phone is the desktop's: the glyph comes from the
// shared timeline package's `skillGlyph`, and the paint is the desktop's
// `color-mix` worked out by hand. These hold the phone to both, and hold the
// quieter shape's ink to the 3:1 floor a glyph needs.

const repoRoot = path.resolve(__dirname, "../../..");
const buildRoot = path.join(repoRoot, ".mobile-test-build");
const { skillMarkPaint, mixHex, skillLogoGlyphSize } = require(
  path.join(buildRoot, "mobile/src/components/glyphs/skillMarkLogic.js"),
);
const { pickConversationSkillArtwork: skillMarkArtwork } = require(
  path.join(buildRoot, "packages/conversation-protocol/src/skillArtwork.js"),
);
const { skillGlyph } = require(path.join(buildRoot, "packages/conversation-timeline/src/skillGlyphs.js"));
const { themes } = require(path.join(buildRoot, "mobile/src/theme/tokens.js"));
const { glyphSurfaces, nonTextContrastFloor } = require(
  path.join(buildRoot, "mobile/src/components/glyphs/lifecycleTone.js"),
);

const THEMES = Object.fromEntries(Object.entries(themes).map(([name, theme]) => [name, theme.colors]));
const darkColors = themes.dark.colors;

test("the phone picks the desktop's glyph for a name", () => {
  for (const [name, id] of [
    ["security-review", "shield"],
    ["code-review", "eye"],
    ["babysit-pr", "pull-request"],
    ["acme:containerize-the-product", "cube"],
    ["grill-me", "dice"],
  ]) {
    const { pick } = skillMarkPaint(name, darkColors);
    assert.equal(pick.glyph.id, id, name);
    assert.equal(pick.glyph, skillGlyph(name).glyph, `${name}: the same glyph object the desktop reads`);
  }
});

test("a glyph a word picked wears the Skills pink; a hashed shape sits a shade quieter", () => {
  for (const colors of Object.values(THEMES)) {
    const word = skillMarkPaint("code-review", colors);
    const shape = skillMarkPaint("grill-me", colors);
    assert.equal(word.ink, colors.pillSkills);
    assert.match(word.ground, /, 0\.14\)$/u);
    assert.equal(shape.ink, mixHex(colors.pillSkills, colors.textMuted, 0.75));
    assert.notEqual(shape.ink, word.ink);
    assert.match(shape.ground, /, 0\.07\)$/u);
  }
  assert.equal(mixHex("#ffffff", "#000000", 0.75), "#bfbfbf");
});

// The tile's ground is the pink at a strength over whatever the row sits on.
function over(surfaceHex, pinkHex, alpha) {
  return mixHex(pinkHex, surfaceHex, alpha);
}

const channel = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("both inks clear the 3:1 glyph floor on their tile, on every surface, in every theme", () => {
  const failures = [];
  for (const [themeName, colors] of Object.entries(THEMES)) {
    for (const surface of glyphSurfaces) {
      if (!/^#[0-9a-f]{6}$/iu.test(colors[surface])) continue;
      for (const [kind, name, alpha] of [
        ["word", "code-review", 0.14],
        ["shape", "grill-me", 0.07],
      ]) {
        const { ink } = skillMarkPaint(name, colors);
        const ratio = contrast(ink, over(colors[surface], colors.pillSkills, alpha));
        if (ratio < nonTextContrastFloor) failures.push(`${themeName} ${kind} on ${surface} = ${ratio.toFixed(2)}:1`);
      }
    }
  }
  assert.deepEqual(failures, [], failures.join("\n"));
});

test("a plugin's skill wears its plugin's glyph first, then its https picture, as on the desktop", () => {
  assert.deepEqual(skillMarkArtwork({ icon: "🛰️", logo: "https://example.com/t.png" }), { kind: "glyph", glyph: "🛰️" });
  assert.deepEqual(skillMarkArtwork({ logo: "https://example.com/t.png" }), {
    kind: "image",
    url: "https://example.com/t.png",
  });
  // Only https, on the phone as on the desktop; and a path is not a glyph.
  assert.equal(skillMarkArtwork({ logo: "http://example.com/t.png" }), null);
  assert.equal(skillMarkArtwork({ icon: "./icon.png" }), null);
  assert.equal(skillMarkArtwork(undefined), null);
  // One emoji fills more of the tile than two letters do.
  assert.equal(skillLogoGlyphSize("🛰️", 28), 16);
  assert.equal(skillLogoGlyphSize("AI", 28), 12);
});
