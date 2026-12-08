import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { THEME_TOKENS } from '../src/index'
import { test } from 'vitest'

test('theme-tokens-guard', async () => {
  // Every published theme token must actually be available in every app theme:
  // defined in the TOP-LEVEL base `:root` block, which cascades everywhere,
  // unconditionally. Every theme other than Dark and Light is a file of colours
  // set on top of that base, so the base is the only place a token can be sure
  // of. A theme refactor that drops a published token, or moves it behind an
  // at-rule condition, fails here instead of silently breaking installed modules.

  type Block = { selector: string; body: string }

  // Balanced-brace scan of TOP-LEVEL blocks only. A `:root` nested inside an
  // at-rule (@media, @supports, a conditioned @layer) is conditional and must
  // NOT count as base coverage, so at-rule blocks are consumed whole (their
  // nested content never surfaces as a top-level selector).
  function topLevelBlocks(css: string): Block[] {
    const blocks: Block[] = []
    let i = 0
    for (;;) {
      const open = css.indexOf('{', i)
      if (open === -1) break
      // Preceding top-level statements (`@layer a, b;`) end at ';' — the
      // selector is only the segment after the last one.
      const before = css.slice(i, open)
      const selector = before.slice(before.lastIndexOf(';') + 1).trim()
      let depth = 1
      let j = open + 1
      while (j < css.length && depth > 0) {
        if (css[j] === '{') depth += 1
        else if (css[j] === '}') depth -= 1
        j += 1
      }
      blocks.push({ selector, body: css.slice(open + 1, j - 1) })
      i = j
    }
    return blocks
  }

  function customProps(body: string): Set<string> {
    return new Set([...body.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!))
  }

  function main(): void {
    const cssPath = join(process.cwd(), 'src', 'renderer', 'src', 'assets', 'index.css')
    let css = readFileSync(cssPath, 'utf8')
    // @import url(...) values carry semicolons and commas that would pollute the
    // selector of the first block; strip whole import lines, then comments.
    css = css.replace(/^@import[^\n]*$/gm, '')
    css = css.replace(/\/\*[\s\S]*?\*\//g, '')

    const base = new Set<string>()
    for (const block of topLevelBlocks(css)) {
      if (block.selector.startsWith('@')) continue
      const props = customProps(block.body)
      const parts = block.selector
        .split(',')
        .map((piece) => piece.trim())
        .filter(Boolean)
      if (parts.includes(':root')) props.forEach((prop) => base.add(prop))
    }

    const missing = THEME_TOKENS.filter((token) => !base.has(token))
    assert.deepEqual(missing, [], `published THEME_TOKENS entries are not in the top-level base :root block`)

    console.log(`theme tokens guard passed (${THEME_TOKENS.length} tokens in the base)`)
  }

  main()
})
