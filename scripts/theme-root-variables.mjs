// The custom properties that <html> carries for a theme, worked out from the
// stylesheets the way a browser's cascade does it for the root element: the
// rules whose selector matches <html> with the given attributes, ranked by
// specificity and then by order, with inline variables above them all, and
// every `var()` resolved. It is used to prove that moving a theme out of the
// stylesheet into a file of its own changed none of the values it paints.
//
// Only what can match <html> is read: `:root`, `html` and attribute tests on
// them (`[a="b"]`, `[a]`, `:not([a])`). Rules inside an @-rule are skipped,
// which is the same before and after a theme moves, since none of them set a
// theme's colours.

/** @returns {Array<{ selectors: string[], declarations: Array<[string, string]> }>} */
function rulesOf(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = []
  let depth = 0
  let start = 0
  let selector = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '{') {
      if (depth === 0) {
        selector = text.slice(start, index).trim()
        start = index + 1
      }
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        if (!selector.startsWith('@')) {
          const body = text.slice(start, index)
          rules.push({
            selectors: selector.split(',').map((part) => part.trim()),
            declarations: [...body.matchAll(/(--[\w-]+)\s*:\s*([^;{}]*?)\s*(?:;|$)/g)].map((match) => [
              match[1],
              match[2].trim().replace(/\s+/g, ' '),
            ]),
          })
        }
        start = index + 1
      }
    } else if (char === ';' && depth === 0) {
      start = index + 1
    }
  }
  return rules
}

const PART = /^(?:\[([\w-]+)(?:="([^"]*)")?\]|:not\(\[([\w-]+)(?:="([^"]*)")?\]\))/

/** The selector's specificity when it matches <html> with these attributes, or null. */
function rootSpecificity(selector, attributes) {
  let rest = selector
  let specificity = 0
  if (rest.startsWith(':root')) {
    specificity += 100
    rest = rest.slice(5)
  } else if (rest.startsWith('html')) {
    specificity += 1
    rest = rest.slice(4)
  }
  if (rest === selector) {
    // Nothing named the root: only a bare attribute selector can still match it.
    if (!rest.startsWith('[')) return null
  }
  while (rest.length > 0) {
    const match = PART.exec(rest)
    if (!match) return null
    specificity += 100
    if (match[1] !== undefined) {
      const value = attributes[match[1]]
      if (value === undefined || (match[2] !== undefined && value !== match[2])) return null
    } else {
      const value = attributes[match[3]]
      const present = value !== undefined && (match[4] === undefined || value === match[4])
      if (present) return null
    }
    rest = rest.slice(match[0].length)
  }
  return specificity
}

function resolve(value, lookup, depth = 0) {
  if (depth > 32) return value
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, (_, name, fallback) => {
    const found = lookup(name)
    if (found !== undefined) return resolve(found, lookup, depth + 1)
    return fallback !== undefined ? resolve(String(fallback).trim(), lookup, depth + 1) : ''
  })
}

/**
 * Every custom property on <html>, resolved, for stylesheets given in their
 * cascade order, the attributes <html> carries and the variables set inline.
 *
 * @param {readonly string[]} stylesheets
 * @param {Readonly<Record<string, string>>} attributes
 * @param {Readonly<Record<string, string>>} [inline]
 * @returns {Record<string, string>}
 */
export function rootVariables(stylesheets, attributes, inline = {}) {
  const winners = new Map()
  let order = 0
  for (const css of stylesheets) {
    for (const rule of rulesOf(css)) {
      let best = null
      for (const selector of rule.selectors) {
        const specificity = rootSpecificity(selector, attributes)
        if (specificity !== null && (best === null || specificity > best)) best = specificity
      }
      order += 1
      if (best === null) continue
      for (const [name, value] of rule.declarations) {
        const current = winners.get(name)
        if (!current || best >= current.specificity) winners.set(name, { specificity: best, order, value })
      }
    }
  }
  const declared = new Map([...winners].map(([name, winner]) => [name, winner.value]))
  for (const [name, value] of Object.entries(inline)) declared.set(name, value.trim().replace(/\s+/g, ' '))
  const lookup = (name) => declared.get(name)
  const out = {}
  for (const name of [...declared.keys()].sort()) out[name] = resolve(declared.get(name), lookup)
  return out
}
