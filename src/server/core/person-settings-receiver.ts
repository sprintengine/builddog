import { isAgentSetupMode, type PersonSettings } from '../../../packages/studio-protocol/src/public'
import type { AgentSetupModeService } from '../machine/agent-setup-mode-service'
import type { AgentLaunchSettingsStore } from '../../main/launch-settings-store'
import type { TextGenerationSettingsStore } from '../../main/text-generation/text-generation-settings-store'
import { personLaunchSettingsPatch } from '../../shared/person-settings'

// A server that a desktop owns (a WSL distribution's, an SSH machine's or a
// chat container's) takes the person's settings that the desktop hands it
// (`personSettings.apply`) as its own: a system write to each of its stores,
// in place of what it held. The desktop is the source, so a later push
// replaces an earlier one, and a write that changes nothing writes nothing.
// The list of what travels is `shared/person-settings.ts`.
//
// An SSH machine that two desktops reach takes whichever pushed last.

export type PersonSettingsReceiverDeps = {
  launchSettings: Pick<AgentLaunchSettingsStore, 'get' | 'update'>
  textGeneration: Pick<TextGenerationSettingsStore, 'set'>
  settledChats: { set(value: unknown): void }
  usageLimitResumes: {
    /** Settles once the resumes are read: a switch set before then would be lost to the read. */
    ready: Promise<unknown>
    setAuto(enabled: boolean): void
  }
}

export type PersonSettingsReceiver = { apply(settings: PersonSettings): void }

export function createPersonSettingsReceiver(deps: PersonSettingsReceiverDeps): PersonSettingsReceiver {
  // The newest switch that was asked for, so that pushes held behind the read land in order.
  let autoResume: boolean | null = null
  return {
    apply(settings) {
      deps.launchSettings.update(personLaunchSettingsPatch(deps.launchSettings.get(), settings), 'system')
      if (settings.textGeneration !== undefined) deps.textGeneration.set(settings.textGeneration)
      if (settings.settledChats !== undefined) deps.settledChats.set(settings.settledChats)
      if (typeof settings.usageLimitAutoResume === 'boolean') {
        autoResume = settings.usageLimitAutoResume
        void deps.usageLimitResumes.ready
          .catch(() => undefined)
          .then(() => {
            if (autoResume !== null) deps.usageLimitResumes.setAuto(autoResume)
          })
      }
    },
  }
}

/**
 * The receiver, with the agents' setup taken as well. The setup is chosen
 * through the server's own service (`agentSync.setSetup` answers from it), so
 * that the windows that follow it and the shell hear the change.
 */
export function withAgentSetup(
  receiver: PersonSettingsReceiver,
  agentSetup: Pick<AgentSetupModeService, 'set'>,
): PersonSettingsReceiver {
  return {
    apply(settings) {
      receiver.apply(settings)
      if (isAgentSetupMode(settings.agentSetup)) agentSetup.set(settings.agentSetup)
    },
  }
}
