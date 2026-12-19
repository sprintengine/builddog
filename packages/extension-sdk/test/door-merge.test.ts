import assert from 'node:assert/strict'
import { test } from 'vitest'

import { DOOR_MERGE_MAX_PATHS, doorMergePathMatches, doorMergePathProblem, readDoorMerge } from '../src/door-merge.js'

// A surface door's merge across machines: the rule for its paths, which the
// validator holds an author to, and the reading and matching that every
// client shares.

test('a merge path is a JSON Pointer whose last segment alone may be *', () => {
  for (const path of ['/projects', '/lanes/*', '/view/counts/*', '/*', '/a~1b/c~0d', '/view/counts/todo'])
    assert.equal(doorMergePathProblem(path), null, path)
  assert.match(doorMergePathProblem('projects') ?? '', /starts with \//)
  assert.match(doorMergePathProblem('') ?? '', /starts with \//)
  assert.match(doorMergePathProblem('/') ?? '', /empty segment/)
  assert.match(doorMergePathProblem('/lanes//cards') ?? '', /empty segment/)
  assert.match(doorMergePathProblem('/lanes/') ?? '', /empty segment/)
  assert.match(doorMergePathProblem('/*/cards') ?? '', /last segment/)
  assert.match(doorMergePathProblem('/lanes/to*') ?? '', /last segment/)
  assert.match(doorMergePathProblem('/lanes/**') ?? '', /last segment/)
  assert.match(doorMergePathProblem('/__proto__') ?? '', /__proto__/)
  assert.match(doorMergePathProblem('/a/prototype/b') ?? '', /__proto__/)
  assert.match(doorMergePathProblem('/a~2') ?? '', /~0/)
  assert.match(doorMergePathProblem('/a~') ?? '', /~0/)
  assert.match(doorMergePathProblem(`/${'a'.repeat(300)}`) ?? '', /at most 256/)
  assert.match(doorMergePathProblem('/a'.repeat(33)) ?? '', /at most 32 segments/)
})

test('a merge path names itself, or any one key in place of its last *', () => {
  assert.equal(doorMergePathMatches('/projects', '/projects'), true)
  assert.equal(doorMergePathMatches('/projects', '/projects/0'), false)
  assert.equal(doorMergePathMatches('/projects', '/project'), false)
  assert.equal(doorMergePathMatches('/lanes/*', '/lanes/todo'), true)
  assert.equal(doorMergePathMatches('/lanes/*', '/lanes/in~1review'), true)
  assert.equal(doorMergePathMatches('/lanes/*', '/lanes'), false)
  assert.equal(doorMergePathMatches('/lanes/*', '/lanes/'), false)
  assert.equal(doorMergePathMatches('/lanes/*', '/lanes/todo/0'), false)
  assert.equal(doorMergePathMatches('/lanes/*', '/lanesx/todo'), false)
  assert.equal(doorMergePathMatches('/view/counts/*', '/view/counts/done'), true)
  assert.equal(doorMergePathMatches('/*', '/projects'), true)
  assert.equal(doorMergePathMatches('/*', '/view/counts'), false)
})

test('a client reads a merge defensively: bad paths are dropped, and a merge with none is no merge', () => {
  assert.deepEqual(readDoorMerge({ lists: ['/lanes/*', '/projects'], sum: ['/view/counts/*'] }), {
    lists: ['/lanes/*', '/projects'],
    sum: ['/view/counts/*'],
  })
  assert.deepEqual(readDoorMerge({ lists: ['/projects'] }), { lists: ['/projects'] })
  // The door-wide rows are kept once each, and a row that is not a string with words is dropped.
  assert.deepEqual(readDoorMerge({ lists: ['/projects'], rows: ['*', '', 7, '*', 'all'] }), {
    lists: ['/projects'],
    rows: ['*', 'all'],
  })
  // Rows alone merge nothing, so they make no merge.
  assert.equal(readDoorMerge({ rows: ['*'] }), null)
  assert.deepEqual(readDoorMerge({ sum: ['/view/counts/*'], later: true }), { sum: ['/view/counts/*'] })
  assert.deepEqual(
    readDoorMerge({ lists: ['/projects', 'lanes', 7, '/__proto__', '/a/*/b', '/projects', null], sum: 'x' }),
    { lists: ['/projects'] },
  )
  const many = Array.from({ length: DOOR_MERGE_MAX_PATHS + 5 }, (_, index) => `/lists/l${index}`)
  assert.equal(readDoorMerge({ lists: many })?.lists?.length, DOOR_MERGE_MAX_PATHS)
  for (const value of [undefined, null, 'x', 7, [], ['/projects'], {}, { lists: [] }, { lists: ['nope'], sum: [1] }])
    assert.equal(readDoorMerge(value), null, JSON.stringify(value))
  // A key that only the prototype holds is not read.
  assert.equal(readDoorMerge(Object.create({ lists: ['/projects'] })), null)
})
