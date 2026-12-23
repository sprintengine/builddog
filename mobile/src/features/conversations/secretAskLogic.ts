import type { StudioSecretAsk } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

// What the phone's card for a secret says and when it may be saved, as the
// desktop's card reads the same ask (SecretAskCard.tsx there).

const t = copy.panels.agentChat.secretAsk;

/** The one line that an ask rests as once it is answered; null while it waits. */
export function secretAskSettled(ask: StudioSecretAsk): string | null {
  if (ask.state === "waiting") return null;
  if (ask.state === "gone") return t.gone(ask.title);
  if (ask.state === "declined") return ask.by ? t.declinedOn(ask.by, ask.title) : t.declined(ask.title);
  return ask.by ? t.savedOn(ask.by, ask.title) : t.saved(ask.title);
}

/** Where the value goes, in BuildDog's words and never in the agent's. */
export function secretAskGoesTo(ask: StudioSecretAsk): string {
  return ask.use.kind === "site" ? t.forSites(ask.use.sites.map((site) => site.replace(/^https:\/\//u, ""))) : t.asFile;
}

/** Whether every field that is needed has been typed. */
export function secretAskReady(ask: StudioSecretAsk, typed: Readonly<Record<string, string>>): boolean {
  return ask.fields.every((field) => field.optional || (typed[field.name] ?? "").trim() !== "");
}

/**
 * The host of the page where the person finds the value, which is what its
 * link says, or null for an address that is not a plain https one. A host
 * after a user name, as in `https://bank.example@other.example`, is refused.
 */
export function secretPageHost(url: string | undefined): string | null {
  return /^https:\/\/([a-z0-9.-]+(?::\d+)?)(?:[/?#]|$)/iu.exec(url ?? "")?.[1] ?? null;
}
