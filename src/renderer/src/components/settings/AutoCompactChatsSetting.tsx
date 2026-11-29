import { useWorkspaceStore } from '../../store/workspaceStore'
import { SettingToggle } from './SettingsAtoms'
import { copy } from '../../../../shared/copy'

// Settings → Agents: whether a chat compacts by itself before its prompt cache
// expires, for every chat whose own menu leaves Auto compact unset — new chats
// and old alike, so turning it on needs nothing done to the chats already
// there, and a chat switched by hand keeps its own choice. Main's launch
// settings keep it (`autoCompactChats`); main's runner reads it
// (conversation-auto-compact.ts). A row; Settings ▸ Agents sets it in the card
// of chat behaviour, where the other defaults for chats are.
export function AutoCompactChatsSetting() {
  const enabled = useWorkspaceStore((s) => s.appSettings.autoCompactChats)
  const setEnabled = useWorkspaceStore((s) => s.setAutoCompactChats)
  return (
    <SettingToggle
      label={copy.settings.autoCompactChatsSetting.autoCompactChatsByDefault}
      description={copy.settings.autoCompactChatsSetting.compactsAnIdleClaudeChat}
      enabled={enabled}
      onChange={setEnabled}
    />
  )
}
