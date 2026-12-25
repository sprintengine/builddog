import { errorMessage } from '../../../../../shared/errors'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { agentSetupApi } from '../../../studio/agentSetup'
import { planAgentConfigAdoption } from '../../onboarding/agentConfigAdoption'

// Bring over an existing Claude Code / Codex setup, silently, at the first
// workspace creation. This used to be a question on the wizard's essentials
// step — "we found N, adopt them?" — whose answer was replayed here. There is
// no card now, so it adopts everything it finds, once per profile.
//
// It cannot run any earlier: `agent-config-import.ts` requires a real
// `workspaceRoot` that passes `isDirectory()`, and until this moment there is
// no folder. The outcome is read out as one line in Settings → Agents — and a
// failure says so, because silently dropping an adoption is worse than
// admitting it failed.

// The persisted flag is only set once the adopt IPC returns, so two creates in
// quick succession would both read it unset and adopt twice.
let inFlight = false

export async function runFirstRunAgentConfigAdoption(workspaceRoot: string | null): Promise<void> {
  const { appSettings, markAgentConfigAdopted, setAgentConfigAdoptionResult } = useWorkspaceStore.getState()
  const { hasAdoptedAgentConfig } = appSettings
  // Early-out before the detect IPC, not just before the write: a profile that
  // already adopted should not probe the user's home directory again on every
  // workspace it ever creates.
  //
  // No root, nothing to adopt into: a chat started with no project picked (or
  // on a remote machine) is not a failure to report — the flag stays unset and
  // the next rooted creation adopts.
  if (hasAdoptedAgentConfig || !workspaceRoot || inFlight) return
  inFlight = true
  try {
    const detection = await agentSetupApi.detectExistingAgentConfig()
    if (!detection.ok) {
      // Detection itself failed. Report it and leave the profile un-adopted so
      // the next workspace creation tries again — claiming "adopted" here would
      // bury a real failure under a flag.
      setAgentConfigAdoptionResult({ status: 'failed', message: detection.message })
      return
    }
    const plan = planAgentConfigAdoption({
      hasAdoptedAgentConfig,
      workspaceRoot,
      detected: {
        mcpServerKeys: detection.mcpServers.map((server) => server.key),
        // Non-adoptable skills (custom ones) are visible in Settings but never
        // travel through this path.
        skillKeys: detection.skills.filter((skill) => skill.adoptable).map((skill) => skill.key),
      },
    })
    if (plan.kind === 'skip') return
    if (plan.kind === 'nothing-detected') {
      // A real answer, and a silent one: a user who never had Claude Code or
      // Codex has nothing to be told about. The profile is still marked so the
      // detect probe never runs again.
      markAgentConfigAdopted()
      return
    }
    if (plan.kind === 'missing-root') {
      setAgentConfigAdoptionResult(plan.result)
      return
    }
    setAgentConfigAdoptionResult({ status: 'adopting' })
    const { mcpServerKeys, skillKeys } = plan
    const result = await agentSetupApi.adoptAgentConfig({
      workspaceRoot: plan.workspaceRoot,
      mcpServerKeys,
      skillKeys,
    })
    if (!result.ok) {
      setAgentConfigAdoptionResult({ status: 'failed', message: result.message })
      return
    }
    markAgentConfigAdopted()
    setAgentConfigAdoptionResult({
      status: 'adopted',
      mcpServerCount: result.adoptedMcpServers.length,
      skillCount: result.adoptedSkills.length,
      warnings: result.warnings,
    })
  } catch (error) {
    setAgentConfigAdoptionResult({ status: 'failed', message: errorMessage(error) })
  } finally {
    inFlight = false
  }
}
