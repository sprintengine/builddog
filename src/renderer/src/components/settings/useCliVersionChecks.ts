import { policyAllows } from '../../../../shared/policy/policy-limits'
import { policedSetting, useManagedPolicy, type PolicedSetting } from '../../studio/managedPolicy'
import { DEFAULT_CHECK_CLI_VERSIONS } from '../../store/slices/settingsSlice'
import { useWorkspaceStore } from '../../store/workspaceStore'

/**
 * Whether BuildDog compares the agent CLIs with their newest releases, under
 * the managed policy. Everything that shows or asks for a comparison reads it
 * here, and never the stored value, which the policy may overrule.
 */
export function useCliVersionChecks(): PolicedSetting {
  const managed = useManagedPolicy()
  const stored = useWorkspaceStore((s) => s.checkCliVersions)
  const chosen = useWorkspaceStore((s) => s.checkCliVersionsChosen)
  // Where the policy lets BuildDog install no updates, it looks for none.
  if (managed && !policyAllows(managed.policy, 'installs')) return { value: false, lockedBy: managed.organization }
  return policedSetting(managed, 'checkCliVersions', stored, DEFAULT_CHECK_CLI_VERSIONS, chosen)
}
