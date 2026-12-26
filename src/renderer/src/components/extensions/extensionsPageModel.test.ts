import assert from 'node:assert/strict'
import { test } from 'vitest'

import { ALL_PREVIEW_ROWS, entryMatches, extensionsPageView, type ExtensionsPageEntry } from './extensionsPageModel'

const entry = (name: string, ...words: string[]): ExtensionsPageEntry => ({ key: name, name, words })

const lists = {
  extensions: [entry('Design', 'Design systems, rendered from disk'), entry('Changelog')],
  plugins: [entry('github', 'Anthropic'), entry('review-loop'), entry('documents'), entry('figma'), entry('linear')],
  mcp: [entry('playwright', 'Needs sign-in')],
  skills: [] as ExtensionsPageEntry[],
}

test('All lists each kind, in filter order, a few rows each', () => {
  const view = extensionsPageView(lists, 'all', '')
  assert.deepEqual(
    view.sections.map((section) => section.kind),
    ['extensions', 'plugins', 'mcp', 'skills'],
    'a kind with nothing in it stands there too, to say what it is',
  )
  const plugins = view.sections[1]!
  assert.equal(plugins.total, 5)
  assert.equal(plugins.shown.length, ALL_PREVIEW_ROWS)
  assert.equal(plugins.more, 1, 'the rest are behind Show all')
  assert.deepEqual(view.counts, { extensions: 2, plugins: 5, mcp: 1, skills: 0 })
  assert.equal(view.nothingMatches, false)
})

test('a kind’s own filter lists every row, and stands even when it is empty', () => {
  const plugins = extensionsPageView(lists, 'plugins', '')
  assert.deepEqual(
    plugins.sections.map((section) => [section.kind, section.shown.length, section.more]),
    [['plugins', 5, 0]],
  )
  const skills = extensionsPageView(lists, 'skills', '')
  assert.deepEqual(
    skills.sections.map((section) => [section.kind, section.total]),
    [['skills', 0]],
  )
})

test('the search reads names and the other words a row shows, and the counts follow it', () => {
  const view = extensionsPageView(lists, 'all', 'SIGN-IN')
  assert.deepEqual(
    view.sections.map((section) => section.kind),
    ['mcp'],
  )
  assert.deepEqual(view.counts, { extensions: 0, plugins: 0, mcp: 1, skills: 0 })
  assert.equal(extensionsPageView(lists, 'all', 'rendered').sections[0]?.shown[0]?.name, 'Design')
  assert.equal(extensionsPageView(lists, 'all', 'anthropic').sections[0]?.shown[0]?.name, 'github')
})

test('a search that matches nothing says so; an empty search never does', () => {
  assert.equal(extensionsPageView(lists, 'all', 'zzz').nothingMatches, true)
  assert.equal(extensionsPageView(lists, 'all', '   ').nothingMatches, false)
  assert.equal(entryMatches(entry('github'), '  '), true)
})
