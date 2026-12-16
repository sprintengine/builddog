#!/usr/bin/env node
// Writes, or checks, the open-source notices that the desktop app ships:
// resources/third-party-notices.txt.
//
//   node scripts/third-party-notices.mjs           write the file (npm run notices)
//   node scripts/third-party-notices.mjs --check   fail if it is out of date, or if a
//                                                  package ships under a licence that
//                                                  is not allowed (npm run notices:check)
//
// MIT, BSD, ISC and Apache licences let anyone use the code on condition that
// its copyright and licence notice goes with every copy, and the app carries
// hundreds of packages. Which ones it carries is read, not guessed:
//
// - The packages that electron-builder copies into app.asar, which main loads
//   at run time: the app's dependencies and theirs, read from
//   package-lock.json, less the ones that package.json's `build.files` leaves
//   out by folder.
// - The packages that the bundler puts into main's, the preloads' and the
//   renderer's chunks. The script runs the production build into a temporary
//   folder, and the build's own module graph says which packages its chunks
//   hold (`bundledPackagesPlugin` in renderer.vite.config.ts).
// - The packages that the WSL server tree inlines. The installer carries the
//   tree, and esbuild's metafile says what it holds
//   (`wslServerBundledPackages` in scripts/build-server.mjs).
//
// For each package it takes the name, the version, the licence that its
// package.json declares and the full text of its licence files (LICENSE,
// LICENCE, COPYING, NOTICE and third-party notices). A package without one is
// listed with the licence that it declares, and the file says so.
//
// Electron's own licence comes from the electron package. Chromium's notices
// are the ones that electron-builder already packs beside the app
// (LICENSES.chromium.html), and the file points to them.
//
// Fonts are assets rather than modules, and their licences are often not
// their packages', so the build records every font file that it ships with
// the file that it came from, and FONTS below records each family's licence
// and copyright notice from its own upstream source. The fonts get a section
// of their own, with the full text of each licence that they name.
//
// The check rebuilds the text and compares it with the file in the tree, so a
// change to the lockfile or to what a bundle imports fails it until the file
// is written again. It also fails for every package whose licence is outside
// ALLOWED_LICENCES and that PACKAGE_EXCEPTIONS does not name, and for every
// shipped font that FONTS does not record.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { wslServerBundledPackages } from './build-server.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NOTICES_FILE = join(ROOT, 'resources', 'third-party-notices.txt')
const RECORDS_DIR = join(ROOT, 'node_modules', '.cache', 'sprintengine', 'bundled-packages')

// Permissive and weak-copyleft licences, by SPDX identifier.
const ALLOWED_LICENCES = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'CC0-1.0',
  'Unlicense',
  'MPL-2.0',
  'Python-2.0',
  'BlueOak-1.0.0',
  // Found already shipping, in pako's `MIT AND Zlib`. The zlib licence is
  // permissive: it asks that the notice is kept and that a changed copy is
  // marked as changed.
  'Zlib',
  // Found already shipping, in elkjs's `EPL-2.0 OR GPL-3.0-or-later` (the
  // layout engine for Mermaid's ELK diagrams, which the renderer bundles).
  // The Eclipse Public Licence is weak copyleft at the level of a file, as
  // MPL-2.0 is: a changed file stays under it, and the source of what ships
  // has to be available, which npm publishes for the unchanged package.
  'EPL-2.0',
  // The fonts' licences. The SIL Open Font License lets a font be used and
  // shipped with any software, as long as its copyright notice and the
  // licence's text go with it and it is not sold on its own.
  'OFL-1.1',
  // The Codicons icon font, which the code editor (monaco-editor) draws its
  // icons with. Creative Commons' attribution licence asks for credit, a link
  // to the licence and a note of any change, which the fonts section gives.
  'CC-BY-4.0',
])

// Packages that ship under terms outside the list, each with the reason that
// it may. An entry names the licence field that it was decided on, so a
// change of terms fails the check again.
const PACKAGE_EXCEPTIONS = {
  '@anthropic-ai/claude-agent-sdk': {
    licence: 'SEE LICENSE IN README.md',
    reason:
      'Anthropic’s Claude Agent SDK, through which BuildDog runs Claude chats. It is not open source: ' +
      'its LICENSE.md puts its use under Anthropic’s legal agreements, which an app that drives Claude ' +
      'accepts. It is named here so that shipping it is a decision on record rather than a gap.',
  },
}

// Packages whose package.json declares no licence, with the licence that
// their licence file holds. An entry names the version that it was read from,
// so an upgrade is read again.
const DECLARED_LICENCE_FIXES = {
  'khroma 2.1.0': 'MIT',
}

// Packages that a bundle carries but that no module in its graph names. The
// window's stylesheet holds Tailwind's base styles, which the Tailwind
// compiler writes from the tailwindcss package as it builds the CSS.
const EXTRA_BUNDLED = ['node_modules/tailwindcss']

// Every font that the desktop app ships, matched on the file that the build
// took it from. A font's licence is often not its package's (the canvas fonts
// come in @excalidraw/excalidraw, which is MIT, but most of them are under
// the SIL Open Font License), so each family's licence and copyright notice
// are recorded here from its own upstream source, and the check fails for a
// shipped font that no entry matches. `text` names a licence whose full text
// is in scripts/notice-texts/ and is printed once, after the fonts.
const EXCALIDRAW_FONTS = 'node_modules/@excalidraw/excalidraw/dist/prod/fonts'
const FONTS = [
  {
    family: 'Inter',
    source: /^node_modules\/@fontsource\/inter\//u,
    licence: 'OFL-1.1',
    notice: ['Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter)'],
  },
  {
    family: 'JetBrains Mono',
    source: /^node_modules\/@fontsource\/jetbrains-mono\//u,
    licence: 'OFL-1.1',
    notice: ['Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono)'],
  },
  {
    family: 'KaTeX fonts',
    source: /^node_modules\/(?:.+\/)?katex\/dist\/fonts\//u,
    licence: 'OFL-1.1',
    notice: [
      'Copyright (c) 2009-2010, Design Science, Inc. (<www.mathjax.org>)',
      'Copyright (c) 2014-2018 Khan Academy (<www.khanacademy.org>),',
      'with Reserved Font Names KaTeX_AMS, KaTeX_Caligraphic, KaTeX_Fraktur, KaTeX_Main, KaTeX_Math,',
      'KaTeX_SansSerif, KaTeX_Script, KaTeX_Size1, KaTeX_Size2, KaTeX_Size3, KaTeX_Size4 and KaTeX_Typewriter.',
      'Source: https://github.com/KaTeX/katex-fonts',
    ],
  },
  {
    family: 'Codicons',
    source: /^node_modules\/monaco-editor\/.*\/codicon\.ttf$/u,
    licence: 'CC-BY-4.0',
    notice: [
      'The Codicons icon font, by Microsoft Corporation (https://github.com/microsoft/vscode-codicons),',
      'shipped unchanged as monaco-editor publishes it. Licence: https://creativecommons.org/licenses/by/4.0/',
    ],
  },
  {
    family: 'Assistant',
    source: new RegExp(`^${EXCALIDRAW_FONTS}/Assistant/`, 'u'),
    licence: 'OFL-1.1',
    notice: [
      'Copyright 2020 The Assistant Project Authors (https://github.com/hafontia/Assistant).',
      'Copyright 2010 The Source Sans Pro Authors (https://github.com/adobe-fonts/source-sans-pro),',
      "with Reserved Font Name 'Source'. Source is a trademark of Adobe Systems Incorporated in the United States",
      'and/or other countries.',
    ],
  },
  {
    family: 'Cascadia Code',
    source: new RegExp(`^${EXCALIDRAW_FONTS}/Cascadia/`, 'u'),
    licence: 'OFL-1.1',
    notice: [
      'Copyright (c) 2019 - Present, Microsoft Corporation, with Reserved Font Name Cascadia Code.',
      'Source: https://github.com/microsoft/cascadia-code',
    ],
  },
  {
    family: 'Comic Shanns',
    source: new RegExp(`^${EXCALIDRAW_FONTS}/ComicShanns/`, 'u'),
    licence: 'MIT',
    notice: [
      'Copyright (c) 2018 Shannon Miwa',
      'Copyright (c) 2023 Jesus Gonzalez',
      'Copyright (c) 2023 Rodrigo Batista de Moraes',
      'Copyright (c) 2024 Fini Jastrow',
      'Copyright (c) 2024 Kyle Beechly',
      'Source: https://github.com/jesusmgg/comic-shanns-mono',
      '',
      'Permission is hereby granted, free of charge, to any person obtaining a copy',
      'of this software and associated documentation files (the "Software"), to deal',
      'in the Software without restriction, including without limitation the rights',
      'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
      'copies of the Software, and to permit persons to whom the Software is',
      'furnished to do so, subject to the following conditions:',
      '',
      'The above copyright notice and this permission notice shall be included in all',
      'copies or substantial portions of the Software.',
      '',
      'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
      'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
      'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
      'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
      'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
      'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
      'SOFTWARE.',
    ],
  },
  {
    family: 'Excalifont',
    source: new RegExp(`^${EXCALIDRAW_FONTS}/Excalifont/`, 'u'),
    licence: 'OFL-1.1',
    notice: [
      'Copyright (c) 2024 by Excalidraw.',
      'Source: https://github.com/excalidraw/excalidraw/tree/master/packages/excalidraw/fonts/Excalifont',
    ],
  },
  {
    family: 'Liberation Sans 1.05',
    source: new RegExp(`^${EXCALIDRAW_FONTS}/Liberation/`, 'u'),
    licence: 'LicenseRef-Liberation-1',
    exception:
      'Liberation fonts before version 2 are under the GNU General Public License, version 2, with an ' +
      'exception for documents that embed them. A font under it does not make the app that ships it GPL, ' +
      'but its licence text has to go with it and its source has to be available. It is listed here so that ' +
      'shipping it is a decision on record.',
    notice: [
      'Digitized data copyright (c) 2007 Ascender Corporation. All rights reserved.',
      'Copyright (c) 2007-2011 Red Hat, Inc. All rights reserved. LIBERATION is a trademark of Red Hat, Inc.',
      'The font is the one that @excalidraw/excalidraw publishes. Its source is the Liberation Sans 1.05',
      'TrueType font that Red Hat released under this licence.',
    ],
  },
  {
    family: 'Lilita One',
    source: new RegExp(`^${EXCALIDRAW_FONTS}/Lilita/`, 'u'),
    licence: 'OFL-1.1',
    notice: [
      'Copyright (c) 2011 Juan Montoreano (juan@remolacha.biz), with Reserved Font Name Lilita.',
      'Source: https://github.com/google/fonts/tree/main/ofl/lilitaone',
    ],
  },
  {
    family: 'Nunito',
    source: new RegExp(`^${EXCALIDRAW_FONTS}/Nunito/`, 'u'),
    licence: 'OFL-1.1',
    notice: ['Copyright 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito)'],
  },
  {
    family: 'Virgil',
    source: new RegExp(`^${EXCALIDRAW_FONTS}/Virgil/`, 'u'),
    licence: 'OFL-1.1',
    notice: [
      'Copyright (c) 2021 - Present, Ellinor Rapp, with Reserved Font Name Virgil.',
      'Source: https://github.com/excalidraw/virgil',
    ],
  },
]

// The full texts of the licences that the fonts name, printed once each.
const FONT_LICENCE_TEXTS = {
  'OFL-1.1': { title: 'SIL Open Font License, Version 1.1', file: 'OFL-1.1.txt' },
  'CC-BY-4.0': { title: 'Creative Commons Attribution 4.0 International', file: 'CC-BY-4.0.txt' },
  'LicenseRef-Liberation-1': {
    title: 'The Liberation font licence (GNU General Public License, version 2, with exceptions)',
    file: 'Liberation-1.txt',
  },
}
const NOTICE_TEXTS_DIR = join(ROOT, 'scripts', 'notice-texts')

const LICENCE_FILE = /^(licen[cs]e|copying|notice|third[-_ ]?party[-_ ]?notices?)([-._ ].*)?$/iu
const RULE = '='.repeat(80)

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** The licence that a package.json declares, as one SPDX-like expression. */
function declaredLicence(manifest, fallback) {
  const { license, licenses } = manifest
  if (typeof license === 'string' && license.trim()) return license.trim()
  if (license && typeof license === 'object' && typeof license.type === 'string') return license.type
  if (Array.isArray(licenses) && licenses.length > 0) {
    return licenses.map((entry) => (typeof entry === 'string' ? entry : entry.type)).join(' OR ')
  }
  return fallback ?? 'UNKNOWN'
}

/** The text of every licence file at a package's root, oldest convention first. */
function licenceTexts(dir) {
  return readdirSync(dir)
    .filter((file) => LICENCE_FILE.test(file) && statSync(join(dir, file)).isFile())
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    .map((file) => ({
      file,
      text: readFileSync(join(dir, file), 'utf8')
        .replace(/^\uFEFF/u, '')
        .replace(/\r\n?/gu, '\n')
        .replace(/[ \t]+$/gmu, '')
        .trim(),
    }))
}

// --- what electron-builder copies into app.asar -----------------------------

/** The package folders that package.json's `build.files` leaves out whole. */
function excludedPackageFolders() {
  const files = readJson(join(ROOT, 'package.json')).build?.files ?? []
  return files
    .map((pattern) => /^!(node_modules\/.+)\/\*\*$/u.exec(pattern)?.[1])
    .filter((folder) => folder && !folder.includes('**') && !folder.includes('{'))
    .map((folder) => new RegExp(`^${folder.replace(/[.+?^${}()|[\]\\]/gu, '\\$&').replace(/\*/gu, '[^/]*')}$`, 'u'))
}

/** The lockfile folder that `name` resolves to from the package in `from`, as Node looks it up. */
function resolveInLock(lock, from, name) {
  let base = from
  for (;;) {
    const path = `${base ? `${base}/` : ''}node_modules/${name}`
    if (lock.packages[path]) return path
    if (!base) return null
    const at = base.lastIndexOf('/node_modules/')
    base = at < 0 ? '' : base.slice(0, at)
  }
}

/**
 * The packages that electron-builder copies: the app's dependencies and
 * theirs, following `dependencies` and `optionalDependencies` but not
 * `peerDependencies`, which it does not follow either. A packaged app's
 * node_modules holds exactly these.
 */
function productionPackages(lock) {
  const excluded = excludedPackageFolders()
  const found = new Set()
  const queue = ['']
  while (queue.length > 0) {
    const from = queue.shift()
    const entry = lock.packages[from]
    for (const name of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      const path = resolveInLock(lock, from, name)
      if (path && !found.has(path)) {
        found.add(path)
        queue.push(path)
      }
    }
  }
  return [...found]
    .filter((path) => !excluded.some((pattern) => pattern.test(path)))
    .map((path) => ({ path, entry: lock.packages[path] }))
}

// --- what the bundles carry ---------------------------------------------------

function runProductionBuild() {
  const require = createRequire(import.meta.url)
  const pkg = require.resolve('electron-vite/package.json')
  const bin = join(dirname(pkg), readJson(pkg).bin['electron-vite'])
  const outDir = mkdtempSync(join(tmpdir(), 'builddog-notices-'))
  try {
    const result = spawnSync(process.execPath, [bin, 'build', '--outDir', outDir, '--logLevel', 'error'], {
      cwd: ROOT,
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    if (result.status !== 0) throw new Error('The production build failed, so the bundles could not be read.')
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}

/** The package folders that the newest build's bundles hold, and the fonts that it ships, from its records. */
function readBuildRecords() {
  const records = existsSync(RECORDS_DIR)
    ? readdirSync(RECORDS_DIR)
        .filter((file) => file.endsWith('.json'))
        .map((file) => ({ file, ...readJson(join(RECORDS_DIR, file)) }))
    : []
  const newest = records
    .map((record) => record.build)
    .sort()
    .at(-1)
  const ofBuild = records.filter((record) => record.build === newest)
  for (const target of ['main', 'preload', 'renderer']) {
    if (!ofBuild.some((record) => record.target === target)) {
      throw new Error(`The build left no record of the ${target} bundle's packages in ${RECORDS_DIR}.`)
    }
  }
  // Records of older builds are spent: the newest build wrote a file of its own for every run.
  for (const record of records) {
    if (record.build !== newest) rmSync(join(RECORDS_DIR, record.file), { force: true })
  }
  return {
    packages: new Set([...ofBuild.flatMap((record) => record.packages), ...EXTRA_BUNDLED]),
    fonts: ofBuild.flatMap((record) => record.fonts ?? []),
  }
}

// --- the notices ----------------------------------------------------------------

/**
 * One notice for each name and version. A package that is built for one
 * platform (an `os` or `cpu` field) ships only on that platform, and only the
 * matching one is installed, so the platform builds of one package share a
 * notice whose text is read from whichever of them is installed. That keeps
 * the file the same on every computer that writes it.
 */
function collectNotices(lock, bundled) {
  const byKey = new Map()
  const platformGroups = new Map()

  const add = (path, entry) => {
    const dir = join(ROOT, path)
    const installed = existsSync(join(dir, 'package.json'))
    const manifest = installed ? readJson(join(dir, 'package.json')) : {}
    const name = manifest.name ?? entry?.name ?? path.slice(path.lastIndexOf('node_modules/') + 13)
    const version = manifest.version ?? entry?.version
    if (entry?.os || entry?.cpu) {
      const parent = Object.entries(lock.packages).find(([, other]) => other.optionalDependencies?.[name])
      const groupName = parent ? (parent[1].name ?? parent[0].slice(parent[0].lastIndexOf('node_modules/') + 13)) : name
      const key = `${groupName} ${version}`
      const group = platformGroups.get(key) ?? { groupName, version, members: new Set(), licences: new Set(), dirs: [] }
      group.members.add(name)
      group.licences.add(declaredLicence(manifest, entry.license))
      if (installed) group.dirs.push(dir)
      platformGroups.set(key, group)
      return
    }
    if (!installed) throw new Error(`${path} is in the lockfile but not installed. Run npm ci first.`)
    const key = `${name} ${version}`
    if (byKey.has(key)) return
    const licence = DECLARED_LICENCE_FIXES[key] ?? declaredLicence(manifest, entry?.license)
    byKey.set(key, { name, version, licence, texts: licenceTexts(dir) })
  }

  for (const { path, entry } of productionPackages(lock)) add(path, entry)
  for (const path of bundled) add(path, lock.packages[path])

  for (const group of platformGroups.values()) {
    if (group.dirs.length === 0) {
      throw new Error(`None of the platform builds of ${group.groupName} ${group.version} is installed here.`)
    }
    const members = [...group.members].sort()
    byKey.set(`${group.groupName} (platform builds) ${group.version}`, {
      name: members.length === 1 ? members[0] : `${group.groupName}-<platform>`,
      version: group.version,
      licence: [...group.licences].sort().join(' AND '),
      platformMembers: members.length === 1 ? null : members,
      texts: licenceTexts(group.dirs.sort()[0]),
    })
  }

  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version))
}

function electronNotice() {
  const dir = join(ROOT, 'node_modules', 'electron')
  const manifest = readJson(join(dir, 'package.json'))
  return { name: 'electron', version: manifest.version, licence: declaredLicence(manifest), texts: licenceTexts(dir) }
}

function renderNotice(notice) {
  const lines = [RULE, `${notice.name} ${notice.version} (${notice.licence})`, '']
  if (notice.platformMembers) {
    lines.push(
      `One of these packages ships, the one for the computer that the app runs on: ${notice.platformMembers.join(', ')}.`,
      '',
    )
  }
  if (notice.name === 'electron') {
    lines.push(
      'Chromium’s notices, with those of the libraries that it includes, ship with the app in LICENSES.chromium.html.',
      '',
    )
  }
  if (notice.texts.length === 0) {
    lines.push(`This package ships no licence file. Its package.json gives its licence as ${notice.licence}.`, '')
  }
  for (const { text } of notice.texts) lines.push(text, '')
  return lines.join('\n')
}

function renderNotices(notices, fonts) {
  const width = Math.max(...notices.map((notice) => `${notice.name} ${notice.version}`.length))
  return [
    'Generated by scripts/third-party-notices.mjs. Do not edit it by hand: run `npm run notices` to write it again.',
    '',
    'BuildDog is built with the open-source software below. Each package’s copyright and licence notice follows, as its licence asks.',
    '',
    ...notices.map((notice) => `${`${notice.name} ${notice.version}`.padEnd(width)}  ${notice.licence}`),
    '',
    ...notices.map(renderNotice),
    ...renderFonts(fonts),
  ]
    .join('\n')
    .replace(/\n+$/u, '\n')
}

// --- the fonts ------------------------------------------------------------------

/**
 * The font families that ship, each with the package version that it came
 * in, and every shipped font file that no entry in FONTS matches.
 */
function collectFonts(fonts) {
  const families = new Map()
  const unmatched = []
  for (const font of fonts) {
    const entry = font.source ? FONTS.find((candidate) => candidate.source.test(font.source)) : null
    if (!entry) {
      unmatched.push(font)
      continue
    }
    const folder = /^(.*node_modules\/(?:@[^/]+\/[^/]+|[^/]+))\//u.exec(font.source)?.[1]
    const manifest = readJson(join(ROOT, folder, 'package.json'))
    families.set(entry.family, { ...entry, from: `${manifest.name} ${manifest.version}` })
  }
  const shipped = [...families.values()].sort((a, b) => a.family.localeCompare(b.family, 'en'))
  return { shipped, unmatched }
}

function renderFonts(fonts) {
  if (fonts.length === 0) return []
  const texts = [...new Set(fonts.map((font) => font.licence))].filter((licence) => FONT_LICENCE_TEXTS[licence]).sort()
  return [
    RULE,
    'Fonts',
    '',
    'The app ships these fonts. Their licences are often not the licence of the package that they come in, so each',
    'one is listed with its own copyright notice, and the full text of each licence that they name follows them.',
    '',
    ...fonts.flatMap((font) => [`${font.family}, in ${font.from} (${font.licence})`, ...font.notice, '']),
    ...texts.flatMap((licence) => [
      RULE,
      FONT_LICENCE_TEXTS[licence].title,
      '',
      readFileSync(join(NOTICE_TEXTS_DIR, FONT_LICENCE_TEXTS[licence].file), 'utf8').trim(),
      '',
    ]),
  ]
}

// --- the licence gate -----------------------------------------------------------

/** Whether an SPDX expression is satisfied by the allowed licences: any side of OR, every side of AND. */
function licenceAllowed(expression, allowed = ALLOWED_LICENCES) {
  const tokens = expression
    .replace(/[()]/gu, (bracket) => ` ${bracket} `)
    .split(/\s+/u)
    .filter(Boolean)
  let at = 0
  const term = () => {
    const token = tokens[at++]
    if (token === '(') {
      const value = or()
      at++
      return value
    }
    // `WITH` adds an exception to a licence, which only ever widens it.
    if (tokens[at] === 'WITH') at += 2
    return allowed.has(token?.replace(/\+$/u, ''))
  }
  const and = () => {
    let value = term()
    while (tokens[at] === 'AND') {
      at++
      value = term() && value
    }
    return value
  }
  const or = () => {
    let value = and()
    while (tokens[at] === 'OR') {
      at++
      value = and() || value
    }
    return value
  }
  return tokens.length > 0 && or() && at === tokens.length
}

function disallowed(notices) {
  return notices.filter((notice) => {
    if (licenceAllowed(notice.licence)) return false
    const exception = PACKAGE_EXCEPTIONS[notice.name]
    return !(exception && exception.licence === notice.licence)
  })
}

// --- the command ----------------------------------------------------------------

function indexOf(text) {
  const lines = text.split('\n')
  const start = lines.indexOf('', lines.indexOf('') + 1) + 1
  const end = lines.indexOf('', start)
  return new Set(lines.slice(start, end).map((line) => line.replace(/\s{2,}/u, '  ')))
}

async function main() {
  const check = process.argv.includes('--check')
  const lock = readJson(join(ROOT, 'package-lock.json'))
  runProductionBuild()
  const records = readBuildRecords()
  const bundled = new Set([...records.packages, ...(await wslServerBundledPackages())])
  const notices = [electronNotice(), ...collectNotices(lock, bundled)]
  const fonts = collectFonts(records.fonts)
  const text = renderNotices(notices, fonts.shipped)

  const refused = disallowed(notices)
  for (const notice of refused) {
    console.error(`${notice.name} ${notice.version} ships under ${notice.licence}, which is not an allowed licence.`)
  }
  const refusedFonts = fonts.shipped.filter((font) => !font.exception && !licenceAllowed(font.licence))
  for (const font of refusedFonts) {
    console.error(`The ${font.family} font ships under ${font.licence}, which is not an allowed licence.`)
  }
  for (const font of fonts.unmatched) {
    console.error(`The font ${font.file} (from ${font.source ?? 'an unknown file'}) ships with no recorded licence.`)
  }
  if (fonts.unmatched.length > 0) {
    console.error('Record the licence of every shipped font in FONTS in scripts/third-party-notices.mjs.')
  }
  if (refused.length + refusedFonts.length > 0) {
    console.error(
      `${refused.length + refusedFonts.length} shipped package(s) or font(s) are outside the allowed licences. ` +
        'Remove them, or add a reasoned entry to ALLOWED_LICENCES, PACKAGE_EXCEPTIONS or FONTS in ' +
        'scripts/third-party-notices.mjs.',
    )
  }
  const failed = refused.length + refusedFonts.length + fonts.unmatched.length > 0

  if (!check) {
    writeFileSync(NOTICES_FILE, text)
    console.log(
      `Wrote the notices of ${notices.length} packages and ${fonts.shipped.length} font families to ` +
        'resources/third-party-notices.txt.',
    )
    process.exitCode = failed ? 1 : 0
    return
  }

  const current = existsSync(NOTICES_FILE) ? readFileSync(NOTICES_FILE, 'utf8').replace(/\r\n/gu, '\n') : ''
  if (current !== text) {
    const was = indexOf(current)
    const now = indexOf(text)
    for (const line of now) if (!was.has(line)) console.error(`  new or changed: ${line}`)
    for (const line of was) if (!now.has(line)) console.error(`  gone: ${line}`)
    console.error(
      'resources/third-party-notices.txt is out of date with the lockfile or the bundles. Run `npm run notices` and commit the result.',
    )
    process.exitCode = 1
  } else if (!failed) {
    console.log(
      `The notices of ${notices.length} packages and ${fonts.shipped.length} font families are up to date, ` +
        'and every licence is allowed.',
    )
  }
  if (failed) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
