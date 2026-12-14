import { isCliToolId, type CliToolCheck, type CliToolId } from '../../../../../../shared/cli-tools'

// The decisions behind the card that an agent's `plugin.offer_tool` draws, kept
// apart from the drawing so that each can be tested on its own.

/** The tool that the agent named, or null when the call named none that BuildDog knows. */
export function cliToolOfferId(input: unknown): CliToolId | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const { toolId } = input as Record<string, unknown>
  return isCliToolId(toolId) ? toolId : null
}

/** What the card's one button does: install the tool, sign in to it, or nothing once it is ready. */
export type CliToolOfferAction = 'install' | 'sign-in' | 'ready'

export function cliToolOfferAction(check: Pick<CliToolCheck, 'installed' | 'signedIn'>): CliToolOfferAction {
  if (!check.installed) return 'install'
  return check.signedIn === false ? 'sign-in' : 'ready'
}
