import assert from 'node:assert/strict'

import type { AppSettings } from '../../../../shared/workspace'
import { defaultAppSettings } from './settingsSlice'
import { createKnowledgeSlice, normalizeProjectKnowledgeRoots } from './knowledgeSlice'
import { test } from 'vitest'

test('stored roots keep a project and a knowledge base: a folder of any kind, or one kept relative as before', () => {
  const roots = normalizeProjectKnowledgeRoots({
    '/Users/dev/project/': ' docs/knowledge ',
    '/Users/dev/bad': '/absolute',
    '/Users/dev/notes': { kind: 'folder', path: '/Users/dev/notes-kb' },
    '/Users/dev/mcp': { kind: 'mcp', serverId: 'docs-search', name: 'docs-search' },
    '/Users/dev/odd': { kind: 'index', path: '/x' },
    '': 'should-skip',
  })
  assert.deepEqual(roots, {
    '/Users/dev/project': 'docs/knowledge',
    '/Users/dev/notes': { kind: 'folder', path: '/Users/dev/notes-kb' },
    '/Users/dev/mcp': { kind: 'mcp', serverId: 'docs-search', name: 'docs-search' },
  })
  assert.deepEqual(normalizeProjectKnowledgeRoots(undefined), {})
})

test('setting a project’s knowledge base adds it, and null takes it away', () => {
  const carrier: { appSettings: AppSettings } = { appSettings: defaultAppSettings() }
  const slice = createKnowledgeSlice((mutator) => mutator(carrier))

  slice.setProjectKnowledgeRoot('/Users/dev/project/', ' docs ')
  slice.setProjectKnowledgeRoot('/Users/dev/other', { kind: 'folder', path: '/Users/dev/notes' })
  assert.deepEqual(carrier.appSettings.projectKnowledgeRoots, {
    '/Users/dev/project': 'docs',
    '/Users/dev/other': { kind: 'folder', path: '/Users/dev/notes' },
  })

  slice.setProjectKnowledgeRoot('/Users/dev/project', null)
  assert.deepEqual(carrier.appSettings.projectKnowledgeRoots, {
    '/Users/dev/other': { kind: 'folder', path: '/Users/dev/notes' },
  })
})
