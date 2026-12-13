import React, { useEffect, useId, useState } from 'react'

import {
  sanitizeWorktreeBranchPrefix,
  worktreeBranchExample,
  worktreeBranchPrefixWarning,
} from '../../../../shared/worktree-branch'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { isImeKey } from '../../utils/imeKey'
import { Input, SettingRow } from '../ui'
import { copy as appCopy } from '../../../../shared/copy'

// Settings ▸ Git and issues: the prefix that every new worktree's branch is
// named with. It sat on Worktrees until Settings was regrouped (owner,
// 2026-12-13), and it sits beside the commit message style now, since both say
// how the agents' work is named in git.

/**
 * What every new worktree's branch starts with: a chat's, an agent's, a
 * scheduled run's, wherever Studio names one. Kept in main's launch settings,
 * so a worktree main makes with no window open is named the same way. The
 * prefix is kept as typed and saved, sanitized to what git accepts, when the
 * field is left; the line under it names the branch the draft would make as
 * it is typed, sanitized the same way, so what is saved is never a surprise.
 */
export function BranchPrefixSetting(): React.JSX.Element {
  const saved = useWorkspaceStore((s) => s.appSettings.worktreeBranchPrefix)
  const setWorktreeBranchPrefix = useWorkspaceStore((s) => s.setWorktreeBranchPrefix)
  const [draft, setDraft] = useState(saved)
  useEffect(() => setDraft(saved), [saved])
  const inputId = useId()
  const exampleId = useId()
  const warningId = useId()
  const commit = () => {
    const prefix = sanitizeWorktreeBranchPrefix(draft)
    setDraft(prefix)
    if (prefix !== saved) setWorktreeBranchPrefix(prefix)
  }
  const prefix = sanitizeWorktreeBranchPrefix(draft)
  // A name git keeps for itself, or a common remote's, said as it is typed.
  const warning = worktreeBranchPrefixWarning(draft)
  return (
    <SettingRow label={appCopy.settings.worktreesSettingsTab.branchPrefix} htmlFor={inputId}>
      <div className="flex flex-col items-end gap-1">
        <Input
          id={inputId}
          size="sm"
          placeholder={appCopy.settings.worktreesSettingsTab.noPrefix}
          value={draft}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          aria-describedby={warning ? `${exampleId} ${warningId}` : exampleId}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (isImeKey(event)) return
            if (event.key === 'Enter') commit()
          }}
          className="w-48 font-mono"
        />
        <span id={exampleId} aria-live="polite" className="text-meta text-[color:var(--text-muted)]">
          {appCopy.settings.worktreesSettingsTab.newWorktreesAreNamedExample(
            <span key="example" className="font-mono">
              {worktreeBranchExample(prefix)}
            </span>,
            Boolean(prefix),
          )}
        </span>
        {warning ? (
          <span id={warningId} role="status" className="max-w-xs text-right text-meta text-[color:var(--tone-warn)]">
            {warning}
          </span>
        ) : null}
      </div>
    </SettingRow>
  )
}
