import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  completedPath,
  directoryToList,
  foldersMatching,
  parseTypedPath,
  typedFolderPath,
  type BrowsedFolder,
} from './machineFolderBrowse'

// What New chat's folder field reads out of the text typed for another
// machine: the folder typed so far, which the machine lists, and the name
// being typed in it, which narrows that list.

const parsed = (text: string) => {
  const path = parseTypedPath(text)
  return path ? [path.directory, path.segment, path.separator, directoryToList(path)] : null
}

test('a path from the root is split at its last slash', () => {
  assert.deepEqual(parsed('/'), ['/', '', '/', '/'])
  assert.deepEqual(parsed('/ho'), ['/', 'ho', '/', '/'])
  assert.deepEqual(parsed('/home/dev/'), ['/home/dev/', '', '/', '/home/dev'])
  assert.deepEqual(parsed('/home/dev/pro'), ['/home/dev/', 'pro', '/', '/home/dev'])
  assert.deepEqual(parsed('  /srv/app'), ['/srv/', 'app', '/', '/srv'], 'the spaces before it are not part of it')
  // A backslash is a letter of a name on a machine whose paths start with a slash.
  assert.deepEqual(parsed('/home/dev/odd\\na'), ['/home/dev/', 'odd\\na', '/', '/home/dev'])
})

test('a path from the home folder is the machine’s to place', () => {
  assert.deepEqual(parsed('~'), ['~', '', '/', '~'])
  assert.deepEqual(parsed('~/'), ['~/', '', '/', '~'])
  assert.deepEqual(parsed('~/proj'), ['~/', 'proj', '/', '~'])
  assert.deepEqual(parsed('~/code/app/'), ['~/code/app/', '', '/', '~/code/app'])
  assert.deepEqual(parsed('~\\code\\ap'), ['~\\code\\', 'ap', '\\', '~\\code'])
  assert.equal(parseTypedPath('~/x')?.fromHome, true)
  assert.equal(parseTypedPath('/x')?.fromHome, false)
})

test('a Windows drive path is split at either separator and goes on in the one it was written with', () => {
  assert.deepEqual(parsed('C:\\'), ['C:\\', '', '\\', 'C:\\'])
  assert.deepEqual(parsed('C:\\Us'), ['C:\\', 'Us', '\\', 'C:\\'])
  assert.deepEqual(parsed('C:\\Users\\dev\\'), ['C:\\Users\\dev\\', '', '\\', 'C:\\Users\\dev'])
  assert.deepEqual(parsed('d:/code/ap'), ['d:/code/', 'ap', '/', 'd:/code'])
  assert.deepEqual(parsed('C:\\Users/dev/re'), ['C:\\Users/dev/', 're', '\\', 'C:\\Users/dev'])
})

test('text that is not a path is a name to find a project by', () => {
  for (const text of ['', 'app', 'home/dev', '~app', 'C:', 'C:app', './app', '..'])
    assert.equal(parseTypedPath(text), null, text)
})

const folders = (...names: string[]): BrowsedFolder[] => names.map((name) => ({ name, repository: false }))
const names = (listed: BrowsedFolder[]) => listed.map((folder) => folder.name)

test('the folders listed start with the name typed, in name order, and hidden ones wait for a dot', () => {
  const home = folders('projects', 'Pictures', '.config', 'app10', 'app2', 'Desktop', '.ssh', 'my-projects')
  assert.deepEqual(names(foldersMatching(home, '')), [
    'app2',
    'app10',
    'Desktop',
    'my-projects',
    'Pictures',
    'projects',
  ])
  assert.deepEqual(names(foldersMatching(home, 'p')), ['Pictures', 'projects'], 'whatever the case typed')
  assert.deepEqual(names(foldersMatching(home, 'PRO')), ['projects'])
  assert.deepEqual(names(foldersMatching(home, '.')), ['.config', '.ssh'])
  assert.deepEqual(names(foldersMatching(home, '.s')), ['.ssh'])
})

test('when no folder starts with the name typed, the ones that contain it are listed', () => {
  const home = folders('projects', 'my-projects', 'old-project', '.project-cache', 'Desktop')
  assert.deepEqual(names(foldersMatching(home, 'proj')), ['projects'], 'a folder that starts with it comes alone')
  assert.deepEqual(names(foldersMatching(home, 'roj')), ['my-projects', 'old-project', 'projects'])
  assert.deepEqual(names(foldersMatching(home, 'nothing')), [])
})

test('taking a folder writes it after the folder typed so far, with a separator to go on from', () => {
  assert.equal(completedPath(parseTypedPath('~/pro')!, 'projects'), '~/projects/')
  assert.equal(completedPath(parseTypedPath('~')!, 'projects'), '~/projects/')
  assert.equal(completedPath(parseTypedPath('/home/dev/a')!, 'app'), '/home/dev/app/')
  assert.equal(completedPath(parseTypedPath('C:\\Us')!, 'Users'), 'C:\\Users\\')
  assert.equal(completedPath(parseTypedPath('d:/co')!, 'code'), 'd:/code/')
})

test('the folder a chat starts in is the full path of what the field holds', () => {
  const at = (text: string, listedPath: string | null) => typedFolderPath(parseTypedPath(text)!, text, listedPath)
  assert.equal(at('/home/dev/app/', null), '/home/dev/app', 'a full path needs no answer')
  assert.equal(at('/', null), '/')
  assert.equal(at('C:\\code\\app\\', null), 'C:\\code\\app')
  // A path from the home folder is full once the machine has said where the folder typed so far is.
  assert.equal(at('~/code/app', null), null)
  assert.equal(at('~/code/app', '/home/dev/code'), '/home/dev/code/app')
  assert.equal(at('~/code/app/', '/home/dev/code/app'), '/home/dev/code/app')
  assert.equal(at('~', '/home/dev'), '/home/dev')
  assert.equal(at('~/', '/'), '/')
  assert.equal(at('~/app', '/'), '/app')
  assert.equal(at('~\\code\\app', 'C:\\Users\\dev\\code'), 'C:\\Users\\dev\\code\\app')
})
