import assert from 'node:assert/strict'
import { test } from 'vitest'

import { MACOS_PRIVACY_FOLDER_MARK } from '../../../packages/conversation-timeline/src/agentFailure'
import { MACOS_PRIVACY_FOLDER_HINT } from './macosPrivacyFolders'

test('the shared failure reader recognises the hint main adds, word for word', () => {
  assert.ok(MACOS_PRIVACY_FOLDER_HINT.startsWith(MACOS_PRIVACY_FOLDER_MARK))
})
