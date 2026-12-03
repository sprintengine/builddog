import { describe, expect, test } from 'vitest'

import {
  findProjectKnowledge,
  knowledgeBaseInstruction,
  knowledgeBaseLocation,
  knowledgeBaseOf,
  knowledgeRelativeFolder,
  normalizeProjectKnowledgeValue,
  parseGitHubRepository,
  shortenHome,
} from './knowledge-base'
import { listOpenProjectKnowledge, resolveProjectKnowledgeConfig } from './project-knowledge'

describe('a knowledge base setting', () => {
  test('a folder kept relative to the project, as before the kinds, is still read as that folder', () => {
    expect(normalizeProjectKnowledgeValue(' notes/ ')).toBe('notes')
    expect(knowledgeBaseOf('/Users/dev/studio', 'notes')).toEqual({ kind: 'folder', path: '/Users/dev/studio/notes' })
    expect(knowledgeBaseOf('/Users/dev/studio', '../shared-notes')).toEqual({
      kind: 'folder',
      path: '/Users/dev/shared-notes',
    })
    expect(knowledgeBaseOf('\\\\build-box\\share\\studio', '..\\..\\notes')).toEqual({
      kind: 'folder',
      path: '\\\\build-box\\share\\notes',
    })
    expect(knowledgeBaseOf('C:\\work\\studio', 'docs\\kb')).toEqual({
      kind: 'folder',
      path: 'C:\\work\\studio\\docs\\kb',
    })
  })

  test('each kind is kept only when well formed', () => {
    expect(normalizeProjectKnowledgeValue({ kind: 'folder', path: 'relative' })).toBeNull()
    expect(normalizeProjectKnowledgeValue({ kind: 'folder', path: '/Users/dev/notes' })).toEqual({
      kind: 'folder',
      path: '/Users/dev/notes',
    })
    expect(
      normalizeProjectKnowledgeValue({
        kind: 'repository',
        repository: 'acme/handbook',
        path: '/data/kb/acme/handbook',
      }),
    ).toEqual({ kind: 'repository', repository: 'acme/handbook', path: '/data/kb/acme/handbook' })
    expect(normalizeProjectKnowledgeValue({ kind: 'repository', repository: 'not a repo', path: '/x' })).toBeNull()
    expect(normalizeProjectKnowledgeValue({ kind: 'mcp', serverId: 'docs-search' })).toEqual({
      kind: 'mcp',
      serverId: 'docs-search',
      name: 'docs-search',
    })
    expect(normalizeProjectKnowledgeValue({ kind: 'vector-index' })).toBeNull()
  })

  test('the deepest project a folder is inside owns it, worktree paths aside', () => {
    const roots = {
      '/Users/dev/studio': { kind: 'folder' as const, path: '/Users/dev/notes' },
      '/Users/dev/studio/packages/app': 'docs',
    }
    expect(findProjectKnowledge('/Users/dev/studio/src', roots)?.projectRoot).toBe('/Users/dev/studio')
    expect(findProjectKnowledge('/Users/dev/studio/packages/app/src', roots)?.value).toBe('docs')
    expect(findProjectKnowledge('/Users/dev/studio-other', roots)).toBeNull()
  })
})

describe('what the agent is told', () => {
  test('one line, where it is and nothing about how to use it', () => {
    expect(knowledgeBaseInstruction({ kind: 'folder', path: '/Users/dev/notes' })).toBe(
      'A knowledge base is configured at /Users/dev/notes.',
    )
    expect(
      knowledgeBaseInstruction({ kind: 'repository', repository: 'acme/handbook', path: '/data/kb/acme/handbook' }),
    ).toBe('A knowledge base is configured at /data/kb/acme/handbook.')
    expect(knowledgeBaseInstruction({ kind: 'mcp', serverId: 'ds', name: 'docs-search' })).toBe(
      'A knowledge base is available through the docs-search MCP server.',
    )
  })
})

describe('as a person reads it', () => {
  test('a folder under home is written from ~', () => {
    expect(shortenHome('/Users/dev/notes/kb', '/Users/dev')).toBe('~/notes/kb')
    expect(shortenHome('/opt/notes', '/Users/dev')).toBe('/opt/notes')
    expect(knowledgeBaseLocation({ kind: 'repository', repository: 'acme/handbook', path: '/x' })).toBe('acme/handbook')
  })

  test('a repository is taken as owner/name or a GitHub link', () => {
    expect(parseGitHubRepository('acme/handbook')).toBe('acme/handbook')
    expect(parseGitHubRepository('https://github.com/acme/handbook')).toBe('acme/handbook')
    expect(parseGitHubRepository('https://github.com/acme/handbook.git')).toBe('acme/handbook')
    expect(parseGitHubRepository('github.com/acme/handbook/tree/main/docs')).toBe('acme/handbook')
    expect(parseGitHubRepository('git@github.com:acme/handbook.git')).toBe('acme/handbook')
    expect(parseGitHubRepository('acme')).toBeNull()
    expect(parseGitHubRepository('https://example.com/acme/handbook')).toBeNull()
    expect(parseGitHubRepository('acme/..')).toBeNull()
  })
})

describe('a worktree', () => {
  test('files under the repository it was cut from, in Settings and for a terminal launch', () => {
    const roots = { '/Users/dev/studio': { kind: 'folder' as const, path: '/Users/dev/notes' } }
    const entries = listOpenProjectKnowledge(
      [{ folderPath: '/Users/dev/.worktrees/studio-ab12', worktree: { repoRoot: '/Users/dev/studio' } }],
      roots,
    )
    expect(entries.map((entry) => [entry.projectRoot, entry.knowledgeBase])).toEqual([
      ['/Users/dev/studio', { kind: 'folder', path: '/Users/dev/notes' }],
    ])
  })
})

describe('a terminal launch', () => {
  test('keeps reading a folder kept relative to the project', () => {
    expect(resolveProjectKnowledgeConfig('/Users/dev/studio', { '/Users/dev/studio': 'docs/kb' })).toEqual({
      projectRoot: '/Users/dev/studio',
      relativeRoot: 'docs/kb',
      inherited: false,
    })
  })

  test('names a folder of the new kinds relative to the project, and nothing for an MCP server', () => {
    expect(
      resolveProjectKnowledgeConfig('/Users/dev/studio/src', {
        '/Users/dev/studio': { kind: 'folder', path: '/Users/dev/notes' },
      }),
    ).toEqual({ projectRoot: '/Users/dev/studio', relativeRoot: '../notes', inherited: true })
    expect(
      resolveProjectKnowledgeConfig('/Users/dev/studio', {
        '/Users/dev/studio': { kind: 'mcp', serverId: 'ds', name: 'docs-search' },
      }),
    ).toBeNull()
    expect(knowledgeRelativeFolder('C:/work/studio', { kind: 'folder', path: 'D:/notes' })).toBeNull()
  })
})
