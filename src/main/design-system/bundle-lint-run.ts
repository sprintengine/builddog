import { stat } from 'fs/promises'
import { join } from 'path'

import type { DesignSystemBundleLintRunResult } from '../../shared/design-system/bundle-lint-run'
import { copy } from '../../shared/copy'

export interface BundleScriptExit {
  /** Null when the process could not be spawned or was killed on timeout. */
  exitCode: number | null
  stdout: string
  stderr: string
}

/**
 * Runs one bundle script. The Studio passes a child process of its own
 * (bundle-script-process.ts), so bundle scripts never run in the Studio's
 * process; tests inject their own.
 */
export type BundleScriptFork = (
  scriptPath: string,
  args: string[],
  options: { cwd: string },
) => Promise<BundleScriptExit>

// On-demand run of a bundle's own scripts/lint.mjs, forked like every other
// bundle script. This is the author's contribution gate — no read-only surface
// runs it. Exit contract of the template lint: 0 clean, 1 findings on stdout,
// anything else is misconfiguration.
export async function runDesignSystemBundleLint(
  bundleDir: string,
  fork: BundleScriptFork,
): Promise<DesignSystemBundleLintRunResult> {
  const lintPath = join(bundleDir, 'scripts', 'lint.mjs')
  try {
    await stat(lintPath)
  } catch {
    return {
      ok: false,
      kind: 'error',
      message: copy.main.designSystem.bundleLintRun.theBundleIsMissingIts,
    }
  }
  const lint = await fork(lintPath, [bundleDir], { cwd: bundleDir })
  if (lint.exitCode === 0) return { ok: true }
  if (lint.exitCode === 1) {
    return { ok: false, kind: 'findings', findings: lint.stdout }
  }
  return {
    ok: false,
    kind: 'error',
    message: copy.main.designSystem.bundleLintRun.lintCouldNotRun(
      lint.exitCode,
      lint.stderr.trim() || lint.stdout.trim(),
    ),
  }
}
