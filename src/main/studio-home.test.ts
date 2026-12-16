import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'vitest'

import { studioHomeDir } from './studio-home'

test("the app's folder in a home is `.builddog`, whatever else is there", () => {
  assert.equal(studioHomeDir('/home/dev'), join('/home/dev', '.builddog'))
})

test("a distribution's home is answered without a look across the share", () => {
  const home = '\\\\wsl.localhost\\Debian\\home\\dev'
  assert.equal(studioHomeDir(home), join(home, '.builddog'))
})
