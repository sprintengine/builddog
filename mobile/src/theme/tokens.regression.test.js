/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build/mobile");
const {
  space,
  radius,
  iconSize,
  controlSize,
  hitTargetMin,
  touchSlop,
  focusRing,
  fontWeight,
  typography,
  themes,
  raisedControl,
  floatingControl,
  raisedCard,
} = require(path.join(buildRoot, "src/theme/tokens.js"));

// A rename moved every scale export onto its `--sem-*` counterpart and codemodded
// ~400 call sites. The rename was only safe because each of the phone's six old
// spacing steps landed EXACTLY on a design-system step — so this pins the mapping
// that made it value-preserving. If a step ever moves, the rename stops being a
// rename and becomes a visual change nobody asked for.
test("the spacing rename was value-preserving, step for step", () => {
  assert.equal(space["2xs"], 4, "was spacing.xs");
  assert.equal(space.sm, 8, "was spacing.sm");
  assert.equal(space.lg, 12, "was spacing.md");
  assert.equal(space.xl, 16, "was spacing.lg");
  assert.equal(space["3xl"], 24, "was spacing.xl");
  assert.equal(space["4xl"], 32, "was spacing.xxl");
});

test("the space scale is the design system's ten steps, on the 2px grid", () => {
  assert.deepEqual(Object.values(space), [2, 4, 6, 8, 10, 12, 16, 20, 24, 32]);
  for (const value of Object.values(space)) {
    assert.equal(value % 2, 0, `${value} is off the 2px grid`);
  }
});

test("radius carries the system's four semantic names, at the site's values, and the composer's two", () => {
  // rounded-full chips, rounded-md controls, rounded-xl cards/sheets, rounded-2xl hero;
  // then the message box and the context strip under it, the desktop's
  // `--sem-radius-composer` and `--sem-radius-composer-strip`.
  assert.deepEqual(radius, { chip: 999, control: 8, overlay: 12, shell: 16, composer: 22 });
});

// The pointer scale's control heights are mouse targets. Every touch control must
// clear the hit-target floor, so the compact ramp lifts all three — and `md`
// landing exactly on the floor is the load-bearing part.
test("every control height clears the touch hit-target floor", () => {
  assert.equal(hitTargetMin, 44, "44pt is the iOS HIG minimum; the pointer scale's 24 is a mouse target");
  for (const [step, value] of Object.entries(controlSize)) {
    assert.ok(value >= 36, `control ${step} (${value}) is too small to press comfortably`);
  }
  assert.equal(controlSize.md, hitTargetMin, "the largest control IS the floor");
});

// The offset exists because borderFocus and accentPrimary are the same hue: drawn
// tight against an accent-filled control the ring has nothing to contrast with.
test("the focus ring is never drawn at a zero offset", () => {
  assert.ok(focusRing.offset > 0);
  assert.ok(focusRing.width > 0);
});

test("the compact type ramp is the five system steps, and body clears the 13px floor", () => {
  assert.deepEqual(Object.keys(typography), ["title", "heading", "body", "meta", "micro"]);
  assert.ok(typography.body.fontSize >= 13, "principles.md floors primary content at font.size.body");
  assert.equal(typography.heading.fontSize, typography.body.fontSize, "heading collapses onto body; weight separates them");
});

test("the font weights stay within the system's three", () => {
  assert.equal(Object.keys(fontWeight).length, 3);
});

test("all four themes define every colour token, including the design-system ones", () => {
  assert.deepEqual(Object.keys(themes).sort(), ["builddog-dark", "builddog-light", "dark", "light"]);
  const names = Object.keys(themes.dark.colors).sort();
  for (const [name, theme] of Object.entries(themes)) {
    assert.equal(theme.name, name);
    assert.deepEqual(Object.keys(theme.colors).sort(), names, `${name} names the same tokens as Dark`);
    for (const token of names) assert.ok(theme.colors[token], `${name} is missing ${token}`);
  }
});

test("the icon ramp keeps the system's three upper steps", () => {
  assert.equal(iconSize.sm, 16);
  assert.equal(iconSize.md, 18);
  assert.equal(iconSize.lg, 22);
  assert.equal(iconSize.xs, 14, "the one compact divergence: 14 against the pointer scale's 13");
});

// The composer's chips (36), the access tag (32), a picture's remove cross (22)
// and a pull request's mark (one 18pt line) are drawn under the floor; each
// pads out to it, and a side already wide enough reaches into no neighbour.
test("a control drawn under the hit-target floor pads out to it, and only where it falls short", () => {
  for (const drawn of [18, 22, 32, 36]) {
    const slop = touchSlop(drawn, drawn);
    assert.ok(drawn + slop.top + slop.bottom >= hitTargetMin, `${drawn} tall reaches ${drawn + slop.top + slop.bottom}`);
    assert.ok(drawn + slop.left + slop.right >= hitTargetMin, `${drawn} wide reaches ${drawn + slop.left + slop.right}`);
  }
  assert.deepEqual(touchSlop(36), { top: 4, bottom: 4, left: 0, right: 0 });
  assert.deepEqual(touchSlop(hitTargetMin, 120), { top: 0, bottom: 0, left: 0, right: 0 });
});

// The conversation, and New, sit on the app's own ground, as on the desktop;
// the composer on the raised paper; the bubble and a command's output on the
// raised control's fill.
test("the conversation sits on the app's ground, with the composer and the bubble above it", () => {
  for (const [name, { colors }] of Object.entries(themes)) {
    assert.equal(colors.agentSurface, colors.bgApp, `${name}: the ground`);
    assert.equal(colors.composerSurface, colors.bgSurfaceRaised, `${name}: the composer`);
    assert.equal(colors.agentInset, colors.controlFill, `${name}: the bubble`);
    assert.notEqual(colors.controlFill, colors.agentSurface, `${name}: a control stands off the ground`);
  }
});

test("the raised helpers give a control a fill, a hairline and the theme's lift", () => {
  for (const [name, theme] of Object.entries(themes)) {
    for (const [helper, shadow] of [[raisedControl, "lift"], [floatingControl, "float"], [raisedCard, "lift"]]) {
      const style = helper(theme);
      assert.equal(style.borderWidth, 1, name);
      assert.equal(style.borderColor, theme.colors.cardRing, name);
      assert.equal(style.boxShadow, theme.depth[shadow], name);
    }
    // The lit top edge does the lifting in a dark theme, where a black shadow is lost.
    assert.match(theme.depth.lift, /^inset 0 1px 0 rgba\(255, 255, 255/u, name);
  }
});

test("only the BuildDog themes carry paintings", () => {
  for (const [name, theme] of Object.entries(themes)) {
    assert.equal(Boolean(theme.painting), name.startsWith("builddog-"), name);
  }
});

const channel = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
function luminance(hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/iu);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("words clear 4.5:1 on every ground they are set on, in all four themes", () => {
  const failures = [];
  for (const [name, { colors }] of Object.entries(themes)) {
    const pairs = [["buttonInk", "buttonBg"], ["textOnAccent", "accentFill"], ["inverseInk", "inverseBg"]];
    for (const ink of ["textPrimary", "textDefault", "textMuted", "textSubtle"]) {
      for (const ground of ["bgApp", "bgSurface", "bgSurfaceRaised", "bgHover", "controlFill"]) pairs.push([ink, ground]);
    }
    for (const [ink, ground] of pairs) {
      const ratio = contrast(colors[ink], colors[ground]);
      if (ratio < 4.5) failures.push(`${name} ${ink} on ${ground} = ${ratio.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(failures, []);
});

// The light on a card, a bubble or a row that a panel asked for lies over it
// (`placeLight.tsx`): a wash on the ground and the words alike, inside an edge.
test("the light over a card is seen, and its words are still read, in all four themes", () => {
  const over = (wash, hex) => {
    const [r, g, b, alpha] = wash.match(/[\d.]+/gu).map(Number);
    const mixed = [r, g, b].map((value, i) => Math.round(value * alpha + parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) * (1 - alpha)));
    return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  };
  for (const [name, { colors }] of Object.entries(themes)) {
    const lit = (token) => over(colors.toneNeutralSoft, colors[token]);
    assert.ok(contrast(lit("bgSurfaceRaised"), colors.bgSurfaceRaised) >= 1.2, `${name}: the wash is seen`);
    assert.ok(contrast(colors.textSubtle, colors.agentSurface) >= 3, `${name}: the edge is seen`);
    for (const ink of ["textPrimary", "textDefault", "textMuted"])
      assert.ok(contrast(lit(ink), lit("bgSurfaceRaised")) >= 4.5, `${name}: ${ink} is read`);
    assert.ok(contrast(lit("textPrimary"), lit("controlFill")) >= 4.5, `${name}: the person's own words are read`);
  }
});
