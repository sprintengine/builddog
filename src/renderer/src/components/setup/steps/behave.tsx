import { copy } from '../../../../../shared/copy'
import type { FollowUpBehavior } from '../../../../../shared/workspace'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { SetupCard, SetupPick, SetupQuestion, SetupRow, SetupTick } from '../parts'
import {
  SETUP_NEW_CHAT_WORKTREE_KEY,
  rememberNewChatWorktreeForEveryProject,
  shownPermissionPreset,
  type SetupPermissionPreset,
} from '../setupBehave'
import { useSetupContinue, useSetupState, type SetupStep } from '../setupStep'
import './behave.css'

// The behaviour step: three habits that people set once. What a message does
// when it is sent while an agent is working (Settings ▸ Agents' follow-up
// behaviour), when an agent asks before it acts (the app-wide permission
// preset that a CLI nobody chose for starts on), and whether a new chat gets
// a worktree of its own. Each shows the app's own setting as picked, and only
// what the person changes is written, on Continue. The sentence promises three
// choices, so all three show at once in setup's small window: an answer is one
// line, and what the picked one means is under it.

const words = copy.setup.behave

/** A message that waits for the turn to end, or one that cuts into it: a bar of work with a message moving on it. */
function FollowUpPicture({ behavior }: { behavior: FollowUpBehavior }) {
  return (
    <span aria-hidden="true" className="setup-behave-demo" data-behavior={behavior}>
      <i />
      <b />
    </span>
  )
}

function BehaveBody() {
  const storedFollowUp = useWorkspaceStore((s) => s.appSettings.followUpBehavior)
  const storedPreset = useWorkspaceStore((s) => s.appSettings.lastAgentSpawnPermissionPreset)
  const setFollowUpBehavior = useWorkspaceStore((s) => s.setFollowUpBehavior)
  const setPreset = useWorkspaceStore((s) => s.setLastAgentSpawnPermissionPreset)
  // Null until the person changes it, so a setting that they leave alone is not rewritten.
  const [followUp, setFollowUp] = useSetupState<FollowUpBehavior | null>('behave.followUp', null)
  const [preset, setPresetPick] = useSetupState<SetupPermissionPreset | null>('behave.permission', null)
  const [worktree, setWorktree] = useSetupState<boolean | null>(SETUP_NEW_CHAT_WORKTREE_KEY, null)

  const shownFollowUp = followUp ?? storedFollowUp
  const shownPreset = preset ?? shownPermissionPreset(storedPreset)
  const shownWorktree = worktree ?? true

  useSetupContinue(() => {
    if (followUp !== null) setFollowUpBehavior(followUp)
    if (preset !== null) setPreset(preset)
    if (worktree !== null) rememberNewChatWorktreeForEveryProject(worktree)
  })

  return (
    <div className="setup-behave">
      <SetupQuestion>{words.followUpQuestion}</SetupQuestion>
      <SetupPick<FollowUpBehavior>
        brief
        ariaLabel={words.followUpQuestion}
        value={shownFollowUp}
        onChange={setFollowUp}
        options={[
          {
            value: 'queue',
            title: words.queue,
            description: words.queueDescription,
            picture: <FollowUpPicture behavior="queue" />,
          },
          {
            value: 'steer',
            title: words.steer,
            description: words.steerDescription,
            picture: <FollowUpPicture behavior="steer" />,
          },
        ]}
      />
      <SetupQuestion>{words.permissionQuestion}</SetupQuestion>
      <SetupPick<SetupPermissionPreset>
        brief
        ariaLabel={words.permissionQuestion}
        value={shownPreset}
        onChange={setPresetPick}
        options={[
          { value: 'manual', title: words.manual, description: words.manualDescription },
          { value: 'auto', title: words.auto, description: words.autoDescription },
          { value: 'bypass', title: words.bypass, description: words.bypassDescription },
        ]}
      />
      <SetupCard>
        <SetupRow
          title={words.worktree}
          description={words.worktreeDescription}
          trailing={<SetupTick checked={shownWorktree} />}
          checked={shownWorktree}
          onClick={() => setWorktree(!shownWorktree)}
        />
      </SetupCard>
    </div>
  )
}

export const step: SetupStep = { words: copy.setup.behave, Body: BehaveBody }
