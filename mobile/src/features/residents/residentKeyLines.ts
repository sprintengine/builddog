import type { Resident, ResidentKey, StudioSecretAsk } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

// What the phone shows of the keys for web APIs that an agent is given.

/** The hosts that a key is sent to, as a person reads them. */
export const keySites = (key: ResidentKey): string[] => key.sites.map((site) => site.replace(/^https:\/\//u, ""));

export const heldKeys = (resident: Resident): ResidentKey[] =>
  (resident.keys ?? []).filter((key) => key.state === "saved");

/** Each key that the agent waits for, as the chat's own card for a secret draws it. */
export function waitingKeyAsks(resident: Resident): { ask: StudioSecretAsk; goesTo: string }[] {
  return (resident.keys ?? [])
    .filter((key) => key.state === "waiting")
    .map((key) => {
      const { sites, ...rest } = key;
      return {
        ask: {
          ...rest,
          use: { kind: "site", sites },
          fields: [{ name: "value", label: key.title, hidden: true, optional: false }],
        },
        goesTo: copy.residents.keyKept(resident.name, keySites(key)),
      };
    });
}
