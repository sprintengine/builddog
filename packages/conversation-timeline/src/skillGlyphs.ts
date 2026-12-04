// A mark for every skill that has no logo of its own, read off its name alone,
// so a skill looks the same on this computer, a paired machine and the phone
// with nothing stored or sent (owner ruling 2026-12-03, round 2).
//
// Two sets, and the hash only ever reaches the second:
//
//   1. Fifty glyphs that mean something, each tagged with words. A skill whose
//      name holds one of a glyph's words wears that glyph: a skill called
//      `containerize-the-product` wears the cube. The list runs from specific
//      to generic, and when several words match, the glyph higher in the list
//      wins, so `security-review` gets the shield rather than the eye and
//      `code-review` the eye rather than the braces. Each word belongs to
//      exactly one glyph, and a word in a glyph's list always picks it.
//   2. Thirty-nine shapes that mean nothing. A name no word matches is hashed
//      (FNV-1a) to one of them. Because the hash never lands on a glyph with
//      words, nothing looks like it is about containers by chance. Repeats
//      among the shapes are accepted: stable beats unique.
//
// Only the name is read, never the description, which is long and gets
// edited. The name is the part after its last `:`, so a `plugin:` prefix never
// counts and `plugin:review` looks like `review`. It is split at `-`, `_`,
// spaces, dots and capitals, and lower-cased. A trailing `s` is ignored. A
// word of five or more letters also matches longer words that start with it
// (`container` matches `containerize`); shorter ones match whole words only,
// so `pr` never matches `prompts`.
//
// Changing a word list can change a skill's glyph, and so can renaming a
// skill; both are accepted. The drawings are on the design system's 24 grid
// and are mirrored, one file each, in `design-system/glyphs/skill-*.svg`.

/** One element of a drawing on the 24 grid, stroked in the mark's ink. */
export type SkillGlyphShape =
  | { readonly kind: 'path'; readonly d: string }
  | {
      readonly kind: 'rect'
      readonly x: number
      readonly y: number
      readonly width: number
      readonly height: number
      readonly rx?: number
    }
  | { readonly kind: 'circle'; readonly cx: number; readonly cy: number; readonly r: number; readonly dash?: string }
  | {
      readonly kind: 'ellipse'
      readonly cx: number
      readonly cy: number
      readonly rx: number
      readonly ry: number
      readonly transform?: string
    }

/** A glyph that means something, and the words that pick it. */
export type SkillWordGlyph = {
  /** Kebab-case; its asset is `design-system/glyphs/skill-<id>.svg`. */
  readonly id: string
  readonly words: readonly string[]
  readonly shapes: readonly SkillGlyphShape[]
}

/** A shape that means nothing, reached only by the hash. */
export type SkillShapeGlyph = {
  /** Kebab-case; its asset is `design-system/glyphs/skill-shape-<id>.svg`. */
  readonly id: string
  readonly shapes: readonly SkillGlyphShape[]
}

/** The design system's 24-grid stroke (`iconStroke`). */
export const SKILL_GLYPH_STROKE = 1.7

/** The 24 grid every drawing here is on. */
export const SKILL_GLYPH_VIEWBOX = '0 0 24 24'

/**
 * The mark a skill wears when it has no logo: a glyph a word in its name
 * picked (with the word that matched and the glyph's word it matched), or a
 * shape its name hashed to.
 */
export type SkillGlyphPick =
  | { readonly kind: 'word'; readonly glyph: SkillWordGlyph; readonly word: string; readonly key: string }
  | { readonly kind: 'shape'; readonly glyph: SkillShapeGlyph }

/** The name a skill is matched and hashed by: the part after its last `:`, trimmed. */
export function skillGlyphName(name: string): string {
  return name.slice(name.lastIndexOf(':') + 1).trim()
}

/** The words of a skill's name, lower-cased, in order. */
export function skillNameWords(name: string): string[] {
  return (
    skillGlyphName(name)
      .replace(/([a-z0-9])([A-Z])/gu, '$1 $2')
      // A run of capitals ends where the next word starts: `APIReview` is `API Review`.
      .replace(/([A-Z]+)([A-Z][a-z])/gu, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/u)
      .filter(Boolean)
  )
}

// A word of the name matches a glyph's word when they are equal, when the
// name's word is it with an `s` on the end, or, for a glyph word of five or
// more letters, when the name's word starts with it.
//
// A word that is in a glyph's list always picks that glyph: an exact match
// anywhere in the list outranks a prefix match higher up. Without that, a
// prefix would take words listed lower down (`serve` would give `server` the
// play glyph, `check` would give `checklist` the eye), and "each word belongs
// to exactly one glyph" would not be true of what is drawn.
const PREFIX_MIN = 5

type WordPick = { index: number; key: string }

let exactWords: Map<string, WordPick> | null = null

function exactPick(word: string): WordPick | undefined {
  if (!exactWords) {
    exactWords = new Map()
    SKILL_WORD_GLYPHS.forEach((glyph, index) => {
      for (const key of glyph.words) if (!exactWords!.has(key)) exactWords!.set(key, { index, key })
    })
  }
  return exactWords.get(word) ?? (word.endsWith('s') ? exactWords.get(word.slice(0, -1)) : undefined)
}

function prefixPick(word: string): WordPick | undefined {
  for (let index = 0; index < SKILL_WORD_GLYPHS.length; index += 1) {
    for (const key of SKILL_WORD_GLYPHS[index]!.words) {
      if (key.length >= PREFIX_MIN && word.startsWith(key)) return { index, key }
    }
  }
  return undefined
}

/** FNV-1a, 32-bit, over the code points of the lower-cased text. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5
  for (const char of text.toLowerCase()) {
    hash ^= char.codePointAt(0) ?? 0
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash >>> 0
}

/**
 * The glyph a skill wears when it has no logo of its own. Pure: every client
 * gets the same answer for the same name.
 */
export function skillGlyph(name: string): SkillGlyphPick {
  // Each word picks its glyph; the glyph highest in the list wins, and of the
  // words that picked it, the first in the name is the one reported.
  let best: (WordPick & { word: string }) | null = null
  for (const word of skillNameWords(name)) {
    const pick = exactPick(word) ?? prefixPick(word)
    if (pick && (!best || pick.index < best.index)) best = { ...pick, word }
  }
  if (best) return { kind: 'word', glyph: SKILL_WORD_GLYPHS[best.index]!, word: best.word, key: best.key }
  const index = fnv1a(skillGlyphName(name)) % SKILL_SHAPE_GLYPHS.length
  return { kind: 'shape', glyph: SKILL_SHAPE_GLYPHS[index]! }
}

// The word glyphs in priority order, specific first: when two match, the
// earlier one wins.
export const SKILL_WORD_GLYPHS: readonly SkillWordGlyph[] = [
  {
    id: 'shield',
    words: [
      'security',
      'secure',
      'vuln',
      'vulnerability',
      'cve',
      'auth',
      'oauth',
      'permission',
      'approval',
      'approve',
      'safety',
      'safe',
      'threat',
      'pentest',
      'sanitize',
      'guard',
      'compliance',
      'policy',
    ],
    shapes: [{ kind: 'path', d: 'M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z' }],
  },
  {
    id: 'lock',
    words: [
      'secret',
      'password',
      'encrypt',
      'encryption',
      'crypto',
      'credential',
      'token',
      'vault',
      'private',
      'privacy',
      'signing',
    ],
    shapes: [
      { kind: 'rect', x: 5, y: 10.5, width: 14, height: 10, rx: 2 },
      { kind: 'path', d: 'M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2' },
    ],
  },
  {
    id: 'cube',
    words: [
      'container',
      'containerize',
      'docker',
      'dockerfile',
      'sandbox',
      'isolate',
      'isolation',
      'podman',
      'kubernetes',
      'k8s',
      'helm',
      'pod',
      'vm',
      'devcontainer',
    ],
    shapes: [
      { kind: 'path', d: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z' },
      { kind: 'path', d: 'M4 7.5l8 4.5 8-4.5M12 12v9' },
    ],
  },
  {
    id: 'translate',
    words: [
      'translate',
      'translation',
      'translator',
      'i18n',
      'l10n',
      'locale',
      'language',
      'localize',
      'localise',
      'localization',
    ],
    shapes: [
      { kind: 'path', d: 'M4 5h9M8.5 3v2M6 5c.5 3 2.5 5.5 5.5 7M11 5c-.5 3.5-3 6.5-6.5 8M12.5 20l4-9 4 9M14 17h5' },
    ],
  },
  {
    id: 'database',
    words: [
      'database',
      'db',
      'sql',
      'postgres',
      'postgresql',
      'mysql',
      'sqlite',
      'mongo',
      'redis',
      'migration',
      'migrate',
      'schema',
      'orm',
      'query',
      'data',
    ],
    shapes: [
      { kind: 'ellipse', cx: 12, cy: 6, rx: 7, ry: 2.8 },
      { kind: 'path', d: 'M5 6v12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8V6M5 12c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8' },
    ],
  },
  {
    id: 'flask',
    words: ['test', 'testing', 'spec', 'e2e', 'unit', 'qa', 'coverage', 'assert', 'fixture', 'tdd', 'flaky'],
    shapes: [{ kind: 'path', d: 'M9 3h6M10 3v6l-5 9.2A2 2 0 0 0 6.8 21h10.4a2 2 0 0 0 1.8-2.8L14 9V3M7.2 15h9.6' }],
  },
  {
    id: 'bug',
    words: [
      'bug',
      'debug',
      'debugger',
      'crash',
      'error',
      'exception',
      'fix',
      'hotfix',
      'regression',
      'stacktrace',
      'triage',
      'diagnose',
      'troubleshoot',
    ],
    shapes: [
      { kind: 'rect', x: 7.5, y: 7.5, width: 9, height: 12.5, rx: 4.5 },
      {
        kind: 'path',
        d: 'M12 11.5V20M9.5 7.8a2.5 2.5 0 0 1 5 0M7.5 12H4M7.5 16H4.5M16.5 12H20M16.5 16h3M9.5 5.5 8 3.5M14.5 5.5 16 3.5',
      },
    ],
  },
  {
    id: 'pull-request',
    words: [
      'pr',
      'pull',
      'merge',
      'branch',
      'commit',
      'git',
      'github',
      'gitlab',
      'rebase',
      'diff',
      'patch',
      'repo',
      'repository',
      'cherry',
    ],
    shapes: [
      { kind: 'circle', cx: 6, cy: 5.5, r: 2.2 },
      { kind: 'circle', cx: 6, cy: 18.5, r: 2.2 },
      { kind: 'circle', cx: 18, cy: 18.5, r: 2.2 },
      { kind: 'path', d: 'M6 7.7v8.6M18 16.3V10a3 3 0 0 0-3-3h-4M13 4.5 10.5 7 13 9.5' },
    ],
  },
  {
    id: 'rocket',
    words: [
      'deploy',
      'deployment',
      'ship',
      'release',
      'launch',
      'publish',
      'rollout',
      'production',
      'prod',
      'send',
      'golive',
    ],
    shapes: [
      { kind: 'path', d: 'M12 3c3 2 4.5 5 4.5 9l-2 3h-5l-2-3c0-4 1.5-7 4.5-9z' },
      { kind: 'circle', cx: 12, cy: 9.5, r: 1.5 },
      { kind: 'path', d: 'M7.5 12 4.5 15l1 3 3-3M16.5 12l3 3-1 3-3-3M10.5 18l1.5 3 1.5-3' },
    ],
  },
  {
    id: 'stop',
    words: ['stop', 'halt', 'pause', 'cancel', 'abort', 'kill', 'freeze'],
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 8.5 },
      { kind: 'rect', x: 9, y: 9, width: 6, height: 6, rx: 1 },
    ],
  },
  {
    id: 'eye',
    words: [
      'review',
      'reviewer',
      'audit',
      'inspect',
      'inspection',
      'lint',
      'linter',
      'critique',
      'verify',
      'check',
      'checker',
      'validate',
      'validation',
      'proofread',
    ],
    shapes: [
      { kind: 'path', d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z' },
      { kind: 'circle', cx: 12, cy: 12, r: 2.8 },
    ],
  },
  {
    id: 'gauge',
    words: [
      'perf',
      'performance',
      'speed',
      'benchmark',
      'bench',
      'profile',
      'profiler',
      'profiling',
      'latency',
      'optimize',
      'optimise',
      'optimization',
      'fast',
      'load',
      'health',
      'uptime',
      'status',
    ],
    shapes: [
      { kind: 'path', d: 'M4 17a8 8 0 1 1 16 0' },
      { kind: 'path', d: 'M12 17l4-5M6.5 11.5l1.2.8M12 7v1.4M17.5 11.5l-1.2.8' },
      { kind: 'circle', cx: 12, cy: 17, r: 1.2 },
    ],
  },
  {
    id: 'chart',
    words: [
      'chart',
      'graph',
      'plot',
      'dataviz',
      'viz',
      'visualize',
      'visualise',
      'metric',
      'analytics',
      'dashboard',
      'stats',
      'statistics',
      'insight',
      'trend',
    ],
    shapes: [{ kind: 'path', d: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6' }],
  },
  {
    id: 'spreadsheet',
    words: ['xlsx', 'xls', 'sheet', 'spreadsheet', 'csv', 'excel', 'table', 'tabular', 'cell'],
    shapes: [
      { kind: 'rect', x: 4, y: 4, width: 16, height: 16, rx: 2 },
      { kind: 'path', d: 'M4 9.5h16M4 14.5h16M10 4v16' },
    ],
  },
  {
    id: 'slides',
    words: ['pptx', 'ppt', 'slide', 'deck', 'presentation', 'present', 'pitch'],
    shapes: [
      { kind: 'rect', x: 3, y: 4, width: 18, height: 12, rx: 1.5 },
      { kind: 'path', d: 'M12 16v4M8.5 20h7M7 12.5l3-3 2 2 4-4' },
    ],
  },
  {
    id: 'page',
    words: [
      'doc',
      'docs',
      'docx',
      'pdf',
      'document',
      'readme',
      'report',
      'markdown',
      'md',
      'word',
      'changelog',
      'paper',
    ],
    shapes: [
      { kind: 'path', d: 'M6 3h8l4 4v14H6z' },
      { kind: 'path', d: 'M14 3v4h4M9 12h6M9 16h6' },
    ],
  },
  {
    id: 'pen',
    words: [
      'write',
      'writer',
      'writing',
      'draft',
      'edit',
      'editor',
      'rewrite',
      'blog',
      'post',
      'essay',
      'copy',
      'copywriting',
      'letter',
      'prose',
      'compose',
      'summarize',
      'summary',
      'tldr',
    ],
    shapes: [{ kind: 'path', d: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4' }],
  },
  {
    id: 'book',
    words: [
      'learn',
      'learning',
      'tutorial',
      'guide',
      'explain',
      'teach',
      'onboarding',
      'onboard',
      'howto',
      'reference',
      'manual',
      'course',
      'lesson',
      'study',
    ],
    shapes: [
      {
        kind: 'path',
        d: 'M4 5.5C6.5 4 9.5 4 12 6c2.5-2 5.5-2 8-.5V19c-2.5-1.5-5.5-1.5-8 .5-2.5-2-5.5-2-8-.5zM12 6v13.5',
      },
    ],
  },
  {
    id: 'knowledge',
    words: [
      'knowledge',
      'kb',
      'rag',
      'embed',
      'embedding',
      'vector',
      'memory',
      'remember',
      'recall',
      'context',
      'index',
      'indexing',
      'ontology',
    ],
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 2.8 },
      { kind: 'circle', cx: 4.8, cy: 5.8, r: 1.9 },
      { kind: 'circle', cx: 19.2, cy: 5.8, r: 1.9 },
      { kind: 'circle', cx: 4.8, cy: 18.2, r: 1.9 },
      { kind: 'circle', cx: 19.2, cy: 18.2, r: 1.9 },
      { kind: 'path', d: 'M9.9 10.2 6.3 7.1M14.1 10.2l3.6-3.1M9.9 13.8l-3.6 3.1M14.1 13.8l3.6 3.1' },
    ],
  },
  {
    id: 'magnifier',
    words: [
      'search',
      'research',
      'find',
      'explore',
      'explorer',
      'investigate',
      'lookup',
      'discover',
      'discovery',
      'scan',
      'grep',
      'seek',
      'locate',
    ],
    shapes: [
      { kind: 'circle', cx: 10.5, cy: 10.5, r: 6 },
      { kind: 'path', d: 'M15 15l5 5' },
    ],
  },
  {
    id: 'globe',
    words: [
      'browser',
      'web',
      'chrome',
      'site',
      'website',
      'url',
      'http',
      'html',
      'internet',
      'scrape',
      'scraper',
      'crawl',
      'crawler',
      'fetch',
      'online',
      'seo',
    ],
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 8.5 },
      {
        kind: 'path',
        d: 'M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z',
      },
    ],
  },
  {
    id: 'pointer',
    words: ['computer', 'click', 'mouse', 'desktop', 'gui', 'pointer', 'emulator', 'emulate', 'simulate', 'automation'],
    shapes: [
      { kind: 'path', d: 'M5 4l13.5 6.5-6 1.8-2.2 6z' },
      { kind: 'path', d: 'M12.6 12.4l5 5' },
    ],
  },
  {
    id: 'picture',
    words: [
      'image',
      'photo',
      'picture',
      'png',
      'jpg',
      'jpeg',
      'svg',
      'icon',
      'illustration',
      'screenshot',
      'thumbnail',
      'avatar',
    ],
    shapes: [
      { kind: 'rect', x: 3.5, y: 5, width: 17, height: 14, rx: 2 },
      { kind: 'circle', cx: 9, cy: 10, r: 1.6 },
      { kind: 'path', d: 'M3.5 17l5-5 4 4 2.5-2.5 5 4.5' },
    ],
  },
  {
    id: 'film',
    words: [
      'video',
      'film',
      'movie',
      'record',
      'recording',
      'gif',
      'animation',
      'animate',
      'audio',
      'voice',
      'podcast',
      'sound',
      'music',
      'media',
      'transcribe',
      'transcript',
    ],
    shapes: [
      { kind: 'rect', x: 3.5, y: 5, width: 17, height: 14, rx: 2 },
      { kind: 'path', d: 'M7.5 5v14M16.5 5v14M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4' },
    ],
  },
  {
    id: 'palette',
    words: [
      'ui',
      'ux',
      'design',
      'designer',
      'theme',
      'style',
      'styling',
      'css',
      'polish',
      'hillclimb',
      'color',
      'colour',
      'layout',
      'visual',
      'a11y',
      'accessibility',
      'font',
      'typography',
    ],
    shapes: [
      {
        kind: 'path',
        d: 'M12 3.5a8.5 8.5 0 0 0 0 17c1.4 0 2-.8 2-1.8 0-1.4-1.2-1.7-1.2-3 0-1 .8-1.7 2-1.7h2.2a3.5 3.5 0 0 0 3.5-3.5c0-3.9-3.8-7-8.5-7z',
      },
      { kind: 'circle', cx: 8, cy: 11, r: 1.1 },
      { kind: 'circle', cx: 11, cy: 7.5, r: 1.1 },
      { kind: 'circle', cx: 15.5, cy: 8.5, r: 1.1 },
    ],
  },
  {
    id: 'phone',
    words: ['mobile', 'ios', 'android', 'phone', 'tablet', 'responsive'],
    shapes: [
      { kind: 'rect', x: 7, y: 3, width: 10, height: 18, rx: 2 },
      { kind: 'path', d: 'M11 18h2' },
    ],
  },
  {
    id: 'terminal',
    words: ['cli', 'shell', 'terminal', 'bash', 'zsh', 'command', 'script', 'console', 'tty', 'cmd'],
    shapes: [
      { kind: 'rect', x: 3, y: 4.5, width: 18, height: 15, rx: 2 },
      { kind: 'path', d: 'M7 9.5l3 2.5-3 2.5M12.5 15h4.5' },
    ],
  },
  {
    id: 'braces',
    words: [
      'code',
      'coding',
      'api',
      'sdk',
      'json',
      'yaml',
      'function',
      'typescript',
      'ts',
      'javascript',
      'js',
      'python',
      'py',
      'program',
      'lib',
      'library',
      'snippet',
      'regex',
    ],
    shapes: [
      {
        kind: 'path',
        d: 'M9 4C7 4 6 5 6 7v2c0 1.5-1 3-2 3 1 0 2 1.5 2 3v2c0 2 1 3 3 3M15 4c2 0 3 1 3 3v2c0 1.5 1 3 2 3-1 0-2 1.5-2 3v2c0 2-1 3-3 3',
      },
    ],
  },
  {
    id: 'scissors',
    words: [
      'simplify',
      'trim',
      'refactor',
      'clean',
      'cleanup',
      'prune',
      'shrink',
      'minify',
      'dedupe',
      'delete',
      'remove',
      'fewer',
      'reduce',
      'slim',
    ],
    shapes: [
      { kind: 'circle', cx: 6.5, cy: 17.5, r: 2.5 },
      { kind: 'circle', cx: 17.5, cy: 17.5, r: 2.5 },
      { kind: 'path', d: 'M8.3 15.7 18 4M15.7 15.7 6 4' },
    ],
  },
  {
    id: 'wrench',
    words: [
      'build',
      'builder',
      'compile',
      'compiler',
      'bundle',
      'bundler',
      'tool',
      'tooling',
      'make',
      'maintain',
      'maintenance',
      'repair',
      'doctor',
      'dependency',
      'deps',
    ],
    shapes: [
      {
        kind: 'path',
        d: 'M14.5 4.5a4.5 4.5 0 0 0-5.7 5.7L3.5 15.5a2.1 2.1 0 0 0 3 3l5.3-5.3a4.5 4.5 0 0 0 5.7-5.7l-2.8 2.8-2.6-.4-.4-2.6z',
      },
    ],
  },
  {
    id: 'gear',
    words: [
      'config',
      'configure',
      'configuration',
      'setting',
      'settings',
      'setup',
      'init',
      'install',
      'installer',
      'preference',
      'option',
      'env',
      'dotfiles',
    ],
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 3 },
      {
        kind: 'path',
        d: 'M10.3 3.5h3.4l.5 2.4 1.8.8 2.1-1.4 2.4 2.4-1.4 2.1.8 1.8 2.4.5v3.4l-2.4.5-.8 1.8 1.4 2.1-2.4 2.4-2.1-1.4-1.8.8-.5 2.4h-3.4l-.5-2.4-1.8-.8-2.1 1.4-2.4-2.4 1.4-2.1-.8-1.8-2.4-.5v-3.4l2.4-.5.8-1.8-1.4-2.1 2.4-2.4 2.1 1.4 1.8-.8z',
      },
    ],
  },
  {
    id: 'refresh',
    words: ['update', 'upgrade', 'sync', 'refresh', 'bump', 'renew', 'reload', 'rollback', 'revert', 'restore', 'undo'],
    shapes: [{ kind: 'path', d: 'M20 12a8 8 0 0 1-14.3 4.9M4 12a8 8 0 0 1 14.3-4.9M18.5 3v4.5H14M5.5 21v-4.5H10' }],
  },
  {
    id: 'keyboard',
    words: ['keybinding', 'keybindings', 'shortcut', 'hotkey', 'keymap', 'key', 'typing'],
    shapes: [
      { kind: 'rect', x: 2.5, y: 6, width: 19, height: 12, rx: 2 },
      { kind: 'path', d: 'M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M6 14h.01M18 14h.01M9 14h6' },
    ],
  },
  {
    id: 'calendar',
    words: [
      'schedule',
      'scheduler',
      'calendar',
      'cron',
      'daily',
      'weekly',
      'monthly',
      'morning',
      'evening',
      'agenda',
      'meeting',
      'standup',
      'reminder',
      'date',
      'time',
      'timer',
      'timeout',
      'wait',
    ],
    shapes: [
      { kind: 'rect', x: 4, y: 5, width: 16, height: 15, rx: 2 },
      { kind: 'path', d: 'M4 10h16M8.5 3v4M15.5 3v4M8 14h.01M12 14h.01M16 14h.01M8 17h.01M12 17h.01' },
    ],
  },
  {
    id: 'loop',
    words: [
      'loop',
      'repeat',
      'retry',
      'watch',
      'watcher',
      'babysit',
      'monitor',
      'monitoring',
      'poll',
      'recur',
      'recurring',
      'iterate',
      'cycle',
    ],
    shapes: [{ kind: 'path', d: 'M17 4l3 3-3 3M4 12v-1a4 4 0 0 1 4-4h12M7 20l-3-3 3-3M20 12v1a4 4 0 0 1-4 4H4' }],
  },
  {
    id: 'play',
    words: ['run', 'runner', 'start', 'exec', 'execute', 'serve', 'dev', 'preview', 'demo', 'try'],
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 8.5 },
      { kind: 'path', d: 'M10 8.5v7l5.5-3.5z' },
    ],
  },
  {
    id: 'bell',
    words: ['notify', 'notification', 'alert', 'ping', 'push', 'announce', 'notice'],
    shapes: [
      { kind: 'path', d: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z' },
      { kind: 'path', d: 'M10 20.5a2 2 0 0 0 4 0' },
    ],
  },
  {
    id: 'mail',
    words: ['email', 'mail', 'inbox', 'newsletter', 'outreach', 'smtp'],
    shapes: [
      { kind: 'rect', x: 3, y: 5.5, width: 18, height: 13, rx: 2 },
      { kind: 'path', d: 'M3.5 7l8.5 6 8.5-6' },
    ],
  },
  {
    id: 'speech',
    words: [
      'comment',
      'reply',
      'chat',
      'message',
      'discuss',
      'discussion',
      'talk',
      'conversation',
      'feedback',
      'respond',
    ],
    shapes: [{ kind: 'path', d: 'M5 5h14v10h-9l-4 4v-4H5z' }],
  },
  {
    id: 'person',
    words: [
      'user',
      'account',
      'persona',
      'customer',
      'people',
      'team',
      'hire',
      'hiring',
      'contact',
      'crm',
      'interview',
    ],
    shapes: [
      { kind: 'circle', cx: 12, cy: 8, r: 3.8 },
      { kind: 'path', d: 'M4.5 20a7.5 7.5 0 0 1 15 0' },
    ],
  },
  {
    id: 'server',
    words: [
      'server',
      'ssh',
      'remote',
      'network',
      'networking',
      'tailnet',
      'vpn',
      'dns',
      'proxy',
      'port',
      'host',
      'hosting',
      'infra',
      'infrastructure',
      'machine',
    ],
    shapes: [
      { kind: 'rect', x: 4, y: 4, width: 16, height: 6, rx: 2 },
      { kind: 'rect', x: 4, y: 14, width: 16, height: 6, rx: 2 },
      { kind: 'path', d: 'M8 7h.01M8 17h.01' },
    ],
  },
  {
    id: 'cloud',
    words: ['cloud', 'aws', 'gcp', 'azure', 'serverless', 's3', 'storage', 'upload', 'bucket', 'cdn', 'lambda'],
    shapes: [{ kind: 'path', d: 'M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 9a4.5 4.5 0 0 1 0 9z' }],
  },
  {
    id: 'flow',
    words: [
      'workflow',
      'pipeline',
      'orchestrate',
      'orchestrator',
      'orchestration',
      'flow',
      'automate',
      'ci',
      'cd',
      'job',
      'dag',
    ],
    shapes: [
      { kind: 'rect', x: 3, y: 4, width: 6, height: 5, rx: 1.2 },
      { kind: 'rect', x: 15, y: 4, width: 6, height: 5, rx: 1.2 },
      { kind: 'rect', x: 9, y: 15, width: 6, height: 5, rx: 1.2 },
      { kind: 'path', d: 'M9 6.5h6M18 9v2.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 11.5V9M12 13v2' },
    ],
  },
  {
    id: 'robot',
    words: ['agent', 'bot', 'ai', 'llm', 'model', 'prompt', 'claude', 'subagent', 'assistant'],
    shapes: [
      { kind: 'rect', x: 5, y: 8, width: 14, height: 11, rx: 3 },
      { kind: 'circle', cx: 12, cy: 3.8, r: 1 },
      { kind: 'path', d: 'M12 4.8V8M9.5 12.5h.01M14.5 12.5h.01M9.5 16h5M3 12.5V15M21 12.5V15' },
    ],
  },
  {
    id: 'checklist',
    words: [
      'todo',
      'task',
      'checklist',
      'plan',
      'planning',
      'planner',
      'backlog',
      'ticket',
      'issue',
      'roadmap',
      'sprint',
      'kanban',
    ],
    shapes: [
      { kind: 'path', d: 'M4 6.5 5.5 8 8 5.5M4 12.5 5.5 14 8 11.5M4 18.5 5.5 20 8 17.5M11 7h9M11 13h9M11 19h9' },
    ],
  },
  {
    id: 'bulb',
    words: [
      'idea',
      'brainstorm',
      'think',
      'thinking',
      'tip',
      'suggest',
      'suggestion',
      'propose',
      'proposal',
      'concept',
    ],
    shapes: [
      { kind: 'path', d: 'M9 17h6M10 20.5h4M8.5 14.5C7 13.3 6 11.6 6 9.5a6 6 0 0 1 12 0c0 2.1-1 3.8-2.5 5L15 17H9z' },
    ],
  },
  {
    id: 'wand',
    words: [
      'create',
      'creator',
      'generate',
      'generator',
      'gen',
      'scaffold',
      'bootstrap',
      'template',
      'new',
      'magic',
      'boilerplate',
      'starter',
    ],
    shapes: [{ kind: 'path', d: 'M4 20 15 9M13.5 7.5l3 3M18 3v3M16.5 4.5h3M20 10v2M19 11h2M10 3.5v2M9 4.5h2' }],
  },
  {
    id: 'puzzle',
    words: ['plugin', 'extension', 'skill', 'addon', 'mod', 'integration', 'connector', 'mcp', 'marketplace'],
    shapes: [
      {
        kind: 'path',
        d: 'M10 4.5a2 2 0 0 1 4 0V6h4a1 1 0 0 1 1 1v4h-1.5a2 2 0 0 0 0 4H19v4a1 1 0 0 1-1 1h-4v-1.5a2 2 0 0 0-4 0V20H6a1 1 0 0 1-1-1v-4h1.5a2 2 0 0 0 0-4H5V7a1 1 0 0 1 1-1h4z',
      },
    ],
  },
  {
    id: 'folder',
    words: ['file', 'folder', 'directory', 'dir', 'workspace', 'project', 'organize', 'organise', 'tidy', 'fs', 'path'],
    shapes: [{ kind: 'path', d: 'M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z' }],
  },
  {
    id: 'archive',
    words: [
      'archive',
      'backup',
      'zip',
      'tar',
      'compress',
      'export',
      'import',
      'artifact',
      'snapshot',
      'download',
      'package',
    ],
    shapes: [
      { kind: 'rect', x: 3.5, y: 4, width: 17, height: 4.5, rx: 1 },
      { kind: 'path', d: 'M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4' },
    ],
  },
]

// The shapes the hash picks from. None of them reads as a thing or a state:
// no octagon (stop), sun or moon (light and dark), target (a goal) or
// snowflake (frozen), and nothing the app already draws for its own controls.
export const SKILL_SHAPE_GLYPHS: readonly SkillShapeGlyph[] = [
  { id: 'triangle', shapes: [{ kind: 'path', d: 'M12 4l8 15H4z' }] },
  { id: 'diamond', shapes: [{ kind: 'path', d: 'M12 3l8 9-8 9-8-9z' }] },
  {
    id: 'rings',
    shapes: [
      { kind: 'circle', cx: 9, cy: 12, r: 5 },
      { kind: 'circle', cx: 15, cy: 12, r: 5 },
    ],
  },
  { id: 'wave', shapes: [{ kind: 'path', d: 'M3 13c2.2-4 4.6-4 6.8 0s4.6 4 6.8 0c1-1.8 2.2-2.6 4.4-2' }] },
  { id: 'mountain', shapes: [{ kind: 'path', d: 'M3 19l6-10 4 6 2-3 6 7z' }] },
  {
    id: 'leaf',
    shapes: [
      { kind: 'path', d: 'M5 19C5 10 10 5 19 5c0 9-5 14-14 14z' },
      { kind: 'path', d: 'M5 19l8-8' },
    ],
  },
  { id: 'drop', shapes: [{ kind: 'path', d: 'M12 3c3.5 4.5 6 7.8 6 11a6 6 0 0 1-12 0c0-3.2 2.5-6.5 6-11z' }] },
  {
    id: 'spiral',
    shapes: [{ kind: 'path', d: 'M12 12m-1 0a1 1 0 1 1 2 0a3 3 0 1 1-6 0a5 5 0 1 1 10 0a7 7 0 1 1-14 0' }],
  },
  {
    id: 'star',
    shapes: [{ kind: 'path', d: 'M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8 6.8 19.5l1-5.8-4.2-4.1 5.8-.8z' }],
  },
  {
    id: 'tiles',
    shapes: [
      { kind: 'rect', x: 4, y: 4, width: 7, height: 7, rx: 1.5 },
      { kind: 'rect', x: 13, y: 13, width: 7, height: 7, rx: 1.5 },
      { kind: 'path', d: 'M13 7.5h7M7.5 13v7' },
    ],
  },
  {
    id: 'compass',
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 8.5 },
      { kind: 'path', d: 'M15 9l-2 4-4 2 2-4z' },
    ],
  },
  {
    id: 'anchor',
    shapes: [
      { kind: 'circle', cx: 12, cy: 5.5, r: 2 },
      { kind: 'path', d: 'M12 7.5V20M5 13a7 7 0 0 0 14 0M9 11h6' },
    ],
  },
  {
    id: 'feather',
    shapes: [
      { kind: 'path', d: 'M20 4C12 4 6 10 6 18l-2 2' },
      { kind: 'path', d: 'M6 18c6 0 10-4 12-9M9 15h6' },
    ],
  },
  { id: 'knot', shapes: [{ kind: 'path', d: 'M7 9a3 3 0 1 0 0 6c3 0 7-6 10-6a3 3 0 1 1 0 6c-3 0-7-6-10-6z' }] },
  {
    id: 'kite',
    shapes: [
      { kind: 'path', d: 'M12 3l6 7-6 11-6-11z' },
      { kind: 'path', d: 'M6 10h12M12 3v18' },
    ],
  },
  {
    id: 'tree',
    shapes: [
      { kind: 'path', d: 'M12 3l6 9h-4l4 5H6l4-5H6z' },
      { kind: 'path', d: 'M12 17v4' },
    ],
  },
  {
    id: 'flower',
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 2.2 },
      { kind: 'circle', cx: 12, cy: 6.3, r: 3 },
      { kind: 'circle', cx: 12, cy: 17.7, r: 3 },
      { kind: 'circle', cx: 6.3, cy: 12, r: 3 },
      { kind: 'circle', cx: 17.7, cy: 12, r: 3 },
    ],
  },
  {
    id: 'planet',
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 5 },
      { kind: 'ellipse', cx: 12, cy: 12, rx: 10, ry: 3.4, transform: 'rotate(-20 12 12)' },
    ],
  },
  {
    id: 'layers',
    shapes: [
      { kind: 'path', d: 'M12 4l9 4.5-9 4.5-9-4.5z' },
      { kind: 'path', d: 'M3 13l9 4.5 9-4.5' },
    ],
  },
  {
    id: 'seed',
    shapes: [
      { kind: 'ellipse', cx: 12, cy: 12, rx: 5, ry: 8.5, transform: 'rotate(30 12 12)' },
      { kind: 'path', d: 'M8.5 17.5c2-3.5 4.5-7.5 7-11' },
    ],
  },
  { id: 'pentagon', shapes: [{ kind: 'path', d: 'M12 3l8.5 6.2-3.2 10H6.7l-3.2-10z' }] },
  {
    id: 'gem',
    shapes: [
      { kind: 'path', d: 'M6 4h12l3 5-9 11L3 9z' },
      { kind: 'path', d: 'M3 9h18M9 4l3 16 3-16' },
    ],
  },
  {
    id: 'bubbles',
    shapes: [
      { kind: 'circle', cx: 8, cy: 15, r: 4 },
      { kind: 'circle', cx: 15.5, cy: 8.5, r: 3 },
      { kind: 'circle', cx: 17, cy: 16.5, r: 2 },
    ],
  },
  { id: 'zigzag', shapes: [{ kind: 'path', d: 'M3 15l4-6 4 6 4-6 4 6' }] },
  {
    id: 'tide',
    shapes: [{ kind: 'path', d: 'M3 8c3-2 6 2 9 0s6-2 9 0M3 13c3-2 6 2 9 0s6-2 9 0M3 18c3-2 6 2 9 0s6-2 9 0' }],
  },
  {
    id: 'arch',
    shapes: [
      { kind: 'path', d: 'M4 19v-6a8 8 0 0 1 16 0v6' },
      { kind: 'path', d: 'M9 19v-5a3 3 0 0 1 6 0v5' },
    ],
  },
  { id: 'sail', shapes: [{ kind: 'path', d: 'M12 3v14M12 4l7 11h-7M4 17h16l-2 3H6z' }] },
  {
    id: 'fish',
    shapes: [
      { kind: 'path', d: 'M3 12c3-5 10-6 14 0-4 6-11 5-14 0z' },
      { kind: 'path', d: 'M17 12l4-3v6z' },
    ],
  },
  {
    id: 'scallop',
    shapes: [
      { kind: 'path', d: 'M4 15a8 8 0 0 1 16 0z' },
      { kind: 'path', d: 'M12 15V7M8 15l-1.5-6M16 15l1.5-6' },
    ],
  },
  {
    id: 'mushroom',
    shapes: [
      { kind: 'path', d: 'M4 12a8 7 0 0 1 16 0z' },
      { kind: 'path', d: 'M10 12v6a2 2 0 0 0 4 0v-6' },
    ],
  },
  {
    id: 'cactus',
    shapes: [{ kind: 'path', d: 'M12 21V5a2 2 0 0 1 4 0v16M12 13H9a2 2 0 0 1-2-2V8M16 11h1a2 2 0 0 0 2-2V7' }],
  },
  {
    id: 'dice',
    shapes: [
      { kind: 'rect', x: 4, y: 4, width: 16, height: 16, rx: 3 },
      { kind: 'circle', cx: 9, cy: 9, r: 1.2 },
      { kind: 'circle', cx: 15, cy: 15, r: 1.2 },
      { kind: 'circle', cx: 15, cy: 9, r: 1.2 },
      { kind: 'circle', cx: 9, cy: 15, r: 1.2 },
    ],
  },
  { id: 'chevrons', shapes: [{ kind: 'path', d: 'M6 5l6 4 6-4M6 11l6 4 6-4M6 17l6 4 6-4' }] },
  {
    id: 'orbit',
    shapes: [
      { kind: 'circle', cx: 12, cy: 12, r: 2.5 },
      { kind: 'circle', cx: 12, cy: 12, r: 8.5, dash: '3 3' },
    ],
  },
  {
    id: 'pinwheel',
    shapes: [
      {
        kind: 'path',
        d: 'M12 12V4a4 4 0 0 1 0 8zM12 12h8a4 4 0 0 1-8 0zM12 12v8a4 4 0 0 1 0-8zM12 12H4a4 4 0 0 1 8 0z',
      },
    ],
  },
  {
    id: 'sprout',
    shapes: [{ kind: 'path', d: 'M12 21v-9M12 12c0-4-3-6-7-6 0 4 3 6 7 6zM12 14c0-3 2.5-5 6.5-5 0 3.5-2.5 5-6.5 5z' }],
  },
  { id: 'bowtie', shapes: [{ kind: 'path', d: 'M4 6l8 6-8 6zM20 6l-8 6 8 6z' }] },
  { id: 'tent', shapes: [{ kind: 'path', d: 'M3 20L12 4l9 16zM12 20l-3-6h6z' }] },
  {
    id: 'cairn',
    shapes: [
      { kind: 'ellipse', cx: 12, cy: 18, rx: 7, ry: 2.5 },
      { kind: 'ellipse', cx: 12, cy: 12.5, rx: 5, ry: 2.2 },
      { kind: 'ellipse', cx: 12, cy: 7.5, rx: 3, ry: 1.8 },
    ],
  },
]
