import { copy } from '../../shared/copy'

// What a client may do is decided by the grant that it holds, never by what
// kind of client it is (owner ruling 2026-12-07): an owner's browser tab
// reaches the terminals and Resume in terminal as the desktop's own window
// does. The one rule here that looks at the connection is about handing out
// access, which the owner kept with the desktop's own windows.
//
// What the table holds to Studio's own desktop windows (`window`): a method
// whose answer carries a credential, or that lets someone reach this machine
// from elsewhere. A window's connection is one the window listener admitted
// with a ticket main minted for one of its windows (`windowKey`); everything
// else is refused, an owner's web tab (a browser, whatever its session), a
// script or app holding the owner's credential, and the shell included.

export const WINDOW_ONLY = copy.server.rpc.studioBrowserReach.thisIsServedOnlyTo

/** Whether a method or stream the table holds to Studio's own windows is refused to this connection. */
export function refusedOutsideWindow(
  spec: { window?: string } | undefined,
  who: { ownWindow?: boolean; windowKey?: string; browser?: boolean },
): boolean {
  if (typeof spec?.window !== 'string') return false
  return !(who.ownWindow === true && who.windowKey !== undefined && who.browser !== true)
}
