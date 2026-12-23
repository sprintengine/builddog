import type { StudioPermission } from "../../../packages/studio-protocol/src/permissions";
import { copy } from "../../../src/shared/copy";
import { tailnetDevicePrincipal } from "../../../src/shared/tailnet";
import type { MobileSession } from "./types";

// What a pairing's scopes let this phone do, read by the rule that the desktop
// itself applies to each request (`tailnetDevicePrincipal`). The phone asks
// here and never looks for a scope by its name: the owner's own device may hold
// `machine:operate` alone, which carries what every other scope does, and that
// is all that a machine gives to a phone that another machine introduced.

type Grant = Pick<MobileSession, "tailnetScopes">;

/** Whether the desktop lets this pairing do what `permission` names. */
export function pairingMay(session: Grant, permission: StudioPermission): boolean {
  return tailnetDevicePrincipal(session.tailnetScopes).permissions.has(permission);
}

/**
 * The grant in the words that matter, not the raw list of scopes: a person
 * reading this wants to know what the phone may do, not the desktop's
 * vocabulary for it.
 */
export function describePairingGrant(session: Grant): string {
  const words = copy.phone.settings.desktopDetailScreen;
  if (tailnetDevicePrincipal(session.tailnetScopes).owner) return words.everythingButPairing;
  const said: string[] = [];
  if (pairingMay(session, "conversation:operate")) said.push(words.chats);
  else if (pairingMay(session, "conversation:read")) said.push(words.chatsReading);
  if (pairingMay(session, "workspace:read")) said.push(words.desktopState);
  return said.length > 0 ? said.join(", ") : words.noScopes;
}
