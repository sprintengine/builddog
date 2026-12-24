// The dependency install a leased pool worktree runs before its agent starts
// (main's worktree-pool/dependency-install.ts), told as one toast re-shown in
// place: "Installing dependencies" while it runs, then how it ended. No
// buttons — Settings ▸ Worktrees shows the install on its worktree's row with
// Cancel, so the toast is never the only way to it. One that did not succeed
// is also a log row carrying what the install printed: the toast leaves, the
// reason why the agent's tests will not run should not.

import type { WorktreeDependencyInstallView } from '../../../../../shared/electron-api'
import { showToast } from '../../../store/toastStore'
import { publishDiagnosticSync } from '../../../utils/diagnostics'
import { basename } from '../../../utils/paths'
import { copy } from '../../../../../shared/copy'

const REASON: Record<WorktreeDependencyInstallView['reason'], string> = {
  first: copy.workspace.manager.worktreeInstallToast.itsFirstInstall,
  changed: copy.workspace.manager.worktreeInstallToast.theLockfileChanged,
  missing: copy.workspace.manager.worktreeInstallToast.itsDependenciesWereGone,
}

function seconds(view: WorktreeDependencyInstallView): string {
  return copy.workspace.manager.worktreeInstallToast.duration(
    Math.max(0, Math.round(((view.endedAt ?? view.startedAt) - view.startedAt) / 1000)),
  )
}

/** The ids already announced as running, so progress does not re-show a toast the person dismissed. */
const announced = new Set<string>()

/**
 * Show where an install is. `report` publishes the log row for one that did
 * not succeed; one window reports it, every window shows the toast.
 */
export function showWorktreeInstallToast(view: WorktreeDependencyInstallView, options: { report: boolean }): void {
  // One its caller shows (New chat's, in its chat's working line) is told
  // here only if it did not succeed: that outlives the chat's setup.
  if (view.quiet && (view.state === 'running' || view.state === 'succeeded' || view.state === 'cancelled')) return
  const id = `worktree-install:${view.id}`
  const where = copy.workspace.manager.worktreeInstallToast.commandIn(view.command, basename(view.path))
  if (view.state === 'running') {
    if (announced.has(view.id)) return
    announced.add(view.id)
    showToast({
      id,
      tone: 'accent',
      title: copy.workspace.manager.worktreeInstallToast.installingDependencies,
      description: copy.workspace.manager.worktreeInstallToast.theAgentStartsAfter(where, REASON[view.reason]),
      autoDismissMs: false,
    })
    return
  }
  announced.delete(view.id)
  if (view.state === 'succeeded') {
    showToast({
      id,
      tone: 'good',
      title: copy.workspace.manager.worktreeInstallToast.dependenciesInstalled,
      description: copy.workspace.manager.worktreeInstallToast.finishedAfter(where, seconds(view)),
    })
    return
  }
  if (view.state === 'cancelled') {
    showToast({
      id,
      tone: 'neutral',
      title: copy.workspace.manager.worktreeInstallToast.dependencyInstallCancelled,
      description: copy.workspace.manager.worktreeInstallToast.theAgentStartedWithoutIt(basename(view.path)),
    })
    return
  }
  const what =
    view.state === 'timed-out'
      ? copy.workspace.manager.worktreeInstallToast.wasStoppedAfter(where, seconds(view))
      : copy.workspace.manager.worktreeInstallToast.failed(where, view.exitCode)
  showToast({
    id,
    tone: 'warn',
    title: copy.workspace.manager.worktreeInstallToast.dependenciesDidNotInstall,
    description: copy.workspace.manager.worktreeInstallToast.theAgentStartedAnywayThe(what),
  })
  if (!options.report) return
  publishDiagnosticSync({
    level: 'warning',
    source: 'workspace',
    title: copy.workspace.manager.worktreeInstallToast.dependenciesDidNotInstall,
    message: copy.workspace.manager.worktreeInstallToast.theAgentOnStartedWithout(what, view.branch),
    ...(view.output ? { details: view.output } : {}),
    navigationTarget: { kind: 'settings', ref: 'worktrees' },
  })
}
