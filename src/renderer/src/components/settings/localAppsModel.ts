import type { StudioScope } from '../../../../../packages/studio-protocol/src/public'
import type { StudioLocalAppToolReach } from '../../../../shared/studio-local-apps'
import { copy } from '../../../../shared/copy'

// What a paired app may do, in words: the rows of the pairing dialog, and what
// each paired app's own row says. The two read the same, and neither shows a
// permission's id, which means nothing to the person who gives it.

export const SCOPE_ROWS: Array<{ scope: StudioScope; title: string; description: string }> = [
  {
    scope: 'conversation:read',
    title: copy.settings.localAppsSettings.readChats,
    description: copy.settings.localAppsSettings.seeThisMachineSChats,
  },
  {
    scope: 'conversation:operate',
    title: copy.settings.localAppsSettings.driveChats,
    description: copy.settings.localAppsSettings.sendMessagesAnswerApprovalsChange,
  },
  {
    scope: 'conversation:create',
    title: copy.settings.localAppsSettings.startChats,
    description: copy.settings.localAppsSettings.startNewChatsWithA,
  },
  {
    scope: 'tools:offer',
    title: copy.settings.localAppsSettings.giveAgentsToolsFromThis,
    description: copy.settings.localAppsSettings.offerToolsThatRunIn,
  },
  {
    scope: 'environment:maintain',
    title: copy.settings.localAppsSettings.updateStudio,
    description: copy.settings.localAppsSettings.installUpdatesAndRestartRunning,
  },
  {
    scope: 'settings:write',
    title: copy.settings.localAppsSettings.changeSettings,
    description: copy.settings.localAppsSettings.setOrRemoveAPIKeys,
  },
  {
    scope: 'extensions:read',
    title: copy.settings.localAppsSettings.hearExtensions,
    description: copy.settings.localAppsSettings.receiveExtensionsEventsAndNotificati,
  },
  {
    scope: 'extensions:operate',
    title: copy.settings.localAppsSettings.useExtensions,
    description: copy.settings.localAppsSettings.runExtensionsActionsThatChange,
  },
]

export const REACH_ITEMS: Array<{ value: StudioLocalAppToolReach; label: string }> = [
  { value: 'own', label: copy.settings.localAppsSettings.theChatsItStarts },
  { value: 'all', label: copy.settings.localAppsSettings.everyChatAndTerminalAgent },
]

/** "read chats and start chats": a paired app's permissions, in the dialog's own words. */
export function scopeWords(scopes: readonly StudioScope[]): string {
  const titles = SCOPE_ROWS.filter((row) => scopes.includes(row.scope)).map(
    (row) => row.title.charAt(0).toLowerCase() + row.title.slice(1),
  )
  return new Intl.ListFormat('en').format(titles)
}
