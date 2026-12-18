// A usage-limit provider for the tests: an extension whose worker answers
// `readUsageLimits` as one that asks an organisation's quota service would.
// A test sets what the next answer is with `setUsageReading`, which the
// worker reads from a file outside the extension's folder (whose files its
// approval holds): a reading, a failure with words, or an answer that
// BuildDog does not take.

import { writeFileSync } from 'node:fs'

import type { TestExtension } from './extension-workers'

/** The provider, as `startWorkerHarness` installs it (`local.usage-fixture/team-budget`), reading its answers from `answerFile`. */
export function usageLimitsProviderFixture(
  answerFile: string,
  provider: { refreshSeconds?: number } = {},
): TestExtension {
  return {
    id: 'usage-fixture',
    name: 'Usage fixture',
    main: `
const { readFileSync } = require('node:fs')
exports.activate = (studio) =>
  studio.registerMethods({
    readUsageLimits: {
      access: 'read',
      params: () => ({ ok: true, params: {} }),
      handler: async () => {
        const next = JSON.parse(readFileSync(${JSON.stringify(answerFile)}, 'utf8'))
        if (next.fail) return { ok: false, code: 'usage_limits_failed', message: next.fail }
        return { ok: true, result: next.result }
      },
    },
  })
`,
    permissions: ['limits:provide'],
    usageLimitsProviders: [
      {
        id: 'team-budget',
        name: 'Team budget',
        runtimes: ['claude-code', 'codex'],
        read: 'readUsageLimits',
        ...(provider.refreshSeconds ? { refreshSeconds: provider.refreshSeconds } : {}),
      },
    ],
  }
}

/** What the fixture's worker answers next: a result, or a failure with these words. */
export function setUsageReading(answerFile: string, next: { result: unknown } | { fail: string }): void {
  writeFileSync(answerFile, JSON.stringify(next))
}
