/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// The phone and the desktop are one design system. This reads the desktop's
// tokens and its two BuildDog theme files, compares every value that the phone
// shares with them by name, and holds the list of places where the phone
// differs on purpose. A value that drifts fails here. So does an entry in the
// list whose difference has gone, so the list stays true.

const repoRoot = path.resolve(__dirname, "../../..");
const tokensFile = require(path.join(repoRoot, "design-system/foundations/tokens.tokens.json"));
const themeFiles = {
  "builddog-dark": require(path.join(repoRoot, "src/shared/themes/builddog-dark.json")),
  "builddog-light": require(path.join(repoRoot, "src/shared/themes/builddog-light.json")),
};
const { themes, space, radius, iconSize, fontWeight } = require(
  path.resolve(__dirname, "../../.mobile-test-build/mobile/src/theme/tokens.js"),
);

const SMALL_WORDS = "The phone sets 12 to 14px words in this ink on every ground, so it is a step stronger, for 4.5:1.";
const FAINT_WORDS = "The phone sets the words of a disabled control in this ink, so it is a step stronger, for 3:1.";
const GLYPH_FLOOR = "The desktop's hue falls under the 3:1 floor for a glyph on this theme's selected row.";
const RING = "The phone's ring stands off the control by 2pt, and a softer ring reads there without shouting.";
const TINTED_ROW = "A chat row's title wears this ink on its own wash, so it is a step deeper, for 4.5:1.";

const WASH = "The wash is the phone's own deeper tone, thinned.";

/** Every colour on the phone that differs from the desktop's of the same name, and why. */
const DIFFERENT_COLOURS = {
  light: {
    textMuted: SMALL_WORDS,
    textSubtle: SMALL_WORDS,
    textDisabled: FAINT_WORDS,
    borderFocus: RING,
    toneNeutral: SMALL_WORDS,
    toneGood: TINTED_ROW,
    toneWarn: TINTED_ROW,
    toneNeutralSoft: WASH,
    toneGoodSoft: WASH,
    toneWarnSoft: WASH,
    toneErrorSoft: "A step thinner, so that the words on it keep 4.5:1.",
  },
  dark: {
    textSubtle: SMALL_WORDS,
    textDisabled: FAINT_WORDS,
    borderFocus: RING,
    toneNeutral: SMALL_WORDS,
    toneNeutralSoft: WASH,
  },
  "builddog-light": {
    textSubtle: SMALL_WORDS,
    accentPrimary: "The phone sets words in the accent, so its ink is the file's toneAccent. Fills keep the file's accent.",
    toneGood: TINTED_ROW,
    toneWarn: TINTED_ROW,
    toneMerged: GLYPH_FLOOR,
    markViolet: GLYPH_FLOOR,
    markRed: GLYPH_FLOOR,
    pillSkills: GLYPH_FLOOR,
    quoteInk: SMALL_WORDS,
  },
  "builddog-dark": {
    textMuted: SMALL_WORDS,
    textSubtle: SMALL_WORDS,
    textDisabled: FAINT_WORDS,
    toneMerged: GLYPH_FLOOR,
    markViolet: GLYPH_FLOOR,
  },
};

/** The scale steps that differ, and why. */
const DIFFERENT_STEPS = {
  "radius.chip": "The phone's chips are pills.",
  "radius.shell": "The bubble and a page's largest card are rounder, as they are held closer.",
  "radius.composer": "The message box is taller on the phone, so its corner is larger.",
  "icon.size.xs": "13px is too small to make out on a phone.",
};

/** A name in tokens.tokens.json, where the phone's differs from its camel case. */
const PHONE_NAMES = {
  "accent.primary": "accentPrimary",
  "accent.hover": "accentPrimaryHover",
  "accent.soft": "accentPrimarySoft",
  "accent.soft-strong": "accentPrimarySoftStrong",
  "status.neutral": "toneNeutral",
  "status.good": "toneGood",
  "status.warn": "toneWarn",
  "status.danger": "toneError",
  "status.merged": "toneMerged",
  "status.neutral-soft": "toneNeutralSoft",
  "status.good-soft": "toneGoodSoft",
  "status.warn-soft": "toneWarnSoft",
  "status.danger-soft": "toneErrorSoft",
  "overlay.scrim": "overlayScrim",
};

/** A name in a theme file, where the phone's differs. */
const THEME_FILE_NAMES = {
  overlay: "overlayScrim",
  textStrong: "textPrimary",
  accent: "accentPrimary",
  accentHover: "accentPrimaryHover",
  accentSoft: "accentPrimarySoft",
  accentSoftStrong: "accentPrimarySoftStrong",
};

const camel = (name) => name.replace(/[.-](\w)/gu, (_, letter) => letter.toUpperCase());
/** One spelling for a value: lower case, no spaces, and no trailing zero on a decimal. */
const plain = (value) =>
  String(value)
    .toLowerCase()
    .replace(/\s/gu, "")
    .replace(/(\.\d*?)0+(?!\d)/gu, "$1");

function tokenAt(name) {
  return name.split(".").reduce((node, key) => node?.[key], tokensFile);
}
/** A token's value in one mode, through its references. */
function resolve(name, mode) {
  const token = tokenAt(name);
  assert.ok(token, `${name} is in tokens.tokens.json`);
  const value = token.$extensions?.["com.builddog"]?.modes?.[mode] ?? token.$value;
  const reference = typeof value === "string" ? /^\{(.+)\}$/u.exec(value) : null;
  return reference ? resolve(reference[1], mode) : value;
}
function leaves(node, trail = []) {
  return Object.entries(node).flatMap(([key, value]) => {
    if (key.startsWith("$") || typeof value !== "object" || value === null) return [];
    return "$value" in value ? [[...trail, key].join(".")] : leaves(value, [...trail, key]);
  });
}

/** Reads the list both ways: nothing unlisted, and nothing listed that no longer differs. */
function holds(where, pairs, listed) {
  const failures = [];
  const differing = new Set();
  for (const [name, phone, desktop] of pairs) {
    if (plain(phone) === plain(desktop)) continue;
    differing.add(name);
    if (!listed[name]) failures.push(`${where} ${name}: the phone has ${phone}, the desktop ${desktop}`);
  }
  for (const name of Object.keys(listed)) {
    if (!differing.has(name)) failures.push(`${where} ${name} is listed as different, and is not`);
  }
  assert.deepEqual(failures, []);
}

const colourTokens = leaves(tokensFile.sem.color).map((name) => [name, PHONE_NAMES[name] ?? camel(name)]);

test("Dark and Light carry the desktop's colours", () => {
  for (const mode of ["light", "dark"]) {
    const { colors } = themes[mode];
    const pairs = colourTokens
      .filter(([, phone]) => phone in colors)
      .map(([desktop, phone]) => [phone, colors[phone], resolve(`sem.color.${desktop}`, mode)]);
    assert.ok(pairs.length > 50, `${pairs.length} colours are shared by name`);
    holds(mode, pairs, DIFFERENT_COLOURS[mode]);
  }
});

test("the BuildDog themes carry their theme files' colours, and the marks of their scheme", () => {
  for (const [name, file] of Object.entries(themeFiles)) {
    const { colors } = themes[name];
    // The hues that no theme file sets are the scheme's own, as on the desktop.
    const pairs = new Map(
      colourTokens
        .filter(([, phone]) => /^(mark|pill|chart|quote|toneMerged|timeline)/u.test(phone) && phone in colors)
        .map(([desktop, phone]) => [phone, [phone, colors[phone], resolve(`sem.color.${desktop}`, file.scheme)]]),
    );
    for (const [key, value] of Object.entries(file.colors)) {
      const phone = THEME_FILE_NAMES[key] ?? key;
      if (phone in colors) pairs.set(phone, [phone, colors[phone], value]);
    }
    holds(name, [...pairs.values()], DIFFERENT_COLOURS[name]);
    assert.equal(colors.accentFill, file.colors.accent, `${name}: a filled control wears the file's accent`);
  }
});

test("the raised primary, the segmented thumb and the toast cast the desktop's shadows", () => {
  // The lift is not here: the phone's is stronger on purpose, because a
  // finger has no hover to say that a thing is a control.
  for (const [name, theme] of Object.entries(themes)) {
    const mode = theme.isDark ? "dark" : "light";
    for (const [phone, desktop] of [["primary", "control-primary"], ["thumb", "control-thumb"], ["toast", "toast"]]) {
      assert.equal(plain(theme.depth[phone]), plain(resolve(`sem.shadow.${desktop}`, mode)), `${name} ${phone}`);
    }
  }
});

test("the space, corner, icon and weight steps are the desktop's", () => {
  const pairs = [];
  const compare = (group, scale) => {
    for (const [step, value] of Object.entries(scale)) {
      const token = tokenAt(`sem.${group}.${step.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}`);
      if (token?.$value !== undefined) pairs.push([`${group}.${step}`, String(value), String(token.$value).replace("px", "")]);
    }
  };
  compare("space", space);
  compare("radius", radius);
  compare("icon.size", iconSize);
  compare("font.weight", fontWeight);
  assert.ok(pairs.length >= 20, `${pairs.length} steps are shared by name`);
  holds("the scale's", pairs, DIFFERENT_STEPS);
});
