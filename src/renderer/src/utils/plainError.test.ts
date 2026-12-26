import { expect, test } from 'vitest'

import { copy } from '../../../shared/copy'
import { plainError } from './plainError'

const words = copy.utils.plainError

test.each([
  ['net::ERR_CERT_AUTHORITY_INVALID', words.certificate],
  ['net::ERR_NAME_NOT_RESOLVED', words.notFoundOnline],
  ['getaddrinfo ENOTFOUND registry.example.com', words.notFoundOnline],
  ['net::ERR_INTERNET_DISCONNECTED', words.offline],
  ['connect ECONNREFUSED 127.0.0.1:4100', words.refused],
  ['connect ETIMEDOUT 10.0.0.1:22', words.tookTooLong],
  ['read ECONNRESET', words.dropped],
  ["EACCES: permission denied, open '/Users/dev/x'", words.notAllowed],
  ["ENOENT: no such file or directory, open '/Users/dev/x'", words.missingFile],
  ['dev@build-box: Permission denied (publickey).', words.signIn],
  ['spawn /usr/bin/ssh ENOENT', words.missingProgram('ssh')],
  ['/bin/sh: 1: docker: not found', words.missingProgram('docker')],
  ['bash: line 1: docker: command not found', words.missingProgram('docker')],
  ['zsh:1: command not found: docker', words.missingProgram('docker')],
  ['zsh: command not found: claude', words.missingProgram('claude')],
  ['image foo:latest: not found', words.unknown],
])('%s is told as a reason, with the raw words kept', (raw, text) => {
  expect(plainError(new Error(raw))).toEqual({ text, detail: raw })
})

test('a sentence written for a person is shown as it is, without the bridge around it', () => {
  const said = 'That token has expired. Make a new one on GitHub.'
  expect(plainError(new Error(`Error invoking remote method 'git:token': Error: ${said}`))).toEqual({ text: said })
  expect(plainError('mac-mini timed out')).toEqual({ text: words.tookTooLong, detail: 'mac-mini timed out' })
  expect(plainError('Mac mini timed out before it answered.').detail).toBeUndefined()
})

test('a programming error, and nothing at all, say that something went wrong', () => {
  const raw = "Cannot read properties of undefined (reading 'x')"
  expect(plainError(new TypeError(raw))).toEqual({ text: words.unknown, detail: raw })
  expect(plainError(undefined)).toEqual({ text: words.unknown })
  expect(plainError({})).toEqual({ text: words.unknown })
})
