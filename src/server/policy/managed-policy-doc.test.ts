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
