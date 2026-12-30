import { policyAllows } from '../../../../shared/policy/policy-limits'
import { useManagedPolicy } from '../../studio/managedPolicy'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { BrowserTabAutoCloseSetting } from './BrowserTabAutoCloseSetting'
import { MainOwnedSettingToggle } from './MainOwnedSettingToggle'
import { ManagedByLine } from './ManagedByLine'
import { SettingCard, SettingToggle, SettingsSectionTitle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Settings → Agents → Built-in browser: whether the agents get the browser at
// all, how it shows itself to the person sitting beside them, and when the
// tabs nobody uses any more are closed.

export function AgentBrowserSettings() {
  const autoFloat = useWorkspaceStore((s) => s.appSettings.browserAutoFloatAgentPreview)
  const setAutoFloat = useWorkspaceStore((s) => s.setBrowserAutoFloatAgentPreview)
  // The organisation's managed policy may switch the browser off for everyone on this machine.
  const managed = useManagedPolicy()
  const heldBy = managed && !policyAllows(managed.policy, 'browser') ? managed : null
  return (
    <section className="space-y-3 pt-2" aria-labelledby="agent-browser-settings-title">
      <SettingsSectionTitle id="agent-browser-settings-title">
        {copy.settings.agentBrowserSettings.builtInBrowser}
      </SettingsSectionTitle>
      {heldBy ? (
        <SettingCard>
          <SettingToggle
            label={copy.settings.agentBrowserSettings.letAgentsUseTheBuilt}
            description={<ManagedByLine managed={heldBy} />}
            enabled={false}
            onChange={() => undefined}
            disabled
          />
        </SettingCard>
      ) : (
        <SettingCard>
          {/* Main owns this one: it puts the tools together and offers them, and
            a browser tab, which offers none, leaves the row out. */}
          <MainOwnedSettingToggle
            label={copy.settings.agentBrowserSettings.letAgentsUseTheBuilt}
            description={copy.settings.agentBrowserSettings.agentsCanOpenReadAnd}
            read={window.api?.getAgentBrowserTools}
            write={(enabled) => window.api.setAgentBrowserTools(enabled)}
          />
          <SettingToggle
            label={copy.settings.agentBrowserSettings.showThePageWhileAn}
            enabled={autoFloat}
            onChange={setAutoFloat}
          />
          <BrowserTabAutoCloseSetting />
        </SettingCard>
      )}
    </section>
  )
}
