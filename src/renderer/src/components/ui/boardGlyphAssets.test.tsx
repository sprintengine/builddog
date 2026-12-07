// The lifecycle glyphs, the bare runtime marks and the design-preview mark are
// drawn twice: the React twin the app renders, and the framework-neutral asset
// in design-system/glyphs/. A board drawn from the assets has to show what the
// app shows, so each asset's geometry is held to its twin's.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { JSDOM } from 'jsdom'
import type { JSX } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import CliIcon from '../CliIcon'
import { MockupGlyph } from './CommonGlyphs'
import { LifecycleGlyph } from './LifecycleGlyph'
import type { LifecycleState } from '../../../../shared/lifecycle-state'
import type { AgentCli } from '../../../../shared/workspace'

const GLYPHS = join(process.cwd(), 'design-system', 'glyphs')
const dom = new JSDOM('<!doctype html><html><body></body></html>')

/** A drawing as what it draws: each shape's geometry, sorted. A mask's ground is left out, and its check kept. */
function shapes(markup: string): string[] {
  const holder = dom.window.document.createElement('div')
  holder.innerHTML = markup
  return Array.from(holder.querySelectorAll('path, rect, circle, ellipse'))
    .filter((node) => !(node.closest('mask') && node.tagName.toLowerCase() === 'rect'))
    .map((node) =>
      [
        node.tagName.toLowerCase(),
        ...['d', 'x', 'y', 'width', 'height', 'rx', 'cx', 'cy', 'r'].map((name) => node.getAttribute(name) ?? ''),
      ]
        .join(' ')
        .trim(),
    )
    .sort()
}

const asset = (name: string) => shapes(readFileSync(join(GLYPHS, `${name}.svg`), 'utf8'))
const drawn = (element: JSX.Element) => shapes(renderToStaticMarkup(element))

const LIFECYCLE: LifecycleState[] = [
  'todo',
  'idea',
  'ready',
  'in_progress',
  'needs_input',
  'blocked',
  'paused',
  'done',
  'archived',
  'failed',
]

test('every lifecycle state has an asset drawn as LifecycleGlyph draws it', () => {
  for (const state of LIFECYCLE) {
    const name = `lifecycle-${state.replace(/_/gu, '-')}`
    const twin = drawn(<LifecycleGlyph state={state} />)
    // Paused's two bars are one path in the asset and two in the component.
    const joined = state === 'paused' ? [twin[0]!, 'path M6.5 5.9v4.2M9.5 5.9v4.2'].sort() : twin
    expect(asset(name), name).toEqual(joined)
  }
})

test('every runtime mark has a bare asset drawn as CliIcon draws it', () => {
  const kinds: Array<[string, AgentCli]> = [
    ['claude-code', 'claude-code'],
    ['codex', 'codex'],
    ['opencode', 'opencode'],
    ['zai', 'zai'],
    ['grok', 'grok'],
    ['kimi', 'kimi-code'],
    ['cursor', 'cursor'],
    ['muse', 'muse'],
    ['terminal', 'terminal' as AgentCli],
  ]
  for (const [kind, cli] of kinds) expect(asset(`cli-${kind}`), kind).toEqual(drawn(<CliIcon cli={cli} />))
})

test('the design-preview mark matches its asset', () => {
  expect(asset('mockup')).toEqual(drawn(<MockupGlyph />))
})
