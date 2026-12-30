import { isResidentChat } from '../../../shared/residents'

/**
 * True when the workspace should not appear in the normal workspace rail: a
 * long-lived agent's own chat, by the mark on its agent's record. It is not one
 * of the conversations, and its own page opens it.
 *
 * Hidden means hidden from DISCOVERY, not disabled: it stays in the store, in
 * window assignments, and mounted and activatable, and it renders its own
 * layout, header and tabs like any other. What it never does is render as a
 * Projects-list row, a keyboard switch target, or a command-palette result.
 */
export function isHiddenFromRail(workspace: Parameters<typeof isResidentChat>[0]): boolean {
  return isResidentChat(workspace)
}
