import { isAbsolute, resolve } from 'path'
import { isWslDriveMountPath } from '../shared/host-paths'
import type { GitCommandResult, GitWorktreeOperationResult } from './git'
import { normalizeComparablePath, runGit, runGitCommand, toFilesystemPath, toPosixPath } from './git-utils'
import { copy } from '../shared/copy'

export async function resolveRepoRoot(repoRoot: string): Promise<GitWorktreeOperationResult<string>> {
  const normalizedRoot = toPosixPath(repoRoot)
  const resolvedRoot = isWslDriveMountPath(normalizedRoot)
    ? toFilesystemPath(normalizedRoot)
    : toFilesystemPath(resolve(repoRoot))
  const actualRoot = await getGitRepoRoot(resolvedRoot)

  if (!actualRoot) {
    return { ok: false, message: copy.main.gitWorktreeValidation.chooseAFolderInsideA }
  }

  return { ok: true, data: actualRoot, message: null }
}

export function resolveWorktreeDestination(
  containerPath: string,
  destinationPath: string,
): GitWorktreeOperationResult<{
  containerPath: string
  destinationPath: string
}> {
  const resolvedContainer = containerPath
  const resolvedDestination = isAbsolute(destinationPath)
    ? destinationPath
    : resolve(resolvedContainer, destinationPath)

  const comparableContainer = normalizeComparablePath(resolvedContainer)
  const comparableDestination = normalizeComparablePath(resolvedDestination)
  if (comparableDestination !== comparableContainer && !comparableDestination.startsWith(`${comparableContainer}/`)) {
    return {
      ok: false,
      message: copy.main.gitWorktreeValidation.worktreeDestinationMustBeInside,
    }
  }

  return {
    ok: true,
    data: {
      containerPath: resolvedContainer,
      destinationPath: resolvedDestination,
    },
    message: null,
  }
}

export async function validateBranchName(
  repoRoot: string,
  branchName: string,
): Promise<GitWorktreeOperationResult<string>> {
  const trimmedBranch = branchName.trim()

  if (!trimmedBranch) {
    return { ok: false, message: copy.main.gitWorktreeValidation.enterABranchNameFor }
  }

  if (trimmedBranch.startsWith('-')) {
    return { ok: false, message: copy.main.gitWorktreeValidation.branchNamesCannotStartWith }
  }

  const result = await runGitCommand(repoRoot, ['check-ref-format', '--branch', trimmedBranch])
  if (!result.ok) {
    return {
      ok: false,
      message: copy.main.gitWorktreeValidation.branchNameIsNotValid(trimmedBranch),
      stdout: result.stdout,
      stderr: result.stderr,
    }
  }

  return { ok: true, data: result.stdout.trim() || trimmedBranch, message: null }
}

export async function validateBaseRef(repoRoot: string, baseRef: string): Promise<GitWorktreeOperationResult<string>> {
  const trimmedBaseRef = baseRef.trim()

  if (!trimmedBaseRef) {
    return { ok: false, message: copy.main.gitWorktreeValidation.chooseABaseRefFor }
  }

  if (trimmedBaseRef.startsWith('-')) {
    return { ok: false, message: copy.main.gitWorktreeValidation.baseRefsCannotStartWith }
  }

  const result = await runGitCommand(repoRoot, ['rev-parse', '--verify', '--quiet', `${trimmedBaseRef}^{commit}`])
  if (!result.ok) {
    return {
      ok: false,
      message: copy.main.gitWorktreeValidation.baseRefDoesNotResolve(trimmedBaseRef),
      stdout: result.stdout,
      stderr: result.stderr,
    }
  }

  return { ok: true, data: trimmedBaseRef, message: null }
}

export function toWorktreeResult<T>(
  result: GitCommandResult,
  data: T,
  successMessage: string | null = null,
): GitWorktreeOperationResult<T> {
  if (result.ok) {
    return { ok: true, data, message: successMessage, stdout: result.stdout, stderr: result.stderr }
  }

  return {
    ok: false,
    message: result.message ?? copy.main.gitWorktreeValidation.gitWorktreeCommandFailed,
    stdout: result.stdout,
    stderr: result.stderr,
  }
}

export async function getGitRepoRoot(folderPath: string): Promise<string | null> {
  try {
    const stdout = await runGit(folderPath, ['rev-parse', '--show-toplevel'])
    return stdout.trim() || null
  } catch {
    return null
  }
}
