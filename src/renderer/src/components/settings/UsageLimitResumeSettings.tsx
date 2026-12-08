import { useEffect } from 'react'

import {
  retainUsageLimitResumes,
  updateUsageLimitResume,
  useUsageLimitResumeStore,
} from '../../store/usageLimitResumeStore'
import { SettingToggle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Settings → Agents' switch for resuming a chat or a sub-agent that a usage
// limit stopped. It is on unless the person turns it off. The server keeps it,
// beside the resumes it schedules (src/main/usage-limits/resume.ts); the chat's
// own notice can turn it on too, and the notice's Cancel takes back one resume.
export function UsageLimitResumeSettings() {
  useEffect(() => retainUsageLimitResumes(), [])
  const autoResume = useUsageLimitResumeStore((store) => store.state?.autoResume ?? true)
  // A row; Settings ▸ Agents sets it in the card of chat behaviour.
  return (
    <SettingToggle
      label={copy.settings.usageLimitResumeSettings.resumeAfterUsageLimits}
      enabled={autoResume}
      onChange={(enabled) => void updateUsageLimitResume({ kind: 'auto', enabled })}
    />
  )
}
