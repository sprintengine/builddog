import assert from 'node:assert/strict'
import { test } from 'vitest'

import { cliInstallProblem, npmCannotWorkHere } from './cli-install-problem'

const why = (printed: string, extra: Partial<Parameters<typeof cliInstallProblem>[0]> = {}) =>
  cliInstallProblem({ printed, code: 1, timedOut: false, doesNotStart: false, ...extra })

test('what an installer prints is read as the reason that it stopped', () => {
  assert.equal(why('curl: (6) Could not resolve host: claude.ai', { code: 6 }), 'no_connection')
  assert.equal(why('npm error code ENOTFOUND\nnpm error network request failed'), 'no_connection')
  assert.equal(why('irm : The remote name could not be resolved: claude.ai'), 'no_connection')
  assert.equal(why('curl: (60) SSL certificate problem: self-signed certificate in certificate chain'), 'certificate')
  assert.equal(why('npm error code SELF_SIGNED_CERT_IN_CHAIN'), 'certificate')
  assert.equal(why('curl: (22) The requested URL returned error: 403'), 'download_refused')
  assert.equal(why('npm error code E404\nnpm error 404 Not Found'), 'download_refused')
  assert.equal(why("npm error code EACCES\nnpm error syscall mkdir\nnpm error path '/usr/lib'"), 'no_permission')
  assert.equal(why('mkdir: cannot create directory: Permission denied'), 'no_permission')
  assert.equal(why('npm error code ENOSPC'), 'disk_full')
  assert.equal(why('npm error code EBADPLATFORM'), 'unsupported')
  assert.equal(why('npm error code EBADENGINE\nnpm error engine Unsupported engine'), 'old_node')
  assert.equal(why('bash: line 1: brew: command not found', { code: 127 }), 'missing_tool')
  assert.equal(why('Something else went wrong.'), 'failed')
})

test('how the install ended decides when nothing that it printed does', () => {
  assert.equal(why('Installed.', { code: 0 }), 'not_found_after')
  assert.equal(why('Downloading', { code: 3, timedOut: true }), 'timed_out')
  assert.equal(why('Segmentation fault', { code: 0, doesNotStart: true }), 'does_not_start')
  assert.equal(why('SyntaxError: Unexpected token ?', { code: 0, doesNotStart: true }), 'old_node')
})

test('only an npm that another npm could do better than is tried again', () => {
  assert.equal(npmCannotWorkHere('npm error code EACCES'), true)
  assert.equal(npmCannotWorkHere('npm error code EBADENGINE'), true)
  assert.equal(npmCannotWorkHere('npm error code ENOTFOUND'), false)
})
