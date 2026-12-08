import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { AppUpdateState } from '../../../../shared/electron-api'
import { appUpdateInstallConfirmation, appUpdateRailView } from './appUpdateRail'

// The rail's update glyph (owner ruling 2026-10-30): quiet with nothing to
// take, lit while a release waits, and one press walks it forward.

function state(patch: Partial<AppUpdateState>): AppUpdateState {
  return {
    status: 'idle',
    version: '0.5.2',
    channel: 'stable',
    buildChannel: 'stable',
    packaged: true,
    updateVersion: null,
    releaseName: null,
    releaseNotes: null,
    releaseNotesUrl: null,
    downloaded: false,
    progress: null,
    errorMessage: null,
    lastCheckedAt: null,
    autoDownload: false,
    installRequiresAdmin: false,
    installOutcome: null,
    ...patch,
  }
}

const view = (patch: Partial<AppUpdateState>) => appUpdateRailView(state(patch))

test('no glyph before main answers, or in a build that follows no train', () => {
  assert.equal(appUpdateRailView(null), null)
  assert.equal(view({ packaged: false, status: 'available', updateVersion: '0.7.0' }), null)
})

test('with nothing to take it is quiet, and a press checks', () => {
  assert.deepEqual(view({}), { phase: 'idle', action: 'check', lit: false, percent: null, label: 'Check for updates' })
  assert.equal(view({ status: 'not_available' })?.label, 'Up to date')
  assert.equal(view({ status: 'error', errorMessage: 'offline' })?.action, 'check')
  assert.deepEqual(view({ status: 'checking' }), {
    phase: 'checking',
    action: 'none',
    lit: false,
    percent: null,
    label: 'Checking for updates…',
  })
})

test('a found release lights it, and a press downloads', () => {
  assert.deepEqual(view({ status: 'available', updateVersion: '0.7.0' }), {
    phase: 'available',
    action: 'download',
    lit: true,
    percent: null,
    label: 'Download update 0.7.0',
  })
  // The hourly re-check of the same offer does not darken it.
  assert.equal(view({ status: 'checking', updateVersion: '0.7.0' })?.phase, 'available')
  // A download that failed is the same offer, pressed again, in amber.
  assert.deepEqual(view({ status: 'error', updateVersion: '0.7.0', errorMessage: 'socket hang up' }), {
    phase: 'failed',
    action: 'download',
    lit: true,
    percent: null,
    label: '0.7.0 failed to download — retry',
  })
  // A failed re-check of that offer (offline, say) is not a failed download.
  assert.deepEqual(view({ status: 'error', updateVersion: '0.7.0', failedStep: 'check', errorMessage: 'offline' }), {
    phase: 'available',
    action: 'download',
    lit: true,
    percent: null,
    label: 'Download update 0.7.0',
  })
})

test('downloading draws the share that has arrived, and a press does nothing', () => {
  const downloading = view({
    status: 'downloading',
    updateVersion: '0.7.0',
    progress: { percent: 41.6, transferred: 1, total: 1, bytesPerSecond: 1 },
  })
  assert.equal(downloading?.action, 'none')
  assert.equal(downloading?.lit, true)
  assert.equal(downloading?.percent, 41)
  assert.equal(downloading?.label, 'Downloading update… 41%')
  assert.equal(view({ status: 'downloading', progress: null })?.percent, 0)
})

test('a downloaded release asks to restart, including after a refused restart', () => {
  assert.deepEqual(view({ status: 'downloaded', downloaded: true, updateVersion: '0.7.0' }), {
    phase: 'ready',
    action: 'install',
    lit: true,
    percent: null,
    label: 'Restart to update to 0.7.0',
  })
  assert.equal(view({ status: 'checking', downloaded: true, updateVersion: '0.7.0' })?.action, 'install')
  assert.equal(view({ status: 'installing', downloaded: true, updateVersion: '0.7.0' })?.action, 'none')
})

test('the restart is asked first, and says Windows will ask when it will', () => {
  assert.deepEqual(appUpdateInstallConfirmation({ updateVersion: '0.7.0', installRequiresAdmin: false }), {
    title: 'Update to 0.7.0?',
    body: 'BuildDog restarts on the new version once the agents that are working finish, waiting ten minutes at most.',
    confirmLabel: 'Restart to update',
  })
  assert.match(
    appUpdateInstallConfirmation({ updateVersion: null, installRequiresAdmin: true }).body,
    /Windows asks for administrator permission at that point\.$/,
  )
})

test('while the install waits for working agents, it says how many and a press is Update now', () => {
  const waiting = view({
    status: 'waiting',
    downloaded: true,
    updateVersion: '0.7.0',
    agentWait: { agents: 2, until: Date.now() + 60_000 },
  })
  assert.deepEqual(waiting, {
    phase: 'waiting',
    action: 'updateNow',
    lit: true,
    percent: null,
    label: '2 agents are working. The update waits for them to finish.',
  })
  assert.equal(
    view({ status: 'waiting', downloaded: true, updateVersion: '0.7.0', agentWait: { agents: 1, until: 0 } })?.label,
    '1 agent is working. The update waits for them to finish.',
  )
})
