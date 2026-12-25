import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'

import { policyLeaves } from './policy-templates'

// The document for IT names every key of the schema, so that a key added to
// the schema without a word in the document fails here rather than reaching
// an organisation undocumented.
test('docs/managed-policy.md describes every key of the schema', () => {
  const doc = readFileSync(join(__dirname, '..', '..', '..', 'docs', 'managed-policy.md'), 'utf8')
  for (const leaf of policyLeaves()) {
    const path = leaf.path.join('.')
    assert.ok(doc.includes(`\`${path}\``), `docs/managed-policy.md does not describe ${path}`)
  }
})

// Most switches stop a connection, and IT reads this document to find the key
// that does. A switch that stops none belongs in it as well, because the
// feature that it governs is listed there.
test('docs/network-and-data.md names every feature that the schema can switch off', () => {
  const doc = readFileSync(join(__dirname, '..', '..', '..', 'docs', 'network-and-data.md'), 'utf8')
  for (const leaf of policyLeaves()) {
    if (leaf.path[0] !== 'limits' || leaf.path.at(-1) !== 'enabled') continue
    const feature = leaf.path.slice(0, -1).join('.')
    assert.ok(doc.includes(feature), `docs/network-and-data.md does not name ${feature}`)
  }
})
