import assert from 'node:assert/strict'

import { knowledgeLaunchContext } from '../project-knowledge'
import {
  HOST_CONTEXT_BOUNDARY_LINE,
  HOST_CONTEXT_CLOSE_TAG,
  HOST_CONTEXT_OPEN_TAG,
  CURSOR_HOST_CONTEXT_PLUGIN_NAME,
  EDITOR_TOOLS_HOST_CONTEXT_SECTION,
  buildCursorHostContextPluginManifest,
  buildCursorHostContextRuleFile,
  buildHostContextDocument,
  toTomlBasicString,
  wrapHostContextForPrompt,
} from './document'
import { test } from 'vitest'

test('document', async () => {
  // The host-context document. Two invariants carry the whole feature: the
  // boundary is stated FIRST in every mode, and the knowledge section's wording
  // is the wording the old prompt suffix already used — the channel changed, the
  // instructions did not.

  // A section that an installed extension adds for the project
  // (`contributes.agentContext`), as the server that starts the agent fills it in.
  const SECTION = '## Design\n\nA design system is attached at `/repo/design-system`.'

  function run(name: string, body: () => void): void {
    body()
    console.log(`ok - ${name}`)
  }

  run('nothing to say means no document at all', () => {
    // A plain repo launches exactly as it did: no file, no flag, no wrapping.
    assert.equal(buildHostContextDocument({}), null)
    assert.equal(buildHostContextDocument({ knowledge: { ok: false } }), null)
  })

  run('the boundary line comes first, in every document', () => {
    const doc = buildHostContextDocument({ extensionSections: [SECTION] })
    assert.ok(doc)
    assert.equal(doc.split('\n')[0], HOST_CONTEXT_BOUNDARY_LINE)
    // It says who is speaking and that this is not the user talking — the whole
    // reason a flag-delivered document still needs a preamble.
    assert.match(HOST_CONTEXT_BOUNDARY_LINE, /BuildDog/)
    assert.match(HOST_CONTEXT_BOUNDARY_LINE, /not part of the user/)
  })

  run('an extension’s section with no knowledge folder still emits — the knowledge-independent invariant', () => {
    const doc = buildHostContextDocument({ extensionSections: [SECTION] })
    assert.ok(doc)
    assert.ok(doc.includes(SECTION), 'the section, verbatim')
    assert.ok(!doc.includes('## Knowledge'), 'no knowledge section when none is configured')
  })

  run('a knowledge folder with no extension section still emits', () => {
    const doc = buildHostContextDocument({
      knowledge: { ok: true, rootPath: '/repo/knowledge', relativeRoot: 'knowledge' },
    })
    assert.ok(doc)
    const shipped = knowledgeLaunchContext({ ok: true, rootPath: '/repo/knowledge', relativeRoot: 'knowledge' })
    assert.ok(shipped.promptSuffix)
    assert.ok(doc.includes(shipped.promptSuffix), 'same sentence the prompt suffix used')
    assert.ok(doc.includes('## Knowledge\n\nThis project keeps its notes as Markdown in `knowledge`.'))
    assert.match(doc, /Read the index notes there first\./)
    assert.ok(!doc.includes('## Design'), 'no extension section when none is given')
  })

  run('a configured-but-unreadable knowledge root is still said out loud', () => {
    // Saying nothing would leave the agent free to guess another knowledge folder,
    // which is exactly what the shipped line forbids.
    const doc = buildHostContextDocument({ knowledge: { ok: false, relativeRoot: 'knowledge' } })
    assert.ok(doc)
    assert.match(doc, /missing or inaccessible/)
    assert.match(doc, /Do not guess another knowledge folder/)
  })

  run('both sections appear, the extension’s first', () => {
    const doc = buildHostContextDocument({
      extensionSections: [SECTION],
      knowledge: { ok: true, rootPath: '/repo/knowledge', relativeRoot: 'knowledge' },
    })
    assert.ok(doc)
    assert.ok(doc.indexOf('## Knowledge') > 0, 'the knowledge section is there')
    assert.ok(doc.indexOf('## Design') < doc.indexOf('## Knowledge'))
  })

  run('the prompt fallback puts the block AFTER the request', () => {
    const doc = buildHostContextDocument({ extensionSections: [SECTION] })
    const wrapped = wrapHostContextForPrompt(doc, 'Build the settings page.')
    assert.ok(wrapped)
    assert.ok(wrapped.startsWith('Build the settings page.'), 'the request is first so the title hook sees it')
    assert.ok(wrapped.includes(HOST_CONTEXT_OPEN_TAG), 'tagged, so host words are recoverable')
    assert.ok(wrapped.includes(HOST_CONTEXT_CLOSE_TAG))
    assert.ok(
      wrapped.indexOf('Build the settings page.') < wrapped.indexOf(HOST_CONTEXT_OPEN_TAG),
      'host context sits below the request',
    )
  })

  run('with no document the prompt is returned untouched', () => {
    assert.equal(wrapHostContextForPrompt(null, 'Build it.'), 'Build it.')
    assert.equal(wrapHostContextForPrompt(null, undefined), undefined)
  })

  run('the TOML literal survives quotes, backslashes and newlines', () => {
    // codex parses `-c developer_instructions=<value>` as TOML, so the value has
    // to be a real basic string — an unescaped newline is a parse error, and an
    // unescaped quote silently truncates the document.
    const literal = toTomlBasicString('line one\nsays "hi" \\ ok')
    assert.equal(literal, '"line one\\nsays \\"hi\\" \\\\ ok"')
    assert.ok(!literal.slice(1, -1).includes('\n'), 'no raw newline inside a basic string')
  })

  run('the Cursor plugin rule is always-apply and carries the same document', () => {
    const doc = buildHostContextDocument({ extensionSections: [SECTION] }) as string
    const rule = buildCursorHostContextRuleFile(doc)
    assert.ok(rule.startsWith('---\n'))
    assert.match(rule, /^alwaysApply: true$/m)
    assert.ok(rule.includes(doc), 'the body is the host-context document, not a restatement of it')
    assert.ok(!rule.includes('<host-context>'), 'prompt tags belong on the prompt fallback, not the rule')
    const manifest = JSON.parse(buildCursorHostContextPluginManifest()) as { name: string }
    assert.equal(manifest.name, CURSOR_HOST_CONTEXT_PLUGIN_NAME)
  })

  console.log('host-context document tests passed')
})

test('an agent bound to a workspace is told when to open files instead of pasting paths', () => {
  const doc = buildHostContextDocument({ editorTools: true })
  assert.ok(doc)
  assert.equal(doc.split('\n')[0], HOST_CONTEXT_BOUNDARY_LINE)
  assert.ok(doc.includes('## Showing files and diffs'))
  assert.ok(doc.includes('editor_open'))
  assert.ok(doc.includes('do not retry'))
  // Short on purpose: the section is read on every turn.
  assert.ok(EDITOR_TOOLS_HOST_CONTEXT_SECTION.split('\n').length <= 4)
  // A launch without the tools says nothing new.
  assert.equal(buildHostContextDocument({ editorTools: false }), null)
})

test('an extension’s agent context is a section of its own, and alone is enough for a document', () => {
  const section = '## Design\n\nA design system is attached at `/Users/dev/app/design-system`.'
  const doc = buildHostContextDocument({ extensionSections: [section] })
  assert.ok(doc)
  assert.equal(doc.split('\n')[0], HOST_CONTEXT_BOUNDARY_LINE)
  assert.ok(doc.endsWith(section))
  assert.equal(buildHostContextDocument({ extensionSections: [] }), null)
})
